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
import { CUE_ART, ease60, PROGRAMS, takeOf } from '../lib/scrollHome'
import { CRATE, SCROLL_HOME, type ScrollHomeCopy } from '../lib/scrollHomeCopy'
import { RECORDINGS, type Recording, type Step } from '../lib/scrollHomeRecordings'
import ScrollHome from './ScrollHome'

const PUBLIC = join(import.meta.dirname, '../../public')
const css = readFileSync(join(import.meta.dirname, 'scrollHome.css'), 'utf8')
const rule = (selector: string) =>
  css
    .split(`\n${selector} {`)
    .slice(1)
    .map((block) => block.split('}')[0])
    .join('')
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
  lng: Language = 'es',
  decode: () => Promise<void> = () => Promise.resolve(),
) {
  // jsdom has no decode of its own.
  HTMLImageElement.prototype.decode = vi.fn(decode)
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
  const i18n = await loadI18n(lng)
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(ScrollHome, { copy: SCROLL_HOME[lng] as ScrollHomeCopy }),
      ),
    )
  })
  return container.querySelector('[data-testid="scroll-home"]') as HTMLElement
}

// A capture in another language tells a visitor the app is not in theirs, so a language only
// gets this home once its own recordings exist.
describe('which languages get the scroll home', () => {
  it('leaves the others on the home whose recording speaks their language', () => {
    expect(Object.keys(RECORDINGS).sort()).toEqual(homes.map(([lng]) => lng).sort())
    for (const lng of LANGUAGES)
      if (!SCROLL_HOME[lng]) expect(existsSync(join(PUBLIC, `hero-app-${lng}.webm`))).toBe(true)
  })
})

describe.each(homes)('the scroll home in %s', (lng, copy) => {
  it('asks only for pictures that are on the site', async () => {
    const html = (await markup(lng, copy)).documentElement.outerHTML
    const asked = new Set(html.match(/\/portada\/[\w./-]+\.(?:avif|webp)/g))
    expect(asked.size).toBeGreaterThan(20)
    for (const file of asked) expect(existsSync(join(PUBLIC, file)), file).toBe(true)
  })

  it('has every step of the app the scroll walks through', () => {
    const steps = (RECORDINGS[lng]?.steps ?? []).flat().map(([name]) => `${name}.avif`)
    const files = readdirSync(join(PUBLIC, 'portada', lng, 'hero'))
    expect(steps.length).toBeGreaterThan(20)
    expect(files.sort()).toEqual(['0.avif', ...steps].sort())
    for (const name of CUE_ART)
      expect(
        existsSync(join(PUBLIC, 'portada', name === 'onda' ? '' : `${lng}/cues`, `${name}.avif`)),
        name,
      ).toBe(true)
  })

  it("moves with its own captures and no other language's", async () => {
    await mount(false, () => new Promise(() => {}), lng)
    const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    await vi.waitFor(() => expect(asked()).toContain('/portada/onda.avif'))
    const own = asked().filter((url) => url !== '/portada/onda.avif' && url.startsWith('/portada/'))
    expect(own.length).toBeGreaterThan(40)
    expect(own.filter((url) => !url.startsWith(`/portada/${lng}/`))).toEqual([])
  })

  // The pictures stay cached for a day. A visitor who comes back after a new recording would
  // otherwise get its boxes with the old pictures stretched into them.
  it('asks for the frames of this very recording, not the ones a browser kept from the last', async () => {
    const recording = RECORDINGS[lng] as Recording
    const [[[file, x, ...rest]]] = recording.steps
    const moved = { ...recording, steps: [[[file, x + 1, ...rest] as Step]] }
    expect(takeOf(moved)).not.toBe(takeOf(recording))

    const home = await mount(false, () => new Promise(() => {}), lng)
    const frames = () =>
      vi
        .mocked(fetch)
        .mock.calls.map(([url]) => String(url))
        .filter((url) => url.includes('/hero/'))
    await vi.waitFor(() => expect(frames().length).toBeGreaterThan(20))
    const take = `.avif?v=${takeOf(recording)}`
    expect(frames().filter((url) => !url.endsWith(take))).toEqual([])
    const kit = home.querySelector('[data-part="kit"]') as HTMLElement
    expect(kit.style.getPropertyValue('--window')).toContain(take)
  })

  // One character apart and the browser would download the picture twice.
  it('asks while the page is parsed for the very picture the window is painted with', async () => {
    const script = (await markup(lng, copy)).querySelector('[data-testid="scroll-home"] > script')
    const asked = /\.src='([^']+)'/.exec(script?.textContent ?? '')?.[1]
    expect(asked).toBeTruthy()
    const home = await mount(false, () => new Promise(() => {}), lng)
    const kit = home.querySelector('[data-part="kit"]') as HTMLElement
    const painted = /url\("?([^")]+)"?\)/.exec(kit.style.getPropertyValue('--window'))?.[1]
    expect(asked).toBe(painted)
  })

  it('asks for it early only where the page may move', async () => {
    const script = (await markup(lng, copy)).querySelector('[data-testid="scroll-home"] > script')
    for (const still of [true, false]) {
      const pictures: { src?: string }[] = []
      const host = { dataset: {} as DOMStringMap }
      new Function('matchMedia', 'document', 'Image', script?.textContent ?? '')(
        () => ({ matches: still }),
        { currentScript: { parentElement: host } },
        class {
          constructor() {
            pictures.push(this)
          }
        },
      )
      expect(host.dataset.motion).toBe(still ? undefined : '')
      expect(pictures).toHaveLength(still ? 0 : 1)
    }
  })

  it('keeps the anchors other pages and shared links point to', async () => {
    const doc = await markup(lng, copy)
    const { quality, tag, cues, sync, player, review } = SCENE_ANCHORS
    for (const id of [quality, tag, cues, sync, player, review, 'instalar', 'main', 'top'])
      expect(doc.getElementById(id), id).not.toBeNull()
  })

  it('still leads from the cues to the shared ways of marking', async () => {
    const link = (await markup(lng, copy)).querySelector('[data-testid="cues-marking-ways"]')
    expect(link?.getAttribute('href')).toBe(PAGES.markingWays[lng])
  })

  // Someone who plays on rekordbox leaves if the first screen only says "your DJ program".
  it('names every DJ program on the first screen, rekordbox included', async () => {
    const intro = (await markup(lng, copy)).querySelector('[data-part="intro"]')
    for (const name of ['rekordbox', ...PROGRAMS.map((program) => program.name)])
      expect(intro?.textContent, name).toContain(name)
  })

  // The windows below the list only show where a playlist goes, never where it comes from.
  it('says in the programs section that rekordbox playlists travel too', () => {
    expect(copy.programs.lede).toContain('rekordbox')
  })

  it('shows how many people already downloaded it beside the first button, and only there', async () => {
    const doc = await markup(lng, copy)
    const figures = [...doc.querySelectorAll('[data-testid="hero-stats"]')]
    expect(figures).toHaveLength(1)
    expect(figures[0].closest('[data-part="intro"]')).not.toBeNull()
  })

  it('asks for a donation only after the last download', async () => {
    const doc = await markup(lng, copy)
    const [ask, last] = ['support', 'copy-brew'].map(
      (id) => doc.querySelector(`[data-testid="${id}"]`) as Element,
    )
    expect(last.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // "In one click" is what the headline promises; said again it reads as a slogan.
  it('keeps the promise of one click for the headline', async () => {
    const promise = /un clic|one click|einem Klick|um clique|ワンクリック/
    const headings = [...(await markup(lng, copy)).querySelectorAll('h1, h2, h3')]
    const said = headings.filter((h) => promise.test(h.textContent?.replaceAll('\u200b', '') ?? ''))
    expect(said.map((h) => h.tagName)).toEqual(['H1'])
  })

  it('fills one tag for each field the crate shows', () => {
    for (const { cover, tags } of CRATE) expect(tags, cover).toHaveLength(copy.tags.fields.length)
  })
})

describe('when the page may not move', () => {
  it('stays on the still layout and never downloads the frames of the animation', async () => {
    const home = await mount(true)
    expect(home.hasAttribute('data-motion')).toBe(false)
    const asked = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(asked.filter((url) => url.includes('/hero/'))).toEqual([])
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

describe('before the script has placed the app', () => {
  it('hides the flat app, which would otherwise sit over the headline', () => {
    expect(rule('.portada[data-motion] .hero .app')).toMatch(/\bopacity: 0;/)
  })
})

describe('the window of the first screen', () => {
  const pending = () => new Promise<Response>(() => {})
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
  const heights = (home: HTMLElement) =>
    [...(home.querySelector('[data-part="kit"]') as HTMLElement).children]
      .map((el) =>
        /translate3d\(0(?:px)?, ?0(?:px)?, ?([\d.]+)px\)/.exec((el as HTMLElement).style.transform),
      )
      .flatMap((found) => (found ? [Number(found[1])] : []))

  function picture() {
    let load = () => {}
    let fail = (_: Error) => {}
    const decoded = new Promise<void>((resolve, reject) => {
      load = resolve
      fail = reject
    })
    return { decode: () => decoded, load, fail }
  }
  const sized = () => vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1440)

  // Opened without it, the pieces rise black and the capture pops in once they are up.
  it('waits lying down for its picture, and only then shows itself and opens', async () => {
    sized()
    const { decode, load } = picture()
    const home = await mount(false, pending, 'es', decode)
    await vi.waitFor(() => expect(heights(home).length).toBeGreaterThan(20))
    await wait(400)
    expect(home.dataset.app).toBeUndefined()
    expect(new Set(heights(home))).toEqual(new Set([0.4]))
    load()
    await vi.waitFor(() => expect(home.dataset.app).toBe('ready'))
    await vi.waitFor(() => expect(Math.min(...heights(home))).toBeGreaterThan(1), 3000)
  })

  it('opens all the same when the browser cannot decode it ahead', async () => {
    const { decode, fail } = picture()
    const home = await mount(false, pending, 'es', decode)
    fail(new Error('undecodable'))
    await vi.waitFor(() => expect(home.dataset.app).toBe('ready'))
  })

  // The loop sleeps down there, so nobody would open it on the way back up.
  it('is already open for whoever comes back up after it got ready off screen', async () => {
    sized()
    const { decode, load } = picture()
    vi.stubGlobal('scrollY', innerHeight * 2)
    const home = await mount(false, pending, 'es', decode)
    await vi.waitFor(() => expect(heights(home).length).toBeGreaterThan(20))
    load()
    await vi.waitFor(() => expect(home.dataset.app).toBe('ready'))
    await wait(50)
    expect(Math.min(...heights(home))).toBeGreaterThan(1)
  })

  it('never asks for its picture on a still page', async () => {
    await mount(true)
    expect(HTMLImageElement.prototype.decode).not.toHaveBeenCalled()
  })

  it('changes nothing once the page has gone', async () => {
    const { decode, load } = picture()
    const home = await mount(false, pending, 'es', decode)
    await act(async () => root?.unmount())
    root = null
    load()
    await wait(20)
    expect(home.dataset.app).toBeUndefined()
  })

  it('stays invisible until it is ready and then fades in whole', () => {
    const scene = rule('.portada main .scene')
    expect(scene).toMatch(/\bopacity: 0;/)
    expect(scene).toContain('transition: opacity 0.4s var(--ease-strong);')
    expect(rule('.portada[data-app="ready"] main .scene')).toMatch(/\bopacity: 1;/)
  })
})

describe('the cue editor', () => {
  let screens = 0
  const placeCues = () => {
    const place = Element.prototype.getBoundingClientRect
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const rect = place.call(this)
      if ((this as HTMLElement).dataset.part !== 'cues') return rect
      return { ...rect, top: innerHeight * screens, bottom: innerHeight * (screens + 2.2) }
    })
  }
  const asked = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/cues/'))

  // Two megabytes asked for at the last moment arrive after the section, which enters empty.
  it('asks for its captures a screen and a half before it arrives, its ground first', async () => {
    screens = 3
    placeCues()
    await mount(false, () => new Promise(() => {}))
    await new Promise((done) => setTimeout(done, 50))
    expect(asked()).toEqual([])

    screens = 2
    dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(asked()).toHaveLength(CUE_ART.length - 1))
    const urgent = asked().filter(([, options]) => options?.priority === 'high')
    expect(urgent.map(([url]) => url)).toEqual(['/portada/es/cues/base.avif'])
  })
})

describe('the program windows', () => {
  it('fade at the pace of the names beside them', () => {
    const pace = (selector: string) => /opacity ([\d.]+s)/.exec(rule(selector))?.[1]
    expect(pace('.portada main .win picture')).toBe('0.25s')
    expect(pace('.portada main .win picture')).toBe(pace('.portada main [data-part="names"] li'))
  })
})

describe('the lights of the first screen', () => {
  // The header takes 300 ms, so at any other pace something is white on white for a moment.
  it('go down in the stage as fast as in the header and its button', async () => {
    const stage = rule('.portada main .hero .stage')
    expect(stage).toContain('background-color 0.3s ease')
    expect(stage).toContain(' color 0.3s ease')
    const home = await mount(true)
    expect(home.querySelector('header')?.className).toContain('duration-300')
    expect(home.querySelector('[data-testid="header-download"]')?.className).toContain(
      'duration-[200ms,200ms,200ms,200ms,300ms,300ms]!',
    )
  })
})

// Eased a fixed share per frame, the window followed the pointer twice as fast on a 120 Hz screen.
describe('the pace of the tilt', () => {
  const frame = 1000 / 60

  it('covers its share of the way in one frame of a 60 Hz screen', () => {
    expect(ease60(0.09, frame)).toBeCloseTo(0.09, 10)
  })

  it('leaves the same way to go after two frames of a 120 Hz one', () => {
    expect((1 - ease60(0.09, frame / 2)) ** 2).toBeCloseTo(1 - ease60(0.09, frame), 10)
  })
})

describe('the look of the scroll home', () => {
  // The track is a good release: the fake is a copy made to show the wall. Named without saying
  // so, the page would be calling somebody's record a fake.
  it.each(homes)('says in %s that the fake was made from an MP3', async (lng, copy) => {
    const fake = (await markup(lng, copy)).querySelector('[data-part="vFake"]')
    expect(fake?.textContent).toMatch(/MP3/)
    expect(fake?.textContent).toMatch(/128/)
    expect(fake?.textContent).toMatch(/FLAC/)
  })

  const css = readFileSync(join(import.meta.dirname, 'scrollHome.css'), 'utf8')

  // The site and the app each have one palette. A tone made up for one section is a tone the
  // next theme change forgets, so this page may only name colours that already live there.
  it('paints with the colours of the palettes and no others', () => {
    const palette = readFileSync(join(import.meta.dirname, '../index.css'), 'utf8')
    const own = new Set(palette.match(/#[0-9a-f]{6}\b/gi))
    expect([...new Set(css.match(/#[0-9a-f]{3,8}\b/gi))].filter((hex) => !own.has(hex))).toEqual([])
    expect((css.match(/rgb\([^)]*/g) ?? []).filter((rgb) => !rgb.startsWith('rgb(0 0 0'))).toEqual(
      [],
    )
  })

  // The picture is drawn from 0 to 22.05 kHz. A line set at another height than its own label
  // would teach a visitor to read the cut in the wrong place.
  it('draws the wall at the frequency it names', () => {
    const top = Number(css.match(/\[data-part="wall"\] \{[^}]*?top: ([\d.]+)%/)?.[1])
    for (const [, copy] of homes)
      expect(22.05 * (1 - top / 100)).toBeCloseTo(
        Number(copy.quality.wall.replace(/[^\d.,]/g, '').replace(',', '.')),
        1,
      )
    expect(homes[0][1].quality.wall).toMatch(/^17/)
  })
})
