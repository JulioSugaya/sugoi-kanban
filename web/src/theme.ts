import { ref } from 'vue'

export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

const KEY = 'theme'

/** The chosen theme. Change it with setTheme. */
export const theme = ref<Theme>('system')

function apply(t: Theme): void {
  theme.value = t
  // tokens.css follows the system unless data-theme says otherwise.
  if (t === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = t
}

export function setTheme(t: Theme): void {
  apply(t)
  try {
    localStorage.setItem(KEY, t)
  } catch {
    // Storage can be blocked by the browser; the choice then lasts until the page is closed.
  }
}

/** Applies the theme remembered in this browser. Call before the app is mounted. */
export function initTheme(): void {
  let stored: string | null = null
  try {
    stored = localStorage.getItem(KEY)
  } catch {
    // See setTheme.
  }
  apply(THEMES.find((t) => t === stored) ?? 'system')
}
