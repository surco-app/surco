import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, Grid2x2Check } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { programOf } from '../../../shared/djProgram'
import { type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import { adjustGrids, saveAdjustedGrids, undoAdjustedGrids } from '../lib/cueGridBatch'
import { cueProgramOf } from '../lib/cuePrograms'
import {
  type GridAdjust,
  useGridAdjusts,
  useGridAdjustsUndoable,
  usePendingGridAdjusts,
} from '../lib/cueSession'
import { formatUpTo } from '../lib/numberFormat'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { useAppSettings } from '../lib/settingsContext'

const PRIMARY =
  'press inline-flex items-center gap-2 rounded-lg bg-[var(--color-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40'
const ROW = 'flex h-8 items-center gap-2.5'
const LINED = 'border-t border-[var(--color-line)] first:border-t-0'
const ACTION =
  'press shrink-0 text-xs text-[var(--color-accent)] hover:text-[var(--color-accent-hover)] disabled:opacity-40'

export function GridBatchBlock({
  targets,
  checkOf,
  onShowInList,
  onOpen,
}: {
  targets: AutoMarkTarget[]
  checkOf: (contentId: string) => GridCheck | null | undefined
  onShowInList: () => void
  onOpen: (contentId: string) => void
}): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const settings = useAppSettings()
  const adjusts = useGridAdjusts()
  const ids = targets.map((t) => t.contentId)
  const undoable = useGridAdjustsUndoable(ids)
  // Counted from the drafts and not from the batch's own result: an adjusted track saved from
  // the editor or with Save all is no longer waiting.
  const pending = usePendingGridAdjusts(ids)
  const [busy, setBusy] = useState(false)
  const [at, setAt] = useState<{ index: number; label: string } | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [notBack, setNotBack] = useState(0)
  if (targets.every((t) => cueProgramOf(t.contentId).fixedGrid !== null)) return null
  const adjustOf = (contentId: string) => adjusts.get(contentId)
  const checks = targets.map((t) => checkOf(t.contentId))
  const done = checks.filter((c) => c !== undefined).length
  const measuring = done < targets.length
  // One count, each track in one row: the rows add up to the selection, so the DJ never
  // reconciles what the grids are with what a past run did.
  const rowOf = (target: AutoMarkTarget, check: GridCheck | null | undefined) => {
    if (adjustOf(target.contentId)?.kind === 'review') return 'review'
    if (check === null) return 'unmeasured'
    return check && needsGridFix(check, settings.cueGridTolerance) ? 'off' : 'on'
  }
  const rows = targets.map((t, i) => rowOf(t, checks[i]))
  const inRow = (row: ReturnType<typeof rowOf>) => rows.filter((r) => r === row).length
  const count = inRow('off')
  const adjusted = targets.flatMap((t) => {
    const adjust = adjustOf(t.contentId)
    return adjust?.kind === 'adjusted' ? [adjust] : []
  })
  const saved = adjusted.filter((a) => a.saved).length
  const bpm = (value: number) => formatUpTo(value, 1, i18n.language)
  const reasonOf = (contentId: string, adjust: GridAdjust & { kind: 'review' }) => {
    const { reason } = adjust
    if (reason.kind === 'tempo')
      return tr('editor.cues.gridBatch.tempo', {
        heard: bpm(reason.heardBpm),
        program: LIBRARY_NAME[programOf(contentId)],
        bpm: bpm(reason.programBpm),
      })
    if (reason.kind === 'cueJump')
      return tr('editor.cues.gridBatch.cueJump', { ms: Math.round(Math.abs(reason.ms)) })
    if (reason.kind === 'noBetter') return tr('editor.cues.gridBatch.noBetter')
    return tr(reason.key)
  }
  const review = targets.flatMap((target) => {
    const adjust = adjustOf(target.contentId)
    return adjust?.kind === 'review' ? [{ target, reason: reasonOf(target.contentId, adjust) }] : []
  })
  const adjust = async () => {
    setBusy(true)
    setNotBack(0)
    try {
      await adjustGrids(queryClient, targets, settings, (index, target) =>
        setAt({ index, label: target.label }),
      )
      setAt(null)
      setSaveFailed((await saveAdjustedGrids(queryClient, targets, settings)) === false)
    } finally {
      setBusy(false)
      setAt(null)
    }
  }
  const undo = async () => {
    setBusy(true)
    try {
      const put = await undoAdjustedGrids(queryClient, ids, settings)
      setSaveFailed(put.failed)
      setNotBack(put.skipped.length)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-testid="grid-batch" className="mt-5 border-t border-[var(--color-line)] pt-4">
      <p className="text-sm font-medium text-fg-muted">{tr('editor.cues.gridBatch.title')}</p>
      {measuring ? (
        <p data-testid="grid-batch-measuring" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.gridBatch.measuring', { done, total: targets.length })}
        </p>
      ) : (
        <div className="mt-1 text-xs">
          {count > 0 && (
            <button
              type="button"
              data-testid="grid-batch-show"
              onClick={onShowInList}
              className={`${ROW} press w-full text-left text-warn hover:text-fg`}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
              {tr('editor.cues.gridBatch.off')}
              <span className="ml-auto tabular-nums">{count}</span>
              <ChevronRight className="h-3 w-3 text-fg-faint" aria-hidden="true" />
            </button>
          )}
          {review.length > 0 && (
            <div data-testid="grid-batch-review" className={LINED}>
              <p className={`${ROW} text-warn`}>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
                {tr('editor.cues.gridBatch.review')}
                <span className="ml-auto tabular-nums">{review.length}</span>
                <span className="w-3" />
              </p>
              <ul className="pl-3.5">
                {review.map(({ target, reason }) => (
                  <li
                    key={target.contentId}
                    data-testid={`grid-batch-review-${target.contentId}`}
                    className="flex items-center gap-3 border-t border-[var(--color-line)] py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-fg">{target.label}</p>
                      <p className="truncate text-fg-dim">{reason}</p>
                    </div>
                    <button
                      type="button"
                      data-testid={`grid-batch-open-${target.contentId}`}
                      onClick={() => onOpen(target.contentId)}
                      className={ACTION}
                    >
                      {tr('editor.cues.gridBatch.open')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {inRow('on') > 0 && (
            <p data-testid="grid-batch-on" className={`${ROW} ${LINED} text-fg-muted`}>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-good" aria-hidden="true" />
              {tr('editor.cues.gridBatch.on')}
              <span className="ml-auto text-fg tabular-nums">{inRow('on')}</span>
              <span className="w-3" />
            </p>
          )}
          {inRow('unmeasured') > 0 && (
            <p data-testid="grid-batch-unmeasurable" className={`${ROW} ${LINED} text-fg-muted`}>
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full border border-[var(--color-fg-faint)]"
                aria-hidden="true"
              />
              {tr('editor.cues.gridBatch.unmeasured')}
              <span className="ml-auto text-fg tabular-nums">{inRow('unmeasured')}</span>
              <span className="w-3" />
            </p>
          )}
        </div>
      )}
      {(measuring || count > 0) && (
        <div className="mt-3">
          <button
            type="button"
            data-testid="grid-batch-adjust"
            disabled={measuring || busy}
            onClick={() => void adjust()}
            className={PRIMARY}
          >
            <Grid2x2Check className="h-3.5 w-3.5" aria-hidden="true" />
            {tr('editor.cues.gridBatch.adjust', { count })}
          </button>
        </div>
      )}
      {/* A playlist read off a NAS takes minutes a hundred tracks: the button alone, greyed, read
          as a press that did nothing. */}
      {at && (
        <div data-testid="grid-batch-progress" className="mt-3 text-xs text-fg-dim">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={targets.length}
            aria-valuenow={at.index}
            className="h-0.5 overflow-hidden rounded-full bg-[var(--color-line)]"
          >
            <div
              className="h-full origin-left bg-[var(--color-accent)] transition-transform duration-240 ease-standard motion-reduce:transition-none"
              style={{ transform: `scaleX(${at.index / targets.length})` }}
            />
          </div>
          <p className="mt-1.5 flex gap-1.5">
            <span className="shrink-0 tabular-nums">
              {tr('editor.cues.gridBatch.progress', { done: at.index + 1, total: targets.length })}
            </span>
            <span data-testid="grid-batch-progress-track" className="min-w-0 truncate text-fg">
              {at.label}
            </span>
          </p>
        </div>
      )}
      {saveFailed && (
        <p data-testid="grid-batch-save-failed" className="mt-3 text-xs text-warn">
          {tr('editor.cues.saveFailed')}
        </p>
      )}
      {notBack > 0 && (
        <p data-testid="grid-batch-not-back" className="mt-3 text-xs text-warn">
          {tr('editor.cues.gridBatch.notBack', { count: notBack })}
        </p>
      )}
      {(adjusted.length > 0 || undoable) && (
        <p data-testid="grid-batch-result" className="mt-3 flex items-center gap-3 text-xs">
          {saved > 0 && (
            <span className="flex items-center gap-1.5 text-fg-dim">
              <Check className="h-3 w-3 text-good" aria-hidden="true" />
              {tr('editor.cues.gridBatch.savedLine', { count: saved })}
            </span>
          )}
          {pending > 0 && (
            <span data-testid="grid-batch-pending" className="text-fg-dim">
              {tr('editor.cues.gridBatch.pendingLine', { count: pending })}
            </span>
          )}
          {undoable && (
            <button
              type="button"
              data-testid="grid-batch-undo"
              disabled={busy}
              onClick={() => void undo()}
              className={ACTION}
            >
              {tr('editor.cues.gridBatch.undo')}
            </button>
          )}
        </p>
      )}
    </div>
  )
}
