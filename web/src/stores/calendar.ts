import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../api'
import type { AccountResult, BoardCard, CalendarSummary } from '../api'

export const useCalendarStore = defineStore('calendar', () => {
  const calendars = ref<CalendarSummary[]>([])
  const names = computed(() => calendars.value.map((c) => c.name))
  const selected = ref('')
  const selectedColor = computed(() => calendars.value.find((c) => c.name === selected.value)?.color ?? '')
  const days = ref<Record<string, BoardCard[]>>({})
  const results = ref<AccountResult[]>([])

  async function loadNames(): Promise<void> {
    calendars.value = await api.listCalendars()
    if (!names.value.includes(selected.value)) selected.value = names.value[0] ?? ''
  }

  /** Counts loadMonth calls; an answer is used only if no later call started meanwhile. */
  let latest = 0

  async function loadMonth(year: number, month: number): Promise<void> {
    const call = ++latest
    if (!selected.value) {
      days.value = {}
      results.value = []
      return
    }
    const name = selected.value
    const res = await api.getMonth(name, year, month)
    if (call !== latest || selected.value !== name) return
    days.value = res.days
    results.value = res.results
  }

  /**
   * Names enter the list only from the server: a create can return per-account results without saving a row,
   * so the response is never trusted to mean "exists". Reload instead.
   */
  async function create(name: string, color: string): Promise<AccountResult[]> {
    const res = await api.createCalendar(name, color)
    await loadNames()
    return res.results
  }

  async function rename(calendar: string, name: string): Promise<AccountResult[]> {
    const res = await api.renameCalendar(calendar, name)
    const wasSelected = selected.value === calendar
    await loadNames()
    // The server only takes the new name when at least one account did.
    if (wasSelected && names.value.includes(name)) selected.value = name
    return res.results
  }

  async function remove(calendar: string): Promise<AccountResult[]> {
    const res = await api.deleteCalendar(calendar)
    await loadNames()
    return res.results
  }

  async function setColor(calendar: string, color: string): Promise<void> {
    await api.setCalendarColor(calendar, color)
    const c = calendars.value.find((x) => x.name === calendar)
    if (c) c.color = color
  }

  return {
    calendars, names, selected, selectedColor, days, results,
    loadNames, loadMonth, create, rename, remove, setColor,
  }
})
