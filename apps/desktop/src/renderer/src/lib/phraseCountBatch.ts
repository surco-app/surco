import type { QueryClient } from '@tanstack/react-query'
import { withCutFirstBeat } from '../../../shared/cueBeats'
import { beatsOfDraft, type CueDraft } from '../../../shared/cueDraft'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import { phraseCount, withPhraseCount } from '../../../shared/phraseCount'
import type { QueuedCues, SaveCuesRequest, TrackCues } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'

export interface PhrasedComment {
  id: string
  contentId: string
  path: string
  label: string
  count: string
  before: string
  after: string
}

export async function phraseCountsOf(
  client: QueryClient,
  targets: { id: string; contentId: string }[],
): Promise<Map<string, string>> {
  const counts = new Map<string, string>()
  for (const { id, contentId } of targets) {
    const read =
      client.getQueryData<TrackCues | null>(trackCuesQuery(contentId).queryKey) ??
      (await window.api.cues.trackCues(contentId).catch(() => null))
    // Counted on the grid of another master, the count says nothing of the file that plays.
    if (!read?.analysed || analysedOtherAudio(read)) continue
    const queued =
      client.getQueryData<QueuedCues | null>(queuedCuesQuery(contentId).queryKey) ??
      (await queuedCuesQuery(contentId).queryFn())
    // On the beats cues are placed on, the cut first kick included, as a save counts them.
    const count = phraseCount(queued?.wanted ?? read.cues, withCutFirstBeat(read.grid))
    if (count !== null) counts.set(id, count)
  }
  return counts
}

export interface SavedCues {
  contentId: string
  cues: SaveCuesRequest['wanted']
  grid: TrackCues['grid']
}

// A track of a lot is counted on the grid its kept draft moved, as the open one is.
const beatsOn = (draft: CueDraft | undefined, read: TrackCues) =>
  draft ? beatsOfDraft(draft, read) : withCutFirstBeat(read.grid)

// The saved cues go over once per save, so what follows them is a single step to undo, and
// the save waits for it: a second save, or a comment save, started while grids are still
// being read would be overtaken by counts of older cues. The wait is bounded by one read per
// track of the same library whose grid is not at hand, one after another so a large lot does
// not flood the library, and only for the tracks `mayRead` lets through. A grid that cannot be read, or
// that rekordbox has not analysed, leaves that track out, not the whole lot.
export async function handOverSavedCues(
  reqs: SaveCuesRequest[],
  draftOf: (contentId: string) => CueDraft | undefined,
  readOf: (contentId: string) => TrackCues | null | undefined,
  onSaved: (saved: SavedCues[]) => void,
  mayRead: (contentId: string) => boolean,
): Promise<void> {
  const reads = new Map(reqs.map((r) => [r.contentId, readOf(r.contentId)]))
  for (const r of reqs.filter((r) => !reads.get(r.contentId) && mayRead(r.contentId)))
    reads.set(r.contentId, await window.api.cues.trackCues(r.contentId).catch(() => null))
  const saved = reqs.flatMap((r) => {
    const got = reads.get(r.contentId)
    return got?.analysed && !analysedOtherAudio(got)
      ? [{ contentId: r.contentId, cues: r.wanted, grid: beatsOn(draftOf(r.contentId), got) }]
      : []
  })
  if (saved.length > 0) onSaved(saved)
}

// A count put in the comments and not saved yet describes the cues it was counted on, so a
// save of new cues on the same track counts it again. Only the entries whose count changed,
// with their `after` still the one the form was given, so the form can be moved on from it.
// Tracks not saved, or saved with fewer than two CALLs, keep the count they had.
export function recountedComments(
  comments: PhrasedComment[],
  saved: SavedCues[],
): PhrasedComment[] {
  const byContent = new Map(saved.map((s) => [s.contentId, s]))
  return comments.flatMap((c) => {
    const mine = byContent.get(c.contentId)
    const count = mine ? phraseCount(mine.cues, mine.grid) : null
    return count === null || count === c.count ? [] : [{ ...c, count }]
  })
}

// What each comment becomes once its track's cues are saved. Counted on the cues and the
// grid that were saved, not on what the cache still holds: a grid moved in the editor is
// read again only later, and until then the old beats would give another count.
export function commentsAfterSave(
  saved: SavedCues[],
  tracks: { id: string; contentId: string; comment: string }[],
): Map<string, string> {
  const byContent = new Map(saved.map((s) => [s.contentId, s]))
  const comments = new Map<string, string>()
  for (const track of tracks) {
    const mine = byContent.get(track.contentId)
    const count = mine ? phraseCount(mine.cues, mine.grid) : null
    if (count === null) continue
    const comment = withPhraseCount(track.comment, count)
    if (comment !== track.comment) comments.set(track.id, comment)
  }
  return comments
}
