import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createTask, deleteTask, TaskInputError, TaskNotFoundError, updateTask, type TaskWriteDeps } from "./write.js";
import type { ColumnId } from "./taskMap.js";

export interface TaskRoutesDeps extends TaskWriteDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

function sendError(err: unknown, reply: FastifyReply) {
  if (err instanceof TaskInputError) return reply.code(400).send({ error: err.message });
  if (err instanceof TaskNotFoundError) return reply.code(404).send({ error: err.message });
  throw err;
}

export function registerTaskWriteRoutes(app: FastifyInstance, deps: TaskRoutesDeps): void {
  app.post("/api/tasks", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const b = (req.body ?? {}) as { calendar?: string; title?: string; due?: string; column?: ColumnId };
    try {
      return await createTask(
        uid,
        { calendar: b.calendar as string, title: b.title as string, due: b.due, column: b.column as ColumnId },
        deps,
      );
    } catch (err) {
      return sendError(err, reply);
    }
  });

  app.patch("/api/tasks/:localId", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const { localId } = req.params as { localId: string };
    const b = (req.body ?? {}) as { title?: string; due?: string; column?: ColumnId };
    try {
      return await updateTask(uid, localId, { title: b.title, due: b.due, column: b.column }, deps);
    } catch (err) {
      return sendError(err, reply);
    }
  });

  app.delete("/api/tasks/:localId", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const { localId } = req.params as { localId: string };
    try {
      return await deleteTask(uid, localId, deps);
    } catch (err) {
      return sendError(err, reply);
    }
  });
}
