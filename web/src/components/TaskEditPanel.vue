<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountResult, AccountSummary, BoardCard, TaskPatch } from '../api'
import ModalDialog from './ModalDialog.vue'
import TaskFields, { repeatEveryValid, type TaskDraft } from './TaskFields.vue'

/**
 * The side panel that edits or deletes one task. Each screen passes its own write operations, so it decides what to
 * reload afterwards. Render with v-if and a key per card: the draft is taken from the card when it mounts.
 */
const props = defineProps<{
  card: BoardCard
  names: Record<string, string>
  accounts: AccountSummary[]
  update: (localId: string, patch: TaskPatch) => Promise<{ results: AccountResult[] }>
  remove: (localId: string) => Promise<{ results: AccountResult[] }>
}>()
const emit = defineEmits<{
  close: []
  /** A write failed; the screen may show the same message outside the panel. */
  error: [message: string]
  /** A write is starting; the screen clears messages left by an earlier one. */
  start: []
}>()

const draft = ref<TaskDraft>({
  title: props.card.title,
  description: props.card.description ?? '',
  due: (props.card.due ?? '').slice(0, 10),
  column: props.card.column,
  assignee: props.card.accountId,
  repeat: props.card.repeat ?? '',
  repeatEvery: props.card.repeatEvery ?? 1,
})

/** A save is running; a second submit is ignored so it cannot write twice. */
const saving = ref(false)
const titleMissing = ref(false)
const assigneeMissing = ref(false)
const repeatEveryInvalid = ref(false)
const errorMessage = ref('')
/** Results of a write that every account rejected: nothing changed, so the panel stays open. */
const rejected = ref<AccountResult[]>([])

const failures = computed(() =>
  rejected.value.map((r) => `Account ${props.accounts.find((a) => a.id === r.accountId)?.email ?? r.accountId} could not be updated.`),
)

function fail(message: string) {
  errorMessage.value = message
  emit('error', message)
}

async function submit() {
  if (saving.value) return
  const d = draft.value
  errorMessage.value = ''
  rejected.value = []
  const title = d.title.trim()
  titleMissing.value = !title
  assigneeMissing.value = !d.assignee
  repeatEveryInvalid.value = !repeatEveryValid(d)
  if (!title || !d.assignee || repeatEveryInvalid.value) return
  saving.value = true
  emit('start')
  try {
    const { results } = await props.update(props.card.id, {
      title,
      description: d.description,
      due: d.due || null,
      column: d.column,
      assignee: d.assignee,
      repeat: d.repeat || null,
      ...(d.repeat ? { repeatEvery: d.repeatEvery as number } : {}),
    })
    closeUnlessRejected(results)
  } catch {
    fail('That change could not be saved.')
  } finally {
    saving.value = false
  }
}

/** When every account rejected the write nothing changed, so the panel stays open and names them. */
function closeUnlessRejected(results: AccountResult[]) {
  if (results.length > 0 && !results.some((r) => r.ok)) rejected.value = results.filter((r) => !r.ok)
  else emit('close')
}

async function deleteTask() {
  if (!window.confirm(`Delete "${draft.value.title}"? It is also deleted from Google Tasks.`)) return
  errorMessage.value = ''
  rejected.value = []
  emit('start')
  try {
    closeUnlessRejected((await props.remove(props.card.id)).results)
  } catch {
    fail('That task could not be deleted.')
  }
}
</script>

<template>
  <ModalDialog title="Edit task" side @close="emit('close')">
    <form data-testid="edit-form" class="stacked" @submit.prevent="submit">
      <TaskFields
        v-model="draft"
        prefix="edit"
        :names="names"
        :title-missing="titleMissing"
        :assignee-missing="assigneeMissing"
        :repeat-every-invalid="repeatEveryInvalid"
      />
      <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
      <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
      <div class="actions">
        <button type="submit" :disabled="saving">Save</button>
        <button type="button" data-testid="edit-cancel" @click="emit('close')">Cancel</button>
        <button type="button" class="danger" data-testid="edit-delete" @click="deleteTask">Delete</button>
      </div>
    </form>
  </ModalDialog>
</template>
