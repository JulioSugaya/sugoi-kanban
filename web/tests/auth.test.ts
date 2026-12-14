import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppRouter, safeNext } from '../src/router'
import LoginView from '../src/views/LoginView.vue'

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  setActivePinia(createPinia())
})

function setup() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createAppRouter(createMemoryHistory())
  return { pinia, router }
}

describe('router guard', () => {
  it('redirects unauthenticated user from /board to /login?next=%2Fboard', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Not logged in' }))
    const { pinia, router } = setup()
    mount({ template: '<div/>' }, { global: { plugins: [pinia, router] } })
    await router.push('/board')
    const r = router.currentRoute.value
    expect(r.path).toBe('/login')
    expect(r.query).toEqual({ next: '/board' })
    // vue-router leaves "/" unescaped inside query values; both spellings decode to the same ?next=
    expect(new URL(r.fullPath, 'http://x').searchParams.get('next')).toBe('/board')
    expect(r.fullPath === '/login?next=%2Fboard' || r.fullPath === '/login?next=/board').toBe(true)
  })

  it('lets an authenticated user reach /board and checks /me only once', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { username: 'sam' }))
    const { pinia, router } = setup()
    mount({ template: '<div/>' }, { global: { plugins: [pinia, router] } })
    await router.push('/board')
    expect(router.currentRoute.value.path).toBe('/board')
    await router.push('/calendar')
    expect(router.currentRoute.value.path).toBe('/calendar')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/me')
  })
})

describe('LoginView', () => {
  async function submit(status: number, body: unknown) {
    const { pinia, router } = setup()
    await router.push('/login')
    await router.isReady()
    fetchMock.mockResolvedValue(jsonResponse(status, body))
    const w = mount(LoginView, { global: { plugins: [pinia, router] } })
    await w.find('input[name="username"]').setValue('sam')
    await w.find('input[name="password"]').setValue('pw')
    await w.find('form').trigger('submit')
    await flushPromises()
    return w
  }

  it('shows the fixed 401 message, not the raw server text', async () => {
    const w = await submit(401, { error: 'RAW-SERVER-TEXT-401' })
    expect(w.text()).toContain('Invalid username or password')
    expect(w.text()).not.toContain('RAW-SERVER-TEXT-401')
  })

  it('shows the 429 message, not the raw server text', async () => {
    const w = await submit(429, { error: 'RAW-SERVER-TEXT-429' })
    expect(w.text()).toContain('Too many attempts, try again later')
    expect(w.text()).not.toContain('RAW-SERVER-TEXT-429')
  })

  it('redirects to next after successful login', async () => {
    const { pinia, router } = setup()
    await router.push('/login?next=%2Fcalendar')
    await router.isReady()
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true }))
    const w = mount(LoginView, { global: { plugins: [pinia, router] } })
    await w.find('input[name="username"]').setValue('sam')
    await w.find('input[name="password"]').setValue('pw')
    await w.find('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/calendar')
  })
})

describe('safeNext', () => {
  it('accepts relative paths starting with a single /', () => {
    expect(safeNext('/calendar')).toBe('/calendar')
    expect(safeNext('/accounts?x=1')).toBe('/accounts?x=1')
  })
  it.each(['//evil.com', 'https://evil.com', 'http://evil.com/board', '/\\evil.com', 'board', '', undefined, null, ['/board']])(
    'rejects %j',
    (v) => {
      expect(safeNext(v as never)).toBe('/board')
    },
  )
})

describe('vite config', () => {
  it('proxies /api to the local API without changing origin', () => {
    const src = readFileSync(resolve(__dirname, '../vite.config.ts'), 'utf8')
    expect(src).toMatch(/['"]\/api['"]/)
    expect(src).toContain('http://localhost:3000')
    expect(src).toMatch(/changeOrigin:\s*false/)
  })
})
