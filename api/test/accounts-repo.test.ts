import { describe, it, expect, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import { openDatabase } from "../src/db/schema.js";
import { createAccountRepo, type AccountRepo, type StoredAccount } from "../src/db/accounts.js";
import { seal } from "../src/crypto.js";

const key = randomBytes(32).toString("base64");
const PLAIN = "1//refresh-token-plaintext";

function account(over: Partial<StoredAccount> = {}): StoredAccount {
  return {
    id: "a1",
    email: "a@example.com",
    color: "#112233",
    refreshToken: seal(PLAIN, key),
    needsReconnect: false,
    ...over,
  };
}

describe("account repo", () => {
  let db: ReturnType<typeof openDatabase>;
  let repo: AccountRepo;
  beforeEach(() => {
    db = openDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','u1','x'),('u2','u2','x')").run();
    repo = createAccountRepo(db, key);
  });

  it("add then list returns the account with a sealed token", async () => {
    await repo.add("u1", account());
    const [got] = await repo.list("u1");
    expect(got.email).toBe("a@example.com");
    expect(got.refreshToken.ciphertext).not.toBe(PLAIN);
    expect(got.needsReconnect).toBe(false);
  });

  it("never stores the plaintext token", async () => {
    await repo.add("u1", account());
    const rows = db.prepare("SELECT * FROM accounts").all();
    expect(JSON.stringify(rows)).not.toContain(PLAIN);
  });

  it("getRefreshToken opens the token", async () => {
    await repo.add("u1", account());
    expect(await repo.getRefreshToken("u1", "a1")).toBe(PLAIN);
  });

  it("findByEmail returns undefined for unknown, the account for known", async () => {
    expect(await repo.findByEmail("u1", "nobody@example.com")).toBeUndefined();
    await repo.add("u1", account());
    expect((await repo.findByEmail("u1", "a@example.com"))?.id).toBe("a1");
  });

  it("setColor updates", async () => {
    await repo.add("u1", account());
    await repo.setColor("u1", "a1", "#abcdef");
    expect((await repo.list("u1"))[0].color).toBe("#abcdef");
  });

  it("remove deletes", async () => {
    await repo.add("u1", account());
    await repo.remove("u1", "a1");
    expect(await repo.list("u1")).toEqual([]);
  });

  it("markNeedsReconnect sets flag", async () => {
    await repo.add("u1", account());
    await repo.markNeedsReconnect("u1", "a1");
    expect((await repo.list("u1"))[0].needsReconnect).toBe(true);
  });

  it("defaults color to #4f46e5 when not given", async () => {
    await repo.add("u1", account({ color: undefined as unknown as string }));
    expect((await repo.list("u1"))[0].color).toBe("#4f46e5");
  });

  it("rejects the same email twice for one user", async () => {
    await repo.add("u1", account());
    await expect(repo.add("u1", account({ id: "a2" }))).rejects.toThrow();
  });

  it("scopes by user", async () => {
    await repo.add("u1", account());
    expect(await repo.list("u2")).toEqual([]);
    await repo.remove("u2", "a1");
    expect(await repo.list("u1")).toHaveLength(1);
    await repo.add("u2", account({ id: "a2" }));
    expect(await repo.list("u2")).toHaveLength(1);
  });

  it("getRefreshToken rejects for an unknown account", async () => {
    await expect(repo.getRefreshToken("u1", "nope")).rejects.toThrow();
  });
});

describe("replaceToken", () => {
  it("swaps the sealed token and clears needs_reconnect, rejecting unknown accounts", async () => {
    const db = openDatabase(":memory:");
    db.prepare("INSERT INTO users (id, username, password_hash) VALUES ('u1','u1','x')").run();
    const repo = createAccountRepo(db, key);
    await repo.add("u1", account({ needsReconnect: true }));
    await repo.replaceToken("u1", "a1", seal("new-token", key));
    expect(await repo.getRefreshToken("u1", "a1")).toBe("new-token");
    expect((await repo.list("u1"))[0].needsReconnect).toBe(false);
    await expect(repo.replaceToken("u1", "nope", seal("x", key))).rejects.toThrow(/not found/i);
  });
});
