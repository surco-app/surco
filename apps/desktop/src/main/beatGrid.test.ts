import { describe, expect, it } from 'vitest'
import { basicGridEngine } from '../shared/gridEngine/basic'
import type { GridEngine, GridMeasureInput } from '../shared/gridEngine/engine'
import { fixtureGridEngine } from '../shared/gridEngine/fixture'
import {
  auditGrid,
  fitBeatGrid,
  GRID_DETECTOR,
  numberedGrid,
  ownBeatGrid,
  provisionalGrid,
  REKORDBOX_BEAT_AFTER_RISE_MS,
  risesIn,
  risesOf,
} from './beatGrid'
import {
  addBass,
  addHat,
  addKick,
  hatNoise,
  SPIKE_BPM,
  SPIKE_FIRST_S,
  spikeAudio,
} from './spikeAudioFixture'
import { TEMPO_SAMPLE_RATE } from './tempo'

const SR = TEMPO_SAMPLE_RATE

function danceTrack(bpm: number, firstMs: number, seconds: number): Float32Array {
  const pcm = new Float32Array(SR * seconds)
  const period = 60 / bpm
  let noise = 1
  for (let i = 0; i < pcm.length; i++) {
    const t = i / SR - firstMs / 1000
    if (t < 0) continue
    const inBeat = t % period
    const kick = 0.6 * Math.sin(2 * Math.PI * 55 * inBeat) * Math.exp(-inBeat * 40)
    const swell =
      0.9 * Math.sin(2 * Math.PI * 80 * inBeat) * Math.exp(-((inBeat - 0.12) ** 2) * 300)
    const off = (inBeat + period / 2) % period
    noise = (noise * 16807) % 2147483647
    const hat = 0.15 * (noise / 2147483647 - 0.5) * Math.exp(-off * 120)
    pcm[i] = kick + swell + hat
  }
  return pcm
}

const phaseError = (fitMs: number, trueMs: number, bpm: number): number => {
  const period = 60000 / bpm
  const d = (((fitMs - trueMs) % period) + period) % period
  return Math.min(d, period - d)
}

// Jetlag (Alphazone Remix): the kick clicks on the beat inside a full mix, and a bass a sixteenth
// later rises more than the kick does.
function kickThenBass(bpm: number, firstMs: number, seconds: number): Float32Array {
  const period = 60 / bpm
  const pcm = new Float32Array(SR * seconds)
  let noise = 1
  for (let i = 0; i < pcm.length; i++) {
    noise = (noise * 16807) % 2147483647
    const white = noise / 2147483647 - 0.5
    const pad = 0.25 * Math.sin((2 * Math.PI * 300 * i) / SR)
    const t = i / SR - firstMs / 1000
    if (t < 0) {
      pcm[i] = pad
      continue
    }
    const inBeat = t % period
    const click = 0.5 * white * Math.exp(-inBeat * 400)
    const kick = 0.25 * Math.sin(2 * Math.PI * 60 * inBeat) * Math.exp(-inBeat * 20)
    const late = inBeat - period / 4
    const bass =
      late < 0
        ? 0
        : 0.8 * Math.sin(2 * Math.PI * 80 * late) * Math.min(1, late * 100) * Math.exp(-late * 10)
    pcm[i] = pad + click + kick + bass
  }
  return pcm
}

describe('fitBeatGrid', () => {
  it('puts the beat where the kick starts, not where its bass swells to the loudest point a tenth of a second later', () => {
    const fit = fitBeatGrid(danceTrack(140, 250, 90), SR)
    if (!fit) throw new Error('a steady kick must fit a grid')
    expect(fit.bpm).toBeCloseTo(140, 1)
    expect(phaseError(fit.firstMs, 250, 140)).toBeLessThan(5)
  })

  it('puts the beat on the hit, not on a louder bass that comes in just after it, where rekordbox and the eye both place it', () => {
    const bpm = 143.79
    const firstMs = 300
    const pcm = new Float32Array(SR * 90)
    const period = 60 / bpm
    let noise = 1
    for (let i = 0; i < pcm.length; i++) {
      noise = (noise * 16807) % 2147483647
      const white = noise / 2147483647 - 0.5
      const pad = 0.07 * Math.sin((2 * Math.PI * 300 * i) / SR)
      const t = i / SR - firstMs / 1000
      if (t < 0) {
        pcm[i] = pad
        continue
      }
      const inBeat = t % period
      const hit = 0.34 * white * Math.exp(-inBeat * 2.8)
      const late = inBeat - 0.05
      const bass = late < 0 || late > 0.2 ? 0 : 0.22 * Math.sin(2 * Math.PI * 55 * late)
      pcm[i] = pad + hit + bass
    }
    const fit = fitBeatGrid(pcm, SR)
    if (!fit) throw new Error('a steady hit must fit a grid')
    expect(fit.bpm).toBeCloseTo(bpm, 1)
    expect(phaseError(fit.firstMs, firstMs, bpm)).toBeLessThan(5)
  })

  it('puts the beat on the kick that clicks, not on a bass a sixteenth later that rises more than the kick does', () => {
    const fit = fitBeatGrid(kickThenBass(140, 190, 90), SR)
    if (!fit?.fine) throw new Error('a steady kick must fit a grid')
    expect(phaseError(fit.firstMs, 190, 140)).toBeLessThan(5)
    expect(fit.fine.length).toBeGreaterThan(20)
    for (const reading of fit.fine) expect(phaseError(reading.firstMs, 190, 140)).toBeLessThan(5)
  })

  it('marks the fit with the detector that heard it, so one kept from an older detector can be told apart', () => {
    expect(fitBeatGrid(kickThenBass(140, 190, 30), SR)?.detector).toBe(GRID_DETECTOR)
  })

  it('pins the tempo to a hundredth, so a cue 48 bars from the drop still lands on its beat', () => {
    const bpm = 147.76
    const fit = fitBeatGrid(danceTrack(bpm, 400, 180), SR)
    if (!fit) throw new Error('a steady kick must fit a grid')
    const beat = 400
    const truth = 400 + (beat * 60000) / bpm
    const fitted =
      fit.firstMs + (Math.round((truth - fit.firstMs) / (60000 / fit.bpm)) * 60000) / fit.bpm
    expect(Math.abs(fitted - truth)).toBeLessThan(10)
  })

  it('returns the first beat inside the first period, whatever the intro', () => {
    const fit = fitBeatGrid(danceTrack(130, 2000, 60), SR)
    if (!fit) throw new Error('a steady kick must fit a grid')
    expect(fit.firstMs).toBeGreaterThanOrEqual(0)
    expect(fit.firstMs).toBeLessThan(60000 / fit.bpm)
  })

  it('measures where the beat falls in each stretch of the track, so a spliced intro shows up even when the rest dominates the fit', () => {
    const intro = danceTrack(150, 250, 60)
    const rest = danceTrack(150, 275, 180)
    const pcm = new Float32Array(SR * 180)
    pcm.set(intro)
    pcm.set(rest.subarray(SR * 60), SR * 60)
    const fit = fitBeatGrid(pcm, SR)
    if (!fit?.phases) throw new Error('a steady kick must fit a grid with phases')
    const missAt = (ms: number, trueFirst: number) => {
      const phases = fit.phases ?? []
      const near = phases.reduce((a, b) => (Math.abs(b.ms - ms) < Math.abs(a.ms - ms) ? b : a))
      const truth = trueFirst + Math.round((ms - trueFirst) / 400) * 400
      const period = 60000 / fit.bpm
      const detected = near.firstMs + Math.round((truth - near.firstMs) / period) * period
      return Math.abs(detected - truth)
    }
    expect(missAt(20000, 250)).toBeLessThan(6)
    expect(missAt(150000, 275)).toBeLessThan(6)
  })

  it('leaves the silent stretches out of the phases, where there is no beat to place', () => {
    const pcm = new Float32Array(SR * 120)
    pcm.set(danceTrack(150, 250, 60).subarray(0, SR * 60), SR * 60)
    const fit = fitBeatGrid(pcm, SR)
    expect(fit?.phases?.every((p) => p.ms > 55000)).toBe(true)
  })

  it('fits nothing on silence rather than a confident-looking grid', () => {
    expect(fitBeatGrid(new Float32Array(SR * 30), SR)).toBeNull()
  })
})

// The app is built with an engine that may read more from the audio than the public detector does.
// The basic one reads nothing, and then the fit has to be exactly what this version kept, key for
// key: the cache compares fits and a stray key would have every track heard again.
describe('fitBeatGrid with a grid engine', () => {
  const pcm = kickThenBass(140, 190, 30)

  it('keeps no engineData key with the basic engine, and the same keys as before there was an engine', () => {
    const fit = fitBeatGrid(pcm, SR, basicGridEngine)
    expect(fit).not.toHaveProperty('engineData')
    expect(Object.keys(fit ?? {})).toEqual(['bpm', 'firstMs', 'phases', 'fine', 'detector'])
    expect(fitBeatGrid(pcm, SR)).toEqual(fit)
  })

  it('adds what an engine read to the fit and leaves the rest as the public detector heard it', () => {
    const plain = fitBeatGrid(pcm, SR, basicGridEngine)
    expect(fitBeatGrid(pcm, SR, fixtureGridEngine)).toEqual({ ...plain, engineData: { lays: 1 } })
  })

  it('hands the engine the bands it was cut into with their hop and sample rate, and the fit it read them on', () => {
    const inputs: GridMeasureInput[] = []
    const spy: GridEngine = {
      ...basicGridEngine,
      measure: (input) => {
        inputs.push(input)
        return undefined
      },
    }
    const fit = fitBeatGrid(pcm, SR, spy)
    expect(inputs).toHaveLength(1)
    const [input] = inputs
    expect(input.sampleRate).toBe(SR)
    expect(input.hop).toBeGreaterThan(0)
    expect(input.low.length).toBe(Math.floor(pcm.length / input.hop))
    expect(input.full.length).toBe(input.low.length)
    expect(input.fit).toEqual({ bpm: fit?.bpm, firstMs: fit?.firstMs, phases: fit?.phases })
  })

  // The engine is another module, out of the public tests' reach: one that fails leaves the fit
  // the public detector heard, so the track is still measured.
  it('keeps the public fit, with no engineData, when the engine fails', () => {
    const failing: GridEngine = {
      ...fixtureGridEngine,
      measure: () => {
        throw new Error('engine')
      },
    }
    expect(fitBeatGrid(pcm, SR, failing)).toEqual(fitBeatGrid(pcm, SR, basicGridEngine))
  })

  // A fit kept on disk is heard again to add what the engine reads, and taken only when it is the
  // one kept but for that: the same audio has to give the same fit, after a trip through JSON.
  it('gives the same fit every time the same audio is heard, as kept on disk', () => {
    const kept = JSON.parse(JSON.stringify(fitBeatGrid(pcm, SR, fixtureGridEngine)))
    expect(fitBeatGrid(pcm, SR, fixtureGridEngine)).toEqual(kept)
  })
})

describe('provisionalGrid', () => {
  const fit = { bpm: 120, firstMs: 100 }

  it('moves every beat by how far rekordbox times the file ahead of the decode', () => {
    expect(
      provisionalGrid(fit, 51, 2000)
        .slice(0, 3)
        .map((b) => b.ms),
    ).toEqual([153, 653, 1153])
  })

  it('marks no beat as a downbeat, because where the bar starts is the one thing Surco cannot tell', () => {
    expect(provisionalGrid(fit, 0, 10000).every((b) => b.beat === 0)).toBe(true)
  })

  it('keeps a first beat that lands a fraction of a ms before the start, so a cue on the first beat sits on the opening kick and not one beat late', () => {
    const justBefore = { bpm: 120, firstMs: 500 - REKORDBOX_BEAT_AFTER_RISE_MS - 0.2 }
    expect(
      provisionalGrid(justBefore, 0, 2000)
        .slice(0, 2)
        .map((b) => b.ms),
    ).toEqual([0, 500])
  })

  it('covers the whole track and nothing past its end', () => {
    const grid = provisionalGrid(fit, 0, 10000)
    expect(grid.at(-1)?.ms).toBeLessThan(10000)
    expect(grid).toHaveLength(20)
  })
})

function wobblingTrack(
  bpm: number,
  seconds: number,
  wobbleMs: (s: number) => number,
  noiseFrom = Infinity,
  noiseTo = Infinity,
): Float32Array {
  const pcm = new Float32Array(SR * seconds)
  const period = 60 / bpm
  let noise = 1
  for (let i = 0; i < pcm.length; i++) {
    const s = i / SR
    noise = (noise * 16807) % 2147483647
    const white = noise / 2147483647 - 0.5
    if (s >= noiseFrom && s < noiseTo) {
      pcm[i] = 0.4 * white
      continue
    }
    const t = s - 0.25 - wobbleMs(s) / 1000
    if (t < 0) continue
    const inBeat = t % period
    pcm[i] = 0.6 * Math.sin(2 * Math.PI * 55 * inBeat) * Math.exp(-inBeat * 40) + 0.02 * white
  }
  return pcm
}

describe('fine measurements along the track', () => {
  const wobble = (s: number) => 10 * Math.sin((2 * Math.PI * s) / 60)

  it('follows a master whose tempo breathes a few ms over a minute, which the long stretches average away', () => {
    const fit = fitBeatGrid(wobblingTrack(140, 120, wobble), SR)
    if (!fit?.fine) throw new Error('a clear kick must give fine measurements')
    const period = 60000 / fit.bpm
    const at = (p: { ms: number; firstMs: number }) => {
      const d = p.firstMs - fit.firstMs
      return d - Math.round(d / period) * period
    }
    const base = at(fit.fine[0]) - wobble(fit.fine[0].ms / 1000)
    const misses = fit.fine.filter((p) => Math.abs(at(p) - base - wobble(p.ms / 1000)) > 4)
    expect(fit.fine.length).toBeGreaterThan(40)
    expect(misses.length).toBeLessThanOrEqual(fit.fine.length * 0.05)
  })

  it('gives no fine measurement where there is no beat to hear, so a noisy break cannot bend the grid', () => {
    const fit = fitBeatGrid(
      wobblingTrack(140, 120, () => 0, 50, 70),
      SR,
    )
    if (!fit?.fine) throw new Error('a clear kick must give fine measurements')
    expect(fit.fine.filter((p) => p.ms > 52000 && p.ms < 68000)).toEqual([])
    expect(fit.fine.filter((p) => p.ms < 48000).length).toBeGreaterThan(15)
  })
})

// The audit reads its rises from arrays for speed; any difference from the rises the fit reads
// through a function would move readings by a bin where two rises nearly tie.
describe('risesIn', () => {
  it('gives the same rises, to the bit, as risesOf over the same means', () => {
    let state = 11
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0
      return state / 2 ** 32
    }
    for (let trial = 0; trial < 20; trial++) {
      const means = Float64Array.from({ length: 192 }, () => Math.log(random() + 1e-6))
      expect(risesIn(means)).toEqual(risesOf((b) => means[((b % 192) + 192) % 192], 192))
    }
  })
})

describe('auditGrid', () => {
  const programGrid = (bpm: number, firstMs: number, seconds: number, offsetMs: number) => {
    const period = 60000 / bpm
    const beats: number[] = []
    for (let ms = firstMs; ms < seconds * 1000; ms += period)
      beats.push(ms + REKORDBOX_BEAT_AFTER_RISE_MS + offsetMs)
    return beats
  }

  it('reads a grid on the kick as right when a bass a sixteenth later rises more, so Auto is never asked to move it there', () => {
    const period = 60000 / 140
    const beats: number[] = []
    for (let ms = 190; ms < 90000; ms += period) beats.push(ms)
    const { windows, total } = auditGrid(kickThenBass(140, 190, 90), SR, beats, 0)
    expect(windows.length).toBe(total)
    for (const w of windows) expect(Math.abs(w.offsetMs)).toBeLessThan(5)
  })

  it('finds the hit on a grid that is right, so a good grid is never flagged', () => {
    const audit = auditGrid(danceTrack(140, 250, 120), SR, programGrid(140, 250, 120, 0), 0)
    expect(audit.windows.length).toBeGreaterThan(audit.total * 0.8)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs) <= 2)).toBe(true)
  })

  it("tells how far the hit sits before a grid laid late, measured on the program's own beats", () => {
    const audit = auditGrid(danceTrack(140, 250, 120), SR, programGrid(140, 250, 120, 20), 0)
    expect(audit.windows.length).toBeGreaterThan(audit.total * 0.8)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs + 20) <= 3)).toBe(true)
  })

  it("reads the beats on the program's clock, which runs ahead of the decode by its lead", () => {
    const audit = auditGrid(danceTrack(140, 250, 120), SR, programGrid(140, 301, 120, 0), 51)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs) <= 2)).toBe(true)
  })

  it('judges nothing where there is no beat to hear, so an a cappella is never blamed on its grid', () => {
    const pcm = new Float32Array(SR * 120)
    let noise = 1
    for (let i = 0; i < pcm.length; i++) {
      noise = (noise * 16807) % 2147483647
      pcm[i] = 0.3 * (noise / 2147483647 - 0.5) * (1 + Math.sin((2 * Math.PI * i) / (SR * 3.7)))
    }
    const audit = auditGrid(pcm, SR, programGrid(140, 250, 120, 0), 0)
    expect(audit.windows.length).toBeLessThan(audit.total * 0.25)
  })

  const kicklessIntro = (introMs: number): Float32Array => {
    const pcm = danceTrack(140, 250, 120)
    const period = 60 / 140
    let noise = 7
    for (let i = 0; i < pcm.length; i++) {
      const pad = 0.1 * Math.sin((2 * Math.PI * 1000 * i) / SR)
      if (i >= (SR * introMs) / 1000) {
        pcm[i] += pad
        continue
      }
      const t = i / SR - 0.25 - 0.015
      const inBeat = ((t % period) + period) % period
      noise = (noise * 16807) % 2147483647
      const bass = 0.3 * Math.sin((2 * Math.PI * 45 * i) / SR)
      pcm[i] = pad + bass + 2 * (noise / 2147483647 - 0.5) * Math.exp(-inBeat * 80)
    }
    return pcm
  }

  it('judges nothing in an intro with no kick, so percussion played behind the beat never reads as a grid laid early', () => {
    const audit = auditGrid(kicklessIntro(40000), SR, programGrid(140, 250, 120, 0), 0)
    expect(audit.windows.filter((w) => w.ms < 40000 - 2500)).toEqual([])
    expect(audit.windows.filter((w) => w.ms > 40000 + 2500).length).toBeGreaterThan(15)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs) <= 2)).toBe(true)
  })

  it('does not count an intro with no kick as beats it failed to hear, so a long one never leaves the track unmeasured', () => {
    const audit = auditGrid(kicklessIntro(40000), SR, programGrid(140, 250, 120, 0), 0)
    expect(audit.windows.length).toBeGreaterThan(audit.total * 0.8)
  })

  it('measures a grid at its own tempo, so a tempo Surco hears wrong cannot make a good grid look bad', () => {
    const audit = auditGrid(danceTrack(160, 250, 120), SR, programGrid(160, 250, 120, 0), 0)
    expect(audit.windows.length).toBeGreaterThan(audit.total * 0.8)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs) <= 2)).toBe(true)
  })

  // On a grid at half the tempo a kick sits on its beat and another half a beat later, equal:
  // each offset of a window may take either. Averaged across the two, a window read a sixth or
  // a quarter of a half beat off, and Auto judged the half-tempo fit off the kicks.
  it('reads each window on one kick when a grid at half the tempo has an equal kick on either half', () => {
    const audit = auditGrid(danceTrack(128, 250, 120), SR, programGrid(64, 250, 120, 0), 0)
    expect(audit.windows.length).toBeGreaterThan(audit.total * 0.8)
    expect(audit.windows.every((w) => Math.abs(w.offsetMs) <= 5)).toBe(true)
  })

  const jumpAt = (jumpS: number, jumpMs: number): Float32Array => {
    const before = danceTrack(140, 250, 120)
    const after = danceTrack(140, 250 + jumpMs, 120)
    before.set(after.subarray(jumpS * SR), jumpS * SR)
    return before
  }
  const PERIOD_140 = 60000 / 140

  // Music After Death: the kicks come back 0.44 of a beat late after a pause. Folded, the
  // stretch after it read 24 ms off, and Auto saved a grid with that half on the hats.
  it('reads a long stretch whose kicks come back 0.44 of a beat late as that late, not folded onto the off-beat', () => {
    const jumpMs = 0.44 * PERIOD_140
    const audit = auditGrid(jumpAt(50, jumpMs), SR, programGrid(140, 250, 120, 0), 0)
    const away = (w: { ms: number }) => Math.abs(w.ms - 50000) > 4000
    const before = audit.windows.filter((w) => away(w) && w.ms < 50000)
    const after = audit.windows.filter((w) => away(w) && w.ms > 50000)
    expect(before.length).toBeGreaterThan(5)
    expect(after.length).toBeGreaterThan(15)
    expect(before.every((w) => Math.abs(w.offsetMs) <= 3)).toBe(true)
    expect(after.every((w) => Math.abs(w.offsetMs - jumpMs) <= 4)).toBe(true)
  })

  // When the detector hears the off-beat hat for a long while, it sits exactly half a beat away:
  // read raw, a DJ would be told a good grid is half a beat off.
  it('still folds a long stretch heard exactly half a beat away, the off-beat taken for the beat', () => {
    const audit = auditGrid(jumpAt(50, PERIOD_140 / 2), SR, programGrid(140, 250, 120, 0), 0)
    const away = audit.windows.filter((w) => Math.abs(w.ms - 50000) > 4000)
    expect(away.length).toBeGreaterThan(25)
    expect(away.every((w) => Math.abs(w.offsetMs) <= 3)).toBe(true)
  })
})

const rate = 11025
const beat = 60 / SPIKE_BPM

function track(
  seconds: number,
  kickFromBeat: number | null,
  strayBeat?: number,
  isolated = false,
): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * rate))
  const rnd = hatNoise()
  for (let b = 0; SPIKE_FIRST_S + b * beat < seconds - 1; b++) {
    const at = Math.round((SPIKE_FIRST_S + b * beat) * rate)
    const off = at + Math.round((beat / 2) * rate)
    if (b === strayBeat || (isolated && b % 4 < 2)) addKick(out, at, rate)
    if (kickFromBeat !== null && b >= kickFromBeat) {
      addKick(out, at, rate)
      addBass(out, off, rate)
    }
    addHat(out, off, rate, rnd)
  }
  return out
}
const introThenKick = (beats: number) => track(60, beats, 1)
const hatsOnly = () => track(60, null)
const pairedKicks = () => track(60, null, undefined, true)
const fitOf = (pcm: Float32Array) => {
  const fit = fitBeatGrid(pcm, rate)
  if (!fit) throw new Error('the track must fit a grid')
  return fit
}

describe('numberedGrid', () => {
  it('puts bar one on the first sustained kick', () => {
    const pcm = spikeAudio(rate)
    const grid = numberedGrid(pcm, rate, fitOf(pcm), 0, 106100)
    expect(grid[0].beat).toBe(1)
    expect(grid.slice(0, 8).map((b) => b.beat)).toEqual([1, 2, 3, 4, 1, 2, 3, 4])
  })

  it('counts back from the kick that comes in after an intro, ignoring a stray hit before it, because a DJ counts bars from the drop', () => {
    const pcm = introThenKick(6)
    const grid = numberedGrid(pcm, rate, fitOf(pcm), 0, 60000)
    expect(grid[6].beat).toBe(1)
    expect(grid[0].beat).toBe(3)
  })

  it('starts the bar on the first beat of a track with no kick', () => {
    const pcm = hatsOnly()
    const grid = numberedGrid(pcm, rate, fitOf(pcm), 0, 60000)
    expect(grid[0].beat).toBe(1)
  })

  it('keeps the count on the audio when the file timeline is shifted, because the grid times move but the kick does not', () => {
    const pcm = introThenKick(6)
    const grid = numberedGrid(pcm, rate, fitOf(pcm), 300, 60300)
    expect(grid[6].beat).toBe(1)
    expect(grid[0].beat).toBe(3)
  })

  // rekordbox keeps each beat on a whole sample: the milliseconds floored in PQTZ and the rest
  // in PQT2. Rounded to whole milliseconds here, PQT2 would always say zero.
  it('keeps each beat at its fitted time, unrounded, on the same beats the provisional grid rounds', () => {
    const pcm = spikeAudio(rate)
    const fit = fitOf(pcm)
    const grid = numberedGrid(pcm, rate, fit, 0, 106100)
    expect(grid.some((b) => !Number.isInteger(b.ms))).toBe(true)
    expect(grid.map((b) => Math.round(b.ms))).toEqual(
      provisionalGrid(fit, 0, 106100).map((b) => b.ms),
    )
  })

  it('starts the bar on the first beat when kicks come only in pairs, never four in a row', () => {
    const pcm = pairedKicks()
    const grid = numberedGrid(pcm, rate, fitOf(pcm), 0, 60000)
    expect(grid[0].beat).toBe(1)
  })
})

describe('ownBeatGrid', () => {
  const durationMs = (pcm: Float32Array) => (pcm.length / rate) * 1000
  // The audit gives where the kick is from each beat; a grid on the kick reads zero.
  const kickOffsets = (pcm: Float32Array, beats: { ms: number }[]) =>
    auditGrid(
      pcm,
      rate,
      beats.map((b) => b.ms),
      0,
    ).windows.map((w) => Math.abs(w.offsetMs))

  it('turns a grid laid on the off-beat bass back onto the kick, the half-beat error the audit folds away', () => {
    const pcm = spikeAudio(rate)
    const fit = fitOf(pcm)
    const offBeat = { ...fit, firstMs: fit.firstMs + 60000 / fit.bpm / 2 }
    const own = ownBeatGrid(pcm, rate, offBeat, 0, durationMs(pcm))
    if (!own) throw new Error('a track with kicks must give a grid')
    const onKick = numberedGrid(pcm, rate, fit, 0, durationMs(pcm))
    const nearest = (ms: number) => Math.min(...onKick.map((b) => Math.abs(b.ms - ms)))
    expect(Math.max(...own.beats.map((b) => nearest(b.ms)))).toBeLessThan(10)
    expect(Math.max(...kickOffsets(pcm, own.beats))).toBeLessThan(3)
    expect(own.signals?.phaseScore).toBeGreaterThan(1.6)
  })

  // A kick on the beat and, half a beat later, either a held bass with more lows than the kick
  // or a clap that hits harder than it: each fools one of the two measures, never both.
  function offBeatTrack(off: 'bass' | 'clap'): Float32Array {
    const out = new Float32Array(Math.ceil(60 * rate))
    const rnd = hatNoise()
    for (let i = 0; i < out.length; i++) out[i] = 0.1 * Math.sin((2 * Math.PI * 1000 * i) / rate)
    for (let b = 0; SPIKE_FIRST_S + b * beat < 59; b++) {
      const at = Math.round((SPIKE_FIRST_S + b * beat) * rate)
      const half = at + Math.round((beat / 2) * rate)
      addKick(out, at, rate)
      if (off === 'bass')
        for (let i = 0; i < 0.2 * rate; i++)
          out[half + i] +=
            Math.sin((2 * Math.PI * 50 * i) / rate) *
            Math.min(1, i / (0.05 * rate)) *
            Math.exp((-10 * i) / rate)
      else
        for (let i = 0; i < 0.1 * rate; i++)
          out[half + i] += 6 * rnd() * Math.exp(-i / (0.015 * rate))
    }
    return out
  }

  for (const off of ['bass', 'clap'] as const)
    it(`puts the beat on the kick, not on a louder off-beat ${off}, whichever half the fit started on`, () => {
      const pcm = offBeatTrack(off)
      const fit = fitOf(pcm)
      const period = 60000 / SPIKE_BPM
      const fromKick = (ms: number) => {
        const d = (((ms - SPIKE_FIRST_S * 1000) % period) + period) % period
        return Math.min(d, period - d)
      }
      for (const firstMs of [fit.firstMs, fit.firstMs + period / 2]) {
        const own = ownBeatGrid(pcm, rate, { ...fit, firstMs }, 0, durationMs(pcm))
        if (!own) throw new Error('a track with kicks must give a grid')
        expect(Math.max(...own.beats.slice(1).map((b) => fromKick(b.ms)))).toBeLessThan(15)
      }
    })

  it('follows the kick to the end of a track whose tempo it first heard a little off, and writes the tempo it followed', () => {
    const pcm = spikeAudio(rate)
    const fit = { ...fitOf(pcm), bpm: SPIKE_BPM * 1.0004 }
    const plain = numberedGrid(pcm, rate, fit, 0, durationMs(pcm))
    expect(Math.max(...kickOffsets(pcm, plain))).toBeGreaterThan(8)
    const own = ownBeatGrid(pcm, rate, fit, 0, durationMs(pcm))
    if (!own) throw new Error('a track with kicks must give a grid')
    expect(Math.max(...kickOffsets(pcm, own.beats))).toBeLessThan(3)
    expect(own.bpm).toBeCloseTo(SPIKE_BPM, 2)
    // 0.04 % fast is about 24 ms more each minute, what the signals must report.
    expect(own.signals?.slopeMsPerMin).toBeGreaterThan(15)
    expect(own.signals?.slopeMsPerMin).toBeLessThan(35)
  })

  it('lays every beat a whole period apart from the start to the end of the file, wherever the bend moves the grid', () => {
    const pcm = spikeAudio(rate)
    const fit = fitOf(pcm)
    for (const moved of [-90, 90]) {
      const own = ownBeatGrid(
        pcm,
        rate,
        { ...fit, firstMs: fit.firstMs + moved },
        0,
        durationMs(pcm),
      )
      if (!own) throw new Error('a track with kicks must give a grid')
      const period = 60000 / own.bpm
      const gaps = own.beats.slice(1).map((b, i) => b.ms - own.beats[i].ms)
      expect(Math.max(...gaps.map((g) => Math.abs(g - period)))).toBeLessThan(0.01)
      expect(own.beats[0].ms).toBeGreaterThanOrEqual(0)
      expect(own.beats[0].ms).toBeLessThan(period)
      expect(own.beats.at(-1)?.ms).toBeLessThan(durationMs(pcm))
      expect(durationMs(pcm) - (own.beats.at(-1)?.ms ?? 0)).toBeLessThan(period)
    }
  })

  // Four minutes heard 0.06 % fast, anchored mid-track as a real fit is: over the whole file the
  // kick drifts across the phase the first choice compares, and the louder off-beat bass wins it.
  it('turns the bent grid onto the kick when the drift had made it choose the off-beat bass', () => {
    const seconds = 240
    const period = 60000 / SPIKE_BPM
    const out = new Float32Array(seconds * rate)
    const rnd = hatNoise()
    for (let b = 0; SPIKE_FIRST_S + b * beat < seconds - 1; b++) {
      const at = Math.round((SPIKE_FIRST_S + b * beat) * rate)
      const half = at + Math.round((beat / 2) * rate)
      addKick(out, at, rate)
      addHat(out, half, rate, rnd)
      for (let i = 0; i < 0.2 * rate; i++)
        out[half + i] +=
          Math.sin((2 * Math.PI * 50 * i) / rate) *
          Math.min(1, i / (0.05 * rate)) *
          Math.exp((-10 * i) / rate)
    }
    const bpm = SPIKE_BPM * 1.0006
    const midKick =
      SPIKE_FIRST_S * 1000 + Math.round((seconds * 500 - SPIKE_FIRST_S * 1000) / period) * period
    const firstMs = midKick - Math.floor(midKick / (60000 / bpm)) * (60000 / bpm)
    const own = ownBeatGrid(out, rate, { ...fitOf(out), bpm, firstMs }, 0, seconds * 1000)
    if (!own?.signals) throw new Error('a track with kicks must give signals')
    const fromKick = (ms: number) => {
      const d = (((ms - SPIKE_FIRST_S * 1000) % period) + period) % period
      return Math.min(d, period - d)
    }
    expect(Math.max(...own.beats.map((b) => fromKick(b.ms)))).toBeLessThan(15)
    expect(own.signals.phaseScore).toBeGreaterThan(1.6)
  })

  // Twelve minutes heard 0.02 % fast drift about 145 ms by each end, past a quarter beat. The
  // audit used to fold that far end onto the off-beat and the line could not follow it; read by
  // run, the drift is heard as it is, and a grid that slid off by the end would put a DJ's
  // outro cues a beat fraction off.
  it('follows a drift past a quarter beat on a long track to the end, on the kick and at its tempo', () => {
    const pcm = track(720, 0)
    const fit = fitOf(pcm)
    const own = ownBeatGrid(pcm, rate, { ...fit, bpm: SPIKE_BPM * 1.0002 }, 0, durationMs(pcm))
    if (!own?.signals) throw new Error('a track with kicks must give signals')
    const period = 60000 / SPIKE_BPM
    const fromKick = (ms: number) => {
      const d = (((ms - SPIKE_FIRST_S * 1000) % period) + period) % period
      return Math.min(d, period - d)
    }
    expect(Math.max(...own.beats.map((b) => fromKick(b.ms)))).toBeLessThan(5)
    expect(Math.abs(own.bpm - SPIKE_BPM)).toBeLessThan(0.001)
  })

  it('reads a grid on the kick as sure of its phase and its drift, with every kick on its beat', () => {
    const pcm = spikeAudio(rate)
    const own = ownBeatGrid(pcm, rate, fitOf(pcm), 0, durationMs(pcm))
    const s = own?.signals
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.phaseScore).toBeGreaterThan(1.6)
    expect(Math.abs(s.slopeMsPerMin)).toBeLessThan(1)
    expect(s.spreadP50Ms).toBeLessThanOrEqual(1)
    expect(s.spreadMaxMs).toBeLessThan(5)
  })

  it("counts where the kick comes back after a gap by place in the bar from Surco's 1, the signal that tells a sure 1", () => {
    const pcm = introThenKick(6)
    const own = ownBeatGrid(pcm, rate, fitOf(pcm), 0, durationMs(pcm))
    const s = own?.signals
    if (!s) throw new Error('a track with kicks must give signals')
    expect(own.beats[6].beat).toBe(1)
    expect(s.kickReturns).toEqual([1, 0, 0, 0])
  })

  // Kicks from beat 6 with one dropped at beat 20, which is a fill, not a return; then a break
  // from beat 30 to 35, the first five under a held sub bass, loud in the lows but with no hit. Before the kick,
  // loud noise bursts on the beat: a hit with no lows. Neither may pass for a kick.
  function breaksTrack(): Float32Array {
    const out = new Float32Array(Math.ceil(70 * rate))
    const rnd = hatNoise()
    for (let b = 0; SPIKE_FIRST_S + b * beat < 69; b++) {
      const at = Math.round((SPIKE_FIRST_S + b * beat) * rate)
      const off = at + Math.round((beat / 2) * rate)
      if (b < 6)
        for (let i = 0; i < 0.03 * rate; i++)
          out[at + i] += 3 * rnd() * Math.exp(-i / (0.02 * rate))
      if (b >= 30 && b <= 34)
        for (let i = 0; i < beat * rate; i++)
          out[at + i] += 0.5 * Math.sin((2 * Math.PI * 45 * (at + i)) / rate)
      if (b >= 6 && b !== 20 && (b < 30 || b > 35)) {
        addKick(out, at, rate)
        addBass(out, off, rate)
      }
      addHat(out, off, rate, rnd)
    }
    return out
  }

  it('counts only kicks back after four beats or more, each at its own place in the bar, and never hats for kicks', () => {
    const pcm = breaksTrack()
    const own = ownBeatGrid(pcm, rate, fitOf(pcm), 0, durationMs(pcm))
    if (!own?.signals) throw new Error('a track with kicks must give signals')
    expect(own.beats[6].beat).toBe(1)
    expect(own.signals.kickReturns).toEqual([1, 0, 1, 0])
  })

  // The last fifth of the track plays its kick 30 ms late, a sample cut loose, where it would
  // tilt a least-squares line the most.
  it('does not bend the whole grid toward a closing section whose kick is late', () => {
    const out = new Float32Array(Math.ceil(70 * rate))
    const rnd = hatNoise()
    for (let b = 0; SPIKE_FIRST_S + b * beat < 69; b++) {
      const at = Math.round((SPIKE_FIRST_S + b * beat) * rate)
      const off = at + Math.round((beat / 2) * rate)
      addKick(out, b >= 116 ? at + Math.round(0.03 * rate) : at, rate)
      addBass(out, off, rate)
      addHat(out, off, rate, rnd)
    }
    const own = ownBeatGrid(out, rate, fitOf(out), 0, durationMs(out))
    if (!own) throw new Error('a track with kicks must give a grid')
    const before = auditGrid(
      out,
      rate,
      own.beats.map((b) => b.ms),
      0,
    ).windows.filter((w) => w.ms < (SPIKE_FIRST_S + 108 * beat) * 1000)
    expect(Math.max(...before.map((w) => Math.abs(w.offsetMs)))).toBeLessThan(3)
    expect(own.bpm).toBeCloseTo(SPIKE_BPM, 2)
  })

  it('keeps the count on the audio when the file timeline is shifted', () => {
    const pcm = introThenKick(6)
    const own = ownBeatGrid(pcm, rate, fitOf(pcm), 300, durationMs(pcm) + 300)
    if (!own?.signals) throw new Error('a track with kicks must give signals')
    expect(own.beats[6].beat).toBe(1)
    expect(own.signals.kickReturns).toEqual([1, 0, 0, 0])
    expect(own.signals.spreadMaxMs).toBeLessThan(5)
  })

  it('gives no signals when the grid is too short to hold six windows, however well it sits', () => {
    const pcm = spikeAudio(rate).subarray(0, rate * 15)
    const own = ownBeatGrid(pcm, rate, fitOf(spikeAudio(rate)), 0, 15000)
    expect(own?.signals).toBeNull()
  })

  it('reads silence handed a grid as no phase and no kick, so a gate on either turns it away', () => {
    const silence = new Float32Array(rate * 60)
    const own = ownBeatGrid(silence, rate, { bpm: SPIKE_BPM, firstMs: 100 }, 0, 60000)
    if (!own?.signals) throw new Error('the audit counts silent windows, so signals come back')
    expect(own.signals.phaseScore).toBe(0)
    expect(own.signals.kickReturns).toEqual([0, 0, 0, 0])
    for (const value of Object.values(own.signals).flat()) expect(Number.isFinite(value)).toBe(true)
  })

  // Every signal but one reads against the track's own typical hit, so hats alone look like a
  // perfect grid on a kick; only the kick returns, counted on the lows, stay at zero.
  it('gives a kickless track the beat signals of a perfect grid and no kick returns', () => {
    const pcm = hatsOnly()
    const own = ownBeatGrid(pcm, rate, fitOf(pcm), 0, durationMs(pcm))
    if (!own?.signals) throw new Error('hats have energy to fold, so signals must come back')
    expect(own.signals.phaseScore).toBeGreaterThan(1.6)
    expect(own.signals.spreadMaxMs).toBeLessThan(5)
    expect(own.signals.kickReturns).toEqual([0, 0, 0, 0])
  })
})
