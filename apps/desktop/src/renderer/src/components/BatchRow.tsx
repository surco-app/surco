import { ChevronRight } from 'lucide-react'
import type React from 'react'

// Shared by the blocks of the Cues section over several tracks, so their rows look the same.
const ROW = 'flex h-8 items-center gap-2.5'
export const LINED = 'border-t border-[var(--color-line)] first:border-t-0'
// The word alone is 16 px tall: the invisible edge around it takes the near misses.
export const ACTION =
  "press relative shrink-0 after:absolute after:-inset-x-1.5 after:-inset-y-1.5 after:content-[''] text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] disabled:opacity-40"

export const DOT = 'h-1.5 w-1.5 shrink-0 rounded-full'

// One line of the count. The mark is a 6 px dot or a 12 px icon pulled in to the dot's
// column, so the labels of every row start on the same edge.
export function BatchRow({
  testid,
  mark,
  label,
  count,
  warn,
  expanded,
  onClick,
  children,
}: {
  testid: string
  mark: React.ReactNode
  label: React.ReactNode
  count: number
  warn?: boolean
  // Set on a row that unfolds its own list instead of leading somewhere else.
  expanded?: boolean
  onClick?: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const tone = warn ? 'text-warn' : 'text-fg-muted'
  // Not cut: in the 197 px panel of a 1,080 px window with the results open a label too long
  // for one line takes two, which the row's 32 px hold, so no row changes height. A third would
  // run into the next row, so the row clips there instead.
  const body = (
    <>
      {mark}
      <span
        data-testid={`${testid}-label`}
        className="line-clamp-2 min-w-0 text-balance whitespace-normal leading-tight"
      >
        {label}
      </span>
      {/* Beside the label, not after the count: only some rows lead somewhere, and every count
          ends on the edge of the panel. */}
      {onClick && (
        <ChevronRight
          data-testid={`${testid}-chevron`}
          className={`-ml-1 h-3 w-3 shrink-0 text-fg-faint ${expanded ? 'rotate-90' : ''}`}
          aria-hidden="true"
        />
      )}
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {children}
        <span data-testid={`${testid}-count`} className={`tabular-nums ${warn ? '' : 'text-fg'}`}>
          {count}
        </span>
      </span>
    </>
  )
  return onClick ? (
    <button
      type="button"
      data-testid={testid}
      aria-expanded={expanded}
      onClick={onClick}
      className={`${ROW} ${LINED} press w-full text-left ${tone} hover:text-fg`}
    >
      {body}
    </button>
  ) : (
    <div data-testid={testid} className={`${ROW} ${LINED} ${tone}`}>
      {body}
    </div>
  )
}
