<script setup lang="ts">
import { computed } from 'vue'
import type { BoardCard } from '../api'
import { readableText } from '../colors'
import { formatDue } from '../dates'

const props = defineProps<{ year: number; month: number; days: Record<string, BoardCard[]>; color: string }>()
const emit = defineEmits<{
  /** A task the app can edit was chosen. */
  select: [card: BoardCard]
  /** "+N more" of a day (YYYY-MM-DD) was chosen. */
  more: [date: string]
  /** A new task for a day (YYYY-MM-DD) was asked for. */
  add: [date: string]
}>()

/** A click on a day's empty space adds a task; one on a task or on "+N more" is theirs. */
function onCell(e: MouseEvent, date: string) {
  if (!date || (e.target as Element).closest('.chip, .more')) return
  emit('add', date)
}

const label = (card: BoardCard) => (card.repeat ? `↻ ${card.title}` : card.title)

/** A chip in its account color; a done one gets a pale version of it from the stylesheet, with normal text. */
const chipStyle = (card: BoardCard) =>
  card.column === 'done' ? { '--chip-color': card.color } : { backgroundColor: card.color, color: readableText(card.color) }

const pad = (n: number) => String(n).padStart(2, '0')

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_CHIPS = 3

const cells = computed(() => {
  const count = new Date(props.year, props.month, 0).getDate()
  const lead = (new Date(props.year, props.month - 1, 1).getDay() + 6) % 7
  const total = Math.ceil((lead + count) / 7) * 7
  const mm = String(props.month).padStart(2, '0')
  // The device's date; read again whenever the month shown changes.
  const now = new Date()
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  return Array.from({ length: total }, (_, i) => {
    const day = i - lead + 1
    if (day < 1 || day > count) return { key: `b${i}`, day: 0, date: '', cards: [] as BoardCard[], today: false }
    const date = `${String(props.year).padStart(4, '0')}-${mm}-${String(day).padStart(2, '0')}`
    return { key: date, day, date, cards: props.days[date] ?? [], today: date === today }
  })
})
</script>

<template>
  <div class="month-grid" data-testid="month-grid">
    <div
      v-for="w in WEEKDAYS"
      :key="w"
      class="weekday"
      data-testid="weekday"
      :style="{ backgroundColor: color, color: readableText(color) }"
    >{{ w }}</div>
    <div
      v-for="c in cells"
      :key="c.key"
      class="cell"
      :class="{ blank: !c.day, today: c.today }"
      :aria-current="c.today ? 'date' : undefined"
      data-testid="cell"
      @click="onCell($event, c.date)"
    >
      <template v-if="c.day">
        <button
          type="button"
          class="num"
          :data-testid="`add-${c.date}`"
          :aria-label="`Add a task on ${formatDue(c.date)}`"
          @click.stop="emit('add', c.date)"
        >{{ c.day }}</button>
        <div :data-testid="`day-${c.date}`">
          <template v-for="card in c.cards.slice(0, MAX_CHIPS)" :key="`${card.accountId}:${card.id}`">
            <!-- Only tasks the app created can be edited; the others are shown but do not open. -->
            <button
              v-if="card.tracked"
              type="button"
              class="chip"
              :class="{ done: card.column === 'done' }"
              data-testid="chip"
              :title="card.title"
              :style="chipStyle(card)"
              @click="emit('select', card)"
            >{{ label(card) }}</button>
            <div
              v-else
              class="chip"
              :class="{ done: card.column === 'done' }"
              data-testid="chip"
              :title="card.title"
              :style="chipStyle(card)"
            >{{ label(card) }}</div>
          </template>
          <button
            v-if="c.cards.length > MAX_CHIPS"
            type="button"
            class="more"
            data-testid="more"
            @click="emit('more', c.date)"
          >+{{ c.cards.length - MAX_CHIPS }} more</button>
        </div>
      </template>
    </div>
  </div>
</template>
