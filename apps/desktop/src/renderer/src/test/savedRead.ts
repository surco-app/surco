import { gridBeats } from '../../../shared/gridEdit'
import type { SaveCuesRequest, TrackCues } from '../../../shared/types'

// The track as the program reads it once it took a save: the editor tells a save as saved only
// when the track reads so.
export function savedRead(read: TrackCues, req: SaveCuesRequest): TrackCues {
  return {
    ...read,
    cues: req.wanted.map((c, i) => ({ ...c, id: c.id ?? `s${i}` })),
    grid: req.grid
      ? gridBeats(req.grid, read.durationMs).map(({ ms, beat }) => ({ ms: Math.round(ms), beat }))
      : read.grid,
    fingerprint: `${read.fingerprint}+`,
  }
}
