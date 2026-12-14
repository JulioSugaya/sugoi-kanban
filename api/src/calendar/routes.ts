import type { FastifyInstance, FastifyRequest } from "fastify";
import type { BoardDeps } from "../tasks/board.js";
import { listMonth } from "./month.js";

export interface MonthRoutesDeps extends BoardDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

export function registerMonthRoutes(root: FastifyInstance, deps: MonthRoutesDeps): void {
  // Encapsulated so the sanitizing error handler only covers this route.
  void root.register(async (app) => {
    app.setErrorHandler((err, _req, reply) => {
      const status = (err as { statusCode?: number }).statusCode;
      if (typeof status === "number" && status >= 400 && status < 500) {
        return reply.code(status).send({ error: "Bad request" });
      }
      (deps.logError ?? ((n) => console.error(`month route failure: ${n}`)))(err instanceof Error ? err.name : "unknown");
      return reply.code(500).send({ error: "Internal error" });
    });

    app.get("/api/calendar/month", async (req, reply) => {
      const uid = deps.getUserId(req);
      if (!uid) return reply.code(401).send({ error: "Not logged in" });
      const q = req.query as { calendar?: unknown; year?: unknown; month?: unknown };
      if (typeof q.calendar !== "string" || !q.calendar.trim()) return reply.code(400).send({ error: "Calendar is required" });
      if (typeof q.year !== "string" || !/^\d{4}$/.test(q.year)) return reply.code(400).send({ error: "Invalid year" });
      if (typeof q.month !== "string" || !/^\d{1,2}$/.test(q.month)) return reply.code(400).send({ error: "Invalid month" });
      const year = Number(q.year);
      const month = Number(q.month);
      if (month < 1 || month > 12) return reply.code(400).send({ error: "Invalid month" });
      return listMonth(uid, q.calendar, year, month, deps);
    });
  });
}
