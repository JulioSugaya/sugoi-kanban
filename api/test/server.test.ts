import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createUserRepo } from "../src/db/users.js";
import { buildServer, loadConfig, type ServerConfig } from "../src/server.js";
import { seal } from "../src/crypto.js";
import { createAccountRepo } from "../src/db/accounts.js";

const config: ServerConfig = {
  tokenKey: randomBytes(32).toString("base64"),
  sessionSecret: "a".repeat(40),
  stateSecret: "b".repeat(40),
  googleClientId: "client-id",
  googleClientSecret: "client-secret",
  redirectUri: "http://localhost:3000/api/oauth/callback",
  cookieSecure: false,
};
let db: Db;

beforeEach(async () => {
  db = openDatabase(":memory:");
  await createUserRepo(db).create("alice", "correct horse battery");
});

async function loggedIn(app: Awaited<ReturnType<typeof buildServer>>, username = "alice", password = "correct horse battery") {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password } });
  return res.cookies.find((c) => c.name === "sid")!.value;
}

describe("buildServer", () => {
  it("protects every API route plugin with the real session check", async () => {
    const app = await buildServer({ db, config });
    const routes: [string, string][] = [
      ["GET", "/api/oauth/start"],
      ["GET", "/api/accounts"],
      ["GET", "/api/calendars"],
      ["POST", "/api/tasks"],
      ["GET", "/api/board?calendar=x"],
      ["GET", "/api/calendar/month?calendar=x&year=2026&month=12"],
      ["GET", "/api/auth/me"],
    ];
    for (const [method, url] of routes) {
      const res = await app.inject({ method: method as "GET" | "POST", url, payload: method === "POST" ? {} : undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it("serves every route plugin to a logged-in user", async () => {
    const app = await buildServer({ db, config });
    const sid = await loggedIn(app);
    const get = (url: string) => app.inject({ url, cookies: { sid } });

    expect((await get("/api/auth/me")).json()).toEqual({ username: "alice" });
    expect((await get("/api/accounts")).json()).toEqual([]);
    expect((await get("/api/calendars")).json()).toEqual([]);
    const start = await get("/api/oauth/start");
    expect(start.statusCode).toBe(200);
    expect(start.json().url).toContain("accounts.google.com");
    expect(start.json().url).toContain(encodeURIComponent(config.redirectUri));
    expect((await get("/api/board")).statusCode).toBe(400); // route reached: calendar is required
    expect((await get("/api/calendar/month")).statusCode).toBe(400);
    const created = await app.inject({ method: "POST", url: "/api/tasks", cookies: { sid }, payload: {} });
    expect(created.statusCode).toBe(400);
  });

  it("shows every user the first user's board", async () => {
    const users = createUserRepo(db);
    const alice = (await users.findByUsername("alice"))!;
    await users.create("aaron", "another good password"); // sorts before alice: age counts, not the name
    const repo = createAccountRepo(db, config.tokenKey);
    const refreshToken = seal("rt", config.tokenKey);
    await repo.add(alice.id, { id: "a1", email: "alice@x.com", color: "#111111", refreshToken, needsReconnect: false });
    db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES (?, 'Home', '{}')").run(alice.id);
    const app = await buildServer({ db, config });
    const sid = await loggedIn(app, "aaron", "another good password");
    const get = async (url: string) => (await app.inject({ url, cookies: { sid } })).json();
    expect(await get("/api/auth/me")).toEqual({ username: "aaron" });
    expect((await get("/api/accounts")).map((a: { email: string }) => a.email)).toEqual(["alice@x.com"]);
    expect((await get("/api/calendars")).map((c: { name: string }) => c.name)).toEqual(["Home"]);
  });

  it("stores what any user links or changes on the shared board", async () => {
    await createUserRepo(db).create("bob", "another good password");
    const app = await buildServer({
      db,
      config,
      exchangeCode: async () => ({ refreshToken: "rt", idToken: "id" }),
      emailFromIdToken: () => "bob@x.com",
      makeClients: () => ({}) as never,
    });
    const bob = await loggedIn(app, "bob", "another good password");
    const start = await app.inject({ url: "/api/oauth/start", cookies: { sid: bob } });
    const state = new URL(start.json().url).searchParams.get("state")!;
    const linked = await app.inject({ url: `/api/oauth/callback?code=c&state=${encodeURIComponent(state)}`, cookies: { sid: bob } });
    expect(linked.statusCode).toBe(302);
    const accounts = await app.inject({ url: "/api/accounts", cookies: { sid: await loggedIn(app) } });
    expect(accounts.json().map((a: { email: string }) => a.email)).toEqual(["bob@x.com"]);
  });

  it("gives a deleted user no access to the board", async () => {
    await createUserRepo(db).create("bob", "another good password");
    const app = await buildServer({ db, config });
    const sid = await loggedIn(app, "bob", "another good password");
    db.prepare("DELETE FROM users WHERE username = 'bob'").run();
    expect((await app.inject({ url: "/api/accounts", cookies: { sid } })).statusCode).toBe(401);
  });

  it("never touches the network when built", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await buildServer({ db, config });
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("does not log query strings (OAuth code and state)", async () => {
    const lines: string[] = [];
    const app = await buildServer({ db, config, logStream: { write: (s: string) => void lines.push(s) } });
    await app.inject({ url: "/api/oauth/callback?code=SECRETCODE&state=SECRETSTATE" });
    await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "alice", password: "PW-SHOULD-NOT-LOG" } });
    const all = lines.join("\n");
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain("SECRETCODE");
    expect(all).not.toContain("SECRETSTATE");
    expect(all).not.toContain("PW-SHOULD-NOT-LOG");
    expect(all.toLowerCase()).not.toContain("cookie");
  });
});

describe("loadConfig", () => {
  const good = {
    TOKEN_KEY: randomBytes(32).toString("base64"),
    SESSION_SECRET: "a".repeat(40),
    STATE_SECRET: "b".repeat(40),
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET: "secret",
  };

  it("reads a complete environment", () => {
    const c = loadConfig({ ...good, PORT: "4000" });
    expect(c.tokenKey).toBe(good.TOKEN_KEY);
    expect(c.redirectUri).toBe("http://localhost:4000/api/oauth/callback");
    expect(c.cookieSecure).toBe(true);
  });

  it("honours OAUTH_REDIRECT_URI and COOKIE_SECURE", () => {
    const c = loadConfig({ ...good, OAUTH_REDIRECT_URI: "https://x.example/cb", COOKIE_SECURE: "false" });
    expect(c.redirectUri).toBe("https://x.example/cb");
    expect(c.cookieSecure).toBe(false);
    expect(loadConfig({ ...good, COOKIE_SECURE: " FALSE " }).cookieSecure).toBe(false);
    expect(loadConfig({ ...good, COOKIE_SECURE: "true" }).cookieSecure).toBe(true);
    expect(loadConfig({ ...good, COOKIE_SECURE: "" }).cookieSecure).toBe(true);
  });

  for (const name of Object.keys(good)) {
    it(`fails fast naming ${name} when missing or blank`, () => {
      expect(() => loadConfig({ ...good, [name]: undefined })).toThrow(new RegExp(name));
      expect(() => loadConfig({ ...good, [name]: "  " })).toThrow(new RegExp(name));
    });
  }

  it("lists every missing variable at once", () => {
    expect(() => loadConfig({})).toThrow(/TOKEN_KEY.*SESSION_SECRET.*STATE_SECRET.*GOOGLE_CLIENT_ID.*GOOGLE_CLIENT_SECRET/s);
  });

  it("rejects a TOKEN_KEY that is not 32 bytes and weak secrets, without echoing values", () => {
    const badKey = "bad-key-value";
    try {
      loadConfig({ ...good, TOKEN_KEY: Buffer.from(badKey).toString("base64") });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/TOKEN_KEY/);
      expect((e as Error).message).not.toContain(badKey);
    }
    expect(() => loadConfig({ ...good, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...good, STATE_SECRET: "short" })).toThrow(/STATE_SECRET/);
  });
});

describe("module import", () => {
  it("does not run main() on import", async () => {
    // If main() ran it would call process.exit (no .env here) and fail this process.
    const mod = await import("../src/server.js");
    expect(typeof mod.buildServer).toBe("function");
    expect(typeof mod.main).toBe("function");
  });
});
