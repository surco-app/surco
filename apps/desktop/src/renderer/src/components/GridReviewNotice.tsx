import type React from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { useRaisedWords } from '../hooks/useRaisedWords'
import { gridAsideReason } from '../lib/gridAsideReason'
import { ACTION } from './BatchRow'
import { GridReviewPill } from './GridReviewPill'

export type GridReviewProps = {
  entry: Pick<GridReviewEntry, 'contentId' | 'at' | 'state'>
  busy: boolean
  notBack: boolean
  // Its Reviewed could not be written, or its grid not read.
  notReviewed?: boolean
  // A grid Surco saved goes back from here even when the notice tells another reason.
  canGoBack?: boolean
  onBack: () => void
  onDone: () => void
}

// What the notice says and offers, the same in its row and in the folded editor's pill.
export function useGridReviewWords({
  entry,
  notBack,
  notReviewed,
  canGoBack,
}: Pick<GridReviewProps, 'entry' | 'notBack' | 'notReviewed' | 'canGoBack'>) {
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
  const named = adjusted ? tr('editor.cues.gridReview.adjusted', { date }) : line
  return {
    adjusted,
    reviewable,
    line,
    named,
    // The whole of what Surco says, for where the line itself is not on screen.
    whole: adjusted ? [named, ...stretches].join(' · ') : line,
    // What did not go through takes the place of what the notice says.
    failed: notReviewed
      ? {
          testid: 'grid-review-not-reviewed',
          line: tr('editor.cues.gridReview.notReviewed'),
        }
      : notBack
        ? {
            testid: 'grid-review-not-back',
            line: tr('editor.cues.gridBatch.notBack', { count: 1 }),
          }
        : null,
    goesBack: adjusted || !!canGoBack,
    backLabel: tr('editor.cues.gridReview.back'),
    doneLabel: tr('editor.cues.replaced.reviewed'),
  }
}

// What Surco did to this track's grid with nobody watching, on the track itself: the pill
// with what it measured, one line, and the actions as words. One line tall, so it shares the
// full editor's notices row without moving the wave; the folded editor shows it as a pill in
// its header instead (GridReviewBadge).
export function GridReviewNotice({
  entry,
  busy,
  notBack,
  notReviewed,
  canGoBack,
  onBack,
  onDone,
}: GridReviewProps): React.JSX.Element {
  const { state } = entry
  const { adjusted, reviewable, line, named, whole, failed, goesBack, backLabel, doneLabel } =
    useGridReviewWords({ entry, notBack, notReviewed, canGoBack })
  // The line is the only thing the DJ can act on for another audio, so it is never cut: where
  // pill and line do not fit side by side the line goes under the pill, whole. The width is the
  // panel's, so the notice keeps one height on a track whatever happens there.
  const wraps = !reviewable
  // Everywhere else the line is whole or out of sight, never cut («Cuadr…» at a 1,080 px window
  // with the results open): in a box one line tall it follows an empty first item, so a line
  // wider than the box goes to a second line, clipped, and the pill carries its words. Nothing
  // is measured to lay it out, so the notice keeps one size whatever the language or reason.
  // What failed comes up there by itself: nobody hovers a pill that gives no sign.
  const roomRef = useRef<HTMLSpanElement>(null)
  const raised = useRaisedWords(failed ? failed.line : null)
  const said = wraps
    ? undefined
    : {
        label: failed ? failed.line : whole,
        raised,
        hidden: () => {
          const room = roomRef.current
          return !!room && room.scrollHeight > room.clientHeight
        },
      }
  const text = failed ? (
    <span data-testid={failed.testid} className="text-warn">
      {failed.line}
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
      <GridReviewPill state={state} said={said} warn={failed !== null} />
      {wraps ? (
        <>
          {failed ? (
            <span data-testid={failed.testid} className="min-w-0 whitespace-normal text-warn">
              {failed.line}
            </span>
          ) : (
            <span data-testid="grid-review-line" className="min-w-0 whitespace-normal text-fg">
              {line}
            </span>
          )}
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
      {goesBack && (
        <button
          type="button"
          data-testid="grid-review-back"
          disabled={busy}
          onClick={onBack}
          className={ACTION}
        >
          {backLabel}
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
          {doneLabel}
        </button>
      )}
    </div>
  )
}
