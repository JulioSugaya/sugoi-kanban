import type { BoardCard } from './api'

const pad = (n: number) => String(n).padStart(2, '0')
/** YYYY-MM-DD of a moment, in this device's time zone. */
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/**
 * Whether a card belongs on the board at `now`: unfinished tasks due today or earlier (or without a due date), and
 * tasks finished this month. Due dates are read as text, since Google sends them as midnight UTC. Everything else is
 * still in the calendar.
 */
export function onBoard(card: BoardCard, now: Date): boolean {
  const today = localDay(now)
  if (card.column !== 'done') return !card.due || card.due.slice(0, 10) <= today
  const finished = card.completed ? localDay(new Date(card.completed)) : card.due?.slice(0, 10)
  return finished?.slice(0, 7) === today.slice(0, 7)
}
