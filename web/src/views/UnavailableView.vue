<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { safeNext } from '../router'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const busy = ref(false)
const failed = ref(false)

async function retry() {
  busy.value = true
  failed.value = false
  try {
    await auth.check()
    await router.replace(safeNext(route.query.next))
  } catch {
    failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="centered">
    <h1>Service unavailable</h1>
    <p>Could not reach the server. Please try again.</p>
    <button type="button" class="primary" :disabled="busy" @click="retry">Retry</button>
    <p v-if="failed" role="alert">Still unavailable.</p>
  </main>
</template>
