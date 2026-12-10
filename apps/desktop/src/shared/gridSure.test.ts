import { describe, expect, it } from 'vitest'
import { type GridSignals, gridIsSure } from './gridSure'

describe('gridIsSure', () => {
  it('lets no analysis through while the 1 is not sure on the whole collection, however good the signals look', () => {
    const best: GridSignals = {
      phaseScore: 10,
      slopeMsPerMin: 0,
      kickWindows: 100,
      heardShare: 1,
      spreadP50Ms: 0,
      spreadP90Ms: 0,
      spreadMaxMs: 0,
      kickReturns: [20, 0, 0, 0],
    }
    expect(gridIsSure(best)).toBe(false)
    expect(gridIsSure(null)).toBe(false)
  })
})
