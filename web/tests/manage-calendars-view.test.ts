import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/api', () => ({
  listAccounts: vi.fn(),
  listCalendars: vi.fn(),
  createCalendar: vi.fn(),
  renameCalendar: vi.fn(),
  setCalendarColor: vi.fn(),
  deleteCalendar: vi.fn(),
}))

import * as api from '../src/api'
import ManageCalendarsView from '../src/views/ManageCalendarsView.vue'

const m = vi.mocked(api)
const home = { name: 'Home', color: '#ff0000' }
const work = { name: 'Work', color: '#00ff00' }
const ok = { results: [{ accountId: 'a1', ok: true }] }
const bad = { results: [{ accountId: 'a1', ok: false, error: 'SECRET raw' }] }

async function mountView() {
  m.listAccounts.mockResolvedValue([{ id: 'a1', email: 'ann@x.com', name: 'Ann', color: '#111111' }])
  m.listCalendars.mockResolvedValue([home, work])
  const w = mount(ManageCalendarsView)
  await flushPromises()
  return w
}
type View = Awaited<ReturnType<typeof mountView>>
const rows = (w: View) => w.findAll('[data-testid="calendar-row"]')

beforeEach(() => {
  vi.resetAllMocks()
  setActivePinia(createPinia())
})

it('lists each calendar with its color', async () => {
  const w = await mountView()
  expect(rows(w).map((r) => r.get('strong').text())).toEqual(['Home', 'Work'])
  expect(rows(w).map((r) => (r.get('input[type="color"]').element as HTMLInputElement).value)).toEqual(['#ff0000', '#00ff00'])
})

describe('create', () => {
  const submit = async (w: View, name: string) => {
    await w.get('[data-testid="new-calendar"]').setValue(name)
    await w.get('[data-testid="new-calendar-color"]').setValue('#abcdef')
    await w.get('[data-testid="create-form"]').trigger('submit')
    await flushPromises()
  }

  it('creates with the name and color, then clears the name', async () => {
    const w = await mountView()
    m.createCalendar.mockResolvedValue({ name: 'New', ...ok })
    m.listCalendars.mockResolvedValue([home, { name: 'New', color: '#abcdef' }, work])
    await submit(w, ' New ')
    expect(m.createCalendar).toHaveBeenCalledWith('New', '#abcdef')
    expect(rows(w)).toHaveLength(3)
    expect((w.get('[data-testid="new-calendar"]').element as HTMLInputElement).value).toBe('')
  })

  it('keeps the name and reports the account when nothing was created', async () => {
    const w = await mountView()
    m.createCalendar.mockResolvedValue({ name: 'New', ...bad })
    await submit(w, 'New')
    expect((w.get('[data-testid="new-calendar"]').element as HTMLInputElement).value).toBe('New')
    expect(w.text()).toContain('Account ann@x.com could not be updated.')
    expect(w.text()).not.toContain('SECRET')
  })

  it('refuses a name already in the list without a request', async () => {
    const w = await mountView()
    await submit(w, 'home')
    expect(m.createCalendar).not.toHaveBeenCalled()
    expect(w.text()).toContain('There is already a calendar with that name.')
  })
})

describe('rename', () => {
  const rename = async (w: View, name: string) => {
    await rows(w)[1].get('[data-testid="rename"]').trigger('click')
    expect((rows(w)[1].get('[data-testid="rename-input"]').element as HTMLInputElement).value).toBe('Work')
    await rows(w)[1].get('[data-testid="rename-input"]').setValue(name)
    await rows(w)[1].get('form').trigger('submit')
    await flushPromises()
  }

  it('renames in place', async () => {
    const w = await mountView()
    m.renameCalendar.mockResolvedValue(ok)
    m.listCalendars.mockResolvedValue([home, { ...work, name: 'Office' }])
    await rename(w, ' Office ')
    expect(m.renameCalendar).toHaveBeenCalledWith('Work', 'Office')
    expect(rows(w)[1].get('strong').text()).toBe('Office')
  })

  it('keeps the typed name and names the account when it failed', async () => {
    const w = await mountView()
    m.renameCalendar.mockResolvedValue(bad)
    await rename(w, 'Office')
    expect((rows(w)[1].get('[data-testid="rename-input"]').element as HTMLInputElement).value).toBe('Office')
    expect(rows(w)[1].text()).toContain('Account ann@x.com could not be updated. Try again.')
  })

  it('refuses a name another calendar has', async () => {
    const w = await mountView()
    await rename(w, 'HOME')
    expect(m.renameCalendar).not.toHaveBeenCalled()
    expect(rows(w)[1].text()).toContain('There is already a calendar with that name.')
  })
})

describe('delete', () => {
  it('asks first, saying the tasks go too', async () => {
    const w = await mountView()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await rows(w)[0].get('[data-testid="delete"]').trigger('click')
    expect(confirm.mock.calls[0][0]).toMatch(/"Home".*all its tasks/s)
    expect(m.deleteCalendar).not.toHaveBeenCalled()
  })

  it('removes the row, or keeps it with the failed account', async () => {
    const w = await mountView()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    m.deleteCalendar.mockResolvedValueOnce(bad).mockResolvedValueOnce(ok)
    await rows(w)[0].get('[data-testid="delete"]').trigger('click')
    await flushPromises()
    expect(rows(w)[0].text()).toContain('Account ann@x.com could not be updated. Try again.')
    m.listCalendars.mockResolvedValue([work])
    await rows(w)[0].get('[data-testid="delete"]').trigger('click')
    await flushPromises()
    expect(rows(w).map((r) => r.get('strong').text())).toEqual(['Work'])
  })
})

it('a failed color change puts the swatch back and says so', async () => {
  const w = await mountView()
  m.setCalendarColor.mockRejectedValue(new Error('SECRET raw'))
  const input = rows(w)[0].get('input[type="color"]')
  ;(input.element as HTMLInputElement).value = '#123456'
  await input.trigger('change')
  await flushPromises()
  expect(m.setCalendarColor).toHaveBeenCalledWith('Home', '#123456')
  expect((input.element as HTMLInputElement).value).toBe('#ff0000')
  expect(rows(w)[0].text()).toContain('Could not change the color.')
})
