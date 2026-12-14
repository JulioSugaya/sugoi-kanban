import type { ColumnId } from "./status";

export type { ColumnId };

export interface AccountSummary {
  id: string;
  email: string;
  color: string;
  /** True when Google rejected the stored refresh token; the account must be re-authorized. */
  needsReconnect?: boolean;
}

export interface BoardCard {
  /**
   * Not unique on its own: UI keys must be accountId + id. A mapped task yields
   * one copy per account, all sharing the local id; the per-account copies are
   * intentional (each takes its own account's color). Unmapped tasks carry the
   * Google task id instead of a local id.
   */
  id: string;
  accountId: string;
  title: string;
  due?: string;
  column: ColumnId;
  color: string;
  /** True when the card has a local task id (mapped task) and can be edited or moved; absent for untracked Google tasks. */
  tracked?: boolean;
}

export interface AccountResult {
  accountId: string;
  ok: boolean;
  error?: string;
}
