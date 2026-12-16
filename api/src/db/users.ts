import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import type { Db } from "./schema.js";

export interface UserSummary {
  id: string;
  username: string;
}

export class UsernameTakenError extends Error {
  constructor(username: string) {
    super(`User "${username}" already exists`);
    this.name = "UsernameTakenError";
  }
}

/** An error whose message is ours and safe to show to the person running the CLI. */
export class InvalidUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidUserError";
  }
}

export const PASSWORD_MIN_LENGTH = 8;
/** Upper bound so a huge password cannot be used to make argon2 do unbounded work. */
export const PASSWORD_MAX_LENGTH = 1024;
const USERNAME_RE = /^[a-z0-9._-]{1,64}$/;

/** Throws InvalidUserError unless the (already normalized) username is acceptable. */
export function assertValidUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw new InvalidUserError("Username must be 1-64 characters: letters, digits, dot, underscore or hyphen");
  }
}

export interface UserRepo {
  create(username: string, password: string): Promise<UserSummary>;
  /** Returns the user when the password matches, otherwise undefined (unknown user and wrong password look the same). */
  verify(username: string, password: string): Promise<UserSummary | undefined>;
  findById(id: string): Promise<UserSummary | undefined>;
  findByUsername(username: string): Promise<UserSummary | undefined>;
  exists(username: string): Promise<boolean>;
}

/** Usernames are trimmed and lowercased, so "Alice" and "alice" are the same user. */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

// argon2id with the library defaults (64 MiB, 3 passes), stated explicitly so a library change cannot weaken it.
const ARGON_OPTIONS = { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4 } as const;

let dummyHash: Promise<string> | undefined;
/** Hash checked when the user does not exist, so a miss costs the same as a wrong password. */
function getDummyHash(): Promise<string> {
  dummyHash ??= argon2.hash("not-a-real-password", ARGON_OPTIONS);
  return dummyHash;
}

interface Row {
  id: string;
  username: string;
  password_hash: string;
}

export function createUserRepo(db: Db): UserRepo {
  const byName = db.prepare("SELECT id, username, password_hash FROM users WHERE username = ?");
  const byId = db.prepare("SELECT id, username FROM users WHERE id = ?");
  const insert = db.prepare("INSERT INTO users (id, username, password_hash) VALUES (?, ?, ?)");

  return {
    async create(rawUsername, password) {
      const username = normalizeUsername(rawUsername);
      assertValidUsername(username);
      if (password.length < PASSWORD_MIN_LENGTH) {
        throw new InvalidUserError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
      }
      if (password.length > PASSWORD_MAX_LENGTH) {
        throw new InvalidUserError(`Password must be at most ${PASSWORD_MAX_LENGTH} characters`);
      }
      if (byName.get(username)) throw new UsernameTakenError(username);
      const id = randomUUID();
      const hash = await argon2.hash(password, ARGON_OPTIONS);
      try {
        insert.run(id, username, hash);
      } catch (err) {
        // A concurrent create can pass the check above; the UNIQUE constraint is the real guard.
        if ((err as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") throw new UsernameTakenError(username);
        throw err;
      }
      return { id, username };
    },

    async verify(rawUsername, password) {
      if (password.length > PASSWORD_MAX_LENGTH) return undefined;
      const row = byName.get(normalizeUsername(rawUsername)) as Row | undefined;
      if (!row) {
        await argon2.verify(await getDummyHash(), password).catch(() => false);
        return undefined;
      }
      let ok = false;
      try {
        ok = await argon2.verify(row.password_hash, password);
      } catch {
        ok = false;
      }
      return ok ? { id: row.id, username: row.username } : undefined;
    },

    async findById(id) {
      return byId.get(id) as UserSummary | undefined;
    },

    async findByUsername(username) {
      const r = byName.get(normalizeUsername(username)) as Row | undefined;
      return r ? { id: r.id, username: r.username } : undefined;
    },

    async exists(username) {
      return byName.get(normalizeUsername(username)) !== undefined;
    },
  };
}

/**
 * The household shares one board: accounts, calendars and tasks are all stored under the first user ever created.
 * Returns that user's id for any existing user, otherwise undefined.
 */
export function createFindBoardOwner(db: Db): (userId: string) => string | undefined {
  const stmt = db.prepare("SELECT id FROM users WHERE EXISTS (SELECT 1 FROM users WHERE id = ?) ORDER BY rowid LIMIT 1");
  return (userId) => (stmt.get(userId) as { id: string } | undefined)?.id;
}
