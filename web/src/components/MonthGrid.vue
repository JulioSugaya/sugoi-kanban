<script setup lang="ts">
import { computed } from 'vue'
import type { BoardCard } from '../api'

const props = defineProps<{ year: number; month: number; days: Record<string, BoardCard[]> }>()

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_CHIPS = 3

const cells = computed(() => {
  const count = new Date(props.year, props.month, 0).getDate()
  const lead = (new Date(props.year, props.month - 1, 1).getDay() + 6) % 7
  const total = Math.ceil((lead + count) / 7) * 7
  const mm = String(props.month).padStart(2, '0')
  return Array.from({ length: total }, (_, i) => {
    const day = i - lead + 1
    if (day < 1 || day > count) return { key: `b${i}`, day: 0, date: '', cards: [] as BoardCard[] }
    const date = `${String(props.year).padStart(4, '0')}-${mm}-${String(day).padStart(2, '0')}`
    return { key: date, day, date, cards: props.days[date] ?? [] }
  })
})
</script>

<template>
  <div class="month-grid" data-testid="month-grid">
    <div v-for="w in WEEKDAYS" :key="w" class="weekday" data-testid="weekday">{{ w }}</div>
    <div
      v-for="c in cells"
      :key="c.key"
      class="cell"
      :class="{ blank: !c.day }"
      data-testid="cell"
    >
      <template v-if="c.day">
        <span class="num">{{ c.day }}</span>
        <div :data-testid="`day-${c.date}`">
          <div
            v-for="card in c.cards.slice(0, MAX_CHIPS)"
            :key="`${card.accountId}:${card.id}`"
            class="chip"
            data-testid="chip"
            :style="{ backgroundColor: card.color }"
          >{{ card.title }}</div>
          <div v-if="c.cards.length > MAX_CHIPS" class="more">+{{ c.cards.length - MAX_CHIPS }} more</div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.month-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; }
.cell { min-height: 80px; border: 1px solid var(--color-border); padding: 2px; }
.cell.blank { border-color: transparent; }
.chip { font-size: 12px; padding: 1px 4px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more { font-size: 12px; }
</style>
