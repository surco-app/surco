import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { HeroStatsView } from '../components/HeroStats'
import { loadI18n } from '../i18n'
import { PAGES } from './nav'
import type { Stats } from './stats'

const stats: Stats = {
  days: [
    { date: '2026-11-01', mac: 300, windows: 800 },
    { date: '2026-11-04', mac: 335, windows: 845 },
    { date: '2026-11-11', mac: 371, windows: 928 },
  ],
  versions: [],
  usage: [],
}

const es = await loadI18n('es')

const render = (s: Stats) =>
  renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: es }, createElement(HeroStatsView, { stats: s })),
  )

const text = (html: string, testid: string) =>
  html.match(new RegExp(`data-testid="${testid}"[^>]*>([^<]*)<`))?.[1]

// The stats page was only reachable from the footer, so nobody found it. The hero shows the
// same headline figure the page opens with, right under the download, and links there.
describe('hero stats', () => {
  it('shows the same total the stats page heads with, thousands grouped', () => {
    expect(text(render(stats), 'hero-stats-total')).toBe('1.299')
  })

  it('counts the Mac and Windows installs of the last seven days, the page’s measure of new people', () => {
    expect(text(render(stats), 'hero-stats-week')).toBe('+119')
  })

  // A quiet week would read as "nobody downloads this" right next to the download button.
  it('leaves the weekly figure out when the week brought no installs', () => {
    const flat = {
      ...stats,
      days: stats.days.map((d) => ({ ...d, mac: 371, windows: 928 })),
    }
    expect(render(flat)).not.toContain('hero-stats-week')
  })

  it('calls the pill’s figure new installs, the same words as the stats page, so the two never seem to disagree', async () => {
    const one = { ...stats, days: [{ date: '2026-11-11', mac: 1, windows: 0 }] }
    const wording = (html: string) =>
      html
        .slice(html.indexOf('>', html.indexOf('data-testid="hero-stats-total"')) + 1)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
    const en = await loadI18n('en')
    const renderEn = (s: Stats) =>
      renderToStaticMarkup(
        createElement(I18nextProvider, { i18n: en }, createElement(HeroStatsView, { stats: s })),
      )
    expect(wording(render(one))).toMatch(/^ ?1 instalación nueva\b/)
    expect(wording(render(stats))).toMatch(/^ ?1\.299 instalaciones nuevas\b/)
    expect(wording(renderEn(one))).toMatch(/^ ?1 new install\b/)
    expect(wording(renderEn(stats))).toMatch(/^ ?1,299 new installs\b/)
  })

  it('links the stats page', () => {
    expect(render(stats)).toMatch(
      new RegExp(`href="${PAGES.stats.es}"[^>]*data-testid="hero-stats-link"`),
    )
  })
})
