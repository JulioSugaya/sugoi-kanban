<script setup lang="ts">
import type { BoardCard } from '../api'

const props = defineProps<{ card: BoardCard }>()
const emit = defineEmits<{ (e: 'drag-start', card: BoardCard): void; (e: 'drag-end'): void }>()

function onDragStart(ev: DragEvent) {
  if (!props.card.tracked) {
    ev.preventDefault()
    return
  }
  ev.dataTransfer?.setData('text/plain', props.card.id)
  emit('drag-start', props.card)
}
</script>

<template>
  <article
    data-testid="task-card"
    class="task-card"
    :draggable="card.tracked ? 'true' : 'false'"
    :style="{ borderLeftStyle: 'solid', borderLeftWidth: '6px', borderLeftColor: card.color }"
    @dragstart="onDragStart"
    @dragend="emit('drag-end')"
  >
    <div class="title">{{ card.title }}</div>
    <div v-if="card.due" class="due">{{ card.due }}</div>
    <small v-if="!card.tracked" class="not-editable">not editable</small>
  </article>
</template>

<style scoped>
.task-card { border: 1px solid #ccc; padding: 6px 8px; margin-bottom: 6px; background: #fff; }
.due, .not-editable { color: #666; font-size: 0.8em; display: block; }
</style>
