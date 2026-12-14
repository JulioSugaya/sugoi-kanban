import { describe, expect, it } from 'vitest'
import config from '../vite.config'

describe('vite dev proxy', () => {
  it('targets the API on 127.0.0.1 (the API does not listen on localhost/::1)', () => {
    const proxy = (config.server?.proxy ?? {}) as Record<string, { target: string }>
    expect(proxy['/api'].target).toBe('http://127.0.0.1:3000')
  })
})
