import { describe, expect, it } from 'vitest'
import { lineWithin, nextGridGesture, pendingShiftMs, repeatDelayMs } from './gridDrag'

describe('pendingShiftMs', () => {
  it('is how far the live grid moved from the one that was measured', () => {
    expect(pendingShiftMs({ bpm: 141, anchorMs: 100 }, { bpm: 141, anchorMs: 115 })).toBe(15)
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
