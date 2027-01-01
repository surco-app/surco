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
