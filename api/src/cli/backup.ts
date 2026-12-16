import { chmodSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import dotenv from "dotenv";
import { isMain } from "../isMain.js";

export const BACKUPS_KEPT = 14;
const BACKUP_NAME = /^sugoi-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.db$/;

/**
 * Writes a consistent copy of the database, which may be in use, into an existing folder and deletes all but the
 * newest BACKUPS_KEPT copies there. Returns the path of the new copy.
 */
export async function runBackup(dbPath: string, folder: string, now: Date = new Date()): Promise<string> {
  // Never created here: a missing folder can mean the backup disk is not mounted.
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Backup folder not found: ${folder}`);
  const file = join(folder, `sugoi-${now.toISOString().slice(0, 19).replaceAll(":", "-")}Z.db`);
  // Written under another name first, so an interrupted copy never looks like a good backup.
  const partial = `${file}.partial`;
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(partial);
  } finally {
    db.close();
  }
  chmodSync(partial, 0o600);
  renameSync(partial, file);
  // The names sort by date.
  const backups = readdirSync(folder).filter((f) => BACKUP_NAME.test(f)).sort();
  for (const old of backups.slice(0, -BACKUPS_KEPT)) rmSync(join(folder, old));
  return file;
}

if (isMain(import.meta.url)) {
  dotenv.config({ quiet: true });
  const folder = process.argv[2];
  if (process.argv.length !== 3 || !folder) {
    console.error("Usage: backup <folder>");
    process.exit(1);
  }
  runBackup(process.env.DATABASE_PATH?.trim() || "data/sugoi.db", folder).then(
    (file) => console.log(`Backup written: ${file}`),
    (err) => {
      console.error(`Backup failed: ${err instanceof Error ? err.message : "unknown error"}`);
      process.exit(1);
    },
  );
}
