import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Lock,
  LockOpen,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
} from 'lucide-react'
import type React from 'react'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { keyIn } from '../../../shared/camelot'
import { HOT_KINDS } from '../../../shared/cueRules'
import { hotCueColor, PAD_LETTER_COLOR } from '../../../shared/rekordboxCueColors'
import type { CollectionTrack, CueWaveColumn } from '../../../shared/types'
import type { Beats, MixDecks as Decks, MixDeckControls, TempoRange } from '../hooks/useMixDecks'
import { THUMB_PX, useGrabbedRange } from '../hooks/useGrabbedRange'
import { useCueWaveDetail, useCueWaveFine, useTrackCues } from '../hooks/useTrackCues'
import { type DetailSource, detailSourceOf } from '../lib/cueDetail'
import {
  cueClock,
  DEFAULT_ZOOM_BARS,
  detailWindow,
  type Playhead,
  playheadStore,
  zoomStep,
} from '../lib/cuePlayhead'
import { cueProgramOf } from '../lib/cuePrograms'
import { createDragDepth } from '../lib/dragDepth'
import { formatTime } from '../lib/duration'
import { isTypingTarget } from '../lib/keymap'
import { barBeat, barsToDrop, dropMeeting, keyHint } from '../lib/mixTest'
import { formatFixed } from '../lib/numberFormat'
import { carriesOnlyFiles, clearDraggedRows, grabbedRow, ownRowsDropped } from '../lib/reorderDrag'
import { cueLetter } from '../lib/rowCues'
import { useAppSettings } from '../lib/settingsContext'
import { type ClaimContext, claimKeys } from '../lib/spaceClaim'
import {
  litOfNeedle,
  type Needle,
  needle,
  peakSegmentOf,
  resting,
  ride,
  VU_SEGMENTS,
  type VuZone,
  zoneOf,
} from '../lib/vuMeter'
import { AtHead } from './CuesSection'
import { CueWave, type WaveCue } from './CueWave'
import { CueWaveDetail } from './CueWaveDetail'
import { Knob } from './Knob'
import { Select } from './Select'
import {
  CROSSFADER_ROW_CLASS,
  DECK_ROW_CLASS,
  deckHeightOf,
  LANES_CLASS,
  laneRowsOf,
  PlayerDecksFrame,
  useCompactDecks,
  useShortDecks,
} from './PlayerDecksFrame'
import { MatchingIcon } from './SourceIcons'
import { useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'
import { TrackCover } from './TrackCover'
import { WaveformSkeleton } from './WaveformSkeleton'

// After a jump or a seek the deck lands once its file has answered; the playhead keeps
// reading it this long, then stops so an idle mix keeps no frame loop awake.
const SETTLE_MS = 500
const BEAT_SIZES: Beats[] = [1, 2, 4, 8, 16, 32]
const RANGES = ['6', '10', '16'] as const
// A CDJ-3000's finest pitch step at ±10 %.
const TEMPO_STEP = 0.02
// How near the middle a dragged pitch slider falls into its detent, in % of its range.
const DETENT = 0.01
// The DJM's trim reaches +9 dB and its EQ +6 dB at full right.
const TRIM_TOP_DB = 9
const EQ_TOP_DB = 6
const atMs = (ms: number): number => ms

const STEP =
  'press relative flex h-7 w-5 shrink-0 items-center justify-center rounded-lg text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const GROUP = 'flex h-7 min-w-0 items-center rounded-lg bg-[var(--color-panel-2)]'
// Every deck button wears the same fill and no border; only a lit one takes its deck's tint.
const FLAT =
  'press relative flex min-w-0 items-center justify-center rounded-lg bg-[var(--color-panel-2)] text-xs font-medium hover:bg-[var(--color-hover)] aria-disabled:pointer-events-none aria-disabled:opacity-40'
const MUTED = 'text-fg-muted hover:text-fg'
// A control with no box of its own, as djay draws its chevrons and nudges.
const BARE =
  'press relative flex shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
// SYNC and MASTER on the header's line: small, and lit in their deck's colour when on.
const CHIP =
  'press relative flex h-[18px] shrink-0 items-center rounded-[5px] bg-[var(--color-panel-2)] px-1.5 text-label font-semibold text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const TOGGLE_BASE =
  'press relative flex h-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-panel-2)] text-label font-semibold text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const TOGGLE = `${TOGGLE_BASE} aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]`
const BADGE = {
  A: 'bg-[var(--color-accent)]',
  B: 'bg-[var(--color-warn)]',
} as const
const ON = {
  A: 'aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]',
  B: 'aria-pressed:bg-[var(--color-warn)]/15 aria-pressed:text-[var(--color-warn-label)]',
} as const
// An empty deck's armed button keeps its deck's colour but not the fill, which says a track
// is playing that way; the fill comes back with the track.
const ARMED = {
  A: 'aria-pressed:text-[var(--color-accent)]',
  B: 'aria-pressed:text-[var(--color-warn-label)]',
} as const
const HELD = {
  A: 'active:bg-[var(--color-accent-soft)] active:text-[var(--color-accent)]',
  B: 'active:bg-[var(--color-warn)]/15 active:text-[var(--color-warn-label)]',
} as const
const TEXT = { A: 'text-[var(--color-accent)]', B: 'text-[var(--color-warn-label)]' } as const
const TONE = { A: 'var(--color-accent)', B: 'var(--color-warn)' } as const

// A list row dragged onto a deck loads there. `takes` says whether a row can go on a deck at
// all, so one that cannot never lights the drop.
export type RowDrop = {
  takes: (id: string) => boolean
  a: (id: string) => void
  b: (id: string) => void
}

type Letter = 'A' | 'B'

// The cue editor's playhead store, fed from the deck's own clock: every frame while it
// plays, and for a moment after it is moved, so only what reads it draws again.
function useDeckHead(deck: MixDeckControls): { head: Playhead; wake: () => void } {
  const [head] = useState(() => playheadStore(0))
  const latest = useRef(deck)
  latest.current = deck
  const frame = useRef<number | null>(null)
  const until = useRef(0)
  const wake = useCallback(() => {
    until.current = performance.now() + SETTLE_MS
    if (frame.current !== null) return
    const tick = (): void => {
      const ms = latest.current.position()
      if (ms !== head.get()) head.set(ms)
      frame.current =
        latest.current.playing || performance.now() < until.current
          ? requestAnimationFrame(tick)
          : null
    }
    frame.current = requestAnimationFrame(tick)
  }, [head])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the deck starting, stopping or taking another track is what moves its playhead without a press here.
  useEffect(() => wake(), [wake, deck.playing, deck.track?.contentId, deck.durationMs])
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    },
    [],
  )
  return { head, wake }
}

// Both playheads read as one store, so what compares the decks draws once per frame.
function useBothHeads<T>(a: Playhead, b: Playhead, of: (aMs: number, bMs: number) => T): T {
  const subscribe = useCallback(
    (listener: () => void) => {
      const offA = a.subscribe(listener)
      const offB = b.subscribe(listener)
      return () => {
        offA()
        offB()
      }
    },
    [a, b],
  )
  return useSyncExternalStore(subscribe, () => of(a.get(), b.get()))
}

interface DeckView {
  letter: Letter
  deck: MixDeckControls
  track: CollectionTrack | undefined
  head: Playhead
  wake: () => void
  loaded: boolean
  loading: boolean
  analysed: boolean
  wave: CueWaveColumn[] | null
  words: Uint16Array | null | undefined
  source: DetailSource | null
  beats: number[]
  cues: WaveCue[]
  seek: (ms: number) => void
  moved: (fn: () => void) => () => void
}

function useDeckView(letter: Letter, deck: MixDeckControls, track?: CollectionTrack): DeckView {
  const { head, wake } = useDeckHead(deck)
  const contentId = track?.contentId
  const loaded = deck.durationMs > 0
  const { data: read } = useTrackCues(contentId)
  const { data: words } = useCueWaveDetail(contentId ?? '', contentId !== undefined)
  const fine = useCueWaveFine(contentId ?? '', contentId !== undefined && loaded, true)
  const wave = read?.wave ?? null
  const fixedColour = contentId === undefined ? null : cueProgramOf(contentId).fixedColour
  const cues: WaveCue[] = useMemo(
    () =>
      deck.cues.map((c) => ({
        key: c.id,
        ms: c.ms,
        kind: c.kind,
        color: fixedColour !== null && c.kind !== 0 ? fixedColour : c.color,
        pending: false,
      })),
    [deck.cues, fixedColour],
  )
  const beats = useMemo(() => deck.grid.map((b) => b.ms), [deck.grid])
  return {
    letter,
    deck,
    track,
    head,
    wake,
    loaded,
    loading: track !== undefined && !loaded && (read === undefined || (read?.durationMs ?? 0) > 0),
    analysed: loaded && deck.grid.length > 0,
    wave,
    words,
    source: detailSourceOf({ fine, words, wave, durationMs: deck.durationMs }),
    beats,
    cues,
    seek: (ms) => {
      deck.seek(ms)
      head.set(ms)
      wake()
    },
    moved: (fn) => () => {
      fn()
      wake()
    },
  }
}

function Badge({
  letter,
  dim = false,
  small = false,
}: {
  letter: Letter
  dim?: boolean
  small?: boolean
}): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center font-semibold text-[var(--color-on-accent)] ${
        small ? 'h-4 w-4 rounded text-label' : 'h-[22px] w-[22px] rounded-md text-xs'
      } ${BADGE[letter]} ${dim ? 'opacity-40' : ''}`}
    >
      {letter}
    </span>
  )
}

// A value that changes as the deck plays, over an invisible copy of its widest form, so
// nothing beside it moves.
function Slot({
  testid,
  widest,
  className,
  children,
}: {
  testid: string
  widest: string
  className: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span data-testid={`${testid}-slot`} className={`grid shrink-0 tabular-nums ${className}`}>
      <span
        data-testid={`${testid}-sizer`}
        aria-hidden="true"
        className="invisible col-start-1 row-start-1"
      >
        {widest}
      </span>
      {children}
    </span>
  )
}

function Lane({
  view,
  zoom,
  onZoom,
  testid = `mix-lane-${view.letter.toLowerCase()}`,
  countdown = true,
}: {
  view: DeckView
  zoom: number
  onZoom: (dir: 'in' | 'out') => void
  testid?: string
  // Off on the deck's own wave: the waves on top and the drops pill already say it.
  countdown?: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { letter, deck, track, head, analysed, loading, loaded } = view
  const contentId = track?.contentId
  const [shownFor, setShownFor] = useState<string | undefined>()
  useEffect(() => {
    if (!analysed || shownFor === contentId) return
    const frame = requestAnimationFrame(() => setShownFor(contentId))
    return () => cancelAnimationFrame(frame)
  }, [analysed, contentId, shownFor])
  const shown = analysed && shownFor === contentId
  return (
    <div data-testid={testid} className="min-h-0 bg-[var(--color-field)]">
      <div
        data-testid="mix-detail-slot"
        className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      >
        {countdown && (
          <div className="pointer-events-none absolute bottom-2 left-3 z-20 flex items-center gap-1.5 rounded-lg bg-[var(--color-panel)]/80 py-0.5 pr-2 pl-0.5 backdrop-blur-sm">
            <Badge letter={letter} dim={!track} />
            <Slot
              testid="mix-to-drop"
              widest={tr('editor.mixDropIn', { bars: formatFixed(888.8, 1, i18n.language) })}
              className="whitespace-nowrap text-xs font-semibold text-[var(--color-fg)]"
            >
              <AtHead
                head={head}
                of={(ms) => {
                  const bars = barsToDrop(view.beats, deck.drops, ms)
                  return bars === null ? null : Math.floor(bars * 10) / 10
                }}
              >
                {(bars) =>
                  bars !== null && (
                    <span data-testid="mix-to-drop" className="col-start-1 row-start-1">
                      {tr('editor.mixDropIn', { bars: formatFixed(bars, 1, i18n.language) })}
                    </span>
                  )
                }
              </AtHead>
            </Slot>
          </div>
        )}
        {analysed ? (
          <div
            data-testid="mix-wave-fade"
            data-shown={shown}
            style={{ opacity: shown ? 1 : 0, transitionProperty: shown ? undefined : 'none' }}
            className="flex min-h-0 flex-1 flex-col transition-opacity duration-120 motion-reduce:transition-none"
          >
            <AtHead head={head} of={atMs}>
              {(playheadMs) => (
                <CueWaveDetail
                  source={view.source}
                  grid={deck.grid}
                  cues={view.cues}
                  selected={null}
                  playheadMs={playheadMs}
                  playing={deck.playing}
                  bars={zoom}
                  quantize="beat"
                  tone={letter === 'B' ? 'amber' : 'accent'}
                  onScrub={view.seek}
                  onZoom={onZoom}
                  fit
                  barNumbers
                />
              )}
            </AtHead>
          </div>
        ) : loading ? (
          <WaveformSkeleton testid="mix-skeleton-detail" />
        ) : (
          loaded && (
            <p className="m-auto text-xs text-[var(--color-fg-faint)]">
              {tr('cueWave.notAnalysed')}
            </p>
          )
        )}
      </div>
    </div>
  )
}

// What the two decks say to each other while both play: whether their drops land together,
// above the waves.
function useMeeting(a: DeckView, b: DeckView): string {
  const both = a.deck.playing && b.deck.playing
  return useBothHeads(a.head, b.head, (aMs, bMs) => {
    if (!both)
      return a.loaded &&
        b.loaded &&
        a.deck.drops.some((d) => d > aMs) &&
        b.deck.drops.some((d) => d > bMs)
        ? 'l'
        : ''
    const meeting = dropMeeting(
      { beats: a.beats, drops: a.deck.drops, ms: aMs, rate: 1 + a.deck.pitch / 100 },
      { beats: b.beats, drops: b.deck.drops, ms: bMs, rate: 1 + b.deck.pitch / 100 },
    )
    if (!meeting) return ''
    return meeting.together ? `t${meeting.bars}` : `o${Math.round(meeting.beats * 10) / 10}`
  })
}

// One line always: in Catalan at 1080 px the countdown wrapped and spilled out of its 24 px.
const PILL =
  'flex h-6 min-w-0 max-w-full items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold empty:hidden'

// The drops' pill: green while they land together; apart, or with a deck stopped, it is the
// button that lines them up, so the DJ fixes what it says from where they read it. With a
// deck empty there is nothing to line up: the button stays in its place, dimmed. It reads the
// playheads itself, so what it says changing draws the pill alone and not the decks.
function DropsPill({
  a,
  b,
  off,
  onAlign,
}: {
  a: DeckView
  b: DeckView
  off: boolean
  onAlign: () => void
}): React.JSX.Element {
  const drops = useMeeting(a, b)
  const { t: tr, i18n } = useTranslation()
  const kind = off ? 'l' : drops.slice(0, 1)
  const value = Number(drops.slice(1))
  const lineUp = tr('editor.matchingMixLineUp')
  // In the middle it has the middle's width and no more: its longest words, French «Les deux
  // drops dans 16 mesures», are cut there and said whole on hover.
  const together = tr('editor.matchingMixTogether', { count: value })
  return (
    <div className="flex h-6 min-w-0 max-w-full items-center">
      {kind === 'o' || kind === 'l' ? (
        <button
          type="button"
          data-testid="mix-drops"
          data-together={kind === 'o' ? false : undefined}
          aria-label={lineUp}
          aria-disabled={off || undefined}
          onClick={off ? undefined : onAlign}
          className={`press relative ${PILL} aria-disabled:pointer-events-none aria-disabled:opacity-40 ${
            kind === 'o'
              ? 'bg-[var(--color-warn)]/15 text-[var(--color-warn-label)] hover:bg-[var(--color-warn)]/25'
              : 'bg-[var(--color-panel-2)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg'
          }`}
        >
          {kind === 'o' && <Tooltip label={lineUp} />}
          <span data-testid="mix-drops-words" className="truncate">
            {kind === 'o'
              ? tr(value > 0 ? 'editor.matchingMixLate' : 'editor.matchingMixEarly', {
                  beats: formatFixed(Math.abs(value), 1, i18n.language),
                })
              : lineUp}
          </span>
        </button>
      ) : (
        <span
          data-testid="mix-drops"
          data-together={kind === 't' ? true : undefined}
          aria-live="polite"
          className={`relative ${PILL} bg-[var(--color-good)]/15 text-[var(--color-good-label)]`}
        >
          {kind === 't' && (
            <>
              <Tooltip label={together} />
              <span data-testid="mix-drops-words" className="truncate">
                {together}
              </span>
            </>
          )}
        </span>
      )}
    </div>
  )
}

type BarBeat = 1 | 2 | 3 | 4 | null

// Each deck's place in its bar, read from the playheads so only a change of beat draws again.
function useBarBeats(a: DeckView, b: DeckView): { a: BarBeat; b: BarBeat } {
  const key = useBothHeads(
    a.head,
    b.head,
    (aMs, bMs) => `${barBeat(a.deck.grid, aMs) ?? 0}${barBeat(b.deck.grid, bMs) ?? 0}`,
  )
  const beat = (c: string): BarBeat => (c === '0' ? null : (Number(c) as BarBeat))
  return { a: beat(key[0]), b: beat(key[1]) }
}

// Spans the room it is given in the middle, beside Quantize. It reads the playheads itself, so
// a new beat draws the meter alone and not the decks and the mixer around it.
function BeatMeter({ a: viewA, b: viewB }: { a: DeckView; b: DeckView }): React.JSX.Element {
  const { a, b } = useBarBeats(viewA, viewB)
  const { t: tr } = useTranslation()
  const row = (letter: Letter, beat: BarBeat): React.JSX.Element => {
    const id = letter.toLowerCase()
    return (
      <div
        data-testid={`mix-beat-${id}`}
        role="img"
        aria-label={beat === null ? undefined : tr('editor.mixBeatOf', { deck: letter, beat })}
        className="grid h-[11px] grid-cols-[1.25fr_1fr_1fr_1fr] gap-[3px]"
      >
        {[1, 2, 3, 4].map((n) => (
          <span
            key={n}
            data-testid={`mix-beat-${id}-${n}`}
            data-on={beat === n || undefined}
            className={`rounded-[3px] ${
              beat === n ? BADGE[letter] : 'bg-[var(--color-line)]'
            } ${n === 1 ? 'border border-[var(--color-danger)]/40' : ''}`}
          />
        ))}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex h-[25px] w-full flex-col justify-between">
        {row('A', a)}
        {row('B', b)}
      </div>
    </div>
  )
}

// The overview's played part, dimmed as rekordbox does, painted straight from the playhead.
function Played({ head, durationMs }: { head: Playhead; durationMs: number }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const paint = (): void => {
      if (ref.current)
        ref.current.style.width = `${Math.min(100, (head.get() / Math.max(durationMs, 1)) * 100)}%`
    }
    paint()
    return head.subscribe(paint)
  }, [head, durationMs])
  return (
    <span
      ref={ref}
      data-testid="mix-played"
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--color-panel)]/50"
    />
  )
}

function SizeSelect({
  testid,
  label,
  value,
  onChange,
}: {
  testid: string
  label: string
  value: Beats
  onChange: (beats: Beats) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  // A bare chevron, as djay's: the size is read in the label under the group.
  return (
    <Select
      testid={testid}
      label={label}
      bare
      compact
      portal
      value={String(value)}
      options={BEAT_SIZES.map((n) => ({
        value: String(n),
        label: tr('editor.matchingMixBeats', { count: n }),
        short: '',
      }))}
      onChange={(v) => onChange(Number(v) as Beats)}
    />
  )
}

// A fader's scale, as djay draws it: thin marks across its track, top to bottom.
function Ticks({ testid }: { testid: string }): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-1 inset-x-0 flex flex-col justify-between"
    >
      {Array.from({ length: 11 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed scale, each its own place.
          key={i}
          className={`h-px self-center bg-[var(--color-line-strong)] ${i === 5 ? 'w-full' : 'w-3/4'}`}
        />
      ))}
    </span>
  )
}

// Upright like a CDJ's pitch fader: minus at the top, plus towards the DJ.
function TempoSlider({
  letter,
  deck,
}: {
  letter: Letter
  deck: MixDeckControls
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const grabbed = useGrabbedRange({
    min: -deck.range,
    max: deck.range,
    step: TEMPO_STEP,
    thumbPx: THUMB_PX.tempo,
    axis: 'y',
    onValue: (pct) => deck.setTempo(Math.abs(pct) < deck.range * DETENT ? 0 : pct),
  })
  const at = (deck.tempo / deck.range) * 50
  return (
    <div className="relative flex w-7 shrink-0 justify-center self-stretch">
      <Ticks testid="mix-tempo-ticks" />
      <span className="absolute inset-y-0 w-1 rounded-full bg-[var(--color-line-strong)]" />
      <span
        data-testid="mix-tempo-fill"
        style={{
          top: `${50 + Math.min(at, 0)}%`,
          height: `${Math.abs(at)}%`,
          backgroundColor: TONE[letter],
        }}
        className="absolute w-1 rounded-full"
      />
      <input
        type="range"
        data-testid="mix-tempo"
        min={-deck.range}
        max={deck.range}
        step={TEMPO_STEP}
        value={deck.tempo}
        aria-label={tr('editor.matchingMixTempo')}
        aria-valuetext={`${deck.tempo > 0 ? '+' : ''}${deck.tempo.toFixed(2)}%`}
        {...grabbed}
        onChange={(e) => deck.setTempo(Number(e.target.value))}
        onDoubleClick={() => deck.setTempo(0)}
        style={{ writingMode: 'vertical-lr' }}
        className="mix-range mix-range-vertical absolute inset-0 h-full w-full cursor-pointer"
      />
    </div>
  )
}

function Nudge({
  letter,
  deck,
  dir,
}: {
  letter: Letter
  deck: MixDeckControls
  dir: 1 | -1
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const held = useRef(false)
  const label = tr(dir < 0 ? 'editor.matchingMixNudgeBack' : 'editor.matchingMixNudgeAhead')
  const release = (): void => {
    if (!held.current) return
    held.current = false
    deck.nudge(dir, false)
  }
  const Icon = dir < 0 ? Minus : Plus
  return (
    <button
      type="button"
      data-testid={dir < 0 ? 'mix-nudge-back' : 'mix-nudge-ahead'}
      aria-label={label}
      onPointerDown={() => {
        held.current = true
        deck.nudge(dir, true)
      }}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      // djay's − and + are bare marks under the fader, not buttons in a box.
      className={`${BARE} ${HELD[letter]} h-6 flex-1 touch-none`}
    >
      <Tooltip label={label} />
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

// The pitch's menu: the fader, the range and the nudges are the tempo's fine work, so they
// open from the pitch and leave the header's line free the rest of the time.
function PitchMenu({
  letter,
  deck,
  pitch,
}: {
  letter: Letter
  deck: MixDeckControls
  pitch: number
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const id = letter.toLowerCase()
  const label = tr('editor.matchingMixTempo')
  const menu = useSplitMenu()
  const { open, menuRef } = menu
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }, [open, menuRef])
  return (
    <div ref={menu.ref} className="relative flex shrink-0 items-center gap-1">
      <Slot
        testid="mix-pitch"
        widest={tr('editor.matchingMixPitch', {
          pitch: `+${formatFixed(88.88, 2, i18n.language)}`,
        })}
        className="justify-items-start text-xs text-fg-dim"
      >
        {deck.liveBpm !== undefined && (
          <span data-testid="mix-pitch" className="col-start-1 row-start-1">
            {tr('editor.matchingMixPitch', {
              pitch: `${pitch >= 0.005 ? '+' : pitch <= -0.005 ? '−' : ''}${formatFixed(Math.abs(pitch), 2, i18n.language)}`,
            })}
          </span>
        )}
      </Slot>
      <button
        type="button"
        ref={menu.toggleRef}
        data-testid="mix-pitch-menu"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => menu.setOpen((v) => !v)}
        className={`${BARE} h-[18px] w-11 gap-px text-label tabular-nums hover:bg-[var(--color-hover)]`}
      >
        <Tooltip label={label} />±{deck.range}
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="dialog"
          aria-label={label}
          data-testid={`mix-pitch-popover-${id}`}
          data-bare={menu.keyed}
          // Unlayered, .animate-pop-flat would win over a utility's duration.
          style={{ animationDuration: 'var(--duration-fast)' }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            e.stopPropagation()
            menu.setOpen(false)
          }}
          className="animate-pop-flat absolute top-full left-0 z-50 mt-1.5 flex w-32 origin-top-left flex-col items-center gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-panel-2)] p-2 shadow-[var(--shadow-float)]"
        >
          <fieldset
            data-testid="mix-range"
            aria-label={tr('editor.matchingMixRange')}
            className="m-0 flex min-w-0 gap-0.5 border-0 p-0"
          >
            {RANGES.map((range) => (
              <button
                key={range}
                type="button"
                data-testid={`mix-range-option-${range}`}
                aria-pressed={deck.range === Number(range)}
                onClick={() => deck.setRange(Number(range) as TempoRange)}
                className={`${FLAT} ${MUTED} ${ON[letter]} h-6 px-1.5 tabular-nums`}
              >
                ±{range}
              </button>
            ))}
          </fieldset>
          <div className="flex h-36 shrink-0 justify-center self-stretch">
            <TempoSlider letter={letter} deck={deck} />
          </div>
          <div className="flex shrink-0 self-stretch">
            <Nudge letter={letter} deck={deck} dir={-1} />
            <Nudge letter={letter} deck={deck} dir={1} />
          </div>
        </div>
      )}
    </div>
  )
}

function DeckPlay({
  letter,
  playing,
  onClick,
}: {
  letter: Letter
  playing: boolean
  // Missing while the deck has nothing to play.
  onClick?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="cues-play"
      aria-label={tr('editor.cues.play')}
      aria-pressed={playing}
      aria-disabled={!onClick || undefined}
      onClick={onClick}
      // Outlined in the deck's colour, as djay's, and filled while it plays.
      style={{ boxShadow: `inset 0 0 0 1px ${TONE[letter]}` }}
      className={`${FLAT} ${ON[letter]} h-7 w-12 text-fg`}
    >
      <Tooltip label={tr('editor.cues.play')} />
      {playing ? (
        <Pause className="h-5 w-5" fill="currentColor" strokeWidth={0} aria-hidden="true" />
      ) : (
        <Play
          className="h-5 w-5 translate-x-px"
          fill="currentColor"
          strokeWidth={0}
          aria-hidden="true"
        />
      )}
    </button>
  )
}

interface DeckActions {
  play?: () => void
  cue?: () => void
  sync?: () => void
  pads: ((() => void) | undefined)[]
}

// What PLAY, CUE, SYNC and each pad do when pressed, undefined while the control is off. The
// buttons and the player's keys both take them from here, so a key does exactly what its
// button does.
function deckActions(view: DeckView, master: boolean): DeckActions {
  const { deck, loaded, moved } = view
  return {
    play: loaded ? moved(deck.toggle) : undefined,
    cue: loaded ? moved(deck.cue) : undefined,
    // The master sets the tempo the other follows, so it has nothing to sync to.
    sync: master ? undefined : () => deck.setSync(!deck.sync),
    pads: HOT_KINDS.map((kind, index) =>
      view.cues.some((c) => c.kind === kind) ? moved(() => deck.jumpHot(index)) : undefined,
    ),
  }
}

// A transport group with its small name under it, as djay's; a group with no name keeps the
// line so every button in the row stands level.
function Named({
  testid,
  label,
  children,
}: {
  testid?: string
  label?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex shrink-0 flex-col items-center gap-0.5">
      {children}
      <span
        data-testid={testid}
        aria-hidden="true"
        className="h-3 whitespace-nowrap text-label leading-3 text-fg-faint"
      >
        {label}
      </span>
    </div>
  )
}

// Cue's second job, as on djay: its chevron opens Call ‹ ›, which stays open so the DJ steps
// through several memory cues.
function CueCall({ letter, view }: { letter: Letter; view: DeckView }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { deck, loaded, moved } = view
  const menu = useSplitMenu()
  const { setOpen } = menu
  // Left open on a deck that emptied, it would come back by itself with the next track.
  useEffect(() => {
    if (!loaded) setOpen(false)
  }, [loaded, setOpen])
  const call = tr('player.call')
  const step = (testid: string, dir: 1 | -1, label: string) => (
    <button
      type="button"
      role="menuitem"
      data-testid={testid}
      aria-label={label}
      onClick={moved(() => deck.jumpCall(dir))}
      className={`${STEP} w-7`}
    >
      <Tooltip label={label} />
      {dir < 0 ? (
        <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
      )}
    </button>
  )
  return (
    <div ref={menu.ref} className="relative flex shrink-0">
      <button
        type="button"
        ref={menu.toggleRef}
        data-testid="mix-call-menu"
        aria-label={call}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-disabled={!loaded || undefined}
        onClick={loaded ? () => menu.setOpen((v) => !v) : undefined}
        className={`${BARE} ${HELD[letter]} h-7 w-4`}
      >
        <Tooltip label={call} />
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {menu.open && (
        <div
          ref={menu.menuRef}
          role="menu"
          aria-label={call}
          data-bare={menu.keyed}
          // Unlayered, .animate-pop-flat would win over a utility's duration.
          style={{ animationDuration: 'var(--duration-fast)' }}
          onKeyDown={menu.onMenuKeyDown}
          className="animate-pop-flat absolute bottom-full left-1/2 z-50 mb-1.5 flex origin-bottom -translate-x-1/2 items-center gap-0.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-panel-2)] p-0.5 shadow-[var(--shadow-float)]"
        >
          {step('mix-call-prev', -1, tr('editor.cues.memoryPrev'))}
          <span aria-hidden="true" className="px-1 text-xs font-medium text-fg-muted">
            {call}
          </span>
          {step('mix-call-next', 1, tr('editor.cues.memoryNext'))}
        </div>
      )}
    </div>
  )
}

function DeckPanel({
  view,
  actions,
  zoom,
  onZoom,
  other,
  master,
  onMaster,
  onEdit,
  onRow,
  loadKey,
  height,
}: {
  view: DeckView
  // What its PLAY, CUE, SYNC and pads do, the same the player's keys press.
  actions: DeckActions
  zoom: number
  onZoom: (dir: 'in' | 'out') => void
  other: CollectionTrack | undefined
  master: boolean
  onMaster: () => void
  // Takes the deck's track to Lista with the editor open; missing while its track has no
  // row in the open list to pick.
  onEdit?: () => void
  onRow?: { takes: (id: string) => boolean; load: (id: string) => void }
  // The key that loads the picked row here, empty when the DJ unbound it.
  loadKey?: string
  // The deck's fixed height: as tall as djay's mixer channel needs, less on a short window.
  height: number
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { keyNotation } = useAppSettings()
  const { letter, deck, track, head, loaded, analysed, loading, moved } = view
  const off = !loaded
  // The verdict is B's alone: B is the track being tried against A, so on A it would only
  // say the same thing twice.
  const hint = letter === 'B' && track && other ? keyHint(track.key, other.key) : null
  const id = letter.toLowerCase()
  const [rowOver, setRowOver] = useState(false)
  // Chromium often gives an OS drag's leave no relatedTarget, so crossing onto one of the
  // deck's own controls read as leaving it: the enters and leaves are counted instead.
  const rowDepth = useRef(createDragDepth())
  // The list's row drag is the OS drag of its files, unreadable until the drop, so while it
  // hovers the row is known from the list's record. A drag bringing a link or text is
  // another app's, whatever record is left.
  const heldRow = (e: React.DragEvent): string | null => {
    if (!onRow || !carriesOnlyFiles(e)) return null
    const id = grabbedRow()
    return id !== null && onRow.takes(id) ? id : null
  }
  const lit = (pressed: boolean) => (pressed ? (track ? 'fill' : 'text') : undefined)
  const armed = track ? ON[letter] : ARMED[letter]
  const loopAt = BEAT_SIZES.indexOf(deck.loopState.beats)
  const halve = loopAt > 0 ? () => deck.setLoopBeats(BEAT_SIZES[loopAt - 1]) : undefined
  const double =
    loopAt < BEAT_SIZES.length - 1 ? () => deck.setLoopBeats(BEAT_SIZES[loopAt + 1]) : undefined
  const pitch = deck.pitch
  const heading = (
    <div data-testid={`mix-head-${id}`} className="flex h-10 shrink-0 min-w-0 items-center gap-2.5">
      {/* The letter's badge pokes 4 px out of the cover: the cover steps in by as much so
          A's, on the outer edge, does not spill past the deck. */}
      <span className="relative ml-1 shrink-0">
        <TrackCover path={track?.path ?? null} size={40} radius={8} testid={`mix-cover-${id}`} />
        <span className="absolute -bottom-1 -left-1 rounded-[5px] ring-2 ring-[var(--color-panel)]">
          <Badge letter={letter} dim={!track} small />
        </span>
      </span>
      {/* The pencil edits the title, so it stands right after it. Under it the tempo reads on
          a line of its own, after the artist, as djay 6's header does. */}
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div data-testid={`mix-title-${id}`} className="flex h-5 min-w-0 items-center gap-1.5">
          {track && (
            <span className="truncate text-base leading-5 font-semibold text-fg">
              {track.title}
            </span>
          )}
          <button
            type="button"
            data-testid={`mix-edit-${id}`}
            aria-label={tr('player.edit')}
            aria-disabled={!onEdit || undefined}
            aria-description={track && !onEdit ? tr('player.editOff') : undefined}
            onClick={onEdit}
            className={`press flex h-5 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted ${
              onEdit
                ? 'hover:bg-[var(--color-hover)] hover:text-fg'
                : 'cursor-not-allowed opacity-40'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={track && !onEdit ? tr('player.editOff') : tr('player.edit')} />
          </button>
        </div>
        <div
          data-testid={`mix-tempo-line-${id}`}
          // The artist is what gives way first: the tempo's controls keep their size.
          className="flex h-[18px] min-w-0 items-center gap-2 text-xs"
        >
          {track && (
            <span className="min-w-0 truncate leading-4 text-fg-dim after:content-['_·']">
              {track.artist}
            </span>
          )}
          <span className="flex shrink-0 items-baseline gap-1">
            <Slot
              testid="mix-bpm"
              widest={formatFixed(888.88, 2, i18n.language)}
              className="justify-items-end font-semibold text-fg"
            >
              {deck.liveBpm !== undefined && (
                <span data-testid="mix-bpm" className="col-start-1 row-start-1">
                  {formatFixed(deck.liveBpm, 2, i18n.language)}
                </span>
              )}
            </Slot>
            <span data-testid="mix-bpm-unit" className="font-semibold text-fg">
              BPM
            </span>
          </span>
          <PitchMenu letter={letter} deck={deck} pitch={pitch} />
          <button
            type="button"
            data-testid="mix-sync"
            aria-pressed={!master && deck.sync}
            aria-disabled={!actions.sync || undefined}
            aria-label={tr('editor.matchingMixSync')}
            onClick={actions.sync}
            data-lit={lit(!master && deck.sync)}
            className={`${CHIP} ${armed}`}
          >
            <Tooltip label={tr('editor.matchingMixSync')} />
            Sync
          </button>
          <button
            type="button"
            data-testid="mix-master"
            aria-pressed={master}
            aria-label={tr('editor.matchingMixMaster')}
            onClick={onMaster}
            data-lit={lit(master)}
            className={`${CHIP} ${armed}`}
          >
            <Tooltip label={tr('editor.matchingMixMaster')} />
            Master
          </button>
        </div>
      </div>
      <div
        data-testid={`mix-head-time-${id}`}
        style={{ minWidth: '7ch' }}
        className="flex shrink-0 flex-col items-end tabular-nums"
      >
        <span className="h-5 text-base leading-5 font-semibold text-fg">
          {loaded && (
            <AtHead head={head} of={atMs}>
              {(playheadMs) => {
                // djay's clock: minutes and seconds large, the tenths small after them.
                const clock = cueClock(deck.durationMs - playheadMs)
                const dot = clock.lastIndexOf('.')
                return (
                  <span data-testid="mix-remaining">
                    −{clock.slice(0, dot)}
                    <span data-testid="mix-remaining-tenths" className="text-xs font-medium">
                      {clock.slice(dot)}
                    </span>
                  </span>
                )
              }}
            </AtHead>
          )}
        </span>
        <span className="h-4 text-xs leading-4 text-fg-dim">
          {loaded && <span data-testid="mix-duration">{formatTime(deck.durationMs / 1000)}</span>}
        </span>
      </div>
      <span
        data-testid={`mix-head-rule-${id}`}
        aria-hidden="true"
        // It stands in the gap between the time and the key and takes no width of its own,
        // on whole pixels so it is drawn sharp: 11 px more narrowed the title at 1080 px.
        className="-mr-[5px] -ml-[6px] h-8 w-px shrink-0 bg-[var(--color-line)]"
      />
      {/* Where djay puts KEY: the key large, in the fit's colour on B, its lock under it. */}
      <div className="flex w-16 shrink-0 flex-col items-center gap-0.5">
        <span className="flex h-5 items-center text-base leading-5 font-semibold">
          {track?.key && (
            <span
              data-testid="mix-key"
              data-fits={hint === null ? undefined : hint === 'fits'}
              className={
                hint === 'fits'
                  ? 'text-[var(--color-good-label)]'
                  : hint === 'clashes'
                    ? 'text-[var(--color-warn-label)]'
                    : 'text-fg'
              }
            >
              {keyIn(track.key, keyNotation)}
            </span>
          )}
          {hint && (
            <span data-testid="mix-key-hint" data-fits={hint === 'fits'} className="sr-only">
              {tr(hint === 'fits' ? 'editor.matchingMixFits' : 'editor.matchingMixClashes')}
            </span>
          )}
        </span>
        <button
          type="button"
          data-testid="mix-key-lock"
          aria-pressed={deck.keyLock}
          aria-label={tr('editor.matchingMixKeyLock')}
          onClick={() => deck.setKeyLock(!deck.keyLock)}
          data-lit={lit(deck.keyLock)}
          className={`press relative flex h-[18px] max-w-full items-center gap-1 rounded-[5px] bg-[var(--color-panel-2)] px-1.5 text-label font-semibold hover:bg-[var(--color-hover)] ${MUTED} ${armed}`}
        >
          <Tooltip label={tr('editor.matchingMixKeyLock')} />
          {deck.keyLock ? (
            <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          ) : (
            <LockOpen className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{tr('player.keyLock')}</span>
        </button>
      </div>
    </div>
  )
  const overview = (
    <div
      data-testid={`mix-overview-${id}`}
      // Thin and edge to edge, as djay's, its cues small triangles over the wave.
      className="relative h-7 shrink-0 overflow-hidden"
    >
      {analysed ? (
        <>
          <CueWave
            strip
            wave={view.wave}
            grid={deck.grid}
            durationMs={deck.durationMs}
            cues={view.cues}
            detail={view.words}
            head={head}
            viewOf={(ms) => detailWindow(view.beats, ms, zoom)}
            onSeek={view.seek}
            onSelect={(key) => {
              const at = view.cues.find((c) => c.key === key)
              if (at) view.seek(at.ms)
            }}
          />
          <Played head={head} durationMs={deck.durationMs} />
        </>
      ) : (
        loading && <WaveformSkeleton testid="mix-skeleton-overview" />
      )}
    </div>
  )
  // A to H read like text on both decks: Vicent looks for B after A, never mirrored.
  const cues = (
    <div data-testid={`mix-cues-${id}`} className="grid h-6 shrink-0 grid-cols-8 gap-0.5">
      {HOT_KINDS.map((kind, index) => {
        const hot = view.cues.find((c) => c.kind === kind)
        const name = hot ? deck.cues.find((c) => c.kind === kind)?.name : undefined
        const padLetter = cueLetter(kind)
        const at = hot ? formatTime(hot.ms / 1000) : ''
        return (
          <button
            key={kind}
            type="button"
            data-testid={`mix-pad-${padLetter}`}
            data-set={hot ? 'true' : 'false'}
            aria-label={tr('editor.cues.selectedHot', { letter: padLetter })}
            disabled={!actions.pads[index]}
            onClick={actions.pads[index]}
            className={`press @container flex h-6 min-w-0 items-center gap-1 overflow-hidden rounded bg-[var(--color-panel-2)] px-1 text-left text-label leading-none disabled:opacity-40 ${
              hot ? 'text-fg hover:bg-[var(--color-hover)]' : ''
            }`}
          >
            {/* A cell is too narrow for the cue's name: it is said on hover, with the time. */}
            {hot && <Tooltip label={name ? `${name} · ${at}` : at} />}
            <span
              style={
                hot
                  ? { backgroundColor: hotCueColor(hot.color), color: PAD_LETTER_COLOR }
                  : undefined
              }
              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-label font-semibold ${
                hot ? '' : 'text-[var(--color-fg-faint)]'
              }`}
            >
              {padLetter}
            </span>
            {/* A narrow cell keeps its letter and colour; the time is still in its tooltip. */}
            {hot && (
              <span className="shrink-0 text-fg-dim tabular-nums @max-[2.75rem]:hidden">{at}</span>
            )}
          </button>
        )
      })}
    </div>
  )
  const lane = (
    <div
      data-testid={`mix-deck-lane-${id}`}
      // Edge to edge and as tall as the deck leaves it, as djay's, on a ground darker than
      // the deck's.
      className="relative grid min-h-0 flex-1 overflow-hidden bg-[var(--color-field)]"
    >
      <Lane
        view={view}
        zoom={zoom}
        onZoom={onZoom}
        testid={`mix-deck-wave-${id}`}
        countdown={false}
      />
      {track && (
        <span
          data-testid="mix-deck-now"
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-0.5 -translate-x-1/2 bg-[var(--color-fg)]"
        />
      )}
      {/* An empty deck says how to load one across its own wave, as djay does: in the head,
          beside the time and the key, the French hint was cut at 1080 px. */}
      {!track && (
        <span className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center px-3">
          <span
            data-testid="mix-deck-empty"
            className="rounded-md bg-[var(--color-field)] px-2 py-1 text-center text-xs text-fg-faint"
          >
            {loadKey ? tr('player.dropHint', { key: loadKey }) : tr('player.dropHintNoKey')}
          </span>
        </span>
      )}
    </div>
  )
  const transport = (
    // djay's transport: each group its own size, spread over the deck with room between them.
    <div
      data-testid={`mix-transport-${id}`}
      className="flex shrink-0 items-start justify-between gap-1.5"
    >
      <Named>
        <DeckPlay letter={letter} playing={deck.playing} onClick={actions.play} />
      </Named>
      <Named testid="mix-call" label={tr('player.call')}>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            data-testid="mix-cue"
            aria-label={tr('editor.matchingMixCue')}
            aria-disabled={!actions.cue || undefined}
            onClick={actions.cue}
            className={`${FLAT} ${TEXT[letter]} h-7 w-12`}
          >
            <Tooltip label={tr('editor.matchingMixCue')} />
            Cue
          </button>
          <CueCall letter={letter} view={view} />
        </div>
      </Named>
      <Named testid="mix-loop-label" label={tr('editor.matchingMixLoop')}>
        <div className={GROUP}>
          <button
            type="button"
            data-testid="mix-loop-halve"
            aria-label={tr('player.loopHalve')}
            aria-disabled={!halve || undefined}
            onClick={halve}
            className={STEP}
          >
            <Tooltip label={tr('player.loopHalve')} />
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="mix-loop"
            aria-pressed={deck.loopState.on}
            aria-label={tr('editor.matchingMixLoop')}
            aria-disabled={off || undefined}
            onClick={off ? undefined : deck.loop}
            className={`${FLAT} ${ON[letter]} h-7 w-7 text-fg tabular-nums`}
          >
            <Tooltip label={tr('editor.matchingMixLoop')} />
            {deck.loopState.beats}
          </button>
          <button
            type="button"
            data-testid="mix-loop-double"
            aria-label={tr('player.loopDouble')}
            aria-disabled={!double || undefined}
            onClick={double}
            className={STEP}
          >
            <Tooltip label={tr('player.loopDouble')} />
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </Named>
      <Named testid="mix-jump-label" label={`${tr('player.jump')} ${deck.beatJump}`}>
        <div className="flex items-center gap-0.5">
          <div className={GROUP}>
            <button
              type="button"
              data-testid="mix-jump-back"
              aria-label={tr('editor.matchingMixJumpBack')}
              aria-disabled={off || undefined}
              onClick={off ? undefined : moved(() => deck.jump(-deck.beatJump))}
              className={`${STEP} w-7`}
            >
              <Tooltip label={tr('editor.matchingMixJumpBack')} />
              <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-testid="mix-jump-ahead"
              aria-label={tr('editor.matchingMixJumpAhead')}
              aria-disabled={off || undefined}
              onClick={off ? undefined : moved(() => deck.jump(deck.beatJump))}
              className={`${STEP} w-7`}
            >
              <Tooltip label={tr('editor.matchingMixJumpAhead')} />
              <ChevronsRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <SizeSelect
            testid="mix-jump-size"
            label={tr('editor.matchingMixJumpSize')}
            value={deck.beatJump}
            onChange={deck.setBeatJump}
          />
        </div>
      </Named>
    </div>
  )
  const stack = (
    <div
      data-testid={`mix-stack-${id}`}
      // The deck's own wave takes what the rest leaves of it.
      style={{ height }}
      className="col-start-1 row-start-1 flex min-w-0 flex-col gap-1"
    >
      {heading}
      <span
        data-testid={`mix-head-line-${id}`}
        aria-hidden="true"
        className="h-px shrink-0 bg-[var(--color-line)]"
      />
      {overview}
      {cues}
      {lane}
      {transport}
    </div>
  )
  // A and B are laid out alike, as djay's: Vicent finds every control of B where he found it on A.
  return (
    <section
      data-testid={`mix-deck-${id}`}
      aria-label={tr('editor.matchingMixDeck', { letter })}
      data-drop-target={rowOver || undefined}
      onDragEnter={(e) => {
        if (heldRow(e)) setRowOver(rowDepth.current.enter())
      }}
      onDragOver={(e) => {
        if (!heldRow(e)) return
        e.preventDefault()
        setRowOver(true)
      }}
      // Every leave counts down, even one the deck would not take: an enter that was not
      // counted only clamps the count at zero, while a skipped leave would keep the ring lit.
      onDragLeave={() => setRowOver(rowDepth.current.leave())}
      onDrop={(e) => {
        setRowOver(rowDepth.current.reset())
        const row = heldRow(e)
        // Finder files let go here after a drag-out that ended elsewhere are an import, left
        // to the window.
        if (!row || !onRow || !ownRowsDropped(e, () => undefined)) return
        e.preventDefault()
        // The window's drop would import the files; the tree's would add them to a playlist.
        e.stopPropagation()
        clearDraggedRows()
        onRow.load(row)
      }}
      className={`row-start-1 grid min-w-0 grid-cols-1 ${
        letter === 'B' ? 'col-start-3' : 'col-start-1'
      }`}
    >
      {stack}
      {/* Where the row lands: the deck's own column washed in its colour over its dimmed
          controls, never the mixer beside it. Its own grid cell, empty but for an absolute
          layer, so showing it moves nothing; the panel takes the drop. */}
      <div aria-hidden="true" className="pointer-events-none relative z-20 col-start-1 row-start-1">
        <div
          data-testid="mix-deck-veil"
          data-over={rowOver}
          style={{ '--veil-tone': TONE[letter], opacity: rowOver ? 1 : 0 } as React.CSSProperties}
          // It stays inside the deck's width: past it, it would spill over the window's edge or
          // the mixer.
          className="deck-veil absolute -inset-y-1.5 inset-x-0 flex items-center justify-center rounded-xl"
        >
          <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-panel)] py-1 pr-3 pl-1.5 text-xs font-semibold text-fg shadow-[var(--shadow-float)]">
            <Badge letter={letter} small />
            {tr('player.dropHere')}
          </span>
        </div>
      </div>
    </section>
  )
}

const SILENT: readonly [number, number] = [0, 0]

const ZONE_COLOR: Record<VuZone, string> = {
  green: 'data-on:bg-[var(--color-good)] data-peak:bg-[var(--color-good)]',
  amber: 'data-on:bg-[var(--color-warn)] data-peak:bg-[var(--color-warn)]',
  red: 'data-on:bg-[var(--color-danger)] data-peak:bg-[var(--color-danger)]',
}

function paintSide(el: Element | null, n: Needle): void {
  if (!el) return
  const lit = litOfNeedle(n)
  const peak = peakSegmentOf(n)
  for (let i = 0; i < VU_SEGMENTS; i++) {
    const segment = el.children[i]
    segment.toggleAttribute('data-on', i < lit)
    segment.toggleAttribute('data-peak', i === peak)
  }
}

// Painted straight from the analyser every frame while the deck plays, and after it stops
// only until the bars have fallen: a quiet meter draws no frames.
function Meter({ letter, deck }: { letter: Letter; deck: MixDeckControls }): React.JSX.Element {
  const id = letter.toLowerCase()
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(deck)
  latest.current = deck
  const frame = useRef<number | null>(null)
  const [needles] = useState(() => [needle(), needle()] as const)
  const playing = deck.playing
  useEffect(() => {
    const tick = (now: number): void => {
      const [left, right] = needles
      const [l, r] = latest.current.playing ? latest.current.levels() : SILENT
      ride(left, l, now)
      ride(right, r, now)
      paintSide(ref.current?.children[0] ?? null, left)
      paintSide(ref.current?.children[1] ?? null, right)
      frame.current =
        latest.current.playing || !resting(left) || !resting(right)
          ? requestAnimationFrame(tick)
          : null
    }
    if (playing && frame.current === null) frame.current = requestAnimationFrame(tick)
  }, [playing, needles])
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    },
    [],
  )
  return (
    <div ref={ref} data-testid={`mix-meter-${id}`} aria-hidden="true" className="flex w-2 gap-px">
      {(['l', 'r'] as const).map((side) => (
        <div
          key={side}
          data-testid={`mix-meter-${id}-${side}`}
          className="flex min-w-0 flex-1 flex-col-reverse gap-px"
        >
          {Array.from({ length: VU_SEGMENTS }, (_, i) => {
            const zone = zoneOf(i)
            return (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the segments are a fixed ladder, each its own place.
                key={i}
                data-zone={zone}
                className={`min-h-0 flex-1 rounded-[1px] bg-[var(--color-line)] ${ZONE_COLOR[zone]}`}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

// djay's channel: Trim over the meter on the outside, Hi, Mid and Low over the fader on the
// inside, by the line between A and B. The meter and the fader share the lower row, so they
// stand level.
function Channel({
  letter,
  deck,
  compact,
}: {
  letter: Letter
  deck: MixDeckControls
  compact: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const id = letter.toLowerCase()
  const grabbed = useGrabbedRange({
    min: 0,
    max: 100,
    thumbPx: THUMB_PX.channel,
    axis: 'y',
    flip: true,
    onValue: (v) => deck.setFader(v / 100),
  })
  const knob = (
    knob: string,
    label: string,
    value: number,
    set: (v: number) => void,
    top: number,
  ) => (
    <Knob
      key={knob}
      testid={`mix-knob-${id}-${knob}`}
      label={label}
      name={tr('editor.matchingMixOnDeck', { control: label, letter })}
      value={value}
      topDb={top}
      // Under 980 px the knobs give 4 px each to the channel fader and meter below them.
      size={compact ? 24 : 28}
      onChange={set}
    />
  )
  const outer = (
    <div
      key="outer"
      data-testid={`mix-channel-outer-${id}`}
      className="row-span-2 grid grid-rows-subgrid justify-items-center"
    >
      <div className="self-start">{knob('trim', 'Trim', deck.trim, deck.setTrim, TRIM_TOP_DB)}</div>
      <div className="flex min-h-0 justify-center">
        <Meter letter={letter} deck={deck} />
      </div>
    </div>
  )
  const inner = (
    <div
      key="inner"
      data-testid={`mix-channel-inner-${id}`}
      className="row-span-2 grid grid-rows-subgrid justify-items-center"
    >
      <div className="flex flex-col items-center">
        {knob('hi', 'Hi', deck.hi, deck.setHi, EQ_TOP_DB)}
        {knob('mid', 'Mid', deck.mid, deck.setMid, EQ_TOP_DB)}
        {knob('low', 'Low', deck.low, deck.setLow, EQ_TOP_DB)}
      </div>
      <div className="relative flex w-8 min-h-0 justify-center">
        <Ticks testid={`mix-channel-ticks-${id}`} />
        <span className="absolute inset-y-1 w-1 rounded-full bg-[var(--color-line-strong)]" />
        <input
          type="range"
          data-testid={`mix-channel-${id}`}
          min={0}
          max={100}
          value={Math.round(deck.fader * 100)}
          aria-label={tr('editor.matchingMixOnDeck', {
            control: tr('editor.matchingMixChannel'),
            letter,
          })}
          {...grabbed}
          onChange={(e) => deck.setFader(Number(e.target.value) / 100)}
          onDoubleClick={() => deck.setFader(1)}
          style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
          className="mix-range mix-range-vertical mix-range-wide absolute inset-0 h-full w-full cursor-pointer"
        />
      </div>
    </div>
  )
  return (
    <div className="grid grid-cols-[32px_32px] grid-rows-[auto_minmax(0,1fr)] gap-x-2 gap-y-1.5">
      {letter === 'B' ? [inner, outer] : [outer, inner]}
    </div>
  )
}

function Mixer({ mix, compact }: { mix: Decks; compact: boolean }): React.JSX.Element {
  return (
    <div data-testid="mix-mixer" className="flex min-h-0 w-[170px] flex-1 justify-center gap-3">
      <Channel letter="A" deck={mix.a} compact={compact} />
      <span
        data-testid="mix-mixer-rule"
        aria-hidden="true"
        className="w-px self-stretch bg-[var(--color-line)]"
      />
      <Channel letter="B" deck={mix.b} compact={compact} />
    </div>
  )
}

function Crossfader({ mix }: { mix: Decks }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const grabbed = useGrabbedRange({
    min: 0,
    max: 100,
    thumbPx: THUMB_PX.cross,
    axis: 'x',
    onValue: (v) => mix.setFade(v / 100),
  })
  return (
    <label className="flex h-[18px] w-52 shrink-0 items-center gap-2">
      <span aria-hidden="true" className="text-label font-semibold text-[var(--color-accent)]">
        A
      </span>
      <span className="relative flex h-[18px] min-w-0 flex-1 items-center">
        <span className="absolute inset-x-0 h-1 rounded-full bg-[var(--color-line-strong)]" />
        <span className="absolute top-0 left-1/2 h-full w-px bg-[var(--color-fg-faint)]" />
        <input
          type="range"
          data-testid="mix-fader"
          min={0}
          max={100}
          value={Math.round(mix.fade * 100)}
          aria-label={tr('editor.matchingMixFader')}
          {...grabbed}
          onChange={(e) => mix.setFade(Number(e.target.value) / 100)}
          onDoubleClick={() => mix.setFade(0.5)}
          className="mix-range relative h-[18px] w-full cursor-pointer"
        />
      </span>
      <span aria-hidden="true" className="text-label font-semibold text-[var(--color-warn-label)]">
        B
      </span>
    </label>
  )
}

// The pair is A and B together, so it is saved from between them, with the track on B.
function SavePair({
  track,
  off,
  onSave,
}: {
  track: CollectionTrack | undefined
  // Why the pair cannot be saved, while it cannot.
  off?: string
  onSave: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const words = useRef<HTMLSpanElement>(null)
  return (
    <button
      type="button"
      data-testid="mix-save-pair"
      aria-disabled={!track || off !== undefined || undefined}
      aria-description={off}
      onClick={() => {
        if (track && off === undefined) onSave(track)
      }}
      // Dimmed with a reason it still takes the hover, as CoverPicker's do, or the tooltip
      // saying why could never show.
      className={`press relative flex h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--color-panel-2)] px-2.5 text-xs font-semibold text-fg ${
        off
          ? 'cursor-not-allowed opacity-40'
          : 'hover:bg-[var(--color-hover)] aria-disabled:pointer-events-none aria-disabled:opacity-40'
      }`}
    >
      <MatchingIcon size={13} />
      <span ref={words} data-testid="mix-save-pair-label" className="min-w-0 truncate">
        {tr('editor.matchingMixSave')}
      </span>
      <Tooltip
        label={off ?? tr('editor.matchingMixSave')}
        showIf={() =>
          off !== undefined ||
          (words.current !== null && words.current.scrollWidth > words.current.clientWidth)
        }
      />
    </button>
  )
}

// Quantize keeps every jump of both decks on the groove, so it sits over both, in the bar.
function MixQuantize({ mix }: { mix: Decks }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="mix-quantize"
      aria-pressed={mix.quantize}
      aria-label={tr('editor.cues.quantize')}
      onClick={() => mix.setQuantize(!mix.quantize)}
      className={`${TOGGLE} w-7`}
    >
      <Tooltip label={tr('editor.cues.quantize')} />
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M4 4v16M10 4v16M16 4v16M22 4v16" />
      </svg>
    </button>
  )
}

const OWN_RETURN = 'button, a, [role="button"], [role="option"]'

// Space and Return start or stop both decks, to hear the blend, while each deck's ▶ stays its
// own. The list is in view under the decks and is how the next track is found, so it keeps
// its keys and every control keeps its Return. rekordbox's Performance keys press each deck's
// PLAY, CUE, SYNC and first four pads.
function useMixKeys(mix: Decks, a: DeckActions, b: DeckActions): void {
  const both = useRef(() => {})
  both.current = () => {
    if (mix.a.playing || mix.b.playing) {
      mix.a.pause()
      mix.b.pause()
    } else {
      mix.a.play()
      mix.b.play()
    }
  }
  const decks = useRef({ a, b })
  decks.current = { a, b }
  useEffect(() => {
    // Held, Space would start and stop the blend many times a second.
    const play = (ctx: ClaimContext) => {
      if (!ctx.repeat) both.current()
    }
    const press =
      (letter: 'a' | 'b', pick: (actions: DeckActions) => (() => void) | undefined) => () =>
        pick(decks.current[letter])?.()
    const keys = Object.fromEntries(
      (['a', 'b'] as const).flatMap((letter) => [
        [`player-${letter}-play`, press(letter, (d) => d.play)],
        [`player-${letter}-cue`, press(letter, (d) => d.cue)],
        [`player-${letter}-sync`, press(letter, (d) => d.sync)],
        ...(['a', 'b', 'c', 'd'] as const).map(
          (pad, index) =>
            [`player-${letter}-pad-${pad}`, press(letter, (d) => d.pads[index])] as const,
        ),
      ]),
    )
    const release = claimKeys({ play, ...keys }, { over: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      if (e.isComposing) return
      const at = e.target instanceof Element ? e.target : null
      if (isTypingTarget(at as HTMLElement | null)) return
      if (at?.closest?.(OWN_RETURN)) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) both.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      release()
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])
}

// The player's mix: both zoomed waves stacked edge to edge on top so the beats stand one above
// the other, and the two decks below them laid out alike, A on the left and B on the right, with
// the mixer between them. Only loading a track changes them.
export function MixDecks({
  mix,
  onSave,
  edit = {},
  rows,
  loadKeys,
  compact,
  short = false,
}: {
  mix: Decks
  onSave?: (track: CollectionTrack) => void
  edit?: { a?: () => void; b?: () => void }
  rows?: RowDrop
  loadKeys?: { a: string; b: string }
  compact: boolean
  short?: boolean
}): React.JSX.Element {
  // Both decks show the same number of bars: with sync B's bars last as long as A's, so
  // their beats stand one above the other.
  const [zoom, setZoom] = useState<number>(DEFAULT_ZOOM_BARS)
  const onZoom = (dir: 'in' | 'out') => setZoom((z) => zoomStep(z, dir))
  const a = useDeckView('A', mix.a, mix.a.track ?? undefined)
  const b = useDeckView('B', mix.b, mix.b.track ?? undefined)
  const { t: tr } = useTranslation()
  // A pair is kept in one library: tracks from two programs make none.
  const otherPrograms =
    !!mix.a.track && !!mix.b.track && mix.a.track.program !== mix.b.track.program
  const actionsA = deckActions(a, mix.master === 'a')
  const actionsB = deckActions(b, mix.master === 'b')
  useMixKeys(mix, actionsA, actionsB)
  const deckHeight = deckHeightOf(compact, short)
  // Nothing stops the decks when the view goes: they play on in Lista, where the toolbar's
  // pill says so and stops them, so the DJ edits a track there without breaking the blend.
  return (
    <div
      data-testid="mix-decks"
      data-compact={compact || undefined}
      className="flex min-h-0 flex-1 flex-col"
    >
      {!short && (
        <div
          data-testid="mix-lanes"
          style={{ gridTemplateRows: laneRowsOf(compact) }}
          className={LANES_CLASS}
        >
          <Lane view={a} zoom={zoom} onZoom={onZoom} />
          <Lane view={b} zoom={zoom} onZoom={onZoom} />
          <span
            data-testid="mix-now"
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-0.5 -translate-x-1/2 bg-[var(--color-fg)]"
          >
            <span className="absolute top-0 left-1/2 -translate-x-1/2 border-x-[6px] border-t-8 border-x-transparent border-t-[var(--color-fg)]" />
            <span className="absolute bottom-0 left-1/2 -translate-x-1/2 border-x-[6px] border-b-8 border-x-transparent border-b-[var(--color-fg)]" />
          </span>
        </div>
      )}
      <div data-testid="mix-deck-row" className={DECK_ROW_CLASS}>
        <DeckPanel
          view={a}
          actions={actionsA}
          zoom={zoom}
          onZoom={onZoom}
          other={b.track}
          master={mix.master === 'a'}
          onMaster={() => mix.setMaster('a')}
          onEdit={edit.a}
          onRow={rows && { takes: rows.takes, load: rows.a }}
          loadKey={loadKeys?.a}
          height={deckHeight}
        />
        <div
          data-testid="mix-center"
          className="relative z-10 col-start-2 row-start-1 flex min-h-0 flex-col gap-1.5"
        >
          {/* Its words never widen the middle, which would narrow the decks in one language
              and not another. */}
          <div className="flex flex-col items-stretch gap-1.5 contain-inline-size">
            {onSave && (
              <SavePair
                track={b.track}
                off={
                  !mix.a.track
                    ? tr('player.needsA')
                    : otherPrograms
                      ? tr('player.otherPrograms')
                      : undefined
                }
                onSave={onSave}
              />
            )}
            {/* What acts on both decks sits between them under the pair, as djay's: the beat
                meter, Quantize and the drops. The drops' pill takes a line of its own, always
                held so nothing moves when it speaks. */}
            <div data-testid="mix-bar" className="flex flex-col gap-1">
              <div data-testid="mix-bar-row" className="flex h-6 items-center gap-2">
                <BeatMeter a={a} b={b} />
                <MixQuantize mix={mix} />
              </div>
              <div className="flex h-6 min-w-0 justify-center">
                <DropsPill a={a} b={b} off={!a.loaded || !b.loaded} onAlign={mix.alignDrops} />
              </div>
            </div>
          </div>
          <Mixer mix={mix} compact={compact} />
        </div>
        <DeckPanel
          view={b}
          actions={actionsB}
          zoom={zoom}
          onZoom={onZoom}
          other={a.track}
          master={mix.master === 'b'}
          onMaster={() => mix.setMaster('b')}
          onEdit={edit.b}
          onRow={rows && { takes: rows.takes, load: rows.b }}
          loadKey={loadKeys?.b}
          height={deckHeight}
        />
      </div>
      {/* The crossfader blends both decks, so it runs under them on a row of its own. */}
      <div data-testid="mix-crossfader" className={CROSSFADER_ROW_CLASS}>
        <Crossfader mix={mix} />
      </div>
    </div>
  )
}

// The player's decks: across the window under the toolbar, over the tab's tree and list.
// Memoized: App draws again on every pick, scroll step and keystroke in the list below.
export const PlayerDecks = memo(function PlayerDecks({
  mix,
  onSave,
  edit,
  rows,
  loadKeys,
}: {
  mix: Decks
  onSave: (track: CollectionTrack) => void
  edit: { a?: () => void; b?: () => void }
  rows?: RowDrop
  loadKeys?: { a: string; b: string }
}): React.JSX.Element {
  const compact = useCompactDecks()
  const short = useShortDecks()
  return (
    <PlayerDecksFrame>
      <MixDecks
        mix={mix}
        compact={compact}
        short={short}
        onSave={onSave}
        edit={edit}
        rows={rows}
        loadKeys={loadKeys}
      />
    </PlayerDecksFrame>
  )
})
