import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { unionPathPairs } from '../lib/matchingPaths'
import { sourceCollectionOptions } from '../lib/sourcePrograms'
import { useRekordboxMatching } from './useRekordboxMatching'

export const MATCHING_PAIRS_QUERY = ['matching-pairs'] as const

function usePairSources() {
  const surco = useQuery({
    queryKey: MATCHING_PAIRS_QUERY,
    queryFn: () => window.api.matchingPairs(),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const rekordbox = useRekordboxMatching(true)
  const collection = useQuery({
    ...sourceCollectionOptions('rekordbox'),
    enabled: (rekordbox.data?.length ?? 0) > 0,
  })
  return { surco, rekordbox, collection }
}

// Whether every place a pair can be kept has answered. One that failed says nothing about the
// track, so it does not count.
export function useMatchingPathPairsRead(): boolean {
  const { surco, rekordbox, collection } = usePairSources()
  return (
    surco.isSuccess && rekordbox.isSuccess && (rekordbox.data.length === 0 || collection.isSuccess)
  )
}

export function useMatchingPathPairs(): [string, string][] {
  const { surco, rekordbox, collection } = usePairSources()
  return useMemo(
    () =>
      unionPathPairs(
        surco.data ?? [],
        rekordbox.data ?? [],
        new Map(
          (collection.data ?? []).flatMap((t) => (t.path ? [[t.contentId, t.path] as const] : [])),
        ),
      ),
    [surco.data, rekordbox.data, collection.data],
  )
}
