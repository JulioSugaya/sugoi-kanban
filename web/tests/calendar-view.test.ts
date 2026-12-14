import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('../src/api', () => ({
  listAccounts: vi.fn(),
  listCalendars: vi.fn(),
  createCalendar: vi.fn(),
  getMonth: vi.fn(),
}))

import * as api from '../src/api'
import CalendarView from '../src/views/CalendarView.vue'

const m = vi.mocked(api)
const card = (id: string, accountId: string, color: string, title = `Task ${id}`) => ({
  id, accountId, title, due: '2026-04-10', column: 'todo', color,
})

async function mountView(opts: { names?: string[]; days?: Record<string, any[]>; results?: any[] } = {}) {
  m.listAccounts.mockResolvedValue([
    { id: 'a1', email: 'ann@x.com', color: '#ff0000' },
    { id: 'a2', email: 'bob@x.com', color: '#00ff00' },
  ])
  m.listCalendars.mockResolvedValue(opts.names ?? ['Home', 'Work'])
  m.getMonth.mockResolvedValue({ days: opts.days ?? {}, results: opts.results ?? [] })
  const w = mount(CalendarView)
  await flushPromises()
  return w
}

const colorOf = (css: string) => {
  const d = document.createElement('div')
  d.style.backgroundColor = css
  return d.style.backgroundColor
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 3, 15)) // April 2026 starts on a Wednesday
  setActivePinia(createPinia())
})
afterEach(() => vi.useRealTimers())

describe('CalendarView', () => {
  it('lists exactly the store names in the dropdown', async () => {
    const w = await mountView({ names: ['Home', 'Work'] })
    expect(w.findAll('[data-testid="calendar-select"] option').map((o) => o.text())).toEqual(['Home', 'Work'])
    expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 4)
  })

  it('with no names shows the prompt, no grid, and a create form', async () => {
    const w = await mountView({ names: [] })
    expect(w.text()).toContain('Create a calendar first')
    expect(w.get('[data-testid="empty-note"]').text()).toMatch(/form (on this screen|below)/i)
    expect(w.find('input[data-testid="new-calendar"]').exists()).toBe(true)
    expect(w.find('[data-testid="month-grid"]').exists()).toBe(false)
    m.createCalendar.mockResolvedValue({ name: 'Home', results: [] })
    m.listCalendars.mockResolvedValue(['Home'])
    await w.find('[data-testid="new-calendar"]').setValue('Home')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(m.createCalendar).toHaveBeenCalledWith('Home')
    expect(w.find('[data-testid="month-grid"]').exists()).toBe(true)
  })

  it('shows month and year and navigates with loadMonth', async () => {
    const w = await mountView()
    expect(w.find('[data-testid="month-title"]').text()).toBe('April 2026')
    await w.find('[data-testid="next-month"]').trigger('click')
    await flushPromises()
    expect(m.getMonth).toHaveBeenLastCalledWith('Home', 2026, 5)
    expect(w.find('[data-testid="month-title"]').text()).toBe('May 2026')
    await w.find('[data-testid="prev-month"]').trigger('click')
    await w.find('[data-testid="prev-month"]').trigger('click')
    await flushPromises()
    expect(m.getMonth).toHaveBeenLastCalledWith('Home', 2026, 3)
  })

  it('wraps across year boundaries', async () => {
    vi.setSystemTime(new Date(2026, 11, 5))
    const w = await mountView()
    await w.find('[data-testid="next-month"]').trigger('click')
    await flushPromises()
    expect(m.getMonth).toHaveBeenLastCalledWith('Home', 2027, 1)
    expect(w.find('[data-testid="month-title"]').text()).toBe('January 2027')
  })

  it('shows two chips with different colors for cards of two accounts', async () => {
    const w = await mountView({ days: { '2026-04-10': [card('1', 'a1', '#ff0000'), card('2', 'a2', '#00ff00')] } })
    const chips = w.find('[data-testid="day-2026-04-10"]').findAll('[data-testid="chip"]')
    expect(chips).toHaveLength(2)
    const colors = chips.map((c) => (c.element as HTMLElement).style.backgroundColor)
    expect(colors[0]).toBe(colorOf('#ff0000'))
    expect(colors[1]).toBe(colorOf('#00ff00'))
    expect(colors[0]).not.toBe(colors[1])
    expect(chips[0].text()).toContain('Task 1')
  })

  it('caps at three chips and shows +N more', async () => {
    const five = [1, 2, 3, 4, 5].map((i) => card(String(i), 'a1', '#ff0000'))
    const w = await mountView({ days: { '2026-04-10': five } })
    const cell = w.find('[data-testid="day-2026-04-10"]')
    expect(cell.findAll('[data-testid="chip"]')).toHaveLength(3)
    expect(cell.text()).toContain('+2 more')
  })

  it('does not show +N more at exactly three cards', async () => {
    const three = [1, 2, 3].map((i) => card(String(i), 'a1', '#ff0000'))
    const w = await mountView({ days: { '2026-04-10': three } })
    expect(w.find('[data-testid="day-2026-04-10"]').text()).not.toContain('more')
  })

  it('is Monday-first: April 2026 (Wednesday start) has two blank leading cells', async () => {
    const w = await mountView()
    const cells = w.findAll('[data-testid="month-grid"] [data-testid="cell"]')
    expect(w.findAll('[data-testid="weekday"]').map((x) => x.text())[0]).toBe('Mon')
    expect(cells[0].classes()).toContain('blank')
    expect(cells[1].classes()).toContain('blank')
    expect(cells[2].classes()).not.toContain('blank')
    expect(cells[2].text()).toContain('1')
    expect(cells.length % 7).toBe(0)
    expect(cells.filter((c) => !c.classes().includes('blank'))).toHaveLength(30)
  })

  it('shows account warning with the email and no raw server text', async () => {
    const w = await mountView({
      results: [{ accountId: 'a1', ok: false, error: 'invalid_grant: SECRET RAW' }, { accountId: 'a2', ok: true }],
    })
    expect(w.text()).toContain('Account ann@x.com could not be read.')
    expect(w.text()).not.toContain('SECRET RAW')
    expect(w.text()).not.toContain('bob@x.com could not')
  })
})
