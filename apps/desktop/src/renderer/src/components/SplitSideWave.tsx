import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SideCut } from '../../../shared/sideCuts'
import type { WaveformResult } from '../../../shared/types'
import { useWaveformWindow, windowFor } from '../hooks/useWaveformWindow'
import { formatTime } from '../lib/duration'
import { clampCut, nearestCut, type Stretch } from '../lib/sideSplit'
import { drawWaveform } from '../lib/waveform'
import { AuditionButton } from './AuditionButton'
import { useWaveColors } from './WaveformCompare'
import { WaveformSkeleton } from './WaveformSkeleton'

// The lane under the whole side shows this much of it, with the cut in the middle.
const LANE_SEC = 10
const DRAG_START_PX = 3
const GRAB_PX = 12
const STEP_SEC = 0.1
const BIG_STEP_SEC = 1
// While the cut runs along the side the lane crosses many windows. Only the one it rests on
// is worth decoding.
const SETTLE_MS = 40

// Dimmed as in Recorte: what no track keeps. Here it is mostly silence, with no wave to dim, and
// in the light theme the panel over the field is white over white: a little ink makes it show.
function LeftOut({
  stretches,
  fromSec,
  spanSec,
  testid,
}: {
  stretches: readonly Stretch[]
  fromSec: number
  spanSec: number
  testid: string
}): React.JSX.Element {
  return (
    <>
      {stretches
        .filter(({ startSec, endSec }) => endSec > fromSec && startSec < fromSec + spanSec)
        .map(({ startSec, endSec }) => (
          <div
            key={startSec}
            data-testid={testid}
            data-stretch={`${startSec.toFixed(1)}-${endSec.toFixed(1)}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 min-w-0.5 bg-[color-mix(in_srgb,var(--color-fg)_14%,var(--color-panel))]/70"
            style={{
              left: `${((startSec - fromSec) / spanSec) * 100}%`,
              width: `${((endSec - startSec) / spanSec) * 100}%`,
            }}
          />
        ))}
    </>
  )
}

// The whole side with its cuts and, under it, the selected one from close up. A drag lives
// here and reaches the window only when it ends, so the list, the buttons and the sound stay
// out of every move of the pointer.
export function SplitSideWave({
  inputPath,
  wave,
  lengthSec,
  cuts,
  stretches,
  stretchesAt,
  selected,
  onSelect,
  onMove,
  onAdd,
  playing,
  waiting,
  onPlay,
}: {
  inputPath: string
  // undefined while it is read, null when it could not be.
  wave: WaveformResult | null | undefined
  lengthSec: number
  cuts: readonly SideCut[]
  stretches: readonly Stretch[]
  // The same with a cut somewhere else, asked while it is dragged.
  stretchesAt: (index: number, sec: number) => readonly Stretch[]
  // The cut in the lane, -1 with none.
  selected: number
  onSelect: (index: number) => void
  onMove: (index: number, sec: number) => void
  onAdd: (sec: number) => void
  playing: boolean
  waiting: boolean
  onPlay: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const color = useWaveColors().after
  // Both keep the cuts they started from. Others arrive when a key takes one out half way or a
  // release does, and then the index is of another cut, or of none.
  const [dragged, setDragged] = useState<{
    cuts: readonly SideCut[]
    index: number
    sec: number
  } | null>(null)
  const draft = dragged?.cuts === cuts ? dragged : null
  const drag = useRef<{
    cuts: readonly SideCut[]
    index: number
    fromSec: number
    fromX: number
    secPerPx: number
    // Where the drag has it, null until the pointer has travelled: a click moves nothing.
    sec: number | null
  } | null>(null)
  const dimmed = draft ? stretchesAt(draft.index, draft.sec) : stretches
  const handles = useRef<(HTMLDivElement | null)[]>([])
  const secOf = (index: number): number =>
    draft?.index === index ? draft.sec : (cuts[index]?.sec ?? 0)

  function start(e: React.PointerEvent, index: number, secPerPx: number): void {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { cuts, index, fromSec: cuts[index].sec, fromX: e.clientX, secPerPx, sec: null }
    onSelect(index)
    // The arrows then move the cut the pointer just chose.
    handles.current[index]?.focus({ preventScroll: true })
  }
  function grab(e: React.PointerEvent): void {
    const box = e.currentTarget.getBoundingClientRect()
    if (e.button !== 0 || cuts.length === 0 || box.width === 0) return
    const secPerPx = lengthSec / box.width
    const at = (e.clientX - box.left) * secPerPx
    const index = nearestCut(cuts, at)
    if (Math.abs(cuts[index].sec - at) <= GRAB_PX * secPerPx) start(e, index, secPerPx)
  }
  // The cuts are told apart by their order, so the one that is new, or that takes the place of the
  // last one when it goes, is focused once it is drawn.
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    handles.current[selected]?.focus({ preventScroll: true })
  })
  function add(e: React.MouseEvent): void {
    const box = e.currentTarget.getBoundingClientRect()
    if (box.width === 0) return
    const secPerPx = lengthSec / box.width
    const at = (e.clientX - box.left) * secPerPx
    const index = nearestCut(cuts, at)
    if (index >= 0 && Math.abs(cuts[index].sec - at) <= GRAB_PX * secPerPx) return
    refocus.current = true
    onAdd(at)
  }
  // In the lane the cut stays put and the side slides under it, so the pointer pulls the
  // other way.
  function grabLane(e: React.PointerEvent): void {
    const { width } = e.currentTarget.getBoundingClientRect()
    if (e.button !== 0 || selected < 0 || width === 0) return
    start(e, selected, -LANE_SEC / width)
  }
  function pull(e: React.PointerEvent): void {
    const held = drag.current
    if (held?.cuts !== cuts) return
    const px = e.clientX - held.fromX
    if (held.sec === null && Math.abs(px) < DRAG_START_PX) return
    held.sec = clampCut(cuts, held.index, held.fromSec + px * held.secPerPx, lengthSec)
    setDragged({ cuts, index: held.index, sec: held.sec })
  }
  function release(): void {
    const held = drag.current
    drag.current = null
    setDragged(null)
    if (held?.cuts === cuts && held.sec !== null) onMove(held.index, held.sec)
  }
  const pointer = {
    // A press beside a handle would take the focus off it again.
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onPointerMove: pull,
    onPointerUp: release,
    onPointerCancel: release,
  }

  const sideRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (sideRef.current && wave) drawWaveform(sideRef.current, wave.peaks, { color, rms: wave.rms })
  }, [wave, color])

  const cutSec = secOf(selected)
  const laneFrom = cutSec - LANE_SEC / 2
  const wanted = windowFor(lengthSec, laneFrom / lengthSec, lengthSec / LANE_SEC)
  const [asked, setAsked] = useState(wanted)
  useEffect(() => {
    const id = setTimeout(
      () => setAsked({ startSec: wanted.startSec, durSec: wanted.durSec }),
      SETTLE_MS,
    )
    return () => clearTimeout(id)
  }, [wanted.startSec, wanted.durSec])
  const { data: close } = useWaveformWindow(
    inputPath,
    asked.startSec,
    asked.durSec,
    selected >= 0 && lengthSec > 0,
  )
  const laneRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = laneRef.current
    if (!canvas || selected < 0) return
    // Until the close-up of this stretch is read, the whole side's wave stands in for it.
    const covers =
      close &&
      close.startSec <= laneFrom &&
      close.startSec + close.durSec >= laneFrom + LANE_SEC - 0.001
    const from = covers ? close : wave && { ...wave, startSec: 0, durSec: wave.durationSec }
    if (!from) return
    drawWaveform(canvas, from.peaks, {
      color,
      rms: from.rms,
      window: {
        from: (laneFrom - from.startSec) / from.durSec,
        to: (laneFrom + LANE_SEC - from.startSec) / from.durSec,
      },
    })
  }, [close, wave, laneFrom, selected, color])

  return (
    <>
      {/* At its lowest it leaves the list three rows and a half in the smallest window. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a pointer's shortcut. The keyboard adds a cut with the + of the tracks and moves it with the arrows. */}
      <div
        data-testid="split-side-wave"
        className="relative h-[140px] min-h-[66px] shrink-[999] touch-none overflow-hidden rounded-lg bg-[var(--color-field)]"
        onPointerDown={grab}
        onDoubleClick={add}
        {...pointer}
      >
        {wave === undefined ? (
          <WaveformSkeleton testid="split-side-wave-loading" />
        ) : (
          <canvas ref={sideRef} width={1744} height={280} className="block h-full w-full" />
        )}
        <LeftOut stretches={dimmed} fromSec={0} spanSec={lengthSec} testid="split-side-left-out" />
        {cuts.map((_, i) => {
          const sec = secOf(i)
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: cuts keep their order, and a key by second would drop the focus on every step.
              key={i}
              ref={(el) => {
                handles.current[i] = el
              }}
              data-testid={`split-side-cut-${i}`}
              role="slider"
              tabIndex={0}
              aria-label={tr('splitSide.cut', { n: i + 1 })}
              aria-valuemin={0}
              aria-valuemax={Math.round(lengthSec)}
              aria-valuenow={Number(sec.toFixed(1))}
              aria-valuetext={formatTime(sec)}
              data-selected={i === selected || undefined}
              onFocus={() => onSelect(i)}
              aria-keyshortcuts="Delete"
              onKeyDown={(e) => {
                // Taken out by the window, which has the key for the cut in the lane.
                if (e.key === 'Delete' || e.key === 'Backspace') refocus.current = !e.repeat
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const step = e.shiftKey ? BIG_STEP_SEC : STEP_SEC
                onMove(i, sec + (e.key === 'ArrowLeft' ? -step : step))
              }}
              className="group absolute inset-y-0 w-5 -translate-x-1/2 cursor-ew-resize outline-none focus-visible:shadow-none"
              style={{ left: `${(sec / lengthSec) * 100}%` }}
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-fg opacity-55 group-data-[selected]:opacity-100"
              />
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 h-3 w-3 -translate-x-1/2 rounded-b-md bg-fg opacity-0 group-focus-visible:bg-accent group-data-[selected]:opacity-100"
              />
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex shrink-0 items-center gap-3">
        <AuditionButton
          testid="split-side-hear-cut"
          label={tr('splitSide.hearCut')}
          playing={playing}
          waiting={waiting}
          disabled={selected < 0}
          ringed
          onClick={onPlay}
        />
        <div
          data-testid="split-side-lane"
          className={`relative h-[88px] min-w-0 flex-1 touch-none overflow-hidden rounded-lg bg-[var(--color-field)] ${
            selected < 0 ? '' : 'cursor-ew-resize'
          }`}
          onPointerDown={grabLane}
          {...pointer}
        >
          {selected >= 0 && (
            <>
              <canvas ref={laneRef} width={1472} height={176} className="block h-full w-full" />
              <LeftOut
                stretches={dimmed}
                fromSec={laneFrom}
                spanSec={LANE_SEC}
                testid="split-side-lane-left-out"
              />
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-fg"
              />
            </>
          )}
        </div>
        <span
          data-testid="split-side-time"
          className="w-16 shrink-0 text-right text-sm tabular-nums"
        >
          {selected >= 0 && formatTime(cutSec)}
        </span>
      </div>
    </>
  )
}
