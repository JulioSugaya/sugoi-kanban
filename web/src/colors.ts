const DARK = '#1f2137' // same as --color-text in the light theme
const LIGHT = '#ffffff'

/** WCAG relative luminance of a #rrggbb color. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Dark or white text, whichever contrasts more with the #rrggbb background. */
export function readableText(hex: string): string {
  const bg = luminance(hex)
  return (bg + 0.05) / (luminance(DARK) + 0.05) >= 1.05 / (bg + 0.05) ? DARK : LIGHT
}
