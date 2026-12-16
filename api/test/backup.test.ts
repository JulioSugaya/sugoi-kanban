import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BACKUPS_KEPT, runBackup } from "../src/cli/backup.js";
import { openDatabase } from "../src/db/schema.js";

let dir: string;
let source: string;
let target: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sugoi-backup-"));
  source = join(dir, "sugoi.db");
  target = join(dir, "backups");
  mkdirSync(target);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("copies a database that is in use, readable only by its owner", async () => {
  const live = openDatabase(source);
  live.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1', 'ann', 'x')").run();
  const file = await runBackup(source, target, new Date("2026-12-16T03:30:05Z"));
  live.close();
  expect(file).toBe(join(target, "sugoi-2026-12-16T03-30-05Z.db"));
  expect(statSync(file).mode & 0o077).toBe(0);
  const copy = new Database(file, { readonly: true });
  expect(copy.prepare("SELECT username FROM users").all()).toEqual([{ username: "ann" }]);
  copy.close();
  expect(readdirSync(target)).toHaveLength(1);
});

it("keeps the newest backups and never touches other files", async () => {
  openDatabase(source).close();
  writeFileSync(join(target, "holiday.db"), "mine");
  for (let day = 1; day <= BACKUPS_KEPT + 2; day++) {
    await runBackup(source, target, new Date(Date.UTC(2026, 0, day)));
  }
  const files = readdirSync(target).sort();
  expect(files).toContain("holiday.db");
  const backups = files.filter((f) => f.startsWith("sugoi-"));
  expect(backups).toHaveLength(BACKUPS_KEPT);
  expect(backups[0]).toBe("sugoi-2026-01-03T00-00-00Z.db");
});

it("fails without creating anything when the database or the backup folder is missing", async () => {
  await expect(runBackup(source, target)).rejects.toThrow();
  expect(existsSync(source)).toBe(false);
  expect(readdirSync(target)).toEqual([]);
  openDatabase(source).close();
  // A missing folder can mean the backup disk is not mounted: it must not be created on the wrong disk.
  await expect(runBackup(source, join(dir, "unmounted"))).rejects.toThrow(/folder/i);
  expect(existsSync(join(dir, "unmounted"))).toBe(false);
});
