import { describe, expect, it } from 'vitest'
import { pendingShiftMs } from './gridDrag'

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
