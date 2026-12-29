import { type PreparedTrack, samePrepared } from '../../../shared/prepare'
import type { SourcePlaylistEntry } from '../../../shared/types'
import { reviewableByPath, rowsByContent } from './toReview'

export function preparedEntriesFor(
  all: readonly SourcePlaylistEntry[],
  tracks: readonly PreparedTrack[],
): SourcePlaylistEntry[] {
  const byPath = reviewableByPath(all)
  let byContent: ReturnType<typeof rowsByContent> | undefined
  const rows = tracks.flatMap((track) => {
    const here = byPath.get(track.path.normalize('NFC'))
    if (here) return [here]
    if (track.contentId === undefined) return []
    byContent ??= rowsByContent(all)
    const moved = byContent.get(track.contentId)
    return moved?.path && samePrepared(track, { contentId: moved.contentId, path: moved.path })
      ? [moved]
      : []
  })
  return [...new Set(rows)]
}
