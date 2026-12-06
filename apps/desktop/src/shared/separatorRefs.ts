import type { PlaylistTrackRef } from './types'

const SEPARATOR_REF: PlaylistTrackRef = { separator: true, paths: [] }

export function blockRefs(blocks: PlaylistTrackRef[][]): PlaylistTrackRef[] {
  const out: PlaylistTrackRef[] = []
  for (const block of blocks) {
    if (block.length === 0) continue
    if (out.length > 0) out.push({ ...SEPARATOR_REF })
    out.push(...block)
  }
  return out
}

// Dedupe and dropping tracks missing from a collection can leave a separator at an edge or
// two in a row; a program would show that as a dangling blank track.
export function settleSeparators<T>(items: T[], isSeparator: (t: T) => boolean): T[] {
  const out: T[] = []
  for (const item of items) {
    if (isSeparator(item) && (out.length === 0 || isSeparator(out[out.length - 1]))) continue
    out.push(item)
  }
  while (out.length > 0 && isSeparator(out[out.length - 1])) out.pop()
  return out
}
