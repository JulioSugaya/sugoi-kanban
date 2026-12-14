import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../api'
import type { AccountResult, BoardCard, ColumnId } from '../api'

/** Card identity is accountId + id: a mapped task has one copy per account sharing the local id. */
const key = (c: BoardCard) => `${c.accountId}\u0000${c.id}`

export const useBoardStore = defineStore('board', () => {
  const cards = ref<BoardCard[]>([])
  const calendar = ref('')
  /** Per-account outcomes of the last load or write. Failures are data for the UI, never thrown. */
  const results = ref<AccountResult[]>([])

  async function load(name: string = calendar.value): Promise<void> {
    calendar.value = name
    const res = await api.getBoard(name)
    // A newer load for another calendar may have started while this one was in flight.
    if (calendar.value !== name) return
    cards.value = res.cards
    results.value = res.results
  }

  async function move(localId: string, column: ColumnId): Promise<void> {
    const previous = new Map<string, ColumnId>()
    for (const c of cards.value) {
      if (c.id === localId) {
        previous.set(key(c), c.column)
        c.column = column
      }
    }
    const rollback = () => {
      for (const c of cards.value) {
        const was = previous.get(key(c))
        if (was !== undefined && c.column === column) c.column = was
      }
    }
    try {
      const res = await api.updateTask(localId, { column })
      results.value = res.results
      // The server only records the column when at least one account accepted it.
      if (res.results.length > 0 && !res.results.some((r) => r.ok)) rollback()
    } catch (e) {
      rollback()
      throw e
    }
  }

  async function create(input: { title: string; due?: string; column: ColumnId }): Promise<void> {
    const res = await api.createTask({ ...input, calendar: calendar.value })
    results.value = res.results
    await load(calendar.value)
    // load() overwrites results with the read's; keep the write's so partial failures stay visible.
    results.value = res.results
  }

  return { cards, calendar, results, load, move, create }
})
