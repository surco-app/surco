import { describe, expect, it } from 'vitest'
import type { Recipe, Section } from './recipe'
import { synthTrack, toDetectorRate } from './synth'

const recipe = (over: Partial<Recipe> & { sections: Section[] }): Recipe => ({
  id: 'test',
  bpm: 140,
  firstBeatMs: 250,
  programGrid: { kind: 'exact' },
  expect: { before: 'fine', outcome: 'untouched' },
  ...over,
})

// The sample with the biggest jump in energy around a moment: where a detector hears an onset.
function riseMs(pcm: Float32Array, rate: number, aroundMs: number, windowMs = 5): number {
  const from = Math.max(1, Math.round(((aroundMs - windowMs) * rate) / 1000))
  const to = Math.min(pcm.length - 1, Math.round(((aroundMs + windowMs) * rate) / 1000))
  let best = from
  let bestRise = -Infinity
  for (let i = from; i <= to; i++) {
    const rise = pcm[i] * pcm[i] - pcm[i - 1] * pcm[i - 1]
    if (rise > bestRise) {
      bestRise = rise
      best = i
    }
  }
  return (best * 1000) / rate
}

// Energy below 150 Hz through four cascaded one-pole filters.
function lowEnergy(pcm: Float32Array): number {
  const a = 1 - Math.exp((-2 * Math.PI * 150) / 44100)
  const state = [0, 0, 0, 0]
  let energy = 0
  for (let i = 0; i < pcm.length; i++) {
    let x = pcm[i]
    for (let s = 0; s < 4; s++) {
      state[s] += a * (x - state[s])
      x = state[s]
    }
    energy += x * x
  }
  return energy
}

const bytes = (pcm: Float32Array) => Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)

describe('synthTrack', () => {
  it('is the same track for the same seed', () => {
    const r = recipe({ sections: [{ kind: 'kicks', bars: 8 }], seed: 7 })
    expect(bytes(synthTrack(r).pcm).equals(bytes(synthTrack(r).pcm))).toBe(true)
    const other = synthTrack({ ...r, seed: 8 }).pcm
    expect(bytes(synthTrack(r).pcm).equals(bytes(other))).toBe(false)
  })

  it('puts every kick where the truth says', () => {
    const track = synthTrack(recipe({ sections: [{ kind: 'kicks', bars: 32 }] }))
    expect(track.truth.beats).toHaveLength(128)
    expect(track.truth.beats[0].ms).toBeCloseTo(250, 6)
    for (const beat of track.truth.beats) {
      expect(Math.abs(riseMs(track.pcm, 44100, beat.ms) - beat.ms)).toBeLessThanOrEqual(1)
    }
  })

  it('numbers the beats by the meter', () => {
    const numbers = (r: Partial<Recipe>) =>
      synthTrack(recipe({ sections: [{ kind: 'kicks', bars: 2 }], ...r })).truth.beats.map(
        (b) => b.beat,
      )
    expect(numbers({})).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
    expect(numbers({ meter: '3/4' })).toEqual([1, 2, 3, 1, 2, 3])
    expect(numbers({ pickupBeats: 2 }).slice(0, 6)).toEqual([3, 4, 1, 2, 3, 4])
  })

  it('keeps a break free of kicks and a silence free of sound', () => {
    const kicks = synthTrack(recipe({ sections: [{ kind: 'kicks', bars: 8 }] })).pcm
    const brk = synthTrack(recipe({ sections: [{ kind: 'break', bars: 8 }] })).pcm
    expect(lowEnergy(brk)).toBeLessThan(0.05 * lowEnergy(kicks))
    const mixed = synthTrack(
      recipe({
        sections: [
          { kind: 'kicks', bars: 4 },
          { kind: 'silence', bars: 4 },
        ],
      }),
    )
    const [, silence] = mixed.truth.sections
    const from = Math.ceil((silence.fromMs * 44100) / 1000)
    expect(mixed.pcm.slice(from).every((s) => s === 0)).toBe(true)
  })

  it('says where the sound starts and ends', () => {
    const track = synthTrack(
      recipe({
        firstBeatMs: 0,
        sections: [{ kind: 'kicks', bars: 8 }],
        leadSilenceMs: 5000,
        tailSilenceMs: 3000,
      }),
    )
    expect(track.truth.soundFromMs).toBeCloseTo(5000, 0)
    expect(
      Math.abs(track.truth.soundUntilMs - (track.truth.durationMs - 3000)),
    ).toBeLessThanOrEqual(1)
    expect(track.pcm.slice(0, Math.floor(5 * 44100) - 1).every((s) => s === 0)).toBe(true)
    expect(
      track.pcm
        .slice(Math.ceil(((track.truth.durationMs - 3000) * 44100) / 1000))
        .every((s) => s === 0),
    ).toBe(true)
  })

  it('marks a drop on beat 1 of each drop section', () => {
    const track = synthTrack(
      recipe({
        sections: [
          { kind: 'kicks', bars: 4 },
          { kind: 'drop', bars: 8 },
          { kind: 'break', bars: 4 },
          { kind: 'drop', bars: 8 },
        ],
        pickupBeats: 1,
      }),
    )
    expect(track.truth.drops).toHaveLength(2)
    for (const drop of track.truth.drops) {
      const beat = track.truth.beats.find((b) => Math.abs(b.ms - drop) < 1e-6)
      expect(beat?.beat).toBe(1)
    }
  })

  describe('moves the truth with the tempo', () => {
    const base = { sections: [{ kind: 'kicks', bars: 32 }] satisfies Section[] }
    const gaps = (r: Recipe) => {
      const { beats } = synthTrack(r).truth
      return beats.slice(1).map((b, i) => b.ms - beats[i].ms)
    }

    it('changes the period from the bar of a zone and lists it', () => {
      const r = recipe({ ...base, tempo: [{ kind: 'zone', fromBar: 16, bpm: 150 }] })
      const track = synthTrack(r)
      const g = gaps(r)
      expect(g[10]).toBeCloseTo(60000 / 140, 6)
      expect(g[16 * 4 + 4]).toBeCloseTo(60000 / 150, 6)
      expect(track.truth.zones.map((z) => z.bpm)).toEqual([140, 150])
      expect(track.truth.zones[1].fromMs).toBeCloseTo(track.truth.beats[64].ms, 6)
      const late = track.truth.beats[100]
      expect(Math.abs(riseMs(track.pcm, 44100, late.ms) - late.ms)).toBeLessThanOrEqual(1)
    })

    it('shifts every beat after a splice by its milliseconds', () => {
      const plain = synthTrack(recipe(base))
      const spliced = synthTrack(recipe({ ...base, tempo: [{ kind: 'splice', atBar: 8, ms: 12 }] }))
      expect(spliced.truth.beats[31].ms).toBeCloseTo(plain.truth.beats[31].ms, 6)
      expect(spliced.truth.beats[32].ms - plain.truth.beats[32].ms).toBeCloseTo(12, 6)
      expect(spliced.truth.beats[127].ms - plain.truth.beats[127].ms).toBeCloseTo(12, 6)
      const beat = spliced.truth.beats[100]
      expect(Math.abs(riseMs(spliced.pcm, 44100, beat.ms) - beat.ms)).toBeLessThanOrEqual(1)
    })

    it('drifts the last beat of a five minute track by 30 ms at 6 ms a minute', () => {
      const long = { sections: [{ kind: 'kicks', bars: 150 }] satisfies Section[], bpm: 120 }
      const fixed = synthTrack(recipe(long)).truth.beats
      const drifting = synthTrack(recipe({ ...long, tempo: [{ kind: 'drift', msPerMinute: 6 }] }))
        .truth.beats
      const last = fixed.length - 1
      expect(drifting[last].ms - fixed[last].ms).toBeGreaterThan(29)
      expect(drifting[last].ms - fixed[last].ms).toBeLessThan(31)
      expect(drifting[0].ms).toBeCloseTo(fixed[0].ms, 6)
    })
  })

  it('reaches the last bar of a ramp at its target tempo', () => {
    const r = recipe({
      sections: [{ kind: 'kicks', bars: 16 }],
      tempo: [{ kind: 'ramp', fromBar: 4, toBar: 8, toBpm: 160 }],
    })
    const { beats } = synthTrack(r).truth
    expect(beats[12].ms - beats[11].ms).toBeLessThan(60000 / 140)
    expect(beats[40].ms - beats[39].ms).toBeCloseTo(60000 / 160, 6)
  })
})

describe('toDetectorRate', () => {
  it('keeps the kick onsets when resampled', () => {
    const track = synthTrack(recipe({ sections: [{ kind: 'kicks', bars: 16 }] }))
    const low = toDetectorRate(track.pcm)
    expect(low.length).toBe(Math.floor(track.pcm.length / 4))
    for (const beat of track.truth.beats) {
      expect(Math.abs(riseMs(low, 11025, beat.ms) - beat.ms)).toBeLessThanOrEqual(1)
    }
  })
})
