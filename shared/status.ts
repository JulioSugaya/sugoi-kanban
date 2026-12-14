export type ColumnId = "todo" | "doing" | "blocked" | "done";

export const COLUMNS: readonly ColumnId[] = ["todo", "doing", "blocked", "done"];

export function toGoogleStatus(column: ColumnId): "needsAction" | "completed" {
  return column === "done" ? "completed" : "needsAction";
}
