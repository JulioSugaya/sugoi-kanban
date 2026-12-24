# Repeat every N days, weeks, months or years

Approved 2026-12-24.

## Why

Chores do not all fit a plain day, week, month or year: plants every 3 days, a bill every 2 months. The Repeat field
should read like a sentence: "Repeat every 2 weeks".

## Goals

- The form's Repeat field becomes **Repeat every** `[ number ]` `[ unit ]`:
  - The unit list holds: Does not repeat, day(s), week(s), month(s), year(s).
  - Unit names follow the number: "day" for 1, "days" for 2 and more.
  - The number is a whole number from 1 to 99 and can be changed only when a unit is chosen.
  - Both fields stay off until the task has a due date, as today.
- The server keeps the number with the repeat. Existing repeating tasks count as every 1, so nothing changes for them.
- Dates count from the series start in steps of N units. Month ends keep today's rule (Jan 31 every 2 months → Mar 31
  → May 31; a day the month lacks becomes its last day).
- A task every N **days** that is finished late comes back N days after the day it was finished. One finished on time
  or early keeps its schedule. For N = 1 this is the current "tomorrow" rule.
- Weeks, months and years never skip, as today.
- On the board, the ↻ mark's tooltip says "Repeats every 2 weeks" ("Repeats every week" for 1). The calendar's ↻ is
  unchanged.
- Changing the number of an existing task keeps the series start when the due date is on the new series, the same
  rule as changing the unit today.

## Non-goals

- Weekday choices ("every Monday and Thursday"), end dates, or a count of repeats.
- Showing future dates of a series on the calendar.

## Anti-goals

- Existing repeating tasks changing their dates after the update.
- A form where the number can be set without a unit, or a number outside 1 to 99 reaching Google.

## Approaches

1. **3 days after finishing (picked).** A late task every N days restarts its series from the day it was finished.
   For chores, what matters is the time since they were last done.
2. **Keep the original rhythm.** Skip the missed dates of the series. Rejected: the next task can come due the day
   after it was finished.

The number lives with the repeat in the app's own task record (Google Tasks has no repeat other apps can use). One
alternative was to encode it into the unit ("2w"). Rejected: it is harder to check and to show.

## Decided

- The request field is `repeatEvery`, a whole number from 1 to 99. Anything else is refused with "Invalid repeat".
  Leaving it out means 1.
- A late task every N days: the next task is due on the day it was finished + N, and that date starts its series.
- The form refuses to save when the number is not a whole number from 1 to 99. The message is "Repeat every needs a
  number from 1 to 99."

## Left to the builder

- The database column and how `BoardCard` carries the number (only for repeating tasks).
