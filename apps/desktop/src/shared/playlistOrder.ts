import type { SourcePlaylistEntry } from './types'

// The move rule of the writer (rekordboxPlaylistEdit.moveInPlaylist, which applies it in
// SQL in main), written once for the renderer: the moved items keep their order and land
// before the target, every other item keeps its place. The optimistic reorder below and
// the list's drop (TrackList) both use it, so what the list draws is what main writes.
export function moveBefore<T>(
  items: readonly T[],
  keyOf: (item: T) => string | undefined,
  moving: ReadonlySet<string>,
  before: string | null,
): T[] | null {
  const isMoving = (item: T): boolean => {
    const key = keyOf(item)
    return key !== undefined && moving.has(key)
  }
  const moved = items.filter(isMoving)
  const rest = items.filter((item) => !isMoving(item))
  const at = before === null ? rest.length : rest.findIndex((item) => keyOf(item) === before)
  if (at === -1) return null
  return [...rest.slice(0, at), ...moved, ...rest.slice(at)]
}

// The playlist as it will read once a move is written.
export function movedEntries(
  entries: SourcePlaylistEntry[],
  linkIds: string[],
  beforeLinkId: string | null,
): SourcePlaylistEntry[] {
  return moveBefore(entries, (e) => e.linkId, new Set(linkIds), beforeLinkId) ?? entries
}

// The playlist as it will read once a reorder is written: the rows named first, in that order,
// every other row after them in the order it had.
export function reorderedEntries<T extends { linkId?: string }>(
  entries: readonly T[],
  linkIds: string[],
): T[] {
  const byLink = new Map(entries.flatMap((e) => (e.linkId ? [[e.linkId, e] as const] : [])))
  const named = linkIds.flatMap((id) => byLink.get(id) ?? [])
  const first = new Set(linkIds)
  return [...named, ...entries.filter((e) => !e.linkId || !first.has(e.linkId))]
}

// The children of a folder once it is sorted: the ones named take, in that order, the places
// they held between them. One not named (hidden in the program, or made since) keeps its own
// place, and an id that is gone is skipped.
export function sortedSlots<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  ids: readonly string[],
): T[] {
  const placeOf = new Map<string, number>()
  items.forEach((item, i) => {
    if (!placeOf.has(idOf(item))) placeOf.set(idOf(item), i)
  })
  const from = [...new Set(ids)].flatMap((id) => placeOf.get(id) ?? [])
  const next = [...items]
  from
    .toSorted((a, b) => a - b)
    .forEach((place, i) => {
      next[place] = items[from[i]]
    })
  return next
}
