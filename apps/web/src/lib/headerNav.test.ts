import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import Footer from '../components/Footer'
import Header from '../components/Header'
import { DONATE_URL } from '../config'
import { loadI18n } from '../i18n'
import { HOME, PAGES } from './nav'
import { GITHUB_REPO } from './seo'

const es = await loadI18n('es')

function render(component: typeof Header | typeof Footer): string {
  return renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: es }, createElement(component)),
  )
}

function block(html: string, testid: string): string {
  const start = html.indexOf(`data-testid="${testid}"`)
  expect(start, `${testid} not found`).toBeGreaterThan(-1)
  return html.slice(start, html.indexOf('</nav>', start))
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])

// The header held nine items and keeps five, the ones a visitor goes looking for. The second one
// opens: the detector, the converter and the Discogs tagger were only in the footer, so whoever
// was already on the site never met them. The comparison moved in with them, next to the pages
// that compare Surco with one program each.
describe('header navigation', () => {
  const detector = '/detector-flac-falsos#your-file'

  it('header-nav links the four pages and, inside its menu, what Surco can do for the visitor', () => {
    expect(hrefs(block(render(Header), 'header-nav'))).toEqual([
      PAGES.features.es,
      detector,
      PAGES.convert.es,
      '/etiquetador-discogs',
      '/alternativa-spek',
      '/alternativa-fakin-the-funk',
      '/comparativa',
      PAGES.guide.es,
      PAGES.useCases.es,
      PAGES.changelog.es,
    ])
  })

  it('header-mobile-nav reaches the same tools and ends on the install button, since the menu hides the one in the bar', () => {
    expect(hrefs(block(render(Header), 'header-mobile-nav'))).toEqual([
      PAGES.features.es,
      detector,
      PAGES.convert.es,
      '/etiquetador-discogs',
      '/comparativa',
      PAGES.guide.es,
      PAGES.useCases.es,
      PAGES.changelog.es,
      '#instalar',
    ])
  })

  it('names the header navigation so screen readers tell its landmarks apart', () => {
    const html = render(Header)
    for (const testid of ['header-nav', 'header-mobile-nav']) {
      expect(html).toMatch(new RegExp(`data-testid="${testid}"[^>]*aria-label="Principal"`))
    }
  })

  it('wraps the footer link columns in labelled navigation landmarks', () => {
    const labels = [...render(Footer).matchAll(/<nav aria-label="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(['Producto', 'Aprende', 'Convertir', 'Proyecto'])
  })

  // One long Producto column mixed what Surco is with how to learn it and who makes it, so
  // a visitor scanning for the guide read past fourteen links. Each column now answers one
  // question, and the reading pages sit together under Aprende.
  it('groups the footer links by what the visitor is after', () => {
    const footer = render(Footer)
    const column = (label: string) => {
      const start = footer.indexOf(`<nav aria-label="${label}"`)
      expect(start, label).toBeGreaterThan(-1)
      return hrefs(footer.slice(start, footer.indexOf('</nav>', start)))
    }
    expect(column('Producto')).toEqual([
      PAGES.features.es,
      `${PAGES.features.es}#instalar`,
      `${PAGES.features.es}#faq`,
      '/detector-flac-falsos',
      '/etiquetador-discogs',
    ])
    expect(column('Aprende')).toEqual([
      PAGES.guide.es,
      PAGES.useCases.es,
      PAGES.markingWays.es,
      '/comparativa',
      '/datos',
    ])
    expect(column('Proyecto')).toEqual([
      PAGES.changelog.es,
      PAGES.stats.es,
      DONATE_URL,
      GITHUB_REPO,
      'mailto:hello@vicent.io',
      'https://vicent.io',
    ])
  })

  // As headings they came right after the h1 on the pages with none of their own, two levels down.
  // Each column is already a landmark with its name.
  it('names its footer columns without adding headings to every page', () => {
    expect(render(Footer)).not.toMatch(/<h[1-6]/)
  })

  it('shows the language as its short code and names it for screen readers', () => {
    const toggle = render(Header).match(
      /<button[^>]*data-testid="language-menu-toggle"[\s\S]*?<\/button>/,
    )?.[0]
    expect(toggle).toContain('>ES<')
    expect(toggle).toMatch(/sr-only[^>]*>[^<]*Español/)
  })

  // Surco is open source, and the structured data already names the repository as the
  // product's sameAs; a visitor who wants to read the code should find it from any page.
  it('links the source code repository from the footer', () => {
    const link = render(Footer).match(/<a[^>]*data-testid="footer-github"[^>]*>/)?.[0]
    expect(link).toContain(`href="${GITHUB_REPO}"`)
  })

  it('keeps the donation link reachable from the footer', () => {
    const link = render(Footer).match(/<a[^>]*data-testid="footer-donate"[^>]*>/)?.[0]
    expect(link).toContain(`href="${DONATE_URL}"`)
  })
})

// A page that only passes its own language links, like the English product pages, has
// none of the landing's anchors. Its logo and Download buttons must go back to the home,
// or a visitor arriving from search clicks Download and nothing happens.
describe('header on a page that only passes its language links', () => {
  it('sends the logo and every Download button to the home, not to missing anchors', async () => {
    const en = await loadI18n('en')
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n: en },
        createElement(Header, { alternates: { ...HOME, en: '/en/fake-flac-detector' } }),
      ),
    )
    const links = hrefs(html)
    expect(links).not.toContain('#top')
    expect(links).not.toContain('#instalar')
    expect(links).toContain(`${HOME.en}#instalar`)
  })
})
