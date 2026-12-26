import { cutsForCount, cutsForDurations, type SideCut } from '../../../shared/sideCuts'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { formatTime, parseDuration } from './duration'
import { trackDisplayTitle } from './release'

// How far a side's lengths may be from the recording and still be it: turntable speed
// and rounded catalog lengths, with a floor for short sides.
const FIT_RATIO = 0.1
const FIT_SEC = 30
// Bonus discs a vinyl comes with: their letters are a format, not a side.
const DIGITAL = ['CD', 'DVD', 'BD']
// The record of a set, as in "LP1-A1": it says which disc, not which side.
const DISC = /^lp\d*-?/i

// Catalogs write 0:00 for a length nobody typed in.
function knownLengths(tracks: ReleaseTrack[]): number[] {
  return tracks.map((track) => parseDuration(track.duration) ?? 0).filter((length) => length > 0)
}

const sum = (lengths: number[]): number => lengths.reduce((total, length) => total + length, 0)

const average = (lengths: number[]): number => sum(lengths) / (lengths.length || 1)

// An index row's tracks take its place. A1a and A1b under one are parts of a single groove,
// with no silence to cut them apart.
function tracksOf(row: ReleaseTrack): ReleaseTrack[] {
  // A heading among them is not on the record.
  const inner = row.sub_tracks?.filter((track) => track.position)
  if (!inner?.length) return [row]
  const grooves = new Map<string, ReleaseTrack[]>()
  for (const track of inner) {
    const position = track.position.replace(/(\d)\.?[a-z]$/i, '$1')
    grooves.set(position, [...(grooves.get(position) ?? []), track])
  }
  return [...grooves].flatMap(([position, parts]) => {
    if (parts.every((part) => part.position === position)) return parts
    const lengths = knownLengths(parts)
    const summed = lengths.length === parts.length ? formatTime(sum(lengths)) : undefined
    // The row's length covers everything under it, so it is one groove's only when alone.
    const own = grooves.size === 1 && parseDuration(row.duration) ? row.duration : undefined
    return [{ ...row, position, duration: own ?? summed, sub_tracks: undefined }]
  })
}

// What a position names before its number, and the disc of a set it is on: "LP1-A1" is A of LP1.
function lettersOf({ position }: ReleaseTrack): { disc: string; letters: string | undefined } {
  const disc = position.match(DISC)?.[0] ?? ''
  const letters = position
    .slice(disc.length)
    .replace(/^side\s+/i, '')
    .match(/^[a-z]+/i)?.[0]
  return { disc: disc.toUpperCase(), letters: letters?.toUpperCase() }
}

const isDigital = (track: ReleaseTrack): boolean => DIGITAL.includes(lettersOf(track).letters ?? '')

// Every track a release lists. Headings and index rows carry no position or no title.
export function releaseTracks(release: Release): ReleaseTrack[] {
  return release.tracklist.flatMap(tracksOf).filter((track) => track.position && track.title)
}

// The tracks of the side that was recorded, judged by length. A side whose lengths are all
// listed and fit wins even over a closer guess: a sum with gaps filled by an average can
// land on the recording by chance. soundSec leaves out lead-in and run-out. A release
// without side letters is one side.
export function sideTracks(
  release: Release,
  soundSec: number,
  listed = releaseTracks(release),
): ReleaseTrack[] {
  const analog = listed.filter((track) => !isDigital(track))
  const tracks = analog.length > 0 ? analog : listed
  const sides = new Map<string, ReleaseTrack[]>()
  for (const track of tracks) {
    const { disc, letters } = lettersOf(track)
    if (!letters || isDigital(track)) continue
    const side = `${disc}${letters}`
    sides.set(side, [...(sides.get(side) ?? []), track])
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
  const guessed = all.filter((side) => !isMeasured(side))
  return closest(measured ? [measured, ...guessed] : guessed) ?? tracks
}

export function cutsForRelease(levelsDb: number[], tracks: ReleaseTrack[]): SideCut[] {
  const lengths = knownLengths(tracks)
  return lengths.length === tracks.length
    ? cutsForDurations(levelsDb, lengths)
    : cutsForCount(levelsDb, tracks.length)
}

// The position each piece reads and is named by, never the same for two of them. entries is
// what each piece takes from the release; side, the tracks the release lists for the side. A
// piece without an entry keeps the place of the track it would have taken, and those left
// over go on from the last one of the side, or from A1 without a release.
export function piecePositions(
  entries: readonly (ReleaseTrack | undefined)[],
  side: readonly ReleaseTrack[] = [],
): string[] {
  const short = ({ position }: ReleaseTrack): string => position.replace(DISC, '') || position
  const listed = side.map(short)
  const last = listed.at(-1) ?? 'A0'
  const numbered = last.match(/^(.*?)(\d+)\D*$/)
  const [letters, from] = numbered ? [numbered[1], Number(numbered[2])] : [last, 1]
  const taken = new Set<string>()
  const take = (...wanted: (string | undefined)[]): string => {
    let position = wanted.find((each) => each !== undefined && !taken.has(each))
    for (let n = from + 1; position === undefined; n++) {
      const next = `${letters}${n}`
      if (!taken.has(next)) position = next
    }
    taken.add(position)
    return position
  }
  // The entries choose first: their positions are the release's own. Only the first piece of
  // each, so that a repeated one is not told apart by its disc as another track would be.
  const own = entries.map(
    (entry, i) => entry && entries.indexOf(entry) === i && take(short(entry), entry.position),
  )
  return own.map((position, i) => position || take(entries[i] ? undefined : listed[i]))
}

export function pieceName(position: string, track?: ReleaseTrack): string {
  return track ? `${position} ${trackDisplayTitle(track)}` : position
}
