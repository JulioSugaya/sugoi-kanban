import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  AccountNotFoundError,
  InvalidColorError,
  listAccounts,
  removeAccount,
  setAccountColor,
  type AccountDeps,
} from "./api.js";

export interface AccountRoutesDeps extends AccountDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

export function registerAccountRoutes(app: FastifyInstance, deps: AccountRoutesDeps): void {
  const fail = (err: unknown, reply: import("fastify").FastifyReply) => {
    if (err instanceof AccountNotFoundError) return reply.code(404).send({ error: err.message });
    if (err instanceof InvalidColorError) return reply.code(400).send({ error: err.message });
    throw err;
  };

  app.get("/api/accounts", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    return listAccounts(uid, deps);
  });

  app.delete("/api/accounts/:id", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    try {
      await removeAccount(uid, (req.params as { id: string }).id, deps);
    } catch (err) {
      return fail(err, reply);
    }
    return reply.code(204).send();
  });

  app.patch("/api/accounts/:id", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const body = (req.body ?? {}) as { color?: unknown };
    try {
      await setAccountColor(uid, (req.params as { id: string }).id, body.color, deps);
    } catch (err) {
      return fail(err, reply);
    }
    return reply.code(204).send();
  });
}
