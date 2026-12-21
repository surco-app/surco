import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import Footer from '../components/Footer'
import { StatsSkeleton, StatsView } from '../components/Stats'
import { LANGUAGES, loadI18n } from '../i18n'
import { PAGES } from './nav'
import type { Stats } from './stats'

const stats: Stats = {
  days: [
    { date: '2026-06-02', mac: 4, windows: 3, estimated: true },
    { date: '2026-10-29', mac: 272, windows: 750, estimated: true },
    { date: '2026-10-30', mac: 273, windows: 757 },
  ],
  versions: [
    { version: 'v1.17.0', mac: 4, windows: 2, installs: 1 },
    { version: 'v1.16.0', mac: 8, windows: 5, installs: 9 },
  ],
  usage: [{ week: '2026-10-26', mac: 8, windows: 5 }],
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
  it('heads with the new installs of Mac and Windows added up on the latest day', () => {
    expect(text(render(StatsView, { stats }), 'stats-total')).toBe('1.030')
  })

  it('labels the total without a start date, which reads as an arbitrary cut to someone who does not know when Surco first shipped', () => {
    expect(text(render(StatsView, { stats }), 'stats-total-label')).toBe(
      'Instalaciones nuevas, sin actualizaciones ni bots',
    )
  })

  it('names what the big number counts right above it, in every language, so nobody reads it as every download', async () => {
    for (const lang of LANGUAGES) {
      const html = renderIn(await loadI18n(lang), StatsView, { stats })
      const label = html.indexOf('data-testid="stats-total-label"')
      expect(label, lang).toBeGreaterThan(-1)
      expect(label, lang).toBeLessThan(html.indexOf('data-testid="stats-total"'))
      const first = text(html, 'stats-total-label')?.charAt(0) ?? ''
      expect(first, lang).toBe(first.toLocaleUpperCase(lang))
    }
  })

  it('folds Mac and Windows into one quiet line under the figure, so the page keeps a single headline number', () => {
    const big = { ...stats, days: [{ date: '2026-10-30', mac: 1200, windows: 309 }] }
    const html = render(StatsView, { stats: big })
    expect(text(html, 'stats-mac')).toBe('1.200')
    expect(text(html, 'stats-windows')).toBe('309')
    expect(html.indexOf('data-testid="stats-total"')).toBeLessThan(
      html.indexOf('data-testid="stats-mac"'),
    )
    expect(html.indexOf('data-testid="stats-mac"')).toBeLessThan(
      html.indexOf('data-testid="stats-weekly"'),
    )
    const line = html.slice(
      html.indexOf('data-testid="stats-mac"'),
      html.indexOf('data-testid="stats-windows"'),
    )
    expect(line).not.toContain('<div')
    expect(line).toMatch(/aria-hidden="true"[^>]*>·</)
  })

  it('shows the last 7 and 30 days as plus figures, and +0 on a quiet week rather than hiding it', () => {
    const flat = {
      ...stats,
      days: [
        { date: '2026-10-29', mac: 273, windows: 757 },
        { date: '2026-10-30', mac: 273, windows: 757 },
      ],
    }
    expect(text(render(StatsView, { stats: flat }), 'stats-week')).toBe('+0')
    expect(text(render(StatsView, { stats }), 'stats-month')).toBe('+1.023')
  })

  // Spanish leaves four-digit numbers ungrouped by default, which reads as a year next to
  // the five-digit ones that will follow.
  it('groups thousands in every figure', () => {
    const big = { ...stats, days: [{ date: '2026-10-30', mac: 1200, windows: 0 }] }
    expect(text(render(StatsView, { stats: big }), 'stats-mac')).toBe('1.200')
  })

  it('shows no Linux figure, which would be mostly automatic fetches', () => {
    expect(render(StatsView, { stats })).not.toContain('stats-linux')
  })

  it('says from which day the history stops being a reconstruction', () => {
    expect(text(render(StatsView, { stats }), 'stats-measured-since')).toContain('30 de octubre')
  })

  it('puts each version’s new installs right after it and its updates after that, under one row of headings, so nobody reads the updates as installs', async () => {
    const labels = {
      es: ['Versión', 'Instalaciones nuevas', 'Actualizaciones'],
      en: ['Version', 'New installs', 'Updates'],
    } as const
    for (const lang of ['es', 'en'] as const) {
      const i18n = await loadI18n(lang)
      const html = renderToStaticMarkup(
        createElement(I18nextProvider, { i18n }, createElement(StatsView, { stats })),
      )
      const head = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'))
      expect(head.match(/<tr/g), lang).toHaveLength(1)
      expect(
        [...head.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]),
        lang,
      ).toEqual(labels[lang])
      const row = html.slice(
        html.indexOf('>v1.16.0<'),
        html.indexOf('</tr>', html.indexOf('>v1.16.0<')),
      )
      expect(row.indexOf('stats-version-installs-v1.16.0'), lang).toBeLessThan(
        row.indexOf('stats-version-mac-v1.16.0'),
      )
    }
  })

  it('lists the latest versions newest first', () => {
    const html = render(StatsView, { stats })
    expect(html.indexOf('v1.17.0')).toBeLessThan(html.indexOf('v1.16.0'))
  })

  it('gives each version its updates and new installs and nothing else, because how long it stayed the newest tells a visitor nothing', () => {
    const html = render(StatsView, { stats })
    expect(html).not.toContain('stats-version-hours')
    expect(html).not.toContain('Horas')
    expect(text(html, 'stats-version-mac-v1.16.0')).toBe('8')
    expect(text(html, 'stats-version-windows-v1.16.0')).toBe('5')
    expect(text(html, 'stats-version-installs-v1.16.0')).toBe('+9')
  })

  it('states how many computers updated to the newest version that has updates, naming it, as a smaller second figure under the new installs', async () => {
    const busy = {
      ...stats,
      versions: [
        { version: 'v1.18.0', mac: 0, windows: 0, installs: 2 },
        { version: 'v1.17.0', mac: 1100, windows: 200, installs: 4 },
        { version: 'v1.16.0', mac: 3000, windows: 0, installs: 7 },
      ],
    }
    const html = render(StatsView, { stats: busy })
    expect(text(html, 'stats-usage-latest')).toBe('1.300')
    expect(html).toContain('equipos se actualizaron a la v1.17.0')
    expect(renderIn(await loadI18n('en'), StatsView, { stats: busy })).toContain(
      'computers updated to v1.17.0',
    )
    expect(html.indexOf('data-testid="stats-total"')).toBeLessThan(
      html.indexOf('data-testid="stats-usage-latest"'),
    )
    for (const lang of LANGUAGES) {
      const translated = renderIn(await loadI18n(lang), StatsView, { stats: busy })
      const figure = translated.slice(
        translated.indexOf('data-testid="stats-usage-figure"'),
        translated.indexOf('</p>', translated.indexOf('data-testid="stats-usage-figure"')),
      )
      expect(figure, lang).toContain('v1.17.0')
      expect(translated, lang).not.toContain('{{')
    }
  })

  it('keeps the number and its words in one sentence that each language spaces itself, so Japanese reads 1,300台 with no gap', async () => {
    const busy = {
      ...stats,
      versions: [{ version: 'v1.17.0', mac: 1100, windows: 200, installs: 4 }],
    }
    expect(renderIn(await loadI18n('ja'), StatsView, { stats: busy })).toMatch(
      /data-testid="stats-usage-latest"[^>]*>1,300<\/span>台のコンピュータが v1\.17\.0/,
    )
    expect(render(StatsView, { stats: busy })).toMatch(
      /data-testid="stats-usage-latest"[^>]*>1\.300<\/span> equipos se actualizaron a la v1\.17\.0/,
    )
  })

  it('reads singular when a single computer updated, so the figure never says 1 computers', async () => {
    const one = { ...stats, versions: [{ version: 'v1.17.0', mac: 1, windows: 0, installs: 4 }] }
    expect(render(StatsView, { stats: one })).toContain('equipo se actualizó a la v1.17.0')
    expect(renderIn(await loadI18n('en'), StatsView, { stats: one })).toContain(
      'computer updated to v1.17.0',
    )
  })

  it('leaves the second figure and the chart out before any version has been updated to, instead of showing zero computers', () => {
    const fresh = {
      ...stats,
      usage: [],
      versions: [{ version: 'v1.17.0', mac: 0, windows: 0, installs: 4 }],
    }
    const html = render(StatsView, { stats: fresh })
    expect(html).not.toContain('stats-usage-latest')
    expect(html).not.toContain('NaN')
    expect(html).toContain('data-testid="stats-usage"')
    const usage = html.slice(
      html.indexOf('data-testid="stats-usage"'),
      html.indexOf('data-testid="stats-versions"'),
    )
    expect(usage).not.toContain('<svg')
  })

  it('dims the first and last weekly bars and says they are partial weeks, so an unfinished week does not read as a drop', async () => {
    const html = render(StatsView, { stats })
    const weekly = html.slice(
      html.indexOf('data-testid="stats-weekly"'),
      html.indexOf('data-testid="stats-usage"'),
    )
    const partial = [...weekly.matchAll(/<g data-partial="true"[^>]*>([\s\S]*?)<\/g>/g)]
    expect(partial).toHaveLength(2)
    for (const [group, inner] of partial) {
      expect(group).toContain('opacity="0.4"')
      for (const title of inner.match(/<title>[^<]*<\/title>/g) ?? []) {
        expect(title).toMatch(/ · semana incompleta<\/title>$/)
      }
    }
    expect(weekly).toContain('data-testid="stats-partial-legend"')
    expect(text(weekly, 'stats-partial-legend-label')).toBe('Semana incompleta')
    for (const lang of LANGUAGES) {
      const translated = renderIn(await loadI18n(lang), StatsView, { stats })
      expect(text(translated, 'stats-partial-legend-label'), lang).toBeTruthy()
      expect(translated, lang).not.toContain('stats.partialWeek')
    }
  })

  it('draws the partial-week swatch as a dimmed bar holding both platform tones, so it is not mistaken for a third platform', () => {
    const html = render(StatsView, { stats })
    const swatch = html.slice(
      html.indexOf('data-testid="stats-partial-swatch"'),
      html.indexOf('data-testid="stats-partial-legend-label"'),
    )
    expect(swatch.match(/<span[^>]*><\/span>/g)).toHaveLength(2)
  })

  it('leaves the computers-updating chart undimmed, since its weeks follow releases, not days', () => {
    const html = render(StatsView, { stats })
    const usage = html.slice(
      html.indexOf('data-testid="stats-usage"'),
      html.indexOf('data-testid="stats-versions"'),
    )
    expect(usage).not.toContain('data-partial')
    expect(usage).not.toContain('stats-partial-legend')
  })

  it('adds no partial-week legend when every week is whole', () => {
    const whole = {
      ...stats,
      days: [
        { date: '2026-10-19', mac: 200, windows: 700 },
        { date: '2026-11-01', mac: 273, windows: 757 },
      ],
    }
    const html = render(StatsView, { stats: whole })
    expect(html).not.toContain('data-partial')
    expect(html).not.toContain('stats-partial-legend')
  })

  it('draws a dashed trend over the new installs and names it in the legend, so growth reads past the spikes', async () => {
    const html = render(StatsView, { stats })
    const weekly = html.slice(
      html.indexOf('data-testid="stats-weekly"'),
      html.indexOf('data-testid="stats-usage"'),
    )
    expect(weekly).toMatch(/<polyline[^>]*data-testid="stats-trend"[^>]*stroke-dasharray/)
    expect(text(weekly, 'stats-trend-legend-label')).toBe('Tendencia')
    for (const lang of LANGUAGES) {
      const translated = renderIn(await loadI18n(lang), StatsView, { stats })
      expect(text(translated, 'stats-trend-legend-label'), lang).toBeTruthy()
      expect(translated, lang).not.toContain('stats.trend')
    }
  })

  it('keeps the trend off the computers-updating chart, whose bars follow releases, not weeks of growth', () => {
    const html = render(StatsView, { stats })
    const usage = html.slice(
      html.indexOf('data-testid="stats-usage"'),
      html.indexOf('data-testid="stats-versions"'),
    )
    expect(usage).not.toContain('stats-trend')
  })

  it('draws the computers updating each week as its own chart, apart from new installs', () => {
    expect(render(StatsView, { stats })).toContain('data-testid="stats-usage"')
  })
})
