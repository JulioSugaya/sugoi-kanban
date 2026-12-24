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
let listInsert: ReturnType<typeof vi.fn>;
let listFails = false;
let makeClients: ReturnType<typeof vi.fn>;
let behaviors: Record<string, Partial<Record<"insert" | "patch" | "delete", () => Promise<unknown>>>>;
let user: string | undefined;
let logged: string[];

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
  listInsert = vi.fn();
  listFails = false;
  makeClients = vi.fn((rt: string) => {
    const id = rt.replace("rt-", "");
    return {
      tasks: {
        tasklists: {
          insert: async (arg: unknown) => {
            listInsert(id, arg);
            if (listFails) throw new Error("list boom");
            return { data: { id: "new-list-" + id } };
          },
        },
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
  logged = [];
  app = Fastify();
  registerTaskWriteRoutes(app, {
    repo,
    db,
    makeClients: makeClients as unknown as (rt: string) => GoogleClients,
    getUserId: () => user,
    logError: (n) => logged.push(n),
  });
});

const create = (body: unknown) => app.inject({ method: "POST", url: "/api/tasks", payload: { assignee: "a1", ...(body as object) } });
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

  it("sends a date-only due (what the web date input gives) to Google as an RFC 3339 timestamp", async () => {
    expect((await create({ calendar: "Home", title: "x", due: "2026-12-20", column: "todo" })).statusCode).toBe(200);
    expect(insert.mock.calls[0][1].requestBody.due).toBe("2026-12-20T00:00:00.000Z");
  });

  it("rejects a malformed or impossible due date without calling Google", async () => {
    for (const due of ["tomorrow", "2026-02-30"]) {
      expect((await create({ calendar: "Home", title: "x", due, column: "todo" })).statusCode).toBe(400);
    }
    expect(insert).not.toHaveBeenCalled();
  });

  it("creates the task only in the assignee's account and records it", async () => {
    const res = await create({
      calendar: "Home", title: " Buy milk ", description: " 2 litres\nsemi-skimmed ", due: "2026-12-20T00:00:00.000Z", column: "doing", assignee: "a2",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.results).toEqual([{ accountId: "a2", ok: true }]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith("a2", {
      tasklist: "L2",
      requestBody: { title: "Buy milk", notes: "2 litres\nsemi-skimmed", due: "2026-12-20T00:00:00.000Z", status: "needsAction" },
    });
    expect(map().get("u1", body.localId)).toEqual({
      localId: body.localId,
      calendar: "Home",
      column: "doing",
      googleIds: { a2: "g-a2" },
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
      { calendar: "Home", title: "x", column: "todo", assignee: undefined },
      { calendar: "Home", title: "x", column: "todo", assignee: "someone-else" },
      { calendar: "Home", title: "x", column: "todo", description: 5 },
      { calendar: "Home", title: "x", column: "todo", description: "d".repeat(8193) },
    ]) {
      expect((await create(b)).statusCode).toBe(400);
    }
    expect(makeClients).not.toHaveBeenCalled();
  });

  it("reports invalid_grant as needs reconnect and records nothing", async () => {
    behaviors.a1 = { insert: async () => Promise.reject(new InvalidGrantError()) };
    const body = (await create({ calendar: "Home", title: "x", column: "todo" })).json();
    expect(body.results).toEqual([{ accountId: "a1", ok: false, error: "needs reconnect" }]);
    expect((await repo.list("u1")).map((a) => a.needsReconnect)).toEqual([true, false]);
    expect(map().get("u1", body.localId)).toBeUndefined();
  });

  it("reports other failures generically, never the raw message", async () => {
    behaviors.a2 = { insert: async () => Promise.reject(new Error("quota exceeded for Secret Title ya29.TOKEN-abc")) };
    const res = await create({ calendar: "Home", title: "Secret Title", column: "todo", assignee: "a2" });
    expect(res.json().results).toEqual([{ accountId: "a2", ok: false, error: "Google request failed" }]);
    expect(res.body).not.toMatch(/Secret Title|ya29|TOKEN/);
    expect(logged).toEqual(["Error"]);
    expect((await repo.list("u1"))[1].needsReconnect).toBe(false);
  });

  it("reports a missing list that cannot be created as a failure", async () => {
    db.prepare("UPDATE calendars SET list_ids_json = ? WHERE name = 'Home'").run(JSON.stringify({ a1: "L1" }));
    listFails = true;
    const body = (await create({ calendar: "Home", title: "x", column: "todo", assignee: "a2" })).json();
    expect(body.results).toEqual([{ accountId: "a2", ok: false, error: "Google request failed" }]);
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("changing the assignee", () => {
  const full = { title: "Buy milk", description: "2 litres", due: "2026-12-20" };
  const send = (payload: object) => app.inject({ method: "PATCH", url: "/api/tasks/t1", payload });
  const own = () => map().put("u1", { localId: "t1", calendar: "Home", column: "doing", googleIds: { a1: "g1" } });

  it("creates the task in the new account, then deletes it from the old one", async () => {
    own();
    const res = await send({ ...full, column: "done", assignee: "a2" });
    expect(res.json().results).toEqual([
      { accountId: "a2", ok: true },
      { accountId: "a1", ok: true },
    ]);
    expect(insert.mock.calls).toEqual([
      ["a2", { tasklist: "L2", requestBody: { title: "Buy milk", notes: "2 litres", due: "2026-12-20T00:00:00.000Z", status: "completed" } }],
    ]);
    expect(del.mock.calls).toEqual([["a1", { tasklist: "L1", task: "g1" }]]);
    expect(insert.mock.invocationCallOrder[0]).toBeLessThan(del.mock.invocationCallOrder[0]);
    expect(map().get("u1", "t1")).toEqual({ localId: "t1", calendar: "Home", column: "done", googleIds: { a2: "g-a2" } });
  });

  it("keeps the column when the patch has none", async () => {
    own();
    await send({ ...full, due: null, assignee: "a2" });
    expect(insert.mock.calls[0][1].requestBody).toEqual({ title: "Buy milk", notes: "2 litres", status: "needsAction" });
    expect(map().get("u1", "t1")?.column).toBe("doing");
  });

  it("leaves the task alone when the new account rejects it", async () => {
    own();
    behaviors.a2 = { insert: async () => Promise.reject(new Error("boom")) };
    const res = await send({ ...full, column: "done", assignee: "a2" });
    expect(res.json().results).toEqual([{ accountId: "a2", ok: false, error: "Google request failed" }]);
    expect(del).not.toHaveBeenCalled();
    expect(map().get("u1", "t1")).toEqual({ localId: "t1", calendar: "Home", column: "doing", googleIds: { a1: "g1" } });
  });

  it("keeps both ids when the old copy cannot be deleted, and saving again retries without a second insert", async () => {
    own();
    behaviors.a1 = { delete: async () => Promise.reject(new Error("boom")) };
    const body = (await send({ ...full, assignee: "a2" })).json();
    expect(body.results).toEqual([
      { accountId: "a2", ok: true },
      { accountId: "a1", ok: false, error: "Google request failed" },
    ]);
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a1: "g1", a2: "g-a2" });
    behaviors = {};
    await send({ ...full, assignee: "a2" });
    expect(insert).toHaveBeenCalledTimes(1);
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a2: "g-a2" });
  });

  it("saving an older task that has copies keeps only the assignee's", async () => {
    seed();
    await send({ ...full, assignee: "a1" });
    expect(insert).not.toHaveBeenCalled();
    expect(patch.mock.calls.map((c) => c[0])).toEqual(["a1"]);
    expect(del.mock.calls.map((c) => c[0])).toEqual(["a2"]);
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a1: "g1" });
  });

  it("is a plain update when the assignee stays the same", async () => {
    own();
    const res = await send({ ...full, assignee: "a1" });
    expect(res.json().results).toEqual([{ accountId: "a1", ok: true }]);
    expect(patch).toHaveBeenCalledWith("a1", {
      tasklist: "L1", task: "g1", requestBody: { title: "Buy milk", notes: "2 litres", due: "2026-12-20T00:00:00.000Z" },
    });
    expect(insert).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it("rejects an unknown assignee, and a move without the whole task, before any Google call", async () => {
    own();
    expect((await send({ ...full, assignee: "nope" })).statusCode).toBe(400);
    expect((await send({ assignee: "a2" })).statusCode).toBe(400);
    expect(makeClients).not.toHaveBeenCalled();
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

  it("touches only the account the task lives in", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" } });
    expect((await send({ title: "x" })).json().results).toEqual([{ accountId: "a1", ok: true }]);
  });

  it("clears the description with an empty one", async () => {
    seed();
    await send({ description: " " });
    expect(patch.mock.calls[0][1].requestBody).toEqual({ notes: "" });
  });

  it("reports an account whose missing list cannot be created as that account's failure", async () => {
    seed();
    db.prepare("UPDATE calendars SET list_ids_json = ? WHERE name = 'Home'").run(JSON.stringify({ a1: "L1" }));
    listFails = true;
    const body = (await send({ title: "x" })).json();
    expect(body.results[1]).toEqual({ accountId: "a2", ok: false, error: "Google request failed" });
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

describe("hardening", () => {
  it("unexpected errors return a generic 500 with no message echo", async () => {
    vi.spyOn(repo, "list").mockRejectedValue(new Error("db exploded ya29.SECRET"));
    const res = await create({ calendar: "Home", title: "x", column: "todo" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Internal error" });
    expect(res.body).not.toMatch(/exploded|ya29/);
    expect(logged).toEqual(["Error"]);
  });

  it("malformed JSON gets a generic 400", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/tasks",
      headers: { "content-type": "application/json" },
      payload: "{bad ya29.SECRET",
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toMatch(/ya29/);
  });

  it("delete: touches only the account the task lives in", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" } });
    const body = (await app.inject({ method: "DELETE", url: "/api/tasks/t1" })).json();
    expect(body.results).toEqual([{ accountId: "a1", ok: true }]);
    expect(map().get("u1", "t1")).toBeUndefined();
  });

  it("delete: Google 404 counts as ok and drops that id; other failures keep theirs", async () => {
    seed();
    behaviors.a1 = { delete: async () => Promise.reject(Object.assign(new Error("Not Found"), { code: 404 })) };
    behaviors.a2 = { delete: async () => Promise.reject(Object.assign(new Error("Server"), { code: 500 })) };
    const body = (await app.inject({ method: "DELETE", url: "/api/tasks/t1" })).json();
    expect(body.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: false, error: "Google request failed" },
    ]);
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a2: "g2" });
  });

  it("a failing markNeedsReconnect does not lose the other results", async () => {
    seed();
    vi.spyOn(repo, "markNeedsReconnect").mockRejectedValue(new Error("disk full"));
    behaviors.a1 = { patch: async () => Promise.reject(new InvalidGrantError()) };
    const res = await app.inject({ method: "PATCH", url: "/api/tasks/t1", payload: { title: "x" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().results).toEqual([
      { accountId: "a1", ok: false, error: "needs reconnect" },
      { accountId: "a2", ok: true },
    ]);
  });

  it("delete re-reads the task map in a transaction instead of overwriting concurrent changes", async () => {
    seed();
    behaviors.a1 = {
      delete: async () => {
        // concurrent change while the fan-out is in flight: a2's Google id is replaced
        map().setGoogleIds("u1", "t1", { a1: "g1", a2: "g2-new" });
        return { data: {} };
      },
    };
    behaviors.a2 = { delete: async () => Promise.reject(new Error("boom")) };
    await app.inject({ method: "DELETE", url: "/api/tasks/t1" });
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a2: "g2-new" });
  });

  it("mutate rolls back a write made before the callback throws", () => {
    seed();
    expect(() =>
      map().mutate("u1", "t1", (e) => {
        map().setColumn("u1", "t1", "done");
        map().setGoogleIds("u1", "t1", { a1: "changed" });
        expect(map().get("u1", "t1")?.column).toBe("done"); // the write really happened
        void e;
        throw new Error("x");
      }),
    ).toThrow("x");
    const after = map().get("u1", "t1");
    expect(after?.column).toBe("todo");
    expect(after?.googleIds).toEqual({ a1: "g1", a2: "g2" });
  });

  it("delete: id of a disconnected account is dropped and the row is removed", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1", a2: "g2", gone: "g9" } });
    const body = (await app.inject({ method: "DELETE", url: "/api/tasks/t1" })).json();
    expect(body.results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true]);
    expect(map().get("u1", "t1")).toBeUndefined();
  });

  it("delete: a failing account's id is kept while a disconnected account's id is dropped", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1", a2: "g2", gone: "g9" } });
    behaviors.a2 = { delete: async () => Promise.reject(new Error("boom")) };
    await app.inject({ method: "DELETE", url: "/api/tasks/t1" });
    expect(map().get("u1", "t1")?.googleIds).toEqual({ a2: "g2" });
  });

  it("delete: an empty id map deletes the row", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: {} });
    await app.inject({ method: "DELETE", url: "/api/tasks/t1" });
    expect(map().get("u1", "t1")).toBeUndefined();
  });

  it("PATCH sends a date-only due to Google as an RFC 3339 timestamp", async () => {
    seed();
    const res = await app.inject({ method: "PATCH", url: "/api/tasks/t1", payload: { due: "2026-12-25" } });
    expect(res.statusCode).toBe(200);
    expect(patch.mock.calls[0][1].requestBody).toEqual({ due: "2026-12-25T00:00:00.000Z" });
  });

  it("PATCH due:null clears the due date", async () => {
    seed();
    const res = await app.inject({ method: "PATCH", url: "/api/tasks/t1", payload: { due: null } });
    expect(res.statusCode).toBe(200);
    expect(patch.mock.calls[0][1].requestBody).toEqual({ due: null });
  });

  it("PATCH rejects a non-string, non-null due", async () => {
    seed();
    const res = await app.inject({ method: "PATCH", url: "/api/tasks/t1", payload: { due: 5 } });
    expect(res.statusCode).toBe(400);
  });
});

describe("missing list id is repaired on demand (F1)", () => {
  const dropA2 = () =>
    db.prepare("UPDATE calendars SET list_ids_json = ? WHERE user_id = 'u1' AND name = 'Home'").run(JSON.stringify({ a1: "L1" }));
  const recorded = () =>
    JSON.parse((db.prepare("SELECT list_ids_json AS j FROM calendars WHERE user_id='u1' AND name='Home'").get() as { j: string }).j);

  it("create: makes the list, records it, then writes the task", async () => {
    dropA2();
    const res = await create({ calendar: "Home", title: "x", column: "todo", assignee: "a2" });
    expect(res.json().results).toEqual([{ accountId: "a2", ok: true }]);
    expect(listInsert).toHaveBeenCalledTimes(1);
    expect(listInsert).toHaveBeenCalledWith("a2", { requestBody: { title: "Home" } });
    expect(insert).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "new-list-a2" }));
    expect(recorded()).toEqual({ a1: "L1", a2: "new-list-a2" });
  });

  it("update: makes the list, records it, then patches", async () => {
    seed();
    dropA2();
    const res = await app.inject({ method: "PATCH", url: "/api/tasks/t1", payload: { title: "New" } });
    expect(res.json().results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(patch).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "new-list-a2", task: "g2" }));
    expect(recorded().a2).toBe("new-list-a2");
  });

  it("delete: makes the list, records it, then deletes", async () => {
    seed();
    dropA2();
    const res = await app.inject({ method: "DELETE", url: "/api/tasks/t1" });
    expect(res.json().results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(del).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "new-list-a2", task: "g2" }));
    expect(recorded().a2).toBe("new-list-a2");
  });
});

describe("repeating tasks", () => {
  const send = (payload: object, id = "t1") => app.inject({ method: "PATCH", url: `/api/tasks/${id}`, payload });
  const repeating = () =>
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" }, repeat: "month", repeatStart: "2026-12-18" });

  it("stores the repeat and the series start on create", async () => {
    const res = await create({ calendar: "Home", title: "Rent", due: "2026-12-18", column: "todo", repeat: "month" });
    expect(res.statusCode).toBe(200);
    expect(map().get("u1", res.json().localId)).toMatchObject({ repeat: "month", repeatStart: "2026-12-18" });
  });

  it("rejects a repeat without a due date, or an unknown repeat, before any Google call", async () => {
    const noDue = await create({ calendar: "Home", title: "Rent", column: "todo", repeat: "month" });
    expect(noDue.statusCode).toBe(400);
    expect(noDue.json().error).toBe("A repeating task needs a due date");
    const bad = await create({ calendar: "Home", title: "Rent", due: "2026-12-18", column: "todo", repeat: "hour" });
    expect(bad.json().error).toBe("Invalid repeat");
    expect(insert).not.toHaveBeenCalled();
  });

  it("a new due date starts the series again from it", async () => {
    repeating();
    expect((await send({ due: "2027-01-10" })).statusCode).toBe(200);
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "month", repeatStart: "2027-01-10" });
  });

  it("keeps the series start when an edit sends the due date the task already has", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" }, repeat: "month", repeatStart: "2026-01-31" });
    await send({ title: "Rent (fixed typo)", due: "2026-02-28", repeat: "month" });
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "month", repeatStart: "2026-01-31" });
    await send({ repeat: "week", due: "2026-02-28" });
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "week", repeatStart: "2026-02-28" });
  });

  it("repeat null stops the series without a Google call", async () => {
    repeating();
    expect((await send({ repeat: null })).statusCode).toBe(200);
    const e = map().get("u1", "t1")!;
    expect(e.repeat).toBeUndefined();
    expect(e.repeatStart).toBeUndefined();
    expect(patch).not.toHaveBeenCalled();
  });

  it("starts repeating with a due date in the same patch", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" } });
    expect((await send({ due: "2026-12-20", repeat: "week" })).statusCode).toBe(200);
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "week", repeatStart: "2026-12-20" });
  });

  it("refuses to clear the due date of a repeating task, or to repeat without a known due date", async () => {
    repeating();
    expect((await send({ due: null })).json().error).toBe("A repeating task needs a due date");
    map().put("u1", { localId: "t2", calendar: "Home", column: "todo", googleIds: { a1: "g2" } });
    expect((await send({ repeat: "week" }, "t2")).json().error).toBe("A repeating task needs a due date");
    expect((await send({ repeat: "hour" }, "t2")).json().error).toBe("Invalid repeat");
    expect(patch).not.toHaveBeenCalled();
  });

  it("refuses a repeat number that is not a whole number from 1 to 99", async () => {
    repeating();
    for (const repeatEvery of [0, 100, 2.5, "2"]) {
      const made = await create({ calendar: "Home", title: "Rent", due: "2026-12-18", column: "todo", repeat: "week", repeatEvery });
      expect(made.json().error).toBe("Invalid repeat");
      expect((await send({ due: "2026-12-18", repeat: "week", repeatEvery })).json().error).toBe("Invalid repeat");
    }
    expect(insert).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
  });

  it("keeps the series start when only the number changes and the due date is on the new series", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" }, repeat: "week", repeatStart: "2026-12-18" });
    await send({ due: "2026-12-18", repeat: "week", repeatEvery: 2 });
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "week", repeatStart: "2026-12-18", repeatEvery: 2 });
  });

  it("restarts the series when the due date is off the new series", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" }, repeat: "week", repeatStart: "2026-12-18" });
    await send({ due: "2026-12-25", repeat: "week", repeatEvery: 2 });
    expect(map().get("u1", "t1")).toMatchObject({ repeat: "week", repeatStart: "2026-12-25", repeatEvery: 2 });
  });

  it("keeps the number when a patch leaves the repeat out, and resets it to 1 when a repeat comes without one", async () => {
    map().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" }, repeat: "week", repeatStart: "2026-12-18", repeatEvery: 2 });
    await send({ title: "Rent again" });
    expect(map().get("u1", "t1")!.repeatEvery).toBe(2);
    await send({ due: "2026-12-18", repeat: "week" });
    expect(map().get("u1", "t1")!.repeatEvery).toBeUndefined();
  });

  it("keeps the repeat when the task moves to another assignee", async () => {
    repeating();
    await send({ title: "Rent", description: "", due: "2026-12-18", assignee: "a2" });
    expect(map().get("u1", "t1")).toMatchObject({ googleIds: { a2: "g-a2" }, repeat: "month", repeatStart: "2026-12-18" });
  });
});
