import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../api'
import type { AccountSummary } from '../api'

export const useAccountsStore = defineStore('accounts', () => {
  const accounts = ref<AccountSummary[]>([])

  async function load(): Promise<void> {
    accounts.value = await api.listAccounts()
  }

  async function remove(id: string): Promise<void> {
    await api.removeAccount(id)
    accounts.value = accounts.value.filter((a) => a.id !== id)
  }

  async function setColor(id: string, color: string): Promise<void> {
    await api.setAccountColor(id, color)
    const a = accounts.value.find((x) => x.id === id)
    if (a) a.color = color
  }

  return { accounts, load, remove, setColor }
})
