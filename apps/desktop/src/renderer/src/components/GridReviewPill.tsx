import type { TFunction } from 'i18next'
import { CircleAlert, CircleCheck } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridAside, GridReviewEntry } from '../../../shared/gridReview'
import { pillShape } from './ReplacedPill'

// Only the figures there are: an arrow with one side empty reads as a figure gone missing.
function figures(beforeMs: number | null, afterMs: number | null): string | null {
  const known = [beforeMs, afterMs].flatMap((ms) => (ms === null ? [] : [Math.round(ms)]))
  return known.length === 0 ? null : `${known.join(' → ')} ms`
}

// The figures stay in ms, untranslated: they are what Surco measured. A grid set aside with
// nothing measured, no tempo at odds and no analysis of another audio gets the mark alone, as
// any word there would be a claim nobody measured.
function asideFigure(reason: GridAside, tr: TFunction): string | null {
  if (reason.kind === 'noBetter') return figures(reason.beforeMs, null)
  if (reason.kind === 'cueJump') return `${Math.round(Math.abs(reason.ms))} ms`
  if (reason.kind === 'otherAudio') return tr('editor.cues.gridReview.otherAudio')
  return reason.kind === 'tempo' ? tr('editor.cues.gridReview.tempo') : null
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
        ? figures(state.beforeMs, state.afterMs)
        : asideFigure(state.reason, tr)}
    </span>
  )
}
