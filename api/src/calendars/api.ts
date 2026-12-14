import type { AccountRepo } from "../db/accounts.js";
import type { Db } from "../db/schema.js";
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

export class CalendarNameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarNameError";
  }
}

/** Production helper: makeClients bound to OAuth client credentials. */
export function googleClientFactory(oauth: { clientId: string; clientSecret: string }): CalendarDeps["makeClients"] {
  return (rt) => createGoogleClients(rt, oauth);
}

/** Names of the user's app calendars (the dropdown source). */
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
): Promise<{ name: string; results: AccountResult[] }> {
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
        .prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES (?, ?, ?)")
        .run(uid, name, JSON.stringify(listIds));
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
