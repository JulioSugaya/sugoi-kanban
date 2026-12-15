import { randomUUID } from "node:crypto";
import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import { InvalidGrantError, withGoogle, type GoogleClients } from "../google/client.js";
import { ensureListId, type AccountResult } from "../calendars/api.js";
import { COLUMN_IDS, createTaskMapRepo, type ColumnId } from "./taskMap.js";

export type { AccountResult };

export interface TaskWriteDeps {
  repo: AccountRepo;
  db: Db;
  /** Builds Google clients from a decrypted refresh token. Tests inject a mock. */
  makeClients: (refreshToken: string) => GoogleClients;
  /** Receives only an error class name, never a message. Defaults to console.error. */
  logError?: (errorName: string) => void;
}

/** An error whose message is ours (no Google or secret content) and safe to return to the client. */
class SafeAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafeAccountError";
  }
}

const NOT_PRESENT = "task not present in this account";
const GENERIC_FAILURE = "Google request failed";

function isNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  return e.code === 404 || e.status === 404 || e.response?.status === 404;
}

export class TaskInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TaskInputError";
  }
}

export class TaskNotFoundError extends Error {
  constructor(message = "Task not found") {
    super(message);
    this.name = "TaskNotFoundError";
  }
}

// Mirrors toGoogleStatus in shared/status.ts (api/tsconfig rootDir is src/, so shared/ is not imported here;
// a test pins the two together).
export function toGoogleStatus(column: ColumnId): "needsAction" | "completed" {
  return column === "done" ? "completed" : "needsAction";
}

function isColumn(v: unknown): v is ColumnId {
  return typeof v === "string" && (COLUMN_IDS as readonly string[]).includes(v);
}

/**
 * Google Tasks only accepts RFC 3339 timestamps for `due` and keeps just the date part, while the web date
 * input gives YYYY-MM-DD. Accepts either form and returns midnight UTC of the given date.
 */
function toGoogleDue(due: string): string {
  const day = /^(\d{4}-\d{2}-\d{2})(T.*)?$/.exec(due)?.[1];
  const midnight = new Date(`${day}T00:00:00.000Z`);
  // The round trip rejects impossible dates such as 2026-02-30, which Date would roll over.
  if (!day || Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) {
    throw new TaskInputError("Invalid due date");
  }
  return midnight.toISOString();
}

function listIdsFor(db: Db, uid: string, calendar: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT list_ids_json FROM calendars WHERE user_id = ? AND name = ?").get(uid, calendar) as
    | { list_ids_json: string }
    | undefined;
  return r ? (JSON.parse(r.list_ids_json) as Record<string, string>) : undefined;
}

/**
 * Runs `op` for every account with Promise.allSettled. Failures are reported per account; invalid_grant also
 * marks the account needs_reconnect. Returns the results plus each successful op's value.
 */
async function fanOut<T>(
  uid: string,
  accounts: StoredAccount[],
  deps: TaskWriteDeps,
  op: (account: StoredAccount, clients: GoogleClients) => Promise<T>,
): Promise<{ results: AccountResult[]; values: Record<string, T> }> {
  const settled = await Promise.allSettled(
    accounts.map(async (a) => {
      const rt = await deps.repo.getRefreshToken(uid, a.id);
      return withGoogle(deps.makeClients(rt), (c) => op(a, c));
    }),
  );
  const results: AccountResult[] = [];
  const values: Record<string, T> = {};
  for (let i = 0; i < accounts.length; i++) {
    const id = accounts[i].id;
    const s = settled[i];
    if (s.status === "fulfilled") {
      results.push({ accountId: id, ok: true });
      values[id] = s.value;
    } else if (s.reason instanceof InvalidGrantError) {
      try {
        await deps.repo.markNeedsReconnect(uid, id);
      } catch (e) {
        logErr(deps, e);
      }
      results.push({ accountId: id, ok: false, error: "needs reconnect" });
    } else if (s.reason instanceof SafeAccountError) {
      results.push({ accountId: id, ok: false, error: s.reason.message });
    } else {
      logErr(deps, s.reason);
      results.push({ accountId: id, ok: false, error: GENERIC_FAILURE });
    }
  }
  return { results, values };
}

function logErr(deps: TaskWriteDeps, err: unknown): void {
  const name = err instanceof Error ? err.name : typeof err;
  (deps.logError ?? ((n) => console.error(`task fan-out failure: ${n}`)))(name);
}

/** The account's list for the calendar; a missing one is created on demand and recorded (repairable state). */
function listIdFor(deps: TaskWriteDeps, uid: string, calendar: string, accountId: string, c: GoogleClients): Promise<string> {
  return ensureListId(deps.db, uid, calendar, accountId, c);
}

export async function createTask(
  uid: string,
  input: { calendar: string; title: string; due?: string; column: ColumnId },
  deps: TaskWriteDeps,
): Promise<{ localId: string; results: AccountResult[] }> {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new TaskInputError("Title is required");
  if (!isColumn(input.column)) throw new TaskInputError("Invalid column");
  if (typeof input.calendar !== "string" || !input.calendar) throw new TaskInputError("Calendar is required");
  if (input.due !== undefined && typeof input.due !== "string") throw new TaskInputError("Invalid due date");
  const due = input.due ? toGoogleDue(input.due) : undefined;
  const listIds = listIdsFor(deps.db, uid, input.calendar);
  if (!listIds) throw new TaskInputError(`Unknown calendar "${input.calendar}"`);

  const accounts = await deps.repo.list(uid);
  const { results, values } = await fanOut(uid, accounts, deps, async (a, c) => {
    const tasklist = await listIdFor(deps, uid, input.calendar, a.id, c);
    const res = await c.tasks.tasks.insert({
      tasklist,
      requestBody: { title, ...(due ? { due } : {}), status: toGoogleStatus(input.column) },
    });
    const id = res.data?.id;
    if (!id) throw new SafeAccountError("Google returned no task id");
    return id;
  });

  const localId = randomUUID();
  // With no successful account there is nothing to map; do not record the task.
  if (Object.keys(values).length > 0) {
    createTaskMapRepo(deps.db).put(uid, { localId, calendar: input.calendar, column: input.column, googleIds: values });
  }
  return { localId, results };
}

export async function updateTask(
  uid: string,
  localId: string,
  patch: { title?: string; due?: string | null; column?: ColumnId },
  deps: TaskWriteDeps,
): Promise<{ results: AccountResult[] }> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  if (!entry) throw new TaskNotFoundError();

  const body: { title?: string; due?: string | null; status?: "needsAction" | "completed"; completed?: null } = {};
  if (patch.title !== undefined) {
    const t = typeof patch.title === "string" ? patch.title.trim() : "";
    if (!t) throw new TaskInputError("Title cannot be empty");
    body.title = t;
  }
  if (patch.due !== undefined) {
    if (patch.due !== null && typeof patch.due !== "string") throw new TaskInputError("Invalid due date");
    body.due = patch.due === null ? null : toGoogleDue(patch.due);
  }
  if (patch.column !== undefined) {
    if (!isColumn(patch.column)) throw new TaskInputError("Invalid column");
    body.status = toGoogleStatus(patch.column);
    if (body.status === "needsAction") body.completed = null;
  }
  if (Object.keys(body).length === 0) throw new TaskInputError("Nothing to update");

  const accounts = await deps.repo.list(uid);
  const { results } = await fanOut(uid, accounts, deps, async (a, c) => {
    const task = entry.googleIds[a.id];
    if (!task) throw new SafeAccountError(NOT_PRESENT);
    const tasklist = await listIdFor(deps, uid, entry.calendar, a.id, c);
    await c.tasks.tasks.patch({ tasklist, task, requestBody: body });
  });

  const column = patch.column;
  if (column !== undefined && results.some((r) => r.ok)) {
    map.mutate(uid, localId, (e) => ({ ...e, column }));
  }
  return { results };
}

export async function deleteTask(
  uid: string,
  localId: string,
  deps: TaskWriteDeps,
): Promise<{ results: AccountResult[] }> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  if (!entry) throw new TaskNotFoundError();

  const listIds = listIdsFor(deps.db, uid, entry.calendar);
  const accounts = await deps.repo.list(uid);
  const { results } = await fanOut(uid, accounts, deps, async (a, c) => {
    const task = entry.googleIds[a.id];
    const recorded = listIds?.[a.id];
    if (!task && !recorded) throw new SafeAccountError(NOT_PRESENT);
    if (!task) return; // never created in this account: nothing to delete
    const tasklist = recorded ?? (await listIdFor(deps, uid, entry.calendar, a.id, c));
    try {
      await c.tasks.tasks.delete({ tasklist, task });
    } catch (err) {
      if (!isNotFound(err)) throw err; // 404: already gone, counts as deleted
    }
  });

  // Re-read inside a transaction. Keep ids only for accounts whose delete failed in a retryable way; ids of
  // accounts that succeeded, were not present, or are no longer connected (not in results) are dropped.
  const retry = new Set(results.filter((r) => !r.ok && r.error !== NOT_PRESENT).map((r) => r.accountId));
  map.mutate(uid, localId, (cur) => {
    const remaining: Record<string, string> = {};
    for (const [acct, gid] of Object.entries(cur.googleIds)) if (retry.has(acct)) remaining[acct] = gid;
    return Object.keys(remaining).length === 0 ? null : { ...cur, googleIds: remaining };
  });
  return { results };
}
