import type { AccountResult } from "../calendars/api.js";
import type { AccountRepo, StoredAccount } from "../db/accounts.js";
import { InvalidGrantError, withGoogle, type GoogleClients } from "./client.js";

export interface FanOutDeps {
  repo: AccountRepo;
  /** Builds Google clients from a decrypted refresh token. */
  makeClients: (refreshToken: string) => GoogleClients;
  /** Receives only an error class name, never a message. Defaults to console.error. */
  logError?: (errorName: string) => void;
}

/** An error whose message is ours (no Google or secret content) and safe to return to the client. */
export class SafeAccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafeAccountError";
  }
}

const GENERIC_FAILURE = "Google request failed";

export function isNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  return e.code === 404 || e.status === 404 || e.response?.status === 404;
}

/**
 * Runs `op` for each of the given accounts at once. Failures are reported per account, never thrown; invalid_grant
 * also marks the account needs_reconnect. Returns the results plus each successful op's value.
 */
export async function fanOut<T>(
  uid: string,
  accounts: StoredAccount[],
  deps: FanOutDeps,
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

function logErr(deps: FanOutDeps, err: unknown): void {
  const name = err instanceof Error ? err.name : typeof err;
  (deps.logError ?? ((n) => console.error(`Google write failure: ${n}`)))(name);
}
