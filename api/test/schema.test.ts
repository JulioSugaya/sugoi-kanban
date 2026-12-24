import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "../src/db/schema.js";

const file = join(tmpdir(), `sugoi-schema-${randomUUID()}.db`);
afterEach(() => rmSync(file, { force: true }));

it("adds the newer columns to an older database, keeping its rows", () => {
  const old = new Database(file);
  old.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
    CREATE TABLE accounts (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL, color TEXT NOT NULL,
      refresh_token_ct TEXT, refresh_token_iv TEXT, refresh_token_tag TEXT, needs_reconnect INTEGER NOT NULL DEFAULT 0,
      UNIQUE(user_id, email)
    );
    CREATE TABLE calendars (user_id TEXT NOT NULL, name TEXT NOT NULL, list_ids_json TEXT NOT NULL, PRIMARY KEY (user_id, name));
    INSERT INTO calendars VALUES ('u1', 'Home', '{}');
    INSERT INTO users VALUES ('u1', 'ann', 'x');
    INSERT INTO accounts (id, user_id, email, color) VALUES ('a1', 'u1', 'ann@x.com', '#111111');
    CREATE TABLE task_map (
      user_id TEXT NOT NULL, local_id TEXT NOT NULL, calendar TEXT NOT NULL, "column" TEXT NOT NULL,
      google_ids_json TEXT NOT NULL, PRIMARY KEY (user_id, local_id)
    );
    INSERT INTO task_map VALUES ('u1', 't1', 'Home', 'todo', '{}');
  `);
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openDatabase(file); // the second open must not try to add them again
    expect(db.prepare("SELECT id, email, name FROM accounts").all()).toEqual([{ id: "a1", email: "ann@x.com", name: null }]);
    expect(db.prepare("SELECT name, color FROM calendars").all()).toEqual([{ name: "Home", color: null }]);
    expect(db.prepare("SELECT local_id, repeat, repeat_start, next_id, repeat_every FROM task_map").all()).toEqual([
      { local_id: "t1", repeat: null, repeat_start: null, next_id: null, repeat_every: null },
    ]);
    db.close();
  }
});
