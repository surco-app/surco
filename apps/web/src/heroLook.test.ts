// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { HeroStatsView } from './components/HeroStats'
import LatestRelease from './components/LatestRelease'
import { loadI18n } from './i18n'
import type { Stats } from './lib/stats'

const i18n = await loadI18n('es')
const html = renderToStaticMarkup(
  createElement(I18nextProvider, { i18n }, createElement(LatestRelease)),
)
const doc = new DOMParser().parseFromString(html, 'text/html')

describe('hero small print', () => {
  const stats: Stats = {
    days: [
      { date: '2026-11-01', mac: 300, windows: 400 },
      { date: '2026-11-11', mac: 330, windows: 430 },
    ],
  }
  const pill = new DOMParser().parseFromString(
    renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(HeroStatsView, { stats })),
    ),
    'text/html',
  )
  const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/)

  it('draws the stats pill in the family grays, an outline with ink figures that turns to ink under the pointer', () => {
    const box = pill.querySelector('[data-testid="hero-stats-pill"]')
    expect(classes(box)).toContain('border-line')
    expect(classes(box).some((c) => c.startsWith('bg-'))).toBe(false)
    expect(classes(pill.querySelector('[data-testid="hero-stats-total"]'))).toContain('text-fg')
    expect(classes(box)).toContain('hover:text-fg')
    expect(box?.outerHTML).not.toMatch(/text-(blue|green|cyan)/)
  })

  it("keeps Surco blue for the release label alone, set in mono like the family's version line", () => {
    const release = doc.querySelector('[data-testid="latest-release"]')
    const label = doc.querySelector('[data-testid="latest-release-label"]')
    expect(classes(label)).toContain('text-blue')
    expect(classes(label)).toContain('font-mono')
    const accented = [...(release?.querySelectorAll('*') ?? [])].filter((el) =>
      classes(el).includes('text-blue'),
    )
    expect(accented).toEqual([label])
  })
})
