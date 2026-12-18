import { describe, it, expect } from "vitest";
import { isRepeat, nextDue, onSeries, REPEATS } from "../src/tasks/repeat.js";

describe("nextDue", () => {
  it("adds a week, also across a year end", () => {
    expect(nextDue("2026-12-18", "2026-12-18", "week")).toBe("2026-12-25");
    expect(nextDue("2026-12-28", "2026-12-28", "week")).toBe("2027-01-04");
  });

  it("uses the last day of a shorter month, then returns to the original day", () => {
    expect(nextDue("2026-01-31", "2026-01-31", "month")).toBe("2026-02-28");
    expect(nextDue("2026-01-31", "2026-02-28", "month")).toBe("2026-03-31");
    expect(nextDue("2028-01-31", "2028-01-31", "month")).toBe("2028-02-29");
    expect(nextDue("2026-12-31", "2026-12-31", "month")).toBe("2027-01-31");
  });

  it("keeps Feb 29 for leap years only", () => {
    expect(nextDue("2028-02-29", "2028-02-29", "year")).toBe("2029-02-28");
    expect(nextDue("2028-02-29", "2031-02-28", "year")).toBe("2032-02-29");
  });

  it("counts from the task's due date, not from when it was finished", () => {
    expect(nextDue("2026-01-05", "2026-01-05", "month")).toBe("2026-02-05");
  });

  it("finds the next date of the series after a due date moved by hand", () => {
    expect(nextDue("2026-01-05", "2026-03-20", "month")).toBe("2026-04-05");
  });
});

describe("onSeries", () => {
  it("knows the dates of a series, month ends included", () => {
    expect(onSeries("2026-01-31", "2026-01-31", "month")).toBe(true);
    expect(onSeries("2026-01-31", "2026-02-28", "month")).toBe(true);
    expect(onSeries("2026-01-31", "2026-03-31", "month")).toBe(true);
    expect(onSeries("2026-01-31", "2026-03-28", "month")).toBe(false);
    expect(onSeries("2026-12-18", "2027-01-01", "week")).toBe(true);
    expect(onSeries("2026-12-18", "2026-12-17", "week")).toBe(false);
  });
});

describe("isRepeat", () => {
  it("accepts exactly week, month and year", () => {
    expect(REPEATS).toEqual(["week", "month", "year"]);
    expect(isRepeat("month")).toBe(true);
    expect(isRepeat("day")).toBe(false);
    expect(isRepeat(undefined)).toBe(false);
  });
});
