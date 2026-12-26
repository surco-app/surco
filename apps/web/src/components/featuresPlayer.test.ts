// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import Features from './Features'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
  localStorage.clear()
  document.body.replaceChildren()
})

async function render() {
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
  const i18n = await loadI18n('en', { releases: true })
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(I18nextProvider, { i18n }, createElement(Features)))
  })
  return container
}

describe('features page Player block', () => {
  // Each index link scrolls to the block with its own id; a block with no link, or ids
  // shifted by a missing entry, sends the reader to the wrong heading.
  it('has an index link for every block and each one lands on its block', async () => {
    const container = await render()
    const links = [...container.querySelectorAll('[data-testid="features-index-link"]')]
    const blocks = [...container.querySelectorAll('[data-testid^="features-group-"]')]
    expect(links).toHaveLength(7)
    expect(blocks).toHaveLength(7)
    links.forEach((link, i) => {
      expect(link.getAttribute('href')).toBe(`#${blocks[i].id}`)
    })
    expect(blocks[4].getAttribute('data-testid')).toBe('features-group-player')
  })

  it('lists the ten lines of the Player block', async () => {
    const container = await render()
    const block = container.querySelector('[data-testid="features-group-player"]')
    expect(block?.querySelectorAll('[data-testid="features-item"]')).toHaveLength(10)
  })
})
