import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const web = join(__dirname, '..')
const html = readFileSync(join(web, 'index.html'), 'utf8')

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(join(web, 'public', file))
  expect(b.subarray(1, 4).toString()).toBe('PNG')
  return [b.readUInt32BE(16), b.readUInt32BE(20)]
}

describe('phone app icon', () => {
  it('gives iPhones a 180px home screen icon and the app name', () => {
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />')
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Sugoi Kanban" />')
    expect(pngSize('apple-touch-icon.png')).toEqual([180, 180])
  })

  it('gives Android a manifest with 192px, 512px and maskable icons that exist at those sizes', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    const manifest = JSON.parse(readFileSync(join(web, 'public', 'manifest.webmanifest'), 'utf8'))
    expect(manifest).toMatchObject({ name: 'Sugoi Kanban', short_name: 'Sugoi Kanban', start_url: '/' })
    const icons = manifest.icons as { src: string; sizes: string; type: string; purpose?: string }[]
    expect(icons.map((i) => `${i.sizes} ${i.purpose ?? 'any'}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable'])
    for (const i of icons) {
      const n = Number(i.sizes.split('x')[0])
      expect(i.type).toBe('image/png')
      expect(pngSize(i.src.replace(/^\//, ''))).toEqual([n, n])
    }
  })
})
