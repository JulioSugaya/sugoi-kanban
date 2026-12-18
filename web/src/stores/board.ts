import { ref } from 'vue'
import { defineStore } from 'pinia'
import * as api from '../api'
import type { AccountResult, BoardCard, ColumnId } from '../api'

/** Card identity is accountId + id: older tasks can have copies in several accounts sharing the local id. */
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
    const previous = new Map<string, { column: ColumnId; completed?: string }>()
    // The board shows done tasks by when they were finished, so a card moved to Done gets that time at once.
    const completed = column === 'done' ? new Date().toISOString() : undefined
    for (const c of cards.value) {
      if (c.id === localId) {
        previous.set(key(c), { column: c.column, completed: c.completed })
        c.column = column
        if (completed) c.completed = completed
      }
    }
    const rollback = () => {
      for (const c of cards.value) {
        const was = previous.get(key(c))
        if (was === undefined || c.column !== column) continue
        c.column = was.column
        if (was.completed === undefined) delete c.completed
        else c.completed = was.completed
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

  async function create(input: Omit<api.NewTaskInput, 'calendar'>): Promise<void> {
    const res = await api.createTask({ ...input, calendar: calendar.value })
    results.value = res.results
    await load(calendar.value)
    // load() overwrites results with the read's; keep the write's so partial failures stay visible.
    results.value = res.results
  }

  /** Reloads after a write but keeps the write's per-account results, like create(). */
  async function reloadKeeping(res: { results: AccountResult[] }): Promise<{ results: AccountResult[] }> {
    results.value = res.results
    await load(calendar.value)
    results.value = res.results
    return res
  }

  async function update(localId: string, patch: api.TaskPatch): Promise<{ results: AccountResult[] }> {
    return reloadKeeping(await api.updateTask(localId, patch))
  }

  async function remove(localId: string): Promise<{ results: AccountResult[] }> {
    return reloadKeeping(await api.deleteTask(localId))
  }

  return { cards, calendar, results, load, move, create, update, remove }
})
