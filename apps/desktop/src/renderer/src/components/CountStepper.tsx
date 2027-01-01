import { Minus, Plus } from 'lucide-react'
import type React from 'react'
import { Tooltip } from './Tooltip'

const STEP =
  'press relative flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-strip)] hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-strip)]'

// A small number changed one at a time. Not ZoomStepper: there the value is a button that goes
// back to the default, here it is only read.
export function CountStepper({
  value,
  shown,
  min,
  max,
  onChange,
  labels,
  testids,
}: {
  // null while it is not known yet, with its place kept.
  value: number | null
  // What is read instead of the number, such as tenths written as a decimal.
  shown?: string
  min: number
  max: number
  onChange: (value: number) => void
  labels: { fewer: string; more: string }
  testids: { fewer: string; value: string; more: string }
}): React.JSX.Element {
  // Not disabled at a limit: that would drop the focus on the last press, and the next one of
  // Space would go to whatever the window does with it.
  const step = (by: 1 | -1) => {
    const off = value === null || (by < 0 ? value <= min : value >= max)
    return {
      type: 'button' as const,
      'aria-disabled': off || undefined,
      onClick: off ? undefined : () => onChange(value + by),
    }
  }
  return (
    <span className="flex shrink-0 items-center gap-2.5">
      <button {...step(-1)} className={STEP} data-testid={testids.fewer} aria-label={labels.fewer}>
        <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        <Tooltip label={labels.fewer} />
      </button>
      <span
        data-testid={testids.value}
        className={`flex ${shown === undefined ? 'w-5' : 'w-8'} justify-center font-semibold tabular-nums`}
      >
        {shown ?? value ?? (
          <span className="h-3 w-3 skeleton-sweep rounded bg-[var(--color-panel-2)]" />
        )}
      </span>
      <button {...step(1)} className={STEP} data-testid={testids.more} aria-label={labels.more}>
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        <Tooltip label={labels.more} />
      </button>
    </span>
  )
}
