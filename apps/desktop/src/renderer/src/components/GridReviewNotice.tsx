import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { gridAsideReason } from '../lib/gridAsideReason'
import { ACTION } from './GridBatchBlock'
import { SLOT_ROOM } from './GridFitControl'
import { GridReviewPill } from './GridReviewPill'

// What Surco did to this track's grid with nobody watching, on the track itself: the pill
// with what it measured, one line, and the actions as words. One line tall in both editors,
// so it shares the full editor's notices row without moving the wave.
export function GridReviewNotice({
  entry,
  busy,
  notBack,
  told = false,
  folded = false,
  canGoBack,
  onBack,
  onDone,
}: {
  entry: Pick<GridReviewEntry, 'contentId' | 'at' | 'state'>
  busy: boolean
  notBack: boolean
  // Cuadrar's slot tells this reason too, so the notice keeps only what the slot does not say.
  told?: boolean
  folded?: boolean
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
  // The line is the only thing the DJ can act on for another audio, so it is never cut: where
  // pill and line do not fit side by side the line goes under the pill, whole. The width is the
  // panel's, so the notice keeps one height on a track whatever happens there.
  const wraps = !reviewable
  // Where the slot says it in words. Where the slot keeps only its icon, the notice still does.
  const saidBeside = told ? SLOT_ROOM[folded ? 'folded' : 'full'].told : ''
  // Other audio's pill only names it, and the slot does that; the line is what mends it. Any
  // other line is the reason the slot tells, and the pill stays to name what Reviewed answers.
  const otherAudio = !reviewable
  return (
    <div
      data-testid="grid-review-notice"
      data-state={state.kind}
      role="note"
      aria-label={adjusted ? tr('editor.cues.gridReview.adjusted', { date }) : line}
      className={`flex shrink-0 items-center whitespace-nowrap rounded-md pr-2.5 pl-1 text-xs ${
        wraps ? 'min-h-7 flex-wrap gap-x-2 gap-y-0.5 py-1' : 'h-7 gap-2'
      } ${adjusted ? 'bg-[var(--color-good)]/10' : 'bg-[var(--color-warn)]/10'}`}
    >
      <GridReviewPill state={state} className={otherAudio ? saidBeside : ''} />
      {notBack ? (
        <span data-testid="grid-review-not-back" className="min-w-0 truncate text-warn">
          {tr('editor.cues.gridBatch.notBack', { count: 1 })}
        </span>
      ) : (
        <span
          data-testid="grid-review-line"
          className={`min-w-0 text-fg ${wraps ? 'whitespace-normal' : 'truncate'} ${
            otherAudio || adjusted ? '' : saidBeside
          }`}
        >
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
