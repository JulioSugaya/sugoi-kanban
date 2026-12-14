import { randomUUID } from "node:crypto";
import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import { InvalidGrantError, withGoogle, type GoogleClients } from "../google/client.js";
import type { AccountResult } from "../calendars/api.js";
import { COLUMN_IDS, createTaskMapRepo, type ColumnId } from "./taskMap.js";

export type { AccountResult };

export interface TaskWriteDeps {
  repo: AccountRepo;
  db: Db;
  /** Builds Google clients from a decrypted refresh token. Tests inject a mock. */
  makeClients: (refreshToken: string) => GoogleClients;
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
      await deps.repo.markNeedsReconnect(uid, id);
      results.push({ accountId: id, ok: false, error: "needs reconnect" });
    } else {
      const msg = s.reason instanceof Error ? s.reason.message : String(s.reason);
      results.push({ accountId: id, ok: false, error: msg });
    }
  }
  return { results, values };
}

function requireListId(listIds: Record<string, string> | undefined, accountId: string, calendar: string): string {
  const id = listIds?.[accountId];
  if (!id) throw new Error(`No list id recorded for calendar "${calendar}"`);
  return id;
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
  const listIds = listIdsFor(deps.db, uid, input.calendar);
  if (!listIds) throw new TaskInputError(`Unknown calendar "${input.calendar}"`);

  const accounts = await deps.repo.list(uid);
  const { results, values } = await fanOut(uid, accounts, deps, async (a, c) => {
    const tasklist = requireListId(listIds, a.id, input.calendar);
    const res = await c.tasks.tasks.insert({
      tasklist,
      requestBody: { title, ...(input.due ? { due: input.due } : {}), status: toGoogleStatus(input.column) },
    });
    const id = res.data?.id;
    if (!id) throw new Error("Google returned no task id");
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
  patch: { title?: string; due?: string; column?: ColumnId },
  deps: TaskWriteDeps,
): Promise<{ results: AccountResult[] }> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  if (!entry) throw new TaskNotFoundError();

  const body: { title?: string; due?: string; status?: "needsAction" | "completed"; completed?: null } = {};
  if (patch.title !== undefined) {
    const t = typeof patch.title === "string" ? patch.title.trim() : "";
    if (!t) throw new TaskInputError("Title cannot be empty");
    body.title = t;
  }
  if (patch.due !== undefined) {
    if (typeof patch.due !== "string") throw new TaskInputError("Invalid due date");
    body.due = patch.due;
  }
  if (patch.column !== undefined) {
    if (!isColumn(patch.column)) throw new TaskInputError("Invalid column");
    body.status = toGoogleStatus(patch.column);
    if (body.status === "needsAction") body.completed = null;
  }
  if (Object.keys(body).length === 0) throw new TaskInputError("Nothing to update");

  const listIds = listIdsFor(deps.db, uid, entry.calendar);
  const accounts = await deps.repo.list(uid);
  const { results } = await fanOut(uid, accounts, deps, async (a, c) => {
    const tasklist = requireListId(listIds, a.id, entry.calendar);
    const task = entry.googleIds[a.id];
    if (!task) throw new Error("Task not present in this account");
    await c.tasks.tasks.patch({ tasklist, task, requestBody: body });
  });

  if (patch.column !== undefined && results.some((r) => r.ok)) map.setColumn(uid, localId, patch.column);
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
    if (!task) return; // never created in this account: nothing to delete
    const tasklist = requireListId(listIds, a.id, entry.calendar);
    await c.tasks.tasks.delete({ tasklist, task });
  });

  // Keep ids of accounts whose delete failed so a retry can still reach them.
  const remaining: Record<string, string> = {};
  for (const r of results) {
    const id = entry.googleIds[r.accountId];
    if (!r.ok && id) remaining[r.accountId] = id;
  }
  if (Object.keys(remaining).length === 0) map.remove(uid, localId);
  else map.setGoogleIds(uid, localId, remaining);
  return { results };
}
