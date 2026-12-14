import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";

export const SESSION_COOKIE = "sid";
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Tolerated clock skew for tokens that look issued in the future. */
const FUTURE_SKEW_MS = 60 * 1000;
export const SESSION_SECRET_MIN_LENGTH = 32;

// Domain separation: a session HMAC can never be replayed as an OAuth state (or the reverse), even if
// SESSION_SECRET and STATE_SECRET were set to the same value.
function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`session\0${payload}`).digest("hex");
}

/** token = `<userId>.<issuedAtMs>.<hex hmac-sha256("session\0<userId>.<issuedAtMs>")>` */
export function signSession(userId: string, secret: string, now: number = Date.now()): string {
  const payload = `${userId}.${now}`;
  return `${payload}.${mac(payload, secret)}`;
}

/** Returns the user id when the HMAC is valid and the token is at most 7 days old, otherwise undefined. */
export function verifySession(token: string, secret: string, now: number = Date.now()): string | undefined {
  const i = token.lastIndexOf(".");
  if (i <= 0) return undefined;
  const payload = token.slice(0, i);
  const j = payload.lastIndexOf(".");
  if (j <= 0) return undefined;
  const userId = payload.slice(0, j);
  const tsText = payload.slice(j + 1);
  if (!/^\d{1,16}$/.test(tsText)) return undefined;
  const given = Buffer.from(token.slice(i + 1), "utf8");
  const expected = Buffer.from(mac(payload, secret), "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
  const age = now - Number(tsText);
  if (age > SESSION_MAX_AGE_MS || age < -FUTURE_SKEW_MS) return undefined;
  return userId;
}

/** The single session hook wired into every route plugin as `getUserId`. Needs @fastify/cookie. */
export function createGetUserId(secret: string, now: () => number = Date.now): (req: FastifyRequest) => string | undefined {
  return (req) => {
    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[SESSION_COOKIE];
    return token ? verifySession(token, secret, now()) : undefined;
  };
}
