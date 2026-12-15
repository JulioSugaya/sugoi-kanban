<script setup lang="ts">
import { useCalendarStore } from '../stores/calendar'

/** The calendar choice that doubles as a page title. Without calendars, links to where they are created. */
const calendar = useCalendarStore()
const emit = defineEmits<{ select: [name: string] }>()
</script>

<template>
  <div v-if="calendar.names.length" class="calendar-picker">
    <span class="calendar-dot" data-testid="calendar-dot" :style="{ backgroundColor: calendar.selectedColor }" />
    <select
      data-testid="calendar-select"
      class="title-select"
      :value="calendar.selected"
      aria-label="Calendar"
      @change="emit('select', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="n in calendar.names" :key="n" :value="n">{{ n }}</option>
    </select>
  </div>
  <p v-else><RouterLink to="/calendars">Create a calendar first</RouterLink></p>
</template>
