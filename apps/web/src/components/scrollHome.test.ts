// @vitest-environment jsdom
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import { PAGES } from '../lib/nav'
import { SCENE_ANCHORS } from '../lib/sceneAnchors'
import { CUE_ART } from '../lib/scrollHome'
import { SCROLL_HOME, type ScrollHomeCopy } from '../lib/scrollHomeCopy'
import ScrollHome from './ScrollHome'

const PUBLIC = join(import.meta.dirname, '../../public')
const source = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')
const homes = Object.entries(SCROLL_HOME) as [Language, ScrollHomeCopy][]

async function markup(lng: Language, copy: ScrollHomeCopy) {
  const i18n = await loadI18n(lng)
  return new DOMParser().parseFromString(
    renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(ScrollHome, { copy })),
    ),
    'text/html',
  )
}

let root: Root | null = null
afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

async function mount(
  reduced: boolean,
  answer: () => Promise<Response> = () => Promise.reject(new Error('offline')),
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduced-motion'),
    addEventListener() {},
    removeEventListener() {},
  }))
  vi.stubGlobal('fetch', vi.fn(answer))
  vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) =>
    setTimeout(() => draw(performance.now()), 5),
  )
  const i18n = await loadI18n('es')
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(ScrollHome, { copy: SCROLL_HOME.es as ScrollHomeCopy }),
      ),
    )
  })
  return container.querySelector('[data-testid="scroll-home"]') as HTMLElement
}

// A capture in another language tells a visitor the app is not in theirs, so a language only
// gets this home once its own recordings exist.
describe('which languages get the scroll home', () => {
  it('leaves the others on the home whose recording speaks their language', () => {
    expect(homes.map(([lng]) => lng)).toEqual(['es'])
    for (const lng of LANGUAGES)
      if (!SCROLL_HOME[lng]) expect(existsSync(join(PUBLIC, `hero-app-${lng}.webm`))).toBe(true)
  })
})

describe.each(homes)('the scroll home in %s', (lng, copy) => {
  it('asks only for pictures that are on the site', async () => {
    const html = (await markup(lng, copy)).documentElement.outerHTML
    const css = source('scrollHome.css')
    const asked = new Set(`${html}${css}`.match(/\/portada\/[\w./-]+\.(?:avif|webp)/g))
    expect(asked.size).toBeGreaterThan(20)
    for (const file of asked) expect(existsSync(join(PUBLIC, file)), file).toBe(true)
  })

  it('has every step of the app the scroll walks through', () => {
    const engine = source('../lib/scrollHome.ts')
    const steps = [...engine.matchAll(/\['(\d+-\d)', /g)].map(([, name]) => `${name}.avif`)
    const files = readdirSync(join(PUBLIC, 'portada/hero'))
    expect(steps.length).toBeGreaterThan(20)
    expect(steps.filter((name) => !files.includes(name))).toEqual([])
    for (const name of CUE_ART)
      expect(existsSync(join(PUBLIC, `portada/cues/${name}.avif`)), name).toBe(true)
  })

  it('keeps the anchors other pages and shared links point to', async () => {
    const doc = await markup(lng, copy)
    const { quality, tag, cues, sync, player, speed, review } = SCENE_ANCHORS
    for (const id of [quality, tag, cues, sync, player, speed, review, 'instalar', 'main', 'top'])
      expect(doc.getElementById(id), id).not.toBeNull()
  })

  it('still leads from the cues to the shared ways of marking', async () => {
    const link = (await markup(lng, copy)).querySelector('[data-testid="cues-marking-ways"]')
    expect(link?.getAttribute('href')).toBe(PAGES.markingWays[lng])
  })

  it('fills one tag for each field the crate shows', () => {
    for (const { cover, tags } of copy.tags.crate)
      expect(tags, cover).toHaveLength(copy.tags.fields.length)
  })
})

describe('when the page may not move', () => {
  it('stays on the still layout and never downloads the frames of the animation', async () => {
    const home = await mount(true)
    expect(home.hasAttribute('data-motion')).toBe(false)
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(asked.filter((url) => url.includes('/portada/hero/'))).toEqual([])
  })

  it('falls back to it when the browser cannot load or decode the captures, instead of leaving an empty stage', async () => {
    let fail = (_: Error) => {}
    const captures = new Promise<Response>((_, reject) => {
      fail = reject
    })
    const home = await mount(false, () => captures)
    const app = home.querySelector('[data-part="app"]') as HTMLElement
    await vi.waitFor(() => expect(app.style.opacity).not.toBe(''))
    expect(home.hasAttribute('data-motion')).toBe(true)
    fail(new Error('offline'))
    await vi.waitFor(() => expect(home.hasAttribute('data-motion')).toBe(false))
    expect(app.style.opacity).toBe('')
    expect(home.dataset.cues).toBe('still')
  })
})
