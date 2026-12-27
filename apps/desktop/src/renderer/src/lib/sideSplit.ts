import {
  gapSeconds,
  isQuietAt,
  SIDE_LEVEL_STEP_SEC,
  type SideCut,
  trackRanges,
} from '../../../shared/sideCuts'

// A shorter track is no track, and two cuts any closer could not be told apart on the wave.
const MIN_APART_SEC = 5

export interface PlacedCut extends SideCut {
  // Placed by hand: no change of the number of tracks undoes it.
  pinned?: boolean
  // Where it was proposed, when the hand moved it from there.
  from?: number
  // The cut of the release in use whose place it took.
  standsFor?: number
  // Halves a track, with no gap left to propose: which one it was, for the last to go first.
  half?: number
}

export interface SideSplit {
  cuts: PlacedCut[]
  // Placed by hand and left out by a lower number, for when it goes up again.
  parked: PlacedCut[]
  // Seconds whose cut the hand took out. Proposed again only once nothing else is left.
  removed: number[]
}

export const NO_CUTS: SideSplit = { cuts: [], parked: [], removed: [] }

export const bySec = (a: SideCut, b: SideCut): number => a.sec - b.sec

export const sideLength = (levels: readonly number[]): number => levels.length * SIDE_LEVEL_STEP_SEC

const apartFrom = (sec: number, others: readonly number[]): boolean =>
  others.every((other) => Math.abs(other - sec) >= MIN_APART_SEC)

const secondsOf = (cuts: readonly SideCut[]): number[] => cuts.map(({ sec }) => sec)

// Songs run together leave no gap to propose: the hand gets a cut to move instead.
function halfOfLongest(levels: readonly number[], cuts: readonly PlacedCut[]): PlacedCut | null {
  const { startSec, endSec } = trackRanges(levels, [...cuts].sort(bySec)).reduce((a, b) =>
    b.endSec - b.startSec > a.endSec - a.startSec ? b : a,
  )
  if (endSec - startSec < 2 * MIN_APART_SEC) return null
  const sec = Number(((startSec + endSec) / 2).toFixed(3))
  return {
    sec,
    gap: isQuietAt(levels, sec),
    half: Math.max(0, ...cuts.map((cut) => cut.half ?? 0)) + 1,
  }
}

const stoodFor = ({ from, standsFor }: PlacedCut): number[] =>
  [from, standsFor].filter((sec) => sec !== undefined)

// The next cut for one more track: one of the hand that a lower number left out, then the best
// ranked one, then those the hand moved or took out, and with none left, half a track.
function nextCut(
  levels: readonly number[],
  { cuts, parked, removed }: SideSplit,
  ranked: readonly SideCut[],
): PlacedCut | null {
  const free = (cut: SideCut): boolean => apartFrom(cut.sec, secondsOf(cuts))
  const refused = [...removed, ...cuts.flatMap(stoodFor)]
  const open = ranked.filter(free)
  return (
    parked.find(free) ??
    open.find((cut) => apartFrom(cut.sec, refused)) ??
    open[0] ??
    halfOfLongest(levels, cuts)
  )
}

// The cut for one track less: the last half, then the most doubtful of the proposed ones, and
// what the hand placed only when nothing else is left.
function leastWanted(cuts: readonly PlacedCut[], ranked: readonly SideCut[]): PlacedCut {
  const doubt = ({ sec, pinned, half }: PlacedCut): number => {
    if (pinned) return -1
    if (half) return ranked.length + half
    const rank = ranked.findIndex((other) => other.sec === sec)
    return rank < 0 ? ranked.length : rank
  }
  return cuts.reduce((a, b) => (doubt(b) >= doubt(a) ? b : a))
}

// The side cut into this many tracks, by its clearest gaps unless a release ranks others. It
// goes from the cuts there are, one at a time, so that a press never trades one for another.
export function splitInto(
  levels: readonly number[],
  split: SideSplit,
  count: number,
  ranked: readonly SideCut[] = gapSeconds(levels).map((sec) => ({ sec, gap: true })),
): SideSplit {
  let { cuts, parked, removed } = split
  while (cuts.length > Math.max(0, count - 1)) {
    const out = leastWanted(cuts, ranked)
    cuts = cuts.filter((cut) => cut !== out)
    if (out.pinned) parked = [out, ...parked]
  }
  while (cuts.length < count - 1) {
    const next = nextCut(levels, { cuts, parked, removed }, ranked)
    if (!next) break
    cuts = [...cuts, next].sort(bySec)
    parked = parked.filter((cut) => cut !== next)
    removed = removed.filter((sec) => apartFrom(sec, [next.sec]))
  }
  return { cuts, parked, removed }
}

// The cuts of a release just chosen, whose lengths say how many songs there are. So a cut placed
// by hand, moved or added, takes the place of the one nearest to it, the closest pairs first.
export function takeCuts(split: SideSplit, release: readonly SideCut[]): SideSplit {
  let proposed: PlacedCut[] = [...release]
  const hands = handCuts(split)
  let parked = [...hands.cuts, ...hands.parked]
  const placed: PlacedCut[] = []
  while (proposed.length > 0 && parked.length > 0) {
    const pairs = parked.flatMap((hand) =>
      proposed.map((cut) => ({ hand, cut, off: Math.abs(hand.sec - cut.sec) })),
    )
    const { hand, cut } = pairs.reduce((a, b) => (b.off < a.off ? b : a))
    placed.push({ ...hand, standsFor: cut.sec })
    parked = parked.filter((other) => other !== hand)
    proposed = proposed.filter((other) => other !== cut)
  }
  return { cuts: [...placed, ...proposed].sort(bySec), parked, removed: [] }
}

// Only what the hand placed, for when the release that brought the rest goes.
export function handCuts(split: SideSplit): SideSplit {
  const free = ({ standsFor, ...cut }: PlacedCut): PlacedCut => cut
  return {
    ...split,
    cuts: split.cuts.filter((cut) => cut.pinned).map(free),
    parked: split.parked.map(free),
  }
}

// One more cut at this second, or as near as the cuts beside it let it be.
export function addCut(levels: readonly number[], split: SideSplit, wanted: number): SideSplit {
  const from = Math.max(0, ...secondsOf(split.cuts).filter((sec) => sec <= wanted)) + MIN_APART_SEC
  const to =
    Math.min(sideLength(levels), ...secondsOf(split.cuts).filter((sec) => sec > wanted)) -
    MIN_APART_SEC
  if (from > to) return split
  const sec = Number(Math.min(to, Math.max(from, wanted)).toFixed(3))
  const cut: PlacedCut = { sec, gap: isQuietAt(levels, sec), pinned: true }
  return {
    ...split,
    cuts: [...split.cuts, cut].sort(bySec),
    parked: split.parked.filter((other) => apartFrom(other.sec, [sec])),
  }
}

export function removeCut(split: SideSplit, index: number): SideSplit {
  const cut = split.cuts[index]
  const gone = cut.pinned || cut.half ? stoodFor(cut) : [cut.sec]
  return {
    ...split,
    cuts: split.cuts.filter((_, i) => i !== index),
    removed: [...split.removed, ...gone],
  }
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
  const cut = split.cuts[index]
  if (sec === cut.sec) return split
  const moved: PlacedCut = {
    sec,
    gap: isQuietAt(levels, sec),
    pinned: true,
    from: cut.pinned || cut.half ? cut.from : cut.sec,
    standsFor: cut.standsFor,
  }
  return {
    ...split,
    cuts: split.cuts.map((other, i) => (i === index ? moved : other)),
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
