import type React from 'react'
import { useSyncExternalStore } from 'react'

// The decks' sizes live here, apart from the decks' own chunk, so the main chunk can hold
// their room while that chunk is still loading.

const COMPACT_QUERY = '(max-height: 979px)'
// Measured in the app: under 800 px the compact decks still left the list four rows or none.
const SHORT_QUERY = '(max-height: 799px)'

const onResize = (notify: () => void): (() => void) => {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

// Below 980 px of window the waves shrink so every control and at least five list rows stay
// on screen.
export function useCompactDecks(): boolean {
  return useSyncExternalStore(onResize, () => window.matchMedia?.(COMPACT_QUERY).matches ?? false)
}

export function useShortDecks(): boolean {
  return useSyncExternalStore(onResize, () => window.matchMedia?.(SHORT_QUERY).matches ?? false)
}

// Tall enough for djay's channel, Hi, Mid and Low over a fader as long again; under 980 and
// 800 px the list keeps its five rows and the waves and faders give way.
export const deckHeightOf = (compact: boolean, short: boolean): number =>
  short ? 272 : compact ? 300 : 320

export const laneRowsOf = (compact: boolean): string => (compact ? '64px 64px' : '88px 88px')

export const LANES_CLASS =
  'relative -mx-8 grid shrink-0 grid-cols-1 gap-y-px border-b border-[var(--color-line)] bg-[var(--color-line)]'

// The decks and the mixer between them: each deck's own column, then its tempo column.
export const DECK_ROW_CLASS =
  'mt-3 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_170px_minmax(0,1fr)_auto] gap-3'

export const CROSSFADER_ROW_CLASS = 'mt-2 flex h-[18px] shrink-0 justify-center'

export function PlayerDecksFrame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div
      data-testid="player-decks"
      className="shrink-0 border-b border-[var(--color-line)] px-8 pb-3"
    >
      {children}
    </div>
  )
}

// Stands in for the decks while their chunk loads on the player's first open: the same frame,
// lanes, deck row and crossfader row, empty, so nothing below moves when the decks land.
export function PlayerDecksPlaceholder(): React.JSX.Element {
  const compact = useCompactDecks()
  const short = useShortDecks()
  return (
    <PlayerDecksFrame>
      <div data-testid="player-decks-placeholder" aria-hidden="true" className="flex flex-col">
        {!short && (
          <div
            data-testid="player-decks-placeholder-lanes"
            style={{ gridTemplateRows: laneRowsOf(compact) }}
            className={LANES_CLASS}
          >
            <div className="bg-[var(--color-field)]" />
            <div className="bg-[var(--color-field)]" />
          </div>
        )}
        <div
          data-testid="player-decks-placeholder-deck"
          style={{ height: deckHeightOf(compact, short) }}
          className={DECK_ROW_CLASS}
        />
        <div data-testid="player-decks-placeholder-fader" className={CROSSFADER_ROW_CLASS} />
      </div>
    </PlayerDecksFrame>
  )
}
