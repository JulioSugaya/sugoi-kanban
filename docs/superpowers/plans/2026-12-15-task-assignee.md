# Task Assignee and Description Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each task one assignee, stored only in that person's Google account, and a description.

**Architecture:** The task map already records account id to Google task id, so a single-owner task is a map with one
entry. Writes go to the accounts in that map instead of every account. Names come from the id_token.

**Tech Stack:** Fastify, better-sqlite3, Vue 3, Vitest.

**Spec:** [2026-12-15-task-assignee-design.md](../specs/2026-12-15-task-assignee-design.md)

## Global Constraints

- No new dependencies. Existing databases are upgraded in place without losing data.
- Never log or return Google error text, tokens or task content.

## Review Focus

- The new account fails while moving a task: the old copy must be untouched (Task 2).
- The old copy cannot be deleted: both ids stay recorded and saving again retries (Task 2).
- A double click on Save must not create two tasks (Task 3).
- Two accounts with the same name must be distinguishable (Task 3).
- Reconnecting without ticking Google Tasks must not replace a working token (Task 1).

### Task 1: Account names

**Files:** `api/src/db/schema.ts`, `api/src/db/accounts.ts`, `api/src/oauth.ts`, `api/src/accounts/api.ts`, `shared/types.ts`, tests.

**Interfaces:** `StoredAccount.name?: string`; `replaceToken(uid, accountId, token, name?)`;
`decodeIdTokenName(idToken): string | undefined`; `AccountSummary.name: string`, `AccountSummary.nameMissing?: boolean`.

- [x] Tests: an old database gains the column and keeps its rows; linking stores the name; relinking an unnamed account
  keeps its id and sets name and token; a named one is still refused; missing Tasks scope is refused and changes nothing.
- [x] Implement; run `npx vitest run`.

### Task 2: One owner per task, and descriptions

**Files:** `api/src/tasks/write.ts`, `routes.ts`, `board.ts`, `shared/types.ts`, tests.

**Interfaces:** `POST /api/tasks` takes `assignee: string` (required) and `description?: string`;
`PATCH` takes both as optional, and changing the assignee needs `title`, `due` and `description` too;
`BoardCard.description?: string`.

- [x] Tests: create writes to the assignee only; unknown or missing assignee is a 400 with no Google call; moving
  inserts before deleting; both failure cases from Review Focus; description maps to and from `notes`.
- [x] Implement; run `npx vitest run && npx tsc --noEmit`.

### Task 3: Screens

**Files:** create `web/src/names.ts`, `web/src/components/TaskFields.vue`; modify `BoardView`, `BoardColumn`, `TaskCard`,
`AccountRow`, `api/index.ts`, `base.css`, tests, `README.md`.

**Interfaces:** `displayNames(accounts: AccountSummary[]): Record<string, string>`.

- [x] Tests: assignee options are names; create and edit send assignee and description; card shows tag and
  description; same names get their email; second submit while saving is ignored; unnamed account offers Reconnect.
- [x] Implement; run tests and build; view the screens in a browser.
