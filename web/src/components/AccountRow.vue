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
  <li class="item-row" data-test="account-row">
    <input type="color" :value="account.color" :aria-label="`Color for ${account.email}`" @change="onColor" />
    <span class="who">
      <strong>{{ account.name }}</strong>
      <span class="email">{{ account.email }}</span>
    </span>
    <template v-if="account.needsReconnect || account.nameMissing">
      <span v-if="account.needsReconnect" class="badge">Needs reconnect</span>
      <span v-else class="hint">Reconnect to get the name</span>
      <button type="button" data-test="reconnect" @click="emit('reconnect')">Reconnect</button>
    </template>
    <button type="button" data-test="delete" @click="emit('delete')">Delete</button>
    <span v-if="error" class="error" role="alert">{{ error }}</span>
  </li>
</template>
