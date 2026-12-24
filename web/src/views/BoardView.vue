<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { COLUMNS } from '../../../shared/status'
import type { BoardCard, ColumnId, NewTaskInput } from '../api'
import { COLUMN_LABELS } from '../columns'
import { onBoard } from '../boardFilter'
import { displayNames } from '../names'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import { useAccountsStore } from '../stores/accounts'
import CalendarPicker from '../components/CalendarPicker.vue'
import BoardColumn from '../components/BoardColumn.vue'
import type { TaskDraft } from '../components/TaskFields.vue'
import TaskAddDialog from '../components/TaskAddDialog.vue'
import TaskEditPanel from '../components/TaskEditPanel.vue'

const board = useBoardStore()
const calendar = useCalendarStore()
const accounts = useAccountsStore()

const dragging = ref<BoardCard | null>(null)
const loadError = ref(false)
const actionError = ref(false)
const actionMessage = ref('That change could not be saved.')

const editing = ref<BoardCard | null>(null)
const adding = ref(false)
const blank = (): TaskDraft => ({ title: '', description: '', due: '', column: 'todo', assignee: '', repeat: '', repeatEvery: 1 })
/** Kept while the dialog is closed, so closing it by accident loses nothing. */
const draft = ref<TaskDraft>(blank())

const names = computed(() => displayNames(accounts.accounts))

const columns = computed(() => {
  // Only what needs doing now and what was done this month; the calendar shows the rest.
  const now = new Date()
  const shown = board.cards.filter((c) => onBoard(c, now))
  return COLUMNS.map((id) => ({ id, label: COLUMN_LABELS[id], cards: shown.filter((c) => c.column === id) }))
})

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
  actionError.value = false
  editing.value = card
}

function onEditError(message: string) {
  actionMessage.value = message
  actionError.value = true
}

function openAdd() {
  actionError.value = false
  adding.value = true
}

/** The store keeps the write's results after its reload, so they are read from there. */
async function createOnBoard(input: Omit<NewTaskInput, 'calendar'>) {
  await board.create(input)
  return { results: board.results }
}

function onAdded() {
  adding.value = false
  draft.value = blank()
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
    <header class="page-head">
      <CalendarPicker @select="select" />
      <button v-if="calendar.names.length" type="button" class="primary" data-testid="new-task" @click="openAdd">New task</button>
    </header>

    <TaskAddDialog
      v-if="adding"
      v-model="draft"
      :names="names"
      :accounts="accounts.accounts"
      :create="createOnBoard"
      @close="adding = false"
      @added="onAdded"
      @error="onEditError"
      @start="actionError = false"
    />

    <TaskEditPanel
      v-if="editing"
      :key="`${editing.accountId}\u0000${editing.id}`"
      :card="editing"
      :names="names"
      :accounts="accounts.accounts"
      :update="board.update"
      :remove="board.remove"
      @close="editing = null"
      @error="onEditError"
      @start="actionError = false"
    />

    <div v-if="calendar.names.length" class="columns">
      <BoardColumn
        v-for="c in columns"
        :id="c.id"
        :key="c.id"
        :title="c.label"
        :cards="c.cards"
        :names="names"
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
