<script setup lang="ts">
import BrandLogo from './components/BrandLogo.vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from './stores/auth'
import { setTheme, theme, type Theme } from './theme'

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
  <div :class="{ 'app-shell': auth.username }">
    <header v-if="auth.username" class="app-sidebar">
      <div class="brand"><BrandLogo /></div>
      <nav aria-label="Main">
        <RouterLink to="/board">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h3v12H2zM6.5 2h3v8h-3zM11 2h3v5h-3z" /></svg>Board
        </RouterLink>
        <RouterLink to="/calendar">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 1h2v2h4V1h2v2h2v11H2V3h2zM4 7v5h8V7z" /></svg>Calendar
        </RouterLink>
        <RouterLink to="/calendars">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h2v2H2zM6 3h8v2H6zM2 7h2v2H2zM6 7h8v2H6zM2 11h2v2H2zM6 11h8v2H6z" /></svg>Manage calendars
        </RouterLink>
        <RouterLink to="/accounts">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM2 14c0-3 2.5-5 6-5s6 2 6 5z" /></svg>Accounts
        </RouterLink>
      </nav>
      <label class="theme">
        Theme
        <select data-testid="theme" :value="theme" @change="setTheme(($event.target as HTMLSelectElement).value as Theme)">
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <button type="button" class="ghost" data-testid="sign-out" @click="signOut">Sign out</button>
    </header>
    <RouterView />
  </div>
</template>
