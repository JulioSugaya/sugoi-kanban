import { randomUUID } from "node:crypto";
import type { Db } from "../db/schema.js";
import { isRepeat, isRepeatEvery, type Repeat } from "./repeat.js";

// Mirrors ColumnId in shared/types.ts (api/tsconfig rootDir is src/, so shared/ is not imported here).
export type ColumnId = "todo" | "doing" | "blocked" | "done";
export const COLUMN_IDS: readonly ColumnId[] = ["todo", "doing", "blocked", "done"];

export interface TaskMapEntry {
  localId: string;
  calendar: string;
  column: ColumnId;
  /** accountId -> Google task id */
  googleIds: Record<string, string>;
  /** Set for a repeating task, together with repeatStart (YYYY-MM-DD, the series' first due date). */
  repeat?: Repeat;
  repeatStart?: string;
  /** How many units each step of the series is; set only above 1, absent means every 1. */
  repeatEvery?: number;
  /** Local id of the task created after this one was done; set once, so it is never created twice. */
  nextId?: string;
}

export interface TaskMapRepo {
  get(uid: string, localId: string): TaskMapEntry | undefined;
  put(uid: string, entry: TaskMapEntry): void;
  setColumn(uid: string, localId: string, column: ColumnId): void;
  setGoogleIds(uid: string, localId: string, googleIds: Record<string, string>): void;
  remove(uid: string, localId: string): void;
  /** Atomic read-modify-write: fn gets the current entry and returns the new one, or null to delete it. */
  mutate(uid: string, localId: string, fn: (e: TaskMapEntry) => TaskMapEntry | null): void;
  /**
   * Reserves the id of the task that follows a repeating one: returns a new id and stores it as nextId, or returns
   * undefined when the task does not repeat or its next task was already reserved. Atomic, so it happens once.
   */
  claimNext(uid: string, localId: string): string | undefined;
  /** Gives up a reservation from claimNext, if it is still that one, so a later attempt can try again. */
  releaseNext(uid: string, localId: string, nextId: string): void;
}

interface Row {
  local_id: string;
  calendar: string;
  column: string;
  google_ids_json: string;
  repeat: string | null;
  repeat_start: string | null;
  next_id: string | null;
  repeat_every: string | number | null;
}

/** A stored step above 1 as `{ repeatEvery }`; nothing for 1, empty or anything unreadable. */
export function everyOf(v: string | number | null): { repeatEvery?: number } {
  const n = Number(v);
  return v !== null && isRepeatEvery(n) && n > 1 ? { repeatEvery: n } : {};
}

export function createTaskMapRepo(db: Db): TaskMapRepo {
  const self: TaskMapRepo = {
    get(uid, localId) {
      const r = db
        .prepare(
          'SELECT local_id, calendar, "column", google_ids_json, repeat, repeat_start, next_id, repeat_every FROM task_map WHERE user_id = ? AND local_id = ?',
        )
        .get(uid, localId) as Row | undefined;
      if (!r) return undefined;
      return {
        localId: r.local_id,
        calendar: r.calendar,
        column: r.column as ColumnId,
        googleIds: JSON.parse(r.google_ids_json) as Record<string, string>,
        ...(isRepeat(r.repeat) && r.repeat_start ? { repeat: r.repeat, repeatStart: r.repeat_start, ...everyOf(r.repeat_every) } : {}),
        ...(r.next_id ? { nextId: r.next_id } : {}),
      };
    },
    put(uid, e) {
      db.prepare(
        'INSERT OR REPLACE INTO task_map (user_id, local_id, calendar, "column", google_ids_json, repeat, repeat_start, next_id, repeat_every) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        uid,
        e.localId,
        e.calendar,
        e.column,
        JSON.stringify(e.googleIds),
        e.repeat && e.repeatStart ? e.repeat : null,
        e.repeat && e.repeatStart ? e.repeatStart : null,
        e.nextId ?? null,
        e.repeat && e.repeatStart && e.repeatEvery && e.repeatEvery > 1 ? e.repeatEvery : null,
      );
    },
    setColumn(uid, localId, column) {
      db.prepare('UPDATE task_map SET "column" = ? WHERE user_id = ? AND local_id = ?').run(column, uid, localId);
    },
    setGoogleIds(uid, localId, googleIds) {
      db.prepare("UPDATE task_map SET google_ids_json = ? WHERE user_id = ? AND local_id = ?").run(
        JSON.stringify(googleIds),
        uid,
        localId,
      );
    },
    remove(uid, localId) {
      db.prepare("DELETE FROM task_map WHERE user_id = ? AND local_id = ?").run(uid, localId);
    },
    mutate(uid, localId, fn) {
      db.transaction(() => {
        const cur = self.get(uid, localId);
        if (!cur) return;
        const next = fn(cur);
        if (next === null) self.remove(uid, localId);
        else self.put(uid, next);
      })();
    },
    claimNext(uid, localId) {
      return db.transaction(() => {
        const cur = self.get(uid, localId);
        if (!cur?.repeat || cur.nextId) return undefined;
        const nextId = randomUUID();
        db.prepare("UPDATE task_map SET next_id = ? WHERE user_id = ? AND local_id = ?").run(nextId, uid, localId);
        return nextId;
      })();
    },
    releaseNext(uid, localId, nextId) {
      db.prepare("UPDATE task_map SET next_id = NULL WHERE user_id = ? AND local_id = ? AND next_id = ?").run(uid, localId, nextId);
    },
  };
  return self;
}
