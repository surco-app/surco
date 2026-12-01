import type { QueryClient } from '@tanstack/react-query'
import {
  type CommentMode,
  phraseCount,
  phrasedComment,
  withPhraseCount,
} from '../../../shared/phraseCount'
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

// The saved tracks whose read is at hand, counted at once, and the ones still to be read.
export function savedCuesAtHand(
  reqs: SaveCuesRequest[],
  draftOf: (contentId: string) => CueDraft | undefined,
  readOf: (contentId: string) => TrackCues | null | undefined,
): { counted: SavedCues[]; unread: SaveCuesRequest[] } {
  const counted: SavedCues[] = []
  const unread: SaveCuesRequest[] = []
  for (const r of reqs) {
    const read = readOf(r.contentId)
    if (read)
      counted.push({
        contentId: r.contentId,
        cues: r.wanted,
        grid: beatsOn(draftOf(r.contentId), read),
      })
    else unread.push(r)
  }
  return { counted, unread }
}

// One read after another, so a large lot does not flood the library. A grid that cannot be
// read leaves that track out, not the whole lot.
export async function handOverOnRead(
  reqs: SaveCuesRequest[],
  draftOf: (contentId: string) => CueDraft | undefined,
  onSaved: (saved: SavedCues[]) => void,
): Promise<void> {
  const saved: SavedCues[] = []
  for (const r of reqs) {
    const read = await window.api.cues.trackCues(r.contentId).catch(() => null)
    if (read)
      saved.push({
        contentId: r.contentId,
        cues: r.wanted,
        grid: beatsOn(draftOf(r.contentId), read),
      })
  }
  if (saved.length > 0) onSaved(saved)
}

// A count put in the comments and not saved yet describes the cues it was counted on, so a
// save of new cues on the same track counts it again. Tracks not saved, or saved with fewer
// than two CALLs, keep the count they had.
export function recountedComments(
  comments: PhrasedComment[],
  saved: SavedCues[],
  mode: CommentMode,
): PhrasedComment[] {
  const byContent = new Map(saved.map((s) => [s.contentId, s]))
  return comments.map((c) => {
    const mine = byContent.get(c.contentId)
    const count = mine ? phraseCount(mine.cues, mine.grid) : null
    return count === null ? c : { ...c, count, after: phrasedComment(c.before, count, mode) }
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
