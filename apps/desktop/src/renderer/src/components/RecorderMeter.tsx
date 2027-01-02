import type React from 'react'
import { type RefObject, useRef } from 'react'
import type { RecorderLevels } from '../../../shared/recorder'
import { useLevels } from '../hooks/useRecorder'

// In decibels, as on a mixer: in plain amplitude, music at a healthy -12 dB would fill a quarter.
const FLOOR_DB = -60
const filled = (peak: number): number =>
  Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak)) / FLOOR_DB))

// The live level of some channels of the input, the loudest of them.
export function RecorderMeter({
  levels,
  channels,
}: {
  levels: RefObject<RecorderLevels | null>
  channels: number[]
}): React.JSX.Element {
  const fill = useRef<HTMLSpanElement>(null)
  useLevels(levels, ({ peaks }) => {
    const peak = Math.max(...channels.map((c) => peaks[c] ?? 0))
    if (fill.current) fill.current.style.transform = `scaleX(${filled(peak)})`
  })
  return (
    <span
      aria-hidden="true"
      className="block h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--color-line-strong)]"
    >
      <span
        ref={fill}
        data-testid="recorder-meter-fill"
        className="block h-full origin-left bg-[var(--color-accent)]"
        style={{ transform: 'scaleX(0)' }}
      />
    </span>
  )
}
