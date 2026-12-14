<script setup lang="ts">
import type { AccountSummary } from '../api'

defineProps<{ account: AccountSummary; error?: string }>()
const emit = defineEmits<{
  color: [color: string, input: HTMLInputElement]
  delete: []
  reconnect: []
}>()

function onColor(e: Event) {
  const input = e.target as HTMLInputElement
  emit('color', input.value, input)
}
</script>

<template>
  <li class="account-row" data-test="account-row">
    <input type="color" :value="account.color" :aria-label="`Color for ${account.email}`" @change="onColor" />
    <span class="email">{{ account.email }}</span>
    <template v-if="account.needsReconnect">
      <span class="badge">Needs reconnect</span>
      <button type="button" data-test="reconnect" @click="emit('reconnect')">Reconnect</button>
    </template>
    <button type="button" data-test="delete" @click="emit('delete')">Delete</button>
    <span v-if="error" class="error" role="alert">{{ error }}</span>
  </li>
</template>
