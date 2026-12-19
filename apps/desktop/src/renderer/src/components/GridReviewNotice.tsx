import type React from 'react'
import { useRef } from 'react'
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
  const stretches =
    state.kind === 'adjusted' && state.zones > 1
      ? [tr('editor.cues.gridReview.stretches', { count: state.zones })]
      : []
  const line =
    state.kind === 'adjusted'
      ? [date, ...stretches].join(' · ')
      : gridAsideReason(tr, i18n.language, entry.contentId, state.reason)
  // The line is the only thing the DJ can act on for another audio, so it is never cut: where
  // pill and line do not fit side by side the line goes under the pill, whole. The width is the
  // panel's, so the notice keeps one height on a track whatever happens there.
  const wraps = !reviewable
  const named = adjusted ? tr('editor.cues.gridReview.adjusted', { date }) : line
  const notBackLine = tr('editor.cues.gridBatch.notBack', { count: 1 })
  // Everywhere else the line is whole or out of sight, never cut («Cuadr…» at a 1,080 px window
  // with the results open): in a box one line tall it follows an empty first item, so a line
  // wider than the box goes to a second line, clipped, and the pill carries its words. Nothing
  // is measured to lay it out, so the notice keeps one size whatever the language or reason.
  const roomRef = useRef<HTMLSpanElement>(null)
  const said = wraps
    ? undefined
    : {
        label: notBack ? notBackLine : adjusted ? [named, ...stretches].join(' · ') : line,
        hidden: () => {
          const room = roomRef.current
          return !!room && room.scrollHeight > room.clientHeight
        },
      }
  const text = notBack ? (
    <span data-testid="grid-review-not-back" className="text-warn">
      {notBackLine}
    </span>
  ) : (
    <span data-testid="grid-review-line" className="whitespace-nowrap text-fg">
      {line}
    </span>
  )
  return (
    <div
      data-testid="grid-review-notice"
      data-state={state.kind}
      role="note"
      aria-label={named}
      className={`flex shrink-0 items-center whitespace-nowrap rounded-md pr-2.5 pl-1 text-xs ${
        wraps ? 'min-h-7 flex-wrap gap-x-2 gap-y-0.5 py-1' : 'h-7 gap-2'
      } ${adjusted ? 'bg-[var(--color-good)]/10' : 'bg-[var(--color-warn)]/10'}`}
    >
      <GridReviewPill state={state} said={said} />
      {wraps ? (
        <>
          <span data-testid="grid-review-line" className="min-w-0 whitespace-normal text-fg">
            {line}
          </span>
          <span className="flex-1" />
        </>
      ) : (
        <span
          ref={roomRef}
          data-testid="grid-review-line-room"
          className="flex h-7 min-w-0 flex-1 flex-wrap content-start items-center overflow-hidden"
        >
          <span aria-hidden="true" className="h-7 w-0" />
          {text}
        </span>
      )}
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
