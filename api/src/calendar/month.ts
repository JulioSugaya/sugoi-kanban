import type { AccountResult } from "../calendars/api.js";
import { listBoard, type BoardCard, type BoardDeps } from "../tasks/board.js";

/**
 * Groups board cards by the calendar date (YYYY-MM-DD) in their `due` string.
 * No timezone conversion: the date part of the string is used as-is.
 */
export async function listMonth(
  userId: string,
  calendar: string,
  year: number,
  month: number,
  deps: BoardDeps,
): Promise<{ days: Record<string, BoardCard[]>; results: AccountResult[] }> {
  const { cards, results } = await listBoard(userId, calendar, deps);
  const prefix = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-`;
  const days: Record<string, BoardCard[]> = {};
  for (const c of cards) {
    if (!c.due) continue;
    const day = c.due.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(prefix)) continue;
    (days[day] ??= []).push(c);
  }
  return { days, results };
}
