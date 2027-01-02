import type { CollectionTrack } from '../../../shared/types'
import type { TrackItem } from '../types'
import { pathKey } from './pathKey'

// The tracks the count of a record may be compared with, the selected one first.
export function tracksToCompare(
  selected: TrackItem | null,
  listed: TrackItem[],
): { path: string; name: string }[] {
  const others = listed.filter((t) => t.inputPath !== selected?.inputPath)
  return (selected ? [selected, ...others] : others).map((t) => ({
    path: t.inputPath,
    name: [t.meta.artist, t.meta.title].filter(Boolean).join(' - ') || t.fileName,
  }))
}

// The tracks of the DJ's programs, each once: the record on the deck is rarely in the list on screen.
export function libraryToCompare(
  collections: Pick<CollectionTrack, 'path' | 'title' | 'artist'>[][],
): { path: string; name: string }[] {
  // By the key the rest of Surco tells files apart with: programs differ in case and in accents.
  const byKey = new Map<string, { path: string; name: string }>()
  for (const { path, artist, title } of collections.flat()) {
    if (!path || byKey.has(pathKey(path))) continue
    const name = [artist, title].filter(Boolean).join(' - ') || (path.split(/[\\/]/).pop() ?? path)
    byKey.set(pathKey(path), { path, name })
  }
  return [...byKey.values()]
}
