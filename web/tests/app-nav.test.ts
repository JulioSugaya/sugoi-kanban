import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App.vue'
import { useAuthStore } from '../src/stores/auth'

const Stub = { template: '<div data-testid="stub" />' }

async function setup(username: string | null) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.username = username
  auth.checked = true
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/board', '/calendar', '/accounts', '/login'].map((path) => ({ path, component: Stub })),
  })
  await router.push('/board')
  const w = mount(App, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return { w, router, auth }
}

beforeEach(() => vi.restoreAllMocks())

describe('App header', () => {
  it('renders links to Board, Calendar and Accounts', async () => {
    const { w } = await setup('ann')
    const links = w.findAll('header a')
    expect(links.map((a) => a.attributes('href'))).toEqual(['/board', '/calendar', '/accounts'])
    expect(links.map((a) => a.text())).toEqual(['Board', 'Calendar', 'Accounts'])
  })

  it('Sign out calls auth.logout and routes to /login', async () => {
    const { w, router, auth } = await setup('ann')
    const logout = vi.spyOn(auth, 'logout').mockResolvedValue()
    await w.get('[data-testid="sign-out"]').trigger('click')
    await flushPromises()
    expect(logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('still routes to /login when logout fails', async () => {
    const { w, router, auth } = await setup('ann')
    vi.spyOn(auth, 'logout').mockRejectedValue(new Error('down'))
    await w.get('[data-testid="sign-out"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/login')
  })

  it('shows no header when nobody is logged in', async () => {
    const { w } = await setup(null)
    expect(w.find('header').exists()).toBe(false)
  })
})
