import type { TrackItem } from '../types'
import { parseFileName } from './filename'

// The row of a file that somebody put somewhere else, with all that was done to it. Its old path
// still finds it in what was read before.
export const movedTrack = (track: TrackItem, to: string): TrackItem => ({
  ...track,
  inputPath: to,
  fileName: parseFileName(to).fileName,
  movedFrom: [...(track.movedFrom ?? []), track.inputPath],
})
