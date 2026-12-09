// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadI18n } from '../i18n'
import { CRATE } from '../lib/crate'
import { PLAYER_DECK_A, PLAYER_ORDER, PLAYER_ROWS, PLAYER_SCORES, playerFrame } from '../lib/scenes'
import PlayerScene from './scenes/PlayerScene'

let root: Root | null = null

afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = null
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

const rowsOf = (container: ParentNode) =>
  [...container.querySelectorAll('[data-testid="player-row"]')] as HTMLElement[]

async function mount(reducedMotion: boolean) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('matchMedia', () => ({
    matches: reducedMotion,
    addEventListener() {},
    removeEventListener() {},
  }))
  const i18n = await loadI18n('en')
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    root = createRoot(container)
    root.render(createElement(I18nextProvider, { i18n }, createElement(PlayerScene)))
  })
  return container
}

describe('player scene', () => {
  // The static page and a headless render stop at the first frame, so that frame has to be
  // an opened player a visitor can read, with the real tracks and no score invented.
  it('prerenders an opened player: empty decks over the real playlist, in its own order', async () => {
    const i18n = await loadI18n('en')
    const holder = document.createElement('div')
    holder.innerHTML = renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(PlayerScene)),
    )
    expect(holder.querySelector('[data-testid="player-deck-a"]')?.getAttribute('data-loaded')).toBe(
      'false',
    )
    expect(rowsOf(holder).map((r) => r.dataset.key)).toEqual(PLAYER_ROWS.map((r) => r.key))
    expect(rowsOf(holder).every((r) => r.dataset.fit === '')).toBe(true)
    expect(holder.textContent).toContain(CRATE.transfer.title)
  })

  it('ends, for a visitor with reduced motion, on the sorted list and both decks in sync', async () => {
    const container = await mount(true)
    const final = playerFrame(1)
    const onScreen = [...rowsOf(container)]
      .sort((x, y) => Number(x.dataset.order) - Number(y.dataset.order))
      .map((r) => r.dataset.key)
    expect(onScreen).toEqual(PLAYER_ORDER(final))
    for (const row of rowsOf(container)) {
      expect(row.dataset.fit).toBe(String(PLAYER_SCORES[row.dataset.key as never] ?? ''))
    }
    expect(container.querySelector('[data-testid="player-deck-a"]')?.textContent).toContain(
      CRATE[PLAYER_DECK_A].title,
    )
    expect(container.querySelector('[data-testid="player-deck-b"]')?.textContent).toContain(
      CRATE[PLAYER_ORDER(final)[0]].title,
    )
    expect(container.querySelector('[data-testid="player-sync-b"]')?.getAttribute('data-on')).toBe(
      'true',
    )
  })

  // The page shows the bar the app has: Fit with as words, then one choice from Off to B, with
  // Auto picked since the list in the scene is scored.
  it('draws Fit with as words before Off, Auto, A and B, with Auto picked', async () => {
    const container = await mount(true)
    const bar = container.querySelector('[data-testid="player-fit"]')
    expect(bar?.textContent).toBe('Fit withOffAutoAB')
    const segments = [...(bar?.querySelectorAll('[data-testid^="player-fit-"]') ?? [])]
    expect(segments.map((s) => s.getAttribute('data-testid'))).toEqual([
      'player-fit-off',
      'player-fit-auto',
      'player-fit-a',
      'player-fit-b',
    ])
    expect(
      segments.filter((s) => s.hasAttribute('data-checked')).map((s) => s.textContent),
    ).toEqual(['Auto'])
  })

  it('marks a vocal track with the microphone and leaves a base bare, as the app does', async () => {
    const container = await mount(true)
    for (const row of rowsOf(container)) {
      const vocal = PLAYER_ROWS.find((r) => r.key === row.dataset.key)?.vocal
      expect(row.querySelector('[data-testid="player-mic"]') !== null).toBe(vocal === true)
    }
  })
})
