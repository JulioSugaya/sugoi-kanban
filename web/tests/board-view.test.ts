import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

vi.mock('../src/api', () => ({
  listAccounts: vi.fn(),
  removeAccount: vi.fn(),
  setAccountColor: vi.fn(),
  oauthStart: vi.fn(),
  listCalendars: vi.fn(),
  createCalendar: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  getBoard: vi.fn(),
  getMonth: vi.fn(),
}))

import * as api from '../src/api'
import BoardView from '../src/views/BoardView.vue'
import { useBoardStore } from '../src/stores/board'
import { formatDue } from '../src/dates'

const m = vi.mocked(api)
const accounts = [
  { id: 'a1', email: 'ann@x.com', name: 'Ann Lee', color: '#ff0000' },
  { id: 'a2', email: 'bob@x.com', name: 'Bob Ray', color: '#00ff00' },
]
const cards = [
  { id: 'L1', accountId: 'a1', title: 'Mapped one', description: 'Two litres', due: '2026-12-20', column: 'todo', color: '#ff0000', tracked: true },
  { id: 'L1', accountId: 'a2', title: 'Mapped one', column: 'todo', color: '#00ff00', tracked: true },
  { id: 'g-9', accountId: 'a1', title: 'Untracked one', column: 'doing', color: '#ff0000' },
]

async function mountView(opts: { names?: string[]; results?: any[]; cards?: any[] } = {}) {
  m.listAccounts.mockResolvedValue(structuredClone(accounts))
  m.listCalendars.mockResolvedValue((opts.names ?? ['Home', 'Work']).map((name) => ({ name, color: '#123456' })))
  m.getBoard.mockResolvedValue({ cards: structuredClone(opts.cards ?? cards) as any, results: opts.results ?? [] })
  const w = mount(BoardView, { global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } })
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
  // The board shows tasks due up to today: pin today to the fixtures' due date.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 20, 12, 0))
  setActivePinia(createPinia())
})
afterEach(() => vi.useRealTimers())

describe('BoardView', () => {
  it('shows four column headers in order and loads the first calendar', async () => {
    const w = await mountView()
    expect(w.findAll('[data-testid="column-title"]').map((h) => h.text())).toEqual(['To do', 'Doing', 'Blocked', 'Done'])
    expect(m.getBoard).toHaveBeenCalledWith('Home')
  })

  it('shows how many cards each column holds', async () => {
    const w = await mountView()
    expect(w.findAll('[data-testid="column-count"]').map((c) => c.text())).toEqual(['2', '1', '0', '0'])
  })

  it('marks each card with its assignee and their color, and keys copies separately', async () => {
    const w = await mountView()
    const mapped = w.findAll('[data-testid="task-card"]').filter((c) => c.text().includes('Mapped one'))
    expect(mapped).toHaveLength(2)
    const dotColor = (c: (typeof mapped)[number]) =>
      (c.get('[data-testid="assignee"]').element as HTMLElement).style.backgroundColor
    expect(dotColor(mapped[0])).toBe(colorOf('#ff0000'))
    expect(dotColor(mapped[1])).toBe(colorOf('#00ff00'))
    expect(mapped.map((c) => c.get('[data-testid="assignee"]').text())).toEqual(['Ann Lee', 'Bob Ray'])
    expect((mapped[0].element as HTMLElement).style.borderLeftColor).toBe(dotColor(mapped[0]))
    expect(mapped[0].text()).toContain('Two litres')
    expect(mapped[1].find('.description').exists()).toBe(false)
    expect(mapped[0].text()).toContain(formatDue('2026-12-20'))
  })

  it('renders untracked cards as not draggable with a marker', async () => {
    const w = await mountView()
    const cardsEl = w.findAll('[data-testid="task-card"]')
    const untracked = cardsEl.find((c) => c.text().includes('Untracked one'))!
    expect(untracked.attributes('draggable')).toBe('false')
    expect(untracked.text()).toContain('not editable')
    const tracked = cardsEl.find((c) => c.text().includes('Mapped one'))!
    expect(tracked.attributes('draggable')).toBe('true')
    expect(tracked.text()).not.toContain('not editable')
  })

  it('does not move an untracked card when dragged and dropped', async () => {
    const w = await mountView()
    const store = useBoardStore()
    const spy = vi.spyOn(store, 'move').mockResolvedValue()
    const untracked = w.findAll('[data-testid="task-card"]').find((c) => c.text().includes('Untracked one'))!
    await untracked.trigger('dragstart')
    await w.findAll('[data-testid="column"]')[3].trigger('drop')
    expect(spy).not.toHaveBeenCalled()
  })

  it('drop of a card on a column calls move with the local id and target column', async () => {
    const w = await mountView()
    const store = useBoardStore()
    const spy = vi.spyOn(store, 'move').mockResolvedValue()
    const card = w.findAll('[data-testid="task-card"]').find((c) => c.text().includes('Mapped one'))!
    await card.trigger('dragstart')
    await w.findAll('[data-testid="column"]')[2].trigger('drop')
    expect(spy).toHaveBeenCalledWith('L1', 'blocked')
  })

  it('footer shows the account email for failed results and never raw error text', async () => {
    const w = await mountView({
      results: [
        { accountId: 'a1', ok: false, error: 'SECRET raw failure' },
        { accountId: 'zz', ok: false, error: 'boom' },
        { accountId: 'a2', ok: true },
      ],
    })
    const footer = w.get('[data-testid="board-footer"]').text()
    expect(footer).toContain('Account ann@x.com could not be updated.')
    expect(footer).toContain('Account zz could not be updated.')
    expect(footer).not.toContain('bob@x.com')
    expect(footer).not.toContain('SECRET')
    expect(footer).not.toContain('boom')
  })

  it('shows the calendar color beside its name', async () => {
    const w = await mountView()
    expect((w.get('[data-testid="calendar-dot"]').element as HTMLElement).style.backgroundColor).toBe(colorOf('#123456'))
  })

  it('selecting a calendar loads that board', async () => {
    const w = await mountView()
    await w.get('select[data-testid="calendar-select"]').setValue('Work')
    expect(m.getBoard).toHaveBeenLastCalledWith('Work')
  })

  it('shows "Create a calendar first" and no form when there are no calendars', async () => {
    const w = await mountView({ names: [] })
    expect(w.get('a[href="/calendars"]').text()).toContain('Create a calendar first')
    expect(w.find('form').exists()).toBe(false)
    expect(w.find('[data-testid="new-task"]').exists()).toBe(false)
    expect(m.getBoard).not.toHaveBeenCalled()
  })

  it('new task form requires a title, then creates via the store', async () => {
    const w = await mountView()
    const store = useBoardStore()
    const spy = vi.spyOn(store, 'create').mockResolvedValue()
    expect(w.find('form').exists()).toBe(false)
    await w.get('[data-testid="new-task"]').trigger('click')
    await w.get('form').trigger('submit')
    expect(spy).not.toHaveBeenCalled()
    await w.get('input[data-testid="new-title"]').setValue('  Buy milk ')
    await w.get('input[data-testid="new-due"]').setValue('2026-12-25')
    await w.get('select[data-testid="new-column"]').setValue('doing')
    await w.get('[data-testid="new-description"]').setValue('2 litres')
    const assignee = w.get('select[data-testid="new-assignee"]')
    expect(assignee.findAll('option').map((o) => o.text())).toEqual(['Ann Lee', 'Bob Ray'])
    expect((assignee.element as HTMLSelectElement).value).toBe('a1')
    await assignee.setValue('a2')
    await w.get('form').trigger('submit')
    expect(spy).toHaveBeenCalledWith({
      title: 'Buy milk',
      description: '2 litres',
      due: '2026-12-25',
      column: 'doing',
      assignee: 'a2',
    })
    await flushPromises()
    expect(w.find('form').exists()).toBe(false)
  })

  it('ignores a second submit while the first is being saved', async () => {
    const w = await mountView()
    const spy = vi.spyOn(useBoardStore(), 'create').mockReturnValue(new Promise(() => undefined))
    await w.get('[data-testid="new-task"]').trigger('click')
    await w.get('[data-testid="new-title"]').setValue('Buy milk')
    await w.get('form').trigger('submit')
    await w.get('form').trigger('submit')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('keeps the new task form open, with its text and the error, when the request fails', async () => {
    m.createTask.mockRejectedValue(new Error('SECRET raw'))
    const w = await mountView()
    await w.get('[data-testid="new-task"]').trigger('click')
    await w.get('[data-testid="new-title"]').setValue('Buy milk')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect((w.get('[data-testid="new-title"]').element as HTMLInputElement).value).toBe('Buy milk')
    expect(w.get('dialog').text()).toContain('That change could not be saved.')
    expect(w.text()).not.toContain('SECRET')
  })

  it('keeps the new task form open when every account rejects the task', async () => {
    m.createTask.mockResolvedValue({ localId: 'L9', results: [{ accountId: 'a1', ok: false, error: 'boom' }] })
    const w = await mountView()
    await w.get('[data-testid="new-task"]').trigger('click')
    await w.get('[data-testid="new-title"]').setValue('Buy milk')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect((w.get('[data-testid="new-title"]').element as HTMLInputElement).value).toBe('Buy milk')
    expect(w.get('dialog').text()).toContain('Account ann@x.com could not be updated.')
  })

  it('closes the new task form when at least one account accepts the task', async () => {
    m.createTask.mockResolvedValue({
      localId: 'L9',
      results: [{ accountId: 'a1', ok: false, error: 'boom' }, { accountId: 'a2', ok: true }],
    })
    const w = await mountView()
    await w.get('[data-testid="new-task"]').trigger('click')
    await w.get('[data-testid="new-title"]').setValue('Buy milk')
    await w.get('form').trigger('submit')
    await flushPromises()
    expect(w.find('dialog').exists()).toBe(false)
    expect(w.get('[data-testid="board-footer"]').text()).toContain('Account ann@x.com could not be updated.')
  })

  describe('edit and delete', () => {
    const cardWith = (w: Awaited<ReturnType<typeof mountView>>, text: string) =>
      w.findAll('[data-testid="task-card"]').find((c) => c.text().includes(text))!

    it('clicking a tracked card opens an edit form prefilled from the card', async () => {
      const w = await mountView()
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
      await cardWith(w, 'Mapped one').trigger('click')
      expect((w.get('[data-testid="edit-title"]').element as HTMLInputElement).value).toBe('Mapped one')
      expect((w.get('[data-testid="edit-due"]').element as HTMLInputElement).value).toBe('2026-12-20')
      expect((w.get('[data-testid="edit-column"]').element as HTMLSelectElement).value).toBe('todo')
      expect((w.get('[data-testid="edit-description"]').element as HTMLTextAreaElement).value).toBe('Two litres')
      expect((w.get('[data-testid="edit-assignee"]').element as HTMLSelectElement).value).toBe('a1')
    })

    it('submitting the edit calls updateTask with the local id and reloads the board', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-title"]').setValue('  Renamed ')
      await w.get('[data-testid="edit-due"]').setValue('2026-12-31')
      await w.get('[data-testid="edit-column"]').setValue('done')
      await w.get('[data-testid="edit-description"]').setValue('')
      await w.get('[data-testid="edit-assignee"]').setValue('a2')
      m.getBoard.mockClear()
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(m.updateTask).toHaveBeenCalledWith('L1', {
        title: 'Renamed',
        description: '',
        due: '2026-12-31',
        column: 'done',
        assignee: 'a2',
        repeat: null,
      })
      expect(m.getBoard).toHaveBeenCalledWith('Home')
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
    })

    it('shows a fixed error and keeps the form when the edit fails', async () => {
      m.updateTask.mockRejectedValue(new Error('SECRET raw'))
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid="board-footer"]').text()).toContain('That change could not be saved.')
      expect(w.text()).not.toContain('SECRET')
      expect(w.get('dialog').text()).toContain('That change could not be saved.')
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(true)
    })

    it('clears an earlier error from the footer when a later save works', async () => {
      m.updateTask.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.get('[data-testid="board-footer"]').text()).toContain('That change could not be saved.')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
      expect(w.get('[data-testid="board-footer"]').text()).not.toContain('That change could not be saved.')
    })

    it('keeps the panel open when the new assignee rejects the task', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a2', ok: false, error: 'boom' }] })
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-assignee"]').setValue('a2')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(w.get('dialog').text()).toContain('Account bob@x.com could not be updated.')
      expect((w.get('[data-testid="edit-assignee"]').element as HTMLSelectElement).value).toBe('a2')
    })

    it('Delete asks for confirmation, then calls deleteTask and reloads', async () => {
      m.deleteTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-delete"]').trigger('click')
      await flushPromises()
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(m.deleteTask).not.toHaveBeenCalled()
      m.getBoard.mockClear()
      await w.get('[data-testid="edit-delete"]').trigger('click')
      await flushPromises()
      expect(m.deleteTask).toHaveBeenCalledWith('L1')
      expect(m.getBoard).toHaveBeenCalledWith('Home')
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
    })

    it('shows a fixed error when the delete fails', async () => {
      m.deleteTask.mockRejectedValue(new Error('SECRET raw'))
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-delete"]').trigger('click')
      await flushPromises()
      expect(w.get('[data-testid="board-footer"]').text()).toContain('That task could not be deleted.')
      expect(w.text()).not.toContain('SECRET')
    })

    it('untracked cards stay read-only: click opens nothing', async () => {
      const w = await mountView()
      await cardWith(w, 'Untracked one').trigger('click')
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(false)
    })
  })

  it('leaves out tasks due later and done tasks from earlier months, also in the counts', async () => {
    const w = await mountView({
      cards: [
        { id: 'F1', accountId: 'a1', title: 'Future one', due: '2026-12-21', column: 'todo', color: '#ff0000', tracked: true },
        { id: 'N1', accountId: 'a1', title: 'Due now', due: '2026-12-20', column: 'todo', color: '#ff0000', tracked: true },
        { id: 'D1', accountId: 'a1', title: 'Done in November', column: 'done', completed: '2026-11-15T12:00:00.000Z', color: '#ff0000', tracked: true },
        { id: 'D2', accountId: 'a1', title: 'Done this month', column: 'done', completed: '2026-12-15T12:00:00.000Z', color: '#ff0000', tracked: true },
      ],
    })
    expect(w.findAll('[data-testid="task-card"]').map((c) => c.find('.title').text())).toEqual(['Due now', 'Done this month'])
    expect(w.findAll('[data-testid="column-count"]').map((c) => c.text())).toEqual(['1', '0', '0', '1'])
  })

  describe('repeat', () => {
    const repeating = { id: 'R1', accountId: 'a1', title: 'Rent', due: '2026-12-18', column: 'todo', color: '#ff0000', tracked: true, repeat: 'week' }
    const select = (w: Awaited<ReturnType<typeof mountView>>, prefix: string) => w.get(`select[data-testid="${prefix}-repeat"]`)

    const every = (w: Awaited<ReturnType<typeof mountView>>, prefix: string) => w.get(`input[data-testid="${prefix}-repeat-every"]`)

    it('reads "Repeat every" with units that follow the number, and is off until the task has a due date', async () => {
      const w = await mountView()
      await w.get('[data-testid="new-task"]').trigger('click')
      expect(w.text()).toContain('Repeat every')
      expect(select(w, 'new').findAll('option').map((o) => o.text())).toEqual(['Does not repeat', 'day', 'week', 'month', 'year'])
      expect((select(w, 'new').element as HTMLSelectElement).disabled).toBe(true)
      expect((every(w, 'new').element as HTMLInputElement).disabled).toBe(true)
      await w.get('input[data-testid="new-due"]').setValue('2026-12-18')
      expect((select(w, 'new').element as HTMLSelectElement).disabled).toBe(false)
      expect((every(w, 'new').element as HTMLInputElement).disabled).toBe(true)
      await select(w, 'new').setValue('week')
      expect((every(w, 'new').element as HTMLInputElement).disabled).toBe(false)
      await every(w, 'new').setValue('2')
      expect(select(w, 'new').findAll('option').map((o) => o.text())).toEqual(['Does not repeat', 'days', 'weeks', 'months', 'years'])
    })

    it('sends the repeat with a new task', async () => {
      const w = await mountView()
      const spy = vi.spyOn(useBoardStore(), 'create').mockResolvedValue()
      await w.get('[data-testid="new-task"]').trigger('click')
      await w.get('input[data-testid="new-title"]').setValue('Rent')
      await w.get('input[data-testid="new-due"]').setValue('2026-12-18')
      await select(w, 'new').setValue('month')
      await w.get('form').trigger('submit')
      expect(spy).toHaveBeenCalledWith({ title: 'Rent', due: '2026-12-18', column: 'todo', assignee: 'a1', repeat: 'month', repeatEvery: 1 })
    })

    it('goes back to "Does not repeat" when the due date is cleared', async () => {
      const w = await mountView()
      await w.get('[data-testid="new-task"]').trigger('click')
      await w.get('input[data-testid="new-due"]').setValue('2026-12-18')
      await select(w, 'new').setValue('year')
      await w.get('input[data-testid="new-due"]').setValue('')
      expect((select(w, 'new').element as HTMLSelectElement).value).toBe('')
    })

    it('shows the repeat when editing and sends null to stop it', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView({ cards: [repeating] })
      await w.get('[data-testid="task-card"]').trigger('click')
      expect((select(w, 'edit').element as HTMLSelectElement).value).toBe('week')
      await select(w, 'edit').setValue('')
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(m.updateTask).toHaveBeenCalledWith('R1', expect.objectContaining({ due: '2026-12-18', repeat: null }))
      expect(m.updateTask.mock.calls[0][1]).not.toHaveProperty('repeatEvery')
    })

    it('marks a repeating card with how often it repeats', async () => {
      const w = await mountView({ cards: [repeating, { ...repeating, id: 'R2', repeat: undefined }] })
      const marks = w.findAll('[data-testid="repeat-mark"]')
      expect(marks).toHaveLength(1)
      expect(marks[0].attributes('title')).toBe('Repeats every week')
    })

    it('marks a card that repeats every 2 weeks', async () => {
      const w = await mountView({ cards: [{ ...repeating, repeatEvery: 2 }] })
      expect(w.get('[data-testid="repeat-mark"]').attributes('title')).toBe('Repeats every 2 weeks')
    })
  })
})
