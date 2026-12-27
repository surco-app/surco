// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { CONVERT_PAGES } from '../lib/convertPages'
import guideShots from '../lib/guideShots.json'
import ConvertPage from './ConvertPage'

const I18N = Object.fromEntries(
  await Promise.all(
    LANGUAGES.map(async (lng) => [lng, await loadI18n(lng, { releases: true })] as const),
  ),
)

const page = (lang: Language, child: ReactElement) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(createElement(I18nextProvider, { i18n: I18N[lang] }, child)),
    'text/html',
  )
const all = (doc: ParentNode, testid: string) => [
  ...doc.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`),
]
const shotsIn = (el: ParentNode) =>
  [...el.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '')
describe('a conversion page', () => {
  // Someone who came for MP3 and sees "Converted to AIFF" doubts the page, not the picture.
  it.each(LANGUAGES)('%s shows the formats it is about in every step', (lang) => {
    for (const id of CONVERT_PAGES) {
      const shots = all(page(lang, createElement(ConvertPage, { page: id })), 'convert-step')
        .flatMap(shotsIn)
        .map((src) => src.replace('/guide/', ''))
      expect(shots, id).toHaveLength(3)
      const [drop, pick, done] = shots
      expect(drop, id).toBe(`${id.startsWith('wav') ? 'importarwav' : 'importar'}-${lang}.webp`)
      const mp3 = id.endsWith('Mp3') ? 'mp' : ''
      expect(pick, id).toBe(`convertir${mp3}-${lang}.webp`)
      expect(done, id).toBe(`exportar${mp3}-${lang}.webp`)
      for (const shot of shots) expect(guideShots, id).toHaveProperty([shot])
    }
  })

  it('keeps every row of what survives, with its reason', () => {
    for (const id of CONVERT_PAGES) {
      const rows = I18N.es.t(`${id}.carry.rows`, { returnObjects: true }) as { how: string }[]
      const text = page('es', createElement(ConvertPage, { page: id })).body.textContent
      for (const row of rows) expect(text, id).toContain(row.how)
    }
  })

  // On a phone the reasons alone took more than a screen each; what survives has to be readable
  // at a glance, with its reason one tap away.
  it('opens and closes the reason of one row without touching the rest', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    globalThis.IntersectionObserver = class {
      observe() {}
      disconnect() {}
    } as unknown as typeof IntersectionObserver
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () =>
      root.render(
        createElement(
          I18nextProvider,
          { i18n: I18N.es },
          createElement(ConvertPage, { page: 'flacToAiff' }),
        ),
      ),
    )
    const toggles = all(host, 'convert-fold')
    const open = () => toggles.map((el) => el.getAttribute('aria-expanded'))
    const rows = I18N.es.t('flacToAiff.carry.rows', { returnObjects: true }) as { what: string }[]
    const reasons = I18N.es.t('flacToAiff.why.items', { returnObjects: true }) as {
      title: string
    }[]
    expect(toggles.map((el) => el.getAttribute('aria-label'))).toEqual([
      ...rows.map((row) => row.what),
      ...reasons.map((reason) => reason.title),
    ])
    expect(new Set(open())).toEqual(new Set(['false']))
    await act(async () => toggles[1].click())
    expect(
      open()
        .map((state, i) => state === 'true' && i)
        .filter((i) => i !== false),
    ).toEqual([1])
    await act(async () => toggles[1].click())
    expect(new Set(open())).toEqual(new Set(['false']))
    await act(async () => root.unmount())
  })
})
