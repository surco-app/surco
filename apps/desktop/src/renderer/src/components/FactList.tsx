import type React from 'react'
import { Tooltip } from './Tooltip'

// The rows that tell the facts of a track, label on the left and value on the right: the ones
// in Properties and the figures under the spectrogram. Two to a line from 30rem of section
// width: under it, two-up left each value a few letters beside its label.
// A 1px line under each row draws the rules, and the wrapper clips the last one so they fall
// only between rows. The width is that of the nearest @container, which the caller sets.
export function FactList({
  testid,
  className = '',
  children,
}: {
  testid?: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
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
  children,
}: {
  testid?: string
  label: React.ReactNode
  // Takes both columns: a long value, or the last row when they come out odd, so the grid
  // never shows an empty half cell.
  wide?: boolean
  grade?: string
  hint?: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-testid={testid}
      data-full-width={wide}
      data-grade={grade}
      className={`relative flex h-9.25 items-center justify-between gap-3 border-b border-[var(--color-line)] ${
        wide ? '@[30rem]:col-span-2' : ''
      }`}
    >
      <dt className="flex shrink-0 items-center gap-1.5 text-xs text-fg-dim">{label}</dt>
      <dd className="min-w-0 truncate text-right text-sm font-medium tabular-nums">{children}</dd>
      {hint && <Tooltip label={hint} />}
    </div>
  )
}
