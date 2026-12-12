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

// With no separator to write, the break between two blocks is lost; Matching repeats a track
// shared by two pairs once in each block, and without the break the second copy would play
// right after the first. A repeat the gesture put back to back stays.
export function withoutBreaks<T>(
  items: readonly T[],
  isSeparator: (t: T) => boolean,
  key: (t: T) => string,
): T[] {
  const out: T[] = []
  let lostBreak = false
  for (const item of items) {
    if (isSeparator(item)) {
      lostBreak = true
      continue
    }
    const last = out[out.length - 1]
    if (!(lostBreak && last !== undefined && key(last) === key(item))) out.push(item)
    lostBreak = false
  }
  return out
}
