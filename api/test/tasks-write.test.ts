import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import { InvalidGrantError, type GoogleClients } from "../src/google/client.js";
import { registerTaskWriteRoutes } from "../src/tasks/routes.js";
import { createTaskMapRepo } from "../src/tasks/taskMap.js";
import { toGoogleStatus as sharedStatus, COLUMNS } from "../../shared/status";
import { toGoogleStatus } from "../src/tasks/write.js";

const key = randomBytes(32).toString("base64");
let db: Db;
let repo: AccountRepo;
let app: FastifyInstance;
let insert: ReturnType<typeof vi.fn>;
let patch: ReturnType<typeof vi.fn>;
let del: ReturnType<typeof vi.fn>;
let makeClients: ReturnType<typeof vi.fn>;
let behaviors: Record<string, Partial<Record<"insert" | "patch" | "delete", () => Promise<unknown>>>>;
let user: string | undefined;

async function addAcct(uid: string, id: string, email: string) {
  await repo.add(uid, { id, email, color: "#4f46e5", refreshToken: seal("rt-" + id, key), needsReconnect: false });
}
const map = () => createTaskMapRepo(db);

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x'), ('u2','b','x')").run();
  repo = createAccountRepo(db, key);
  await addAcct("u1", "a1", "one@x.com");
  await addAcct("u1", "a2", "two@x.com");
  db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','Home',?)").run(
    JSON.stringify({ a1: "L1", a2: "L2" }),
  );
  behaviors = {};
  insert = vi.fn();
  patch = vi.fn();
  del = vi.fn();
  makeClients = vi.fn((rt: string) => {
    const id = rt.replace("rt-", "");
    return {
      tasks: {
        tasks: {
          insert: async (arg: unknown) => {
            insert(id, arg);
            return behaviors[id]?.insert ? behaviors[id].insert!() : { data: { id: "g-" + id } };
          },
          patch: async (arg: unknown) => {
            patch(id, arg);
            return behaviors[id]?.patch ? behaviors[id].patch!() : { data: {} };
          },
          delete: async (arg: unknown) => {
            del(id, arg);
            return behaviors[id]?.delete ? behaviors[id].delete!() : { data: {} };
          },
        },
      },
    };
  });
  user = "u1";
  app = Fastify();
  registerTaskWriteRoutes(app, {
    repo,
    db,
    makeClients: makeClients as unknown as (rt: string) => GoogleClients,
    getUserId: () => user,
  });
});

const create = (body: unknown) => app.inject({ method: "POST", url: "/api/tasks", payload: body as object });
const seed = () => {
  map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1", a2: "g2" } });
};

describe("status mirror", () => {
  it("matches shared/status", () => {
    for (const c of COLUMNS) expect(toGoogleStatus(c)).toBe(sharedStatus(c));
  });
});

describe("POST /api/tasks", () => {
  it("returns 401 without a user", async () => {
    user = undefined;
    expect((await create({ calendar: "Home", title: "x", column: "todo" })).statusCode).toBe(401);
    expect(makeClients).not.toHaveBeenCalled();
  });

  it("inserts once per account and records the task map", async () => {
    const res = await create({ calendar: "Home", title: " Buy milk ", due: "2026-12-20T00:00:00.000Z", column: "doing" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenCalledWith("a1", {
      tasklist: "L1",
      requestBody: { title: "Buy milk", due: "2026-12-20T00:00:00.000Z", status: "needsAction" },
    });
    expect(insert).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "L2" }));
    expect(map().get("u1", body.localId)).toEqual({
      localId: body.localId,
      calendar: "Home",
      column: "doing",
      googleIds: { a1: "g-a1", a2: "g-a2" },
    });
  });

  it("creates completed tasks for the done column", async () => {
    await create({ calendar: "Home", title: "x", column: "done" });
    expect(insert.mock.calls[0][1].requestBody.status).toBe("completed");
  });

  it("rejects bad input before any Google call", async () => {
    for (const b of [
      { calendar: "Home", title: "  ", column: "todo" },
      { calendar: "Home", title: "x", column: "nope" },
      { calendar: "Nope", title: "x", column: "todo" },
    ]) {
      expect((await create(b)).statusCode).toBe(400);
    }
    expect(makeClients).not.toHaveBeenCalled();
  });

  it("reports invalid_grant as needs reconnect while others succeed", async () => {
    behaviors.a1 = { insert: async () => Promise.reject(new InvalidGrantError()) };
    const body = (await create({ calendar: "Home", title: "x", column: "todo" })).json();
    expect(body.results).toEqual([
      { accountId: "a1", ok: false, error: "needs reconnect" },
      { accountId: "a2", ok: true },
    ]);
    expect((await repo.list("u1")).map((a) => a.needsReconnect)).toEqual([true, false]);
    expect(map().get("u1", body.localId)?.googleIds).toEqual({ a2: "g-a2" });
  });

  it("reports other failures with only the message", async () => {
    behaviors.a2 = { insert: async () => Promise.reject(new Error("quota exceeded")) };
    const body = (await create({ calendar: "Home", title: "x", column: "todo" })).json();
    expect(body.results[1]).toEqual({ accountId: "a2", ok: false, error: "quota exceeded" });
    expect((await repo.list("u1"))[1].needsReconnect).toBe(false);
  });

  it("reports a missing list id as that account's failure", async () => {
    db.prepare("UPDATE calendars SET list_ids_json = ? WHERE name = 'Home'").run(JSON.stringify({ a1: "L1" }));
    const body = (await create({ calendar: "Home", title: "x", column: "todo" })).json();
    expect(body.results[0]).toEqual({ accountId: "a1", ok: true });
    expect(body.results[1].ok).toBe(false);
    expect(body.results[1].error).toMatch(/no list id/i);
    expect(insert).toHaveBeenCalledTimes(1);
  });

  it("does not record a task when every account fails", async () => {
    behaviors.a1 = { insert: async () => Promise.reject(new Error("boom")) };
    behaviors.a2 = { insert: async () => Promise.reject(new Error("boom")) };
    const body = (await create({ calendar: "Home", title: "x", column: "todo" })).json();
    expect(map().get("u1", body.localId)).toBeUndefined();
  });
});

describe("PATCH /api/tasks/:localId", () => {
  const send = (payload: object, id = "t1") => app.inject({ method: "PATCH", url: `/api/tasks/${id}`, payload });

  it("401 without user, 404 for unknown task, 404 for another user's task", async () => {
    seed();
    user = undefined;
    expect((await send({ title: "x" })).statusCode).toBe(401);
    user = "u2";
    expect((await send({ title: "x" })).statusCode).toBe(404);
    user = "u1";
    expect((await send({ title: "x" }, "missing")).statusCode).toBe(404);
  });

  it("moves to done with status completed and updates the map", async () => {
    seed();
    const res = await send({ column: "done" });
    expect(res.json().results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(patch).toHaveBeenCalledWith("a1", { tasklist: "L1", task: "g1", requestBody: { status: "completed" } });
    expect(patch).toHaveBeenCalledWith("a2", { tasklist: "L2", task: "g2", requestBody: { status: "completed" } });
    expect(map().get("u1", "t1")?.column).toBe("done");
  });

  it("moving out of done clears completed", async () => {
    seed();
    await send({ column: "blocked" });
    expect(patch.mock.calls[0][1].requestBody).toEqual({ status: "needsAction", completed: null });
  });

  it("patches title and due only", async () => {
    seed();
    await send({ title: "New", due: "2026-12-25T00:00:00.000Z" });
    expect(patch.mock.calls[0][1].requestBody).toEqual({ title: "New", due: "2026-12-25T00:00:00.000Z" });
    expect(map().get("u1", "t1")?.column).toBe("todo");
  });

  it("400 for empty patch, blank title, bad column", async () => {
    seed();
    for (const b of [{}, { title: " " }, { column: "x" }]) expect((await send(b)).statusCode).toBe(400);
    expect(makeClients).not.toHaveBeenCalled();
  });

  it("partial failure: invalid_grant marks reconnect, others succeed", async () => {
    seed();
    behaviors.a2 = { patch: async () => Promise.reject(new InvalidGrantError()) };
    const body = (await send({ column: "done" })).json();
    expect(body.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: false, error: "needs reconnect" },
    ]);
    expect((await repo.list("u1"))[1].needsReconnect).toBe(true);
  });

  it("reports an account without a mapped google id as a failure", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" } });
    const body = (await send({ title: "x" })).json();
    expect(body.results[0].ok).toBe(true);
    expect(body.results[1].ok).toBe(false);
  });

  it("reports a missing list id as that account's failure", async () => {
    seed();
    db.prepare("UPDATE calendars SET list_ids_json = ? WHERE name = 'Home'").run(JSON.stringify({ a1: "L1" }));
    const body = (await send({ title: "x" })).json();
    expect(body.results[1].ok).toBe(false);
    expect(body.results[1].error).toMatch(/no list id/i);
  });
});

describe("DELETE /api/tasks/:localId", () => {
  const send = (id = "t1") => app.inject({ method: "DELETE", url: `/api/tasks/${id}` });

  it("401 without user and 404 for unknown", async () => {
    user = undefined;
    expect((await send()).statusCode).toBe(401);
    user = "u1";
    expect((await send("missing")).statusCode).toBe(404);
  });

  it("deletes in every account and removes the task map entry", async () => {
    seed();
    const res = await send();
    expect(res.json().results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(del).toHaveBeenCalledWith("a1", { tasklist: "L1", task: "g1" });
    expect(del).toHaveBeenCalledWith("a2", { tasklist: "L2", task: "g2" });
    expect(map().get("u1", "t1")).toBeUndefined();
  });

  it("partial failure keeps only the failed account's id for retry", async () => {
    seed();
    behaviors.a1 = { delete: async () => Promise.reject(new InvalidGrantError()) };
    const body = (await send()).json();
    expect(body.results).toEqual([
      { accountId: "a1", ok: false, error: "needs reconnect" },
      { accountId: "a2", ok: true },
    ]);
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a1: "g1" });
  });
});
