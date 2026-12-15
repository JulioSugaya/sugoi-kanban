import { describe, it, expect, beforeEach, vi } from "vitest";

const getToken = vi.fn();
vi.mock("googleapis", () => ({
  google: {
    auth: {
      OAuth2: class {
        getToken = getToken;
      },
    },
  },
}));
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import {
  buildAuthUrl,
  handleCallback,
  AlreadyLinkedError,
  signState,
  verifyState,
  registerOauthRoutes,
  decodeIdTokenEmail,
  decodeIdTokenName,
  createGoogleExchange,
  STATE_MAX_AGE_MS,
  type OauthDeps,
} from "../src/oauth.js";

const key = randomBytes(32).toString("base64");
const SECRET = "state-secret";
const oauthCfg = { clientId: "cid", redirectUri: "http://localhost:3000/api/oauth/callback" };

describe("buildAuthUrl", () => {
  it("requests offline access, consent, and exactly the tasks/openid/email/profile scopes", () => {
    const u = new URL(buildAuthUrl(oauthCfg, "st"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/tasks openid email profile");
    expect(u.searchParams.get("state")).toBe("st");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("redirect_uri")).toBe(oauthCfg.redirectUri);
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.toString()).not.toContain("calendar");
  });
});

describe("state signing", () => {
  it("round-trips and rejects tampering", () => {
    const s = signState("u1", SECRET);
    const parts = s.split(".");
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe("u1");
    expect(verifyState(s, SECRET)).toBe("u1");
    expect(verifyState(s, "other")).toBeUndefined();
    expect(verifyState(`u2.${parts[1]}.${parts[2]}`, SECRET)).toBeUndefined();
    expect(verifyState("garbage", SECRET)).toBeUndefined();
    expect(verifyState("u1.", SECRET)).toBeUndefined();
    expect(verifyState("u1.123.", SECRET)).toBeUndefined();
  });

  it("accepts a user id containing dots", () => {
    expect(verifyState(signState("a.b.c", SECRET), SECRET)).toBe("a.b.c");
  });

  it("rejects an expired state and accepts one just inside the window", () => {
    const t0 = 1_000_000_000_000;
    const s = signState("u1", SECRET, t0);
    expect(verifyState(s, SECRET, t0 + STATE_MAX_AGE_MS)).toBe("u1");
    expect(verifyState(s, SECRET, t0 + STATE_MAX_AGE_MS + 1)).toBeUndefined();
  });

  it("rejects a state whose timestamp was tampered with", () => {
    const t0 = 1_000_000_000_000;
    const [u, , h] = signState("u1", SECRET, t0).split(".");
    // Attacker refreshes an old state by bumping the timestamp without the secret.
    expect(verifyState(`${u}.${t0 + 5 * 60_000}.${h}`, SECRET, t0 + 20 * 60_000)).toBeUndefined();
    expect(verifyState(`${u}.abc.${h}`, SECRET)).toBeUndefined();
  });
});

describe("oauth flow", () => {
  let repo: AccountRepo;
  let deps: OauthDeps;
  let emailForNext: string;
  let refreshForNext: string | undefined;
  beforeEach(() => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','u1','x'),('u2','u2','x')").run();
    repo = createAccountRepo(db, key);
    emailForNext = "a@example.com";
    refreshForNext = "1//refresh";
    deps = {
      repo,
      keyB64: key,
      stateSecret: SECRET,
      clientId: "cid",
      redirectUri: oauthCfg.redirectUri,
      getUserId: () => "u1",
      exchangeCode: async () => ({ refreshToken: refreshForNext, idToken: "idtok" }),
      emailFromIdToken: () => emailForNext,
    };
  });

  it("handleCallback stores the account with a sealed token", async () => {
    const r = await handleCallback({ code: "c" }, "u1", deps);
    expect(r.email).toBe("a@example.com");
    const [acc] = await repo.list("u1");
    expect(acc.id).toBe(r.accountId);
    expect(acc.refreshToken.ciphertext).not.toContain("1//refresh");
    expect(await repo.getRefreshToken("u1", acc.id)).toBe("1//refresh");
  });

  it("second callback with the same email throws AlreadyLinkedError", async () => {
    await handleCallback({ code: "c" }, "u1", deps);
    await expect(handleCallback({ code: "c2" }, "u1", deps)).rejects.toBeInstanceOf(AlreadyLinkedError);
    expect(await repo.list("u1")).toHaveLength(1);
  });

  describe("reconnect of a flagged account", () => {
    it("replaces the token, clears the flag and returns the existing id", async () => {
      refreshForNext = "1//old";
      const first = await handleCallback({ code: "c" }, "u1", deps);
      await repo.markNeedsReconnect("u1", first.accountId);
      refreshForNext = "1//new";
      const again = await handleCallback({ code: "c2" }, "u1", deps);
      expect(again).toEqual({ accountId: first.accountId, email: "a@example.com" });
      const list = await repo.list("u1");
      expect(list).toHaveLength(1);
      expect(list[0].needsReconnect).toBe(false);
    });

    it("the stored token decrypts to the new value and the old one is gone", async () => {
      refreshForNext = "1//old";
      const first = await handleCallback({ code: "c" }, "u1", deps);
      await repo.markNeedsReconnect("u1", first.accountId);
      refreshForNext = "1//new";
      await handleCallback({ code: "c2" }, "u1", deps);
      expect(await repo.getRefreshToken("u1", first.accountId)).toBe("1//new");
      const raw = JSON.stringify((await repo.list("u1"))[0].refreshToken);
      expect(raw).not.toContain("1//old");
    });

    it("an unflagged duplicate still throws AlreadyLinkedError and keeps the old token", async () => {
      refreshForNext = "1//old";
      const first = await handleCallback({ code: "c" }, "u1", deps);
      refreshForNext = "1//new";
      await expect(handleCallback({ code: "c2" }, "u1", deps)).rejects.toBeInstanceOf(AlreadyLinkedError);
      expect(await repo.getRefreshToken("u1", first.accountId)).toBe("1//old");
    });

    it("stays flagged with the old token if the exchange fails", async () => {
      refreshForNext = "1//old";
      const first = await handleCallback({ code: "c" }, "u1", deps);
      await repo.markNeedsReconnect("u1", first.accountId);
      const failing = { ...deps, exchangeCode: async () => { throw new Error("exchange down"); } };
      await expect(handleCallback({ code: "c2" }, "u1", failing)).rejects.toThrow("exchange down");
      const [acc] = await repo.list("u1");
      expect(acc.needsReconnect).toBe(true);
      expect(await repo.getRefreshToken("u1", first.accountId)).toBe("1//old");
    });

    it("route: reconnect callback redirects 302 and clears the flag", async () => {
      const app = Fastify();
      registerOauthRoutes(app, deps);
      const first = await handleCallback({ code: "c" }, "u1", deps);
      await repo.markNeedsReconnect("u1", first.accountId);
      const state = encodeURIComponent(signState("u1", SECRET));
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=x&state=${state}` });
      expect(res.statusCode).toBe(302);
      expect((await repo.list("u1"))[0].needsReconnect).toBe(false);
    });
  });

  describe("account names and permissions", () => {
    const named = (name: string) => `h.${Buffer.from(JSON.stringify({ name })).toString("base64url")}.s`;
    const exchange = (over: object) => ({ ...deps, exchangeCode: async () => ({ refreshToken: "1//new", idToken: named("Ana Lima"), ...over }) });

    it("stores the profile name when linking, or the start of the email without one", async () => {
      await handleCallback({ code: "c" }, "u1", exchange({}));
      expect((await repo.list("u1"))[0].name).toBe("Ana Lima");
      emailForNext = "bob@example.com";
      await handleCallback({ code: "c" }, "u1", deps);
      expect((await repo.list("u1"))[1].name).toBe("bob");
    });

    it("relinking an account without a name keeps its id and stores the name and token", async () => {
      await repo.add("u1", { id: "old", email: "a@example.com", color: "#123456", refreshToken: seal("1//old", key), needsReconnect: false });
      expect(await handleCallback({ code: "c" }, "u1", exchange({}))).toEqual({ accountId: "old", email: "a@example.com" });
      expect((await repo.list("u1")).map((a) => [a.id, a.name, a.color])).toEqual([["old", "Ana Lima", "#123456"]]);
      expect(await repo.getRefreshToken("u1", "old")).toBe("1//new");
    });

    it("refuses a sign-in without the Google Tasks permission and changes nothing", async () => {
      await repo.add("u1", { id: "old", email: "a@example.com", color: "#123456", refreshToken: seal("1//old", key), needsReconnect: false });
      const without = exchange({ scope: "openid https://www.googleapis.com/auth/userinfo.profile" });
      await expect(handleCallback({ code: "c" }, "u1", without)).rejects.toThrow(/Google Tasks/);
      expect(await repo.getRefreshToken("u1", "old")).toBe("1//old");
      await handleCallback({ code: "c" }, "u1", exchange({ scope: "openid https://www.googleapis.com/auth/tasks" }));
      expect(await repo.getRefreshToken("u1", "old")).toBe("1//new");
    });
  });

  it("matches duplicate emails case-insensitively", async () => {
    await handleCallback({ code: "c" }, "u1", deps);
    emailForNext = "A@Example.com";
    await expect(handleCallback({ code: "c2" }, "u1", deps)).rejects.toBeInstanceOf(AlreadyLinkedError);
  });

  it("fails when Google returns no refresh token", async () => {
    refreshForNext = undefined;
    await expect(handleCallback({ code: "c" }, "u1", deps)).rejects.toThrow(/refresh token/i);
    expect(await repo.list("u1")).toHaveLength(0);
  });

  describe("routes", () => {
    let app: FastifyInstance;
    beforeEach(async () => {
      app = Fastify();
      registerOauthRoutes(app, deps);
      await app.ready();
    });

    it("start returns {url} with a verifiable state for the logged-in user", async () => {
      const res = await app.inject({ method: "GET", url: "/api/oauth/start" });
      expect(res.statusCode).toBe(200);
      const u = new URL(res.json().url);
      expect(verifyState(u.searchParams.get("state")!, SECRET)).toBe("u1");
    });

    it("start returns 401 when not logged in", async () => {
      const a2 = Fastify();
      registerOauthRoutes(a2, { ...deps, getUserId: () => undefined });
      const res = await a2.inject({ method: "GET", url: "/api/oauth/start" });
      expect(res.statusCode).toBe(401);
    });

    it("callback stores the account and redirects to /accounts", async () => {
      const state = signState("u1", SECRET);
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=abc&state=${encodeURIComponent(state)}` });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe("/accounts");
      expect(await repo.list("u1")).toHaveLength(1);
    });

    it("callback rejects a forged state with 400 and stores nothing", async () => {
      const bad = `u1.${Date.now()}.` + "0".repeat(64);
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=abc&state=${bad}` });
      expect(res.statusCode).toBe(400);
      expect(await repo.list("u1")).toHaveLength(0);
    });

    it("callback rejects a valid state belonging to a different session user", async () => {
      const state = signState("u2", SECRET);
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=abc&state=${encodeURIComponent(state)}` });
      expect(res.statusCode).toBe(403);
      expect(await repo.list("u2")).toHaveLength(0);
    });

    it("callback returns 400 when code is missing or Google reports an error", async () => {
      const state = encodeURIComponent(signState("u1", SECRET));
      expect((await app.inject({ method: "GET", url: `/api/oauth/callback?state=${state}` })).statusCode).toBe(400);
      expect((await app.inject({ method: "GET", url: `/api/oauth/callback?error=access_denied&state=${state}` })).statusCode).toBe(400);
    });

    it("callback rejects an expired state with 400", async () => {
      const old = signState("u1", SECRET, Date.now() - STATE_MAX_AGE_MS - 1000);
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=abc&state=${encodeURIComponent(old)}` });
      expect(res.statusCode).toBe(400);
      expect(await repo.list("u1")).toHaveLength(0);
    });

    it("callback does not echo unexpected error text or secrets to the client", async () => {
      const leaky = "boom client_secret=SUPERSECRET code=abc";
      const a2 = Fastify({ logger: false });
      registerOauthRoutes(a2, {
        ...deps,
        exchangeCode: async () => {
          throw Object.assign(new Error(leaky), { config: { client_secret: "SUPERSECRET" } });
        },
      });
      const state = encodeURIComponent(signState("u1", SECRET));
      const res = await a2.inject({ method: "GET", url: `/api/oauth/callback?code=abc&state=${state}` });
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain("boom");
      expect(res.body).not.toContain("SUPERSECRET");
      expect(res.json().error).toBe("OAuth callback failed");
    });

    it("callback returns 409 with a clear message for a duplicate email", async () => {
      const state = encodeURIComponent(signState("u1", SECRET));
      await app.inject({ method: "GET", url: `/api/oauth/callback?code=a&state=${state}` });
      const res = await app.inject({ method: "GET", url: `/api/oauth/callback?code=b&state=${state}` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toMatch(/already linked/i);
      expect(await repo.list("u1")).toHaveLength(1);
    });
  });
});

describe("decodeIdTokenName", () => {
  const tok = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
  it("returns the name claim, or undefined when there is none", () => {
    expect(decodeIdTokenName(tok({ name: " Ana Lima " }))).toBe("Ana Lima");
    expect(decodeIdTokenName(tok({ name: " " }))).toBeUndefined();
    expect(decodeIdTokenName(tok({}))).toBeUndefined();
    expect(decodeIdTokenName("nodots")).toBeUndefined();
  });
});

describe("decodeIdTokenEmail", () => {
  const tok = (claims: object) =>
    `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;
  it("returns the email claim", () => {
    expect(decodeIdTokenEmail(tok({ email: "x@example.com", sub: "1" }))).toBe("x@example.com");
  });
  it("throws on malformed tokens or a missing email", () => {
    expect(() => decodeIdTokenEmail("nodots")).toThrow(/malformed/i);
    expect(() => decodeIdTokenEmail(tok({ sub: "1" }))).toThrow(/no email/i);
  });
});

describe("createGoogleExchange", () => {
  it("maps Google's token response without network access", async () => {
    getToken.mockResolvedValueOnce({ tokens: { refresh_token: "r", id_token: "i" } });
    const ex = createGoogleExchange({ clientId: "c", clientSecret: "s", redirectUri: "http://x" });
    expect(await ex("code1")).toEqual({ refreshToken: "r", idToken: "i" });
    expect(getToken).toHaveBeenCalledWith("code1");
    getToken.mockResolvedValueOnce({ tokens: { id_token: "i" } });
    expect(await ex("code2")).toEqual({ refreshToken: undefined, idToken: "i" });
  });
});
