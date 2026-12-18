# Repeating Tasks and "Now" Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tasks can repeat every week, month or year (the next one is created when one is done), and the board shows
only undone tasks due up to today plus tasks done this month.

**Architecture:** The repeat rule lives in the app's task record (`task_map`), because Google Tasks has no recurrence
other apps can use. The API creates the successor when a task moves to Done in the app, or when a board load sees
Google report it completed. The board filter is applied in the web app, with the device's date.

**Tech Stack:** Node 22, TypeScript, Fastify, better-sqlite3, googleapis (API); Vue 3, Pinia (web); Vitest for both.

**Spec:** [docs/superpowers/specs/2026-12-18-repeating-tasks-design.md](../specs/2026-12-18-repeating-tasks-design.md)

## Global Constraints

- No new dependencies. Run every command with Node 22 (`node -v` must print v22.x).
- The API does not import `shared/` (tsconfig rootDir is `src/`): types added to `shared/types.ts` are mirrored in the
  API with a "Mirrors …" comment, as `BoardCard` already is.
- Google `due` values are midnight UTC RFC 3339 (`2026-12-18T00:00:00.000Z`); date logic reads the `YYYY-MM-DD` text,
  never a `Date` in local time.
- Errors shown to users are short sentences; logs receive only error class names, never messages or task content.
- Repeat values are exactly `"week" | "month" | "year"`; "does not repeat" is `null` in a patch and absent elsewhere.
- Schema changes use `addColumn` in `api/src/db/schema.ts`, so existing databases (the Pi's) upgrade on start.

## Review Focus

- Board and calendar load at the same time and both see a completed repeating task: exactly one successor is created.
- Google rejects the successor's insert: the claim is released and the next load tries again.
- A series started on Jan 31: Feb 28, then Mar 31; a yearly series from Feb 29, 2028: Feb 28, 2029.
- A monthly task due Jan 5 finished on Mar 20: the successor is due Feb 5 (after the task's own due date, not today).
- A card dragged to Done whose due date is in an earlier month stays visible in Done until the next reload.

---

### Task 1: Next due date

**Files:**
- Create: `api/src/tasks/repeat.ts`
- Test: `api/test/repeat.test.ts`

**Interfaces:**
- Produces: `export type Repeat = "week" | "month" | "year"`, `export const REPEATS: readonly Repeat[]`,
  `export function isRepeat(v: unknown): v is Repeat`,
  `export function nextDue(start: string, current: string, repeat: Repeat): string` (all dates `YYYY-MM-DD`; returns
  the first date of the series `start + k × interval`, k ≥ 1, that is later than `current`).

- [ ] **Step 1: Write the failing tests** in `api/test/repeat.test.ts`:

```ts
expect(nextDue("2026-12-18", "2026-12-18", "week")).toBe("2026-12-25");
expect(nextDue("2026-12-28", "2026-12-28", "week")).toBe("2027-01-04");
expect(nextDue("2026-01-31", "2026-01-31", "month")).toBe("2026-02-28");
expect(nextDue("2026-01-31", "2026-02-28", "month")).toBe("2026-03-31");
expect(nextDue("2028-01-31", "2028-01-31", "month")).toBe("2028-02-29");
expect(nextDue("2028-02-29", "2028-02-29", "year")).toBe("2029-02-28");
expect(nextDue("2028-02-29", "2031-02-28", "year")).toBe("2032-02-29");
expect(nextDue("2026-01-05", "2026-01-05", "month")).toBe("2026-02-05"); // late finish does not matter
expect(nextDue("2026-12-31", "2026-12-31", "month")).toBe("2027-01-31");
expect(isRepeat("month")).toBe(true);
expect(isRepeat("day")).toBe(false);
```

- [ ] **Step 2: Run** `cd api && npx vitest run test/repeat.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `api/src/tasks/repeat.ts`. Compute the k-th date from `start` in UTC
  (`Date.UTC(y, m + k, 1)` then clamp the day to that month's length; weeks add `7 × k` days); loop k from 1 until the
  result is later than `current` (string comparison works for `YYYY-MM-DD`). Cap the loop at 10 000 iterations.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `git add api/src/tasks/repeat.ts api/test/repeat.test.ts && git commit -m "compute the next due date of a repeating task"`

### Task 2: Store the repeat and accept it on create and edit

**Files:**
- Modify: `api/src/db/schema.ts`, `api/src/tasks/taskMap.ts`, `api/src/tasks/write.ts`, `api/src/tasks/routes.ts`,
  `api/src/tasks/board.ts`, `shared/types.ts`
- Test: `api/test/tasks-write.test.ts`, `api/test/board.test.ts`, `api/test/schema.test.ts`

**Interfaces:**
- Consumes: `Repeat`, `isRepeat` (Task 1).
- Produces:
  - `task_map` columns `repeat`, `repeat_start`, `next_id` (TEXT, nullable).
  - `TaskMapEntry` gains `repeat?: Repeat; repeatStart?: string; nextId?: string` (absent when the column is NULL);
    `put` and `get` read and write them.
  - `createTask` input gains `repeat?: Repeat`; `TaskPatch` gains `repeat?: Repeat | null`.
  - `BoardCard` (API and `shared/types.ts`) gains `repeat?: Repeat` and `completed?: string` (Google's `completed`
    timestamp, only for completed tasks).

- [ ] **Step 1: Write the failing tests.**
  - `schema.test.ts`: an old database without the three columns opens and gains them.
  - `tasks-write.test.ts`:
    - create with `{ due: "2026-12-18", repeat: "month" }` stores `repeat: "month", repeatStart: "2026-12-18"`.
    - create with `repeat: "month"` and no due → 400 `"A repeating task needs a due date"`; with `repeat: "day"` → 400
      `"Invalid repeat"`.
    - patch `{ due: "2027-01-10" }` on a repeating task sets `repeatStart` to `"2027-01-10"`.
    - patch `{ repeat: null }` removes `repeat` and `repeatStart`; patch `{ due: null }` on a repeating task without
      `repeat: null` → 400 `"A repeating task needs a due date"`.
    - patch `{ repeat: "week" }` on a task whose record has no `repeatStart` and with no `due` in the patch → 400
      `"A repeating task needs a due date"`.
    - a move to another assignee keeps `repeat` and `repeatStart`.
  - `board.test.ts`: a mapped task with `repeat: "week"` gives a card with `repeat: "week"`; a Google task with
    `status: "completed", completed: "2026-12-10T08:00:00.000Z"` gives `completed` with that value.
- [ ] **Step 2: Run** `cd api && npx vitest run test/schema.test.ts test/tasks-write.test.ts test/board.test.ts`.
  Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Add the columns with `addColumn`. Extend `TaskMapEntry`, `get`, `put`. In `createTask`
  and `updateTask` validate with `isRepeat`; `repeatStart` is the due date's `YYYY-MM-DD`. `updateTask` writes the record
  change in the same `map.mutate` that records the column, and also when the patch changes only `due` or `repeat`
  (a repeat change needs no Google write: skip Google when the body is empty but the record changes). Pass
  `repeat` through `routes.ts`. In `board.ts` add `repeat` from the mapped entry (extend `mappedIndex`) and `completed`
  from `t.completed`.
- [ ] **Step 4: Run** the same command, then the whole suite `npx vitest run` and `npx tsc --noEmit -p tsconfig.json`.
  Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `git add api shared && git commit -m "store a repeat rule on tasks"`

### Task 3: Create the next task when one is done

**Files:**
- Create: `api/src/tasks/next.ts`
- Modify: `api/src/tasks/write.ts`, `api/src/tasks/board.ts`, `api/src/tasks/taskMap.ts`
- Test: `api/test/repeat-next.test.ts`

**Interfaces:**
- Consumes: `nextDue` (Task 1); `TaskMapEntry.repeat/repeatStart/nextId`, `insertTask` (export it from `write.ts`).
- Produces:
  - `TaskMapRepo.claimNext(uid, localId): string | undefined`: in one transaction, if the entry repeats and has no
    `nextId`, stores a new UUID as `nextId` and returns it; otherwise returns undefined.
    `TaskMapRepo.releaseNext(uid, localId, nextId)`: clears `nextId` only if it still equals `nextId`.
  - `createNextTask(uid, localId, done: { accountId: string; title: string; notes?: string; due: string }, deps: TaskWriteDeps): Promise<BoardCard | undefined>`
    in `next.ts`: claims, inserts the successor in `done.accountId`'s account (column `todo`, same calendar, due
    `nextDue(repeatStart, due, repeat)` as midnight UTC, same `repeat` and `repeatStart`), records it under the claimed
    id, and returns its card. On any failure it releases the claim, logs the error class name and returns undefined.

- [ ] **Step 1: Write the failing tests** in `api/test/repeat-next.test.ts` (reuse the mock setup of
  `tasks-write.test.ts`; add `tasks.get` to the mock):
  - PATCH `{ column: "done" }` on a monthly task due 2026-12-18 inserts one task with `due: "2027-01-18T00:00:00.000Z"`,
    `status: "needsAction"`, same title and notes, in the same account, and the record holds a new entry with
    `repeat: "month"`, `repeatStart: "2026-12-18"`, `column: "todo"`.
  - A second PATCH to `todo` and back to `done` inserts nothing more.
  - A non-repeating task moved to done inserts nothing.
  - Insert fails for the successor → the PATCH still succeeds for the done task, `nextId` is cleared, and a later
    PATCH to done creates it.
  - Board load where Google returns the mapped repeating task with `status: "completed"` while the record says `todo`:
    the record becomes `done`, one successor is inserted, and the response includes both cards.
  - Two board loads started together (`Promise.all`) insert exactly one successor.
  - A completed untracked Google task creates nothing.
- [ ] **Step 2: Run** `cd api && npx vitest run test/repeat-next.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `updateTask`, after a successful patch that set `column` to `done`, read the task with
  `tasks.get` from the first owner account and call `createNextTask` (its failure never fails the PATCH). In
  `listBoard`, after cards are collected, for each tracked card whose Google status is completed while the record's
  column is not `done`: set the record's column to `done`, set the card's column to `done`; then, for each completed
  repeating tracked card, call `createNextTask` sequentially and append returned cards. `claimNext` is the only guard
  against duplicates; it must run inside `db.transaction`.
- [ ] **Step 4: Run** the new test file, then `npx vitest run` and `npx tsc --noEmit -p tsconfig.json`. Expected: PASS.
- [ ] **Step 5: Commit** `git add api/src/tasks api/test/repeat-next.test.ts && git commit -m "create the next task when a repeating task is done"`

### Task 4: Repeat in the task form and the ↻ mark

**Files:**
- Modify: `web/src/api/index.ts` (types `NewTaskInput`, `TaskPatch`), `web/src/components/TaskFields.vue`,
  `web/src/views/BoardView.vue`, `web/src/components/TaskCard.vue`, `web/src/components/MonthGrid.vue`
- Test: `web/tests/board-view.test.ts`, `web/tests/calendar-view.test.ts`

**Interfaces:**
- Consumes: `BoardCard.repeat` (Task 2, via `shared/types.ts`).
- Produces: `TaskDraft.repeat: '' | 'week' | 'month' | 'year'`; test hooks `new-repeat`, `edit-repeat`, `repeat-mark`.

- [ ] **Step 1: Write the failing tests** in `board-view.test.ts`:
  - The `new-repeat` select has options "Does not repeat", "Every week", "Every month", "Every year" and is disabled
    while `new-due` is empty.
  - Adding with due 2026-12-18 and "Every month" posts `repeat: "month"`; without a repeat the body has no `repeat`.
  - Clearing the due date resets the repeat to "Does not repeat".
  - Editing a card with `repeat: "week"` shows "Every week"; saving with "Does not repeat" sends `repeat: null`.
  - A card with `repeat` shows `repeat-mark` with the title "Repeats every week".
  - In `calendar-view.test.ts`: a chip of a repeating card starts with "↻ ".
- [ ] **Step 2: Run** `cd web && npx vitest run tests/board-view.test.ts tests/calendar-view.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the select in `TaskFields.vue` after the due date (a `watch` on `draft.due` clears
  `repeat` when it becomes empty), the draft field in `BoardView.vue` (`blank()`, `openEdit`, `submit`, `submitEdit`),
  the mark in `TaskCard.vue` next to the due date, and the "↻ " prefix in `MonthGrid.vue`.
- [ ] **Step 4: Run** the same command, then `npx vitest run` and `npm run build`. Expected: PASS, build succeeds.
- [ ] **Step 5: Commit** `git add web shared && git commit -m "let tasks repeat every week, month or year"`

### Task 5: Board shows only what is due and what was done this month

**Files:**
- Create: `web/src/boardFilter.ts`
- Modify: `web/src/views/BoardView.vue`, `web/src/stores/board.ts`
- Test: `web/tests/board-filter.test.ts`, `web/tests/board-view.test.ts`, `web/tests/stores.test.ts`

**Interfaces:**
- Consumes: `BoardCard.completed` (Task 2).
- Produces: `export function onBoard(card: BoardCard, now: Date): boolean`.

- [ ] **Step 1: Write the failing tests** in `board-filter.test.ts` with `now = new Date(2026, 11, 18, 23, 30)` (local):
  - todo due `2026-12-18T00:00:00.000Z` → true; due `2026-12-01…` → true; due `2026-12-19…` → false; no due → true.
  - doing and blocked follow the same rule.
  - done with `completed` = local Dec 1 00:05 as ISO → true; completed Nov 30 local 23:00 → false.
  - done without `completed`, due `2026-12-03…` → true; due `2026-11-30…` → false; neither → false.
  - In `board-view.test.ts`: a future todo card is not rendered and the To do count excludes it.
  - In `stores.test.ts`: `move(id, 'done')` sets the card's `completed` to now before the request resolves.
- [ ] **Step 2: Run** `cd web && npx vitest run tests/board-filter.test.ts tests/board-view.test.ts tests/stores.test.ts`.
  Expected: FAIL.
- [ ] **Step 3: Implement** `onBoard`: today is the local `YYYY-MM-DD` of `now`; undone cards pass when they have no
  due or `due.slice(0, 10) <= today`; done cards pass when `completed` (as a local `Date`) is in `now`'s year and month,
  otherwise when `due.slice(0, 7)` equals `now`'s local `YYYY-MM`. Use it in `BoardView`'s `columns` computed. In the
  store's `move`, set `completed = new Date().toISOString()` on cards moved to done and restore it on rollback.
- [ ] **Step 4: Run** the same command, then `npx vitest run` and `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `git add web && git commit -m "show only due tasks and this month's done tasks on the board"`

### Task 6: Documentation and release check

**Files:**
- Modify: `README.md` (a short "Repeating tasks" paragraph after the board description), `deploy/README.md` (nothing to
  migrate: one sentence under Updating that the database upgrades itself on start)

- [ ] **Step 1: Write** the two documentation changes.
- [ ] **Step 2: Run** the full API suite, types, the full web suite and the web build. Expected: all pass.
- [ ] **Step 3: Build both images** with `docker build -f deploy/api.Dockerfile .` and `docker build -f deploy/caddy.Dockerfile .`.
  Expected: both succeed.
- [ ] **Step 4: Start the API image against a copy of a database made before this change** (the Mac's
  `api/data/sugoi.db`, copied to a temporary folder) and check that it becomes healthy and the three columns exist.
- [ ] **Step 5: Commit** `git add README.md deploy/README.md && git commit -m "document repeating tasks"`
