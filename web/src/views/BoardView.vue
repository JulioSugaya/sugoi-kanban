<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { COLUMNS } from '../../../shared/status'
import type { BoardCard, ColumnId } from '../api'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import { useAccountsStore } from '../stores/accounts'
import BoardColumn from '../components/BoardColumn.vue'

const LABELS: Record<ColumnId, string> = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done' }

const board = useBoardStore()
const calendar = useCalendarStore()
const accounts = useAccountsStore()

const dragging = ref<BoardCard | null>(null)
const loadError = ref(false)
const actionError = ref(false)
const actionMessage = ref('That change could not be saved.')

const editing = ref<{ id: string; title: string; due: string; column: ColumnId } | null>(null)
const editTitleMissing = ref(false)

const title = ref('')
const due = ref('')
const column = ref<ColumnId>('todo')
const titleMissing = ref(false)

const columns = computed(() =>
  COLUMNS.map((id) => ({ id, label: LABELS[id], cards: board.cards.filter((c) => c.column === id) })),
)

const failures = computed(() =>
  board.results
    .filter((r) => !r.ok)
    .map((r) => `Account ${accounts.accounts.find((a) => a.id === r.accountId)?.email ?? r.accountId} could not be updated.`),
)

async function loadBoard(name: string) {
  loadError.value = false
  try {
    await board.load(name)
  } catch {
    loadError.value = true
  }
}

async function select(name: string) {
  calendar.selected = name
  await loadBoard(name)
}

async function onDrop(target: ColumnId) {
  const card = dragging.value
  dragging.value = null
  if (!card || !card.tracked) return
  actionError.value = false
  actionMessage.value = 'That change could not be saved.'
  try {
    await board.move(card.id, target)
  } catch {
    actionError.value = true
  }
}

function openEdit(card: BoardCard) {
  editTitleMissing.value = false
  actionError.value = false
  editing.value = { id: card.id, title: card.title, due: (card.due ?? '').slice(0, 10), column: card.column }
}

async function submitEdit() {
  const e = editing.value
  if (!e) return
  const t = e.title.trim()
  editTitleMissing.value = !t
  if (!t) return
  actionError.value = false
  actionMessage.value = 'That change could not be saved.'
  try {
    await board.update(e.id, { title: t, due: e.due || null, column: e.column })
    editing.value = null
  } catch {
    actionError.value = true
  }
}

async function deleteEditing() {
  const e = editing.value
  if (!e) return
  if (!window.confirm(`Delete "${e.title}" from every account?`)) return
  actionError.value = false
  actionMessage.value = 'That task could not be deleted.'
  try {
    await board.remove(e.id)
    editing.value = null
  } catch {
    actionError.value = true
  }
}

async function submit() {
  const t = title.value.trim()
  titleMissing.value = !t
  if (!t) return
  actionError.value = false
  actionMessage.value = 'That change could not be saved.'
  try {
    await board.create({ title: t, ...(due.value ? { due: due.value } : {}), column: column.value })
    title.value = ''
    due.value = ''
    column.value = 'todo'
  } catch {
    actionError.value = true
  }
}

onMounted(async () => {
  await Promise.all([
    accounts.load().catch(() => undefined),
    calendar.loadNames().catch(() => {
      loadError.value = true
    }),
  ])
  if (calendar.selected) await loadBoard(calendar.selected)
})
</script>

<template>
  <main class="board-view">
    <header>
      <select
        v-if="calendar.names.length"
        data-testid="calendar-select"
        :value="calendar.selected"
        aria-label="Calendar"
        @change="select(($event.target as HTMLSelectElement).value)"
      >
        <option v-for="n in calendar.names" :key="n" :value="n">{{ n }}</option>
      </select>
      <p v-else>Create a calendar first</p>
    </header>

    <form v-if="calendar.names.length" @submit.prevent="submit">
      <input v-model="title" data-testid="new-title" placeholder="New task" aria-label="Title" />
      <input v-model="due" data-testid="new-due" type="date" aria-label="Due date" />
      <select v-model="column" data-testid="new-column" aria-label="Column">
        <option v-for="id in COLUMNS" :key="id" :value="id">{{ LABELS[id] }}</option>
      </select>
      <button type="submit">Add</button>
      <span v-if="titleMissing" role="alert">Title is required.</span>
    </form>

    <form v-if="editing" data-testid="edit-form" class="edit-form" @submit.prevent="submitEdit">
      <input v-model="editing.title" data-testid="edit-title" aria-label="Edit title" />
      <input v-model="editing.due" data-testid="edit-due" type="date" aria-label="Edit due date" />
      <select v-model="editing.column" data-testid="edit-column" aria-label="Edit column">
        <option v-for="id in COLUMNS" :key="id" :value="id">{{ LABELS[id] }}</option>
      </select>
      <button type="submit">Save</button>
      <button type="button" data-testid="edit-delete" @click="deleteEditing">Delete</button>
      <button type="button" data-testid="edit-cancel" @click="editing = null">Cancel</button>
      <span v-if="editTitleMissing" role="alert">Title is required.</span>
    </form>

    <div v-if="calendar.names.length" class="columns">
      <BoardColumn
        v-for="c in columns"
        :id="c.id"
        :key="c.id"
        :title="c.label"
        :cards="c.cards"
        @drag-start="dragging = $event"
        @drag-end="dragging = null"
        @select="openEdit"
        @drop-card="onDrop"
      />
    </div>

    <footer data-testid="board-footer">
      <p v-if="loadError" role="alert">Could not load the board.</p>
      <p v-if="actionError" role="alert">{{ actionMessage }}</p>
      <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
    </footer>
  </main>
</template>

<style scoped>
</style>
