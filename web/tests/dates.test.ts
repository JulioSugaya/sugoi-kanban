import { describe, expect, it } from 'vitest'
import { formatDue } from '../src/dates'

const today = new Date(2026, 11, 15)

describe('formatDue', () => {
  it('shows month and day for a date this year, from either form the API returns', () => {
    expect(formatDue('2026-12-20', today)).toBe('Dec 20')
    expect(formatDue('2026-12-20T00:00:00.000Z', today)).toBe('Dec 20')
    expect(formatDue('2026-01-05', today)).toBe('Jan 5')
  })

  it('adds the year when it is not this year', () => {
    expect(formatDue('2027-01-05', today)).toBe('Jan 5, 2027')
  })

  it('returns anything else unchanged', () => {
    expect(formatDue('garbage', today)).toBe('garbage')
    expect(formatDue('2026-13-01', today)).toBe('2026-13-01')
  })
})
