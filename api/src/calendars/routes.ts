import type { FastifyInstance, FastifyRequest } from "fastify";
import { CalendarNameError, createAppCalendar, listAppCalendars, type CalendarDeps } from "./api.js";

export interface CalendarRoutesDeps extends CalendarDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

export function registerCalendarRoutes(app: FastifyInstance, deps: CalendarRoutesDeps): void {
  app.get("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    return listAppCalendars(uid, deps);
  });

  app.post("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const body = (req.body ?? {}) as { name?: unknown };
    try {
      return await createAppCalendar(uid, body.name, deps);
    } catch (err) {
      if (err instanceof CalendarNameError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });
}
