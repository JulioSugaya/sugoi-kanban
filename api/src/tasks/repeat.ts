/** How often a task comes back. Google Tasks offers no repeat that other apps can use, so the app keeps it. */
export type Repeat = "day" | "week" | "month" | "year";
export const REPEATS: readonly Repeat[] = ["day", "week", "month", "year"];

export function isRepeat(v: unknown): v is Repeat {
  return typeof v === "string" && (REPEATS as readonly string[]).includes(v);
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
};

/** Today's date (YYYY-MM-DD) in the server's time zone, which the TZ setting decides. */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Whether `v` is a repeat step: a whole number from 1 to 99. */
export function isRepeatEvery(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 99;
}

/** Days from `a` to `b`, both YYYY-MM-DD. */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/**
 * The k-th date of a series starting at `start` that steps `every` units; a day the month lacks becomes that
 * month's last day.
 */
function nthDate(start: string, k: number, repeat: Repeat, every: number): string {
  if (repeat === "day") return addDays(start, k * every);
  if (repeat === "week") return addDays(start, 7 * k * every);
  const [y, m, d] = start.split("-").map(Number);
  const months = (repeat === "month" ? 1 : 12) * k * every;
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, lastDay));
  return first.toISOString().slice(0, 10);
}

/** Whether `date` (YYYY-MM-DD) is one of the dates of the series that starts at `start` and steps `every` units. */
export function onSeries(start: string, date: string, repeat: Repeat, every = 1): boolean {
  if (repeat === "day") return date >= start && daysBetween(start, date) % every === 0;
  for (let k = 0; k <= 10_000; k++) {
    const d = nthDate(start, k, repeat, every);
    if (d >= date) return d === date;
  }
  return false;
}

/**
 * The first date of the series `start`, `start + every units`, ... that is later than `current`. All dates are
 * YYYY-MM-DD. Counting from the series start keeps month ends right (31 Jan, 28 Feb, 31 Mar) and lets a task
 * finished late keep its schedule.
 */
export function nextDue(start: string, current: string, repeat: Repeat, every = 1): string {
  // Days are counted directly, however old the series is.
  if (repeat === "day") return current < start ? start : addDays(start, (Math.floor(daysBetween(start, current) / every) + 1) * every);
  for (let k = 1; k <= 10_000; k++) {
    const date = nthDate(start, k, repeat, every);
    if (date > current) return date;
  }
  throw new Error("No next date found");
}
