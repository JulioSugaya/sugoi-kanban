import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../src/api'

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

const last = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)!
  return { url: url as string, method: (init.method ?? 'GET') as string, body: init.body as string | undefined }
}

describe('api paths', () => {
  it('uses the routes the API registers', async () => {
    await api.listAccounts()
    expect(last()).toMatchObject({ url: '/api/accounts', method: 'GET' })
    await api.removeAccount('a/b')
    expect(last()).toMatchObject({ url: '/api/accounts/a%2Fb', method: 'DELETE' })
    await api.setAccountColor('a', '#fff')
    expect(last()).toMatchObject({ url: '/api/accounts/a', method: 'PATCH', body: '{"color":"#fff"}' })
    await api.oauthStart()
    expect(last().url).toBe('/api/oauth/start')
    await api.listCalendars()
    expect(last().url).toBe('/api/calendars')
    await api.createCalendar('Home', '#111111')
    expect(last()).toMatchObject({ url: '/api/calendars', method: 'POST', body: '{"name":"Home","color":"#111111"}' })
    await api.renameCalendar('A/B & C?', 'D')
    expect(last()).toMatchObject({ url: '/api/calendars?calendar=A%2FB%20%26%20C%3F', method: 'PATCH', body: '{"name":"D"}' })
    await api.setCalendarColor('Home', '#222222')
    expect(last()).toMatchObject({ url: '/api/calendars?calendar=Home', method: 'PATCH', body: '{"color":"#222222"}' })
    await api.deleteCalendar('Home')
    expect(last()).toMatchObject({ url: '/api/calendars?calendar=Home', method: 'DELETE' })
    await api.createTask({ calendar: 'Home', title: 't', column: 'todo' })
    expect(last()).toMatchObject({ url: '/api/tasks', method: 'POST' })
    await api.updateTask('L1', { column: 'done' })
    expect(last()).toMatchObject({ url: '/api/tasks/L1', method: 'PATCH', body: '{"column":"done"}' })
    await api.deleteTask('L1')
    expect(last()).toMatchObject({ url: '/api/tasks/L1', method: 'DELETE' })
    await api.getBoard('My Cal')
    expect(last().url).toBe('/api/board?calendar=My%20Cal')
    await api.getMonth('Home', 2026, 12)
    expect(last().url).toBe('/api/calendar/month?calendar=Home&year=2026&month=12')
  })
})
