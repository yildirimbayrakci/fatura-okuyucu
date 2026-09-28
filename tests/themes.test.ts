import { describe, expect, it } from 'vitest'
import { THEMES, themeVars, type ThemeSeeds } from '../src/renderer/src/themes'

// WCAG göreli parlaklık ve kontrast oranı
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Okunması gereken çiftler: [yazı, zemin]
const PAIRS: [keyof ThemeSeeds, keyof ThemeSeeds][] = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text2', 'bg'],
  ['muted', 'bg'],
  ['muted', 'surface'],
  ['onPrimary', 'primary'],
  ['done', 'surface'],
  ['attn', 'surface'],
  ['ask', 'surface'],
  ['danger', 'surface'],
  ['onChrome', 'chrome'],
  ['onChrome2', 'chrome'],
  ['chromeMuted', 'chrome'],
  ['onBrand', 'brand'],
]

describe('temalar', () => {
  for (const theme of Object.values(THEMES)) {
    it(`${theme.name}: renkler geçerli ve okunaklı (WCAG AA 4,5:1)`, () => {
      for (const [k, v] of Object.entries(theme.seeds)) expect(v, k).toMatch(/^#[0-9a-f]{6}$/)
      const weak = PAIRS.map(([fg, bg]) => [`${fg}/${bg}`, contrast(theme.seeds[fg], theme.seeds[bg])] as const).filter(([, c]) => c < 4.5)
      expect(weak).toEqual([])
    })
  }

  it('CSS değişken adları', () => {
    const vars = themeVars(THEMES.antrasit.seeds)
    expect(vars['--c-line-strong']).toBe('#d3d3cf')
    expect(vars['--c-on-chrome-2']).toBe('#b8bbbf')
    expect(vars['--c-text-2']).toBe('#4a4c50')
  })
})
