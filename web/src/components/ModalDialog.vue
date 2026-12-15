<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

/** Render with v-if: it opens when mounted. `side` docks it to the right edge instead of the center. */
defineProps<{ title: string; side?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const dialog = ref<HTMLDialogElement>()
const titleId = useId()

onMounted(() => {
  const el = dialog.value!
  // showModal traps focus and makes the page behind inert; jsdom does not have it.
  if (typeof el.showModal === 'function') el.showModal()
  else el.setAttribute('open', '')
})

// Closing before removal gives focus back to whatever opened the dialog.
onBeforeUnmount(() => dialog.value?.close?.())
</script>

<template>
  <dialog
    ref="dialog"
    class="modal"
    :class="{ side }"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @mousedown.self="emit('close')"
  >
    <div class="modal-body">
      <header class="modal-head">
        <h2 :id="titleId">{{ title }}</h2>
        <button type="button" class="ghost" data-testid="dialog-close" aria-label="Close" @click="emit('close')">&times;</button>
      </header>
      <slot />
    </div>
  </dialog>
</template>
