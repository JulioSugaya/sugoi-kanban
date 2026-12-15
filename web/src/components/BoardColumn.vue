<script setup lang="ts">
import type { BoardCard, ColumnId } from '../api'
import TaskCard from './TaskCard.vue'

defineProps<{ id: ColumnId; title: string; cards: BoardCard[]; names: Record<string, string> }>()
const emit = defineEmits<{
  (e: 'drop-card', column: ColumnId): void
  (e: 'drag-start', card: BoardCard): void
  (e: 'drag-end'): void
  (e: 'select', card: BoardCard): void
}>()
</script>

<template>
  <section data-testid="column" class="column" :class="`status-${id}`" @dragover.prevent @drop.prevent="emit('drop-card', id)">
    <header class="column-head">
      <h2 data-testid="column-title">{{ title }}</h2>
      <span class="count" data-testid="column-count">{{ cards.length }}</span>
    </header>
    <TaskCard
      v-for="c in cards"
      :key="`${c.accountId}\u0000${c.id}`"
      :card="c"
      :assignee="names[c.accountId] ?? ''"
      @drag-start="emit('drag-start', $event)"
      @drag-end="emit('drag-end')"
      @select="emit('select', $event)"
    />
  </section>
</template>
