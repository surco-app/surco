import { describe, expect, it, vi } from 'vitest'
import { basicGridEngine } from '../../shared/gridEngine/basic'
import type { GridEngine } from '../../shared/gridEngine/engine'
import { fixtureGridEngine } from '../../shared/gridEngine/fixture'
import { beatErrors, largestJump, movedBeyondSlack, readsWorse, runGrid } from './gridRun'
import type { GridAlteration, Recipe, Truth } from './recipe'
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
const halfTempo = recipe({ kind: 'tempoTimes', factor: 0.5 })
const padsOnly = recipe({ kind: 'exact' }, { sections: [{ kind: 'pads', bars: 64 }] })
// The program's grid at 140 over a track that plays at 110 throughout.
const unrelated = recipe(
  { kind: 'nominalTempo' },
  { tempo: [{ kind: 'zone', fromBar: 0, bpm: 110 }] },
)
const twentySeconds = recipe({ kind: 'exact' }, { sections: [{ kind: 'kicks', bars: 11 }] })

const cleanTrack = synthTrack(clean)
const lateTrack = synthTrack(late)
const halfBeatTrack = synthTrack(halfBeat)
const padsTrack = synthTrack(padsOnly)
// 140 BPM: the gap between true beats, which is half the gap between a half-tempo grid's lines.
const PERIOD_MS = 60000 / 140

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

  it('has nothing to say without beats or without a truth', () => {
    expect(beatErrors([], [1000, 1500])).toBeNull()
    expect(beatErrors([1000, 1500], [])).toBeNull()
  })
})

describe('readsWorse', () => {
  const truth = Array.from({ length: 64 }, (_, i) => 1000 + i * 500)
  const readingOf = (lines: number[]) => ({
    error: beatErrors(lines, truth),
    miss: beatErrors(truth, lines),
  })

  // Every line of a half-tempo grid sits on a true beat, so only the truth read against the
  // lines shows the beats it lost; a save like that is the worst the batch can do unseen.
  it('calls a half-tempo grid that replaced a right one worse', () => {
    const halved = readingOf(truth.filter((_, i) => i % 2 === 0))
    expect(halved.error?.p90).toBe(0)
    expect(readsWorse(halved, readingOf(truth))).toBe(true)
  })

  it('calls a grid with no line over the sound worse', () => {
    expect(readsWorse({ error: null, miss: null }, readingOf(truth))).toBe(true)
  })

  it('lets a grid within the slack of the one it replaced pass', () => {
    expect(readsWorse(readingOf(truth.map((ms) => ms + 2.5)), readingOf(truth))).toBe(false)
    expect(readsWorse(readingOf(truth.map((ms) => ms + 3.5)), readingOf(truth))).toBe(true)
  })
})

// A second pass of Auto that lays a line more than the slack away from the grid it saved has
// moved it: a good grid is not moved twice.
describe('movedBeyondSlack', () => {
  const beats = Array.from({ length: 64 }, (_, i) => ({ ms: 1000 + i * 500, beat: (i % 4) + 1 }))
  const truth: Truth = {
    beats,
    soundFromMs: 1000,
    soundUntilMs: 1000 + 64 * 500,
    sections: [{ kind: 'kicks', fromMs: 1000, bar: 0 }],
    drops: [],
    durationMs: 1000 + 64 * 500,
  }
  const by = (ms: number) => beats.map((b) => ({ ...b, ms: b.ms + ms }))

  it('lets a second grid within the slack of the saved one pass', () => {
    expect(movedBeyondSlack(by(2.5), beats, truth)).toBe(false)
  })

  it('calls a second grid past the slack moved, whichever way it went', () => {
    expect(movedBeyondSlack(by(3.5), beats, truth)).toBe(true)
    expect(movedBeyondSlack(by(-3.5), beats, truth)).toBe(true)
  })
})

// A deck synced to the grid is yanked where the grid steps against the audio (Symbol's zones
// jumped 12-16 ms in one beat); the same offset reached a little each beat is a bend nobody hears.
describe('largestJump', () => {
  const truth = Array.from({ length: 64 }, (_, i) => 1000 + i * 500)

  it('reads a 12 ms step between two lines as a 12 ms jump', () => {
    const stepped = truth.map((ms, i) => (i < 32 ? ms : ms + 12))
    expect(largestJump(stepped, truth)).toBeCloseTo(12, 6)
  })

  it('reads the same 12 ms spread over 32 beats as under 1 ms', () => {
    const bent = truth.map((ms, i) => ms + Math.min(12, Math.max(0, ((i - 16) * 12) / 32)))
    expect(largestJump(bent, truth)).toBeLessThan(1)
  })

  it('reads a grid off by the same amount everywhere as no jump', () => {
    expect(
      largestJump(
        truth.map((ms) => ms + 15),
        truth,
      ),
    ).toBeCloseTo(0, 6)
  })

  // A line crossing half a beat flips to the other true beat as its nearest; that is no step.
  it('reads a grid half a beat off everywhere as no jump', () => {
    expect(
      largestJump(
        truth.map((ms) => ms + 250),
        truth,
      ),
    ).toBeCloseTo(0, 6)
    expect(
      largestJump(
        truth.map((ms) => ms + 251),
        truth,
      ),
    ).toBeCloseTo(0, 6)
  })

  it('reads a half-tempo and a double-tempo grid as no jump', () => {
    const halved = truth.filter((_, i) => i % 2 === 0)
    const doubled = truth.flatMap((ms) => [ms, ms + 250])
    expect(largestJump(halved, truth)).toBeCloseTo(0, 6)
    expect(largestJump(doubled, truth)).toBeCloseTo(0, 6)
  })

  // The fold that hides half a beat also hides a real step of a quarter beat or more: below it a
  // step reads whole, at half a beat it reads as none.
  it('reads a 50 ms step whole and a step of exactly half a beat as none', () => {
    const steppedBy = (ms: number) => truth.map((t, i) => (i < 32 ? t : t + ms))
    expect(largestJump(steppedBy(50), truth)).toBeCloseTo(50, 6)
    expect(largestJump(steppedBy(250), truth)).toBeCloseTo(0, 6)
  })

  it('has nothing to say with fewer than two lines', () => {
    expect(largestJump([1000], truth)).toBeNull()
  })
})

describe('runGrid', () => {
  it('leaves a clean grid alone', async () => {
    const metrics = await runGrid(cleanTrack, clean, { zones: false, caller: 'batch' })
    expect(metrics.before).toBe('fine')
    expect(metrics.outcome).toBe('untouched')
    expect(metrics.kept).toBe(true)
    expect(metrics.errorBeforeMs?.p90).toBeLessThan(0.5)
    expect(metrics.missBeforeMs?.p90).toBeLessThan(0.5)
    expect(metrics.jumpBeforeMs).toBeLessThan(0.5)
    expect(metrics.jumpAfterMs).toBeNull()
  })

  // rekordbox keeps each beat floored to the millisecond, and the app reads it so: a guard that
  // compares a fit with what rekordbox stores only sees the case it guards with those beats.
  // Traktor and Engine keep the decimals. At 140 a beat is 428.57 ms, so the floor costs a line
  // up to a millisecond.
  it('hands the app the beats rekordbox stores, floored, and the decimals Traktor keeps', async () => {
    const zoned = await runGrid(cleanTrack, clean, { zones: true, caller: 'batch' })
    const single = await runGrid(cleanTrack, clean, { zones: false, caller: 'batch' })
    expect(zoned.errorBeforeMs?.p90).toBeGreaterThan(0.5)
    expect(zoned.errorBeforeMs?.max).toBeLessThan(1)
    expect(single.errorBeforeMs?.max).toBeLessThan(0.01)
  })

  // The editor's Auto judges with the batch's own judgement, which asks first whether the grid
  // needs a fix: a grid that was right is left alone from both, never refitted and saved a
  // little off.
  it('leaves a grid that was already right alone from the editor, as the batch does', async () => {
    const batch = await runGrid(cleanTrack, clean, { zones: true, caller: 'batch' })
    const editor = await runGrid(cleanTrack, clean, { zones: true, caller: 'editor' })
    expect(batch.outcome).toBe('untouched')
    expect(editor.before).toBe('fine')
    expect(editor.outcome).toBe('untouched')
    expect(editor.kept).toBe(true)
    expect(editor.errorAfterMs).toBeNull()
  })

  it('saves a grid that was 15 ms late', async () => {
    const metrics = await runGrid(lateTrack, late, { zones: true, caller: 'batch' })
    expect(metrics.before).toBe('shifted')
    expect(metrics.outcome).toBe('saved')
    expect(metrics.kept).toBe(false)
    expect(metrics.errorBeforeMs?.p90).toBeCloseTo(15, 3)
    expect(metrics.errorAfterMs?.p90).toBeLessThan(metrics.errorBeforeMs?.p90 ?? 0)
    expect(metrics.savedWorse).toBe(false)
    expect(metrics.barKept).toBe(true)
  })

  // Pins what the app does today; the brief asked for a cue jump sent to review. The audit folds
  // every kick to the nearer of the beat and the off-beat, so a grid laid half a beat off reads
  // as sitting on the kicks and the batch leaves it alone, half a beat (214 ms) from the truth.
  // No cue ever gets the chance to jump. When the audit learns to tell the beat from the
  // off-beat, this test has to change with it.
  it('leaves a half-beat grid alone because the audit folds the off-beat', async () => {
    const metrics = await runGrid(halfBeatTrack, halfBeat, { zones: true, caller: 'batch' })
    expect(metrics.before).toBe('fine')
    expect(metrics.outcome).toBe('untouched')
    expect(metrics.kept).toBe(true)
    expect(metrics.errorBeforeMs?.p90).toBeCloseTo(PERIOD_MS / 2, 1)
  })

  // The editor's Auto reads the half-beat grid through the same folded check as the batch, so
  // it leaves it alone too. Pins what the app does today: half a beat from the truth either way.
  it('leaves a half-beat grid alone in the editor too, because the audit folds the off-beat', async () => {
    const metrics = await runGrid(halfBeatTrack, halfBeat, { zones: true, caller: 'editor' })
    expect(metrics.before).toBe('fine')
    expect(metrics.outcome).toBe('untouched')
    expect(metrics.kept).toBe(true)
    expect(metrics.errorBeforeMs?.p90).toBeCloseTo(PERIOD_MS / 2, 1)
  })

  it('sees the beats a half-tempo grid leaves without a line', async () => {
    const metrics = await runGrid(synthTrack(halfTempo), halfTempo, {
      zones: true,
      caller: 'batch',
    })
    expect(metrics.errorBeforeMs?.p90).toBeLessThan(1)
    expect(metrics.missBeforeMs?.p90).toBeCloseTo(PERIOD_MS, 0)
  })

  it('does not move again on a second pass', async () => {
    for (const caller of ['batch', 'editor'] as const) {
      const metrics = await runGrid(lateTrack, late, { zones: true, caller })
      expect(metrics.outcome).toBe('saved')
      expect(metrics.secondPassMoves).toBe(false)
    }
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
    const metrics = await runGrid(padsTrack, padsOnly, { zones: true, caller: 'batch' })
    expect(metrics.before).toBe('unmeasured')
    expect(metrics.outcome).toBe('unmeasured')
    expect(numbersOf(metrics).every(Number.isFinite)).toBe(true)
  })

  // Auto hands back a grid whose tempo is unrelated to the one it hears (autoFitGrid, kin
  // 'none'): the press changes nothing on screen and says Surco hears another tempo, as the
  // batch sets it aside.
  it('reads an editor press on an unrelated tempo as a tempo review that moves nothing', async () => {
    const metrics = await runGrid(synthTrack(unrelated), unrelated, {
      zones: true,
      caller: 'editor',
    })
    expect(metrics.before).toBe('tempo')
    expect(metrics.outcome).toBe('review')
    expect(metrics.review).toBe('tempo')
    expect(metrics.kept).toBe(true)
    expect(metrics.errorAfterMs).toBeNull()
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

// A grid a little more than a quarter beat off a clear kick sits nearer the offbeat than the
// kick, and the audit folds at a quarter beat, so it cannot tell the two apart: Auto moved such
// grids onto the offbeat and saved them half a beat off (212 ms at 140, 233 ms at 128). A wrongly
// aligned track ruins a set, so whatever Auto does here it may never save a grid further from
// the kicks than the one it had.
describe('a grid shifted a little past a quarter beat', () => {
  const VARIANTS = [
    { zones: true, caller: 'batch' },
    { zones: true, caller: 'editor' },
    { zones: false, caller: 'batch' },
    { zones: false, caller: 'editor' },
    { zones: false, caller: 'editor', atMs: 60000 },
  ] as const
  const shifted = (bpm: number, ms: number) =>
    recipe(
      { kind: 'shifted', ms },
      {
        bpm,
        sections: [
          { kind: 'kicks', bars: 16 },
          { kind: 'drop', bars: 32 },
          { kind: 'outro', bars: 16 },
        ],
      },
    )

  for (const bpm of [128, 140]) {
    const quarter = 60000 / bpm / 4
    const track = synthTrack(shifted(bpm, 0))

    it(`never saves it further from the kicks at ${bpm} BPM, late or early`, async () => {
      for (const past of [2, 4, 8])
        for (const sign of [1, -1]) {
          const ms = sign * Math.round(quarter + past)
          for (const variant of VARIANTS) {
            const metrics = await runGrid(track, shifted(bpm, ms), variant)
            const where = `${ms} ms, ${JSON.stringify(variant)}`
            expect(metrics.before, where).toBe('shifted')
            expect(metrics.savedWorse, where).toBe(false)
            if (metrics.outcome === 'saved')
              expect(metrics.errorAfterMs?.p90, where).toBeLessThan(metrics.errorBeforeMs?.p90 ?? 0)
          }
        }
    })

    it(`still brings a grid a little short of a quarter beat onto the kick at ${bpm} BPM`, async () => {
      for (const sign of [1, -1]) {
        const ms = sign * Math.round(quarter - 8)
        for (const variant of VARIANTS) {
          const metrics = await runGrid(track, shifted(bpm, ms), variant)
          const where = `${ms} ms, ${JSON.stringify(variant)}`
          expect(metrics.outcome, where).toBe('saved')
          expect(metrics.errorAfterMs?.p90, where).toBeLessThan(3)
        }
      }
    })
  }
})

// The bench runs the grid with each engine: the fit is the engine's, as its data rides on it,
// while the decode and the audits are the audio's alone and are shared.
describe('runGrid with a grid engine', () => {
  const bpm = 128
  const threeEighths = Math.round((3 / 8) * (60000 / bpm))
  const across = recipe(
    { kind: 'shifted', ms: threeEighths },
    {
      bpm,
      sections: [
        { kind: 'kicks', bars: 16 },
        { kind: 'drop', bars: 32 },
        { kind: 'outro', bars: 16 },
      ],
    },
  )
  const track = synthTrack(across)

  // In front of the DJ the engine's word lays the grid on the beat it hears, across the
  // program's lines; a batch nobody watches leaves it for review instead, for the editor.
  it('saves a grid 3/8 of a beat off on the beat the engine hears from the editor, and the batch leaves it', async () => {
    const editor = await runGrid(
      track,
      across,
      { zones: false, caller: 'editor', atMs: 0 },
      fixtureGridEngine,
    )
    expect(editor.outcome).toBe('saved')
    expect(editor.errorAfterMs?.p90).toBeLessThan(3)
    const batch = await runGrid(track, across, { zones: false, caller: 'batch' }, fixtureGridEngine)
    expect(batch.outcome).toBe('review')
    expect(batch.review).toBe('editor')
    expect(batch.kept).toBe(true)
    expect(batch.errorAfterMs).toBeNull()
  })

  it('hears a track once for each grid engine, whatever the passes', async () => {
    const counted = (): GridEngine => ({ ...basicGridEngine, measure: vi.fn(() => undefined) })
    const one = counted()
    const other = counted()
    for (const caller of ['batch', 'editor'] as const) {
      await runGrid(lateTrack, late, { zones: true, caller }, one)
      await runGrid(lateTrack, late, { zones: false, caller }, one)
    }
    await runGrid(lateTrack, late, { zones: true, caller: 'batch' }, other)
    expect(one.measure).toHaveBeenCalledTimes(1)
    expect(other.measure).toHaveBeenCalledTimes(1)
  })

  it('gives the same figures with the public grid engine named as with none', async () => {
    for (const caller of ['batch', 'editor'] as const)
      expect(await runGrid(lateTrack, late, { zones: true, caller }, basicGridEngine)).toEqual(
        await runGrid(lateTrack, late, { zones: true, caller }),
      )
  })
})
