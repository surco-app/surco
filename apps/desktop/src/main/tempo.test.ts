import { describe, expect, it } from 'vitest'
import { detectBpm } from './tempo'

// The detector runs on mono PCM that ffmpeg has already downmixed and
// resampled to this rate; the tests synthesize signals at the same rate so
// they exercise exactly what production feeds in.
const SR = 11025

// A kick-like click train: a short decaying burst on every beat. This is the
// cleanest possible "music" — if the detector can't nail these, it can't nail
// anything, so the tolerances here (±1 BPM) define the accuracy contract that
// the parabolic peak interpolation exists to meet (integer autocorrelation
// lags alone are ~3 BPM apart in the DJ range).
function clickTrain(bpm: number, seconds: number, offsetSec = 0): Float32Array {
  const samples = new Float32Array(Math.floor(SR * seconds))
  const period = (60 / bpm) * SR
  for (let beat = 0; offsetSec * SR + beat * period < samples.length; beat++) {
    const start = Math.round(offsetSec * SR + beat * period)
    for (let i = 0; i < 64 && start + i < samples.length; i++) {
      samples[start + i] = 1 - i / 64
    }
  }
  return samples
}

// Deterministic white noise (LCG, fixed seed) — energy everywhere but no
// periodicity. Math.random would make the confidence threshold test flaky.
function noise(seconds: number): Float32Array {
  const samples = new Float32Array(Math.floor(SR * seconds))
  let state = 1
  for (let i = 0; i < samples.length; i++) {
    state = (state * 48271) % 2147483647
    samples[i] = state / 2147483647 - 0.5
  }
  return samples
}

// The click train under a sustained 300 Hz tone whose loudness pulses at `pulseHz`. Pulsing
// just under half the envelope's frame rate (86.1 frames/s), the onset envelope flips up and
// down from frame to frame, so its autocorrelation alternates sign at every lag: a comb of
// teeth two lags apart that stands beside every multiple of the beat period. It fails the way
// a real fixed-tempo track did, whose 140.000 BPM the detector read as 140.2.
function combedClickTrain(bpm: number, seconds: number, pulseHz = 42.3, depth = 0.12) {
  const samples = clickTrain(bpm, seconds)
  for (let i = 0; i < samples.length; i++) {
    const t = i / SR
    samples[i] +=
      depth * (1 + Math.cos(2 * Math.PI * pulseHz * t)) * Math.sin(2 * Math.PI * 300 * t)
  }
  return samples
}

// The click train with a break of minutes and no kick in it: low noise from its own seed, as a
// pad or a riser fills a real break, or silence at level 0.
function brokenClickTrain(bpm: number, seconds: number, from: number, to: number, seed: number) {
  const samples = clickTrain(bpm, seconds)
  const level = (seed % 4) * 0.05
  let state = seed
  for (let i = Math.floor(from * SR); i < Math.floor(to * SR); i++) {
    state = (state * 48271) % 2147483647
    samples[i] = level * (state / 2147483647 - 0.5)
  }
  return samples
}

// A track of one tempo whose kicks come back `jumpMs` late after a break, as a master cut there
// leaves them.
function steppedClickTrain(bpm: number, seconds: number, from: number, to: number, jumpMs: number) {
  const samples = new Float32Array(Math.floor(SR * seconds))
  const period = (60 / bpm) * SR
  for (let beat = 0; beat * period < samples.length; beat++) {
    const at = (beat * period) / SR
    if (at >= from && at < to) continue
    const start = Math.round(beat * period + (at >= to ? (jumpMs / 1000) * SR : 0))
    for (let i = 0; i < 64 && start + i < samples.length; i++) samples[start + i] = 1 - i / 64
  }
  return samples
}

const offBy = (bpm: number | undefined, truth: number): number =>
  Math.abs((bpm ?? Number.NaN) / truth - 1)

describe('detectBpm', () => {
  it('keeps a fixed tempo exact when the envelope autocorrelates as a comb', () => {
    // Every fine reading of the grid is taken at this tempo: 0.15 % fast walks them 1.5 ms
    // a second and Auto splits a straight grid. Over 240 s 0.01 % is under 25 ms at the end.
    const result = detectBpm(combedClickTrain(140, 240), SR)
    expect(offBy(result?.bpm, 140)).toBeLessThan(0.0001)
  })

  it('keeps a fixed tempo exact across a break of minutes, whatever fills the break', () => {
    // Past the break the far multiples pair only kicks on one side with the break on the other,
    // so their peak is noise and a 140 track read as 140.16: every fine reading after the break
    // then walks off the grid and Auto splits a straight one. Each pattern moves the break and
    // what fills it.
    for (let seed = 1; seed <= 32; seed++) {
      const from = 20 + ((seed * 7) % 41)
      const to = Math.min(230, from + 120 + ((seed * 13) % 61))
      const result = detectBpm(brokenClickTrain(140, 240, from, to, seed), SR)
      expect(offBy(result?.bpm, 140), `break ${from}-${to} s, seed ${seed}`).toBeLessThan(0.0001)
    }
  }, 30000)

  it('stops before a multiple whose pairs fall on both sides of a phase step', () => {
    // The bench's fixed-tempo-phase-jump reduced to clicks: 60 ms late after a 24 s break. At
    // 128 beats the pairs that cross the step land five lags from the pairs that do not; in the
    // recipe the split peak keeps 0.09 of the beat's height and the window takes a point between
    // the halves: 140 read as 139.90. A smaller step still reads off, its halves merging into
    // one peak that stands well clear of the stop.
    const result = detectBpm(steppedClickTrain(140, 140, 50, 74, 60), SR)
    expect(offBy(result?.bpm, 140)).toBeLessThan(0.0001)
  })

  it('keeps walking to a far multiple the beat still carries, though only in part', () => {
    // A break from 80 to 175 s leaves the 128th multiple carried only by the kicks on both
    // sides of it: its peak keeps 0.22 to 0.25 of the beat's height. It is still the beat, and
    // reading it pins the tempo to 0.0002 %; stopping before it reads 0.002 to 0.004 % off,
    // up to 10 ms by the end of four minutes.
    for (const bpm of [140, 142.06]) {
      const result = detectBpm(brokenClickTrain(bpm, 240, 80, 175, 4), SR)
      expect(offBy(result?.bpm, bpm), `${bpm}`).toBeLessThan(0.00001)
    }
  })

  it('does not hop an octave while refining a combed tempo', () => {
    // A 200 BPM record folds to 100 at the coarse step and a half-time 87 stays 87; the
    // refinement only sharpens that period, it never trades it for half or double.
    expect(offBy(detectBpm(combedClickTrain(200, 240), SR)?.bpm, 100)).toBeLessThan(0.0001)
    expect(offBy(detectBpm(combedClickTrain(87, 240), SR)?.bpm, 87)).toBeLessThan(0.0001)
  })

  it('measures a steady four-on-the-floor click train within ±1 BPM', () => {
    // The core promise: a clean house/techno beat reads as its true tempo,
    // accurately enough that the suggested value is usable as-is.
    const result = detectBpm(clickTrain(120, 30), SR)
    expect(result?.bpm).toBeGreaterThan(119)
    expect(result?.bpm).toBeLessThan(121)
  })

  it('resolves a fast drum & bass tempo near the top of the range', () => {
    // 174 sits close to the 180 BPM search ceiling where autocorrelation lags
    // are shortest and integer-lag error is largest — the case that forces
    // sub-lag interpolation.
    const result = detectBpm(clickTrain(174, 30), SR)
    expect(result?.bpm).toBeGreaterThan(173)
    expect(result?.bpm).toBeLessThan(175)
  })

  it('resolves a non-round tempo, not just grid values', () => {
    // Real records drift off round numbers; the detector must not quantize.
    const result = detectBpm(clickTrain(92, 30), SR)
    expect(result?.bpm).toBeGreaterThan(91)
    expect(result?.bpm).toBeLessThan(93)
  })

  it('folds a tempo above the DJ range to its half-time octave', () => {
    // 200 BPM is outside the 80–180 search range; its autocorrelation still
    // peaks at every multiple of the beat period, so the detector reports the
    // 100 BPM octave. Half/double-time ambiguity is inherent to tempo
    // detection — folding into the DJ range is the convention DJs expect, and
    // the value stays a user-editable suggestion either way.
    const result = detectBpm(clickTrain(200, 30), SR)
    expect(result?.bpm).toBeGreaterThan(99)
    expect(result?.bpm).toBeLessThan(101)
  })

  it('reports clean clicks with high confidence', () => {
    // The confidence figure is what the UI will use to qualify the
    // suggestion; a perfectly periodic signal must score near the top of the
    // scale or the figure means nothing.
    const result = detectBpm(clickTrain(128, 30), SR)
    expect(result?.confidence).toBeGreaterThan(0.5)
  })

  it('returns null for silence instead of inventing a tempo', () => {
    // A silent file has no beat; suggesting one (or dividing by a zero
    // envelope and yielding NaN) would write garbage into the bpm field.
    expect(detectBpm(new Float32Array(SR * 30), SR)).toBeNull()
  })

  it('returns null for unpitched noise instead of a spurious tempo', () => {
    // Aperiodic material (ambient pads, field recordings) must yield "no
    // suggestion" rather than a confident-looking random number — a wrong BPM
    // silently trusted is worse for a DJ than no BPM at all.
    expect(detectBpm(noise(30), SR)).toBeNull()
  })

  it('returns null when the audio is too short to correlate', () => {
    // One second holds barely two beats at 120 BPM — any peak found in that
    // little envelope is noise, so refuse rather than guess.
    expect(detectBpm(clickTrain(120, 1), SR)).toBeNull()
  })
})
