import { describe, expect, it } from 'vitest'
import { SIDE_LEVEL_STEP_SEC } from '../../../shared/sideCuts'
import { clampCut, leftOut, moveCut, NO_CUTS, nearestCut, splitInto } from './sideSplit'

const side = (parts: [sec: number, db: number][]): number[] =>
  parts.flatMap(([sec, db]) => new Array<number>(Math.round(sec / SIDE_LEVEL_STEP_SEC)).fill(db))

// Four songs of 200 s with gaps of 4, 3 and 2 s: the best is at 202, then 405.5 and 608.
const levels = side([
  [200, -15],
  [4, -55],
  [200, -15],
  [3, -55],
  [200, -15],
  [2, -55],
  [200, -15],
])
const FIRST = 202
const SECOND = 405.5
const THIRD = 608
const secs = (split: { cuts: { sec: number }[] }): number[] =>
  split.cuts.map((cut) => Math.round(cut.sec * 10) / 10)

describe('splitInto', () => {
  it('puts the cuts in the best gaps of the side, in time order', () => {
    expect(secs(splitInto(levels, NO_CUTS, 1))).toEqual([])
    expect(secs(splitInto(levels, NO_CUTS, 2))).toEqual([FIRST])
    expect(secs(splitInto(levels, NO_CUTS, 4))).toEqual([FIRST, SECOND, THIRD])
  })

  // The hand knows better than the detector: changing the number must not undo it.
  it('keeps a cut moved by hand in place of the proposed one nearest to it', () => {
    const moved = moveCut(levels, splitInto(levels, NO_CUTS, 3), 1, 420)
    expect(secs(moved)).toEqual([FIRST, 420])
    expect(secs(splitInto(levels, moved, 4))).toEqual([FIRST, 420, THIRD])
    expect(secs(splitInto(levels, moved, 2))).toEqual([420])
  })

  it('gives each proposed cut to the hand-moved one closest to it', () => {
    let split = splitInto(levels, NO_CUTS, 4)
    split = moveCut(levels, split, 0, 330)
    split = moveCut(levels, split, 1, 400)
    expect(secs(splitInto(levels, split, 4))).toEqual([330, 400, THIRD])
  })

  // What a release says about where the songs end, corrected by the hand that heard them.
  it('puts hand-moved cuts in place of the nearest cuts of a release', () => {
    const moved = moveCut(levels, splitInto(levels, NO_CUTS, 4), 1, 420)
    const release = [100, 430, 700].map((sec) => ({ sec, gap: false }))
    expect(secs(splitInto(levels, moved, 4, release))).toEqual([100, 420, 700])
  })

  // One press too many on the minus is undone with the plus, hand work included.
  it('brings back a hand-moved cut that a lower number left out', () => {
    let split = splitInto(levels, NO_CUTS, 3)
    split = moveCut(levels, split, 0, 210)
    split = moveCut(levels, split, 1, 420)
    const fewer = splitInto(levels, split, 2)
    expect(fewer.cuts).toHaveLength(1)
    expect(secs(splitInto(levels, fewer, 3))).toEqual([210, 420])
  })

  it('does not bring back a hand-moved cut on top of one placed there since', () => {
    let split = splitInto(levels, NO_CUTS, 3)
    split = moveCut(levels, split, 0, 210)
    split = moveCut(levels, split, 1, 420)
    split = splitInto(levels, split, 2)
    const parked = split.parked[0].sec
    split = moveCut(levels, split, 0, parked + 2)
    const again = splitInto(levels, split, 3)
    const [a, b] = again.cuts
    expect(b.sec - a.sec).toBeGreaterThanOrEqual(5)
    expect(again.cuts.map((cut) => cut.sec)).toContain(parked + 2)
  })
})

describe('moveCut', () => {
  const split = splitInto(levels, NO_CUTS, 4)

  it('says whether the cut landed in a quiet stretch', () => {
    expect(moveCut(levels, split, 1, 406).cuts[1]).toMatchObject({ sec: 406, gap: true })
    expect(moveCut(levels, split, 1, 450).cuts[1]).toMatchObject({ sec: 450, gap: false })
  })

  it('never crosses the cuts beside it nor comes within 5 s of them', () => {
    expect(moveCut(levels, split, 1, 0).cuts[1].sec).toBeCloseTo(split.cuts[0].sec + 5)
    expect(moveCut(levels, split, 1, 9999).cuts[1].sec).toBeCloseTo(split.cuts[2].sec - 5)
  })

  it('stays 5 s inside both ends of the recording', () => {
    expect(moveCut(levels, split, 0, -10).cuts[0].sec).toBe(5)
    expect(moveCut(levels, split, 2, 9999).cuts[2].sec).toBeCloseTo(809 - 5)
  })

  // Steps of a tenth add up to figures like 202.10000000000002.
  it('lands on whole milliseconds', () => {
    let moved = split
    for (let i = 0; i < 3; i++) moved = moveCut(levels, moved, 0, moved.cuts[0].sec + 0.1)
    expect(moved.cuts[0].sec).toBe(Number(moved.cuts[0].sec.toFixed(3)))
  })

  // A press on a cut to listen to it is no decision about where it goes.
  it('does not count a cut left where it was as moved by hand', () => {
    expect(moveCut(levels, split, 1, split.cuts[1].sec)).toBe(split)
  })
})

describe('clampCut', () => {
  it('leaves a second within reach as it is', () => {
    expect(clampCut(splitInto(levels, NO_CUTS, 3).cuts, 0, 230, 809)).toBe(230)
  })
})

// A release with short skits puts cuts closer than two can be moved to by hand.
describe('a cut closer than 5 s to its neighbours', () => {
  const skits = {
    cuts: [100, 103, 106, 806].map((sec) => ({ sec, gap: false })),
    parked: [],
  }
  const nudge = (index: number, bySeconds: number): number =>
    moveCut(levels, skits, index, skits.cuts[index].sec + bySeconds).cuts[index].sec

  it('stays where it is instead of jumping past the neighbour it is moved towards', () => {
    expect(nudge(0, 0.1)).toBe(100)
    expect(nudge(1, 0.1)).toBe(103)
    expect(nudge(1, -0.1)).toBe(103)
    expect(nudge(2, -0.1)).toBe(106)
    expect(nudge(3, 0.1)).toBe(806)
  })

  it('moves away from the neighbour it is too close to, by no more than it was asked', () => {
    expect(nudge(0, -0.1)).toBeCloseTo(99.9)
    expect(nudge(2, 0.1)).toBeCloseTo(106.1)
    expect(nudge(3, -0.1)).toBeCloseTo(805.9)
  })

  // Rounded to the millisecond, it would step back.
  it('does not move at all when it has no room', () => {
    const tight = { ...skits, cuts: [100, 103.0004, 106].map((sec) => ({ sec, gap: false })) }
    expect(moveCut(levels, tight, 1, 104)).toBe(tight)
  })
})

describe('nearestCut', () => {
  it('finds the cut closest to a second, and none on a side with no cuts', () => {
    const { cuts } = splitInto(levels, NO_CUTS, 4)
    expect(nearestCut(cuts, 0)).toBe(0)
    expect(nearestCut(cuts, 500)).toBe(1)
    expect(nearestCut(cuts, 700)).toBe(2)
    expect(nearestCut([], 10)).toBe(-1)
  })
})

describe('leftOut', () => {
  // What no track keeps has to be on screen before anything is written.
  it('gives the lead-in, the gaps and the run-out, and nothing where two tracks touch', () => {
    const ranges = [
      { startSec: 3, endSec: 100 },
      { startSec: 104, endSec: 200 },
      { startSec: 200, endSec: 290 },
    ]
    expect(leftOut(ranges, 300)).toEqual([
      { startSec: 0, endSec: 3 },
      { startSec: 100, endSec: 104 },
      { startSec: 290, endSec: 300 },
    ])
  })
})
