import type { QueryClient } from '@tanstack/react-query'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import { startDraft } from '../../../shared/cueDraft'
import { programOf } from '../../../shared/djProgram'
import { editableGridOf, gridBeats } from '../../../shared/gridEdit'
import type { GridProposal, GridReviewEntry } from '../../../shared/gridReview'
import { analysedOtherAudio, audioUnproven } from '../../../shared/otherAudio'
import { gridFitQuery, queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { appliedGrid } from './appliedGrid'
import { askTraktorCanSave } from './askTraktorCanSave'
import type { AutoMarkSettings, AutoMarkTarget } from './cueAutoMark'
import { cueProgramOf } from './cuePrograms'
import {
  cueDraftKey,
  forgetGridAdjust,
  type GridAdjust,
  type GridBefore,
  gridAdjusts,
  keepDraft,
  keepGridAdjust,
  keptDrafts,
  keptOnSurcoGrid,
  undoGridAdjusts,
} from './cueSession'
import type { TwinSettings } from './cueTwins'
import { adjustGrid } from './gridAdjust'
import { auditCheckOf, gridAuditOf } from './gridAuditCheck'
import { type CollectionSettings, type GridReviewsHere, gridRefIn } from './gridCollection'
import { gridGate } from './gridGate'
import { acceptedGrid, gridBeforeOf, isAdjusted, storedReviews } from './gridReviewActions'
import { gridTaken, type PutBack, putGridsBack } from './putGridsBack'
import { readsOtherAudio, saveCueDrafts, surcoLeavesAlone } from './saveCueDrafts'
import { heldOnShiftedAudio } from './shiftedAudioHeld'

export type GridBatchSettings = AutoMarkSettings & CollectionSettings & { cueGridTolerance: number }

async function adjustOne(
  client: QueryClient,
  target: AutoMarkTarget,
  settings: GridBatchSettings,
): Promise<GridAdjust> {
  const { contentId } = target
  const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
  if (!read?.analysed || cueProgramOf(contentId).fixedGrid) return { kind: 'unmeasured' }
  // Ahead of the gate, which says the same, so To review gives the reason with its own pill.
  if (analysedOtherAudio(read)) return { kind: 'review', reason: { kind: 'otherAudio' } }
  if (heldOnShiftedAudio(client, contentId, read))
    return { kind: 'review', reason: { kind: 'shiftedAudio' } }
  const queued = await client.fetchQuery(queuedCuesQuery(contentId))
  const programGrid = editableGridOf(read.grid)
  const applied = appliedGrid(contentId, read, queued, programGrid)
  const fresh = queued !== null && applied.fresh
  const baseline = fresh
    ? queued.wanted
    : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const before = applied.kept ?? null
  const draft = before ?? {
    ...startDraft(
      baseline,
      settings.activeCueFlow,
      read.cues.filter((c) => c.loop).map((c) => c.id),
      applied.grid,
      applied.gridFingerprint,
      programGrid,
    ),
    ...(fresh && queued.relocated ? { relocated: queued.relocated } : {}),
  }
  const key = gridGate({
    contentId,
    read,
    grid: draft.grid,
    onSurcoGrid: keptOnSurcoGrid(contentId),
  })
  if (key !== null) return { kind: 'review', reason: { kind: 'gate', key } }
  if (draft.grid === null) return { kind: 'unmeasured' }
  // With no length from Surco's wave or the file's header (a CBR MP3 with no Info frame), the
  // audit the batch hears the grid with decodes the whole file anyway and tells it. A reading
  // kept before it carried a length tells none either: then, as Auto marcar does, the batch
  // carries on as before, since another audio cannot be shown and skipping old MP3s would be
  // worse; the tempo check and the no-worse rule still judge the fit, and the editor tells the
  // track apart once opened.
  if (audioUnproven(read)) {
    const audit = await gridAuditOf(
      contentId,
      read.grid.map((b) => b.ms),
      'high',
    ).catch(() => null)
    if (analysedOtherAudio({ analysisMs: read.analysisMs, fileMs: audit?.fileMs }))
      return { kind: 'review', reason: { kind: 'otherAudio' } }
  }
  const gridded = { ...draft, grid: draft.grid }
  const grid = applied.changed ? gridBeats(gridded.grid, read.durationMs) : read.grid
  const placed = withCutFirstBeat(grid)
  const result = await adjustGrid({
    draft: gridded,
    beats: grid.map((b) => b.ms),
    stored: applied.changed ? undefined : read.grid.map((b) => b.ms),
    ctx: {
      beats: placed.map((b) => b.ms),
      snapTo: quantizePoints(placed, settings.cueQuantize),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      soundToMs: read.soundToMs,
      flows: settings.cueFlows,
      lettersByTime: settings.cueLettersByTime,
      slots: cueProgramOf(contentId).slots,
    },
    fitOf: () => client.fetchQuery(gridFitQuery(contentId)).catch(() => null),
    kicks: read.grid.map((b) => b.ms),
    durationMs: read.durationMs,
    toleranceMs: settings.cueGridTolerance,
    zones: programOf(contentId) === 'rekordbox',
    wholeMs: programOf(contentId) === 'rekordbox',
    checkOf: (beats, kicks = read.grid.map((b) => b.ms), asWritten = false) =>
      auditCheckOf(contentId, beats, 'high', kicks, asWritten),
    propose: { bars: programGrid, on: read.gridFingerprint },
  })
  // A split the batch leaves is still told as locked first: the lock is the DJ's own word.
  const split = result.kind === 'review' && result.reason.kind === 'split'
  if (result.kind !== 'adjusted' && !split) return result
  // A lock the DJ put is their word that the grid stays. The editor's Auto is pressed on one
  // track in front of them; the batch would write over it among many others.
  // What the DJ is changing on that track in Surco is their own work, lock or no lock. The
  // reading is asked for again: Surco keeps the first one, and a lock put in rekordbox since
  // moves neither the cues nor the grid that would tell it has changed.
  const theirs = before !== null || applied.changed
  const now = theirs
    ? read
    : await client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 }).catch(() => read)
  if (!theirs && now?.gridLockedByDj) return { kind: 'review', reason: { kind: 'locked' } }
  if (result.kind !== 'adjusted') return result
  keepDraft(
    contentId,
    cueDraftKey(contentId, read.fingerprint, queued),
    result.draft,
    { path: target.path, label: target.label, fingerprint: read.fingerprint },
    fresh ? queued : null,
  )
  const left = result.draft.grid ?? gridded.grid
  return {
    kind: 'adjusted',
    before,
    after: result.draft,
    measured: {
      beforeMs: result.beforeMs,
      afterMs: result.afterMs,
      zones: (left.zones?.length ?? 0) + 1,
    },
    was: {
      contentId,
      path: target.path,
      label: target.label,
      flowId: draft.flowId,
      grid: gridded.grid,
      cues: draft.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
      left: {
        grid: left,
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
  const reviews = await storedReviews(client, settings)
  const adjusted = adjustedIn(reviews)
  const asides = new Set(reviews.entries.filter((e) => !isAdjusted(e)).map((e) => e.contentId))
  for (const [i, target] of targets.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 0))
    onTrack?.(i, target)
    const { contentId } = target
    const before = adjusted.get(contentId)
    if (before) {
      // Already adjusted and saved by an earlier run: measured again it would read as fine,
      // and the way back to the grid it had would be lost. One that cannot be read now is
      // left out of this run as it is, entry and all.
      if ((await gridTaken(client, contentId, before.left)) !== false) continue
      // Seen changed since, in the program or by the DJ: the entry no longer describes the
      // track.
      await window.api.gridReviews.remove([gridRefIn(settings, contentId)])
    }
    if (reviews.accepted.has(contentId)) {
      const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
      // A file replaced in place keeps the fingerprint the DJ accepted, on another audio, or on
      // the same one a few frames off.
      if (
        read &&
        !analysedOtherAudio(read) &&
        !heldOnShiftedAudio(client, contentId, read) &&
        acceptedGrid(reviews, contentId, read.gridFingerprint)
      ) {
        keepGridAdjust(contentId, { kind: 'fine' })
        continue
      }
    }
    const result = await adjustOne(client, target, settings)
    keepGridAdjust(contentId, result)
    // What it was set aside for is no longer so: left in To review, the entry would go on
    // asking the DJ to look by hand at a grid that needs nothing.
    if (asides.has(contentId) && (result.kind === 'fine' || result.kind === 'adjusted'))
      await window.api.gridReviews.remove([gridRefIn(settings, contentId)])
  }
}

const adjustedIn = (reviews: GridReviewsHere): Map<string, GridBefore> =>
  new Map(reviews.entries.filter(isAdjusted).map((e) => [e.contentId, gridBeforeOf(e)]))

const asideOf = (
  settings: CollectionSettings,
  target: AutoMarkTarget,
  reason: (GridAdjust & { kind: 'review' })['reason'],
  at: number,
  proposed?: GridProposal,
): GridReviewEntry => ({
  ...gridRefIn(settings, target.contentId),
  path: target.path,
  label: target.label,
  at,
  state: proposed ? { kind: 'aside', reason, proposed } : { kind: 'aside', reason },
})

// What the batch left for the DJ to look at by hand goes to To review, with the reason.
// at is the moment of the batch, one for every entry it leaves: undoing the batch takes out
// what it set aside by that moment, and nothing an earlier one did.
export async function keepGridAsides(
  targets: AutoMarkTarget[],
  settings: CollectionSettings,
  at = Date.now(),
): Promise<void> {
  const asides = targets.flatMap((target) => {
    const adjust = gridAdjusts().get(target.contentId)
    return adjust?.kind === 'review'
      ? [asideOf(settings, target, adjust.reason, at, adjust.proposed)]
      : []
  })
  if (asides.length > 0) await window.api.gridReviews.add(asides)
}

export const savableOf = async (contentIds: string[]) => {
  const gated = contentIds.some((id) => cueProgramOf(id).collectionGate !== null)
  const canSave = !gated || (await askTraktorCanSave())
  return (contentId: string) => canSave || cueProgramOf(contentId).collectionGate === null
}

export interface GridSave {
  saved: boolean | null
  notListed: number
}

// Adjusting below and saving with a button of another section read as two unrelated things.
// The batch saves what it adjusted, in one write. A track that already had changes waiting,
// unsaved or in the program's queue, is left as it was, pending: those are the DJ's to save,
// and the queue would make one save of theirs and this one. Null with nothing to save.
// rekordbox answers a save it refuses with a notice and not an error, so each written track
// is read again: one that did not take the grid is set aside, never counted as saved.
// notListed counts the grids that reached the program and whose entry the store could not
// keep: the DJ has to be told of a grid changed with no trace in To review.
// With 'pending' it is the DJ asking to save what was left waiting, so theirs go too. Those
// are their own save from then on and get no entry: its way back would write over the cues
// they had changed, or drop from the queue the save of theirs this one became part of.
export async function saveAdjustedGrids(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: TwinSettings & CollectionSettings,
  which: 'untouched' | 'pending' = 'untouched',
  at = Date.now(),
): Promise<GridSave> {
  const mine = targets.flatMap((target) => {
    const adjust = gridAdjusts().get(target.contentId)
    const kept = keptDrafts().find((d) => d.contentId === target.contentId)
    if (
      adjust?.kind !== 'adjusted' ||
      adjust.saved ||
      !adjust.was ||
      !adjust.measured ||
      kept?.draft !== adjust.after
    )
      return []
    const surcoAlone = adjust.before === null && !kept.onQueue
    return which === 'pending' || surcoAlone
      ? [{ target, adjust, was: adjust.was, measured: adjust.measured, surcoAlone }]
      : []
  })
  if (mine.length === 0) return { saved: null, notListed: 0 }
  const ids = new Set(mine.map((m) => m.target.contentId))
  const collectionOk = await savableOf([...ids])
  // A track told since as analysed on another audio keeps its grid unsaved: it sits on the
  // timeline of that audio. One a few frames off waits only when Surco saves by itself: with
  // 'pending' it is the DJ's word, taken as Save all takes it.
  const leftAlone = which === 'pending' ? readsOtherAudio : surcoLeavesAlone
  const savable = (id: string) => collectionOk(id) && !leftAlone(client, id)
  // The DJ decided nothing about the cues of a track Surco adjusted alone, so its suggestions
  // must still come. One that held changes of theirs is saved on their word, cues included.
  const theirs = new Set(mine.filter((m) => !m.surcoAlone).map((m) => m.target.contentId))
  const done = await saveCueDrafts(client, settings, (id) => ids.has(id) && savable(id), savable, {
    answered: (id) => theirs.has(id),
  })
  if (!done?.ok) return { saved: false, notListed: 0 }
  const written = new Set(done.mine.map((r) => r.contentId))
  await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  await Promise.all(
    [...written].map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
  const entries: GridReviewEntry[] = []
  for (const { target, adjust, was, measured, surcoAlone } of mine) {
    const { contentId, path, label } = target
    if (!written.has(contentId)) continue
    if (!surcoAlone) {
      forgetGridAdjust(contentId)
      continue
    }
    // One that could not be read back keeps its entry as saved: without it a grid that did
    // reach the program would have no way back, and an entry that is not true is retired when
    // the track is opened.
    if ((await gridTaken(client, contentId, was.left)) === false) {
      const reason = { kind: 'unsaved' } as const
      keepGridAdjust(contentId, { kind: 'review', reason })
      entries.push(asideOf(settings, target, reason, at))
      continue
    }
    keepGridAdjust(contentId, { ...adjust, saved: true })
    const { grid, cues, flowId, left } = was
    entries.push({
      ...gridRefIn(settings, contentId),
      path,
      label,
      at,
      state: { kind: 'adjusted', ...measured, was: { grid, cues, flowId }, left },
    })
  }
  const listed = entries.length === 0 || (await window.api.gridReviews.add(entries))
  return { saved: true, notListed: listed ? 0 : entries.filter(isAdjusted).length }
}

// Takes back what the batch did: the grids it saved are put back and saved again, and the
// ones still pending go back to the draft they had. A saved one that did not go back keeps
// its entry and its adjustment, so it is still there to undo. The saved ones come from their
// entries in To review and not from the session, so a batch can be undone after a restart.
export async function undoAdjustedGrids(
  client: QueryClient,
  contentIds: string[],
  settings: TwinSettings & CollectionSettings,
): Promise<PutBack> {
  const reviews = await storedReviews(client, settings)
  const adjusted = adjustedIn(reviews)
  const saved = contentIds.flatMap((id) => adjusted.get(id) ?? [])
  const ids = saved.map((s) => s.contentId)
  const put: PutBack =
    saved.length === 0
      ? { back: [], skipped: [], failed: false }
      : await putGridsBack(client, settings, await savableOf(ids), saved)
  const done = contentIds.filter((id) => !ids.includes(id) || put.back.includes(id))
  // Of what was set aside, only what this session did or the batches now gone left, told
  // after a restart by the moment they share: an older entry tells a doubt that still stands.
  const undone = new Set(
    reviews.entries.filter((e) => isAdjusted(e) && put.back.includes(e.contentId)).map((e) => e.at),
  )
  const gone = reviews.entries
    .filter(
      (e) =>
        done.includes(e.contentId) &&
        (isAdjusted(e) || undone.has(e.at) || gridAdjusts().get(e.contentId)?.kind === 'review'),
    )
    .map((e) => e.contentId)
  const closed =
    gone.length === 0 ||
    (await window.api.gridReviews.remove(gone.map((id) => gridRefIn(settings, id))))
  undoGridAdjusts(done)
  return closed ? put : { ...put, stillListed: gone.length }
}
