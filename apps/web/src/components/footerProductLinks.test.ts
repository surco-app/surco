import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { type Language, loadI18n } from '../i18n'
import Footer from './Footer'

const footer = async (lng: Language) =>
  renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: await loadI18n(lng) }, createElement(Footer)),
  )

// A page only the sitemap points to is one search engines rank as unimportant. The footer
// is on every page, so it is what tells them the English product pages matter.
describe('footer links to the English product pages', () => {
  it('on every English page', async () => {
    const html = await footer('en')
    for (const path of ['/en/fake-flac-detector', '/en/discogs-tagger', '/en/compare', '/en/facts'])
      expect(html).toContain(`href="${path}"`)
  })

  // Those pages have no translation yet; a Spanish visitor would land on English copy.
  it('nowhere else', async () => {
    expect(await footer('es')).not.toMatch(/href="\/en\//)
  })
})
