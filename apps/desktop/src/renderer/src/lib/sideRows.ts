import type { Side } from '../../../shared/sides'
import type { TrackItem } from '../types'
import { ownDials } from './sides'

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

interface PresentSide {
  side: Side
  recording: TrackItem
  songs: TrackItem[]
}

function presentSides(sides: Side[], scope: TrackItem[]): PresentSide[] {
  const wanted = new Set(sides.flatMap((s) => [s.recordingId, ...s.songs.map((x) => x.trackId)]))
  const rowOf = new Map<string, TrackItem>()
  for (const t of scope) if (wanted.has(t.id)) rowOf.set(t.id, t)
  const present = sides.flatMap((side): PresentSide[] => {
    const recording = rowOf.get(side.recordingId)
    const songs = side.songs.flatMap(({ trackId }) => rowOf.get(trackId) ?? [])
    return recording && songs.length > 0 ? [{ side, recording, songs }] : []
  })
  // The list nests one level, so a song that was split in turn stands as a side of its own.
  const heads = new Set(present.map(({ recording }) => recording.id))
  return present.flatMap((s) => {
    const songs = s.songs.filter((song) => !heads.has(song.id))
    return songs.length > 0 ? [{ ...s, songs }] : []
  })
}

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
