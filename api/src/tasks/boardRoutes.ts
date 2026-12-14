import type { FastifyInstance, FastifyRequest } from "fastify";
import { listBoard, type BoardDeps } from "./board.js";

export interface BoardRoutesDeps extends BoardDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

export function registerBoardRoutes(root: FastifyInstance, deps: BoardRoutesDeps): void {
  // Encapsulated so the sanitizing error handler only covers this route.
  void root.register(async (app) => {
    app.setErrorHandler((err, _req, reply) => {
      const status = (err as { statusCode?: number }).statusCode;
      if (typeof status === "number" && status >= 400 && status < 500) {
        return reply.code(status).send({ error: "Bad request" });
      }
      (deps.logError ?? ((n) => console.error(`board route failure: ${n}`)))(err instanceof Error ? err.name : "unknown");
      return reply.code(500).send({ error: "Internal error" });
    });

    app.get("/api/board", async (req, reply) => {
      const uid = deps.getUserId(req);
      if (!uid) return reply.code(401).send({ error: "Not logged in" });
      const calendar = (req.query as { calendar?: unknown }).calendar;
      if (typeof calendar !== "string" || !calendar.trim()) return reply.code(400).send({ error: "Calendar is required" });
      return listBoard(uid, calendar, deps);
    });
  });
}
