import { expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { openDatabase } from "../src/db/schema.js";
import { createUserRepo } from "../src/db/users.js";
import { buildServer } from "../src/server.js";

async function setup() {
  const db = openDatabase(":memory:");
  await createUserRepo(db).create("ann", "correct horse battery");
  const app = await buildServer({
    db,
    config: {
      tokenKey: randomBytes(32).toString("base64"),
      sessionSecret: "s".repeat(40),
      stateSecret: "t".repeat(40),
      googleClientId: "id",
      googleClientSecret: "secret",
      redirectUri: "http://localhost/cb",
      cookieSecure: true,
    },
  });
  const login = async (password: string, remoteAddress: string, forwardedFor: string) =>
    (
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        remoteAddress,
        headers: { "x-forwarded-for": forwardedFor },
        payload: { username: "ann", password },
      })
    ).statusCode;
  return login;
}

it("behind the proxy on this machine, wrong passwords on one device do not lock out another", async () => {
  const login = await setup();
  for (let i = 0; i < 5; i++) expect(await login("wrong", "127.0.0.1", "192.168.1.50")).toBe(401);
  expect(await login("correct horse battery", "127.0.0.1", "192.168.1.50")).toBe(429);
  expect(await login("correct horse battery", "127.0.0.1", "192.168.1.51")).toBe(200);
});

it("ignores the forwarded address from any other machine, so it cannot be used to dodge the limit", async () => {
  const login = await setup();
  for (let i = 0; i < 5; i++) expect(await login("wrong", "192.168.1.60", `10.0.0.${i}`)).toBe(401);
  expect(await login("correct horse battery", "192.168.1.60", "10.0.0.99")).toBe(429);
});
