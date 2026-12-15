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

const twoTempos: Recipe = recipe({ tempo: [{ kind: 'zone', fromBar: 8, bpm: 124 }] })
const drifting: Recipe = recipe({ tempo: [{ kind: 'drift', msPerMinute: 40 }] })

const gridFor = (r: Recipe, alteration: GridAlteration) => {
  const { truth } = synthTrack(r)
  return { truth, program: programGridOf(truth, alteration) }
}

const nearest = <T extends { ms: number }>(beats: T[], ms: number): T =>
  beats.reduce((best, b) => (Math.abs(b.ms - ms) < Math.abs(best.ms - ms) ? b : best))

describe('programGridOf', () => {
  it.each([recipe(), twoTempos])(
    'an exact grid sits on every true beat with the same number, so Auto has nothing to fix',
    (r) => {
      const { truth, program } = gridFor(r, { kind: 'exact' })
      for (const beat of truth.beats) {
        const found = nearest(program.beats, beat.ms)
        expect(Math.abs(found.ms - beat.ms)).toBeLessThanOrEqual(0.5)
        expect(found.beat).toBe(beat.beat)
      }
    },
  )

  it('keeps the true beat numbers after a pickup, since the first beat is not a downbeat', () => {
    const { truth, program } = gridFor(recipe({ pickupBeats: 2 }), { kind: 'exact' })
    expect(truth.beats[0].beat).toBe(3)
    expect(nearest(program.beats, truth.beats[0].ms).beat).toBe(3)
  })

  it('shifted moves every beat by the same amount, the error a late analysis leaves', () => {
    const { truth, program } = gridFor(twoTempos, { kind: 'shifted', ms: 15 })
    for (const beat of truth.beats) {
      expect(nearest(program.beats, beat.ms + 15).ms - (beat.ms + 15)).toBeCloseTo(0, 0)
    }
    expect(nearest(program.beats, truth.beats[0].ms).ms - truth.beats[0].ms).toBeCloseTo(15, 0)
  })

  it('halfBeat puts every beat midway between true beats, the classic half-period error', () => {
    const { truth, program } = gridFor(twoTempos, { kind: 'halfBeat' })
    const first = program.beats.findIndex((b) => b.ms > truth.beats[0].ms)
    const period = 60000 / 128
    expect(program.beats[first].ms - truth.beats[0].ms).toBeCloseTo(period / 2, 0)
    for (const beat of program.beats.slice(first, 20)) {
      const gap = Math.abs(nearest(truth.beats, beat.ms).ms - beat.ms)
      expect(gap).toBeGreaterThan(period / 2 - 3)
    }
  })

  it.each([2, 3, 4] as const)(
    'barOn %i keeps the instants but counts the true downbeat as that beat of the bar',
    (n) => {
      const { truth, program } = gridFor(twoTempos, { kind: 'barOn', beat: n })
      for (const beat of truth.beats) {
        const found = nearest(program.beats, beat.ms)
        expect(Math.abs(found.ms - beat.ms)).toBeLessThanOrEqual(0.5)
        if (beat.beat === 1) expect(found.beat).toBe(n)
      }
    },
  )

  it('tempoTimes 0.5 halves the beats and the survivors are true beats', () => {
    const { truth, program } = gridFor(recipe(), { kind: 'tempoTimes', factor: 0.5 })
    const all = programGridOf(truth, { kind: 'exact' }).beats
    expect(Math.abs(program.beats.length - all.length / 2)).toBeLessThanOrEqual(1)
    for (const beat of program.beats) {
      expect(Math.abs(nearest(truth.beats, beat.ms).ms - beat.ms)).toBeLessThanOrEqual(0.5)
    }
  })

  it('singleTempo on a drifting truth is one zone with the first beat in place', () => {
    const { truth, program } = gridFor(drifting, { kind: 'singleTempo' })
    expect(program.grid.zones ?? []).toHaveLength(0)
    expect(
      Math.abs(nearest(program.beats, truth.beats[0].ms).ms - truth.beats[0].ms),
    ).toBeLessThanOrEqual(0.5)
  })

  it('singleTempo flattens a tempo change, so the beats far from the first stop matching', () => {
    const { truth, program } = gridFor(twoTempos, { kind: 'singleTempo' })
    expect(program.grid.zones ?? []).toHaveLength(0)
    expect(
      Math.abs(nearest(program.beats, truth.beats[0].ms).ms - truth.beats[0].ms),
    ).toBeLessThanOrEqual(0.5)
    const middle = program.beats[Math.floor(program.beats.length * 0.6)]
    expect(Math.abs(nearest(truth.beats, middle.ms).ms - middle.ms)).toBeGreaterThan(5)
  })
})
