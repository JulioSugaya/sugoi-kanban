import type { Db } from "./schema.js";
import { open, type Sealed } from "../crypto.js";

export const DEFAULT_ACCOUNT_COLOR = "#4f46e5";

// Mirrors AccountSummary in shared/types.ts (api/tsconfig rootDir is src/, so shared/ is not imported here).
export interface StoredAccount {
  id: string;
  email: string;
  /** Absent for accounts linked before names were stored. */
  name?: string;
  color: string;
  refreshToken: Sealed;
  needsReconnect: boolean;
}

export interface AccountRepo {
  list(uid: string): Promise<StoredAccount[]>;
  add(uid: string, a: StoredAccount): Promise<void>;
  remove(uid: string, accountId: string): Promise<void>;
  setColor(uid: string, accountId: string, color: string): Promise<void>;
  markNeedsReconnect(uid: string, accountId: string): Promise<void>;
  /** Replaces the stored token (and the name, when given) and clears needs_reconnect in one statement. */
  replaceToken(uid: string, accountId: string, token: Sealed, name?: string): Promise<void>;
  findByEmail(uid: string, email: string): Promise<StoredAccount | undefined>;
  getRefreshToken(uid: string, accountId: string): Promise<string>;
}

interface Row {
  id: string;
  email: string;
  name: string | null;
  color: string;
  refresh_token_ct: string | null;
  refresh_token_iv: string | null;
  refresh_token_tag: string | null;
  needs_reconnect: number;
}

function toAccount(r: Row): StoredAccount {
  return {
    id: r.id,
    email: r.email,
    ...(r.name ? { name: r.name } : {}),
    color: r.color,
    refreshToken: {
      ciphertext: r.refresh_token_ct ?? "",
      iv: r.refresh_token_iv ?? "",
      tag: r.refresh_token_tag ?? "",
    },
    needsReconnect: r.needs_reconnect === 1,
  };
}

export function createAccountRepo(db: Db, keyB64: string): AccountRepo {
  const sel = "SELECT id, email, name, color, refresh_token_ct, refresh_token_iv, refresh_token_tag, needs_reconnect FROM accounts";
  return {
    async list(uid) {
      return (db.prepare(`${sel} WHERE user_id = ? ORDER BY rowid`).all(uid) as Row[]).map(toAccount);
    },
    async add(uid, a) {
      // Validate the sealed token opens with our key so a wrong-key or malformed token is never stored.
      open(a.refreshToken, keyB64);
      db.prepare(
        `INSERT INTO accounts (id, user_id, email, color, refresh_token_ct, refresh_token_iv, refresh_token_tag, needs_reconnect, name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        a.id,
        uid,
        a.email,
        a.color || DEFAULT_ACCOUNT_COLOR,
        a.refreshToken.ciphertext,
        a.refreshToken.iv,
        a.refreshToken.tag,
        a.needsReconnect ? 1 : 0,
        a.name ?? null,
      );
    },
    async remove(uid, accountId) {
      db.prepare("DELETE FROM accounts WHERE user_id = ? AND id = ?").run(uid, accountId);
    },
    async setColor(uid, accountId, color) {
      db.prepare("UPDATE accounts SET color = ? WHERE user_id = ? AND id = ?").run(color, uid, accountId);
    },
    async markNeedsReconnect(uid, accountId) {
      db.prepare("UPDATE accounts SET needs_reconnect = 1 WHERE user_id = ? AND id = ?").run(uid, accountId);
    },
    async replaceToken(uid, accountId, token, name) {
      open(token, keyB64);
      const r = db
        .prepare(
          "UPDATE accounts SET refresh_token_ct = ?, refresh_token_iv = ?, refresh_token_tag = ?, needs_reconnect = 0, name = COALESCE(?, name) WHERE user_id = ? AND id = ?",
        )
        .run(token.ciphertext, token.iv, token.tag, name ?? null, uid, accountId);
      if (r.changes === 0) throw new Error(`Account not found: ${accountId}`);
    },
    async findByEmail(uid, email) {
      const r = db.prepare(`${sel} WHERE user_id = ? AND email = ?`).get(uid, email) as Row | undefined;
      return r ? toAccount(r) : undefined;
    },
    async getRefreshToken(uid, accountId) {
      const r = db.prepare(`${sel} WHERE user_id = ? AND id = ?`).get(uid, accountId) as Row | undefined;
      if (!r) throw new Error(`Account not found: ${accountId}`);
      return open(toAccount(r).refreshToken, keyB64);
    },
  };
}
