import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Scissors,
  Square,
  TriangleAlert,
  Volume2,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { mediaUrl } from '../../../shared/media'
import { losesTraktorCues } from '../../../shared/outputFormats'
import { isLosslessFile } from '../../../shared/sideCuts'
import type { OutputFormat, TrimRange, WaveformResult } from '../../../shared/types'
import { useBoxRaster } from '../hooks/useBoxRaster'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useWaveform } from '../hooks/useWaveform'
import { useWaveformWindow } from '../hooks/useWaveformWindow'
import { playRouted, routeAudio } from '../lib/audioOutput'
import { holdForAudition } from '../lib/auditionHolds'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { wheelZoom } from '../lib/cuePlayhead'
import { formatTime } from '../lib/duration'
import { editorPlace } from '../lib/editorPlace'
import { formatFixed } from '../lib/numberFormat'
import { claimKeys } from '../lib/spaceClaim'
import { detectOnsets, detectTrim, refineOnset, trimThresholdDb } from '../lib/trim'
import { drawWaveform } from '../lib/waveform'
import type { TrackItem } from '../types'
import { MaximizedSection } from './MaximizedSection'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { SectionSubhead } from './SectionSubhead'
import { useLiftsToasts } from './ToastStack'
import { Tooltip } from './Tooltip'
import {
  LANE_CAPTION,
  LANE_CONTROLS,
  LANE_H,
  LANE_ZOOM,
  laneBoxClass,
  laneClass,
  lanesClass,
  TrimSkeleton,
} from './TrimSkeleton'
import { useWaveColors } from './WaveformCompare'
import { WaveOverview } from './WaveOverview'
import { ZoomStepper } from './ZoomStepper'

// A handle can never cross to within a second of the other: a trim that eats the
// whole track is always a mistake, and the floor keeps the handles grabbable.
const MIN_KEEP_SEC = 1
// Dragging a handle back to within this of its own edge means "cut nothing here":
// the bound drops instead of persisting a hair's-width trim. Read against the lane
// on screen, never as an absolute time: at ±0.05 s the whole lane is 0.1 s wide, so
// a fixed 50 ms would swallow every cut the tightest zoom exists to place — the
// user would dial in a few milliseconds off the head and get a track that starts
// from zero. A fraction of the visible span keeps the gesture meaning what it says
// ("I put it back on the edge") at every zoom, and the floor keeps it reachable
// when the lane is a full 45 s wide.
const EDGE_SNAP_FRACTION = 0.02
const EDGE_SNAP_FLOOR_SEC = 0.002
// How much of the track each cut audition plays: enough to judge the boundary by
// ear, short enough to stay a check instead of a listen.
const AUDITION_SEC = 4
// This section only ever asks one question — where does the music start, and where
// does it end — so it shows exactly those two places and nothing in between. Each
// lane is a window onto one edge of the track, and the control that used to be
// "zoom" is now how much of the track flanks the cut. A ten-minute track's silent
// head is a sliver at ×1: this is what made every user zoom and scrub their way to
// a spot the detector already knew.
// Down to fifty milliseconds because the cut itself needs judging, not just finding,
// and a DJ's trim is usually a hair either side of the first beat. The tight end of
// this scale is where that judgement happens: at ±0.05 s the lane spans a tenth of a
// second, so its 1200 px put a pixel well under the millisecond the cut is stored in
// — the exact edge of the music stops being something you estimate and becomes
// something you point at. The wide end is unchanged: that is for FINDING the cut.
const CONTEXT_SEC = [0.05, 0.15, 0.25, 0.5, 1, 2, 5, 15, 45] as const
const DEFAULT_CONTEXT_INDEX = 6
const DRAG_START_PX = 3
// The fine steps, on buttons rather than buried in arrow keys: a frame-ish nudge
// and a tenth. Same figures the arrows use (Shift takes the coarse one).
// A millisecond, which is the unit the cut is actually stored in (see commit's
// toFixed(3)): a coarser step would leave positions the tight lanes can show and
// the file can hold but the buttons cannot reach.
const FINE_STEP_SEC = 0.001
const COARSE_STEP_SEC = 0.1
// The lane's own raster: one window's worth of pixels, no scrolling.
const LANE_RASTER = 1200

interface Props {
  value: TrimRange | undefined
  open: boolean
  onToggle: () => void
  onChange: (trim: TrimRange | undefined) => void
  inputPath: string
  // Which track it is, said when the section covers the list and the editor.
  item: TrackItem
  format: OutputFormat
  durationSec?: number
  // Opens the window that cuts a recorded side into its tracks.
  onSplitSide?: () => void
}

// Shorter than this it is a song, and its Recorte stays as it was.
const SIDE_SEC = 8 * 60

// A dropped audition must not come back: its handlers go and its download stops, so a
// file that finishes loading later can neither start playing nor stop the next one.
function silence(audio: HTMLAudioElement | null): void {
  if (!audio) return
  audio.onloadedmetadata = null
  audio.ontimeupdate = null
  audio.onended = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
}

function cutSeconds(seconds: number, language: string): string {
  return `${formatFixed(seconds, 1, language)} s`
}

interface Amounts {
  start: number
  end: number
  side: 'Both' | 'Start' | 'End' | null
}

function cutAmounts(range: TrimRange, durationSec: number): Amounts {
  const start = range.startSec ?? 0
  const end = range.endSec !== undefined && durationSec > 0 ? durationSec - range.endSec : 0
  const side = start > 0 && end > 0 ? 'Both' : start > 0 ? 'Start' : end > 0 ? 'End' : null
  return { start, end, side }
}

// To the millisecond under the tenth that would print as 0.0, a cut the tight lanes are there
// to place. The space never breaks, so the wrapped line keeps each figure with its unit.
function lineSeconds(seconds: number, language: string): string {
  return `${formatFixed(seconds, seconds < 0.05 ? 3 : 1, language)}\u00a0s`
}

// The minutes and seconds the player shows, with the tenth when asked for.
function clock(seconds: number, tenths: boolean, language: string): string {
  if (!tenths) return formatTime(seconds)
  const ms = Math.round(seconds * 1000)
  const tenth = Math.floor((ms % 1000) / 100) / 10
  return `${formatTime(ms / 1000)}${formatFixed(tenth, 1, language).slice(1)}`
}

const CUE_WARNING = 'col-start-1 row-start-1 inline-flex min-w-0 max-w-full items-center gap-1.5'
const LINE_ROW = 'col-start-1 row-start-1 flex flex-wrap items-center gap-x-4'
// Pulled out by its padding, so its words start in line with the sentence when it goes under it.
const LINE_ACTION = '-mx-2 shrink-0 whitespace-nowrap rounded-md px-2 py-1'
const WIDEST: Amounts = { start: 888.8, end: 888.8, side: 'Both' }

// What the conversion will take from each end, or the silence there is to take, with the one
// press that takes it or undoes it. A cut that is set speaks before a suggestion: only the
// cut will happen. Its room is that of its longest texts from the start, so neither the wave
// landing nor going from suggestion to cut moves the lanes under it.
function TrimLine({
  range,
  found,
  durationSec,
  idle,
  onApply,
  onClear,
}: {
  range: TrimRange
  // The detected silence, null when there is none or it is not known.
  found: Amounts | null
  // Zero when it is not known.
  durationSec: number
  // What it says with nothing cut and nothing found, null while that is not known.
  idle: string | null
  onApply: () => void
  onClear: () => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const rowRef = useRef<HTMLDivElement>(null)
  const sentence = (kind: 'remove' | 'found', { start, end, side }: Amounts): string =>
    tr(`trim.line.${kind}${side}`, {
      start: lineSeconds(start, i18n.language),
      end: lineSeconds(end, i18n.language),
    })
  const removal = (amounts: Amounts, from: string, to: string): React.JSX.Element => (
    <>
      {sentence('remove', amounts)}{' '}
      <span className="whitespace-nowrap">
        {from} → {to}
      </span>
    </>
  )
  const cut = cutAmounts(range, durationSec)
  const widestTime = `8:88:88${formatFixed(0.8, 1, i18n.language).slice(1)}`
  const removed = (): React.ReactNode => {
    if (durationSec > 0) {
      const after = Math.max(0, durationSec - cut.start - cut.end)
      // Whole seconds that read the same would say that nothing changes.
      const tenths = formatTime(durationSec) === formatTime(after)
      return removal(
        cut,
        clock(durationSec, tenths, i18n.language),
        clock(after, tenths, i18n.language),
      )
    }
    // Without the length there is no telling how much the end loses, only from where.
    if (range.endSec === undefined) return sentence('remove', cut)
    return tr(cut.start > 0 ? 'trim.line.removeBothAt' : 'trim.line.removeEndAt', {
      start: lineSeconds(cut.start, i18n.language),
      at: clock(range.endSec, true, i18n.language),
    })
  }
  const applyLabel = ({ start, end, side }: Amounts): string =>
    side === 'Both'
      ? tr('trim.line.applyBoth')
      : tr('trim.line.apply', { seconds: lineSeconds(start + end, i18n.language) })
  const clearLabel = (both: boolean): string => tr(both ? 'trim.line.clearBoth' : 'trim.line.clear')
  const endCut = durationSec > 0 ? cut.end > 0 : range.endSec !== undefined
  const isCut = cut.start > 0 || endCut
  function clear(): void {
    // With nothing to offer afterwards the button goes, and would take the focus with it.
    if (!found) rowRef.current?.focus()
    onClear()
  }
  return (
    <div className="grid min-h-6 text-xs tabular-nums">
      <div data-testid="trim-line-sizer" aria-hidden="true" className={`invisible ${LINE_ROW}`}>
        <span className="min-w-0">{removal(WIDEST, widestTime, widestTime)}</span>
        <span className={LINE_ACTION}>{clearLabel(true)}</span>
      </div>
      <div data-testid="trim-line-sizer" aria-hidden="true" className={`invisible ${LINE_ROW}`}>
        <span className="min-w-0">{sentence('found', WIDEST)}</span>
        <span className={LINE_ACTION}>{applyLabel(WIDEST)}</span>
      </div>
      <div ref={rowRef} tabIndex={-1} className={LINE_ROW}>
        <span data-testid="trim-line" className="min-w-0 text-fg-muted">
          {isCut ? removed() : found ? sentence('found', found) : idle}
        </span>
        {(isCut || found) && (
          <button
            type="button"
            data-testid="trim-line-action"
            onClick={isCut ? clear : onApply}
            className={`press ${LINE_ACTION} text-[var(--color-accent)] hover:bg-[var(--color-hover)]`}
          >
            {isCut ? clearLabel(cut.start > 0 && endCut) : found && applyLabel(found)}
          </button>
        )}
      </div>
    </div>
  )
}

type Side = 'start' | 'end'

// One edge of the track, drawn as its own little strip: the window runs from
// `fromSec` to `toSec` of the source, so a second of audio is the same width in
// both lanes and the eye can compare them. Everything positional inside a lane is
// in lane-relative percent — the whole-track percentages the single strip used
// have no meaning here.
function Lane({
  side,
  wave,
  fromSec,
  toSec,
  durationSec,
  inputPath,
  enabled,
  cutSec,
  suggestionSec,
  snapped,
  grabbed,
  onPointerDown,
  onPointerMove,
  onWheelPan,
  onRelease,
  onKeyStep,
  onSetTime,
  onApplySuggestion,
  onAudition,
  onClear,
  auditing,
  onContextChange,
  contextIndex,
  panned,
  contextSec,
  contextCount,
  fineStepSec,
  overlayRef,
  tr,
  handoff,
  fill,
}: {
  side: Side
  wave: WaveformResult | null | undefined
  fromSec: number
  toSec: number
  durationSec: number
  inputPath: string
  enabled: boolean
  cutSec: number | undefined
  suggestionSec: number | undefined
  snapped: boolean
  grabbed: boolean
  onPointerDown: (e: React.PointerEvent) => void
  onPointerMove: (e: React.PointerEvent) => void
  onWheelPan: (deltaX: number) => void
  onRelease: () => void
  onKeyStep: (deltaSec: number) => void
  onSetTime: (sec: number) => void
  onApplySuggestion: (sec: number) => void
  onAudition: () => void
  onClear: () => void
  auditing: boolean
  onContextChange: (index: number) => void
  contextIndex: number
  // The view slid off its frame by a pan, which the reset brings back.
  panned: boolean
  contextSec: number
  contextCount: number
  fineStepSec: number
  overlayRef: React.RefObject<HTMLDivElement | null>
  tr: (key: string, opts?: Record<string, unknown>) => string
  handoff: ReturnType<typeof useSkeletonHandoff>
  // Takes the height left over instead of a fixed one.
  fill: boolean
}): React.JSX.Element {
  const { i18n } = useTranslation()
  const waveColor = useWaveColors().after
  const spanSec = Math.max(0.001, toSec - fromSec)
  // Edits as text and commits on blur/Enter, so a half-typed "40" never becomes a
  // 40-second cut mid-keystroke.
  const [timeText, setTimeText] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  function commitTime(): void {
    const text = timeText
    setTimeText(null)
    if (text === null) return
    const sec = Number.parseFloat(text.replace(',', '.'))
    if (!Number.isFinite(sec)) return
    onSetTime(sec)
  }
  // The lane re-decodes its own window at full fidelity — the same machinery the
  // deep zoom uses. Asked for to the millisecond, and for EXACTLY the stretch the
  // canvas draws: this used to quantize the start to the tenth (0.14 → 0.1) to keep
  // a context change from re-decoding on every render, but the returned samples were
  // then painted as though they began at 0.14, so the wave sat up to 50 ms off from
  // the ruler it was drawn against. At ±0.5 s the user could see the gap open between
  // the cut line and the attack it was supposed to be touching, and trusting the
  // drawing meant nudging the cut INTO the transient — the swallowed first beat.
  // Requested only once the frame RESTS. A zoom or a released drag moves the window
  // once and this waits out a single tick, but a wheel pan writes it per event — a
  // dozen for one swipe — and every distinct (start, span) is both a new cache entry
  // and a new ffmpeg decode. Enqueuing all of them left the lane seconds behind the
  // gesture; while the settle waits, the draw below falls back to the overview slice,
  // so the lane stays live, just coarse. Same rule the Strip uses for its own window.
  const askedFrom = Number(fromSec.toFixed(3))
  const askedSpan = Number(spanSec.toFixed(3))
  const [settled, setSettled] = useState({ from: askedFrom, span: askedSpan })
  useEffect(() => {
    const id = setTimeout(() => {
      setSettled((prev) =>
        prev.from === askedFrom && prev.span === askedSpan
          ? prev
          : { from: askedFrom, span: askedSpan },
      )
    }, 40)
    return () => clearTimeout(id)
  }, [askedFrom, askedSpan])
  const { data: win } = useWaveformWindow(inputPath, settled.from, settled.span, enabled)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const zoomRef = useRef({ contextIndex, contextCount, onContextChange })
  zoomRef.current = { contextIndex, contextCount, onContextChange }
  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    let pending = 0
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const step = wheelZoom(pending, e.deltaY)
      pending = step.pending
      const { contextIndex: at, contextCount: count, onContextChange: change } = zoomRef.current
      if (step.dir === 'in' && at > 0) change(at - 1)
      if (step.dir === 'out' && at < count - 1) change(at + 1)
    }
    overlay.addEventListener('wheel', onWheel, { passive: false })
    return () => overlay.removeEventListener('wheel', onWheel)
  }, [overlayRef])
  // The controls of a lane come with its wave, after the section has already told the toasts.
  useLiftsToasts()
  const boxRef = useRef<HTMLDivElement>(null)
  const raster = useBoxRaster(boxRef, fill)
  const canvasW = raster?.width ?? LANE_RASTER
  const canvasH = raster?.height ?? LANE_H
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = canvasW
    canvas.height = canvasH
    // While the window decodes, the overview's peaks stand in for the same stretch
    // — coarse, but the lane is never blank and never lies about WHERE it is.
    if (win) {
      // Mapped by the slice the data is STAMPED with, never by the one just asked for.
      // keepPreviousData hands back the previous window while the next decodes, so on a
      // pan those peaks cover a stretch the lane has already moved off. Drawing them
      // across the full width regardless is what made the wave sit still and then jump
      // when the fetch landed, while the cut line had already moved — the pan's lag.
      // Sliced this way the stale peaks are drawn under the coordinates they belong to,
      // so the wave slides with the gesture and merely sharpens when the decode arrives.
      drawWaveform(canvas, win.peaks, {
        color: waveColor,
        rms: win.rms,
        window: {
          from: (fromSec - win.startSec) / win.durSec,
          to: (toSec - win.startSec) / win.durSec,
        },
      })
      return
    }
    if (!wave || durationSec <= 0) return
    drawWaveform(canvas, wave.peaks, {
      color: waveColor,
      rms: wave.rms,
      window: { from: fromSec / durationSec, to: toSec / durationSec },
    })
  }, [win, wave, fromSec, toSec, durationSec, waveColor, canvasW, canvasH])

  // Lane-relative: 0% is fromSec, 100% is toSec.
  const pct = (sec: number): number => ((sec - fromSec) / spanSec) * 100
  const cut = cutSec ?? (side === 'start' ? 0 : durationSec)
  // Panning can carry the window past the cut. A handle clamped to the lane edge then
  // reads as "the cut is here" when it is somewhere off screen — what the user saw as a
  // line planted against the left border that only started moving again once the cut
  // came back into frame. Absence tells the truth; a pinned edge does not. The half-
  // strip of slack keeps it from blinking out the instant it touches the border, where
  // it is still legitimately pointing at the visible edge. Computed here in Lane, which
  // both the head and the tail lane are instances of, so start and end behave alike.
  const cutPct = pct(cut)
  // Never hidden while the handle is held: a drag can legitimately carry the cut past
  // the lane edge (that is how a bound is dropped back onto the track's own start), and
  // yanking the element out of the DOM mid-gesture kills the pointer capture with it.
  const cutOnScreen = grabbed || (cutPct >= -1 && cutPct <= 101)
  // The dropped audio, shaded: for the head lane everything BEFORE the cut, for the
  // tail lane everything after — the kept audio stays lit.
  const shadeWidth =
    side === 'start'
      ? Math.max(0, Math.min(100, pct(cut)))
      : Math.max(0, Math.min(100, 100 - pct(cut)))

  return (
    <div className={laneClass(fill)}>
      <div className={LANE_CAPTION} {...handoff}>
        <SectionSubhead>{tr(side === 'start' ? 'trim.laneStart' : 'trim.laneEnd')}</SectionSubhead>
        {/* The one zoom control the whole app shares. Note the ORDER: less on the
            left, more on the right — the same as everywhere else, even though a
            tighter trim context makes the NUMBER smaller (±15 s → ±2 s). This lane
            used to order its buttons by that number, which put "closer" on the
            opposite side from the compare strip's. */}
        <span className={LANE_ZOOM}>
          <ZoomStepper
            label={`±${contextSec < 1 ? contextSec : contextSec.toFixed(0)}s`}
            onOut={() => onContextChange(contextIndex + 1)}
            onIn={() => onContextChange(contextIndex - 1)}
            onReset={() => onContextChange(DEFAULT_CONTEXT_INDEX)}
            outDisabled={contextIndex >= contextCount - 1}
            inDisabled={contextIndex <= 0}
            resetDisabled={contextIndex === DEFAULT_CONTEXT_INDEX && !panned}
            labels={{
              out: tr('trim.contextWiden'),
              in: tr('trim.contextNarrow'),
              reset: tr('trim.contextReset'),
            }}
            testids={{
              out: `trim-zoom-out-${side}`,
              in: `trim-zoom-in-${side}`,
              reset: `trim-context-${side}`,
            }}
          />
        </span>
      </div>
      {/* The field sits on the box, not the canvas, and the skeleton draws it too: on arrival
          the wave and its handles fade in while the box itself stays put. */}
      <div ref={boxRef} className={laneBoxClass(fill)}>
        <canvas
          ref={canvasRef}
          data-testid={`trim-lane-${side}`}
          data-window={`${fromSec.toFixed(2)}-${toSec.toFixed(2)}`}
          width={canvasW}
          height={canvasH}
          className="absolute inset-0 block h-full w-full rounded-lg"
          {...handoff}
        />
        <div
          ref={overlayRef}
          data-testid={`trim-overlay-${side}`}
          {...handoff}
          className="absolute inset-0 touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) return
            if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
            onWheelPan(e.deltaX)
          }}
          onPointerUp={onRelease}
          onPointerCancel={onRelease}
        >
          {cutSec !== undefined && shadeWidth > 0 && (
            <div
              data-testid={`trim-shade-${side}`}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 bg-[var(--color-panel)]/70 ${
                side === 'start' ? 'left-0 rounded-l-lg' : 'right-0 rounded-r-lg'
              }`}
              style={{ width: `${shadeWidth}%` }}
            />
          )}
          {/* The cut itself: a handle to drag, arrow keys to refine. The magnet's
              growing grip stands in for the trackpad click an Electron app cannot fire. */}
          {cutOnScreen && (
            <div
              data-testid={`trim-handle-${side}`}
              // El ámbito vive en el handle y no en la sección porque solo aquí se
              // manejan estas teclas: en el resto de la sección capturarlas las dejaría
              // muertas en vez de caer a su comando global.
              data-shortcut-scope="trim"
              data-focused={focused || undefined}
              role="slider"
              aria-label={tr(side === 'start' ? 'trim.handleStart' : 'trim.handleEnd')}
              aria-valuemin={0}
              aria-valuemax={Number(durationSec.toFixed(2))}
              aria-valuenow={Number(cut.toFixed(2))}
              aria-valuetext={`${formatFixed(cut, 3, i18n.language)} s`}
              tabIndex={0}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              // Keyboard focus rings the handle's own grip instead of drawing a box
              // around the whole handle: an outline on a strip this thin and tall read as
              // a stray rectangle, and the arrows (which need the handle focused) made it
              // a constant sight. The ring itself lives in index.css (.trim-handle
              // [data-focused] .trim-grip). outline-none alone leaves the global
              // focus-visible ring (a box-shadow, not an outline) boxing the 12px-wide
              // strip, so the shadow-none kills that too.
              className="trim-handle group absolute inset-y-0 z-10 w-3 -translate-x-1/2 cursor-ew-resize touch-none outline-none focus-visible:shadow-none"
              style={{ left: `${Math.max(0, Math.min(100, pct(cut)))}%` }}
              // The arrows a focused slider owes anyone driving it by keyboard or with a
              // screen reader. The section's own per-side keys (claimed, focus-free) are
              // the way this is meant to be worked; these stay because a role="slider"
              // that ignores its arrows when focused is simply broken.
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const step = e.shiftKey ? COARSE_STEP_SEC : fineStepSec
                onKeyStep(e.key === 'ArrowLeft' ? -step : step)
              }}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.currentTarget.setPointerCapture?.(e.pointerId)
                onPointerDown(e)
              }}
              onPointerMove={(e) => {
                e.stopPropagation()
                onPointerMove(e)
              }}
              onPointerUp={onRelease}
              onPointerCancel={onRelease}
            >
              {/* Focus SHARPENS the line rather than haloing it: a glow worn as a
                persistent state smeared across the wave until the line itself was lost
                in it. Focus widens the line to 2px, and the grip below takes a solid
                ring. A snap shows by the grip growing, with no glow: the app is flat. */}
              <span
                aria-hidden="true"
                data-testid={snapped ? `trim-snapped-${side}` : undefined}
                className="absolute inset-y-0 left-1/2 w-px bg-accent group-data-[focused]:w-0.5"
              />
              <span
                aria-hidden="true"
                className={`trim-grip absolute top-1/2 left-1/2 h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-accent ${
                  snapped ? 'scale-150' : ''
                }`}
              />
            </div>
          )}
          {/* The suggestion, where it would land: one click stages this side alone.
              The button is clamped inside the lane so a cut hugging the very edge
              never renders half-clipped. */}
          {cutSec === undefined && suggestionSec !== undefined && (
            <div className="pointer-events-none absolute inset-0">
              <span
                aria-hidden="true"
                className="absolute inset-y-0 w-0 border-l border-dashed border-[var(--color-line-strong)]"
                style={{ left: `${Math.max(0, Math.min(100, pct(suggestionSec)))}%` }}
              />
              <button
                type="button"
                data-testid={`trim-apply-${side}`}
                aria-label={tr(side === 'start' ? 'trim.applyStart' : 'trim.applyEnd', {
                  seconds: cutSeconds(
                    side === 'start' ? suggestionSec : durationSec - suggestionSec,
                    i18n.language,
                  ),
                })}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => onApplySuggestion(suggestionSec)}
                className="press pointer-events-auto absolute top-1 z-20 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full border border-[var(--color-line-strong)] bg-[var(--color-panel-2)] text-fg-muted hover:text-fg"
                style={{
                  left: `clamp(12px, ${Math.max(0, Math.min(100, pct(suggestionSec)))}%, calc(100% - 12px))`,
                }}
              >
                <Scissors className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>
      {/* Wrap, don't clip, in an editor too narrow for one line. The nudge trio (arrows + time field) is boxed as one unit so it never splits
          mid-cluster; audition/clear is already a single unit. Every unit
          keeps its width in every state, so what wraps depends on the panel alone. */}
      <div
        data-testid={`trim-controls-${side}`}
        data-toast-lift={fill || undefined}
        className={LANE_CONTROLS}
        {...handoff}
      >
        {/* The cut's own time, and the place to set it: type the second you want,
            or step it a frame at a time with the arrows either side — the same nudge
            the field's arrow keys do, for the hand that stays on the mouse. Boxed so the
            arrows never wrap away from the field they nudge. */}
        <span className="flex shrink-0 items-center">
          <button
            type="button"
            data-testid={`trim-nudge-back-${side}`}
            aria-label={tr('trim.nudgeBack')}
            disabled={cutSec === undefined && suggestionSec === undefined}
            onClick={() => onKeyStep(-fineStepSec)}
            className="press relative flex h-7 w-5 shrink-0 items-center justify-center rounded-l-md border border-[var(--color-input-border)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={tr('trim.nudgeBack')} />
          </button>
          <input
            data-testid={`trim-cut-time-${side}`}
            type="text"
            inputMode="decimal"
            aria-label={tr(side === 'start' ? 'trim.handleStartTime' : 'trim.handleEndTime')}
            value={timeText ?? formatFixed(cut, 3, i18n.language)}
            onChange={(e) => setTimeText(e.target.value)}
            onBlur={commitTime}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commitTime()
              }
              // Mid-typing the field is a text box: the arrows walk the caret, and
              // Escape drops the typed text and shows the cut again.
              if (timeText !== null) {
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setTimeText(null)
                }
                return
              }
              // The arrows nudge from the field, where the value is. Left/right move
              // the cut the way it reads on the wave — earlier is left, later is right
              // — and up/down do the same, so whichever pair the hand reaches for works.
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault()
                onKeyStep(e.shiftKey ? COARSE_STEP_SEC : fineStepSec)
              }
              if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault()
                onKeyStep(e.shiftKey ? -COARSE_STEP_SEC : -fineStepSec)
              }
            }}
            className="relative -mx-px h-7 w-[72px] shrink-0 border border-[var(--color-input-border)] bg-transparent px-1.5 text-center text-label tabular-nums text-fg-muted outline-none focus:z-10 focus:border-accent focus:text-fg"
          />
          <button
            type="button"
            data-testid={`trim-nudge-forward-${side}`}
            aria-label={tr('trim.nudgeForward')}
            disabled={cutSec === undefined && suggestionSec === undefined}
            onClick={() => onKeyStep(fineStepSec)}
            className="press relative flex h-7 w-5 shrink-0 items-center justify-center rounded-r-md border border-[var(--color-input-border)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-fg-muted"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={tr('trim.nudgeForward')} />
          </button>
        </span>
        {/* This cut's own actions: hear it, clear it. They used to sit in a row above
            BOTH lanes, so the "hear the end" button lived a panel away from the end
            it played. */}
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-testid={`trim-audition-${side}`}
            aria-label={tr(side === 'start' ? 'trim.auditionStart' : 'trim.auditionEnd')}
            disabled={cutSec === undefined && suggestionSec === undefined}
            onClick={onAudition}
            className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--color-line)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:invisible"
          >
            {auditing ? (
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <Tooltip label={tr(side === 'start' ? 'trim.auditionStart' : 'trim.auditionEnd')} />
          </button>
          <button
            type="button"
            data-testid={`trim-clear-${side}`}
            aria-label={tr('trim.clearSide')}
            disabled={cutSec === undefined}
            onClick={onClear}
            className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--color-line)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:invisible"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={tr('trim.clearSide')} />
          </button>
        </span>
      </div>
    </div>
  )
}

// The per-track silence trim ("top and tail"). Two lanes — the head of the track
// and its tail — because those are the only two places a trim ever happens; the
// minutes in between are not this section's business. The detection only suggests:
// the cut is whatever seconds the user confirmed, which is what the track stores
// and the conversion applies verbatim.
export function TrimSection({
  value,
  open,
  onToggle,
  onChange,
  inputPath,
  item,
  format,
  durationSec: trackDurationSec,
  onSplitSide,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const waveColor = useWaveColors().after
  const full = useMaximizedSection().maximized === 'trim' && open
  useDiskCacheSeed('waveform', inputPath, open)
  const { data: wave } = useWaveform(inputPath, open)
  const loading = open && !wave
  const durationSec = wave?.durationSec ?? 0
  const lanesHandoff = useSkeletonHandoff(
    open && wave !== null && (!wave || durationSec <= 0),
    open && !!wave && durationSec > 0,
  )
  // One gate for everything in this section: the suggestion, the drag magnet
  // and the refine pass must all agree on where silence ends, or the handle
  // would snap to hiss the suggestion already cut.
  const gateDb = useMemo(() => (wave ? trimThresholdDb(wave.peaks) : -60), [wave])
  const suggestion = useMemo(() => (wave ? detectTrim(wave) : undefined), [wave])
  // The unpadded truth the drag magnet aims at: where the music actually starts/ends.
  const onsets = useMemo(() => (wave ? detectOnsets(wave) : undefined), [wave])
  // The coarse onsets come from the 8192-bucket overview — up to a bucket (tens of
  // milliseconds) off the audible wave, a gap the eye catches at this depth ("the
  // snapped line doesn't touch the music"). A one-second finely-bucketed window
  // around each onset (cached like the lanes' own) narrows the magnet's target to
  // the millisecond; while it loads, the coarse value stands.
  const startWinStart = Math.max(0, (onsets?.startSec ?? 0) - 0.5)
  const { data: startWin } = useWaveformWindow(
    inputPath,
    Number(startWinStart.toFixed(3)),
    1,
    open && onsets?.startSec !== undefined,
  )
  const endWinStart = Math.max(0, (onsets?.endSec ?? 0) - 0.5)
  const { data: endWin } = useWaveformWindow(
    inputPath,
    Number(endWinStart.toFixed(3)),
    1,
    open && onsets?.endSec !== undefined,
  )
  const snapTargets = useMemo(
    () => ({
      startSec: startWin
        ? (refineOnset(startWin.peaks, startWin.startSec, startWin.durSec, 'start', gateDb) ??
          onsets?.startSec)
        : onsets?.startSec,
      endSec: endWin
        ? (refineOnset(endWin.peaks, endWin.startSec, endWin.durSec, 'end', gateDb) ??
          onsets?.endSec)
        : onsets?.endSec,
    }),
    [onsets, startWin, endWin, gateDb],
  )
  // How much track flanks each cut. Replaces the old zoom: there is no scrolling
  // here, so the only question left is how wide a window each lane shows.
  const [contextIndex, setContextIndex] = useState<Record<Side, number>>(
    () =>
      editorPlace.trimContext ?? {
        start: DEFAULT_CONTEXT_INDEX,
        end: DEFAULT_CONTEXT_INDEX,
      },
  )
  useEffect(() => {
    editorPlace.trimContext = contextIndex
  }, [contextIndex])
  const startContextSec = CONTEXT_SEC[contextIndex.start]
  const endContextSec = CONTEXT_SEC[contextIndex.end]
  function setContext(which: Side, next: number): void {
    setContextIndex((c) => ({
      ...c,
      [which]: Math.min(CONTEXT_SEC.length - 1, Math.max(0, next)),
    }))
  }
  // A zoom, from the buttons or the keys, re-aims the view on the cut, so whatever the
  // user had panned to is no longer what they are asking for.
  function zoomTo(which: Side, index: number): void {
    setPanSec((p) => ({ ...p, [which]: 0 }))
    reframe(which)
    setContext(which, index)
  }
  // The live range while a handle is dragged; committed to the track (onChange)
  // only on release, so a drag doesn't spray staleness/session updates per pixel.
  const [draft, setDraft] = useState<TrimRange | null>(null)
  const dragging = useRef<Side | null>(null)
  // Where the press landed: the cut follows only once the pointer has travelled from it,
  // so a click to focus the wave never moves the cut.
  const pressX = useRef<number | null>(null)
  const startOverlayRef = useRef<HTMLDivElement>(null)
  const endOverlayRef = useRef<HTMLDivElement>(null)
  const shown = draft ?? value
  const startSec = shown?.startSec ?? 0
  const endSec = shown?.endSec ?? durationSec

  // The lane's window is FRAMED, not tracked. It is placed once — around the cut the
  // section opens on (confirmed, else suggested, else the track's edge) — and then
  // holds still while the handle moves inside it. Deriving it from the cut re-framed
  // the lane on every commit, and re-framing means re-decoding: the wave jumped and
  // stalled the moment you let go of the handle. The frame is re-taken only when the
  // user asks for a different view (the zoom) or moves to another track.
  const focus = useRef<{ start: number; end: number } | null>(null)
  // A two-finger horizontal swipe (or a tilt wheel) slides the window so the wave
  // around the cut can be inspected without moving it. Kept as state rather than
  // folded into the focus ref because panning must repaint, and separate from focus
  // so the rescue below can tell "the user is looking somewhere" from "the cut drifted
  // out of frame": while panning, a window that no longer holds the cut is exactly
  // what was asked for, and yanking it back would make the gesture feel broken.
  // A zoom, a new cut or another track clears it — those all re-aim the view.
  const [panSec, setPanSec] = useState<Record<Side, number>>({ start: 0, end: 0 })
  const suggestedStart = suggestion?.startSec
  const suggestedEnd = suggestion?.endSec
  if (focus.current === null && durationSec > 0) {
    focus.current = {
      start: value?.startSec ?? suggestedStart ?? 0,
      end: value?.endSec ?? suggestedEnd ?? durationSec,
    }
  }
  // The detection lands after the first render, so the initial frame (which had no
  // suggestion to aim at) is retaken once — before the user has touched anything.
  const framedOnDetection = useRef(false)
  useEffect(() => {
    if (framedOnDetection.current || durationSec <= 0) return
    if (suggestedStart === undefined && suggestedEnd === undefined) return
    framedOnDetection.current = true
    if (value) return
    focus.current = {
      start: suggestedStart ?? 0,
      end: suggestedEnd ?? durationSec,
    }
  }, [suggestedStart, suggestedEnd, durationSec, value])
  // Re-frame on a zoom: a tighter window around a cut the user has since moved must
  // land on where the cut IS, not where it was when the section opened.
  function reframe(which: Side): void {
    if (!focus.current) return
    focus.current = {
      ...focus.current,
      [which]: which === 'start' ? startSec : endSec,
    }
  }

  // Horizontal only: the section sits in a scrolling editor, so claiming the vertical
  // wheel would drag the wave sideways every time someone scrolled past. The step is a
  // share of the visible span, so one swipe covers the same fraction of the lane at
  // every zoom instead of flying across a tight window and crawling across a wide one.
  function panBy(which: Side, deltaX: number): void {
    const span = (which === 'start' ? startContextSec : endContextSec) * 2
    slide(which, (now) => now + (deltaX / 400) * span)
  }

  // From the strip with the whole song: the lane goes where the press asks.
  function panTo(which: Side, fromSec: number): void {
    const context = which === 'start' ? startContextSec : endContextSec
    const focusSec = (which === 'start' ? focus.current?.start : focus.current?.end) ?? 0
    slide(which, () => fromSec + context - focusSec)
  }

  function slide(which: Side, next: (panSec: number) => number): void {
    const context = which === 'start' ? startContextSec : endContextSec
    const focusSec = (which === 'start' ? focus.current?.start : focus.current?.end) ?? 0
    // Held to the stretch a lane can show: an offset past the track's edge kept counting,
    // and swiping back did nothing until all that overshoot was spent.
    const least = Math.min(0, context - focusSec)
    const most = Math.max(0, durationSec - context - focusSec)
    setPanSec((p) => ({
      ...p,
      [which]: Math.min(most, Math.max(least, next(p[which]))),
    }))
  }
  const startFocus = focus.current?.start ?? 0
  const endFocus = focus.current?.end ?? durationSec
  // The window is a frame, but it must never lose what it frames. Nudging a cut far
  // enough (or zooming in around an older focus) used to push the handle clean out
  // of view — the lane showed 399.6–401.6 s while the cut sat at 408.3 s, pinned
  // uselessly against the edge. So the frame is placed, and then SLID (never
  // resized) the least amount that brings the cut back inside, with a margin so the
  // handle is never flush against the border.
  // The window is a rescue, not a follower. It moves ONLY when the cut has left the
  // frame outright — never merely because it came close to an edge. An earlier
  // version rescued on a 10% margin, and since an end cut naturally sits hard
  // against the right edge (that IS where the music stops), every commit nudged the
  // window: the wave slid and re-decoded each time the cut moved, which is the
  // "wave keeps changing" the user kept seeing. Recentring on the cut is the right
  // thing to do when it is genuinely off-screen, and nothing at all otherwise.
  // The window centred on what it frames, then SLID (never shrunk) back inside the
  // track. Clamping each edge on its own instead used to squash the near side against
  // the track's start: a cut 0.4 s in showed 0.00–1.00 at ±0.5 s, so the whole visible
  // context sat AFTER the cut and the silence you are cutting away was off screen —
  // exactly the lane in the user's screenshot, where the cut hugged one edge and the
  // attack was half out of frame. Keeping the span and moving the window keeps the cut
  // in the middle with room either side, which is what makes the edge of the music
  // judgeable.
  function place(centreSec: number, contextSec: number): { from: number; to: number } {
    const span = Math.min(contextSec * 2, durationSec)
    const from = Math.min(Math.max(0, centreSec - span / 2), Math.max(0, durationSec - span))
    return { from, to: from + span }
  }

  function contain(
    lane: { from: number; to: number },
    cutSec: number,
  ): { from: number; to: number } {
    if (cutSec >= lane.from && cutSec <= lane.to) return lane
    const span = lane.to - lane.from
    let from = cutSec - span / 2
    let to = from + span
    if (from < 0) {
      from = 0
      to = Math.min(durationSec, span)
    } else if (to > durationSec) {
      to = durationSec
      from = Math.max(0, durationSec - span)
    }
    return { from, to }
  }
  // The window follows the COMMITTED cut, never the live draft. Feeding it the
  // draft made the lane re-frame on every pointermove — and a re-framed window is a
  // re-decoded window, so the wave rebuilt itself under the finger, which is the
  // lag and the flicker the user saw while dragging. The draft moves the handle;
  // the wave holds still. On release the commit lands and, if the cut ended up out
  // of frame, the window slides once to bring it back.
  const committedStart = value?.startSec ?? 0
  const committedEnd = value?.endSec ?? durationSec
  // biome-ignore lint/correctness/useExhaustiveDependencies: `contain` is a pure local helper over the values already listed.
  const startLane = useMemo(() => {
    const lane = place(startFocus + panSec.start, startContextSec)
    return panSec.start === 0 ? contain(lane, committedStart) : lane
  }, [startFocus, startContextSec, durationSec, committedStart, panSec.start])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `contain` is a pure local helper over the values already listed.
  const endLane = useMemo(() => {
    const lane = place(endFocus + panSec.end, endContextSec)
    return panSec.end === 0 ? contain(lane, committedEnd) : lane
  }, [endFocus, endContextSec, durationSec, committedEnd, panSec.end])

  // The by-ear check of a cut: a local element playing the source right at the
  // boundary — from the cut-in (what the converted track will open with), or the
  // last seconds INTO the end cut (where the outro lands). Stopped when the trim
  // changes or the section unmounts, like the declick audition.
  const [auditing, setAuditing] = useState<Side | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stopTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const unhold = useRef<(() => void) | null>(null)
  const unroute = useRef<(() => void) | null>(null)
  function stopAudition(): void {
    clearTimeout(stopTimer.current)
    unhold.current?.()
    unhold.current = null
    unroute.current?.()
    unroute.current = null
    silence(audioRef.current)
    audioRef.current = null
    setAuditing(null)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: `value` is deliberately the trigger — a moved cut invalidates the playing boundary, so the cleanup must fire on it.
  useEffect(() => {
    return () => {
      clearTimeout(stopTimer.current)
      unhold.current?.()
      unhold.current = null
      unroute.current?.()
      unroute.current = null
      silence(audioRef.current)
      audioRef.current = null
      setAuditing(null)
    }
  }, [value])
  // While a cut is being heard, Space stops it: left to the global binding it started the
  // mini-player over the audition, two audios at once.
  const stopRef = useRef(stopAudition)
  stopRef.current = stopAudition
  useEffect(() => {
    if (auditing === null) return
    return claimKeys({ play: () => stopRef.current() })
  }, [auditing])
  function audition(which: Side): void {
    if (auditing === which) {
      stopAudition()
      return
    }
    stopAudition()
    for (const other of document.querySelectorAll('audio')) other.pause()
    const audio = new Audio(mediaUrl(inputPath))
    audioRef.current = audio
    unroute.current = routeAudio(audio)
    unhold.current = holdForAudition(inputPath, () => stopRef.current())
    // With nothing staged yet the line on screen is the suggestion, so that is what plays:
    // hearing a proposed cut before taking it is the point of the button.
    const inSec = shown?.startSec ?? suggestedStart ?? 0
    const outSec = shown?.endSec ?? suggestedEnd ?? durationSec
    const from = which === 'start' ? inSec : Math.max(0, outSec - AUDITION_SEC)
    const until = which === 'start' ? Math.min(durationSec, inSec + AUDITION_SEC) : outSec
    // Seek only once the element knows its duration — an immediate currentTime on
    // a still-loading element is dropped by the media pipeline.
    // The media clock reports only every ~250 ms, so a stop waiting on it played on past
    // the cut, which is exactly what the end check is judging. A timer from the moment
    // playback starts stops it on the line; the clock check stays as the backstop.
    audio.onloadedmetadata = () => {
      if (audioRef.current !== audio) return
      audio.currentTime = from
      playRouted(audio, () => audioRef.current === audio)
        .then(() => {
          if (audioRef.current !== audio) return
          stopTimer.current = setTimeout(stopAudition, (until - from) * 1000)
        })
        .catch(() => {
          if (audioRef.current === audio) stopAudition()
        })
    }
    audio.ontimeupdate = () => {
      if (audioRef.current === audio && audio.currentTime >= until) stopAudition()
    }
    audio.onended = () => {
      if (audioRef.current === audio) stopAudition()
    }
    setAuditing(which)
  }
  // A click lands in a LANE, so the second it means is read off that lane's window.
  // Dragging PAST the lane's outer edge means the track's own edge: with the window
  // framed around the cut, the head lane may well start at 4.7 s, and "cut nothing"
  // (drag the handle off the left) has to stay reachable — otherwise the only way
  // to undo a cut inside the lane would be the Reset button.
  function secondsAt(which: Side, clientX: number): number {
    const el = (which === 'start' ? startOverlayRef : endOverlayRef).current
    const lane = which === 'start' ? startLane : endLane
    if (!el || durationSec === 0) return 0
    const rect = el.getBoundingClientRect()
    if (rect.width === 0) return 0
    const raw = (clientX - rect.left) / rect.width
    if (which === 'start' && raw < 0) return 0
    if (which === 'end' && raw > 1) return durationSec
    const ratio = Math.min(1, Math.max(0, raw))
    return lane.from + ratio * (lane.to - lane.from)
  }

  // The magnet: dragging near where the music actually starts (or ends) pulls the
  // handle onto it — landing the cut exactly on the wave is the whole gesture, and
  // trackpads have no haptics an Electron app can fire, so the snap plus the
  // grip's growth stand in for the click under the finger. The catch window follows
  // the lane's span: the tighter the context, the more surgical the magnet.
  const [snapped, setSnapped] = useState(false)
  function withSnap(which: Side, sec: number): number {
    const target = which === 'start' ? snapTargets.startSec : snapTargets.endSec
    if (target === undefined || durationSec === 0) {
      setSnapped(false)
      return sec
    }
    const span = (which === 'start' ? startContextSec : endContextSec) * 2
    // Tight lanes want a surgical magnet: at ±0.25 s the catch is milliseconds, so
    // the snap helps place the cut instead of overriding a deliberate one.
    const catchSec = Math.min(0.3, Math.max(0.002, span * 0.015))
    const snap = Math.abs(sec - target) <= catchSec
    setSnapped(snap)
    return snap ? target : sec
  }

  function dragTo(which: Side, clientX: number): void {
    const sec = withSnap(which, secondsAt(which, clientX))
    if (which === 'start') {
      setDraft({ ...shown, startSec: Math.min(sec, endSec - MIN_KEEP_SEC) })
    } else {
      setDraft({ ...shown, endSec: Math.max(sec, startSec + MIN_KEEP_SEC) })
    }
  }

  // A handle parked back on its own edge cuts nothing: that bound drops, and
  // with both gone the track carries no trim at all.
  //
  // `deliberate` marks a placement the user aimed (a key press, a typed second) as
  // opposed to a drag that merely ended up near the edge. Trimming the head of a track
  // starts AT the edge and walks inward, so a nudge of a few milliseconds has to
  // survive: with the drag threshold applied, the first presses computed a value that
  // this function then threw away, and the key read as dead exactly where the work
  // begins. An aimed cut only drops when it sits exactly on the edge.
  function commit(next: TrimRange, deliberate = false): void {
    const cleaned: TrimRange = {}
    // To the millisecond: the tight lanes let the eye place a cut far finer than the
    // centisecond this used to round to, and the conversion's atrim takes it verbatim.
    const edgeFor = (which: Side): number =>
      deliberate
        ? 0
        : Math.max(
            EDGE_SNAP_FLOOR_SEC,
            (which === 'start' ? startContextSec : endContextSec) * 2 * EDGE_SNAP_FRACTION,
          )
    if (next.startSec !== undefined && next.startSec > edgeFor('start'))
      cleaned.startSec = Number(next.startSec.toFixed(3))
    if (next.endSec !== undefined && next.endSec < durationSec - edgeFor('end'))
      cleaned.endSec = Number(next.endSec.toFixed(3))
    // A moved cut re-aims its lane: a pan left in place would keep the window somewhere
    // else, and the cut (and its handle) would move off screen with nothing to show.
    setPanSec((p) => ({
      start: cleaned.startSec !== value?.startSec ? 0 : p.start,
      end: cleaned.endSec !== value?.endSec ? 0 : p.end,
    }))
    onChange(cleaned.startSec === undefined && cleaned.endSec === undefined ? undefined : cleaned)
  }

  // The lane's button and its key clear that side alone: the cut at the other end may have
  // been dialled in by hand. Clearing both is the line's action, which says so.
  function clearSide(which: Side): void {
    if (!value) return
    const next: TrimRange = { ...value }
    if (which === 'start') delete next.startSec
    else delete next.endSec
    onChange(next.startSec === undefined && next.endSec === undefined ? undefined : next)
  }

  // The detection proposes both cuts at once, so applying it is one action for the whole
  // track rather than one per side. It fills only the sides still uncut: a cut the user
  // placed by hand is theirs.
  function applySuggestion(): void {
    if (!suggestion) return
    commit(
      {
        startSec: value?.startSec ?? suggestion.startSec,
        endSec: value?.endSec ?? suggestion.endSec,
      },
      true,
    )
  }

  function release(): void {
    const committed = draft
    dragging.current = null
    pressX.current = null
    setSnapped(false)
    if (!committed) return
    setDraft(null)
    commit(committed)
  }

  // Keyboard fine-adjustment for the focused handle: the arrows move it in tenths
  // of a second (a whole second with Shift), the precision a drag alone can't give.
  // A typed second, clamped like any other placement: the field is just another way
  // to move the same handle.
  function setCut(which: Side, sec: number): void {
    if (durationSec === 0) return
    if (which === 'start') {
      commit({ ...shown, startSec: Math.min(Math.max(0, sec), endSec - MIN_KEEP_SEC) }, true)
    } else {
      commit(
        { ...shown, endSec: Math.max(Math.min(durationSec, sec), startSec + MIN_KEEP_SEC) },
        true,
      )
    }
  }

  function nudge(which: Side, deltaSec: number): void {
    if (durationSec === 0) return
    // Nudging starts from the line the user can SEE. With nothing trimmed yet that line
    // sits on the detected silence (the lanes frame it), not on the track's own edge, so
    // reading the raw 0 moved a millisecond off the head while the line stayed put nine
    // seconds away — the key looked dead when it was simply working somewhere else.
    if (which === 'start') {
      const from = shown?.startSec ?? suggestedStart ?? 0
      const sec = Math.min(Math.max(0, from + deltaSec), endSec - MIN_KEEP_SEC)
      commit({ ...shown, startSec: sec }, true)
    } else {
      const from = shown?.endSec ?? suggestedEnd ?? durationSec
      const sec = Math.max(Math.min(durationSec, from + deltaSec), startSec + MIN_KEEP_SEC)
      commit({ ...shown, endSec: sec }, true)
    }
  }

  // The per-side keys act on the open track while the section is open, with no focus
  // anywhere — the point of the feature. They are CLAIMED rather than bound to the
  // handles: a macro pad presses a key and the cut moves, instead of the user having to
  // click the handle first. The ref keeps each handler reading the current cut, so the
  // claim registers once per open/close instead of on every nudge.
  const actionsRef = useRef({
    nudge,
    audition,
    clearSide,
    applySuggestion,
    zoomTo,
    contextIndex,
  })
  actionsRef.current = {
    nudge,
    audition,
    clearSide,
    applySuggestion,
    zoomTo,
    contextIndex,
  }
  useEffect(() => {
    if (!open) return
    const step = (which: Side, dir: 1 | -1, ctx: { shift?: boolean }): void =>
      actionsRef.current.nudge(which, dir * (ctx.shift ? COARSE_STEP_SEC : FINE_STEP_SEC))
    return claimKeys({
      'trim-start-back': (ctx) => step('start', -1, ctx),
      'trim-start-forward': (ctx) => step('start', 1, ctx),
      'trim-start-audition': () => actionsRef.current.audition('start'),
      'trim-start-clear': () => actionsRef.current.clearSide('start'),
      'trim-end-back': (ctx) => step('end', -1, ctx),
      'trim-end-forward': (ctx) => step('end', 1, ctx),
      'trim-end-audition': () => actionsRef.current.audition('end'),
      'trim-end-clear': () => actionsRef.current.clearSide('end'),
      // Un índice MENOR es una ventana más estrecha, o sea más zoom.
      'trim-start-zoom-in': () =>
        actionsRef.current.zoomTo('start', actionsRef.current.contextIndex.start - 1),
      'trim-start-zoom-out': () =>
        actionsRef.current.zoomTo('start', actionsRef.current.contextIndex.start + 1),
      'trim-end-zoom-in': () =>
        actionsRef.current.zoomTo('end', actionsRef.current.contextIndex.end - 1),
      'trim-end-zoom-out': () =>
        actionsRef.current.zoomTo('end', actionsRef.current.contextIndex.end + 1),
      'trim-apply': () => actionsRef.current.applySuggestion(),
    })
  }, [open])

  const rowDurationSec = wave?.durationSec ?? trackDurationSec ?? 0
  const {
    start: rowStart,
    end: rowEnd,
    side: rowSide,
  } = cutAmounts(value ?? suggestion ?? {}, rowDurationSec)
  const rowKind = value ? 'remove' : 'found'
  // The length of the track is not known, so neither is how much of its end goes.
  const cutUnmeasured = !rowSide && !wave && value?.endSec !== undefined
  const rowSentence = rowSide
    ? tr(`trim.row.${rowKind}${rowSide}`, {
        start: cutSeconds(rowStart, i18n.language),
        end: cutSeconds(rowEnd, i18n.language),
      })
    : cutUnmeasured
      ? tr('trim.row.removeUnmeasured')
      : wave
        ? tr('trim.row.nothing')
        : tr('trim.row.unknown')

  // A cut already set applies whether or not the wave is there to measure, so until then the
  // track's own length speaks. One that falls short of the end cut would hide it: unknown.
  const claimedSec = trackDurationSec ?? 0
  const lineDurationSec =
    durationSec > 0 ? durationSec : claimedSec > (value?.endSec ?? 0) ? claimedSec : 0

  const laneProps = (which: Side): React.ComponentProps<typeof Lane> => {
    const lane = which === 'start' ? startLane : endLane
    return {
      handoff: lanesHandoff,
      fill: full,
      side: which,
      wave,
      fromSec: lane.from,
      toSec: lane.to,
      durationSec,
      inputPath,
      enabled: open && durationSec > 0,
      cutSec: which === 'start' ? shown?.startSec : shown?.endSec,
      suggestionSec: which === 'start' ? suggestion?.startSec : suggestion?.endSec,
      snapped: snapped && dragging.current === which,
      grabbed: draft !== null,
      onPointerDown: (e: React.PointerEvent) => {
        dragging.current = which
        pressX.current = e.clientX
        ;(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (dragging.current !== which) return
        if (pressX.current !== null && Math.abs(e.clientX - pressX.current) < DRAG_START_PX) return
        pressX.current = null
        dragTo(which, e.clientX)
      },
      onRelease: release,
      onKeyStep: (delta: number) => nudge(which, delta),
      onSetTime: (sec: number) => setCut(which, sec),
      onApplySuggestion: (sec: number) =>
        commit(which === 'start' ? { ...value, startSec: sec } : { ...value, endSec: sec }, true),
      onAudition: () => audition(which),
      onClear: () => clearSide(which),
      auditing: auditing === which,
      onWheelPan: (deltaX: number) => panBy(which, deltaX),
      onContextChange: (index: number) => zoomTo(which, index),
      contextIndex: contextIndex[which],
      panned: panSec[which] !== 0,
      contextSec: which === 'start' ? startContextSec : endContextSec,
      contextCount: CONTEXT_SEC.length,
      fineStepSec: FINE_STEP_SEC,
      overlayRef: which === 'start' ? startOverlayRef : endOverlayRef,
      tr,
    }
  }

  const line = (
    <TrimLine
      range={shown ?? {}}
      found={suggestion ? cutAmounts(suggestion, durationSec) : null}
      durationSec={lineDurationSec}
      idle={durationSec > 0 ? tr('trim.nothing') : null}
      onApply={applySuggestion}
      onClear={() => onChange(undefined)}
    />
  )
  const lanes =
    wave === null ? (
      // The decode failed (a moved or damaged file): said once, in place of
      // the lanes, rather than a skeleton that keeps promising a wave.
      <p
        data-testid="trim-wave-failed"
        className={`text-center text-xs text-fg-dim ${full ? 'm-auto' : 'py-6'}`}
      >
        {tr('trim.waveFailed')}
      </p>
    ) : loading || !wave || durationSec <= 0 ? (
      // The two-lane placeholder: mirrors the START/END split with its
      // fixed-height waves and control rows, so the real lanes swap in without a jump.
      // Each wave sits in a positioned h-24 box (the skeleton is absolute
      // h-full; bare, it once resolved against the scroll pane and painted a
      // full-window wave behind the whole app).
      <TrimSkeleton fill={full} />
    ) : (
      // The lanes are two DIFFERENT places in the track (second 0 and
      // second 400), not one continuous wave: pressed together the eye read
      // them as a single strip, so they get a proper gap between them.
      <div data-testid="trim-lanes" className={lanesClass(full)}>
        <Lane {...laneProps('start')} />
        <Lane {...laneProps('end')} />
      </div>
    )
  // Its line is there in every format and before any cut, so staging one moves nothing. Short on
  // the line, with the full sentence in its tooltip.
  const foot = (
    <div data-testid="trim-cue-slot" className="flex items-center text-label">
      <div className="grid min-w-0 flex-1">
        <span
          data-testid="trim-cue-sizer"
          aria-hidden="true"
          className={`invisible ${CUE_WARNING}`}
        >
          <TriangleAlert className="h-3 w-3 shrink-0" />
          <span className="truncate">{tr('trim.cueWarningShort')}</span>
        </span>
        {value && losesTraktorCues(format) && (
          <p
            data-testid="trim-cue-warning"
            className={`relative justify-self-start text-warn ${CUE_WARNING}`}
          >
            <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{tr('trim.cueWarningShort')}</span>
            <Tooltip label={tr('trim.cueWarning')} />
          </p>
        )}
      </div>
      {onSplitSide &&
        isLosslessFile(inputPath) &&
        (trackDurationSec ?? durationSec) >= SIDE_SEC && (
          // Its margins take back its padding: the line stays as tall as on a
          // song, and the word ends at the edge.
          <button
            type="button"
            data-testid="trim-split-side"
            onClick={onSplitSide}
            className={`${SECONDARY_BUTTON_SMALL} -my-2 -mr-3 shrink-0`}
          >
            {tr('trackList.context.splitSide')}
          </button>
        )}
    </div>
  )
  if (full)
    return (
      <div data-testid="editor-trim" className="h-full">
        <MaximizedSection
          item={item}
          title={tr('trim.title')}
          help={`${tr('trim.hint')} ${tr('trim.cueWarning')}`}
          finding={line}
          controls={foot}
        >
          {/* Its height is there before the wave, which would otherwise shrink as it lands. */}
          {wave !== null && (
            <div className="h-10 shrink-0 rounded-lg bg-[var(--color-field)]">
              {wave && durationSec > 0 && (
                <WaveOverview
                  testid="trim-overview"
                  tall
                  wave={wave}
                  color={waveColor}
                  views={[startLane, endLane].map((l) => ({
                    from: l.from / durationSec,
                    to: l.to / durationSec,
                  }))}
                  shade={{ startFrac: startSec / durationSec, endFrac: 1 - endSec / durationSec }}
                  onPan={(from, i) => panTo(i === 0 ? 'start' : 'end', from * durationSec)}
                />
              )}
            </div>
          )}
          {lanes}
        </MaximizedSection>
      </div>
    )
  return (
    <div data-testid="editor-trim" className={SECTION_ROOT}>
      <SectionHeader
        sectionId="trim"
        maximizable
        title={tr('trim.title')}
        open={open}
        onToggle={onToggle}
        help={`${tr('trim.hint')} ${tr('trim.cueWarning')}`}
        helpDescription={tr('trim.hint')}
        summary={rowSentence}
        summaryTestId="trim-row-sentence"
        // What was found and left in is plain: only a cut is in the accent.
        summaryTone={cutUnmeasured || (rowSide && value) ? 'change' : rowSide ? undefined : 'muted'}
      />
      <SectionBody open={open}>
        <div className="mt-4 @container">
          {(loading || wave) && (
            <>
              <div className="mb-1.5">{line}</div>
              {lanes}
              <div className="mt-2">{foot}</div>
            </>
          )}
        </div>
      </SectionBody>
    </div>
  )
}
