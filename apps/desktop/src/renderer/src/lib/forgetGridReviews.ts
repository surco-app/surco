import type { QueryClient } from '@tanstack/react-query'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { type CollectionSettings, gridReviewsHere } from './gridCollection'

// keepAdjusted names a track whose save was Surco's own, with nobody looking: an adjusted
// entry there holds the only way back to the grid the DJ had, and it is not answered.
export async function forgetGridReviews(
  client: QueryClient,
  settings: CollectionSettings,
  contentIds: string[],
  { keepAdjusted }: { keepAdjusted?: string } = {},
): Promise<void> {
  const { entries } = gridReviewsHere(await client.fetchQuery(gridReviewsQuery), settings)
  const gone = entries.filter(
    (e) =>
      contentIds.includes(e.contentId) &&
      !(e.state.kind === 'adjusted' && e.contentId === keepAdjusted),
  )
  if (gone.length === 0) return
  await window.api.gridReviews.remove(
    gone.map(({ collection, contentId }) => ({ collection, contentId })),
  )
  await client.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })
}
