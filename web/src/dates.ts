const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * "Dec 20", or "Jan 5, 2027" outside the current year. Reads the date from the text itself: Google sends due
 * dates as midnight UTC, which a Date would show as the previous day anywhere west of UTC.
 */
export function formatDue(due: string, today: Date = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(due)
  const month = m && MONTHS[Number(m[2]) - 1]
  if (!m || !month) return due
  const day = `${month} ${Number(m[3])}`
  return Number(m[1]) === today.getFullYear() ? day : `${day}, ${m[1]}`
}
