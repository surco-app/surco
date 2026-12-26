// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { PRODUCT_PAGE_IDS, type ProductPageId } from '../lib/productPages'
import ProductPage from './ProductPage'

const PUBLIC = join(import.meta.dirname, '../../public')

async function page(id: ProductPageId, lang: Language) {
  const i18n = await loadI18n(lang)
  return new DOMParser().parseFromString(
    renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(ProductPage, { id })),
    ),
    'text/html',
  )
}

const cases = LANGUAGES.flatMap((lang) => PRODUCT_PAGE_IDS.map((id) => ({ id, lang })))

describe.each(cases)('the $id page in $lang', ({ id, lang }) => {
  it('asks only for pictures that are on the site', async () => {
    const asked = (await page(id, lang)).documentElement.outerHTML.match(
      /\/[\w./-]+\.(?:avif|webp|jpg)/g,
    )
    expect(asked?.length).toBeGreaterThan(0)
    for (const file of new Set(asked)) expect(existsSync(join(PUBLIC, file)), file).toBe(true)
  })

  // A window in another language tells the visitor the app does not speak theirs.
  it('shows the app in the language it is read in', async () => {
    const html = (await page(id, lang)).documentElement.outerHTML
    const shown = [...html.matchAll(/\/portada\/([a-z]{2}(?:-[A-Z]{2})?)\//g)].map(([, l]) => l)
    expect(new Set(shown)).toEqual(new Set([lang]))
  })

  // On a phone each answer stands alone, with no header above it to say whose it is.
  it('names the product next to each of its answers', async () => {
    const doc = await page(id, lang)
    for (const table of doc.querySelectorAll('table')) {
      const products = [...table.querySelectorAll('thead th')].slice(1).map((th) => th.textContent)
      for (const row of table.querySelectorAll('tbody tr'))
        expect(
          [...row.querySelectorAll('[data-testid="answer-of"]')].map((of) => of.textContent),
        ).toEqual(products)
    }
  })
})

describe('the verdicts of the fake FLAC detector', () => {
  // The app keeps red for what it can prove. A suspicion drawn in red would accuse a good file.
  it('paints red only what the app is sure about', async () => {
    const doc = await page('fakeFlacDetector', 'es')
    const tones = [...doc.querySelectorAll('[data-testid="verdict"]')].map((verdict) =>
      verdict.getAttribute('data-tone'),
    )
    expect(tones).toEqual(['danger', 'danger', 'warn', 'neutral', 'neutral'])
  })
})
