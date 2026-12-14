import { describe, it, expect, beforeEach } from "vitest";
import { Writable } from "node:stream";
import { openDatabase, type Db } from "../src/db/schema.js";
import { createUserRepo } from "../src/db/users.js";
import { runAddUser, createMutedPrompt, CliError } from "../src/cli/add-user.js";

let db: Db;
beforeEach(() => {
  db = openDatabase(":memory:");
});

function prompter(answers: string[]) {
  const asked: string[] = [];
  return { asked, ask: async (q: string) => { asked.push(q); return answers.shift() ?? ""; } };
}

describe("runAddUser", () => {
  it("creates the user with the typed password", async () => {
    const p = prompter(["correct horse battery", "correct horse battery"]);
    const out: string[] = [];
    await runAddUser(["alice"], { db, askPassword: p.ask, print: (s) => out.push(s) });
    expect(await createUserRepo(db).verify("alice", "correct horse battery")).toBeTruthy();
    expect(out.join("\n")).toContain("alice");
    expect(out.join("\n")).not.toContain("correct horse");
  });

  it("refuses a duplicate username before asking for a password", async () => {
    await createUserRepo(db).create("alice", "correct horse battery");
    const p = prompter(["x", "x"]);
    await expect(runAddUser(["Alice"], { db, askPassword: p.ask, print: () => {} })).rejects.toThrow(/already exists/);
    expect(p.asked).toHaveLength(0);
  });

  it("requires a username argument", async () => {
    await expect(runAddUser([], { db, askPassword: async () => "", print: () => {} })).rejects.toBeInstanceOf(CliError);
    await expect(runAddUser(["a", "b"], { db, askPassword: async () => "", print: () => {} })).rejects.toBeInstanceOf(CliError);
  });

  it("rejects mismatched confirmation and short passwords and creates nothing", async () => {
    await expect(
      runAddUser(["bob"], { db, askPassword: prompter(["correct horse battery", "different one here"]).ask, print: () => {} }),
    ).rejects.toThrow(/do not match/);
    const short = prompter(["short", "short"]);
    await expect(runAddUser(["bob"], { db, askPassword: short.ask, print: () => {} })).rejects.toThrow(/at least 8/);
    expect(short.asked).toEqual(["Password: "]); // rejected before asking for confirmation
    expect(await createUserRepo(db).exists("bob")).toBe(false);
  });

  it("rejects an invalid username clearly", async () => {
    await expect(runAddUser(["bad name"], { db, askPassword: async () => "", print: () => {} })).rejects.toThrow(/username/i);
  });
});

describe("createMutedPrompt", () => {
  it("does not echo the typed answer to the output stream", async () => {
    const { PassThrough } = await import("node:stream");
    const input = new PassThrough();
    const chunks: string[] = [];
    const output = new Writable({ write(c, _e, cb) { chunks.push(c.toString()); cb(); } });
    const p = createMutedPrompt(input, output);
    const answer = p.ask("Password: ");
    input.write("s3cret-pass-word\n");
    expect(await answer).toBe("s3cret-pass-word");
    p.close();
    const shown = chunks.join("");
    expect(shown).toContain("Password: ");
    expect(shown).not.toContain("s3cret");
  });

  it("reads several answers that arrive at once (piped stdin) in order", async () => {
    const { PassThrough } = await import("node:stream");
    const input = new PassThrough();
    const output = new Writable({ write(_c, _e, cb) { cb(); } });
    const p = createMutedPrompt(input, output);
    input.end("first-pass-word\nsecond-pass-word\n");
    expect(await p.ask("a: ")).toBe("first-pass-word");
    expect(await p.ask("b: ")).toBe("second-pass-word");
    await expect(p.ask("c: ")).rejects.toThrow(/Input ended/);
  });
});
