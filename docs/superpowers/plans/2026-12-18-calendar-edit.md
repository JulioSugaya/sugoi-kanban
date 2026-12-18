# Calendar Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tasks can be edited and deleted from the calendar with the same panel as on the board, including tasks hidden
behind "+N more".

**Architecture:** The board's edit panel moves into a component that takes the write operations as props, so each
screen decides how to save and what to reload. The month grid emits which chip or day was chosen; the calendar screen
opens the shared panel or a list of the day's tasks.

**Tech Stack:** Vue 3, Pinia, Vitest with @vue/test-utils (web only; no API change).

**Spec:** [docs/superpowers/specs/2026-12-18-calendar-edit-design.md](../specs/2026-12-18-calendar-edit-design.md)

## Global Constraints

- Web only. No new dependencies. Node 22 for every command.
- Messages stay word for word: "That change could not be saved.", "That task could not be deleted.",
  "Account <email> could not be updated.", "Title is required.", and the delete confirmation
  `Delete "<title>"? It is also deleted from Google Tasks.`
- Existing test hooks keep their names (`edit-form`, `edit-title`, `edit-due`, `edit-repeat`, `edit-column`,
  `edit-description`, `edit-assignee`, `edit-cancel`, `edit-delete`), so the board's tests keep working unchanged.
- Untracked cards (no `tracked`) never open the panel on either screen.

## Review Focus

- A save that every account rejects keeps the panel open with the account's failure, on the calendar as on the board.
- Saving a task moved to another month: the calendar reloads the month shown, and the task disappears from it.
- Opening a task from the "+N more" list closes the list, so only one dialog is open at a time.
- Keyboard: Tab reaches a tracked chip and Enter opens it; an untracked chip is not in the Tab order.
- A month change while the panel is open does not save into, or reload, the wrong month.

---

### Task 1: Shared edit panel

**Files:**
- Create: `web/src/components/TaskEditPanel.vue`
- Modify: `web/src/views/BoardView.vue`, `web/src/stores/board.ts`
- Test: `web/tests/task-edit-panel.test.ts`; `web/tests/board-view.test.ts` must pass unchanged

**Interfaces:**
- Produces: `TaskEditPanel` with props
  `{ card: BoardCard; names: Record<string, string>; accounts: AccountSummary[]; update: (localId: string, patch: TaskPatch) => Promise<{ results: AccountResult[] }>; remove: (localId: string) => Promise<{ results: AccountResult[] }> }`
  and event `close`. It renders `ModalDialog` (title "Edit task", `side`) with `TaskFields` (prefix `edit`), owns the
  draft, the title/assignee checks, the saving flag, the error messages and the delete confirmation, and emits `close`
  after a save at least one account accepted, or after a delete.
- Produces: the board store's `update` and `remove` return `{ results }` (they already reload the board).

- [ ] **Step 1: Write the failing tests** in `task-edit-panel.test.ts`, mounting the panel directly with `vi.fn()`
  for `update` and `remove`:
  - fields are prefilled from the card (title, description, due as `YYYY-MM-DD`, column, assignee, repeat).
  - submit calls `update('L1', { title, description, due: due || null, column, assignee, repeat: repeat || null })`
    and emits `close` when a result is ok.
  - every result failing keeps it open and shows `Account ann@x.com could not be updated.`
  - `update` throwing shows "That change could not be saved." and does not emit `close`.
  - Delete asks the exact confirmation, calls `remove('L1')` and emits `close`; refusing the confirmation calls nothing.
  - blank title shows "Title is required." and calls nothing.
- [ ] **Step 2: Run** `cd web && npx vitest run tests/task-edit-panel.test.ts`. Expected: FAIL, component not found.
- [ ] **Step 3: Implement** the component by moving the edit-only code out of `BoardView.vue` (`editing`, `openEdit`,
  `submitEdit`, `deleteEditing`, and the shared `save` logic it needs). `BoardView` keeps the new-task dialog and
  renders `<TaskEditPanel v-if="editing" :key="…">` with `update` = `board.update`, `remove` = `board.remove`. Make the
  board store's `update` and `remove` return the write's `{ results }`.
- [ ] **Step 4: Run** `npx vitest run` (whole web suite, board-view included) and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "move the task edit panel into its own component"`

### Task 2: Open tasks from the calendar

**Files:**
- Modify: `web/src/components/MonthGrid.vue`, `web/src/views/CalendarView.vue`, `web/src/styles/base.css`
- Test: `web/tests/calendar-view.test.ts`

**Interfaces:**
- Consumes: `TaskEditPanel` (Task 1), `api.updateTask`, `api.deleteTask`.
- Produces: `MonthGrid` events `select(card: BoardCard)` and `more(date: string)`; a tracked chip is a `<button>` with
  `data-testid="chip"`, an untracked one stays a `div`; "+N more" is a `<button data-testid="more">`. Day list hooks:
  `day-list` (the dialog body) and `day-task` (one button per task).

- [ ] **Step 1: Write the failing tests** in `calendar-view.test.ts` (add `updateTask` and `deleteTask` to the
  `vi.mock` list):
  - clicking a tracked chip opens `edit-form` prefilled with that task; an untracked chip opens nothing and is not a
    button.
  - saving calls `api.updateTask` with the local id, then `api.getMonth` again for the same calendar, year and month,
    and closes the panel; a save every account rejects keeps it open with the account failure.
  - Delete with confirmation calls `api.deleteTask` and reloads the month.
  - with five tasks on one day, clicking `more` opens `day-list` with five `day-task` buttons in order; clicking the
    fourth opens `edit-form` for it and `day-list` is gone. Untracked tasks in the list are shown but disabled.
  - after moving to the next month while the panel is open, a save reloads the month now shown (spec: reload the
    month shown).
- [ ] **Step 2: Run** `cd web && npx vitest run tests/calendar-view.test.ts`. Expected: new tests FAIL.
- [ ] **Step 3: Implement.** In `MonthGrid.vue` render tracked chips as `<button type="button" class="chip">` emitting
  `select`, and "+N more" as a button emitting `more` with the date. In `CalendarView.vue` hold `editing` (a card) and
  `dayList` (a date); render `ModalDialog` titled with the formatted date (`formatDue`) listing the day's tasks, and
  `TaskEditPanel` with `update`/`remove` that call the API and then `load()`. Choosing from the list sets `dayList` to
  empty before setting `editing`. Style chip buttons to look like the current chips (full width, left aligned, no
  border) and "+N more" like a link.
- [ ] **Step 4: Run** `npx vitest run` and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "edit tasks from the calendar"`

### Task 3: Release check

**Files:**
- Modify: `README.md` (one sentence: tasks can be opened and edited from the calendar, including busy days via "+N more")

- [ ] **Step 1: Write** the README sentence next to the existing board and calendar description.
- [ ] **Step 2: Run** the full web suite, the web build, and the API suite (unchanged, must still pass). Expected: all pass.
- [ ] **Step 3: Build the Caddy image** with `docker build -f deploy/caddy.Dockerfile .`. Expected: succeeds.
- [ ] **Step 4: Commit** `git add README.md && git commit -m "mention editing from the calendar"`
