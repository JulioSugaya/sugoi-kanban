<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useAuthStore } from './stores/auth'

const auth = useAuthStore()
const router = useRouter()

async function signOut() {
  try {
    await auth.logout()
  } catch {
    // logout() clears the local session even when the request fails; leave the app either way.
  }
  await router.replace('/login')
}
</script>

<template>
  <header v-if="auth.username" class="app-header">
    <nav aria-label="Main">
      <RouterLink to="/board">Board</RouterLink>
      <RouterLink to="/calendar">Calendar</RouterLink>
      <RouterLink to="/accounts">Accounts</RouterLink>
    </nav>
    <button type="button" data-testid="sign-out" @click="signOut">Sign out</button>
  </header>
  <RouterView />
</template>

<style scoped>
nav { display: flex; gap: var(--space-4); flex: 1; }
</style>
