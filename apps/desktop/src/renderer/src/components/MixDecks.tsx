import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleAlert,
  FoldHorizontal,
  Headphones,
  Minus,
  Music2,
  Pause,
  Pencil,
  Play,
  Plus,
  Speaker,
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
import { hotCueColor, padLetterColor } from '../../../shared/rekordboxCueColors'
import type { CollectionTrack, CueWaveColumn } from '../../../shared/types'
import { THUMB_PX, useGrabbedRange } from '../hooks/useGrabbedRange'
import {
  type Beats,
  type MixDecks as Decks,
  type DeckTrack,
  type MixDeckControls,
  type TempoRange,
  UNOPENED_WHY,
} from '../hooks/useMixDecks'
import { useCueWaveDetail, useCueWaveFine, useTrackCues } from '../hooks/useTrackCues'
import { type DetailSource, detailSourceOf } from '../lib/cueDetail'
import {
  DEFAULT_ZOOM_BARS,
  detailWindow,
  type Playhead,
  playheadStore,
  remainingClock,
  zoomStep,
} from '../lib/cuePlayhead'
import { cueProgramOf } from '../lib/cuePrograms'
import { createDragDepth } from '../lib/dragDepth'
import { formatTime } from '../lib/duration'
import { MENU_SURFACE } from '../lib/floatSurface'
import { isTypingTarget } from '../lib/keymap'
import { barBeat, keyHint, ON_CALL_BEATS } from '../lib/mixTest'
import { formatFixed } from '../lib/numberFormat'
import {
  carriesOnlyFiles,
  clearDraggedRows,
  grabbedRow,
  ownRowsDropped,
  setDraggedDeckTrack,
} from '../lib/reorderDrag'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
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
import { CueWave, type WaveCue } from './CueWave'
import { CueWaveDetail, CueZoom } from './CueWaveDetail'
import { Knob } from './Knob'
import {
  DECK_ROW_CLASS,
  deckHeightOf,
  deckRowsOf,
  LANES_CLASS,
  laneRowsOf,
  PHONES_DECK_COLUMNS,
  PHONES_PX,
  PlayerDecksFrame,
  TEMPO_COLUMN_PX,
  TRANSPORT_ROW_PX,
  useCompactDecks,
  useShortDecks,
  useTinyDecks,
} from './PlayerDecksFrame'
import { Select } from './Select'
import { MatchingIcon } from './SourceIcons'
import { useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'
import { TrackCover } from './TrackCover'
import { UnanalyzedRing } from './UnanalyzedRing'
import { ViewMenu } from './ViewMenu'
import { WaveformSkeleton } from './WaveformSkeleton'

// After a jump or a seek the deck lands once its file has answered; the playhead keeps
// reading it this long, then stops so an idle mix keeps no frame loop awake.
const SETTLE_MS = 500
const BEAT_SIZES: Beats[] = [1, 2, 4, 8, 16, 32]
const MEMORY_KIND = 0
const RANGES = ['6', '10', '16'] as const
// A CDJ-3000's finest pitch step at ±10 %.
const TEMPO_STEP = 0.02
// How near the middle a dragged pitch slider falls into its detent, in % of its range.
const DETENT = 0.01
// The DJM's trim reaches +9 dB and its EQ +6 dB at full right.
const TRIM_TOP_DB = 9
const EQ_TOP_DB = 6
// Two bars of 5 px and the 1 px between them: wide enough to read from across the booth.
const METER_PX = 11
const PHONES_END_PX = 12
// LEVEL starts at three quarters, so a double click puts the headphones back where they began.
const PHONES_LEVEL_REST = 0.75

const STEP =
  'press relative flex h-7 w-5 shrink-0 items-center justify-center rounded-lg text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const GROUP = 'flex h-7 min-w-0 items-center'
// A transport label with no box at rest, Sync included: the hover and the press are what say it
// is a button, and a lit one takes its deck's tint.
const PLAIN =
  'press relative flex min-w-0 items-center justify-center rounded-lg text-xs font-medium hover:bg-[var(--color-hover)] aria-disabled:pointer-events-none aria-disabled:opacity-40'
const MUTED = 'text-fg-muted hover:text-fg'
// The wave's column of a deck's grid: the tempo column takes the other one, on the mixer's side.
const MAIN_COL = { A: 'col-start-1', B: 'col-start-2' } as const
// A control with no box of its own, as djay draws its chevrons and nudges.
const BARE =
  'press relative flex shrink-0 items-center justify-center rounded-md text-fg-muted hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
// MASTER is a small label with no box: faint when off, its deck's colour when on. It keeps the
// chip's size so nothing around it moves.
const CHIP =
  'press relative flex h-[18px] shrink-0 items-center rounded-[5px] px-1.5 text-label font-semibold text-[var(--color-fg-faint)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const TOGGLE_BASE =
  'press relative flex h-7 shrink-0 items-center justify-center rounded-md text-label font-semibold text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40'
const TOGGLE = `${TOGGLE_BASE} aria-pressed:text-[var(--color-accent)]`
const BADGE = {
  A: 'bg-[var(--color-accent)]',
  B: 'bg-[var(--color-warn)]',
} as const
const ON = {
  A: 'aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]',
  B: 'aria-pressed:bg-[var(--color-warn)]/15 aria-pressed:text-[var(--color-warn-label)]',
} as const
// A lit button says so by its deck's colour alone, with no fill.
const ARMED = {
  A: 'aria-pressed:text-[var(--color-accent)]',
  B: 'aria-pressed:text-[var(--color-warn-label)]',
} as const
const HELD = {
  A: 'active:bg-[var(--color-accent-soft)] active:text-[var(--color-accent)]',
  B: 'active:bg-[var(--color-warn)]/15 active:text-[var(--color-warn-label)]',
} as const
// A loop going round is tinted on the waves in its deck's colour, the one its lit Loop takes.
const LOOP_TINT = { A: 'var(--color-accent)', B: 'var(--color-warn-label)' } as const
const loopOn = ({ letter, deck }: DeckView) =>
  deck.loopState.on
    ? { startMs: deck.loopState.startMs, endMs: deck.loopState.endMs, color: LOOP_TINT[letter] }
    : undefined
const TEXT = { A: 'text-[var(--color-accent)]', B: 'text-[var(--color-warn-label)]' } as const
const RING = { A: 'var(--color-accent)', B: 'var(--color-warn-label)' } as const
const TONE = { A: 'var(--color-accent)', B: 'var(--color-warn)' } as const
// The headphones' CUE has a border at rest and fills in its deck's colour when lit, so which
// decks are in the DJ's ears reads across the booth.
const PHONES_CUE =
  'press relative flex w-10 shrink-0 items-center justify-center rounded-[5px] border border-[var(--color-line-strong)] text-label font-semibold text-fg-muted hover:text-fg'
const PHONES_CUE_ON = {
  A: 'aria-pressed:border-[var(--color-accent)] aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]',
  B: 'aria-pressed:border-[var(--color-warn-label)] aria-pressed:bg-[var(--color-warn)]/15 aria-pressed:text-[var(--color-warn-label)]',
} as const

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
  track: DeckTrack | undefined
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
  seek: (ms: number, exact?: boolean) => void
  moved: (fn: () => void) => () => void
}

function useDeckView(letter: Letter, deck: MixDeckControls, track?: DeckTrack): DeckView {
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
    loading:
      deck.measuring ||
      (track !== undefined && !loaded && (read === undefined || (read?.durationMs ?? 0) > 0)),
    analysed: loaded && deck.grid.length > 0,
    wave,
    words,
    source: detailSourceOf({ fine, words, wave, durationMs: deck.durationMs }),
    beats,
    cues,
    seek: (ms, exact) => {
      // A move the deck does not take, past what is decoded, drawn at once jumped there and back.
      const taken = exact ? deck.seek(ms, true) : deck.seek(ms)
      if (!taken) return
      head.set(ms)
      wake()
    },
    moved: (fn) => () => {
      fn()
      wake()
    },
  }
}

function Badge({ letter }: { letter: Letter }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded text-label font-semibold text-[var(--color-on-accent)] ${BADGE[letter]}`}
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
}: {
  view: DeckView
  zoom: number
  onZoom: (dir: 'in' | 'out') => void
  testid?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { deck, track, head, analysed, loading, loaded } = view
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
        {analysed ? (
          <div
            data-testid="mix-wave-fade"
            data-shown={shown}
            style={{ opacity: shown ? 1 : 0, transitionProperty: shown ? undefined : 'none' }}
            className="flex min-h-0 flex-1 flex-col transition-opacity duration-120 motion-reduce:transition-none"
          >
            <CueWaveDetail
              source={view.source}
              grid={deck.grid}
              cues={view.cues}
              selected={null}
              head={head}
              playing={deck.playing}
              bars={zoom}
              quantize="beat"
              onScrub={view.seek}
              placeFrom={deck.placement}
              onZoom={onZoom}
              fit
              barNumbers
              loop={loopOn(view)}
            />
          </div>
        ) : loading ? (
          <WaveformSkeleton testid="mix-skeleton-detail" />
        ) : (
          loaded &&
          track && (
            <p
              data-testid="mix-not-analysed"
              data-plate="opaque"
              // Above the line for now, which crosses the lane at the middle where this sentence is
              // centred, and opaque so the line does not strike through it.
              className="m-auto rounded-md px-2 py-1 text-xs text-[var(--color-fg-faint)] data-[plate=opaque]:relative data-[plate=opaque]:z-40 data-[plate=opaque]:bg-[var(--color-field)]"
            >
              {tr('cueWave.notAnalysed', { program: LIBRARY_NAME[track.program] })}
            </p>
          )
        )}
      </div>
    </div>
  )
}

// Lines the drops up: where the two next drops meet is for the DJ's ear, so it speaks only as
// an icon. With a deck empty there is nothing to line up: the button stays in its place,
// dimmed.
function AlignDrops({ off, onAlign }: { off: boolean; onAlign: () => void }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const lineUp = tr('editor.matchingMixLineUp')
  return (
    <button
      type="button"
      data-testid="mix-drops"
      aria-label={lineUp}
      aria-disabled={off || undefined}
      onClick={off ? undefined : onAlign}
      className={`${TOGGLE_BASE} w-7`}
    >
      <Tooltip label={lineUp} />
      <FoldHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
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

// Spans the room it is given in the middle, between the pair and Quantize. It reads the playheads itself, so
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

// djay's clock: minutes and seconds large, the tenths small after them. Its text is written
// straight from the playhead, so the ten changes a second draw no component.
function Remaining({
  head,
  durationMs,
}: {
  head: Playhead
  durationMs: number
}): React.JSX.Element {
  const whole = useRef<HTMLSpanElement>(null)
  const tenths = useRef<HTMLSpanElement>(null)
  const split = (): [string, string] => {
    const clock = remainingClock(durationMs - head.get())
    const dot = clock.lastIndexOf('.')
    return [clock.slice(0, dot), clock.slice(dot)]
  }
  const [wholeText, tenthsText] = split()
  useLayoutEffect(() => {
    const paint = (): void => {
      const [w, t] = split()
      if (whole.current && whole.current.textContent !== w) whole.current.textContent = w
      if (tenths.current && tenths.current.textContent !== t) tenths.current.textContent = t
    }
    paint()
    return head.subscribe(paint)
  })
  return (
    <span data-testid="mix-remaining">
      −<span ref={whole}>{wholeText}</span>
      <span ref={tenths} data-testid="mix-remaining-tenths" className="text-xs font-medium">
        {tenthsText}
      </span>
    </span>
  )
}

// The overview's played part, dimmed as rekordbox does, painted straight from the playhead.
function Played({ head, durationMs }: { head: Playhead; durationMs: number }): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const paint = (): void => {
      if (ref.current)
        ref.current.style.transform = `scaleX(${Math.min(1, head.get() / Math.max(durationMs, 1))})`
    }
    paint()
    return head.subscribe(paint)
  }, [head, durationMs])
  return (
    <span
      ref={ref}
      data-testid="mix-played"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 origin-left bg-[var(--color-panel)]/50 will-change-transform"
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
  // The size reads in the middle of its arrows, as the loop's does; its menu opens from it.
  return (
    <Select
      testid={testid}
      label={label}
      plain
      portal
      value={String(value)}
      options={BEAT_SIZES.map((n) => ({
        value: String(n),
        label: tr('editor.matchingMixBeats', { count: n }),
        short: String(n),
      }))}
      onChange={(v) => onChange(Number(v) as Beats)}
    />
  )
}

// A fader's scale, as djay draws it: thin marks across its track, from one end to the other.
function Ticks({ testid, axis = 'y' }: { testid: string; axis?: 'x' | 'y' }): React.JSX.Element {
  const across = axis === 'y'
  return (
    <span
      data-testid={testid}
      aria-hidden="true"
      className={`pointer-events-none absolute flex justify-between ${
        across ? 'inset-x-0 inset-y-1 flex-col' : 'inset-x-1 inset-y-0 flex-row'
      }`}
    >
      {Array.from({ length: 11 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed scale, each its own place.
          key={i}
          className={`self-center bg-[var(--color-line-strong)] ${
            across ? `h-px ${i === 5 ? 'w-full' : 'w-3/4'}` : `w-px ${i === 5 ? 'h-full' : 'h-3/4'}`
          }`}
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
    thumbPx: THUMB_PX.upright,
    axis: 'y',
    onValue: (pct) => deck.setTempo(Math.abs(pct) < deck.range * DETENT ? 0 : pct),
  })
  const at = (deck.tempo / deck.range) * 50
  return (
    <div className="relative flex min-w-0 flex-1 justify-center self-stretch">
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
        style={{ writingMode: 'vertical-lr', '--cap-tone': TONE[letter] } as React.CSSProperties}
        // As wide as its cap and centred: a wider upright range draws its cap at its start
        // edge, off the rail.
        className="mix-range mix-range-vertical mix-range-tempo absolute inset-y-0 left-1/2 h-full w-10 -translate-x-1/2 cursor-pointer"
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
      className={`${BARE} ${HELD[letter]} h-7 flex-1 touch-none`}
    >
      <Tooltip label={label} />
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

// The range's menu, opened from the ▾ beside the pitch: the range is set once per mix, so it
// stays out of the column the rest of the time.
function RangeMenu({ letter, deck }: { letter: Letter; deck: MixDeckControls }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const id = letter.toLowerCase()
  const label = tr('editor.matchingMixRange')
  const held = `${label} ±${deck.range}`
  const menu = useSplitMenu()
  const { open, menuRef } = menu
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
  }, [open, menuRef])
  return (
    <fieldset
      // Escape from the toggle closes it too, and so does focus going anywhere else. The menu
      // takes the focus itself (tabIndex -1) when a click lands on its padding, so that click
      // is not focus leaving.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open || menuRef.current?.contains(e.target as Node)) return
        e.preventDefault()
        e.stopPropagation()
        menu.setOpen(false)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) menu.setOpen(false)
      }}
      className="m-0 min-w-0 shrink-0 border-0 p-0"
    >
      <div ref={menu.ref} className="relative flex items-center">
        <button
          type="button"
          ref={menu.toggleRef}
          data-testid="mix-pitch-menu"
          aria-label={held}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => menu.setOpen((v) => !v)}
          className={`${BARE} h-[18px] w-4 hover:bg-[var(--color-hover)]`}
        >
          <Tooltip label={held} />
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        </button>
        {open && (
          <div
            ref={menuRef}
            role="dialog"
            aria-label={label}
            data-testid={`mix-range-menu-${id}`}
            data-bare={menu.keyed}
            // Unlayered, .animate-pop-flat would win over a utility's duration.
            style={{ animationDuration: 'var(--duration-fast)' }}
            tabIndex={-1}
            onKeyDown={menu.onMenuKeyDown}
            // Its right edge on the ▾'s: it opens towards the left, where both columns, which
            // stand on the mixer's side of their decks, have room.
            className={`${MENU_SURFACE} animate-pop-flat absolute top-full right-0 z-50 mt-1.5 origin-top-right`}
          >
            <fieldset
              data-testid="mix-range"
              aria-label={label}
              className="m-0 flex min-w-0 gap-0.5 border-0 p-0"
            >
              {RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  data-testid={`mix-range-option-${range}`}
                  aria-pressed={deck.range === Number(range)}
                  onClick={() => deck.setRange(Number(range) as TempoRange)}
                  className={`${PLAIN} ${MUTED} ${ON[letter]} h-6 px-1.5 tabular-nums`}
                >
                  ±{range}
                </button>
              ))}
            </fieldset>
          </div>
        )}
      </div>
    </fieldset>
  )
}

// djay's tempo column, on the mixer's side of each deck and as tall as the deck and its transport row:
// SYNC level with the header, then the tempo and the pitch, MASTER, the fader with the centre
// marked and the key lock beside it, and the nudges level with the transport buttons.
function TempoColumn({
  view,
  actions,
  master,
  onMaster,
  keys,
}: {
  view: DeckView
  actions: DeckActions
  master: boolean
  onMaster: () => void
  keys?: Record<string, string>
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { letter, deck, track } = view
  const id = letter.toLowerCase()
  const pitch = deck.pitch
  // Without a BPM there is no tempo to read, so a track says so with a dash and an empty deck
  // keeps its slot blank; the fader and its range still work, as the rate is 1 + tempo / 100.
  const noBpm = track !== undefined && deck.liveBpm === undefined
  // With no track loaded Sync keeps its colour but not the fill, because the fill says a track
  // plays that way.
  const armed = track ? ON[letter] : ARMED[letter]
  const provisionalNote = track
    ? tr('cueWave.provisionalGrid', { program: LIBRARY_NAME[track.program] })
    : ''
  const lit = (pressed: boolean) => (pressed ? (track ? 'fill' : 'text') : undefined)
  return (
    <div
      data-testid={`mix-tempo-column-${id}`}
      data-side={letter === 'B' ? 'left' : 'right'}
      className={`${letter === 'B' ? 'col-start-1' : 'col-start-2'} row-span-2 row-start-1 flex min-h-0 min-w-0 flex-col items-center gap-1`}
    >
      <button
        type="button"
        data-testid="mix-sync"
        aria-pressed={!master && deck.sync}
        aria-disabled={!actions.sync || undefined}
        aria-label={tr('editor.matchingMixSync')}
        onClick={actions.sync}
        data-lit={lit(!master && deck.sync)}
        className={`${PLAIN} ${MUTED} ${armed} h-[30px] w-16 shrink-0`}
      >
        <Tooltip
          label={tr('editor.matchingMixSync')}
          hint={keys?.[`player-${id}-sync`] || undefined}
        />
        Sync
      </button>
      <Slot
        testid="mix-bpm"
        widest={formatFixed(888.8, 1, i18n.language)}
        className="relative justify-items-center text-xl leading-6 font-semibold tracking-[-0.02em] text-fg"
      >
        {deck.liveBpm !== undefined && (
          <span data-testid="mix-bpm" className="col-start-1 row-start-1">
            {formatFixed(deck.liveBpm, 1, i18n.language)}
          </span>
        )}
        {noBpm && (
          <span data-testid="mix-bpm" className="col-start-1 row-start-1">
            –
          </span>
        )}
        {/* Taken out of the flow and always there, ring or no ring, so the tempo never moves when
            the mark comes or goes. It stands on the mixer's side of the tempo, mirrored for B. */}
        <span
          data-testid={`deck-${id}-provisional-slot`}
          data-side={letter === 'B' ? 'left' : 'right'}
          className={`absolute top-1/2 flex h-3 w-3 -translate-y-1/2 items-center justify-center ${letter === 'B' ? 'right-full mr-0.5' : 'left-full ml-0.5'}`}
        >
          {deck.provisional && track && (
            <span
              data-testid={`deck-${id}-provisional`}
              role="img"
              aria-label={provisionalNote}
              className="flex"
            >
              <UnanalyzedRing className="h-3 w-3" aria-hidden="true" />
              <Tooltip label={provisionalNote} scope="dot" />
            </span>
          )}
        </span>
      </Slot>
      <div className="flex shrink-0 items-center">
        <Slot
          testid="mix-pitch"
          widest={tr('editor.matchingMixPitch', {
            pitch: `+${formatFixed(88.88, 2, i18n.language)}`,
          })}
          className="h-[18px] items-center justify-items-end text-label leading-4 text-fg-dim"
        >
          {deck.liveBpm !== undefined && (
            <span data-testid="mix-pitch" className="col-start-1 row-start-1">
              {tr('editor.matchingMixPitch', {
                pitch: `${pitch >= 0.005 ? '+' : pitch <= -0.005 ? '−' : ''}${formatFixed(Math.abs(pitch), 2, i18n.language)}`,
              })}
            </span>
          )}
        </Slot>
        <RangeMenu letter={letter} deck={deck} />
      </div>
      <button
        type="button"
        data-testid="mix-master"
        aria-pressed={master}
        aria-label={tr('editor.matchingMixMaster')}
        onClick={onMaster}
        data-lit={master ? 'text' : undefined}
        className={`${CHIP} ${ARMED[letter]}`}
      >
        <Tooltip label={tr('editor.matchingMixMaster')} />
        Master
      </button>
      <div className="flex min-h-0 flex-1 self-stretch">
        <span
          data-testid={`mix-tempo-centre-${id}`}
          aria-hidden="true"
          // The dot and the note keep to narrow gutters: the fader is the column's control and
          // takes the rest, its cap as wide as djay's.
          className="flex w-4 shrink-0 items-center justify-center"
        >
          <span className="h-1 w-1 rounded-full bg-[var(--color-fg-faint)] opacity-60" />
        </span>
        <TempoSlider letter={letter} deck={deck} />
        <span className="flex w-5 shrink-0 items-center justify-center">
          <button
            type="button"
            data-testid="mix-key-lock"
            // A track streamed from its file cannot hold its key: the note shows what is heard,
            // and the DJ's setting waits for the next track that can.
            aria-pressed={deck.keyLock && deck.keyLockAvailable}
            aria-disabled={!deck.keyLockAvailable || undefined}
            aria-label={tr('editor.matchingMixKeyLock')}
            onClick={deck.keyLockAvailable ? () => deck.setKeyLock(!deck.keyLock) : undefined}
            // A bare note in the deck's colour, as djay draws it: a boxed button beside the
            // fader weighed as much as the fader's own cap.
            data-lit={deck.keyLock && deck.keyLockAvailable ? 'text' : undefined}
            className={`${BARE} ${ARMED[letter]} h-5 w-5`}
          >
            <Tooltip label={tr('editor.matchingMixKeyLock')} />
            <Music2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>
      </div>
      <div
        // The same 8 px of air as the transport row's, so the nudges stand level with its buttons.
        style={{ height: TRANSPORT_ROW_PX }}
        className="flex shrink-0 items-start self-stretch pt-2"
      >
        <Nudge letter={letter} deck={deck} dir={-1} />
        <Nudge letter={letter} deck={deck} dir={1} />
      </div>
    </div>
  )
}

function DeckPlay({
  letter,
  playing,
  onClick,
  hint,
}: {
  letter: Letter
  playing: boolean
  // Missing while the deck has nothing to play.
  onClick?: () => void
  hint?: string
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
      // Outlined in the deck's colour, as djay's; an inset ring so the outline adds no width.
      style={{ '--play-ring': RING[letter] } as React.CSSProperties}
      className={`${PLAIN} ${TEXT[letter]} ${HELD[letter]} h-7 w-12 shadow-[inset_0_0_0_1.5px_var(--play-ring)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--play-ring),var(--ring)]`}
    >
      <Tooltip label={tr('editor.cues.play')} hint={hint} />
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
  cueRelease?: () => void
  sync?: () => void
  pads: ((() => void) | undefined)[]
}

// What PLAY, CUE, SYNC and each pad do when pressed, undefined while the control is off. The
// buttons and the player's keys both take them from here, so a key does exactly what its
// button does.
function deckActions(view: DeckView, master: boolean): DeckActions {
  const { deck, loaded, moved } = view
  // Read is not ready: the track's voice may still be decoding, with nothing to sound. PLAY is
  // taken meanwhile and starts the deck once it can sound, as a CDJ's does.
  const ready = loaded && deck.ready
  return {
    play: loaded ? moved(deck.toggle) : undefined,
    cue: ready ? moved(deck.cue) : undefined,
    cueRelease: ready ? moved(deck.cueRelease) : undefined,
    // The master sets the tempo the other follows, so it has nothing to sync to.
    sync: master ? undefined : () => deck.setSync(!deck.sync),
    // A pad pressed while the track decodes was queued and sounded late, whenever it ended. A
    // deck plays while the rest decodes, and a cue past what is decoded has nothing to sound yet:
    // nor up to a beat past it, where the deck lands a hot cue on the other deck's beat.
    pads: HOT_KINDS.map((kind, index) =>
      ready &&
      view.cues.some(
        (c) => c.kind === kind && c.ms + (deck.bpm ? 60_000 / deck.bpm : 0) <= deck.decodedMs,
      )
        ? moved(() => deck.jumpHot(index))
        : undefined,
    ),
  }
}

// CUE is held on a CDJ: down it cues or previews, up it takes the deck back. A press that never
// began (the pointer only leaving) has nothing to let go of.
function CueButton({
  letter,
  actions,
  hint,
}: {
  letter: Letter
  actions: DeckActions
  hint?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const held = useRef(false)
  const press = (): void => {
    if (held.current) return
    held.current = true
    actions.cue?.()
  }
  const release = (): void => {
    if (!held.current) return
    held.current = false
    actions.cueRelease?.()
  }
  return (
    <button
      type="button"
      data-testid="mix-cue"
      aria-label={tr('editor.matchingMixCue')}
      aria-disabled={!actions.cue || undefined}
      onPointerDown={press}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onBlur={release}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        press()
      }}
      onKeyUp={(e) => {
        if (e.key === 'Enter' || e.key === ' ') release()
      }}
      className={`${PLAIN} ${TEXT[letter]} ${HELD[letter]} h-7 w-12`}
    >
      <Tooltip label={tr('editor.matchingMixCueHelp')} hint={hint} />
      Cue
    </button>
  )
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

function DeckPanel({
  view,
  actions,
  zoom,
  onZoom,
  other,
  master,
  onMaster,
  onEdit,
  cover,
  onRow,
  loadKey,
  keys,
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
  // The art its row shows, Music's included, for a file that carries none of its own.
  cover?: string
  onRow?: { takes: (id: string) => boolean; load: (id: string) => void }
  // The key that loads the picked row here, empty when the DJ unbound it.
  loadKey?: string
  // The keys bound to this deck's PLAY, CUE, SYNC and pads, by command id, for the tooltips.
  keys?: Record<string, string>
  // The deck's fixed height: as tall as djay's mixer channel needs, less on a short window.
  height: number
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  const { letter, deck, track, head, loaded, analysed, loading, moved } = view
  // The verdict is B's alone: B is the track being tried against A, so on A it would only
  // say the same thing twice.
  const hint = letter === 'B' && track && other ? keyHint(track.key, other.key) : null
  const id = letter.toLowerCase()
  const titleRef = useRef<HTMLSpanElement>(null)
  const artistRef = useRef<HTMLDivElement>(null)
  // The list row's tooltip: both lines whole, asked for only when the deck cut one of them.
  const cutTip = track && (
    <Tooltip
      label={`${track.title} · ${track.artist || tr('trackList.noArtist')}`}
      showIf={() =>
        [titleRef, artistRef].some(({ current: el }) => !!el && el.scrollWidth > el.clientWidth)
      }
    />
  )
  const keyOf = (name: string): string | undefined => keys?.[`player-${id}-${name}`] || undefined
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
  // A move ahead lands past what the deck plays, up to a beat past its mark as a pad's does: lit
  // only with that beat decoded, or it did nothing. Back lands where the deck has played. The
  // place is read at each render, which every step of the decode brings; the deck refuses what
  // a render too old let through. CALL ahead goes where the deck's own jump goes, the next CALL
  // past the one it stands on; a whole track keeps it on wherever the deck stands, as it always
  // was. A longer loop going round ends further on from where it starts.
  const beatMs = deck.bpm ? 60_000 / deck.bpm : 0
  const decoded = (ms: number) => ms + beatMs <= deck.decodedMs
  const from = deck.placement()
  const loopAt = BEAT_SIZES.indexOf(deck.loopState.beats)
  const halve = loopAt > 0 ? () => deck.setLoopBeats(BEAT_SIZES[loopAt - 1]) : undefined
  const double =
    loopAt < BEAT_SIZES.length - 1 &&
    (!deck.loopState.on || decoded(deck.loopState.startMs + BEAT_SIZES[loopAt + 1] * beatMs))
      ? () => deck.setLoopBeats(BEAT_SIZES[loopAt + 1])
      : undefined
  const heading = (
    <div
      data-testid={`mix-head-${id}`}
      // Under 24 rem of deck the key leaves its own slot and the rule goes, so the title keeps
      // the room: at the window's 1080 px minimum the slot left it 73 px.
      className="group/head grid min-w-0 shrink-0 grid-cols-[auto_auto_minmax(0,1fr)_auto_auto_auto] grid-rows-[2.5rem] items-center gap-x-2.5 @max-[24rem]:grid-cols-[auto_auto_minmax(0,1fr)_auto]"
    >
      {/* The letter is plain text left of the cover, as djay's: a filled square on the cover's
          corner was taken for hot cue A right under it. Its room is held, loaded or empty. */}
      <span
        data-testid={`mix-letter-${id}`}
        aria-hidden="true"
        className={`col-start-1 row-start-1 w-3 text-center text-xs font-semibold ${TEXT[letter]} ${track ? '' : 'opacity-40'}`}
      >
        {letter}
      </span>
      <span className="relative col-start-2 row-start-1 shrink-0">
        <TrackCover
          path={track?.path ?? null}
          url={cover}
          size={40}
          radius={8}
          testid={`mix-cover-${id}`}
        />
      </span>
      {/* The pencil edits the title, so it stands right after it, and the artist under it.
          Grabbed, the title and artist drag the track's file as a row of the list does: onto
          a playlist in the tree, or out to another app. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer drag of the track's file; the keyboard reaches the same playlist edits from the list */}
      <div
        data-testid={`mix-grab-${id}`}
        draggable={track?.path ? true : undefined}
        onDragStart={(e) => {
          if (!track?.path) return
          e.preventDefault()
          window.api.startTrackDrag([track.path])
          setDraggedDeckTrack({
            path: track.path,
            contentId: track.contentId,
            program: track.program,
          })
        }}
        className="col-start-3 row-start-1 flex min-w-0 flex-col justify-center"
      >
        <div data-testid={`mix-title-${id}`} className="flex h-5 min-w-0 items-center gap-1.5">
          {track && (
            <span
              ref={titleRef}
              data-testid={`mix-title-text-${id}`}
              dir="auto"
              className="truncate text-base leading-5 font-semibold text-fg"
            >
              {cutTip}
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
            // On a narrow deck the pencil shows only while the head is hovered or has focus
            // inside it; its room stays, so the title never moves. Only where there is a
            // pointer to hover with: on touch it stays visible, since a tap on an unseen
            // button would edit. A disabled pencil keeps its dimmed look throughout.
            className={`press flex h-5 w-6 shrink-0 items-center justify-center rounded-md text-fg-muted ${
              onEdit
                ? 'hover:bg-[var(--color-hover)] hover:text-fg [@media(hover:hover)]:@max-[24rem]:opacity-0 [@media(hover:hover)]:@max-[24rem]:group-hover/head:opacity-100 [@media(hover:hover)]:@max-[24rem]:group-focus-within/head:opacity-100'
                : 'cursor-not-allowed opacity-40'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={track && !onEdit ? tr('player.editOff') : tr('player.edit')} />
          </button>
        </div>
        <div
          ref={artistRef}
          data-testid={`mix-artist-${id}`}
          dir="auto"
          className="h-4 min-w-0 truncate text-xs leading-4 text-fg-dim"
        >
          {cutTip}
          {track?.artist}
        </div>
      </div>
      <div
        data-testid={`mix-head-time-${id}`}
        // Room for the longest remaining time, −2:12:59.9: 8.05ch measured, 8.25ch held for
        // another font.
        style={{ minWidth: '8.25ch' }}
        className="relative col-start-4 row-start-1 flex shrink-0 flex-col items-end tabular-nums"
      >
        <span className="h-5 text-base leading-5 font-semibold text-fg">
          {loaded && <Remaining head={head} durationMs={deck.durationMs} />}
        </span>
        <span className="flex h-4 items-center justify-end text-xs leading-4 text-fg-dim @max-[24rem]:w-0 @max-[24rem]:min-w-full">
          {loaded && <span data-testid="mix-duration">{formatTime(deck.durationMs / 1000)}</span>}
          {/* This line never sets the block's width when narrow (zero wide, as wide as the
              block): the time sets it, so a long total or a key like 12A spills into the gap
              on its left and the title absorbs it, with no shift on load. */}
          {/* Where djay puts KEY: wide, in a slot of its own after the rule, the key large; narrow,
              after the total time on this line. Held in the time block so one element serves
              both, and out of the flow when wide so it takes no width from the time. */}
          <span className="absolute top-2 left-full ml-2.5 flex h-5 w-12 items-center justify-center text-base leading-5 font-semibold @max-[24rem]:static @max-[24rem]:ml-1 @max-[24rem]:h-4 @max-[24rem]:w-auto @max-[24rem]:text-xs @max-[24rem]:leading-4">
            {track?.key && (
              <>
                <span
                  aria-hidden="true"
                  className="hidden font-normal text-fg-dim @max-[24rem]:inline"
                >
                  ·&nbsp;
                </span>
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
              </>
            )}
            {hint && (
              <span data-testid="mix-key-hint" data-fits={hint === 'fits'} className="sr-only">
                {tr(hint === 'fits' ? 'editor.matchingMixFits' : 'editor.matchingMixClashes')}
              </span>
            )}
          </span>
        </span>
      </div>
      <span
        data-testid={`mix-head-rule-${id}`}
        aria-hidden="true"
        // It stands in the gap between the time and the key and takes no width of its own,
        // on whole pixels so it is drawn sharp: 11 px more narrowed the title at 1080 px.
        className="col-start-5 row-start-1 -mr-[5px] -ml-[6px] h-8 w-px shrink-0 bg-[var(--color-line)] @max-[24rem]:hidden"
      />
      <span
        aria-hidden="true"
        className="col-start-6 row-start-1 w-12 shrink-0 @max-[24rem]:hidden"
      />
    </div>
  )
  const overview = (
    <div
      data-testid={`mix-overview-${id}`}
      // Thin and edge to edge, as djay's, its cues small triangles over the wave.
      className="relative h-7 shrink-0 overflow-hidden"
    >
      {analysed && track ? (
        <>
          <CueWave
            strip
            program={track.program}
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
              if (at) view.seek(at.ms, true)
            }}
          />
          <Played head={head} durationMs={deck.durationMs} />
          {/* A press past what is decoded is not taken (the deck would draw the head there and
              jump back), so that part stays dim until the decode reaches it. */}
          {deck.decodedMs !== Number.POSITIVE_INFINITY && (
            <span
              data-testid="mix-overview-undecoded"
              aria-hidden="true"
              style={{
                left: `${Math.min(100, Math.max(0, (deck.decodedMs / Math.max(deck.durationMs, 1)) * 100))}%`,
                right: 0,
              }}
              className="pointer-events-none absolute inset-y-0 bg-[var(--color-field)]/75"
            />
          )}
          {deck.loopState.on && (
            <span
              data-testid="mix-overview-loop"
              aria-hidden="true"
              style={
                {
                  '--loop': LOOP_TINT[letter],
                  left: `${(deck.loopState.startMs / deck.durationMs) * 100}%`,
                  width: `${((deck.loopState.endMs - deck.loopState.startMs) / deck.durationMs) * 100}%`,
                } as React.CSSProperties
              }
              className="pointer-events-none absolute inset-y-0 border-x border-[var(--loop)] bg-[color-mix(in_srgb,var(--loop)_24%,transparent)]"
            />
          )}
        </>
      ) : (
        loading && <WaveformSkeleton testid="mix-skeleton-overview" />
      )}
    </div>
  )
  // A to H read like text on both decks: Vicent looks for B after A, never mirrored.
  const cues = (
    // The gap between pads is each pad's own transparent edge, not a grid gap: a press that fell
    // in a gap was lost. Pulled out a pixel each side so the row still meets the deck's edges.
    <div data-testid={`mix-cues-${id}`} className="-mx-px grid h-6 shrink-0 grid-cols-8">
      {HOT_KINDS.map((kind, index) => {
        const hot = view.cues.find((c) => c.kind === kind)
        const name = hot ? deck.cues.find((c) => c.kind === kind)?.name : undefined
        const padLetter = cueLetter(kind)
        const at = hot ? formatTime(hot.ms / 1000) : ''
        const withHours = at.split(':').length > 2
        return (
          <button
            key={kind}
            type="button"
            data-testid={`mix-pad-${padLetter}`}
            data-set={hot ? 'true' : 'false'}
            aria-label={tr('editor.cues.selectedHot', { letter: padLetter })}
            disabled={!actions.pads[index]}
            // A pad sounds on the press, as a CDJ's; the click is left to the keyboard (detail 0).
            onMouseDown={(e) => {
              if (e.button === 0) actions.pads[index]?.()
            }}
            onClick={(e) => {
              if (e.detail === 0) actions.pads[index]?.()
            }}
            className={`press @container flex h-6 min-w-0 items-center gap-1 overflow-hidden rounded border-x border-transparent bg-clip-padding px-1 text-left text-label leading-none disabled:opacity-40 ${
              hot
                ? 'bg-[var(--color-panel-2)] text-fg hover:bg-[var(--color-line-strong)]'
                : 'shadow-[inset_0_0_0_1px_var(--color-line)]'
            }`}
          >
            {/* A cell is too narrow for the cue's name: it is said on hover, with the time. */}
            {hot && (
              <Tooltip
                label={name ? `${name} · ${at}` : at}
                hint={index < 4 ? keyOf(`pad-${'abcd'[index]}`) : undefined}
              />
            )}
            <span
              style={
                hot
                  ? {
                      backgroundColor: hotCueColor(hot.color),
                      color: padLetterColor(hotCueColor(hot.color)),
                    }
                  : undefined
              }
              className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-label font-semibold ${
                hot ? '' : 'text-[var(--color-fg-faint)]'
              }`}
            >
              {padLetter}
            </span>
            {/* A narrow cell keeps its letter and colour; the time is still in its tooltip. A time
                with hours is wider (1:00:00 is 42 px and 10:00:00 49.5 px at 11 px, 4.5 rem keeps a margin, beside a 14 px
                letter and a 4 px gap), so it gives its place up sooner than m:ss:
                a time is never shown cut, as 1:00:0 would read as another time. */}
            {hot && (
              <span
                data-testid="mix-pad-time"
                data-hides-under={withHours ? 'hours' : 'minutes'}
                className="shrink-0 text-fg-dim tabular-nums data-[hides-under=hours]:@max-[4.5rem]:hidden data-[hides-under=minutes]:@max-[2.75rem]:hidden"
              >
                {at}
              </span>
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
      <Lane view={view} zoom={zoom} onZoom={onZoom} testid={`mix-deck-wave-${id}`} />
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
          {deck.unopened ? (
            <span
              data-testid="mix-deck-unopened"
              className="flex min-w-0 items-start gap-1.5 rounded-md bg-[var(--color-field)] px-2 py-1 text-xs text-fg-dim"
            >
              <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-danger" aria-hidden="true" />
              <span className="min-w-0">
                <span className="line-clamp-2 break-words text-fg">
                  {tr('player.cannotOpen', { title: deck.unopened.title })}
                </span>
                {tr(UNOPENED_WHY[deck.unopened.why])}
              </span>
            </span>
          ) : (
            <span
              data-testid="mix-deck-empty"
              className="rounded-md bg-[var(--color-field)] px-2 py-1 text-center text-xs text-fg-faint"
            >
              {loadKey ? tr('player.dropHint', { key: loadKey }) : tr('player.dropHintNoKey')}
            </span>
          )}
        </span>
      )}
    </div>
  )
  const marked = loaded && deck.cues.some((c) => c.kind === MEMORY_KIND)
  const nextCall = deck.cues
    .filter((c) => c.kind === MEMORY_KIND)
    .map((c) => c.ms)
    .sort((x, y) => x - y)
    .find((c) => c > from + (ON_CALL_BEATS * 60_000) / (deck.bpm || 120))
  const callAhead =
    marked &&
    (deck.decodedMs === Number.POSITIVE_INFINITY || (nextCall !== undefined && decoded(nextCall)))
  const jumpAhead = analysed && decoded(from + deck.beatJump * beatMs)
  const loopable = analysed && (deck.loopState.on || decoded(from + deck.loopState.beats * beatMs))
  const callStep = (side: 'prev' | 'next') => {
    const dir = side === 'prev' ? -1 : 1
    const label = tr(side === 'prev' ? 'editor.cues.memoryPrev' : 'editor.cues.memoryNext')
    const on = side === 'prev' ? marked : callAhead
    return (
      <button
        type="button"
        data-testid={`mix-call-${side}`}
        aria-label={label}
        aria-disabled={!on || undefined}
        onClick={on ? moved(() => deck.jumpCall(dir)) : undefined}
        className={STEP}
      >
        <Tooltip label={label} />
        {dir < 0 ? (
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>
    )
  }
  const transport = (
    // djay's transport: each group its own size, spread over the deck with room between them,
    // in the row under the deck and the mixer.
    <div
      data-testid={`mix-transport-${id}`}
      className={`${MAIN_COL[letter]} row-start-2 flex items-start justify-between gap-1.5 pt-2`}
    >
      <Named>
        <DeckPlay
          letter={letter}
          playing={deck.playing}
          onClick={actions.play}
          hint={keyOf('play')}
        />
      </Named>
      <Named testid="mix-call" label={tr('player.call')}>
        <div className={GROUP}>
          {callStep('prev')}
          <CueButton letter={letter} actions={actions} hint={keyOf('cue')} />
          {callStep('next')}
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
            aria-disabled={!loopable || undefined}
            onClick={loopable ? deck.loop : undefined}
            className={`${PLAIN} ${ARMED[letter]} ${HELD[letter]} h-7 w-7 text-fg tabular-nums`}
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
      <Named testid="mix-jump-label" label={tr('player.jump')}>
        <div className={GROUP}>
          <button
            type="button"
            data-testid="mix-jump-back"
            aria-label={tr('editor.matchingMixJumpBack')}
            aria-disabled={!analysed || undefined}
            onClick={analysed ? moved(() => deck.jump(-deck.beatJump)) : undefined}
            className={STEP}
          >
            <Tooltip label={tr('editor.matchingMixJumpBack')} />
            <ChevronsLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <SizeSelect
            testid="mix-jump-size"
            label={tr('editor.matchingMixJumpSize')}
            value={deck.beatJump}
            onChange={deck.setBeatJump}
          />
          <button
            type="button"
            data-testid="mix-jump-ahead"
            aria-label={tr('editor.matchingMixJumpAhead')}
            aria-disabled={!jumpAhead || undefined}
            onClick={jumpAhead ? moved(() => deck.jump(deck.beatJump)) : undefined}
            className={STEP}
          >
            <Tooltip label={tr('editor.matchingMixJumpAhead')} />
            <ChevronsRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </Named>
    </div>
  )
  const stack = (
    <div
      data-testid={`mix-stack-${id}`}
      // The deck's own wave takes what the rest leaves of it, down to the transport row, which
      // is the deck grid's second row and not part of this stack.
      style={{ height }}
      className={`@container ${MAIN_COL[letter]} row-start-1 flex min-w-0 flex-col gap-1`}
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
    </div>
  )
  // B mirrors A, as djay's: Vicent finds every control of B where he found it on A, on the other
  // side of the mixer.
  const tempoColumn = (
    <TempoColumn view={view} actions={actions} master={master} onMaster={onMaster} keys={keys} />
  )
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
      // The column sits inside the block, so A and B take the same width and the mixer between
      // them stays at the exact centre. It stands on the mixer's side of each deck, so B mirrors A.
      style={{
        gridTemplateColumns:
          letter === 'B'
            ? `${TEMPO_COLUMN_PX}px minmax(0,1fr)`
            : `minmax(0,1fr) ${TEMPO_COLUMN_PX}px`,
      }}
      className={`row-span-2 row-start-1 grid min-w-0 grid-rows-[auto_auto] gap-x-2 ${
        letter === 'B' ? 'col-start-3' : 'col-start-1'
      }`}
    >
      {letter === 'B' && tempoColumn}
      {stack}
      {transport}
      {letter === 'A' && tempoColumn}
      {/* Where the row lands: the deck's own column washed in its colour over its dimmed
          controls, never the mixer beside it. Its own grid cell, empty but for an absolute
          layer, so showing it moves nothing; the panel takes the drop. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none relative z-20 ${MAIN_COL[letter]} row-span-2 row-start-1`}
      >
        <div
          data-testid="mix-deck-veil"
          data-over={rowOver}
          style={{ '--veil-tone': TONE[letter], opacity: rowOver ? 1 : 0 } as React.CSSProperties}
          // It stays inside the deck's width: past it, it would spill over the window's edge or
          // the mixer.
          className="deck-veil absolute -inset-y-1.5 inset-x-0 flex items-center justify-center rounded-xl"
        >
          <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-panel)] py-1 pr-3 pl-1.5 text-xs font-semibold text-fg shadow-[var(--shadow-float)]">
            <Badge letter={letter} />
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
    <div
      ref={ref}
      data-testid={`mix-meter-${id}`}
      aria-hidden="true"
      style={{ width: METER_PX }}
      className="flex shrink-0 gap-px"
    >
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

// djay 6's channel: the four knobs in a column on the outside, and by the line between A and B
// the meter and the fader side by side. Both columns span the same height, so the top of the
// meter and of the fader's travel stand level with Trim, and their bottoms with Low's name, or
// with the headphones' CUE under it when there is one.
function Channel({
  letter,
  deck,
  knobPx,
  phones,
  live,
  tight,
}: {
  letter: Letter
  deck: MixDeckControls
  knobPx: number
  phones: boolean
  live: boolean
  tight: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const id = letter.toLowerCase()
  const cue = tr(live ? 'editor.matchingMixPhonesCue' : 'editor.matchingMixPhonesOff', { letter })
  const grabbed = useGrabbedRange({
    min: 0,
    max: 100,
    thumbPx: THUMB_PX.upright,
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
      size={knobPx}
      onChange={set}
    />
  )
  const knobs = (
    <div
      key="knobs"
      data-testid={`mix-channel-knobs-${id}`}
      className="flex shrink-0 flex-col items-center justify-between"
    >
      {knob('trim', 'Trim', deck.trim, deck.setTrim, TRIM_TOP_DB)}
      {knob('hi', 'Hi', deck.hi, deck.setHi, EQ_TOP_DB)}
      {knob('mid', 'Mid', deck.mid, deck.setMid, EQ_TOP_DB)}
      {knob('low', 'Low', deck.low, deck.setLow, EQ_TOP_DB)}
      {phones && (
        <button
          type="button"
          data-testid={`mix-phones-cue-${id}`}
          aria-pressed={deck.cueOn}
          aria-disabled={!live || undefined}
          aria-label={tr('editor.matchingMixOnDeck', { control: 'CUE', letter })}
          style={{ height: tight ? 18 : 22 }}
          onClick={() => {
            if (live) deck.setCueOn(!deck.cueOn)
          }}
          className={`${PHONES_CUE} ${PHONES_CUE_ON[letter]} aria-disabled:opacity-40`}
        >
          <Tooltip label={cue} />
          CUE
        </button>
      )}
    </div>
  )
  const meter = <Meter key="meter" letter={letter} deck={deck} />
  const fader = (
    <div key="fader" className="relative flex w-7 min-h-0 shrink-0 justify-center">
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
        className="mix-range mix-range-vertical absolute inset-0 h-full w-full cursor-pointer"
      />
    </div>
  )
  const level = (
    <div
      key="level"
      data-testid={`mix-channel-level-${id}`}
      style={{ columnGap: 8 }}
      className="flex min-h-0 shrink-0"
    >
      {letter === 'B' ? [fader, meter] : [meter, fader]}
    </div>
  )
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-stretch justify-center gap-2.5 px-2 py-2.5">
      {letter === 'B' ? [level, knobs] : [knobs, level]}
    </div>
  )
}

// The headphones between the channels, at the foot as on a DJM: LEVEL, and MIX from the cued
// decks alone to the room alone.
function Phones({ mix, knobPx }: { mix: Decks; knobPx: number }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div
      data-testid="mix-phones"
      aria-disabled={!mix.cueLive || undefined}
      style={{ width: PHONES_PX }}
      className="flex shrink-0 flex-col items-center justify-end gap-2 border-x border-[var(--color-line)] py-2.5 aria-disabled:opacity-40"
    >
      <Headphones size={14} aria-hidden="true" className="text-fg-muted" />
      <Knob
        testid="mix-phones-level"
        label="Level"
        name={tr('editor.matchingMixOnPhones', { control: 'Level' })}
        value={mix.phonesLevel}
        readout={tr('player.volumeValue', { pct: Math.round(mix.phonesLevel * 100) })}
        from="start"
        rest={PHONES_LEVEL_REST}
        size={knobPx}
        disabled={!mix.cueLive}
        onChange={mix.setPhonesLevel}
      />
      {/* The ends of MIX's sweep are drawn by the knob's lower corners: the headphones alone on
          the left, the room alone on the right. The icons sit level with the bottom of the ring. */}
      <div data-testid="mix-phones-mix-row" className="flex items-start gap-1">
        <Headphones
          size={PHONES_END_PX}
          aria-hidden="true"
          style={{ marginTop: knobPx - PHONES_END_PX }}
          className="shrink-0 text-fg-muted"
        />
        <Knob
          testid="mix-phones-mix"
          label="Mix"
          name={tr('editor.matchingMixOnPhones', { control: 'Mix' })}
          value={mix.cueMix}
          readout={tr('editor.matchingMixPhonesMixValue', {
            cue: Math.round((1 - mix.cueMix) * 100),
            master: Math.round(mix.cueMix * 100),
          })}
          size={knobPx}
          disabled={!mix.cueLive}
          onChange={mix.setCueMix}
        />
        <Speaker
          size={PHONES_END_PX}
          aria-hidden="true"
          style={{ marginTop: knobPx - PHONES_END_PX }}
          className="shrink-0 text-fg-muted"
        />
      </div>
    </div>
  )
}

function Mixer({
  mix,
  compact,
  tiny,
}: {
  mix: Decks
  compact: boolean
  tiny: boolean
}): React.JSX.Element {
  // Under 980 px the knobs give 2 px each to the channel fader and meter beside them. At 620 px
  // the knob column has 155 px, and four knobs and CUE only fit with 3 px between them if the
  // knobs give 3 px more and CUE 4.
  const tight = tiny && mix.headphones
  const knobPx = tight ? 19 : compact ? 22 : 24
  return (
    <div data-testid="mix-mixer" className="flex min-h-0 flex-1">
      <Channel
        letter="A"
        deck={mix.a}
        knobPx={knobPx}
        phones={mix.headphones}
        live={mix.cueLive}
        tight={tight}
      />
      {mix.headphones ? (
        <Phones mix={mix} knobPx={knobPx} />
      ) : (
        <span
          data-testid="mix-mixer-rule"
          aria-hidden="true"
          className="w-px self-stretch bg-[var(--color-line)]"
        />
      )}
      <Channel
        letter="B"
        deck={mix.b}
        knobPx={knobPx}
        phones={mix.headphones}
        live={mix.cueLive}
        tight={tight}
      />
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
    <label className="relative flex h-[18px] w-full items-center">
      <Ticks testid="mix-fader-ticks" axis="x" />
      <span className="absolute inset-x-1 h-1 rounded-full bg-[var(--color-line-strong)]" />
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
    </label>
  )
}

// The pair is A and B together, so it is saved from between them, with the track on B. An icon,
// as djay 6's: its tooltip says what it does, or why it cannot.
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
  const save = tr('editor.matchingMixSave')
  return (
    <button
      type="button"
      data-testid="mix-save-pair"
      aria-label={save}
      aria-disabled={!track || off !== undefined || undefined}
      aria-description={off}
      onClick={() => {
        if (track && off === undefined) onSave(track)
      }}
      // Dimmed with a reason it still takes the hover, as CoverPicker's do, or the tooltip
      // saying why could never show.
      className={`${TOGGLE_BASE} w-7 ${
        off
          ? 'cursor-not-allowed opacity-40'
          : 'aria-disabled:pointer-events-none aria-disabled:opacity-40'
      }`}
    >
      <MatchingIcon size={14} />
      <Tooltip label={off ?? save} />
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
      <span aria-hidden="true" className="text-sm font-semibold">
        Q
      </span>
    </button>
  )
}

const OWN_RETURN = 'button, a, [role="button"], [role="option"]'

// Space and Return start or stop both decks, to hear the blend, while each deck's ▶ stays its
// own. The list is in view under the decks and is how the next track is found, so it keeps
// its keys and every control keeps its Return. rekordbox's Performance keys press each deck's
// PLAY, CUE, SYNC and first four pads.
function useMixKeys(mix: Decks, a: DeckActions, b: DeckActions, overlayOpen: boolean): void {
  const overlay = useRef(overlayOpen)
  overlay.current = overlayOpen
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
    // CUE's key is held like its button: the deck keeps previewing until a key comes up, or the
    // window loses focus with it down.
    const holdCue = (letter: 'a' | 'b') => () => {
      const deck = decks.current[letter]
      if (!deck.cue) return
      deck.cue()
      const letGo = (): void => {
        window.removeEventListener('keyup', letGo, true)
        window.removeEventListener('blur', letGo)
        deck.cueRelease?.()
      }
      window.addEventListener('keyup', letGo, true)
      window.addEventListener('blur', letGo)
    }
    const keys = Object.fromEntries(
      (['a', 'b'] as const).flatMap((letter) => [
        [`player-${letter}-play`, press(letter, (d) => d.play)],
        [`player-${letter}-cue`, holdCue(letter)],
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
      if (e.isComposing || overlay.current) return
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
// the other, and the two decks below them, B mirroring A, A on the left and B on the right, with
// the mixer between them. Only loading a track changes them.
export function MixDecks({
  mix,
  onSave,
  edit = {},
  covers = {},
  rows,
  loadKeys,
  deckKeys,
  compact,
  short = false,
  tiny = false,
  stacked = true,
  overlayOpen = false,
}: {
  mix: Decks
  onSave?: (track: CollectionTrack) => void
  edit?: { a?: () => void; b?: () => void }
  covers?: { a?: string; b?: string }
  rows?: RowDrop
  loadKeys?: { a: string; b: string }
  deckKeys?: Record<string, string>
  compact: boolean
  short?: boolean
  tiny?: boolean
  stacked?: boolean
  overlayOpen?: boolean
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
  useMixKeys(mix, actionsA, actionsB, overlayOpen)
  const deckHeight = deckHeightOf(compact, short, tiny)
  // Nothing here stops the decks when the view goes: App ejects them on leaving the player and
  // pauses them while a review or Copias hides it.
  return (
    <div
      data-testid="mix-decks"
      data-compact={compact || undefined}
      className="flex min-h-0 flex-1 flex-col"
    >
      {stacked && !short && (
        <div
          data-testid="mix-lanes"
          style={{ gridTemplateRows: laneRowsOf(compact) }}
          className={LANES_CLASS}
        >
          <Lane view={a} zoom={zoom} onZoom={onZoom} />
          <Lane view={b} zoom={zoom} onZoom={onZoom} />
          {/* One zoom for both waves, so their bars stay comparable, where the drop chips were:
              at the left edge, centred across the two lanes. */}
          <div
            data-testid="mix-zoom"
            className="absolute top-1/2 left-3 z-40 -translate-y-1/2 rounded-lg bg-[var(--color-panel)]/80 backdrop-blur-sm"
          >
            <CueZoom row bars={zoom} onZoom={onZoom} onReset={() => setZoom(DEFAULT_ZOOM_BARS)} />
          </div>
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
      <div
        data-testid="mix-deck-row"
        style={{
          gridTemplateRows: deckRowsOf(compact, short, tiny),
          rowGap: 0,
          gridTemplateColumns: mix.headphones ? PHONES_DECK_COLUMNS : undefined,
        }}
        className={DECK_ROW_CLASS}
      >
        <DeckPanel
          view={a}
          actions={actionsA}
          zoom={zoom}
          onZoom={onZoom}
          other={b.track}
          master={mix.master === 'a'}
          onMaster={() => mix.setMaster('a')}
          onEdit={edit.a}
          cover={covers.a}
          onRow={rows && { takes: rows.takes, load: rows.a }}
          loadKey={loadKeys?.a}
          keys={deckKeys}
          height={deckHeight}
        />
        <div
          data-testid="mix-center"
          // One step darker than the decks, with a line on each outer edge, so it reads as a
          // panel of its own.
          className="relative z-10 col-start-2 row-start-1 flex min-h-0 flex-col bg-[var(--color-ink)]"
        >
          <span
            data-testid="mix-mixer-edge-a"
            aria-hidden="true"
            className="absolute inset-y-0 left-0 w-px bg-[var(--color-line)]"
          />
          {/* What acts on both decks is one centred row over the mixer, as djay 6's. */}
          <div
            data-testid="mix-bar"
            className="flex shrink-0 flex-col border-b border-[var(--color-line)] px-2 py-1.5 contain-inline-size"
          >
            <div data-testid="mix-bar-row" className="flex h-7 items-center justify-center gap-2">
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
              <BeatMeter a={a} b={b} />
              <MixQuantize mix={mix} />
              <AlignDrops
                off={
                  !a.loaded ||
                  !b.loaded ||
                  a.deck.measuring ||
                  b.deck.measuring ||
                  !mix.a.ready ||
                  !mix.b.ready ||
                  mix.a.decodedMs !== Number.POSITIVE_INFINITY ||
                  mix.b.decodedMs !== Number.POSITIVE_INFINITY
                }
                onAlign={mix.alignDrops}
              />
            </div>
          </div>
          <Mixer mix={mix} compact={compact} tiny={tiny} />
          <span
            data-testid="mix-mixer-edge-b"
            aria-hidden="true"
            className="absolute inset-y-0 right-0 w-px bg-[var(--color-line)]"
          />
        </div>
        {/* The crossfader blends both decks, so it runs between their transports, as wide as the
            mixer above it. */}
        <div
          data-testid="mix-crossfader"
          className="col-start-2 row-start-2 flex items-center justify-center pt-2"
        >
          <Crossfader mix={mix} />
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
          cover={covers.b}
          onRow={rows && { takes: rows.takes, load: rows.b }}
          loadKey={loadKeys?.b}
          keys={deckKeys}
          height={deckHeight}
        />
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
  covers,
  rows,
  loadKeys,
  deckKeys,
  overlayOpen,
  stacked = true,
  onToggleStacked,
}: {
  mix: Decks
  onSave: (track: CollectionTrack) => void
  edit: { a?: () => void; b?: () => void }
  covers?: { a?: string; b?: string }
  rows?: RowDrop
  loadKeys?: { a: string; b: string }
  deckKeys?: Record<string, string>
  overlayOpen?: boolean
  stacked?: boolean
  onToggleStacked?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const compact = useCompactDecks()
  const short = useShortDecks()
  const tiny = useTinyDecks()
  return (
    <PlayerDecksFrame
      onContextMenu={(e) => {
        // The waves, pads and cues open their own menus and take the click first.
        if (e.defaultPrevented) return
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY })
      }}
    >
      <MixDecks
        mix={mix}
        compact={compact}
        short={short}
        tiny={tiny}
        stacked={stacked}
        onSave={onSave}
        edit={edit}
        covers={covers}
        rows={rows}
        loadKeys={loadKeys}
        deckKeys={deckKeys}
        overlayOpen={overlayOpen}
      />
      {menu && (
        <ViewMenu
          x={menu.x}
          y={menu.y}
          label={tr('view.stackedWaves')}
          keyboard={false}
          items={[
            {
              id: 'stacked-waves',
              label: tr('view.stackedWaves'),
              checked: stacked,
              onToggle: () => onToggleStacked?.(),
            },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
    </PlayerDecksFrame>
  )
})
