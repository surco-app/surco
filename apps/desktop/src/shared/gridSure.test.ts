import { describe, expect, it } from 'vitest'
import { type GridSignals, gridIsSure } from './gridSure'

describe('gridIsSure', () => {
  it('lets no analysis through until its thresholds are measured, however good the signals look', () => {
    const best: GridSignals = {
      heardShare: 1,
      spreadP90Ms: 0,
      fineP90Ms: 0,
      driftMs: 0,
      onBeatShare: 1,
      onBeatMargin: 1000,
    }
    expect(gridIsSure(best)).toBe(false)
    expect(gridIsSure(null)).toBe(false)
  })
})
