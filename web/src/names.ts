import type { AccountSummary } from '../../shared/types'

/** Account id -> name to show. Accounts sharing a name also get their email, as nothing else tells them apart. */
export function displayNames(accounts: AccountSummary[]): Record<string, string> {
  return Object.fromEntries(
    accounts.map((a) => {
      const shared = accounts.some((b) => b.id !== a.id && b.name === a.name)
      return [a.id, shared ? `${a.name} (${a.email})` : a.name]
    }),
  )
}
