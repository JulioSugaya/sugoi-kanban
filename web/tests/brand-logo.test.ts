import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import BrandLogo from '../src/components/BrandLogo.vue'

describe('BrandLogo', () => {
  it('reads as "Sugoi Kanban"; the stamp and the katakana are decoration', () => {
    const w = mount(BrandLogo)
    expect(w.get('.brand-name').text()).toBe('Sugoi Kanban')
    expect(w.get('svg').attributes('aria-hidden')).toBe('true')
    const kana = w.get('.brand-kana')
    expect(kana.text()).toBe('スゴイ カンバン')
    expect(kana.attributes('lang')).toBe('ja')
    expect(kana.attributes('aria-hidden')).toBe('true')
  })

  it('comes in a large size for the login page', () => {
    expect(mount(BrandLogo, { props: { size: 'large' } }).classes()).toContain('large')
  })
})
