import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { TONE } from './components/CuePhraseBand'

// The dim/faint text tokens are used for hints and helper copy. WCAG 1.4.3 AA wants
// 4.5:1 for that small text against the surface it sits on (the panel is the dominant
// background), so this guards the palette from regressing below the threshold.
const css = readFileSync(fileURLToPath(new URL('./index.css', import.meta.url)), 'utf8')

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/--(color-[\w-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]] = m[2]
  return out
}

const split = css.indexOf('[data-theme="light"]')
const dark = tokens(css.slice(0, split))
const light = tokens(css.slice(split))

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

// A translucent colour as the browser paints it over an opaque surface.
function blend(fg: string, bg: string, a: number): string {
  const f = parseInt(fg.slice(1), 16)
  const b = parseInt(bg.slice(1), 16)
  const ch = [16, 8, 0].map((s) => Math.round(((f >> s) & 255) * a + ((b >> s) & 255) * (1 - a)))
  return `#${ch.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

function hex(r: string, g: string, b: string): string {
  return `#${[r, g, b].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`
}

// What the light source-selected token lays of its ink over what is under it.
const SOURCE_SELECTED_SHARE = Number(
  css.match(/--color-source-selected: rgba\(29, 29, 31, ([\d.]+)\)/)?.[1],
)

describe('theme text contrast (WCAG 1.4.3 AA)', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    for (const surface of ['color-ink', 'color-panel-2']) {
      it(`${theme} color-fg-faint reaches 4.5:1 on ${surface}`, () => {
        expect(contrast(t['color-fg-faint'], t[surface])).toBeGreaterThanOrEqual(4.5)
      })
    }

    for (const token of ['color-fg-dim', 'color-fg-faint']) {
      it(`${theme} ${token} reaches 4.5:1 on the panel background`, () => {
        expect(contrast(t[token], t['color-panel'])).toBeGreaterThanOrEqual(4.5)
      })
    }

    // The tone of a section's title strip: apart from the panel at a glance, and everything a
    // header writes on it still readable.
    it(`${theme} reads every text tone at 4.5:1 on the title strip, a step off the panel`, () => {
      expect(contrast(t['color-strip'], t['color-panel'])).toBeGreaterThan(1.1)
      for (const token of ['fg', 'fg-muted', 'fg-dim', 'fg-faint', 'warn', 'danger', 'accent'])
        expect(contrast(t[`color-${token}`], t['color-strip'])).toBeGreaterThanOrEqual(4.5)
    })

    it(`${theme} keeps fg, fg-muted, fg-dim and fg-faint in descending order of emphasis`, () => {
      const [fg, muted, dim, faint] = [
        'color-fg',
        'color-fg-muted',
        'color-fg-dim',
        'color-fg-faint',
      ].map((k) => contrast(t[k], t['color-ink']))
      expect(fg).toBeGreaterThan(muted)
      expect(muted).toBeGreaterThan(dim)
      expect(dim).toBeGreaterThan(faint)
    })
  }
})

describe('light selected fill reads at a glance, like Finder', () => {
  const selector = ':root[data-theme="light"] :is(.is-primary, .is-applied, .is-selected) {'
  const start = css.indexOf(selector)
  const scoped = start < 0 ? '' : css.slice(start, css.indexOf('}', start))
  const fill = light['color-row-selected']
  const on = light['color-on-row-selected']

  function painted(token: string): string {
    const value = scoped.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1] ?? ''
    const named = value.match(/^var\(--(color-[\w-]+)\)$/)?.[1]
    if (named) return named === 'color-on-row-selected' ? on : light[named]
    const pct = value.match(
      /color-mix\(in srgb, var\(--color-on-row-selected\) (\d+)%, transparent\)/,
    )
    return pct ? blend(on, fill, Number(pct[1]) / 100) : (light[token] ?? fill)
  }

  // The solid link blue also fills the primary button and the Chorus chip, so a selected row
  // in that blue left three equal fills on screen and none of them led. The selection takes a
  // soft tint of the blue, as Finder marks a selection without the solid fill, and keeps the
  // label ink; the primary button stays the one solid blue.
  it('tints the selected row with the theme blue instead of filling it, so the primary button stays the only solid blue', () => {
    expect(fill).not.toBe(light['color-accent'])
    expect(contrast(fill, light['color-panel'])).toBeLessThan(1.5)
    expect(contrast(fill, light['color-panel'])).toBeGreaterThan(1.2)
    expect(on).toBe(PALETTES.light.label)
    expect(contrast(on, fill)).toBeGreaterThanOrEqual(4.5)
  })

  for (const token of [
    'color-fg',
    'color-fg-muted',
    'color-fg-dim',
    'color-fg-faint',
    'color-accent',
  ]) {
    it(`keeps ${token} at 4.5:1 inside the fill, where every text tone takes the on-selection ink`, () => {
      expect(contrast(painted(token), fill)).toBeGreaterThanOrEqual(4.5)
    })
  }

  // On the solid blue fill the accent had to turn white. On the tint it can stay a blue, so
  // the selected row's wave and marks keep the colour every other row draws them in instead
  // of going the grey of a disabled row.
  it('keeps the accent a blue inside the tint rather than the label ink', () => {
    expect(painted('color-accent')).not.toBe(on)
    expect(painted('color-accent')).toBe(light['color-accent-hover'])
  })

  it('keeps cover placeholders a tile apart from the fill, with their glyph still visible', () => {
    const tile = (() => {
      const value = scoped.match(/--color-panel-2:\s*([^;]+);/)?.[1] ?? ''
      const pct = value.match(
        /color-mix\(in srgb, var\(--color-on-row-selected\) (\d+)%, var\(--color-row-selected\)\)/,
      )
      return pct ? blend(on, fill, Number(pct[1]) / 100) : light['color-panel-2']
    })()
    expect(contrast(tile, fill)).toBeGreaterThan(1.1)
    expect(contrast(painted('color-fg-faint'), tile)).toBeGreaterThanOrEqual(3)
  })

  it('marks every selected fill outside the track list so its text flips too', () => {
    for (const file of ['components/settings/SettingsSearchResults.tsx']) {
      const code = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), 'utf8')
      expect(code).toContain("'is-selected bg-[var(--color-row-selected)]")
    }
  })

  it('rings a focused selected row in the selection text colour, since the accent ring vanishes on the accent fill', () => {
    const listRow = readFileSync(
      fileURLToPath(new URL('./components/ListRow.tsx', import.meta.url)),
      'utf8',
    )
    expect(listRow).toContain(
      "'is-primary bg-[var(--color-row-selected)] focus-visible:outline-[var(--color-on-row-selected)]'",
    )
    for (const t of [dark, light]) {
      expect(contrast(t['color-on-row-selected'], t['color-row-selected'])).toBeGreaterThanOrEqual(
        3,
      )
    }
  })
})

// The label on a FILLED surface — the primary CTA, the destructive confirm, the "applied"
// row. These read white in both themes until now, which quietly failed in dark: that
// palette's accent is a light blue (#7aa2f7) and its danger a light rose, so white on them
// measured ~2.5:1 — below even the relaxed 3:1 bar, on the most important button in the
// app. It passed unnoticed because the light palette's fills are dark, where white is
// correct. One theme-flipping token now carries the label, and the check runs over every
// filled surface it can land on, in both themes, so a future palette tweak can't reopen it.
describe('filled-surface label contrast (WCAG 1.4.3 AA)', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    for (const fill of ['color-accent', 'color-accent-hover', 'color-danger', 'color-good']) {
      it(`${theme} on-accent label reaches 4.5:1 on ${fill}`, () => {
        expect(contrast(t['color-on-accent'], t[fill])).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

// Two translucent layers sit in front of what they must stay legible over. The track number
// lays on-scrim over a scrim at 80% on a cover that may be any picture, and the quiet footer
// toggle draws its format at 80% opacity on panel-2. At the previous 65% scrim and fg-faint
// text they measured 3.6:1 and 3.5:1.
describe('translucent label contrast (WCAG 1.4.3 AA)', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    for (const [name, art] of [
      ['white', '#ffffff'],
      ['black', '#000000'],
    ] as const) {
      it(`${theme} track number reaches 4.5:1 on a ${name} cover`, () => {
        const badge = blend(t['color-scrim'], art, 0.8)
        expect(contrast(t['color-on-scrim'], badge)).toBeGreaterThanOrEqual(4.5)
      })
    }

    it(`${theme} quiet format label reaches 4.5:1 on panel-2 at 80% opacity`, () => {
      const label = blend(t['color-fg-muted'], t['color-panel-2'], 0.8)
      expect(contrast(label, t['color-panel-2'])).toBeGreaterThanOrEqual(4.5)
    })
  }
})

// The fill a swipe uncovers behind a row. It began as --color-fg-dim, a text colour, and as a
// large fill it read heavy and lilac and was not Tokyo Night at all (Vicent 24/09). It is the
// palette's terminal_black in dark and macOS's gray2 in light. The label must read on it in
// both themes, and the fill must stand apart from the list it slides out of.
describe('swipe action colours', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    it(`${theme} label reaches 4.5:1 on the swipe action fill`, () => {
      expect(contrast(t['color-on-swipe-action'], t['color-swipe-action'])).toBeGreaterThanOrEqual(
        4.5,
      )
    })
    it(`${theme} swipe action fill stands apart from the list ground`, () => {
      expect(contrast(t['color-swipe-action'], t['color-ink'])).toBeGreaterThanOrEqual(1.5)
    })
  }
})

// Conversion progress on the selected row. The stage label and its sweep bar paint in
// --color-accent, which in the light palette is the SAME hex as --color-row-selected
// (#2959aa): the one row the DJ is watching — the track open in the editor — loses its
// progress entirely, reading as a stall while every other row animates. The .is-primary
// block already flips the right-hand glyphs for exactly this reason; the stage was missed.
// Guarding the token distance keeps a future palette edit from collapsing them again.
describe('selected-row progress affordances', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    // Why the accent can't stay: light collapses to 1.00 (identical hex) and dark reaches
    // only 2.12. The on-selection colour clears AA on both fills, which is why the fix is
    // to flip the affordance rather than to retune the accent.
    it(`${theme} on-selection colour reaches 4.5:1 on the selected row fill`, () => {
      expect(contrast(t['color-on-row-selected'], t['color-row-selected'])).toBeGreaterThanOrEqual(
        4.5,
      )
    })
  }

  for (const testid of ['track-quality-loading']) {
    it(`flips ${testid} to the on-selection colour`, () => {
      const block = css.slice(css.indexOf('.is-primary'))
      expect(block).toContain(`.is-primary [data-testid="${testid}"]`)
    })
  }
})

// The focus ring is the only thing that shows a keyboard user where they are on every
// button, and it was the accent at 32% over the panel: 1.8:1 in dark and 1.6:1 in light,
// a glow you had to hunt for. WCAG 1.4.11 wants 3:1 for a focus indicator against what
// surrounds it, so the ring is measured as it lands on the surfaces controls sit on,
// with any color-mix blended over that surface the way the browser paints it.
// The ring round a converting cover was hollowed out by a mask with a fixed 34px radius,
// sized for the 64px cover. Compact rows (48px) and rows without waves (40px, 32px) draw a
// smaller ring that sat wholly inside that hole, so conversion showed no progress at all
// there. The hole has to follow the ring's own size, leaving the same thin band on every one.
describe('progress ring round the cover', () => {
  const rule = css.slice(
    css.indexOf('.progress-ring {'),
    css.indexOf('}', css.indexOf('.progress-ring {')),
  )
  const mask = rule.match(/mask:\s*([^;]+);/)?.[1] ?? ''

  it('hollows the ring relative to its own size, so every cover size keeps a visible band', () => {
    expect(mask).toContain('closest-side')
    expect(mask).not.toMatch(/transparent \d+(\.\d+)?px/)
  })
})

describe('focus ring contrast (WCAG 1.4.11)', () => {
  const ring = css.match(/--ring:\s*([^;]+);/)?.[1] ?? ''
  const mix = ring.match(/color-mix\(in srgb, var\(--color-accent\) (\d+)%, transparent\)/)
  const alpha = mix ? Number(mix[1]) / 100 : 1

  it('paints the ring in the accent', () => {
    expect(ring).toContain('var(--color-accent)')
  })

  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    for (const surface of ['color-panel', 'color-panel-2']) {
      it(`${theme} ring reaches 3:1 on ${surface}`, () => {
        const painted = blend(t['color-accent'], t[surface], alpha)
        expect(contrast(painted, t[surface])).toBeGreaterThanOrEqual(3)
      })
    }
  }
})

// The border is what tells a text field or a slider track apart from the panel around it,
// and --color-line (a separator) measured 1.22:1 in dark and 1.27:1 in light; even
// --color-line-strong only reached 1.46 and 1.58. WCAG 1.4.11 wants 3:1 for the boundary
// that identifies a control, so fields and tracks get their own token, measured on every
// surface they sit on, while the faint line stays for the separators it was made for.
describe('control border contrast (WCAG 1.4.11)', () => {
  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    for (const surface of ['color-panel', 'color-panel-2', 'color-field']) {
      it(`${theme} input border reaches 3:1 on ${surface}`, () => {
        expect(contrast(t['color-input-border'], t[surface])).toBeGreaterThanOrEqual(3)
      })
    }
  }

  it('draws the volume and fade slider track in the control border', () => {
    const track = css.slice(css.indexOf('.player-volume-range::-webkit-slider-runnable-track'))
    expect(track.slice(0, track.indexOf('}'))).toContain('var(--color-input-border)')
  })
})

describe('light theme layers', () => {
  it('grounds the list in the macOS window grey, one quiet step under white, so the light theme does not read as all grey', () => {
    expect(light['color-ink']).toBe(PALETTES.light.window)
    expect(contrast(light['color-ink'], PALETTES.light.white)).toBeLessThan(1.2)
  })

  it('keeps empty cover tiles and cards visible on the list ground instead of melting into it', () => {
    expect(contrast(light['color-panel-2'], light['color-ink'])).toBeGreaterThanOrEqual(1.05)
  })

  it('puts the editor on white, a step above the list ground, where the work happens like Finder', () => {
    expect(light['color-panel']).toBe(PALETTES.light.white)
    expect(luminance(light['color-panel'])).toBeGreaterThan(luminance(light['color-ink']))
    expect(contrast(light['color-panel'], light['color-ink'])).toBeGreaterThanOrEqual(1.08)
  })

  it('sinks cards and placeholders a step below the white editor instead of lifting them', () => {
    expect(luminance(light['color-panel-2'])).toBeLessThan(luminance(light['color-panel']))
    expect(contrast(light['color-panel-2'], light['color-panel'])).toBeGreaterThanOrEqual(1.08)
  })

  it('draws a resting field border quieter than the text in it, leaving emphasis to the focus ring', () => {
    for (const surface of ['color-panel', 'color-panel-2', 'color-field']) {
      expect(contrast(light['color-input-border'], light[surface])).toBeLessThan(
        contrast(light['color-fg-faint'], light[surface]) * 0.6,
      )
    }
  })
})

// The section header pills are a dot and a label on the bare panel, no wash. Warn and
// danger print the label itself in the tone colour so a problem reads before the dot is
// found, which makes those two colours body text on the panel: they have to clear AA there,
// in both themes, or the one pill that asks for attention is the hardest to read.
describe('section pill label contrast (WCAG 1.4.3 AA)', () => {
  const pill = readFileSync(
    fileURLToPath(new URL('./components/SectionPill.tsx', import.meta.url)),
    'utf8',
  )
  for (const tone of ['warn', 'danger']) {
    for (const [theme, t] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      it(`${theme} ${tone} pill label reaches 4.5:1 on the panel`, () => {
        expect(pill).toContain(`${tone}: 'text-[var(--color-${tone})]'`)
        expect(contrast(t[`color-${tone}`], t['color-panel'])).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

// The quality pill used to flip to the on-selection colour on the primary row, so the one
// track the DJ has open was the only one hiding its verdict (artexjay 24/09). Keeping the
// verdict colour over the pill's own translucent tint doesn't work either: over the blue
// fill the dark danger label drops to 2.70:1. The pill instead lays its tint over the panel
// colour, opaque, so it reads on the selected row exactly as it does off it.
describe('quality pill on the selected row', () => {
  const listRow = readFileSync(
    fileURLToPath(new URL('./components/ListRow.tsx', import.meta.url)),
    'utf8',
  )
  const primaryBlock = css.slice(css.indexOf('.is-primary'))

  it('keeps the verdict colour instead of flipping to the on-selection colour', () => {
    expect(primaryBlock).not.toContain('.is-primary [data-testid="track-quality"],')
  })

  for (const tone of ['good', 'warn', 'danger']) {
    const pct = Number(
      listRow.match(new RegExp(`bg-${tone}/(\\d+) text-\\[var\\(--color-${tone}-label\\)\\]`))?.[1],
    )

    // The review's rows share the selected-row fill, so their kind pill needs the same
    // opaque tint.
    it(`paints the review's ${tone} pill like the track list's`, () => {
      expect(primaryBlock).toContain(
        `.is-primary [data-testid="music-review-row-pill"][data-tone="${tone}"],\n.is-primary [data-testid="track-quality"][data-tone="${tone}"] {`,
      )
    })

    it(`paints the ${tone} pill with its off-row tint over the panel`, () => {
      expect(primaryBlock).toContain(
        `.is-primary [data-testid="track-quality"][data-tone="${tone}"] {\n  background: color-mix(in srgb, var(--color-${tone}) ${pct}%, var(--color-panel));`,
      )
    })

    for (const [theme, t] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      it(`${theme} ${tone} pill label reaches 4:1 on its opaque tint`, () => {
        const fill = blend(t[`color-${tone}`], t['color-panel'], pct / 100)
        expect(contrast(t[`color-${tone}`], fill)).toBeGreaterThanOrEqual(4)
      })
    }
  }
})

// The trim handle opts out of the global ring (a box around a 12px-wide strip read as a
// stray rectangle) and used to show focus only as a soft glow on a 1px line: nothing a
// keyboard user could find at a glance. Focus now rings the grip with a solid 2px accent
// band, kept off the grip by a 2px moat of the lane colour so it reads as a ring and not
// as a fatter grip, and that band has to clear 3:1 against the lane it is drawn on.
describe('trim handle focus indicator (WCAG 1.4.11)', () => {
  const rule = css.slice(css.indexOf('.trim-handle[data-focused] .trim-grip'))
  const body = rule.slice(0, rule.indexOf('}'))

  it('rings the grip with a solid 2px accent band outside a lane-coloured gap', () => {
    expect(body).toContain('0 0 0 2px var(--color-field)')
    expect(body).toContain('0 0 0 4px var(--color-accent)')
  })

  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    it(`${theme} ring reaches 3:1 on the lane`, () => {
      expect(contrast(t['color-accent'], t['color-field'])).toBeGreaterThanOrEqual(3)
    })
  }
})

// Motion someone has asked the OS to reduce kept running: every spinner and pulse (they
// are Tailwind utilities, spread over components that each forgot), the player's height
// tween that Player.tsx promised was neutralised here, the press scale on nearly every
// button, and the toast countdown sliding its bar across. Each has to appear inside a
// reduced-motion block, and the countdown still has to tell time, by fading instead.
describe('reduced motion', () => {
  const reduced = [...css.matchAll(/@media \(prefers-reduced-motion: reduce\) \{/g)]
    .map((m) => {
      let depth = 0
      for (let i = (m.index ?? 0) + m[0].length - 1; i < css.length; i++) {
        if (css[i] === '{') depth++
        if (css[i] === '}' && --depth === 0) return css.slice(m.index, i + 1)
      }
      return ''
    })
    .join('\n')

  for (const selector of [
    '.animate-spin',
    '.animate-pulse',
    '.player-section',
    '.press',
    '.copies-collapse',
    '.copies-feedback',
  ]) {
    it(`holds ${selector} still`, () => {
      expect(reduced).toContain(selector)
    })
  }

  it('lets a message of the bar only fade in, with no growing and no wash of colour', () => {
    const at = css.indexOf('.line-surface[data-new] {', css.indexOf('@keyframes line-wash'))
    const still = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)', at))
    const block = still.slice(0, still.indexOf('\n}'))
    expect(block).toMatch(
      /\.line-surface\[data-new\] \{\s*animation: overlay-in var\(--duration-state\) var\(--ease-standard\);/,
    )
    expect(block).toMatch(/\.line-action \{\s*animation: none;/)
  })

  it('lets the Copias outcome line only fade, never move', () => {
    const rule = reduced.match(/\.copies-feedback\s*\{[^}]*\}/)
    expect(rule?.[0]).toContain('opacity')
    expect(rule?.[0]).not.toContain('transform')
  })

  it('keeps the hover fade on pressable buttons but drops the shrink', () => {
    const body = reduced.match(/\.press\s*\{[^}]*\}/)?.[0] ?? ''
    expect(body).toContain('opacity')
    expect(body).toContain('background-color')
    expect(body).not.toContain('transform')
  })
})

describe('press feedback', () => {
  const rule = (source: string) => source.match(/(?:^|\n)\.press\s*\{[^}]*\}/)?.[0] ?? ''

  it('fades colour and opacity alongside the press, so a button styled to fade on hover is not silently snapped by the unlayered rule', () => {
    const body = rule(css)
    for (const prop of ['transform', 'color', 'background-color', 'border-color', 'opacity']) {
      expect(body).toMatch(new RegExp(`[\\s,]${prop}[,;]`))
    }
    expect(body).not.toContain('box-shadow')
    expect(body).toContain('var(--duration-fast)')
    expect(body).toContain('var(--ease-standard)')
  })

  it('does not shrink a button that is only aria-disabled, which stays focusable to explain itself but does nothing', () => {
    const active = css.match(/\.press:active[^{]*\{/g) ?? []
    expect(active.length).toBeGreaterThan(0)
    for (const selector of active) {
      expect(selector).toContain(':not(:disabled)')
      expect(selector).toContain(':not([aria-disabled="true"])')
    }
  })
})

describe('Copias list fold', () => {
  it('transitions only the rows track and the fade', () => {
    const rule = css.slice(css.indexOf('.copies-collapse {'))
    const body = rule.slice(0, rule.indexOf('}'))
    expect(body).toContain('grid-template-rows: 0fr')
    expect(body).toMatch(
      /transition:\s*grid-template-rows var\(--duration-state\) var\(--ease-standard\),\s*opacity var\(--duration-state\)/,
    )
    expect(body).not.toMatch(/transition:\s*all/)
  })
})

describe('Copias outcome line', () => {
  it('rises in from just below as it fades in', () => {
    const start = css.slice(css.indexOf('@starting-style'))
    expect(start.slice(0, start.indexOf('}\n}'))).toMatch(
      /\.copies-feedback\s*\{[^}]*opacity: 0;[^}]*transform: translateY\(4px\)/,
    )
    expect(css).toMatch(
      /\.copies-feedback\s*\{[^}]*transition:[^}]*opacity var\(--duration-state\) var\(--ease-standard\)/,
    )
  })
})

// The zoom ruler's time labels were 9px, the smallest text in the app, sitting on the
// busiest ground in it; 10px is the least that reads there.
describe('waveform ruler labels', () => {
  it('sets the label no smaller than 10px', () => {
    const rule = css.slice(css.indexOf('.wave-label {'))
    const size = rule.slice(0, rule.indexOf('}')).match(/font-size:\s*(\d+)px/)
    expect(Number(size?.[1])).toBeGreaterThanOrEqual(10)
  })
})

// A bar parked beside every pane was chrome the user never asked for: the list, the results
// and the editor each drew one at rest. Like macOS with overlay scrollbars, the thumb stays
// invisible until its pane scrolls, and scrolling itself never depended on it. The gutter
// stays reserved, so the thumb appearing moves nothing.
describe('scrollbars', () => {
  const rule = (selector: string): string => {
    const start = css.indexOf(`${selector} {`)
    return start === -1 ? '' : css.slice(start, css.indexOf('}', start))
  }

  it('keeps the thumb invisible while the pointer is elsewhere', () => {
    expect(rule('::-webkit-scrollbar-thumb')).toContain('background: transparent')
  })

  it('shows the thumb while its pane is scrolling', () => {
    expect(rule('[data-scrolling]::-webkit-scrollbar-thumb')).toContain('var(--color-scrollbar)')
  })
})

// Every theme colour comes from its palette: a colour of the palette as it ships, or a blend
// of two of them (Vicent 25/09). The dark theme follows Tokyo Night Night, the VS Code theme.
// The light one is macOS (Vicent 29/11): Tokyo Night Light's slate text and muted tones never
// felt right in light, so it takes Apple's system greys, its label and its link blue, whose
// tint marks the selection. The high-contrast green, orange and red lean a little toward the
// label so a white label and a tinted pill still read on them. A blend stays a hex, not a
// color-mix(), because the canvases read these tokens as rgb.
const PALETTES = {
  dark: {
    bg_dark1: '#0c0e14',
    bg_dark: '#16161e',
    bg: '#1a1b26',
    bg_highlight: '#292e42',
    input_background: '#14141b',
    bg_visual: '#283457',
    blue7: '#394b70',
    fg_gutter: '#3b4261',
    blue0: '#3d59a1',
    terminal_black: '#414868',
    dark5: '#737aa2',
    markdown_text: '#9aa5ce',
    fg_dark: '#a9b1d6',
    fg: '#c0caf5',
    blue: '#7aa2f7',
    cyan: '#7dcfff',
    blue5: '#89ddff',
    magenta: '#bb9af7',
    green: '#9ece6a',
    yellow: '#e0af68',
    red: '#f7768e',
  },
  light: {
    window: '#ececec',
    background: '#f5f5f7',
    white: '#ffffff',
    gray2: '#aeaeb2',
    tertiary_label: '#86868b',
    secondary_label: '#6e6e73',
    quaternary_text: '#424245',
    label: '#1d1d1f',
    link: '#0066cc',
    green: '#248a3d',
    orange: '#b25000',
    red: '#d70015',
  },
} as const

type Theme = keyof typeof PALETTES
type Blend = [string, number, string]

const BLENDS: Record<Theme, Record<string, Blend>> = {
  dark: {
    'color-accent-hover': ['blue', 60, 'fg'],
    'color-fg-faint': ['dark5', 50, 'fg_dark'],
    'color-strip': ['bg_highlight', 55, 'bg'],
  },
  light: {
    'color-strip': ['window', 50, 'background'],
    'color-accent-hover': ['link', 85, 'label'],
    'color-accent-soft': ['link', 15, 'white'],
    'color-row-selected': ['link', 26, 'white'],
    'color-accent-soft-hover': ['link', 30, 'white'],
    'color-fg-dim': ['secondary_label', 55, 'label'],
    'color-fg-faint': ['secondary_label', 75, 'label'],
    'color-good': ['green', 85, 'label'],
    'color-warn': ['orange', 90, 'label'],
    'color-danger': ['red', 90, 'label'],
  },
}

function rgbTokens(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/--(color-[\w-]+):\s*rgba\((\d+),\s*(\d+),\s*(\d+),/g)) {
    out[m[1]] =
      `#${[m[2], m[3], m[4]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`
  }
  return out
}

describe('the light selection tint', () => {
  // With several rows selected, the editor and Convert act on the primary one. In the pale
  // tint it sat at 1.12:1 against the other selected rows, and the DJ could not tell which
  // track the editor was showing.
  it('tells the row open in the editor from the rest of a multi-selection', () => {
    for (const t of [dark, light]) {
      const others = blend(t['color-accent-soft'], t['color-panel'], 0.85)
      expect(contrast(t['color-row-selected'], others)).toBeGreaterThanOrEqual(1.2)
    }
  })

  // Cover placeholders and skeleton bars paint panel-2: without a value of its own in the
  // selection they came out as grey tiles on the blue tint.
  it('tints the panel-2 tiles inside a selected row', () => {
    const scope = css.slice(
      css.indexOf(':root[data-theme="light"] :is(.is-primary, .is-applied, .is-selected) {'),
    )
    expect(scope.slice(0, scope.indexOf('}'))).toMatch(
      /--color-panel-2:\s*color-mix\(in srgb, var\(--color-panel\) \d+%, var\(--color-row-selected\)\)/,
    )
  })

  // The ring and the right-hand glyphs turned to the label ink only because the accent
  // vanished on the old solid-blue row. On the tint the deeper accent reads, so the open row
  // shows progress and match marks in the same blue as every other row.
  it('keeps the progress ring and the glyphs blue on the light selection', () => {
    for (const rule of [
      '.is-primary .progress-ring {',
      '.is-primary [data-testid="track-automatched"],',
    ]) {
      expect(css).toContain(`:root:not([data-theme="light"]) ${rule}`)
    }
  })
})

describe('soft accent buttons', () => {
  // The toolbar's main action and the folded Auto mark rest on the soft accent and lit up in
  // the selection colour under the pointer. Once the light selection became a pale tint, the
  // two sat at 1.08:1 and the hover no longer showed.
  it('darken visibly under the pointer in both themes', () => {
    for (const t of [dark, light]) {
      expect(contrast(t['color-accent-soft-hover'], t['color-accent-soft'])).toBeGreaterThanOrEqual(
        1.2,
      )
      expect(
        contrast(t['color-on-row-selected'], t['color-accent-soft-hover']),
      ).toBeGreaterThanOrEqual(4.5)
    }
    for (const file of ['./components/Toolbar.tsx', './components/CuesSection.tsx']) {
      const code = readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
      expect(code).toContain(
        'bg-[var(--color-accent-soft)] text-fg hover:bg-[var(--color-accent-soft-hover)]',
      )
    }
  })
})

describe('theme palettes', () => {
  const themes = { dark: css.slice(0, split), light: css.slice(split) }
  for (const theme of ['dark', 'light'] as const) {
    const palette: Record<string, string> = PALETTES[theme]
    const colours = Object.values(palette)
    const hexTokens = tokens(themes[theme])

    for (const [token, hex] of Object.entries(hexTokens)) {
      it(`${theme} ${token} is a colour of its palette or a blend of two`, () => {
        const mix = BLENDS[theme][token]
        const expected = mix ? blend(palette[mix[0]], palette[mix[2]], mix[1] / 100) : hex
        expect(hex.toLowerCase()).toBe(expected)
        if (!mix) expect(colours).toContain(hex.toLowerCase())
      })
    }

    for (const [token, rgb] of Object.entries(rgbTokens(themes[theme]))) {
      it(`${theme} ${token} tints a colour of its palette`, () => {
        expect(colours).toContain(rgb)
      })
    }
  }

  // White and near-black kept creeping into the rules below the tokens (the progress sweep,
  // the vinyl grooves and disc). Outside the two token blocks a rule names a token, never a
  // colour; masks are exempt because their black is an alpha channel, not a colour.
  it('paints nothing outside the token blocks in a colour of its own', () => {
    const rules = css
      .slice(css.indexOf('\nhtml,'))
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.includes('mask'))
      .join('\n')
    expect(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|\bwhite\b/gi) ?? []).toEqual([])
  })
})

// The same rule for the components: a canvas, an SVG or a Tailwind class paints a palette
// colour too. Tailwind's white and black are not in either palette, and Tailwind's
// blue-400 and slate-400 once drew every compare strip. The Dock icon and the empty disc
// draw the app's mark and keep its own colours.
describe('components paint only palette colours', () => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const palette = new Set<string>([
    ...Object.values(PALETTES.dark),
    ...Object.values(PALETTES.light),
  ])
  const sources = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) =>
      /\.tsx?$/.test(f) &&
      !/\.test\.tsx?$/.test(f) &&
      !f.endsWith('dockIcon.ts') &&
      !f.endsWith('EmptyDisc.tsx'),
  )

  for (const file of sources) {
    const code = readFileSync(join(root, file), 'utf8').replace(/^\s*\/\/.*$/gm, '')
    it(`${file} uses only palette colours`, () => {
      const hexes = [...code.matchAll(/['"`(\s]#([0-9a-fA-F]{6})\b/g)].map((m) => `#${m[1]}`)
      const rgbs = [...code.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)].map(
        (m) =>
          `#${[m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`,
      )
      const foreign = [...hexes, ...rgbs].filter((c) => !palette.has(c.toLowerCase()))
      const tailwind = code.match(/\b[a-z]+-(white|black)\b(\/\d+)?/g) ?? []
      expect([...foreign, ...tailwind]).toEqual([])
    })
  }
})

// Flat, the way macOS draws its content (Vicent 25/09): surfaces part by tone and a
// hairline, never by glows or drop shadows. Only what floats over the content (menus,
// popovers, the tooltip, toasts, the activity panel) lifts off it, and always by the same
// soft shadow, so "this is on top and will go away" reads one way everywhere. Tailwind's
// five sizes had drifted in one by one; an inset hairline is a border, not a shadow.
describe('flat surfaces, one floating shadow', () => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const sources = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  )

  it('defines the floating shadow in the scrim colour', () => {
    expect(css).toMatch(
      /--shadow-float:[^;]*color-mix\(in srgb, var\(--color-scrim\) \d+%, transparent\)/,
    )
  })

  for (const file of sources) {
    const code = readFileSync(join(root, file), 'utf8')
    it(`${file} lifts only with the floating shadow`, () => {
      const shadows =
        code.match(
          /\bshadow-(?:sm|md|lg|xl|2xl)\b|\bshadow-\[(?!inset|var\(--shadow-float\))[^\]]*\]/g,
        ) ?? []
      expect(shadows).toEqual([])
    })
  }
})

// The fill under the pointer. Dark lifts a surface toward the light, but the light palette's
// panel-2 is its BRIGHTEST tone, so borrowing it for hover lit rows and Settings tabs up as
// white cards that outshone the selected one (Vicent 01/10: "arregla todo en claro"). macOS
// darkens what the pointer is over in light, and only the selection carries real colour.
describe('hover fill', () => {
  const lightHover =
    /\[data-theme="light"\][\s\S]*--color-hover:\s*rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(
      css,
    )
  const over = (bg: string): string => {
    if (!lightHover) throw new Error('no light --color-hover')
    const [, r, g, b, a] = lightHover
    const fg = `#${[r, g, b].map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`
    return blend(fg, bg, Number(a))
  }

  it('lifts a dark surface the way panel-2 always did', () => {
    expect(dark['color-hover']).toBe(dark['color-panel-2'])
  })

  for (const surface of ['color-ink', 'color-panel', 'color-panel-2']) {
    it(`darkens the light ${surface} instead of turning it white`, () => {
      expect(luminance(over(light[surface]))).toBeLessThan(luminance(light[surface]))
    })
  }

  it('stays quieter on the light list than the selected row', () => {
    const ink = light['color-ink']
    expect(contrast(over(ink), ink)).toBeLessThan(contrast(light['color-row-selected'], ink))
  })

  const root = fileURLToPath(new URL('.', import.meta.url))
  const sources = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  )
  for (const file of sources) {
    const code = readFileSync(join(root, file), 'utf8')
    it(`${file} hovers with the hover token, not the white panel-2`, () => {
      expect(code.match(/hover:bg-(?:\[var\(--color-panel-2\)\]|panel-2\b)/g) ?? []).toEqual([])
    })
  }
})

function mediaBlock(query: string): string {
  const start = css.indexOf(`@media (${query})`)
  if (start < 0) return ''
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1)
  }
  return ''
}

describe('macOS Increase contrast turns hairlines and faint greys into firm ones', () => {
  const block = mediaBlock('prefers-contrast: more')

  it('overrides both themes, not only the dark default', () => {
    expect(block).toMatch(/:root\[data-theme\]\s*\{/)
  })

  it('draws separators and boundaries with the control border that already reaches 3:1', () => {
    expect(block).toMatch(/--color-line:\s*var\(--color-input-border\)/)
    expect(block).toMatch(/--color-line-strong:\s*var\(--color-input-border\)/)
  })

  it('lifts the dim and faint greys to the muted one', () => {
    expect(block).toMatch(/--color-fg-faint:\s*var\(--color-fg-muted\)/)
    expect(block).toMatch(/--color-fg-dim:\s*var\(--color-fg-muted\)/)
  })
})

describe('macOS Reduce transparency keeps the dim behind a modal but drops the frosted blur', () => {
  const block = mediaBlock('prefers-reduced-transparency: reduce')

  it('turns off the blur behind modals and floating labels', () => {
    expect(block).toMatch(/\.backdrop-blur-sm\s*\{[^}]*-webkit-backdrop-filter:\s*none/)
    expect(block).toMatch(/\.backdrop-blur-sm\s*\{[^}]*[^-]backdrop-filter:\s*none/)
  })

  const root = fileURLToPath(new URL('.', import.meta.url))
  const sources = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  )
  for (const file of sources) {
    const code = readFileSync(join(root, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
    it(`${file} only blurs with the class the setting turns off`, () => {
      expect(code.match(/backdrop-blur(?!-sm\b)[\w-]*/g) ?? []).toEqual([])
    })
  }
})

// Reopening the player while it slides out ran its entrance keyframes from the very bottom,
// so the half-gone card jumped down before rising again. A transition starts from the value
// on screen, so a change of mind mid-exit turns the card around where it is.
describe('player arrival and exit', () => {
  const rule = (selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at))
  }

  it('moves the card with a transition, never with keyframes', () => {
    expect(rule('.player-card')).toMatch(/transition:[^;]*transform/)
    expect(rule('.player-card')).not.toContain('animation')
    expect(css).not.toContain('.animate-player-in')
    expect(css).not.toContain('.animate-player-out')
  })

  it('rises from below its own height on arrival and leaves back down the same way', () => {
    const start = css.slice(css.lastIndexOf('@starting-style'))
    expect(start).toMatch(
      /\.player-card\s*\{[^}]*transform: translateY\(calc\(100% \+ 0\.75rem\)\)/,
    )
    expect(rule('.player-card[data-leaving]')).toContain(
      'transform: translateY(calc(100% + 0.75rem))',
    )
  })
})

describe('dropdown menu keyboard focus', () => {
  const at = css.indexOf(
    ':is([data-menu] [role="option"], [role="menu"] [role^="menuitem"]):focus-visible',
  )
  const block = at < 0 ? '' : css.slice(at, css.indexOf('}', at))

  it('fills the focused item in the accent like a native menu instead of ringing it', () => {
    expect(block).toContain('background-color: var(--color-accent)')
    expect(block).toContain('box-shadow: none')
  })

  it('turns every label in the focused item to the on-accent colour so dim counts stay legible', () => {
    expect(block).toContain('color: var(--color-on-accent)')
    expect(css).toMatch(
      /:is\(\[data-menu\] \[role="option"\], \[role="menu"\] \[role\^="menuitem"\]\):focus-visible \*\s*\{[^}]*color: var\(--color-on-accent\)/,
    )
  })
})

// A flow row draws red CALLs and coloured hot cues: on the accent fill they drowned (1.25:1 in
// the light theme), so a drawn row takes the quiet hover surface and keeps every colour it draws.
describe('drawn menu row keyboard focus', () => {
  const quiet = '[data-menu] [role="option"][data-quiet-focus]:focus-visible'
  const own = css.indexOf(`${quiet} {`)
  const inner = css.indexOf(`${quiet} * {`)

  it('lays the hover surface under the focused row instead of the accent', () => {
    const rule = own < 0 ? '' : css.slice(own, css.indexOf('}', own))
    expect(rule).toContain('background-color: var(--color-hover)')
    expect(rule).toContain('color: revert-layer')
  })

  it('gives every part of the row its own colour back', () => {
    const rule = inner < 0 ? '' : css.slice(inner, css.indexOf('}', inner))
    expect(rule).toContain('color: revert-layer')
  })
})

function block(open: string): string {
  const start = css.indexOf(open)
  if (start === -1) return ''
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++
    if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1)
  }
  return ''
}

describe('forced colors (Windows High Contrast)', () => {
  const forced = block('@media (forced-colors: active)')

  it('draws the keyboard focus as an outline, since forced colors strips every shadow', () => {
    expect(forced).toMatch(/button:not\(:disabled\):focus-visible/)
    expect(forced).toMatch(/input:focus-visible/)
    expect(forced).toMatch(/outline:\s*2px solid Highlight/)
  })

  it('keeps the focused menu item and the selected row visible without a background', () => {
    expect(forced).toMatch(/\[role="menu"\] \[role\^="menuitem"\]/)
    expect(forced).toMatch(/\[data-selected\]|\[aria-selected="true"\]/)
  })
})

describe('secondary text on the selected row (WCAG 1.4.3 AA)', () => {
  const rules = [
    '.is-applied .text-fg-dim',
    '.is-primary [data-fit] .text-fg-dim',
    '.is-primary [data-testid="track-format"]',
  ]

  for (const selector of rules) {
    const pct = Number(
      css.match(
        new RegExp(
          `${selector.replace(/[.[\]()"]/g, '\\$&')} \\{\\s*color: color-mix\\(in srgb, var\\(--color-on-row-selected\\) (\\d+)%`,
        ),
      )?.[1],
    )

    for (const [theme, t] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      it(`${theme} ${selector} reaches 4.5:1 on the selected row fill`, () => {
        const fill = t['color-row-selected']
        const text = blend(t['color-on-row-selected'], fill, pct / 100)
        expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  it('lets macOS Increase contrast show them at full strength', () => {
    const more = css
      .split('@media (prefers-contrast: more)')
      .slice(1)
      .map((part) => part.slice(0, part.indexOf('\n}\n')))
      .join('\n')
    for (const selector of rules) expect(more).toContain(selector)
  })
})

describe('tone pill labels (WCAG 1.4.3 AA)', () => {
  const listRow = readFileSync(
    fileURLToPath(new URL('./components/ListRow.tsx', import.meta.url)),
    'utf8',
  )
  const blocks = { dark: css.slice(0, split), light: css.slice(split) }

  function label(theme: 'dark' | 'light', tone: string): string {
    const t = theme === 'dark' ? dark : light
    const value = blocks[theme].match(new RegExp(`--color-${tone}-label:\\s*([^;]+);`))?.[1] ?? ''
    const mixed = value.match(
      /color-mix\(in srgb, var\(--color-(\w+)\) (\d+)%, var\(--color-(\w+)\)\)/,
    )
    if (mixed)
      return blend(t[`color-${mixed[3]}`], t[`color-${mixed[1]}`], 1 - Number(mixed[2]) / 100)
    return t[`color-${value.match(/var\(--color-(\w+)\)/)?.[1]}`]
  }

  function surfaces(theme: 'dark' | 'light'): string[] {
    const t = theme === 'dark' ? dark : light
    const hover = t['color-hover'] ?? blend(t['color-fg'], t['color-panel'], 0.07)
    const soft = blend(t['color-accent-soft'], t['color-panel'], 0.85)
    return theme === 'dark' ? [t['color-panel']] : [t['color-panel'], hover, soft]
  }

  for (const tone of ['good', 'warn', 'danger']) {
    const pct = Number(
      listRow.match(new RegExp(`bg-${tone}/(\\d+) text-\\[var\\(--color-${tone}-label\\)\\]`))?.[1],
    )

    for (const theme of ['dark', 'light'] as const) {
      const t = theme === 'dark' ? dark : light
      it(`${theme} ${tone} pill label reaches 4.5:1 on its tint over the list surfaces`, () => {
        for (const surface of surfaces(theme)) {
          const fill = blend(t[`color-${tone}`], surface, pct / 100)
          expect(contrast(label(theme, tone), fill)).toBeGreaterThanOrEqual(4.5)
        }
      })

      it(`${theme} ${tone} pill label reaches 4.5:1 on its opaque tint over the panel`, () => {
        const fill = blend(t[`color-${tone}`], t['color-panel'], pct / 100)
        expect(contrast(label(theme, tone), fill)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

describe('filter count (WCAG 1.4.3 AA)', () => {
  const select = readFileSync(
    fileURLToPath(new URL('./components/Select.tsx', import.meta.url)),
    'utf8',
  )

  it('is drawn in the dim ink, not a faded copy of it', () => {
    expect(select).not.toContain('opacity-70')
  })

  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    it(`${theme} dim ink reaches 4.5:1 on the field behind the trigger`, () => {
      expect(contrast(t['color-fg-dim'], t['color-field'])).toBeGreaterThanOrEqual(4.5)
    })
  }
})

describe('search results arrival', () => {
  it('lands each row in 200ms, so the last of the six staggered rows is in before 300ms', () => {
    expect(css).toMatch(/\.result-in\s*\{[^}]*animation: result-in var\(--duration-state\)/)
    expect(css).toMatch(/\.result-new\s*\{[^}]*result-in var\(--duration-state\)/)
  })

  it('lets a landed row go back to its own styles, so the press shrink, hover and keyboard focus fill still show on it', () => {
    for (const selector of ['result-in', 'result-new']) {
      const body = css.match(new RegExp(`\\.${selector}\\s*\\{[^}]*\\}`))?.[0] ?? ''
      expect(body).toContain('backwards')
      expect(body).not.toMatch(/\bboth\b|\bforwards\b/)
    }
  })

  it('keeps the late-result highlight under reduced motion, since it is a colour cue and not movement', () => {
    const reduced = css.slice(
      css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .result-in'),
    )
    const body = reduced.slice(0, reduced.indexOf('\n}')).match(/\.result-new\s*\{[^}]*\}/)?.[0]
    expect(body).toContain('result-new 1.8s')
    expect(body).not.toContain('result-in')
  })
})

describe('skeleton handoff', () => {
  it('fades content in faster than any state change, so what replaces a skeleton never feels slower to land', () => {
    expect(css).toMatch(
      /\[data-arriving\]\s*\{[^}]*animation: overlay-in var\(--duration-fast\) var\(--ease-standard\)/,
    )
  })

  it('only changes opacity, so it can stay on under reduced motion without moving anything', () => {
    const keyframes = css.match(/@keyframes overlay-in\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(keyframes).toContain('opacity')
    expect(keyframes).not.toMatch(/transform|translate|scale|rotate/)
  })
})

describe('conversion progress', () => {
  it('closes the row ring on the same beat as the convert button fills, since both draw the same job', () => {
    const ring = css.match(/\.progress-ring\s*\{[^}]*\}/)?.[0] ?? ''
    expect(ring).toContain('transition: --progress var(--duration-panel) var(--ease-standard)')
  })
})

describe('toast motion follows the pile at the bottom left', () => {
  const keyframes = (name: string): string =>
    css.match(new RegExp(`@keyframes ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? ''

  it('rises in from below and leaves back down, the edge the pile stands on', () => {
    expect(keyframes('toast-in')).toContain('translateY(8px)')
    expect(keyframes('toast-leave')).toContain('translateY(8px)')
  })

  it('only fades a toast in when motion is reduced', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toMatch(/\.animate-toast-in[\s\S]*?animation: overlay-in/)
  })
})

describe('the track row shimmer stays on the compositor, so a long import does not repaint every waiting row each frame', () => {
  const keyframes = css.match(/@keyframes skeleton-sweep-row \{[\s\S]*?\n\}/)?.[0] ?? ''

  it('animates only transform', () => {
    const props = [...keyframes.matchAll(/^\s{4}([a-z-]+)\s*:/gm)].map((m) => m[1])
    expect(props).toEqual(['transform'])
  })

  it('hides the band when motion is reduced, so a frozen highlight is not painted', () => {
    expect(css).toMatch(/\.skeleton-sweep-row::after\s*\{[^}]*animation: none;[^}]*opacity: 0/)
  })
})

describe('the big figure size', () => {
  it('tightens its tracking, since digits read too loose as they grow', () => {
    const spacing = /--text-figure--letter-spacing:\s*(-[\d.]+)em/.exec(css)?.[1]
    expect(Number(spacing)).toBeLessThan(0)
  })
})

describe('the beside layout', () => {
  it('puts labels beside their inputs once a column reaches 24rem', () => {
    expect(css).toMatch(/@custom-variant beside \{\s*@container \(min-width: 24rem\)/)
  })
})

// The light theme filled the sidebar's playlist, the track's row and Update in the same blue,
// so three things asked to be looked at and none said where the work was (Vicent 29/11). In
// light the sidebar marks its choice the way Finder's does, a grey fill with the icon in the
// accent, and the blue fill is left to the track list. Dark keeps its selection fill there.
describe('sidebar selection', () => {
  const tree = readFileSync(
    fileURLToPath(new URL('./components/SourceTree.tsx', import.meta.url)),
    'utf8',
  )
  const raw = (block: string, token: string) =>
    block.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1].trim() ?? ''
  const darkBlock = css.slice(0, split)
  const lightBlock = css.slice(split)

  it('paints the selected playlist from its own tokens', () => {
    expect(tree).toContain(
      "'is-source-selected bg-[var(--color-source-selected)] text-[var(--color-on-source-selected)]'",
    )
  })

  it('keeps the dark sidebar on the selection fill', () => {
    expect(raw(darkBlock, 'color-source-selected')).toBe('var(--color-row-selected)')
    expect(raw(darkBlock, 'color-on-source-selected')).toBe('var(--color-on-row-selected)')
  })

  const fill = (() => {
    const m = raw(lightBlock, 'color-source-selected').match(
      /rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/,
    )
    return m ? blend(hex(m[1], m[2], m[3]), light['color-ink'], Number(m[4])) : ''
  })()

  it('fills the light selection in grey, leaving the blue to the track list', () => {
    expect(fill).not.toBe('')
    expect(raw(lightBlock, 'color-on-source-selected')).toBe('var(--color-fg)')
    expect(contrast(light['color-fg'], fill)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(fill, light['color-ink'])).toBeGreaterThan(1.1)
  })

  it('colours the light selection icon in the accent, still 3:1 on the grey', () => {
    expect(css).toContain(':root[data-theme="light"] .is-source-selected svg {')
    expect(contrast(light['color-accent'], fill)).toBeGreaterThanOrEqual(3)
  })

  // The track count beside the selected playlist is faint text, and faint on the dark selection
  // fill read 3.0:1: the number that says how big the open playlist is was the hardest to read.
  it('lifts the faint text of the selected playlist, its track count, to 4.5:1 in both themes', () => {
    const at = css.indexOf(':root:not([data-theme="light"]) .is-source-selected {')
    const block = at < 0 ? '' : css.slice(at, css.indexOf('}', at))
    const pct = block.match(
      /--color-fg-faint:\s*color-mix\(in srgb, var\(--color-on-source-selected\) (\d+)%, transparent\);/,
    )?.[1]
    expect(pct).toBeDefined()
    const a = Number(pct) / 100
    const darkOn = dark['color-on-row-selected']
    expect(
      contrast(blend(darkOn, dark['color-row-selected'], a), dark['color-row-selected']),
    ).toBeGreaterThanOrEqual(4.5)
    expect(contrast(light['color-fg-faint'], fill)).toBeGreaterThanOrEqual(4.5)
  })
})

// The light spectrum ran white into a full blue, and as the largest surface on screen it
// outshouted the cover and the primary button. In light it climbs through macOS grey and
// keeps the accent for the loudest content; dark keeps its blue mids and yellow peaks.
describe('spectrum ramp', () => {
  const hook = readFileSync(
    fileURLToPath(new URL('./hooks/useSpectrumDuotone.ts', import.meta.url)),
    'utf8',
  )
  const raw = (block: string, token: string) =>
    block.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1].trim() ?? ''
  const darkBlock = css.slice(0, split)
  const lightBlock = css.slice(split)

  it('reads its three stops from the spectrum tokens', () => {
    expect(hook).toMatch(
      /STOP_VARS = \[\s*'--color-spectrum-floor',\s*'--color-spectrum-mid',\s*'--color-spectrum-peak',?\s*\]/,
    )
  })

  // Silence in the panel's own colour read as a missing piece of the picture, not as silence.
  it('sinks silence into a tone of its own, apart from the panel, in both themes', () => {
    expect(raw(darkBlock, 'color-spectrum-floor')).toBe('var(--color-field)')
    expect(raw(lightBlock, 'color-spectrum-floor')).toBe('var(--color-panel-2)')
  })

  it('keeps the dark ramp through accent to warn', () => {
    expect(raw(darkBlock, 'color-spectrum-mid')).toBe('var(--color-accent)')
    expect(raw(darkBlock, 'color-spectrum-peak')).toBe('var(--color-warn)')
  })

  it('climbs the light ramp through grey and saves the accent for the peaks', () => {
    expect(raw(lightBlock, 'color-spectrum-peak')).toBe('var(--color-accent)')
    const mid = light['color-spectrum-mid']
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(mid.slice(i, i + 2), 16))
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(8)
  })
})

// The editor's fields wore a grey wash and a border on the white panel, two cues for one
// thing. In light a field rests white like a macOS text field; dark keeps the faint lift.
describe('resting field fill', () => {
  const raw = (block: string, token: string) =>
    block.match(new RegExp(`--${token}:\\s*([^;]+);`))?.[1].trim() ?? ''

  it('rests the light field in the field colour and keeps the dark wash', () => {
    expect(raw(css.slice(split), 'color-field-rest')).toBe('var(--color-field)')
    expect(raw(css.slice(0, split), 'color-field-rest')).toBe(
      'color-mix(in srgb, var(--color-panel-2) 30%, transparent)',
    )
  })

  for (const file of ['Field.tsx', 'IncompleteDetail.tsx']) {
    it(`fills ${file} from the resting field token`, () => {
      const code = readFileSync(
        fileURLToPath(new URL(`./components/${file}`, import.meta.url)),
        'utf8',
      )
      expect(code).toContain('bg-[var(--color-field-rest)]')
      expect(code).not.toContain('bg-[var(--color-panel-2)]/30')
    })
  }
})

describe('list row cursor', () => {
  it('draws the arrow over list rows, as Finder and Music do, while buttons keep the hand', () => {
    const pointer = css.indexOf('button:not(:disabled)')
    const rows = css.search(/button\[data-list-row\]\s*\{\s*cursor:\s*default;?\s*\}/)
    expect(rows).toBeGreaterThan(pointer)
  })
})

// A menu opened from the keyboard is marked data-bare and must skip its pop, reduced motion
// or not: the keystroke's answer is the next frame.
describe('menus opened from the keyboard', () => {
  it('drops the pop of a bare menu', () => {
    expect(css).toMatch(
      /\.animate-pop-flat\[data-bare=["']true["']\]\s*\{\s*animation:\s*none;\s*\}/,
    )
  })
})

describe('star punch', () => {
  it('lasts at most 240ms, so a second rating is not waiting on the first flourish', () => {
    const seconds = css.match(/\.star-punch\s*\{[^}]*animation: star-punch ([\d.]+)s/)?.[1]
    expect(Number(seconds) * 1000).toBeLessThanOrEqual(240)
  })
})

// The section strip of the cue editor labels each run in text-label size, so its chips need
// 4.5:1 on the editor panel in both themes. Measured in the app: light Chorus, white over the
// accent at 70%, read 3.2:1; dark Chorus read 4.2:1 and dark Bridge 4.4:1. Each chip's fill is
// resolved from its theme's own block only, so a later scoped or media rule declaring the same
// token is never mistaken for the theme's value.
describe('cue section chips (WCAG 1.4.3 AA)', () => {
  const blocks = { dark: block('@theme {'), light: block(':root[data-theme="light"] {') }
  const palettes = { dark, light }

  const fillOf = (theme: keyof typeof blocks, kind: keyof typeof TONE): string => {
    const t = palettes[theme]
    const direct = TONE[kind].match(/bg-\[var\(--(color-[\w-]+)\)\]\/(\d+)/)
    if (direct) return blend(t[direct[1]], t['color-panel'], Number(direct[2]) / 100)
    const mixed = TONE[kind].match(
      /bg-\[color-mix\(in_\w+,var\(--(color-[\w-]+)\)_var\(--(phrase-[\w-]+)\),transparent\)\]/,
    )
    if (!mixed) throw new Error(`no fill for ${kind}`)
    const share = blocks[theme].match(new RegExp(`--${mixed[2]}:\\s*(\\d+)%;`))?.[1]
    if (!share) throw new Error(`no --${mixed[2]} in the ${theme} block`)
    return blend(t[mixed[1]], t['color-panel'], Number(share) / 100)
  }

  const labelOf = (theme: keyof typeof blocks, kind: keyof typeof TONE): string => {
    const m = TONE[kind].match(/text-(?:\[var\(--)?(color-[\w-]+|fg[\w-]*)/)
    if (!m) throw new Error(`no label for ${kind}`)
    return palettes[theme][m[1].startsWith('color-') ? m[1] : `color-${m[1]}`]
  }

  for (const theme of ['dark', 'light'] as const) {
    for (const kind of Object.keys(TONE) as (keyof typeof TONE)[]) {
      it(`labels the ${theme} ${kind} chip at 4.5:1 on the editor panel`, () => {
        expect(contrast(labelOf(theme, kind), fillOf(theme, kind))).toBeGreaterThanOrEqual(4.5)
      })
    }
  }

  // A solid accent Chorus chip in light was the same blue as the primary button, so the cue
  // editor showed two equal calls to action. Chorus keeps the strongest tint of the strip so it
  // still leads the sections, but a tint, a clear step away from the button's solid blue.
  it('tints the light Chorus chip a step away from the solid accent the primary button wears', () => {
    expect(contrast(fillOf('light', 'chorus'), light['color-accent'])).toBeGreaterThan(2)
  })

  it('keeps Chorus the loudest section of the strip in both themes', () => {
    for (const theme of ['dark', 'light'] as const) {
      const panel = palettes[theme]['color-panel']
      const loudness = (kind: keyof typeof TONE): number => contrast(fillOf(theme, kind), panel)
      for (const kind of ['up', 'down', 'intro'] as const)
        expect(loudness('chorus')).toBeGreaterThan(loudness(kind))
    }
  })
})

// The line is drawn on the bar (ink) and on the editor's panel, at full window and at the foot of
// the one by one review.
describe('the grounds of the line of the bar', () => {
  const rule = (selector: string): string => {
    const start = css.indexOf(`\n${selector} {`)
    return start < 0 ? '' : css.slice(start, css.indexOf('}', start))
  }
  const share = (block: string, name: string): number => {
    const found = block.match(new RegExp(`${name}[^;]*?(\\d+)%`))?.[1]
    if (!found) throw new Error(`no share for ${name}`)
    return Number(found) / 100
  }
  const lightRule = rule(':root[data-theme="light"] .line-surface[data-tone]')

  for (const [theme, t] of [
    ['dark', dark],
    ['light', light],
  ] as const) {
    const neutral = (ground: string): string =>
      theme === 'dark' ? t['color-panel-2'] : blend(t['color-fg'], ground, SOURCE_SELECTED_SHARE)
    const action = (): string =>
      theme === 'dark'
        ? t['color-accent']
        : blend(t['color-accent-hover'], t['color-fg'], share(lightRule, '--line-action:'))
    const tint = (tone: 'warn' | 'bad', ground: string): string =>
      blend(
        t[tone === 'warn' ? 'color-warn' : 'color-danger'],
        ground,
        share(rule(`:root[data-theme] .line-surface[data-tone="${tone}"]`), '--rest:'),
      )
    for (const place of ['color-ink', 'color-panel']) {
      const grounds = () => ({
        neutral: neutral(t[place]),
        warn: tint('warn', t[place]),
        bad: tint('bad', t[place]),
      })
      it(`stand apart from the ${theme} ${place}, or a message is one more word of the bar`, () => {
        for (const ground of Object.values(grounds()))
          expect(contrast(ground, t[place])).toBeGreaterThan(1.2)
      })
      it(`keep the text and the action at 4.5:1 on the ${theme} ${place}`, () => {
        for (const ground of Object.values(grounds())) {
          expect(contrast(t['color-fg'], ground)).toBeGreaterThanOrEqual(4.5)
          expect(contrast(action(), ground)).toBeGreaterThanOrEqual(4.5)
        }
      })
      // The strongest moment of the tint is also when the message is first read.
      it(`keep the text at 4.5:1 on the ${theme} ${place} while a message arrives`, () => {
        for (const [tone, colour] of [
          ['plain', 'color-accent'],
          ['done', 'color-good'],
          ['warn', 'color-warn'],
          ['bad', 'color-danger'],
        ]) {
          const block =
            theme === 'light' ? lightRule : rule(`:root .line-surface[data-tone="${tone}"]`)
          const peak = blend(t[colour], t[place], share(block, '--peak:'))
          expect(contrast(t['color-fg'], peak)).toBeGreaterThanOrEqual(4.5)
        }
      })
      it(`keep the mark of a count at 3:1 on its ${theme} tint over ${place}`, () => {
        for (const [tone, colour] of [
          ['warn', 'color-warn'],
          ['bad', 'color-danger'],
        ] as const) {
          const chip = blend(
            t[colour],
            neutral(t[place]),
            share(rule(`.line-count[data-tone="${tone}"]`), 'background-color:'),
          )
          expect(contrast(t[colour], chip)).toBeGreaterThanOrEqual(3)
          expect(contrast(t['color-fg'], chip)).toBeGreaterThanOrEqual(4.5)
        }
      })
    }
  }
})

describe('empty state rings', () => {
  const rule = css.match(/\.empty-disc-ping\s*\{[^}]*animation:\s*([^;]+);/)?.[1] ?? ''

  it('stop after a few pulses, since a ring left running kept the GPU busy on an idle, even minimised, window', () => {
    expect(rule).not.toMatch(/\binfinite\b/)
    expect(rule).toMatch(/\s3\s/)
  })

  it('hold their last, faded frame once they stop, or each would settle back as a full blue ring on the rim', () => {
    expect(rule).toMatch(/\bboth\b/)
  })
})
