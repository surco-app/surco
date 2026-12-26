import { cutsForCount, cutsForDurations, type SideCut } from '../../../shared/sideCuts'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { parseDuration } from './duration'
import { trackDisplayTitle } from './release'

// How far a side's lengths may be from the recording and still be it: turntable speed
// and rounded catalog lengths, with a floor for short sides.
const FIT_RATIO = 0.1
const FIT_SEC = 30
// Bonus discs a vinyl comes with: their letters are a format, not a side.
const DIGITAL = ['CD', 'DVD']

// Catalogs write 0:00 for a length nobody typed in.
function knownLengths(tracks: ReleaseTrack[]): number[] {
  return tracks.map((track) => parseDuration(track.duration) ?? 0).filter((length) => length > 0)
}

const sum = (lengths: number[]): number => lengths.reduce((total, length) => total + length, 0)

const average = (lengths: number[]): number => sum(lengths) / (lengths.length || 1)

// The tracks of the side whose lengths come closest to the music recorded. soundSec
// leaves out lead-in and run-out. A release without side letters is one side.
export function sideTracks(release: Release, soundSec: number): ReleaseTrack[] {
  // Headings and index rows carry no position or no title.
  const tracks = release.tracklist.filter((track) => track.position && track.title)
  const sides = new Map<string, ReleaseTrack[]>()
  for (const track of tracks) {
    const letters = track.position.match(/^[a-z]+/i)?.[0].toUpperCase()
    if (letters && !DIGITAL.includes(letters))
      sides.set(letters, [...(sides.get(letters) ?? []), track])
  }

  const releaseAverage = average(knownLengths(tracks))
  // A missing length counts as the average of its side, or of the release.
  const estimate = (side: ReleaseTrack[]): number => {
    const known = knownLengths(side)
    const each = known.length ? average(known) : releaseAverage
    return sum(known) + each * (side.length - known.length)
  }
  const off = (side: ReleaseTrack[]): number => Math.abs(estimate(side) - soundSec)
  const closest = (candidates: ReleaseTrack[][]): ReleaseTrack[] | undefined =>
    [...candidates].sort((a, b) => off(a) - off(b))[0]

  const isMeasured = (side: ReleaseTrack[]): boolean => knownLengths(side).length === side.length
  const all = [...sides.values()]
  const measured = closest(all.filter(isMeasured))
  if (measured && off(measured) <= Math.max(FIT_RATIO * soundSec, FIT_SEC)) return measured
  return closest(all.filter((side) => !isMeasured(side))) ?? measured ?? tracks
}

export function cutsForRelease(levelsDb: number[], tracks: ReleaseTrack[]): SideCut[] {
  const lengths = knownLengths(tracks)
  return lengths.length === tracks.length
    ? cutsForDurations(levelsDb, lengths)
    : cutsForCount(levelsDb, tracks.length)
}

export function pieceName(index: number, track?: ReleaseTrack): string {
  return track ? `${track.position} ${trackDisplayTitle(track)}` : `A${index + 1}`
}
