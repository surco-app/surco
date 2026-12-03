import { Info } from 'lucide-react'
import type React from 'react'
import { Tooltip } from './Tooltip'

// The ⓘ that holds the detail of a setting beside its one-line hint: on hover or focus,
// and read whole by a screen reader.
export function InfoTip({ label, testid }: { label: string; testid: string }): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testid}
      className="press relative inline-flex rounded text-fg-faint hover:text-fg focus-visible:text-fg"
    >
      <Info className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <Tooltip label={label} />
    </button>
  )
}
