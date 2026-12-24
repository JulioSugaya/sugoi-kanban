import type { ColumnId } from "./status";

export type { ColumnId };

export interface AccountSummary {
  id: string;
  email: string;
  /** Name from the Google profile, or the part of the email before the @ while nameMissing is set. */
  name: string;
  /** True for an account linked before names were stored; reconnecting it fetches the name. */
  nameMissing?: boolean;
  color: string;
  /** True when Google rejected the stored refresh token; the account must be re-authorized. */
  needsReconnect?: boolean;
}

export interface CalendarSummary {
  /** Unique per user, ignoring case. */
  name: string;
  color: string;
}

export interface BoardCard {
  /**
   * Not unique on its own: UI keys must be accountId + id. A task normally lives in
   * one account, its assignee's, but one created before assignees existed, or whose
   * move was only half done, has a copy per account, all sharing the local id.
   * Unmapped tasks carry the Google task id instead of a local id.
   */
  id: string;
  /** The account the task lives in, i.e. its assignee. */
  accountId: string;
  title: string;
  description?: string;
  due?: string;
  column: ColumnId;
  color: string;
  /** True when the card has a local task id (mapped task) and can be edited or moved; absent for untracked Google tasks. */
  tracked?: boolean;
  /** How often the task comes back; absent when it does not repeat. */
  repeat?: "day" | "week" | "month" | "year";
  /** Each step of the series, in units of `repeat`; present only above 1. */
  repeatEvery?: number;
  /** When Google says the task was finished (RFC 3339); only for completed tasks. */
  completed?: string;
}

export interface AccountResult {
  accountId: string;
  ok: boolean;
  error?: string;
}
