# Sugoi Kanban Board — Design (Local-first revision)

Date: 2026-12-14
Status: Approved by user. Supersedes the Cloud Functions / Firebase version of this design.

## Intent

A Kanban board that aggregates Google Tasks from several Google accounts into one
view. Tasks are organized in four columns (To do, Doing, Blocked, Done). Each
account has a color, and its tasks appear as colored cards. A calendar screen
merges the month's tasks from all accounts. Anything created in the app is
written to every registered account, so the accounts stay in sync.

The app first runs on the user's Mac. Deployment to a Raspberry Pi with remote
access (Cloudflare) comes later, in a separate design.

## Goals

- Register multiple Google accounts; list, delete, and pick a color per account.
- Shared app-created calendar (a Google Tasks list with the app's name) created in every registered account.
- Create/edit/move/delete tasks on the board; each write goes to all accounts.
- Board screen: four columns, cards colored by source account.
- Calendar screen: month grid merging tasks from all accounts; top dropdown lists only app-created calendar names.
- Local family-style login (one or more local users) before any data is shown.
- Visual style follows https://tasksboard.com/app.
- Refresh tokens and account secrets stored encrypted in SQLite.

## Non-goals

- Editing tasks that were not created by the app (read-only where unsupported).
- Native mobile apps, offline mode, real-time collaboration.
- Google Calendar event creation (tasks only, shown on the calendar by due date).
- Raspberry Pi deployment, Cloudflare, production OAuth consent screen (later design).

## Anti-goals

- Storing any Google refresh token or secret in plaintext, in logs, or in the browser.
- Silent divergence between accounts: a failed write to one account must be visible.

## Constraints

- Stack: Vue 3 + TypeScript + Vite, Pinia, Vue Router (web); Node 22 + TypeScript + Fastify (api).
- Storage: SQLite (one file, `data/sugoi.db`), via `better-sqlite3`.
- Google APIs: Tasks API and OAuth 2.0 with offline access. Scope: `tasks` plus `openid email`.
- OAuth redirect for local dev: `http://localhost:5173/api/oauth/callback` (plain http is allowed by Google for localhost only). It goes through the Vite proxy to the API on port 3000, so the callback's relative redirect to `/accounts` lands on the SPA. Set via `OAUTH_REDIRECT_URI`.
- Consent screen stays in "Testing" during development; only listed test users can link accounts.
- Secrets in a git-ignored `.env` file: `TOKEN_KEY` (32 bytes, base64), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `STATE_SECRET`.
- Runs on the user's macOS machine. Node 22 must be installed.

## Approaches considered

1. **Local Fastify API + SQLite (chosen).** Same operations as the Cloud Functions design, no cloud dependency, easy to move to a Raspberry Pi later.
2. **Keep Firebase.** Conflicts with the offline/local requirement. Rejected.
3. **Browser-only.** Re-consent on every visit and token storage is only as safe as a browser-held key. Rejected.

## Architecture

- `web/` — Vue 3 SPA, served by Vite on `localhost:5173`. Proxies `/api` to the backend on port 3000.
- `api/` — Fastify server on `localhost:3000`:
  - `auth/*` — local login (argon2 password hashes), session cookie (HttpOnly, SameSite=Lax), logout.
  - `oauth/start`, `oauth/callback` — link a Google account, store the sealed refresh token.
  - `accounts/*` — list, delete, set color.
  - `calendars/*` — list app calendars, create one in all accounts.
  - `tasks/*` — create, update, delete (fan-out to all accounts), board read, month read.
- `shared/` — domain types and column/status mapping, imported by `web/` and `api/`.
- SQLite tables:
  - `users(id, username, password_hash)`
  - `accounts(id, user_id, email, color, refresh_token_ct, refresh_token_iv, refresh_token_tag, needs_reconnect)`
  - `calendars(user_id, name, list_ids_json)` — primary key `(user_id, name)`.
  - `task_map(user_id, local_id, calendar, column, google_ids_json)`.

## Data flow

- Write: web → api → for each account: decrypt token, refresh access token, call Google.
  Result per account is returned; failures are reported per account.
- Read board: api fans out to each account's list for the calendar, tags each task with its account color, returns the merged list.
- Read calendar: same fan-out, grouped by due date for the requested month.

## Encryption

- AES-256-GCM, random 12-byte IV per record, key from `.env` (`TOKEN_KEY`).
- Only ciphertext, IV, and auth tag are stored.

## Screens

- Login: username and password.
- Accounts: list with color swatch, add account (Google sign-in), delete, change color, "Reconnect" when a token is invalid.
- Board: four columns (To do, Doing, Blocked, Done); card = title, due date, account color stripe; "new task" creates in all accounts; footer shows per-account failures.
- Calendar: month grid, calendar-name dropdown (app-created only), tasks on due dates colored by account.

## Calls I made (not user-specified)

- Google Tasks has no native "Doing" or "Blocked" status. The column is stored in `task_map`; Google status is `completed` for Done and `needsAction` otherwise.
- "Calendar" in the app means a Google Tasks list created with the app's name in each account.
- Local users are created by a CLI command (`npm run user:add`), since public signup is not needed.
- Visual style: follow tasksboard.com/app; exact tokens taken from that site during implementation.

## Left to the builder

- Exact visual tokens and component layout.
- Retry and partial-failure UX for multi-account writes.
- Test strategy details (unit tests for crypto, storage, and fan-out; API route tests with Fastify inject).

## Known limitations

- Sessions are stateless signed tokens. Logout only clears the cookie; a token stays valid until it expires (7 days). Server-side revocation is a later step that must land before remote access is enabled. Rotating `SESSION_SECRET` is the emergency kill switch: it invalidates every session at once.
- Login rate limiting is per username and IP, in memory, and resets on restart. A per-IP limit and a cap on concurrent password verifications are deferred to the remote-access step.
