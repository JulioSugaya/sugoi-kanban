import { randomUUID } from "node:crypto";
import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import type { GoogleClients } from "../google/client.js";
import { fanOut, isNotFound, SafeAccountError } from "../google/fanOut.js";
import { ensureListId, type AccountResult } from "../calendars/api.js";
import { isRepeat, isRepeatEvery, onSeries, type Repeat } from "./repeat.js";
import { createNextTask } from "./next.js";
import { COLUMN_IDS, createTaskMapRepo, type ColumnId, type TaskMapEntry } from "./taskMap.js";

export type { AccountResult };

export interface TaskWriteDeps {
  repo: AccountRepo;
  db: Db;
  /** Builds Google clients from a decrypted refresh token. Tests inject a mock. */
  makeClients: (refreshToken: string) => GoogleClients;
  /** Receives only an error class name, never a message. Defaults to console.error. */
  logError?: (errorName: string) => void;
  /** Today (YYYY-MM-DD) in the server's time zone. Tests inject a fixed day. */
  today?: () => string;
}

/** Google's limit for the notes field of a task. */
const DESCRIPTION_MAX_LENGTH = 8192;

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

const NEEDS_DUE = "A repeating task needs a due date";

/** Checks a repeat from a request: undefined stays undefined, anything but day, week, month or year is refused. */
function checkRepeat(v: unknown): Repeat | undefined {
  if (v === undefined) return undefined;
  if (!isRepeat(v)) throw new TaskInputError("Invalid repeat");
  return v;
}

function listIdsFor(db: Db, uid: string, calendar: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT list_ids_json FROM calendars WHERE user_id = ? AND name = ?").get(uid, calendar) as
    | { list_ids_json: string }
    | undefined;
  return r ? (JSON.parse(r.list_ids_json) as Record<string, string>) : undefined;
}

/** The account's list for the calendar; a missing one is created on demand and recorded (repairable state). */
function listIdFor(deps: TaskWriteDeps, uid: string, calendar: string, accountId: string, c: GoogleClients): Promise<string> {
  return ensureListId(deps.db, uid, calendar, accountId, c);
}

/** Checks a repeat step from a request: undefined stays undefined, anything but a whole number 1 to 99 is refused. */
function checkRepeatEvery(v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (!isRepeatEvery(v)) throw new TaskInputError("Invalid repeat");
  return v;
}

function toGoogleNotes(description: unknown): string {
  if (typeof description !== "string") throw new TaskInputError("Invalid description");
  const notes = description.trim();
  if (notes.length > DESCRIPTION_MAX_LENGTH) {
    throw new TaskInputError(`Description must be at most ${DESCRIPTION_MAX_LENGTH} characters`);
  }
  return notes;
}

function requireAssignee(accounts: StoredAccount[], assignee: unknown): StoredAccount {
  const account = accounts.find((a) => a.id === assignee);
  if (!account) throw new TaskInputError("Unknown assignee");
  return account;
}

/** Creates the task in the assignee's account only. */
export async function createTask(
  uid: string,
  input: { calendar: string; title: string; description?: string; due?: string; column: ColumnId; assignee: string; repeat?: Repeat; repeatEvery?: number },
  deps: TaskWriteDeps,
): Promise<{ localId: string; results: AccountResult[] }> {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title) throw new TaskInputError("Title is required");
  if (!isColumn(input.column)) throw new TaskInputError("Invalid column");
  if (typeof input.calendar !== "string" || !input.calendar) throw new TaskInputError("Calendar is required");
  if (input.due !== undefined && typeof input.due !== "string") throw new TaskInputError("Invalid due date");
  const due = input.due ? toGoogleDue(input.due) : undefined;
  const repeat = checkRepeat(input.repeat);
  const every = checkRepeatEvery(input.repeatEvery) ?? 1;
  if (repeat && !due) throw new TaskInputError(NEEDS_DUE);
  const notes = input.description === undefined ? "" : toGoogleNotes(input.description);
  const listIds = listIdsFor(deps.db, uid, input.calendar);
  if (!listIds) throw new TaskInputError(`Unknown calendar "${input.calendar}"`);
  const assignee = requireAssignee(await deps.repo.list(uid), input.assignee);

  const { results, values } = await fanOut(uid, [assignee], deps, (a, c) =>
    insertTask(uid, input.calendar, { title, notes, due, column: input.column }, a, c, deps),
  );

  const localId = randomUUID();
  // When the write failed there is nothing to map; do not record the task.
  if (Object.keys(values).length > 0) {
    createTaskMapRepo(deps.db).put(uid, {
      localId,
      calendar: input.calendar,
      column: input.column,
      googleIds: values,
      ...(repeat && due ? { repeat, repeatStart: due.slice(0, 10), ...(every > 1 ? { repeatEvery: every } : {}) } : {}),
    });
  }
  return { localId, results };
}

/** Inserts the task in one account and returns its Google id. */
export async function insertTask(
  uid: string,
  calendar: string,
  task: { title: string; notes: string; due?: string; column: ColumnId },
  account: StoredAccount,
  c: GoogleClients,
  deps: TaskWriteDeps,
): Promise<string> {
  const tasklist = await listIdFor(deps, uid, calendar, account.id, c);
  const res = await c.tasks.tasks.insert({
    tasklist,
    requestBody: {
      title: task.title,
      ...(task.notes ? { notes: task.notes } : {}),
      ...(task.due ? { due: task.due } : {}),
      status: toGoogleStatus(task.column),
    },
  });
  const id = res.data?.id;
  if (!id) throw new SafeAccountError("Google returned no task id");
  return id;
}

export interface TaskPatch {
  title?: string;
  description?: string;
  due?: string | null;
  column?: ColumnId;
  /** Account id. Changing it moves the task, which needs title, description and due as well. */
  assignee?: string;
  /** null stops a repeating task. */
  repeat?: Repeat | null;
  /** Each step of the series (1 to 99). Sent with a repeat, it defaults to 1; left out, the task's number stays. */
  repeatEvery?: number;
}

/** Updates the task where it lives, or moves it when the patch names another assignee. */
export async function updateTask(
  uid: string,
  localId: string,
  patch: TaskPatch,
  deps: TaskWriteDeps,
): Promise<{ results: AccountResult[] }> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  if (!entry) throw new TaskNotFoundError();

  const body: {
    title?: string;
    notes?: string;
    due?: string | null;
    status?: "needsAction" | "completed";
    completed?: null;
  } = {};
  if (patch.title !== undefined) {
    const t = typeof patch.title === "string" ? patch.title.trim() : "";
    if (!t) throw new TaskInputError("Title cannot be empty");
    body.title = t;
  }
  if (patch.description !== undefined) body.notes = toGoogleNotes(patch.description);
  if (patch.due !== undefined) {
    if (patch.due !== null && typeof patch.due !== "string") throw new TaskInputError("Invalid due date");
    body.due = patch.due === null ? null : toGoogleDue(patch.due);
  }
  if (patch.column !== undefined) {
    if (!isColumn(patch.column)) throw new TaskInputError("Invalid column");
    body.status = toGoogleStatus(patch.column);
    if (body.status === "needsAction") body.completed = null;
  }

  // The repeat lives only in the app. Its series restarts from a new due date; the record knows the due date only
  // while the task repeats (as repeatStart), so starting to repeat needs the due date in the same patch.
  const repeat = patch.repeat === undefined ? entry.repeat : patch.repeat === null ? undefined : checkRepeat(patch.repeat);
  const sentEvery = checkRepeatEvery(patch.repeatEvery);
  const oldEvery = entry.repeatEvery ?? 1;
  const every = sentEvery ?? (patch.repeat === undefined ? oldEvery : 1);
  const knownDue = body.due !== undefined ? body.due : entry.repeatStart;
  if (repeat && !knownDue) throw new TaskInputError(NEEDS_DUE);
  // The edit form always sends the due date: one that is already a date of the same series keeps its start, so a
  // series from the 31st still returns to the 31st after its February task was edited.
  const day = knownDue?.slice(0, 10);
  const keepsStart = repeat === entry.repeat && entry.repeatStart && day && onSeries(entry.repeatStart, day, repeat!, every);
  const repeatStart = repeat && day ? (keepsStart ? entry.repeatStart : day) : undefined;
  const withRepeat = (e: TaskMapEntry): TaskMapEntry => {
    const { repeat: _r, repeatStart: _s, repeatEvery: _e, ...rest } = e;
    return repeat && repeatStart ? { ...rest, repeat, repeatStart, ...(every > 1 ? { repeatEvery: every } : {}) } : rest;
  };
  const repeatChanged = repeat !== entry.repeat || repeatStart !== entry.repeatStart || (repeat !== undefined && every !== oldEvery);

  const accounts = await deps.repo.list(uid);
  const owners = accounts.filter((a) => entry.googleIds[a.id]);
  const patchCopy = async (a: StoredAccount, c: GoogleClients) => {
    const tasklist = await listIdFor(deps, uid, entry.calendar, a.id, c);
    await c.tasks.tasks.patch({ tasklist, task: entry.googleIds[a.id], requestBody: body });
    return entry.googleIds[a.id];
  };

  const assignee = patch.assignee === undefined ? undefined : requireAssignee(accounts, patch.assignee);
  if (!assignee || (owners.length === 1 && owners[0].id === assignee.id)) {
    if (Object.keys(body).length === 0) {
      if (!repeatChanged) throw new TaskInputError("Nothing to update");
      map.mutate(uid, localId, withRepeat);
      return { results: [] };
    }
    const { results } = await fanOut(uid, owners, deps, patchCopy);
    const column = patch.column;
    if (results.some((r) => r.ok)) {
      map.mutate(uid, localId, (e) => withRepeat(column === undefined ? e : { ...e, column }));
      if (column === "done") await startNextTask(uid, localId, deps);
    }
    return { results };
  }

  // Move: write the assignee's copy first and delete the others only once it exists, so a failure never loses the task.
  const { title, notes, due } = body;
  if (title === undefined || notes === undefined || due === undefined) {
    throw new TaskInputError("Changing the assignee needs the title, description and due date");
  }
  const column = patch.column ?? entry.column;
  const { results, values } = await fanOut(uid, [assignee], deps, (a, c) =>
    entry.googleIds[a.id]
      ? patchCopy(a, c)
      : insertTask(uid, entry.calendar, { title, notes, due: due ?? undefined, column }, a, c, deps),
  );
  if (!results[0].ok) return { results };
  map.mutate(uid, localId, (e) => withRepeat({ ...e, column, googleIds: { ...e.googleIds, ...values } }));
  const others = owners.filter((a) => a.id !== assignee.id);
  const deleted = await deleteCopies(uid, localId, entry, others, deps);
  if (patch.column === "done") await startNextTask(uid, localId, deps);
  return { results: [...results, ...deleted] };
}

/** After a move to Done: reads the task back from Google and creates the next one if it repeats. Never throws. */
async function startNextTask(uid: string, localId: string, deps: TaskWriteDeps): Promise<void> {
  const entry = createTaskMapRepo(deps.db).get(uid, localId);
  if (!entry?.repeat || entry.nextId) return;
  const owner = (await deps.repo.list(uid)).find((a) => entry.googleIds[a.id] && !a.needsReconnect);
  if (!owner) return;
  const { values } = await fanOut(uid, [owner], deps, async (a, c) => {
    const tasklist = await listIdFor(deps, uid, entry.calendar, a.id, c);
    return (await c.tasks.tasks.get({ tasklist, task: entry.googleIds[a.id] })).data;
  });
  const task = values[owner.id];
  if (!task?.due) return;
  await createNextTask(uid, localId, { accountId: owner.id, title: task.title ?? "", notes: task.notes ?? undefined, due: task.due }, deps);
}

/**
 * Deletes the task from the given accounts and drops their ids from the task map. An id whose delete failed is
 * kept, so the delete can be retried.
 */
async function deleteCopies(
  uid: string,
  localId: string,
  entry: TaskMapEntry,
  accounts: StoredAccount[],
  deps: TaskWriteDeps,
): Promise<AccountResult[]> {
  const { results } = await fanOut(uid, accounts, deps, async (a, c) => {
    const tasklist = await listIdFor(deps, uid, entry.calendar, a.id, c);
    try {
      await c.tasks.tasks.delete({ tasklist, task: entry.googleIds[a.id] });
    } catch (err) {
      if (!isNotFound(err)) throw err; // 404: already gone, counts as deleted
    }
  });
  const gone = new Set(results.filter((r) => r.ok).map((r) => r.accountId));
  // mutate re-reads the entry, so a change made while Google was being called is not overwritten.
  createTaskMapRepo(deps.db).mutate(uid, localId, (cur) => ({
    ...cur,
    googleIds: Object.fromEntries(Object.entries(cur.googleIds).filter(([id]) => !gone.has(id))),
  }));
  return results;
}

export async function deleteTask(
  uid: string,
  localId: string,
  deps: TaskWriteDeps,
): Promise<{ results: AccountResult[] }> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  if (!entry) throw new TaskNotFoundError();

  const accounts = await deps.repo.list(uid);
  const owners = accounts.filter((a) => entry.googleIds[a.id]);
  const results = await deleteCopies(uid, localId, entry, owners, deps);
  // Keep only ids that can still be retried; those of accounts no longer connected are dropped.
  const connected = new Set(accounts.map((a) => a.id));
  map.mutate(uid, localId, (cur) => {
    const left = Object.entries(cur.googleIds).filter(([id]) => connected.has(id));
    return left.length === 0 ? null : { ...cur, googleIds: Object.fromEntries(left) };
  });
  return { results };
}
