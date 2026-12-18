import { describe, expect, it } from 'vitest'
import type { BoardCard } from '../src/api'
import { onBoard } from '../src/boardFilter'

const now = new Date(2026, 11, 18, 23, 30) // Dec 18, 2026, 23:30 on this device
const card = (over: Partial<BoardCard>): BoardCard => ({ id: 'x', accountId: 'a1', title: 't', column: 'todo', color: '#fff', ...over })
const iso = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString()

describe('onBoard', () => {
  it('shows undone tasks due today or earlier, and those without a due date', () => {
    expect(onBoard(card({ due: '2026-12-18T00:00:00.000Z' }), now)).toBe(true)
    expect(onBoard(card({ due: '2026-12-01T00:00:00.000Z' }), now)).toBe(true)
    expect(onBoard(card({ due: '2026-12-19T00:00:00.000Z' }), now)).toBe(false)
    expect(onBoard(card({}), now)).toBe(true)
  })

  it('applies the same rule to Doing and Blocked', () => {
    for (const column of ['doing', 'blocked'] as const) {
      expect(onBoard(card({ column, due: '2026-12-10T00:00:00.000Z' }), now)).toBe(true)
      expect(onBoard(card({ column, due: '2027-01-02T00:00:00.000Z' }), now)).toBe(false)
    }
  })

  it('shows done tasks finished in this month on this device', () => {
    expect(onBoard(card({ column: 'done', completed: iso(2026, 11, 1, 0, 5) }), now)).toBe(true)
    expect(onBoard(card({ column: 'done', completed: iso(2026, 10, 30, 23, 0) }), now)).toBe(false)
    expect(onBoard(card({ column: 'done', completed: iso(2025, 11, 10, 12, 0) }), now)).toBe(false)
  })

  it('uses the due date for a done task without a finish date, and hides it without either', () => {
    expect(onBoard(card({ column: 'done', due: '2026-12-03T00:00:00.000Z' }), now)).toBe(true)
    expect(onBoard(card({ column: 'done', due: '2026-11-30T00:00:00.000Z' }), now)).toBe(false)
    expect(onBoard(card({ column: 'done' }), now)).toBe(false)
  })
})
