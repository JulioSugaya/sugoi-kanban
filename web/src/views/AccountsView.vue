<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import * as api from '../api'
import { redirect } from '../navigate'
import { useAccountsStore } from '../stores/accounts'
import { useBoardStore } from '../stores/board'
import { useCalendarStore } from '../stores/calendar'
import AccountRow from '../components/AccountRow.vue'

const store = useAccountsStore()
const board = useBoardStore()
const calendar = useCalendarStore()

const loadError = ref('')
const pageError = ref('')
const rowErrors = reactive<Record<string, string>>({})
const busy = ref(false)
/** Account ids with a delete or color change in flight; a second action for the same id is ignored. */
const pending = reactive(new Set<string>())

onMounted(async () => {
  try {
    await store.load()
  } catch {
    loadError.value = 'Could not load accounts'
  }
})

async function startOauth() {
  if (busy.value) return
  busy.value = true
  pageError.value = ''
  try {
    const { url } = await api.oauthStart()
    pageError.value = ''
    redirect(url)
  } catch {
    pageError.value = 'Could not start the Google sign-in'
  } finally {
    busy.value = false
  }
}

async function changeColor(id: string, color: string, input: HTMLInputElement) {
  if (pending.has(id)) {
    input.value = store.accounts.find((a) => a.id === id)?.color ?? input.value
    return
  }
  pending.add(id)
  rowErrors[id] = ''
  try {
    await store.setColor(id, color)
    pageError.value = ''
  } catch {
    // The store keeps the old color on failure, so Vue will not re-render the swatch: reset it by hand.
    input.value = store.accounts.find((a) => a.id === id)?.color ?? input.value
    rowErrors[id] = 'Could not change the color'
  } finally {
    pending.delete(id)
  }
}

async function remove(id: string) {
  if (pending.has(id)) return
  const email = store.accounts.find((a) => a.id === id)?.email ?? 'this account'
  if (!window.confirm(`Remove ${email}? Its tasks will stop appearing on the board.`)) return
  pending.add(id)
  rowErrors[id] = ''
  try {
    await store.remove(id)
  } catch {
    rowErrors[id] = 'Could not delete the account'
    return
  } finally {
    pending.delete(id)
  }
  delete rowErrors[id]
  pageError.value = ''
  // Cards of the removed account must go away; a failed reload must not look like a failed delete.
  try {
    if (board.calendar) await board.load(board.calendar)
    if (calendar.selected) {
      const now = new Date()
      await calendar.loadMonth(now.getFullYear(), now.getMonth() + 1)
    }
  } catch {
    pageError.value = 'Account deleted, but the board could not be refreshed'
  }
}
</script>

<template>
  <header class="app-header">
    <RouterLink to="/board">Board</RouterLink>
    <RouterLink to="/calendar">Calendar</RouterLink>
    <h1>Accounts</h1>
  </header>
  <main>
    <p v-if="loadError" class="error" role="alert">{{ loadError }}</p>
    <p v-if="pageError" class="error" role="alert">{{ pageError }}</p>
    <ul class="accounts">
      <AccountRow
        v-for="a in store.accounts"
        :key="a.id"
        :account="a"
        :error="rowErrors[a.id]"
        @color="(c, el) => changeColor(a.id, c, el)"
        @delete="remove(a.id)"
        @reconnect="startOauth"
      />
    </ul>
    <button type="button" data-test="add" :disabled="busy" @click="startOauth">Add account</button>
  </main>
</template>
