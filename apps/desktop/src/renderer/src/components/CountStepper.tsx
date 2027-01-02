import { Minus, Plus } from 'lucide-react'
import type React from 'react'
import { Tooltip } from './Tooltip'

const STEP =
  'press relative flex h-7 w-7 items-center justify-center rounded-md bg-[var(--color-strip)] hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-strip)]'

const BAR_STEP =
  'press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:opacity-40 aria-disabled:hover:bg-transparent'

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
  bar,
  icon,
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
  // One strip as wide as its place, for a toolbar with no names: what the number is said by the
  // icon before it, or by what it stands beside.
  bar?: { name: string }
  icon?: React.ReactNode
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
  if (bar)
    return (
      // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own box to a strip of three
      <span
        role="group"
        aria-label={bar.name}
        className="flex h-8 min-w-0 flex-1 items-center rounded-lg bg-[var(--color-strip)] px-0.5"
      >
        {icon && <span className="ml-1.5 flex shrink-0 text-fg-faint">{icon}</span>}
        <button
          {...step(-1)}
          className={BAR_STEP}
          data-testid={testids.fewer}
          aria-label={labels.fewer}
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          <Tooltip label={labels.fewer} />
        </button>
        <span
          data-testid={testids.value}
          className="min-w-0 flex-1 text-center font-semibold tabular-nums"
        >
          {shown ?? value}
        </span>
        <button
          {...step(1)}
          className={BAR_STEP}
          data-testid={testids.more}
          aria-label={labels.more}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <Tooltip label={labels.more} />
        </button>
      </span>
    )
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
