import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import { InvalidGrantError, type GoogleClients } from "../src/google/client.js";
import { registerBoardRoutes } from "../src/tasks/boardRoutes.js";
import { createTaskMapRepo } from "../src/tasks/taskMap.js";

const key = randomBytes(32).toString("base64");
let db: Db;
let repo: AccountRepo;
let app: FastifyInstance;
let list: ReturnType<typeof vi.fn>;
let behaviors: Record<string, (arg: { tasklist: string; pageToken?: string }) => Promise<unknown>>;
let user: string | undefined;
let logged: string[];

async function addAcct(id: string, color: string, needsReconnect = false) {
  await repo.add("u1", { id, email: id + "@x.com", color, refreshToken: seal("rt-" + id, key), needsReconnect });
}
const get = (url = "/api/board?calendar=Home") => app.inject({ method: "GET", url });

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x')").run();
  repo = createAccountRepo(db, key);
  await addAcct("a1", "#111111");
  await addAcct("a2", "#222222");
  db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','Home',?)").run(
    JSON.stringify({ a1: "L1", a2: "L2" }),
  );
  behaviors = {};
  list = vi.fn();
  logged = [];
  user = "u1";
  const makeClients = (rt: string) => {
    const id = rt.replace("rt-", "");
    return {
      tasks: {
        tasks: {
          list: async (arg: { tasklist: string; pageToken?: string }) => {
            list(id, arg);
            return behaviors[id]
              ? behaviors[id](arg)
              : { data: { items: [{ id: "g-" + id, title: "T-" + id, status: "needsAction", due: "2026-12-20T00:00:00.000Z" }] } };
          },
        },
      },
    } as unknown as GoogleClients;
  };
  app = Fastify();
  registerBoardRoutes(app, { repo, db, makeClients, getUserId: () => user, logError: (n) => logged.push(n) });
});

describe("GET /api/board", () => {
  it("401 without a user, 400 without calendar", async () => {
    user = undefined;
    expect((await get()).statusCode).toBe(401);
    user = "u1";
    expect((await get("/api/board")).statusCode).toBe(400);
  });

  it("returns cards colored per account with todo fallback", async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.cards).toHaveLength(2);
    const c1 = body.cards.find((c: { accountId: string }) => c.accountId === "a1");
    const c2 = body.cards.find((c: { accountId: string }) => c.accountId === "a2");
    expect(c1).toMatchObject({ color: "#111111", column: "todo", title: "T-a1", due: "2026-12-20T00:00:00.000Z" });
    expect(c2).toMatchObject({ color: "#222222", column: "todo" });
    expect(body.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(list).toHaveBeenCalledWith("a1", expect.objectContaining({ tasklist: "L1" }));
    expect(list).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "L2" }));
  });

  it("uses the taskMap column and local id when mapped", async () => {
    createTaskMapRepo(db).put("u1", { localId: "loc1", calendar: "Home", column: "blocked", googleIds: { a1: "g-a1", a2: "g-a2" } });
    const body = (await get()).json();
    expect(body.cards.every((c: { column: string; id: string }) => c.column === "blocked" && c.id === "loc1")).toBe(true);
    expect(body.cards.every((c: { tracked?: boolean }) => c.tracked === true)).toBe(true);
  });

  it("tells which tasks repeat and when a task was finished", async () => {
    createTaskMapRepo(db).put("u1", { localId: "loc1", calendar: "Home", column: "todo", googleIds: { a1: "g-a1" }, repeat: "week", repeatStart: "2026-12-20" });
    behaviors.a2 = async () => ({ data: { items: [{ id: "x", title: "Done one", status: "completed", completed: "2026-12-10T08:00:00.000Z" }] } });
    const body = (await get()).json();
    expect(body.cards.find((c: { accountId: string }) => c.accountId === "a1")).toMatchObject({ repeat: "week" });
    const done = body.cards.find((c: { accountId: string }) => c.accountId === "a2");
    expect(done).toMatchObject({ completed: "2026-12-10T08:00:00.000Z" });
    expect(done.repeat).toBeUndefined();
  });

  it("falls back to done for completed unmapped tasks", async () => {
    behaviors.a1 = async () => ({ data: { items: [{ id: "x", title: "Done one", status: "completed" }] } });
    const body = (await get()).json();
    const c = body.cards.find((c: { accountId: string }) => c.accountId === "a1");
    expect(c.column).toBe("done");
    expect(c.tracked).toBeUndefined();
  });

  it("follows pagination", async () => {
    behaviors.a1 = async (arg) =>
      arg.pageToken
        ? { data: { items: [{ id: "p2", title: "two", status: "needsAction" }] } }
        : { data: { items: [{ id: "p1", title: "one", status: "needsAction" }], nextPageToken: "n" } };
    const body = (await get()).json();
    expect(body.cards.filter((c: { accountId: string }) => c.accountId === "a1")).toHaveLength(2);
  });

  it("skips needsReconnect accounts without querying them", async () => {
    await repo.markNeedsReconnect("u1", "a2");
    const body = (await get()).json();
    expect(body.results).toContainEqual({ accountId: "a2", ok: false, error: "needs reconnect" });
    expect(list.mock.calls.some((c) => c[0] === "a2")).toBe(false);
    expect(body.cards).toHaveLength(1);
  });

  it("reports accounts with no list id for the calendar", async () => {
    await addAcct("a3", "#333333");
    const body = (await get()).json();
    expect(body.results).toContainEqual({ accountId: "a3", ok: false, error: "task not present in this account" });
    expect(list.mock.calls.some((c) => c[0] === "a3")).toBe(false);
  });

  it("invalid_grant marks needs reconnect and others still load", async () => {
    behaviors.a1 = async () => {
      throw new InvalidGrantError();
    };
    const body = (await get()).json();
    expect(body.results).toContainEqual({ accountId: "a1", ok: false, error: "needs reconnect" });
    expect(body.cards).toHaveLength(1);
    expect((await repo.list("u1")).find((a) => a.id === "a1")!.needsReconnect).toBe(true);
  });

  it("other errors are sanitized and only the class is logged", async () => {
    behaviors.a1 = async () => {
      throw new TypeError("secret-token-123 leaked");
    };
    const res = await get();
    const body = res.json();
    expect(body.results).toContainEqual({ accountId: "a1", ok: false, error: "Google request failed" });
    expect(res.body).not.toContain("secret-token-123");
    expect(logged).toEqual(["TypeError"]);
  });
});
