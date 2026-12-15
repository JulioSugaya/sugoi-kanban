<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import type { AccountResult } from '../api'
import { useAccountsStore } from '../stores/accounts'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import CalendarRow from '../components/CalendarRow.vue'

const DEFAULT_COLOR = '#0b66d8' // same as the API's
const TAKEN = 'There is already a calendar with that name.'

const store = useCalendarStore()
const accounts = useAccountsStore()
const board = useBoardStore()

const loadError = ref(false)
const createError = ref('')
const newName = ref('')
const newColor = ref(DEFAULT_COLOR)
const rowErrors = reactive<Record<string, string>>({})
/** One change at a time: names are the calendars' identity, so overlapping changes could hit the wrong one. */
const busy = ref(false)

onMounted(async () => {
  await Promise.all([
    accounts.load().catch(() => undefined),
    store.loadNames().catch(() => {
      loadError.value = true
    }),
  ])
})

const isTaken = (name: string, except?: string) =>
  store.names.some((n) => n !== except && n.toLowerCase() === name.toLowerCase())

/** Names the accounts that failed; empty when all succeeded. Never shows server text. */
function describe(results: AccountResult[]): string {
  const failed = results
    .filter((r) => !r.ok)
    .map((r) => accounts.accounts.find((a) => a.id === r.accountId)?.email ?? r.accountId)
  if (!failed.length) return ''
  return `${failed.length > 1 ? 'Accounts' : 'Account'} ${failed.join(', ')} could not be updated.`
}

const retry = (message: string) => message && `${message} Try again.`

/** Runs one change unless another is still running. Returns whether it ran without an exception. */
async function change(run: () => Promise<void>, onError: () => void): Promise<boolean> {
  if (busy.value) return false
  busy.value = true
  try {
    await run()
    return true
  } catch {
    onError()
    return false
  } finally {
    busy.value = false
  }
}

async function create() {
  const name = newName.value.trim()
  if (!name) return
  createError.value = isTaken(name) ? TAKEN : ''
  if (createError.value) return
  await change(
    async () => {
      createError.value = describe(await store.create(name, newColor.value))
      // When every account failed nothing was saved: keep what was typed.
      if (store.names.includes(name)) newName.value = ''
    },
    () => (createError.value = 'Could not create the calendar.'),
  )
}

async function rename(old: string, typed: string): Promise<boolean> {
  const name = typed.trim()
  rowErrors[old] = !name ? 'Enter a name.' : isTaken(name, old) ? TAKEN : ''
  if (rowErrors[old]) return false
  let accepted = false
  await change(
    async () => {
      const results = await store.rename(old, name)
      accepted = !results.length || results.some((r) => r.ok)
      if (accepted && board.calendar === old) board.calendar = name
      rowErrors[accepted ? name : old] = retry(describe(results))
    },
    () => (rowErrors[old] = 'Could not rename the calendar.'),
  )
  return accepted
}

async function remove(name: string) {
  const question = `Delete "${name}"?\n\nThe list and all its tasks, including any added directly in Google Tasks, are permanently deleted from every linked account.`
  if (busy.value || !window.confirm(question)) return
  rowErrors[name] = ''
  await change(
    async () => {
      rowErrors[name] = retry(describe(await store.remove(name)))
      if (board.calendar === name && !store.names.includes(name)) board.calendar = ''
    },
    () => (rowErrors[name] = 'Could not delete the calendar.'),
  )
}

async function changeColor(name: string, color: string, input: HTMLInputElement) {
  rowErrors[name] = ''
  const done = await change(
    () => store.setColor(name, color),
    () => (rowErrors[name] = 'Could not change the color.'),
  )
  // The store keeps the old color on failure, so Vue will not re-render the swatch: reset it by hand.
  if (!done) input.value = store.calendars.find((c) => c.name === name)?.color ?? input.value
}
</script>

<template>
  <main>
    <header class="page-head">
      <h1>Manage calendars</h1>
      <form data-testid="create-form" @submit.prevent="create">
        <input v-model="newName" data-testid="new-calendar" placeholder="New calendar name" aria-label="New calendar name" />
        <input v-model="newColor" data-testid="new-calendar-color" type="color" aria-label="New calendar color" />
        <button type="submit" :disabled="busy">Create</button>
      </form>
    </header>
    <p v-if="loadError" role="alert">Could not load the calendars.</p>
    <p v-if="createError" role="alert">{{ createError }}</p>
    <ul class="item-list">
      <CalendarRow
        v-for="c in store.calendars"
        :key="c.name"
        :calendar="c"
        :error="rowErrors[c.name]"
        :busy="busy"
        :rename="(name) => rename(c.name, name)"
        @color="(color, el) => changeColor(c.name, color, el)"
        @delete="remove(c.name)"
      />
    </ul>
  </main>
</template>
