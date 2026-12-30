// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
    const shown = [
      ...html.matchAll(/\/portada\/([a-z]{2}(?:-[A-Z]{2})?)\//g),
      ...html.matchAll(/\/guide\/[a-z]+-([a-z]{2}(?:-[A-Z]{2})?)\.webp/g),
    ].map(([, l]) => l)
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

describe('the spectra of the fake FLAC detector', () => {
  let root: Root | null = null
  let arrive = () => {}
  let needed: number | number[] | undefined

  afterEach(async () => {
    if (root) await act(async () => root?.unmount())
    root = null
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })

  async function mount(decode: () => Promise<void>) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          private readonly onChange: (entries: { isIntersecting: boolean }[]) => void,
          private readonly options?: IntersectionObserverInit,
        ) {}
        observe(el: Element) {
          if (!el.matches('[data-testid="spectra"]')) return
          needed = this.options?.threshold
          arrive = () => this.onChange([{ isIntersecting: true }])
        }
        disconnect() {}
      },
    )
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }))
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
    // jsdom has no decode of its own.
    HTMLImageElement.prototype.decode = decode
    const i18n = await loadI18n('es')
    const host = document.createElement('div')
    document.body.append(host)
    await act(async () => {
      root = createRoot(host)
      root.render(
        createElement(
          I18nextProvider,
          { i18n },
          createElement(ProductPage, { id: 'fakeFlacDetector' }),
        ),
      )
    })
    return host.querySelector('[data-testid="spectra"]') as HTMLElement
  }

  it('draw themselves when the visitor reaches them, not before', async () => {
    const spectra = await mount(() => Promise.resolve())
    expect(spectra.hasAttribute('data-drawn')).toBe(false)
    await act(async () => arrive())
    expect(spectra.hasAttribute('data-drawn')).toBe(true)
  })

  // Zoomed in, the pair is taller than the screen. Asked to show half of itself it never would,
  // and the verdicts would stay hidden for good.
  it('do not depend on how much of them fits on the screen', async () => {
    await mount(() => Promise.resolve())
    expect(needed).toBe(0)
  })

  // Uncovered before they load, the pictures would pop in after their own animation.
  it('wait for both pictures before drawing', async () => {
    const load: (() => void)[] = []
    const spectra = await mount(() => new Promise((done) => load.push(done)))
    await act(async () => arrive())
    expect(load).toHaveLength(2)
    await act(async () => load[0]())
    expect(spectra.hasAttribute('data-drawn')).toBe(false)
    await act(async () => load[1]())
    expect(spectra.hasAttribute('data-drawn')).toBe(true)
  })

  it('still give their verdicts when a picture fails to load', async () => {
    const spectra = await mount(() => Promise.reject(new Error('broken')))
    await act(async () => arrive())
    expect(spectra.hasAttribute('data-drawn')).toBe(true)
  })

  // Nobody would uncover them without script, and less motion means none of this.
  it('are only covered where there is script and motion is welcome', () => {
    const css = readFileSync(join(import.meta.dirname, 'scrollHome.css'), 'utf8')
    const [before, inside] = css.split(
      '@media (scripting: enabled) and (prefers-reduced-motion: no-preference) {',
    )
    expect(inside).toContain('.spectra:not([data-drawn])')
    expect(before).not.toContain('.spectra')
  })

  // A browser takes a clipped picture for one out of sight and never loads it, so the drawing
  // that waits for it would never start.
  it('are covered with a lid, never by clipping the pictures', () => {
    const css = readFileSync(join(import.meta.dirname, 'scrollHome.css'), 'utf8')
    expect(css).toMatch(/\.spectra:not\(\[data-drawn\]\) picture::after \{/)
    expect(css).not.toMatch(/\.spectra[^{]*img[^{]*\{[^}]*clip-path/)
  })
})

// Four pages showed the same finished track and two the same window, so whoever compared them
// felt they had already read the next one.
describe('the pictures of the product pages', () => {
  const pictures = async (id: ProductPageId) =>
    [...(await page(id, 'es')).querySelectorAll('main img')]
      .map((img) => img.getAttribute('src') ?? '')
      .filter((src) => !/covers|spectrum/.test(src))

  it('are their own on each page that explains a different thing', async () => {
    const seen = new Set<string>()
    for (const id of ['fakeFlacDetector', 'spekAlternative', 'discogsTagger'] as const)
      for (const src of await pictures(id)) {
        expect(seen, `${src} in ${id}`).not.toContain(src)
        seen.add(src)
      }
    expect(await pictures('fakinTheFunkAlternative')).toContain('/guide/convertir-es.webp')
  })
})
