import {
  cutsForCount,
  isQuietAt,
  SIDE_LEVEL_STEP_SEC,
  type SideCut,
} from '../../../shared/sideCuts'

// A shorter track is no track, and two cuts any closer could not be told apart on the wave.
const MIN_APART_SEC = 5

export interface PlacedCut extends SideCut {
  // Moved by hand: no change of the number of tracks undoes it.
  pinned?: boolean
}

export interface SideSplit {
  cuts: PlacedCut[]
  // Moved by hand and left out by a lower number, for when it goes up again.
  parked: PlacedCut[]
}

export const NO_CUTS: SideSplit = { cuts: [], parked: [] }

export const bySec = (a: SideCut, b: SideCut): number => a.sec - b.sec

export const sideLength = (levels: readonly number[]): number => levels.length * SIDE_LEVEL_STEP_SEC

// The side cut into this many tracks, in its clearest gaps unless a release proposes others.
// Each hand-moved cut takes the place of the proposed one nearest to it, the closest pairs
// first, so none that is left is within reach of a hand-moved one.
export function splitInto(
  levels: readonly number[],
  split: SideSplit,
  count: number,
  cuts: readonly SideCut[] = cutsForCount(levels, count),
): SideSplit {
  let proposed: PlacedCut[] = [...cuts]
  let parked = [...split.cuts.filter((cut) => cut.pinned), ...split.parked]
  const placed: PlacedCut[] = []
  while (proposed.length > 0 && parked.length > 0) {
    const pairs = parked.flatMap((hand) =>
      proposed.map((cut) => ({ hand, cut, off: Math.abs(hand.sec - cut.sec) })),
    )
    const { hand, cut } = pairs.reduce((a, b) => (b.off < a.off ? b : a))
    placed.push(hand)
    parked = parked.filter((other) => other !== hand)
    proposed = proposed.filter((other) => other !== cut)
  }
  return { cuts: [...placed, ...proposed].sort(bySec), parked }
}

// The cuts of a release can lie closer than the hand may put them. One of those never moves
// towards the neighbour it is too close to, and has the rest of its room.
export function clampCut(
  cuts: readonly SideCut[],
  index: number,
  sec: number,
  lengthSec: number,
): number {
  const now = cuts[index].sec
  const from = Math.min(now, (cuts[index - 1]?.sec ?? 0) + MIN_APART_SEC)
  const to = Math.max(now, (cuts[index + 1]?.sec ?? lengthSec) - MIN_APART_SEC)
  const placed = Math.min(to, Math.max(from, sec))
  return placed === now ? now : Number(placed.toFixed(3))
}

export function moveCut(
  levels: readonly number[],
  split: SideSplit,
  index: number,
  wanted: number,
): SideSplit {
  const sec = clampCut(split.cuts, index, wanted, sideLength(levels))
  if (sec === split.cuts[index].sec) return split
  const moved: PlacedCut = { sec, gap: isQuietAt(levels, sec), pinned: true }
  return {
    cuts: split.cuts.map((cut, i) => (i === index ? moved : cut)),
    parked: split.parked.filter((cut) => Math.abs(cut.sec - sec) >= MIN_APART_SEC),
  }
}

export function nearestCut(cuts: readonly SideCut[], sec: number): number {
  return cuts.reduce(
    (best, cut, i) =>
      best < 0 || Math.abs(cut.sec - sec) < Math.abs(cuts[best].sec - sec) ? i : best,
    -1,
  )
}

export interface Stretch {
  startSec: number
  endSec: number
}

// The lead-in, the gaps and the run-out: what splitting leaves in no track.
export function leftOut(tracks: readonly Stretch[], lengthSec: number): Stretch[] {
  const starts = [...tracks.map((track) => track.startSec), lengthSec]
  const ends = [0, ...tracks.map((track) => track.endSec)]
  return ends
    .map((startSec, i) => ({ startSec, endSec: starts[i] }))
    .filter(({ startSec, endSec }) => endSec > startSec)
}
