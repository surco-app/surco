import type { GridAudit } from '../shared/gridAudit'
import { START_SLACK_MS } from '../shared/gridEdit'
import type { GridSignals } from '../shared/gridSure'
import { detectBpm } from './tempo'

const HOP = 32
const BINS = 96
const COARSE_SECONDS = 240
export const REKORDBOX_BEAT_AFTER_RISE_MS = 2

const PHASE_WINDOW_BEATS = 32
const PHASE_STEP_BEATS = 16
const SILENT_WINDOW_RATIO = 0.1
const FINE_HOP = 16
const FINE_BINS = 192
const FINE_WINDOW_BEATS = 8
const FINE_STEP_BEATS = 4
const FINE_SURE_RATIO = 2
const LEVEL_FLOOR = 1e-6
const EARLIER_RISE_RATIO = 0.9

function hitStart(rises: number[], steepest: number): number {
  const bins = rises.length
  for (let back = Math.round(bins / 4); back >= 1; back--) {
    const b = (steepest - back + bins) % bins
    const rise = rises[b]
    if (
      rise >= EARLIER_RISE_RATIO * rises[steepest] &&
      rise >= rises[(b + 1) % bins] &&
      rise >= rises[(b - 1 + bins) % bins]
    )
      return b
  }
  return steepest
}

export interface BeatGridFit {
  bpm: number
  firstMs: number
  phases?: { ms: number; firstMs: number }[]
  fine?: { ms: number; firstMs: number }[]
}

function energy(pcm: Float32Array, hop = HOP): Float32Array {
  const frames = Math.floor(pcm.length / hop)
  const out = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += pcm[i] * pcm[i]
    out[f] = Math.sqrt(sum / hop)
  }
  return out
}

function foldedMeans(
  levels: Float32Array,
  periodFrames: number,
  bins: number,
  from: number,
  to: number,
): (bin: number) => number {
  const sum = new Float64Array(bins)
  const count = new Float64Array(bins)
  for (let f = from; f < to; f++) {
    const p = f / periodFrames
    const bin = Math.floor((p - Math.floor(p)) * bins)
    sum[bin] += levels[f]
    count[bin]++
  }
  return (bin) => {
    const at = ((bin % bins) + bins) % bins
    return Math.log(sum[at] / (count[at] || 1) + LEVEL_FLOOR)
  }
}

function surestRise(
  levels: Float32Array,
  periodFrames: number,
  from: number,
  to: number,
): { phase: number; sure: number } {
  const mean = foldedMeans(levels, periodFrames, FINE_BINS, from, to)
  const reach = (2 * FINE_BINS) / BINS
  const rises = Array.from({ length: FINE_BINS }, (_, b) => {
    let rise = 0
    for (let k = 1; k <= reach; k++) rise += mean(b + k) - mean(b - k)
    return rise
  })
  const best = hitStart(rises, rises.indexOf(Math.max(...rises)))
  const apart = (a: number, b: number) => {
    const d = Math.abs(a - b) % FINE_BINS
    return Math.min(d, FINE_BINS - d) > FINE_BINS / 16
  }
  const second = Math.max(
    0,
    ...rises.filter((_, b) => apart(b, best) && apart(b, best + FINE_BINS / 2)),
  )
  return {
    phase: (best + 0.5) / FINE_BINS,
    sure: second > 0 ? rises[best] / second : Number.POSITIVE_INFINITY,
  }
}

function steepestRise(
  levels: Float32Array,
  periodFrames: number,
  from = 0,
  to = levels.length,
): number {
  const sum = new Float64Array(BINS)
  const count = new Float64Array(BINS)
  for (let f = from; f < to; f++) {
    const p = f / periodFrames
    const bin = Math.floor((p - Math.floor(p)) * BINS)
    sum[bin] += levels[f]
    count[bin]++
  }
  const mean = (bin: number): number => {
    const at = (bin + BINS) % BINS
    return Math.log(sum[at] / (count[at] || 1) + LEVEL_FLOOR)
  }
  const rises = Array.from(
    { length: BINS },
    (_, b) => mean(b + 1) + mean(b + 2) - mean(b - 1) - mean(b - 2),
  )
  return (hitStart(rises, rises.indexOf(Math.max(...rises))) + 0.5) / BINS
}

export function fitBeatGrid(pcm: Float32Array, sampleRate: number): BeatGridFit | null {
  const coarse = detectBpm(pcm.subarray(0, sampleRate * COARSE_SECONDS), sampleRate)
  if (!coarse) return null
  const { bpm } = coarse
  const periodFrames = (60 * sampleRate) / HOP / bpm
  const levels = energy(pcm)
  const periodMs = 60000 / bpm
  return {
    bpm,
    firstMs: steepestRise(levels, periodFrames) * periodMs,
    phases: phasesOf(levels, periodFrames, periodMs, sampleRate),
    fine: finePhasesOf(pcm, bpm, sampleRate),
  }
}

function finePhasesOf(
  pcm: Float32Array,
  bpm: number,
  sampleRate: number,
): { ms: number; firstMs: number }[] {
  const levels = energy(pcm, FINE_HOP)
  const periodFrames = (60 * sampleRate) / FINE_HOP / bpm
  const periodMs = 60000 / bpm
  const msPerFrame = (FINE_HOP / sampleRate) * 1000
  let total = 0
  for (const l of levels) total += l
  const loud = (total / Math.max(1, levels.length)) * SILENT_WINDOW_RATIO
  const window = Math.round(FINE_WINDOW_BEATS * periodFrames)
  const step = Math.round(FINE_STEP_BEATS * periodFrames)
  const out: { ms: number; firstMs: number }[] = []
  for (let from = 0; from + window <= levels.length; from += step) {
    let sum = 0
    for (let f = from; f < from + window; f++) sum += levels[f]
    if (sum / window < loud) continue
    const { phase, sure } = surestRise(levels, periodFrames, from, from + window)
    if (sure < FINE_SURE_RATIO) continue
    out.push({ ms: (from + window / 2) * msPerFrame, firstMs: phase * periodMs })
  }
  return out
}

function phasesOf(
  levels: Float32Array,
  periodFrames: number,
  periodMs: number,
  sampleRate: number,
): { ms: number; firstMs: number }[] {
  const meanOf = (from: number, to: number): number => {
    let sum = 0
    for (let f = from; f < to; f++) sum += levels[f]
    return sum / Math.max(1, to - from)
  }
  const loud = meanOf(0, levels.length) * SILENT_WINDOW_RATIO
  const window = Math.round(PHASE_WINDOW_BEATS * periodFrames)
  const step = Math.round(PHASE_STEP_BEATS * periodFrames)
  const msPerFrame = (HOP / sampleRate) * 1000
  const out: { ms: number; firstMs: number }[] = []
  for (let from = 0; from + window <= levels.length; from += step) {
    if (meanOf(from, from + window) < loud) continue
    out.push({
      ms: (from + window / 2) * msPerFrame,
      firstMs: steepestRise(levels, periodFrames, from, from + window) * periodMs,
    })
  }
  return out
}

export type GridAuditRun = Pick<GridAudit, 'windows' | 'total'> & {
  minutes: number
  fit: BeatGridFit | null
}

const AUDIT_WINDOW_BEATS = 16
const AUDIT_STEP_BEATS = 8

// An intro or outro with no kick still has hats, bass and percussion, often played a little
// behind the beat: measured there, a grid that sits on the kick reads as laid early and Auto
// looks wrong. The kick is the clock a DJ mixes on, so a window only judges the grid when its
// lows rise at least half as sharply as in the track's typical window (each track has its
// own kick). A window without one is not a beat Surco failed to hear, so it leaves the total.
const KICK_EDGE_HZ = 120
const KICK_RISE_SHARE = 0.5

function lowBand(pcm: Float32Array, sampleRate: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * KICK_EDGE_HZ) / sampleRate)
  const out = new Float32Array(pcm.length)
  let once = 0
  let twice = 0
  for (let i = 0; i < pcm.length; i++) {
    once += a * (pcm[i] - once)
    twice += a * (once - twice)
    out[i] = twice
  }
  return out
}

interface KickedWindow {
  ms: number
  offsetMs: number
  lowRises: number[]
}

function kickedWindows(
  pcm: Float32Array,
  sampleRate: number,
  beatsMs: number[],
  leadMs: number,
): { kicked: KickedWindow[]; total: number } {
  const levels = energy(pcm, FINE_HOP)
  const lows = energy(lowBand(pcm, sampleRate), FINE_HOP)
  const msPerFrame = (FINE_HOP / sampleRate) * 1000
  let total = 0
  for (const l of levels) total += l
  const loud = (total / Math.max(1, levels.length)) * SILENT_WINDOW_RATIO
  const reach = (2 * FINE_BINS) / BINS
  const heard: (KickedWindow & { kick: number })[] = []
  let count = 0
  for (let i = 0; i + AUDIT_WINDOW_BEATS < beatsMs.length; i += AUDIT_STEP_BEATS) {
    count++
    const sum = new Float64Array(FINE_BINS)
    const lowSum = new Float64Array(FINE_BINS)
    const hits = new Float64Array(FINE_BINS)
    let level = 0
    let frames = 0
    for (let k = i; k < i + AUDIT_WINDOW_BEATS; k++) {
      const beat = beatsMs[k]
      const period = beatsMs[k + 1] - beat
      const from = Math.max(0, Math.floor((beat - period / 2 - leadMs) / msPerFrame))
      const to = Math.min(levels.length, Math.floor((beat + period / 2 - leadMs) / msPerFrame))
      for (let f = from; f < to; f++) {
        const bin = Math.floor(((f * msPerFrame + leadMs - beat) / period + 0.5) * FINE_BINS)
        if (bin < 0 || bin >= FINE_BINS) continue
        sum[bin] += levels[f]
        lowSum[bin] += lows[f]
        hits[bin]++
        level += levels[f]
        frames++
      }
    }
    if (frames === 0 || level / frames < loud) continue
    const risesOf = (sums: Float64Array): number[] => {
      const mean = (bin: number): number => {
        const at = ((bin % FINE_BINS) + FINE_BINS) % FINE_BINS
        return Math.log(sums[at] / (hits[at] || 1) + LEVEL_FLOOR)
      }
      return Array.from({ length: FINE_BINS }, (_, b) => {
        let rise = 0
        for (let k = 1; k <= reach; k++) rise += mean(b + k) - mean(b - k)
        return rise
      })
    }
    const rises = risesOf(sum)
    const steepest = rises.indexOf(Math.max(...rises))
    const best = hitStart(rises, steepest)
    const apart = (a: number, b: number) => {
      const d = Math.abs(a - b) % FINE_BINS
      return Math.min(d, FINE_BINS - d) > FINE_BINS / 16
    }
    const second = Math.max(
      0,
      ...rises.filter((_, b) =>
        [best, best + FINE_BINS / 2, steepest, steepest + FINE_BINS / 2].every((at) =>
          apart(b, at),
        ),
      ),
    )
    if (second > 0 && rises[steepest] / second < FINE_SURE_RATIO) continue
    const period = (beatsMs[i + AUDIT_WINDOW_BEATS] - beatsMs[i]) / AUDIT_WINDOW_BEATS
    const phase = (best + 0.5) / FINE_BINS - 0.5
    const folded = Math.abs(phase) > 0.25 ? phase - Math.sign(phase) * 0.5 : phase
    const lowRises = risesOf(lowSum)
    heard.push({
      ms: beatsMs[i + AUDIT_WINDOW_BEATS / 2],
      offsetMs: folded * period + REKORDBOX_BEAT_AFTER_RISE_MS,
      lowRises,
      kick: Math.max(...lowRises),
    })
  }
  const kicks = heard.map((w) => w.kick).sort((a, b) => a - b)
  const typical = kicks[kicks.length >> 1] ?? 0
  const kicked = heard.filter((w) => w.kick >= KICK_RISE_SHARE * typical)
  return {
    kicked: kicked.map(({ ms, offsetMs, lowRises }) => ({ ms, offsetMs, lowRises })),
    total: count - (heard.length - kicked.length),
  }
}

export function auditGrid(
  pcm: Float32Array,
  sampleRate: number,
  beatsMs: number[],
  leadMs: number,
): Pick<GridAudit, 'windows' | 'total'> {
  const { kicked, total } = kickedWindows(pcm, sampleRate, beatsMs, leadMs)
  return { windows: kicked.map(({ ms, offsetMs }) => ({ ms, offsetMs })), total }
}

function fittedBeats(fit: BeatGridFit, shiftMs: number, durationMs: number): number[] {
  const period = 60000 / fit.bpm
  const offset = fit.firstMs + shiftMs + REKORDBOX_BEAT_AFTER_RISE_MS
  const first = offset - Math.floor((offset + START_SLACK_MS) / period) * period
  const beats: number[] = []
  for (let ms = first; ms < durationMs; ms += period) beats.push(Math.max(0, ms))
  return beats
}

export function provisionalGrid(
  fit: BeatGridFit,
  shiftMs: number,
  durationMs: number,
): { ms: number; beat: number }[] {
  return fittedBeats(fit, shiftMs, durationMs).map((ms) => ({ ms: Math.round(ms), beat: 0 }))
}

const SUSTAINED_KICKS = 4

// rekordbox counts bars from where the music is heard to start, not from the first beat of
// the file: a pad or hats intro before the kick must not decide where the 1 falls. A kick
// is a beat whose lows (measured over the first half of its period, before the off-beat
// bass) reach half of what the stronger half of the beats typically have; four in a row
// is a section playing, not a stray hit.
export function numberedGrid(
  pcm: Float32Array,
  sampleRate: number,
  fit: BeatGridFit,
  shiftMs: number,
  durationMs: number,
): { ms: number; beat: number }[] {
  // Unrounded: rekordbox keeps each beat on a whole sample, the milliseconds floored in PQTZ and
  // the rest in PQT2, so a grid rounded here would always write PQT2 as zero.
  const grid = fittedBeats(fit, shiftMs, durationMs).map((ms) => ({ ms }))
  const lows = energy(lowBand(pcm, sampleRate), FINE_HOP)
  const msPerFrame = (FINE_HOP / sampleRate) * 1000
  const period = 60000 / fit.bpm
  const levels = grid.map(({ ms }) => {
    const from = Math.max(0, Math.floor((ms - shiftMs) / msPerFrame))
    const to = Math.min(lows.length, Math.floor((ms - shiftMs + period / 2) / msPerFrame))
    let sum = 0
    for (let f = from; f < to; f++) sum += lows[f]
    return to > from ? sum / (to - from) : 0
  })
  const strongest = [...levels].sort((a, b) => b - a).slice(0, Math.ceil(levels.length / 2))
  const typical = strongest[strongest.length >> 1] ?? 0
  const kicked = levels.map((level) => level >= KICK_RISE_SHARE * typical)
  let one = kicked.findIndex(
    (_, i) => kicked.slice(i, i + SUSTAINED_KICKS).filter(Boolean).length === SUSTAINED_KICKS,
  )
  if (one < 0) one = 0
  return grid.map(({ ms }, i) => ({ ms, beat: ((((i - one) % 4) + 4) % 4) + 1 }))
}

const MIN_SIGNAL_WINDOWS = 6
const HALF_RISE_FLOOR = 0.1
const SPREAD_PERCENTILE = 0.9

const percentile = (xs: number[], share: number): number => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]
}

const middle = (xs: number[]): number => percentile(xs, 0.5)

// Offsets are folded to half a beat by the audit, so a grid between two kicks reads as well
// placed as one on them. The lows' rise at the beat against the rise half a period away is
// what tells them apart. A half-period rise at or below the floor would divide by nothing:
// the margin then reads against the floor, so a window with no kick off the beat still counts
// as a large, finite margin.
export function gridSignals(
  pcm: Float32Array,
  sampleRate: number,
  grid: { ms: number }[],
  fit: BeatGridFit,
  leadMs: number,
): GridSignals | null {
  const { kicked, total } = kickedWindows(
    pcm,
    sampleRate,
    grid.map(({ ms }) => ms),
    leadMs,
  )
  if (kicked.length < MIN_SIGNAL_WINDOWS) return null
  const median = middle(kicked.map((w) => w.offsetMs))
  const third = Math.floor(kicked.length / 3)
  const thirdMedian = (windows: KickedWindow[]) => middle(windows.map((w) => w.offsetMs))
  const onBeat = (w: KickedWindow) => w.lowRises[FINE_BINS / 2]
  const offBeat = (w: KickedWindow) => w.lowRises[0]
  const period = 60000 / fit.bpm
  const fine = fit.fine ?? []
  const fineFirst = fine[0]?.firstMs ?? 0
  const wrapped = fine.map(({ firstMs }) => {
    const d = (((firstMs - fineFirst + period / 2) % period) + period) % period
    return d - period / 2
  })
  const fineMiddle = fine.length === 0 ? 0 : middle(wrapped)
  return {
    heardShare: kicked.length / total,
    spreadP90Ms: percentile(
      kicked.map((w) => Math.abs(w.offsetMs - median)),
      SPREAD_PERCENTILE,
    ),
    fineP90Ms:
      fine.length === 0
        ? period / 2
        : percentile(
            wrapped.map((d) => Math.abs(d - fineMiddle)),
            SPREAD_PERCENTILE,
          ),
    driftMs: thirdMedian(kicked.slice(-third)) - thirdMedian(kicked.slice(0, third)),
    onBeatShare: kicked.filter((w) => onBeat(w) > offBeat(w)).length / kicked.length,
    onBeatMargin: middle(kicked.map((w) => onBeat(w) / Math.max(offBeat(w), HALF_RISE_FLOOR))),
  }
}
