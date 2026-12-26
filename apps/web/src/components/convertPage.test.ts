// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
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
})
