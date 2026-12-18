/** How often a task comes back. Google Tasks offers no repeat that other apps can use, so the app keeps it. */
export type Repeat = "week" | "month" | "year";
export const REPEATS: readonly Repeat[] = ["week", "month", "year"];

export function isRepeat(v: unknown): v is Repeat {
  return typeof v === "string" && (REPEATS as readonly string[]).includes(v);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The k-th date of a series starting at `start`; a day the month lacks becomes that month's last day. */
function nthDate(start: string, k: number, repeat: Repeat): string {
  const [y, m, d] = start.split("-").map(Number);
  if (repeat === "week") return new Date(Date.UTC(y, m - 1, d) + 7 * k * DAY_MS).toISOString().slice(0, 10);
  const months = repeat === "month" ? k : 12 * k;
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Whether `date` (YYYY-MM-DD) is one of the dates of the series that starts at `start`. */
export function onSeries(start: string, date: string, repeat: Repeat): boolean {
  for (let k = 0; k <= 10_000; k++) {
    const d = nthDate(start, k, repeat);
    if (d >= date) return d === date;
  }
  return false;
}

/**
 * The first date of the series `start`, `start + 1 interval`, ... that is later than `current`. All dates are
 * YYYY-MM-DD. Counting from the series start keeps month ends right (31 Jan, 28 Feb, 31 Mar) and lets a task
 * finished late keep its schedule.
 */
export function nextDue(start: string, current: string, repeat: Repeat): string {
  for (let k = 1; k <= 10_000; k++) {
    const date = nthDate(start, k, repeat);
    if (date > current) return date;
  }
  throw new Error("No next date found");
}
