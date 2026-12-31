import type { QueryClient } from '@tanstack/react-query'
import { sameGrid } from '../../../shared/gridEdit'
import { cuesAsLeft, type GridLeft, readsAsLeft } from '../../../shared/gridReview'
import type { QueuedCues } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'

// The queue keeps one save per track, so a waiting save that is not exactly Surco's carries
// something of the DJ's too.
export const queuedAsLeft = (queued: QueuedCues, left: GridLeft): boolean =>
  queued.grid !== undefined &&
  sameGrid(queued.grid, left.grid) &&
  cuesAsLeft(queued.wanted, left.cues)

// The same for a save of the DJ's, which carries a grid only when he moved it. Only the cues
// the program keeps are compared: one that writes no CALLs reads back without them.
export async function saveTaken(
  client: QueryClient,
  contentId: string,
  left: Omit<GridLeft, 'grid'> & { grid: GridLeft['grid'] | null },
  stored: (c: { kind: number }) => boolean = () => true,
): Promise<boolean | null> {
  try {
    await window.api.cues.settle(contentId)
    const grid = left.grid
    const cues = left.cues.filter(stored)
    // Before the track, whose file may be on a volume that does not answer: a save that waits is
    // known without it.
    const queued = await client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
    const waiting = queued && { ...queued, wanted: queued.wanted.filter(stored) }
    if (
      waiting &&
      (grid === null ? cuesAsLeft(waiting.wanted, cues) : queuedAsLeft(waiting, { grid, cues }))
    )
      return true
    const read = await client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 })
    if (!read) return null
    const now = { ...read, cues: read.cues.filter(stored) }
    return grid === null ? cuesAsLeft(now.cues, cues) : readsAsLeft(now, { grid, cues })
  } catch {
    return null
  }
}
