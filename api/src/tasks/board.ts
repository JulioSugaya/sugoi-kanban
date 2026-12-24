import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import type { AccountResult } from "../calendars/api.js";
import { InvalidGrantError, withGoogle, type GoogleClients } from "../google/client.js";
import type { ColumnId } from "./taskMap.js";
import { isRepeat, type Repeat } from "./repeat.js";
import { createNextTask, type DoneTask } from "./next.js";
import { createTaskMapRepo, everyOf } from "./taskMap.js";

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
  /** Each step of a repeating task's series, in units of `repeat`; present only above 1. */
  repeatEvery?: number;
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
interface Mapped {
  localId: string;
  column: ColumnId;
  repeat?: Repeat;
  repeatEvery?: number;
  /** True once the next task of a repeating one was created or is being created. */
  hasNext: boolean;
}

function mappedIndex(db: Db, uid: string, calendar: string): Map<string, Mapped> {
  const rows = db
    .prepare('SELECT local_id, "column", google_ids_json, repeat, next_id, repeat_every FROM task_map WHERE user_id = ? AND calendar = ?')
    .all(uid, calendar) as {
    local_id: string;
    column: string;
    google_ids_json: string;
    repeat: string | null;
    next_id: string | null;
    repeat_every: string | number | null;
  }[];
  const idx = new Map<string, Mapped>();
  for (const r of rows) {
    const ids = JSON.parse(r.google_ids_json) as Record<string, string>;
    const entry: Mapped = {
      localId: r.local_id,
      column: r.column as ColumnId,
      ...(isRepeat(r.repeat) ? { repeat: r.repeat, ...everyOf(r.repeat_every) } : {}),
      hasNext: r.next_id !== null,
    };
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
  /** Receives the app's tasks that Google reports as completed and that still need something done. */
  finished: Finished[],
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
        // Only what still needs doing: showing it as done, or creating the next task. Old done tasks cost nothing.
        if (mapped && t.status === "completed" && (mapped.column !== "done" || (mapped.repeat && !mapped.hasNext))) {
          finished.push({
            localId: mapped.localId,
            readColumn: mapped.column,
            accountId: a.id,
            title: t.title ?? "",
            notes: t.notes ?? undefined,
            due: t.due ?? "",
            ...(t.completed ? { completed: t.completed } : {}),
          });
        }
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
          ...(mapped?.repeat ? { repeat: mapped.repeat, ...(mapped.repeatEvery ? { repeatEvery: mapped.repeatEvery } : {}) } : {}),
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
  const finished: Finished[] = [];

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
    jobs.push({ i, promise: fetchAccountCards(uid, a, tasklist, index, deps, finished) });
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
  await applyFinished(uid, finished, cards, deps);
  return { cards, results };
}

/** An app task that Google reports as completed, with the column the app had for it when Google was read. */
type Finished = DoneTask & { localId: string; readColumn: ColumnId };

/**
 * Tasks ticked off outside the app (for example in the Google Tasks app): shows them as done, records that, and
 * creates the next task of a repeating one. Its cards are added to `cards`.
 */
async function applyFinished(uid: string, finished: Finished[], cards: BoardCard[], deps: BoardDeps): Promise<void> {
  const map = createTaskMapRepo(deps.db);
  for (const f of finished) {
    if (f.readColumn !== "done") {
      // Only if the task is still where it was when Google was read: someone may have moved it since.
      map.mutate(uid, f.localId, (e) => (e.column === f.readColumn ? { ...e, column: "done" } : e));
      for (const c of cards) if (c.id === f.localId) c.column = "done";
    }
    if (!f.due) continue;
    const next = await createNextTask(uid, f.localId, f, deps);
    if (next) cards.push(next);
  }
}
