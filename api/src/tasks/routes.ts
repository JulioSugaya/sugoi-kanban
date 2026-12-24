import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createTask, deleteTask, TaskInputError, TaskNotFoundError, updateTask, type TaskPatch, type TaskWriteDeps } from "./write.js";
import type { ColumnId } from "./taskMap.js";
import type { Repeat } from "./repeat.js";

export interface TaskRoutesDeps extends TaskWriteDeps {
  /** Session hook: returns the logged-in user id, if any. */
  getUserId: (req: FastifyRequest) => string | undefined;
}

function sendError(err: unknown, reply: FastifyReply) {
  if (err instanceof TaskInputError) return reply.code(400).send({ error: err.message });
  if (err instanceof TaskNotFoundError) return reply.code(404).send({ error: err.message });
  throw err;
}

export function registerTaskWriteRoutes(root: FastifyInstance, deps: TaskRoutesDeps): void {
  // Encapsulated so the sanitizing error handler only covers these routes.
  void root.register(async (app) => {
    app.setErrorHandler((err, _req, reply) => {
      const status = (err as { statusCode?: number }).statusCode;
      if (typeof status === "number" && status >= 400 && status < 500) {
        return reply.code(status).send({ error: "Bad request" });
      }
      (deps.logError ?? ((n) => console.error(`task route failure: ${n}`)))(err instanceof Error ? err.name : "unknown");
      return reply.code(500).send({ error: "Internal error" });
    });
    registerRoutes(app, deps);
  });
}

function registerRoutes(app: FastifyInstance, deps: TaskRoutesDeps): void {
  app.post("/api/tasks", async (req, reply) => {
    const uid = deps.getUserId(req);
    if (!uid) return reply.code(401).send({ error: "Not logged in" });
    const b = (req.body ?? {}) as {
      calendar?: string;
      title?: string;
      description?: string;
      due?: string;
      column?: ColumnId;
      assignee?: string;
      repeat?: Repeat;
      repeatEvery?: number;
    };
    try {
      return await createTask(
        uid,
        {
          calendar: b.calendar as string,
          title: b.title as string,
          description: b.description,
          due: b.due,
          column: b.column as ColumnId,
          assignee: b.assignee as string,
          repeat: b.repeat,
          repeatEvery: b.repeatEvery,
        },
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
    const b = (req.body ?? {}) as TaskPatch;
    try {
      return await updateTask(uid, localId, b, deps);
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
