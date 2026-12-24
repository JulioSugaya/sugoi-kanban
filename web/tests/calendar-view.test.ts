import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('../src/api', () => ({
  listAccounts: vi.fn(),
  listCalendars: vi.fn(),
  getMonth: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  createTask: vi.fn(),
}))

import * as api from '../src/api'
import CalendarView from '../src/views/CalendarView.vue'

const m = vi.mocked(api)
const card = (id: string, accountId: string, color: string, title = `Task ${id}`) => ({
  id, accountId, title, due: '2026-04-10', column: 'todo', color,
})

async function mountView(opts: { names?: string[]; days?: Record<string, any[]>; results?: any[] } = {}) {
  m.listAccounts.mockResolvedValue([
    { id: 'a1', email: 'ann@x.com', name: 'Ann Lee', color: '#ff0000' },
    { id: 'a2', email: 'bob@x.com', name: 'Bob Ray', color: '#00ff00' },
  ])
  m.listCalendars.mockResolvedValue((opts.names ?? ['Home', 'Work']).map((name) => ({ name, color: '#123456' })))
  m.getMonth.mockResolvedValue({ days: opts.days ?? {}, results: opts.results ?? [] })
  const w = mount(CalendarView, { global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } })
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

  it('with no calendars shows no grid and links to the screen that creates them', async () => {
    const w = await mountView({ names: [] })
    expect(w.get('a[href="/calendars"]').text()).toContain('Create a calendar first')
    expect(w.find('form').exists()).toBe(false)
    expect(w.find('[data-testid="month-grid"]').exists()).toBe(false)
  })

  it('has no create form and shows the calendar color on the dot and the weekday header', async () => {
    const w = await mountView()
    expect(w.find('form').exists()).toBe(false)
    for (const el of [w.get('[data-testid="calendar-dot"]'), w.get('[data-testid="weekday"]')]) {
      expect((el.element as HTMLElement).style.backgroundColor).toBe(colorOf('#123456'))
    }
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

  it('starts the chip of a repeating task with ↻', async () => {
    const w = await mountView({ days: { '2026-04-10': [{ ...card('1', 'a1', '#ff0000'), repeat: 'month' }, card('2', 'a1', '#ff0000')] } })
    expect(w.findAll('[data-testid="chip"]').map((c) => c.text())).toEqual(['↻ Task 1', 'Task 2'])
  })

  it('draws a done chip in a pale version of its account color, with normal text', async () => {
    const done = { ...card('1', 'a1', '#ff0000'), column: 'done' }
    const w = await mountView({ days: { '2026-04-10': [done, card('2', 'a1', '#ff0000')] } })
    const [pale, full] = w.findAll('[data-testid="chip"]').map((c) => c.element as HTMLElement)
    expect(pale.style.getPropertyValue('--chip-color')).toBe('#ff0000')
    expect(pale.style.backgroundColor).toBe('')
    expect(pale.style.color).toBe('')
    expect(full.style.backgroundColor).toBe(colorOf('#ff0000'))
  })

  it('highlights today, and only today', async () => {
    const w = await mountView()
    const today = w.findAll('[data-testid="cell"]').filter((c) => c.classes('today'))
    expect(today).toHaveLength(1)
    expect(today[0].find('[data-testid="day-2026-04-15"]').exists()).toBe(true)
    expect(today[0].attributes('aria-current')).toBe('date')
    await w.get('[data-testid="next-month"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="cell"]').filter((c) => c.classes('today'))).toHaveLength(0)
  })

  it('marks only finished tasks as done', async () => {
    const done = { ...card('1', 'a1', '#ff0000'), column: 'done' }
    const w = await mountView({ days: { '2026-04-10': [done, card('2', 'a1', '#ff0000')] } })
    expect(w.findAll('[data-testid="chip"]').map((c) => c.classes('done'))).toEqual([true, false])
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

  describe('editing', () => {
    const tracked = (id: string, title = `Task ${id}`) => ({ ...card(id, 'a1', '#ff0000', title), tracked: true })
    const chip = (w: Awaited<ReturnType<typeof mountView>>, title: string) =>
      w.findAll('[data-testid="chip"]').find((c) => c.text().includes(title))!

    it('opens the edit panel from a chip, but not for a task created in Google', async () => {
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent'), card('2', 'a1', '#ff0000', 'From Google')] } })
      expect(chip(w, 'Rent').element.tagName).toBe('BUTTON')
      expect(chip(w, 'From Google').element.tagName).not.toBe('BUTTON')
      await chip(w, 'From Google').trigger('click')
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
      await chip(w, 'Rent').trigger('click')
      expect((w.get('[data-testid="edit-title"]').element as HTMLInputElement).value).toBe('Rent')
      expect((w.get('[data-testid="edit-due"]').element as HTMLInputElement).value).toBe('2026-04-10')
    })

    it('saves, reloads the month shown and closes', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent')] } })
      await chip(w, 'Rent').trigger('click')
      await w.get('[data-testid="edit-due"]').setValue('2026-05-02')
      m.getMonth.mockClear()
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(m.updateTask).toHaveBeenCalledWith('1', expect.objectContaining({ title: 'Rent', due: '2026-05-02' }))
      expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 4)
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
    })

    it('stays open with the account failure when every account rejected the save', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: false, error: 'boom' }] })
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent')] } })
      await chip(w, 'Rent').trigger('click')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.get('dialog').text()).toContain('Account ann@x.com could not be updated.')
    })

    it('names in the footer the account a save partly failed on, after the reload', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a2', ok: true }, { accountId: 'a1', ok: false, error: 'boom' }] })
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent')] } })
      await chip(w, 'Rent').trigger('click')
      await w.get('[data-testid="edit-assignee"]').setValue('a2')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
      expect(w.get('footer').text()).toContain('Account ann@x.com could not be updated.')
      expect(w.get('footer').text()).not.toContain('boom')
    })

    it('deletes after confirmation and reloads the month', async () => {
      m.deleteTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent')] } })
      await chip(w, 'Rent').trigger('click')
      m.getMonth.mockClear()
      await w.get('[data-testid="edit-delete"]').trigger('click')
      await flushPromises()
      expect(m.deleteTask).toHaveBeenCalledWith('1')
      expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 4)
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
    })

    it('lists every task of a busy day under "+N more" and opens the one chosen', async () => {
      const five = [1, 2, 3, 4, 5].map((i) => tracked(String(i)))
      five[4] = { ...card('5', 'a1', '#ff0000'), tracked: undefined } as never
      const w = await mountView({ days: { '2026-04-10': five } })
      await w.get('[data-testid="more"]').trigger('click')
      const items = w.get('[data-testid="day-list"]').findAll('[data-testid="day-task"]')
      expect(items.map((i) => i.text())).toEqual(['Task 1', 'Task 2', 'Task 3', 'Task 4', 'Task 5'])
      expect((items[4].element as HTMLButtonElement).disabled).toBe(true)
      await items[3].trigger('click')
      expect(w.find('[data-testid="day-list"]').exists()).toBe(false)
      expect((w.get('[data-testid="edit-title"]').element as HTMLInputElement).value).toBe('Task 4')
    })

    it('reloads the month now shown after moving months with the panel open', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView({ days: { '2026-04-10': [tracked('1', 'Rent')] } })
      await chip(w, 'Rent').trigger('click')
      await w.get('[data-testid="next-month"]').trigger('click')
      await flushPromises()
      m.getMonth.mockClear()
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 5)
    })
  })

  describe('adding', () => {
    const tracked = (id: string, title = `Task ${id}`) => ({ ...card(id, 'a1', '#ff0000', title), tracked: true })
    const form = (w: Awaited<ReturnType<typeof mountView>>) => w.find('input[data-testid="new-title"]')
    const dueOf = (w: Awaited<ReturnType<typeof mountView>>) => (w.get('input[data-testid="new-due"]').element as HTMLInputElement).value
    const day = (w: Awaited<ReturnType<typeof mountView>>, date: string) => w.get(`[data-testid="day-${date}"]`).element.closest('[data-testid="cell"]')!

    it('opens an empty form from New task and adds to the calendar shown', async () => {
      m.createTask.mockResolvedValue({ localId: 'n1', results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView()
      await w.get('[data-testid="new-task"]').trigger('click')
      expect(dueOf(w)).toBe('')
      await w.get('input[data-testid="new-title"]').setValue('Milk')
      m.getMonth.mockClear()
      await w.get('input[data-testid="new-title"]').element.form!.dispatchEvent(new Event('submit'))
      await flushPromises()
      expect(m.createTask).toHaveBeenCalledWith({ calendar: 'Home', title: 'Milk', column: 'todo', assignee: 'a1' })
      expect(m.getMonth).toHaveBeenCalledWith('Home', 2026, 4)
      expect(form(w).exists()).toBe(false)
    })

    it('opens the form from a day with that day as the due date', async () => {
      const w = await mountView()
      const button = w.get('[data-testid="add-2026-04-10"]')
      expect(button.element.tagName).toBe('BUTTON')
      expect(button.attributes('aria-label')).toBe('Add a task on Apr 10')
      await button.trigger('click')
      expect(dueOf(w)).toBe('2026-04-10')
    })

    it('opens the form from the empty space of a day', async () => {
      const w = await mountView()
      day(w, '2026-04-11').dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await flushPromises()
      expect(dueOf(w)).toBe('2026-04-11')
    })

    it('a click on a chip, a Google task or +N more opens no add form', async () => {
      const five = [1, 2, 3, 4].map((i) => tracked(String(i)))
      const w = await mountView({ days: { '2026-04-10': [card('g', 'a1', '#ff0000', 'From Google'), ...five] } })
      const chips = w.get('[data-testid="day-2026-04-10"]').findAll('[data-testid="chip"]')
      await chips[0].trigger('click')
      expect(form(w).exists()).toBe(false)
      await chips[1].trigger('click')
      expect(form(w).exists()).toBe(false)
      await w.get('[data-testid="edit-cancel"]').trigger('click')
      await w.get('[data-testid="more"]').trigger('click')
      expect(form(w).exists()).toBe(false)
    })

    it('keeps the typed text when reopened from another day', async () => {
      const w = await mountView()
      await w.get('[data-testid="add-2026-04-10"]').trigger('click')
      await w.get('input[data-testid="new-title"]').setValue('Milk')
      await w.get('dialog').trigger('cancel')
      await flushPromises()
      expect(form(w).exists()).toBe(false)
      await w.get('[data-testid="add-2026-04-12"]').trigger('click')
      expect((w.get('input[data-testid="new-title"]').element as HTMLInputElement).value).toBe('Milk')
      expect(dueOf(w)).toBe('2026-04-12')
    })

    it('opens New task with no due date after the form was opened from a day', async () => {
      const w = await mountView()
      await w.get('[data-testid="add-2026-04-10"]').trigger('click')
      await w.get('input[data-testid="new-title"]').setValue('Milk')
      await w.get('dialog').trigger('cancel')
      await flushPromises()
      await w.get('[data-testid="new-task"]').trigger('click')
      expect(dueOf(w)).toBe('')
      expect((w.get('input[data-testid="new-title"]').element as HTMLInputElement).value).toBe('Milk')
    })

    it('keeps a due date typed into the form when it is reopened with New task', async () => {
      const w = await mountView()
      await w.get('[data-testid="add-2026-04-10"]').trigger('click')
      await w.get('input[data-testid="new-due"]').setValue('2026-04-20')
      await w.get('dialog').trigger('cancel')
      await flushPromises()
      await w.get('[data-testid="new-task"]').trigger('click')
      expect(dueOf(w)).toBe('2026-04-20')
    })

    it('names the account in the footer when an add partly failed', async () => {
      m.createTask.mockResolvedValue({ localId: 'n1', results: [{ accountId: 'a1', ok: true }, { accountId: 'a2', ok: false, error: 'boom' }] })
      const w = await mountView()
      await w.get('[data-testid="add-2026-04-10"]').trigger('click')
      await w.get('input[data-testid="new-title"]').setValue('Milk')
      await w.get('input[data-testid="new-title"]').element.form!.dispatchEvent(new Event('submit'))
      await flushPromises()
      expect(form(w).exists()).toBe(false)
      expect(w.get('footer').text()).toContain('Account bob@x.com could not be updated.')
    })

    it('stays open and names the account when every account rejected the add', async () => {
      m.createTask.mockResolvedValue({ localId: 'n1', results: [{ accountId: 'a1', ok: false, error: 'boom' }] })
      const w = await mountView()
      await w.get('[data-testid="add-2026-04-10"]').trigger('click')
      await w.get('input[data-testid="new-title"]').setValue('Milk')
      await w.get('input[data-testid="new-title"]').element.form!.dispatchEvent(new Event('submit'))
      await flushPromises()
      expect(w.get('dialog').text()).toContain('Account ann@x.com could not be updated.')
    })
  })
})
