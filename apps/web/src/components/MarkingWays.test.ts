// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, loadI18n } from '../i18n'
import es from '../i18n/locales/es.json'
import { loadCueFlowWords } from '../lib/cueFlowWords'
import { MARKING_WAYS, markingWayRows } from '../lib/markingWays'
import { PAGES } from '../lib/nav'
import { INDEXABLE_PATHS } from '../lib/sitemap'
import MarkingWays from './MarkingWays'

async function render(lng: (typeof LANGUAGES)[number]): Promise<Document> {
  const html = renderToStaticMarkup(
    createElement(
      I18nextProvider,
      { i18n: await loadI18n(lng) },
      createElement(MarkingWays, { words: await loadCueFlowWords(lng) }),
    ),
  )
  return new DOMParser().parseFromString(html, 'text/html')
}

describe.each(LANGUAGES)('marking ways page in %s', (lng) => {
  it('shows one row per way with its name linked, Open in Surco and a wave', async () => {
    const doc = await render(lng)
    const rows = markingWayRows(MARKING_WAYS, await loadCueFlowWords(lng))
    const shown = [...doc.querySelectorAll('[data-testid="marking-way"]')]
    expect(shown).toHaveLength(rows.length)
    for (const [i, row] of rows.entries()) {
      const name = shown[i].querySelector('[data-testid="marking-way-name"]')
      expect(name?.textContent).toBe(row.name)
      expect(name?.getAttribute('href')).toBe(row.href)
      expect(shown[i].querySelector('[data-testid="marking-way-open"]')?.getAttribute('href')).toBe(
        row.openHref,
      )
      expect(shown[i].querySelector('[data-testid="flow-wave"]')).not.toBeNull()
    }
  })

  it('offers no description line where the flow has none', async () => {
    const doc = await render(lng)
    const rows = markingWayRows(MARKING_WAYS, await loadCueFlowWords(lng))
    const shown = [...doc.querySelectorAll('[data-testid="marking-way"]')]
    for (const [i, row] of rows.entries()) {
      const text = shown[i].querySelector('[data-testid="marking-way-description"]')?.textContent
      expect(text ?? null).toBe(row.description)
    }
  })

  it('invites to share a way by mail', async () => {
    const doc = await render(lng)
    expect(doc.querySelector('[data-testid="marking-ways-share"]')?.getAttribute('href')).toBe(
      'mailto:hello@vicent.io',
    )
  })
})

describe('marking ways copy', () => {
  // The closing line tells a DJ which menu entry to press, so it has to read as Surco's own.
  it.each(LANGUAGES)('names the Copy link entry as Surco says it in %s', async (lng) => {
    const words = await loadCueFlowWords(lng)
    const doc = await render(lng)
    expect(doc.querySelector('[data-testid="marking-ways-closing"]')?.textContent).toContain(
      words('settings.cueFlows.copyLink'),
    )
  })

  // The intro follows a plural, «flows»; a singular pronoun there points at nothing.
  it('asks to open one of the flows in Catalan and Italian, not an «it» with nothing to point at', async () => {
    const intro = async (lng: (typeof LANGUAGES)[number]) =>
      (await render(lng)).querySelector('[data-testid="marking-ways-intro"]')?.textContent
    expect(await intro('ca')).toBe(
      "Fluxos que col·loquen els teus cues sols. Obre'n un a Surco i s'afegeix als teus fluxos sense tocar els teus.",
    )
    expect(await intro('it')).toBe(
      'Flussi che mettono i tuoi cue da soli. Aprine uno in Surco e viene aggiunto ai tuoi flussi senza toccare i tuoi.',
    )
  })

  it('speaks Spanish as the brief words it', async () => {
    const doc = await render('es')
    expect(doc.querySelector('h1')?.textContent).toBe('Maneras de marcar')
    expect(doc.querySelector('[data-testid="marking-ways-intro"]')?.textContent).toBe(
      'Flujos que colocan tus cues solos. Abre uno en Surco y se añade a tus flujos sin tocar los tuyos.',
    )
    expect(doc.querySelector('[data-testid="marking-ways-closing"]')?.textContent).toBe(
      '¿Tienes una manera de marcar que funciona? Compártela desde Surco con Copiar enlace y mándanosla.',
    )
    expect(es.markingWays.metaTitle).toContain('Maneras de marcar')
  })

  it('is in the sitemap in all eight languages', () => {
    for (const path of Object.values(PAGES.markingWays)) expect(INDEXABLE_PATHS).toContain(path)
    expect(Object.keys(PAGES.markingWays)).toHaveLength(8)
  })
})
