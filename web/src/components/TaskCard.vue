<script setup lang="ts">
import { computed } from 'vue'
import type { BoardCard } from '../api'
import { readableText } from '../colors'
import { unitLabel } from './TaskFields.vue'
import { formatDue } from '../dates'

const props = defineProps<{ card: BoardCard; assignee: string }>()
const emit = defineEmits<{ (e: 'drag-start', card: BoardCard): void; (e: 'drag-end'): void; (e: 'select', card: BoardCard): void }>()

/** "Repeats every week", or "Repeats every 2 weeks". */
const repeatTitle = computed(() => {
  const { repeat, repeatEvery: n = 1 } = props.card
  if (!repeat) return ''
  return `Repeats every ${n > 1 ? `${n} ${unitLabel(repeat, n)}` : unitLabel(repeat, n)}`
})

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
    :style="{ borderLeftColor: card.color }"
    :draggable="card.tracked ? 'true' : 'false'"
    :tabindex="card.tracked ? 0 : undefined"
    :role="card.tracked ? 'button' : undefined"
    @click="onSelect"
    @keydown.enter.self="onSelect"
    @dragstart="onDragStart"
    @dragend="emit('drag-end')"
  >
    <div class="title">{{ card.title }}</div>
    <p v-if="card.description" class="description">{{ card.description }}</p>
    <div class="meta">
      <span
        class="assignee"
        data-testid="assignee"
        :style="{ backgroundColor: card.color, color: readableText(card.color) }"
      >{{ assignee }}</span>
      <span v-if="card.due" class="due">{{ formatDue(card.due) }}</span>
      <span v-if="card.repeat" class="repeat" data-testid="repeat-mark" :title="repeatTitle">↻</span>
      <small v-if="!card.tracked" class="not-editable">not editable</small>
    </div>
  </article>
</template>
