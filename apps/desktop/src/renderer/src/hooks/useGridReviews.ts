import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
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
  // The main process names each entry's collection as Settings names it now, so what was
  // read under the place of before no longer tells which entries are this collection's.
  const places = `${rekordboxDbPath}\0${engineLibraryDir}\0${traktorNmlPath}`
  const readUnder = useRef(places)
  useEffect(() => {
    if (readUnder.current === places) return
    readUnder.current = places
    void queryClient.invalidateQueries({ queryKey: gridReviewsQuery.queryKey })
  }, [places, queryClient])
  const known = settings !== undefined
  return useMemo(
    () =>
      data && known
        ? gridReviewsHere(data, { rekordboxDbPath, engineLibraryDir, traktorNmlPath })
        : NO_REVIEWS_HERE,
    [data, known, rekordboxDbPath, engineLibraryDir, traktorNmlPath],
  )
}
