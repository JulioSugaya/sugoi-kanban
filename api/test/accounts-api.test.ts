import { describe, it, expect, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";
import { listAccounts, removeAccount, setAccountColor, InvalidColorError } from "../src/accounts/api.js";
import { registerAccountRoutes } from "../src/accounts/routes.js";

const key = randomBytes(32).toString("base64");
let db: Db;
let repo: AccountRepo;

async function addAcct(uid: string, id: string, email: string) {
  await repo.add(uid, { id, email, color: "#4f46e5", refreshToken: seal("rt-" + id, key), needsReconnect: false });
}
function mapRow(uid: string, localId: string, ids: Record<string, string>) {
  db.prepare(`INSERT INTO task_map (user_id, local_id, calendar, "column", google_ids_json) VALUES (?, ?, 'cal', 'todo', ?)`).run(
    uid, localId, JSON.stringify(ids),
  );
}
function mapIds(uid: string, localId: string): Record<string, string> | undefined {
  const r = db.prepare("SELECT google_ids_json FROM task_map WHERE user_id = ? AND local_id = ?").get(uid, localId) as
    | { google_ids_json: string }
    | undefined;
  return r ? JSON.parse(r.google_ids_json) : undefined;
}

beforeEach(async () => {
  db = openDatabase(":memory:");
  db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','a','x'), ('u2','b','x')").run();
  repo = createAccountRepo(db, key);
  await addAcct("u1", "a1", "one@x.com");
  await addAcct("u1", "a2", "two@x.com");
});

describe("listAccounts", () => {
  it("never includes refresh token material", async () => {
    const list = await listAccounts("u1", { repo, db });
    expect(list).toEqual([
      { id: "a1", email: "one@x.com", name: "one", nameMissing: true, color: "#4f46e5", needsReconnect: false },
      { id: "a2", email: "two@x.com", name: "two", nameMissing: true, color: "#4f46e5", needsReconnect: false },
    ]);
    expect(JSON.stringify(list)).not.toMatch(/refresh|ciphertext|iv"|tag/i);
  });
});

describe("removeAccount", () => {
  it("deletes the account and strips it from taskMap, deleting emptied rows", async () => {
    mapRow("u1", "t-both", { a1: "g1", a2: "g2" });
    mapRow("u1", "t-only", { a1: "g3" });
    await removeAccount("u1", "a1", { repo, db });
    expect((await repo.list("u1")).map((a) => a.id)).toEqual(["a2"]);
    expect(mapIds("u1", "t-both")).toEqual({ a2: "g2" });
    expect(mapIds("u1", "t-only")).toBeUndefined();
  });
  it("does not touch another user's taskMap", async () => {
    await addAcct("u2", "a1x", "o@x.com");
    mapRow("u2", "t-other", { a1: "g9" });
    await removeAccount("u1", "a1", { repo, db });
    expect(mapIds("u2", "t-other")).toEqual({ a1: "g9" });
  });
  it("throws for an unknown account and leaves taskMap alone", async () => {
    mapRow("u1", "t", { a1: "g1" });
    await expect(removeAccount("u1", "nope", { repo, db })).rejects.toThrow(/not found/i);
    expect(mapIds("u1", "t")).toEqual({ a1: "g1" });
  });
});

describe("setAccountColor", () => {
  it("rejects red and accepts #ff0000", async () => {
    await expect(setAccountColor("u1", "a1", "red", { repo, db })).rejects.toBeInstanceOf(InvalidColorError);
    await expect(setAccountColor("u1", "a1", "#fff", { repo, db })).rejects.toBeInstanceOf(InvalidColorError);
    await setAccountColor("u1", "a1", "#ff0000", { repo, db });
    expect((await repo.list("u1"))[0].color).toBe("#ff0000");
  });
});

describe("routes", () => {
  let app: FastifyInstance;
  let uid: string | undefined;
  beforeEach(() => {
    uid = "u1";
    app = Fastify();
    registerAccountRoutes(app, { repo, db, getUserId: () => uid });
  });

  it("401 when not logged in", async () => {
    uid = undefined;
    expect((await app.inject({ method: "GET", url: "/api/accounts" })).statusCode).toBe(401);
    expect((await app.inject({ method: "DELETE", url: "/api/accounts/a1" })).statusCode).toBe(401);
    expect((await app.inject({ method: "PATCH", url: "/api/accounts/a1", payload: { color: "#ff0000" } })).statusCode).toBe(401);
  });
  it("GET lists without tokens", async () => {
    const res = await app.inject({ method: "GET", url: "/api/accounts" });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/refresh|ciphertext/i);
    expect(res.json()).toHaveLength(2);
  });
  it("DELETE removes and cleans taskMap; 404 for unknown", async () => {
    mapRow("u1", "t", { a1: "g1" });
    expect((await app.inject({ method: "DELETE", url: "/api/accounts/a1" })).statusCode).toBe(204);
    expect(mapIds("u1", "t")).toBeUndefined();
    expect((await app.inject({ method: "DELETE", url: "/api/accounts/a1" })).statusCode).toBe(404);
  });
  it("PATCH sets color; 400 on invalid or missing; 404 unknown", async () => {
    expect((await app.inject({ method: "PATCH", url: "/api/accounts/a1", payload: { color: "#00ff00" } })).statusCode).toBe(204);
    expect((await repo.list("u1"))[0].color).toBe("#00ff00");
    expect((await app.inject({ method: "PATCH", url: "/api/accounts/a1", payload: { color: "red" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/api/accounts/a1", payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/api/accounts/zzz", payload: { color: "#00ff00" } })).statusCode).toBe(404);
  });
});
