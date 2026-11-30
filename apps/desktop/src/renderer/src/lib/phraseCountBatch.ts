import type { QueryClient } from '@tanstack/react-query'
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
