import { Check } from 'lucide-react'
import type React from 'react'
import { ACTION } from './BatchRow'

export function BatchDoneLine({
  testid,
  text,
  undoLabel,
  onUndo,
  busy,
  empty,
}: {
  testid: string
  text: string
  busy?: boolean
  // A run that did nothing gets no ✓, which would read as a success.
  empty?: boolean
} & (
  | { undoLabel: string; onUndo: () => void }
  | { undoLabel?: undefined; onUndo?: undefined }
)): React.JSX.Element {
  return (
    // Not items-baseline: the ✓ comes first, so its foot was the baseline and Deshacer sat low.
    <p data-testid={testid} role="status" className="flex items-start gap-3 text-xs">
      <span className="flex gap-1.5 text-fg-dim">
        {!empty && (
          <Check
            data-testid={`${testid}-check`}
            className="mt-0.5 h-3 w-3 shrink-0 text-good"
            aria-hidden="true"
          />
        )}
        {text}
      </span>
      {onUndo && (
        <button
          type="button"
          data-testid={`${testid}-undo`}
          disabled={busy}
          onClick={onUndo}
          className={ACTION}
        >
          {undoLabel}
        </button>
      )}
    </p>
  )
}
