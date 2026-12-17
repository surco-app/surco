import type { QueryClient } from '@tanstack/react-query'
import { type GridCheck, needsGridFix } from '../../../shared/gridAudit'
import { SAME_TEMPO_RATIO } from '../../../shared/gridEdit'
import {
  type GridLeft,
  type GridRef,
  type GridReviewEntry,
  gridReviewKey,
  OTHER_AUDIO_ASIDE,
} from '../../../shared/gridReview'
import { type AudioLengths, analysedOtherAudio, shiftedAudio } from '../../../shared/otherAudio'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { trackCuesQuery } from '../hooks/useTrackCues'
import { forgetGridAdjust, type GridBefore, undoGridAdjusts } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { worstMsOf } from './gridAdjust'
import { type CollectionSettings, type GridReviewsHere, gridReviewsHere } from './gridCollection'
import { gridTaken, type PutBack, putGridsBack } from './putGridsBack'
import { reviewedAudioOf, type ShiftedRead } from './shiftedAudioHeld'

export type Adjusted = GridReviewEntry & { state: { kind: 'adjusted' } }

export const isAdjusted = (entry: GridReviewEntry): entry is Adjusted =>
  entry.state.kind === 'adjusted'

export const gridBeforeOf = ({ contentId, path, label, state }: Adjusted): GridBefore => ({
  contentId,
  path,
  label,
  ...state.was,
  left: state.left,
})

// The DJ accepted one grid, known by its fingerprint. Once the track holds another, nobody
// has judged it, and it is measured and flagged like any other.
export const acceptedGrid = (
  reviews: GridReviewsHere,
  contentId: string,
  gridFingerprint: string,
): boolean => reviews.accepted.get(contentId) === gridFingerprint

const refOf = ({ collection, contentId }: GridRef): GridRef => ({ collection, contentId })

// Asked of the store every time: whoever acts on the reviews is not always mounted to hear
// that they changed.
export const storedReviews = async (
  client: QueryClient,
  settings: CollectionSettings,
): Promise<GridReviewsHere> =>
  gridReviewsHere(await client.fetchQuery({ ...gridReviewsQuery, staleTime: 0 }), settings)

// The store tells its windows of a change, but whoever acts on it next reads the cache: it
// is marked stale here so that read does not depend on the word having arrived.
const changed = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })

// Reviewed on a grid Surco set aside is the DJ taking it as it is, so that grid is kept as
// accepted. One Surco adjusted already measures fine: its entry is closed and nothing else.
// One set aside for sitting a few frames off its file is the DJ taking that audio as it is:
// the file and analysis are kept, and the grid stays the batch's to work.
export async function reviewGrid(
  client: QueryClient,
  entry: GridReviewEntry,
  gridFingerprint: string,
): Promise<void> {
  if (entry.state.kind === 'aside' && entry.state.reason.kind === 'shiftedAudio') {
    const read = await client.fetchQuery(trackCuesQuery(entry.contentId)).catch(() => null)
    // Which audio was reviewed has to be known: unread, the track stays to review.
    if (!read?.analysisMs || !read.fileMs) return
    return reviewShiftedAudio(client, entry, read)
  }
  if (isAdjusted(entry)) await window.api.gridReviews.remove([refOf(entry)])
  else await window.api.gridReviews.accept(refOf(entry), gridFingerprint)
  // Nor is it waiting any longer among what the batch of this session left to look at.
  forgetGridAdjust(entry.contentId)
  await changed(client)
}

// The DJ took a track a few frames off its file as it is, on this file and this analysis, from
// its entry in To review or from the editor's notice, whether the track had an entry or not.
export async function reviewShiftedAudio(
  client: QueryClient,
  ref: GridRef,
  read: AudioLengths,
): Promise<void> {
  await window.api.gridReviews.reviewAudio(refOf(ref), reviewedAudioOf(read))
  forgetGridAdjust(ref.contentId)
  await changed(client)
}

// Only the tracks that went back lose their entry: one that was skipped or failed keeps its
// way back.
export async function putGridBack(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  entries: GridReviewEntry[],
): Promise<PutBack> {
  const items = entries.filter(isAdjusted).map(gridBeforeOf)
  if (items.length === 0) return { back: [], skipped: [], failed: false }
  const put = await putGridsBack(client, settings, savable, items)
  if (put.back.length > 0) {
    await window.api.gridReviews.remove(
      entries.filter((e) => put.back.includes(e.contentId)).map(refOf),
    )
    undoGridAdjusts(put.back)
    await changed(client)
  }
  return put
}

// Surco saved another grid on a track it had adjusted before. The entry goes on telling the
// grid the DJ had, and what Surco left there becomes the grid just saved: the way back goes
// ahead only on a track that reads as left. Written from the entry as it was before the save,
// and at once: read from the store now, the editor may already have retired it for a track
// that no longer reads as it said.
export async function leftAnew(
  client: QueryClient,
  entry: Adjusted,
  left: GridLeft,
  afterMs: number | null,
): Promise<void> {
  await window.api.gridReviews.add([{ ...entry, state: { ...entry.state, left, afterMs } }])
  await changed(client)
}

export async function restoreGridReview(
  client: QueryClient,
  entry: GridReviewEntry,
): Promise<void> {
  await window.api.gridReviews.add([entry])
  await changed(client)
}

// While Surco saves a grid of its own on a track, or takes that save back, the track does not
// read as its entry says and the entry is rewritten only at the end. Nothing is retired there
// meanwhile: a retire that read the store before the rewrite would remove the entry after it.
const saving = new Map<string, number>()
export function surcoSavesGrid(contentId: string): () => void {
  saving.set(contentId, (saving.get(contentId) ?? 0) + 1)
  let done = false
  return () => {
    if (done) return
    done = true
    const left = (saving.get(contentId) ?? 1) - 1
    if (left > 0) saving.set(contentId, left)
    else saving.delete(contentId)
  }
}

// The read the editor holds can be a moment behind a save the program has just taken from its
// queue, so the track is asked once more before an entry that looks untrue is retired.
export async function retireIfChanged(client: QueryClient, entry: Adjusted): Promise<void> {
  if ((await gridTaken(client, entry.contentId, entry.state.left)) !== false) return
  // Surco may have saved another grid there meanwhile and told its entry so: the entry in
  // the store is then no longer the one found untrue.
  const stored = await client.fetchQuery({ ...gridReviewsQuery, staleTime: 0 })
  const now = stored.entries.find((e) => gridReviewKey(e) === gridReviewKey(entry))
  if (
    !now ||
    !isAdjusted(now) ||
    JSON.stringify(now.state.left) !== JSON.stringify(entry.state.left) ||
    saving.has(entry.contentId)
  )
    return
  await window.api.gridReviews.remove([refOf(entry)])
  await changed(client)
}

// A fit the older detector left is what was heard before, not now.
async function heardBpmNow(contentId: string, before: number): Promise<number> {
  const fit = await window.api.cues.gridFit(contentId, 'low').catch(() => null)
  return fit && !fit.stale ? fit.bpm : before
}

// The library's grids were heard again once, after the reading was made continuous and
// rekordbox's grid heard with its fractions: what Auto set aside for its tempo or for doing no
// better was judged on a reading of before. Fine now, the entry goes. Still off, it stays with
// the figures read now, never weighed against the old ones, which were heard otherwise. With no
// check (nothing of the grid heard), only the lengths speak, for an entry for another audio.
export async function rejudgeAside(
  entry: GridReviewEntry,
  check: GridCheck | null,
  toleranceMs: number,
  lengths: ShiftedRead = {},
): Promise<void> {
  if (entry.state.kind !== 'aside') return
  const { reason } = entry.state
  // Done once the analysis spans the file: relocated and saved, or analysed again in the
  // program. Told only with the format of the same read. Become another audio altogether, it
  // is told as that below.
  if (reason.kind === 'shiftedAudio' && check?.kind !== 'otherAudio') {
    const { analysisMs, fileMs, format } = lengths
    if (
      analysisMs &&
      fileMs &&
      format &&
      !analysedOtherAudio(lengths) &&
      !shiftedAudio({ analysisMs, fileMs, format })
    )
      await window.api.gridReviews.replace(entry, null)
    return
  }
  // The entry asked for one thing, a new analysis in the program. It is done only when both
  // lengths are known and agree: a file with no length of Surco's yet is merely not told apart.
  if (reason.kind === 'otherAudio') {
    const { analysisMs, fileMs } = lengths
    if (analysisMs && fileMs && !analysedOtherAudio(lengths))
      await window.api.gridReviews.replace(entry, null)
    return
  }
  // Whatever it was set aside for was judged on a grid of another audio: what is true of the
  // track now is that, and To review says it from this one entry.
  if (check === null) return
  if (check.kind === 'otherAudio') {
    await window.api.gridReviews.replace(entry, { ...entry, state: OTHER_AUDIO_ASIDE })
    return
  }
  if (reason.kind !== 'tempo' && reason.kind !== 'noBetter') return
  const next = !needsGridFix(check, toleranceMs)
    ? null
    : reason.kind === 'noBetter'
      ? { ...reason, beforeMs: worstMsOf(check) }
      : { ...reason, heardBpm: await heardBpmNow(entry.contentId, reason.heardBpm) }
  if (next !== null && JSON.stringify(next) === JSON.stringify(reason)) return
  // Heard now on the grid's own tempo, the entry would give as its reason two equal tempos: it
  // stays as it was.
  if (
    next?.kind === 'tempo' &&
    Math.abs(next.heardBpm - next.programBpm) / next.programBpm < SAME_TEMPO_RATIO
  )
    return
  // The batch or a Reviewed may land while this reading is on its way: what they wrote stands.
  await window.api.gridReviews.replace(
    entry,
    next === null ? null : { ...entry, state: { kind: 'aside', reason: next } },
  )
}
