import { describe, expect, it } from 'vitest'
import { programGridOf } from './programGrid'
import type { GridAlteration, Recipe } from './recipe'
import { synthTrack } from './synth'

const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: 'test',
  bpm: 128,
  firstBeatMs: 500,
  sections: [{ kind: 'kicks', bars: 16 }],
  programGrid: { kind: 'exact' },
  expect: { before: 'fine', outcome: 'untouched' },
  ...over,
})

const recipes: Record<string, Recipe> = {
  steady: recipe(),
  zone: recipe({ tempo: [{ kind: 'zone', fromBar: 8, bpm: 124 }] }),
  ramp: recipe({ tempo: [{ kind: 'ramp', fromBar: 2, toBar: 10, toBpm: 140 }] }),
  splice: recipe({ tempo: [{ kind: 'splice', atBar: 6, ms: 37 }] }),
  drift: recipe({ tempo: [{ kind: 'drift', msPerMinute: 40 }] }),
  pickup: recipe({ pickupBeats: 2 }),
}
const names = Object.keys(recipes)

const build = (name: string, alteration: GridAlteration) => {
  const { truth } = synthTrack(recipes[name])
  return { truth, program: programGridOf(truth, alteration, recipes[name].bpm) }
}

// The grid also extends backwards to the start of the file; those beats have no true
// counterpart, so comparisons start at the first beat that does.
const from = (beats: { ms: number; beat: number }[], ms: number) =>
  beats.filter((b) => b.ms >= ms - 0.5)

const localPeriod = (beats: { ms: number }[], i: number) =>
  i + 1 < beats.length ? beats[i + 1].ms - beats[i].ms : beats[i].ms - beats[i - 1].ms

describe('programGridOf', () => {
  it.each(names)(
    'exact on %s lands on every true beat with its number and adds none, so Auto has nothing to fix',
    (name) => {
      const { truth, program } = build(name, { kind: 'exact' })
      const beats = from(program.beats, truth.beats[0].ms)
      expect(beats).toHaveLength(truth.beats.length)
      truth.beats.forEach((t, i) => {
        expect(beats[i].ms).toBeCloseTo(t.ms, 0)
        expect(Math.abs(beats[i].ms - t.ms)).toBeLessThanOrEqual(0.5)
        expect(beats[i].beat).toBe(t.beat)
      })
    },
  )

  it.each(names)(
    'shifted on %s moves every beat by the stated amount and keeps the numbers',
    (name) => {
      const { truth, program } = build(name, { kind: 'shifted', ms: 15 })
      const beats = from(program.beats, truth.beats[0].ms + 15)
      expect(beats).toHaveLength(truth.beats.length)
      truth.beats.forEach((t, i) => {
        expect(Math.abs(beats[i].ms - (t.ms + 15))).toBeLessThanOrEqual(0.5)
        expect(beats[i].beat).toBe(t.beat)
      })
    },
  )

  it.each(names)(
    'halfBeat on %s sits half a local period after every true beat, in every zone',
    (name) => {
      const { truth, program } = build(name, { kind: 'halfBeat' })
      const beats = from(program.beats, truth.beats[0].ms)
      expect(beats).toHaveLength(truth.beats.length)
      truth.beats.forEach((t, i) => {
        expect(
          Math.abs(beats[i].ms - (t.ms + localPeriod(truth.beats, i) / 2)),
        ).toBeLessThanOrEqual(0.5)
        expect(beats[i].beat).toBe(t.beat)
      })
    },
  )

  it.each([2, 3, 4] as const)(
    'barOn %i keeps the instants and counts the true downbeat as that beat, all four numbers',
    (n) => {
      const { truth, program } = build('zone', { kind: 'barOn', beat: n })
      const beats = from(program.beats, truth.beats[0].ms)
      expect(beats).toHaveLength(truth.beats.length)
      truth.beats.forEach((t, i) => {
        expect(Math.abs(beats[i].ms - t.ms)).toBeLessThanOrEqual(0.5)
        expect(beats[i].beat).toBe(((t.beat - 1 + n - 1) % 4) + 1)
      })
    },
  )

  it.each(['zone', 'ramp', 'splice'])(
    'tempoTimes 0.5 on %s keeps every second true beat and counts them as its own beats',
    (name) => {
      const { truth, program } = build(name, { kind: 'tempoTimes', factor: 0.5 })
      const beats = from(program.beats, truth.beats[0].ms)
      expect(beats).toHaveLength(Math.ceil(truth.beats.length / 2))
      beats.forEach((b, j) => {
        expect(Math.abs(b.ms - truth.beats[2 * j].ms)).toBeLessThanOrEqual(0.5)
        expect(b.beat).toBe(((truth.beats[0].beat - 1 + j) % 4) + 1)
      })
    },
  )

  it.each(['zone', 'ramp', 'splice'])(
    'tempoTimes 2 on %s keeps every true beat and puts one between each pair',
    (name) => {
      const { truth, program } = build(name, { kind: 'tempoTimes', factor: 2 })
      const beats = from(program.beats, truth.beats[0].ms)
      expect(beats.length).toBeGreaterThanOrEqual(2 * truth.beats.length - 1)
      expect(beats.length).toBeLessThanOrEqual(2 * truth.beats.length)
      truth.beats.forEach((t, i) => {
        expect(Math.abs(beats[2 * i].ms - t.ms)).toBeLessThanOrEqual(0.5)
        if (i + 1 < truth.beats.length)
          expect(
            Math.abs(beats[2 * i + 1].ms - (t.ms + truth.beats[i + 1].ms) / 2),
          ).toBeLessThanOrEqual(0.5)
      })
      beats.forEach((b, j) => {
        expect(b.beat).toBe(((truth.beats[0].beat - 1 + j) % 4) + 1)
      })
    },
  )

  it('singleTempo on a drifting truth is one zone with the first beat in place', () => {
    const { truth, program } = build('drift', { kind: 'singleTempo' })
    expect(program.grid.zones ?? []).toHaveLength(0)
    const [first] = from(program.beats, truth.beats[0].ms)
    expect(Math.abs(first.ms - truth.beats[0].ms)).toBeLessThanOrEqual(0.5)
  })

  it('singleTempo flattens a tempo change, so the beats far from the first stop matching', () => {
    const { truth, program } = build('zone', { kind: 'singleTempo' })
    expect(program.grid.zones ?? []).toHaveLength(0)
    const beats = from(program.beats, truth.beats[0].ms)
    expect(Math.abs(beats[0].ms - truth.beats[0].ms)).toBeLessThanOrEqual(0.5)
    const at = Math.floor(beats.length * 0.6)
    expect(Math.abs(beats[at].ms - truth.beats[at].ms)).toBeGreaterThan(5)
  })

  // An analog master plays a hair off the tempo printed on the record, and the program's grid
  // holds the printed one: right at the first beat, then the audio walks away from it.
  it('nominalTempo on a drifting truth keeps the recipe tempo from the first true beat', () => {
    const { truth, program } = build('drift', { kind: 'nominalTempo' })
    expect(program.grid.zones ?? []).toHaveLength(0)
    const beats = from(program.beats, truth.beats[0].ms)
    const period = 60000 / recipes.drift.bpm
    truth.beats.forEach((t, i) => {
      expect(Math.abs(beats[i].ms - (truth.beats[0].ms + i * period))).toBeLessThanOrEqual(0.5)
      expect(beats[i].beat).toBe(t.beat)
    })
    const last = truth.beats.length - 1
    expect(Math.abs(beats[last].ms - truth.beats[last].ms)).toBeGreaterThan(5)
  })

  it('nominalTempo on a steady truth is the exact grid', () => {
    const { truth, program } = build('steady', { kind: 'nominalTempo' })
    const beats = from(program.beats, truth.beats[0].ms)
    truth.beats.forEach((t, i) => {
      expect(Math.abs(beats[i].ms - t.ms)).toBeLessThanOrEqual(0.5)
      expect(beats[i].beat).toBe(t.beat)
    })
  })
})
