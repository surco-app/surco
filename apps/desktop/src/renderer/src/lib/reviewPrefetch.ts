import type { QueryClient } from '@tanstack/react-query'
import {
  cueWaveDetailQuery,
  cueWaveFineQuery,
  gridAuditQuery,
  gridFitQuery,
  queuedCuesQuery,
  trackCuesQuery,
} from '../hooks/useTrackCues'
import type { ReviewRun } from './reviewRun'

export function nextToPrefetch(run: ReviewRun): string | null {
  return run.queue[run.at + 1]?.contentId ?? null
}

// What the editor reads on arriving at a track, so «next» opens on what is already in hand. The
// audit is of the program's beats, the grid the editor draws first. A read that fails ahead of
// time is the editor's to meet when the DJ gets there: here it is only logged.
export async function prefetchReviewTrack(client: QueryClient, contentId: string): Promise<void> {
  const logged = (error: unknown) => {
    window.api.logError(`review prefetch ${contentId}: ${String(error)}`)
    return undefined
  }
  const [read] = await Promise.all([
    client.fetchQuery(trackCuesQuery(contentId)).catch(logged),
    client.fetchQuery(queuedCuesQuery(contentId)).catch(logged),
    client.fetchQuery(cueWaveDetailQuery(contentId)).catch(logged),
    client.fetchQuery(cueWaveFineQuery(contentId)).catch(logged),
    client.fetchQuery(gridFitQuery(contentId)).catch(logged),
  ])
  if (!read?.grid.length) return
  await client
    .fetchQuery(
      gridAuditQuery(
        contentId,
        read.grid.map((b) => b.ms),
      ),
    )
    .catch(logged)
}

// After the track on screen has had its turn: the reads go out once the renderer is idle.
export function prefetchWhenIdle(client: QueryClient, contentId: string): () => void {
  const go = () => void prefetchReviewTrack(client, contentId)
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(go)
    return () => cancelIdleCallback(id)
  }
  const timer = setTimeout(go, 0)
  return () => clearTimeout(timer)
}
