import { describe, it, expect, beforeEach } from "vitest";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createUserRepo, UsernameTakenError, InvalidUserError, type UserRepo } from "../src/db/users.js";

let db: Db;
let users: UserRepo;

beforeEach(() => {
  db = openDatabase(":memory:");
  users = createUserRepo(db);
});

describe("user repo", () => {
  it("creates a user and stores an argon2id hash, never the password", async () => {
    const u = await users.create("alice", "correct horse battery");
    expect(u.username).toBe("alice");
    expect(u.id).toBeTruthy();
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(u.id) as { password_hash: string };
    expect(row.password_hash.startsWith("$argon2id$")).toBe(true);
    expect(row.password_hash).not.toContain("correct horse");
  });

  it("verifies the right password and rejects the wrong one", async () => {
    const u = await users.create("alice", "correct horse battery");
    expect(await users.verify("alice", "correct horse battery")).toEqual({ id: u.id, username: "alice" });
    expect(await users.verify("alice", "wrong password!!")).toBeUndefined();
  });

  it("returns undefined for an unknown user", async () => {
    expect(await users.verify("nobody", "whatever1234")).toBeUndefined();
  });

  it("rejects duplicate usernames, case-insensitively", async () => {
    await users.create("alice", "correct horse battery");
    await expect(users.create("alice", "another password")).rejects.toBeInstanceOf(UsernameTakenError);
    await expect(users.create("  ALICE ", "another password")).rejects.toBeInstanceOf(UsernameTakenError);
  });

  it("normalizes the username on verify too", async () => {
    await users.create("Alice", "correct horse battery");
    expect(await users.verify(" ALICE ", "correct horse battery")).toBeTruthy();
  });

  it("rejects invalid usernames and weak or oversized passwords", async () => {
    await expect(users.create("", "correct horse battery")).rejects.toBeInstanceOf(InvalidUserError);
    await expect(users.create("has space", "correct horse battery")).rejects.toBeInstanceOf(InvalidUserError);
    await expect(users.create("a".repeat(65), "correct horse battery")).rejects.toBeInstanceOf(InvalidUserError);
    await expect(users.create("bob", "short")).rejects.toBeInstanceOf(InvalidUserError);
    await expect(users.create("bob", "x".repeat(1025))).rejects.toBeInstanceOf(InvalidUserError);
  });

  it("is safe against SQL injection in the username", async () => {
    await users.create("alice", "correct horse battery");
    expect(await users.verify("alice' OR '1'='1", "anything12345")).toBeUndefined();
    await expect(users.create("x'); DROP TABLE users;--", "correct horse battery")).rejects.toBeInstanceOf(InvalidUserError);
    expect(await users.verify("alice", "correct horse battery")).toBeTruthy();
  });

  it("finds users by id and username", async () => {
    const u = await users.create("alice", "correct horse battery");
    expect(await users.findById(u.id)).toEqual({ id: u.id, username: "alice" });
    expect(await users.findById("nope")).toBeUndefined();
    expect(await users.exists("ALICE")).toBe(true);
    expect(await users.exists("bob")).toBe(false);
  });
});
