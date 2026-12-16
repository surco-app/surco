import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { gridAsideReason } from '../lib/gridAsideReason'
import { ACTION } from './GridBatchBlock'
import { GridReviewPill } from './GridReviewPill'

// What Surco did to this track's grid with nobody watching, on the track itself: the pill
// with what it measured, one line, and the actions as words. One line tall in both editors,
// so it shares the full editor's notices row without moving the wave.
export function GridReviewNotice({
  entry,
  busy,
  notBack,
  canGoBack,
  onBack,
  onDone,
}: {
  entry: Pick<GridReviewEntry, 'contentId' | 'at' | 'state'>
  busy: boolean
  notBack: boolean
  // A grid Surco saved goes back from here even when the notice tells another reason.
  canGoBack?: boolean
  onBack: () => void
  onDone: () => void
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { state } = entry
  const adjusted = state.kind === 'adjusted'
  // Only the program analysing the file again mends it: a Reviewed would take a track still
  // wrong out of To review.
  const reviewable = state.kind === 'adjusted' || state.reason.kind !== 'otherAudio'
  const date = new Intl.DateTimeFormat(i18n.language, { day: 'numeric', month: 'short' }).format(
    entry.at,
  )
  // The folded editor is 395 px wide and the sentence was cut there in every language. The
  // green pill already says Surco adjusted it, so the line keeps what the pill lacks, and the
  // sentence stays as the notice's name.
  const line =
    state.kind === 'adjusted'
      ? [
          date,
          ...(state.zones > 1
            ? [tr('editor.cues.gridReview.stretches', { count: state.zones })]
            : []),
        ].join(' · ')
      : gridAsideReason(tr, i18n.language, entry.contentId, state.reason)
  return (
    <div
      data-testid="grid-review-notice"
      data-state={state.kind}
      role="note"
      aria-label={adjusted ? tr('editor.cues.gridReview.adjusted', { date }) : line}
      className={`flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md pr-2.5 pl-1 text-xs ${
        adjusted ? 'bg-[var(--color-good)]/10' : 'bg-[var(--color-warn)]/10'
      }`}
    >
      <GridReviewPill state={state} />
      {notBack ? (
        <span data-testid="grid-review-not-back" className="min-w-0 truncate text-warn">
          {tr('editor.cues.gridBatch.notBack', { count: 1 })}
        </span>
      ) : (
        <span data-testid="grid-review-line" className="min-w-0 truncate text-fg">
          {line}
        </span>
      )}
      <span className="flex-1" />
      {(adjusted || canGoBack) && (
        <button
          type="button"
          data-testid="grid-review-back"
          disabled={busy}
          onClick={onBack}
          className={ACTION}
        >
          {tr('editor.cues.gridReview.back')}
        </button>
      )}
      {reviewable && (
        <button
          type="button"
          data-testid="grid-review-done"
          disabled={busy}
          onClick={onDone}
          className={ACTION}
        >
          {tr('editor.cues.replaced.reviewed')}
        </button>
      )}
    </div>
  )
}
