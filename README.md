# Sugoi Kanban Board

A Kanban board (To do, Doing, Blocked, Done) and merged month calendar over the Google Tasks of several Google accounts. A Fastify API with SQLite (`api/`) serves a Vue 3 app (`web/`).

The board shows what needs doing now: unfinished tasks due today or earlier (or without a due date), and tasks finished this month. The calendar shows everything, and any task the app created can be opened there to edit or delete it; on a busy day, "+N more" lists all of that day's tasks. New task adds a task from the calendar too, and a click on a day (or its date number) adds one due that day. A task with a due date can repeat every N days, weeks, months or years ("Repeat every 2 weeks"): when it is done, in the app or in Google Tasks, the app creates the next one, due on the next date of the series. A task every N days finished late comes back N days after it was finished; "today" is the API's local date, so set `TZ` on the server. Google Tasks cannot share its own repeat setting with other apps, so the app keeps the rule; tasks created directly in Google do not repeat.

This guide covers local development on macOS. To run the app on a Raspberry Pi, see [deploy/README.md](deploy/README.md).

## 1. Prerequisites

Node 22 or newer.

```sh
# Homebrew
brew install node@22

# or nvm
nvm install 22
nvm use 22
```

Check with `node --version` (should print v22.x).

## 2. Install dependencies

```sh
# from the repository root
(cd api && npm install)
(cd web && npm install)
```

## 3. Google OAuth setup

> **To verify:** the Google Cloud console steps below and the 7-day refresh-token expiry were written from general knowledge. They were not checked against the live console or current Google documentation, so menu names and limits may differ. Check them against Google's current docs.

You need your own OAuth client; the Google client id and secret come from you, and the API will not start without them (next section).

1. In the [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. Enable the **Google Tasks API** (APIs and Services, Library). *(to verify)*
3. Configure the **OAuth consent screen** and keep its publishing status at **Testing**. *(to verify)*
4. Under Audience (Test users), add every Google account you intend to link. Accounts not listed cannot sign in. *(to verify)*
5. Create credentials: **OAuth client ID**, application type **Web application**. *(to verify)*
6. Add this Authorized redirect URI exactly: `http://localhost:5173/api/oauth/callback`
7. Keep the client id and secret at hand: you paste them into `api/.env` in the next section.

The app requests only the Tasks scope plus `openid email profile` (the profile gives the account's name). On Google's permission screen, tick the Google Tasks box: linking is refused without it. While the consent screen is in Testing, Google is expected to expire refresh tokens after 7 days *(to verify)*; the app then marks the account "needs reconnect" and you reconnect it from the Accounts screen.

## 4. Configure the API

```sh
# from the repository root
cp api/.env.example api/.env
```

`api/.env` is git-ignored. Never commit it. Fill in these values:

| Variable | Where it comes from |
| --- | --- |
| `TOKEN_KEY` | Generate: `openssl rand -base64 32` |
| `SESSION_SECRET` | Generate: `openssl rand -base64 32` |
| `STATE_SECRET` | Generate: `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID` | From you: the OAuth client you created in section 3 |
| `GOOGLE_CLIENT_SECRET` | From you: the OAuth client you created in section 3 |

Run the `openssl` command once per secret and paste each result into `.env`. Use a different value for each.

Keep `OAUTH_REDIRECT_URI=http://localhost:5173/api/oauth/callback` and `COOKIE_SECURE=false` as in the example (the session cookie is Secure by default, which Safari rejects on plain http://localhost).

Back up `TOKEN_KEY`: if it is lost or changed, every stored Google link becomes unreadable and the accounts must be linked again.

## 5. Create a user

From the repository root:

```sh
(cd api && npm run user:add -- <username>)
```

You are prompted for a password (at least 8 characters). This is the login for the app itself, not a Google password. You can add more users: everyone sees and edits the same board, calendars and linked Google accounts.

## 6. Run

Two terminals.

```sh
# Terminal 1 (from the repository root): API on 127.0.0.1:3000
cd api && npm run dev

# Terminal 2 (from the repository root): web app on port 5173
cd web && npm run dev
```

Open http://localhost:5173 and log in, then open Accounts and link each Google account, and create a calendar under Manage calendars. Deleting a calendar there permanently deletes its list and tasks from every linked Google account. A task is created only in the account of its assignee. An account linked before names were stored shows "Reconnect to get the name"; reconnecting keeps its tasks. Vite proxies `/api` to the API, so always use port 5173 in the browser.

The SQLite database is created at `api/data/sugoi.db` (git-ignored).

## Tests and build

```sh
# from the repository root
(cd api && npx vitest run && npx tsc --noEmit)
(cd web && npx vitest run && npm run build)
```

`api/test/integration.test.ts` runs the whole flow (login, link account, calendar, task, board) against a temporary SQLite file with all Google calls stubbed; it needs no network or credentials.

## Known limitations

See the Known limitations section of the [design doc](docs/superpowers/specs/2026-12-14-sugoi-kanban-design.md). In short: sessions are stateless signed tokens (logout only clears the cookie; rotate `SESSION_SECRET` to invalidate all sessions), and login rate limiting is in memory and resets on restart.
