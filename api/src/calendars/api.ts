import type { AccountRepo } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
import { COLOR_RE, InvalidColorError } from "../accounts/api.js";
import { createTaskMapRepo } from "../tasks/taskMap.js";
import { fanOut, isNotFound } from "../google/fanOut.js";
import { createGoogleClients, InvalidGrantError, withGoogle, type GoogleClients } from "../google/client.js";

// Mirrors AccountResult in shared/types.ts (api/tsconfig rootDir is src/, so shared/ is not imported here).
export interface AccountResult {
  accountId: string;
  ok: boolean;
  error?: string;
}

export interface CalendarDeps {
  repo: AccountRepo;
  db: Db;
  /** Builds Google clients from a decrypted refresh token. Tests inject a mock; production wires createGoogleClients. */
  makeClients: (refreshToken: string) => GoogleClients;
  /** Receives only an error class name, never a message. Defaults to console.error. */
  logError?: (errorName: string) => void;
}

const GENERIC_FAILURE = "Google request failed";
export const DEFAULT_CALENDAR_COLOR = "#0b66d8";

// Mirrors CalendarSummary in shared/types.ts (api/tsconfig rootDir is src/, so shared/ is not imported here).
export interface CalendarSummary {
  name: string;
  color: string;
}

export class CalendarNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarNameError";
  }
}

export class CalendarNotFoundError extends Error {
  constructor() {
    super("Calendar not found");
    this.name = "CalendarNotFoundError";
  }
}

/** Production helper: makeClients bound to OAuth client credentials. */
export function googleClientFactory(oauth: { clientId: string; clientSecret: string }): CalendarDeps["makeClients"] {
  return (rt) => createGoogleClients(rt, oauth);
}

/** The user's app calendars with their colors, sorted by name. */
export async function listCalendars(uid: string, deps: Pick<CalendarDeps, "db">): Promise<CalendarSummary[]> {
  const rows = deps.db.prepare("SELECT name, color FROM calendars WHERE user_id = ? ORDER BY name").all(uid) as {
    name: string;
    color: string | null;
  }[];
  return rows.map((r) => ({ name: r.name, color: r.color ?? DEFAULT_CALENDAR_COLOR }));
}

function requireColor(color: unknown): string {
  if (typeof color !== "string" || !COLOR_RE.test(color)) throw new InvalidColorError();
  return color;
}

/** Names of the user's app calendars. */
export async function listAppCalendars(uid: string, deps: Pick<CalendarDeps, "db">): Promise<string[]> {
  return (deps.db.prepare("SELECT name FROM calendars WHERE user_id = ? ORDER BY name").all(uid) as { name: string }[]).map(
    (r) => r.name,
  );
}

// Names being created right now, so two concurrent requests cannot both pass the duplicate check.
const inFlight = new Set<string>();

/**
 * Creates a Google Tasks list titled `name` in every account and records the list ids of the accounts that
 * succeeded. Empty and duplicate names are rejected before any Google call.
 */
export async function createAppCalendar(
  uid: string,
  rawName: unknown,
  deps: CalendarDeps,
  rawColor?: unknown,
): Promise<{ name: string; results: AccountResult[] }> {
  const color = rawColor === undefined ? null : requireColor(rawColor);
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name) throw new CalendarNameError("Calendar name is required");
  const lower = name.toLowerCase();
  const existing = await listAppCalendars(uid, deps);
  const lockKey = `${uid}\u0000${lower}`;
  if (existing.some((n) => n.toLowerCase() === lower) || inFlight.has(lockKey)) {
    throw new CalendarNameError(`A calendar named "${name}" already exists`);
  }
  inFlight.add(lockKey);
  try {
    const accounts = await deps.repo.list(uid);
    const listIds: Record<string, string> = {};
    const results = await Promise.all(
      accounts.map(async (a): Promise<AccountResult> => {
        try {
          const rt = await deps.repo.getRefreshToken(uid, a.id);
          const res = await withGoogle(deps.makeClients(rt), (c) =>
            c.tasks.tasklists.insert({ requestBody: { title: name } }),
          );
          const id = res.data?.id;
          if (!id) throw new Error("Google returned no list id");
          listIds[a.id] = id;
          return { accountId: a.id, ok: true };
        } catch (err) {
          if (err instanceof InvalidGrantError) await deps.repo.markNeedsReconnect(uid, a.id);
          // The raw message can carry Google/Gaxios detail: log the class name only, return a fixed message.
          const name = err instanceof Error ? err.name : typeof err;
          (deps.logError ?? ((n) => console.error(`calendar create failure: ${n}`)))(name);
          return { accountId: a.id, ok: false, error: GENERIC_FAILURE };
        }
      }),
    );
    // With no successful account there is nothing to attach the calendar to; do not list it.
    if (Object.keys(listIds).length > 0) {
      deps.db
        .prepare("INSERT INTO calendars (user_id, name, list_ids_json, color) VALUES (?, ?, ?, ?)")
        .run(uid, name, JSON.stringify(listIds), color);
    }
    return { name, results };
  } finally {
    inFlight.delete(lockKey);
  }
}

function readListIds(db: Db, uid: string, calendar: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT list_ids_json FROM calendars WHERE user_id = ? AND name = ?").get(uid, calendar) as
    | { list_ids_json: string }
    | undefined;
  return r ? (JSON.parse(r.list_ids_json) as Record<string, string>) : undefined;
}

export async function setCalendarColor(uid: string, calendar: string, color: unknown, deps: Pick<CalendarDeps, "db">): Promise<void> {
  const r = deps.db.prepare("UPDATE calendars SET color = ? WHERE user_id = ? AND name = ?").run(requireColor(color), uid, calendar);
  if (r.changes === 0) throw new CalendarNotFoundError();
}

/**
 * Renames the calendar's list in every account that has one. The app takes the new name as soon as one account
 * did (it finds lists by id, not title); renaming to the current name is allowed, to retry the others.
 */
export async function renameCalendar(
  uid: string,
  calendar: string,
  rawName: unknown,
  deps: CalendarDeps,
): Promise<{ results: AccountResult[] }> {
  const listIds = readListIds(deps.db, uid, calendar);
  if (!listIds) throw new CalendarNotFoundError();
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!name) throw new CalendarNameError("Calendar name is required");
  const lower = name.toLowerCase();
  const others = (await listAppCalendars(uid, deps)).filter((n) => n !== calendar);
  const lockKey = `${uid}\u0000${lower}`;
  if (others.some((n) => n.toLowerCase() === lower) || inFlight.has(lockKey)) {
    throw new CalendarNameError(`A calendar named "${name}" already exists`);
  }
  inFlight.add(lockKey);
  try {
    const accounts = (await deps.repo.list(uid)).filter((a) => listIds[a.id]);
    const { results, values } = await fanOut(uid, accounts, deps, async (a, c) => {
      try {
        await c.tasks.tasklists.patch({ tasklist: listIds[a.id], requestBody: { title: name } });
        return "renamed";
      } catch (err) {
        if (isNotFound(err)) return "gone";
        throw err;
      }
    });
    if (results.length > 0 && !results.some((r) => r.ok)) return { results };
    const { db } = deps;
    db.transaction(() => {
      // A list that is gone from Google is forgotten, so the next write to that account creates it again.
      const kept = Object.entries(readListIds(db, uid, calendar) ?? {}).filter(([id]) => values[id] !== "gone");
      db.prepare("UPDATE calendars SET name = ?, list_ids_json = ? WHERE user_id = ? AND name = ?").run(
        name,
        JSON.stringify(Object.fromEntries(kept)),
        uid,
        calendar,
      );
      db.prepare("UPDATE task_map SET calendar = ? WHERE user_id = ? AND calendar = ?").run(name, uid, calendar);
    })();
    return { results };
  } finally {
    inFlight.delete(lockKey);
  }
}

/**
 * Permanently deletes the calendar's list, with every task in it, from each account that has one. Only list ids
 * the app recorded are touched. While an account fails, the calendar stays with that account's list and tasks,
 * so deleting again retries.
 */
export async function deleteCalendar(uid: string, calendar: string, deps: CalendarDeps): Promise<{ results: AccountResult[] }> {
  const listIds = readListIds(deps.db, uid, calendar);
  if (!listIds) throw new CalendarNotFoundError();
  const accounts = (await deps.repo.list(uid)).filter((a) => listIds[a.id]);
  const { results } = await fanOut(uid, accounts, deps, async (a, c) => {
    try {
      await c.tasks.tasklists.delete({ tasklist: listIds[a.id] });
    } catch (err) {
      if (!isNotFound(err)) throw err; // 404: already gone, counts as deleted
    }
  });
  const { db } = deps;
  const failed = new Set(results.filter((r) => !r.ok).map((r) => r.accountId));
  const onlyFailed = (byAccount: Record<string, string>) =>
    Object.fromEntries(Object.entries(byAccount).filter(([id]) => failed.has(id)));
  db.transaction(() => {
    const map = createTaskMapRepo(db);
    const rows = db.prepare("SELECT local_id FROM task_map WHERE user_id = ? AND calendar = ?").all(uid, calendar) as {
      local_id: string;
    }[];
    for (const { local_id } of rows) {
      map.mutate(uid, local_id, (e) => {
        const googleIds = onlyFailed(e.googleIds);
        return Object.keys(googleIds).length === 0 ? null : { ...e, googleIds };
      });
    }
    if (failed.size === 0) {
      db.prepare("DELETE FROM calendars WHERE user_id = ? AND name = ?").run(uid, calendar);
    } else {
      db.prepare("UPDATE calendars SET list_ids_json = ? WHERE user_id = ? AND name = ?").run(
        JSON.stringify(onlyFailed(listIds)),
        uid,
        calendar,
      );
    }
  })();
  return { results };
}

// Creations in progress, so two concurrent writes do not both create a list for the same account and calendar.
const listCreations = new Map<string, Promise<string>>();

/**
 * Returns the Google list id of `calendar` in `accountId`, creating the list (and recording its id) when
 * none is recorded. The read-modify-write of list_ids_json is synchronous, so it cannot interleave.
 */
export async function ensureListId(
  db: Db,
  uid: string,
  calendar: string,
  accountId: string,
  clients: GoogleClients,
): Promise<string> {
  const known = readListIds(db, uid, calendar)?.[accountId];
  if (known) return known;
  const key = `${uid}\u0000${calendar}\u0000${accountId}`;
  const running = listCreations.get(key);
  if (running) return running;
  const p = (async () => {
    const res = await clients.tasks.tasklists.insert({ requestBody: { title: calendar } });
    const id = res.data?.id;
    if (!id) throw new Error("Google returned no list id");
    const cur = readListIds(db, uid, calendar);
    if (cur) {
      cur[accountId] = id;
      db.prepare("UPDATE calendars SET list_ids_json = ? WHERE user_id = ? AND name = ?").run(JSON.stringify(cur), uid, calendar);
    }
    return id;
  })();
  listCreations.set(key, p);
  try {
    return await p;
  } finally {
    listCreations.delete(key);
  }
}

/**
 * Creates, in a newly linked account, the Tasks list of every existing app calendar of the user. Failures
 * are reported per calendar and never thrown: a missing list is repaired on demand by the task writes.
 */
export async function backfillAccountLists(uid: string, accountId: string, deps: CalendarDeps): Promise<AccountResult[]> {
  const names = await listAppCalendars(uid, deps);
  const out: AccountResult[] = [];
  let clients: GoogleClients | undefined;
  for (const name of names) {
    try {
      clients ??= deps.makeClients(await deps.repo.getRefreshToken(uid, accountId));
      const c = clients;
      await withGoogle(c, () => ensureListId(deps.db, uid, name, accountId, c));
      out.push({ accountId, ok: true });
    } catch (err) {
      if (err instanceof InvalidGrantError) await deps.repo.markNeedsReconnect(uid, accountId);
      const n = err instanceof Error ? err.name : typeof err;
      (deps.logError ?? ((x) => console.error(`calendar backfill failure: ${x}`)))(n);
      out.push({ accountId, ok: false, error: GENERIC_FAILURE });
    }
  }
  return out;
}
