import { describe, expect, it } from 'vitest'
import {
  grabbableLines,
  lineWithin,
  magnetDelta,
  nextGridGesture,
  pendingShiftMs,
  repeatDelayMs,
  springStep,
} from './gridDrag'

describe('pendingShiftMs', () => {
  it('is how far the live grid moved from the one that was measured', () => {
    expect(pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141, anchorMs: 115 })).toBe(15)
  })

  // The downbeat button and Auto move the anchor by whole beats, which moves no line at all.
  it('folds a move of whole beats away, keeping only how far the lines moved', () => {
    const period = 60000 / 120
    expect(
      pendingShiftMs({ bpm: 120, anchorMs: 46 }, { bpm: 120, anchorMs: 46 + 64 * period }),
    ).toBe(0)
    expect(
      pendingShiftMs({ bpm: 120, anchorMs: 46 }, { bpm: 120, anchorMs: 46 + 3 * period + 5 }),
    ).toBe(5)
    expect(
      pendingShiftMs({ bpm: 120, anchorMs: 46 }, { bpm: 120, anchorMs: 46 - 7 * period - 5 }),
    ).toBe(-5)
  })

  // A tempo change moves every beat by a different amount, so one number cannot stand for it.
  it('is zero when the tempo changed', () => {
    expect(pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141.01, anchorMs: 115 })).toBe(0)
  })

  it('is zero for a grid with zones, whose beats do not all move together', () => {
    expect(
      pendingShiftMs({ bpm: 141, anchorMs: 100, zones: [] }, { bpm: 141, anchorMs: 115 }),
    ).toBe(0)
    expect(
      pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141, anchorMs: 115, zones: [] }),
    ).toBe(0)
  })

  it('is zero when there is no grid to compare', () => {
    expect(pendingShiftMs(null, { bpm: 141, anchorMs: 115 })).toBe(0)
    expect(pendingShiftMs({ bpm: 141, anchorMs: 115 }, null)).toBe(0)
  })
})

describe('repeatDelayMs', () => {
  it('waits long enough after the first step for a single click to be only one step', () => {
    expect(repeatDelayMs(0)).toBe(380)
  })

  it('repeats steadily once the press is clearly held', () => {
    expect(repeatDelayMs(400)).toBe(70)
  })

  it('speeds up after a long hold so a far move does not take forever', () => {
    expect(repeatDelayMs(1800)).toBe(32)
  })
})

describe('nextGridGesture', () => {
  it('never hands the same id twice, so two gestures never merge into one undo', () => {
    expect(nextGridGesture()).not.toBe(nextGridGesture())
  })
})

describe('lineWithin', () => {
  it('grabs the nearest line when the pointer is within reach, so a line can be taken without aiming at its pixel', () => {
    expect(lineWithin([0, 500, 1000], 540, 60)).toBe(500)
  })

  it('leaves a pointer that is far from every line to the scrub', () => {
    expect(lineWithin([0, 500, 1000], 700, 60)).toBeNull()
  })

  it('has nothing to grab without lines', () => {
    expect(lineWithin([], 100, 60)).toBeNull()
  })
})

describe('magnetDelta', () => {
  const kickNear = () => 1000

  it('lands the line exactly on the kick once it comes within reach, so a close drag is not left a few ms off', () => {
    expect(magnetDelta({ lineMs: 960, rawDeltaMs: 25, kickNear, reachMs: 20 })).toEqual({
      deltaMs: 40,
      snapped: true,
    })
  })

  it('leaves the line where the mouse put it when the kick is farther than the reach', () => {
    expect(magnetDelta({ lineMs: 960, rawDeltaMs: 10, kickNear, reachMs: 20 })).toEqual({
      deltaMs: 10,
      snapped: false,
    })
  })

  it('lets go when the raw line is past the reach on the other side, so there is no stickiness', () => {
    expect(magnetDelta({ lineMs: 960, rawDeltaMs: 65, kickNear, reachMs: 20 })).toEqual({
      deltaMs: 65,
      snapped: false,
    })
  })

  it('changes nothing when no kick was detected', () => {
    expect(magnetDelta({ lineMs: 960, rawDeltaMs: 25, kickNear: () => null, reachMs: 20 })).toEqual(
      { deltaMs: 25, snapped: false },
    )
  })
})

describe('springStep', () => {
  it('reaches the target without ever passing it, so the line never swings back across the kick', () => {
    let s = { x: 0, v: 0 }
    for (let i = 0; i < 200; i += 1) {
      s = springStep(s, 40, 1 / 60)
      expect(s.x).toBeLessThanOrEqual(40)
    }
    expect(40 - s.x).toBeLessThan(0.05)
  })

  it('does the same towards a negative target', () => {
    let s = { x: 0, v: 0 }
    for (let i = 0; i < 200; i += 1) {
      s = springStep(s, -40, 1 / 60)
      expect(s.x).toBeGreaterThanOrEqual(-40)
    }
    expect(s.x + 40).toBeLessThan(0.05)
  })

  it('is mostly there after its response time', () => {
    let s = { x: 0, v: 0 }
    for (let i = 0; i < 18; i += 1) s = springStep(s, 100, 1 / 60)
    expect(s.x).toBeGreaterThan(50)
  })
})

describe('grabbableLines', () => {
  const bars = [0, 2000, 4000, 6000]
  const beats = [0, 500, 1000, 1500, 2000, 2500, 3000]

  it('takes the beat lines when they are at least 40 px apart, since they are what the DJ reads', () => {
    expect(grabbableLines([beats, bars], 0.08)).toEqual(beats)
  })

  it('falls back to the bar lines when the beats are closer than 40 px, so a grab never takes most of the wave', () => {
    expect(grabbableLines([beats, bars], 0.05)).toEqual(bars)
  })

  it('grabs nothing when even the bar lines are closer than 40 px', () => {
    expect(grabbableLines([beats, bars], 0.01)).toEqual([])
  })

  it('accepts exactly 40 px', () => {
    expect(grabbableLines([bars], 0.02)).toEqual(bars)
  })

  it('grabs a lone line, which has no neighbour to crowd it', () => {
    expect(grabbableLines([[1000]], 0.001)).toEqual([1000])
  })

  it('has nothing to grab without lines', () => {
    expect(grabbableLines([[], []], 1)).toEqual([])
  })
})
