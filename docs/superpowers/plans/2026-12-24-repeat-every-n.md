# Repeat Every N Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a task repeat every N days, weeks, months or years, edited as "Repeat every [N] [unit]".

**Architecture:** The app's task record stores a number beside the repeat unit (`repeat_every`, absent = 1). The date
helpers take that number as a step size. A late task every N days restarts its series at finish day + N. The forms
get a number field beside the unit list, and the board's ↻ tooltip says the interval.

**Tech Stack:** Fastify + SQLite (api), Vue 3 + Vitest (web).

**Spec:** `docs/superpowers/specs/2026-12-24-repeat-every-n-design.md`

## Global Constraints

- `repeatEvery`: a whole number from 1 to 99. Anything else is refused with "Invalid repeat". Missing means 1.
- Existing records without the number behave exactly as before (every 1).
- Late rule for days only: next due = the finish day ("today" as now: Google's completed date, else the server's
  local date) + N. That date also becomes the successor's `repeatStart`. On time or early: next date of the series.
- Form copy:
  - label "Repeat every";
  - units "day/days", "week/weeks", "month/months", "year/years", plus "Does not repeat";
  - message "Repeat every needs a number from 1 to 99."
- Tooltip "Repeats every week" for 1, "Repeats every 2 weeks" for more.
- Tests run in the project with Node 22: `cd api && npx vitest run`, `npx tsc --noEmit -p .`;
  `cd web && npx vitest run`, `npm run build`.

## Review Focus

- A task created before this change (no `repeat_every`) keeps its dates, in edits, next tasks and board cards.
- Jan 31 every 2 months gives Mar 31 then May 31 (not Mar 28 or May 28).
- Changing only the number of a repeating task whose due date lies on the new series keeps the series start; one off
  it restarts from the due date.
- A task every 3 days finished late: its successor is due finish day + 3. The successor after that counts from there,
  not from the old start.
- An empty, 0, 100 or 2.5 number in the form never reaches the server.

---

### Task 1: Server

**Files:**
- Modify: `api/src/tasks/repeat.ts`, `api/src/tasks/taskMap.ts`, `api/src/db/schema.ts`, `api/src/tasks/write.ts`,
  `api/src/tasks/next.ts`, `api/src/tasks/board.ts`, `shared/types.ts`
- Test: `api/test/repeat.test.ts`, `api/test/repeat-next.test.ts`, `api/test/tasks-write.test.ts`, `api/test/schema.test.ts`

**Interfaces:**
- `nthDate/onSeries/nextDue(start, x, repeat, every = 1)`; `isRepeatEvery(v: unknown): v is number` in `repeat.ts`.
- `TaskMapEntry.repeatEvery?: number`. Only set when it is above 1; `put` writes null for 1 or absent.
- `createTask` input and `TaskPatch` gain `repeatEvery?: number`. When `repeat` is sent without `repeatEvery`, the
  number is 1. When `repeat` is left out, the record's number stays unless `repeatEvery` is sent.
- `BoardCard.repeatEvery?: number` (shared/types): present only for repeating tasks with a number above 1.

- [ ] **Step 1: Write the failing tests**
  - `repeat.test.ts`:
    - `steps N units`:
      - `nextDue("2026-12-18","2026-12-18","week",2) === "2027-01-01"`;
      - `nextDue("2026-01-31","2026-01-31","month",2) === "2026-03-31"`;
      - `nextDue("2026-01-31","2026-03-31","month",2) === "2026-05-31"`;
      - `nextDue("2028-02-29","2028-02-29","year",2) === "2030-02-28"`;
      - `nextDue("2026-12-18","2026-12-19","day",3) === "2026-12-21"`.
    - `knows the dates of a series every N`:
      - `onSeries("2026-12-18","2026-12-24","day",3)` is true, `onSeries("2026-12-18","2026-12-23","day",3)` is false;
      - `onSeries("2026-12-18","2027-01-01","week",2)` is true, `onSeries("2026-12-18","2026-12-25","week",2)` is false.
    - `isRepeatEvery accepts whole numbers from 1 to 99`: 1, 99 true; 0, 100, 2.5, "2", undefined false.
  - `repeat-next.test.ts` (create with `repeatEvery` in the payload):
    - `a task every 3 days finished late is next due 3 days after finishing, and counts from there`: today
      "2026-12-24", expects due "2026-12-27T…" and the successor's record `repeatStart: "2026-12-27", repeatEvery: 3`;
    - `a task every 3 days finished on time keeps its schedule`: today "2026-12-18", expects "2026-12-21T…";
    - `a task every 2 weeks finished late keeps its schedule`: today "2026-12-30", expects "2027-01-01T…".
  - `tasks-write.test.ts`:
    - `refuses a repeat number that is not a whole number from 1 to 99`: 0, 100, 2.5 and "2", on create and on patch;
    - `stores the repeat number and shows it on the board card`: create with `repeat:"week", repeatEvery:2`, so the
      record has `repeatEvery: 2` and the board card has `repeatEvery: 2`. A plain weekly task's card has no
      `repeatEvery`;
    - `keeps the series start when only the number changes and the due date is on the new series`: start
      2026-12-18 weekly, patch `{ due: "2026-12-18", repeat: "week", repeatEvery: 2 }`, so `repeatStart` stays
      2026-12-18;
    - `restarts the series when the due date is off the new series`: weekly start 2026-12-18, due already moved to
      2026-12-25, patch `repeatEvery: 2` with due 2026-12-25 → `repeatStart` 2026-12-25;
    - `a record without a number repeats every 1`: insert a task_map row with `repeat_every` NULL, then check `get`
      has no `repeatEvery`, and that marking it done creates the next task 1 week on.
  - `schema.test.ts`: `adds repeat_every to an existing task_map`, in the style of its existing addColumn test.

- [ ] **Step 2: Run to see them fail**

Run: `cd api && npx vitest run test/repeat.test.ts test/repeat-next.test.ts test/tasks-write.test.ts test/schema.test.ts`
Expected: FAIL. `isRepeatEvery` is not exported, the step-size arguments are ignored, and `repeatEvery` is not stored.

- [ ] **Step 3: Implement**
  - `repeat.ts`:
    - step size `every` in `nthDate`: days `k*every`, weeks `7*k*every`, months `k*every`, years `12*k*every`;
    - for days, `onSeries` is `date >= start && diff % every === 0`;
    - for days, `nextDue` gives `start` when current < start, else `start + (floor(diff/every)+1)*every`.
  - `schema.ts`: `addColumn(db, "task_map", "repeat_every")`.
  - `taskMap.ts`: read and write the column (row value above 1 → `repeatEvery`).
  - `write.ts`:
    - `checkRepeatEvery` refuses with "Invalid repeat";
    - create stores the number;
    - update works out `every` by the interface rule above;
    - `keepsStart` also needs the same `every` and `onSeries(..., every)`;
    - `repeatChanged` includes the number, and `withRepeat` writes it.
  - `next.ts`:
    - late days: `due = addDays(today, every)` (export `addDays` from repeat.ts) and successor `repeatStart = due`;
    - otherwise: `nextDue(start, day, repeat, every)` with `repeatStart` unchanged;
    - the successor keeps `repeatEvery`, and the returned card carries it when above 1.
  - `board.ts`: select `repeat_every`, and put `repeatEvery` on cards when above 1.
  - `shared/types.ts`: `repeatEvery?: number`.

- [ ] **Step 4: Run to see them pass, then the full API suite and tsc**

Run: `cd api && npx vitest run && npx tsc --noEmit -p .`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add api shared
git commit -m "repeat every N days, weeks, months or years on the server"
```

### Task 2: Form, tooltip and README

**Files:**
- Modify: `web/src/components/TaskFields.vue`, `web/src/components/TaskAddDialog.vue`,
  `web/src/components/TaskEditPanel.vue`, `web/src/components/TaskCard.vue`, `web/src/views/BoardView.vue`,
  `web/src/views/CalendarView.vue` (blank drafts), `web/src/api/index.ts`, `README.md`
- Test: `web/tests/board-view.test.ts`, `web/tests/task-add-dialog.test.ts`, `web/tests/task-edit-panel.test.ts`

**Interfaces:**
- Consumes `BoardCard.repeatEvery` (Task 1).
- `TaskDraft.repeatEvery: number | ''` (blank drafts use 1). `NewTaskInput.repeatEvery?: number`.
  `TaskPatch.repeatEvery?: number`.
- Exported from `TaskFields.vue`:
  - `repeatEveryValid(d: TaskDraft): boolean`, true when the task does not repeat, or the number is a whole number
    from 1 to 99;
  - `unitLabel(unit: Repeat, n: number): string`;
  - `REPEAT_EVERY_MESSAGE`.
- Markup:
  - number `<input type="number" min="1" max="99" data-testid="{prefix}-repeat-every">`, disabled without a due date
    or a unit;
  - unit select keeps `data-testid="{prefix}-repeat"`;
  - both sit in one `fieldset`/group labelled "Repeat every".
- Payload: both forms send `repeatEvery` only together with `repeat`.

- [ ] **Step 1: Write the failing tests**
  - `board-view.test.ts`, repeat block:
    - `offers the five choices…` now expects `['Does not repeat','day','week','month','year']`, and
      `['Does not repeat','days','weeks','months','years']` after setting the number to 2;
    - the number field is disabled until a due date and a unit are set;
    - `sends the repeat with a new task` expects `repeat: 'week', repeatEvery: 1`;
    - `shows the repeat when editing…` still sends `repeat: null` with no `repeatEvery`;
    - new test `marks a card that repeats every 2 weeks`: tooltip "Repeats every 2 weeks", and "Repeats every week"
      for a plain weekly card.
  - `task-add-dialog.test.ts`:
    - `sends the description, due date and repeat when given` expects `repeat: 'day', repeatEvery: 1`;
    - new test `refuses a repeat number outside 1 to 99`: values '' / 0 / 100 / 2.5 each show
      "Repeat every needs a number from 1 to 99." and no create call.
  - `task-edit-panel.test.ts`:
    - the card gets `repeatEvery: 3`;
    - `is prefilled` expects `edit-repeat-every` value "3";
    - the save payload expects `repeat: 'month', repeatEvery: 3`;
    - new test `refuses a repeat number outside 1 to 99` (one value, 0).

- [ ] **Step 2: Run to see them fail**

Run: `cd web && npx vitest run tests/board-view.test.ts tests/task-add-dialog.test.ts tests/task-edit-panel.test.ts`
Expected: FAIL, because the number field and `repeatEvery` don't exist yet.

- [ ] **Step 3: Implement.**
  - `TaskFields` shows the alert under the group when `!repeatEveryValid(draft)`. Both forms return early from
    submit when it is false.
  - Clearing the due date resets the unit to '' and the number to 1.
  - The edit panel prefills `repeatEvery: card.repeatEvery ?? 1`.
  - `TaskCard` tooltip: `Repeats every ${n > 1 ? `${n} ${unit}s` : unit}`.
  - README: "every day, week, month or year" becomes "every N days, weeks, months or years", and the late rule
    reads "N days after it was finished".

- [ ] **Step 4: Run to see them pass, then everything**

Run: `cd web && npx vitest run && npm run build`, then `cd api && npx vitest run`
Expected: all pass, build OK.

- [ ] **Step 5: Look at it.** Take screenshots of the edit panel on desktop and phone, light and dark, with "Repeat
  every 2 weeks". Expected: the two fields sit on one row, there is no overflow, and the labels read as a sentence.

- [ ] **Step 6: Commit**

```bash
git add web README.md
git commit -m "edit the repeat as Repeat every N days, weeks, months or years"
```
