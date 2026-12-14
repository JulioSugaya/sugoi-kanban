import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { seal, open } from "../src/crypto.js";

const key = randomBytes(32).toString("base64");

describe("crypto", () => {
  it("round-trips", () => expect(open(seal("refresh-token", key), key)).toBe("refresh-token"));

  it("uses a fresh IV each call", () =>
    expect(seal("x", key).iv).not.toBe(seal("x", key).iv));

  it("rejects tampered ciphertext", () => {
    const s = seal("refresh-token", key);
    const bad = { ...s, ciphertext: Buffer.from("zzzz").toString("base64") };
    expect(() => open(bad, key)).toThrow();
  });

  it("rejects a tampered auth tag", () => {
    const s = seal("refresh-token", key);
    const tag = Buffer.from(s.tag, "base64");
    tag[0] ^= 0xff;
    expect(() => open({ ...s, tag: tag.toString("base64") }, key)).toThrow();
  });

  it("rejects a different key", () => {
    const s = seal("refresh-token", key);
    const other = randomBytes(32).toString("base64");
    expect(() => open(s, other)).toThrow();
  });

  it("throws when the key is not 32 bytes after base64 decoding", () => {
    const short = randomBytes(16).toString("base64");
    expect(() => seal("x", short)).toThrow();
    expect(() => open(seal("x", key), short)).toThrow();
  });
});
