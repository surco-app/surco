import { CircleAlert, TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useRef } from 'react'
import { Tooltip } from './Tooltip'

// What failed, in one line where it failed. It gives way to its room and is whole in the tooltip.
// It is drawn inside a place that already keeps this height, so nothing moves with it. `mild` is for
// what was done all the same, in another way.
export function FailureNote({
  text,
  testid,
  mild = false,
}: {
  text: string
  mild?: boolean
  testid?: string
}): React.JSX.Element {
  const words = useRef<HTMLSpanElement>(null)
  return (
    <span
      data-testid={testid}
      className="relative flex min-w-0 max-w-full items-center gap-1 text-fg-dim"
    >
      {mild ? (
        <TriangleAlert className="h-3 w-3 shrink-0 text-warn" aria-hidden="true" />
      ) : (
        <CircleAlert className="h-3 w-3 shrink-0 text-danger" aria-hidden="true" />
      )}
      <span ref={words} className="truncate">
        {text}
      </span>
      <Tooltip
        label={text}
        showIf={() => !!words.current && words.current.scrollWidth > words.current.clientWidth}
      />
    </span>
  )
}
