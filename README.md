# Sugoi Kanban Board

A Kanban board (To do, Doing, Blocked, Done) and merged month calendar over the Google Tasks of several Google accounts. A Fastify API with SQLite (`api/`) serves a Vue 3 app (`web/`).

This guide covers local development on macOS only. Deployment is out of scope.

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
cd api && npm install
cd ../web && npm install
```

## 3. Configure the API

```sh
cd api
cp .env.example .env
```

`api/.env` is git-ignored. Never commit it. Fill in these values:

| Variable | Where it comes from |
| --- | --- |
| `TOKEN_KEY` | Generate: `openssl rand -base64 32` |
| `SESSION_SECRET` | Generate: `openssl rand -base64 32` |
| `STATE_SECRET` | Generate: `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID` | From you: the OAuth client you create in section 6 |
| `GOOGLE_CLIENT_SECRET` | From you: the OAuth client you create in section 6 |

Run the `openssl` command once per secret and paste each result into `.env`. Use a different value for each.

Keep `OAUTH_REDIRECT_URI=http://localhost:5173/api/oauth/callback` and `COOKIE_SECURE=false` as in the example (the session cookie is Secure by default, which Safari rejects on plain http://localhost).

Back up `TOKEN_KEY`: if it is lost or changed, every stored Google link becomes unreadable and the accounts must be linked again.

## 4. Create a user

From `api/`:

```sh
npm run user:add -- <username>
```

You are prompted for a password (at least 8 characters). This is the login for the app itself, not a Google password.

## 5. Run

Two terminals.

```sh
# Terminal 1: API on 127.0.0.1:3000
cd api && npm run dev

# Terminal 2: web app on port 5173
cd web && npm run dev
```

Open http://localhost:5173 and log in. Vite proxies `/api` to the API, so always use port 5173 in the browser.

The SQLite database is created at `api/data/sugoi.db` (git-ignored).

## 6. Google OAuth setup

You need your own OAuth client; the Google client id and secret come from you.

1. In the [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. Enable the **Google Tasks API** (APIs and Services, Library).
3. Configure the **OAuth consent screen** and keep its publishing status at **Testing**.
4. Under Audience (Test users), add every Google account you intend to link. Accounts not listed cannot sign in.
5. Create credentials: **OAuth client ID**, application type **Web application**.
6. Add this Authorized redirect URI exactly: `http://localhost:5173/api/oauth/callback`
7. Copy the client id and secret into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `api/.env`, then restart the API.
8. In the app, open Accounts and link each Google account.

The app requests only the Tasks scope plus `openid email`. While the consent screen is in Testing, Google expires refresh tokens after 7 days; the app then marks the account "needs reconnect" and you reconnect it from the Accounts screen.

## Tests and build

```sh
cd api && npx vitest run && npx tsc --noEmit
cd web && npx vitest run && npm run build
```

`api/test/integration.test.ts` runs the whole flow (login, link account, calendar, task, board) against a temporary SQLite file with all Google calls stubbed; it needs no network or credentials.

## Known limitations

See the Known limitations section of the [design doc](docs/superpowers/specs/2026-12-14-sugoi-kanban-design.md). In short: sessions are stateless signed tokens (logout only clears the cookie; rotate `SESSION_SECRET` to invalidate all sessions), and login rate limiting is in memory and resets on restart.
