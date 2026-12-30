import type { SourcePlaylistEntry } from '../../../shared/types'

// One change to the order of a playlist. The tracks are told by name and never by linkId:
// Serato, Traktor and VirtualDJ name a row by its place, so the id a row had before a move is
// another row's after it.
export interface OrderChange {
  before: string[]
  after: string[]
  // Where each row of `before` sits in `after`, which tells two copies of a track apart.
  places: number[]
}

const nameOf = (entry: SourcePlaylistEntry): string =>
  `${entry.separator ? 'separator' : 'track'} ${entry.contentId ?? entry.path?.normalize('NFC') ?? ''}`

const reads = (entries: readonly SourcePlaylistEntry[], names: readonly string[]): boolean =>
  entries.length === names.length && entries.every((entry, i) => nameOf(entry) === names[i])

// `after` holds the very entries of `before`, only reordered. Null when nothing moved.
export function orderChange(
  before: readonly SourcePlaylistEntry[],
  after: readonly SourcePlaylistEntry[],
): OrderChange | null {
  const placeOf = new Map(after.map((entry, i) => [entry, i]))
  const places = before.flatMap((entry) => placeOf.get(entry) ?? [])
  if (places.length !== after.length || places.every((place, i) => place === i)) return null
  return { before: before.map(nameOf), after: after.map(nameOf), places }
}

// Two changes as one, or null when the second does not start where the first ended.
export function joinedChanges(first: OrderChange, second: OrderChange): OrderChange | null {
  if (first.after.length !== second.before.length) return null
  if (first.after.some((name, i) => name !== second.before[i])) return null
  return {
    before: first.before,
    after: second.after,
    places: first.places.map((place) => second.places[place]),
  }
}

export function reversedChange({ before, after, places }: OrderChange): OrderChange {
  const back: number[] = []
  places.forEach((place, i) => {
    back[place] = i
  })
  return { before: after, after: before, places: back }
}

// The rows to write, in order, for the playlist to read as before the change. Null when it no
// longer reads as the change left it: an old order put over tracks added or moved since would
// undo what the DJ did elsewhere.
export function linksBefore(
  change: OrderChange,
  now: readonly SourcePlaylistEntry[],
): string[] | null {
  if (!reads(now, change.after)) return null
  const links = change.places.flatMap((place) => now[place].linkId ?? [])
  return links.length === now.length ? links : null
}
