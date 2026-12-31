// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { CONVERT_PAGES } from '../lib/convertPages'
import { PAGES } from '../lib/nav'
import { PRODUCT_PAGE_IDS, productPath } from '../lib/productPages'
import { SCROLL_HOME } from '../lib/scrollHomeCopy'
import ConvertPage from './ConvertPage'
import Features from './Features'
import Guide from './Guide'
import ProductPage from './ProductPage'
import ScrollHome from './ScrollHome'

const I18N = Object.fromEntries(
  await Promise.all(
    LANGUAGES.map(async (lng) => [lng, await loadI18n(lng, { releases: true })] as const),
  ),
)
const main = (lang: Language, child: ReactElement) =>
  new DOMParser()
    .parseFromString(
      renderToStaticMarkup(createElement(I18nextProvider, { i18n: I18N[lang] }, child)),
      'text/html',
    )
    .querySelector('main') as HTMLElement
const Home = () =>
  createElement(ScrollHome, { copy: SCROLL_HOME[useTranslation().i18n.language as Language] })
const hrefs = (el: ParentNode) =>
  [...el.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '')

// The facts are two short lists, all in sight without an index.
const LONG: Record<string, () => ReactElement> = {
  features: () => createElement(Features),
}
for (const id of PRODUCT_PAGE_IDS)
  if (id !== 'facts') LONG[id] = () => createElement(ProductPage, { id })
for (const page of CONVERT_PAGES) LONG[page] = () => createElement(ConvertPage, { page })

describe.each(LANGUAGES)('the index of the long pages in %s', (lang) => {
  it.each(Object.keys(LONG))(
    '%s takes the visitor to every part it names, in the order they come',
    (name) => {
      const el = main(lang, LONG[name]())
      const index = el.querySelector('[data-testid="section-index"]') as HTMLElement
      const links = [...index.querySelectorAll('a')]
      expect(links.length).toBeGreaterThan(3)
      const places = [...el.querySelectorAll('[id]')].map((target) => target.id)
      const order = links.map((a) => places.indexOf((a.getAttribute('href') ?? '').slice(1)))
      expect(order).not.toContain(-1)
      expect(order).toEqual([...order].sort((a, b) => a - b))
      for (const a of links) expect(a.textContent).not.toMatch(/^$|\w\.\w/)
      expect(new Set(links.map((a) => a.textContent)).size).toBe(links.length)
    },
  )

  it('leaves no part of a product page out', () => {
    for (const id of PRODUCT_PAGE_IDS.filter((page) => page !== 'facts')) {
      const el = main(lang, createElement(ProductPage, { id }))
      const blocks = I18N[lang].t(`productPages.${id}.blocks`, { returnObjects: true }) as []
      const extra = id === 'fakeFlacDetector' ? 2 : 1
      expect(el.querySelectorAll('[data-testid="section-index"] a'), id).toHaveLength(
        blocks.length + extra,
      )
    }
  })
})

// The pages that do one thing were reachable from the footer alone.
describe.each(LANGUAGES)('the links inside the text in %s', (lang) => {
  const spectrum = `${productPath('fakeFlacDetector', lang)}#your-file`
  const discogs = productPath('discogsTagger', lang)
  const formats = PAGES.convert[lang]

  it('lead from the home, the features and the guide to the three tools', () => {
    for (const Page of [Home, Features, Guide])
      expect(hrefs(main(lang, createElement(Page)))).toEqual(
        expect.arrayContaining([spectrum, discogs, formats]),
      )
  })

  it('offer the spectrum wherever a fake is shown', () => {
    for (const id of ['spekAlternative', 'fakinTheFunkAlternative'] as const)
      expect(hrefs(main(lang, createElement(ProductPage, { id }))), id).toContain(spectrum)
    expect(hrefs(main(lang, createElement(ConvertPage, { page: 'convert' })))).toContain(spectrum)
  })

  it('land where the file is chosen', () => {
    const target = main(lang, createElement(ProductPage, { id: 'fakeFlacDetector' })).querySelector(
      '#your-file',
    )
    expect(target?.querySelector('[data-testid="own-spectrum-file"]')).not.toBeNull()
  })

  it('give the features and the guide somewhere to go next', () => {
    for (const Page of [Features, Guide]) {
      const next = main(lang, createElement(Page)).querySelector('[data-testid="next-links"]')
      expect(next && hrefs(next)).toHaveLength(3)
    }
  })
})
