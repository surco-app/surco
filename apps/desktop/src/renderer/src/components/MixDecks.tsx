import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Lock,
  LockOpen,
  Pause,
  Pencil,
  Play,
  Repeat,
} from 'lucide-react'
import type React from 'react'
import {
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
import { MixBar } from './MixBar'
import { Select } from './Select'
import { MatchingIcon } from './SourceIcons'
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
  'press relative flex h-8 w-5 shrink-0 items-center justify-center rounded-lg text-fg-dim transition-colors hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40 motion-reduce:transition-none'
const GROUP = 'flex h-8 min-w-0 items-center rounded-lg bg-[var(--color-panel-2)]'
// Every deck button wears the same fill and no border; only a lit one takes its deck's tint.
const FLAT =
  'press relative flex min-w-0 items-center justify-center rounded-lg bg-[var(--color-panel-2)] text-xs font-medium transition-colors hover:bg-[var(--color-hover)] aria-disabled:pointer-events-none aria-disabled:opacity-40 motion-reduce:transition-none'
const MUTED = 'text-fg-muted hover:text-fg'
const TOGGLE_BASE =
  'press relative flex h-7 shrink-0 items-center justify-center rounded-md bg-[var(--color-panel-2)] text-label font-semibold text-fg-muted transition-colors hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40 motion-reduce:transition-none'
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

// The control row's four 32 px rows. The platter gives way only when the deck has less than
// the 300 px the rest of its row needs, as on the narrowest window.
const PLATTER_SIZE = 'size-[clamp(112px,calc(100cqw_-_300px),146px)]'
const COMPACT_QUERY = '(max-height: 979px)'
// Measured in the app: under 800 px the compact decks still left the list four rows or none.
const SHORT_QUERY = '(max-height: 799px)'

const onResize = (notify: () => void): (() => void) => {
  window.addEventListener('resize', notify)
  return () => window.removeEventListener('resize', notify)
}

// Below 980 px of window the lanes shrink and the decks' columns narrow so every control and
// at least five list rows stay on screen.
function useCompactDecks(): boolean {
  return useSyncExternalStore(onResize, () => window.matchMedia?.(COMPACT_QUERY).matches ?? false)
}

function useShortDecks(): boolean {
  return useSyncExternalStore(onResize, () => window.matchMedia?.(SHORT_QUERY).matches ?? false)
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
}: {
  view: DeckView
  zoom: number
  onZoom: (dir: 'in' | 'out') => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { letter, deck, track, head, analysed, loading, loaded } = view
  return (
    <div
      data-testid={`mix-lane-${letter.toLowerCase()}`}
      className="min-h-0 bg-[var(--color-field)]"
    >
      <div
        data-testid="mix-detail-slot"
        className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden"
      >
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
        {analysed ? (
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
  'flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-semibold empty:hidden'

// The drops' pill: green while they land together; apart, or with a deck stopped, it is the
// button that lines them up, so the DJ fixes what it says from where they read it.
function DropsPill({ drops, onAlign }: { drops: string; onAlign: () => void }): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const kind = drops.slice(0, 1)
  const value = Number(drops.slice(1))
  const lineUp = tr('editor.matchingMixLineUp')
  return (
    <div className="flex h-6 items-center">
      {kind === 'o' || kind === 'l' ? (
        <button
          type="button"
          data-testid="mix-drops"
          data-together={kind === 'o' ? false : undefined}
          aria-label={lineUp}
          onClick={onAlign}
          className={`press relative ${PILL} transition-colors motion-reduce:transition-none ${
            kind === 'o'
              ? 'bg-[var(--color-warn)]/15 text-[var(--color-warn-label)] hover:bg-[var(--color-warn)]/25'
              : 'bg-[var(--color-panel-2)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg'
          }`}
        >
          {kind === 'o' && <Tooltip label={lineUp} />}
          {kind === 'o'
            ? tr(value > 0 ? 'editor.matchingMixLate' : 'editor.matchingMixEarly', {
                beats: formatFixed(Math.abs(value), 1, i18n.language),
              })
            : lineUp}
        </button>
      ) : (
        <span
          data-testid="mix-drops"
          data-together={kind === 't' ? true : undefined}
          aria-live="polite"
          className={`${PILL} bg-[var(--color-good)]/15 text-[var(--color-good-label)]`}
        >
          {kind === 't' && tr('editor.matchingMixTogether', { count: value })}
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

function BeatMeter({
  a,
  b,
  fill = false,
}: {
  a: BarBeat
  b: BarBeat
  // Spans the room it is given instead of its own 132 px.
  fill?: boolean
}): React.JSX.Element {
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
    <div className={fill ? 'flex min-w-0 flex-1' : 'flex justify-center'}>
      <div className={`flex h-[25px] flex-col justify-between ${fill ? 'w-full' : 'w-[132px]'}`}>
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
  return (
    <span className="flex min-w-0 flex-1 justify-center">
      <Select
        testid={testid}
        label={label}
        bare
        portal
        labelClass="tabular-nums text-fg"
        value={String(value)}
        options={BEAT_SIZES.map((n) => ({
          value: String(n),
          label: tr('editor.matchingMixBeats', { count: n }),
          short: String(n),
        }))}
        onChange={(v) => onChange(Number(v) as Beats)}
      />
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
  const dragging = useRef(false)
  const at = (deck.tempo / deck.range) * 50
  return (
    <div className="relative flex w-[18px] shrink-0 justify-center self-stretch">
      <span className="absolute inset-y-0 w-1 rounded-full bg-[var(--color-line-strong)]" />
      <span className="absolute top-1/2 left-0 h-px w-full bg-[var(--color-fg-faint)]" />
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
        onPointerDown={() => {
          dragging.current = true
        }}
        onPointerUp={() => {
          dragging.current = false
        }}
        onChange={(e) => {
          const pct = Number(e.target.value)
          deck.setTempo(dragging.current && Math.abs(pct) < deck.range * DETENT ? 0 : pct)
        }}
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
  const Icon = dir < 0 ? ChevronsLeft : ChevronsRight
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
      className={`${FLAT} ${MUTED} ${HELD[letter]} h-8 flex-1 touch-none`}
    >
      <Tooltip label={label} />
      <Icon className="h-4 w-4" aria-hidden="true" />
    </button>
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
      className={`${FLAT} ${ON[letter]} h-[70px] text-fg`}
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

// The deck's platter as in djay: a thin ring filled as far as the track has played, a thick
// mark riding it, and a dark disc with the tempo, BPM and key. Both are painted from the
// playhead so playing draws nothing else again. Clicking it does nothing: it is not a jog.
function Platter({
  view,
  hint,
}: {
  view: DeckView
  hint: 'fits' | 'clashes' | null
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { keyNotation } = useAppSettings()
  const { letter, deck, track, head } = view
  const ring = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLDivElement>(null)
  const durationMs = deck.durationMs
  useLayoutEffect(() => {
    const paint = (): void => {
      const el = ring.current
      if (!el) return
      const played = Math.min(1, Math.max(0, head.get() / Math.max(durationMs, 1)))
      el.dataset.progress = played.toFixed(2)
      // Ring, gap and disc each take a token that differs from its neighbours in both themes:
      // in the light one the field and the panel are both white, and the gap vanished.
      el.style.background = `conic-gradient(${TONE[letter]} ${played * 360}deg, var(--color-line-strong) 0)`
      if (mark.current) mark.current.style.transform = `rotate(${played * 360}deg)`
    }
    paint()
    return head.subscribe(paint)
  }, [head, durationMs, letter])
  const pitch = deck.pitch
  return (
    <div
      ref={ring}
      data-testid={`mix-platter-${letter.toLowerCase()}`}
      data-group="platter"
      data-playing={deck.playing || undefined}
      style={{
        boxShadow: deck.playing
          ? `0 0 0 1px var(--color-line), 0 0 18px color-mix(in srgb, ${TONE[letter]} 22%, transparent)`
          : '0 0 0 1px var(--color-line)',
      }}
      className={`relative shrink-0 self-center rounded-full p-[3px] ${PLATTER_SIZE} transition-shadow duration-240 motion-reduce:transition-none`}
    >
      <div className="relative flex size-full items-center justify-center rounded-full bg-[var(--color-ink)]">
        <div
          style={{ width: '72%', height: '72%' }}
          className="flex flex-col items-center justify-center gap-px rounded-full bg-[var(--color-panel)] text-fg"
        >
          <Slot
            testid="mix-pitch"
            widest={tr('editor.matchingMixPitch', {
              pitch: `+${formatFixed(88.88, 2, i18n.language)}`,
            })}
            className="justify-items-center text-label leading-3 text-fg-dim"
          >
            {deck.liveBpm !== undefined && (
              <span data-testid="mix-pitch" className="col-start-1 row-start-1">
                {tr('editor.matchingMixPitch', {
                  pitch: `${pitch >= 0.005 ? '+' : pitch <= -0.005 ? '−' : ''}${formatFixed(Math.abs(pitch), 2, i18n.language)}`,
                })}
              </span>
            )}
          </Slot>
          <Slot
            testid="mix-bpm"
            widest={formatFixed(888.88, 2, i18n.language)}
            className="justify-items-center text-xl leading-[22px] font-semibold tracking-[-0.02em]"
          >
            {deck.liveBpm !== undefined && (
              <span data-testid="mix-bpm" className="col-start-1 row-start-1">
                {formatFixed(deck.liveBpm, 2, i18n.language)}
              </span>
            )}
          </Slot>
          <span aria-hidden="true" className="h-px w-8 bg-[var(--color-line-strong)]" />
          <span
            data-testid="mix-platter-key"
            data-fits={hint === null ? undefined : hint === 'fits'}
            className={`h-4 text-xs leading-4 font-semibold ${
              hint === 'fits'
                ? 'text-[var(--color-good-label)]'
                : hint === 'clashes'
                  ? 'text-[var(--color-warn-label)]'
                  : ''
            }`}
          >
            {track?.key && keyIn(track.key, keyNotation)}
          </span>
        </div>
      </div>
      <div
        ref={mark}
        data-testid="mix-platter-mark"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
      >
        <span
          style={{ backgroundColor: TONE[letter] }}
          className="absolute top-0 left-1/2 h-4 w-1.5 -translate-x-1/2 rounded-full"
        />
      </div>
    </div>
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

function DeckPanel({
  view,
  actions,
  zoom,
  other,
  master,
  onMaster,
  onEdit,
  onRow,
  loadKey,
  compact,
}: {
  view: DeckView
  // What its PLAY, CUE, SYNC and pads do, the same the player's keys press.
  actions: DeckActions
  zoom: number
  other: CollectionTrack | undefined
  master: boolean
  onMaster: () => void
  // Takes the deck's track to Lista with the editor open; missing while its track has no
  // row in the open list to pick.
  onEdit?: () => void
  onRow?: { takes: (id: string) => boolean; load: (id: string) => void }
  // The key that loads the picked row here, empty when the DJ unbound it.
  loadKey?: string
  compact: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  const { letter, deck, track, head, loaded, analysed, loading, moved } = view
  const off = !loaded
  // The verdict is B's alone: B is the track being tried against A, so on A it would only
  // say the same thing twice.
  const hint = letter === 'B' && track && other ? keyHint(track.key, other.key) : null
  const mirrored = letter === 'B'
  const id = letter.toLowerCase()
  const flow = { flexDirection: mirrored ? 'row-reverse' : 'row' } as const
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
  const pads = (
    <div
      key="pads"
      data-testid={`mix-pads-${id}`}
      data-group="pads"
      // On the narrowest window a tighter gap leaves each pad room for its letter.
      className="grid min-w-0 flex-[1_1_128px] grid-cols-2 grid-rows-4 gap-1.5 @max-[30rem]:gap-x-1"
    >
      {HOT_KINDS.map((kind, index) => {
        const hot = view.cues.find((c) => c.kind === kind)
        const name = hot ? deck.cues.find((c) => c.kind === kind)?.name : undefined
        const padLetter = cueLetter(kind)
        return (
          <button
            key={kind}
            type="button"
            data-testid={`mix-pad-${padLetter}`}
            data-set={hot ? 'true' : 'false'}
            aria-label={tr('editor.cues.selectedHot', { letter: padLetter })}
            disabled={!actions.pads[index]}
            onClick={actions.pads[index]}
            // Read like text on both decks, A B on the first row: a column of A to D had the
            // DJ looking for B under A.
            style={{ gridColumn: (index % 2) + 1, gridRow: Math.floor(index / 2) + 1 }}
            className={`press @container flex h-8 min-w-0 items-center gap-1 overflow-hidden rounded-lg bg-[var(--color-panel-2)] px-1.5 text-left text-xs leading-none ${
              hot
                ? 'text-fg transition-colors hover:bg-[var(--color-hover)] motion-reduce:transition-none'
                : ''
            }`}
          >
            {hot && <Tooltip label={formatTime(hot.ms / 1000)} />}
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
            {name && <span className="min-w-0 flex-1 truncate">{name}</span>}
            {/* A narrow pad keeps its letter and colour; the time is still in its tooltip. */}
            {hot && (
              <span className="ml-auto shrink-0 text-label text-fg-dim tabular-nums @max-[2.75rem]:hidden">
                {formatTime(hot.ms / 1000)}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
  const loops = (
    <div
      key="loop"
      data-testid={`mix-loops-${id}`}
      data-group="loop"
      // 90 px is what the jump row needs: two arrows and «32» with its chevron.
      className={`flex min-w-[90px] flex-col gap-1.5 ${compact ? 'flex-[0_1_90px]' : 'flex-[0_1_104px]'}`}
    >
      <div className={`${GROUP} justify-between`}>
        <button
          type="button"
          data-testid="mix-call-prev"
          aria-label={tr('editor.cues.memoryPrev')}
          aria-disabled={off || undefined}
          onClick={off ? undefined : moved(() => deck.jumpCall(-1))}
          className={STEP}
        >
          <Tooltip label={tr('editor.cues.memoryPrev')} />
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <span
          data-testid="mix-call"
          aria-hidden="true"
          className="text-xs font-medium text-fg-muted"
        >
          {tr('player.call')}
        </span>
        <button
          type="button"
          data-testid="mix-call-next"
          aria-label={tr('editor.cues.memoryNext')}
          aria-disabled={off || undefined}
          onClick={off ? undefined : moved(() => deck.jumpCall(1))}
          className={STEP}
        >
          <Tooltip label={tr('editor.cues.memoryNext')} />
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className={`${GROUP} justify-between`}>
        <button
          type="button"
          data-testid="mix-jump-back"
          aria-label={tr('editor.matchingMixJumpBack')}
          aria-disabled={off || undefined}
          onClick={off ? undefined : moved(() => deck.jump(-deck.beatJump))}
          className={STEP}
        >
          <Tooltip label={tr('editor.matchingMixJumpBack')} />
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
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
          aria-disabled={off || undefined}
          onClick={off ? undefined : moved(() => deck.jump(deck.beatJump))}
          className={STEP}
        >
          <Tooltip label={tr('editor.matchingMixJumpAhead')} />
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className={GROUP}>
        <button
          type="button"
          data-testid="mix-loop"
          aria-pressed={deck.loopState.on}
          aria-label={tr('editor.matchingMixLoop')}
          aria-disabled={off || undefined}
          onClick={off ? undefined : deck.loop}
          className={`${FLAT} ${MUTED} ${ON[letter]} h-8 w-7 shrink-0`}
        >
          <Tooltip label={tr('editor.matchingMixLoop')} />
          <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <SizeSelect
          testid="mix-loop-size"
          label={tr('editor.matchingMixLoopSize')}
          value={deck.loopState.beats}
          onChange={deck.setLoopBeats}
        />
      </div>
      {/* The side by the mixer holds the five controls of a CDJ's tempo column and no more,
          or the pads ran out of room on a laptop; nudging is rare with Sync on. */}
      <div className="flex gap-1.5">
        <Nudge letter={letter} deck={deck} dir={-1} />
        <Nudge letter={letter} deck={deck} dir={1} />
      </div>
    </div>
  )
  const cuePlay = (
    <div
      key="cueplay"
      data-testid={`mix-transport-${id}`}
      data-group="cueplay"
      className={`flex min-w-10 flex-col gap-1.5 ${compact ? 'flex-[0_1_56px]' : 'flex-[0_1_72px]'}`}
    >
      <button
        type="button"
        data-testid="mix-cue"
        aria-label={tr('editor.matchingMixCue')}
        aria-disabled={!actions.cue || undefined}
        onClick={actions.cue}
        className={`${FLAT} ${TEXT[letter]} h-[70px]`}
      >
        <Tooltip label={tr('editor.matchingMixCue')} />
        Cue
      </button>
      <DeckPlay letter={letter} playing={deck.playing} onClick={actions.play} />
    </div>
  )
  const lit = (pressed: boolean) => (pressed ? (track ? 'fill' : 'text') : undefined)
  const armed = track ? ON[letter] : ARMED[letter]
  const side = (
    <div
      key="side"
      data-testid={`mix-side-${id}`}
      data-group="side"
      style={flow}
      className="flex shrink-0 gap-1.5"
    >
      {/* On the platter's side of the buttons: beside the mixer's channel faders it read as a
          third channel. */}
      <TempoSlider letter={letter} deck={deck} />
      <div data-testid={`mix-side-main-${id}`} className="flex w-16 flex-col gap-1.5">
        <button
          type="button"
          data-testid="mix-sync"
          aria-pressed={!master && deck.sync}
          aria-disabled={!actions.sync || undefined}
          aria-label={tr('editor.matchingMixSync')}
          onClick={actions.sync}
          data-lit={lit(!master && deck.sync)}
          className={`${FLAT} ${MUTED} ${armed} h-8`}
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
          className={`${FLAT} ${MUTED} ${armed} h-8`}
        >
          <Tooltip label={tr('editor.matchingMixMaster')} />
          Master
        </button>
        {/* ±16 and its chevron need the column's whole 64 px: at 56 they were cut to «±…». */}
        <span className={`${GROUP} justify-center`}>
          <Select
            testid="mix-range"
            label={tr('editor.matchingMixRange')}
            bare
            portal
            labelClass="tabular-nums text-fg-muted"
            value={String(deck.range)}
            options={RANGES.map((range) => ({ value: range, label: `±${range}` }))}
            onChange={(range) => deck.setRange(Number(range) as TempoRange)}
          />
        </span>
        <button
          type="button"
          data-testid="mix-key-lock"
          aria-pressed={deck.keyLock}
          aria-label={tr('editor.matchingMixKeyLock')}
          onClick={() => deck.setKeyLock(!deck.keyLock)}
          data-lit={lit(deck.keyLock)}
          className={`${FLAT} ${MUTED} ${armed} h-8`}
        >
          <Tooltip label={tr('editor.matchingMixKeyLock')} />
          {deck.keyLock ? (
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  )
  const platter = <Platter key="platter" view={view} hint={hint} />
  // Outside in: pads, loop, Cue and Play, platter, then the tempo and Sync next to the mixer,
  // where rekordbox keeps what is pressed most. B is A seen in a mirror.
  const groups = [pads, loops, cuePlay, platter, side]
  // Each deck spans its own column and the one beside the mixer, sharing the rows' tracks, so
  // its control row stands level with the mixer.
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
      className={`col-span-2 row-span-2 row-start-1 grid min-w-0 grid-cols-subgrid grid-rows-subgrid ${
        mirrored ? 'col-start-4' : 'col-start-1'
      }`}
    >
      <div
        className={`row-start-1 flex min-w-0 flex-col gap-1.5 ${mirrored ? 'col-start-2' : 'col-start-1'}`}
      >
        <div
          data-testid={`mix-head-${letter.toLowerCase()}`}
          style={{
            flexDirection: mirrored ? 'row-reverse' : 'row',
            textAlign: mirrored ? 'right' : 'left',
          }}
          className="flex h-10 min-w-0 items-center gap-2.5"
        >
          {/* The letter's badge pokes 4 px out of the cover: the cover steps in by as much so
              B's, on the outer edge, does not spill past the deck. */}
          <span className={`relative shrink-0 ${mirrored ? 'mr-1' : 'ml-1'}`}>
            <TrackCover
              path={track?.path ?? null}
              size={40}
              radius={8}
              testid={`mix-cover-${letter.toLowerCase()}`}
            />
            <span
              className={`absolute -bottom-1 rounded-[5px] ring-2 ring-[var(--color-panel)] ${mirrored ? '-right-1' : '-left-1'}`}
            >
              <Badge letter={letter} dim={!track} small />
            </span>
          </span>
          {/* The pencil edits the title, so it stands right after it, mirrored on B. */}
          <div
            data-testid={`mix-title-${id}`}
            style={{ flexDirection: mirrored ? 'row-reverse' : 'row' }}
            className="flex min-w-0 flex-1 items-center gap-1.5"
          >
            {track ? (
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-base leading-5 font-semibold text-fg">
                  {track.title}
                </span>
                <span className="truncate text-xs leading-4 text-fg-dim">{track.artist}</span>
              </div>
            ) : (
              <span
                data-testid="mix-deck-empty"
                // Two lines fit the head's 40 px, so a narrow deck still reads the whole hint.
                className="line-clamp-2 min-w-0 text-xs leading-4 text-fg-faint"
              >
                {loadKey ? tr('player.dropHint', { key: loadKey }) : tr('player.dropHintNoKey')}
              </span>
            )}
            <button
              type="button"
              data-testid={`mix-edit-${id}`}
              aria-label={tr('player.edit')}
              aria-disabled={!onEdit || undefined}
              aria-description={track && !onEdit ? tr('player.editOff') : undefined}
              onClick={onEdit}
              className={`press flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors motion-reduce:transition-none ${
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
            data-testid={`mix-head-time-${id}`}
            style={{ minWidth: '7ch', alignItems: mirrored ? 'flex-start' : 'flex-end' }}
            className="flex shrink-0 flex-col tabular-nums"
          >
            <span className="h-5 text-base leading-5 font-semibold text-fg">
              {loaded && (
                <AtHead head={head} of={atMs}>
                  {(playheadMs) => (
                    <span data-testid="mix-remaining">
                      −{cueClock(deck.durationMs - playheadMs)}
                    </span>
                  )}
                </AtHead>
              )}
            </span>
            <span className="flex h-4 items-center gap-1 text-xs leading-4 whitespace-nowrap text-fg-dim">
              {track?.bpm !== undefined && (
                <span data-testid="mix-head-bpm">{Math.round(track.bpm)}</span>
              )}
              {track?.bpm !== undefined && track.key && <span aria-hidden="true">·</span>}
              {track?.key && (
                <span data-testid="mix-key" className="text-fg">
                  {keyIn(track.key, keyNotation)}
                </span>
              )}
              {hint && (
                <span
                  data-testid="mix-key-hint"
                  data-fits={hint === 'fits'}
                  className={`font-semibold ${
                    hint === 'fits'
                      ? 'text-[var(--color-good-label)]'
                      : 'text-[var(--color-warn-label)]'
                  }`}
                >
                  {tr(hint === 'fits' ? 'editor.matchingMixFits' : 'editor.matchingMixClashes')}
                </span>
              )}
            </span>
          </div>
        </div>
        <div className="relative h-[30px] shrink-0 overflow-hidden rounded-md bg-[var(--color-field)]">
          {analysed ? (
            <>
              <CueWave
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
      </div>
      <div
        data-testid={`mix-controls-${id}`}
        className={`@container row-start-2 flex h-[146px] min-w-0 gap-1.5 ${mirrored ? 'col-start-2' : 'col-start-1'}`}
      >
        {mirrored ? groups.toReversed() : groups}
      </div>
      {/* Where the row lands: the deck's own column washed in its colour over its dimmed
          controls, never the mixer or the bar beside it, which a ring round the subgrid cut
          across. Its own grid cell, empty but for an absolute layer, so showing it moves
          nothing; the panel takes the drop. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none relative z-20 row-span-2 row-start-1 ${mirrored ? 'col-start-2' : 'col-start-1'}`}
      >
        <div
          data-testid="mix-deck-veil"
          style={{ '--veil-tone': TONE[letter], opacity: rowOver ? 1 : 0 } as React.CSSProperties}
          // Only towards the mixer does it reach past the deck: on the outer edge it would spill
          // past the deck's own width.
          className={`deck-veil absolute -inset-y-1.5 flex items-center justify-center rounded-xl ${
            mirrored ? 'right-0 -left-1.5' : 'left-0 -right-1.5'
          }`}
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

function Channel({ letter, deck }: { letter: Letter; deck: MixDeckControls }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const id = letter.toLowerCase()
  const knobs = [
    ['trim', 'Trim', deck.trim, deck.setTrim, TRIM_TOP_DB],
    ['hi', 'Hi', deck.hi, deck.setHi, EQ_TOP_DB],
    ['mid', 'Mid', deck.mid, deck.setMid, EQ_TOP_DB],
    ['low', 'Low', deck.low, deck.setLow, EQ_TOP_DB],
  ] as const
  return (
    <div className={`flex items-stretch gap-2 ${letter === 'B' ? 'flex-row-reverse' : ''}`}>
      <div className="flex w-8 flex-col items-center justify-between">
        {knobs.map(([knob, label, value, set, top]) => (
          <Knob
            key={knob}
            testid={`mix-knob-${id}-${knob}`}
            label={label}
            name={tr('editor.matchingMixOnDeck', { control: label, letter })}
            value={value}
            topDb={top}
            onChange={set}
          />
        ))}
      </div>
      <Meter letter={letter} deck={deck} />
      <div className="relative flex w-[18px] justify-center">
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
          onChange={(e) => deck.setFader(Number(e.target.value) / 100)}
          onDoubleClick={() => deck.setFader(1)}
          style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
          className="mix-range mix-range-vertical absolute inset-0 h-full w-full cursor-pointer"
        />
      </div>
    </div>
  )
}

function Mixer({ mix }: { mix: Decks }): React.JSX.Element {
  return (
    <div data-testid="mix-mixer" className="flex min-h-0 w-[170px] flex-1 justify-center gap-4">
      <Channel letter="A" deck={mix.a} />
      <Channel letter="B" deck={mix.b} />
    </div>
  )
}

function Crossfader({ mix }: { mix: Decks }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <label className="flex h-[18px] w-24 shrink-0 items-center gap-2">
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
      className={`press relative flex h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--color-panel-2)] px-2.5 text-xs font-semibold text-fg transition-colors motion-reduce:transition-none ${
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
// the other, and the two decks below them mirrored, A on the left and B on the right. Only
// loading a track changes them.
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
  const drops = useMeeting(a, b)
  const beats = useBarBeats(a, b)
  const { t: tr } = useTranslation()
  // A pair is kept in one library: tracks from two programs make none.
  const otherPrograms =
    !!mix.a.track && !!mix.b.track && mix.a.track.program !== mix.b.track.program
  const actionsA = deckActions(a, mix.master === 'a')
  const actionsB = deckActions(b, mix.master === 'b')
  useMixKeys(mix, actionsA, actionsB)
  // Nothing stops the decks when the view goes: they play on in Lista, where the toolbar's
  // pill says so and stops them, so the DJ edits a track there without breaking the blend.
  return (
    <div
      data-testid="mix-decks"
      data-compact={compact || undefined}
      className="flex min-h-0 flex-1 flex-col"
    >
      {!short && (
        <>
          <MixBar
            a={a.track}
            b={b.track}
            meter={<BeatMeter a={beats.a} b={beats.b} />}
            drops={<DropsPill drops={drops} onAlign={mix.alignDrops} />}
            quantize={<MixQuantize mix={mix} />}
          />
          <div
            data-testid="mix-lanes"
            style={{ gridTemplateRows: compact ? '64px 64px' : '88px 88px' }}
            className="relative -mx-8 grid shrink-0 grid-cols-1 gap-y-px border-b border-[var(--color-line)] bg-[var(--color-line)]"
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
        </>
      )}
      <div className="mt-3 grid shrink-0 grid-cols-[minmax(0,1fr)_auto_96px_auto_minmax(0,1fr)] grid-rows-[auto_auto] gap-3">
        <DeckPanel
          view={a}
          actions={actionsA}
          zoom={zoom}
          other={b.track}
          master={mix.master === 'a'}
          onMaster={() => mix.setMaster('a')}
          onEdit={edit.a}
          onRow={rows && { takes: rows.takes, load: rows.a }}
          loadKey={loadKeys?.a}
          compact={compact}
        />
        {/* Level with the decks: the pair beside their heads, the mixer and the crossfader
            together as tall as their control row, so neither row grows for the middle. */}
        <div
          data-testid="mix-center"
          className="relative z-10 col-span-3 col-start-2 row-span-2 row-start-1 grid grid-rows-subgrid"
        >
          {/* Its words never widen the middle, which would narrow the decks in one language
              and not another. */}
          <div className="flex flex-col items-stretch gap-1.5 pt-1 contain-inline-size">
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
            {short && (
              <div data-testid="mix-bar" className="flex flex-col gap-1.5">
                <div data-testid="mix-bar-row" className="flex h-7 items-center gap-2">
                  <BeatMeter a={beats.a} b={beats.b} fill />
                  <MixQuantize mix={mix} />
                </div>
                {/* Its own line, always held so nothing moves when it speaks, below the
                    overviews: the longest pill, French «Les deux drops dans 16 mesures», is
                    wider than the button and spills sideways where the decks are blank. No
                    width of its own, so its words never narrow the decks. */}
                <div className="flex h-6 w-0 justify-center self-center">
                  <div className="w-max">
                    <DropsPill drops={drops} onAlign={mix.alignDrops} />
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="flex h-[146px] flex-col items-center gap-1.5">
            <Mixer mix={mix} />
            <Crossfader mix={mix} />
          </div>
        </div>
        <DeckPanel
          view={b}
          actions={actionsB}
          zoom={zoom}
          other={a.track}
          master={mix.master === 'b'}
          onMaster={() => mix.setMaster('b')}
          onEdit={edit.b}
          onRow={rows && { takes: rows.takes, load: rows.b }}
          loadKey={loadKeys?.b}
          compact={compact}
        />
      </div>
    </div>
  )
}

// The player's decks: across the window under the toolbar, over the tab's tree and list.
export function PlayerDecks({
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
    <div
      data-testid="player-decks"
      className="shrink-0 border-b border-[var(--color-line)] px-8 pb-3"
    >
      <MixDecks
        mix={mix}
        compact={compact}
        short={short}
        onSave={onSave}
        edit={edit}
        rows={rows}
        loadKeys={loadKeys}
      />
    </div>
  )
}
