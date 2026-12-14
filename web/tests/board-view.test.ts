import { beforeEach, describe, expect, it, vi } from 'vitest'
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

const m = vi.mocked(api)
const accounts = [
  { id: 'a1', email: 'ann@x.com', color: '#ff0000' },
  { id: 'a2', email: 'bob@x.com', color: '#00ff00' },
]
const cards = [
  { id: 'L1', accountId: 'a1', title: 'Mapped one', due: '2026-12-20', column: 'todo', color: '#ff0000', tracked: true },
  { id: 'L1', accountId: 'a2', title: 'Mapped one', column: 'todo', color: '#00ff00', tracked: true },
  { id: 'g-9', accountId: 'a1', title: 'Untracked one', column: 'doing', color: '#ff0000' },
]

async function mountView(opts: { names?: string[]; results?: any[] } = {}) {
  m.listAccounts.mockResolvedValue(structuredClone(accounts))
  m.listCalendars.mockResolvedValue(opts.names ?? ['Home', 'Work'])
  m.getBoard.mockResolvedValue({ cards: structuredClone(cards) as any, results: opts.results ?? [] })
  const w = mount(BoardView)
  await flushPromises()
  return w
}

const colorOf = (css: string) => {
  const d = document.createElement('div')
  d.style.borderLeftColor = css
  return d.style.borderLeftColor
}

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
})

describe('BoardView', () => {
  it('shows four column headers in order and loads the first calendar', async () => {
    const w = await mountView()
    expect(w.findAll('[data-testid="column-title"]').map((h) => h.text())).toEqual(['To do', 'Doing', 'Blocked', 'Done'])
    expect(m.getBoard).toHaveBeenCalledWith('Home')
  })

  it('stripes each card with its account color and keys copies separately', async () => {
    const w = await mountView()
    const mapped = w.findAll('[data-testid="task-card"]').filter((c) => c.text().includes('Mapped one'))
    expect(mapped).toHaveLength(2)
    expect((mapped[0].element as HTMLElement).style.borderLeftColor).toBe(colorOf('#ff0000'))
    expect((mapped[1].element as HTMLElement).style.borderLeftColor).toBe(colorOf('#00ff00'))
    expect(mapped[0].text()).toContain('2026-12-20')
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

  it('selecting a calendar loads that board', async () => {
    const w = await mountView()
    await w.get('select[data-testid="calendar-select"]').setValue('Work')
    expect(m.getBoard).toHaveBeenLastCalledWith('Work')
  })

  it('shows "Create a calendar first" and no form when there are no calendars', async () => {
    const w = await mountView({ names: [] })
    expect(w.text()).toContain('Create a calendar first')
    expect(w.find('form').exists()).toBe(false)
    expect(m.getBoard).not.toHaveBeenCalled()
  })

  it('new task form requires a title, then creates via the store', async () => {
    const w = await mountView()
    const store = useBoardStore()
    const spy = vi.spyOn(store, 'create').mockResolvedValue()
    await w.get('form').trigger('submit')
    expect(spy).not.toHaveBeenCalled()
    await w.get('input[data-testid="new-title"]').setValue('  Buy milk ')
    await w.get('input[data-testid="new-due"]').setValue('2026-12-25')
    await w.get('select[data-testid="new-column"]').setValue('doing')
    await w.get('form').trigger('submit')
    expect(spy).toHaveBeenCalledWith({ title: 'Buy milk', due: '2026-12-25', column: 'doing' })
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
    })

    it('submitting the edit calls updateTask with the local id and reloads the board', async () => {
      m.updateTask.mockResolvedValue({ results: [{ accountId: 'a1', ok: true }] })
      const w = await mountView()
      await cardWith(w, 'Mapped one').trigger('click')
      await w.get('[data-testid="edit-title"]').setValue('  Renamed ')
      await w.get('[data-testid="edit-due"]').setValue('2026-12-31')
      await w.get('[data-testid="edit-column"]').setValue('done')
      m.getBoard.mockClear()
      await w.get('[data-testid="edit-form"]').trigger('submit')
      await flushPromises()
      expect(m.updateTask).toHaveBeenCalledWith('L1', { title: 'Renamed', due: '2026-12-31', column: 'done' })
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
      expect(w.find('[data-testid="edit-form"]').exists()).toBe(true)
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
})
