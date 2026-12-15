<script lang="ts">
import type { ColumnId } from '../api'

/** What the add and edit forms edit. `due` is YYYY-MM-DD or empty; `assignee` is an account id. */
export interface TaskDraft {
  title: string
  description: string
  due: string
  column: ColumnId
  assignee: string
}
</script>

<script setup lang="ts">
import { COLUMNS } from '../../../shared/status'
import { COLUMN_LABELS } from '../columns'

/** The fields shared by both forms; `prefix` names the test hooks. */
defineProps<{ prefix: 'new' | 'edit'; names: Record<string, string>; titleMissing: boolean; assigneeMissing: boolean }>()
const draft = defineModel<TaskDraft>({ required: true })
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
  <label>
    Status
    <select v-model="draft.column" :data-testid="`${prefix}-column`">
      <option v-for="id in COLUMNS" :key="id" :value="id">{{ COLUMN_LABELS[id] }}</option>
    </select>
  </label>
</template>
