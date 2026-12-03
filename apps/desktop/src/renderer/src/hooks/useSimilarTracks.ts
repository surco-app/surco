import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { hashOf } from '../../../shared/autoCue/tasteTracks'
import type { CollectionTrack } from '../../../shared/types'

// The query caches only the ranked paths, keyed on the files the collection holds; the rows
// come from the collection open now, so a retitle or another tab's collection never hands back
// a row (and its contentId) from an earlier read.
export function useSimilarTracks(
  seedPath: string | undefined,
  collection: readonly CollectionTrack[] | undefined,
  limit: number,
): CollectionTrack[] | undefined {
  const byPath = useMemo(
    () => collection && new Map(collection.flatMap((t) => (t.path ? [[t.path, t] as const] : []))),
    [collection],
  )
  const files = useMemo(() => {
    if (!byPath) return undefined
    const text = [...byPath.keys()].join('\n')
    return `${byPath.size}:${hashOf(text).toString(36)}`
  }, [byPath])
  const { data } = useQuery({
    queryKey: ['similar', seedPath, limit, files],
    queryFn: async () => {
      const ranked = await window.api.similar.rank(
        seedPath as string,
        [...(byPath?.keys() ?? [])],
        limit,
      )
      return ranked.map(({ path }) => path)
    },
    enabled: seedPath !== undefined && byPath !== undefined,
  })
  return useMemo(
    () => data && byPath && data.flatMap((path) => byPath.get(path) ?? []),
    [data, byPath],
  )
}
