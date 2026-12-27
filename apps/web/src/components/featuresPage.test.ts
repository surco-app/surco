// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement, type FunctionComponent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import guideShots from '../lib/guideShots.json'
import Features from './Features'
import Guide from './Guide'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
  localStorage.clear()
  window.location.hash = ''
  document.body.replaceChildren()
})

async function render(page: FunctionComponent, lang: Language = 'en') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  const i18n = await loadI18n(lang, { releases: true })
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(I18nextProvider, { i18n }, createElement(page)))
  })
  return container
}

const find = (el: ParentNode, testid: string) =>
  el.querySelector(`[data-testid="${testid}"]`) as HTMLElement
const all = (el: ParentNode, testid: string) => [
  ...el.querySelectorAll(`[data-testid="${testid}"]`),
]
const press = (el: HTMLElement) => act(async () => el.click())

describe('the features page', () => {
  // Folding a feature away is fine; dropping it from the page is not, and the number the page
  // opens with has to be the one a reader could count.
  it.each(LANGUAGES)('%s keeps every feature and counts them all', async (lang) => {
    const i18n = await loadI18n(lang, { releases: true })
    const groups = i18n.t('features.groups', { returnObjects: true }) as { items: unknown[] }[]
    const total = groups.reduce((sum, g) => sum + g.items.length, 0)
    const container = await render(Features, lang)
    expect(all(container, 'features-item')).toHaveLength(total)
    expect(container.querySelector('main')?.textContent).toContain(
      i18n.t('features.lede', { total }),
    )
  })

  it('opens every group with three of its own features', async () => {
    const container = await render(Features)
    for (const group of container.querySelectorAll('[data-testid^="features-group-"]')) {
      const names = all(group, 'features-item').map((d) => d.querySelector('b')?.textContent)
      const top = all(group, 'features-top').map((li) => li.querySelector('h3')?.textContent)
      expect(top, group.id).toHaveLength(3)
      expect(names, group.id).toEqual(expect.arrayContaining(top))
    }
  })

  it.each(LANGUAGES)('%s asks only for pictures of the app that exist', async (lang) => {
    const container = await render(Features, lang)
    const files = [...container.querySelectorAll('main picture')].flatMap((p) => [
      p.querySelector('img')?.getAttribute('src') ?? '',
      ...[...p.querySelectorAll('source')].flatMap((s) =>
        (s.getAttribute('srcset') ?? '').split(', ').map((one) => one.split(' ')[0]),
      ),
    ])
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => !existsSync(resolve(__dirname, `../../public${f}`)))).toEqual([])
    expect(files.filter((f) => !f.startsWith(`/portada/${lang}/`))).toEqual([])
  })

  // On a phone the table shows one program, so the one pressed must be the one it shows.
  it('shows the program the reader picks', async () => {
    const container = await render(Features)
    const shown = () =>
      all(container, 'program-table')[0].querySelectorAll('td[data-picked="true"]')
    expect([...shown()].every((td) => td.getAttribute('data-testid')?.endsWith('-rekordbox'))).toBe(
      true,
    )
    await press(find(container, 'program-pick-serato'))
    expect(find(container, 'program-pick-serato').getAttribute('aria-pressed')).toBe('true')
    expect(find(container, 'program-pick-rekordbox').getAttribute('aria-pressed')).toBe('false')
    expect([...shown()].every((td) => td.getAttribute('data-testid')?.endsWith('-serato'))).toBe(
      true,
    )
  })
})

describe('the guide', () => {
  it('folds and unfolds a chapter, and says which it is', async () => {
    const container = await render(Guide)
    const chapter = container.querySelector('#calidad') as HTMLElement
    const button = find(chapter, 'guide-toggle')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await press(button)
    expect(chapter.dataset.open).toBe('true')
    expect(button.getAttribute('aria-expanded')).toBe('true')
    await press(button)
    expect(chapter.dataset.open).toBe('false')
  })

  // The use cases link here by chapter: landing on a folded title would look like a dead link.
  it('opens the chapter a link points at, on arrival and on a later one', async () => {
    window.location.hash = '#usb'
    const container = await render(Guide)
    expect((container.querySelector('#usb') as HTMLElement).dataset.open).toBe('true')
    expect((container.querySelector('#calidad') as HTMLElement).dataset.open).toBeUndefined()
    await act(async () => {
      window.location.hash = '#calidad'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect((container.querySelector('#calidad') as HTMLElement).dataset.open).toBe('true')
  })

  // Two chapters with the same picture teach the reader nothing the second time.
  it.each(LANGUAGES)('%s gives every chapter its own picture, at its real size', async (lang) => {
    const container = await render(Guide, lang)
    const shots = all(container, 'guide-shot').map(
      (b) => b.querySelector('img') as HTMLImageElement,
    )
    expect(shots).toHaveLength(22)
    expect(new Set(shots.map((i) => i.getAttribute('src'))).size).toBe(22)
    for (const img of shots) {
      const file = img.getAttribute('src')?.replace('/guide/', '') ?? ''
      const size = (guideShots as Record<string, number[]>)[file]
      expect([img.getAttribute('width'), img.getAttribute('height')], file).toEqual(
        size?.map(String),
      )
    }
  })
})
