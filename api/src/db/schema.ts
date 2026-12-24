import Database from "better-sqlite3";

export type Db = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  color TEXT NOT NULL,
  refresh_token_ct TEXT,
  refresh_token_iv TEXT,
  refresh_token_tag TEXT,
  needs_reconnect INTEGER NOT NULL DEFAULT 0,
  name TEXT,
  UNIQUE(user_id, email)
);
CREATE TABLE IF NOT EXISTS calendars (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  list_ids_json TEXT NOT NULL,
  color TEXT,
  PRIMARY KEY (user_id, name)
);
CREATE TABLE IF NOT EXISTS task_map (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_id TEXT NOT NULL,
  calendar TEXT NOT NULL,
  "column" TEXT NOT NULL,
  google_ids_json TEXT NOT NULL,
  PRIMARY KEY (user_id, local_id)
);
`;

function addColumn(db: Db, table: string, column: string): void {
  const columns = db.pragma(`table_info(${table})`) as { name: string }[];
  if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`);
}

export function openDatabase(path: string): Db {
  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  // Columns added after the first version, for databases created before them.
  addColumn(db, "accounts", "name");
  addColumn(db, "calendars", "color");
  addColumn(db, "task_map", "repeat");
  addColumn(db, "task_map", "repeat_start");
  addColumn(db, "task_map", "next_id");
  addColumn(db, "task_map", "repeat_every");
  return db;
}
