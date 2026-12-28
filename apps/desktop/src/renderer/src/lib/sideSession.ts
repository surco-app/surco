import type { Side } from '../../../shared/sides'
import type { SavedSide } from '../../../shared/types'
import type { TrackItem } from '../types'

// A row gets another id every time its file is opened, so a saved side names files. Read from the
// row, the path is the one its file has now, also after a conversion moved it.
export function savedSides(sides: Side[], tracks: TrackItem[]): SavedSide[] {
  if (sides.length === 0) return []
  const pathOf = new Map(tracks.map((t) => [t.id, t.inputPath]))
  return sides.flatMap(({ recordingId, songs, ...side }) => {
    const recording = pathOf.get(recordingId)
    if (recording === undefined || !songs.some((song) => pathOf.has(song.trackId))) return []
    const saved = songs.map(({ trackId, ...song }) => ({
      ...song,
      path: pathOf.get(trackId) ?? null,
    }))
    return [{ ...side, recording, songs: saved }]
  })
}

// A song without its row keeps its place under an id no row has: its piece still counts for the
// peak of the side.
export function restoredSides(saved: SavedSide[], tracks: TrackItem[]): Side[] {
  if (saved.length === 0) return []
  const idOf = new Map(tracks.map((t) => [t.inputPath, t.id]))
  return saved.flatMap(({ recording, songs, ...side }) => {
    const recordingId = idOf.get(recording)
    const placed = songs.map(({ path, ...song }) => ({
      ...song,
      trackId: (path !== null && idOf.get(path)) || '',
    }))
    if (!recordingId || !placed.some((song) => song.trackId)) return []
    return [{ ...side, recordingId, songs: placed }]
  })
}
