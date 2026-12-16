import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import dotenv from "dotenv";
import type { Db } from "./db/schema.js";
import { openDatabase } from "./db/schema.js";
import { createAccountRepo } from "./db/accounts.js";
import { createFindBoardOwner, createUserRepo } from "./db/users.js";
import { createGetUserId, SESSION_SECRET_MIN_LENGTH } from "./auth/session.js";
import { registerAuthRoutes } from "./auth/routes.js";
import { createGoogleExchange, decodeIdTokenEmail, registerOauthRoutes, type OauthDeps } from "./oauth.js";
import { registerAccountRoutes } from "./accounts/routes.js";
import { backfillAccountLists, googleClientFactory, type CalendarDeps } from "./calendars/api.js";
import { registerCalendarRoutes } from "./calendars/routes.js";
import { registerTaskWriteRoutes } from "./tasks/routes.js";
import { registerBoardRoutes } from "./tasks/boardRoutes.js";
import { registerMonthRoutes } from "./calendar/routes.js";
import { isMain } from "./isMain.js";

export interface ServerConfig {
  /** Base64, 32 bytes. Seals refresh tokens. */
  tokenKey: string;
  sessionSecret: string;
  stateSecret: string;
  googleClientId: string;
  googleClientSecret: string;
  redirectUri: string;
  /** Session cookie Secure flag. Defaults to true; COOKIE_SECURE=false turns it off for local http. */
  cookieSecure: boolean;
}

export interface ServerDeps {
  db: Db;
  config: ServerConfig;
  /** Overrides for tests; production uses the real Google implementations. */
  makeClients?: CalendarDeps["makeClients"];
  exchangeCode?: OauthDeps["exchangeCode"];
  emailFromIdToken?: OauthDeps["emailFromIdToken"];
  /** Enable request logging (method and path only). */
  logger?: boolean;
  /** Log destination; implies logging. For tests. */
  logStream?: { write(chunk: string): void };
}

const REQUIRED_ENV = ["TOKEN_KEY", "SESSION_SECRET", "STATE_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;

/** Reads and validates configuration. Error messages name variables, never values. */
export function loadConfig(env: Record<string, string | undefined>): ServerConfig {
  const missing = REQUIRED_ENV.filter((n) => !env[n]?.trim());
  if (missing.length) {
    throw new Error(
      `Missing required environment variable${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Copy api/.env.example to api/.env and fill them in.`,
    );
  }
  const tokenKey = env.TOKEN_KEY!.trim();
  if (Buffer.from(tokenKey, "base64").length !== 32) {
    throw new Error("TOKEN_KEY must be 32 random bytes, base64-encoded (generate with: openssl rand -base64 32)");
  }
  for (const n of ["SESSION_SECRET", "STATE_SECRET"] as const) {
    if (env[n]!.trim().length < SESSION_SECRET_MIN_LENGTH) {
      throw new Error(`${n} must be at least ${SESSION_SECRET_MIN_LENGTH} characters (generate with: openssl rand -base64 32)`);
    }
  }
  const port = env.PORT?.trim() || "3000";
  return {
    tokenKey,
    sessionSecret: env.SESSION_SECRET!.trim(),
    stateSecret: env.STATE_SECRET!.trim(),
    googleClientId: env.GOOGLE_CLIENT_ID!.trim(),
    googleClientSecret: env.GOOGLE_CLIENT_SECRET!.trim(),
    redirectUri: env.OAUTH_REDIRECT_URI?.trim() || `http://localhost:${port}/api/oauth/callback`,
    // Secure by default; local http development must set COOKIE_SECURE=false explicitly.
    cookieSecure: env.COOKIE_SECURE?.trim().toLowerCase() !== "false",
  };
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const { db, config } = deps;
  const logging = deps.logger === true || deps.logStream !== undefined;
  const app = Fastify({
    // Take the visitor's address from X-Forwarded-For only when a proxy on this machine (Caddy) sent it; the login
    // limiter counts per address.
    trustProxy: "loopback",
    logger: logging
      ? {
          level: "info",
          ...(deps.logStream ? { stream: deps.logStream } : {}),
          // Log method and path only: query strings carry the OAuth code and state.
          serializers: {
            req: (req: { method: string; url: string; ip?: string }) => ({ method: req.method, url: req.url.split("?")[0], ip: req.ip }),
          },
          redact: ["req.headers", "res.headers"],
        }
      : false,
  });

  // Fallback for every route not covered by a plugin's own sanitizing handler: never echo internal error text.
  app.setErrorHandler((err, req, reply) => {
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err instanceof Error ? err.message : "Bad request" });
    }
    req.log.error(`request failed: ${err instanceof Error ? err.name : "unknown"}`);
    return reply.code(500).send({ error: "Internal error" });
  });

  await app.register(cookie);

  const repo = createAccountRepo(db, config.tokenKey);
  const users = createUserRepo(db);
  const getSessionUserId = createGetUserId(config.sessionSecret);
  const findBoardOwner = createFindBoardOwner(db);
  // Every data route works on the shared board; only the login routes care who is asking.
  const getUserId: typeof getSessionUserId = (req) => {
    const id = getSessionUserId(req);
    return id ? findBoardOwner(id) : undefined;
  };
  const makeClients =
    deps.makeClients ?? googleClientFactory({ clientId: config.googleClientId, clientSecret: config.googleClientSecret });

  registerAuthRoutes(app, { users, sessionSecret: config.sessionSecret, cookieSecure: config.cookieSecure });
  registerOauthRoutes(app, {
    repo,
    keyB64: config.tokenKey,
    stateSecret: config.stateSecret,
    clientId: config.googleClientId,
    redirectUri: config.redirectUri,
    getUserId,
    exchangeCode:
      deps.exchangeCode ??
      createGoogleExchange({
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        redirectUri: config.redirectUri,
      }),
    emailFromIdToken: deps.emailFromIdToken ?? decodeIdTokenEmail,
    onAccountLinked: (uid, accountId) => backfillAccountLists(uid, accountId, { repo, db, makeClients }),
  });
  registerAccountRoutes(app, { repo, db, getUserId });
  registerCalendarRoutes(app, { repo, db, makeClients, getUserId });
  registerTaskWriteRoutes(app, { repo, db, makeClients, getUserId });
  registerBoardRoutes(app, { repo, db, makeClients, getUserId });
  registerMonthRoutes(app, { repo, db, makeClients, getUserId });
  return app;
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<void> {
  let config: ServerConfig;
  try {
    config = loadConfig(env);
  } catch (err) {
    console.error(`Cannot start: ${err instanceof Error ? err.message : "invalid configuration"}`);
    process.exit(1);
  }
  const rawPort = env.PORT?.trim() || "3000";
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Cannot start: PORT must be an integer between 1 and 65535`);
    process.exit(1);
  }
  const dbPath = env.DATABASE_PATH?.trim() || "data/sugoi.db";
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = openDatabase(dbPath);
  const app = await buildServer({ db, config, logger: true });

  const shutdown = () => {
    void app.close().finally(() => {
      db.close();
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  // 127.0.0.1 only: other devices go through the proxy on this machine (see deploy/README.md).
  await app.listen({ host: "127.0.0.1", port });
}

if (isMain(import.meta.url)) {
  dotenv.config({ quiet: true });
  main().catch((err) => {
    console.error(`Server failed: ${err instanceof Error ? err.message : "unknown error"}`);
    process.exit(1);
  });
}
