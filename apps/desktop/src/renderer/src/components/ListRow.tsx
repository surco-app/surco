import { Music } from 'lucide-react'
import type React from 'react'

// The pieces of a library row that other lists share, so a list that is not the track list
// still reads as the same list: the row's fill, its cover tile, its two lines of text and the
// tinted pill on the right.

// The placeholder rows drawn while a playlist is read take their box from here too, so a
// change to the row's size can't leave them a different height from the rows that replace them.
export function rowBox(tight: boolean): string {
  return `flex items-center gap-2.5 px-2 py-2 ${tight ? 'compact:py-0.5' : 'compact:py-1'}`
}

export function rowTextHeight(waves: boolean): string {
  return waves ? 'h-16 compact:h-[52px]' : 'h-10 compact:h-9'
}

// The gap between the player's rows. The library's have none, so they step by whole 4 px on
// the 16 px grid. The list paints it and the size estimates count it under each row, so both
// read it from here and cannot drift apart.
export const COLUMN_GAP_PX = 2

export function rowGapPx(columns: boolean): number {
  return columns ? COLUMN_GAP_PX : 0
}

// The player's list, laid out as djay's: one line per track, its number, the cover then the
// columns the DJ picked (lib/playerColumns), the figures in fixed columns so they line up down
// the list. The template comes from gridTemplate as an inline style, shared by the column names
// over the rows, so each sits over its cells.
export const COLUMN_ROW = 'grid items-center gap-2 px-2.5 py-0.5'

// A row's height plus the gap under it, for the rows the browser hasn't laid out yet:
// rowTextHeight plus rowBox's padding (a row with waves is never tight), or a row in columns'
// cover plus its padding. The player's list is always compact (the app forces it there), so a
// row in columns is 28 px whatever the Density setting. The test rebuilds these from those
// classes, so a change there that leaves this behind fails it.
export function estimatedRowPx(waves: boolean, compact: boolean, columns = false): number {
  if (columns) return 28
  if (waves) return compact ? 60 : 80
  return compact ? 40 : 56
}

export const ROW_WAVE_HEIGHT = 'h-5 compact:h-[15px]'

// The rows loaded on a deck wear its colour, blue for A and amber for B as on the decks, so the
// DJ walking a playlist sees what is already up without reading a word at the row's far end.
const DECK_TINT = {
  a: 'bg-[var(--color-accent)]/15 hover:bg-[var(--color-accent)]/25',
  b: 'bg-[var(--color-warn)]/15 hover:bg-[var(--color-warn)]/25',
}

export function listRowClass(
  primary: boolean,
  selected: boolean,
  tight = false,
  columns = false,
  deck?: 'a' | 'b',
): string {
  return `group/row relative ${columns ? COLUMN_ROW : rowBox(tight)} w-full rounded-lg text-left transition-[transform] duration-200 ease-standard ${
    // The primary row (the one open in the editor) takes the selection fill, the way
    // Finder/Mail fill the active row. A multi-selected-but-not-primary row gets the
    // quieter accent tint. Everything else is bare: no outline and no fill of its own,
    // like the lists in Music or Mail, so the page of rows reads as one list instead of
    // a stack of cards, and only the hover tints it.
    primary
      ? 'is-primary bg-[var(--color-row-selected)] focus-visible:outline-[var(--color-on-row-selected)]'
      : selected
        ? 'bg-[var(--color-accent-soft)]/85 focus-visible:outline-[var(--color-accent)]'
        : deck
          ? `${DECK_TINT[deck]} focus-visible:outline-[var(--color-accent)]`
          : 'hover:bg-[var(--color-hover)]/85 focus-visible:outline-[var(--color-accent)]'
  } focus-visible:outline-1 focus-visible:-outline-offset-1`
}

export const ROW_TITLE = 'relative block w-fit max-w-full truncate text-sm font-medium text-fg'
export const ROW_DETAIL = 'relative block min-w-0 flex-1 truncate text-xs text-fg-dim'
export const ROW_TRAILING = 'shrink-0 text-right text-xs tabular-nums text-fg-dim'
export const PILL_TEXT = 'text-label font-semibold leading-4'

export const COVER_SIZE = {
  row: 'h-[22px] w-[22px]',
  small: 'h-8 w-8',
  medium: 'h-10 w-10 compact:h-8 compact:w-8',
  large: 'h-16 w-16 compact:h-12 compact:w-12',
}

export function CoverPlaceholder({
  testid,
  round = false,
  size = 'small',
  hideNote = false,
}: {
  testid: string
  round?: boolean
  hideNote?: boolean
  size?: keyof typeof COVER_SIZE
}): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      className={`flex ${COVER_SIZE[size]} items-center justify-center bg-[var(--color-panel-2)] outline outline-1 -outline-offset-1 outline-on-scrim/10 transition-[border-radius] duration-120 ${
        round ? 'rounded-full' : 'rounded-md'
      }`}
    >
      {!hideNote && (
        <Music
          data-testid={`${testid}-note`}
          className={`${size === 'small' || size === 'row' ? 'h-3.5 w-3.5' : 'h-5 w-5'} text-fg-faint`}
          aria-hidden="true"
        />
      )}
    </span>
  )
}

export type PillTone = 'good' | 'warn' | 'danger' | 'neutral'

export const PILL_TONE: Record<PillTone, string> = {
  good: 'bg-good/15 text-[var(--color-good-label)]',
  warn: 'bg-warn/20 text-[var(--color-warn-label)]',
  danger: 'bg-danger/20 text-[var(--color-danger-label)]',
  neutral: 'bg-[var(--color-panel-2)] text-fg-dim',
}

// The stylesheet keys the selected row's opaque pill off each list's testid and data-tone.
export function TonePill({
  testid,
  tone,
  quality,
  children,
}: {
  testid: string
  tone: PillTone
  quality?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      data-quality={quality}
      data-tone={tone}
      className={`group/dot relative flex h-4 items-center gap-[3px] rounded px-[5px] ${PILL_TONE[tone]}`}
    >
      {children}
    </span>
  )
}

// A hollow ring, not a filled dot: the conversion state shares the amber/red palette with
// the quality stripe/glyph on the same row, so a solid coin read as a second alarm. As a
// thin outline it still carries its colour but sits back a weight, keeping the two axes —
// conversion (this corner) and quality (the left stripe) — from competing.
const badgeBase =
  'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 bg-[var(--color-ink)] ring-2 ring-[var(--color-ink)]'

// Amber is kept for what needs the user (here, changes not yet applied); a running
// conversion needs nothing from them, so it takes the accent instead, holding still while
// the ring round the cover is what moves.
const badgeTone = {
  attention: 'border-warn',
  busy: 'border-[var(--color-accent)]',
} as const

export function ToneBadge({
  testid,
  tone,
}: {
  testid: string
  tone: keyof typeof badgeTone
}): React.JSX.Element {
  return (
    <span data-testid={testid} data-tone={tone} className={`${badgeBase} ${badgeTone[tone]}`} />
  )
}
