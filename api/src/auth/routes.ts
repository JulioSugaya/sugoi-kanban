import type { FastifyInstance } from "fastify";
import type { UserRepo } from "../db/users.js";
import { PASSWORD_MAX_LENGTH, normalizeUsername } from "../db/users.js";
import { createLoginLimiter, type LoginLimiter } from "./rateLimit.js";
import {
  createGetUserId,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  SESSION_SECRET_MIN_LENGTH,
  signSession,
} from "./session.js";

export interface AuthRoutesDeps {
  users: UserRepo;
  /** HMAC secret for session tokens. Defaults to process.env.SESSION_SECRET. */
  sessionSecret?: string;
  /** Secure flag on the cookie. Defaults to true; set false explicitly for plain-http local development. */
  cookieSecure?: boolean;
  /** Clock, injectable for tests. */
  now?: () => number;
  limiter?: LoginLimiter;
}

const GENERIC_FAILURE = { error: "Invalid username or password" };

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRoutesDeps): void {
  const secret = deps.sessionSecret ?? process.env.SESSION_SECRET;
  if (!secret || secret.length < SESSION_SECRET_MIN_LENGTH) {
    throw new Error(`SESSION_SECRET must be set to at least ${SESSION_SECRET_MIN_LENGTH} characters`);
  }
  const now = deps.now ?? Date.now;
  const limiter = deps.limiter ?? createLoginLimiter({ now });
  const getUserId = createGetUserId(secret, now);
  const cookieBase = { path: "/", httpOnly: true, sameSite: "lax", secure: deps.cookieSecure !== false } as const;

  app.post("/api/auth/login", async (req, reply) => {
    const body = req.body as { username?: unknown; password?: unknown } | null | undefined;
    const username = body?.username;
    const password = body?.password;
    if (typeof username !== "string" || typeof password !== "string" || username.length > 256 || password.length > PASSWORD_MAX_LENGTH) {
      return reply.code(400).send({ error: "Username and password are required" });
    }
    const key = `${normalizeUsername(username)}|${req.ip}`;
    if (limiter.isBlocked(key)) {
      return reply.code(429).send({ error: "Too many failed attempts. Try again later." });
    }
    // Count the attempt BEFORE the slow async verify, so concurrent requests cannot all pass the check
    // above while none has been recorded yet. A successful login clears it again.
    limiter.recordFailure(key);
    const user = await deps.users.verify(username, password);
    if (!user) return reply.code(401).send(GENERIC_FAILURE);
    limiter.reset(key);
    reply.setCookie(SESSION_COOKIE, signSession(user.id, secret, now()), {
      ...cookieBase,
      maxAge: SESSION_MAX_AGE_MS / 1000,
    });
    return { ok: true };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, cookieBase);
    return { ok: true };
  });

  app.get("/api/auth/me", async (req, reply) => {
    const uid = getUserId(req);
    const user = uid ? await deps.users.findById(uid) : undefined;
    if (!user) return reply.code(401).send({ error: "Not logged in" });
    return { username: user.username };
  });
}
