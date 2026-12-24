# Daily repeat and adding tasks from the calendar

Approved 2026-12-24.

## Why

Daily habits and chores (medicine, feeding the cat) need a repeat that comes back every day. Adding a task today
means leaving the calendar for the board. Both should work from where the person already is.

## Goals

- "Every day" joins the repeat choices (week, month, year) in the add and edit forms, and in what the server accepts.
- Finishing a daily task late skips ahead: the next one is due **tomorrow**, never a missed day. Weekly, monthly
  and yearly repeats keep their strict schedule, as today.
- The calendar header gets the same **New task** button as the board. It opens the same form, set to the calendar
  shown, with no due date.
- Clicking a day cell (its empty space, or its date number) opens the same form with that day as the due date.
  Clicking a task still opens it for editing; "+N more" still opens the day list.
- After adding, the month shown reloads. Account failures show in the footer, as for editing.

## Non-goals

- Showing future dates of a series on the calendar. Only the current task of a series exists, as today.
- Weekday-only, every-N-days or other custom repeats.
- Changing how late weekly, monthly or yearly tasks behave.

## Anti-goals

- A late daily task that piles up overdue copies, which the person has to tick off one by one.
- A "today" that is already tomorrow in the evening because the server works in UTC.
- Two different add forms that drift apart.

## Approaches

1. **Skip ahead for daily only (picked).** The next date is the first series date after the later of the finished
   task's due date and today. Missed days are dropped, and the schedule of the other repeats stays as it is.
2. **Strict schedule for all.** The next date is one day after the finished task's due date, even if that is past.
   Rejected: finishing three days late leaves a task that is two days overdue.
3. **Skip ahead for every repeat.** Rejected: nobody asked for it, and it changes the weekly, monthly and yearly
   behavior people already use.

For adding from the calendar: move the board's New task form into a shared component used by both screens (picked,
like the edit panel), rather than copying the form into the calendar.

## Decided

- "Every day" is the label; the stored value is `day`.
- Today, for the skip, is the date in the server's time zone. The deploy gets a `TZ` setting (for example
  `Europe/Lisbon`) in `deploy/.env`. It defaults to UTC when left out. *(My call: the server has no other way to
  know the person's day when a task is finished in Google's own app.)*
- The date number of a day cell is a button, so the keyboard can reach it. Its accessible name is "Add a task on
  <day>". Clicking the cell's empty space does the same for the mouse.
- The New task button opens the form with no due date, as approved. Such a task does not appear on the calendar.

## Left to the builder

- Component names and how the form's messages reach each screen's footer (follow the edit panel's `error` and
  `start` events).
- Making the daily series arithmetic fast enough for old series (the current loops stop after 10,000 steps, which
  is about 27 years of days).
