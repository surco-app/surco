import { useQueryClient } from '@tanstack/react-query'
import { Grid2x2Check } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { programOf } from '../../../shared/djProgram'
import { type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import { adjustGrids, saveAdjustedGrids, undoAdjustedGrids } from '../lib/cueGridBatch'
import { cueProgramOf } from '../lib/cuePrograms'
import { type GridAdjust, useGridAdjusts, useGridAdjustsUndoable } from '../lib/cueSession'
import { formatUpTo } from '../lib/numberFormat'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { useAppSettings } from '../lib/settingsContext'

const PRIMARY =
  'press inline-flex items-center gap-2 rounded-lg bg-[var(--color-accent)] px-3 py-1.5 text-xs font-semibold text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40'
const LINK = 'press text-xs text-fg-dim hover:text-fg'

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
  const undoable = useGridAdjustsUndoable(targets.map((t) => t.contentId))
  const [busy, setBusy] = useState(false)
  const [at, setAt] = useState<{ index: number; label: string } | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  if (targets.every((t) => cueProgramOf(t.contentId).fixedGrid !== null)) return null
  const checks = targets.map((t) => checkOf(t.contentId))
  const done = checks.filter((c) => c !== undefined).length
  const measuring = done < targets.length
  const count = checks.filter((c) => c && needsGridFix(c, settings.cueGridTolerance)).length
  const unmeasurable = checks.filter((c) => c === null).length
  const rest = targets.length - count - unmeasurable
  const summary =
    count === 0 && unmeasurable === 0
      ? tr('editor.cues.gridBatch.allFine')
      : [
          ...(count > 0
            ? [tr('editor.cues.gridBatch.needs', { count, total: targets.length })]
            : []),
          ...(rest > 0 ? [tr('editor.cues.gridBatch.alreadyFine', { count: rest })] : []),
        ].join(' ')
  const adjustOf = (contentId: string) => adjusts.get(contentId)
  const ofKind = (kind: GridAdjust['kind']) =>
    targets.filter((t) => adjustOf(t.contentId)?.kind === kind).length
  const saved = targets.filter((t) => {
    const adjust = adjustOf(t.contentId)
    return adjust?.kind === 'adjusted' && adjust.saved
  }).length
  const tally = [
    ['saved', tr('editor.cues.gridBatch.saved'), saved],
    ['adjusted', tr('editor.cues.gridBatch.adjusted'), ofKind('adjusted') - saved],
    ['fine', tr('editor.cues.gridBatch.fine'), ofKind('fine')],
    ['unmeasured', tr('editor.cues.gridBatch.unmeasured'), ofKind('unmeasured')],
    ['review', tr('editor.cues.gridBatch.review'), ofKind('review')],
  ] as const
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
      const ids = targets.map((t) => t.contentId)
      setSaveFailed(!(await undoAdjustedGrids(queryClient, ids, settings)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div data-testid="grid-batch" className="mt-5 border-t border-[var(--color-line)] pt-4">
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-medium text-fg-muted">{tr('editor.cues.gridBatch.title')}</p>
        <button type="button" data-testid="grid-batch-show" onClick={onShowInList} className={LINK}>
          {tr('editor.cues.gridBatch.show')}
        </button>
      </div>
      {measuring ? (
        <p data-testid="grid-batch-measuring" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.gridBatch.measuring', { done, total: targets.length })}
        </p>
      ) : (
        summary && (
          <p data-testid="grid-batch-summary" className="mt-2 text-xs text-fg-dim">
            {summary}
          </p>
        )
      )}
      {!measuring && unmeasurable > 0 && (
        <p data-testid="grid-batch-unmeasurable" className="mt-1 text-xs text-fg-dim">
          {tr('editor.cues.gridBatch.unmeasurable', { count: unmeasurable })}
        </p>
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
      {tally.some(([, , n]) => n > 0) && (
        <dl data-testid="grid-batch-tally" className="mt-3 grid gap-1 text-xs">
          {tally
            .filter(([, , n]) => n > 0)
            .map(([kind, label, n]) => (
              <div
                key={kind}
                className={`flex justify-between gap-4 ${kind === 'review' ? 'text-warn' : 'text-fg-dim'}`}
              >
                <dt>{label}</dt>
                <dd className={`tabular-nums ${kind === 'review' ? 'text-warn' : 'text-fg'}`}>
                  {n}
                </dd>
              </div>
            ))}
        </dl>
      )}
      {review.length > 0 && (
        <div
          data-testid="grid-batch-review"
          className="mt-3 rounded-lg border border-[var(--color-line)] text-xs"
        >
          <p className="px-3 pt-2.5 pb-1.5 text-fg-dim">
            {tr('editor.cues.gridBatch.reviewTitle')}
          </p>
          <ul>
            {review.map(({ target, reason }) => (
              <li
                key={target.contentId}
                data-testid={`grid-batch-review-${target.contentId}`}
                className="flex items-center gap-3 border-t border-[var(--color-line)] px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-fg">{target.label}</p>
                  <p className="text-fg-dim">{reason}</p>
                </div>
                <button
                  type="button"
                  data-testid={`grid-batch-open-${target.contentId}`}
                  onClick={() => onOpen(target.contentId)}
                  className="press shrink-0 rounded-lg border border-[var(--color-line-strong)] px-2.5 py-1 text-xs text-fg-muted transition-colors hover:text-fg"
                >
                  {tr('editor.cues.gridBatch.open')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {saveFailed && (
        <p data-testid="grid-batch-save-failed" className="mt-3 text-xs text-warn">
          {tr('editor.cues.saveFailed')}
        </p>
      )}
      {undoable && (
        <button
          type="button"
          data-testid="grid-batch-undo"
          disabled={busy}
          onClick={() => void undo()}
          className={`mt-3 ${LINK}`}
        >
          {tr('editor.cues.gridBatch.undo')}
        </button>
      )}
    </div>
  )
}
