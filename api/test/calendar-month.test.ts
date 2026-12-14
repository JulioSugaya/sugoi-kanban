import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import type { BoardCard } from "../src/tasks/board.js";

const listBoard = vi.fn();
vi.mock("../src/tasks/board.js", () => ({ listBoard: (...a: unknown[]) => listBoard(...a) }));

import { listMonth } from "../src/calendar/month.js";
import { registerMonthRoutes } from "../src/calendar/routes.js";

const card = (id: string, due?: string): BoardCard => ({
  id, accountId: "a1", title: id, ...(due ? { due } : {}), column: "todo", color: "#111",
});
const results = [{ accountId: "a1", ok: true }, { accountId: "a2", ok: false, error: "needs reconnect" }];
const deps = {} as never;

beforeEach(() => {
  listBoard.mockReset();
  listBoard.mockResolvedValue({
    cards: [
      card("c1", "2026-12-03T00:00:00.000Z"),
      card("c2", "2027-01-02T00:00:00.000Z"),
      card("c3"),
      card("c4", "2026-12-31T00:00:00.000Z"),
      card("c5", "2026-11-30T23:59:59.000Z"),
      card("c6", "2026-12-03"),
    ],
    results,
  });
});

describe("listMonth", () => {
  it("groups by due date part for the requested month only", async () => {
    const r = await listMonth("u1", "Family", 2026, 12, deps);
    expect(Object.keys(r.days).sort()).toEqual(["2026-12-03", "2026-12-31"]);
    expect(r.days["2026-12-03"].map((c) => c.id)).toEqual(["c1", "c6"]);
    expect(r.days["2026-12-31"].map((c) => c.id)).toEqual(["c4"]);
    expect(listBoard).toHaveBeenCalledWith("u1", "Family", deps);
  });
  it("excludes next-month, previous-month and due-less cards", async () => {
    const r = await listMonth("u1", "Family", 2026, 12, deps);
    const ids = Object.values(r.days).flat().map((c) => c.id);
    expect(ids).not.toContain("c2");
    expect(ids).not.toContain("c3");
    expect(ids).not.toContain("c5");
  });
  it("passes results through unchanged", async () => {
    const r = await listMonth("u1", "Family", 2026, 12, deps);
    expect(r.results).toBe(results);
  });
  it("handles january", async () => {
    const r = await listMonth("u1", "Family", 2027, 1, deps);
    expect(Object.keys(r.days)).toEqual(["2027-01-02"]);
  });
});

describe("GET /api/calendar/month", () => {
  const build = (uid: string | undefined) => {
    const app = Fastify();
    registerMonthRoutes(app, { getUserId: () => uid } as never);
    return app;
  };
  it("401 without user", async () => {
    const res = await build(undefined).inject("/api/calendar/month?calendar=Family&year=2026&month=12");
    expect(res.statusCode).toBe(401);
  });
  it.each([
    "year=2026&month=12",
    "calendar=%20%20&year=2026&month=12",
    "calendar=Family&month=12",
    "calendar=Family&year=abc&month=12",
    "calendar=Family&year=20266&month=12",
    "calendar=Family&year=2026",
    "calendar=Family&year=2026&month=0",
    "calendar=Family&year=2026&month=13",
    "calendar=Family&year=2026&month=1.5",
    "calendar=Family&year=2026&month=x",
  ])("400 for %s", async (q) => {
    const res = await build("u1").inject(`/api/calendar/month?${q}`);
    expect(res.statusCode).toBe(400);
    expect(listBoard).not.toHaveBeenCalled();
  });
  it("200 returns days and results", async () => {
    const res = await build("u1").inject("/api/calendar/month?calendar=Family&year=2026&month=12");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body.days).sort()).toEqual(["2026-12-03", "2026-12-31"]);
    expect(body.results).toEqual(results);
    expect(listBoard.mock.calls[0][0]).toBe("u1");
  });
});
