import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createUserRepo } from "../src/db/users.js";
import { buildServer, type ServerConfig } from "../src/server.js";
import type { GoogleClients } from "../src/google/client.js";

/**
 * End to end through the real Fastify server and a real (temporary) SQLite file. Only Google is stubbed:
 * the token exchange, id_token decoding and the Google Tasks client factory. No network is touched.
 */

const config: ServerConfig = {
  tokenKey: randomBytes(32).toString("base64"),
  sessionSecret: "s".repeat(40),
  stateSecret: "t".repeat(40),
  googleClientId: "test-client-id",
  googleClientSecret: "test-client-secret",
  redirectUri: "http://localhost:5173/api/oauth/callback",
  cookieSecure: false,
};

const REFRESH_TOKEN = "stub-refresh-token";
const EMAIL = "family@example.com";
const COLOR = "#e11d48";

/** In-memory stand-in for one Google account's Tasks service. */
function fakeGoogleTasks(): GoogleClients {
  const lists = new Map<string, { id: string; title: string }>();
  const tasks = new Map<string, { id: string; title?: string; notes?: string; status?: string; due?: string; list: string }>();
  const tasksApi = {
    tasklists: {
      insert: async ({ requestBody }: { requestBody: { title: string } }) => {
        const id = `list-${lists.size + 1}`;
        lists.set(id, { id, title: requestBody.title });
        return { data: { id, title: requestBody.title } };
      },
    },
    tasks: {
      insert: async ({ tasklist, requestBody }: { tasklist: string; requestBody: { title: string; notes?: string; status?: string; due?: string } }) => {
        const id = `task-${tasks.size + 1}`;
        tasks.set(id, { id, list: tasklist, ...requestBody });
        return { data: { id } };
      },
      patch: async ({ task, requestBody }: { task: string; requestBody: Record<string, unknown> }) => {
        Object.assign(tasks.get(task)!, requestBody);
        return { data: { id: task } };
      },
      list: async ({ tasklist }: { tasklist: string }) => ({
        data: { items: [...tasks.values()].filter((t) => t.list === tasklist) },
      }),
    },
  };
  return { tasks: tasksApi, calendar: {} } as unknown as GoogleClients;
}

describe("integration: login, link, calendar, task, board", () => {
  const dbFile = join(tmpdir(), `sugoi-integration-${randomUUID()}.db`);
  let db: Db;
  let app: FastifyInstance;
  let cookie: string;
  const google = fakeGoogleTasks();
  const receivedTokens: string[] = [];

  beforeAll(async () => {
    db = openDatabase(dbFile);
    await createUserRepo(db).create("alice", "correct horse battery");
    app = await buildServer({
      db,
      config,
      makeClients: (rt) => {
        receivedTokens.push(rt);
        return google;
      },
      exchangeCode: async (code) => {
        expect(code).toBe("auth-code");
        return { refreshToken: REFRESH_TOKEN, idToken: "stub-id-token" };
      },
      emailFromIdToken: () => EMAIL,
    });
  });

  afterAll(async () => {
    await app.close();
    db.close();
    for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(dbFile + suffix, { force: true });
  });

  it("runs the whole flow and shows the account color with the task in done", async () => {
    // Login
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "alice", password: "correct horse battery" } });
    expect(login.statusCode).toBe(200);
    cookie = login.cookies.find((c) => c.name === "sid")!.value;
    const headers = { cookie: `sid=${cookie}` };
    expect((await app.inject({ method: "GET", url: "/api/auth/me", headers })).statusCode).toBe(200);

    // Link a Google account through the OAuth callback (token exchange stubbed)
    const start = await app.inject({ method: "GET", url: "/api/oauth/start", headers });
    const authUrl = new URL(start.json().url);
    expect(authUrl.origin).toBe("https://accounts.google.com");
    const state = authUrl.searchParams.get("state")!;
    const cb = await app.inject({ method: "GET", url: `/api/oauth/callback?code=auth-code&state=${encodeURIComponent(state)}`, headers });
    expect(cb.statusCode).toBe(302);

    const accounts = (await app.inject({ method: "GET", url: "/api/accounts", headers })).json();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].email).toBe(EMAIL);
    const accountId: string = accounts[0].id;
    expect(JSON.stringify(accounts)).not.toContain(REFRESH_TOKEN);

    // The refresh token is stored encrypted, never in plain text
    const stored = JSON.stringify(db.prepare("SELECT * FROM accounts").all());
    expect(stored).not.toContain(REFRESH_TOKEN);

    // Give the account its color
    const recolor = await app.inject({ method: "PATCH", url: `/api/accounts/${accountId}`, headers, payload: { color: COLOR } });
    expect(recolor.statusCode).toBe(204);

    // Create an app calendar
    const cal = await app.inject({ method: "POST", url: "/api/calendars", headers, payload: { name: "Home" } });
    expect(cal.statusCode).toBe(200);
    expect(cal.json().results).toEqual([{ accountId, ok: true }]);
    expect((await app.inject({ method: "GET", url: "/api/calendars", headers })).json()).toEqual([{ name: "Home", color: "#0b66d8" }]);

    // Create a task, move it to done
    const created = await app.inject({ method: "POST", url: "/api/tasks", headers, payload: { calendar: "Home", title: "Buy milk", description: "2 litres", column: "todo", assignee: accountId } });
    expect(created.statusCode).toBe(200);
    const { localId } = created.json();
    const moved = await app.inject({ method: "PATCH", url: `/api/tasks/${localId}`, headers, payload: { column: "done" } });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().results).toEqual([{ accountId, ok: true }]);

    // Read the board
    const board = await app.inject({ method: "GET", url: "/api/board?calendar=Home", headers });
    expect(board.statusCode).toBe(200);
    expect(board.json().results).toEqual([{ accountId, ok: true }]);
    expect(board.json().cards).toEqual([
      { id: localId, accountId, title: "Buy milk", description: "2 litres", column: "done", color: COLOR, tracked: true },
    ]);

    // Google was only ever reached with the decrypted refresh token
    expect(receivedTokens.length).toBeGreaterThan(0);
    expect(new Set(receivedTokens)).toEqual(new Set([REFRESH_TOKEN]));
  });
});
