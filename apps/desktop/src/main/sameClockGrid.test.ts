import { describe, expect, it, vi } from 'vitest'
import { GRID_DETECTOR } from './beatGrid'
import { sameClockFit, shiftedFit } from './sameClockGrid'

describe('sameClockFit', () => {
  it('measures only files whose clock in the program is known, moved onto that clock', async () => {
    const beatGrid = vi.fn(async () => ({ bpm: 128, firstMs: 10 }))
    expect(await sameClockFit('/m/a.mp3', beatGrid, 'high', null)).toBeNull()
    expect(beatGrid).not.toHaveBeenCalled()
    expect(await sameClockFit('/m/a.flac', beatGrid, 'high', 0)).toMatchObject({
      bpm: 128,
      firstMs: 12,
    })
    expect(await sameClockFit('/m/a.mp3', beatGrid, 'high', 27)).toMatchObject({ firstMs: 39 })
  })
})

describe('shiftedFit', () => {
  it('moves the fine measurements onto the program clock with the rest, or Auto would fit them a few ms off', () => {
    const fit = {
      bpm: 128,
      firstMs: 10,
      phases: [{ ms: 5000, firstMs: 10 }],
      fine: [{ ms: 2000, firstMs: 11 }],
      detector: GRID_DETECTOR,
    }
    expect(shiftedFit(fit, 7)).toEqual({
      bpm: 128,
      firstMs: 17,
      phases: [{ ms: 5007, firstMs: 17 }],
      fine: [{ ms: 2007, firstMs: 18 }],
    })
  })

  // The engine's reading does not depend on where the program's clock starts, so it rides along
  // untouched; a fit kept before any engine read it must stay without the key, as it was.
  it('carries what the grid engine read, and adds nothing to a fit it never read', () => {
    expect(shiftedFit({ bpm: 128, firstMs: 10, engineData: { lays: 1 } }, 7).engineData).toEqual({
      lays: 1,
    })
    expect(shiftedFit({ bpm: 128, firstMs: 10, detector: GRID_DETECTOR }, 7)).not.toHaveProperty(
      'engineData',
    )
  })

  // main hands back the fit it had when the file cannot be heard again: the editor may show it,
  // Auto must not save on it.
  it('tells a fit an older detector heard as stale, and a current one as not', () => {
    expect(shiftedFit({ bpm: 128, firstMs: 10 }, 7).stale).toBe(true)
    expect(shiftedFit({ bpm: 128, firstMs: 10, detector: 2 }, 7).stale).toBe(true)
    expect(shiftedFit({ bpm: 128, firstMs: 10, detector: GRID_DETECTOR }, 7).stale).toBeUndefined()
  })
})
