import { describe, expect, it } from 'vitest'
import { SIDE_LEVEL_STEP_SEC } from '../../../shared/sideCuts'
import {
  addCut,
  clampCut,
  handCuts,
  leftOut,
  moveCut,
  NO_CUTS,
  nearestCut,
  removeCut,
  splitInto,
  takeCuts,
} from './sideSplit'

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
    expect(secs(takeCuts(moved, release))).toEqual([100, 420, 700])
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

describe('addCut', () => {
  const split = splitInto(levels, NO_CUTS, 4)

  it('puts a cut at any second, in a gap or not', () => {
    const added = addCut(levels, split, 100)
    expect(secs(added)).toEqual([100, FIRST, SECOND, THIRD])
    expect(added.cuts[0].gap).toBe(false)
    expect(addCut(levels, NO_CUTS, FIRST).cuts[0].gap).toBe(true)
  })

  it('keeps 5 s from the cuts beside it, and adds none where they do not fit', () => {
    expect(secs(addCut(levels, split, FIRST + 1))).toContain(FIRST + 5)
    const tight = addCut(levels, split, FIRST + 8)
    expect(addCut(levels, tight, FIRST + 4)).toBe(tight)
  })

  // A cut that was moved stands for a gap, but one put by hand is one more: the number must not
  // take a good cut away in exchange for it.
  it('stays, with every other cut, when the number goes up', () => {
    const three = splitInto(levels, NO_CUTS, 3)
    const added = addCut(levels, three, 220)
    expect(secs(splitInto(levels, added, 5))).toEqual([FIRST, 220, SECOND, THIRD])
  })

  it('outlives the proposed cuts when the number goes down, and comes back if it goes too', () => {
    const added = addCut(levels, split, 100)
    expect(secs(splitInto(levels, added, 2))).toEqual([100])
    const none = splitInto(levels, added, 1)
    expect(secs(none)).toEqual([])
    expect(secs(splitInto(levels, none, 2))).toEqual([100])
  })

  // The lengths of a release say how many songs there are, so there it does stand for one.
  it('takes the place of the nearest cut of a release, which does not come back beside it', () => {
    const added = addCut(levels, NO_CUTS, 420)
    const release = [FIRST, 430, THIRD].map((sec) => ({ sec, gap: false }))
    const taken = takeCuts(added, release)
    expect(secs(taken)).toEqual([FIRST, 420, THIRD])
    expect(secs(splitInto(levels, taken, 3, release))).toEqual([FIRST, 420])
  })
})

describe('a release taken and then removed', () => {
  it('does not propose again the gap a cut was moved away from', () => {
    const moved = moveCut(levels, splitInto(levels, NO_CUTS, 4), 0, 260)
    const release = [262, SECOND, THIRD].map((sec) => ({ sec, gap: false }))
    const without = splitInto(levels, handCuts(takeCuts(moved, release)), 4)
    expect(secs(without)).toEqual([260, SECOND, THIRD])
  })
})

describe('a release changed for another', () => {
  // The place the cut had in the first one says nothing of the second.
  it('offers a cut the hand only stood for in the first', () => {
    const at = (...all: number[]) => all.map((sec) => ({ sec, gap: false }))
    const first = takeCuts(addCut(levels, NO_CUTS, 400), at(380))
    const second = at(403, 380, 700)
    const taken = takeCuts(first, second)
    expect(secs(taken)).toEqual([380, 400, 700])
    const fewer = splitInto(levels, splitInto(levels, taken, 3, second), 2, second)
    expect(secs(fewer)).toEqual([400])
    expect(secs(splitInto(levels, fewer, 3, second))).toEqual([380, 400])
  })
})

describe('removeCut', () => {
  const split = splitInto(levels, NO_CUTS, 4)

  // The clearest gap can be a pause inside a song. The number ranks it first, and would bring
  // back the very cut the user took out.
  it('leaves out that very cut, also when the number goes down', () => {
    const removed = removeCut(split, 0)
    expect(secs(removed)).toEqual([SECOND, THIRD])
    expect(secs(splitInto(levels, removed, 2))).toEqual([SECOND])
  })

  it('remembers the gap a moved cut came from', () => {
    const removed = removeCut(moveCut(levels, split, 0, 260), 0)
    expect(secs(splitInto(levels, removed, 2))).toEqual([SECOND])
  })

  it('brings it back with the number only once nothing else is left', () => {
    const removed = removeCut(splitInto(levels, NO_CUTS, 3), 0)
    expect(secs(removed)).toEqual([SECOND])
    const more = splitInto(levels, removed, 3)
    expect(secs(more)).toEqual([SECOND, THIRD])
    expect(secs(splitInto(levels, more, 4))).toEqual([FIRST, SECOND, THIRD])
  })
})

// Songs mixed into each other leave no gap to propose, and the hand needs a cut to move.
describe('more tracks than there are gaps', () => {
  const mix = side([[600, -15]])

  // Two tracks for one press, or a cut of the hand traded for one of nobody, would be a surprise.
  it('brings back every cut of the hand before it halves anything', () => {
    let split = moveCut(levels, splitInto(levels, NO_CUTS, 4), 2, 500)
    split = splitInto(levels, addCut(levels, split, THIRD), 5)
    expect(secs(split)).toEqual([FIRST, SECOND, 500, THIRD])
  })

  it('halves the longest track, and undoes the last half first', () => {
    const two = splitInto(mix, NO_CUTS, 2)
    expect(secs(two)).toEqual([300])
    const three = splitInto(mix, two, 3)
    expect(secs(three)).toHaveLength(2)
    expect(secs(three)).toContain(300)
    expect(secs(splitInto(mix, three, 2))).toEqual([300])
  })

  it('takes the halves out before any gap of the side', () => {
    const five = splitInto(levels, NO_CUTS, 5)
    expect(five.cuts).toHaveLength(4)
    expect(secs(splitInto(levels, five, 4))).toEqual([FIRST, SECOND, THIRD])
  })

  it('keeps a half that was moved to its place', () => {
    const moved = moveCut(mix, splitInto(mix, NO_CUTS, 2), 0, 250)
    expect(secs(splitInto(mix, moved, 3))).toContain(250)
  })

  it('adds none where two tracks do not fit', () => {
    expect(splitInto(side([[8, -15]]), NO_CUTS, 2).cuts).toEqual([])
  })
})

// Any mix of gestures: a press on the number is one cut more or one less, and never trades one the
// user sees for another.
describe('the number of tracks after working by hand', () => {
  it('only adds with the + and only takes out with the −', () => {
    let seed = 7
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let run = 0; run < 60; run++) {
      const levels = side(
        [0, 1, 2, 3].flatMap((): [number, number][] => [
          [60 + random() * 100, -15],
          [random() * 4, -55],
        ]),
      )
      const lengthSec = levels.length * SIDE_LEVEL_STEP_SEC
      let split = splitInto(levels, NO_CUTS, 3)
      for (let step = 0; step < 14; step++) {
        const before = split.cuts
        const at = Math.floor(random() * before.length)
        const gesture = random()
        if (gesture < 0.2) split = addCut(levels, split, random() * lengthSec)
        else if (gesture < 0.4 && before.length > 0)
          split = moveCut(levels, split, at, random() * lengthSec)
        else if (gesture < 0.55 && before.length > 0) split = removeCut(split, at)
        else if (gesture < 0.8) {
          split = splitInto(levels, split, before.length + 2)
          expect(split.cuts).toEqual(expect.arrayContaining(before))
          expect(split.cuts.length).toBeLessThanOrEqual(before.length + 1)
        } else {
          split = splitInto(levels, split, before.length)
          expect(before).toEqual(expect.arrayContaining(split.cuts))
          expect(split.cuts).toHaveLength(Math.max(0, before.length - 1))
        }
        split.cuts.slice(1).forEach((cut, i) => {
          expect(cut.sec - split.cuts[i].sec).toBeGreaterThan(4.99)
        })
      }
    }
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
    removed: [],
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
