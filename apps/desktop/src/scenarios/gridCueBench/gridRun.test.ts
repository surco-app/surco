import { describe, expect, it } from 'vitest'
import { beatErrors, runGrid } from './gridRun'
import type { GridAlteration, Recipe } from './recipe'
import { synthTrack } from './synth'

// About three minutes at 140: long enough for the audit to read many windows, as a real track.
const recipe = (programGrid: GridAlteration, over: Partial<Recipe> = {}): Recipe => ({
  id: 'grid-run',
  bpm: 140,
  firstBeatMs: 320,
  sections: [
    { kind: 'kicks', bars: 16 },
    { kind: 'drop', bars: 32 },
    { kind: 'break', bars: 8 },
    { kind: 'drop', bars: 32 },
    { kind: 'outro', bars: 16 },
  ],
  programGrid,
  expect: { before: 'fine', outcome: 'untouched' },
  ...over,
})

const clean = recipe({ kind: 'exact' })
const late = recipe({ kind: 'shifted', ms: 15 })
const halfBeat = recipe({ kind: 'halfBeat' })
const padsOnly = recipe({ kind: 'exact' }, { sections: [{ kind: 'pads', bars: 64 }] })
const twentySeconds = recipe({ kind: 'exact' }, { sections: [{ kind: 'kicks', bars: 11 }] })

const cleanTrack = synthTrack(clean)
const lateTrack = synthTrack(late)

// Walked by hand: JSON.stringify would write a NaN as null and hide it.
const numbersOf = (value: unknown): number[] => {
  if (typeof value === 'number') return [value]
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(numbersOf)
}

describe('beatErrors', () => {
  it('measures each beat to its nearest true beat, whichever side it falls', () => {
    const truth = [1000, 1500, 2000, 2500]
    const errors = beatErrors([1003, 1490, 2000, 2520, 2740], truth)
    expect(errors).toEqual({ p50: 10, p90: 240, max: 240 })
  })
})

describe('runGrid', () => {
  it('leaves a clean grid alone', async () => {
    const metrics = await runGrid(cleanTrack, clean, { zones: true, caller: 'batch' })
    expect(metrics.before).toBe('fine')
    expect(metrics.outcome).toBe('untouched')
    expect(metrics.errorBeforeMs?.p90).toBeLessThanOrEqual(3)
  })

  it('saves a grid that was 15 ms late', async () => {
    const metrics = await runGrid(lateTrack, late, { zones: true, caller: 'batch' })
    expect(metrics.before).toBe('shifted')
    expect(metrics.outcome).toBe('saved')
    expect(metrics.errorAfterMs?.p90).toBeLessThan(metrics.errorBeforeMs?.p90 ?? 0)
    expect(metrics.savedWorse).toBe(false)
    expect(metrics.barKept).toBe(true)
  })

  // Pins what the app does today, which is neither a review nor a save. The audit folds every
  // kick to the nearer of the beat and the off-beat, so a grid laid half a beat off reads as
  // sitting on the kicks (0.9 ms) and the batch leaves it alone, a half beat (212 ms) from the
  // truth. No cue ever gets the chance to jump. The bench exists to show this; when the audit
  // learns to tell the beat from the off-beat, this test has to change with it.
  it('sends a cue that would leave its beat to review', async () => {
    const metrics = await runGrid(synthTrack(halfBeat), halfBeat, {
      zones: true,
      caller: 'batch',
    })
    expect(metrics.before).toBe('fine')
    expect(metrics.outcome).toBe('untouched')
    expect(metrics.errorBeforeMs?.p90).toBeGreaterThan(200)
  })

  it('does not move again on a second pass', async () => {
    const metrics = await runGrid(lateTrack, late, { zones: true, caller: 'batch' })
    expect(metrics.outcome).toBe('saved')
    expect(metrics.secondPassMoves).toBe(false)
  })

  it('calls as the editor does', async () => {
    const atStart = await runGrid(lateTrack, late, { zones: false, caller: 'editor' })
    const midway = await runGrid(lateTrack, late, {
      zones: false,
      caller: 'editor',
      atMs: lateTrack.truth.durationMs / 2,
    })
    for (const metrics of [atStart, midway]) {
      expect(metrics.before).toBe('shifted')
      expect(metrics.errorAfterMs).not.toBeNull()
    }
  })

  it("measures Surco's own grid", async () => {
    const metrics = await runGrid(cleanTrack, clean, { zones: true, caller: 'batch' })
    expect(metrics.own).not.toBeNull()
    expect(metrics.own?.barRight).toBe(true)
  })

  it('reads a track of pads alone as unmeasured, with no NaN anywhere', async () => {
    const metrics = await runGrid(synthTrack(padsOnly), padsOnly, {
      zones: true,
      caller: 'batch',
    })
    expect(metrics.before).toBe('unmeasured')
    expect(metrics.outcome).toBe('unmeasured')
    expect(numbersOf(metrics).every(Number.isFinite)).toBe(true)
  })

  // Pins what the app does today instead of 'unmeasured'. Twenty seconds give the audit four
  // windows, fewer than the six it needs, and checkOfAudit then calls it a tempo mismatch
  // because the fit still heard 30 kicks a minute. The batch fits anyway and sends it to review
  // as no better. The track's grid was right all along.
  it('reads a 20 second track as a tempo mismatch without throwing', async () => {
    const metrics = await runGrid(synthTrack(twentySeconds), twentySeconds, {
      zones: true,
      caller: 'batch',
    })
    expect(metrics.before).toBe('tempo')
    expect(metrics.outcome).toBe('review')
    expect(metrics.review).toBe('noBetter')
    expect(metrics.errorBeforeMs?.max).toBeLessThanOrEqual(3)
  })
})
