import { describe, it, expect } from "vitest";
import { isRepeat, isRepeatEvery, localToday, nextDue, onSeries, REPEATS } from "../src/tasks/repeat.js";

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

  it("adds a day, across a month and a year end", () => {
    expect(nextDue("2026-12-30", "2026-12-31", "day")).toBe("2027-01-01");
    expect(nextDue("2026-02-27", "2026-02-28", "day")).toBe("2026-03-01");
  });

  it("finds the next day of a series started 40 years ago", () => {
    expect(nextDue("1986-01-01", "2026-12-24", "day")).toBe("2026-12-25");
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

describe("onSeries of a daily series", () => {
  it("knows every day from the start of a daily series", () => {
    expect(onSeries("2026-12-18", "2026-12-18", "day")).toBe(true);
    expect(onSeries("2026-12-18", "2030-05-01", "day")).toBe(true);
    expect(onSeries("2026-12-18", "2026-12-17", "day")).toBe(false);
  });
});

describe("every N", () => {
  it("steps N units", () => {
    expect(nextDue("2026-12-18", "2026-12-18", "week", 2)).toBe("2027-01-01");
    expect(nextDue("2026-01-31", "2026-01-31", "month", 2)).toBe("2026-03-31");
    expect(nextDue("2026-01-31", "2026-03-31", "month", 2)).toBe("2026-05-31");
    expect(nextDue("2028-02-29", "2028-02-29", "year", 2)).toBe("2030-02-28");
    expect(nextDue("2026-12-18", "2026-12-19", "day", 3)).toBe("2026-12-21");
  });

  it("knows the dates of a series every N", () => {
    expect(onSeries("2026-12-18", "2026-12-24", "day", 3)).toBe(true);
    expect(onSeries("2026-12-18", "2026-12-23", "day", 3)).toBe(false);
    expect(onSeries("2026-12-18", "2027-01-01", "week", 2)).toBe(true);
    expect(onSeries("2026-12-18", "2026-12-25", "week", 2)).toBe(false);
  });

  it("isRepeatEvery accepts whole numbers from 1 to 99", () => {
    expect(isRepeatEvery(1)).toBe(true);
    expect(isRepeatEvery(99)).toBe(true);
    for (const v of [0, 100, 2.5, "2", undefined]) expect(isRepeatEvery(v)).toBe(false);
  });
});

describe("localToday", () => {
  it("gives the local date", () => {
    expect(localToday(new Date(2026, 11, 24, 23, 30))).toBe("2026-12-24");
    expect(localToday(new Date(2026, 0, 5, 0, 10))).toBe("2026-01-05");
  });
});

describe("isRepeat", () => {
  it("accepts exactly day, week, month and year", () => {
    expect(REPEATS).toEqual(["day", "week", "month", "year"]);
    expect(isRepeat("month")).toBe(true);
    expect(isRepeat("day")).toBe(true);
    expect(isRepeat("hour")).toBe(false);
    expect(isRepeat(undefined)).toBe(false);
  });
});
