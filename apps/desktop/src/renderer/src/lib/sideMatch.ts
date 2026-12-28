import { gapSeconds, musicSeconds, type SideCut } from '../../../shared/sideCuts'
import type { SideRelease } from '../../../shared/sides'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { cutsForRelease, releaseTracks, sideTracks } from './sideRelease'
import type { Stretch } from './sideSplit'

// Two cuts closer than this are in the same gap: no song listed on a side is that short.
const SAME_GAP_SEC = 20
// A track whose ends moved less than this is the same track.
const SAME_TRACK_SEC = 1

// The release chosen for a recorded side, and what each track of the side takes from it.
export interface SideMatch {
  release: Release
  // Taken by order: the pieces were cut by these very lengths, and matching them again by
  // length can give one entry to two songs that last the same.
  side: ReleaseTrack[]
  // What else a row can be corrected to.
  others: ReleaseTrack[]
  cuts: SideCut[]
  // By row, undefined for one the user left without a track.
  corrected: ReadonlyMap<number, ReleaseTrack | undefined>
}

// null when the release lists no tracks.
export function matchSide(levels: number[], release: Release): SideMatch | null {
  const listed = releaseTracks(release)
  if (listed.length === 0) return null
  const side = sideTracks(release, musicSeconds(levels), listed)
  return {
    release,
    side,
    others: listed.filter((track) => !side.includes(track)),
    cuts: cutsForRelease(levels, side),
    corrected: new Map(),
  }
}

export function entryOf({ side, corrected }: SideMatch, row: number): ReleaseTrack | undefined {
  return corrected.has(row) ? corrected.get(row) : side[row]
}

export function correct(match: SideMatch, row: number, entry: ReleaseTrack | undefined): SideMatch {
  return { ...match, corrected: new Map(match.corrected).set(row, entry) }
}

const near = (sec: number, other: number): boolean => Math.abs(sec - other) < SAME_GAP_SEC

const spareGaps = (levels: number[], { cuts }: SideMatch): SideCut[] =>
  gapSeconds(levels)
    .filter((sec) => cuts.every((cut) => !near(cut.sec, sec)))
    .map((sec) => ({ sec, gap: true }))

// The cuts of the release from the surest to the most doubtful, and then the gaps it left without
// one. Ranking the gaps alone would lose every cut the lengths put where two songs run together.
export function rankedCuts(levels: number[], match: SideMatch): SideCut[] {
  const gaps = gapSeconds(levels)
  const doubt = ({ sec, gap }: SideCut): number => {
    const rank = gaps.findIndex((other) => near(other, sec))
    return !gap ? gaps.length + 1 : rank < 0 ? gaps.length : rank
  }
  return [...match.cuts].sort((a, b) => doubt(a) - doubt(b)).concat(spareGaps(levels, match))
}

// The corrections after the number of tracks changed: each goes with its song to the row the
// song is on now, and one whose song was joined or cut in two is gone.
export function stillThere(
  match: SideMatch,
  before: readonly Stretch[],
  after: readonly Stretch[],
): SideMatch {
  const corrected = new Map<number, ReleaseTrack | undefined>()
  for (const [row, entry] of match.corrected) {
    const { startSec, endSec } = before[row]
    const now = after.findIndex(
      (track) =>
        Math.abs(track.startSec - startSec) < SAME_TRACK_SEC &&
        Math.abs(track.endSec - endSec) < SAME_TRACK_SEC,
    )
    if (now >= 0) corrected.set(now, entry)
  }
  return { ...match, corrected }
}

const sameEntry = (a: ReleaseTrack | null | undefined, b: ReleaseTrack | null | undefined) =>
  a?.position === b?.position && a?.title === b?.title

// The release a side was split with. Its entries are told by what they say: after a reopened
// session they are copies, and the list a row is corrected from knows its own objects.
export function savedMatch({ release, side, others, cuts, entries }: SideRelease): SideMatch {
  const listed = [...side, ...others]
  const corrected = new Map<number, ReleaseTrack | undefined>()
  entries.forEach((entry, row) => {
    if (!sameEntry(entry, side[row]))
      corrected.set(row, entry ? listed.find((track) => sameEntry(track, entry)) : undefined)
  })
  return { release, side, others, cuts, corrected }
}

// Whether these rows take the same from both.
export function sameMatch(a: SideMatch | null, b: SideMatch | null, rows: number[]): boolean {
  if (!a || !b) return a === b
  return (
    a.release.provider === b.release.provider &&
    a.release.id === b.release.id &&
    rows.every((row) => sameEntry(entryOf(a, row), entryOf(b, row)))
  )
}
