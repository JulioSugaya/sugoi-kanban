<script setup lang="ts">
import BrandLogo from '../components/BrandLogo.vue'
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ApiError } from '../api/client'
import { safeNext } from '../router'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const username = ref('')
const password = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  error.value = ''
  busy.value = true
  try {
    await auth.login(username.value, password.value)
    await router.replace(safeNext(route.query.next))
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) error.value = 'Invalid username or password'
    else if (e instanceof ApiError && e.status === 429) error.value = 'Too many attempts, try again later'
    else error.value = 'Something went wrong, please try again'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="centered">
    <h1><BrandLogo size="large" /></h1>
    <form class="stacked" @submit.prevent="submit">
      <label>
        Username
        <input v-model="username" name="username" type="text" autocomplete="username" required />
      </label>
      <label>
        Password
        <input v-model="password" name="password" type="password" autocomplete="current-password" required />
      </label>
      <button type="submit" :disabled="busy">Log in</button>
      <p v-if="error" role="alert">{{ error }}</p>
    </form>
  </main>
</template>
