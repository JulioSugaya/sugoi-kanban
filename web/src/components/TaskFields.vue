<script lang="ts">
import type { ColumnId, Repeat } from '../api'

/** What the add and edit forms edit. `due` is YYYY-MM-DD or empty; `assignee` is an account id. */
export interface TaskDraft {
  title: string
  description: string
  due: string
  column: ColumnId
  assignee: string
  /** Empty when the task does not repeat. */
  repeat: '' | Repeat
  /** Each step of the series in units of `repeat`; '' while the number field is empty. */
  repeatEvery: number | ''
}

const UNITS: Record<Repeat, string> = { day: 'day', week: 'week', month: 'month', year: 'year' }
export const REPEAT_UNITS = Object.keys(UNITS) as Repeat[]

/** "week" for 1, "weeks" for more; anything that is not yet a number reads as 1. */
export function unitLabel(unit: Repeat, n: number | ''): string {
  return typeof n === 'number' && n > 1 ? `${UNITS[unit]}s` : UNITS[unit]
}

export const REPEAT_EVERY_MESSAGE = 'Repeat every needs a number from 1 to 99.'

/** True when the task does not repeat, or repeats every whole number of units from 1 to 99. */
export function repeatEveryValid(d: TaskDraft): boolean {
  const n = d.repeatEvery
  return !d.repeat || (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 99)
}
</script>

<script setup lang="ts">
import { watch } from 'vue'
import { COLUMNS } from '../../../shared/status'
import { COLUMN_LABELS } from '../columns'

/** The fields shared by both forms; `prefix` names the test hooks. */
defineProps<{
  prefix: 'new' | 'edit'
  names: Record<string, string>
  titleMissing: boolean
  assigneeMissing: boolean
  /** Set by the form after a save attempt with a repeat number outside 1 to 99. */
  repeatEveryInvalid?: boolean
}>()
const draft = defineModel<TaskDraft>({ required: true })

// A repeat counts from the due date, so it goes when the due date goes.
watch(
  () => draft.value.due,
  (due) => {
    if (!due) draft.value = { ...draft.value, repeat: '', repeatEvery: 1 }
  },
)
</script>

<template>
  <label>Title <input v-model="draft.title" :data-testid="`${prefix}-title`" autofocus /></label>
  <span v-if="titleMissing" role="alert">Title is required.</span>
  <label>
    Description
    <textarea v-model="draft.description" :data-testid="`${prefix}-description`" rows="4" maxlength="8192" />
  </label>
  <label>
    Assignee
    <select v-model="draft.assignee" :data-testid="`${prefix}-assignee`">
      <option v-for="(name, id) in names" :key="id" :value="id">{{ name }}</option>
    </select>
  </label>
  <span v-if="assigneeMissing" role="alert">Choose an assignee. If the list is empty, add an account first.</span>
  <label>Due date <input v-model="draft.due" :data-testid="`${prefix}-due`" type="date" /></label>
  <div class="field-group" role="group" :aria-labelledby="`${prefix}-repeat-label`">
    <span :id="`${prefix}-repeat-label`" class="group-label">Repeat every</span>
    <div class="repeat-every">
      <input
        v-model.number="draft.repeatEvery"
        type="number"
        min="1"
        max="99"
        step="1"
        aria-label="How many"
        :data-testid="`${prefix}-repeat-every`"
        :aria-invalid="repeatEveryInvalid || undefined"
        :aria-describedby="repeatEveryInvalid ? `${prefix}-repeat-every-error` : undefined"
        :disabled="!draft.due || !draft.repeat"
      />
      <select v-model="draft.repeat" aria-label="Unit" :data-testid="`${prefix}-repeat`" :disabled="!draft.due">
        <option value="">Does not repeat</option>
        <option v-for="u in REPEAT_UNITS" :key="u" :value="u">{{ unitLabel(u, draft.repeatEvery) }}</option>
      </select>
    </div>
  </div>
  <span v-if="repeatEveryInvalid" :id="`${prefix}-repeat-every-error`" role="alert">{{ REPEAT_EVERY_MESSAGE }}</span>
  <label>
    Status
    <select v-model="draft.column" :data-testid="`${prefix}-column`">
      <option v-for="id in COLUMNS" :key="id" :value="id">{{ COLUMN_LABELS[id] }}</option>
    </select>
  </label>
</template>
