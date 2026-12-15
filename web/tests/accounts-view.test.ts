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
vi.mock('../src/navigate', () => ({ redirect: vi.fn() }))

import * as api from '../src/api'
import { redirect } from '../src/navigate'
import AccountsView from '../src/views/AccountsView.vue'
import { useBoardStore } from '../src/stores/board'
import { useCalendarStore } from '../src/stores/calendar'

const m = vi.mocked(api)
const accounts = [
  { id: 'a1', email: 'ann@x.com', name: 'Ann Lee', color: '#ff0000', needsReconnect: false },
  { id: 'a2', email: 'bob@x.com', name: 'Bob Ray', color: '#00ff00', needsReconnect: true },
]

async function mountView() {
  m.listAccounts.mockResolvedValue(structuredClone(accounts))
  const w = mount(AccountsView, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } })
  await flushPromises()
  return w
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  setActivePinia(createPinia())
})

describe('AccountsView', () => {
  it('lists each account with its color and a reconnect badge', async () => {
    const w = await mountView()
    const rows = w.findAll('[data-test="account-row"]')
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => (r.find('input[type="color"]').element as HTMLInputElement).value)).toEqual([
      '#ff0000',
      '#00ff00',
    ])
    expect(rows[0].text()).not.toContain('Needs reconnect')
    expect(rows[1].text()).toContain('Needs reconnect')
    expect(rows[1].text()).toContain('Reconnect')
  })

  it('leaves navigation to the app sidebar', async () => {
    const w = await mountView()
    expect(w.find('a').exists()).toBe(false)
    expect(w.get('h1').text()).toBe('Accounts')
  })

  it('shows the name with the email, and offers Reconnect for an account without a stored name', async () => {
    const w = await mountView()
    expect(w.findAll('[data-test="account-row"]')[0].text()).toContain('Ann Lee')
    expect(w.findAll('[data-test="account-row"]')[0].text()).toContain('ann@x.com')
    expect(w.findAll('[data-test="account-row"]')[0].find('[data-test="reconnect"]').exists()).toBe(false)
    m.listAccounts.mockResolvedValue([{ id: 'a1', email: 'ann@x.com', name: 'ann', nameMissing: true, color: '#ff0000' }])
    const w2 = mount(AccountsView)
    await flushPromises()
    expect(w2.text()).toContain('Reconnect to get the name')
    expect(w2.find('[data-test="reconnect"]').exists()).toBe(true)
  })

  it('delete does nothing when confirm is declined', async () => {
    const w = await mountView()
    vi.stubGlobal('confirm', vi.fn(() => false))
    await w.findAll('[data-test="delete"]')[0].trigger('click')
    await flushPromises()
    expect(m.removeAccount).not.toHaveBeenCalled()
    expect(w.findAll('[data-test="account-row"]')).toHaveLength(2)
  })

  it('delete removes the account after confirm and reloads board and calendar', async () => {
    const w = await mountView()
    const board = useBoardStore()
    board.calendar = 'Home'
    const cal = useCalendarStore()
    cal.selected = 'Home'
    m.getBoard.mockResolvedValue({ cards: [], results: [] })
    m.getMonth.mockResolvedValue({ days: {}, results: [] })
    m.removeAccount.mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn(() => true))
    await w.findAll('[data-test="delete"]')[0].trigger('click')
    await flushPromises()
    expect(m.removeAccount).toHaveBeenCalledWith('a1')
    expect(w.findAll('[data-test="account-row"]')).toHaveLength(1)
    expect(m.getBoard).toHaveBeenCalledWith('Home')
    expect(m.getMonth).toHaveBeenCalledTimes(1)
  })

  it('does not reload board or calendar when none is selected', async () => {
    const w = await mountView()
    m.removeAccount.mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn(() => true))
    await w.findAll('[data-test="delete"]')[0].trigger('click')
    await flushPromises()
    expect(m.getBoard).not.toHaveBeenCalled()
    expect(m.getMonth).not.toHaveBeenCalled()
  })

  it('shows a fixed error when delete fails', async () => {
    const w = await mountView()
    m.removeAccount.mockRejectedValue(new Error('SQLITE boom'))
    vi.stubGlobal('confirm', vi.fn(() => true))
    await w.findAll('[data-test="delete"]')[0].trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Could not delete the account')
    expect(w.text()).not.toContain('SQLITE')
    expect(w.findAll('[data-test="account-row"]')).toHaveLength(2)
  })

  it('color change calls setAccountColor', async () => {
    const w = await mountView()
    m.setAccountColor.mockResolvedValue(undefined)
    const input = w.findAll('input[type="color"]')[0]
    ;(input.element as HTMLInputElement).value = '#123456'
    await input.trigger('change')
    await flushPromises()
    expect(m.setAccountColor).toHaveBeenCalledWith('a1', '#123456')
    expect((input.element as HTMLInputElement).value).toBe('#123456')
  })

  it('a failed color change rolls the swatch back and shows a fixed error', async () => {
    const w = await mountView()
    m.setAccountColor.mockRejectedValue(new Error('raw server text'))
    const input = w.findAll('input[type="color"]')[0]
    ;(input.element as HTMLInputElement).value = '#123456'
    await input.trigger('change')
    await flushPromises()
    expect((input.element as HTMLInputElement).value).toBe('#ff0000')
    expect(w.text()).toContain('Could not change the color')
    expect(w.text()).not.toContain('raw server text')
  })

  it('Add account navigates to the OAuth url', async () => {
    const w = await mountView()
    m.oauthStart.mockResolvedValue({ url: 'https://accounts.google.com/o/oauth2/auth?x=1' })
    await w.find('[data-test="add"]').trigger('click')
    await flushPromises()
    expect(redirect).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/auth?x=1')
  })

  it('Reconnect starts OAuth and shows a fixed error on failure', async () => {
    const w = await mountView()
    m.oauthStart.mockRejectedValue(new Error('internal stack'))
    await w.find('[data-test="reconnect"]').trigger('click')
    await flushPromises()
    expect(redirect).not.toHaveBeenCalled()
    expect(w.text()).toContain('Could not start the Google sign-in')
    expect(w.text()).not.toContain('internal stack')
  })

  it('delete confirm names the account', async () => {
    const w = await mountView()
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    await w.findAll('[data-test="delete"]')[1].trigger('click')
    expect(confirm).toHaveBeenCalledWith('Remove bob@x.com? Its tasks will stop appearing on the board.')
  })

  it('a second delete for the same account is ignored while one is in flight', async () => {
    const w = await mountView()
    let done!: () => void
    m.removeAccount.mockReturnValue(new Promise<void>((r) => (done = r)))
    vi.stubGlobal('confirm', vi.fn(() => true))
    const btn = w.findAll('[data-test="delete"]')[0]
    await btn.trigger('click')
    await btn.trigger('click')
    expect(m.removeAccount).toHaveBeenCalledTimes(1)
    done()
    await flushPromises()
  })

  it('a second color change for the same account is ignored while one is in flight', async () => {
    const w = await mountView()
    let done!: () => void
    m.setAccountColor.mockReturnValue(new Promise<void>((r) => (done = r)))
    const input = w.findAll('input[type="color"]')[0]
    ;(input.element as HTMLInputElement).value = '#111111'
    await input.trigger('change')
    ;(input.element as HTMLInputElement).value = '#222222'
    await input.trigger('change')
    expect(m.setAccountColor).toHaveBeenCalledTimes(1)
    done()
    await flushPromises()
  })

  it('the page error clears after a successful action', async () => {
    const w = await mountView()
    m.oauthStart.mockRejectedValueOnce(new Error('x'))
    await w.find('[data-test="add"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Could not start the Google sign-in')
    m.setAccountColor.mockResolvedValue(undefined)
    const input = w.findAll('input[type="color"]')[0]
    ;(input.element as HTMLInputElement).value = '#123456'
    await input.trigger('change')
    await flushPromises()
    expect(w.text()).not.toContain('Could not start the Google sign-in')

    m.oauthStart.mockRejectedValueOnce(new Error('x'))
    await w.find('[data-test="add"]').trigger('click')
    await flushPromises()
    m.removeAccount.mockResolvedValue(undefined)
    vi.stubGlobal('confirm', vi.fn(() => true))
    await w.findAll('[data-test="delete"]')[0].trigger('click')
    await flushPromises()
    expect(w.text()).not.toContain('Could not start the Google sign-in')

    m.oauthStart.mockRejectedValueOnce(new Error('x'))
    await w.find('[data-test="add"]').trigger('click')
    await flushPromises()
    m.oauthStart.mockResolvedValue({ url: 'https://g/x' })
    await w.find('[data-test="add"]').trigger('click')
    await flushPromises()
    expect(w.text()).not.toContain('Could not start the Google sign-in')
  })
})
