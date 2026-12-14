import { defineStore } from 'pinia'
import { ApiError, request } from '../api/client'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    username: null as string | null,
    checked: false,
    pending: null as Promise<void> | null,
  }),
  actions: {
    /** Asks the API who we are. Runs once; later calls reuse the cached result. */
    check(): Promise<void> {
      if (this.checked) return Promise.resolve()
      if (!this.pending) {
        this.pending = (async () => {
          try {
            const me = await request<{ username: string }>('/api/auth/me')
            this.username = me.username
          } catch (e) {
            if (e instanceof ApiError && e.status === 401) this.username = null
            else throw e
          } finally {
            this.pending = null
          }
          this.checked = true
        })()
      }
      return this.pending
    },
    async login(username: string, password: string): Promise<void> {
      await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) })
      this.username = username
      this.checked = true
    },
    async logout(): Promise<void> {
      try {
        await request('/api/auth/logout', { method: 'POST' })
      } finally {
        this.username = null
        this.checked = true
      }
    },
  },
})
