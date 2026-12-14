import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../api'
import type { AccountResult, BoardCard } from '../api'

export const useCalendarStore = defineStore('calendar', () => {
  const names = ref<string[]>([])
  const selected = ref('')
  const days = ref<Record<string, BoardCard[]>>({})
  const results = ref<AccountResult[]>([])

  async function loadNames(): Promise<void> {
    names.value = await api.listCalendars()
    if (!names.value.includes(selected.value)) selected.value = names.value[0] ?? ''
  }

  async function loadMonth(year: number, month: number): Promise<void> {
    if (!selected.value) {
      days.value = {}
      results.value = []
      return
    }
    const name = selected.value
    const res = await api.getMonth(name, year, month)
    if (selected.value !== name) return
    days.value = res.days
    results.value = res.results
  }

  /**
   * Names enter the list only from the server: a create can return per-account results without saving a row,
   * so the response is never trusted to mean "exists". Reload instead.
   */
  async function create(name: string): Promise<void> {
    const res = await api.createCalendar(name)
    await loadNames()
    results.value = res.results
  }

  return { names, selected, days, results, loadNames, loadMonth, create }
})
