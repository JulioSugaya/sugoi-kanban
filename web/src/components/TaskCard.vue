<script setup lang="ts">
import type { BoardCard } from '../api'
import { formatDue } from '../dates'

const props = defineProps<{ card: BoardCard }>()
const emit = defineEmits<{ (e: 'drag-start', card: BoardCard): void; (e: 'drag-end'): void; (e: 'select', card: BoardCard): void }>()

function onSelect() {
  if (props.card.tracked) emit('select', props.card)
}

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
    :tabindex="card.tracked ? 0 : undefined"
    :role="card.tracked ? 'button' : undefined"
    @click="onSelect"
    @keydown.enter.self="onSelect"
    @dragstart="onDragStart"
    @dragend="emit('drag-end')"
  >
    <div class="title">{{ card.title }}</div>
    <div class="meta">
      <span class="account-dot" data-testid="account-dot" :style="{ backgroundColor: card.color }" />
      <span v-if="card.due" class="due">{{ formatDue(card.due) }}</span>
      <small v-if="!card.tracked" class="not-editable">not editable</small>
    </div>
  </article>
</template>
