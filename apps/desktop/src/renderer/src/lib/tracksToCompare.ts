import type { CollectionTrack } from '../../../shared/types'
import type { TrackItem } from '../types'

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
  collections: CollectionTrack[][],
): { path: string; name: string }[] {
  const byPath = new Map<string, string>()
  for (const { path, artist, title } of collections.flat()) {
    if (!path || byPath.has(path)) continue
    byPath.set(
      path,
      [artist, title].filter(Boolean).join(' - ') || (path.split(/[\\/]/).pop() ?? path),
    )
  }
  return [...byPath].map(([path, name]) => ({ path, name }))
}
