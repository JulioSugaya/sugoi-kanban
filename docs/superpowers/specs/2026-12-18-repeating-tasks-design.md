# Repeating tasks and a "now" board: design

Status: approved on 2026-12-18.

## Intent

Household chores and bills come back every week, month or year. The app should bring them back by itself, and the
board should show only what needs doing now, leaving planning ahead to the calendar.

## Decisions

### Repeating tasks (option A, picked by the user)

- The task form gets **Repeat**: Does not repeat, Every week, Every month, Every year. It is available only when the task
  has a due date; the API rejects a repeat without one.
- Google Tasks has no repeat setting that other apps can use, so the rule is kept in the app's own task record.
  Tasks created directly in Google cannot repeat.
- **When a repeating task is done, the next one is created** in To do: same title, description, assignee and calendar,
  with the same repeat. The done task stays as it is.
- **Next due date:** counted from the series' first due date, not from when the task was finished, so a late task does
  not shift the schedule. A day that a month lacks becomes that month's last day, and the series returns to the
  original day afterwards (31 Jan, 28 Feb, 31 Mar). *My call.*
- **No duplicates:** each task creates its successor at most once. Moving a done task back to To do and to Done again
  creates nothing new.
- **Done outside the app** (for example ticked in the Google Tasks app): the next time anyone opens the board or the
  calendar, the app sees it and creates the next one. *My call:* the app then also shows that task as done; today a
  task ticked in Google keeps its old column in the app.
- **Changing the due date** of a repeating task starts the series again from the new date. **Setting Repeat to
  Does not repeat** stops it. **Deleting** a task deletes only that task; if it was not done yet, the series ends.
- A small ↻ marks repeating tasks on the board, in the calendar and in the edit panel.

### The board (picked by the user)

- To do, Doing and Blocked show only tasks **due today or earlier**, overdue ones included. Future tasks appear only
  in the calendar. *My call:* tasks without a due date stay on the board; this rule applies to all three columns.
- Done shows tasks **finished in the current calendar month**. *My call:* a task Google gives no finish date for counts
  by its due date.
- "Today" and "this month" are those of the device showing the board, not of the Pi.
- The calendar is unchanged: it shows every task, done or not, past or future.

## Approaches considered

- **A. Next task appears when this one is done (picked).** Short board, simple to keep correct, and the done task is
  a record. The calendar shows only the next date of each series.
- **B. Every future date in the calendar.** Shows the whole year, but needs many copies in Google and a limit on how
  far ahead to create them.

## Not included

Other intervals (every 2 weeks, weekdays), an end date for a series, or editing all future tasks at once.

## Left to the builder

Where the rule is stored (new columns in the task record, added like earlier ones), how a successor is claimed so two
simultaneous page loads cannot both create it, and the exact look of the Repeat field and the ↻ mark.
