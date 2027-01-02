import type React from 'react'
import { type RefObject, useLayoutEffect, useRef } from 'react'
import type { RecorderLevels, RecorderState } from '../../../shared/recorder'
import { useBoxRaster } from '../hooks/useBoxRaster'
import { useLevels } from '../hooks/useRecorder'
import { useThemeRgb } from '../hooks/useThemeRgb'

const BARS_PER_SECOND = 10
// In CSS pixels.
const STEP = 3
const BAR = 2
const AIR = 4

// One tenth of a second, counted from the start of the recording.
interface Bar {
  at: number
  peak: number
}

// The last seconds of the recording, which come in by the right. It stands still in a pause and
// once it is stopped. Only what is recorded goes in, not what is listened to before.
export function RecorderWave({
  levels,
  height,
  phase,
  pair,
}: {
  levels: RefObject<RecorderLevels | null>
  height: number
  phase: RecorderState['phase']
  pair: number
}): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const bars = useRef<Bar[]>([])
  const raster = useBoxRaster(box, true)
  const accent = useThemeRgb('--color-accent')
  const faint = useThemeRgb('--color-fg-faint')
  const color = `rgb(${phase === 'paused' ? faint : accent})`

  const paint = (): void => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || !raster) return
    const ratio = raster.height / height
    // In whole dots, or the bars would take turns at two widths of gap as they move.
    const step = Math.round(STEP * ratio)
    const last = bars.current[bars.current.length - 1]?.at ?? 0
    const leftOf = (at: number): number => raster.width - (last - at + 1) * step
    while (bars.current.length > 0 && leftOf(bars.current[0].at) < 0) bars.current.shift()
    ctx.clearRect(0, 0, raster.width, raster.height)
    ctx.fillStyle = color
    for (const { at, peak } of bars.current) {
      const tall = Math.round(Math.max(BAR, Math.min(1, peak) * (height - AIR * 2)) * ratio)
      const top = Math.round((raster.height - tall) / 2)
      ctx.fillRect(leftOf(at), top, Math.round(BAR * ratio), tall)
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: what is drawn with is what redraws it
  useLayoutEffect(() => {
    if (phase === 'listening' || phase === 'off') bars.current = []
    paint()
  }, [phase, raster, color])

  useLevels(levels, ({ peaks, seconds }) => {
    if (phase !== 'recording') return
    const at = Math.floor(seconds * BARS_PER_SECOND)
    const peak = Math.max(peaks[pair * 2] ?? 0, peaks[pair * 2 + 1] ?? 0)
    const last = bars.current[bars.current.length - 1]
    if (last?.at === at) last.peak = Math.max(last.peak, peak)
    else bars.current.push({ at, peak })
    paint()
  })

  return (
    <div
      ref={box}
      aria-hidden="true"
      className="relative w-full shrink-0 overflow-hidden rounded-lg bg-[var(--color-spectrum-floor)]"
      style={{ height }}
    >
      <canvas
        ref={canvas}
        width={raster?.width}
        height={raster?.height}
        className="absolute inset-0 h-full w-full"
      />
    </div>
  )
}
