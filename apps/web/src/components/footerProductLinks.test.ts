import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { FOOTER_LEARN_PAGES, FOOTER_PRODUCT_PAGES, productPath } from '../lib/productPages'
import Footer from './Footer'

const footer = async (lng: Language) =>
  renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: await loadI18n(lng) }, createElement(Footer)),
  )

const footerPages = [...FOOTER_PRODUCT_PAGES, ...FOOTER_LEARN_PAGES]

// A page only the sitemap points to is one search engines rank as unimportant. The footer
// is on every page, so it is what tells them the product pages matter, and it must send
// each visitor to the page in their own language rather than to the English one.
describe.each(LANGUAGES)('footer in %s', (lng) => {
  it('links the product pages in the same language', async () => {
    const html = await footer(lng)
    for (const id of footerPages) expect(html).toContain(`href="${productPath(id, lng)}"`)
  })

  it('links no product page of another language', async () => {
    const html = await footer(lng)
    const others = LANGUAGES.filter((other) => other !== lng).flatMap((other) =>
      footerPages.map((id) => productPath(id, other)),
    )
    for (const path of others) expect(html).not.toContain(`href="${path}"`)
  })
})
