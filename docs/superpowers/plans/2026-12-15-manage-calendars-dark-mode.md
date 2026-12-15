# Manage Calendars and Dark Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create, rename, recolor and delete calendars on their own screen, and add a dark theme.

**Architecture:** Calendars stay keyed by name; a rename updates `calendars` and `task_map` in one transaction. The
per-account fan-out moves from `tasks/write.ts` to `google/fanOut.ts` so both features share it. The theme is a set of
CSS `light-dark()` tokens switched by `color-scheme`.

**Tech Stack:** Fastify, better-sqlite3, Vue 3, plain CSS, Vitest.

**Spec:** [2026-12-15-manage-calendars-dark-mode-design.md](../specs/2026-12-15-manage-calendars-dark-mode-design.md)

## Global Constraints

- No new dependencies. Existing databases are upgraded in place. Never log or return Google error text.
- Text meets WCAG AA (4.5:1) in both themes.

## Review Focus

- Deleting must never touch a Google list the app did not record (Task 1).
- A partly failed delete keeps the failed account's tasks editable and can be retried (Task 1).
- Renaming must keep existing tasks attached to the calendar (Task 1).
- Names with `/`, `?` or `&` must work (Task 1: the name travels as a query value).
- Browser storage being unavailable must not break the app (Task 3).

### Task 1: Calendar API

**Files:** `api/src/google/fanOut.ts` (new), `api/src/tasks/write.ts`, `api/src/calendars/*.ts`, `api/src/db/schema.ts`, `shared/types.ts`, tests.

**Interfaces:** `CalendarSummary { name: string; color: string }`; `GET /api/calendars` returns `CalendarSummary[]`;
`POST` takes `color?`; `PATCH /api/calendars?calendar=<name>` takes `{ name }` or `{ color }` and returns `{ results }`;
`DELETE /api/calendars?calendar=<name>` returns `{ results }`.

- [x] Failing tests, implementation, `npx vitest run && npx tsc --noEmit`.

### Task 2: Manage calendars screen

**Files:** `web/src/views/ManageCalendarsView.vue`, `web/src/components/CalendarRow.vue` (new); router, `App.vue`,
`BoardView`, `CalendarView`, `MonthGrid`, calendar store, API client, tests.

- [x] Failing tests, implementation, `npx vitest run`.

### Task 3: Dark mode

**Files:** `web/src/theme.ts` (new), `tokens.css`, `base.css`, `App.vue`, `main.ts`, `index.html`, tests, `README.md`.

**Interfaces:** `theme: Ref<'system' | 'light' | 'dark'>`, `setTheme(t)`, `initTheme()`.

- [x] Failing tests, implementation, build, contrast check, every screen viewed in both themes.
