import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("googleapis", () => ({ google: { auth: { OAuth2: class {} } } }));
import { randomBytes } from "node:crypto";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import { handleCallback, type OauthDeps } from "../src/oauth.js";
import { createAppCalendar, backfillAccountLists } from "../src/calendars/api.js";
import { createTask } from "../src/tasks/write.js";
import type { GoogleClients } from "../src/google/client.js";

const key = randomBytes(32).toString("base64");
let db: Db;
let repo: AccountRepo;
let listInsert: ReturnType<typeof vi.fn>;
let taskInsert: ReturnType<typeof vi.fn>;
let makeClients: (rt: string) => GoogleClients;
let failLists: Set<string>;

const stored = (name: string) =>
  JSON.parse((db.prepare("SELECT list_ids_json AS j FROM calendars WHERE user_id='u1' AND name=?").get(name) as { j: string }).j);

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x')").run();
  repo = createAccountRepo(db, key);
  await repo.add("u1", { id: "a1", email: "one@x.com", color: "#4f46e5", refreshToken: seal("rt-a1", key), needsReconnect: false });
  listInsert = vi.fn();
  taskInsert = vi.fn();
  failLists = new Set();
  makeClients = ((rt: string) => {
    const id = rt.replace("rt-", "");
    return {
      tasks: {
        tasklists: {
          insert: async (arg: unknown) => {
            listInsert(id, arg);
            if (failLists.has(id)) throw new Error("boom");
            return { data: { id: `list-${id}` } };
          },
        },
        tasks: {
          insert: async (arg: unknown) => {
            taskInsert(id, arg);
            return { data: { id: `g-${id}` } };
          },
        },
      },
    } as unknown as GoogleClients;
  }) as (rt: string) => GoogleClients;
});

describe("account linked after a calendar exists (F1)", () => {
  function oauthDeps(): OauthDeps {
    return {
      repo,
      keyB64: key,
      stateSecret: "s",
      clientId: "cid",
      redirectUri: "http://x/cb",
      getUserId: () => "u1",
      exchangeCode: async () => ({ refreshToken: "rt-a2", idToken: "idtok" }),
      emailFromIdToken: () => "two@x.com",
      newId: () => "a2",
      onAccountLinked: (uid, accountId) => backfillAccountLists(uid, accountId, { repo, db, makeClients }),
    };
  }

  it("creates the existing calendars' lists on link, then a task create writes to both accounts", async () => {
    await createAppCalendar("u1", "Home", { repo, db, makeClients });
    expect(stored("Home")).toEqual({ a1: "list-a1" });

    await handleCallback({ code: "c" }, "u1", oauthDeps());
    expect(stored("Home")).toEqual({ a1: "list-a1", a2: "list-a2" });

    const out = await createTask("u1", { calendar: "Home", title: "Milk", column: "todo" }, { repo, db, makeClients });
    expect(out.results).toEqual([
      { accountId: "a1", ok: true },
      { accountId: "a2", ok: true },
    ]);
    expect(taskInsert).toHaveBeenCalledWith("a1", expect.objectContaining({ tasklist: "list-a1" }));
    expect(taskInsert).toHaveBeenCalledWith("a2", expect.objectContaining({ tasklist: "list-a2" }));
  });

  it("does not recreate a list that is already recorded", async () => {
    await createAppCalendar("u1", "Home", { repo, db, makeClients });
    listInsert.mockClear();
    await backfillAccountLists("u1", "a1", { repo, db, makeClients });
    expect(listInsert).not.toHaveBeenCalled();
  });

  it("still links the account when the backfill fails, and the on-demand repair covers it later", async () => {
    await createAppCalendar("u1", "Home", { repo, db, makeClients });
    failLists.add("a2");
    await handleCallback({ code: "c" }, "u1", oauthDeps());
    expect((await repo.list("u1")).map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(stored("Home")).toEqual({ a1: "list-a1" });
    failLists.clear();
    const out = await createTask("u1", { calendar: "Home", title: "Milk", column: "todo" }, { repo, db, makeClients });
    expect(out.results.every((r) => r.ok)).toBe(true);
    expect(stored("Home")).toEqual({ a1: "list-a1", a2: "list-a2" });
  });
});
