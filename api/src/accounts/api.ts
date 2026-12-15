import type { AccountRepo } from "../db/accounts.js";
import type { Db } from "../db/schema.js";

export interface AccountSummary {
  id: string;
  email: string;
  name: string;
  nameMissing?: boolean;
  color: string;
  needsReconnect: boolean;
}

export interface AccountDeps {
  repo: AccountRepo;
  /** Used to clean task_map entries when an account is removed. */
  db: Db;
}

export class AccountNotFoundError extends Error {
  constructor(accountId: string) {
    super(`Account not found: ${accountId}`);
    this.name = "AccountNotFoundError";
  }
}

export class InvalidColorError extends Error {
  constructor() {
    super("Color must be a hex value like #ff0000");
    this.name = "InvalidColorError";
  }
}

export const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Lists accounts without any token material. */
export async function listAccounts(uid: string, deps: AccountDeps): Promise<AccountSummary[]> {
  return (await deps.repo.list(uid)).map((a) => ({
    id: a.id,
    email: a.email,
    name: a.name ?? a.email.split("@")[0],
    ...(a.name ? {} : { nameMissing: true }),
    color: a.color,
    needsReconnect: a.needsReconnect,
  }));
}

async function requireAccount(uid: string, accountId: string, deps: AccountDeps): Promise<void> {
  if (!(await deps.repo.list(uid)).some((a) => a.id === accountId)) throw new AccountNotFoundError(accountId);
}

/** Removes the account, its entries in task_map (rows left with no accounts are deleted) and its list ids in calendars. */
export async function removeAccount(uid: string, accountId: string, deps: AccountDeps): Promise<void> {
  await requireAccount(uid, accountId, deps);
  const { db } = deps;
  db.transaction(() => {
    const rows = db.prepare("SELECT local_id, google_ids_json FROM task_map WHERE user_id = ?").all(uid) as {
      local_id: string;
      google_ids_json: string;
    }[];
    const upd = db.prepare("UPDATE task_map SET google_ids_json = ? WHERE user_id = ? AND local_id = ?");
    const del = db.prepare("DELETE FROM task_map WHERE user_id = ? AND local_id = ?");
    for (const r of rows) {
      const ids = JSON.parse(r.google_ids_json) as Record<string, string>;
      if (!(accountId in ids)) continue;
      delete ids[accountId];
      if (Object.keys(ids).length === 0) del.run(uid, r.local_id);
      else upd.run(JSON.stringify(ids), uid, r.local_id);
    }
    const cals = db.prepare("SELECT name, list_ids_json FROM calendars WHERE user_id = ?").all(uid) as {
      name: string;
      list_ids_json: string;
    }[];
    const updCal = db.prepare("UPDATE calendars SET list_ids_json = ? WHERE user_id = ? AND name = ?");
    for (const c of cals) {
      const ids = JSON.parse(c.list_ids_json) as Record<string, string>;
      if (!(accountId in ids)) continue;
      delete ids[accountId];
      updCal.run(JSON.stringify(ids), uid, c.name);
    }
    db.prepare("DELETE FROM accounts WHERE user_id = ? AND id = ?").run(uid, accountId);
  })();
}

export async function setAccountColor(uid: string, accountId: string, color: unknown, deps: AccountDeps): Promise<void> {
  if (typeof color !== "string" || !COLOR_RE.test(color)) throw new InvalidColorError();
  await requireAccount(uid, accountId, deps);
  await deps.repo.setColor(uid, accountId, color);
}
