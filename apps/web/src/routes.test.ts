import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider, type I18nextProviderProps } from 'react-i18next'
import type { RouteObject } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LatestRelease from './components/LatestRelease'
import { LANGUAGES } from './i18n'
import releasesJa from './i18n/changelog/ja.json'
import { HOME, PAGES } from './lib/nav'

// The head the site is built with writes nowhere a test can read. This one leaves its tags in place.
const PlainHead = ({ children }: { children: ReactNode }) => children

const loaded = new Set<string>()

const pages = async () => {
  const { routes } = await import('./routes')
  return routes[0].children as RouteObject[]
}

const open = async (path: string) => {
  const route = (await pages()).find((r) => (path === '/' ? r.index : `/${r.path}` === path))
  if (!route?.lazy) throw new Error(`No lazy route at ${path}`)
  const { element } = (await route.lazy()) as { element: ReactElement<I18nextProviderProps> }
  return element
}

describe('what each page downloads', () => {
  beforeEach(() => {
    vi.resetModules()
    loaded.clear()
    for (const file of LANGUAGES.flatMap((lng) => [`locales/${lng}.json`, `changelog/${lng}.json`]))
      vi.doMock(`./i18n/${file}`, async (importOriginal) => {
        loaded.add(file)
        return importOriginal()
      })
  })

  it('loads no language and no release history to know the site map', async () => {
    await pages()
    expect([...loaded]).toEqual([])
  })

  it.each(LANGUAGES)('loads only the %s copy for its home page', async (lng) => {
    await open(HOME[lng])
    expect([...loaded]).toEqual([`locales/${lng}.json`])
  })

  it.each(LANGUAGES)('adds only the %s release history on its changelog page', async (lng) => {
    await open(PAGES.changelog[lng])
    expect([...loaded].sort()).toEqual([`changelog/${lng}.json`, `locales/${lng}.json`])
  })

  it('still announces the newest release on the home page without the history', async () => {
    const { i18n } = (await open(HOME.ja)).props
    const html = renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(LatestRelease)),
    )
    expect(html).toContain(releasesJa[0].title)
    expect(loaded.has('changelog/ja.json')).toBe(false)
  })
})

// Nothing on the page shows this picture, so a missing file would only be noticed by a search
// engine. The READMEs show it too.
describe('the screenshot search engines are given', () => {
  it.each(LANGUAGES)('is on the site for %s', (lng) => {
    const file = join(import.meta.dirname, `../public/hero-app-${lng}.webp`)
    expect(existsSync(file)).toBe(true)
  })
})

// All 360 pages were shared with one old Spanish picture, whatever language they were in.
describe('the picture a shared link shows', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.doMock('vite-react-ssg', () => ({ Head: PlainHead }))
  })
  afterEach(() => {
    vi.doUnmock('vite-react-ssg')
  })

  it.each(LANGUAGES)('speaks %s on every kind of page', async (lng) => {
    expect(existsSync(join(import.meta.dirname, `../public/og/${lng}.jpg`))).toBe(true)
    for (const path of [HOME[lng], PAGES.features[lng], PAGES.markingWays[lng]]) {
      const meta = renderToStaticMarkup(await open(path))
      for (const name of ['og:image', 'twitter:image'])
        expect(meta, path).toMatch(
          new RegExp(`"${name}"[^>]*content="https://getsurco.app/og/${lng}.jpg"`),
        )
    }
  })

  it('is said once, since a second one in the template would win', () => {
    const template = readFileSync(join(import.meta.dirname, '../index.html'), 'utf8')
    expect(template).not.toMatch(/"(og|twitter):image"/)
  })
})
