// @vitest-environment jsdom
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import App from './App'
import { LANGUAGES, type Language, loadI18n } from './i18n'
import { PAGES } from './lib/nav'

const home = async (lng: Language) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(
      createElement(I18nextProvider, { i18n: await loadI18n(lng) }, createElement(App)),
    ),
    'text/html',
  )

// The cues section shows one way of marking; a visitor who likes the idea but marks
// differently should find the shared ways right there, in their language, instead of
// having to know the page exists. Only this section has more to show, so only it links.
describe.each(LANGUAGES)('home cues section in %s', (lng) => {
  it('links the marking ways page under its points', async () => {
    const doc = await home(lng)
    const links = doc.querySelectorAll('[data-testid="cues-marking-ways"]')
    expect(links).toHaveLength(1)
    const link = links[0]
    expect(link.closest('[data-testid="spotlight-cues"]')).not.toBeNull()
    expect(link.getAttribute('href')).toBe(PAGES.markingWays[lng])
    expect(link.textContent?.trim()).not.toBe('')
    const points = doc.querySelector('[data-testid="spotlight-cues"] ul')
    expect(
      points && points.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})
