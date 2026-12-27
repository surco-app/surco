import { TriangleAlert } from 'lucide-react'
import type React from 'react'
import { Tooltip } from './Tooltip'

// Marks a track whose length is not the one the release lists. Both lengths go in the label,
// on hover and to a screen reader, so the row keeps its place for the title.
export function LengthWarning({
  testid,
  label,
}: {
  testid: string
  label: string
}): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      role="img"
      aria-label={label}
      className="group/dot relative inline-flex shrink-0 text-warn"
    >
      <TriangleAlert className="h-3 w-3" aria-hidden="true" />
      <Tooltip label={label} align="end" scope="dot" />
    </span>
  )
}
