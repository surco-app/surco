// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { recipePathForId, USE_CASE_SHOTS } from '../lib/useCases'
import UseCasePage, { type UseCase } from './UseCase'
import UseCases from './UseCases'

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
const casesOf = (lang: Language) =>
  I18N[lang].t('useCases.cases', { returnObjects: true }) as UseCase[]

describe('the use case list', () => {
  it.each(LANGUAGES)('%s links every recipe and shows each group in its own language', (lang) => {
    const doc = page(lang, createElement(UseCases))
    expect(
      all(doc, 'use-case-toc-item')
        .map((a) => a.getAttribute('href'))
        .sort(),
    ).toEqual(
      casesOf(lang)
        .map((c) => recipePathForId(lang, c.id))
        .sort(),
    )
    for (const block of all(doc, 'use-case-block')) {
      const [src, ...rest] = shotsIn(block)
      expect(rest).toEqual([])
      expect(src).toMatch(new RegExp(`-${lang}\\.webp$`))
    }
  })
})

describe('a use case', () => {
  // The picture is what tells a reader which switch to touch; folded away, nobody opened it.
  it.each(LANGUAGES)('%s shows each setting beside its capture, unfolded', (lang) => {
    for (const c of casesOf(lang)) {
      const doc = page(lang, createElement(UseCasePage, { id: c.id }))
      const shots = all(doc, 'use-case-shot')
      expect(shots.length > 0, c.id).toBe(c.settings.length > 0)
      expect(all(doc, 'use-case-setting'), c.id).toHaveLength(c.settings.length)
      for (const shot of shots) {
        expect(shot.closest('details'), c.id).toBeNull()
        const [src] = shotsIn(shot)
        expect(USE_CASE_SHOTS, c.id).toHaveProperty([src.replace('/use-cases/', '')])
      }
    }
  })

  it('leads on to the other recipes of its group, never to itself', () => {
    for (const c of casesOf('es')) {
      const more = all(page('es', createElement(UseCasePage, { id: c.id })), 'use-case-more')
      expect(
        more.map((a) => a.getAttribute('href')),
        c.id,
      ).toEqual(
        casesOf('es')
          .filter((o) => o.group === c.group && o.id !== c.id)
          .map((o) => recipePathForId('es', o.id)),
      )
    }
  })
})
