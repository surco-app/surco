import { cutsForCount, cutsForDurations, type SideCut } from '../../../shared/sideCuts'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { parseDuration } from './duration'
import { trackDisplayTitle } from './release'

// Catalogs write 0:00 for a length nobody typed in.
function lengthsOf(tracks: ReleaseTrack[]): number[] | undefined {
  const lengths = tracks.map((track) => parseDuration(track.duration) ?? 0)
  return lengths.every((length) => length > 0) ? lengths : undefined
}

// The tracks of the side whose lengths come closest to the music recorded. soundSec
// leaves out lead-in and run-out. A release without side letters is one side.
export function sideTracks(release: Release, soundSec: number): ReleaseTrack[] {
  // Headings and index rows carry no position or no title.
  const tracks = release.tracklist.filter((track) => track.position && track.title)
  const sides = new Map<string, ReleaseTrack[]>()
  for (const track of tracks) {
    const letters = track.position.match(/^[a-z]+/i)?.[0].toUpperCase()
    if (letters) sides.set(letters, [...(sides.get(letters) ?? []), track])
  }
  let best: { tracks: ReleaseTrack[]; off: number } | undefined
  for (const side of sides.values()) {
    const lengths = lengthsOf(side)
    if (!lengths) continue
    const off = Math.abs(lengths.reduce((sum, length) => sum + length, 0) - soundSec)
    if (!best || off < best.off) best = { tracks: side, off }
  }
  return best?.tracks ?? sides.values().next().value ?? tracks
}

export function cutsForRelease(levelsDb: number[], tracks: ReleaseTrack[]): SideCut[] {
  const lengths = lengthsOf(tracks)
  return lengths ? cutsForDurations(levelsDb, lengths) : cutsForCount(levelsDb, tracks.length)
}

export function pieceName(index: number, track?: ReleaseTrack): string {
  return track ? `${track.position} ${trackDisplayTitle(track)}` : `A${index + 1}`
}
