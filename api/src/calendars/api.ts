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
}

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
          return { accountId: a.id, ok: false, error: err instanceof Error ? err.message : String(err) };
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
