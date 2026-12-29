import type React from 'react'
import { useEffect, useRef } from 'react'
import type { WaveformResult } from '../../../shared/types'
import { clickMarks } from '../lib/clickMarks'
import { drawWaveform } from '../lib/waveform'

const RASTER_W = 1200
const RASTER_H = 40
const NO_MARKS: number[] = []

interface Props {
  wave: WaveformResult
  color: string
  // The slices the wave beside it shows, as 0..1 fractions of the track: one for a zoomed
  // strip, two for the lanes of a trim.
  views: { from: number; to: number }[]
  marks?: number[]
  // The clicks will be repaired: the marks take the colour they have on the strip above.
  repaired?: boolean
  // Where the sound is, in a section that plays.
  atSec?: number
  // Asks for that view to start at this fraction; the owner clamps and scrolls.
  onPan: (from: number, index: number) => void
  testid?: string
  // The strip of a maximized section: always there, taller, and over the wave.
  tall?: boolean
  // What a trim drops from each end, as fractions of the track, dimmed as on the wave.
  shade?: { startFrac: number; endFrac: number }
  // Which file it shows, when it is not the one the wave does.
  name?: string
}

// The whole track under a zoomed strip, with a box over the stretch the strip shows.
// Zoomed in, the strip alone hides where you are and where the other clicks are; this
// answers both and is the handle a mouse needs to get there — grab the box and drag it,
// or click anywhere else to centre the view there.
export function WaveOverview({
  wave,
  color,
  views,
  marks = NO_MARKS,
  repaired = false,
  atSec,
  onPan,
  testid = 'declick-overview',
  tall = false,
  shade,
  name,
}: Props): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const grabRef = useRef<{ index: number; at: number } | null>(null)
  const zoomed = views.some((v) => v.to - v.from < 1)
  const dur = wave.durationSec

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas) drawWaveform(canvas, wave.peaks, { color, rms: wave.rms })
  }, [wave, color])

  const fracAt = (clientX: number, el: HTMLElement): number => {
    const rect = el.getBoundingClientRect()
    return rect.width === 0 ? 0 : (clientX - rect.left) / rect.width
  }

  return (
    <div
      data-testid={testid}
      aria-hidden="true"
      className={`relative touch-none overflow-hidden ${zoomed ? 'cursor-pointer' : ''} ${tall ? 'h-10 shrink-0 rounded-lg' : 'mt-1.5 h-5 rounded'}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId)
        const frac = fracAt(e.clientX, e.currentTarget)
        const away = (v: { from: number; to: number }): number =>
          Math.max(v.from - frac, frac - v.to, 0)
        const index = views.reduce((best, v, i) => (away(v) < away(views[best]) ? i : best), 0)
        const { from, to } = views[index]
        const onBox = away(views[index]) === 0
        const at = onBox ? frac - from : (to - from) / 2
        grabRef.current = { index, at }
        if (!onBox) onPan(frac - at, index)
      }}
      onPointerMove={(e) => {
        if (grabRef.current === null || !e.currentTarget.hasPointerCapture?.(e.pointerId)) return
        const { index, at } = grabRef.current
        onPan(fracAt(e.clientX, e.currentTarget) - at, index)
      }}
      onPointerUp={() => {
        grabRef.current = null
      }}
      onPointerCancel={() => {
        grabRef.current = null
      }}
    >
      <canvas
        ref={canvasRef}
        width={tall ? RASTER_W * 2 : RASTER_W}
        height={tall ? RASTER_H * 2 : RASTER_H}
        className="block h-full w-full bg-[var(--color-field)]"
      />
      {shade && (
        <>
          <span
            className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--color-panel)]/70"
            style={{ width: `${shade.startFrac * 100}%` }}
          />
          <span
            className="pointer-events-none absolute inset-y-0 right-0 bg-[var(--color-panel)]/70"
            style={{ width: `${shade.endFrac * 100}%` }}
          />
        </>
      )}
      {clickMarks(marks, dur, { from: 0, to: 1 }).map((m) => (
        <span
          key={m.sec}
          className={`pointer-events-none absolute inset-y-0 w-px ${repaired ? 'bg-good' : 'bg-warn'}`}
          style={{ left: `${m.pct}%` }}
        />
      ))}
      {dur > 0 && atSec !== undefined && (
        <span
          className="pointer-events-none absolute inset-y-0 w-px bg-fg"
          style={{ left: `${(atSec / dur) * 100}%` }}
        />
      )}
      {/* With the whole song on the wave there is nowhere to go, and a box around all of it
      reads as focus. */}
      {zoomed &&
        views.map((v, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: a view is its place in the list
            key={i}
            data-testid={`${testid}-window`}
            className="absolute min-w-1 inset-y-0 cursor-grab rounded-[inherit] border border-accent bg-accent/15 active:cursor-grabbing"
            style={{ left: `${v.from * 100}%`, width: `${(v.to - v.from) * 100}%` }}
          />
        ))}
      {name && (
        <span className="pointer-events-none absolute bottom-1 left-1 rounded bg-[var(--color-panel-2)] px-1.5 py-0.5 text-label text-fg-dim">
          {name}
        </span>
      )}
    </div>
  )
}
