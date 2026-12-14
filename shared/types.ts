import type { ColumnId } from "./status";

export type { ColumnId };

export interface AccountSummary {
  id: string;
  email: string;
  color: string;
}

export interface BoardCard {
  id: string;
  accountId: string;
  title: string;
  due?: string;
  column: ColumnId;
  color: string;
}

export interface AccountResult {
  accountId: string;
  ok: boolean;
  error?: string;
}
