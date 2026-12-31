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

// A capture in another language tells a visitor the app is not in theirs.
describe('the recordings of the scroll home', () => {
  it('has a recording of its own for every language of the site', () => {
    expect(Object.keys(RECORDINGS).sort()).toEqual([...LANGUAGES].sort())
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
    const { quality, tag, cues, sync, player, review, vinyl } = SCENE_ANCHORS
    for (const id of [quality, tag, cues, sync, player, review, vinyl, 'instalar', 'main', 'top'])
      expect(doc.getElementById(id), id).not.toBeNull()
  })

  // It was the first link of the page and it took six languages to the Spanish notes.
  it('opens what is new in the language being read', async () => {
    const link = (await markup(lng, copy)).querySelector('[data-testid="latest-release"]')
    expect(link?.getAttribute('href')).toBe(PAGES.changelog[lng])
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

  // Surco writes in the DJ's own library. What they fear was only answered ten screens down in
  // another page, after the last button of this one.
  it('answers what a DJ fears before the last download, and leads to the rest', async () => {
    const doc = await markup(lng, copy)
    const questions = doc.querySelector('[data-testid="home-questions"]') as Element
    expect(questions.querySelectorAll('details')).toHaveLength(4)
    expect(questions.textContent).toMatch(/Traktor/)
    expect(questions.textContent).toMatch(/Apple/)
    const more = questions.querySelector('[data-testid="home-all-questions"]')
    expect(more?.getAttribute('href')).toBe(`${PAGES.features[lng]}#faq`)
    const closing = doc.getElementById('instalar') as Element
    expect(
      questions.compareDocumentPosition(closing) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('asks for a donation only after the last download', async () => {
    const doc = await markup(lng, copy)
    const [ask, last] = ['support', 'copy-brew'].map(
      (id) => doc.querySelector(`[data-testid="${id}"]`) as Element,
    )
    expect(last.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Tagging a track takes a few clicks and the Discogs page counts three, so no headline promises one.
  it('never promises to do it all in one click', async () => {
    const promise = /un clic|one click|einem Klick|um clique|ワンクリック/
    const headings = [...(await markup(lng, copy)).querySelectorAll('h1, h2, h3')]
    expect(
      headings
        .map((h) => h.textContent?.replaceAll('\u200b', ''))
        .filter((h) => promise.test(h ?? '')),
    ).toEqual([])
  })

  it('says on the first screen that it is an app for the computer, free and open source', async () => {
    const intro = (await markup(lng, copy)).querySelector('[data-part="intro"]')?.textContent
    expect(intro).toMatch(/escritorio|desktop|bureau|escriptori|デスクトップ/i)
    expect(intro).toMatch(/código abierto|open source|código aberto|codi obert|オープンソース/i)
  })

  it('fills one tag for each field the crate shows', () => {
    for (const { cover, tags } of CRATE) expect(tags, cover).toHaveLength(copy.tags.fields.length)
  })
})

// Eleven column gaps of 32px are 352px on their own: a phone of 360 cut the text and the captures
// at the right edge.
describe('the windows below the programs, on a phone', () => {
  it('keeps no gap between columns nobody uses there', () => {
    const phone = css
      .split('@media (max-width: 820px) {')
      .slice(1)
      .find((block) => block.split('\n}')[0].includes('.portada main .more {'))
    expect(phone?.split('.portada main .more {')[1].split('}')[0]).toContain('column-gap: 0;')
  })
})

describe('the command under the last download', () => {
  const on = async (userAgent: string) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent)
    return (await mount(true)).querySelector('.brew')?.textContent
  }

  it('is winget on Windows, Homebrew on a Mac and nothing on Linux', async () => {
    expect(await on('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toContain('winget install')
    expect(await on('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toContain('brew install')
    expect(await on('Mozilla/5.0 (X11; Linux x86_64)')).toBeUndefined()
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

describe('the crate of records', () => {
  const pending = () => new Promise<Response>(() => {})
  const TRAVEL = 1.35
  const COVER = { left: 900, top: 300, size: 290 }
  const place = (p: number) => {
    const real = Element.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.parentElement?.dataset.part === 'box' ? COVER.size : 200
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const rect = real.call(this)
      const name = (this as HTMLElement).dataset.part
      if (name === 'box')
        return { ...rect, left: COVER.left, top: COVER.top, width: COVER.size, height: 600 }
      if (this.tagName === 'DD') return { ...rect, left: 100, top: 400 }
      if (name !== 'crate') return rect
      const top = -p * TRAVEL * innerHeight
      const height = (TRAVEL + 1) * innerHeight
      return { ...rect, top, height, bottom: top + height }
    })
  }
  const values = (home: HTMLElement) => [
    ...home.querySelectorAll<HTMLElement>('[data-part="tags"] dd > span'),
  ]
  const texts = (home: HTMLElement) => values(home).map((el) => el.textContent)
  const offset = (el: HTMLElement) =>
    Number(/translate3d\((-?[\d.]+)(?:px)?,/.exec(el.style.transform)?.[1])

  // A record that is still falling cannot already have its tags in place.
  it('sends each tag out of the cover that has just come up, one after another', async () => {
    place(0.6 / (CRATE.length - 1))
    const home = await mount(false, pending)
    await vi.waitFor(() => expect(texts(home)).toEqual(CRATE[1].tags))
    const away = values(home).map(offset)
    expect(away[0]).toBeGreaterThan(0)
    for (let i = 1; i < away.length; i++) expect(away[i]).toBeGreaterThanOrEqual(away[i - 1])
    expect(away.at(-1)).toBeGreaterThan(away[0])
  })

  // The old tags beside the new cover would credit a record to somebody else.
  it('has cleared the tags of a record before the next one takes its place', async () => {
    place(0.35 / (CRATE.length - 1))
    const home = await mount(false, pending)
    await vi.waitFor(() => expect(values(home)[0].style.opacity).toBe('0'))
    expect(values(home).map((el) => el.style.opacity)).toEqual(CRATE[0].tags.map(() => '0'))
    expect(texts(home)).toEqual(CRATE[0].tags)
  })

  it.each([
    ['the last record at the end of the scroll', false, 1, CRATE.length - 1],
    ['the first one when the page may not move', true, 0.6, 0],
  ])('rests with every tag of %s in its row', async (_, reduced, p, record) => {
    place(p)
    const home = await mount(reduced, pending)
    await vi.waitFor(() => expect(values(home)[0].style.opacity).toBe('1'))
    expect(texts(home)).toEqual(CRATE[record].tags)
    for (const el of values(home)) {
      expect(el.style.opacity).toBe('1')
      expect(offset(el)).toBeCloseTo(0, 5)
    }
  })
})

describe('the program windows', () => {
  const pending = () => new Promise<Response>(() => {})
  const TRAVEL = 2
  const place = (p: number) => {
    const real = Element.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(700)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const rect = real.call(this)
      if ((this as HTMLElement).dataset.part !== 'programs') return rect
      const top = -p * TRAVEL * innerHeight
      const height = (TRAVEL + 1) * innerHeight
      return { ...rect, top, height, bottom: top + height }
    })
  }
  const windows = (home: HTMLElement) =>
    [...home.querySelectorAll<HTMLElement>('[data-part="win"] > picture')].slice(0, PROGRAMS.length)
  const seen = (home: HTMLElement) =>
    windows(home).filter((el) => el.style.visibility === 'visible').length
  const rises = (home: HTMLElement) =>
    windows(home).map((el) =>
      Number(/translate3d\(0(?:px)?, ?(-?[\d.]+)px/.exec(el.style.transform)?.[1]),
    )

  // "You change it once" is one window. Four from the start would give the ending away.
  it('start as a single one', async () => {
    place(0)
    const home = await mount(false, pending)
    await vi.waitFor(() => expect(seen(home)).toBe(1))
    expect(windows(home)[0].style.visibility).toBe('visible')
  })

  // The headline says all your programs see it. One lit while the others go dark says the opposite.
  it.each([
    ['at the end of the scroll', false, 1],
    ['when the page may not move', true, 0],
  ])('are all in sight %s, each title clear of the window in front', async (_, reduced, p) => {
    place(p)
    const home = await mount(reduced, pending)
    await vi.waitFor(() => expect(seen(home)).toBe(PROGRAMS.length))
    const up = rises(home)
    // The title bar takes 180 of the 1656 px the capture is tall.
    const bar = (700 * 180) / 1656
    for (let i = 1; i < up.length; i++) expect(up[i - 1] - up[i]).toBeGreaterThan(bar * 0.98)
  })

  // Only the moving scene has to fit one screen. A phone on its side gets the still page, where
  // that limit left the windows too small to read, or with no width at all.
  it('give way to the height of the screen only where the scene is held in place', () => {
    const sizes = css.match(/^ *\.portada[^{}]*\.win \{[^}]*\}/gm) ?? []
    const limited = sizes.filter((block) => block.includes('svh'))
    expect(limited).toHaveLength(2)
    for (const block of limited) expect(block).toContain('[data-motion]')
  })

  it('lift the playlist from the very capture it lies on, and put it back', async () => {
    place(0.45)
    const home = await mount(false, pending)
    const row = home.querySelector('[data-part="row"]') as HTMLElement
    const lift = () => Number(/, ?([\d.]+)px\)/.exec(row.style.transform)?.[1])
    await vi.waitFor(() => expect(lift()).toBeGreaterThan(50))
    const source = (el: Element) => el.querySelector('img')?.getAttribute('src')
    expect(source(row)).toBe(source(windows(home)[0]))
    vi.restoreAllMocks()
    place(1)
    dispatchEvent(new Event('scroll'))
    await vi.waitFor(() => expect(lift()).toBeLessThan(1))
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
    const own = new Set(
      ['../index.css', '../../../desktop/src/renderer/src/index.css'].flatMap(
        (file) =>
          readFileSync(join(import.meta.dirname, file), 'utf8').match(/#[0-9a-f]{6}\b/gi) ?? [],
      ),
    )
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

// Copying the link on a phone also speaks through a status inside the same box, and the offer
// under it came and went, moving what was below twice.
describe('the offer under the download button', () => {
  it('gives way only to the steps of a download that has started', () => {
    const css = readFileSync(join(import.meta.dirname, 'scrollHome.css'), 'utf8')
    const rule = css.match(/\.get:has\((.+?):not\(:empty\)\) ~ \.free/)?.[1]
    expect(rule).toBe('[data-steps]')
    const button = readFileSync(join(import.meta.dirname, 'DownloadButton.tsx'), 'utf8')
    expect(button).toContain('data-steps')
  })
})
