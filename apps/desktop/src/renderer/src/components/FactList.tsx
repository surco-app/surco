import type React from 'react'
import { Tooltip } from './Tooltip'

// The rows that tell the facts of a track, label on the left and value on the right: the ones
// in Properties and the figures under the spectrogram. Two to a line from 30rem of section
// width: under it, two-up left each value a few letters beside its label.
// In a `row` they go one beside the other, each with its label over its value, at the foot of a
// section that has the whole window.
// A 1px line under each row draws the rules, and the wrapper clips the last one so they fall
// only between rows. The width is that of the nearest @container, which the caller sets.
export function FactList({
  testid,
  className = '',
  row = false,
  children,
}: {
  testid?: string
  className?: string
  row?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  if (row)
    return (
      <dl
        data-testid={testid}
        data-row
        className={`flex justify-between gap-x-4 *:min-h-0 *:flex-col *:items-start *:justify-start *:gap-1 *:border-b-0 *:[&>dd]:text-left ${className}`}
      >
        {children}
      </dl>
    )
  return (
    <div className="overflow-hidden">
      <dl
        data-testid={testid}
        className={`-mb-px grid grid-cols-1 content-start gap-x-6 @[30rem]:grid-cols-2 ${className}`}
      >
        {children}
      </dl>
    </div>
  )
}

// Every row is 37px high, line included, whatever it holds, so a list can hold its height
// before its values arrive.
export function Fact({
  testid,
  label,
  wide = false,
  grade,
  hint,
  wraps = false,
  removed = false,
  action,
  children,
}: {
  testid?: string
  label: React.ReactNode
  // Takes both columns: a long value, or the last row when they come out odd, so the grid
  // never shows an empty half cell.
  wide?: boolean
  grade?: string
  hint?: string
  // For words rather than a value: they take a second line in a narrow section instead of
  // being cut, and two lines still fit the height of a row.
  wraps?: boolean
  // Struck through: the conversion will leave it out of the file.
  removed?: boolean
  // A small button after the value. A row with one lists what the file brings, whose label can
  // be of any length, so the label gives way to the value and the button.
  action?: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-testid={testid}
      data-full-width={wide}
      data-grade={grade}
      data-removed={removed || undefined}
      className={`group/fact relative flex min-h-9.25 items-center justify-between gap-3 border-b border-[var(--color-line)] ${
        wide ? '@[30rem]:col-span-2' : ''
      }`}
    >
      <dt
        className={`flex items-center gap-1.5 text-xs text-fg-dim ${removed ? 'line-through opacity-60' : ''} ${action ? 'min-w-0 max-w-3/5' : wraps && !children ? '' : 'shrink-0'}`}
      >
        {label}
      </dt>
      <dd
        className={`min-w-0 text-right text-sm font-medium tabular-nums ${removed ? 'line-through opacity-60' : ''} ${action ? 'flex-1' : ''} ${wraps ? 'leading-4' : 'truncate'}`}
      >
        {children}
      </dd>
      {action}
      {hint && <Tooltip label={hint} />}
    </div>
  )
}
