<script setup lang="ts">
/** The app's name with its stamp: a red seal with a tick, and the name in katakana underneath. */
withDefaults(defineProps<{ size?: 'normal' | 'large' }>(), { size: 'normal' })
</script>

<template>
  <span class="brand-logo" :class="{ large: size === 'large' }">
    <svg class="brand-stamp" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="42" height="42" rx="9" fill="none" stroke="currentColor" stroke-width="3.5" />
      <circle cx="24" cy="24" r="11" fill="currentColor" />
      <path class="brand-tick" d="M18.5 24.5l3.8 3.8 7.4-8" fill="none" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <span class="brand-text">
      <span class="brand-name">Sugoi Kanban</span>
      <span class="brand-kana" lang="ja" aria-hidden="true">スゴイ カンバン</span>
    </span>
  </span>
</template>
