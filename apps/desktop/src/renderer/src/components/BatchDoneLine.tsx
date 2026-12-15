import { Check } from 'lucide-react'
import type React from 'react'
import { ACTION } from './batchRows'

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
    <p data-testid={testid} role="status" className="flex items-center gap-3 text-xs">
      <span className="flex items-center gap-1.5 text-fg-dim">
        {!empty && (
          <Check data-testid={`${testid}-check`} className="h-3 w-3 text-good" aria-hidden="true" />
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
