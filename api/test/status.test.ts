import { describe, it, expect } from "vitest";
import { toGoogleStatus, COLUMNS } from "../../shared/status";
describe("status", () => {
  it("maps done to completed", () => expect(toGoogleStatus("done")).toBe("completed"));
  it("maps other columns to needsAction", () => {
    expect(toGoogleStatus("todo")).toBe("needsAction");
    expect(toGoogleStatus("doing")).toBe("needsAction");
    expect(toGoogleStatus("blocked")).toBe("needsAction");
  });
  it("orders columns", () => expect(COLUMNS).toEqual(["todo", "doing", "blocked", "done"]));
});
