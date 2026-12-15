import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initTheme, setTheme, theme } from '../src/theme'

const applied = () => document.documentElement.dataset.theme

beforeEach(() => {
  localStorage.clear()
  setTheme('system')
})
afterEach(() => vi.restoreAllMocks())

it('restores the remembered theme', () => {
  localStorage.setItem('theme', 'dark')
  initTheme()
  expect(theme.value).toBe('dark')
  expect(applied()).toBe('dark')
})

it('follows the system without a remembered theme, or with one it does not know', () => {
  for (const stored of [null, 'purple']) {
    localStorage.clear()
    if (stored) localStorage.setItem('theme', stored)
    initTheme()
    expect(theme.value).toBe('system')
    expect(applied()).toBeUndefined()
  }
})

it('still works when the browser blocks storage', () => {
  const blocked = () => {
    throw new Error('blocked')
  }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
  initTheme()
  expect(theme.value).toBe('system')
  setTheme('light')
  expect(applied()).toBe('light')
})
