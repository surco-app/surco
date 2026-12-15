import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo } from 'react'
import type { GridReviews } from '../../../shared/gridReview'
import {
  type CollectionSettings,
  type GridReviewsHere,
  gridReviewsHere,
  NO_REVIEWS_HERE,
} from '../lib/gridCollection'

export const gridReviewsQuery = {
  queryKey: ['grid-reviews'] as const,
  queryFn: (): Promise<GridReviews> => window.api.gridReviews.list(),
  staleTime: Number.POSITIVE_INFINITY,
}

export function useGridReviews(settings: CollectionSettings | undefined): GridReviewsHere {
  const queryClient = useQueryClient()
  useEffect(
    () =>
      window.api.gridReviews.onChanged(() => {
        void queryClient.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })
      }),
    [queryClient],
  )
  const { data } = useQuery(gridReviewsQuery)
  const rekordboxDbPath = settings?.rekordboxDbPath
  const engineLibraryDir = settings?.engineLibraryDir
  const traktorNmlPath = settings?.traktorNmlPath
  const known = settings !== undefined
  return useMemo(
    () =>
      data && known
        ? gridReviewsHere(data, { rekordboxDbPath, engineLibraryDir, traktorNmlPath })
        : NO_REVIEWS_HERE,
    [data, known, rekordboxDbPath, engineLibraryDir, traktorNmlPath],
  )
}
