import { useVirtualizer } from '@tanstack/react-virtual'
import {
  ArrowLeftFromLine,
  ArrowRightFromLine,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Copy,
  CopyCheck,
  CopyMinus,
  Headphones,
  Library,
  Play,
  Plus,
  Star,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react'
import type React from 'react'
import {
  Fragment,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { camelotOf, keyIn } from '../../../shared/camelot'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { MAJOR_CAMELOT, MAJOR_NAMES, MINOR_CAMELOT, MINOR_NAMES } from '../../../shared/keyNames'
import { keysFit } from '../../../shared/mixable'
import type { ReplaceShift } from '../../../shared/replaceShift'
import { matchChord } from '../../../shared/shortcutDefaults'
import { type Chord, eventToChord } from '../../../shared/shortcuts'
import { yearFromDate } from '../../../shared/tagFields'
import type { Density, KeyNotation, OutputFormat, RowCue } from '../../../shared/types'
import type { RowFit } from '../hooks/useFitScores'
import { useFoldedMarks } from '../hooks/useFoldedMarks'
import { useMiddleTruncatedTitle } from '../hooks/useMiddleTruncatedTitle'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useStableCallback } from '../hooks/useStableCallback'
import { useTrackProperties } from '../hooks/useTrackProperties'
import { activeCleanups } from '../lib/autoClean'
import type { AutoMark } from '../lib/cueSession'
import { isStale } from '../lib/dirty'
import type { DuplicateRank } from '../lib/duplicateRanks'
import { formatTime } from '../lib/duration'
import { edgeScrollStep } from '../lib/edgeScroll'
import { signedShift } from '../lib/fitSentence'
import { focusWhenMounted } from '../lib/focusWhenMounted'
import type { GridNote } from '../lib/gridNote'
import { bpmShift, keyHint } from '../lib/mixTest'
import { coastDistance, releaseVelocity, type TrailPoint } from '../lib/momentum'
import { prefersReducedMotion } from '../lib/motion'
import { formatUpTo } from '../lib/numberFormat'
import { isMacOS } from '../lib/platform'
import {
  DEFAULT_PLAYER_COLUMNS,
  gridTemplate,
  type PlayerColumnId,
  type PlayerColumns,
} from '../lib/playerColumns'
import { moveBefore } from '../lib/playlistEdits'
import { orderKeysOf, rowKeys, trackIdOfKey } from '../lib/playlistView'
import { STAGE_PROGRESS } from '../lib/progress'
import { fileExtension } from '../lib/properties'
import { formatDb } from '../lib/quality'
import {
  clearDraggedRows,
  draggedDeckTrack,
  draggedRows,
  isReorderDrag,
  ownRowsDropped,
  REORDER_TYPE,
  setDraggedRows,
} from '../lib/reorderDrag'
import { rowDisplay } from '../lib/rowDisplay'
import { nextFigure, type RowFigure, rowFigureOf } from '../lib/rowFigure'
import { rowTextCut } from '../lib/rowTextCut'
import { type ClickMods, rowAfterRemoval } from '../lib/selection'
import { hasStagedEdits } from '../lib/sessionEdits'
import { useAppSettings } from '../lib/settingsContext'
import type { SideRowInfo } from '../lib/sideRows'
import { formatCount } from '../lib/stats'
import { flaggedText, worstOutcome } from '../lib/trackOutcomes'
import {
  bpmOf,
  type SortDir,
  sourceFormat,
  type TrackQuality,
  type TrackSort,
  trackQuality,
  unanalysedIn,
} from '../lib/triage'
import type { TrackItem } from '../types'
import { CleanSpark } from './CleanSpark'
import { FitMark, TypeMark } from './FitCells'
import { GridReviewPill } from './GridReviewPill'
import {
  COLUMN_ROW,
  COVER_SIZE,
  CoverPlaceholder,
  estimatedRowPx,
  listRowClass,
  PILL_TEXT,
  ROW_DETAIL,
  ROW_TITLE,
  ROW_TRAILING,
  ROW_WAVE_HEIGHT,
  rowGapPx,
  rowTextHeight,
  ToneBadge,
  TonePill,
} from './ListRow'
import { RowWave } from './RowWave'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

// The widest keys of a notation, set unseen in a row's key place so a key landing during an
// analysis sweep pushes nothing beside it.
function widestKeys(notation: KeyNotation): string[] {
  const keys =
    notation === 'camelot' ? [...MAJOR_CAMELOT, ...MINOR_CAMELOT] : [...MAJOR_NAMES, ...MINOR_NAMES]
  const longest = Math.max(...keys.map((key) => key.length))
  return keys.filter((key) => key.length === longest)
}
const isMac = isMacOS()

interface Props {
  tracks: TrackItem[]
  // The selection, by row key: a track's id, or `id~1` for its second copy in the list.
  selectedId: string | null
  selectedIds: ReadonlySet<string>
  outputFormat: OutputFormat
  showWaves?: boolean
  // The player lays its rows as djay's, one line in columns, packed tight under the decks
  // whatever density the DJ keeps for Lista.
  columns?: boolean
  // Which columns those rows draw and how wide the DJ fitted them, read only with columns.
  // Identity-stable (memoized in App), since every row is memoized on it.
  playerColumns?: PlayerColumns
  // When each track went into the open playlist, by track id (lib/playlistView), for the
  // Date Added column.
  addedOf?: ReadonlyMap<string, number>
  // How many times its program counts each track as played, by track id. A track with no count
  // has no entry.
  playsOf?: ReadonlyMap<string, number>
  // The effective key bindings (defaults + the user's overrides), read by the row to
  // resolve Shift+F10 (or whatever it's been rebound to) to the track-menu command.
  bindings: Map<string, Chord>
  onSelect: (id: string, mods: ClickMods) => void
  // Double-clicking a row plays it: opens the floating player straight on that track.
  onActivate: (track: TrackItem) => void
  // Return on a row plays it and never stops it, so it is not the double click's toggle.
  onPlayKey: (track: TrackItem) => void
  // ⌫ on a row, named by its row key.
  onRemove: (rowKey: string, onRemoved?: () => void) => void
  // Whether a removal takes the rows selected (a playlist of a DJ program, where each copy
  // of a track goes on its own) or every row of their tracks (everywhere else). The rows
  // shown selected follow the same rule, and so do the toggle and the drag of a selection.
  removesRows?: boolean
  // The swipe's removal: that one row, never the selection around it. Outside the Music tab
  // it goes without asking, the way Mail's swipe deletes one message; ⌫ and the menu keep
  // onRemove and its confirm. Without it the list has no swipe at all: a DJ program's playlist
  // is not ours to take tracks out of.
  onSwipeRemove?: (id: string) => void
  // In the Music tab a row is its Music entry: the swipe is the Delete that asks first.
  musicTab?: boolean
  // The starting track's key in a Similar to list: the rows whose key mixes with it say so.
  fitsKey?: string
  // Applies the row's pending review-tier suggestion — the mouse half of the
  // accept-review command. The sweep stored the release for one-action acceptance
  // (useAutoMatch: "shortcut or click"), but the click never existed: the amber
  // spark was inert, and accept-review ships with no default chord, so the only
  // path was hunting the command palette. The spark is now that click.
  onAcceptReview: (id: string) => void
  onPrefetch: (id: string) => void
  // The right-click menu for a row. The list owns when and where it opens; the caller
  // owns what it offers, so its handlers reach the menu without passing through here.
  // Must be identity-stable (useStableCallback in App) — the list is memoized.
  renderMenu: (menu: MenuState, close: () => void) => React.ReactNode
  // Optional viewport tracking: the scroll pane each row observes against and a callback
  // reporting when a row enters or leaves it, so App can gate auto-match to the rows on screen.
  // By row key: a track the list shows twice has two rows, each in view on its own.
  scrollRootRef?: RefObject<HTMLElement | null>
  // The list's own header, stuck over the top of that pane.
  stickyHeaderRef?: RefObject<HTMLElement | null>
  onVisible?: (rowKey: string, visible: boolean) => void
  // Row buttons by track id, kept current as rows mount/unmount, so App can focus
  // and measure rows without querying the DOM by test id.
  rowRegistry?: RefObject<Map<string, HTMLButtonElement>>
  revealRowRef?: RefObject<((id: string) => void) | null>
  // When each file was last backed up (lib/trashView latestBackupByPath), so a row can
  // mark a track Surco keeps a backup of, and what clicking that mark opens.
  backupAtByPath?: ReadonlyMap<string, number>
  pendingCuePaths?: ReadonlySet<string>
  matchingIds?: ReadonlySet<string>
  // Only in the To review list: what Surco did to each replaced track's cues, by track id.
  replacedShifts?: ReadonlyMap<string, ReplaceShift>
  // Only in the To review list: the grids Surco adjusted or set aside, by track id.
  gridReviews?: ReadonlyMap<string, GridReviewEntry['state']>
  unsavedCueIds?: ReadonlySet<string>
  // The tracks played long enough to count as heard, by path.
  playedPaths?: ReadonlySet<string>
  autoMarkById?: ReadonlyMap<string, AutoMark>
  onOpenBackup?: (track: TrackItem) => void
  // Which copy of a duplicated recording to keep (useDuplicateRanks), by track id.
  duplicateRankById?: ReadonlyMap<string, DuplicateRank>
  // Rows kept on screen after the active filter stopped matching them (filterWithSticky),
  // drawn dimmed so they read as handled until the next filter refresh drops them.
  outsideFilter?: ReadonlySet<string>
  noteOf?: (track: TrackItem) => GridNote | GridNote[] | undefined
  // Rows whose check already tells the program's analysis is of another audio: their cues sit
  // on that audio's timeline, so the row's wave draws none. Told from checks held, never read.
  otherAudioOf?: (track: TrackItem) => boolean
  // The program of the To review list, which names the mark of a grid set aside there.
  reviewProgram?: string
  // Rows a playlist breaks before (lib/playlistView), each separator under its own key and
  // drawn as a dashed line above the row. Only passed while the list shows a playlist in
  // its own order: under any other sort the breaks would land between unrelated rows.
  separatorBefore?: ReadonlyMap<string, readonly string[]>
  // Separators after the last row, drawn under it.
  trailingSeparators?: readonly string[]
  // Each row's place in the open playlist (lib/playlistView), drawn on its cover. Only
  // passed while the list shows a playlist in its own order.
  positions?: readonly (number | undefined)[]
  // Reordering the open rekordbox playlist by hand: a row or separator dragged and let go
  // on the list moves there, with an insertion line, and each separator has a ✕. Only passed while the list shows the
  // playlist in its own order with nothing hidden; keys are track ids and separator keys.
  reorder?: {
    onMove: (keys: string[], beforeKey: string | null) => void
    onRemoveSeparator: (key: string) => void
    // Present only where the program can take a separator: the gap between two rows then
    // offers one, inserted above the lower row.
    onInsertSeparator?: (beforeKey: string) => void
  }
  // Rows let go on the list while reordering is off, so the reason is told when it is wanted.
  onReorderBlocked?: () => void
  // Only in the player: ⇧Return and Return load the row onto A and B, the double click onto
  // B, and the rows already on a deck say so, by track id.
  onLoadA?: (id: string) => void
  onLoadB?: (id: string) => void
  onDeckA?: string
  onDeckB?: string
  // Rows the decks cannot take: not a track of the open program's library.
  offDeck?: ReadonlySet<string>
  // The reference deck's track, only in the player: each row then says how it sits with it.
  reference?: { bpm?: number; key?: string }
  // Each row's score against the reference, drawn in the player's Encaje and type columns.
  fitOf?: ReadonlyMap<string, RowFit>
  // The list's order: the slot beside a row's title shows the value it sorts on.
  sortBy?: TrackSort
  sortPicks?: number
  sortDir?: SortDir
  // Which rows are a recorded side, a song inside one, or neither, by track id.
  sideInfo?: ReadonlyMap<string, SideRowInfo>
  // Absent while a search or a filter holds every side open: the arrow has nothing to do then.
  onFoldSide?: (recordingId: string, collapsed: boolean) => void
}

export type MenuState = {
  track: TrackItem
  rowKey: string
  x: number
  y: number
  chosenId: string | null
}

// Rows below this count all get painted up front (see the content-visibility note on the
// row wrapper): a small crate scrolls over already-rasterized content instead of paying
// each row's first paint mid-scroll. Past it, skipping off-screen work wins again.
const DEFER_PAINT_MIN_ROWS = 150

const VIRTUALIZE_MIN_ROWS = 500

// Two-finger swipe to remove, the way Mail deletes. A trackpad sends the swipe as wheel
// events with deltaX and keeps sending momentum after the fingers lift. Once the row has
// visibly crossed half its width (never under two actions' width) it slides off to the edge
// and goes, without waiting for that momentum to die down; short of it, the row settles once
// the events stop: past half the action it stays open on Remove, anything less springs back.
// Until then it resists past the action, so the travel says the swipe is still undecided.
// The removal reads where the row is, since the resistance leaves it well behind the fingers.
const SWIPE_GAP_PX = 6
const SWIPE_ACTION_PX = 84 + SWIPE_GAP_PX
const SWIPE_REMOVE_MIN_PX = SWIPE_ACTION_PX * 2
const SWIPE_SETTLE_MS = 160
const SWIPE_RESISTANCE = 0.35
// The exit: the row slides off to the edge while its gap closes, both over these 200 ms, so
// the rows below rise instead of jumping up in one frame. The same ease-standard as a toast's
// collapse, so the app always closes a gap the same way.
const SWIPE_EXIT_MS = 200

// 24 px over the row's own padding. Inside the row, not around it, so the fill of a picked song
// still runs the width of the list.
const SONG_INDENT_PX = 34

function StatusBadge({
  track,
  stale,
}: {
  track: TrackItem
  stale: boolean
}): React.JSX.Element | null {
  // Stale wins over done: a converted track edited afterwards shows steady amber so
  // pending Updates stay visible and can be batched for later.
  if (stale) return <ToneBadge testid="track-status-badge" tone="attention" />
  // done lands as a check on a Tokyo Night accent coin — an unmistakable "converted" mark,
  // set apart from the ring states by its shape and fill. The check uses the ink token so it
  // keeps contrast on the accent in both the light and dark themes.
  if (track.status === 'done')
    return (
      <span className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--color-accent)] ring-2 ring-[var(--color-ink)]">
        <Check aria-hidden className="h-2.5 w-2.5 text-[var(--color-ink)]" strokeWidth={3} />
      </span>
    )
  // idle is the default for nearly every imported row, so a constant dot says nothing; a clean
  // corner now reads as "not converted yet" and lets the live states stand out.
  if (track.status === 'idle') return null
  if (track.status === 'processing') return <ToneBadge testid="track-status-badge" tone="busy" />
  // A failure gets its own glyph, not just a red ring: the ring alone differed from the
  // amber "unapplied changes" one only by colour, which colour-blind users can't separate.
  return (
    <span
      data-testid="track-status-badge"
      data-tone="danger"
      className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--color-ink)] ring-2 ring-[var(--color-ink)]"
    >
      <CircleAlert
        data-testid="track-status-error-glyph"
        aria-hidden
        className="h-3.5 w-3.5 text-danger"
        strokeWidth={2.5}
      />
    </span>
  )
}

// The verdicts that actually render a glyph — every TrackQuality except 'unanalyzed',
// which the row leaves blank (guarded before QualityPill is reached).
type RowVerdict = Exclude<TrackQuality, 'unanalyzed'>

// The quality verdict reads as a distinct severity glyph, not a second colored dot, so it
// can't be mistaken for the round conversion-status light on the cover corner (both share the
// green/amber/red palette). good stays a quiet check; red is kept for the measured defects
// (bad, transcoded) and a possible reprocessing is a suspicion, so it takes amber.
type RowTone = 'good' | 'warn' | 'danger' | 'neutral'

const qualityTone: Record<RowVerdict, RowTone> = {
  good: 'good',
  warn: 'warn',
  bad: 'danger',
  processed: 'warn',
  transcoded: 'danger',
  damaged: 'danger',
  silent: 'neutral',
}

// Solid shapes, not outlined icons: two 12px outlines side by side (sparkle and verdict)
// read as clutter. Each shape is sized to the same optical weight so a column of them
// scans evenly, and the shape alone tells the verdicts apart for colour-blind users:
// circle good, triangle suspicion, square measured defect, bar nothing to judge. The colour sits on the wrapper
// and the shape paints currentColor, so it always matches the pill's label.
const qualityShape: Record<RowTone, React.JSX.Element> = {
  good: <circle cx="6" cy="6" r="3.5" />,
  warn: (
    <path d="M6 1.4 10.8 10H1.2Z" strokeLinejoin="round" strokeWidth="1.2" stroke="currentColor" />
  ),
  danger: <rect x="2" y="2" width="8" height="8" rx="1.8" />,
  neutral: <rect x="1.5" y="5" width="9" height="2" rx="1" />,
}

const qualityLabel: Record<RowVerdict, string> = {
  good: 'editor.qualityGood',
  warn: 'editor.qualitySuspect',
  bad: 'editor.qualityBad',
  processed: 'editor.qualityProcessed',
  transcoded: 'editor.qualityTranscode',
  damaged: 'editor.qualityDamaged',
  silent: 'editor.qualityNoAudio',
}

// The same verdict as a colour stripe down the row's left edge: ambient, scannable severity
// you read without parsing the small glyph at the right. good is deliberately absent: a clean
// file needs no mark, so a page of good rows stays calm. Nor does neutral warn of anything.
const stripeClass: Partial<Record<RowTone, string>> = {
  warn: 'bg-warn',
  danger: 'bg-danger',
}

// The verdict tints the format pill instead of taking a slot of its own, so the artist keeps
// that width (artexjay 24/09). Amber and red keep their shape inside the pill, since colour
// alone can't separate them for a colour-blind user; a clean pill goes bare so a good album
// doesn't fill with symbols. Without a format to tint, the shape stands alone, good included.
function QualityPill({
  verdict,
  format,
  label,
}: {
  verdict: RowVerdict
  format: string | undefined
  label: string
}): React.JSX.Element {
  const tone = qualityTone[verdict]
  return (
    <TonePill testid="track-quality" tone={tone} quality={verdict}>
      {(tone !== 'good' || !format) && (
        <svg aria-hidden="true" viewBox="0 0 12 12" className="h-2 w-2" fill="currentColor">
          {qualityShape[tone]}
        </svg>
      )}
      {format && (
        <span data-testid="track-format" className={PILL_TEXT}>
          {format}
        </span>
      )}
      <Tooltip label={label} align="end" scope="dot" />
      <span data-testid="track-quality-label" className="sr-only">
        {label}
      </span>
    </TonePill>
  )
}

// The match sparkle as one solid four-point star, the same family and optical weight as the
// quality shapes beside it. An applied auto-match is the normal state of most rows after a
// sweep, so it takes the muted text colour; only the review one keeps a colour of its own,
// because that is the one asking the user to act.
function Spark(): React.JSX.Element {
  return (
    <svg aria-hidden="true" viewBox="0 0 12 12" className="h-3 w-3" fill="currentColor">
      <path d="M6 .6Q6.7 5.3 11.4 6 6.7 6.7 6 11.4 5.3 6.7.6 6 5.3 5.3 6 .6Z" />
    </svg>
  )
}

// Appends the match's confidence ("· 96%") to the tooltip so hovering the row surfaces how
// strong the auto-match was. Hand-picked matches carry no confidence, so the label stands alone.
function matchTooltip(label: string, confidence: number | undefined): string {
  return confidence === undefined ? label : `${label} · ${Math.round(confidence * 100)}%`
}

// The single row tooltip: the frozen list label and the artist, joined only when both read.
// Uses listLabel (not meta.title) so it matches the row, and falls back to the "no artist"
// placeholder the row itself shows.
function rowTooltip(t: TrackItem, tr: (key: string) => string): string {
  const artist = t.meta.artist || tr('trackList.noArtist')
  return `${t.listLabel} · ${artist}`
}

interface RowProps {
  track: TrackItem
  bindings: Map<string, Chord>
  selected: boolean
  primary: boolean
  // Whether this row holds the listbox's single tab stop (roving tabindex): the primary
  // row, or the first row while nothing is selected yet.
  tabbable: boolean
  // Whether the list is long enough to skip painting off-screen rows (DEFER_PAINT_MIN_ROWS).
  // A flag rather than the list's length, so a row only re-renders when it flips.
  deferPaint: boolean
  outputFormat: OutputFormat
  showWaves: boolean
  density: Density
  // The player's one-line row in columns (see COLUMN_ROW) instead of the two-line row.
  columns: boolean
  layout: PlayerColumns
  addedAt?: number
  plays?: number
  position?: number
  onSelect: (id: string, mods: ClickMods) => void
  onActivate: (track: TrackItem) => void
  onPlayKey: (track: TrackItem) => void
  onSwipeRemove?: (id: string) => void
  musicTab: boolean
  // The row has decided to go and starts its exit: the list starts swallowing the swipe's
  // tail now, not when the track is let go, since the row below rises into it.
  onSwipeRemoveStart: () => void
  // Applies the row's pending review-tier suggestion — the mouse half of the
  // accept-review command. The sweep stored the release for one-action acceptance
  // (useAutoMatch: "shortcut or click"), but the click never existed: the amber
  // spark was inert, and accept-review ships with no default chord, so the only
  // path was hunting the command palette. The spark is now that click.
  onAcceptReview: (id: string) => void
  // Plain ⌫/Supr on the focused row — the keyboard ✕. Separate from onRemove because
  // the list must also hop selection/focus to a surviving neighbour (see TrackList).
  onRemoveKey: (rowKey: string) => void
  // Shift+↑/↓ on the focused row, named by its row key: extends the range to its neighbour
  // in that direction.
  onExtendKey: (rowKey: string, delta: 1 | -1) => void
  onPrefetch: (id: string) => void
  rowKey: string
  onOpenMenu: (track: TrackItem, x: number, y: number, rowKey: string) => void
  // Starts the native drag-out for this row (all selected files when it's part of the
  // selection, just this one otherwise). Stable, so the memoized rows don't re-render.
  onDragOut: (track: TrackItem, rowKey: string) => void
  // Registers the row with the list's shared IntersectionObserver; returns the
  // unobserve cleanup. Undefined when the list doesn't track visibility.
  observeRow?: (el: Element, onVisible: (visible: boolean) => void) => () => void
  onVisible?: (rowKey: string, visible: boolean) => void
  rowRegistry?: RefObject<Map<string, HTMLButtonElement>>
  backupAt?: number
  cuesPending: boolean
  cuesUnsaved: boolean
  autoMark?: AutoMark
  onOpenBackup?: (track: TrackItem) => void
  // This row's own rank, not the map, so only the rows whose rank changed re-render.
  duplicate?: DuplicateRank
  outsideFilter: boolean
  played: boolean
  matched: boolean
  fits: boolean
  replaced?: ReplaceShift
  gridReview?: GridReviewEntry['state']
  note?: GridNote | GridNote[]
  otherAudio?: boolean
  reviewProgram?: string
  // Where a reorder drop would land on this row's edge, while a drag hovers.
  insertion?: 'top' | 'bottom'
  onLoadA?: (id: string) => void
  onLoadB?: (id: string) => void
  onDeck?: 'a' | 'b'
  offDeck: boolean
  // Against the reference deck's track, only while a deck holds one: the pitch this row would
  // need and whether its key sits with its. The score is the object the fit map holds for this
  // row, and the map keeps an unchanged row's object across recomputes, so the memoized row
  // skips a recompute that did not change it.
  tempoShift: number | null
  keyFit: 'fits' | 'clashes' | null
  fit: RowFit | undefined
  // The gap above this row offers a separator there.
  onInsertAbove?: (rowKey: string) => void
  figure: RowFigure
  onCycleFigure: () => void
  // A side's own facts and its song's, one by one: the map is new whenever a side changes, and
  // only the rows whose facts did may render again.
  sideCount?: number
  sideCollapsed: boolean
  within?: string
  withinName?: string
  ownDial: boolean
  onFoldSide?: (recordingId: string, collapsed: boolean) => void
  onGoToSide: (recordingId: string) => void
}

// Laid over the edge of the row or separator it points at, never in the flow between them:
// a line taking 2 px of its own pushed every row below it down mid-drag, the one under the
// pointer included, so where it promised the drop would land moved as it appeared. Inside
// the row's own box, since content-visibility clips whatever reaches past it.
function InsertionLine({
  edge,
  inset = 'inset-x-2',
}: {
  edge: 'top' | 'bottom'
  inset?: string
}): React.JSX.Element {
  return (
    <div
      data-testid="reorder-line"
      className={`pointer-events-none absolute z-10 ${inset} ${edge === 'top' ? 'top-0' : 'bottom-0'} h-0.5 rounded-full bg-[var(--color-accent)]`}
    />
  )
}

// The press landed on the band, not on the row's button, so the button also takes the focus a
// press on it would have given: the row's keys answer right after.
function forwardToRow(e: React.MouseEvent<HTMLElement>): void {
  if (e.target !== e.currentTarget) return
  const option = e.currentTarget.parentElement?.querySelector<HTMLElement>('[role="option"]')
  option?.focus({ preventScroll: true })
  option?.dispatchEvent(new MouseEvent(e.nativeEvent.type, e.nativeEvent))
}

export const TEXT_OF: Record<
  'album' | 'genre' | 'label' | 'remixer' | 'mixName' | 'comment',
  (t: TrackItem) => string | undefined
> = {
  album: (t) => t.meta.album,
  genre: (t) => t.meta.genre,
  label: (t) => t.meta.publisher,
  remixer: (t) => t.meta.remixArtist,
  mixName: (t) => t.meta.mixName,
  comment: (t) => t.meta.comment,
}

// One width per figure, so every title in the list ends at the same line whatever the row holds.
const FIGURE_WIDTH: Record<RowFigure, string> = {
  duration: 'min-w-[34px]',
  bpm: 'min-w-[34px]',
  // Text of any length: only as wide as it needs, up to a limit, so the title keeps the rest. A
  // year and a track number are text too, kept as the file holds them.
  year: 'min-w-[34px] max-w-[88px]',
  genre: 'max-w-[88px]',
  album: 'max-w-[88px]',
  trackNumber: 'min-w-[34px] max-w-[88px]',
  loudness: 'min-w-[34px]',
  rating: 'min-w-[60px]',
  dateAdded: 'min-w-[52px]',
  // Four digits and the ×: a list where one track passes 999 plays still lines up.
  plays: 'min-w-[38px]',
}

// These columns give way when the list is narrow, so their text cuts inside the cell.
const OPTIONAL_FIGURE = `${ROW_TRAILING} min-w-0 truncate`

// A cell of its own, so a row only probes its file when one of these columns is shown; the
// two share the one query of the path. A list too short to virtualize mounts every row, so a
// row waits until it has been on screen, or turning kbps on would probe the whole playlist.
function FileFactCell({
  path,
  fact,
  seen,
}: {
  path: string
  fact: 'bitrate' | 'sampleRate'
  seen: boolean
}): React.JSX.Element {
  const { i18n } = useTranslation()
  const { data } = useTrackProperties(path, seen)
  const text = !data
    ? ''
    : fact === 'bitrate'
      ? data.bitrateKbps === null
        ? ''
        : String(Math.round(data.bitrateKbps))
      : data.sampleRateHz
        ? formatUpTo(data.sampleRateHz / 1000, 1, i18n.language)
        : ''
  return (
    <span data-testid={`row-col-${fact}`} className={OPTIONAL_FIGURE}>
      {text}
    </span>
  )
}

// Memoized so a progress event — which replaces only the updated track's object
// while every other row keeps its identity — re-renders that one row instead of
// the whole list. Relies on App passing stable onSelect/onSwipeRemove.
// One empty list for every row that draws no cues, so a memoised wave keeps its props.
const NO_CUES: RowCue[] = []

const TrackRow = memo(function TrackRow({
  track: t,
  rowKey,
  bindings,
  selected,
  primary,
  tabbable,
  deferPaint,
  outputFormat,
  showWaves,
  density,
  columns,
  layout,
  addedAt,
  plays,
  position,
  onSelect,
  onActivate,
  onPlayKey,
  onSwipeRemove,
  musicTab,
  onSwipeRemoveStart,
  onAcceptReview,
  onRemoveKey,
  onExtendKey,
  onPrefetch,
  onOpenMenu,
  onDragOut,
  observeRow,
  onVisible,
  rowRegistry,
  backupAt,
  cuesPending,
  matched,
  fits,
  replaced,
  gridReview,
  cuesUnsaved,
  autoMark,
  onOpenBackup,
  duplicate,
  outsideFilter,
  played,
  note,
  otherAudio = false,
  reviewProgram,
  insertion,
  onLoadA,
  onLoadB,
  onDeck,
  offDeck,
  tempoShift,
  keyFit,
  fit,
  onInsertAbove,
  figure,
  onCycleFigure,
  sideCount,
  sideCollapsed,
  within,
  withinName,
  ownDial,
  onFoldSide,
  onGoToSide,
}: RowProps): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const quality = trackQuality(t)
  // A file that is gone has nothing for a deck to play.
  const loadable = !t.metaFileMissing && !offDeck
  // isStale JSON.stringifies the track's meta; computing it once per row and
  // threading it to the badge and the tooltip avoids paying that serialization twice on
  // every render of a converted row.
  const stale = isStale(t)
  const unsaved = !stale && hasStagedEdits(t)
  // Source format read off the input path — the parsed fileName drops its extension —
  // so a mixed crate (WAV rips next to bought MP3s) can be scanned for what still
  // needs a conversion without opening each track. Shared with the per-format filter
  // and sort, so the pill, the filter chip and the sort order all agree.
  const format = sourceFormat(t)
  const readFailedLabel = t.analyzeFailed
    ? tr('trackList.audioReadFailed')
    : t.metaFileMissing
      ? tr('errors.fileMissing')
      : t.metaDenied
        ? tr('errors.fileDenied')
        : t.metaReadFailed
          ? tr('trackList.metaReadFailed')
          : ''
  const outcomeLabel = flaggedText(t.outcomes, tr)
  const outcomeFailed = worstOutcome(t.outcomes)?.tone === 'bad'
  const backupLabel =
    backupAt === undefined
      ? ''
      : tr('trackList.backup', {
          when: new Intl.DateTimeFormat(i18n.language, {
            dateStyle: 'short',
            timeStyle: 'short',
          }).format(backupAt),
        })
  const duplicateLabel = !duplicate
    ? ''
    : duplicate.rank === 'best'
      ? tr('trackList.copyBest', {
          count: duplicate.count,
          // The best row describes the copy that lost, and "the other" only fits a pair.
          reason: tr(
            duplicate.reason === 'transcode' && duplicate.count > 2
              ? 'trackList.copyReason.transcodeMany'
              : `trackList.copyReason.${duplicate.reason}`,
          ),
        })
      : duplicate.rank === 'worse'
        ? tr('trackList.copyWorse', {
            reason: tr(`trackList.copyReasonWorse.${duplicate.reason}`),
          })
        : tr(duplicate.identical ? 'trackList.copySame' : 'trackList.copyNoDifference')
  const isSide = sideCount !== undefined
  const pressedFold = useRef(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const [swipe, setSwipe] = useState(0)
  const [tracking, setTracking] = useState(false)
  const swipeRef = useRef(0)
  const trailRef = useRef<TrailPoint[]>([])
  const flingRef = useRef(0)
  const settleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(settleRef.current), [])
  const widthRef = useRef<number | undefined>(undefined)
  const frameRef = useRef<number | undefined>(undefined)
  useEffect(
    () => () => {
      if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    },
    [],
  )
  const [removing, setRemoving] = useState(false)
  const removingRef = useRef(false)
  const exitRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(exitRef.current), [])
  // A timer, not transitionend, lets the track go once the exit is over, as in ToastStack:
  // jsdom never fires transition events and a cut-short transition would leave the row hung.
  const startRemove = (): void => {
    if (removingRef.current || !onSwipeRemove) return
    // The Music tab's Delete asks first and a cancel keeps the row, so the row slides back and
    // hands its track over instead of leaving before the answer.
    if (musicTab) {
      onSwipeRemoveStart()
      closeSwipe()
      onSwipeRemove(t.id)
      return
    }
    removingRef.current = true
    onSwipeRemoveStart()
    if (prefersReducedMotion()) {
      onSwipeRemove(t.id)
      return
    }
    setRemoving(true)
    exitRef.current = setTimeout(() => onSwipeRemove(t.id), SWIPE_EXIT_MS)
  }
  const swipeBounds = (): { width: number; shown: number; removeAt: number } => {
    widthRef.current ??= rowRef.current?.offsetWidth ?? 0
    const width = widthRef.current
    const shown = Math.max(SWIPE_REMOVE_MIN_PX, width / 2)
    return {
      width,
      shown,
      removeAt: SWIPE_ACTION_PX + (shown - SWIPE_ACTION_PX) / SWIPE_RESISTANCE,
    }
  }
  const showSwipe = (): void => {
    if (frameRef.current !== undefined) cancelAnimationFrame(frameRef.current)
    frameRef.current = undefined
    const px = swipeRef.current
    const { width, shown, removeAt } = swipeBounds()
    setSwipe(
      px >= removeAt
        ? Math.max(width, shown)
        : px <= SWIPE_ACTION_PX
          ? px
          : SWIPE_ACTION_PX + (px - SWIPE_ACTION_PX) * SWIPE_RESISTANCE,
    )
  }
  const moveSwipe = (px: number): void => {
    swipeRef.current = px
    showSwipe()
  }
  const showSwipeNextFrame = (): void => {
    if (frameRef.current !== undefined) return
    frameRef.current = requestAnimationFrame(showSwipe)
  }
  const onSwipeWheel = (e: React.WheelEvent): void => {
    if (removingRef.current || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    setTracking(true)
    swipeRef.current = Math.max(swipeRef.current + e.deltaX, 0)
    const now = performance.now()
    trailRef.current.push({ at: swipeRef.current, t: now })
    flingRef.current = releaseVelocity(trailRef.current, now)
    clearTimeout(settleRef.current)
    if (swipeRef.current >= swipeBounds().removeAt) {
      showSwipe()
      widthRef.current = undefined
      setTracking(false)
      startRemove()
      return
    }
    showSwipeNextFrame()
    settleRef.current = setTimeout(() => {
      setTracking(false)
      const heading = swipeRef.current + coastDistance(flingRef.current)
      trailRef.current = []
      moveSwipe(heading < SWIPE_ACTION_PX / 2 ? 0 : SWIPE_ACTION_PX)
      widthRef.current = undefined
    }, SWIPE_SETTLE_MS)
  }
  const closeSwipe = (): void => {
    if (removingRef.current) return
    clearTimeout(settleRef.current)
    setTracking(false)
    moveSwipe(0)
    widthRef.current = undefined
  }
  const reviewPending = !t.autoMatched && t.matchReview && !t.matched
  const cleaned = activeCleanups(t).length > 0
  const marksRef = useRef<HTMLSpanElement>(null)
  const foldedMarks = useFoldedMarks(
    marksRef,
    [
      readFailedLabel,
      outcomeLabel,
      unsaved,
      played,
      backupAt,
      t.autoMatched,
      cleaned,
      duplicate?.rank,
      matched,
      replaced !== undefined,
      t.verification?.status,
      t.keptInPlace,
    ].join('|'),
  )
  const stage = t.status === 'processing' ? t.stage : undefined
  const converting = stage !== undefined
  const stageLabel = stage
    ? tr(`trackList.stage.${stage}`, { format: (t.format ?? outputFormat).toUpperCase() })
    : ''
  const shown = rowDisplay(t)
  const titleFit = useMiddleTruncatedTitle(shown.title)
  const textRef = useRef<HTMLSpanElement>(null)
  const waveHandoff = useSkeletonHandoff(showWaves && shown.waiting, showWaves && !shown.waiting)
  const { keyNotation } = useAppSettings()
  const key = t.meta.key ? keyIn(t.meta.key, keyNotation) : ''
  const fitLabel = tr(keyFit === 'fits' ? 'editor.matchingMixFits' : 'editor.matchingMixClashes')
  const unanalyzed = unanalysedIn(t)
  // Shared by each mark's hover tooltip and its sr-only twin, so what a screen reader
  // hears is the same sentence the pointer reveals.
  const statusLabel =
    t.skipReason ??
    (t.status === 'error' ? t.error : undefined) ??
    tr(stale ? 'trackList.status.stale' : `trackList.status.${t.status}`)
  const autoMatchLabel = matchTooltip(
    t.matchProvider
      ? tr('trackList.autoMatchedFrom', { source: tr(`settings.provider.${t.matchProvider}`) })
      : tr('trackList.autoMatched'),
    t.matchConfidence,
  )
  // Report this row entering/leaving the scroll pane so App can run auto-match for
  // what's on screen, through the list's single shared observer.
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = rowRef.current
    if (!observeRow || !el) return
    return observeRow(el, (visible) => {
      if (visible) setSeen(true)
      onVisible?.(rowKey, visible)
    })
  }, [rowKey, onVisible, observeRow])
  // The cover doubles as the scan target — DJs recognise a track by its art faster than by its
  // name — so the leading slot shows the artwork with the processing status demoted to a small
  // ringed dot on its corner. While a conversion runs the cover rounds into a disc and a ring
  // closes round it phase by phase, the way the App Store draws a download, instead of a bar
  // under the stage text.
  const coverSize = showWaves ? 'large' : columns ? 'row' : 'medium'
  // A row in columns has its own number cell, so the cover carries none.
  const coverNumber = columns ? undefined : position
  const statusSlot = (
    <span data-testid="track-status" className="group/dot relative shrink-0">
      {converting && (
        <span
          data-testid="track-progress-ring"
          aria-hidden="true"
          className="progress-ring"
          style={{ '--progress': STAGE_PROGRESS[stage] } as React.CSSProperties}
        />
      )}
      {shown.cover ? (
        <img
          data-testid="track-cover"
          src={shown.cover}
          alt=""
          // Covers are base64 JPEGs; without these two the browser decodes each one
          // synchronously on the main thread the moment its row is first painted —
          // which, combined with content-visibility below, lands mid-scroll and janks.
          loading="lazy"
          decoding="async"
          data-waves={showWaves ? 'true' : 'false'}
          className={`${COVER_SIZE[coverSize]} object-cover outline outline-1 -outline-offset-1 outline-on-scrim/10 transition-[border-radius] duration-120 ${
            converting ? 'rounded-full' : 'rounded-md'
          }`}
        />
      ) : (
        <CoverPlaceholder
          testid="track-cover-placeholder"
          round={converting}
          size={coverSize}
          hideNote={density === 'compact' && !converting && coverNumber !== undefined && !showWaves}
        />
      )}
      {!converting && coverNumber !== undefined && (
        <span
          data-testid="track-number"
          className="pointer-events-none absolute bottom-0.5 left-0.5 min-w-3.5 rounded bg-scrim/80 px-0.5 text-center text-label font-medium leading-3.5 font-stretch-condensed tabular-nums text-on-scrim"
        >
          {coverNumber}
        </span>
      )}
      {/* A side is never converted, its songs are. */}
      {!converting && !isSide && <StatusBadge track={t} stale={stale} />}
      {!isSide && <Tooltip label={statusLabel} align="start" scope="dot" />}
      {/* The badge is an unlabelled shape and the tooltip only shows on hover, so the
          state is spoken from here. Idle draws no badge and stays silent unless it was
          skipped, when the reason is spoken instead. */}
      {!isSide && (stale || t.status !== 'idle' || t.skipReason !== undefined) && (
        <span className="sr-only">{statusLabel}</span>
      )}
    </span>
  )
  const titleText = (
    <span ref={titleFit.ref} data-testid="track-title" dir="auto" className={ROW_TITLE}>
      <Tooltip label={rowTooltip(t, tr)} showIf={() => rowTextCut(textRef.current)} />
      {titleFit.text === shown.title ? (
        shown.title
      ) : (
        <>
          <span data-testid="track-title-fit" data-full-text={shown.title} aria-hidden="true">
            {titleFit.text}
          </span>
          <span className="sr-only">{shown.title}</span>
        </>
      )}
    </span>
  )
  const artistText = (
    <span
      data-testid="track-artist"
      dir="auto"
      className="relative block w-fit max-w-full truncate"
    >
      <Tooltip label={rowTooltip(t, tr)} showIf={() => rowTextCut(textRef.current)} />
      {isSide
        ? tr('trackList.headCount', {
            count: sideCount,
            shown: formatCount(sideCount, i18n.language),
          })
        : shown.artist || tr('trackList.noArtist')}
    </span>
  )
  // Two notes in words, such as the silence of each end, do not fit beside the format in a list
  // near its 300 px minimum. They are what the filter was opened for, so the format gives way.
  const notes = [note ?? []].flat()
  const twoNotes = notes.filter((n) => !n.icon).length > 1
  const formatSlot = (
    <span
      data-testid="track-format-slot"
      className={`flex w-[50px] shrink-0 text-center [&>*]:w-full [&>*]:justify-center ${twoNotes ? '@max-[16.5rem]:hidden' : ''}`}
    >
      {/* A side keeps the slot empty, so its key stays in line with the rows around it. */}
      {isSide ? null : quality !== 'unanalyzed' ? (
        <QualityPill verdict={quality} format={format} label={tr(qualityLabel[quality])} />
      ) : t.analyzing ? (
        <span
          data-testid="track-quality-loading"
          className="group/dot relative flex h-4 items-center rounded px-[5px] text-fg-faint ring-1 ring-current ring-inset"
        >
          {format ? (
            <span className="text-label font-semibold leading-4">{format}</span>
          ) : (
            <span className="h-2 w-2 rounded-full ring-[1.5px] ring-current ring-inset" />
          )}
          <Tooltip label={tr('editor.analyzing')} align="end" scope="dot" />
        </span>
      ) : (
        format && (
          <span data-testid="track-format" className="text-label font-medium leading-4 text-fg-dim">
            {format}
          </span>
        )
      )}
    </span>
  )
  const lineMarks = (
    <>
      {!showWaves && cuesUnsaved && (
        <span
          data-testid="track-cues-unsaved"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-warn)]"
        >
          <span className="sr-only">{tr('trackList.cuesUnsaved')}</span>
        </span>
      )}
      {!showWaves &&
        (autoMark?.kind === 'proposed' ? (
          <span
            data-testid="track-auto-mark"
            className="shrink-0 whitespace-nowrap rounded-full border border-dashed border-[var(--color-accent)] px-1.5 text-label font-semibold leading-4 text-[var(--color-accent)]"
          >
            {tr('trackList.autoMark.proposed', { count: autoMark.proposals.length })}
          </span>
        ) : (
          autoMark && (
            <span data-testid="track-auto-mark-status" className="sr-only">
              {tr(`trackList.autoMark.${autoMark.kind}`)}
            </span>
          )
        ))}
    </>
  )
  const markedAside =
    gridReview?.kind === 'aside' && gridReview.reason.kind === 'otherAudio' && reviewProgram
  // One mark per reason: the pill of the To review entry stands for the note of the same check.
  const noteMark = notes
    .filter((n) => !(markedAside && n.icon))
    .map((n, i) =>
      n.icon ? (
        <span
          key={n.text}
          data-testid="track-note"
          role="img"
          aria-label={n.text}
          className={`group/dot relative flex shrink-0 items-center ${i === 0 ? 'ml-auto' : ''} ${
            n.soft ? 'text-fg-muted' : 'text-warn'
          }`}
        >
          <CircleAlert className="h-3 w-3" aria-hidden="true" />
          <Tooltip label={n.title} align="end" scope="dot" />
        </span>
      ) : n.side ? (
        <span
          key={n.side}
          data-testid="track-note"
          role="img"
          aria-label={n.title}
          className={`group/dot relative flex shrink-0 items-center gap-1 tabular-nums text-xs ${
            i === 0 ? 'ml-auto' : ''
          } ${n.soft ? 'text-fg-muted' : 'text-warn'}`}
        >
          {n.side === 'start' && (
            <ArrowRightFromLine
              data-testid="note-side-start"
              className="h-3 w-3"
              aria-hidden="true"
            />
          )}
          <span>{n.text}</span>
          {n.side === 'end' && (
            <ArrowLeftFromLine data-testid="note-side-end" className="h-3 w-3" aria-hidden="true" />
          )}
          <Tooltip label={n.title} align="end" scope="dot" />
        </span>
      ) : (
        <span
          key={n.text}
          data-testid="track-note"
          className={`shrink-0 tabular-nums text-xs ${i === 0 ? 'ml-auto' : ''} ${
            n.soft ? 'text-fg-muted' : 'text-warn'
          }`}
        >
          <Tooltip label={n.title} />
          {n.text}
        </span>
      ),
    )
  const shiftedAside = gridReview?.kind === 'aside' && gridReview.reason.kind === 'shiftedAudio'
  const gridMark = gridReview && (
    <GridReviewPill
      state={gridReview}
      mark={
        reviewProgram
          ? tr(
              shiftedAside ? 'editor.cues.gridBatch.shiftedAudio' : 'editor.cues.grid.otherAudio',
              {
                program: reviewProgram,
              },
            )
          : undefined
      }
    />
  )
  // Against the deck playing, the pill itself answers: the keys that mix fill green and the rest
  // fade, so the eye lands on them at once instead of reading a dot of nearly the same
  // brightness on every row.
  const keyPill = key && (
    <span
      data-testid="track-key"
      data-fits={fits || undefined}
      data-fit={keyFit ?? undefined}
      role="img"
      aria-label={keyFit ? `${key}, ${fitLabel}` : key}
      className={`col-start-1 row-start-1 max-w-[3.5rem] shrink-0 truncate rounded px-[5px] ${PILL_TEXT} ${
        keyFit === 'fits'
          ? 'bg-[var(--color-good)] text-[var(--color-on-accent)]'
          : keyFit === 'clashes'
            ? 'text-fg-faint opacity-60'
            : fits
              ? 'text-[var(--color-accent)] ring-1 ring-inset ring-[var(--color-accent)]/60'
              : 'text-fg-dim ring-1 ring-inset ring-[var(--color-line-strong)]'
      }`}
    >
      {keyFit ? (
        <Tooltip label={fitLabel} align="end" scope="dot" />
      ) : (
        camelotOf(t.meta.key) === null && <Tooltip label={key} align="end" scope="dot" />
      )}
      {key}
    </span>
  )
  const onB = onDeck === 'b' && (
    <span data-testid="row-on-b" className="sr-only">
      {tr('player.onB')}
    </span>
  )
  const marks = (
    <>
      <span
        ref={marksRef}
        data-testid="track-marks"
        className="relative flex h-4 min-w-0 shrink-[999] flex-wrap items-center gap-x-2 overflow-hidden *:h-4 before:-mr-2 before:h-4 before:w-0 before:content-['']"
      >
        {/* A failed tag read leaves the row showing only its file-name parse; the mark
            tells that apart from a file that genuinely carries no tags. */}
        {readFailedLabel && (
          <span
            data-testid={t.analyzeFailed ? 'track-audio-failed' : 'track-meta-failed'}
            data-mark-label={readFailedLabel}
            className="group/dot relative flex shrink-0 items-center text-warn"
          >
            <TriangleAlert className="h-3 w-3" aria-hidden="true" />
            <Tooltip label={readFailedLabel} align="end" scope="dot" />
            <span className="sr-only">{readFailedLabel}</span>
          </span>
        )}
        {outcomeLabel && (
          <span
            data-testid="track-outcome"
            data-mark-label={outcomeLabel}
            data-tone={outcomeFailed ? 'bad' : 'warn'}
            className={`group/dot relative flex shrink-0 items-center ${outcomeFailed ? 'text-danger' : 'text-warn'}`}
          >
            {outcomeFailed ? (
              <CircleAlert
                data-testid="track-outcome-failed"
                className="h-3 w-3"
                aria-hidden="true"
              />
            ) : (
              <TriangleAlert className="h-3 w-3" aria-hidden="true" />
            )}
            <Tooltip label={outcomeLabel} align="end" scope="dot" />
            <span className="sr-only">{outcomeLabel}</span>
          </span>
        )}
        {/* The re-read after converting found something wrong: the same amber as the
            batch line's "no cuadran", so the rows it counts are found by eye. */}
        {t.verification?.status === 'mismatch' && (
          <span
            data-mark-label={tr('trackList.verifyMismatch')}
            className="group/dot relative flex shrink-0 items-center"
          >
            <span
              data-testid="verify-dot"
              role="img"
              aria-label={tr('trackList.verifyMismatch')}
              className="h-1.5 w-1.5 rounded-full bg-warn"
            />
            <Tooltip label={tr('trackList.verifyMismatch')} align="end" scope="dot" />
          </span>
        )}
        {unsaved && (
          <span
            data-testid="track-unsaved"
            data-mark-label={tr('trackList.unsaved')}
            className="group/dot relative flex shrink-0 items-center"
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]" />
            <Tooltip label={tr('trackList.unsaved')} align="end" scope="dot" />
            <span className="sr-only">{tr('trackList.unsaved')}</span>
          </span>
        )}
        {played && (
          <span
            data-testid="track-played"
            data-mark-label={tr('trackList.played')}
            className="group/dot relative flex shrink-0 items-center text-fg-faint"
          >
            <Headphones className="h-3 w-3" aria-hidden="true" />
            <Tooltip label={tr('trackList.played')} align="end" scope="dot" />
            <span className="sr-only">{tr('trackList.played')}</span>
          </span>
        )}
        {backupAt !== undefined && (
          <span
            data-testid="track-backup"
            data-mark-label={backupLabel}
            data-backup-mark
            className="group/dot relative flex shrink-0 items-center text-fg-faint"
          >
            <Undo2 className="h-3 w-3" aria-hidden="true" />
            <Tooltip label={backupLabel} align="end" scope="dot" />
            <span className="sr-only">{backupLabel}</span>
          </span>
        )}
        {t.autoMatched && (
          <span
            data-testid="track-automatched"
            data-mark-label={autoMatchLabel}
            data-confidence="high"
            className="group/dot relative flex shrink-0 items-center text-fg-dim"
          >
            <Spark />
            <Tooltip label={autoMatchLabel} align="end" scope="dot" />
            <span className="sr-only">{autoMatchLabel}</span>
          </span>
        )}
        {cleaned && (
          <span
            data-testid="track-cleaned"
            data-mark-label={tr('trackList.cleaned')}
            className="group/dot relative flex shrink-0 items-center text-good"
          >
            <CleanSpark />
            <Tooltip label={tr('trackList.cleaned')} align="end" scope="dot" />
            <span className="sr-only">{tr('trackList.cleaned')}</span>
          </span>
        )}
        {duplicate && (
          <span
            data-testid="track-duplicate"
            data-mark-label={duplicateLabel}
            data-rank={duplicate.rank}
            className={`group/dot relative flex shrink-0 items-center ${duplicate.rank === 'best' ? 'text-good' : 'text-fg-faint'}`}
          >
            {duplicate.rank === 'best' ? (
              <CopyCheck className="h-3 w-3" aria-hidden="true" />
            ) : duplicate.rank === 'worse' ? (
              <Copy className="h-3 w-3" aria-hidden="true" />
            ) : (
              <CopyMinus className="h-3 w-3" aria-hidden="true" />
            )}
            <Tooltip label={duplicateLabel} align="end" scope="dot" />
            <span className="sr-only">{duplicateLabel}</span>
          </span>
        )}
        {matched && (
          <span
            data-testid="track-matching"
            data-mark-label={tr('trackList.matchingPartner')}
            className="flex shrink-0 items-center"
          >
            <MatchingIcon size={12} className="text-[var(--color-accent)]" />
            <span className="sr-only">{tr('trackList.matchingPartner')}</span>
          </span>
        )}
        {t.keptInPlace && (
          <span
            data-testid="track-kept-in-place"
            data-mark-label={tr(`trackList.keptInPlace.${t.keptInPlace}`)}
            data-state={t.keptInPlace}
            role="img"
            aria-label={tr(`trackList.keptInPlace.${t.keptInPlace}`)}
            className="group/dot relative flex shrink-0 items-center text-fg-dim"
          >
            <Library className="h-3 w-3" aria-hidden="true" />
            <Tooltip label={tr(`trackList.keptInPlace.${t.keptInPlace}`)} align="end" scope="dot" />
          </span>
        )}
        {replaced && (
          <span
            data-testid="track-replaced"
            data-mark-label={tr(
              'moved' in replaced
                ? 'trackList.cuesMoved'
                : 'lined' in replaced
                  ? 'trackList.cuesLined'
                  : 'trackList.cuesNotMoved',
            )}
            data-state={
              'moved' in replaced
                ? 'moved'
                : 'lined' in replaced
                  ? 'lined'
                  : 'offBy' in replaced
                    ? 'offBy'
                    : 'unmoved'
            }
            role="img"
            aria-label={tr(
              'moved' in replaced
                ? 'trackList.cuesMoved'
                : 'lined' in replaced
                  ? 'trackList.cuesLined'
                  : 'trackList.cuesNotMoved',
            )}
            className="flex shrink-0 items-center"
          >
            {'moved' in replaced || 'lined' in replaced ? (
              <CircleCheck className="h-3 w-3 text-good" aria-hidden="true" />
            ) : (
              <CircleAlert className="h-3 w-3 text-warn" aria-hidden="true" />
            )}
          </span>
        )}
      </span>
      {foldedMarks.length > 0 && (
        <span
          data-testid="track-marks-more"
          aria-hidden="true"
          className="group/dot relative shrink-0 text-label font-semibold leading-4 text-fg-faint"
        >
          {`+${foldedMarks.length}`}
          <Tooltip label={foldedMarks.join(' · ')} align="end" scope="dot" />
        </span>
      )}
    </>
  )
  const shiftMark = tempoShift !== null && (
    <span data-testid="row-tempo-shift" className="text-label text-fg-faint">
      {tr('editor.matchingMixPitch', { pitch: signedShift(tempoShift, i18n.language) })}
    </span>
  )
  const stageSpoken = converting && (
    <span data-testid="track-stage" className="sr-only">
      {tr(`trackList.stage.${stage}`, {
        format: (t.format ?? outputFormat).toUpperCase(),
      })}{' '}
      {tr('trackList.progress', { percent: Math.round(STAGE_PROGRESS[stage] * 100) })}
    </span>
  )
  const bpm = bpmOf(t)
  const duration = shown.duration !== undefined && (
    <span data-testid="track-duration">{formatTime(shown.duration)}</span>
  )
  const reviewSpark = (
    <button
      type="button"
      data-testid="track-match-review"
      data-confidence="review"
      aria-label={tr('commands.acceptReview')}
      tabIndex={-1}
      onClick={() => onAcceptReview(t.id)}
      style={columns ? { gridColumnStart: layout.shown.indexOf('title') + 1 } : undefined}
      className={`group/dot press flex h-6 w-6 items-center justify-center text-warn ${
        columns
          ? 'pointer-events-auto -mr-1.5 justify-self-end'
          : 'absolute left-[anchor(center)] top-[anchor(center)] -translate-x-1/2 -translate-y-1/2 [position-anchor:--review-spark]'
      }`}
    >
      <Spark />
      <Tooltip
        label={matchTooltip(tr('commands.acceptReview'), t.matchConfidence)}
        align="end"
        scope="dot"
      />
    </button>
  )
  const template = columns ? gridTemplate(layout.shown, layout.widths) : ''
  const stars = Number(t.meta.rating) || 0
  const ratingStars = stars > 0 && (
    <span
      role="img"
      aria-label={tr('editor.ratingStars', { count: stars })}
      className="flex text-warn"
    >
      {Array.from({ length: stars }, (_, i) => (
        <Star
          // biome-ignore lint/suspicious/noArrayIndexKey: the stars are identical and never reorder
          key={i}
          className="h-3 w-3"
          fill="currentColor"
          strokeWidth={1.6}
          aria-hidden="true"
        />
      ))}
    </span>
  )
  const addedText =
    addedAt !== undefined &&
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short' }).format(addedAt)
  const year = /^\s*0*\s*$/.test(t.meta.year) ? '' : t.meta.year
  const figureText =
    figure === 'year'
      ? year
      : figure === 'genre' || figure === 'album' || figure === 'trackNumber'
        ? t.meta[figure].trim()
        : ''
  const figureShown = (): React.ReactNode => {
    switch (figure) {
      case 'duration':
        return duration
      case 'bpm':
        return bpm !== null && Math.round(bpm)
      case 'rating':
        return ratingStars
      case 'year':
      case 'genre':
      case 'album':
      case 'trackNumber':
        return (
          figureText && (
            <span dir="auto" className="truncate">
              {figureText}
            </span>
          )
        )
      case 'loudness':
        return t.lufs !== undefined && formatDb(t.lufs, i18n.language)
      case 'dateAdded':
        return addedText
      case 'plays':
        return (
          plays !== undefined && (
            <span role="img" aria-label={tr('trackList.plays', { count: plays })}>
              {formatCount(plays, i18n.language)}×
            </span>
          )
        )
    }
  }
  const shownFigure = figureShown()
  // A duration not read yet is on its way and leaves the slot empty: a dash on every row of a
  // playlist being read would flicker as the probes land. Any other value the track lacks shows
  // the dash, so the slot still says what is missing and still has something to click.
  const figureMissing =
    shownFigure === undefined || shownFigure === null || shownFigure === false || shownFigure === ''
  const figureValue = !figureMissing ? (
    shownFigure
  ) : figure === 'duration' ? undefined : (
    <span className="text-fg-faint group-hover/dot:text-fg">–</span>
  )
  // The number and the cover are drawn before the cells, outside the text the primary row's
  // colours and the cut-name tooltip look into, so they have no cell here.
  const cellOf = (id: PlayerColumnId): React.ReactNode => {
    switch (id) {
      case 'order':
      case 'cover':
        return null
      case 'preview':
        // The player's list is always compact, so its row is 28 px and the cell one 16 px line:
        // the cue marks sit at its top over the wave, which RowWave shrinks to 13 px, instead
        // of in a line of their own.
        return (
          <span
            key={id}
            data-testid="row-col-preview"
            className="relative block h-4 min-w-0 overflow-hidden"
          >
            <RowWave
              request={{ path: t.inputPath, analysisPath: t.sourcePreview?.analysisPath }}
              cues={otherAudio ? NO_CUES : (t.sourcePreview?.cues ?? [])}
              durationSec={shown.duration}
              pending={cuesPending}
              active={seen}
              unanalyzed={unanalyzed}
              proposals={
                autoMark?.kind === 'proposed' ? autoMark.proposals.map((p) => p.ms) : undefined
              }
            />
          </span>
        )
      case 'title':
        return (
          <span key={id} data-testid="row-col-title" className="flex min-w-0 items-center gap-2">
            {/* Sized by the cell, not by the title: the middle cut measures this box, and one
                that hugged its cut shrank and cut again for good. */}
            <span className="relative block min-w-0 flex-1 truncate">{titleText}</span>
            {onB}
            {lineMarks}
            {/* The marks end the title's cell, and the review spark's room ends them, so
                the spark laid over the row lands on the cell's end (see below). They take
                at most half the cell and fold what does not fit into +N, so the title keeps
                its room. Two notes keep theirs even past that half. */}
            <span
              className={`flex min-w-0 items-center gap-2 overflow-x-clip ${twoNotes ? 'max-w-[max(50%,min(100%-1.5rem,6.5rem))]' : 'max-w-[50%]'}`}
            >
              {noteMark}
              {gridMark}
              {marks}
            </span>
            {reviewPending && <span data-testid="track-spark-room" className="w-3 shrink-0" />}
          </span>
        )
      case 'artist':
        return (
          <span key={id} data-testid="row-col-artist" className={ROW_DETAIL}>
            {artistText}
          </span>
        )
      case 'album':
      case 'genre':
      case 'label':
      case 'remixer':
      case 'mixName':
      case 'comment':
        return (
          <span key={id} data-testid={`row-col-${id}`} dir="auto" className={ROW_DETAIL}>
            {TEXT_OF[id](t)}
          </span>
        )
      case 'year':
        return (
          <span key={id} data-testid="row-col-year" className={OPTIONAL_FIGURE}>
            {yearFromDate(year)}
          </span>
        )
      case 'time':
        return (
          <span key={id} data-testid="row-col-time" className={ROW_TRAILING}>
            {duration}
          </span>
        )
      case 'bpm':
        return (
          <span
            key={id}
            data-testid="row-col-bpm"
            className={`flex items-baseline justify-end gap-1 whitespace-nowrap ${ROW_TRAILING}`}
          >
            {bpm !== null && <span>{Math.round(bpm)}</span>}
            {shiftMark}
          </span>
        )
      case 'key':
        return (
          <span key={id} data-testid="row-col-key" className="flex min-w-0 items-center gap-1 pl-1">
            {keyPill}
          </span>
        )
      case 'type':
        return (
          <span key={id} data-testid="row-col-type" className="flex justify-center">
            <TypeMark fit={fit} />
          </span>
        )
      case 'rating':
        return (
          <span
            key={id}
            data-testid="row-col-rating"
            className="flex min-w-0 items-center overflow-hidden"
          >
            {ratingStars}
          </span>
        )
      case 'fileType':
        // The path's extension, not ffprobe's container, which calls an .m4a «mov».
        return (
          <span key={id} data-testid="row-col-fileType" className={ROW_DETAIL}>
            {fileExtension(t.inputPath)}
          </span>
        )
      case 'bitrate':
      case 'sampleRate':
        return <FileFactCell key={id} path={t.inputPath} fact={id} seen={seen} />
      case 'dateAdded':
        return (
          <span key={id} data-testid="row-col-dateAdded" className={OPTIONAL_FIGURE}>
            {addedText}
          </span>
        )
      case 'plays':
        return (
          <span key={id} data-testid="row-col-plays" className={OPTIONAL_FIGURE}>
            {plays !== undefined && formatCount(plays, i18n.language)}
          </span>
        )
      case 'fit':
        return (
          <span key={id} data-testid="row-col-fit" className="flex justify-end">
            <FitMark fit={fit} />
          </span>
        )
    }
  }
  // Every selected row gets the soft fill; only the primary (the one in the editor)
  // wears the accent bar, so a multi-selection still shows which track is being edited.
  return (
    // The slot around the row closes its gap while the row slides off: its grid row tweens
    // 1fr to 0fr, the ToastStack collapse, and fades along, so no 0px grey strip is left
    // behind. content-visibility stays on the row wrapper inside, the node rowRef, the
    // shared observer and the drag all already point at.
    <div
      data-testid="track-row-slot"
      data-removing={removing || undefined}
      className={`grid grid-cols-[minmax(0,1fr)] transition-[grid-template-rows,opacity] duration-200 ease-standard ${
        removing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]'
      }`}
    >
      {/* Drag lives on the row wrapper, not the button: Chromium won't reliably start a native
          drag from a <button> (its press state swallows the dragstart), so the row could
          not be picked up at all. The img-based cover never hit this, hence the divergence. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the drag must live on the row wrapper (Chromium won't start a native drag from a button); the row's interactive semantics are on the inner role="option" button */}
      <div
        ref={rowRef}
        // Presentational: the listbox semantics live on the button below (role="option"),
        // so the drag-hosting wrapper drops out of the accessibility tree.
        role="presentation"
        data-testid={`track-drag-${t.id}`}
        data-reorder-key={rowKey}
        // content-visibility lets the browser skip layout, paint and style for rows
        // scrolled out of the pane, so a 500-track crate doesn't pay that cost for the
        // ~490 rows off screen. The row stays in the DOM — unlike windowing — so keyboard
        // focus, the shared visibility observer and the rowEls measuring all keep working
        // untouched. contain-intrinsic-size feeds the scrollbar a height estimate for the
        // skipped rows; `auto` then remembers each row's real size once it has rendered.
        // Only worth it past DEFER_PAINT_MIN_ROWS: below that, deferring paint moves the
        // first-paint cost of each row into the scroll itself and reads as jank, while
        // painting the whole small list once keeps scrolling on already-rasterized content.
        // min-h-0 lets the slot's grid row actually shrink; overflow-hidden only while
        // collapsing, so it never clips the row the rest of its life.
        // The clip margin lets the separator + reach half its height over the row above;
        // content-visibility would otherwise cut it at this row's edge. Not while the row is
        // swiped aside: the margin opens on every side, and the slid row would show over the
        // list's padding.
        className={`group relative min-h-0 [anchor-scope:--review-spark] ${removing ? 'overflow-hidden' : ''} ${
          deferPaint
            ? `[content-visibility:auto] ${swipe === 0 ? '[overflow-clip-margin:8px]' : ''}`
            : ''
        }`}
        style={
          deferPaint
            ? {
                containIntrinsicSize: `auto ${estimatedRowPx(showWaves, density === 'compact', columns) - rowGapPx(columns)}px`,
              }
            : undefined
        }
        draggable
        // The drag starts on this wrapper whatever was pressed, so the press is what tells a drag
        // of the row from a slip on its arrow.
        onMouseDown={(e) => {
          pressedFold.current = (e.target as Element).closest('[data-side-fold]') !== null
        }}
        onWheel={onSwipeRemove ? onSwipeWheel : undefined}
        onMouseLeave={closeSwipe}
        onDragStart={(e) => {
          // Hand the OS the untouched source file(s) so the row can be dropped onto Spek,
          // any app, or a rekordbox playlist in the tree; let go back on a reorderable list
          // it moves there instead (where it lands decides, see onReorderDrop). An actual drag
          // suppresses the click, so select and drag-out don't fight (same arrangement the
          // cover uses). The cover rides along so the OS drag thumbnail is the track's own
          // art, not a generic app icon.
          e.preventDefault()
          if (pressedFold.current) return
          onDragOut(t, rowKey)
        }}
      >
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: a listbox has no level to nest rows in, and this is the only place a screen reader can hear whether a side is open */}
        <button
          type="button"
          ref={(el) => {
            if (!rowRegistry) return
            if (el) rowRegistry.current.set(rowKey, el)
            else rowRegistry.current.delete(rowKey)
          }}
          data-testid="track-row"
          data-list-row
          data-track-row
          data-outside-filter={outsideFilter || undefined}
          data-file-missing={t.metaFileMissing || undefined}
          data-on-deck={onDeck}
          data-within={within}
          style={{
            ...(within === undefined ? {} : { paddingLeft: SONG_INDENT_PX }),
            ...(columns ? { gridTemplateColumns: template } : {}),
            ...(swipe > 0
              ? {
                  transform: `translateX(-${swipe}px)`,
                  ...(tracking ? { transition: 'none' } : {}),
                }
              : {}),
          }}
          // El ámbito vive en la fila y no en un contenedor de la lista porque solo aquí se
          // maneja esta tecla: capturarla sobre el resto de controles la dejaría muerta en
          // vez de caer a su comando global.
          data-shortcut-scope="track-list"
          role="option"
          aria-selected={selected}
          // Several rows can be selected; this marks the one open in the editor, the fact
          // the solid fill carries for sighted users.
          aria-current={primary || undefined}
          aria-expanded={isSide ? !sideCollapsed : undefined}
          // aria-setsize/aria-posinset are written by TrackList, not here: see its layout effect.
          // Roving tabindex: only the tab-stop row is reachable by Tab; the rest are driven
          // by the global ↑/↓ (and j/k) handler that focuses them as the selection moves.
          tabIndex={tabbable ? 0 : -1}
          onClick={(e) => {
            // The backup mark is part of the row (a button can't hold another), so its click
            // is told apart here: it opens the backup instead of only selecting the track.
            if (onOpenBackup && (e.target as Element).closest('[data-backup-mark]')) {
              onOpenBackup(t)
              return
            }
            if ((e.target as Element).closest('[data-side-fold]')) {
              onFoldSide?.(t.id, !sideCollapsed)
              return
            }
            // The figure of any row is the switch, as in the iPhone's Stocks app: a click on it
            // moves every row to the next figure and leaves the selection alone, the rest of
            // the row still picks the track.
            if ((e.target as Element).closest('[data-row-figure]')) {
              if (e.detail < 2) onCycleFigure()
              return
            }
            onSelect(rowKey, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })
          }}
          onKeyDown={(e) => {
            const chord = eventToChord(e, isMac)
            if (chord && matchChord(bindings, chord, false, 'track-list') === 'track-menu') {
              e.preventDefault()
              // The menu is positioned in pixels because it's normally born from a right
              // click; from the keyboard there are none, so anchor it to the row's own
              // bottom-left corner.
              const r = e.currentTarget.getBoundingClientRect()
              if (!selected) onSelect(rowKey, {})
              onOpenMenu(t, r.left, r.bottom, rowKey)
              return
            }
            // Shift+↑/↓ grows the range from the anchor, the keyboard twin of a Shift-click.
            // Claimed here even at the list's ends, or the global ↑/↓ would run "next"/"prev"
            // and collapse the range the user is building.
            const plainShift = e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
            if (plainShift && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              onExtendKey(rowKey, e.key === 'ArrowDown' ? 1 : -1)
              return
            }
            // The keys of a tree, as in Finder's list. Every other row leaves them to the player,
            // which seeks with them; a side claims both even with nothing to do, or a second press
            // would jump the song playing.
            const bare = !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
            if (bare && isSide && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
              e.preventDefault()
              const fold = e.key === 'ArrowLeft'
              if (fold !== sideCollapsed) onFoldSide?.(t.id, fold)
              return
            }
            if (bare && within !== undefined && e.key === 'ArrowLeft') {
              e.preventDefault()
              onGoToSide(within)
              return
            }
            // Plain Space plays, so a modified Space toggles the focused row in or out of the
            // selection without dropping the rest, like a ⌘-click. ⌘Space is Spotlight on the
            // Mac, so there it is ⇧Space, which Finder already uses to extend; elsewhere Ctrl+Space.
            const toggleChord = isMacOS()
              ? e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
              : e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
            if (e.key === ' ' && toggleChord) {
              e.preventDefault()
              if (!e.repeat) onSelect(rowKey, { meta: true })
              return
            }
            // The browser turns a bare Enter on a button into a modifier-less click, which
            // would collapse a multi-selection to this row, so Return plays it instead.
            // ⌘Enter and ⇧⌘Enter are the global process chords and are left alone.
            // In the player Return tries the row on B and Shift-Return puts it on A, the
            // decks being what is heard there.
            if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey) {
              const load = onLoadB ? (e.shiftKey ? onLoadA : onLoadB) : undefined
              if (load) {
                e.preventDefault()
                if (!e.repeat && loadable) load(t.id)
                return
              }
              if (!e.shiftKey) {
                e.preventDefault()
                if (!e.repeat) onPlayKey(t)
                return
              }
            }
            // Bare key only: ⌘⌫ belongs to the global remove command, and the list is a
            // no-typing surface so plain ⌫/Supr is unambiguous here.
            if (e.key !== 'Backspace' && e.key !== 'Delete') return
            if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
            e.preventDefault()
            onRemoveKey(rowKey)
          }}
          onDoubleClick={(e) => {
            if ((e.target as Element).closest('[data-row-figure], [data-side-fold]')) return
            if (!onLoadB) onActivate(t)
            else if (loadable) onLoadB(t.id)
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            // The menu hands the focus back to its row once it closes, and a right click
            // made while another menu was open must give it this row, not that one's.
            e.currentTarget.focus({ preventScroll: true })
            // Make the right-clicked row the editor's track unless it's already part of
            // the current selection, so the menu's single-track actions are unambiguous.
            if (!selected) onSelect(rowKey, {})
            onOpenMenu(t, e.clientX, e.clientY, rowKey)
          }}
          onMouseEnter={() => onPrefetch(t.id)}
          onFocus={() => onPrefetch(t.id)}
          // No colour transition, selected or not: ↑/↓ and j/k run through this list
          // constantly, and a fill easing in lags the cursor while one easing out on the row
          // just left trails behind a held key. Only the swipe position eases, and only the
          // settle to Remove or back to 0: while a swipe's wheel events arrive the row follows
          // the fingers with no easing (inline transition: none).
          data-waves={showWaves ? 'true' : 'false'}
          className={`${listRowClass(primary, selected, !showWaves, columns, onDeck)}${(outsideFilter || t.metaFileMissing) && !selected ? ' opacity-50' : ''}`}
        >
          {/* Severity stripe at the left edge: ambient, scannable — a page of rows shows which
              ones want attention before you read a single glyph. Hidden on the primary row,
              whose solid-accent fill already owns that edge. */}
          {!primary && !isSide && quality !== 'unanalyzed' && stripeClass[qualityTone[quality]] && (
            <span
              aria-hidden="true"
              data-testid="track-quality-stripe"
              data-tone={qualityTone[quality]}
              className={`absolute top-1/2 left-0 h-6 w-[3px] -translate-y-1/2 rounded-r-full ${stripeClass[qualityTone[quality]]}`}
            />
          )}
          {columns && (
            <span
              data-testid="list-position"
              className="flex justify-end whitespace-nowrap text-label tabular-nums text-fg-faint"
            >
              {/* Not shrunk and not clipped: past four digits it overflows to the left, into the
                  row's padding, and keeps its last digit. */}
              {onDeck ? (
                <span
                  aria-hidden="true"
                  className={`shrink-0 font-semibold ${onDeck === 'a' ? 'text-[var(--color-accent)]' : 'text-[var(--color-warn-label)]'}`}
                >
                  {onDeck.toUpperCase()}
                </span>
              ) : (
                position !== undefined && <span className="shrink-0">{position}</span>
              )}
            </span>
          )}
          {statusSlot}
          {columns ? (
            // One data-fit box with no box of its own, so the cells stay items of the row's
            // grid while the primary row's colours and the cut-name tooltip still find the text.
            <span ref={textRef} data-fit className="contents">
              {layout.shown.map(cellOf)}
              {stageSpoken}
            </span>
          ) : (
            <>
              {/* The row tooltip (frozen listLabel — not the editable meta.title — so it matches
                  what the row shows) only appears when the title or artist is cut, as in Finder,
                  where the name is repeated just when it cannot be read whole. It is scoped to the
                  text itself, not this flex-1 layout slot: anchored to the slot, it fired across
                  the whole empty tail to the right of a short title. The title and the artist each
                  carry their own copy, each width-fit to its words, so hovering the gap beside the
                  text, or the wave under it, raises nothing. */}
              <span
                ref={textRef}
                data-fit
                className={`relative ml-0.5 flex min-w-0 flex-1 flex-col justify-between ${rowTextHeight(showWaves)}`}
              >
                <span className={`flex flex-col gap-px ${twoNotes ? '@container' : ''}`}>
                  {/* The duration rides the title line, the way Mail puts the time beside the
                      sender: on the artist line it was one of six fixed columns that left the
                      artist a few letters. */}
                  <span data-testid="track-title-line" className="flex h-[18px] items-center gap-2">
                    {isSide && (
                      // A span, since a button cannot hold another. Beside the name, and its
                      // 24 px target reaches past its box so the line keeps its height.
                      <span
                        data-testid="side-fold"
                        data-side-fold
                        aria-hidden="true"
                        className={`relative -mr-1 flex h-4 w-4 shrink-0 items-center justify-center text-fg-dim before:absolute before:-inset-1 hover:text-fg ${
                          onFoldSide ? '' : 'opacity-40'
                        }`}
                      >
                        <ChevronRight
                          className={`h-3.5 w-3.5 transition-transform duration-120 ease-standard ${sideCollapsed ? '' : 'rotate-90'}`}
                        />
                      </span>
                    )}
                    <span className="relative block min-w-0 flex-1 truncate">{titleText}</span>
                    {within !== undefined && (
                      <span
                        data-testid="side-own-slot"
                        className="flex h-4 w-2 shrink-0 items-center"
                      >
                        {ownDial && (
                          <span
                            data-testid="side-own"
                            role="img"
                            aria-label={tr('trackList.sideOwn')}
                            // A ring, since a full dot is what unsaved changes carry.
                            className={`group/dot relative h-2 w-2 rounded-full ring-[1.5px] ring-inset ${
                              primary
                                ? 'ring-[var(--color-on-row-selected)]'
                                : 'ring-[var(--color-accent)]'
                            }`}
                          >
                            <Tooltip label={tr('trackList.sideOwn')} align="end" scope="dot" />
                          </span>
                        )}
                      </span>
                    )}
                    <span
                      data-testid="track-duration-slot"
                      className={`flex justify-end ${FIGURE_WIDTH[figure]} ${ROW_TRAILING}`}
                    >
                      {figureValue !== undefined && (
                        // The padding is there at rest too, and the negative margin hands its
                        // width back, so the fill that comes with the hover grows around the text
                        // without moving it or the title. line-strong is a tint of the ink, not
                        // panel-2: on dark panel-2 is the very fill of a hovered row and close to
                        // the selected rows' blue, where it would not show.
                        <span
                          data-testid="track-figure"
                          data-row-figure
                          className="group/dot press relative -mx-1 flex min-w-0 justify-end rounded px-1 hover:bg-[var(--color-line-strong)] hover:text-fg"
                        >
                          {figureValue}
                          <Tooltip
                            label={
                              // A full date is the longest that always fits the slot.
                              ((figure === 'genre' ||
                                figure === 'album' ||
                                figureText.length > '2004-03-12'.length) &&
                                figureText) ||
                              tr(figure === 'genre' ? 'fields.genre' : `sidebar.sort.${figure}`)
                            }
                            align="end"
                            scope="dot"
                          />
                        </span>
                      )}
                    </span>
                  </span>
                  {/* With a filter's note the line's gaps close by 2 px and the artist keeps
                      5ch, so a «−15 ms» row with the widest chips stays whole inside the row. A
                      song of a side has 24 px less, and its mark was cut in half. */}
                  <span
                    data-testid="track-detail-line"
                    className={`flex h-4 items-center ${note ? 'gap-1.5' : 'gap-2'}`}
                  >
                    {/* The marks give way first (see their shrink), then the artist, whose name
                        the row's tooltip says whole. The key never does, and the format only
                        beside two notes. */}
                    <span
                      data-testid="track-detail-yielding"
                      className={`flex h-4 min-w-0 flex-1 items-center overflow-x-clip ${note ? 'gap-1.5' : 'gap-2'}`}
                    >
                      <span
                        className={ROW_DETAIL.replace(
                          'flex-1',
                          `grow ${note || within !== undefined ? 'basis-[5ch]' : 'basis-12'}`,
                        )}
                      >
                        {artistText}
                      </span>
                      {lineMarks}
                      {noteMark}
                      {gridMark}
                      {marks}
                    </span>
                    {reviewPending && (
                      <span
                        data-testid="track-spark-room"
                        className="h-3 w-3 shrink-0 [anchor-name:--review-spark]"
                      />
                    )}
                    {!isSide && (
                      <span
                        data-testid="track-key-slot"
                        className="grid shrink-0 justify-items-end"
                      >
                        {widestKeys(keyNotation).map((wide) => (
                          <span
                            key={wide}
                            data-testid="track-key-sizer"
                            aria-hidden="true"
                            className={`invisible col-start-1 row-start-1 rounded px-[5px] ${PILL_TEXT}`}
                          >
                            {wide}
                          </span>
                        ))}
                        {keyPill}
                      </span>
                    )}
                    {formatSlot}
                  </span>
                </span>
                {showWaves ? (
                  <span
                    data-testid="track-wave-line"
                    className={`relative block ${ROW_WAVE_HEIGHT}`}
                  >
                    {shown.waiting ? (
                      <span
                        data-testid="track-loading"
                        className="skeleton-sweep-row mt-2 block h-2.5 w-28 rounded bg-[var(--color-panel-2)]"
                      />
                    ) : converting ? (
                      <span
                        data-testid="track-stage"
                        className="group/dot relative block h-full"
                        {...waveHandoff}
                      >
                        <RowWave
                          request={{
                            path: t.inputPath,
                            analysisPath: t.sourcePreview?.analysisPath,
                          }}
                          cues={otherAudio ? NO_CUES : (t.sourcePreview?.cues ?? [])}
                          durationSec={shown.duration}
                          pending={cuesPending}
                          active={seen}
                          unanalyzed={unanalyzed}
                          progress={STAGE_PROGRESS[stage]}
                        />
                        <Tooltip label={stageLabel} align="start" scope="dot" />
                        {/* Text, not role="progressbar": an option's children are presentational,
                            so a nested role would be flattened away and the amount never spoken. */}
                        <span data-testid="track-stage-spoken" className="sr-only">
                          {stageLabel}{' '}
                          {tr('trackList.progress', {
                            percent: Math.round(STAGE_PROGRESS[stage] * 100),
                          })}
                        </span>
                      </span>
                    ) : (
                      <span
                        data-testid="track-wave-content"
                        className="flex h-full items-center gap-1.5"
                        {...waveHandoff}
                      >
                        <span
                          data-testid="track-wave-box"
                          className="relative block h-full min-w-0 flex-1"
                        >
                          <RowWave
                            request={{
                              path: t.inputPath,
                              analysisPath: t.sourcePreview?.analysisPath,
                            }}
                            cues={otherAudio ? NO_CUES : (t.sourcePreview?.cues ?? [])}
                            durationSec={shown.duration}
                            pending={cuesPending}
                            active={seen}
                            unanalyzed={unanalyzed}
                            proposals={
                              autoMark?.kind === 'proposed'
                                ? autoMark.proposals.map((p) => p.ms)
                                : undefined
                            }
                          />
                          {cuesUnsaved && (
                            <span
                              data-testid="track-cues-unsaved"
                              className={`absolute top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--color-warn)] ${
                                // Clear of the dashed ring RowWave puts at the end of an unanalysed
                                // track's cues, so the dot does not read as part of it.
                                unanalyzed && (t.sourcePreview?.cues.length ?? 0) > 0
                                  ? 'right-5'
                                  : 'right-0'
                              }`}
                            >
                              <span className="sr-only">{tr('trackList.cuesUnsaved')}</span>
                            </span>
                          )}
                          {/* Over the wave's end, never beside it: proposals land after a sweep
                              and a chip beside the wave shrank it and slid every cue sideways. */}
                          {autoMark?.kind === 'proposed' ? (
                            <span
                              data-testid="track-auto-mark"
                              className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border border-dashed border-[var(--color-accent)] px-1.5 text-label font-semibold leading-4 text-[var(--color-accent)] ${selected ? 'bg-[var(--color-row-selected)]' : 'bg-[var(--color-panel)]'} ${
                                cuesUnsaved ? 'right-3' : 'right-0'
                              }`}
                            >
                              {tr('trackList.autoMark.proposed', {
                                count: autoMark.proposals.length,
                              })}
                            </span>
                          ) : (
                            autoMark && (
                              <span data-testid="track-auto-mark-status" className="sr-only">
                                {tr(`trackList.autoMark.${autoMark.kind}`)}
                              </span>
                            )
                          )}
                        </span>
                      </span>
                    )}
                  </span>
                ) : (
                  stageSpoken
                )}
              </span>
              {withinName !== undefined && (
                <span className="sr-only">{tr('trackList.withinSide', { side: withinName })}</span>
              )}
            </>
          )}
        </button>
        {/* A review-tier suggestion the user hasn't acted on yet: amber, distinct from the
            applied accent sparkle, and gone the moment the track is actually matched. A
            sibling of the row button, not a child, since a button inside the option button
            is invalid and folds the action into the row's name. It is anchored to the empty
            slot the artist line keeps for it, so it follows that slot whatever the line shows
            to its right, and each row scopes the anchor to itself. The button is a 24px target
            (WCAG 2.5.8) centred on the 12px slot. Hidden while the file is read or converted. */}
        {!t.loadingMeta &&
          !converting &&
          reviewPending &&
          swipe === 0 &&
          (columns ? (
            // Laid over the row in the row's own grid, on the end of the title's cell where
            // the marks keep its room, however wide the window makes that cell.
            <div
              className={`pointer-events-none absolute inset-0 ${COLUMN_ROW}`}
              style={{ gridTemplateColumns: template }}
            >
              {reviewSpark}
            </div>
          ) : (
            reviewSpark
          ))}
        {/* A ▶ overlay over the cover makes play discoverable — double-click and Space are
            the only other ways in, and neither shows itself. A sibling of the row button
            (not a child) so it stays a valid nested-button-free control, like Remove.
            Not a Tab stop and hidden from screen readers: it is invisible until hovered, and
            the row itself already answers Space. Gone while the row is swiped aside, since
            the cover moved. */}
        {swipe === 0 && (
          <button
            type="button"
            aria-label={tr('player.play')}
            data-testid="track-play"
            aria-hidden="true"
            tabIndex={-1}
            onClick={() => onActivate(t)}
            // No backdrop-blur here: with one of these per row, Chromium promotes every
            // overlay to a render surface even at opacity-0, and dozens of backdrop-filter
            // layers inside the scroller are a known compositor jank source. A slightly
            // denser plain fill keeps the glyph readable over any cover.
            style={within === undefined ? undefined : { left: SONG_INDENT_PX }}
            className={`absolute top-1/2 ${columns ? 'left-[3.125rem]' : 'left-2.5'} flex ${showWaves ? 'h-16 w-16 compact:h-12 compact:w-12' : columns ? COVER_SIZE.row : 'h-10 w-10 compact:h-8 compact:w-8'} -translate-y-1/2 items-center justify-center rounded-md bg-scrim/65 text-on-scrim opacity-0 transition-[opacity,scale] motion-safe:active:scale-[0.97] pointer-events-none hover:bg-scrim/75 group-hover:pointer-events-auto group-hover:opacity-100`}
          >
            <Play
              className={`${columns ? 'h-3.5 w-3.5' : 'h-5 w-5'} fill-current`}
              aria-hidden="true"
            />
          </button>
        )}
        {/* What the swipe uncovers, in the strip the row slid out of. Grey, not Mail's red:
            outside the Music tab it takes the track off the list and leaves the file alone,
            and in it the Delete still asks first. Not a Tab stop, like play: ⌫/Supr on the
            row is the keyboard's way to the same thing. */}
        {swipe > 0 && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => {
              moveSwipe(swipeBounds().removeAt)
              startRemove()
            }}
            style={{
              width: Math.max(swipe - SWIPE_GAP_PX, 0),
              ...(tracking ? { transition: 'none' } : {}),
            }}
            className="absolute inset-y-1 right-0 flex flex-col items-center justify-center gap-0.5 overflow-hidden rounded-lg bg-[var(--color-swipe-action)] transition-[width,scale] duration-200 ease-standard motion-safe:active:scale-[0.97] text-label font-semibold whitespace-nowrap text-[var(--color-on-swipe-action)]"
          >
            <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {tr(musicTab ? 'trackList.context.delete' : 'trackList.remove')}
          </button>
        )}
        {insertion && <InsertionLine edge={insertion} />}
        {onInsertAbove && swipe === 0 && (
          // Laid over the row's top edge rather than between rows, so offering it never moves
          // a row. The band stays inside the row's box; only the + reaches past it, into the
          // clip margin the row wrapper leaves for it.
          // The band covers the top of the row, so a click, double click or right click on it is
          // handed to the row: the edge of every row keeps selecting, playing and opening its menu.
          // biome-ignore lint/a11y/noStaticElementInteractions: it only forwards pointer clicks to the row's own option button, which carries the semantics and the keyboard path
          // biome-ignore lint/a11y/useKeyWithClickEvents: same, the row's option button handles the keys
          <div
            className="group/gap absolute inset-x-2 top-0 z-10 flex h-1.5 justify-center"
            onClick={forwardToRow}
            onDoubleClick={forwardToRow}
            onContextMenu={forwardToRow}
          >
            <span className="pointer-events-none absolute inset-x-2 top-0 border-t border-dashed border-[var(--color-accent)] opacity-0 transition-opacity group-hover/gap:opacity-100" />
            <button
              type="button"
              data-testid={`separator-insert-${rowKey}`}
              data-clicks="gap-hover"
              // A listbox holds options only, so this stays out of the Tab order; the row menu
              // inserts a separator from the keyboard.
              tabIndex={-1}
              aria-label={tr('sources.reorder.insertSeparator')}
              onClick={(e) => {
                e.stopPropagation()
                onInsertAbove(rowKey)
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              // The row around it is draggable; a press that slips a pixel must still insert.
              onDragStart={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              // Only the half of the + that lies on this row takes the click: the button is that
              // half, and the circle is drawn from it up over the row above, where a click stays
              // that row's. It takes a click only once the band is hovered and the + shows.
              className="press group/plus relative h-2 w-4 origin-top opacity-0 transition-opacity data-[clicks=gap-hover]:pointer-events-none group-hover/gap:data-[clicks=gap-hover]:pointer-events-auto group-hover/gap:opacity-100 focus-visible:opacity-100 focus-visible:[box-shadow:none]"
            >
              {/* Centred on the line it inserts at. A whole 8 px up: half a pixel closer to
                  the line's centre would blur it on a 1x screen. The focus ring goes round
                  the circle, not round the half of it the button is. */}
              <span className="pointer-events-none group-focus-visible/plus:[box-shadow:var(--ring)] absolute bottom-0 left-0 flex size-4 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-ink)]">
                <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
              </span>
              <Tooltip label={tr('sources.reorder.insertSeparator')} />
            </button>
          </div>
        )}
      </div>
    </div>
  )
})

// Memoized so App re-renders (a toast, a progress tick, a modal open) that don't
// touch the visible tracks skip re-mapping and re-diffing every row — the rows
// themselves are already memoized (see TrackRow above), but without this the list
// still re-ran its full render body on every App render. Relies on every function
// prop below being stable (App/useTrackLibrary/useAutoMatch use useStableCallback
// or a dependency-correct useCallback for all of them).
export const TrackList = memo(function TrackList({
  tracks,
  selectedId,
  selectedIds,
  outputFormat,
  showWaves: wavesWanted = true,
  columns = false,
  playerColumns = DEFAULT_PLAYER_COLUMNS,
  addedOf,
  playsOf,
  bindings,
  onSelect,
  onActivate,
  onPlayKey,
  onRemove,
  removesRows = false,
  onSwipeRemove,
  musicTab = false,
  fitsKey,
  onAcceptReview,
  onPrefetch,
  renderMenu,
  scrollRootRef,
  stickyHeaderRef,
  onVisible,
  rowRegistry,
  revealRowRef,
  backupAtByPath,
  pendingCuePaths,
  matchingIds,
  replacedShifts,
  gridReviews,
  unsavedCueIds,
  playedPaths,
  autoMarkById,
  onOpenBackup,
  duplicateRankById,
  outsideFilter,
  noteOf,
  otherAudioOf,
  reviewProgram,
  separatorBefore,
  trailingSeparators,
  positions,
  reorder,
  onReorderBlocked,
  onLoadA,
  onLoadB,
  onDeckA,
  onDeckB,
  offDeck,
  reference,
  fitOf,
  sortBy = 'import',
  sortDir = 'asc',
  sortPicks = 0,
  sideInfo,
  onFoldSide,
}: Props): React.JSX.Element {
  const [menu, setMenu] = useState<MenuState | null>(null)
  // Vicent: «si re-ordenamos, coge el valor del orden». A figure picked by clicking holds only
  // until the order changes, which brings back the value the new order sorts on. Picking the
  // order already in use counts too: it is how a DJ lost in the clicks gets that value back.
  const order = `${sortBy}|${sortDir}|${sortPicks}`
  const [picked, setPicked] = useState<{ order: string; figure: RowFigure } | null>(null)
  if (picked !== null && picked.order !== order) setPicked(null)
  const addedDates = (addedOf?.size ?? 0) > 0
  const hasPlays = (playsOf?.size ?? 0) > 0
  const figure = rowFigureOf(picked?.order === order ? picked.figure : undefined, sortBy, {
    addedDates,
    plays: hasPlays,
  })
  const cycleFigure = useCallback(
    () => setPicked({ order, figure: nextFigure(figure, { addedDates, plays: hasPlays }) }),
    [order, figure, addedDates, hasPlays],
  )
  const [refocusId, setRefocusId] = useState<string | null>(null)
  useEffect(() => {
    if (refocusId === null) return
    rowRegistry?.current?.get(refocusId)?.focus()
    setRefocusId(null)
  }, [refocusId, rowRegistry])
  // The keyboard ✕ (plain ⌫/Supr on a focused row). Removal deselects, which would
  // strand the keyboard on a dead row: hop selection — and focus, via the registry —
  // to the first row OUTSIDE the doomed set (onRemove is selection-aware in App), so
  // ⌫ ⌫ ⌫ walks down the list like Finder's delete does.
  // Where the removal goes by track (Matching, where a track closes one block and opens the
  // next), every row of a selected track is shown selected: what is highlighted is what ⌫ and
  // the menu take. The row picked keeps the Tab stop and the editor's mark.
  const selectedTracks = useMemo(() => new Set([...selectedIds].map(trackIdOfKey)), [selectedIds])
  // There a toggle (⌘-click, ⇧Space) on any row of a selected track is a toggle of the track:
  // it goes by the rows of it the selection holds, so the track leaves the selection. Asked
  // by the key of the row alone, the other row would be added and nothing change on screen.
  const select = useStableCallback((key: string, mods: ClickMods): void => {
    const id = trackIdOfKey(key)
    const held =
      !removesRows && mods.meta && !mods.shift
        ? [...selectedIds].filter((k) => trackIdOfKey(k) === id)
        : []
    if (held.length === 0) onSelect(key, mods)
    else for (const k of held) onSelect(k, mods)
  })
  const removeViaKeyboard = useStableCallback((key: string): void => {
    // Where the removal goes by track, every row of a selected track leaves with it, so none
    // of them is a row to land on. Neither are the songs of a side, which leave with it.
    const id = trackIdOfKey(key)
    const doomedTracks = selectedTracks.has(id) ? selectedTracks : new Set([id])
    const doomed = removesRows
      ? selectedIds.has(key)
        ? selectedIds
        : new Set([key])
      : new Set(
          keys.filter((k) => {
            const within = sideInfo?.get(trackIdOfKey(k))?.within
            return (
              doomedTracks.has(trackIdOfKey(k)) ||
              (within !== undefined && doomedTracks.has(within))
            )
          }),
        )
    const i = keys.indexOf(key)
    const neighbor = rowAfterRemoval(keys, doomed, i, i)
    onRemove(key, () => {
      if (neighbor === null) return
      onSelect(neighbor, {})
      setRefocusId(neighbor)
    })
  })
  // The moving end of a keyboard range is the focused row, not the anchor: the anchor stays
  // the editor's track (as with a Shift-click), and the focus hops to the new end so the
  // next Shift+↑/↓ keeps growing or shrinking the same range.
  const extendViaKeyboard = useStableCallback((key: string, delta: 1 | -1): void => {
    const to = keys[keys.indexOf(key) + delta]
    if (to === undefined) return
    onSelect(to, { shift: true })
    rowRegistry?.current?.get(to)?.focus()
  })
  const foldSide = useStableCallback((recordingId: string, collapsed: boolean): void => {
    // A song picked inside a side that folds would stay picked out of sight.
    const hidesPicked = [...selectedTracks].some((id) => sideInfo?.get(id)?.within === recordingId)
    if (collapsed && hidesPicked) onSelect(recordingId, {})
    onFoldSide?.(recordingId, collapsed)
  })
  const goToSide = useStableCallback((recordingId: string): void => {
    onSelect(recordingId, {})
    const rows = rowRegistry?.current
    const row = rows?.get(recordingId)
    if (row) {
      row.focus()
      // The browser counts a row under the stuck header as in view and leaves it there.
      const pane = scrollRootRef?.current
      const header = stickyHeaderRef?.current
      if (!pane || !header) return
      const clear = pane.getBoundingClientRect().top + header.offsetHeight
      const hidden = clear - row.getBoundingClientRect().top
      if (hidden > 0) pane.scrollTop -= hidden
    } else if (rows) {
      // A long list has not mounted a side that is scrolled well above its song.
      virtualizer.scrollToIndex(keys.indexOf(recordingId), { align: 'center' })
      focusWhenMounted(rows, recordingId)
    }
  })
  // The name of each side, for its songs to say; with no sides the list is not walked.
  const sideNames = useMemo(() => {
    const names = new Map<string, string>()
    if (!sideInfo?.size) return names
    for (const t of tracks) if (sideInfo.get(t.id)?.side) names.set(t.id, rowDisplay(t).title)
    return names
  }, [tracks, sideInfo])
  // Stable so the memoized rows don't all re-render when the menu opens/closes.
  const openMenu = useStableCallback((track: TrackItem, x: number, y: number, rowKey: string) =>
    setMenu({ track, rowKey, x, y, chosenId: selectedId }),
  )
  const closeMenu = useCallback(() => setMenu(null), [])
  const { t: tr } = useTranslation()
  // Where a reorder drop would land: before this key, null for the end, undefined while no
  // reorder drag is over the list.
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined)
  const keys = useMemo(() => rowKeys(tracks), [tracks])
  const orderKeys = useMemo(
    () => orderKeysOf(keys, separatorBefore, trailingSeparators),
    [keys, separatorBefore, trailingSeparators],
  )
  const edgeScroll = useRef<{ step: number; frame: number | null }>({ step: 0, frame: null })
  const stopEdgeScroll = (): void => {
    if (edgeScroll.current.frame !== null) cancelAnimationFrame(edgeScroll.current.frame)
    edgeScroll.current = { step: 0, frame: null }
  }
  const followEdge = (pointerY: number): void => {
    const root = scrollRootRef?.current
    if (!root) return
    const box = root.getBoundingClientRect()
    const listTop = listRef.current?.getBoundingClientRect().top ?? box.top
    const header = Math.max(0, listTop - box.top + root.scrollTop)
    const playerRoom = Number.parseFloat(getComputedStyle(root).paddingBottom) || 0
    edgeScroll.current.step = edgeScrollStep(pointerY, box.top + header, box.bottom - playerRoom)
    if (edgeScroll.current.step === 0) {
      stopEdgeScroll()
      return
    }
    if (edgeScroll.current.frame !== null) return
    const tick = (): void => {
      root.scrollTop += edgeScroll.current.step
      edgeScroll.current.frame = requestAnimationFrame(tick)
    }
    edgeScroll.current.frame = requestAnimationFrame(tick)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, to stop a scroll still going when the list goes away.
  useEffect(() => stopEdgeScroll, [])
  const endReorder = (): void => {
    stopEdgeScroll()
    setDropBefore(undefined)
  }
  // The rows a drag-out recorded are forgotten when that drag ends, and at the next press
  // in the window in case the OS drag ended without telling this window. An OS drag ending in
  // Finder tells it nothing either, and a later Finder drag starts with no press here: while
  // the OS drags the window gets drag events, not mouse moves, so the pointer moving over it
  // with no button held means that drag is over.
  useEffect(() => {
    const released = (e: MouseEvent): void => {
      if (e.buttons === 0) clearDraggedRows()
    }
    window.addEventListener('dragend', clearDraggedRows, true)
    window.addEventListener('pointerdown', clearDraggedRows, true)
    window.addEventListener('mousemove', released, true)
    return () => {
      window.removeEventListener('dragend', clearDraggedRows, true)
      window.removeEventListener('pointerdown', clearDraggedRows, true)
      window.removeEventListener('mousemove', released, true)
    }
  }, [])
  // A row's drag is the OS drag-out, so over the list it is known by the recorded rows (a
  // dragover cannot read its files yet); a separator's carries REORDER_TYPE.
  const onReorderOver = (e: React.DragEvent): void => {
    if (!reorder || (!isReorderDrag(e) && draggedRows() === null) || draggedDeckTrack() !== null)
      return
    e.preventDefault()
    followEdge(e.clientY)
    const el = (e.target as Element).closest<HTMLElement>('[data-reorder-key]')
    const key = el?.dataset.reorderKey
    if (!el || !key) return
    const box = el.getBoundingClientRect()
    setDropBefore(
      e.clientY < box.top + box.height / 2 ? key : (orderKeys[orderKeys.indexOf(key) + 1] ?? null),
    )
  }
  const onReorderDrop = (e: React.DragEvent): void => {
    if (draggedDeckTrack() !== null) return
    if (!reorder) {
      if (onReorderBlocked && ownRowsDropped(e, (id) => tracks.find((t) => t.id === id)?.inputPath))
        onReorderBlocked()
      return
    }
    const separator = isReorderDrag(e) ? e.dataTransfer.getData(REORDER_TYPE) : null
    // Only the dragged rows coming back count: Finder files let go here after a drag-out
    // that ended elsewhere are an import, left to the window.
    const rows = separator
      ? null
      : ownRowsDropped(e, (id) => tracks.find((t) => t.id === id)?.inputPath)
    const target = dropBefore
    endReorder()
    if (!separator && !rows) return
    e.preventDefault()
    // The window's own drop imports files; a reorder is not an import.
    e.stopPropagation()
    clearDraggedRows()
    const moved = separator ? [separator] : orderKeys.filter((k) => rows?.includes(k))
    if (target === undefined) return
    // The same rule main writes and the optimistic re-read draws (lib/playlistEdits).
    const next = moveBefore(orderKeys, (k) => k, new Set(moved), target)
    if (next && next.join('\n') !== orderKeys.join('\n')) reorder.onMove(moved, target)
  }
  const lastKey = trailingSeparators?.at(-1) ?? keys.at(-1)
  const insertionAt = (key: string): 'top' | 'bottom' | undefined =>
    dropBefore === key ? 'top' : dropBefore === null && key === lastKey ? 'bottom' : undefined
  const separatorLine = (key: string): React.JSX.Element => {
    const insertion = insertionAt(key)
    return (
      <div
        key={key}
        data-testid={`track-separator-${key}`}
        data-reorder-key={key}
        aria-hidden="true"
        draggable={!!reorder}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData(REORDER_TYPE, key)
        }}
        className="group relative mx-4 flex h-[22px] items-center justify-center text-label text-fg-faint"
      >
        <span
          data-testid={`separator-line-${key}`}
          className="absolute inset-x-0 top-1/2 border-t border-dashed border-line-strong"
        />
        {reorder && (
          <button
            type="button"
            data-testid={`separator-remove-${key}`}
            // A listbox holds options only, so the line stays out of the accessibility tree
            // and this ✕ out of the Tab order; the row menu removes it from the keyboard.
            tabIndex={-1}
            aria-label={tr('sources.reorder.removeSeparator')}
            onClick={() => reorder.onRemoveSeparator(key)}
            className="press relative rounded bg-[var(--color-ink)] px-1 opacity-0 group-hover:opacity-100 hover:text-fg focus-visible:opacity-100"
          >
            <X size={11} aria-hidden="true" />
            <Tooltip label={tr('sources.reorder.removeSeparator')} />
          </button>
        )}
        {insertion && <InsertionLine edge={insertion} inset="-inset-x-2" />}
      </div>
    )
  }
  // Reads the live selection at drag time through a ref, so the handler stays stable and
  // the memoized rows don't all re-render whenever the selection changes.
  const dragState = useRef({ tracks, keys, selectedIds, selectedTracks, removesRows })
  dragState.current = { tracks, keys, selectedIds, selectedTracks, removesRows }
  const startDragOut = useCallback((track: TrackItem, rowKey: string): void => {
    const { tracks, keys, selectedIds, selectedTracks, removesRows } = dragState.current
    // Dragging a row that's part of the selection drags the whole selection (Finder's
    // convention); dragging an unselected row drags just that one. List order is kept.
    // A row is part of it where it is shown selected: every row of a selected track where
    // the removal goes by track.
    const inSelection = removesRows ? selectedIds.has(rowKey) : selectedTracks.has(track.id)
    const dragged = inSelection
      ? tracks.flatMap((t, i) =>
          selectedIds.has(keys[i]) ? [{ key: keys[i], path: t.inputPath }] : [],
        )
      : [{ key: rowKey, path: track.inputPath }]
    // Two copies of a track are one file, handed over once.
    const paths = [...new Set(dragged.map((row) => row.path))]
    // The OS drag thumbnail is the file's own art, matching the row — never the cover
    // the user dropped into the editor form, which lives on the live coverUrl. Sent first:
    // the drag must start on the gesture, before main resolves anything for the record.
    window.api.startTrackDrag(paths, track.embeddedCover)
    // The tree's drop reads these (lib/reorderDrag): the OS drag above carries files for
    // other apps, and is not relied on to bring them back into this window.
    setDraggedRows(
      dragged.map((row) => row.key),
      paths,
      track.id,
    )
  }, [])
  // One IntersectionObserver for the whole list instead of one per row — 500 rows
  // used to mean 500 observer instances doing identical work against the same root.
  // Created lazily on the first row registration so the scroll pane's ref is bound;
  // rootMargin warms rows a little before they're scrolled fully into view.
  const rowVisibility = useRef(new Map<Element, (visible: boolean) => void>())
  const rowObserver = useRef<IntersectionObserver | null>(null)
  const observeRow = useCallback(
    (el: Element, report: (visible: boolean) => void): (() => void) => {
      if (typeof IntersectionObserver === 'undefined') return () => {}
      if (!rowObserver.current) {
        rowObserver.current = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              rowVisibility.current.get(entry.target)?.(entry.isIntersecting)
            }
          },
          { root: scrollRootRef?.current ?? null, rootMargin: '300px 0px' },
        )
      }
      rowVisibility.current.set(el, report)
      rowObserver.current.observe(el)
      return () => {
        // A row that leaves the list (filtered, searched or removed) never scrolls out of
        // view, so the observer never says so: report it gone before letting it go.
        report(false)
        rowVisibility.current.delete(el)
        rowObserver.current?.unobserve(el)
      }
    },
    [scrollRootRef],
  )
  useEffect(() => () => rowObserver.current?.disconnect(), [])
  // A swipe removes its row mid-gesture, and the row below slides up under the pointer while
  // the trackpad is still sending that swipe's momentum. The list swallows that tail until the
  // wheel goes quiet, so it can't swipe the next row away too. The row starts that the moment it
  // decides to go (onSwipeRemoveStart) and hands the track over once its exit is over.
  const swipeTailRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const swallowingSwipeTail = useRef(false)
  const waitOutSwipeTail = (): void => {
    swallowingSwipeTail.current = true
    clearTimeout(swipeTailRef.current)
    swipeTailRef.current = setTimeout(() => {
      swallowingSwipeTail.current = false
    }, SWIPE_SETTLE_MS)
  }
  useEffect(() => () => clearTimeout(swipeTailRef.current), [])
  const startSwipeRemove = useStableCallback((): void => waitOutSwipeTail())
  const removeBySwipe = useStableCallback((id: string): void => {
    waitOutSwipeTail()
    onSwipeRemove?.(id)
  })
  // The rows are real DOM (content-visibility, not windowing), but a screen reader still
  // benefits from an explicit "row 12 of 500" as filters shrink the set. Written straight
  // onto the options rather than passed as props: the size changes with every import batch,
  // and as a prop it re-rendered every memoized row on each one.
  const listRef = useRef<HTMLDivElement>(null)
  const windowRef = useRef<HTMLDivElement>(null)
  const virtual = !!scrollRootRef && tracks.length >= VIRTUALIZE_MIN_ROWS
  // A row in columns has no line for a wave, so the marks that ride the wave go on its one line.
  const showWaves = wavesWanted && !columns
  const settingsDensity = useAppSettings().density
  const density = columns ? 'compact' : settingsDensity
  const compact = density === 'compact'
  const rowPx = estimatedRowPx(showWaves, compact, columns)
  const [scrollMargin, setScrollMargin] = useState(0)
  const virtualizer = useVirtualizer({
    count: virtual ? tracks.length : 0,
    enabled: virtual,
    getScrollElement: () => scrollRootRef?.current ?? null,
    estimateSize: () => rowPx,
    getItemKey: (i) => keys[i] ?? i,
    overscan: 8,
    scrollMargin,
  })
  const windowed = virtual ? virtualizer.getVirtualItems() : null
  const [, remeasure] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (virtual) remeasure()
  }, [virtual])
  // Waves, density and columns change every row's height at once. The sizes the virtualizer
  // measured before would stay in its cache for the rows scrolled out of the window, so the
  // scrollbar would keep counting them at their old height until each one came back into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: showWaves, compact and columns are the re-run triggers; the effect only tells the virtualizer to forget its sizes.
  useEffect(() => {
    if (virtual) virtualizer.measure()
  }, [virtual, virtualizer, showWaves, compact, columns])
  useLayoutEffect(() => {
    const root = scrollRootRef?.current
    const top = windowRef.current
    if (!root || !top) return
    const margin =
      top.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
    if (margin !== scrollMargin) setScrollMargin(margin)
  })
  useEffect(() => {
    if (!revealRowRef) return
    revealRowRef.current = virtual
      ? (key) => {
          const i = keys.indexOf(key)
          if (i !== -1) virtualizer.scrollToIndex(i, { align: 'center' })
        }
      : null
    return () => {
      revealRowRef.current = null
    }
  }, [revealRowRef, virtual, keys, virtualizer])
  const mountedRange = windowed
    ? `${windowed[0]?.index}-${windowed[windowed.length - 1]?.index}`
    : null
  useLayoutEffect(() => {
    const options = listRef.current?.querySelectorAll('[role="option"]') ?? []
    options.forEach((option, i) => {
      const at =
        mountedRange !== null
          ? Number(option.closest('[data-index]')?.getAttribute('data-index'))
          : i
      option.setAttribute('aria-setsize', String(tracks.length))
      option.setAttribute('aria-posinset', String(at + 1))
    })
  }, [tracks, mountedRange])
  // The selection owns the single tab stop when its row is on screen. A search can hide it
  // (the selection is kept on purpose) and a long list only mounts the rows near the viewport,
  // so otherwise the first row there takes the stop: without one, Tab, ⌘1 and F6 can't reach
  // the list. In a long list that is the first row in view, since the rows mounted above it
  // are overscan and focusing one would scroll the list away from where the DJ is looking.
  const reachable = windowed ? windowed.map((item) => item.index) : tracks.map((_, i) => i)
  const firstInView =
    windowed?.find((item) => item.start >= (virtualizer.scrollOffset ?? 0))?.index ?? reachable[0]
  const tabStop = reachable.find((i) => keys[i] === selectedId) ?? firstInView
  const rowFor = (t: TrackItem, i: number): React.JSX.Element => (
    <Fragment key={keys[i]}>
      {separatorBefore?.get(keys[i])?.map(separatorLine)}
      <TrackRow
        track={t}
        rowKey={keys[i]}
        bindings={bindings}
        selected={removesRows ? selectedIds.has(keys[i]) : selectedTracks.has(t.id)}
        primary={keys[i] === selectedId}
        tabbable={i === tabStop}
        deferPaint={!virtual && tracks.length >= DEFER_PAINT_MIN_ROWS}
        outputFormat={outputFormat}
        showWaves={showWaves}
        density={density}
        columns={columns}
        layout={playerColumns}
        addedAt={columns || figure === 'dateAdded' ? addedOf?.get(t.id) : undefined}
        plays={columns || figure === 'plays' ? playsOf?.get(t.id) : undefined}
        position={positions?.[i]}
        onSelect={select}
        onActivate={onActivate}
        onPlayKey={onPlayKey}
        onSwipeRemove={onSwipeRemove ? removeBySwipe : undefined}
        musicTab={musicTab}
        onSwipeRemoveStart={startSwipeRemove}
        onAcceptReview={onAcceptReview}
        onRemoveKey={removeViaKeyboard}
        onExtendKey={extendViaKeyboard}
        onPrefetch={onPrefetch}
        onOpenMenu={openMenu}
        onDragOut={startDragOut}
        observeRow={observeRow}
        onVisible={onVisible}
        rowRegistry={rowRegistry}
        backupAt={backupAtByPath?.get(t.inputPath)}
        cuesPending={pendingCuePaths?.has(t.inputPath) ?? false}
        matched={matchingIds?.has(t.id) ?? false}
        fits={fitsKey !== undefined && keysFit(t.meta.key, fitsKey)}
        replaced={replacedShifts?.get(t.id)}
        gridReview={gridReviews?.get(t.id)}
        cuesUnsaved={unsavedCueIds?.has(t.id) ?? false}
        autoMark={autoMarkById?.get(t.id)}
        onOpenBackup={onOpenBackup}
        duplicate={duplicateRankById?.get(t.id)}
        outsideFilter={outsideFilter?.has(t.id) ?? false}
        played={playedPaths?.has(t.inputPath) ?? false}
        note={noteOf?.(t)}
        otherAudio={otherAudioOf?.(t) ?? false}
        reviewProgram={reviewProgram}
        insertion={insertionAt(keys[i])}
        onLoadA={onLoadA}
        onLoadB={onLoadB}
        onDeck={t.id === onDeckB ? 'b' : t.id === onDeckA ? 'a' : undefined}
        offDeck={offDeck?.has(t.id) ?? false}
        tempoShift={reference ? bpmShift(bpmOf(t) ?? undefined, reference.bpm) : null}
        keyFit={reference ? keyHint(t.meta.key, reference.key) : null}
        fit={fitOf?.get(t.id)}
        onInsertAbove={
          i > 0 && !separatorBefore?.get(keys[i])?.length ? reorder?.onInsertSeparator : undefined
        }
        figure={figure}
        onCycleFigure={cycleFigure}
        sideCount={sideInfo?.get(t.id)?.side?.count}
        sideCollapsed={sideInfo?.get(t.id)?.side?.collapsed ?? false}
        within={sideInfo?.get(t.id)?.within}
        withinName={sideNames.get(sideInfo?.get(t.id)?.within ?? '')}
        ownDial={sideInfo?.get(t.id)?.own ?? false}
        // Only to the sides: a search starting takes it away, and no other row is to render for that.
        onFoldSide={sideInfo?.get(t.id)?.side && onFoldSide ? foldSide : undefined}
        onGoToSide={goToSide}
      />
    </Fragment>
  )
  return (
    <>
      <div
        ref={listRef}
        role="listbox"
        aria-label={tr('trackList.label')}
        aria-multiselectable="true"
        className="flex flex-col p-2"
        style={{ gap: rowGapPx(columns) }}
        onDragOver={onReorderOver}
        onDrop={onReorderDrop}
        onDragLeave={(e) => {
          // Crossing from row to row fires leaves too; only leaving the list drops the line.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) endReorder()
        }}
        onDragEnd={endReorder}
        onWheelCapture={(e) => {
          if (!swallowingSwipeTail.current || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
          e.stopPropagation()
          waitOutSwipeTail()
        }}
      >
        {windowed ? (
          <div
            ref={windowRef}
            data-testid="track-list-window"
            className="relative w-full"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {windowed.map((item) => {
              const t = tracks[item.index]
              return (
                <div
                  key={keys[item.index]}
                  data-index={item.index}
                  ref={virtualizer.measureElement}
                  className="absolute top-0 left-0 flex w-full flex-col"
                  style={{
                    gap: rowGapPx(columns),
                    paddingBottom: rowGapPx(columns),
                    transform: `translateY(${item.start - scrollMargin}px)`,
                  }}
                >
                  {rowFor(t, item.index)}
                </div>
              )
            })}
          </div>
        ) : (
          tracks.map(rowFor)
        )}
        {trailingSeparators?.map(separatorLine)}
      </div>
      {/* Keyed by row and place so a menu moved to another row mounts afresh: its own
          position, the playlist submenu shut and the focus on its first item. */}
      {menu && (
        <Fragment key={`${menu.rowKey}@${menu.x},${menu.y}`}>
          {renderMenu(menu, closeMenu)}
        </Fragment>
      )}
    </>
  )
})
