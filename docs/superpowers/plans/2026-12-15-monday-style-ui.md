# monday.com-inspired UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restyle the web app in the spirit of monday.com's Kanban view without changing what it does.

**Architecture:** All work is in `web/`. Colours and spacing stay in `tokens.css`, shared rules in `base.css`.
One new component (`ModalDialog.vue`, built on the native `<dialog>`) hosts the add and edit forms.

**Tech Stack:** Vue 3, plain CSS, Vitest.

**Spec:** [2026-12-15-monday-style-ui-design.md](../specs/2026-12-15-monday-style-ui-design.md)

## Global Constraints

- No new dependencies; no API, data or sync changes; no monday.com logo, name or artwork; no dark mode.
- Text on coloured areas meets WCAG AA (4.5:1).
- Existing `data-testid` and `data-test` hooks keep working.

## Review Focus

- A due date shown in a timezone west of UTC must not slip to the previous day (Task 1).
- A due date in another year must show its year (Task 1).
- Creating a task that every account rejects must keep the form open with what was typed (Task 3).
- An error raised while a dialog covers the board must be visible inside the dialog (Task 3).
- Very long titles or emails must wrap, not widen the page (Task 4, checked in the browser).

### Task 1: Readable due dates

**Files:** Create `web/src/dates.ts`, `web/tests/dates.test.ts`.

**Interfaces:** Produces `formatDue(due: string, today?: Date): string`.

- [x] Test, with today in 2026: `2026-12-20` and `2026-12-20T00:00:00.000Z` give `Dec 20`; `2027-01-05` gives
  `Jan 5, 2027`; `garbage` is returned unchanged. Run, expect failure.
- [x] Implement from the date text, never through a `Date` (no timezone shift). Run, expect pass.

### Task 2: Sidebar, columns and cards

**Files:** Modify `App.vue`, `BoardColumn.vue`, `TaskCard.vue`, `AccountsView.vue`; tests `app-nav`, `board-view`, `accounts-view`.

**Interfaces:** Produces classes `app-shell`, `app-sidebar`, `status-<column id>`, `account-dot`.

- [x] Tests: each column shows its count in `[data-testid="column-count"]` (`2,1,0,0` for the fixture); the account
  colour is the background of `[data-testid="account-dot"]`; the card shows the formatted date; Accounts no longer
  repeats the navigation links. Run, expect failure.
- [x] Implement. Run, expect pass.

### Task 3: Add dialog and edit side panel

**Files:** Create `web/src/components/ModalDialog.vue`, `web/tests/modal-dialog.test.ts`; modify `BoardView.vue`, `board-view.test.ts`.

**Interfaces:** Produces `ModalDialog` with props `title: string`, `side?: boolean`, emit `close`, default slot.

- [x] Tests: the dialog emits `close` on Escape (`cancel`), backdrop press and its close button, but not on a press
  inside; `[data-testid="new-task"]` opens the form; it closes after success; it stays open with its text when the
  request throws or every account fails, showing the error inside the dialog. Run, expect failure.
- [x] Implement. Run, expect pass.

### Task 4: Look of every screen

**Files:** Modify `tokens.css`, `base.css`, `MonthGrid.vue`, `CalendarView.vue`, `LoginView.vue`, `UnavailableView.vue`.

- [x] Test `readableText(hex: string): string` (new `web/src/colors.ts`): dark text on `#ffff00`, white on `#4f46e5`.
- [x] Apply the tokens and layout. Calendar chips keep the account colour and use `readableText` for their label.
- [x] Run all tests and `npm run build`; check contrast; view every screen in a browser at desktop and phone width
  with stubbed data, including a very long title.
