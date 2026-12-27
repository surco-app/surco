import type React from 'react'
import { useSyncExternalStore } from 'react'

// The decks' sizes live here, apart from the decks' own chunk, so the main chunk can hold
// their room while that chunk is still loading.

const COMPACT_QUERY = '(max-height: 979px)'
// Measured in the app: under 800 px the compact decks still left the list four rows or none.
const SHORT_QUERY = '(max-height: 799px)'
// At 620 px the short decks still left five rows, and the list is what the DJ reads to pick the
// next track: from here down the decks give their own wave a little more.
const TINY_QUERY = '(max-height: 679px)'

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

export function useTinyDecks(): boolean {
  return useSyncExternalStore(onResize, () => window.matchMedia?.(TINY_QUERY).matches ?? false)
}

// The decks and the mixer over the lanes' height; under 980 and 800 px the list keeps its five
// rows and the waves and faders give way, under 680 px its six. The transport row under them is
// TRANSPORT_ROW_PX more. The detail wave is what gives: 216 px of deck leaves it over 100 px.
export const deckHeightOf = (compact: boolean, short: boolean, tiny = false): number =>
  tiny ? 216 : short ? 248 : compact ? 276 : 296

// 8 px of air over the 42 px of a transport button and the name under it.
export const TRANSPORT_ROW_PX = 50

// djay's tempo column, one on the mixer's side of each deck inside the deck's own width.
export const TEMPO_COLUMN_PX = 84

export const deckRowsOf = (compact: boolean, short: boolean, tiny = false): string =>
  `${deckHeightOf(compact, short, tiny)}px ${TRANSPORT_ROW_PX}px`

export const laneRowsOf = (compact: boolean): string => (compact ? '64px 64px' : '88px 88px')

export const LANES_CLASS =
  'relative -mx-8 grid shrink-0 grid-cols-1 gap-y-px border-b border-[var(--color-line)] bg-[var(--color-line)]'

// The decks and the mixer between them, over the transports and the crossfader under them. The
// mixer's column is as wide as the crossfader, and the two sides are equal, so it sits at the
// exact centre.
export const DECK_ROW_CLASS =
  'mt-3 grid shrink-0 grid-cols-[minmax(0,1fr)_220px_minmax(0,1fr)] gap-x-3'

// The mixer's width in DECK_ROW_CLASS, which Tailwind needs written out in the class.
const MIXER_PX = 220
// The headphones' column between the channels, its two 1 px rules included: the 24 px MIX knob
// with a 12 px icon 4 px off each side, and 4 px of air between each icon and a rule.
export const PHONES_PX = 1 + 4 + 12 + 4 + 24 + 4 + 12 + 4 + 1
// The CUE under each channel's knobs is this much wider than the knobs above it.
const CUE_OVER_KNOBS_PX = 10
// With headphones the mixer grows by the column and both CUEs. The decks give the room, so no
// fader or meter narrows.
export const PHONES_DECK_COLUMNS = `minmax(0,1fr) ${MIXER_PX + PHONES_PX + 2 * CUE_OVER_KNOBS_PX}px minmax(0,1fr)`

export function PlayerDecksFrame({
  children,
  onContextMenu,
}: {
  children: React.ReactNode
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer shortcut to the stacked waves choice, which the View menu also offers
    <div
      data-testid="player-decks"
      onContextMenu={onContextMenu}
      className="shrink-0 border-b border-[var(--color-line)] px-8 pb-3"
    >
      {children}
    </div>
  )
}

// Stands in for the decks while their chunk loads on the player's first open: the same frame,
// lanes and deck row, empty, so nothing below moves when the decks land.
export function PlayerDecksPlaceholder({
  stacked = true,
}: {
  stacked?: boolean
}): React.JSX.Element {
  const compact = useCompactDecks()
  const short = useShortDecks()
  const tiny = useTinyDecks()
  return (
    <PlayerDecksFrame>
      <div data-testid="player-decks-placeholder" aria-hidden="true" className="flex flex-col">
        {stacked && !short && (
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
          style={{ gridTemplateRows: deckRowsOf(compact, short, tiny), rowGap: 0 }}
          className={DECK_ROW_CLASS}
        />
      </div>
    </PlayerDecksFrame>
  )
}
