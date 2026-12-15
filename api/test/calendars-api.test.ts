import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import { removeAccount } from "../src/accounts/api.js";
import { listAppCalendars, createAppCalendar, CalendarNameError } from "../src/calendars/api.js";
import { registerCalendarRoutes } from "../src/calendars/routes.js";
import type { GoogleClients } from "../src/google/client.js";

const key = randomBytes(32).toString("base64");
let db: Db;
let repo: AccountRepo;
let insert: ReturnType<typeof vi.fn>;
let makeClients: ReturnType<typeof vi.fn>;
let behaviors: Record<string, () => Promise<unknown>>;

async function addAcct(uid: string, id: string, email: string) {
  await repo.add(uid, { id, email, color: "#4f46e5", refreshToken: seal("rt-" + id, key), needsReconnect: false });
}
const deps = () => ({ repo, db, makeClients: makeClients as unknown as (rt: string) => GoogleClients });
function stored(uid: string, name: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT list_ids_json FROM calendars WHERE user_id = ? AND name = ?").get(uid, name) as
    | { list_ids_json: string }
    | undefined;
  return r ? JSON.parse(r.list_ids_json) : undefined;
}

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x'), ('u2','b','x')").run();
  repo = createAccountRepo(db, key);
  await addAcct("u1", "a1", "one@x.com");
  await addAcct("u1", "a2", "two@x.com");
  behaviors = {};
  insert = vi.fn();
  makeClients = vi.fn((rt: string) => ({
    tasks: {
      tasklists: {
        insert: async (arg: unknown) => {
          insert(rt, arg);
          const id = rt.replace("rt-", "");
          if (behaviors[id]) return behaviors[id]();
          return { data: { id: "list-" + id } };
        },
      },
    },
  }));
});

describe("createAppCalendar", () => {
  it("rejects empty and whitespace names with zero Google calls", async () => {
    for (const n of ["", "   ", "\t\n", undefined, 5]) {
      await expect(createAppCalendar("u1", n as unknown as string, deps())).rejects.toBeInstanceOf(CalendarNameError);
    }
    expect(makeClients).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("rejects a duplicate (after trim, case-insensitive) with zero Google calls", async () => {
    await createAppCalendar("u1", "Family", deps());
    insert.mockClear();
    makeClients.mockClear();
    await expect(createAppCalendar("u1", "  Family ", deps())).rejects.toBeInstanceOf(CalendarNameError);
    await expect(createAppCalendar("u1", "family", deps())).rejects.toBeInstanceOf(CalendarNameError);
    expect(makeClients).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("trims the name, inserts a list per account and stores ids", async () => {
    const out = await createAppCalendar("u1", "  Family  ", deps());
    expect(out.name).toBe("Family");
    expect(out.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(insert).toHaveBeenCalledWith("rt-a1", { requestBody: { title: "Family" } });
    expect(stored("u1", "Family")).toEqual({ a1: "list-a1", a2: "list-a2" });
    expect(await listAppCalendars("u1", deps())).toEqual(["Family"]);
  });

  it("records only successful accounts when one insert fails", async () => {
    behaviors.a2 = async () => {
      throw new Error("quota");
    };
    const out = await createAppCalendar("u1", "Work", deps());
    expect(out.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: false, error: "Google request failed" },
    ]);
    expect(JSON.stringify(out)).not.toContain("quota");
    expect(stored("u1", "Work")).toEqual({ a1: "list-a1" });
  });

  it("marks needs-reconnect on invalid_grant and skips recording it", async () => {
    behaviors.a1 = async () => {
      throw new Error("invalid_grant");
    };
    const out = await createAppCalendar("u1", "Work", deps());
    expect(out.results[0].ok).toBe(false);
    expect(out.results[1].ok).toBe(true);
    expect((await repo.list("u1")).find((a) => a.id === "a1")!.needsReconnect).toBe(true);
    expect(stored("u1", "Work")).toEqual({ a2: "list-a2" });
  });

  it("treats a response without an id as a failure", async () => {
    behaviors.a1 = async () => ({ data: {} });
    const out = await createAppCalendar("u1", "Work", deps());
    expect(out.results[0].ok).toBe(false);
    expect(stored("u1", "Work")).toEqual({ a2: "list-a2" });
  });

  it("does not save the calendar when every account fails", async () => {
    behaviors.a1 = behaviors.a2 = async () => {
      throw new Error("boom");
    };
    const out = await createAppCalendar("u1", "Work", deps());
    expect(out.results.every((r) => !r.ok)).toBe(true);
    expect(stored("u1", "Work")).toBeUndefined();
    expect(await listAppCalendars("u1", deps())).toEqual([]);
  });
});

describe("listAppCalendars", () => {
  it("lists only the user's calendar names, sorted", async () => {
    db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','B','{}'),('u1','A','{}'),('u2','Z','{}')").run();
    expect(await listAppCalendars("u1", deps())).toEqual(["A", "B"]);
  });
});

describe("removeAccount cleans calendars (Ruling D)", () => {
  it("drops the account key from the user's calendars only", async () => {
    await addAcct("u2", "a9", "nine@x.com");
    db.prepare("INSERT INTO calendars (user_id, name, list_ids_json) VALUES ('u1','Fam',?),('u2','Fam',?)").run(
      JSON.stringify({ a1: "l1", a2: "l2" }),
      JSON.stringify({ a1: "other" }),
    );
    await removeAccount("u1", "a1", { repo, db });
    expect(stored("u1", "Fam")).toEqual({ a2: "l2" });
    expect(stored("u2", "Fam")).toEqual({ a1: "other" });
  });
});

describe("routes", () => {
  let app: FastifyInstance;
  let uid: string | undefined;
  beforeEach(() => {
    uid = "u1";
    app = Fastify();
    registerCalendarRoutes(app, { ...deps(), getUserId: () => uid });
  });

  it("401 when not logged in", async () => {
    uid = undefined;
    expect((await app.inject({ method: "GET", url: "/api/calendars" })).statusCode).toBe(401);
    expect((await app.inject({ method: "POST", url: "/api/calendars", payload: { name: "x" } })).statusCode).toBe(401);
    expect(makeClients).not.toHaveBeenCalled();
  });

  it("POST creates then GET lists", async () => {
    const res = await app.inject({ method: "POST", url: "/api/calendars", payload: { name: " Home " } });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe("Home");
    expect(res.json().results).toHaveLength(2);
    expect((await app.inject({ method: "GET", url: "/api/calendars" })).json()).toEqual([{ name: "Home", color: "#0b66d8" }]);
  });

  it("POST 400 on empty, missing body and duplicate, with no Google calls", async () => {
    await app.inject({ method: "POST", url: "/api/calendars", payload: { name: "Home" } });
    makeClients.mockClear();
    for (const payload of [{ name: "  " }, {}, { name: "Home" }]) {
      const r = await app.inject({ method: "POST", url: "/api/calendars", payload });
      expect(r.statusCode).toBe(400);
      expect(r.json().error).toBeTruthy();
    }
    expect((await app.inject({ method: "POST", url: "/api/calendars" })).statusCode).toBe(400);
    expect(makeClients).not.toHaveBeenCalled();
  });
});

describe("POST /api/calendars error hygiene (F6)", () => {
  it("does not return Google's raw error text to the browser", async () => {
    behaviors.a1 = async () => {
      throw new Error("Quota exceeded for project 123456 secret-detail");
    };
    const app = Fastify();
    registerCalendarRoutes(app, { ...deps(), getUserId: () => "u1", logError: () => undefined } as never);
    const res = await app.inject({ method: "POST", url: "/api/calendars", payload: { name: "Work" } });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("Quota");
    expect(res.body).not.toContain("secret-detail");
    expect(res.json().results[0]).toEqual({ accountId: "a1", ok: false, error: "Google request failed" });
  });
});
