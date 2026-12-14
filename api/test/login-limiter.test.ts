import { describe, it, expect } from "vitest";
import { createLoginLimiter } from "../src/auth/rateLimit.js";

describe("login limiter", () => {
  it("blocks after 5 failures within 15 minutes", () => {
    let t = 0;
    const l = createLoginLimiter({ now: () => t });
    for (let i = 0; i < 5; i++) {
      expect(l.isBlocked("alice|1.1.1.1")).toBe(false);
      l.recordFailure("alice|1.1.1.1");
    }
    expect(l.isBlocked("alice|1.1.1.1")).toBe(true);
    expect(l.isBlocked("alice|2.2.2.2")).toBe(false);
    expect(l.isBlocked("bob|1.1.1.1")).toBe(false);
  });

  it("unblocks when the window has passed", () => {
    let t = 0;
    const l = createLoginLimiter({ now: () => t });
    for (let i = 0; i < 5; i++) l.recordFailure("k");
    t = 15 * 60 * 1000 - 1;
    expect(l.isBlocked("k")).toBe(true);
    t = 15 * 60 * 1000 + 1;
    expect(l.isBlocked("k")).toBe(false);
  });

  it("only counts failures inside the sliding window", () => {
    let t = 0;
    const l = createLoginLimiter({ now: () => t });
    for (let i = 0; i < 4; i++) l.recordFailure("k");
    t = 16 * 60 * 1000;
    l.recordFailure("k");
    expect(l.isBlocked("k")).toBe(false);
  });

  it("reset clears a key", () => {
    const l = createLoginLimiter({ now: () => 0 });
    for (let i = 0; i < 5; i++) l.recordFailure("k");
    l.reset("k");
    expect(l.isBlocked("k")).toBe(false);
  });

  it("bounds memory", () => {
    const l = createLoginLimiter({ now: () => 0, maxKeys: 100 });
    for (let i = 0; i < 1000; i++) l.recordFailure(`k${i}`);
    expect(l.size()).toBeLessThanOrEqual(100);
  });
});
