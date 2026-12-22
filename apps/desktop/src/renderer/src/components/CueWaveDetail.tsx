import { Check, Minus, Plus, Search, X } from 'lucide-react'
import type React from 'react'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import type { DropProposal } from '../../../shared/autoCue'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { nearestBeat } from '../../../shared/cueRules'
import { MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'
import { useThemeRgb } from '../hooks/useThemeRgb'
import { type DetailSource, paintWave, waveColumns } from '../lib/cueDetail'
import {
  type CueGhost,
  droppedStyle,
  GONE_OPACITY,
  HOT_MARK_PX,
  MARK_HALF_PX,
  markStyle,
  placeCues,
  visibleGhost,
  WAVE_MARK_LANE_PX,
} from '../lib/cueMarks'
import {
  DEFAULT_ZOOM_BARS,
  detailWindow,
  type Playhead,
  snapToBeat,
  wheelZoom,
  zoomStep,
} from '../lib/cuePlayhead'
import { barLines } from '../lib/cueWave'
import { formatTime, signedMs } from '../lib/duration'
import { READ_BACK_MS } from '../lib/gridAdjust'
import type { GridBeforeShown } from '../lib/gridBeforeShown'
import { lineWithin, magnetDelta } from '../lib/gridDrag'
import { GRID_FADE_FROM, gridLaidMotion, translateXOf } from '../lib/gridLaid'
import { prefersReducedMotion, stateDurationMs } from '../lib/motion'
import { CueGridLoupe, LOUPE_HALF_SPAN_MS, LOUPE_WIDTH_PX } from './CueGridLoupe'
import type { WaveCue } from './CueWave'
import { GhostCall } from './GhostCall'
import { Tooltip } from './Tooltip'

const STAGE_MIN_HEIGHT = '160px'
export const STAGE_MAX_HEIGHT = '360px'
const COMPACT_HEIGHT = '96px'
const WAVE_SPAN = 0.8
const STRIP_WINDOWS = 3
const DRAG_PX = 3
const SWIPE_SETTLE_MS = 200
const MOMENTUM_STEPS = 4
const MAGNET_PX = 7
const FINE_FACTOR = 0.25
const DELTA_LABEL_GAP_PX = 14
const LOUPE_TOP_GAP_PX = 6
const LOUPE_KICK_MARGIN_MS = 5
const BAR_LINE_OPACITY = 0.9
const BEAT_LINE_OPACITY = 0.6
const NOTCH_PX = 7
const NOTCH_OPACITY = 0.75
// Dimmer than the notches, so the grid Cuadrar replaced never reads as the one in force.
const GRID_BEFORE_OPACITY = 0.5
// Shown at once, so the pointer on Cuadrar is answered with no wait; gone with a short fade, on
// opacity alone, so the compositor fades it over a wave that slides.
const GRID_BEFORE_FADE =
  'transition-opacity duration-200 ease-standard data-[shown=true]:transition-none data-[shown=false]:opacity-0 motion-reduce:transition-none'
// A transition and not keyframes: a grid laid again halfway goes on from where its lines are.
// Started some ms ago, as on a wave mounted anew halfway, it starts that far into its course.
const gridLaidTransition = (goneMs: number): string => {
  const since = goneMs > 0 ? ` -${goneMs}ms` : ''
  return `transform var(--duration-state) var(--ease-standard)${since}, opacity var(--duration-state) var(--ease-standard)${since}`
}
const sameLines = (a: { ms: number }[], b: { ms: number }[]): boolean =>
  a.length === b.length && a.every((line, i) => line.ms === b[i].ms)
// The grid the press's save reads back is the fit as the program keeps it, rekordbox to the
// millisecond: the lines on screen within that of the ones the slide moves are still them.
const nearAny = (ms: number, lines: number[]): boolean =>
  lines.length > 0 && Math.abs(lines[nearestBeat(lines, ms)] - ms) <= READ_BACK_MS
function readBackLines(
  laid: { ms: number }[],
  drawn: { ms: number }[],
  fromMs: number,
  span: number,
): boolean {
  const [a, b] = [laid.map((l) => l.ms), drawn.map((l) => l.ms)]
  const seen = (ms: number) => ms >= fromMs && ms <= fromMs + span
  return (
    a.filter(seen).every((ms) => nearAny(ms, b)) && b.filter(seen).every((ms) => nearAny(ms, a))
  )
}
function liveOf(el: HTMLElement): { px: number; opacity: number } {
  const style = getComputedStyle(el)
  return { px: translateXOf(style.transform), opacity: Number.parseFloat(style.opacity) || 1 }
}

function settle(el: HTMLElement): void {
  delete el.dataset.laid
  el.style.transition = ''
  el.style.transform = ''
  el.style.opacity = ''
  el.style.willChange = ''
}

// How much the mix dims what has played, so what is still to come stands out.
const PLAYED_DIM = 0.45
const MIN_BEAT_GAP_PX = 8
const MIN_WHOLE_BEAT_GAP_PX = 24
const MIN_BAR_GAP_PX = 10
const PHRASE_BARS = 4
const BAR_NUMBER_INSET_PX = 4
const BAR_NUMBER_DIGIT_PX = 6
const CALL_MARK_HALF_PX = 5
const ZOOM_BUTTON =
  'press flex h-6 w-6 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg disabled:pointer-events-none disabled:opacity-40'

function Layer({
  on,
  layerRef,
  children,
}: {
  on: boolean
  layerRef: React.RefObject<HTMLDivElement | null>
  children: React.ReactNode
}): React.ReactNode {
  return on ? (
    <div
      ref={layerRef}
      data-testid="cue-detail-layer"
      className="absolute inset-0 will-change-transform"
    >
      {children}
    </div>
  ) : (
    children
  )
}

export function CueZoom({
  bars,
  onZoom,
  onReset,
  row,
}: {
  bars: number
  onZoom: (dir: 'in' | 'out') => void
  onReset?: () => void
  row?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const buttons = [
    ['cue-zoom-in', 'editor.cues.zoomIn', Plus, () => onZoom('in'), zoomStep(bars, 'in') === bars],
    [
      'cue-zoom-reset',
      'editor.cues.zoomReset',
      Search,
      () => onReset?.(),
      bars === DEFAULT_ZOOM_BARS,
    ],
    [
      'cue-zoom-out',
      'editor.cues.zoomOut',
      Minus,
      () => onZoom('out'),
      zoomStep(bars, 'out') === bars,
    ],
  ] as const
  return (
    <div
      data-testid="cue-zoom"
      className={
        row
          ? 'flex h-7 shrink-0 items-center gap-0.5'
          : 'absolute top-0 right-full mr-1 flex flex-col gap-1'
      }
    >
      {(row ? [buttons[2], buttons[1], buttons[0]] : buttons).map(([id, label, Icon, act, off]) => (
        <button
          key={id}
          type="button"
          data-testid={id}
          aria-label={t(label)}
          disabled={off}
          onClick={act}
          className={ZOOM_BUTTON}
        >
          <Tooltip label={t(label)} />
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

const SAME_TEMPO = 0.01
// How far, in windows, a followed playhead may move before the window is drawn around it again.
const FOLLOW_REACH = 0.5
// The share of that reach at which a playing wave asks for its next draw. The draw lands a frame
// or more later, and the wave keeps sliding the drawing on screen meanwhile: asked at the edge of
// what was drawn, it had nothing left to slide into and stood still until the draw came. Only the
// draw moves the anchor: moved before it landed, the ticks in between slid the old drawing by
// the new anchor and the wave jumped back.
const REDRAW_AHEAD = 0.9

function spanAt(beats: number[], ms: number, bars: number): number {
  const window = detailWindow(beats, ms, bars)
  return window.toMs - window.fromMs
}

// The first of beats in time order at or after ms.
function firstFrom(beats: { ms: number }[], ms: number): number {
  let lo = 0
  let hi = beats.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (beats[mid].ms < ms) lo = mid + 1
    else hi = mid
  }
  return lo
}

function onDevicePixel(playheadMs: number, span: number, width: number): number {
  if (!(width > 0) || !(span > 0)) return playheadMs
  const dpr = globalThis.devicePixelRatio || 1
  return (Math.round(((playheadMs * width) / span) * dpr) / dpr / width) * span
}

export function CueWaveDetail({
  source,
  grid,
  cues,
  selected,
  playheadMs,
  head,
  playing,
  bars,
  quantize,
  onScrub,
  placeFrom,
  onZoom,
  compact,
  onPlace,
  onHover,
  onMarkMenu,
  onMenu,
  cursorMs,
  ghost: rawGhost,
  movable,
  offGrid,
  onMoveMark,
  onMarkDrag,
  proposals,
  onAcceptProposal,
  canAcceptProposals = true,
  onDropProposal,
  gridDrag,
  fit,
  barNumbers,
  exactWhenPaused,
  loop,
  gridBefore,
  gridBeforeShown,
}: {
  source: DetailSource | null
  grid: { ms: number; beat: number }[]
  cues: WaveCue[]
  selected: string | null
  playheadMs?: number
  head?: Playhead
  playing?: boolean
  bars: number
  quantize: CueQuantize
  onScrub: (ms: number) => void
  // Where the playhead is for moving it, when that runs ahead of where it is drawn: a deck
  // draws where it sounds and is sent from where a change made now lands.
  placeFrom?: () => number
  onZoom: (dir: 'in' | 'out') => void
  compact?: boolean
  onPlace?: (ms: number) => void
  onHover?: (ms: number | null) => void
  onMarkMenu?: (at: { key: string; clientX: number; clientY: number }) => void
  onMenu?: (at: { ms: number; clientX: number; clientY: number }) => void
  cursorMs?: number
  ghost?: CueGhost
  movable?: string[]
  offGrid?: string[]
  onMoveMark?: (key: string, ms: number) => void
  onMarkDrag?: (dragging: boolean) => void
  proposals?: DropProposal[]
  onAcceptProposal?: (ms: number) => void
  canAcceptProposals?: boolean
  onDropProposal?: (ms: number) => void
  gridDrag?: {
    armed: boolean
    onMove: (lineMs: number, deltaMs: number) => void
    onEnd: (cancelled: boolean) => void
    kickNear?: (ms: number) => number | null
    kickAt?: (ms: number) => number | null
    onJump?: (lineMs: number, deltaMs: number) => void
    onPress?: () => void
  }
  fit?: boolean
  barNumbers?: boolean
  // The cue editor's: the wave follows `head` by sliding only while it plays, and paused it is
  // drawn exactly around the playhead on every move, where marks are placed and dragged.
  exactWhenPaused?: boolean
  // A loop going round, tinted in its deck's colour.
  loop?: { startMs: number; endMs: number; color: string }
  // The grid Cuadrar replaced, as it was drawn, to judge the new lines against by eye. Only to
  // look at: placing, snapping and grabbing go by `grid`.
  // `moveMs`: the one move of a grid of one tempo kept at its tempo, null where it differs along
  // the track and no figure is told.
  // program: the program's grid under a quick review, judged against the proposal over it,
  // drawn at the strength its theme gives it (--grid-before-opacity) instead of half.
  gridBefore?: { beats: { ms: number; beat: number }[]; moveMs: number | null; program?: true }
  // When the grid before is shown, where it is not for good. Each show or hide only flips the
  // layer that holds it: the wave is not drawn again for it, playing or not.
  gridBeforeShown?: GridBeforeShown
}): React.JSX.Element {
  const { t } = useTranslation()
  const whyOf = (quietBars: number) =>
    quietBars > 0 ? t('editor.cues.auto.why', { count: quietBars }) : t('editor.cues.auto.whyNone')
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const beats = useMemo(() => grid.map((b) => b.ms), [grid])
  const drawn = useMemo(() => withCutFirstBeat(grid), [grid])
  const lines = useMemo(() => barLines(drawn).map((b) => b.ms), [drawn])
  // Counted on the grid as read, not on the drawn one, whose added cut beat is no bar of the track.
  const barNumberOf = useMemo(() => new Map(barLines(grid).map((b, i) => [b.ms, i + 1])), [grid])
  const painter = useRef<{
    g: CanvasRenderingContext2D
    width: number
    height: number
  } | null>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const nowMs = (): number => (head ? head.get() : (playheadMs ?? 0))
  const placedMs = (): number => placeFrom?.() ?? nowMs()
  // With a playhead to follow, the window is drawn around where the playhead was when it last
  // had to be, and the layers slide by the distance since, so a frame of playing draws nothing
  // in React.
  const anchor = useRef<number | null>(null)
  const anchorAsked = useRef(false)
  const slidMs = useRef(0)
  const kept = useRef<{ beats: number[]; bars: number; span: number } | null>(null)
  const live = nowMs()
  const sliding = head !== undefined && (playing === true || !exactWhenPaused)
  if (
    head &&
    (!sliding ||
      anchor.current === null ||
      anchorAsked.current ||
      kept.current?.bars !== bars ||
      kept.current?.beats !== beats ||
      Math.abs(live - anchor.current) >
        FOLLOW_REACH * (kept.current?.span ?? spanAt(beats, live, bars)))
  ) {
    anchor.current = live
    anchorAsked.current = false
  }
  const drawnAt = head ? (anchor.current as number) : (playheadMs ?? 0)
  const local = detailWindow(beats, drawnAt, bars)
  const localSpan = local.toMs - local.fromMs
  if (
    kept.current === null ||
    kept.current.beats !== beats ||
    kept.current.bars !== bars ||
    Math.abs(localSpan - kept.current.span) > kept.current.span * SAME_TEMPO
  )
    kept.current = { beats, bars, span: localSpan }
  const span = kept.current.span
  const viewMs =
    playing && !head ? onDevicePixel(drawnAt, span, painter.current?.width ?? 0) : drawnAt
  const fromMs = viewMs - span / 2
  const toMs = viewMs + span / 2
  const reach = sliding ? span * FOLLOW_REACH : 0
  const lo = fromMs - reach
  const hi = toMs + reach
  const snapMs = useMemo(() => quantizePoints(grid, quantize), [grid, quantize])
  const latest = useRef({
    span,
    beats,
    placedMs,
    playing,
    sliding,
    onScrub,
    onZoom,
    onPlace,
    onHover,
    gridDrag,
  })
  latest.current = {
    span,
    beats,
    placedMs,
    playing,
    sliding,
    onScrub,
    onZoom,
    onPlace,
    onHover,
    gridDrag,
  }
  const [drag, setDrag] = useState<{
    x0: number
    ms0: number
    width: number
    pick: number | null
  } | null>(null)
  const moved = useRef(false)
  useEffect(() => {
    if (!drag) return
    moved.current = false
    let scrubbed: number | null = null
    const move = (e: MouseEvent) => {
      if (!moved.current && Math.abs(e.clientX - drag.x0) <= DRAG_PX) return
      moved.current = true
      const ms = snapToBeat(
        latest.current.beats,
        drag.ms0 - ((e.clientX - drag.x0) / drag.width) * latest.current.span,
      )
      if (ms === scrubbed) return
      scrubbed = ms
      latest.current.onScrub(ms)
    }
    const up = () => {
      if (!moved.current && drag.pick !== null) latest.current.onPlace?.(drag.pick)
      setDrag(null)
    }
    const cancel = () => setDrag(null)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('blur', cancel)
    }
  }, [drag])
  const [gridGrab, setGridGrab] = useState<{
    x0: number
    lineMs: number
    width: number
    span: number
    left: number
    top: number
    bar: boolean
  } | null>(null)
  const [gridMoved, setGridMoved] = useState<{
    deltaMs: number
    snapped: boolean
    kick: number | null
    x: number
    y: number
  } | null>(null)
  const [altHeld, setAltHeld] = useState(false)
  const overStage = useRef(false)
  // ⌥ alone decides whether a press takes the grid, so the cursor and the cue ghost follow the
  // key as it goes down or up, with the mouse still, through a drag and through a swipe.
  useEffect(() => {
    const onAlt = (e: KeyboardEvent) => {
      if (e.key !== 'Alt') return
      const down = e.type === 'keydown'
      setAltHeld(down)
      if (down && overStage.current) latest.current.onHover?.(null)
    }
    const blur = () => setAltHeld(false)
    window.addEventListener('keydown', onAlt)
    window.addEventListener('keyup', onAlt)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', onAlt)
      window.removeEventListener('keyup', onAlt)
      window.removeEventListener('blur', blur)
    }
  }, [])
  useEffect(() => {
    if (!gridGrab) return
    let started = false
    let finished = false
    let lastX = gridGrab.x0
    let rawPx = 0
    const move = (e: MouseEvent) => {
      if (!started && Math.abs(e.clientX - gridGrab.x0) <= DRAG_PX) return
      started = true
      // The movement is added segment by segment, so pressing or letting go of ⇧ only changes
      // the speed from here on, and the line stays where it is.
      rawPx += (e.clientX - lastX) * (e.shiftKey ? FINE_FACTOR : 1)
      lastX = e.clientX
      const rawDeltaMs = (rawPx / gridGrab.width) * gridGrab.span
      // One lookup per move serves the magnet and the loupe: the kick near where the mouse put
      // the line is the one the magnet takes, and the one the loupe centres on either way.
      const kick = latest.current.gridDrag?.kickNear?.(gridGrab.lineMs + rawDeltaMs) ?? null
      const { deltaMs, snapped } =
        kick !== null && !e.shiftKey
          ? magnetDelta({
              lineMs: gridGrab.lineMs,
              rawDeltaMs,
              kickNear: () => kick,
              reachMs: (MAGNET_PX / gridGrab.width) * gridGrab.span,
            })
          : { deltaMs: rawDeltaMs, snapped: false }
      latest.current.gridDrag?.onMove(gridGrab.lineMs, deltaMs)
      setGridMoved({
        deltaMs,
        snapped,
        kick,
        x: e.clientX - gridGrab.left,
        y: e.clientY - gridGrab.top,
      })
    }
    const finish = (cancelled: boolean) => {
      finished = true
      if (started) latest.current.gridDrag?.onEnd(cancelled)
      setGridMoved(null)
      setGridGrab(null)
    }
    const up = () => finish(false)
    const blur = () => finish(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !started) return
      e.stopImmediatePropagation()
      finish(true)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('blur', blur)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('blur', blur)
      window.removeEventListener('keydown', onKey, true)
      if (!finished && started) latest.current.gridDrag?.onEnd(false)
    }
  }, [gridGrab])
  const gridDragOff = gridDrag === undefined
  useEffect(() => {
    if (!gridDragOff) return
    setGridGrab(null)
    setGridMoved(null)
  }, [gridDragOff])
  const [markDrag, setMarkDrag] = useState<{
    key: string
    x0: number
    left: number
    width: number
    fromMs: number
    span: number
    snapMs: number[]
  } | null>(null)
  const [dragAt, setDragAt] = useState<number | null>(null)
  const markLatest = useRef({ onMoveMark, onMarkDrag })
  markLatest.current = { onMoveMark, onMarkDrag }
  const markDragging = markDrag !== null
  useEffect(() => {
    markLatest.current.onMarkDrag?.(markDragging)
  }, [markDragging])
  useEffect(() => {
    if (!markDrag) return
    let ms: number | null = null
    const move = (e: MouseEvent) => {
      if (ms === null && Math.abs(e.clientX - markDrag.x0) <= DRAG_PX) return
      const at =
        markDrag.fromMs +
        ((e.clientX - markDrag.left) / Math.max(markDrag.width, 1)) * markDrag.span
      ms = markDrag.snapMs[nearestBeat(markDrag.snapMs, at)]
      setDragAt(((ms - markDrag.fromMs) / markDrag.span) * 100)
    }
    const up = () => {
      if (ms !== null) markLatest.current.onMoveMark?.(markDrag.key, ms)
      setDragAt(null)
      setMarkDrag(null)
    }
    const cancel = () => {
      setDragAt(null)
      setMarkDrag(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      cancel()
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [markDrag])
  const grab = (key: string) =>
    onMoveMark && movable?.includes(key)
      ? {
          onMouseDown: (e: React.MouseEvent) => {
            if (e.button !== 0) return
            const rect = stageRef.current?.getBoundingClientRect()
            if (!rect || rect.width <= 0) return
            e.stopPropagation()
            onHover?.(null)
            setMarkDrag({
              key,
              x0: e.clientX,
              left: rect.left,
              width: rect.width,
              fromMs: shownFromMs(),
              span,
              snapMs,
            })
          },
        }
      : {}
  // Where the window stands now: slid since it was drawn, it starts that much further on, and a
  // press read against the drawn one landed up to half a window from the bar under the pointer.
  // Read from the slide the layers show, not the playhead: a jump moves the anchor at once and
  // the wave only on its next render.
  const shownFromMs = (): number => (sliding ? fromMs + slidMs.current : fromMs)
  const shownLines = (): number[] => {
    const from = shownFromMs()
    return drawn.map((b) => b.ms).filter((ms) => ms >= from && ms <= from + span)
  }
  const lineAt = (clientX: number, rect: DOMRect, reach: number): number | null =>
    lineWithin(
      shownLines(),
      shownFromMs() + ((clientX - rect.left) / rect.width) * span,
      (reach / rect.width) * span,
    )
  const grabbedMs =
    gridMoved === null || gridGrab === null ? gridGrab?.lineMs : gridGrab.lineMs + gridMoved.deltaMs
  const grabbedLine =
    grabbedMs === undefined ? null : lineWithin(shownLines(), grabbedMs, Number.POSITIVE_INFINITY)
  const snapped = gridMoved?.snapped === true
  // Past this the kick is near the edge of the box, so with the magnet released the loupe
  // follows the line instead and the line never leaves it.
  const kick = gridMoved?.kick ?? null
  const loupeCentreMs =
    grabbedMs === undefined
      ? undefined
      : kick !== null && Math.abs(kick - grabbedMs) <= LOUPE_HALF_SPAN_MS - LOUPE_KICK_MARGIN_MS
        ? kick
        : grabbedMs
  const loupeTone = gridGrab?.bar ? 'bar' : snapped ? 'snapped' : 'beat'
  const gridCursor = gridDrag !== undefined && (gridDrag.armed || gridGrab !== null || altHeld)
  const snapAt = (clientX: number, rect: DOMRect): number =>
    snapMs[nearestBeat(snapMs, shownFromMs() + ((clientX - rect.left) / rect.width) * span)]
  // A line, a mark or the wave in hand turns the mouse into milliseconds with the window it was
  // grabbed in, so a zoom or a swipe then would leave it behind the pointer.
  const grabbing = useRef(false)
  grabbing.current = gridGrab !== null || markDrag !== null || drag !== null
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    let pending = 0
    let swipe = { carry: 0, at: Number.NEGATIVE_INFINITY, last: 0, shrinking: 0, coasting: false }
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        if (grabbing.current) return
        const step = wheelZoom(pending, e.deltaY)
        pending = step.pending
        if (step.dir) latest.current.onZoom(step.dir)
        return
      }
      const going = e.timeStamp - swipe.at <= SWIPE_SETTLE_MS
      if (!going && Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
      e.preventDefault()
      if (grabbing.current) return
      if (!going) swipe = { carry: 0, at: e.timeStamp, last: 0, shrinking: 0, coasting: false }
      swipe.at = e.timeStamp
      // Once the fingers lift the trackpad keeps sending the swipe as momentum, each step a
      // little smaller than the one before. The DJ swipes to land on a beat, so after a run of
      // shrinking steps the rest is ignored, until the fingers push again.
      const size = Math.abs(e.deltaX)
      swipe.shrinking = size > 0 && size < swipe.last ? swipe.shrinking + 1 : 0
      if (size > swipe.last) swipe.coasting = false
      else if (swipe.shrinking >= MOMENTUM_STEPS) swipe.coasting = true
      swipe.last = size
      if (swipe.coasting) return
      const { span, beats } = latest.current
      const playheadMs = latest.current.placedMs()
      const deltaMs = (e.deltaX / stage.getBoundingClientRect().width) * span
      // The swipe keeps what it has not yet moved, so the small steps of a slow swipe add up, and
      // counts from the live playhead, so playback during the swipe is never thrown away. It
      // stops at the first and last beat, so turning round there moves at once.
      const raw = Math.min(
        Math.max(playheadMs + swipe.carry + deltaMs, Math.min(beats[0] ?? 0, playheadMs)),
        Math.max(beats.at(-1) ?? Number.POSITIVE_INFINITY, playheadMs),
      )
      const ms = snapToBeat(beats, raw)
      if ((ms - playheadMs) * deltaMs <= 0) {
        swipe.carry = raw - playheadMs
        return
      }
      swipe.carry = raw - ms
      latest.current.onHover?.(null)
      latest.current.onScrub(ms)
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [])
  // The strip reads its colours as it paints, so a theme switch has to repaint it.
  const theme = `${useThemeRgb('--color-accent')} ${useThemeRgb('--color-fg-faint')}`
  const strip = useRef<{
    data: unknown
    theme: string
    fromMs: number
    toMs: number
    span: number
    width: number
    height: number
    dpr: number
  } | null>(null)
  const sync = (force: boolean, room?: { width: number; height: number }) => {
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!canvas || !stage) return
    if (force || !painter.current) {
      const g = painter.current?.g ?? canvas.getContext('2d')
      if (!g) return
      painter.current = {
        g,
        width: Math.max(1, Math.round(room?.width ?? stage.getBoundingClientRect().width)),
        height: Math.max(
          1,
          Math.round(
            room ? room.height - WAVE_MARK_LANE_PX : canvas.getBoundingClientRect().height,
          ),
        ),
      }
    }
    const { g, width, height } = painter.current
    const dpr = window.devicePixelRatio || 1
    const data =
      source &&
      ('words' in source ? source.words : 'fine' in source ? source.fine.levels : source.wave)
    const was = strip.current
    if (
      force ||
      !was ||
      was.data !== data ||
      was.theme !== theme ||
      was.width !== width ||
      was.height !== height ||
      was.dpr !== dpr ||
      was.span !== span ||
      fromMs < was.fromMs ||
      toMs > was.toMs
    ) {
      const columns = Math.round(width * STRIP_WINDOWS * dpr)
      if (canvas.width !== columns) canvas.width = columns
      if (canvas.height !== height * dpr) canvas.height = height * dpr
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, canvas.width, canvas.height)
      const reach = ((STRIP_WINDOWS - 1) / 2) * span
      strip.current = {
        data,
        theme,
        fromMs: fromMs - reach,
        toMs: toMs + reach,
        span,
        width,
        height,
        dpr,
      }
      if (source) {
        const style = getComputedStyle(canvas)
        paintWave(
          g,
          waveColumns(source, fromMs - reach, toMs + reach, columns),
          canvas.height,
          {
            peak: style.getPropertyValue('--color-fg-faint').trim(),
            body: style.getPropertyValue('--color-accent').trim(),
          },
          WAVE_SPAN,
        )
      }
    }
    const drawn = strip.current as NonNullable<typeof strip.current>
    canvas.style.left = `${((drawn.fromMs - fromMs) / span) * 100}%`
    canvas.style.width = `${((drawn.toMs - drawn.fromMs) / span) * 100}%`
  }
  const [stageWidth, setStageWidth] = useState(0)
  useLayoutEffect(() => {
    setStageWidth(stageRef.current?.getBoundingClientRect().width ?? 0)
  }, [])
  // Lines closer than this read as a curtain over the wave instead of a grid: a far zoom keeps
  // the beats out, then keeps only the bar that opens each phrase.
  const beatGapPx = stageWidth > 0 ? stageWidth / (bars * 4) : Number.POSITIVE_INFINITY
  const beatsShown = beatGapPx >= MIN_BEAT_GAP_PX || gridGrab !== null
  const barEvery = beatGapPx * 4 >= MIN_BAR_GAP_PX ? 1 : PHRASE_BARS
  // A number needs room for its widest digits on its own: on a narrow deck the numbers of
  // neighbouring bars ran into each other, so they step to every other bar, or fewer. Sized for
  // the track's last bar, so the spacing does not change as the numbers on screen gain a digit.
  const widestNumberPx =
    String(barNumberOf.size).length * BAR_NUMBER_DIGIT_PX + 2 * BAR_NUMBER_INSET_PX
  let numberEvery = barEvery
  while (beatGapPx * 4 * numberEvery < widestNumberPx) numberEvery *= 2
  // The old grid is drawn as the new one is, at the zooms that draw every bar, and not while a
  // line is in hand: a grab draws every beat at once, and the grid is the DJ's from there on.
  const hasBefore = gridBefore !== undefined
  const drawnMs = useMemo(() => (hasBefore ? drawn.map((b) => b.ms) : []), [drawn, hasBefore])
  const apartPx = 0.5 / (globalThis.devicePixelRatio || 1)
  const ghostOn = hasBefore && gridGrab === null && barEvery === 1
  // A beat of the program's grid under review is a line of the stage's height: 21 px apart, at
  // 16 bars on a wide deck, they read as a curtain where the proposal's notches still read.
  const oldBeatsShown =
    beatsShown && (gridBefore?.program !== true || beatGapPx >= MIN_WHOLE_BEAT_GAP_PX)
  const oldShown = useMemo(() => {
    if (!ghostOn || !gridBefore) return []
    // Each old line is drawn only where it stands apart from the new line it would be read
    // against: within half a device pixel it would only thicken it. An old downbeat stands
    // against the new downbeats alone, so a bar moved by a beat still shows.
    const shown: { ms: number; beat: number }[] = []
    const old = gridBefore.beats
    for (let i = firstFrom(old, lo); i < old.length && old[i].ms <= hi; i++) {
      const b = old[i]
      if (!oldBeatsShown && b.beat !== 1) continue
      const against = b.beat === 1 || !beatsShown ? lines : drawnMs
      const near = against[nearestBeat(against, b.ms)]
      if (near === undefined || (Math.abs(b.ms - near) / span) * stageWidth > apartPx) shown.push(b)
    }
    return shown
  }, [
    ghostOn,
    gridBefore,
    lo,
    hi,
    oldBeatsShown,
    beatsShown,
    lines,
    drawnMs,
    span,
    stageWidth,
    apartPx,
  ])
  // A figure only where the fit moved a grid of one tempo and kept it, handed over with the grid.
  // With another tempo or stretches the move differs along the track and the lines tell it. Only
  // at the zooms that draw the grid it had: it is how far those lines moved.
  const moveMs = ghostOn && gridBefore ? gridBefore.moveMs : null
  const shownBy = useCallback(
    (el: HTMLElement | null) => {
      if (!el || !gridBeforeShown) return
      const show = () => {
        el.dataset.shown = String(gridBeforeShown.get())
      }
      show()
      const stop = gridBeforeShown.subscribe(show)
      return () => {
        stop()
        delete el.dataset.shown
      }
    },
    [gridBeforeShown],
  )
  // Put in the page as it is to be seen: set a moment after, a hidden layer faded out from shown
  // each time the editor mounted anew, as if a fit had just been laid.
  const shownNow = gridBeforeShown ? String(gridBeforeShown.get()) : undefined
  // The new grid moves into place by its own layer, outside React, so a playing wave is not drawn
  // again for it and the layer that slides with the playhead is left alone.
  const liveGridRef = useRef<HTMLDivElement>(null)
  const carried = useRef<{ drawn: typeof drawn; px: number; opacity: number } | null>(null)
  const start = (el: HTMLElement, px: number, opacity: number, goneMs: number) => {
    el.dataset.laid = px !== 0 ? 'slide' : 'fade'
    if (px !== 0) {
      el.style.transform = `translateX(${px}px)`
      el.style.willChange = 'transform'
    }
    if (opacity < 1) el.style.opacity = String(opacity)
    el.getBoundingClientRect()
    el.style.transition = gridLaidTransition(goneMs)
    el.style.transform = ''
    el.style.opacity = ''
  }
  const stop = (el: HTMLElement) => {
    settle(el)
    gridBeforeShown?.keepLaid(null)
  }
  // Another grid or another zoom puts the lines where they belong at once: a slide meant for the
  // last one would carry them past it. Where it is a fit laid again, its slide goes on from
  // where the lines were, read here before they are put back. The very lines drawn again, by a
  // save read back or a button gone busy, are no other grid, and the slide runs on.
  const drawnBy = useRef({ drawn, span, stageWidth })
  useLayoutEffect(() => {
    const was = drawnBy.current
    drawnBy.current = { drawn, span, stageWidth }
    const el = liveGridRef.current
    if (!el?.dataset.laid) return
    if (was.span === span && was.stageWidth === stageWidth && sameLines(was.drawn, drawn)) return
    carried.current = { drawn, ...liveOf(el) }
    settle(el)
    gridBeforeShown?.keepLaid(null)
  }, [drawn, span, stageWidth, gridBeforeShown])
  // The lines the last commit drew. An Accept under a quick review lays the very grid the
  // proposal already drew, and nothing on screen moves.
  const drewBefore = useRef(drawn)
  useEffect(() => {
    carried.current = null
    drewBefore.current = drawn
  })
  const lay = () => {
    const el = liveGridRef.current
    if (!el || !gridBefore || !(span > 0)) return
    if (sameLines(drewBefore.current, drawn)) return
    const live = carried.current?.drawn === drawn ? carried.current : liveOf(el)
    carried.current = null
    stop(el)
    const from = shownFromMs()
    // From the lines on screen and not the grid the fit replaced: an undo lays the fit again
    // over the DJ's own move by hand, and the lines would jump back past where they stood.
    const motion = gridLaidMotion(
      drawn.filter((b) => b.ms >= from && b.ms <= from + span && (beatsShown || b.beat === 1)),
      drewBefore.current,
      stageWidth / span,
    )
    if (motion === null) return
    const slides = motion !== 'fade' && !prefersReducedMotion()
    const px = slides ? motion.slidePx + live.px : 0
    const opacity = slides || live.opacity < 1 ? live.opacity : GRID_FADE_FROM
    if (px === 0 && opacity === 1) return
    start(el, px, opacity, 0)
    const at = Date.now()
    gridBeforeShown?.keepLaid({
      lines: drawn,
      fromMs: (px * span) / stageWidth,
      opacity,
      at,
      endsAt: at + stateDurationMs(),
    })
  }
  const layLatest = useRef(lay)
  layLatest.current = lay
  useLayoutEffect(() => gridBeforeShown?.onLaid(() => layLatest.current()), [gridBeforeShown])
  // A wave mounted anew while a fit's motion runs, as Cuadrar's own save mounts the editor, goes
  // on with it from where it is by now: started over it slid twice, put in place it jumped. Once
  // it knows its width, which the first commit of a wave does not.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the wave coming in takes up a motion under way; a redraw of this one is already in it, and one stopped forgot it.
  useLayoutEffect(() => {
    const el = liveGridRef.current
    const run = gridBeforeShown?.laid()
    if (!el || !run || !(span > 0) || !(stageWidth > 0) || el.dataset.laid) return
    if (!readBackLines(run.lines, drawn, shownFromMs(), span)) return
    start(el, (run.fromMs * stageWidth) / span, run.opacity, Date.now() - run.at)
  }, [gridBeforeShown, stageWidth])
  const syncLatest = useRef(sync)
  syncLatest.current = sync
  useLayoutEffect(() => syncLatest.current(false))
  const underRef = useRef<HTMLDivElement>(null)
  const overRef = useRef<HTMLDivElement>(null)
  const marksRef = useRef<HTMLElement[]>([])
  const slide = (now: number) => {
    const at = anchor.current
    const { span, playing } = latest.current
    if (at === null || !(span > 0)) return
    slidMs.current = now - at
    const dpr = globalThis.devicePixelRatio || 1
    const px = -((now - at) / span) * (painter.current?.width ?? 0)
    const shift = `translateX(${playing ? Math.round(px * dpr) / dpr : px}px)`
    for (const layer of [underRef.current, overRef.current])
      if (layer) layer.style.transform = shift
    // The marks stay out of the sliding layers so the edge pins them as it does a still wave: each
    // is placed by its distance from the playhead, and hidden once it is beyond the window.
    const shiftPct = -((now - at) / span) * 100
    for (const mark of marksRef.current) {
      const place = Number(mark.dataset.at) + shiftPct
      mark.style.display = place < 0 || place > 100 ? 'none' : ''
      mark.style.left = `clamp(${MARK_HALF_PX}px, ${place}%, calc(100% - ${MARK_HALF_PX}px))`
    }
  }
  const slideLatest = useRef(slide)
  slideLatest.current = slide
  // The marks only change with a draw, so they are looked up here and not on every tick.
  useLayoutEffect(() => {
    marksRef.current = Array.from(
      stageRef.current?.querySelectorAll<HTMLElement>('[data-at]') ?? [],
    )
  })
  useLayoutEffect(() => {
    if (head) slideLatest.current(head.get())
  })
  useLayoutEffect(() => {
    if (!head) return
    return head.subscribe(() => {
      const now = head.get()
      const { span, sliding } = latest.current
      const was = strip.current
      if (
        !sliding ||
        anchor.current === null ||
        Math.abs(now - anchor.current) > FOLLOW_REACH * span ||
        (was && (now - span / 2 < was.fromMs || now + span / 2 > was.toMs))
      ) {
        anchorAsked.current = true
        redraw()
        return
      }
      slideLatest.current(now)
      if (
        !anchorAsked.current &&
        Math.abs(now - anchor.current) > REDRAW_AHEAD * FOLLOW_REACH * span
      ) {
        anchorAsked.current = true
        redraw()
      }
    })
  }, [head])
  useEffect(() => {
    const stage = stageRef.current
    if (!stage || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      setStageWidth(entry.contentRect.width)
      syncLatest.current(true, entry.contentRect)
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])
  const { hot, calls } = placeCues(
    cues.map((c) => ({ ...c, ms: c.ms - fromMs })),
    span,
    reach,
  )
  const pendingOf = new Map(cues.map((c) => [c.key, c.pending]))
  // A bar number under a cue's mark read as part of it («F 29» for bar 129, «▼29» for a CALL):
  // the mark keeps the room. Each sits where markStyle clamps it, so one at an edge covers what
  // is there.
  const underMark = (ms: number): boolean => {
    if (!(stageWidth > 0)) return false
    const x = ((ms - fromMs) / span) * stageWidth + BAR_NUMBER_INSET_PX
    const end = x + String(barNumberOf.get(ms)).length * BAR_NUMBER_DIGIT_PX
    const marks = [
      ...hot.map((h) => ({ at: h.at, half: HOT_MARK_PX.wave / 2 })),
      ...calls.map((c) => ({ at: c.at, half: CALL_MARK_HALF_PX })),
    ]
    return marks.some((m) => {
      const centre = head
        ? (m.at / 100) * stageWidth
        : Math.min(Math.max((m.at / 100) * stageWidth, MARK_HALF_PX), stageWidth - MARK_HALF_PX)
      return x < centre + m.half && end > centre - m.half
    })
  }
  const ghost = visibleGhost(rawGhost, cues)
  // A layer that slides carries its marks off the edge with it, where a still window pins them to
  // it: the editor's paused wave stands still though it follows a playhead.
  const markAt = (at: number) => (sliding ? { ...markStyle(at), left: `${at}%` } : markStyle(at))
  const pct = (ms: number): string => `${((ms - fromMs) / span) * 100}%`
  const gone = new Set(ghost?.gone ?? [])
  const ghostMarks = ghost
    ? placeCues(
        ghost.added.map((c) => ({ ...c, ms: c.ms - fromMs })),
        span,
        reach,
      )
    : null
  const markMenu = (key: string, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onMarkMenu?.({ key, clientX: e.clientX, clientY: e.clientY })
  }
  const marks = (
    <>
      {calls.map((c) => (
        <span
          key={`c${c.key}`}
          role="img"
          data-testid={`cue-detail-call-${c.ms + fromMs}`}
          data-mark="true"
          data-at={c.at}
          data-off-grid={offGrid?.includes(c.key) ? 'true' : 'false'}
          data-gone={gone.has(c.key) ? 'true' : 'false'}
          data-pending={pendingOf.get(c.key) ? 'true' : 'false'}
          aria-hidden="true"
          onContextMenu={(e) => markMenu(c.key, e)}
          {...grab(c.key)}
          style={{
            ...markStyle(c.at),
            borderTopColor: offGrid?.includes(c.key) ? 'var(--color-warn)' : MEMORY_CUE_COLOR,
            ...(movable?.includes(c.key) && onMoveMark ? { cursor: 'ew-resize' } : {}),
            ...(gone.has(c.key) ? { opacity: GONE_OPACITY } : {}),
          }}
          className="absolute z-10 h-0 w-0 border-x-[5px] border-x-transparent border-t-[7px]"
        />
      ))}
      {hot.map((h) => {
        return (
          <span
            key={`h${h.key}`}
            role="img"
            data-testid={`cue-detail-hot-${h.letter}`}
            data-mark="true"
            data-at={h.at}
            data-off-grid={offGrid?.includes(h.key) ? 'true' : 'false'}
            data-gone={gone.has(h.key) ? 'true' : 'false'}
            data-pending={pendingOf.get(h.key) ? 'true' : 'false'}
            data-selected={selected === h.key ? 'true' : 'false'}
            aria-hidden="true"
            onContextMenu={(e) => markMenu(h.key, e)}
            {...grab(h.key)}
            style={{
              ...markStyle(h.at),
              backgroundColor: h.colour,
              color: '#000',
              ...(gone.has(h.key) ? { opacity: GONE_OPACITY } : {}),
              ...(movable?.includes(h.key) && onMoveMark ? { cursor: 'ew-resize' } : {}),
            }}
            className={`absolute z-10 h-3.5 w-3.5 rounded-[3px] text-center text-label font-semibold leading-[14px] ${
              selected === h.key
                ? 'ring-2 ring-[var(--color-fg)]'
                : offGrid?.includes(h.key)
                  ? 'ring-2 ring-[var(--color-warn)]'
                  : ''
            }`}
          >
            {h.letter}
          </span>
        )
      })}
    </>
  )
  return (
    <div
      className={compact ? 'flex shrink-0 flex-col' : 'flex min-h-0 flex-1 flex-col'}
      style={compact ? undefined : { maxHeight: STAGE_MAX_HEIGHT }}
    >
      <div className={compact ? 'relative' : 'relative flex min-h-0 flex-1 flex-col'}>
        <div
          ref={stageRef}
          data-testid="cue-detail"
          role="img"
          aria-label={t('editor.cues.detail')}
          onMouseDown={(e) => {
            gridDrag?.onPress?.()
            if (e.button !== 0) return
            const rect = stageRef.current?.getBoundingClientRect()
            if (!rect || rect.width <= 0) return
            const onMark = (e.target as HTMLElement).closest('[data-mark]') !== null
            onHover?.(null)
            // The grid is only taken with ⌥ or the mode on: its lines sit on the beats, where a
            // click places a cue, and taking them by proximity turned that click into a grid move.
            if (gridDrag && !onMark && (e.altKey || gridDrag.armed)) {
              const line =
                lineAt(e.clientX, rect, Number.POSITIVE_INFINITY) ??
                shownFromMs() + ((e.clientX - rect.left) / rect.width) * span
              setGridGrab({
                x0: e.clientX,
                lineMs: line,
                width: rect.width,
                span,
                left: rect.left,
                top: rect.top,
                // Decided at the grab: once the grid follows the pointer the line no longer matches an unmoved bar.
                bar: lines.includes(line),
              })
              return
            }
            setDrag({
              x0: e.clientX,
              ms0: placedMs(),
              width: rect.width,
              pick: onPlace && !onMark ? snapAt(e.clientX, rect) : null,
            })
          }}
          onDoubleClick={(e) => {
            const rect = stageRef.current?.getBoundingClientRect()
            if (!gridDrag?.onJump || !gridDrag.kickAt || !rect || rect.width <= 0) return
            if (onPlace && !e.altKey && !gridDrag.armed) return
            if ((e.target as HTMLElement).closest('[data-mark]') !== null) return
            const kick = gridDrag.kickAt(
              shownFromMs() + ((e.clientX - rect.left) / rect.width) * span,
            )
            // Any beat, drawn or not: with only the bars drawn the nearest bar line could be up to
            // two beats away, and moving it there would change which beat starts the bar.
            const line =
              kick === null
                ? null
                : lineWithin(
                    drawn.map((b) => b.ms),
                    kick,
                    Number.POSITIVE_INFINITY,
                  )
            if (kick !== null && line !== null) gridDrag.onJump(line, kick - line)
          }}
          onMouseMove={(e) => {
            const rect = stageRef.current?.getBoundingClientRect()
            if (!rect || rect.width <= 0) return
            overStage.current = true
            if (gridDrag && !gridGrab) {
              setAltHeld(e.altKey)
            }
            if (!onPlace || drag || markDrag) return
            // With a line in hand, ⌥ or the mode on, a click places no cue, so no ghost says it would.
            if (gridDrag && (gridGrab || e.altKey || gridDrag.armed)) {
              onHover?.(null)
              return
            }
            onHover?.(snapAt(e.clientX, rect))
          }}
          onMouseLeave={() => {
            overStage.current = false
            onHover?.(null)
          }}
          onContextMenu={(e) => {
            const rect = stageRef.current?.getBoundingClientRect()
            if (!onMenu || !rect || rect.width <= 0) return
            e.preventDefault()
            onMenu({ ms: snapAt(e.clientX, rect), clientX: e.clientX, clientY: e.clientY })
          }}
          style={{
            cursor: gridCursor ? 'ew-resize' : onPlace ? 'crosshair' : 'grab',
            ...(compact
              ? { height: COMPACT_HEIGHT }
              : { flexGrow: 1, minHeight: fit ? 0 : STAGE_MIN_HEIGHT }),
          }}
          className="relative w-full shrink-0 select-none overflow-hidden"
        >
          {/* Lines go over the wave: under it the opaque columns hid them, the red read as dark maroon. */}
          <Layer on={head !== undefined} layerRef={underRef}>
            <canvas
              ref={canvasRef}
              style={{
                top: `${WAVE_MARK_LANE_PX}px`,
                height: `calc(100% - ${WAVE_MARK_LANE_PX}px)`,
              }}
              className="absolute"
            />
            {loop && (
              <span
                data-testid="cue-detail-loop"
                aria-hidden="true"
                style={
                  {
                    '--loop': loop.color,
                    left: pct(loop.startMs),
                    width: `${((loop.endMs - loop.startMs) / span) * 100}%`,
                    top: `${WAVE_MARK_LANE_PX}px`,
                  } as React.CSSProperties
                }
                className="pointer-events-none absolute bottom-0 border-x border-[var(--loop)] bg-[color-mix(in_srgb,var(--loop)_16%,transparent)]"
              />
            )}
            {hasBefore && (
              <div
                ref={shownBy}
                data-shown={shownNow}
                data-testid="cue-detail-grid-before-layer"
                className={`pointer-events-none absolute inset-0 ${GRID_BEFORE_FADE}`}
              >
                {oldShown.map((b) => {
                  // Under a quick review a beat of the program's grid 1 to 4 px from the proposal's
                  // read as one with it as notches: there each is a whole line, as the sketch has it.
                  const whole = b.beat === 1 || gridBefore?.program === true
                  return (
                    <span
                      key={`g${b.ms}`}
                      data-testid="cue-detail-grid-before"
                      data-ms={b.ms}
                      data-beat={b.beat}
                      aria-hidden="true"
                      style={{
                        left: pct(b.ms),
                        top: `${WAVE_MARK_LANE_PX}px`,
                        ...(gridBefore?.program ? {} : { opacity: GRID_BEFORE_OPACITY }),
                        ...(whole ? { borderColor: 'var(--color-fg-dim)' } : {}),
                      }}
                      className={`pointer-events-none absolute bottom-0 w-px ${
                        whole ? 'border-l border-dashed' : ''
                      } ${gridBefore?.program ? 'opacity-[var(--grid-before-opacity)]' : ''}`}
                    >
                      {!whole &&
                        (['top', 'bottom'] as const).map((end) => (
                          <span
                            key={end}
                            data-testid="cue-detail-grid-before-notch"
                            style={{
                              [end]: 0,
                              height: `${NOTCH_PX}px`,
                              borderColor: 'var(--color-fg-dim)',
                            }}
                            className="absolute left-0 border-l border-dashed"
                          />
                        ))}
                    </span>
                  )
                })}
              </div>
            )}
            <div
              ref={liveGridRef}
              data-testid="cue-detail-grid-live"
              onTransitionEnd={(e) => {
                if (e.target === e.currentTarget) stop(e.currentTarget)
              }}
              className="absolute inset-0"
            >
              {beatsShown &&
                drawn
                  .filter((b) => b.beat !== 1 && b.ms >= lo && b.ms <= hi)
                  .map((b) => {
                    const whole = gridGrab !== null || b.ms === grabbedLine
                    return (
                      <span
                        key={b.ms}
                        data-testid="cue-detail-beat"
                        data-grabbed={b.ms === grabbedLine ? 'true' : undefined}
                        data-snapped={snapped ? 'true' : undefined}
                        aria-hidden="true"
                        style={{
                          left: pct(b.ms),
                          top: `${WAVE_MARK_LANE_PX}px`,
                          width: b.ms === grabbedLine ? '2px' : '1px',
                          ...(whole
                            ? {
                                backgroundColor: snapped
                                  ? 'var(--color-good)'
                                  : 'var(--color-accent)',
                                opacity: b.ms === grabbedLine ? 1 : BEAT_LINE_OPACITY,
                              }
                            : {}),
                          ...(b.ms === grabbedLine ? { transform: 'translateX(-50%)' } : {}),
                        }}
                        className="absolute bottom-0"
                      >
                        {!whole &&
                          (['top', 'bottom'] as const).map((end) => (
                            <span
                              key={end}
                              data-testid="cue-detail-notch"
                              style={{
                                position: 'absolute',
                                left: 0,
                                [end]: 0,
                                width: '1px',
                                height: `${NOTCH_PX}px`,
                                backgroundColor: 'var(--color-fg-dim)',
                                opacity: NOTCH_OPACITY,
                              }}
                            />
                          ))}
                      </span>
                    )
                  })}
              {barNumbers &&
                lines
                  .filter(
                    (ms, i) =>
                      ms >= lo &&
                      ms <= hi &&
                      i % numberEvery === 0 &&
                      barNumberOf.has(ms) &&
                      !underMark(ms),
                  )
                  .map((ms) => (
                    <span
                      key={`n${ms}`}
                      data-testid="mix-bar-number"
                      data-ms={ms}
                      aria-hidden="true"
                      style={{ left: `calc(${pct(ms)} + ${BAR_NUMBER_INSET_PX}px)` }}
                      className="pointer-events-none absolute top-[3px] text-[10px] leading-none text-[var(--color-fg)]/45 tabular-nums"
                    >
                      {barNumberOf.get(ms)}
                    </span>
                  ))}
              {lines
                .filter(
                  (ms, i) => ms >= lo && ms <= hi && (i % barEvery === 0 || ms === grabbedLine),
                )
                .map((ms) => (
                  <span
                    key={ms}
                    data-testid="cue-detail-bar"
                    data-ms={ms}
                    data-first="true"
                    data-grabbed={ms === grabbedLine ? 'true' : undefined}
                    aria-hidden="true"
                    style={{
                      left: pct(ms),
                      top: `${WAVE_MARK_LANE_PX}px`,
                      width: ms === grabbedLine ? '2px' : '1px',
                      // A 1 px line centred by half a pixel straddled two device pixels at half intensity each.
                      ...(ms === grabbedLine ? { transform: 'translateX(-50%)' } : {}),
                      backgroundColor: 'var(--color-danger)',
                      opacity: BAR_LINE_OPACITY,
                    }}
                    className="absolute bottom-0"
                  />
                ))}
            </div>
          </Layer>
          {fit ? (
            <span
              data-testid="cue-detail-played"
              aria-hidden="true"
              style={{
                top: `${WAVE_MARK_LANE_PX}px`,
                left: 0,
                width: '50%',
                backgroundColor: 'var(--color-panel)',
                opacity: PLAYED_DIM,
              }}
              className="pointer-events-none absolute bottom-0"
            />
          ) : (
            <span
              data-testid="cue-detail-playhead"
              aria-hidden="true"
              style={{ top: `${WAVE_MARK_LANE_PX}px` }}
              className="pointer-events-none absolute bottom-0 left-1/2 w-px bg-[var(--color-fg)]"
            />
          )}
          <Layer on={head !== undefined} layerRef={overRef}>
            {cursorMs !== undefined && (
              <span
                data-testid="cue-detail-cursor"
                aria-hidden="true"
                style={{ left: pct(cursorMs), top: `${WAVE_MARK_LANE_PX}px` }}
                className="pointer-events-none absolute bottom-0 w-px bg-[var(--color-fg)]/40"
              />
            )}
            {!head && marks}
            {ghostMarks?.calls.map((c) => (
              <span
                key={`gc${c.key}`}
                data-testid={`cue-detail-ghost-call-${c.ms + fromMs}`}
                data-outline="true"
                aria-hidden="true"
                style={markAt(c.at)}
                className="pointer-events-none absolute z-10 flex h-[7px] w-[10px]"
              >
                <GhostCall width={10} height={7} />
              </span>
            ))}
            {ghostMarks?.hot.map((h) => (
              <span
                key={`gh${h.key}`}
                data-testid={`cue-detail-ghost-hot-${h.letter}`}
                aria-hidden="true"
                style={{
                  ...markAt(h.at),
                  backgroundColor: 'var(--color-panel-2)',
                  borderColor: h.colour,
                  borderStyle: 'solid',
                  borderWidth: '1.5px',
                }}
                className="pointer-events-none absolute z-10 h-3.5 w-3.5 rounded-[3px] text-center text-label font-semibold leading-[11px] text-[var(--color-fg)]"
              >
                {h.letter}
              </span>
            ))}
            {(ghost?.rejected ?? [])
              .filter(
                (r, i, all) =>
                  r.ms >= lo && r.ms <= hi && all.findIndex((o) => o.ms === r.ms) === i,
              )
              .map((r) => (
                <span
                  key={`gd${r.ms}`}
                  data-testid={`cue-detail-ghost-dropped-${r.ms}`}
                  aria-hidden="true"
                  style={{
                    ...droppedStyle(((r.ms - fromMs) / span) * 100, r),
                    ...(sliding ? { left: pct(r.ms) } : {}),
                  }}
                  className="pointer-events-none absolute z-10 h-3.5 w-3.5 rounded-[3px] border"
                />
              ))}
            {(proposals ?? [])
              .filter(({ ms }) => ms >= lo && ms <= hi)
              .map(({ ms, sure, quietBars }) => (
                <Fragment key={`p${ms}`}>
                  <span
                    data-testid={`cue-detail-proposal-${ms}`}
                    data-sure={sure ? 'true' : 'false'}
                    aria-hidden="true"
                    style={{ left: pct(ms), top: `${WAVE_MARK_LANE_PX}px` }}
                    className={`pointer-events-none absolute bottom-0 border-l border-[var(--color-accent)] ${
                      sure ? '' : 'border-dashed'
                    }`}
                  />
                  {/* Remove first and the larger target, since the DJ removes more than they
                      accept; its zone stops short of the lane where their own cues are pressed.
                      Full screen has the room for the reason in every label, after the time, as
                      the DJ always read it there; the short folded wave hangs it under the pill
                      over the wave, for the one pointed at or reached by keyboard, so nothing
                      moves when it shows. */}
                  <span
                    role="toolbar"
                    aria-label={t(sure ? 'editor.cues.auto.sure' : 'editor.cues.auto.ask', {
                      time: formatTime(ms / 1000),
                    })}
                    data-testid={`cue-proposal-${ms}`}
                    data-sure={sure ? 'true' : 'false'}
                    onMouseDown={(e) => e.stopPropagation()}
                    onMouseMove={(e) => e.stopPropagation()}
                    onMouseEnter={() => onHover?.(null)}
                    style={{
                      ...(ms - fromMs > span / 2
                        ? { right: `${100 - ((ms - fromMs) / span) * 100}%` }
                        : { left: pct(ms) }),
                      top: `${WAVE_MARK_LANE_PX + 4}px`,
                    }}
                    className={`group absolute z-20 flex cursor-default items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--color-accent)] bg-[var(--color-panel)] py-0.5 pr-1 pl-0.5 text-label font-semibold text-[var(--color-accent)] ${
                      sure ? '' : 'border-dashed'
                    } ${ms - fromMs > span / 2 ? 'mr-1.5' : 'ml-1.5'}`}
                  >
                    <button
                      type="button"
                      data-testid={`cue-proposal-drop-${ms}`}
                      aria-label={t('editor.cues.auto.drop')}
                      onClick={() => onDropProposal?.(ms)}
                      className="press relative flex h-5 w-5 items-center justify-center rounded-full bg-[var(--color-panel-2)] text-fg after:absolute after:-inset-1 after:content-[''] hover:bg-[var(--color-hover)]"
                    >
                      <Tooltip label={t('editor.cues.auto.drop')} />
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <span
                      data-testid={`cue-proposal-time-${ms}`}
                      aria-hidden="true"
                      className="tabular-nums"
                    >
                      {sure
                        ? formatTime(ms / 1000)
                        : t('editor.cues.auto.askTime', { time: formatTime(ms / 1000) })}
                    </span>
                    {!compact && quietBars !== undefined && (
                      <span
                        data-testid={`cue-proposal-why-${ms}`}
                        className="font-normal text-fg-dim"
                      >
                        · {whyOf(quietBars)}
                      </span>
                    )}
                    <button
                      type="button"
                      data-testid={`cue-proposal-accept-${ms}`}
                      aria-label={t('editor.cues.auto.acceptOne')}
                      aria-disabled={!canAcceptProposals || undefined}
                      onClick={() => onAcceptProposal?.(ms)}
                      className="press relative flex h-4 w-4 items-center justify-center rounded-full text-fg-dim shadow-[inset_0_0_0_1px_var(--color-line-strong)] after:absolute after:-inset-0.5 after:content-[''] hover:text-fg aria-disabled:opacity-40"
                    >
                      <Tooltip label={t('editor.cues.auto.acceptOne')} />
                      <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
                    </button>
                    {compact && quietBars !== undefined && (
                      <span
                        data-testid={`cue-proposal-why-${ms}`}
                        className={`pointer-events-none invisible absolute top-full mt-1 whitespace-nowrap rounded-md bg-[var(--color-panel)] px-1.5 py-0.5 font-normal text-fg-dim group-hover:visible group-focus-within:visible ${
                          ms - fromMs > span / 2 ? 'right-0' : 'left-0'
                        }`}
                      >
                        {whyOf(quietBars)}
                      </span>
                    )}
                  </span>
                </Fragment>
              ))}
          </Layer>
          {head && marks}
          {/* In the corner no cue, suggestion or loupe ever takes, and still while the wave
              slides: the mark lane above has no room a cue could not pass through. */}
          {moveMs !== null && (
            <span
              ref={shownBy}
              data-shown={shownNow}
              data-testid="cue-detail-grid-shift"
              aria-hidden="true"
              className={`pointer-events-none absolute right-1 bottom-1 z-20 whitespace-nowrap rounded-md bg-[var(--color-panel)] px-1.5 py-0.5 text-label font-semibold text-[var(--color-accent)] tabular-nums ${GRID_BEFORE_FADE}`}
            >
              {signedMs(moveMs)}
            </span>
          )}
          {gridMoved !== null && gridGrab !== null && (
            <span
              data-testid="cue-detail-grid-delta"
              data-snapped={snapped ? 'true' : undefined}
              aria-hidden="true"
              style={{
                position: 'absolute',
                pointerEvents: 'none',
                left: gridMoved.x + DELTA_LABEL_GAP_PX,
                top: Math.max(gridMoved.y - DELTA_LABEL_GAP_PX * 2, 0),
                ...(gridMoved.x > gridGrab.width - 90
                  ? { transform: `translateX(calc(-100% - ${DELTA_LABEL_GAP_PX * 2}px))` }
                  : {}),
              }}
              className={`z-20 whitespace-nowrap rounded-md bg-[var(--color-panel)] px-1.5 py-0.5 text-label font-semibold tabular-nums ${
                snapped ? 'text-[var(--color-good)]' : 'text-[var(--color-accent)]'
              }`}
            >
              {signedMs(gridMoved.deltaMs)}
            </span>
          )}
          {gridMoved !== null &&
            gridGrab !== null &&
            grabbedMs !== undefined &&
            loupeCentreMs !== undefined &&
            source !== null &&
            'fine' in source && (
              <div
                style={{
                  left: Math.min(
                    Math.max(
                      ((grabbedMs - fromMs) / span) * gridGrab.width - LOUPE_WIDTH_PX / 2,
                      0,
                    ),
                    Math.max(gridGrab.width - LOUPE_WIDTH_PX, 0),
                  ),
                  top: WAVE_MARK_LANE_PX + LOUPE_TOP_GAP_PX,
                  pointerEvents: 'none',
                }}
                className="absolute z-20"
              >
                <CueGridLoupe
                  source={source}
                  centreMs={loupeCentreMs}
                  lineMs={grabbedMs}
                  tone={loupeTone}
                  snapped={snapped}
                />
              </div>
            )}
          {dragAt !== null && (
            <span
              data-testid="cue-detail-drag-ghost"
              aria-hidden="true"
              style={{ left: `${dragAt}%` }}
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--color-fg)]/70"
            />
          )}
        </div>
      </div>
    </div>
  )
}
