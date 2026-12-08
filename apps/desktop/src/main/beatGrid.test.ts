import { describe, expect, it } from 'vitest'
import {
  auditGrid,
  fitBeatGrid,
  gridSignals,
  numberedGrid,
  provisionalGrid,
  REKORDBOX_BEAT_AFTER_RISE_MS,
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

describe('auditGrid', () => {
  const programGrid = (bpm: number, firstMs: number, seconds: number, offsetMs: number) => {
    const period = 60000 / bpm
    const beats: number[] = []
    for (let ms = firstMs; ms < seconds * 1000; ms += period)
      beats.push(ms + REKORDBOX_BEAT_AFTER_RISE_MS + offsetMs)
    return beats
  }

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

describe('gridSignals', () => {
  const signalsOf = (pcm: Float32Array, shiftMs: number, bpm?: number, leadMs = 0) => {
    const fit = fitBeatGrid(pcm, rate)
    if (!fit) return null
    const period = 60000 / (bpm ?? fit.bpm)
    const first = fit.firstMs + REKORDBOX_BEAT_AFTER_RISE_MS
    const durationMs = (pcm.length / rate) * 1000
    const grid: { ms: number }[] = []
    for (let ms = first; ms < durationMs; ms += period) grid.push({ ms: ms + shiftMs })
    return gridSignals(pcm, rate, grid, fit, leadMs)
  }

  it('sees the kick on the beat of a grid laid on it', () => {
    const s = signalsOf(spikeAudio(rate), 0)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.onBeatShare).toBeGreaterThan(0.9)
    expect(s.onBeatMargin).toBeGreaterThan(2)
    expect(s.spreadP90Ms).toBeLessThan(5)
  })

  it('sees the kick off the beat of a grid laid half a beat late, the failure the audit folds away', () => {
    const s = signalsOf(spikeAudio(rate), 60000 / SPIKE_BPM / 2)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.onBeatShare).toBeLessThan(0.1)
  })

  it('does not call a grid a quarter beat late a grid on the beat', () => {
    const s = signalsOf(spikeAudio(rate), 60000 / SPIKE_BPM / 4)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.onBeatShare).toBeLessThan(0.3)
  })

  it('measures the drift of a grid at the wrong tempo', () => {
    const s = signalsOf(spikeAudio(rate), 0, 128.2)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(Math.abs(s.driftMs)).toBeGreaterThan(20)
  })

  it('reads the grid on the audio clock through the lead, so a file timeline ahead of the decode changes nothing', () => {
    const still = signalsOf(spikeAudio(rate), 0)
    const moved = signalsOf(spikeAudio(rate), 300, undefined, 300)
    if (!still || !moved) throw new Error('a track with kicks must give signals')
    expect(moved.onBeatShare).toBeCloseTo(still.onBeatShare, 1)
    expect(moved.onBeatMargin).toBeCloseTo(still.onBeatMargin, 0)
    expect(Math.abs(moved.spreadP90Ms - still.spreadP90Ms)).toBeLessThan(2)
    expect(Math.abs(moved.driftMs - still.driftMs)).toBeLessThan(2)
  })

  it('reads silence handed a grid as never on the beat, so a track with no sound is not taken for a good grid', () => {
    const silence = new Float32Array(rate * 60)
    const grid = Array.from({ length: 100 }, (_, i) => ({ ms: 100 + i * 468.75 }))
    expect(gridSignals(silence, rate, grid, { bpm: SPIKE_BPM, firstMs: 100 }, 0)).toEqual({
      heardShare: 1,
      spreadP90Ms: 0,
      fineP90Ms: 234.375,
      driftMs: 0,
      onBeatShare: 0,
      onBeatMargin: 0,
    })
  })

  it('says nothing when the grid is too short to hold six windows, however well it sits', () => {
    const pcm = spikeAudio(rate)
    const fit = fitOf(pcm)
    const grid = Array.from({ length: 40 }, (_, i) => ({
      ms: fit.firstMs + REKORDBOX_BEAT_AFTER_RISE_MS + (i * 60000) / fit.bpm,
    }))
    expect(gridSignals(pcm, rate, grid, fit, 0)).toBeNull()
  })

  // None of the six signals separates a grid laid on hats from one laid on a kick: the gate's
  // thresholds will need a separate measure of whether the track has a kick at all.
  it('gives a kickless track the same signals as a good grid, so a separate kick-or-not measure is needed', () => {
    const hats = signalsOf(hatsOnly(), 0)
    const kick = signalsOf(spikeAudio(rate), 0)
    if (!hats || !kick)
      throw new Error('both tracks have energy to fold, so signals must come back')
    expect(hats.onBeatShare).toBe(1)
    expect(hats.onBeatMargin).toBeGreaterThan(kick.onBeatMargin)
  })

  it('measures the fine spread around the period, so phases just below it and just above zero are neighbours', () => {
    const pcm = spikeAudio(rate)
    const base = fitOf(pcm)
    const phases = [466, 2, 468, 4, 0, 465, 3, 467, 1, 30]
    const fit = { ...base, bpm: SPIKE_BPM, fine: phases.map((firstMs, i) => ({ ms: i, firstMs })) }
    const grid = Array.from({ length: 220 }, (_, i) => ({
      ms: base.firstMs + REKORDBOX_BEAT_AFTER_RISE_MS + (i * 60000) / SPIKE_BPM,
    }))
    const s = gridSignals(pcm, rate, grid, fit, 0)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.fineP90Ms).toBeCloseTo(29, 5)
  })

  it('keeps every number finite when no window has a kick off the beat to divide by', () => {
    const s = signalsOf(hatsOnly(), 0)
    if (!s) throw new Error('hats have energy to fold, so signals must come back')
    expect(Object.keys(s)).toHaveLength(6)
    for (const value of Object.values(s)) expect(Number.isFinite(value)).toBe(true)
  })

  it('keeps every number finite on a track with a fine phase missing', () => {
    const pcm = spikeAudio(rate)
    const fit = { ...fitOf(pcm), fine: undefined }
    const grid = Array.from({ length: 220 }, (_, i) => ({
      ms: fit.firstMs + REKORDBOX_BEAT_AFTER_RISE_MS + (i * 60000) / fit.bpm,
    }))
    const s = gridSignals(pcm, rate, grid, fit, 0)
    if (!s) throw new Error('a track with kicks must give signals')
    expect(s.fineP90Ms).toBeCloseTo(60000 / fit.bpm / 2, 5)
  })
})
