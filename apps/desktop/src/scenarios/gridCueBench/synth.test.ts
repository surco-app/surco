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

// Four cascaded one-pole filters at 150 Hz: what a bass drum and a bass line leave behind.
function lowBand(pcm: Float32Array): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * 150) / 44100)
  const state = [0, 0, 0, 0]
  return pcm.map((sample) => {
    let x = sample
    for (let s = 0; s < 4; s++) {
      state[s] += a * (x - state[s])
      x = state[s]
    }
    return x
  })
}

const energy = (pcm: Float32Array, fromMs = 0, toMs = Infinity): number => {
  const from = Math.round((fromMs * 44100) / 1000)
  const to = Math.min(pcm.length, Math.round((toMs * 44100) / 1000))
  let sum = 0
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i]
  return sum
}

const lowEnergy = (pcm: Float32Array) => energy(lowBand(pcm))

// Energy in the 20 ms after a moment minus the 20 ms before it.
const energyRise = (pcm: Float32Array, ms: number) =>
  energy(pcm, ms, ms + 20) - energy(pcm, ms - 20, ms)

// Loudest sample in the 20 ms after a moment: how hard the bass line hits there.
const peakWithin = (pcm: Float32Array, ms: number) => {
  let peak = 0
  for (let i = Math.round((ms * 44100) / 1000); i < ((ms + 20) * 44100) / 1000; i++)
    peak = Math.max(peak, Math.abs(pcm[i]))
  return peak
}

// The jump between consecutive samples at a moment: a struck instrument starts with one.
const stepAt = (pcm: Float32Array, ms: number) => {
  const i = Math.round((ms * 44100) / 1000)
  return Math.abs(pcm[i] - pcm[i - 1])
}

function firstJumpMs(pcm: Float32Array, fromMs: number, toMs: number, threshold: number): number {
  for (let i = Math.round((fromMs * 44100) / 1000); i < (toMs * 44100) / 1000; i++)
    if (Math.abs(pcm[i] - pcm[i - 1]) > threshold) return (i * 1000) / 44100
  throw new Error('no onset found')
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
    const both = synthTrack(
      recipe({
        sections: [
          { kind: 'kicks', bars: 4 },
          { kind: 'break', bars: 4 },
        ],
      }),
    )
    const low = lowBand(both.pcm)
    const rises = both.truth.beats.map((beat) => energyRise(low, beat.ms))
    expect(Math.max(...rises.slice(16))).toBeLessThan(0.01 * Math.min(...rises.slice(1, 16)))
    const breakFrom = both.truth.sections[1].fromMs
    const padEnergy = energy(both.pcm, breakFrom, breakFrom + 1000)
    expect(padEnergy).toBeGreaterThan(500)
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

  // A pad of a few voices whose beating repeats every half second is a metronome: in every
  // kickless stretch it hands the grid detector a pulse no real pad has. The rises of its energy
  // in 10 ms windows must not repeat at any lag a beat or a bar could have. The old chord of
  // 220/262/330 Hz peaked at 0.99 (lag 500 ms); the detuned pad stays near 0.2.
  it('gives a pad no pulse a grid detector could lock on', () => {
    const { pcm } = synthTrack(recipe({ sections: [{ kind: 'pads', bars: 35 }] }))
    const window = 441
    const energies: number[] = []
    for (let i = 0; i + window <= pcm.length; i += window) {
      let sum = 0
      for (let j = i; j < i + window; j++) sum += pcm[j] * pcm[j]
      energies.push(sum)
    }
    const rises = energies.slice(1).map((e, i) => Math.max(0, e - energies[i]))
    const mean = rises.reduce((a, b) => a + b, 0) / rises.length
    const centred = rises.map((r) => r - mean)
    const variance = centred.reduce((a, b) => a + b * b, 0)
    let peak = 0
    for (let lag = 20; lag <= 200; lag++) {
      let sum = 0
      for (let i = 0; i + lag < centred.length; i++) sum += centred[i] * centred[i + lag]
      peak = Math.max(peak, sum / variance)
    }
    expect(peak).toBeLessThan(0.4)
  })

  // Each section used to fade its pad in and out on its own, leaving a 20 ms notch on the
  // downbeat between two pad sections: an onset on the 1 that no real pad has. Two sections at
  // the same pad level must sound as one.
  it('runs the pad through a boundary between pad sections without a dip', () => {
    const split = synthTrack(
      recipe({
        sections: [
          { kind: 'pads', bars: 4 },
          { kind: 'break', bars: 4 },
        ],
      }),
    )
    const whole = synthTrack(recipe({ sections: [{ kind: 'pads', bars: 8 }] }))
    const at = Math.round((split.truth.sections[1].fromMs * 44100) / 1000)
    const around = (pcm: Float32Array) => Array.from(pcm.slice(at - 2205, at + 2205))
    expect(around(split.pcm)).toEqual(around(whole.pcm))
  })

  // A drop carries the pad lower than a break, so the pad jumped from one level to the other on
  // the break's first sample: a step of energy on the 1 where nothing but the pad sounds, an
  // onset no real pad has. It must ramp there from the level it had.
  it('ramps the pad from one level to the next where two pad sections meet', () => {
    const split = synthTrack(
      recipe({
        sections: [
          { kind: 'drop', bars: 4 },
          { kind: 'break', bars: 4 },
        ],
      }),
    )
    const whole = synthTrack(recipe({ sections: [{ kind: 'pads', bars: 8 }] }))
    const at = Math.round((split.truth.sections[1].fromMs * 44100) / 1000)
    const rms = (pcm: Float32Array, fromMs: number, toMs: number) => {
      const part = pcm.slice(at + Math.round(fromMs * 44.1), at + Math.round(toMs * 44.1))
      return Math.sqrt(part.reduce((sum, x) => sum + x * x, 0) / part.length)
    }
    const level = (fromMs: number, toMs: number) =>
      rms(split.pcm, fromMs, toMs) / rms(whole.pcm, fromMs, toMs)
    expect(level(0, 1)).toBeLessThan(0.6 * level(15, 25))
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

  describe('keeps the truth in step with the audio', () => {
    const period = (bpm: number) => 60000 / bpm
    const gapsOf = (r: Recipe) => {
      const { beats } = synthTrack(r).truth
      return beats.slice(1).map((b, i) => b.ms - beats[i].ms)
    }
    const kicks = (bars: number) => [{ kind: 'kicks', bars }] satisfies Section[]

    it('tightens every beat through a ramp and holds the target tempo after it', () => {
      const r = recipe({
        sections: kicks(16),
        tempo: [{ kind: 'ramp', fromBar: 4, toBar: 8, toBpm: 160 }],
      })
      const gaps = gapsOf(r)
      expect(gaps[15]).toBeCloseTo(period(140), 6)
      expect(gaps[16]).toBeCloseTo(period(140), 6)
      for (let i = 17; i < 32; i++) expect(gaps[i]).toBeLessThan(gaps[i - 1])
      expect(gaps[31]).toBeGreaterThan(period(160))
      for (let i = 32; i < 63; i++) expect(gaps[i]).toBeCloseTo(period(160), 6)
    })

    it('lists a zone for each bar of a ramp at the tempo that bar has', () => {
      const r = recipe({
        sections: kicks(16),
        tempo: [{ kind: 'ramp', fromBar: 4, toBar: 8, toBpm: 160 }],
      })
      const { zones, beats } = synthTrack(r).truth
      const ramp = zones.filter((z) => z.fromMs >= beats[16].ms)
      expect(ramp.map((z) => z.bpm)).toEqual([140, 145, 150, 155, 160])
      for (const [i, z] of ramp.entries()) expect(z.fromMs).toBeCloseTo(beats[16 + 4 * i].ms, 6)
    })

    it('numbers beats 1 to the bar length even when the pickup is longer than the bar', () => {
      const numbers = synthTrack(recipe({ sections: kicks(2), pickupBeats: 5 })).truth.beats.map(
        (b) => b.beat,
      )
      expect(numbers.slice(0, 6)).toEqual([4, 1, 2, 3, 4, 1])
      expect(Math.min(...numbers)).toBe(1)
    })

    it('starts a new zone at a splice and reflects drift in the zone tempo', () => {
      const spliced = synthTrack(
        recipe({ sections: kicks(16), tempo: [{ kind: 'splice', atBar: 8, ms: 12 }] }),
      ).truth
      expect(spliced.zones).toHaveLength(2)
      expect(spliced.zones[1].bpm).toBeCloseTo(140, 9)
      expect(spliced.zones[1].fromMs).toBeCloseTo(spliced.beats[32].ms, 6)
      const drifting = synthTrack(
        recipe({ sections: kicks(16), tempo: [{ kind: 'drift', msPerMinute: 600 }] }),
      ).truth
      const real = 60000 / (drifting.beats[1].ms - drifting.beats[0].ms)
      expect(drifting.zones[0].bpm).toBeCloseTo(real, 9)
      expect(drifting.zones[0].bpm).toBeLessThan(140)
    })

    it('keeps a splice exactly its milliseconds when drift is on too', () => {
      const drift = { kind: 'drift', msPerMinute: 600 } as const
      const withoutSplice = synthTrack(recipe({ sections: kicks(16), tempo: [drift] })).truth.beats
      const withSplice = synthTrack(
        recipe({ sections: kicks(16), tempo: [drift, { kind: 'splice', atBar: 8, ms: 12 }] }),
      ).truth.beats
      expect(withSplice[31].ms).toBeCloseTo(withoutSplice[31].ms, 9)
      expect(withSplice[32].ms - withoutSplice[32].ms).toBeCloseTo(12, 9)
      expect(withSplice[63].ms - withoutSplice[63].ms).toBeCloseTo(12, 9)
    })

    it('composes a zone and a later splice instead of letting one override the other', () => {
      const zone = { kind: 'zone', fromBar: 4, bpm: 150 } as const
      const alone = synthTrack(recipe({ sections: kicks(16), tempo: [zone] })).truth.beats
      const both = synthTrack(
        recipe({ sections: kicks(16), tempo: [zone, { kind: 'splice', atBar: 8, ms: 10 }] }),
      ).truth.beats
      expect(both[20].ms - alone[20].ms).toBeCloseTo(0, 9)
      expect(both[31].ms - alone[31].ms).toBeCloseTo(0, 9)
      expect(both[32].ms - alone[32].ms).toBeCloseTo(10, 9)
      expect(both[33].ms - both[32].ms).toBeCloseTo(period(150), 9)
    })

    it('starts a ramp from the tempo a zone before it left', () => {
      const gaps = gapsOf(
        recipe({
          sections: kicks(16),
          tempo: [
            { kind: 'zone', fromBar: 2, bpm: 120 },
            { kind: 'ramp', fromBar: 4, toBar: 8, toBpm: 160 },
          ],
        }),
      )
      expect(gaps[16]).toBeCloseTo(period(120), 6)
    })

    it('places the sixteenths of the beat before a splice without stretching them', () => {
      const track = synthTrack(
        recipe({
          sections: kicks(4),
          percussion: { denseOffKick: true },
          tempo: [{ kind: 'splice', atBar: 2, ms: 40 }],
        }),
      )
      const p = period(140)
      const beforeSplice = track.truth.beats[7].ms
      expect(stepAt(track.pcm, beforeSplice + p / 2)).toBeGreaterThan(0.25)
      expect(track.truth.beats[8].ms - beforeSplice).toBeCloseTo(p + 40, 6)
    })
  })

  it('never clips: the loudest sample of a drop-heavy track stays within full scale', () => {
    const track = synthTrack(
      recipe({
        sections: [{ kind: 'drop', bars: 16 }],
        percussion: { denseOffKick: true, sixteenthHats: true, offbeatBass: true },
      }),
    )
    expect(track.pcm.reduce((peak, s) => Math.max(peak, Math.abs(s)), 0)).toBeLessThanOrEqual(1)
  })

  describe('percussion options', () => {
    it('puts a bass line well above the kick a sixteenth after it for lateBassLouder', () => {
      const track = synthTrack(
        recipe({ sections: [{ kind: 'kicks', bars: 8 }], percussion: { lateBassLouder: true } }),
      )
      const sixteenth = 60000 / 140 / 4
      for (const beat of track.truth.beats.slice(2)) {
        expect(peakWithin(track.pcm, beat.ms + sixteenth)).toBeGreaterThan(
          1.5 * peakWithin(track.pcm, beat.ms),
        )
      }
    })

    it('puts kick-shaped onsets off the beat and off the half beat for denseOffKick', () => {
      const dense = synthTrack(
        recipe({ sections: [{ kind: 'kicks', bars: 4 }], percussion: { denseOffKick: true } }),
      )
      const plain = synthTrack(recipe({ sections: [{ kind: 'kicks', bars: 4 }] }))
      const p = 60000 / 140
      for (const beat of dense.truth.beats.slice(1, 12)) {
        for (const fraction of [0.25, 0.75]) {
          const ms = beat.ms + fraction * p
          expect(stepAt(dense.pcm, ms)).toBeGreaterThan(0.25)
          expect(stepAt(plain.pcm, ms)).toBeLessThan(0.2)
        }
      }
    })

    it('delays the odd sixteenth hats by the given share of a sixteenth for shuffle', () => {
      const build = {
        bpm: 120,
        firstBeatMs: 0,
        sections: [{ kind: 'build', bars: 2 }] satisfies Section[],
      }
      const straight = synthTrack(recipe({ ...build }))
      const swung = synthTrack(recipe({ ...build, percussion: { shuffle: 0.2 } }))
      const sixteenth = 125
      const lastBeat = straight.truth.beats[7].ms
      const onset = (track: typeof straight, fraction: number) =>
        firstJumpMs(
          track.pcm,
          lastBeat + fraction * sixteenth * 4 - 2,
          lastBeat + fraction * sixteenth * 4 + 60,
          0.04,
        )
      expect(onset(swung, 0.25) - onset(straight, 0.25)).toBeCloseTo(0.2 * sixteenth, 0)
      expect(onset(swung, 0.5) - onset(straight, 0.5)).toBeCloseTo(0, 1)
      expect(onset(swung, 0.75) - onset(straight, 0.75)).toBeCloseTo(0.2 * sixteenth, 0)
    })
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
