import { describe, it, expect, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { openDatabase } from "../src/db/schema.js";
import { createUserRepo, type UserRepo } from "../src/db/users.js";
import { registerAuthRoutes } from "../src/auth/routes.js";
import { signSession, SESSION_MAX_AGE_MS } from "../src/auth/session.js";

const SECRET = "t".repeat(40);
let users: UserRepo;
let app: FastifyInstance;
let clock: number;

async function build(opts: { secure?: boolean; omitSecure?: boolean } = {}) {
  process.env.SESSION_SECRET = SECRET;
  const a = Fastify();
  await a.register(cookie);
  registerAuthRoutes(a, { users, now: () => clock, ...(opts.omitSecure ? {} : { cookieSecure: opts.secure ?? false }) });
  await a.ready();
  return a;
}
const login = (username: unknown, password: unknown, ip = "10.0.0.1") =>
  app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password }, remoteAddress: ip });

const savedSecret = process.env.SESSION_SECRET;
afterEach(() => {
  if (savedSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = savedSecret;
});

beforeEach(async () => {
  clock = 1_800_000_000_000;
  users = createUserRepo(openDatabase(":memory:"));
  await users.create("alice", "correct horse battery");
  app = await build();
});

describe("POST /api/auth/login", () => {
  it("sets an HttpOnly SameSite=Lax signed sid cookie on success", async () => {
    const res = await login("alice", "correct horse battery");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const c = res.cookies.find((x) => x.name === "sid")!;
    expect(c.httpOnly).toBe(true);
    expect(c.sameSite).toBe("Lax");
    expect(c.path).toBe("/");
    expect(c.maxAge).toBe(SESSION_MAX_AGE_MS / 1000);
    expect(c.secure).toBeFalsy();
    expect(c.value.split(".")).toHaveLength(3);
    expect(res.body).not.toContain(c.value);
  });

  it("sets Secure when configured", async () => {
    app = await build({ secure: true });
    const res = await login("alice", "correct horse battery");
    expect(res.cookies.find((x) => x.name === "sid")!.secure).toBe(true);
  });

  it("defaults to a Secure cookie when cookieSecure is not given", async () => {
    app = await build({ omitSecure: true });
    const res = await login("alice", "correct horse battery");
    expect(res.cookies.find((x) => x.name === "sid")!.secure).toBe(true);
  });

  it("limits concurrent bad logins: at most 5 reach 401, the rest are 429", async () => {
    const results = await Promise.all(Array.from({ length: 20 }, () => login("alice", "wrong password!!")));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 401).length).toBeLessThanOrEqual(5);
    expect(codes.filter((c) => c === 429).length).toBe(codes.length - codes.filter((c) => c === 401).length);
    expect(codes.every((c) => c === 401 || c === 429)).toBe(true);
  });

  it("returns an identical generic 401 for wrong password and unknown user", async () => {
    const a = await login("alice", "wrong password!!");
    const b = await login("nobody", "wrong password!!");
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
    expect(a.cookies).toHaveLength(0);
    expect(a.json()).toEqual({ error: "Invalid username or password" });
  });

  it("rejects malformed bodies with 400 and no cookie", async () => {
    expect((await login(undefined, "x")).statusCode).toBe(400);
    expect((await login("alice", 12345)).statusCode).toBe(400);
    expect((await login("alice", "x".repeat(2000))).statusCode).toBe(400);
    const res = await app.inject({ method: "POST", url: "/api/auth/login" });
    expect(res.statusCode).toBe(400);
  });

  it("returns 429 after 5 failures for the same username and IP, even for the right password", async () => {
    for (let i = 0; i < 5; i++) expect((await login("alice", "wrong password!!")).statusCode).toBe(401);
    const blocked = await login("alice", "correct horse battery");
    expect(blocked.statusCode).toBe(429);
    expect(blocked.cookies).toHaveLength(0);
    expect(blocked.json()).toEqual({ error: "Too many failed attempts. Try again later." });
  });

  it("does not block a different IP or a different username", async () => {
    for (let i = 0; i < 5; i++) await login("alice", "wrong password!!");
    expect((await login("alice", "correct horse battery", "10.0.0.2")).statusCode).toBe(200);
    expect((await login("bob", "wrong password!!")).statusCode).toBe(401);
  });

  it("treats usernames case-insensitively for limiting", async () => {
    for (let i = 0; i < 5; i++) await login(i % 2 ? "ALICE" : "alice", "wrong password!!");
    expect((await login("Alice", "correct horse battery")).statusCode).toBe(429);
  });

  it("allows login again once 15 minutes have passed", async () => {
    for (let i = 0; i < 5; i++) await login("alice", "wrong password!!");
    expect((await login("alice", "correct horse battery")).statusCode).toBe(429);
    clock += 15 * 60 * 1000 + 1;
    expect((await login("alice", "correct horse battery")).statusCode).toBe(200);
  });

  it("a success clears earlier failures", async () => {
    for (let i = 0; i < 4; i++) await login("alice", "wrong password!!");
    expect((await login("alice", "correct horse battery")).statusCode).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login("alice", "wrong password!!")).statusCode).toBe(401);
  });
});

describe("GET /api/auth/me", () => {
  it("returns the username for a valid session", async () => {
    const res = await login("alice", "correct horse battery");
    const sid = res.cookies.find((x) => x.name === "sid")!.value;
    const me = await app.inject({ url: "/api/auth/me", cookies: { sid } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({ username: "alice" });
  });

  it("is 401 without a cookie, with a forged cookie, or for a deleted user", async () => {
    expect((await app.inject({ url: "/api/auth/me" })).statusCode).toBe(401);
    expect((await app.inject({ url: "/api/auth/me", cookies: { sid: "x.1.y" } })).statusCode).toBe(401);
    const ghost = signSession("deleted-user", SECRET, clock);
    expect((await app.inject({ url: "/api/auth/me", cookies: { sid: ghost } })).statusCode).toBe(401);
  });

  it("is 401 for an expired session", async () => {
    const res = await login("alice", "correct horse battery");
    const sid = res.cookies.find((x) => x.name === "sid")!.value;
    clock += SESSION_MAX_AGE_MS + 1000;
    expect((await app.inject({ url: "/api/auth/me", cookies: { sid } })).statusCode).toBe(401);
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the cookie", async () => {
    const res = await app.inject({ method: "POST", url: "/api/auth/logout" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    const c = res.cookies.find((x) => x.name === "sid")!;
    expect(c.value).toBe("");
    expect(c.path).toBe("/");
    expect(c.httpOnly).toBe(true);
    expect(new Date(c.expires!).getTime()).toBeLessThan(Date.now());
  });
});

describe("configuration", () => {
  it("refuses to register without a usable SESSION_SECRET", async () => {
    delete process.env.SESSION_SECRET;
    const a = Fastify();
    expect(() => registerAuthRoutes(a, { users })).toThrow(/SESSION_SECRET/);
    process.env.SESSION_SECRET = "short";
    expect(() => registerAuthRoutes(a, { users })).toThrow(/SESSION_SECRET/);
  });
});
