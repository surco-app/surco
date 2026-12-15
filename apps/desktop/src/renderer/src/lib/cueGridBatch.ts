import type { QueryClient } from '@tanstack/react-query'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import { startDraft } from '../../../shared/cueDraft'
import { programOf } from '../../../shared/djProgram'
import { editableGridOf, gridBeats } from '../../../shared/gridEdit'
import { gridFitQuery, queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { appliedGrid } from './appliedGrid'
import { askTraktorCanSave } from './askTraktorCanSave'
import type { AutoMarkSettings, AutoMarkTarget } from './cueAutoMark'
import { cueProgramOf } from './cuePrograms'
import {
  cueDraftKey,
  type GridAdjust,
  gridAdjusts,
  keepDraft,
  keepGridAdjust,
  keptDrafts,
  keptOnSurcoGrid,
  savedGridAdjusts,
  undoGridAdjusts,
} from './cueSession'
import type { TwinSettings } from './cueTwins'
import { adjustGrid } from './gridAdjust'
import { auditCheckOf } from './gridAuditCheck'
import { gridGate } from './gridGate'
import { type PutBack, putGridsBack } from './putGridsBack'
import { saveCueDrafts } from './saveCueDrafts'

export type GridBatchSettings = AutoMarkSettings & { cueGridTolerance: number }

async function adjustOne(
  client: QueryClient,
  target: AutoMarkTarget,
  settings: GridBatchSettings,
): Promise<GridAdjust> {
  const { contentId } = target
  const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
  if (!read?.analysed || cueProgramOf(contentId).fixedGrid) return { kind: 'unmeasured' }
  const queued = await client.fetchQuery(queuedCuesQuery(contentId))
  const programGrid = editableGridOf(read.grid)
  const applied = appliedGrid(contentId, read, queued, programGrid)
  const fresh = queued !== null && applied.fresh
  const baseline = fresh
    ? queued.wanted
    : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const before = applied.kept ?? null
  const draft =
    before ??
    startDraft(
      baseline,
      settings.activeCueFlow,
      read.cues.filter((c) => c.loop).map((c) => c.id),
      applied.grid,
      applied.gridFingerprint,
      programGrid,
    )
  const key = gridGate({
    contentId,
    read,
    grid: draft.grid,
    onSurcoGrid: keptOnSurcoGrid(contentId),
  })
  if (key !== null) return { kind: 'review', reason: { kind: 'gate', key } }
  if (draft.grid === null) return { kind: 'unmeasured' }
  const gridded = { ...draft, grid: draft.grid }
  const grid = applied.changed ? gridBeats(gridded.grid, read.durationMs) : read.grid
  const placed = withCutFirstBeat(grid)
  const result = await adjustGrid({
    draft: gridded,
    beats: grid.map((b) => b.ms),
    ctx: {
      beats: placed.map((b) => b.ms),
      snapTo: quantizePoints(placed, settings.cueQuantize),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      flows: settings.cueFlows,
      lettersByTime: settings.cueLettersByTime,
      slots: cueProgramOf(contentId).slots,
    },
    fitOf: () => client.fetchQuery(gridFitQuery(contentId)).catch(() => null),
    kicks: read.grid.map((b) => b.ms),
    durationMs: read.durationMs,
    toleranceMs: settings.cueGridTolerance,
    zones: programOf(contentId) === 'rekordbox',
    checkOf: (beats) =>
      auditCheckOf(
        contentId,
        beats,
        'high',
        read.grid.map((b) => b.ms),
      ),
  })
  if (result.kind !== 'adjusted') return result
  keepDraft(
    contentId,
    cueDraftKey(contentId, read.fingerprint, queued),
    result.draft,
    { path: target.path, label: target.label, fingerprint: read.fingerprint },
    fresh ? queued : null,
  )
  return {
    kind: 'adjusted',
    before,
    after: result.draft,
    was: {
      contentId,
      path: target.path,
      label: target.label,
      flowId: draft.flowId,
      grid: gridded.grid,
      cues: draft.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
      left: {
        grid: result.draft.grid ?? gridded.grid,
        cues: result.draft.cues.map(({ ms, kind }) => ({ ms, kind })),
      },
    },
  }
}

export async function adjustGrids(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: GridBatchSettings,
  onTrack?: (index: number, target: AutoMarkTarget) => void,
): Promise<void> {
  for (const [i, target] of targets.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 0))
    onTrack?.(i, target)
    // Already adjusted and saved by an earlier run: measured again it would read as fine, and
    // the way back to the grid it had would be lost.
    const adjust = gridAdjusts().get(target.contentId)
    if (adjust?.kind === 'adjusted' && adjust.saved) continue
    keepGridAdjust(target.contentId, await adjustOne(client, target, settings))
  }
}

const savableOf = async (contentIds: string[]) => {
  const gated = contentIds.some((id) => cueProgramOf(id).collectionGate !== null)
  const canSave = !gated || (await askTraktorCanSave())
  return (contentId: string) => canSave || cueProgramOf(contentId).collectionGate === null
}

// Adjusting below and saving with a button of another section read as two unrelated things.
// The batch saves what it adjusted, in one write. A track that already had changes waiting,
// unsaved or in the program's queue, is left as it was, pending: those are the DJ's to save,
// and the queue would make one save of theirs and this one. Null with nothing to save.
export async function saveAdjustedGrids(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: TwinSettings,
): Promise<boolean | null> {
  const mine = targets.flatMap(({ contentId }) => {
    const adjust = gridAdjusts().get(contentId)
    const kept = keptDrafts().find((d) => d.contentId === contentId)
    return adjust?.kind === 'adjusted' &&
      adjust.before === null &&
      !adjust.saved &&
      kept?.draft === adjust.after &&
      !kept.onQueue
      ? [{ contentId, adjust }]
      : []
  })
  if (mine.length === 0) return null
  const ids = new Set(mine.map((m) => m.contentId))
  const savable = await savableOf([...ids])
  // The DJ decided nothing about these tracks' cues, so their suggestions must still come.
  const done = await saveCueDrafts(client, settings, (id) => ids.has(id) && savable(id), savable, {
    answered: false,
  })
  if (!done?.ok) return false
  const written = new Set(done.mine.map((r) => r.contentId))
  for (const { contentId, adjust } of mine)
    if (written.has(contentId)) keepGridAdjust(contentId, { ...adjust, saved: true })
  await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  await Promise.all(
    [...written].map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
  return true
}

// Takes back what the batch did: the grids it saved are put back and saved again, and the
// ones still pending go back to the draft they had. A saved one that did not go back keeps
// its adjustment, so it is still there to undo.
export async function undoAdjustedGrids(
  client: QueryClient,
  contentIds: string[],
  settings: TwinSettings,
): Promise<PutBack> {
  const saved = savedGridAdjusts(contentIds)
  const ids = saved.map((s) => s.contentId)
  const put: PutBack =
    saved.length === 0
      ? { back: [], skipped: [], failed: false }
      : await putGridsBack(client, settings, await savableOf(ids), saved)
  undoGridAdjusts(contentIds.filter((id) => !ids.includes(id) || put.back.includes(id)))
  return put
}
