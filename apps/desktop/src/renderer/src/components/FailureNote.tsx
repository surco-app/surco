import { CircleAlert } from 'lucide-react'
import type React from 'react'
import { useRef } from 'react'
import { Tooltip } from './Tooltip'

// What failed, in one line where it failed. It gives way to its room and is whole in the tooltip.
// It is drawn inside a place that already keeps this height, so nothing moves with it.
export function FailureNote({
  text,
  testid,
}: {
  text: string
  testid?: string
}): React.JSX.Element {
  const words = useRef<HTMLSpanElement>(null)
  return (
    <span
      data-testid={testid}
      className="relative flex min-w-0 max-w-full items-center gap-1 text-label text-fg-dim"
    >
      <CircleAlert className="h-3 w-3 shrink-0 text-danger" aria-hidden="true" />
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
