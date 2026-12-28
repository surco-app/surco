import type { Side } from '../../../shared/sides'
import type { TrackItem } from '../types'
import { ownDials, presentSides } from './sides'

export interface SideRowInfo {
  side?: { count: number; collapsed: boolean }
  // The recording the song was cut from, by row id.
  within?: string
  // The song has a repair or a volume of its own.
  own?: boolean
}

interface GroupedRows {
  rows: TrackItem[]
  info: ReadonlyMap<string, SideRowInfo>
  // Sides shown only because one of their songs was found.
  dimmed: ReadonlySet<string>
}

const NO_INFO: ReadonlyMap<string, SideRowInfo> = new Map()
const NONE_DIMMED: ReadonlySet<string> = new Set()

// A side found by its name brings its songs with it. Asked before the sort, so the filter still
// judges each song and each keeps its place in the order.
export function matcherOverSides(
  matches: (t: TrackItem) => boolean,
  sides: Side[],
  scope: TrackItem[],
): (t: TrackItem) => boolean {
  if (sides.length === 0) return matches
  const brought = new Set(
    presentSides(sides, scope).flatMap(({ recording, songs }) =>
      matches(recording) ? songs.map((song) => song.id) : [],
    ),
  )
  return (t) => brought.has(t.id) || matches(t)
}

// What a filter leaves, with the recordings of its songs in: a side is never judged itself, and
// needs its row there to keep its own place in the sort.
export function withTheirSides(
  passed: TrackItem[],
  sides: Side[],
  scope: TrackItem[],
): TrackItem[] {
  if (sides.length === 0) return passed
  const ids = new Set(passed.map((t) => t.id))
  const brought = presentSides(sides, scope).flatMap(({ recording, songs }) =>
    songs.some((song) => ids.has(song.id)) ? [recording.id] : [],
  )
  if (brought.length === 0) return passed
  for (const id of brought) ids.add(id)
  return scope.filter((t) => ids.has(t.id))
}

// `rows` come sorted and filtered as if there were no sides; `scope` is the list before that, where
// the side of a song that was found still is. `picked` is the selected song: a side never folds
// over it.
export function groupSides(
  rows: TrackItem[],
  scope: TrackItem[],
  sides: Side[],
  { searching, picked }: { searching: boolean; picked: string | null },
): GroupedRows {
  const present = sides.length === 0 ? [] : presentSides(sides, scope)
  if (present.length === 0) return { rows, info: NO_INFO, dimmed: NONE_DIMMED }
  const found = new Set(rows.map((t) => t.id))
  const info = new Map<string, SideRowInfo>()
  const dimmed = new Set<string>()
  const blockOf = new Map<string, TrackItem[]>()
  for (const { side, recording, songs } of present) {
    const collapsed = side.collapsed && !searching && !songs.some((song) => song.id === picked)
    const shown = collapsed ? [] : songs.filter((song) => found.has(song.id))
    const block = [recording, ...shown]
    // A side that was not found has no place of its own in the sort, so it goes where the first of
    // its songs was.
    const placed = found.has(recording.id) ? [recording] : songs
    if (placed !== songs) for (const song of songs) blockOf.set(song.id, [])
    else dimmed.add(recording.id)
    for (const row of placed) blockOf.set(row.id, block)
    info.set(recording.id, { side: { count: songs.length, collapsed } })
    for (const song of songs) {
      const own = ownDials(side, song)
      info.set(song.id, { within: recording.id, own: own.normalize || own.declick })
    }
  }
  const drawn = new Set<TrackItem[]>()
  const grouped = rows.flatMap((row) => {
    const block = blockOf.get(row.id)
    if (!block) return [row]
    if (drawn.has(block)) return []
    drawn.add(block)
    return block
  })
  return { rows: grouped, info, dimmed }
}
