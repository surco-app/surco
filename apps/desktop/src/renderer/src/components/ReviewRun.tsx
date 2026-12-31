import { Check, ChevronLeft, ChevronRight, CircleAlert, ListChecks, Loader2, X } from 'lucide-react'
import type React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { useRaisedWords } from '../hooks/useRaisedWords'
import { gridAsideReason, gridAsideReasonParts } from '../lib/gridAsideReason'
import { isMacOS } from '../lib/platform'
import {
  ADVANCE_MS,
  dispatchRun,
  type NotBack,
  type ReviewRun,
  type runSummary,
} from '../lib/reviewRun'
import { formatShortcut } from '../lib/shortcuts'
import { STAGE_MAX_HEIGHT } from './CueWaveDetail'
import { pillFigure } from './GridReviewPill'
import { pillShape } from './ReplacedPill'
import { Tooltip } from './Tooltip'

export function ReviewRunStart({ onStart }: { onStart: () => void }): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="review-run-start"
      onClick={onStart}
      className="press flex h-8 compact:h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-sm text-[var(--color-accent)] outline-none hover:bg-[var(--color-hover)]"
    >
      <ListChecks className="h-4 w-4" aria-hidden="true" />
      {tr('editor.cues.reviewRun.start')}
    </button>
  )
}

function Key({ children, onAccent = false }: { children: string; onAccent?: boolean }) {
  return (
    <kbd
      className={`flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded px-1 font-sans text-label font-medium ${
        onAccent
          ? 'bg-[color-mix(in_srgb,var(--color-on-accent)_14%,transparent)] text-[var(--color-on-accent)]'
          : 'bg-[var(--color-line)] text-fg-faint'
      }`}
    >
      {children}
    </kbd>
  )
}

const ARROW =
  'press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors enabled:hover:bg-[var(--color-hover)] enabled:hover:text-fg disabled:opacity-40'

export function ReviewRunHeader({
  at,
  total,
  label,
  entry,
  progress,
  onExit,
  actions,
}: {
  at: number
  total: number
  label: string | null
  entry: GridReviewEntry | null
  progress: { from: number; to: number | null }
  onExit: () => void
  actions: React.ReactNode
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const aside = entry?.state.kind === 'aside' ? entry.state : null
  const reason =
    entry && aside ? gridAsideReason(tr, i18n.language, entry.contentId, aside.reason) : null
  const parts =
    entry && aside ? gridAsideReasonParts(tr, i18n.language, entry.contentId, aside.reason) : null
  // The figure beside the words only where the words do not carry it already.
  const figure =
    aside && (aside.reason.kind === 'noBetter' || aside.reason.kind === 'editor')
      ? pillFigure(aside, tr)
      : null
  return (
    <div data-run-keep className="flex shrink-0 flex-col">
      <div data-testid="review-run-header" className="flex h-12 shrink-0 items-center gap-3">
        <button
          type="button"
          data-testid="review-run-exit"
          aria-label={tr('editor.cues.reviewRun.exitLabel')}
          onClick={onExit}
          className={ARROW}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        {/* The count keeps the room of its widest figures, so the name never moves along. */}
        <span className="grid shrink-0 whitespace-nowrap text-section tabular-nums text-fg">
          <span
            data-testid="review-run-position-sizer"
            aria-hidden="true"
            className="invisible col-start-1 row-start-1"
          >
            {tr('editor.cues.gridBatch.progress', { done: 88, total: 88 })}
          </span>
          <span
            data-testid="review-run-position"
            aria-live="polite"
            className="col-start-1 row-start-1"
          >
            {tr('editor.cues.gridBatch.progress', { done: Math.min(at + 1, total), total })}
          </span>
        </span>
        <span
          data-testid="review-run-name"
          className={`w-56 shrink-0 truncate text-section text-fg-muted ${label === null ? 'invisible' : ''}`}
        >
          {label ?? ' '}
        </span>
        {/* All the room the count, the name and the actions leave: each holds one width in
        every state, so the pill's room is the same in each. A reason longer still is cut there,
        whole in the tooltip. */}
        <span
          data-testid="review-run-pill-slot"
          className={`flex min-w-0 flex-1 items-center ${reason ? '' : 'invisible'}`}
        >
          {reason && (
            <span
              data-testid="review-run-pill"
              role="img"
              aria-label={[reason, figure].filter(Boolean).join(' · ')}
              className={`${pillShape(false)} min-w-0 max-w-full leading-3`}
            >
              <Tooltip label={reason} />
              <CircleAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span data-testid="review-run-pill-words" className="truncate">
                {parts ? parts.words : reason}
              </span>
              {(parts || figure) && (
                <span data-testid="review-run-pill-figure" className="shrink-0 whitespace-pre">
                  {parts ? parts.figure : figure}
                </span>
              )}
            </span>
          )}
        </span>
        <span data-testid="review-run-actions" className="flex shrink-0">
          {actions}
        </span>
      </div>
      <div
        data-testid="review-run-progress"
        aria-hidden="true"
        className="relative h-0.5 shrink-0 overflow-hidden rounded-full bg-[var(--color-line)]"
      >
        <span
          data-testid="review-run-progress-done"
          className="absolute inset-0 origin-left bg-[var(--color-accent)]"
          style={{ transform: `scaleX(${progress.from})` }}
        />
        {progress.to !== null && (
          <span
            data-testid="review-run-progress-next"
            className="review-run-grow absolute inset-0 origin-left bg-[var(--color-accent)] opacity-60"
            style={
              {
                '--from': progress.from,
                '--to': progress.to,
                animationDuration: `${ADVANCE_MS}ms`,
              } as React.CSSProperties
            }
          />
        )}
      </div>
    </div>
  )
}

// Every slot holds its place and size in every state: the hands rest on A and D for a whole
// run, and a control that moved would take the next press somewhere else.
export function ReviewRunBar({
  canPrev,
  canNext,
  canLeave,
  accept,
  undoable,
  notBack,
  leaveFailed,
  onPrev,
  onNext,
  onLeave,
  onAccept,
  onUndo,
  bar,
}: {
  canPrev: boolean
  canNext: boolean
  canLeave: boolean
  accept: 'on' | 'off' | 'busy'
  undoable: boolean
  notBack: NotBack | undefined
  leaveFailed: string | null
  onPrev(): void
  onNext(): void
  onLeave(): void
  onAccept(): void
  onUndo(): void
  // The line and the queue of the toolbar this covers. Here and not in the heading, where at
  // 1080 px they cut the reason to its bare figure.
  bar?: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const undoKey = formatShortcut(['mod', 'z'], isMacOS())
  const leaveLabel = tr('editor.cues.reviewRun.leaveLabel', { key: 'D' })
  const leaveRaised = useRaisedWords(leaveFailed)
  const notBackSays =
    notBack === 'failed'
      ? tr('editor.cues.marks.undoFailed')
      : notBack === 'stillLeft'
        ? tr('transfer.undoFailed')
        : tr('editor.cues.gridBatch.notBack', { count: 1 })
  return (
    <div
      data-testid="review-run-bar"
      data-run-keep
      className="grid h-16 shrink-0 grid-cols-[1fr_auto_1fr] items-center"
    >
      {/* With no least width of its own, so what it says never moves the buttons beside it. */}
      <div className="flex min-w-0 pr-2">{bar}</div>
      <span className="flex items-center gap-3">
        <button
          type="button"
          data-testid="review-run-prev"
          aria-label={`${tr('commands.prev')} (←)`}
          disabled={!canPrev}
          onClick={onPrev}
          className={ARROW}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-testid="review-run-leave"
          data-failed={leaveFailed !== null || undefined}
          aria-label={leaveFailed ? `${leaveFailed} ${leaveLabel}` : leaveLabel}
          disabled={!canLeave}
          onClick={onLeave}
          className="press relative flex h-9 w-[132px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-fg-muted transition-colors enabled:hover:bg-[var(--color-hover)] enabled:hover:text-fg disabled:opacity-40"
        >
          {tr('editor.cues.reviewRun.leave')}
          {leaveFailed ? (
            <>
              <span className="flex h-4 w-[18px] shrink-0 items-center justify-center">
                <CircleAlert className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
              </span>
              <Tooltip key={String(leaveRaised)} label={leaveFailed} shown={leaveRaised} />
            </>
          ) : (
            <Key>D</Key>
          )}
        </button>
        {/* Busy takes no press but is not dimmed: dim says it cannot be used. */}
        <button
          type="button"
          data-testid="review-run-accept"
          aria-label={tr('editor.cues.reviewRun.acceptLabel', { key: 'A' })}
          aria-busy={accept === 'busy' || undefined}
          disabled={accept !== 'on'}
          onClick={onAccept}
          className={`press flex h-9 w-[132px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-on-accent)] transition-colors enabled:hover:bg-[var(--color-accent-hover)] ${accept === 'off' ? 'opacity-40' : ''}`}
        >
          {tr('editor.cues.auto.acceptOne')}
          {accept === 'busy' ? (
            <span
              data-testid="review-run-accept-busy"
              className="flex h-4 w-[18px] shrink-0 items-center justify-center"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            </span>
          ) : (
            <Key onAccent>A</Key>
          )}
        </button>
        <button
          type="button"
          data-testid="review-run-next"
          aria-label={`${tr('commands.next')} (→)`}
          disabled={!canNext}
          onClick={onNext}
          className={ARROW}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </span>
      <span className="flex justify-end">
        {/* The sketch's 124 px for Undo and its key, plus room for the warn mark beside it:
        Rückgängig with Ctrl+Z, the widest pair, fits with the mark in. */}
        <span
          className={`flex w-36 shrink-0 items-center justify-end gap-1.5 whitespace-nowrap ${undoable ? '' : 'invisible'}`}
        >
          <span
            data-testid="review-run-not-back"
            role="img"
            aria-label={notBackSays}
            className={`relative flex shrink-0 text-warn ${notBack ? '' : 'invisible'}`}
          >
            <Tooltip label={notBackSays} />
            <CircleAlert className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <button
            type="button"
            data-testid="review-run-undo"
            aria-label={`${tr('editor.cues.gridBatch.undo')} (${undoKey})`}
            tabIndex={undoable ? undefined : -1}
            onClick={onUndo}
            className="press text-xs font-semibold text-[var(--color-accent)] transition-colors hover:text-[var(--color-accent-hover)]"
          >
            {tr('editor.cues.gridBatch.undo')}
          </button>
          <Key>{undoKey}</Key>
        </span>
      </span>
    </div>
  )
}

export function ReviewRunEnd({
  summary,
  onExit,
}: {
  summary: ReturnType<typeof runSummary>
  onExit: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const told = [
    summary.reviewed > 0 && tr('editor.cues.reviewRun.reviewed', { count: summary.reviewed }),
    summary.accepted > 0 && tr('editor.cues.reviewRun.squared', { count: summary.accepted }),
    summary.left > 0 && tr('editor.cues.reviewRun.untouched', { count: summary.left }),
  ].filter((s): s is string => s !== false)
  const skipped =
    summary.notReviewed > 0
      ? tr('editor.cues.reviewRun.notReviewed', { count: summary.notReviewed })
      : null
  // Sized as the wave it stands in for, so the bar under it does not move.
  return (
    <div
      data-testid="review-run-end"
      data-run-keep
      style={{ maxHeight: STAGE_MAX_HEIGHT }}
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3"
    >
      <Check
        data-testid="review-run-end-tick"
        className={`h-5 w-5 text-good ${summary.reviewed > 0 ? '' : 'invisible'}`}
        aria-hidden="true"
      />
      <p data-testid="review-run-end-summary" className="text-base tabular-nums text-fg">
        {told.join(' · ')}
        {skipped && (
          <span className="text-fg-faint">
            {told.length > 0 ? ' · ' : ''}
            {skipped}
          </span>
        )}
      </p>
      <button
        type="button"
        data-testid="review-run-end-exit"
        aria-label={tr('editor.cues.reviewRun.exitLabel')}
        onClick={onExit}
        className="press flex items-center gap-1.5 text-xs font-semibold text-[var(--color-accent)] transition-colors hover:text-[var(--color-accent-hover)]"
      >
        {tr('editor.cues.reviewRun.exit')}
        <Key>Esc</Key>
      </button>
    </div>
  )
}

// The line fills as far as the tracks decided, wherever the DJ stepped, and while the run waits
// on the one just decided it grows to take it in.
export function runProgress(run: ReviewRun): { from: number; to: number | null } {
  const total = run.queue.length
  const decided = Object.keys(run.decided).length
  const done = run.advancing ? decided - 1 : decided
  return {
    from: total === 0 ? 1 : Math.min(Math.max(done, 0), total) / total,
    to: run.advancing && total > 0 ? Math.min(decided, total) / total : null,
  }
}

export function useRunAdvance(run: ReviewRun | null): void {
  const advancing = run?.advancing === true
  useEffect(() => {
    if (!advancing) return
    const timer = setTimeout(() => dispatchRun({ type: 'advance' }), ADVANCE_MS)
    return () => clearTimeout(timer)
  }, [advancing])
}
