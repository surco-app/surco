import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { GridReviews } from '../../../shared/gridReview'

const NO_REVIEWS: GridReviews = { entries: [], accepted: {} }

export const gridReviewsQuery = {
  queryKey: ['grid-reviews'] as const,
  queryFn: (): Promise<GridReviews> => window.api.gridReviews.list(),
  staleTime: Number.POSITIVE_INFINITY,
}

export function useGridReviews(): GridReviews {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      window.api.gridReviews.onChanged(() => {
        void queryClient.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })
      }),
    [queryClient],
  )
  const { data } = useQuery(gridReviewsQuery)
  return data ?? NO_REVIEWS
}
