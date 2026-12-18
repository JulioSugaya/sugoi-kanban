import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import type { AccountResult } from "../calendars/api.js";
import { InvalidGrantError, withGoogle, type GoogleClients } from "../google/client.js";
import type { ColumnId } from "./taskMap.js";
import { isRepeat, type Repeat } from "./repeat.js";

// Mirrors BoardCard in shared/types.ts (api/tsconfig rootDir is src/, so shared/ is not imported here).
export interface BoardCard {
  id: string;
  accountId: string;
  title: string;
  description?: string;
  due?: string;
  column: ColumnId;
  color: string;
  tracked?: boolean;
  repeat?: Repeat;
  completed?: string;
}

export interface BoardDeps {
  repo: AccountRepo;
  db: Db;
  /** Builds Google clients from a decrypted refresh token. Tests inject a mock. */
  makeClients: (refreshToken: string) => GoogleClients;
  /** Receives only an error class name, never a message. Defaults to console.error. */
  logError?: (errorName: string) => void;
}

const NEEDS_RECONNECT = "needs reconnect";
const NOT_PRESENT = "task not present in this account";
const GENERIC_FAILURE = "Google request failed";
const MAX_PAGES = 50;

function listIdsFor(db: Db, uid: string, calendar: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT list_ids_json FROM calendars WHERE user_id = ? AND name = ?").get(uid, calendar) as
    | { list_ids_json: string }
    | undefined;
  return r ? (JSON.parse(r.list_ids_json) as Record<string, string>) : undefined;
}

/** Reverse index for one calendar: `${accountId}\0${googleTaskId}` -> mapped entry. */
function mappedIndex(db: Db, uid: string, calendar: string): Map<string, { localId: string; column: ColumnId; repeat?: Repeat }> {
  const rows = db
    .prepare('SELECT local_id, "column", google_ids_json, repeat FROM task_map WHERE user_id = ? AND calendar = ?')
    .all(uid, calendar) as { local_id: string; column: string; google_ids_json: string; repeat: string | null }[];
  const idx = new Map<string, { localId: string; column: ColumnId; repeat?: Repeat }>();
  for (const r of rows) {
    const ids = JSON.parse(r.google_ids_json) as Record<string, string>;
    const entry = { localId: r.local_id, column: r.column as ColumnId, ...(isRepeat(r.repeat) ? { repeat: r.repeat } : {}) };
    for (const [acct, gid] of Object.entries(ids)) idx.set(`${acct}\u0000${gid}`, entry);
  }
  return idx;
}

function logErr(deps: BoardDeps, err: unknown): void {
  const name = err instanceof Error ? err.name : typeof err;
  (deps.logError ?? ((n) => console.error(`board failure: ${n}`)))(name);
}

async function fetchAccountCards(
  uid: string,
  a: StoredAccount,
  tasklist: string,
  index: ReturnType<typeof mappedIndex>,
  deps: BoardDeps,
): Promise<BoardCard[]> {
  const rt = await deps.repo.getRefreshToken(uid, a.id);
  return withGoogle(deps.makeClients(rt), async (c) => {
    const cards: BoardCard[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await c.tasks.tasks.list({
        tasklist,
        showCompleted: true,
        showHidden: true,
        maxResults: 100,
        ...(pageToken ? { pageToken } : {}),
      });
      for (const t of res.data?.items ?? []) {
        if (!t.id) continue;
        const mapped = index.get(`${a.id}\u0000${t.id}`);
        // Fallback only when the task has no taskMap entry.
        const column: ColumnId = mapped ? mapped.column : t.status === "completed" ? "done" : "todo";
        cards.push({
          id: mapped ? mapped.localId : t.id,
          accountId: a.id,
          title: t.title ?? "",
          ...(t.notes ? { description: t.notes } : {}),
          ...(t.due ? { due: t.due } : {}),
          column,
          color: a.color,
          ...(mapped ? { tracked: true } : {}),
          ...(mapped?.repeat ? { repeat: mapped.repeat } : {}),
          ...(t.status === "completed" && t.completed ? { completed: t.completed } : {}),
        });
      }
      pageToken = res.data?.nextPageToken ?? undefined;
      if (!pageToken) break;
    }
    return cards;
  });
}

export async function listBoard(
  uid: string,
  calendar: string,
  deps: BoardDeps,
): Promise<{ cards: BoardCard[]; results: AccountResult[] }> {
  const accounts = await deps.repo.list(uid);
  const listIds = listIdsFor(deps.db, uid, calendar) ?? {};
  const index = mappedIndex(deps.db, uid, calendar);

  const results: AccountResult[] = new Array(accounts.length);
  const jobs: { i: number; promise: Promise<BoardCard[]> }[] = [];
  accounts.forEach((a, i) => {
    if (a.needsReconnect) {
      results[i] = { accountId: a.id, ok: false, error: NEEDS_RECONNECT };
      return;
    }
    const tasklist = listIds[a.id];
    if (!tasklist) {
      results[i] = { accountId: a.id, ok: false, error: NOT_PRESENT };
      return;
    }
    jobs.push({ i, promise: fetchAccountCards(uid, a, tasklist, index, deps) });
  });

  const settled = await Promise.allSettled(jobs.map((j) => j.promise));
  const cards: BoardCard[] = [];
  for (let k = 0; k < jobs.length; k++) {
    const { i } = jobs[k];
    const id = accounts[i].id;
    const s = settled[k];
    if (s.status === "fulfilled") {
      results[i] = { accountId: id, ok: true };
      cards.push(...s.value);
    } else if (s.reason instanceof InvalidGrantError) {
      try {
        await deps.repo.markNeedsReconnect(uid, id);
      } catch (e) {
        logErr(deps, e);
      }
      results[i] = { accountId: id, ok: false, error: NEEDS_RECONNECT };
    } else {
      logErr(deps, s.reason);
      results[i] = { accountId: id, ok: false, error: GENERIC_FAILURE };
    }
  }
  return { cards, results };
}
