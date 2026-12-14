<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useCalendarStore } from '../stores/calendar'
import { useAccountsStore } from '../stores/accounts'
import MonthGrid from '../components/MonthGrid.vue'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const calendar = useCalendarStore()
const accounts = useAccountsStore()

const now = new Date()
const year = ref(now.getFullYear())
const month = ref(now.getMonth() + 1)
const loadError = ref(false)
const createError = ref(false)
const newName = ref('')

const title = computed(() => `${MONTHS[month.value - 1]} ${year.value}`)

const failures = computed(() =>
  calendar.results
    .filter((r) => !r.ok)
    .map((r) => `Account ${accounts.accounts.find((a) => a.id === r.accountId)?.email ?? r.accountId} could not be read.`),
)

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

async function create() {
  const name = newName.value.trim()
  if (!name) return
  createError.value = false
  try {
    await calendar.create(name)
    newName.value = ''
  } catch {
    createError.value = true
    return
  }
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
      <p v-if="!calendar.names.length" data-testid="empty-note">
        Calendars are created with the form on this screen: enter a name and press Create.
      </p>
      <form @submit.prevent="create">
        <input v-model="newName" data-testid="new-calendar" placeholder="Calendar name" aria-label="New calendar name" />
        <button type="submit" data-testid="create-calendar">Create</button>
      </form>
    </header>

    <template v-if="calendar.names.length">
      <div class="nav">
        <button type="button" data-testid="prev-month" aria-label="Previous month" @click="step(-1)">&lt;</button>
        <h2 data-testid="month-title">{{ title }}</h2>
        <button type="button" data-testid="next-month" aria-label="Next month" @click="step(1)">&gt;</button>
      </div>
      <MonthGrid :year="year" :month="month" :days="calendar.days" />
    </template>

    <footer>
      <p v-if="loadError" role="alert">Could not load the calendar.</p>
      <p v-if="createError" role="alert">Could not create the calendar.</p>
      <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
    </footer>
  </main>
</template>

<style scoped>
.nav { display: flex; align-items: center; gap: 12px; }
</style>
