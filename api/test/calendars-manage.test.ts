import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerCalendarRoutes } from "../src/calendars/routes.js";
import { seal } from "../src/crypto.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { openDatabase, type Db } from "../src/db/schema.js";
import type { GoogleClients } from "../src/google/client.js";
import { createTaskMapRepo } from "../src/tasks/taskMap.js";

const key = randomBytes(32).toString("base64");
const notFound = () => Object.assign(new Error("Not Found"), { code: 404 });
let db: Db;
let repo: AccountRepo;
let app: FastifyInstance;
let user: string | undefined;
let logged: string[];
let calls: [op: string, account: string, arg: unknown][];
/** account id -> error its Google calls fail with */
let fail: Record<string, Error>;

const calendars = (uid = "u1") =>
  db.prepare("SELECT name, color, list_ids_json AS ids FROM calendars WHERE user_id = ? ORDER BY name").all(uid) as {
    name: string;
    color: string | null;
    ids: string;
  }[];
const ids = (name: string) => JSON.parse(calendars().find((c) => c.name === name)!.ids);
const url = (name: string) => `/api/calendars?calendar=${encodeURIComponent(name)}`;
const patch = (name: string, payload: object) => app.inject({ method: "PATCH", url: url(name), payload });
const del = (name: string) => app.inject({ method: "DELETE", url: url(name) });
const tasks = () => createTaskMapRepo(db);

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x'), ('u2','b','x')").run();
  repo = createAccountRepo(db, key);
  for (const id of ["a1", "a2"]) {
    await repo.add("u1", { id, email: `${id}@x.com`, color: "#4f46e5", refreshToken: seal("rt-" + id, key), needsReconnect: false });
  }
  db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','Home',?), ('u1','Work','{}'), ('u2','Home','{}')").run(
    JSON.stringify({ a1: "L1", a2: "L2" }),
  );
  tasks().put("u1", { localId: "t1", calendar: "Home", column: "todo", googleIds: { a1: "g1" } });
  tasks().put("u1", { localId: "t2", calendar: "Home", column: "todo", googleIds: { a2: "g2" } });
  tasks().put("u1", { localId: "t3", calendar: "Work", column: "todo", googleIds: { a1: "g3" } });
  calls = [];
  fail = {};
  logged = [];
  user = "u1";
  const makeClients = (rt: string) => {
    const id = rt.replace("rt-", "");
    const op = (name: string) => async (arg: unknown) => {
      calls.push([name, id, arg]);
      if (fail[id]) throw fail[id];
      return { data: {} };
    };
    return { tasks: { tasklists: { patch: op("patch"), delete: op("delete") } } } as unknown as GoogleClients;
  };
  app = Fastify();
  registerCalendarRoutes(app, { repo, db, makeClients, getUserId: () => user, logError: (n) => logged.push(n) });
});

it("needs a login and an existing calendar of that user", async () => {
  expect((await patch("Nope", { name: "x" })).statusCode).toBe(404);
  expect((await del("Nope")).statusCode).toBe(404);
  user = "u2";
  expect((await del("Work")).statusCode).toBe(404);
  user = undefined;
  expect((await patch("Home", { name: "x" })).statusCode).toBe(401);
  expect((await del("Home")).statusCode).toBe(401);
  expect(calls).toEqual([]);
});

describe("color", () => {
  it("is stored in the app only and returned by the list", async () => {
    expect((await patch("Home", { color: "#ff0000" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/calendars" })).json()).toEqual([
      { name: "Home", color: "#ff0000" },
      { name: "Work", color: "#0b66d8" },
    ]);
    expect(calls).toEqual([]);
  });

  it("must be a hex color, and a change must name something to change", async () => {
    for (const body of [{ color: "red" }, { color: 5 }, {}]) expect((await patch("Home", body)).statusCode).toBe(400);
    expect(calendars()[0].color).toBeNull();
  });
});

describe("rename", () => {
  it("renames the list in every account and keeps the tasks attached", async () => {
    const res = await patch("Home", { name: " House / garden? " });
    expect(res.json().results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(calls).toEqual([
      ["patch", "a1", { tasklist: "L1", requestBody: { title: "House / garden?" } }],
      ["patch", "a2", { tasklist: "L2", requestBody: { title: "House / garden?" } }],
    ]);
    expect(calendars().map((c) => c.name)).toEqual(["House / garden?", "Work"]);
    expect(calendars("u2").map((c) => c.name)).toEqual(["Home"]);
    expect(["t1", "t2", "t3"].map((t) => tasks().get("u1", t)!.calendar)).toEqual(["House / garden?", "House / garden?", "Work"]);
    expect((await patch("House / garden?", { color: "#00ff00" })).statusCode).toBe(200);
  });

  it("rejects a blank or taken name without calling Google", async () => {
    for (const name of [" ", 5, "work"]) expect((await patch("Home", { name })).statusCode).toBe(400);
    expect(calls).toEqual([]);
  });

  it("takes the new name when one account fails, and saving it again retries", async () => {
    fail.a2 = new Error("quota SECRET");
    const res = await patch("Home", { name: "House" });
    expect(res.json().results[1]).toEqual({ accountId: "a2", ok: false, error: "Google request failed" });
    expect(res.body).not.toContain("SECRET");
    expect(logged).toEqual(["Error"]);
    expect(calendars().map((c) => c.name)).toEqual(["House", "Work"]);
    fail = {};
    expect((await patch("House", { name: "House" })).json().results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(calls.at(-1)).toEqual(["patch", "a2", { tasklist: "L2", requestBody: { title: "House" } }]);
  });

  it("changes nothing when every account fails", async () => {
    fail = { a1: new Error("x"), a2: new Error("x") };
    await patch("Home", { name: "House" });
    expect(calendars().map((c) => c.name)).toEqual(["Home", "Work"]);
    expect(tasks().get("u1", "t1")!.calendar).toBe("Home");
  });

  it("forgets a list that no longer exists in Google, so it is created again when needed", async () => {
    fail.a2 = notFound();
    expect((await patch("Home", { name: "House" })).json().results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(ids("House")).toEqual({ a1: "L1" });
  });
});

describe("delete", () => {
  it("deletes only the recorded lists, then the calendar and its tasks", async () => {
    expect((await del("Home")).json().results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(calls).toEqual([
      ["delete", "a1", { tasklist: "L1" }],
      ["delete", "a2", { tasklist: "L2" }],
    ]);
    expect(calendars().map((c) => c.name)).toEqual(["Work"]);
    expect(calendars("u2")).toHaveLength(1);
    expect(["t1", "t2", "t3"].map((t) => !!tasks().get("u1", t))).toEqual([false, false, true]);
  });

  it("makes no Google call for a calendar with no recorded list", async () => {
    expect((await del("Work")).json().results).toEqual([]);
    expect(calls).toEqual([]);
    expect(calendars().map((c) => c.name)).toEqual(["Home"]);
  });

  it("keeps the calendar and the failed account's tasks for a retry", async () => {
    fail.a2 = new Error("boom");
    expect((await del("Home")).json().results[1].ok).toBe(false);
    expect(ids("Home")).toEqual({ a2: "L2" });
    expect(tasks().get("u1", "t1")).toBeUndefined();
    expect(tasks().get("u1", "t2")!.googleIds).toEqual({ a2: "g2" });
    fail = {};
    calls = [];
    expect((await del("Home")).json().results).toEqual([{ accountId: "a2", ok: true }]);
    expect(calls).toEqual([["delete", "a2", { tasklist: "L2" }]]);
    expect(calendars().map((c) => c.name)).toEqual(["Work"]);
  });

  it("counts a list already gone from Google as deleted", async () => {
    fail = { a1: notFound(), a2: notFound() };
    await del("Home");
    expect(calendars().map((c) => c.name)).toEqual(["Work"]);
  });
});

it("create stores the chosen color and rejects an invalid one before calling Google", async () => {
  const res = await app.inject({ method: "POST", url: "/api/calendars", payload: { name: "New", color: "nope" } });
  expect(res.statusCode).toBe(400);
  expect(calls).toEqual([]);
});
