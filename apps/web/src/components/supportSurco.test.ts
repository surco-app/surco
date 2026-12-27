// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DONATE_URL, donateUrl } from '../config'
import { LANGUAGES, type Language, loadI18n } from '../i18n'
import SupportSurco from './SupportSurco'

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

async function show(lng: Language) {
  const i18n = await loadI18n(lng)
  const host = document.createElement('div')
  document.body.append(host)
  await act(async () =>
    createRoot(host).render(
      createElement(I18nextProvider, { i18n }, createElement(SupportSurco, { location: 'home' })),
    ),
  )
  const get = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`)
  return { get, click: (id: string) => act(async () => get(id)?.click()) }
}

describe('support block', () => {
  // The button must never promise one amount and open PayPal on another.
  it('sends the amount it names to PayPal', async () => {
    const { get, click } = await show('es')
    expect(get('support-donate')?.getAttribute('href')).toBe(donateUrl('15'))
    expect(get('support-donate')?.textContent).toMatch(/15/)
    await click('support-amount-30')
    expect(get('support-donate')?.getAttribute('href')).toBe(donateUrl('30'))
    expect(get('support-donate')?.textContent).toMatch(/30/)
    await click('support-amount-other')
    expect(get('support-donate')?.getAttribute('href')).toBe(DONATE_URL)
  })

  it.each(LANGUAGES)('is written in %s', async (lng) => {
    const { get } = await show(lng)
    expect(get('support')?.textContent).toContain('Vicent')
    expect(get('support')?.textContent).not.toMatch(/support\.|\{\{/)
  })
})
