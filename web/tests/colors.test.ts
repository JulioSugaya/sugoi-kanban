import { describe, expect, it } from 'vitest'
import { readableText } from '../src/colors'

describe('readableText', () => {
  it('picks the label color with the stronger contrast', () => {
    expect(readableText('#ffff00')).toBe('#1f2137')
    expect(readableText('#4f46e5')).toBe('#ffffff')
    expect(readableText('#ffffff')).toBe('#1f2137')
    expect(readableText('#000000')).toBe('#ffffff')
  })
})
