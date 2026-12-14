# Sugoi Kanban Board Implementation Plan

> **Revision (local-first, 2026-12-14):** The spec was revised to a local-first design. The app runs on the user's Mac with a Fastify API and SQLite; Firebase, Cloud Functions, and Secret Manager are removed. Google logic is unchanged. Superseded tasks and their replacements:
> - Task 1 (scaffold): `api/` replaces `functions/`; `web/` is unchanged; add `better-sqlite3`, `fastify`, `@fastify/cookie`, `argon2`, `dotenv`.
> - Task 3 (crypto): unchanged, moves to `api/src/crypto.ts`.
> - Task 4 (account repo): SQLite-backed repo in `api/src/db/accounts.ts` using the table layout in the spec.
> - Tasks 6–11: the same functions, exposed as Fastify routes (`/api/...`) instead of `onCall`/`onRequest`. Test with `app.inject`.
> - Task 12 (web Firebase init): replaced by a local login screen and a session check against `/api/auth/me`; router guard unchanged.
> - Task 13 (api.ts): `fetch` wrapper against `/api` instead of `httpsCallable`.
> - Task 18 (emulator integration): replaced by a Fastify integration test against a temporary SQLite file. Deployment (Pi, Cloudflare) is a separate later plan.
> - Add: local user CLI (`npm run user:add`) in `api/src/cli/add-user.ts`.
>
> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Vue 3 + TypeScript Kanban board that aggregates Google Tasks from multiple Google accounts, with a merged month calendar, account administration with colors, and Firebase storage where Google refresh tokens are encrypted.

**Architecture:** A Vite Vue SPA (`web/`) talks only to Firebase Cloud Functions (`functions/`). Functions hold encrypted refresh tokens in Firestore, decrypt them with a key from Secret Manager, and fan out every Google Tasks/Calendar call to all registered accounts. Shared types and status mapping live in `shared/`.

**Tech Stack:** Node 22, TypeScript, Vue 3, Vite, Pinia, Vue Router, Firebase (Auth, Firestore, Cloud Functions v2, Secret Manager), googleapis, Vitest, firebase-functions-test / Firebase Emulator Suite.

**Spec:** `docs/superpowers/specs/2026-12-14-sugoi-kanban-design.md`

## Global Constraints

- Language: TypeScript strict mode in `web/`, `functions/`, `shared/`.
- Node runtime for functions: 22.
- Columns are exactly `To do`, `Doing`, `Blocked`, `Done` (ids: `todo`, `doing`, `blocked`, `done`).
- Google status mapping: `todo`/`doing`/`blocked` → `needsAction`; `done` → `completed`. Column is stored in Firestore taskMap.
- Encryption: AES-256-GCM, 12-byte random IV per record, key from Secret Manager secret `TOKEN_KEY` (32 bytes, base64).
- Calendar = Google Tasks list whose title equals the app calendar name and whose ID is recorded in `users/{uid}/calendars/{name}`.
- Dropdown on calendar screen lists only names in `users/{uid}/calendars`.
- Every write fans out to all registered accounts; the response reports per account `{accountId, ok, error?}`.
- Visual style: tokens taken from https://tasksboard.com/app.

## Review Focus

1. A stored refresh token is revoked (`invalid_grant`) for one account — board and calendar still load from the other accounts and show that account as "needs reconnect".
2. The same Google account is added twice — second add is rejected with a clear message.
3. Deleting an account that has mapped tasks — its entries are removed from taskMap and no fan-out tries it later.
4. Calendar name empty, whitespace-only, or duplicate — rejected before any Google call.
5. A write succeeds for some accounts and fails for others — the response lists each account's result and the UI shows the partial failure.

Each line above has a test in the owning task (Tasks 4, 7, 9, 10, 11).

---

### Task 1: Project scaffold and git

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/tsconfig.json`, `web/index.html`, `web/src/main.ts`
- Create: `functions/package.json`, `functions/tsconfig.json`, `functions/src/index.ts`
- Create: `shared/tsconfig.json`, `.gitignore`, `firebase.json`
- Test: `functions/test/smoke.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: working `npm test` in `functions/` and a building `web/` (`npm run build`).

- [ ] **Step 1: Initialize git and the two packages**

Run: `cd /home/claude/sugoi-kanban && git init && npm create vite@latest web -- --template vue-ts && mkdir -p functions/src functions/test shared`
Expected: `web/` created with Vue + TypeScript template.

- [ ] **Step 2: Install web and functions dependencies**

Run: `cd web && npm i pinia vue-router firebase && cd ../functions && npm i firebase-admin firebase-functions googleapis && npm i -D typescript vitest firebase-functions-test`
Expected: installs succeed with no errors.

- [ ] **Step 3: Write the failing smoke test**

```ts
// functions/test/smoke.test.ts
import { describe, it, expect } from "vitest";
describe("smoke", () => {
  it("runs", () => { expect(1 + 1).toBe(2); });
});
```

- [ ] **Step 4: Run to verify**

Run: `cd functions && npx vitest run`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
cd /home/claude/sugoi-kanban && printf "node_modules\ndist\n.env*\n" > .gitignore && git add -A && git commit -m "scaffold web, functions and shared packages"
```

---

### Task 2: Shared domain types and column/status mapping

**Files:**
- Create: `shared/types.ts`, `shared/status.ts`
- Test: `functions/test/status.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `type ColumnId = "todo" | "doing" | "blocked" | "done"`
  - `interface AccountSummary { id: string; email: string; color: string }`
  - `interface BoardCard { id: string; accountId: string; title: string; due?: string; column: ColumnId; color: string }`
  - `interface AccountResult { accountId: string; ok: boolean; error?: string }`
  - `toGoogleStatus(column: ColumnId): "needsAction" | "completed"`
  - `COLUMNS: readonly ColumnId[]` in order `todo, doing, blocked, done`

- [ ] **Step 1: Write failing tests**

```ts
// functions/test/status.test.ts
import { describe, it, expect } from "vitest";
import { toGoogleStatus, COLUMNS } from "../../shared/status";
describe("status", () => {
  it("maps done to completed", () => expect(toGoogleStatus("done")).toBe("completed"));
  it("maps other columns to needsAction", () => {
    expect(toGoogleStatus("todo")).toBe("needsAction");
    expect(toGoogleStatus("doing")).toBe("needsAction");
    expect(toGoogleStatus("blocked")).toBe("needsAction");
  });
  it("orders columns", () => expect(COLUMNS).toEqual(["todo", "doing", "blocked", "done"]));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/status.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `shared/types.ts` (interfaces above) and `shared/status.ts` (`COLUMNS` and `toGoogleStatus`)**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/status.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add shared functions/test && git commit -m "add shared domain types and column status mapping"
```

---

### Task 3: AES-256-GCM token encryption

**Files:**
- Create: `functions/src/crypto.ts`
- Test: `functions/test/crypto.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `interface Sealed { ciphertext: string; iv: string; tag: string }` (base64 strings)
  - `seal(plaintext: string, keyB64: string): Sealed`
  - `open(sealed: Sealed, keyB64: string): string` — throws on tampering

- [ ] **Step 1: Write failing tests**

```ts
// functions/test/crypto.test.ts
import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { seal, open } from "../src/crypto";
const key = randomBytes(32).toString("base64");
describe("crypto", () => {
  it("round-trips", () => expect(open(seal("refresh-token", key), key)).toBe("refresh-token"));
  it("uses a fresh IV each call", () => expect(seal("x", key).iv).not.toBe(seal("x", key).iv));
  it("rejects tampered ciphertext", () => {
    const s = seal("refresh-token", key);
    const bad = { ...s, ciphertext: Buffer.from("zzzz").toString("base64") };
    expect(() => open(bad, key)).toThrow();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/crypto.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `seal` and `open` with `node:crypto` `createCipheriv("aes-256-gcm")`, 12-byte IV, 16-byte tag. Decode key from base64 and throw if length is not 32 bytes.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/crypto.test.ts`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add AES-256-GCM token sealing"
```

---

### Task 4: Account repository (encrypted storage in Firestore)

**Files:**
- Create: `functions/src/accounts/repo.ts`
- Test: `functions/test/accounts-repo.test.ts`

**Interfaces:**
- Consumes: `seal`, `open`, `Sealed` from Task 3; `AccountSummary` from Task 2
- Produces:
  - `interface StoredAccount extends AccountSummary { refreshToken: Sealed; needsReconnect: boolean }`
  - `interface AccountRepo { list(uid: string): Promise<StoredAccount[]>; add(uid: string, a: StoredAccount): Promise<void>; remove(uid: string, accountId: string): Promise<void>; setColor(uid: string, accountId: string, color: string): Promise<void>; markNeedsReconnect(uid: string, accountId: string): Promise<void>; findByEmail(uid: string, email: string): Promise<StoredAccount | undefined> }`
  - `createAccountRepo(db: Firestore, keyB64: string): AccountRepo` — stores at `users/{uid}/accounts/{accountId}`; refresh token never stored in plaintext.
  - Account colors default to `#4f46e5` for new accounts unless given.

- [ ] **Step 1: Write failing tests** against an in-memory fake (`Map`-backed) passed as the `db` argument, covering: add then list returns the account with `refreshToken` sealed (`refreshToken.ciphertext !== plaintext`); `findByEmail` returns undefined for unknown; `setColor` updates; `remove` deletes; `markNeedsReconnect` sets flag.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/accounts-repo.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the repo using the Firestore collection API (`db.collection(\`users/${uid}/accounts\`)`), sealing the token on write and opening it only in a separate `getRefreshToken(uid, accountId): Promise<string>` method added to the interface.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/accounts-repo.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add encrypted account repository"
```

---

### Task 5: Google client factory

**Files:**
- Create: `functions/src/google/client.ts`
- Test: `functions/test/google-client.test.ts`

**Interfaces:**
- Consumes: `AccountRepo.getRefreshToken` from Task 4
- Produces:
  - `interface GoogleClients { tasks: tasks_v1.Tasks; calendar: calendar_v3.Calendar }` (googleapis types)
  - `createGoogleClients(refreshToken: string, oauth: { clientId: string; clientSecret: string }): GoogleClients`
  - `class InvalidGrantError extends Error` — thrown when Google returns `invalid_grant` on token refresh; callers map it to `markNeedsReconnect`.

- [ ] **Step 1: Write failing test** that sets the refresh token on an `OAuth2Client` (spy on `setCredentials`) and asserts it is called with `{ refresh_token }`, and that a rejected refresh with `invalid_grant` is surfaced as `InvalidGrantError` through a helper `withGoogle(clients, fn)`.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/google-client.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `createGoogleClients` with `new google.auth.OAuth2(clientId, clientSecret)`, `setCredentials({ refresh_token })`, and `google.tasks({version:"v1", auth})`, `google.calendar({version:"v3", auth})`. Implement `withGoogle` to catch `invalid_grant` and rethrow as `InvalidGrantError`.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/google-client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add Google client factory with invalid_grant mapping"
```

---

### Task 6: OAuth start and callback

**Files:**
- Create: `functions/src/oauth.ts`
- Modify: `functions/src/index.ts` (export `oauthStart`, `oauthCallback`)
- Test: `functions/test/oauth.test.ts`

**Interfaces:**
- Consumes: `AccountRepo` (Task 4), `createGoogleClients` (Task 5), `Firestore`
- Produces:
  - `buildAuthUrl(oauth, state: string): string` — scopes: `https://www.googleapis.com/auth/tasks`, `https://www.googleapis.com/auth/calendar.readonly`... **Calendar scope must be `https://www.googleapis.com/auth/calendar` only if calendar creation is needed; use `calendar` for creating task lists in Tasks, so only `tasks` scope is required; include `openid email`**; `access_type=offline`, `prompt=consent`.
  - `handleCallback(params, uid, deps): Promise<{ accountId, email }>` — exchanges code, fetches email from id_token, rejects duplicate email with `AlreadyLinkedError`, stores sealed token.
  - `class AlreadyLinkedError extends Error`

- [ ] **Step 1: Write failing tests** for: `buildAuthUrl` contains `access_type=offline` and `scope` includes `tasks`; `handleCallback` with a mocked token exchange stores the account; second callback with the same email throws `AlreadyLinkedError`.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/oauth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the two functions; wire `oauthStart` (`onCall`, returns `{url}`) and `oauthCallback` (`onRequest`, redirects to the web app) in `functions/src/index.ts`. The `state` carries the Firebase uid, signed with HMAC using a secret.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/oauth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add OAuth start and callback for linking Google accounts"
```

---

### Task 7: Account administration functions

**Files:**
- Create: `functions/src/accounts/api.ts`
- Modify: `functions/src/index.ts` (export `accountsList`, `accountsRemove`, `accountsSetColor`)
- Test: `functions/test/accounts-api.test.ts`

**Interfaces:**
- Consumes: `AccountRepo` (Task 4)
- Produces:
  - `listAccounts(uid): Promise<AccountSummary[]>` (no tokens)
  - `removeAccount(uid, accountId, deps: { repo, taskMap }): Promise<void>` — also removes taskMap entries for that account (Review Focus 3)
  - `setAccountColor(uid, accountId, color): Promise<void>` — rejects anything not matching `/^#[0-9a-fA-F]{6}$/`

- [ ] **Step 1: Write failing tests**: `listAccounts` never includes `refreshToken`; `removeAccount` deletes the account and its taskMap rows; `setAccountColor` rejects `"red"` and accepts `"#ff0000"`.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/accounts-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the three functions and the three `onCall` exports; each exported handler reads `uid` from `request.auth.uid` and throws `HttpsError("unauthenticated")` when missing.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/accounts-api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add account administration functions"
```

---

### Task 8: App calendars (shared Google Tasks lists)

**Files:**
- Create: `functions/src/calendars/api.ts`
- Modify: `functions/src/index.ts` (export `calendarsList`, `calendarsCreate`)
- Test: `functions/test/calendars-api.test.ts`

**Interfaces:**
- Consumes: `AccountRepo` (Task 4), `createGoogleClients` and `withGoogle` (Task 5), `AccountResult` (Task 2)
- Produces:
  - `listAppCalendars(uid, deps): Promise<string[]>` — reads `users/{uid}/calendars` doc ids.
  - `createAppCalendar(uid, name, deps): Promise<{ name: string; results: AccountResult[] }>` — trims name; rejects empty or duplicate (Review Focus 4) before any Google call; for each account, `tasks.tasklists.insert({ requestBody: { title: name } })`; saves `{ listIds: { [accountId]: id } }` to `users/{uid}/calendars/{name}` only for accounts that succeeded.

- [ ] **Step 1: Write failing tests** using a mocked Google client: empty name throws `ValidationError` and makes zero Google calls; duplicate name throws; with two accounts where one insert fails, results show one `ok:false` and the calendar doc records only the successful list id.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/calendars-api.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement both functions and `onCall` exports.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/calendars-api.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add app calendars as shared Google Tasks lists"
```

---

### Task 9: Task write fan-out (create, update, move, delete)

**Files:**
- Create: `functions/src/tasks/write.ts`
- Modify: `functions/src/index.ts` (export `tasksCreate`, `tasksUpdate`, `tasksDelete`)
- Test: `functions/test/tasks-write.test.ts`

**Interfaces:**
- Consumes: `AccountRepo` (Task 4), `createGoogleClients`/`withGoogle` (Task 5), `toGoogleStatus` (Task 2), `AccountResult` (Task 2), calendar doc `listIds` (Task 8)
- Produces:
  - `createTask(uid, input: { calendar: string; title: string; due?: string; column: ColumnId }, deps): Promise<{ localId: string; results: AccountResult[] }>` — inserts into each account's list for that calendar; writes `users/{uid}/taskMap/{localId}` with `{ calendar, column, googleIds: { [accountId]: id } }`.
  - `updateTask(uid, localId, patch: { title?: string; due?: string; column?: ColumnId }, deps): Promise<{ results: AccountResult[] }>` — `column` change updates Google status via `toGoogleStatus` and taskMap.column.
  - `deleteTask(uid, localId, deps): Promise<{ results: AccountResult[] }>`
  - Each per-account failure is recorded; `invalid_grant` triggers `markNeedsReconnect` and an `ok:false` result with `error: "needs reconnect"`.

- [ ] **Step 1: Write failing tests** with mocked clients: `createTask` calls insert once per account; `updateTask` with `column: "done"` calls patch with `status: "completed"`; one account throwing `InvalidGrantError` yields `{accountId, ok:false, error:"needs reconnect"}` and the others still succeed; `deleteTask` removes the taskMap doc.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/tasks-write.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the three functions with `Promise.allSettled` across accounts, and the `onCall` exports.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/tasks-write.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add task create/update/delete fan-out across accounts"
```

---

### Task 10: Board read (merged cards)

**Files:**
- Create: `functions/src/tasks/board.ts`
- Modify: `functions/src/index.ts` (export `boardList`)
- Test: `functions/test/board.test.ts`

**Interfaces:**
- Consumes: `AccountRepo` (Task 4), Google client (Task 5), `BoardCard` (Task 2), taskMap (Task 9)
- Produces:
  - `listBoard(uid, calendar: string, deps): Promise<{ cards: BoardCard[]; results: AccountResult[] }>` — fans out `tasks.tasks.list` for each account's list ID for `calendar`; each card gets `color` from its account and `column` from taskMap (fallback: `done` if Google status is `completed`, else `todo`). Accounts marked `needsReconnect` are skipped and reported with `ok:false`.

- [ ] **Step 1: Write failing tests**: two accounts with different colors produce cards with each account's color; a card with no taskMap entry falls back to `todo`; a `needsReconnect` account is reported and not queried.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/board.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `listBoard` and the `onCall` export.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/board.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add merged board read with account colors"
```

---

### Task 11: Calendar month read

**Files:**
- Create: `functions/src/calendar/month.ts`
- Modify: `functions/src/index.ts` (export `calendarMonth`)
- Test: `functions/test/calendar-month.test.ts`

**Interfaces:**
- Consumes: `listBoard` (Task 10), `BoardCard` (Task 2)
- Produces:
  - `listMonth(uid, calendar: string, year: number, month: number, deps): Promise<{ days: Record<string, BoardCard[]>; results: AccountResult[] }>` — keys are `YYYY-MM-DD` from `card.due`, only for the requested month; cards without `due` are excluded. Timezone: due dates are compared as calendar dates (no time-of-day shifting), using the `due` string's date part.

- [ ] **Step 1: Write failing tests**: a card due `2026-12-03` lands under key `2026-12-03` for December 2026; a card due `2027-01-02` is excluded from December; a card without due is excluded; a card with due `2026-12-31T00:00:00.000Z` lands on `2026-12-31`, not shifted.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx vitest run test/calendar-month.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `listMonth` (pure grouping over `listBoard`) and the `onCall` export.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx vitest run test/calendar-month.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add functions && git commit -m "add month calendar read grouped by due date"
```

---

### Task 12: Web — Firebase init, auth guard and router

**Files:**
- Create: `web/src/firebase.ts`, `web/src/router.ts`, `web/src/views/LoginView.vue`
- Modify: `web/src/main.ts` (install Pinia and router)
- Test: `web/src/router.test.ts`

**Interfaces:**
- Consumes: nothing from functions at runtime; config from `import.meta.env.VITE_FIREBASE_*`
- Produces:
  - `firebaseApp`, `auth`, `functions` exports from `web/src/firebase.ts`
  - Routes: `/login` (LoginView), `/board` (BoardView, default), `/calendar` (CalendarView), `/accounts` (AccountsView). All except `/login` require an authenticated user.

- [ ] **Step 1: Write failing test**: navigating to `/board` with no user redirects to `/login` (mock `onAuthStateChanged` to emit `null`).

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx vitest run src/router.test.ts`
Expected: FAIL. (Add `vitest` and `jsdom` to web devDeps in this step.)

- [ ] **Step 3: Implement `firebase.ts`, `router.ts` with a `beforeEach` guard awaiting the first auth state, `LoginView.vue` with a Google sign-in button, and update `main.ts`.**

- [ ] **Step 4: Run to verify pass**

Run: `cd web && npx vitest run src/router.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "add Firebase init, router and auth guard"
```

---

### Task 13: Web — API client and Pinia stores

**Files:**
- Create: `web/src/api.ts`, `web/src/stores/accounts.ts`, `web/src/stores/board.ts`, `web/src/stores/calendar.ts`
- Test: `web/src/stores/board.test.ts`

**Interfaces:**
- Consumes: callable names from Tasks 6–11 (`accountsList`, `accountsRemove`, `accountsSetColor`, `oauthStart`, `calendarsList`, `calendarsCreate`, `tasksCreate`, `tasksUpdate`, `tasksDelete`, `boardList`, `calendarMonth`)
- Produces:
  - `api.ts`: typed wrappers `api.boardList(calendar)`, `api.tasksCreate(input)`, etc., each returning the server's typed response; errors surface as thrown `FirebaseError`.
  - `useBoardStore()`: `cards: BoardCard[]`, `calendar: string`, `results: AccountResult[]`, `load()`, `move(localId, column)` (optimistic, rolls back on error), `create(input)`.
  - `useAccountsStore()`: `accounts: AccountSummary[]`, `load()`, `remove(id)`, `setColor(id, color)`.
  - `useCalendarStore()`: `names: string[]`, `selected: string`, `days`, `loadNames()`, `loadMonth(year, month)`.

- [ ] **Step 1: Write failing test**: `useBoardStore().move` updates the card column immediately and restores it when `api.tasksUpdate` rejects (mock `api`).

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx vitest run src/stores/board.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `api.ts` with `httpsCallable` from `firebase/functions`, and the three stores with Pinia `defineStore` setup-style.**

- [ ] **Step 4: Run to verify pass**

Run: `cd web && npx vitest run src/stores/board.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "add API client and Pinia stores"
```

---

### Task 14: Web — Accounts screen

**Files:**
- Create: `web/src/views/AccountsView.vue`, `web/src/components/AccountRow.vue`
- Test: `web/src/views/AccountsView.test.ts`

**Interfaces:**
- Consumes: `useAccountsStore` (Task 13), `api.oauthStart`
- Produces: list of accounts with a color swatch input (`<input type="color">`), delete button, and "Add account" button; accounts with `needsReconnect` show "Reconnect" linking to `oauthStart`.

- [ ] **Step 1: Write failing test** that mounts `AccountsView` with two accounts and asserts two rows with each account's color as the swatch value, and that clicking delete calls `store.remove` with the right id.

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx vitest run src/views/AccountsView.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the view and row component.**

- [ ] **Step 4: Run to verify pass**

Run: `cd web && npx vitest run src/views/AccountsView.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "add accounts administration screen"
```

---

### Task 15: Web — Board screen

**Files:**
- Create: `web/src/views/BoardView.vue`, `web/src/components/BoardColumn.vue`, `web/src/components/TaskCard.vue`
- Test: `web/src/views/BoardView.test.ts`

**Interfaces:**
- Consumes: `useBoardStore`, `useCalendarStore.names` (for the calendar selector), `COLUMNS` from `shared/status.ts`
- Produces: four columns in the order `To do`, `Doing`, `Blocked`, `Done`; each `TaskCard` shows title, due date, and a left stripe in the card's `color`; a "New task" form creates in all accounts; a footer shows any `results` with `ok:false` as "Account X failed: …" (Review Focus 5).

- [ ] **Step 1: Write failing test** that mounts `BoardView` with cards from two accounts and asserts four column headers in order, each card's left border uses its account color, and a result with `ok:false` renders a warning mentioning the account email.

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx vitest run src/views/BoardView.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the components; use HTML5 drag-and-drop to call `store.move`.**

- [ ] **Step 4: Run to verify pass**

Run: `cd web && npx vitest run src/views/BoardView.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "add Kanban board screen with account-colored cards"
```

---

### Task 16: Web — Calendar screen

**Files:**
- Create: `web/src/views/CalendarView.vue`, `web/src/components/MonthGrid.vue`
- Test: `web/src/views/CalendarView.test.ts`

**Interfaces:**
- Consumes: `useCalendarStore` (Task 13)
- Produces: a dropdown at the top listing only `names` from `useCalendarStore` (app-created calendars, Review Focus 4 handled server-side); a month grid with prev/next navigation; each day shows its cards colored by account.

- [ ] **Step 1: Write failing test**: dropdown options equal the mocked `names`; changing the month calls `loadMonth` with the new year and month; a day with two cards from different accounts shows two chips with different colors.

- [ ] **Step 2: Run to verify failure**

Run: `cd web && npx vitest run src/views/CalendarView.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the view and month grid.**

- [ ] **Step 4: Run to verify pass**

Run: `cd web && npx vitest run src/views/CalendarView.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "add merged month calendar screen"
```

---

### Task 17: Visual style matching tasksboard.com/app

**Files:**
- Create: `web/src/styles/tokens.css`, `web/src/styles/base.css`
- Modify: `web/src/main.ts` (import styles), the view components only where class names change

**Interfaces:**
- Consumes: the rendered screens from Tasks 14–16
- Produces: CSS custom properties for color, radius, spacing, font, and shadow taken from tasksboard.com/app.

- [ ] **Step 1: Inspect the reference site and record the tokens.** Use WebFetch on https://tasksboard.com/app and record the observed background, surface, accent, text, radius, and font-family values in a comment at the top of `tokens.css`.

- [ ] **Step 2: Write `tokens.css` with those values and `base.css` applying them to `body`, cards, columns, and buttons.**

- [ ] **Step 3: Build and check the bundle**

Run: `cd web && npm run build`
Expected: build succeeds with no TypeScript errors.

- [ ] **Step 4: Run all web tests**

Run: `cd web && npx vitest run`
Expected: PASS, all existing tests.

- [ ] **Step 5: Commit**

```bash
git add web && git commit -m "apply tasksboard-inspired visual tokens"
```

---

### Task 18: Emulator integration and deployment config

**Files:**
- Create: `firebase.json` (functions source, hosting from `web/dist`, emulators for auth, firestore, functions), `functions/test/integration.test.ts`, `README.md`

**Interfaces:**
- Consumes: every exported callable from Tasks 6–11
- Produces: an end-to-end test that runs against the emulators: link an account (stubbed OAuth), create a calendar, create a task, move it to `done`, and read the board showing the account color.

- [ ] **Step 1: Write the failing integration test** using `firebase-functions-test` and the Firestore emulator, with Google calls stubbed at the `createGoogleClients` boundary.

- [ ] **Step 2: Run to verify failure**

Run: `cd functions && npx firebase emulators:exec --only firestore,functions "npx vitest run test/integration.test.ts"`
Expected: FAIL until wiring is complete.

- [ ] **Step 3: Complete the wiring and document in `README.md`: required secrets (`TOKEN_KEY`, OAuth client id and secret, state HMAC key), the Blaze plan requirement, and the `firebase deploy` command.**

- [ ] **Step 4: Run to verify pass**

Run: `cd functions && npx firebase emulators:exec --only firestore,functions "npx vitest run test/integration.test.ts"`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "add emulator integration test and deployment docs"
```

---

## Self-review notes

- Spec coverage: accounts and colors (7, 14), shared app calendar (8), fan-out writes (9), board with four columns and colored cards (10, 15), merged month calendar with app-only dropdown (11, 16), tasksboard style (17), Firebase with encrypted tokens (3, 4), OAuth and multi-account linking (6).
- Review Focus items map to tests: 1 (Task 5, 9, 10), 2 (Task 6), 3 (Task 7), 4 (Task 8), 5 (Tasks 9, 15).
- Type names used across tasks (`AccountSummary`, `BoardCard`, `AccountResult`, `ColumnId`, `AccountRepo`, `InvalidGrantError`) are defined once in Tasks 2, 4, 5 and reused unchanged.
