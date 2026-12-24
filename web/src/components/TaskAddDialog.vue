<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AccountResult, AccountSummary, NewTaskInput } from '../api'
import ModalDialog from './ModalDialog.vue'
import TaskFields, { repeatEveryValid, type TaskDraft } from './TaskFields.vue'

/**
 * The New task form. The screen owns the draft (v-model), so closing the form by accident loses nothing, and passes
 * its own create, so it decides which calendar gets the task and what to reload afterwards.
 */
const props = defineProps<{
  names: Record<string, string>
  accounts: AccountSummary[]
  create: (input: Omit<NewTaskInput, 'calendar'>) => Promise<{ results: AccountResult[] }>
}>()
const emit = defineEmits<{
  close: []
  /** At least one account took the task; the screen closes the form and starts a fresh draft. */
  added: []
  /** A write failed; the screen may show the same message outside the form. */
  error: [message: string]
  /** A write is starting; the screen clears messages left by an earlier one. */
  start: []
}>()
const draft = defineModel<TaskDraft>({ required: true })

if (!props.names[draft.value.assignee]) draft.value = { ...draft.value, assignee: props.accounts[0]?.id ?? '' }

/** A save is running; a second submit is ignored so it cannot write twice. */
const saving = ref(false)
const titleMissing = ref(false)
const assigneeMissing = ref(false)
const repeatEveryInvalid = ref(false)
const errorMessage = ref('')
/** Results of a write that every account rejected: nothing was added, so the form stays open. */
const rejected = ref<AccountResult[]>([])

const failures = computed(() =>
  rejected.value.map((r) => `Account ${props.accounts.find((a) => a.id === r.accountId)?.email ?? r.accountId} could not be updated.`),
)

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
    const { results } = await props.create({
      title,
      ...(d.description.trim() ? { description: d.description } : {}),
      ...(d.due ? { due: d.due } : {}),
      column: d.column,
      assignee: d.assignee,
      ...(d.repeat && d.due ? { repeat: d.repeat, repeatEvery: d.repeatEvery as number } : {}),
    })
    if (results.length > 0 && !results.some((r) => r.ok)) rejected.value = results.filter((r) => !r.ok)
    else emit('added')
  } catch {
    errorMessage.value = 'That change could not be saved.'
    emit('error', errorMessage.value)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ModalDialog title="New task" @close="emit('close')">
    <form class="stacked" @submit.prevent="submit">
      <TaskFields
        v-model="draft"
        prefix="new"
        :names="names"
        :title-missing="titleMissing"
        :assignee-missing="assigneeMissing"
        :repeat-every-invalid="repeatEveryInvalid"
      />
      <p v-if="errorMessage" role="alert">{{ errorMessage }}</p>
      <p v-for="f in failures" :key="f" role="alert">{{ f }}</p>
      <div class="actions">
        <button type="submit" :disabled="saving">Add</button>
        <button type="button" @click="emit('close')">Cancel</button>
      </div>
    </form>
  </ModalDialog>
</template>
