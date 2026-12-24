# Daily Repeat and Calendar Add Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an "Every day" repeat that skips missed days, and let people add tasks from the calendar.

**Architecture:** The server learns a fourth repeat, `day`. When a daily task is finished, the next date counts from
the later of its due date and the server's local today. The deploy sets the server's time zone with `TZ`. On the web,
the board's New task form moves into a shared `TaskAddDialog`, which the calendar opens from a header button or a day
cell.

**Tech Stack:** Fastify + SQLite (api), Vue 3 + Pinia + Vitest (web), Docker Compose (deploy).

**Spec:** `docs/superpowers/specs/2026-12-24-daily-repeat-calendar-add-design.md`

## Global Constraints

- Label "Every day"; stored and sent value `day`. Order everywhere: day, week, month, year.
- Only daily repeats skip ahead; week, month and year keep the strict schedule (existing tests stay unchanged).
- "Today" for the skip is the server's local date (YYYY-MM-DD), so `TZ` decides it; defaults to UTC.
- The board's existing tests (`web/tests/board-view.test.ts`) must pass unchanged after the extraction.
- Day button accessible name: `Add a task on <formatDue(date)>`.
- Messages stay the existing ones: "That change could not be saved.", "Account <email> could not be updated."
- Tests run with Node 22 in the scratch copy: `run-api.sh`, `run-web.sh` (`BUILD=1` for the build).

## Review Focus

- A daily task finished on its own due day: the next one is due the next day (not two days on).
- A daily task finished early (due tomorrow, ticked today): the next one is due the day after its due date. The skip
  only ever moves forward.
- Clicking a chip, a task created in Google, or "+N more" inside a day cell must not open the add form.
- A New task form closed with text in it, then reopened from a day: the text is kept and the due date becomes that
  day.
- On the calendar, an add that every account rejects keeps the form open and names the account; a partial failure
  closes it and names the account in the footer.

---

### Task 1: Daily repeat on the server

**Files:**
- Modify: `api/src/tasks/repeat.ts`, `api/src/tasks/next.ts`, `api/src/tasks/write.ts` (deps type, error text)
- Modify: `shared/types.ts`, `web/src/components/TaskFields.vue`
- Modify: `deploy/compose.yml`, `deploy/.env.example`, `deploy/README.md`
- Test: `api/test/repeat.test.ts`, `api/test/repeat-next.test.ts`, `web/tests/board-view.test.ts` (one new test)

**Interfaces:**
- Produces: `Repeat = "day" | "week" | "month" | "year"`; `REPEATS = ["day","week","month","year"]`;
  `localToday(now?: Date): string` (YYYY-MM-DD, server local time) in `repeat.ts`;
  `TaskWriteDeps.today?: () => string` (defaults to `localToday`).
- `BoardCard.repeat?: "day" | "week" | "month" | "year"` in `shared/types.ts`.

- [ ] **Step 1: Write the failing tests**
  - `repeat.test.ts`:
    - update "accepts exactly …" to expect `["day","week","month","year"]`, `isRepeat("day") === true` and
      `isRepeat("hour") === false`;
    - new test `adds a day, across a month and a year end`: `nextDue("2026-12-30","2026-12-31","day") === "2027-01-01"`
      and `nextDue("2026-02-27","2026-02-28","day") === "2026-03-01"`;
    - new test `knows every day from the start of a daily series`: `onSeries("2026-12-18","2026-12-18","day")`,
      `onSeries("2026-12-18","2030-05-01","day")` are true, `onSeries("2026-12-18","2026-12-17","day")` is false;
    - new test `finds the next day of a series started 40 years ago`:
      `nextDue("1986-01-01","2026-12-24","day") === "2026-12-25"`;
    - new test `localToday gives the local date`: `localToday(new Date(2026, 11, 24, 23, 30)) === "2026-12-24"`.
  - `repeat-next.test.ts`, with `deps.today` set in the test setup (default `() => "2026-12-18"`):
    - `a daily task finished late is next due the day after today`: today "2026-12-23", create with repeat "day" (due
      2026-12-18), move to done, expect the insert due `"2026-12-24T00:00:00.000Z"`;
    - `a daily task finished on its due day is next due the next day`: today "2026-12-18", expect `"2026-12-19…"`;
    - `a daily task finished early keeps its schedule`: today "2026-12-16", expect `"2026-12-19…"`;
    - `a weekly task finished late keeps its schedule`: today "2026-12-30", repeat "week", expect `"2026-12-25…"`.
  - `board-view.test.ts`: in the repeat describe block, update `offers the four choices…` to expect five options in
    order `Does not repeat, Every day, Every week, Every month, Every year`. That is a change to an existing test,
    not a new one: the board's behavior is otherwise untouched.

- [ ] **Step 2: Run to see them fail**

Run: `run-api.sh test/repeat.test.ts test/repeat-next.test.ts` and `run-web.sh tests/board-view.test.ts`
Expected: FAIL. The REPEATS list lacks day, `localToday` is not exported, and the daily cases are rejected as
"Invalid repeat".

- [ ] **Step 3: Implement**
  - `repeat.ts`: add `day`. For `day`, `onSeries` is `date >= start` and `nextDue` is
    `max(start, current + 1 day)`, both computed directly without the loop. `nthDate` handles day as `+k days`.
  - `localToday` uses `getFullYear/getMonth/getDate`.
  - `next.ts`: `const from = repeat === "day" && today > day ? today : day`, then `nextDue(repeatStart, from, repeat)`,
    with `today = (deps.today ?? localToday)()`.
  - `write.ts`: the doc comment of `checkRepeat` says day, week, month or year.
  - `shared/types.ts`: add day. `TaskFields.vue`: `day: 'Every day'` first after `''`.
  - `deploy/compose.yml` api environment: `TZ: ${TZ:-UTC}`. `.env.example`: a commented `TZ=` line
    explaining it sets the day a daily task rolls over. `deploy/README.md`: one sentence on `TZ`.

- [ ] **Step 4: Run to see them pass, then the full suites**

Run: the same two commands, then `run-api.sh` and `BUILD=1 run-web.sh`
Expected: PASS; API 261+6 tests; web build OK.

- [ ] **Step 5: Check the time zone in the real image base**

Run: `docker run --rm -e TZ=Asia/Tokyo node:22-bookworm-slim node -e "console.log(new Date().getTimezoneOffset())"`
Expected: `-540`. If it prints `0`, install `tzdata` in the final stage of `deploy/api.Dockerfile` and ledger a ruling.

- [ ] **Step 6: Commit**

```bash
git add api shared web/src/components/TaskFields.vue web/tests/board-view.test.ts deploy
git commit -m "repeat tasks every day, skipping days that were missed"
```

### Task 2: Shared New task form

**Files:**
- Create: `web/src/components/TaskAddDialog.vue`
- Modify: `web/src/views/BoardView.vue`, `web/src/stores/board.ts`
- Test: `web/tests/task-add-dialog.test.ts` (new), `web/tests/stores.test.ts`

**Interfaces:**
- Produces `TaskAddDialog` with:
  - `v-model: TaskDraft` (the screen owns the draft, so closing keeps the text);
  - props `names`, `accounts: AccountSummary[]`, `create: (input: Omit<NewTaskInput,'calendar'>) => Promise<{ results: AccountResult[] }>`;
  - events `close`, `added` (the screen closes and resets the draft), `error(message)`, `start`.
- On mount, an assignee not in `names` becomes the first account's id (moved from `openAdd`).
- `board.create` returns `Promise<{ results: AccountResult[] }>`.
- The form renders `ModalDialog title="New task"` with `TaskFields prefix="new"` and buttons "Add" / "Cancel", the
  same markup as today. Validation, `saving` guard and the all-rejected rule are the same as the edit panel's. The
  input sent is the same as BoardView's `submit()` today: description only when not blank, due only when set,
  repeat only with a due date.

- [ ] **Step 1: Write the failing tests** in `task-add-dialog.test.ts`:
  - `sends only the fields that are filled in`: title " Milk ", due "", expects
    `create({ title: 'Milk', column: 'todo', assignee: 'a1' })` and `added` emitted once;
  - `picks the first account when the draft has none`;
  - `stays open and names the account when every account rejected it`, with no `added`;
  - `shows a fixed message when the request fails and emits error`
    (`[['That change could not be saved.']]`, raw text never shown);
  - `ignores a second submit while the first is saving`;
  - `emits start before each write`.
  - In `stores.test.ts`, extend `create() posts to the current calendar…` to expect the returned `{ results }`.

- [ ] **Step 2: Run to see them fail**

Run: `run-web.sh tests/task-add-dialog.test.ts tests/stores.test.ts`
Expected: FAIL, because the component does not exist and create returns undefined.

- [ ] **Step 3: Implement** the component, then replace BoardView's add form with
  `<TaskAddDialog v-if="adding" v-model="draft" … @close="adding = false" @added="adding = false; draft = blank()" @error="onEditError" @start="actionError = false">`.
  Remove BoardView's now-unused `save`, `rejected`, `titleMissing`, `assigneeMissing` and `saving` code.

- [ ] **Step 4: Run to see them pass, then the full web suite**

Run: `BUILD=1 run-web.sh`
Expected: PASS, with `board-view.test.ts` unchanged and passing. Build OK.

- [ ] **Step 5: Commit**

```bash
git add web/src web/tests
git commit -m "move the new task form into its own component"
```

### Task 3: Adding from the calendar

**Files:**
- Modify: `web/src/components/MonthGrid.vue`, `web/src/views/CalendarView.vue`, `web/src/styles/base.css`, `README.md`
- Test: `web/tests/calendar-view.test.ts` (mock gains `createTask`)

**Interfaces:**
- Consumes `TaskAddDialog` (Task 2).
- `MonthGrid` emits `add: [date: string]` from:
  - the date number, now `<button type="button" class="num" data-testid="add-day" :aria-label="`Add a task on ${formatDue(c.date)}`">`;
  - a click on the cell whose target is not inside `.chip` or `.more`.
- `CalendarView`:
  - header `New task` button `data-testid="new-task"`, shown when there are calendars;
  - `openAdd(date?: string)` sets `draft.due = date` when given and keeps the rest of the kept draft;
  - `create` calls `api.createTask({ ...input, calendar: calendar.selected })` and goes through the same `afterWrite`
    as edits, so the month reloads and `writeResults` feed the footer.
  - Only one dialog at a time: opening the add form clears `editing` and `dayList`.

- [ ] **Step 1: Write the failing tests** in a `describe('adding')` block:
  - `opens an empty form from New task and adds to the calendar shown`: expects
    `createTask({ calendar: 'Home', title: 'Milk', column: 'todo', assignee: 'a1' })`, a `getMonth('Home', 2026, 4)`
    reload, and the form closed;
  - `opens the form from a day with that day as the due date`: click `add-day` of 2026-04-10, expects the due input
    `2026-04-10` and the button's `aria-label` `Add a task on April 10`;
  - `a click on a chip, a Google task or +N more opens no add form` (the cell's click also covered);
  - `keeps the typed text when reopened from another day`: type a title, close, open 2026-04-12, expects that title
    and due 2026-04-12;
  - `names the account in the footer when an add partly failed`;
  - `stays open and names the account when every account rejected the add`.

- [ ] **Step 2: Run to see them fail**

Run: `run-web.sh tests/calendar-view.test.ts`
Expected: FAIL, because there is no `new-task` button or `add-day` button.

- [ ] **Step 3: Implement.** Style `button.num` like the current `.num` span: no border or background, inherits font,
  pointer cursor, and a visible focus ring. The cell gets `cursor: pointer` only when it has a day.
  README: one sentence on adding from the calendar and on "Every day".

- [ ] **Step 4: Run to see them pass, then everything**

Run: `run-all.sh` (if it times out from load, run `run-api.sh` and `BUILD=1 run-web.sh` separately)
Expected: all pass, build OK.

- [ ] **Step 5: Look at it.** Take screenshots with `shots/cal.mjs` in light/dark and desktop/phone: the header button,
  day numbers and the open form. Expected: no horizontal overflow, day numbers look as before, and the focus ring is
  visible. Also check that Tab reaches a day number and Enter opens the form.

- [ ] **Step 6: Commit**

```bash
git add web/src web/tests README.md
git commit -m "add tasks from the calendar"
```
