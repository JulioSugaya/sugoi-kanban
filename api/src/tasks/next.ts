import { fanOut } from "../google/fanOut.js";
import type { BoardCard } from "./board.js";
import { addDays, localToday, nextDue } from "./repeat.js";
import { createTaskMapRepo } from "./taskMap.js";
import { insertTask, type TaskWriteDeps } from "./write.js";

/** The finished task a successor is copied from, as Google has it. */
export interface DoneTask {
  accountId: string;
  title: string;
  notes?: string;
  /** Google's due date (RFC 3339) or YYYY-MM-DD. */
  due: string;
  /** When Google says it was ticked (RFC 3339). A task ticked in Google's own app counts from that day, not from
   * the day the app next looked. */
  completed?: string;
}

/**
 * Creates the task that follows a finished repeating task, in the same account and calendar, due on the next date
 * of its series. Does nothing when the task does not repeat or its successor already exists or is being created.
 * Never throws: on failure the reservation is released, so a later move to Done or board load tries again.
 */
export async function createNextTask(uid: string, localId: string, done: DoneTask, deps: TaskWriteDeps): Promise<BoardCard | undefined> {
  const map = createTaskMapRepo(deps.db);
  const entry = map.get(uid, localId);
  const day = done.due.slice(0, 10);
  if (!entry?.repeat || !entry.repeatStart || entry.nextId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const nextId = map.claimNext(uid, localId);
  if (!nextId) return undefined;
  const { repeat, repeatStart, calendar } = entry;
  try {
    const account = (await deps.repo.list(uid)).find((a) => a.id === done.accountId && !a.needsReconnect);
    if (!account) {
      map.releaseNext(uid, localId, nextId);
      return undefined;
    }
    // A task every N days finished late comes back N days after it was finished, and its series counts from there;
    // the other repeats keep their schedule.
    const every = entry.repeatEvery ?? 1;
    const ticked = done.completed ? new Date(done.completed) : undefined;
    const today = ticked && !Number.isNaN(ticked.getTime()) ? localToday(ticked) : (deps.today ?? localToday)();
    const late = repeat === "day" && today > day;
    const nextDay = late ? addDays(today, every) : nextDue(repeatStart, day, repeat, every);
    const nextStart = late ? nextDay : repeatStart;
    const due = `${nextDay}T00:00:00.000Z`;
    const notes = done.notes ?? "";
    const { results, values } = await fanOut(uid, [account], deps, (a, c) =>
      insertTask(uid, calendar, { title: done.title, notes, due, column: "todo" }, a, c, deps),
    );
    if (!results[0]?.ok) {
      map.releaseNext(uid, localId, nextId);
      return undefined;
    }
    const step = every > 1 ? { repeatEvery: every } : {};
    map.put(uid, { localId: nextId, calendar, column: "todo", googleIds: values, repeat, repeatStart: nextStart, ...step });
    return {
      id: nextId,
      accountId: account.id,
      title: done.title,
      ...(notes ? { description: notes } : {}),
      due,
      column: "todo",
      color: account.color,
      tracked: true,
      repeat,
      ...step,
    };
  } catch (err) {
    map.releaseNext(uid, localId, nextId);
    (deps.logError ?? ((n) => console.error(`next task failure: ${n}`)))(err instanceof Error ? err.name : typeof err);
    return undefined;
  }
}
