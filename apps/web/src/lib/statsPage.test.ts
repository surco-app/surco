import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import Footer from '../components/Footer'
import StatsPage, { hasFigures, StatsSkeleton, StatsView } from '../components/Stats'
import { LANGUAGES, loadI18n } from '../i18n'
import { PAGES } from './nav'
import type { Stats } from './stats'

const stats: Stats = {
  days: [
    { date: '2026-06-02', mac: 4, windows: 3, estimated: true },
    { date: '2026-10-29', mac: 272, windows: 750, estimated: true },
    { date: '2026-10-30', mac: 273, windows: 757 },
  ],
  updates: 2900,
  updated: 130,
}
const versioned: Stats = {
  ...stats,
  perVersion: {
    'v1.60.0': { installs: 14, updates: 1058 },
    'v1.59.1': { installs: 5, updates: 49 },
  },
}

const es = await loadI18n('es')

function render<P extends object>(node: (props: P) => ReactNode, props: P): string {
  return renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: es }, createElement(node, props)),
  )
}

function renderIn<P extends object>(
  i18n: Awaited<ReturnType<typeof loadI18n>>,
  node: (props: P) => ReactNode,
  props: P,
): string {
  return renderToStaticMarkup(createElement(I18nextProvider, { i18n }, createElement(node, props)))
}

const text = (html: string, testid: string) => {
  const match = html.match(new RegExp(`data-testid="${testid}"[^>]*>([^<]*)<`))
  expect(match, `${testid} not found`).not.toBeNull()
  return match?.[1]
}

// The footer's bare number summed bot fetches and Windows and Linux updates, so it climbed
// with every release whether anyone new arrived or not. The figures live on their own
// page now, where each one says what it counts.
describe('footer', () => {
  it('links the stats page instead of showing a download count', () => {
    const html = render(Footer, {})
    expect(html).not.toContain('download-count')
    expect(html).toMatch(new RegExp(`href="${PAGES.stats.es}"[^>]*data-testid="footer-stats"`))
  })
})

// The figures take a GitHub round trip or two. A line of text in their place left the page
// empty and then pushed everything down when they arrived; the skeleton keeps their shape
// and says nothing on screen, while a screen reader still hears that they are loading.
describe('stats skeleton', () => {
  it('announces the loading to assistive tech without visible text', () => {
    const html = render(StatsSkeleton, {})
    expect(html).toMatch(/data-testid="stats-loading"[^>]*role="status"/)
    expect(html).toContain('aria-label="Cargando cifras…"')
    expect(html.replace(/<[^>]*>/g, '')).toBe('')
  })
})

describe('stats page', () => {
  // One bare figure of new installs read as every download Surco ever had, and made it look
  // far smaller than it is. The parts stay beside the total so nobody takes updates for people.
  it('heads with every download and says how many are new installs and how many updates', () => {
    const html = render(StatsView, { stats })
    expect(text(html, 'stats-total')).toBe('3.930')
    expect(text(html, 'stats-installs')).toBe('1.030')
    expect(text(html, 'stats-updates')).toBe('2.900')
  })

  it('shows no figures from a history without updates, whose total would pass installs off as downloads', () => {
    expect(hasFigures(stats)).toBe(true)
    expect(hasFigures({ days: stats.days })).toBe(false)
  })

  it('names what the number counts in the page title, in every language, so nobody reads it as people', async () => {
    for (const lang of LANGUAGES) {
      const html = renderIn(await loadI18n(lang), StatsPage, {})
      expect(html.match(/<h1/g), lang).toHaveLength(1)
      expect(text(html, 'stats-title'), lang).toContain('Surco')
    }
  })

  it('folds the last 30 days, Mac and Windows into one quiet line, so the page keeps a single headline number', () => {
    const html = render(StatsView, { stats })
    expect(text(html, 'stats-month')).toBe('+1.023')
    expect(text(html, 'stats-mac')).toBe('273')
    expect(text(html, 'stats-windows')).toBe('757')
  })

  // Spanish leaves four-digit numbers ungrouped by default, which reads as a year.
  it('groups thousands in every figure', () => {
    const big = { ...stats, days: [{ date: '2026-10-30', mac: 1200, windows: 0 }] }
    expect(text(render(StatsView, { stats: big }), 'stats-mac')).toBe('1.200')
  })

  it('draws one bar per week, Mac and Windows together, as tall as its share of the busiest week', () => {
    const weekly = {
      days: [
        { date: '2026-10-05', mac: 5, windows: 5 },
        { date: '2026-10-11', mac: 10, windows: 10 },
        { date: '2026-10-18', mac: 40, windows: 20 },
      ],
    }
    const html = render(StatsView, { stats: weekly })
    const heights = [...html.matchAll(/data-testid="stats-bar"[^>]*height:([\d.]+)%/g)]
    expect(heights.map((m) => Number(m[1]))).toEqual([50, 100])
  })

  it('dims the first and last bars when their weeks are partial, so an unfinished week does not read as a drop', () => {
    const html = render(StatsView, { stats })
    expect(html.match(/data-partial="true"/g)).toHaveLength(2)
  })

  it('states how many computers moved to one version, and leaves the figure out when there is none', async () => {
    expect(text(render(StatsView, { stats }), 'stats-updated')).toBe('130')
    expect(render(StatsView, { stats: { days: stats.days } })).not.toContain('stats-updated')
    expect(render(StatsView, { stats: { ...stats, updated: 0 } })).not.toContain('stats-updated')
    expect(render(StatsView, { stats: { ...stats, updated: 1 } })).toContain('equipo se actualizó')
    expect(renderIn(await loadI18n('ja'), StatsView, { stats })).toMatch(/>130<\/span>台/)
  })

  // Installs and updates side by side tell a version that brought people from one that only
  // moved the ones already here.
  it('says for each version how many installed Surco for the first time and how many updated', () => {
    const html = render(StatsView, { stats: versioned })
    expect(text(html, 'stats-version-installs-1.60.0')).toBe('14')
    expect(text(html, 'stats-version-updates-1.60.0')).toBe('1.058')
    expect(text(html, 'stats-version-installs-1.59.1')).toBe('5')
    expect(html.indexOf('1.60.0')).toBeLessThan(html.indexOf('1.59.1'))
  })

  it('leaves the versions out when the history has none, instead of an empty table', () => {
    expect(render(StatsView, { stats })).not.toContain('stats-versions')
  })

  it('says from which day the history stops being a reconstruction', () => {
    expect(text(render(StatsView, { stats }), 'stats-measured-since')).toContain('30 de octubre')
  })

  it('leaves no placeholder unfilled in any language', async () => {
    for (const lang of LANGUAGES) {
      const html = renderIn(await loadI18n(lang), StatsView, { stats: versioned })
      expect(html, lang).not.toContain('{{')
      expect(html, lang).not.toMatch(/>stats\./)
    }
  })
})
