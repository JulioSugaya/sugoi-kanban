<script setup lang="ts">
import type { BoardCard, ColumnId } from '../api'
import TaskCard from './TaskCard.vue'

defineProps<{ id: ColumnId; title: string; cards: BoardCard[] }>()
const emit = defineEmits<{
  (e: 'drop-card', column: ColumnId): void
  (e: 'drag-start', card: BoardCard): void
  (e: 'drag-end'): void
  (e: 'select', card: BoardCard): void
}>()
</script>

<template>
  <section data-testid="column" class="column" @dragover.prevent @drop.prevent="emit('drop-card', id)">
    <h2 data-testid="column-title">{{ title }}</h2>
    <TaskCard
      v-for="c in cards"
      :key="`${c.accountId}\u0000${c.id}`"
      :card="c"
      @drag-start="emit('drag-start', $event)"
      @drag-end="emit('drag-end')"
      @select="emit('select', $event)"
    />
  </section>
</template>

<style scoped>
</style>
