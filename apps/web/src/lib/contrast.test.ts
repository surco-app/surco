import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { btnPrimary } from './ui'

const css = readFileSync(fileURLToPath(new URL('../index.css', import.meta.url)), 'utf8')
const app = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8')

const lightCss = css.slice(css.indexOf('[data-theme="light"]'))
const appCss = css.slice(css.indexOf('.app-palette {'))
const appLightCss = css.slice(css.indexOf(':root[data-theme="light"] .app-palette {'))

function token(name: string, from = css): string {
  const m = from.match(new RegExp(`--color-${name}:\\s*(#[0-9a-fA-F]{6})`))
  if (!m) throw new Error(`missing token --color-${name}`)
  return m[1]
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Fading a token with /NN composites it against the page background, which lowers the
// real contrast — the ratio the token was chosen for no longer applies.
function fade(fg: string, bg: string, alpha: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const [f, b] = [parse(fg), parse(bg)]
  return `#${f
    .map((v, i) =>
      Math.round(v * alpha + b[i] * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

describe('body text contrast (WCAG 1.4.3 AA)', () => {
  for (const name of ['faint', 'muted']) {
    it(`${name} clears 4.5:1 on the page background`, () => {
      expect(contrast(token(name), token('bg'))).toBeGreaterThanOrEqual(4.5)
    })
  }

  for (const name of ['faint', 'muted']) {
    it(`${name} clears 4.5:1 on the surface cards sit on`, () => {
      expect(contrast(token(name), token('surface'))).toBeGreaterThanOrEqual(4.5)
    })
  }

  // Selected text keeps its own colour on the blue highlight, so the copy a visitor is
  // about to paste (the brew command, a changelog line) stays readable while selected.
  it('keeps selected text at 4.5:1 on the selection highlight', () => {
    const rule = css.match(/::selection\s*\{[^}]*\}/)?.[0] ?? ''
    const bg = rule.match(/var\(--color-([\w-]+)\)\s+(\d+)%/)
    const fg = rule.match(/color:\s*var\(--color-([\w-]+)\)/)
    expect(bg && fg, '::selection colours not found').toBeTruthy()
    const highlight = fade(token(bg?.[1] ?? ''), token('bg'), Number(bg?.[2]) / 100)
    expect(contrast(token(fg?.[1] ?? ''), highlight)).toBeGreaterThanOrEqual(4.5)
  })

  // The safety note under the install command is the one line that tells the reader
  // re-exporting to the same format rewrites the original in place — the sentence that
  // stands between them and an overwritten master. It was dimmed with /80, which drops it
  // to 3.80:1 and lands it back on the very colour index.css records as failing AA. Small
  // mono text carrying a data-loss warning is the last thing that should be faded.
  it('does not fade the overwrite warning below AA', () => {
    const safety = app.match(/className="([^"]*)"[^>]*>\s*<b[^>]*>\{t\('home\.closeSafeLead'\)\}/)
    expect(safety, 'closeSafeRest paragraph not found').not.toBeNull()
    const faded = safety?.[1].match(/text-(faint|muted)\/(\d+)/)
    if (faded) {
      const ratio = contrast(
        fade(token(faded[1]), token('bg'), Number(faded[2]) / 100),
        token('bg'),
      )
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    }
  })
})

// The light page is read by the same eyes: its hints and helper copy owe the same 4.5:1,
// and the primary button's label, drawn in the page ground over the ink, has to read on it.
describe('light theme contrast (WCAG 1.4.3 AA)', () => {
  for (const name of ['faint', 'muted', 'subtle', 'fg']) {
    it(`${name} clears 4.5:1 on the light page background`, () => {
      expect(contrast(token(name, lightCss), token('bg', lightCss))).toBeGreaterThanOrEqual(4.5)
    })
  }

  for (const name of ['faint', 'muted']) {
    it(`${name} clears 4.5:1 on the light surface`, () => {
      expect(contrast(token(name, lightCss), token('surface', lightCss))).toBeGreaterThanOrEqual(
        4.5,
      )
    })
  }

  it('the primary button label, in the page ground, clears 4.5:1 on its ink fill', () => {
    expect(contrast(token('bg', lightCss), token('fg', lightCss))).toBeGreaterThanOrEqual(4.5)
  })
})

// The scenes copy the app's window, so in light they follow the app's light theme, not an
// inverted dark one: there a text field is brighter than the panel it sits on.
describe('light theme follows the app it depicts', () => {
  it('draws scene fields brighter than the panel in light and darker in dark', () => {
    expect(luminance(token('field', appLightCss))).toBeGreaterThan(
      luminance(token('bg', appLightCss)),
    )
    expect(luminance(token('field', appCss))).toBeLessThan(luminance(token('bg', appCss)))
  })

  it('keeps the deep bands as quiet on the light page as on the dark one', () => {
    expect(contrast(token('bg2', lightCss), token('bg', lightCss))).toBeLessThanOrEqual(1.1)
  })

  it('keeps the primary button label at 4.5:1 while hover fades its fill, in both themes', () => {
    const rest = btnPrimary.match(/hover:opacity-(\d+)/)
    expect(rest, 'hover fade not found').not.toBeNull()
    const alpha = Number(rest?.[1]) / 100
    for (const from of [css, lightCss])
      expect(
        contrast(token('bg', from), fade(token('fg', from), token('bg', from), alpha)),
      ).toBeGreaterThanOrEqual(4.5)
  })

  it('casts lighter shadows on the light page, where black ones read as heavy smudges', () => {
    expect(luminance(token('shade', lightCss))).toBeGreaterThan(luminance(token('shade')))
  })
})

// The full-width scene band on the light page is a field of the accent, and Apple's #0066cc at
// that size shouted next to the white page (Vicent 29/11). In light it leans a quarter toward
// the ink, back to the depth Tokyo Night Light's #2959aa gave it, while dark keeps its own blue.
describe('scene band', () => {
  const layout = readFileSync(
    fileURLToPath(new URL('../components/scenes/SceneLayout.tsx', import.meta.url)),
    'utf8',
  )
  const pct = Number(
    layout.match(
      /light:before:bg-\[color-mix\(in_srgb,var\(--color-blue\)_(\d+)%,var\(--color-fg\)\)\]/,
    )?.[1],
  )

  it('keeps the dark band in the accent', () => {
    expect(layout).toContain('before:bg-blue')
  })

  it('deepens the light band so its white text reads calmly, past 7:1', () => {
    const band = fade(token('blue', lightCss), token('fg', lightCss), pct / 100)
    expect(contrast(token('bg', lightCss), band)).toBeGreaterThanOrEqual(7)
    expect(contrast(token('bg', lightCss), band)).toBeLessThan(9)
  })
})
