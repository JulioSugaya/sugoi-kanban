import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { google } from "googleapis";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { AccountRepo } from "./db/accounts.js";
import { DEFAULT_ACCOUNT_COLOR } from "./db/accounts.js";
import { seal } from "./crypto.js";

/** Ruling A: exactly these scopes, no calendar scope. */
export const OAUTH_SCOPES = "https://www.googleapis.com/auth/tasks openid email";

export class AlreadyLinkedError extends Error {
  constructor(public readonly email: string) {
    super(`The Google account ${email} is already linked.`);
    this.name = "AlreadyLinkedError";
  }
}

export interface ExchangeResult {
  refreshToken?: string;
  idToken?: string;
}

export interface OauthDeps {
  repo: AccountRepo;
  /** Base64 32-byte key used to seal refresh tokens. */
  keyB64: string;
  /** HMAC secret for the `state` value (STATE_SECRET). */
  stateSecret: string;
  clientId: string;
  redirectUri: string;
  /** Session hook: returns the logged-in user id, if any. Real session is built in a later task. */
  getUserId: (req: FastifyRequest) => string | undefined;
  /** Exchanges an authorization code for tokens (mocked in tests). */
  exchangeCode: (code: string) => Promise<ExchangeResult>;
  /** Extracts the email claim from an id_token (mocked in tests). */
  emailFromIdToken: (idToken: string) => string;
  newId?: () => string;
  /**
   * Called after a NEW account is stored (not on reconnect), e.g. to create the existing calendars' lists
   * in it. A failure here is logged and never fails the link: task writes repair missing lists on demand.
   */
  onAccountLinked?: (uid: string, accountId: string) => Promise<unknown>;
}

export function buildAuthUrl(oauth: { clientId: string; redirectUri: string }, state: string): string {
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", oauth.clientId);
  u.searchParams.set("redirect_uri", oauth.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", OAUTH_SCOPES);
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  u.searchParams.set("state", state);
  return u.toString();
}

/** States older than this are rejected (replay protection). */
export const STATE_MAX_AGE_MS = 10 * 60 * 1000;

function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

/** state = `<userId>.<issuedAtMs>.<hex hmac-sha256("<userId>.<issuedAtMs>")>` */
export function signState(userId: string, secret: string, now: number = Date.now()): string {
  const payload = `${userId}.${now}`;
  return `${payload}.${mac(payload, secret)}`;
}

/** Returns the userId if the HMAC is valid and the state is at most STATE_MAX_AGE_MS old, otherwise undefined. */
export function verifyState(state: string, secret: string, now: number = Date.now()): string | undefined {
  const i = state.lastIndexOf(".");
  if (i <= 0) return undefined;
  const payload = state.slice(0, i);
  const j = payload.lastIndexOf(".");
  if (j <= 0) return undefined;
  const userId = payload.slice(0, j);
  const tsText = payload.slice(j + 1);
  if (!/^\d+$/.test(tsText)) return undefined;
  const given = Buffer.from(state.slice(i + 1), "utf8");
  const expected = Buffer.from(mac(payload, secret), "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  const age = now - Number(tsText);
  if (age > STATE_MAX_AGE_MS || age < -STATE_MAX_AGE_MS) return undefined;
  return userId;
}

/** An error whose message is safe to show to the client. */
export class OauthUserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OauthUserError";
  }
}

export async function handleCallback(
  params: { code: string },
  uid: string,
  deps: OauthDeps,
): Promise<{ accountId: string; email: string }> {
  const tokens = await deps.exchangeCode(params.code);
  if (!tokens.idToken) throw new OauthUserError("Google did not return an id_token");
  if (!tokens.refreshToken) {
    throw new OauthUserError("Google did not return a refresh token; remove the app's access in your Google account and try again");
  }
  const email = deps.emailFromIdToken(tokens.idToken).trim().toLowerCase();
  if (!email) throw new Error("id_token has no email");
  const existing = await deps.repo.findByEmail(uid, email);
  if (existing) {
    // Reconnect: only an account flagged needs_reconnect may have its token replaced.
    if (!existing.needsReconnect) throw new AlreadyLinkedError(email);
    await deps.repo.replaceToken(uid, existing.id, seal(tokens.refreshToken, deps.keyB64));
    return { accountId: existing.id, email };
  }
  const accountId = (deps.newId ?? randomUUID)();
  await deps.repo.add(uid, {
    id: accountId,
    email,
    color: DEFAULT_ACCOUNT_COLOR,
    refreshToken: seal(tokens.refreshToken, deps.keyB64),
    needsReconnect: false,
  });
  if (deps.onAccountLinked) {
    try {
      await deps.onAccountLinked(uid, accountId);
    } catch (err) {
      console.error(`account link follow-up failed: ${err instanceof Error ? err.name : typeof err}`);
    }
  }
  return { accountId, email };
}

/** Real token exchange against Google. Not used in tests. */
export function createGoogleExchange(cfg: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): OauthDeps["exchangeCode"] {
  return async (code) => {
    const client = new google.auth.OAuth2(cfg.clientId, cfg.clientSecret, cfg.redirectUri);
    const { tokens } = await client.getToken(code);
    return { refreshToken: tokens.refresh_token ?? undefined, idToken: tokens.id_token ?? undefined };
  };
}

/**
 * Decodes the email claim of an id_token WITHOUT validating it: the signature, `iss`, `aud`, `exp`
 * and `email_verified` are not checked. This is acceptable only because the token is received
 * directly from Google's token endpoint over TLS in exchange for our own authorization code, in which
 * case the TLS server validation may stand in for checking the signature (OpenID Connect Core 1.0,
 * section 3.1.3.7, item 6). Never use this on an id_token that arrived from the browser or any
 * other untrusted channel.
 */
export function decodeIdTokenEmail(idToken: string): string {
  const payload = idToken.split(".")[1];
  if (!payload) throw new Error("Malformed id_token");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { email?: unknown };
  if (typeof claims.email !== "string") throw new Error("id_token has no email");
  return claims.email;
}

export function registerOauthRoutes(app: FastifyInstance, deps: OauthDeps): void {
  app.get("/api/oauth/start", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    return { url: buildAuthUrl(deps, signState(uid, deps.stateSecret)) };
  });

  app.get("/api/oauth/callback", async (req, reply) => {
    const q = req.query as { code?: string; state?: string; error?: string };
    const stateUid = typeof q.state === "string" ? verifyState(q.state, deps.stateSecret) : undefined;
    if (!stateUid) return reply.code(400).send({ error: "Invalid state" });
    const sessionUid = deps.getUserId(req);
    if (!sessionUid) return reply.code(401).send({ error: "Not logged in" });
    if (sessionUid !== stateUid) return reply.code(403).send({ error: "State does not match the logged-in user" });
    if (q.error || !q.code) return reply.code(400).send({ error: q.error ? `Google returned: ${q.error}` : "Missing code" });
    try {
      await handleCallback({ code: q.code }, stateUid, deps);
    } catch (err) {
      if (err instanceof AlreadyLinkedError) return reply.code(409).send({ error: err.message });
      if (err instanceof OauthUserError) return reply.code(400).send({ error: err.message });
      // Log only the message: the error object can carry request config, the code or client_secret.
      req.log.error(`OAuth callback failed: ${err instanceof Error ? err.message : "unknown error"}`);
      return reply.code(500).send({ error: "OAuth callback failed" });
    }
    return reply.redirect("/accounts");
  });
}
