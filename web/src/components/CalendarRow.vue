<script setup lang="ts">
import { nextTick, ref } from 'vue'
import type { CalendarSummary } from '../api'

const props = defineProps<{
  calendar: CalendarSummary
  error?: string
  busy: boolean
  /** Resolves to true when the name was accepted, which closes the field. */
  rename: (name: string) => Promise<boolean>
}>()
const emit = defineEmits<{ color: [color: string, input: HTMLInputElement]; delete: [] }>()

const editing = ref(false)
const name = ref('')
const field = ref<HTMLInputElement>()

async function open() {
  name.value = props.calendar.name
  editing.value = true
  await nextTick()
  field.value?.select()
}

async function save() {
  if (await props.rename(name.value)) editing.value = false
}

function onColor(e: Event) {
  const input = e.target as HTMLInputElement
  emit('color', input.value, input)
}
</script>

<template>
  <li class="item-row" data-testid="calendar-row">
    <input type="color" :value="calendar.color" :aria-label="`Color for ${calendar.name}`" @change="onColor" />
    <form v-if="editing" class="who" @submit.prevent="save">
      <input
        ref="field"
        v-model="name"
        data-testid="rename-input"
        :aria-label="`New name for ${calendar.name}`"
        @keydown.esc="editing = false"
      />
      <button type="submit" :disabled="busy">Save</button>
      <button type="button" @click="editing = false">Cancel</button>
    </form>
    <template v-else>
      <strong class="who">{{ calendar.name }}</strong>
      <button type="button" data-testid="rename" :disabled="busy" @click="open">Rename</button>
      <button type="button" class="danger" data-testid="delete" :disabled="busy" @click="emit('delete')">Delete</button>
    </template>
    <span v-if="error" class="error" role="alert">{{ error }}</span>
  </li>
</template>
