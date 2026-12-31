// @vitest-environment jsdom
import { act, type ComponentProps, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import { productAlternates } from '../lib/productPages'
import { recipePages } from '../lib/useCases'
import Header from './Header'

let root: Root | null = null
afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.replaceChildren()
})

async function show(props: ComponentProps<typeof Header> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const i18n = await loadI18n('es')
  const host = document.createElement('div')
  document.body.append(host)
  await act(async () => {
    root = createRoot(host)
    root.render(createElement(I18nextProvider, { i18n }, createElement(Header, props)))
  })
  const get = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLElement
  return { host, get, toggle: get('header-tools-toggle'), menu: get('header-tools') }
}

const expanded = (el: HTMLElement) => el.getAttribute('aria-expanded')
const press = (key: string) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key }))
  })

describe('the tools menu', () => {
  it('opens and closes from its button', async () => {
    const { toggle } = await show()
    expect(expanded(toggle)).toBe('false')
    await act(async () => toggle.click())
    expect(expanded(toggle)).toBe('true')
    await act(async () => toggle.click())
    expect(expanded(toggle)).toBe('false')
  })

  // Closed, the panel cannot hold the focus, and a keyboard would be sent back to the page's top.
  it('gives the focus back to its button when Escape closes it', async () => {
    const { toggle, menu } = await show()
    await act(async () => toggle.click())
    menu.querySelector('a')?.focus()
    await press('Escape')
    expect(expanded(toggle)).toBe('false')
    expect(document.activeElement).toBe(toggle)
  })

  it('closes when the visitor presses anywhere else', async () => {
    const { toggle } = await show()
    await act(async () => toggle.click())
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(expanded(toggle)).toBe('false')
  })

  it('closes when the keyboard moves on to the next link of the bar', async () => {
    const { get, toggle } = await show()
    await act(async () => toggle.click())
    await act(async () => get('header-guide').focus())
    expect(expanded(toggle)).toBe('false')
  })

  // On the detector itself the link only scrolls, so nothing else would take the menu away.
  it('closes when one of its links is followed', async () => {
    const { toggle, menu } = await show()
    await act(async () => toggle.click())
    // jsdom cannot leave the page.
    menu.addEventListener('click', (e) => e.preventDefault())
    await act(async () => menu.querySelector('a')?.click())
    expect(expanded(toggle)).toBe('false')
  })

  it('takes the place of the language offer, which would stick out under it', async () => {
    const { host, toggle } = await show()
    expect(host.querySelector('[data-testid="language-offer"]')).not.toBeNull()
    await act(async () => toggle.click())
    expect(host.querySelector('[data-testid="language-offer"]')).toBeNull()
  })
})

describe('the page the visitor is on', () => {
  const marked = (nav: HTMLElement) =>
    [...nav.querySelectorAll('a[aria-current]')].map((a) => [
      a.getAttribute('href'),
      a.getAttribute('aria-current'),
    ])

  it('is marked in both menus, and only that one', async () => {
    const { get } = await show({ page: 'guide' })
    for (const id of ['header-nav', 'header-mobile-nav'])
      expect(marked(get(id)), id).toEqual([['/guia', 'page']])
  })

  it('marks the tools button too when it is one of its pages', async () => {
    const { get, toggle } = await show({ alternates: productAlternates('fakeFlacDetector') })
    expect(marked(get('header-nav'))).toEqual([['/detector-flac-falsos#your-file', 'page']])
    expect(toggle.dataset.here).toBe('true')
  })

  it('marks the section a page belongs to without claiming to be it', async () => {
    const { get } = await show({ page: 'flacToAiff' })
    expect(marked(get('header-nav'))).toEqual([['/convertir', 'true']])
    await act(async () => root?.unmount())
    const useCase = await show({ page: 'useCases', alternates: recipePages()[0].alternates })
    expect(marked(useCase.get('header-nav'))).toEqual([['/casos-de-uso', 'true']])
  })

  it('marks nothing on the home', async () => {
    const { get, toggle } = await show()
    expect(marked(get('header-nav'))).toEqual([])
    expect(toggle.dataset.here).toBeUndefined()
  })
})
