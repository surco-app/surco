import { useQuery } from '@tanstack/react-query'
import type { CollectionTrack } from '../../../shared/types'

export function useSimilarTracks(
  seedPath: string | undefined,
  collection: readonly CollectionTrack[] | undefined,
  limit: number,
): CollectionTrack[] | undefined {
  const { data } = useQuery({
    queryKey: ['similar', seedPath, limit, collection?.length],
    queryFn: async () => {
      const rows = collection ?? []
      const byPath = new Map(rows.flatMap((t) => (t.path ? [[t.path, t] as const] : [])))
      const ranked = await window.api.similar.rank(seedPath as string, [...byPath.keys()], limit)
      return ranked.flatMap(({ path }) => byPath.get(path) ?? [])
    },
    enabled: seedPath !== undefined && collection !== undefined,
  })
  return data
}
