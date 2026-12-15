import { CircleAlert, CircleCheck } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridAside, GridReviewEntry } from '../../../shared/gridReview'
import { pillShape } from './ReplacedPill'

// The figures stay in ms, untranslated: they are what Surco measured. A grid set aside with
// nothing measured and no tempo at odds gets the mark alone, as any word there would be a
// claim nobody measured.
function asideFigure(reason: GridAside, tempo: string): string | null {
  if (reason.kind === 'noBetter') return `${Math.round(reason.beforeMs)} ms`
  if (reason.kind === 'cueJump') return `${Math.round(Math.abs(reason.ms))} ms`
  return reason.kind === 'tempo' ? tempo : null
}

// The list's rows are 16 px lines, so the pill keeps to that height wherever it is drawn.
export function GridReviewPill({ state }: { state: GridReviewEntry['state'] }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const good = state.kind === 'adjusted'
  return (
    <span
      data-testid="grid-review-pill"
      data-state={state.kind}
      className={`${pillShape(good)} leading-3`}
    >
      {good ? (
        <CircleCheck className="h-3 w-3" aria-hidden="true" />
      ) : (
        <CircleAlert className="h-3 w-3" aria-hidden="true" />
      )}
      {state.kind === 'adjusted'
        ? `${Math.round(state.beforeMs)} → ${Math.round(state.afterMs)} ms`
        : asideFigure(state.reason, tr('editor.cues.gridReview.tempo'))}
    </span>
  )
}
