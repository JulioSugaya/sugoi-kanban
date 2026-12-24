import { describe, it, expect, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import type { GoogleClients } from "../src/google/client.js";
import { registerTaskWriteRoutes } from "../src/tasks/routes.js";
import { registerBoardRoutes } from "../src/tasks/boardRoutes.js";
import { registerMonthRoutes } from "../src/calendar/routes.js";
import { createTaskMapRepo } from "../src/tasks/taskMap.js";

interface FakeTask {
  id: string;
  title?: string;
  notes?: string;
  due?: string;
  status?: string;
  completed?: string;
}

const key = randomBytes(32).toString("base64");
let db: Db;
let app: FastifyInstance;
/** accountId -> taskId -> task, standing in for each account's Google Tasks. */
let google: Record<string, Map<string, FakeTask>>;
let inserts: { account: string; body: FakeTask }[];
let failInserts: number;
/** While set, Google list calls wait for it, to hold a board load halfway. */
let listGate: Promise<void> | undefined;
let listCalled: () => void;
let logged: string[];

function makeClients(rt: string): GoogleClients {
  const account = rt.replace("rt-", "");
  const store = (google[account] ??= new Map());
  return {
    tasks: {
      tasklists: { insert: async () => ({ data: { id: "list-" + account } }) },
      tasks: {
        insert: async ({ requestBody }: { requestBody: FakeTask }) => {
          if (failInserts > 0) {
            failInserts--;
            throw new Error("boom");
          }
          const id = `g${store.size + 1}-${account}`;
          inserts.push({ account, body: requestBody });
          store.set(id, { ...requestBody, id });
          return { data: { id } };
        },
        patch: async ({ task, requestBody }: { task: string; requestBody: FakeTask }) => {
          Object.assign(store.get(task)!, requestBody);
          return { data: {} };
        },
        get: async ({ task }: { task: string }) => ({ data: store.get(task) }),
        list: async () => {
          const items = [...store.values()].map((t) => ({ ...t }));
          listCalled?.();
          if (listGate) await listGate;
          return { data: { items } };
        },
        delete: async ({ task }: { task: string }) => {
          store.delete(task);
          return { data: {} };
        },
      },
    },
  } as unknown as GoogleClients;
}

const map = () => createTaskMapRepo(db);
/** The server's local date, as the next task sees it. */
let today: string;

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x')").run();
  const repo = createAccountRepo(db, key);
  await repo.add("u1", { id: "a1", email: "a1@x.com", color: "#111111", refreshToken: seal("rt-a1", key), needsReconnect: false });
  db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','Home',?)").run(JSON.stringify({ a1: "L1" }));
  google = {};
  inserts = [];
  failInserts = 0;
  listGate = undefined;
  logged = [];
  today = "2026-12-18";
  app = Fastify();
  const deps = { repo, db, makeClients, getUserId: () => "u1", logError: (n: string) => logged.push(n), today: () => today };
  registerTaskWriteRoutes(app, deps);
  registerBoardRoutes(app, deps);
  registerMonthRoutes(app, deps);
});

async function createRent(repeat?: string, extra: object = {}) {
  const res = await app.inject({
    method: "POST",
    url: "/api/tasks",
    payload: { calendar: "Home", title: "Rent", description: "Transfer", due: "2026-12-18", column: "todo", assignee: "a1", ...(repeat ? { repeat } : {}), ...extra },
  });
  inserts = [];
  return res.json().localId as string;
}
const move = (id: string, column: string) => app.inject({ method: "PATCH", url: `/api/tasks/${id}`, payload: { column } });
const board = async () => (await app.inject({ url: "/api/board?calendar=Home" })).json();
/** Marks the task done in Google only, as the Google Tasks app would. */
function tickInGoogle() {
  for (const t of google.a1.values()) Object.assign(t, { status: "completed", completed: "2026-12-18T09:00:00.000Z" });
}

describe("next task of a repeating task", () => {
  it("is created once the task is moved to done", async () => {
    const id = await createRent("month");
    expect((await move(id, "done")).statusCode).toBe(200);
    expect(inserts).toEqual([
      { account: "a1", body: { title: "Rent", notes: "Transfer", due: "2027-01-18T00:00:00.000Z", status: "needsAction" } },
    ]);
    const nextId = map().get("u1", id)!.nextId!;
    expect(map().get("u1", nextId)).toMatchObject({ calendar: "Home", column: "todo", repeat: "month", repeatStart: "2026-12-18" });
  });

  const nextDueAfterDone = async (repeat: string) => {
    const id = await createRent(repeat);
    expect((await move(id, "done")).statusCode).toBe(200);
    return inserts.map((i) => (i as { body: { due: string } }).body.due);
  };

  it("a daily task finished late is next due the day after today", async () => {
    today = "2026-12-23";
    expect(await nextDueAfterDone("day")).toEqual(["2026-12-24T00:00:00.000Z"]);
  });

  it("a daily task finished on its due day is next due the next day", async () => {
    today = "2026-12-18";
    expect(await nextDueAfterDone("day")).toEqual(["2026-12-19T00:00:00.000Z"]);
  });

  it("a daily task finished early keeps its schedule", async () => {
    today = "2026-12-16";
    expect(await nextDueAfterDone("day")).toEqual(["2026-12-19T00:00:00.000Z"]);
  });

  it("a daily task ticked in Google on its due day is next due the next day, whenever the board loads", async () => {
    await createRent("day");
    tickInGoogle(); // completed 2026-12-18 09:00 UTC, the task's due day
    today = "2026-12-24";
    await board();
    expect(inserts.map((i) => (i as { body: { due: string } }).body.due)).toEqual(["2026-12-19T00:00:00.000Z"]);
  });

  it("a task every 3 days finished late is next due 3 days after finishing, and counts from there", async () => {
    today = "2026-12-24";
    const id = await createRent("day", { repeatEvery: 3 });
    await move(id, "done");
    expect(inserts.map((i) => (i as { body: { due: string } }).body.due)).toEqual(["2026-12-27T00:00:00.000Z"]);
    expect(map().get("u1", map().get("u1", id)!.nextId!)).toMatchObject({ repeat: "day", repeatStart: "2026-12-27", repeatEvery: 3 });
  });

  it("a task every 3 days finished on time keeps its schedule", async () => {
    today = "2026-12-18";
    const id = await createRent("day", { repeatEvery: 3 });
    await move(id, "done");
    expect(inserts.map((i) => (i as { body: { due: string } }).body.due)).toEqual(["2026-12-21T00:00:00.000Z"]);
  });

  it("a task every 2 weeks finished late keeps its schedule", async () => {
    today = "2026-12-30";
    const id = await createRent("week", { repeatEvery: 2 });
    await move(id, "done");
    expect(inserts.map((i) => (i as { body: { due: string } }).body.due)).toEqual(["2027-01-01T00:00:00.000Z"]);
  });

  it("stores the repeat number and shows it on the board card, only when above 1", async () => {
    const id = await createRent("week", { repeatEvery: 2 });
    expect(map().get("u1", id)).toMatchObject({ repeat: "week", repeatEvery: 2 });
    const plain = await createRent("week");
    expect(map().get("u1", plain)!.repeatEvery).toBeUndefined();
    const cards = (await board()).cards as { id: string; repeatEvery?: number }[];
    expect(cards.find((c) => c.id === id)!.repeatEvery).toBe(2);
    expect(cards.find((c) => c.id === plain)!).not.toHaveProperty("repeatEvery");
  });

  it("a record without a number repeats every 1", async () => {
    const id = await createRent("week", { repeatEvery: 2 });
    db.prepare("UPDATE task_map SET repeat_every = NULL WHERE local_id = ?").run(id);
    expect(map().get("u1", id)!.repeatEvery).toBeUndefined();
    await move(id, "done");
    expect(inserts.map((i) => (i as { body: { due: string } }).body.due)).toEqual(["2026-12-25T00:00:00.000Z"]);
  });

  it("a weekly task finished late keeps its schedule", async () => {
    today = "2026-12-30";
    expect(await nextDueAfterDone("week")).toEqual(["2026-12-25T00:00:00.000Z"]);
  });

  it("is not created again when the task goes back to To do and to Done", async () => {
    const id = await createRent("month");
    await move(id, "done");
    await move(id, "todo");
    await move(id, "done");
    expect(inserts).toHaveLength(1);
  });

  it("is not created for a task that does not repeat", async () => {
    const id = await createRent();
    await move(id, "done");
    expect(inserts).toEqual([]);
  });

  it("is retried later when Google refuses it, without failing the move", async () => {
    const id = await createRent("week");
    failInserts = 1;
    const res = await move(id, "done");
    expect(res.json().results).toEqual([{ accountId: "a1", ok: true }]);
    expect(map().get("u1", id)).toMatchObject({ column: "done" });
    expect(map().get("u1", id)!.nextId).toBeUndefined();
    expect(logged).toContain("Error");
    await board();
    expect(inserts).toHaveLength(1);
    expect(inserts[0].body.due).toBe("2026-12-25T00:00:00.000Z");
  });

  it("is created when the board sees the task was ticked in Google, which also shows it as done", async () => {
    const id = await createRent("month");
    tickInGoogle();
    const body = await board();
    expect(inserts).toHaveLength(1);
    expect(map().get("u1", id)!.column).toBe("done");
    const cards = body.cards.map((c: { id: string; column: string; due?: string }) => [c.id === id ? "old" : "new", c.column, c.due]);
    expect(cards.sort()).toEqual([
      ["new", "todo", "2027-01-18T00:00:00.000Z"],
      ["old", "done", "2026-12-18T00:00:00.000Z"],
    ]);
  });

  it("shows a task ticked in Google as done even when it does not repeat", async () => {
    const id = await createRent();
    tickInGoogle();
    const body = await board();
    expect(body.cards[0]).toMatchObject({ id, column: "done" });
    expect(map().get("u1", id)!.column).toBe("done");
    expect(inserts).toEqual([]);
  });

  it("is created only once when two pages load at the same time", async () => {
    await createRent("month");
    tickInGoogle();
    await Promise.all([board(), board(), app.inject({ url: "/api/calendar/month?calendar=Home&year=2026&month=12" })]);
    expect(inserts).toHaveLength(1);
  });

  it("leaves a task alone that was reopened while a board load was reading Google", async () => {
    const id = await createRent();
    await move(id, "done");
    let open!: () => void;
    listGate = new Promise((r) => (open = r));
    const called = new Promise<void>((r) => (listCalled = r));
    const loading = board();
    await called;
    await move(id, "todo");
    open();
    await loading;
    expect(map().get("u1", id)!.column).toBe("todo");
  });

  it("does not write to the database on a board load when nothing changed", async () => {
    const id = await createRent();
    await move(id, "done");
    await board();
    const changes = () => (db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    const before = changes();
    await board();
    expect(changes()).toBe(before);
    expect(map().get("u1", id)!.column).toBe("done");
  });

  it("is never created for a completed task the app did not create", async () => {
    google.a1 = new Map([["x", { id: "x", title: "Old", status: "completed", due: "2026-12-01T00:00:00.000Z" }]]);
    await board();
    expect(inserts).toEqual([]);
  });
});
