import type { QueryClient } from '@tanstack/react-query'
import { phraseCount, withPhraseCount } from '../../../shared/phraseCount'
import type { QueuedCues, SaveCuesRequest, TrackCues } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { beatsOfDraft, type CueDraft } from './cueDraft'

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
    if (!read?.analysed) continue
    const queued =
      client.getQueryData<QueuedCues | null>(queuedCuesQuery(contentId).queryKey) ??
      (await queuedCuesQuery(contentId).queryFn())
    const count = phraseCount(queued?.wanted ?? read.cues, read.grid)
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
  draft ? beatsOfDraft(draft, read) : read.grid

// The saved cues go over once per save, so what follows them is a single step to undo: at
// once when every grid is at hand, or else once the missing ones are read, one after another
// so a large lot does not flood the library. Without `read` only the grids at hand count. A
// grid that cannot be read, or that rekordbox has not analysed, leaves that track out, not
// the whole lot. The promise is the reads still running, if any.
export function handOverSavedCues(
  reqs: SaveCuesRequest[],
  draftOf: (contentId: string) => CueDraft | undefined,
  readOf: (contentId: string) => TrackCues | null | undefined,
  onSaved: (saved: SavedCues[]) => void,
  read: boolean,
): Promise<void> | null {
  const atHand = new Map(reqs.map((r) => [r.contentId, readOf(r.contentId)]))
  const handOver = (reads: Map<string, TrackCues | null | undefined>) => {
    const saved = reqs.flatMap((r) => {
      const got = reads.get(r.contentId)
      return got?.analysed
        ? [{ contentId: r.contentId, cues: r.wanted, grid: beatsOn(draftOf(r.contentId), got) }]
        : []
    })
    if (saved.length > 0) onSaved(saved)
  }
  const unread = reqs.filter((r) => !atHand.get(r.contentId))
  if (!read || unread.length === 0) {
    handOver(atHand)
    return null
  }
  return (async () => {
    for (const r of unread)
      atHand.set(r.contentId, await window.api.cues.trackCues(r.contentId).catch(() => null))
    handOver(atHand)
  })()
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
