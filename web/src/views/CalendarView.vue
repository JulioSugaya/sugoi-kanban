<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import * as api from '../api'
import type { AccountResult, BoardCard, NewTaskInput, TaskPatch } from '../api'
import { formatDue } from '../dates'
import { displayNames } from '../names'
import { useCalendarStore } from '../stores/calendar'
import { useAccountsStore } from '../stores/accounts'
import CalendarPicker from '../components/CalendarPicker.vue'
import MonthGrid from '../components/MonthGrid.vue'
import ModalDialog from '../components/ModalDialog.vue'
import TaskEditPanel from '../components/TaskEditPanel.vue'
import TaskAddDialog from '../components/TaskAddDialog.vue'
import type { TaskDraft } from '../components/TaskFields.vue'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const calendar = useCalendarStore()
const accounts = useAccountsStore()

const now = new Date()
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const loadError = ref(false)

const title = computed(() => `${MONTHS[month.value - 1]} ${year.value}`)
const names = computed(() => displayNames(accounts.accounts))

/** The task in the edit panel, if any. */
const editing = ref<BoardCard | null>(null)
/** The day (YYYY-MM-DD) whose full task list is open, if any. */
const dayList = ref('')
const dayCards = computed(() => calendar.days[dayList.value] ?? [])

const adding = ref(false)
const blank = (): TaskDraft => ({ title: '', description: '', due: '', column: 'todo', assignee: '', repeat: '', repeatEvery: 1 })
/** Kept while the form is closed, so closing it by accident loses nothing. */
const draft = ref<TaskDraft>(blank())

/** The due date a day click put in the draft; New task takes it out again, but not a date typed by hand. */
let dayDue = ''

/** Opens the New task form; from a day, with that day as the due date. Only one dialog is open at a time. */
function openAdd(date?: string) {
  if (date) draft.value = { ...draft.value, due: date }
  else if (dayDue && draft.value.due === dayDue) draft.value = { ...draft.value, due: '' }
  dayDue = date ?? ''
  editing.value = null
  dayList.value = ''
  adding.value = true
}

function onAdded() {
  adding.value = false
  draft.value = blank()
}

function openFromList(card: BoardCard) {
  dayList.value = ''
  editing.value = card
}

/** Results of the last save or delete; the month reload does not replace them. */
const writeResults = ref<AccountResult[]>([])

// Writes go straight to the API; afterwards the month shown is loaded again, so moved tasks land where they belong.
async function afterWrite(res: { results: AccountResult[] }) {
  writeResults.value = res.results
  await load()
  return res
}

const create = async (input: Omit<NewTaskInput, 'calendar'>) =>
  afterWrite(await api.createTask({ ...input, calendar: calendar.selected }))
const update = async (localId: string, patch: TaskPatch) => afterWrite(await api.updateTask(localId, patch))
const remove = async (localId: string) => afterWrite(await api.deleteTask(localId))

const emailOf = (id: string) => accounts.accounts.find((a) => a.id === id)?.email ?? id
const failures = computed(() => [
  ...calendar.results.filter((r) => !r.ok).map((r) => `Account ${emailOf(r.accountId)} could not be read.`),
  ...writeResults.value.filter((r) => !r.ok).map((r) => `Account ${emailOf(r.accountId)} could not be updated.`),
])

async function load() {
  loadError.value = false
  try {
    await calendar.loadMonth(year.value, month.value)
  } catch {
    loadError.value = true
  }
}

async function step(delta: number) {
  const d = new Date(year.value, month.value - 1 + delta, 1)
  year.value = d.getFullYear()
  month.value = d.getMonth() + 1
  await load()
}

async function select(name: string) {
  calendar.selected = name
  await load()
}

onMounted(async () => {
  await Promise.all([
    accounts.load().catch(() => undefined),
    calendar.loadNames().catch(() => {
      loadError.value = true
    }),
  ])
  if (calendar.selected) await load()
})
</script>

<template>
  <main class="calendar-view">
    <header class="page-head">
      <CalendarPicker @select="select" />
      <button v-if="calendar.names.length" type="button" class="primary" data-testid="new-task" @click="openAdd()">New task</button>
    </header>

    <template v-if="calendar.names.length">
      <div class="nav">
        <button type="button" data-testid="prev-month" aria-label="Previous month" @click="step(-1)">&lt;</button>
        <h2 data-testid="month-title">{{ title }}</h2>
        <button type="button" data-testid="next-month" aria-label="Next month" @click="step(1)">&gt;</button>
      </div>
      <MonthGrid
        :year="year"
        :month="month"
        :days="calendar.days"
        :color="calendar.selectedColor"
        @select="editing = $event"
        @more="dayList = $event"
        @add="openAdd"
      />
    </template>

    <ModalDialog v-if="dayList" :title="formatDue(dayList)" @close="dayList = ''">
      <ul class="day-list" data-testid="day-list">
        <li v-for="card in dayCards" :key="`${card.accountId}:${card.id}`">
          <button
            type="button"
            class="chip"
            :class="{ done: card.column === 'done' }"
            data-testid="day-task"
            :disabled="!card.tracked"
            :style="{ borderLeftColor: card.color }"
            @click="openFromList(card)"
          >{{ card.repeat ? `↻ ${card.title}` : card.title }}</button>
        </li>
      </ul>
    </ModalDialog>

    <TaskAddDialog
      v-if="adding"
      v-model="draft"
      :names="names"
      :accounts="accounts.accounts"
      :create="create"
      @close="adding = false"
      @added="onAdded"
      @start="writeResults = []"
    />

    <TaskEditPanel
      v-if="editing"
      :key="`${editing.accountId}:${editing.id}`"
      :card="editing"
      :names="names"
      :accounts="accounts.accounts"
      :update="update"
      :remove="remove"
      @close="editing = null"
      @start="writeResults = []"
    />

    <footer>
      <p v-if="loadError" role="alert">Could not load the calendar.</p>
      <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
    </footer>
  </main>
</template>
