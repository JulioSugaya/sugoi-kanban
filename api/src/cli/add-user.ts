import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import dotenv from "dotenv";
import type { Db } from "../db/schema.js";
import { openDatabase } from "../db/schema.js";
import {
  assertValidUsername,
  createUserRepo,
  InvalidUserError,
  normalizeUsername,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  UsernameTakenError,
} from "../db/users.js";
import { isMain } from "../isMain.js";

/** An error whose message is meant to be shown to the person running the CLI. */
export class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

export interface AddUserDeps {
  db: Db;
  askPassword: (question: string) => Promise<string>;
  print: (line: string) => void;
}

export async function runAddUser(args: string[], deps: AddUserDeps): Promise<void> {
  if (args.length !== 1 || !args[0]) throw new CliError("Usage: npm run user:add -- <username>");
  const username = normalizeUsername(args[0]);
  try {
    assertValidUsername(username);
  } catch (err) {
    if (err instanceof InvalidUserError) throw new CliError(err.message);
    throw err;
  }
  const users = createUserRepo(deps.db);
  if (await users.exists(username)) throw new CliError(`User "${username}" already exists`);

  const password = await deps.askPassword("Password: ");
  if (password.length < PASSWORD_MIN_LENGTH) throw new CliError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  if (password.length > PASSWORD_MAX_LENGTH) throw new CliError(`Password must be at most ${PASSWORD_MAX_LENGTH} characters`);
  const again = await deps.askPassword("Repeat password: ");
  if (password !== again) throw new CliError("Passwords do not match");
  try {
    await users.create(username, password);
  } catch (err) {
    if (err instanceof InvalidUserError || err instanceof UsernameTakenError) throw new CliError(err.message);
    throw err;
  }
  deps.print(`Created user "${username}".`);
}

/** Prompts on `output` and reads from `input` without echoing what is typed. */
export function createMutedPrompt(input: NodeJS.ReadableStream, output: NodeJS.WritableStream) {
  let muted = false;
  const sink = new Writable({
    write(chunk, _enc, cb) {
      if (!muted) output.write(chunk);
      cb();
    },
  });
  const rl = createInterface({ input, output: sink, terminal: Boolean((input as { isTTY?: boolean }).isTTY) });
  // Piped stdin can deliver several lines before the next prompt is asked, so lines are queued.
  const lines: string[] = [];
  let closed = false;
  let waiter: { resolve: (line: string) => void; reject: (e: Error) => void } | undefined;
  rl.on("line", (line) => {
    if (waiter) {
      const w = waiter;
      waiter = undefined;
      w.resolve(line);
    } else {
      lines.push(line);
    }
  });
  rl.on("close", () => {
    closed = true;
    const w = waiter;
    waiter = undefined;
    w?.reject(new CliError("Input ended before a password was entered"));
  });

  return {
    async ask(question: string): Promise<string> {
      output.write(question);
      muted = true;
      try {
        if (lines.length) return lines.shift()!;
        if (closed) throw new CliError("Input ended before a password was entered");
        return await new Promise<string>((resolve, reject) => {
          waiter = { resolve, reject };
        });
      } finally {
        muted = false;
        output.write("\n");
      }
    },
    close() {
      waiter = undefined;
      rl.close();
    },
  };
}

async function cli(): Promise<void> {
  dotenv.config({ quiet: true });
  const dbPath = process.env.DATABASE_PATH?.trim() || "data/sugoi.db";
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = openDatabase(dbPath);
  const prompt = createMutedPrompt(process.stdin, process.stdout);
  try {
    await runAddUser(process.argv.slice(2), { db, askPassword: prompt.ask, print: (l) => console.log(l) });
  } finally {
    prompt.close();
    db.close();
  }
}

if (isMain(import.meta.url)) {
  cli().then(
    () => process.exit(0),
    (err) => {
      console.error(`Error: ${err instanceof CliError || err instanceof InvalidUserError ? err.message : "could not create the user"}`);
      process.exit(1);
    },
  );
}
