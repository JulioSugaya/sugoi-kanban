import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import { useAuthStore } from './stores/auth'

const DEFAULT_PATH = '/board'

/** Accepts only same-origin relative paths ("/x"); anything else falls back to /board. */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string') return DEFAULT_PATH
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return DEFAULT_PATH
  if (/^\/(login|unavailable)(?:[/?#]|$)/.test(next)) return DEFAULT_PATH
  return next
}

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({
    history,
    routes: [
      { path: '/', redirect: DEFAULT_PATH },
      { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
      { path: '/unavailable', name: 'unavailable', component: () => import('./views/UnavailableView.vue'), meta: { public: true } },
      { path: '/board', name: 'board', component: () => import('./views/BoardView.vue') },
      { path: '/calendar', name: 'calendar', component: () => import('./views/CalendarView.vue') },
      { path: '/calendars', name: 'calendars', component: () => import('./views/ManageCalendarsView.vue') },
      { path: '/accounts', name: 'accounts', component: () => import('./views/AccountsView.vue') },
    ],
  })

  router.beforeEach(async (to) => {
    if (to.meta.public) return true
    const auth = useAuthStore()
    try {
      await auth.check()
    } catch {
      return { name: 'unavailable', query: { next: to.fullPath } }
    }
    if (auth.username) return true
    return { name: 'login', query: { next: to.fullPath } }
  })

  return router
}
