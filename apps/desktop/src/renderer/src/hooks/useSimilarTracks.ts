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
  // Callers pass no seed while the feature is off or no track is open: no walk of the rows then
  const seeded = seedPath !== undefined
  const byPath = useMemo(
    () =>
      seeded && collection
        ? new Map(collection.flatMap((t) => (t.path ? [[t.path, t] as const] : [])))
        : undefined,
    [seeded, collection],
  )
  const files = useMemo(() => {
    if (!byPath) return undefined
    const text = [...byPath.keys()].join('\n')
    return `${byPath.size}:${hashOf(text).toString(36)}`
  }, [byPath])
  const { data, isError } = useQuery({
    queryKey: ['similar', seedPath, limit, files],
    queryFn: async () => {
      const ranked = await window.api.similar.rank(
        seedPath as string,
        [...(byPath?.keys() ?? [])],
        limit,
      )
      return ranked.map(({ path }) => path)
    },
    enabled: byPath !== undefined,
    // Another length of the same ranking (the sheet asks one more per partner it hides) keeps
    // the rows already shown, cut to the new length, until the answer lands: emptied meanwhile,
    // the list unmounts and drops the focus of a DJ pairing from it. Another seed or collection
    // starts empty.
    placeholderData: (previous, query) =>
      query?.queryKey[1] === seedPath && query?.queryKey[3] === files
        ? previous?.slice(0, limit)
        : undefined,
  })
  // A failed ranking answers with no tracks: left undefined, a caller waiting on it would
  // wait for good.
  return useMemo(
    () =>
      byPath && (data ? data.flatMap((path) => byPath.get(path) ?? []) : isError ? [] : undefined),
    [data, isError, byPath],
  )
}
