<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { COLUMNS } from '../../../shared/status'
import type { BoardCard, ColumnId } from '../api'
import { COLUMN_LABELS } from '../columns'
import { onBoard } from '../boardFilter'
import { displayNames } from '../names'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import { useAccountsStore } from '../stores/accounts'
import CalendarPicker from '../components/CalendarPicker.vue'
import BoardColumn from '../components/BoardColumn.vue'
import ModalDialog from '../components/ModalDialog.vue'
import TaskFields, { type TaskDraft } from '../components/TaskFields.vue'

const board = useBoardStore()
const calendar = useCalendarStore()
const accounts = useAccountsStore()

const dragging = ref<BoardCard | null>(null)
const loadError = ref(false)
const actionError = ref(false)
const actionMessage = ref('That change could not be saved.')

/** A save is running; a second submit is ignored so it cannot write twice. */
const saving = ref(false)
/** The last save was rejected by every account it went to, so nothing changed and the form stays open. */
const rejected = ref(false)
const titleMissing = ref(false)
const assigneeMissing = ref(false)

const editing = ref<(TaskDraft & { id: string }) | null>(null)
const adding = ref(false)
const blank = (): TaskDraft => ({ title: '', description: '', due: '', column: 'todo', assignee: '', repeat: '' })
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

function resetMessages() {
  titleMissing.value = false
  assigneeMissing.value = false
  actionError.value = false
  rejected.value = false
}

function openEdit(card: BoardCard) {
  resetMessages()
  editing.value = {
    id: card.id,
    title: card.title,
    description: card.description ?? '',
    due: (card.due ?? '').slice(0, 10),
    column: card.column,
    assignee: card.accountId,
    repeat: card.repeat ?? '',
  }
}

function openAdd() {
  resetMessages()
  if (!names.value[draft.value.assignee]) draft.value.assignee = accounts.accounts[0]?.id ?? ''
  adding.value = true
}

/** Validates the draft and runs `write`. True when at least one account took it, i.e. the form can close. */
async function save(d: TaskDraft, write: (title: string) => Promise<void>): Promise<boolean> {
  if (saving.value) return false
  resetMessages()
  const title = d.title.trim()
  titleMissing.value = !title
  assigneeMissing.value = !d.assignee
  if (!title || !d.assignee) return false
  actionMessage.value = 'That change could not be saved.'
  saving.value = true
  try {
    await write(title)
    rejected.value = board.results.length > 0 && !board.results.some((r) => r.ok)
    return !rejected.value
  } catch {
    actionError.value = true
    return false
  } finally {
    saving.value = false
  }
}

async function submitEdit() {
  const e = editing.value
  if (!e) return
  const saved = await save(e, (title) =>
    board.update(e.id, {
      title,
      description: e.description,
      due: e.due || null,
      column: e.column,
      assignee: e.assignee,
      repeat: e.repeat || null,
    }),
  )
  // Another card may have been opened meanwhile.
  if (saved && editing.value === e) editing.value = null
}

async function submit() {
  const d = draft.value
  const saved = await save(d, (title) =>
    board.create({
      title,
      ...(d.description.trim() ? { description: d.description } : {}),
      ...(d.due ? { due: d.due } : {}),
      column: d.column,
      assignee: d.assignee,
      ...(d.repeat && d.due ? { repeat: d.repeat } : {}),
    }),
  )
  if (!saved) return
  adding.value = false
  draft.value = blank()
}

async function deleteEditing() {
  const e = editing.value
  if (!e) return
  if (!window.confirm(`Delete "${e.title}"? It is also deleted from Google Tasks.`)) return
  actionError.value = false
  actionMessage.value = 'That task could not be deleted.'
  try {
    await board.remove(e.id)
    editing.value = null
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
    <header class="page-head">
      <CalendarPicker @select="select" />
      <button v-if="calendar.names.length" type="button" class="primary" data-testid="new-task" @click="openAdd">New task</button>
    </header>

    <ModalDialog v-if="adding" title="New task" @close="adding = false">
      <form class="stacked" @submit.prevent="submit">
        <TaskFields
          v-model="draft"
          prefix="new"
          :names="names"
          :title-missing="titleMissing"
          :assignee-missing="assigneeMissing"
        />
        <p v-if="actionError" role="alert">{{ actionMessage }}</p>
        <template v-if="rejected">
          <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
        </template>
        <div class="actions">
          <button type="submit" :disabled="saving">Add</button>
          <button type="button" @click="adding = false">Cancel</button>
        </div>
      </form>
    </ModalDialog>

    <ModalDialog v-if="editing" title="Edit task" side @close="editing = null">
      <form data-testid="edit-form" class="stacked" @submit.prevent="submitEdit">
        <TaskFields
          v-model="editing"
          prefix="edit"
          :names="names"
          :title-missing="titleMissing"
          :assignee-missing="assigneeMissing"
        />
        <p v-if="actionError" role="alert">{{ actionMessage }}</p>
        <template v-if="rejected">
          <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
        </template>
        <div class="actions">
          <button type="submit" :disabled="saving">Save</button>
          <button type="button" data-testid="edit-cancel" @click="editing = null">Cancel</button>
          <button type="button" class="danger" data-testid="edit-delete" @click="deleteEditing">Delete</button>
        </div>
      </form>
    </ModalDialog>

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
