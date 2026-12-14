import { describe, it, expect, vi, afterEach } from "vitest";
import { google } from "googleapis";
import { createGoogleClients, InvalidGrantError, withGoogle } from "../src/google/client.js";

const oauth = { clientId: "id", clientSecret: "secret" };

afterEach(() => vi.restoreAllMocks());

describe("createGoogleClients", () => {
  it("sets the refresh token on the OAuth2 client", () => {
    const spy = vi.spyOn(google.auth.OAuth2.prototype, "setCredentials");
    const clients = createGoogleClients("rt-1", oauth);
    expect(spy).toHaveBeenCalledWith({ refresh_token: "rt-1" });
    expect(clients.tasks).toBeDefined();
    expect(clients.calendar).toBeDefined();
  });
});

describe("withGoogle", () => {
  const clients = createGoogleClients("rt", oauth);

  it("returns the callback result", async () => {
    await expect(withGoogle(clients, async () => 42)).resolves.toBe(42);
  });

  it("maps invalid_grant (message) to InvalidGrantError", async () => {
    await expect(
      withGoogle(clients, async () => {
        throw new Error("invalid_grant");
      }),
    ).rejects.toBeInstanceOf(InvalidGrantError);
  });

  it("maps invalid_grant (response body) to InvalidGrantError", async () => {
    const err = Object.assign(new Error("Request failed"), {
      response: { data: { error: "invalid_grant" } },
    });
    await expect(
      withGoogle(clients, async () => {
        throw err;
      }),
    ).rejects.toBeInstanceOf(InvalidGrantError);
  });

  it("surfaces a rejected token refresh as InvalidGrantError", async () => {
    vi.spyOn(google.auth.OAuth2.prototype, "getAccessToken").mockRejectedValue(new Error("invalid_grant"));
    const c = createGoogleClients("rt", oauth);
    await expect(
      withGoogle(c, async () => {
        await new google.auth.OAuth2().getAccessToken();
      }),
    ).rejects.toBeInstanceOf(InvalidGrantError);
  });

  it("rethrows other errors unchanged", async () => {
    const e = new Error("boom");
    await expect(
      withGoogle(clients, async () => {
        throw e;
      }),
    ).rejects.toBe(e);
  });
});
