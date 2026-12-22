import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Grid2x2Check, ListChecks, Save } from 'lucide-react'
import type React from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import { gridFingerprintOf, readGridsAgain } from '../hooks/useGridChecks'
import { useGridReviews } from '../hooks/useGridReviews'
import { trackCuesQuery } from '../hooks/useTrackCues'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import { savableOf, saveAdjustedGrids, undoAdjustedGrids } from '../lib/cueGridBatch'
import { cueProgramOf } from '../lib/cuePrograms'
import { usePendingGridAdjusts } from '../lib/cueSession'
import { gridAsideReason } from '../lib/gridAsideReason'
import {
  batchLeftAs,
  runGridAction,
  runGridBatch,
  useGridBatchBusy,
  useGridBatchRun,
  useGridNotBack,
  useGridNotListed,
  useGridSaveFailed,
} from '../lib/gridBatchRun'
import { acceptedGrid, isAdjusted, putGridBack, reviewGrid } from '../lib/gridReviewActions'
import { reviewQueueOf, startReviewRun } from '../lib/reviewRun'
import { surcoLeavesAlone } from '../lib/saveCueDrafts'
import { useAppSettings } from '../lib/settingsContext'
import { Tooltip } from './Tooltip'

const PRIMARY =
  'press inline-flex items-center gap-2 rounded-lg bg-[var(--color-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40'
const ROW = 'flex h-8 items-center gap-2.5'
const LINED = 'border-t border-[var(--color-line)] first:border-t-0'
export const ACTION =
  'press shrink-0 text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] disabled:opacity-40'

const DOT = 'h-1.5 w-1.5 shrink-0 rounded-full'

// One line of the count. The mark is a 6 px dot or a 12 px icon pulled in to the dot's
// column, so the labels of every row start on the same edge.
function Row({
  testid,
  mark,
  label,
  count,
  warn,
  expanded,
  onClick,
  children,
}: {
  testid: string
  mark: React.ReactNode
  label: string
  count: number
  warn?: boolean
  // Set on a row that unfolds its own list instead of leading somewhere else.
  expanded?: boolean
  onClick?: () => void
  children?: React.ReactNode
}): React.JSX.Element {
  const tone = warn ? 'text-warn' : 'text-fg-muted'
  // Not cut: in the 197 px panel of a 1,080 px window with the results open a label too long
  // for one line takes two, which the row's 32 px hold, so no row changes height. A third would
  // run into the next row, so the row clips there instead.
  const body = (
    <>
      {mark}
      <span
        data-testid={`${testid}-label`}
        className="line-clamp-2 min-w-0 text-balance whitespace-normal leading-tight"
      >
        {label}
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-3">
        {children}
        <span className={`tabular-nums ${warn ? '' : 'text-fg'}`}>{count}</span>
      </span>
      {onClick ? (
        <ChevronRight
          className={`h-3 w-3 shrink-0 text-fg-faint ${expanded ? 'rotate-90' : ''}`}
          aria-hidden="true"
        />
      ) : (
        <span className="w-3 shrink-0" />
      )}
    </>
  )
  return onClick ? (
    <button
      type="button"
      data-testid={testid}
      aria-expanded={expanded}
      onClick={onClick}
      className={`${ROW} ${LINED} press w-full text-left ${tone} hover:text-fg`}
    >
      {body}
    </button>
  ) : (
    <div data-testid={testid} className={`${ROW} ${LINED} ${tone}`}>
      {body}
    </div>
  )
}

export function GridBatchBlock({
  targets,
  checkOf,
  onShowInList,
  onShowReview,
  reviewComing = false,
  onOpen,
  inReview,
}: {
  targets: AutoMarkTarget[]
  checkOf: (contentId: string) => GridCheck | null | undefined
  onShowInList: () => void
  onShowReview?: () => void
  // To review is still being read: its link is on its way, and there is no list of the block's
  // own to unfold meanwhile.
  reviewComing?: boolean
  onOpen?: (contentId: string) => void
  inReview: boolean
}): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  const [asidesOpen, setAsidesOpen] = useState(false)
  const [checked, setChecked] = useState<number | null>(null)
  const saveWordRef = useRef<HTMLSpanElement>(null)
  const queryClient = useQueryClient()
  const settings = useAppSettings()
  const ids = targets.map((t) => t.contentId)
  // Told by the drafts and not by the batch's own result: an adjusted track saved from the
  // editor or with Save all is no longer waiting.
  const pending = new Set(usePendingGridAdjusts(ids))
  const run = useGridBatchRun()
  const saveFailed = useGridSaveFailed()
  const notListed = useGridNotListed()
  const reviews = useGridReviews(settings)
  const busy = useGridBatchBusy()
  const notBack = useGridNotBack()
  if (targets.every((t) => cueProgramOf(t.contentId).fixedGrid !== null)) return null
  const checks = targets.map((t) => checkOf(t.contentId))
  const done = checks.filter((c) => c !== undefined).length
  const measuring = done < targets.length
  const entryOf = new Map(reviews.entries.map((e) => [e.contentId, e]))
  // One count, each track in one row: the rows add up to the selection, so the DJ never
  // reconciles what the grids are with what a past run did. What Surco saved or set aside
  // is told by its entry in To review, so it reads the same after a restart.
  const rowOf = ({ contentId }: AutoMarkTarget, check: GridCheck | null | undefined) => {
    // The run walks only tracks off the beats, and says what it did to each once it is over.
    if (run?.ids.has(contentId)) return 'off'
    const entry = entryOf.get(contentId)
    if (entry) return isAdjusted(entry) ? 'adjusted' : 'aside'
    if (pending.has(contentId)) return 'pending'
    // An analysis a few frames off its file, not yet relocated nor reviewed: its grid can read on
    // the beats and still be off the cues. The run sets it aside, so To review lists it with its
    // Revisada; left 'on', nothing would ever tell the DJ why Surco does not touch it.
    if (surcoLeavesAlone(queryClient, contentId)) return 'off'
    const fingerprint = gridFingerprintOf(contentId)
    // Heard again by the batch, which left it as it was: its word over the list's quick reading.
    const left = batchLeftAs(contentId, fingerprint)
    if (left) return left === 'fine' ? 'on' : 'unmeasured'
    if (check === null) return 'unmeasured'
    // A grid the DJ reviewed and took as it is asks for nothing, however it measures, while its
    // analysis is of this audio: a file replaced in place keeps the fingerprint.
    if (
      check?.kind !== 'otherAudio' &&
      fingerprint !== undefined &&
      acceptedGrid(reviews, contentId, fingerprint)
    )
      return 'on'
    return check && needsGridFix(check, settings.cueGridTolerance) ? 'off' : 'on'
  }
  const rows = targets.map((t, i) => rowOf(t, checks[i]))
  const inRow = (row: ReturnType<typeof rowOf>) => rows.filter((r) => r === row).length
  // What the button announces and what the run walks: one list, so the two cannot drift.
  const offTargets = targets.filter((_, i) => rows[i] === 'off')
  const count = offTargets.length
  const listed = inRow('adjusted') + inRow('aside')
  // With To review hidden in Settings there is no list to send the DJ to, so the row names
  // the tracks itself: a count alone leaves them not knowing which ones Surco left.
  const ownList = !onShowReview && !reviewComing && !inReview
  // The line keeps its place while To review is read, so its arrival pushes nothing down.
  const reviewLine = (onShowReview !== undefined || reviewComing) && listed > 0
  const asides = targets.flatMap((t, i) => {
    const entry = entryOf.get(t.contentId)
    return rows[i] === 'aside' && entry ? [entry] : []
  })
  // In To review the grids Surco saved go back with the same word as on one track, so the
  // undo is left for what has no entry there to act on.
  const undoable = pending.size > 0 || (inRow('adjusted') > 0 && !inReview)
  const selected = targets.flatMap((t) => entryOf.get(t.contentId) ?? [])
  // Only a new analysis in the program mends a track analysed on another audio: taken as it is,
  // it would leave To review still wrong. The sweep may tell it apart before its entry says so.
  const reviewable = selected.filter(
    (e) =>
      !(e.state.kind === 'aside' && e.state.reason.kind === 'otherAudio') &&
      checkOf(e.contentId)?.kind !== 'otherAudio',
  )
  const adjust = () => void runGridBatch(queryClient, offTargets, settings)
  const checkAgain = async () => {
    setChecked(0)
    try {
      await readGridsAgain(queryClient, ids, setChecked)
    } catch (error) {
      window.api.logError(String(error))
    } finally {
      setChecked(null)
    }
  }
  const save = () =>
    runGridAction(async () => {
      const done = await saveAdjustedGrids(queryClient, targets, settings, 'pending')
      return { failed: done.saved === false, notListed: done.notListed }
    })
  const undo = () =>
    runGridAction(async () => {
      const put = await undoAdjustedGrids(queryClient, ids, settings)
      return { failed: put.failed, skipped: put.skipped.length }
    })
  const back = () =>
    runGridAction(async () => {
      const put = await putGridBack(
        queryClient,
        settings,
        await savableOf(selected.map((e) => e.contentId)),
        selected,
      )
      return { failed: put.failed, skipped: put.skipped.length }
    })
  const review = () =>
    runGridAction(async () => {
      for (const entry of reviewable) {
        const fingerprint =
          gridFingerprintOf(entry.contentId) ??
          (await queryClient.fetchQuery(trackCuesQuery(entry.contentId)).catch(() => null))
            ?.gridFingerprint
        // Taking a grid as it is needs to know which grid: unread, the track stays to review.
        if (fingerprint === undefined && !isAdjusted(entry)) continue
        await reviewGrid(queryClient, entry, fingerprint ?? '')
      }
      return { failed: false }
    })
  return (
    <div
      data-testid="grid-batch"
      className="@container mt-5 border-t border-[var(--color-line)] pt-4"
    >
      <div className="flex items-baseline justify-between gap-3 pr-5.5">
        <p className="text-sm font-medium text-fg-muted">{tr('editor.cues.gridBatch.title')}</p>
        {/* The word and the count share one cell, so the heading never shifts between them. */}
        <span className="grid justify-items-end text-xs">
          <span aria-hidden="true" className="invisible col-start-1 row-start-1">
            {tr('editor.cues.gridBatch.checkAgain')}
          </span>
          {checked === null ? (
            <button
              type="button"
              data-testid="grid-batch-check-again"
              disabled={measuring || busy}
              onClick={() => void checkAgain()}
              className={`${ACTION} col-start-1 row-start-1`}
            >
              {tr('editor.cues.gridBatch.checkAgain')}
            </button>
          ) : (
            <span
              data-testid="grid-batch-checking"
              className="col-start-1 row-start-1 text-fg-dim tabular-nums"
            >
              {tr('editor.cues.gridBatch.progress', {
                done: Math.min(checked + 1, ids.length),
                total: ids.length,
              })}
            </span>
          )}
        </span>
      </div>
      {measuring ? (
        <p data-testid="grid-batch-measuring" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.gridBatch.measuring', { done, total: targets.length })}
        </p>
      ) : (
        <div className="mt-1 text-xs">
          {inRow('adjusted') > 0 && (
            <Row
              testid="grid-batch-adjusted"
              mark={<Check className="-mx-0.75 h-3 w-3 shrink-0 text-good" aria-hidden="true" />}
              label={tr('editor.cues.gridBatch.adjustedRow')}
              count={inRow('adjusted')}
              onClick={onShowReview}
            />
          )}
          {inRow('aside') > 0 && (
            <Row
              testid="grid-batch-aside"
              mark={<span className={`${DOT} bg-warn`} aria-hidden="true" />}
              label={tr('editor.cues.gridBatch.asideRow')}
              count={inRow('aside')}
              warn
              expanded={ownList ? asidesOpen : undefined}
              onClick={ownList ? () => setAsidesOpen(!asidesOpen) : onShowReview}
            />
          )}
          {ownList && asidesOpen && (
            <ul data-testid="grid-batch-aside-list">
              {asides.map((entry) => (
                <li
                  key={entry.contentId}
                  data-testid="grid-batch-aside-item"
                  className={`${LINED} flex items-baseline gap-3 py-1.5 pr-5.5 pl-4`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-fg">{entry.label}</span>
                    <span className="block truncate text-fg-dim">
                      {entry.state.kind === 'aside' &&
                        gridAsideReason(tr, i18n.language, entry.contentId, entry.state.reason)}
                    </span>
                  </span>
                  {onOpen && (
                    <button
                      type="button"
                      data-testid="grid-batch-aside-open"
                      onClick={() => onOpen(entry.contentId)}
                      className={ACTION}
                    >
                      {tr('editor.cues.gridBatch.seeThem', { count: 1 })}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {inRow('pending') > 0 && (
            <Row
              testid="grid-batch-pending"
              mark={<span className={`${DOT} bg-[var(--color-accent)]`} aria-hidden="true" />}
              label={tr('editor.cues.gridBatch.pendingRow')}
              count={inRow('pending')}
            >
              {/* Under 19rem its word took what the label needed (58 px left in German): the
                  icon stays, named by the word. */}
              <button
                type="button"
                data-testid="grid-batch-save"
                aria-label={tr('editor.cues.saveShort')}
                disabled={busy}
                onClick={() => void save()}
                className={`${ACTION} relative flex items-center`}
              >
                <Tooltip
                  label={tr('editor.cues.saveShort')}
                  showIf={() => saveWordRef.current?.offsetWidth === 0}
                />
                <Save
                  data-testid="grid-batch-save-icon"
                  className="h-3.5 w-3.5 @[19rem]:hidden"
                  aria-hidden="true"
                />
                <span
                  ref={saveWordRef}
                  data-testid="grid-batch-save-word"
                  className="hidden @[19rem]:inline"
                >
                  {tr('editor.cues.saveShort')}
                </span>
              </button>
            </Row>
          )}
          {count > 0 && (
            <Row
              testid="grid-batch-show"
              mark={<span className={`${DOT} bg-warn`} aria-hidden="true" />}
              label={tr('editor.cues.gridBatch.off')}
              count={count}
              warn
              onClick={onShowInList}
            />
          )}
          {inRow('on') > 0 && (
            <Row
              testid="grid-batch-on"
              mark={<span className={`${DOT} bg-good`} aria-hidden="true" />}
              // Beside what a batch did, the rest are the ones it found nothing to do to.
              label={tr(listed > 0 ? 'editor.cues.gridBatch.wereOn' : 'editor.cues.gridBatch.on')}
              count={inRow('on')}
            />
          )}
          {inRow('unmeasured') > 0 && (
            <Row
              testid="grid-batch-unmeasurable"
              mark={
                <span
                  className={`${DOT} border border-[var(--color-fg-faint)]`}
                  aria-hidden="true"
                />
              }
              label={tr('editor.cues.gridBatch.unmeasured')}
              count={inRow('unmeasured')}
            />
          )}
        </div>
      )}
      {(measuring || count > 0) && (
        <div className="mt-3">
          <button
            type="button"
            data-testid="grid-batch-adjust"
            disabled={measuring || busy || checked !== null}
            onClick={adjust}
            className={PRIMARY}
          >
            <Grid2x2Check className="h-3.5 w-3.5" aria-hidden="true" />
            {tr('editor.cues.gridBatch.adjust', { count })}
          </button>
        </div>
      )}
      {/* Several tracks of To review are answered with the words one of them is. */}
      {inReview && selected.length > 0 && (
        <div className="mt-3 flex items-center gap-4">
          {selected.some(isAdjusted) && (
            <button
              type="button"
              data-testid="grid-batch-back"
              disabled={busy}
              onClick={() => void back()}
              className={ACTION}
            >
              {tr('editor.cues.gridReview.back')}
            </button>
          )}
          {reviewable.length > 0 && (
            <button
              type="button"
              data-testid="grid-batch-done"
              disabled={busy}
              onClick={() => void review()}
              className={ACTION}
            >
              {tr('editor.cues.gridBatch.done', { count: reviewable.length })}
            </button>
          )}
        </div>
      )}
      {/* A playlist read off a NAS takes minutes a hundred tracks: the button alone, greyed, read
          as a press that did nothing. */}
      {run && (
        <div data-testid="grid-batch-progress" className="mt-3 text-xs text-fg-dim">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={run.total}
            aria-valuenow={run.index}
            className="h-0.5 overflow-hidden rounded-full bg-[var(--color-line)]"
          >
            <div
              className="h-full origin-left bg-[var(--color-accent)] transition-transform duration-240 ease-standard motion-reduce:transition-none"
              style={{ transform: `scaleX(${run.index / run.total})` }}
            />
          </div>
          <p className="mt-1.5 flex gap-1.5">
            <span className="shrink-0 tabular-nums">
              {tr('editor.cues.gridBatch.progress', { done: run.index + 1, total: run.total })}
            </span>
            <span data-testid="grid-batch-progress-track" className="min-w-0 truncate text-fg">
              {run.label}
            </span>
          </p>
        </div>
      )}
      {saveFailed && (
        <p data-testid="grid-batch-save-failed" className="mt-3 text-xs text-warn">
          {tr('editor.cues.saveFailed')}
        </p>
      )}
      {notListed > 0 && (
        <p data-testid="grid-batch-not-listed" className="mt-3 text-xs text-warn">
          {tr('editor.cues.gridBatch.notListed', { count: notListed })}
        </p>
      )}
      {notBack > 0 && (
        <p data-testid="grid-batch-not-back" className="mt-3 text-xs text-warn">
          {tr('editor.cues.gridBatch.notBack', { count: notBack })}
        </p>
      )}
      {/* Under 19rem (the 197 px panel) no language has room for the words and the links on one
          line, and the undo comes and goes: the words take a line and the links the next, undo
          or not, so the block keeps its height as the batch goes on. */}
      {(reviewLine || undoable) && (
        <div className="relative mt-3 flex items-center gap-3 text-xs @max-[19rem]:min-h-[34px]">
          {reviewLine && (
            <button
              type="button"
              data-testid="grid-batch-in-review"
              disabled={!onShowReview}
              aria-hidden={onShowReview ? undefined : true}
              onClick={
                inRow('aside') > 0
                  ? () => startReviewRun(reviewQueueOf(reviews.entries, ids))
                  : onShowReview
              }
              className={`press flex min-w-0 items-center gap-3 text-fg-dim @max-[19rem]:flex-col @max-[19rem]:items-start @max-[19rem]:gap-0.5 ${onShowReview ? '' : 'invisible'}`}
            >
              <span
                data-testid="grid-batch-in-review-label"
                className="min-w-0 text-balance whitespace-normal text-left leading-tight"
              >
                {tr('editor.cues.gridBatch.inReview', { count: listed })}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[var(--color-accent)]">
                {inRow('aside') > 0 ? (
                  <>
                    <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                    {tr('editor.cues.reviewRun.start')}
                  </>
                ) : (
                  tr('editor.cues.gridBatch.seeThem', { count: listed })
                )}
              </span>
            </button>
          )}
          {undoable && (
            <button
              type="button"
              data-testid="grid-batch-undo"
              disabled={busy}
              onClick={() => void undo()}
              className={`${ACTION} ml-auto @max-[19rem]:absolute @max-[19rem]:right-0 @max-[19rem]:bottom-0`}
            >
              {tr('editor.cues.gridBatch.undo')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
