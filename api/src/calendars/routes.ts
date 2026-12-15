import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { InvalidColorError } from "../accounts/api.js";
import {
  CalendarNameError,
  CalendarNotFoundError,
  createAppCalendar,
  deleteCalendar,
  listCalendars,
  renameCalendar,
  setCalendarColor,
  type CalendarDeps,
} from "./api.js";

export interface CalendarRoutesDeps extends CalendarDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

function sendError(err: unknown, reply: FastifyReply) {
  if (err instanceof CalendarNameError || err instanceof InvalidColorError) return reply.code(400).send({ error: err.message });
  if (err instanceof CalendarNotFoundError) return reply.code(404).send({ error: err.message });
  throw err;
}

/** The calendar is named by ?calendar=, as in the board and month routes: names can contain any character. */
function calendarOf(req: FastifyRequest): string {
  const { calendar } = req.query as { calendar?: unknown };
  return typeof calendar === "string" ? calendar : "";
}

export function registerCalendarRoutes(app: FastifyInstance, deps: CalendarRoutesDeps): void {
  app.get("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    return listCalendars(uid, deps);
  });

  app.post("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const body = (req.body ?? {}) as { name?: unknown; color?: unknown };
    try {
      return await createAppCalendar(uid, body.name, deps, body.color);
    } catch (err) {
      return sendError(err, reply);
    }
  });

  // One change per request: { name } renames in Google as well, { color } is stored in the app only.
  app.patch("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const body = (req.body ?? {}) as { name?: unknown; color?: unknown };
    try {
      if (body.name !== undefined) return await renameCalendar(uid, calendarOf(req), body.name, deps);
      await setCalendarColor(uid, calendarOf(req), body.color, deps);
      return { results: [] };
    } catch (err) {
      return sendError(err, reply);
    }
  });

  app.delete("/api/calendars", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    try {
      return await deleteCalendar(uid, calendarOf(req), deps);
    } catch (err) {
      return sendError(err, reply);
    }
  });
}
