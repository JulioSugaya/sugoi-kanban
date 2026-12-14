import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { signSession, verifySession, createGetUserId, SESSION_MAX_AGE_MS } from "../src/auth/session.js";
import { signState, verifyState } from "../src/oauth.js";

const SECRET = "s".repeat(40);
const NOW = 1_800_000_000_000;

describe("session tokens", () => {
  it("round-trips a user id", () => {
    const t = signSession("user-1", SECRET, NOW);
    expect(t.split(".")).toHaveLength(3);
    expect(verifySession(t, SECRET, NOW + 1000)).toBe("user-1");
  });

  it("rejects a tampered user id, timestamp, or signature", () => {
    const [u, ts, mac] = signSession("user-1", SECRET, NOW).split(".");
    expect(verifySession(`user-2.${ts}.${mac}`, SECRET, NOW)).toBeUndefined();
    expect(verifySession(`${u}.${Number(ts) + 1}.${mac}`, SECRET, NOW)).toBeUndefined();
    expect(verifySession(`${u}.${ts}.${"0".repeat(mac!.length)}`, SECRET, NOW)).toBeUndefined();
    expect(verifySession(`${u}.${ts}.short`, SECRET, NOW)).toBeUndefined();
  });

  it("rejects a token signed with another secret", () => {
    const t = signSession("user-1", "o".repeat(40), NOW);
    expect(verifySession(t, SECRET, NOW)).toBeUndefined();
  });

  it("expires after 7 days", () => {
    const t = signSession("user-1", SECRET, NOW);
    expect(SESSION_MAX_AGE_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(verifySession(t, SECRET, NOW + SESSION_MAX_AGE_MS - 1)).toBe("user-1");
    expect(verifySession(t, SECRET, NOW + SESSION_MAX_AGE_MS + 1)).toBeUndefined();
  });

  it("rejects tokens issued in the future", () => {
    const t = signSession("user-1", SECRET, NOW + 10 * 60 * 1000);
    expect(verifySession(t, SECRET, NOW)).toBeUndefined();
  });

  it("rejects garbage", () => {
    for (const g of ["", "a", "a.b", "a.b.c", "..", "a.1.", ".1.abc"]) expect(verifySession(g, SECRET, NOW)).toBeUndefined();
  });

  it("is not interchangeable with an OAuth state, even with the same secret", () => {
    const state = signState("user-1", SECRET, NOW);
    expect(verifySession(state, SECRET, NOW)).toBeUndefined();
    const session = signSession("user-1", SECRET, NOW);
    expect(verifyState(session, SECRET, NOW)).toBeUndefined();
  });
});

describe("getUserId", () => {
  async function appWith() {
    const app = Fastify();
    await app.register(cookie);
    const getUserId = createGetUserId(SECRET);
    app.get("/who", async (req) => ({ uid: getUserId(req) ?? null }));
    return app;
  }

  it("reads the sid cookie", async () => {
    const app = await appWith();
    const t = signSession("user-1", SECRET);
    const res = await app.inject({ url: "/who", headers: { cookie: `sid=${t}` } });
    expect(res.json()).toEqual({ uid: "user-1" });
  });

  it("returns undefined without a cookie, with a bad cookie, or an expired one", async () => {
    const app = await appWith();
    expect((await app.inject({ url: "/who" })).json()).toEqual({ uid: null });
    expect((await app.inject({ url: "/who", headers: { cookie: "sid=junk" } })).json()).toEqual({ uid: null });
    const old = signSession("user-1", SECRET, Date.now() - SESSION_MAX_AGE_MS - 5000);
    expect((await app.inject({ url: "/who", headers: { cookie: `sid=${old}` } })).json()).toEqual({ uid: null });
  });
});
