// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOME, PAGES } from '../lib/nav'
import NotFound from './NotFound'

// The head the site is built with writes on a later frame, so whatever the page set by hand was
// overwritten. Here it only shows what it was given.
const { shownHead } = vi.hoisted(() => ({
  shownHead: ({ children }: { children: ReactElement<{ lang?: string; children?: string }>[] }) =>
    children.map(({ type, props }) => `[${type}:${props.lang ?? props.children}]`),
}))
vi.mock('vite-react-ssg', () => ({ Head: shownHead }))

// A visitor who follows a dead link from a forum or an old search result was looking for
// Surco. The bare host 404 left them nowhere to go; this page has to lead back in.
describe('not found page', () => {
  const html = renderToStaticMarkup(createElement(NotFound))

  it('leads back to the English and Spanish homes', () => {
    expect(html).toContain('href="/en"')
    expect(html).toContain('href="/"')
  })

  it('points to the features, where most lost links were headed', () => {
    expect(html).toContain('href="/en/features"')
  })
})

// Vercel serves one file for every dead link, so the language can only be settled in the browser.
describe('not found page once it is open', () => {
  let root: Root | null = null
  afterEach(async () => {
    if (root) await act(async () => root?.unmount())
    root = null
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const open = async (path: string, language: string) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language)
    history.replaceState(null, '', path)
    const container = document.createElement('div')
    await act(async () => {
      root = createRoot(container)
      root.render(createElement(NotFound))
    })
    const main = container.querySelector('main') as HTMLElement
    return {
      lang: main.lang,
      head: container.textContent,
      hrefs: [...main.querySelectorAll('a')].map((a) => a.pathname),
    }
  }

  it('speaks the language of the address that failed', async () => {
    const { lang, head, hrefs } = await open('/de/gibt-es-nicht', 'en-US')
    expect(lang).toBe('de')
    expect(head).toContain('[html:de][title:Diese Seite gibt es nicht · Surco]')
    expect(hrefs).toEqual(
      expect.arrayContaining([HOME.de, PAGES.features.de, PAGES.guide.de, PAGES.useCases.de]),
    )
  })

  it("speaks the visitor's language where the address does not say one", async () => {
    expect((await open('/no-existe', 'es-ES')).lang).toBe('es')
    expect((await open('/no-existe', 'pt-PT')).lang).toBe('pt-BR')
    expect((await open('/no-existe', 'nl-NL')).lang).toBe('en')
  })
})
