import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('../src/api', () => ({
  listAccounts: vi.fn(),
  removeAccount: vi.fn(),
  setAccountColor: vi.fn(),
  oauthStart: vi.fn(),
  listCalendars: vi.fn(),
  createCalendar: vi.fn(),
  renameCalendar: vi.fn(),
  setCalendarColor: vi.fn(),
  deleteCalendar: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  getBoard: vi.fn(),
  getMonth: vi.fn(),
}))

import * as api from '../src/api'
import { useBoardStore } from '../src/stores/board'
import { useAccountsStore } from '../src/stores/accounts'
import { useCalendarStore } from '../src/stores/calendar'

const m = vi.mocked(api)
const cal = (name: string, color = '#111111') => ({ name, color })

const card = (accountId: string, id: string, column: 'todo' | 'doing' | 'blocked' | 'done' = 'todo') => ({
  id,
  accountId,
  title: `t-${id}`,
  column,
  color: '#fff',
})

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
})

describe('board store', () => {
  it('load() replaces cards and keeps per-account failures in results', async () => {
    const s = useBoardStore()
    m.getBoard.mockResolvedValueOnce({ cards: [card('a', '1')], results: [{ accountId: 'a', ok: true }] })
    await s.load('Home')
    expect(s.calendar).toBe('Home')
    expect(s.cards.map((c) => c.id)).toEqual(['1'])
    m.getBoard.mockResolvedValueOnce({
      cards: [card('b', '2')],
      results: [{ accountId: 'a', ok: false, error: 'needs reconnect' }],
    })
    await s.load('Home')
    expect(s.cards.map((c) => c.id)).toEqual(['2'])
    expect(s.results).toEqual([{ accountId: 'a', ok: false, error: 'needs reconnect' }])
  })

  it('move() updates all copies immediately and rolls back when the API rejects', async () => {
    const s = useBoardStore()
    s.cards = [card('a', 'L1'), card('b', 'L1'), card('a', 'L2')]
    let reject!: (e: Error) => void
    m.updateTask.mockReturnValueOnce(new Promise((_, r) => (reject = r)))
    const p = s.move('L1', 'doing')
    expect(s.cards.map((c) => c.column)).toEqual(['doing', 'doing', 'todo'])
    reject(new Error('boom'))
    await expect(p).rejects.toThrow('boom')
    expect(s.cards.map((c) => c.column)).toEqual(['todo', 'todo', 'todo'])
    expect(m.updateTask).toHaveBeenCalledWith('L1', { column: 'doing' })
  })

  it('move() to done records the finish time at once, and rollback takes it away', async () => {
    m.getBoard.mockResolvedValueOnce({ cards: [card('a1', 'L1')], results: [] })
    const s = useBoardStore()
    await s.load('Home')
    let reject!: (e: Error) => void
    m.updateTask.mockReturnValueOnce(new Promise((_, r) => (reject = r)))
    const before = Date.now()
    const p = s.move('L1', 'done')
    expect(Date.parse(s.cards[0].completed!)).toBeGreaterThanOrEqual(before)
    reject(new Error('boom'))
    await expect(p).rejects.toThrow()
    expect(s.cards[0].completed).toBeUndefined()
  })

  it('move() keeps the move and stores results on success', async () => {
    const s = useBoardStore()
    s.cards = [card('a', 'L1')]
    m.updateTask.mockResolvedValueOnce({ results: [{ accountId: 'a', ok: true }] })
    await s.move('L1', 'done')
    expect(s.cards[0].column).toBe('done')
    expect(s.results).toEqual([{ accountId: 'a', ok: true }])
  })

  it('move() rolls back when every account failed, and keeps the failures', async () => {
    const s = useBoardStore()
    s.cards = [card('a', 'L1')]
    m.updateTask.mockResolvedValueOnce({ results: [{ accountId: 'a', ok: false, error: 'x' }] })
    await s.move('L1', 'done')
    expect(s.cards[0].column).toBe('todo')
    expect(s.results[0].ok).toBe(false)
  })

  it('move() keeps the move on partial success and exposes the failure', async () => {
    const s = useBoardStore()
    s.cards = [card('a', 'L1'), card('b', 'L1')]
    m.updateTask.mockResolvedValueOnce({
      results: [
        { accountId: 'a', ok: true },
        { accountId: 'b', ok: false, error: 'x' },
      ],
    })
    await s.move('L1', 'blocked')
    expect(s.cards.map((c) => c.column)).toEqual(['blocked', 'blocked'])
    expect(s.results.filter((r) => !r.ok)).toHaveLength(1)
  })

  it('create() posts to the current calendar, stores results and reloads the board', async () => {
    const s = useBoardStore()
    s.calendar = 'Home'
    m.createTask.mockResolvedValueOnce({ localId: 'n1', results: [{ accountId: 'a', ok: true }] })
    m.getBoard.mockResolvedValueOnce({ cards: [card('a', 'n1')], results: [{ accountId: 'a', ok: true }] })
    expect(await s.create({ title: 'x', column: 'todo', assignee: 'a' })).toEqual({ results: [{ accountId: 'a', ok: true }] })
    expect(m.createTask).toHaveBeenCalledWith({ calendar: 'Home', title: 'x', column: 'todo', assignee: 'a' })
    expect(s.cards.map((c) => c.id)).toEqual(['n1'])
  })
})

describe('accounts store', () => {
  it('load/remove/setColor', async () => {
    const s = useAccountsStore()
    m.listAccounts.mockResolvedValue([{ id: 'a', email: 'a@x', name: 'A', color: '#111' }])
    await s.load()
    expect(s.accounts).toHaveLength(1)
    m.setAccountColor.mockResolvedValueOnce(undefined)
    await s.setColor('a', '#222')
    expect(s.accounts[0].color).toBe('#222')
    m.removeAccount.mockResolvedValueOnce(undefined)
    await s.remove('a')
    expect(s.accounts).toEqual([])
  })

  it('setColor() leaves the color alone when the API rejects', async () => {
    const s = useAccountsStore()
    s.accounts = [{ id: 'a', email: 'a@x', name: 'A', color: '#111' }]
    m.setAccountColor.mockRejectedValueOnce(new Error('bad'))
    await expect(s.setColor('a', '#222')).rejects.toThrow('bad')
    expect(s.accounts[0].color).toBe('#111')
  })
})

describe('calendar store', () => {
  it('loadNames() fills names and picks a default selection', async () => {
    const s = useCalendarStore()
    m.listCalendars.mockResolvedValueOnce([cal('Home'), cal('Work')])
    await s.loadNames()
    expect(s.names).toEqual(['Home', 'Work'])
    expect(s.selected).toBe('Home')
  })

  it('loadMonth() fills days and results for the selected calendar', async () => {
    const s = useCalendarStore()
    s.selected = 'Home'
    m.getMonth.mockResolvedValueOnce({ days: { '2026-12-14': [card('a', '1')] }, results: [{ accountId: 'a', ok: true }] })
    await s.loadMonth(2026, 12)
    expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 12)
    expect(Object.keys(s.days)).toEqual(['2026-12-14'])
  })

  it('loadMonth() keeps the month asked for last when an earlier answer arrives late', async () => {
    const s = useCalendarStore()
    s.selected = 'Home'
    let answerApril!: (v: { days: Record<string, never[]>; results: [] }) => void
    m.getMonth.mockReturnValueOnce(new Promise((r) => (answerApril = r)))
    m.getMonth.mockResolvedValueOnce({ days: { '2026-05-02': [card('m', '1')] }, results: [] })
    const april = s.loadMonth(2026, 4)
    await s.loadMonth(2026, 5)
    answerApril({ days: { '2026-04-10': [] }, results: [] })
    await april
    expect(Object.keys(s.days)).toEqual(['2026-05-02'])
  })

  it('create() does not add to names until the server confirms; it reloads names instead', async () => {
    const s = useCalendarStore()
    s.calendars = [cal('Home')]
    // server created on no account: results only, nothing saved
    m.createCalendar.mockResolvedValueOnce({ name: 'Ghost', results: [{ accountId: 'a', ok: false, error: 'x' }] })
    m.listCalendars.mockResolvedValueOnce([cal('Home')])
    const results = await s.create('Ghost', '#111111')
    expect(s.names).toEqual(['Home'])
    expect(m.listCalendars).toHaveBeenCalledTimes(1)
    expect(results).toEqual([{ accountId: 'a', ok: false, error: 'x' }])
  })

  it('create() does not add the name optimistically while the request is pending', async () => {
    const s = useCalendarStore()
    s.calendars = [cal('Home')]
    let resolve!: (v: { name: string; results: [] }) => void
    m.createCalendar.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    m.listCalendars.mockResolvedValueOnce([cal('Home'), cal('New')])
    const p = s.create('New', '#111111')
    expect(s.names).toEqual(['Home'])
    resolve({ name: 'New', results: [] })
    await p
    expect(s.names).toEqual(['Home', 'New'])
  })
})

describe('calendar store: managing', () => {
  it('rename() keeps the renamed calendar selected', async () => {
    const s = useCalendarStore()
    s.calendars = [cal('Home'), cal('Work')]
    s.selected = 'Work'
    m.renameCalendar.mockResolvedValueOnce({ results: [{ accountId: 'a', ok: true }] })
    m.listCalendars.mockResolvedValueOnce([cal('Home'), cal('Office')])
    expect(await s.rename('Work', 'Office')).toEqual([{ accountId: 'a', ok: true }])
    expect(m.renameCalendar).toHaveBeenCalledWith('Work', 'Office')
    expect(s.selected).toBe('Office')
  })

  it('rename() leaves the selection alone when every account refused', async () => {
    const s = useCalendarStore()
    s.selected = 'Work'
    m.renameCalendar.mockResolvedValueOnce({ results: [{ accountId: 'a', ok: false }] })
    m.listCalendars.mockResolvedValueOnce([cal('Home'), cal('Work')])
    await s.rename('Work', 'Office')
    expect(s.selected).toBe('Work')
  })

  it('remove() selects another calendar when the selected one is gone', async () => {
    const s = useCalendarStore()
    s.selected = 'Work'
    m.deleteCalendar.mockResolvedValueOnce({ results: [] })
    m.listCalendars.mockResolvedValueOnce([cal('Home')])
    await s.remove('Work')
    expect(s.selected).toBe('Home')
  })

  it('setColor() changes the color only after the API accepted it', async () => {
    const s = useCalendarStore()
    s.calendars = [cal('Home')]
    s.selected = 'Home'
    m.setCalendarColor.mockRejectedValueOnce(new Error('x'))
    await expect(s.setColor('Home', '#222222')).rejects.toThrow()
    expect(s.selectedColor).toBe('#111111')
    m.setCalendarColor.mockResolvedValueOnce({ results: [] })
    await s.setColor('Home', '#222222')
    expect(s.selectedColor).toBe('#222222')
  })
})

describe('board store: stale load guard', () => {
  it('ignores a response whose calendar no longer matches the selection', async () => {
    const s = useBoardStore()
    let resolveHome!: (v: any) => void
    m.getBoard.mockReturnValueOnce(new Promise((r) => (resolveHome = r)))
    const home = s.load('Home')
    m.getBoard.mockResolvedValueOnce({ cards: [card('a', 'work')], results: [] })
    await s.load('Work')
    resolveHome({ cards: [card('a', 'home')], results: [{ accountId: 'a', ok: false, error: 'x' }] })
    await home
    expect(s.calendar).toBe('Work')
    expect(s.cards.map((c) => c.id)).toEqual(['work'])
    expect(s.results).toEqual([])
  })
})
