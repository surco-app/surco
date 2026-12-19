import { AUDIT_STEP_BEATS, type GridAudit } from '../shared/gridAudit'
import { START_SLACK_MS } from '../shared/gridEdit'
import {
  type GridEngine,
  type GridEngineData,
  type GridMeasureInput,
  gridEngine,
} from '../shared/gridEngine'
import type { GridSignals } from '../shared/gridSure'
import { settleHalves } from '../shared/halfBeat'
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

// In a full mix a bass a sixteenth after the kick can rise more than the kick does, and the
// steepest rise of the whole band is then a quarter beat late (Jetlag, I Try To Find, Talking: 24
// good rekordbox grids in a collection of 1,673 that Auto moved by 70 to 110 ms). A kick clicks
// and a bass does not, so the rise of the band above 2 kHz is added to choose the hit.
const CLICK_EDGE_HZ = 2000
// The whole band still times the hit, as it was calibrated against rekordbox: the choice snaps to
// its nearest rise within 1/48 of a beat, 9 ms at 140 BPM.
const SNAP_BEAT_SHARE = 1 / 48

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

// Which way of hearing the hit a kept fit or audit came from. 2 chooses it by the kick's click;
// what was kept before carries none and is heard again when its DJ asks about the track. 3 reads
// the grid continuously, where 2 could move a whole step for under a millisecond, and hears
// rekordbox's grid with its PQT2 fractions: the list shows what 2 read until its sweep hears the
// track again, once. 4 stops folding a long stretch heard at another level half a beat away, so a
// track whose kicks come back late after a pause no longer reads on the off-beat.
export const GRID_DETECTOR = 4

export interface BeatGridFit {
  bpm: number
  firstMs: number
  phases?: { ms: number; firstMs: number }[]
  fine?: { ms: number; firstMs: number }[]
  detector?: number
  // What the engine the app is built with read from the audio. A fit kept before it read anything
  // has none, and is read as it always was.
  engineData?: GridEngineData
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

export function risesOf(mean: (bin: number) => number, bins: number): number[] {
  const reach = (2 * bins) / BINS
  return Array.from({ length: bins }, (_, b) => {
    let rise = 0
    for (let k = 1; k <= reach; k++) rise += mean(b + k) - mean(b - k)
    return rise
  })
}

// Where the hit starts: the bin the whole band and the click together rise most at, moved to the
// nearest rise of the whole band. An off-beat hat over a bass clicks and rises like a kick, and it
// starts a bin or two apart from where the kick would be read, so a window is read on the half the
// kick is in, told as phaseScoreOf tells it for the whole track.
function hitBin(
  full: number[],
  click: number[],
  level: (bin: number) => number,
  low: (bin: number) => number,
): { best: number; chosen: number; steepest: number; scored: number[] } {
  const bins = full.length
  const scored = full.map((rise, b) => rise + click[b])
  const steepest = scored.indexOf(Math.max(...scored))
  const chosen = hitStart(scored, steepest)
  const peak = (b: number) =>
    full[b] > 0 && full[b] >= full[(b + 1) % bins] && full[b] >= full[(b - 1 + bins) % bins]
  const reach = Math.round(bins * SNAP_BEAT_SHARE)
  const riseNear = (at: number): number | null => {
    for (let k = 0; k <= reach; k++)
      for (const b of [(at + k) % bins, (at - k + bins) % bins]) if (peak(b)) return b
    return null
  }
  const lowsAfter = (b: number) => {
    let sum = 0
    for (let k = 0; k < bins / 4; k++) sum += Math.exp(low(b + k))
    return sum
  }
  const attack = (b: number) => {
    let rise = 0
    for (let k = 0; k < bins / 8; k++) rise += level(b + k) - level(b - 1 - k)
    return rise / (bins / 8)
  }
  const other = (chosen + bins / 2) % bins
  const onKick =
    Math.log(lowsAfter(chosen) / lowsAfter(other)) / LOW_LEVEL_SCALE +
      (attack(chosen) - attack(other)) / ATTACK_SCALE >=
    0
  const turned = onKick ? null : riseNear(other)
  return { best: turned ?? riseNear(chosen) ?? chosen, chosen, steepest, scored }
}

const apartIn =
  (bins: number) =>
  (a: number, b: number): boolean => {
    const d = Math.abs(a - b) % bins
    return Math.min(d, bins - d) > bins / 16
  }

function surestRise(
  bands: Bands,
  periodFrames: number,
  from: number,
  to: number,
): { phase: number; sure: number } {
  const level = foldedMeans(bands.full, periodFrames, FINE_BINS, from, to)
  const { best, chosen, scored } = hitBin(
    risesOf(level, FINE_BINS),
    risesOf(foldedMeans(bands.click, periodFrames, FINE_BINS, from, to), FINE_BINS),
    level,
    foldedMeans(bands.low, periodFrames, FINE_BINS, from, to),
  )
  const apart = apartIn(FINE_BINS)
  const second = Math.max(
    0,
    ...scored.filter((_, b) => apart(b, chosen) && apart(b, chosen + FINE_BINS / 2)),
  )
  return {
    phase: (best + 0.5) / FINE_BINS,
    sure: second > 0 ? scored[chosen] / second : Number.POSITIVE_INFINITY,
  }
}

function steepestRise(
  bands: Bands,
  periodFrames: number,
  from = 0,
  to = bands.full.length,
): number {
  const level = foldedMeans(bands.full, periodFrames, BINS, from, to)
  const { best } = hitBin(
    risesOf(level, BINS),
    risesOf(foldedMeans(bands.click, periodFrames, BINS, from, to), BINS),
    level,
    foldedMeans(bands.low, periodFrames, BINS, from, to),
  )
  return (best + 0.5) / BINS
}

interface Bands {
  full: Float32Array
  click: Float32Array
  low: Float32Array
}

function highBand(pcm: Float32Array, sampleRate: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * CLICK_EDGE_HZ) / sampleRate)
  const out = new Float32Array(pcm.length)
  let once = 0
  let twice = 0
  for (let i = 0; i < pcm.length; i++) {
    once += a * (pcm[i] - once)
    const first = pcm[i] - once
    twice += a * (first - twice)
    out[i] = first - twice
  }
  return out
}

function bandsOf(pcm: Float32Array, sampleRate: number, hop: number): Bands {
  return {
    full: energy(pcm, hop),
    click: energy(highBand(pcm, sampleRate), hop),
    low: energy(lowBand(pcm, sampleRate), hop),
  }
}

// The engine is a module of its own, out of the public tests' reach. One that fails reads nothing,
// and the track keeps the fit the public detector heard instead of going unmeasured.
function measured(engine: GridEngine, input: GridMeasureInput): GridEngineData | undefined {
  try {
    return engine.measure(input)
  } catch {
    return undefined
  }
}

export function fitBeatGrid(
  pcm: Float32Array,
  sampleRate: number,
  engine: GridEngine = gridEngine,
): BeatGridFit | null {
  const coarse = detectBpm(pcm.subarray(0, sampleRate * COARSE_SECONDS), sampleRate)
  if (!coarse) return null
  const { bpm } = coarse
  const periodFrames = (60 * sampleRate) / HOP / bpm
  const bands = bandsOf(pcm, sampleRate, HOP)
  const periodMs = 60000 / bpm
  const fit = {
    bpm,
    firstMs: steepestRise(bands, periodFrames) * periodMs,
    phases: phasesOf(bands, periodFrames, periodMs, sampleRate),
    fine: finePhasesOf(pcm, bpm, sampleRate),
    detector: GRID_DETECTOR,
  }
  const engineData = measured(engine, {
    low: bands.low,
    full: bands.full,
    sampleRate,
    hop: HOP,
    fit: { bpm, firstMs: fit.firstMs, phases: fit.phases },
  })
  // No key at all when the engine reads nothing: the cache compares fits, and the basic engine
  // has to keep exactly the fit this detector always kept.
  return engineData === undefined ? fit : { ...fit, engineData }
}

function finePhasesOf(
  pcm: Float32Array,
  bpm: number,
  sampleRate: number,
): { ms: number; firstMs: number }[] {
  const bands = bandsOf(pcm, sampleRate, FINE_HOP)
  const levels = bands.full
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
    const { phase, sure } = surestRise(bands, periodFrames, from, from + window)
    if (sure < FINE_SURE_RATIO) continue
    out.push({ ms: (from + window / 2) * msPerFrame, firstMs: phase * periodMs })
  }
  return out
}

function phasesOf(
  bands: Bands,
  periodFrames: number,
  periodMs: number,
  sampleRate: number,
): { ms: number; firstMs: number }[] {
  const levels = bands.full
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
      firstMs: steepestRise(bands, periodFrames, from, from + window) * periodMs,
    })
  }
  return out
}

export type GridAuditRun = Pick<GridAudit, 'windows' | 'total'> & {
  minutes: number
  fit: BeatGridFit | null
}

const AUDIT_WINDOW_BEATS = 16
// Read in whole 192nds of a beat, a window's reading moved in steps of 2.4 ms at 128 BPM: a grid
// floored to the millisecond tipped a step in one case in six, and a hit between two rises
// swung from one to the other. The window is read with its bins laid at twelve offsets, a
// twelfth of a bin apart, and the readings averaged: each moves only when its own edges are
// crossed, so together they move with the beats, and on average they read where the whole-bin
// reading did over every place its bins could fall, which is what the tolerance and the sure
// ratio were set on. A parabola through the peak, or bins shared between neighbours, read the
// asymmetric rise of a kick 0.4 to 1.7 ms earlier than that. What is left is a step of a
// twelfth of a bin, 0.2 ms at 128 BPM; each offset more costs some 0.65 ms of a 25 ms audit.
const AUDIT_OFFSETS = 12
const AUDIT_SUB_BINS = FINE_BINS * AUDIT_OFFSETS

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
}

// Running totals over the sub-bins, twice round, so a bin that wraps past the last sub-bin is
// still one difference.
function runningTotals(sub: Float64Array): Float64Array {
  const out = new Float64Array(2 * AUDIT_SUB_BINS + 1)
  for (let s = 0; s < 2 * AUDIT_SUB_BINS; s++) out[s + 1] = out[s] + sub[s % AUDIT_SUB_BINS]
  return out
}

// risesOf over means already taken, as an array: called through a closure for every bin, it
// took a third of the audit's time across the offsets. The sums run in the same order, so the
// rises are the same to the last bit.
export function risesIn(means: Float64Array): number[] {
  const reach = (2 * FINE_BINS) / BINS
  const rises = new Array<number>(FINE_BINS)
  for (let b = 0; b < FINE_BINS; b++) {
    let rise = 0
    for (let k = 1; k <= reach; k++) {
      const up = b + k
      const down = b - k
      rise +=
        means[up < FINE_BINS ? up : up - FINE_BINS] - means[down < 0 ? down + FINE_BINS : down]
    }
    rises[b] = rise
  }
  return rises
}

// One window read with its bins laid from an offset of a fraction of a bin: the sums of those bins, as the
// whole-bin audit took them, from the sub-bins they cover.
function readAtOffset(
  totals: Float64Array[],
  hitTotals: Float64Array,
  offset: number,
): { phase: number; sure: boolean; kick: number } {
  const logMeans = totals.map(() => new Float64Array(FINE_BINS))
  for (let b = 0; b < FINE_BINS; b++) {
    const from = b * AUDIT_OFFSETS - offset + AUDIT_SUB_BINS
    const to = from + AUDIT_OFFSETS
    const hits = hitTotals[to] - hitTotals[from]
    for (let band = 0; band < totals.length; band++)
      logMeans[band][b] = Math.log(
        (totals[band][to] - totals[band][from]) / (hits || 1) + LEVEL_FLOOR,
      )
  }
  const meanOf = (band: number) => {
    const means = logMeans[band]
    return (bin: number): number =>
      means[bin < 0 ? bin + FINE_BINS : bin < FINE_BINS ? bin : bin - FINE_BINS]
  }
  const [level, low] = [meanOf(0), meanOf(1)]
  const { best, chosen, steepest, scored } = hitBin(
    risesIn(logMeans[0]),
    risesIn(logMeans[2]),
    level,
    low,
  )
  const apart = apartIn(FINE_BINS)
  const half = FINE_BINS / 2
  let second = 0
  for (let b = 0; b < FINE_BINS; b++)
    if (
      scored[b] > second &&
      apart(b, chosen) &&
      apart(b, chosen + half) &&
      apart(b, steepest) &&
      apart(b, steepest + half)
    )
      second = scored[b]
  return {
    phase: (best + 0.5 - offset / AUDIT_OFFSETS) / FINE_BINS - 0.5,
    sure: !(second > 0 && scored[steepest] / second < FINE_SURE_RATIO),
    kick: Math.max(...risesIn(logMeans[1])),
  }
}

function kickedWindows(
  pcm: Float32Array,
  sampleRate: number,
  beatsMs: number[],
  leadMs: number,
): { kicked: KickedWindow[]; total: number } {
  const { full: levels, click: clicks, low: lows } = bandsOf(pcm, sampleRate, FINE_HOP)
  const msPerFrame = (FINE_HOP / sampleRate) * 1000
  let total = 0
  for (const l of levels) total += l
  const loud = (total / Math.max(1, levels.length)) * SILENT_WINDOW_RATIO
  const heard: (KickedWindow & { period: number; kick: number })[] = []
  let count = 0
  for (let i = 0; i + AUDIT_WINDOW_BEATS < beatsMs.length; i += AUDIT_STEP_BEATS) {
    count++
    const subSums = [levels, lows, clicks].map(() => new Float64Array(AUDIT_SUB_BINS))
    const subHits = new Float64Array(AUDIT_SUB_BINS)
    let level = 0
    let frames = 0
    for (let k = i; k < i + AUDIT_WINDOW_BEATS; k++) {
      const beat = beatsMs[k]
      const period = beatsMs[k + 1] - beat
      // The frames from the first half beat on, up to the next: flooring started on the frame
      // before it, which fell outside the beat and was skipped, and so one frame of every
      // off-beat went unheard, a different one for every 1.45 ms the grid moved.
      const from = Math.max(0, Math.ceil((beat - period / 2 - leadMs) / msPerFrame))
      const to = Math.min(levels.length, Math.ceil((beat + period / 2 - leadMs) / msPerFrame))
      for (let f = from; f < to; f++) {
        const sub = Math.floor(((f * msPerFrame + leadMs - beat) / period + 0.5) * AUDIT_SUB_BINS)
        if (sub < 0 || sub >= AUDIT_SUB_BINS) continue
        subSums[0][sub] += levels[f]
        subSums[1][sub] += lows[f]
        subSums[2][sub] += clicks[f]
        subHits[sub]++
        level += levels[f]
        frames++
      }
    }
    if (frames === 0 || level / frames < loud) continue
    const totals = subSums.map(runningTotals)
    const hitTotals = runningTotals(subHits)
    const reads = Array.from({ length: AUDIT_OFFSETS }, (_, offset) =>
      readAtOffset(totals, hitTotals, offset),
    )
    // A window counts when most of its offsets are sure of the hit, as the whole-bin audit was
    // sure of it at most of the places its bins could fall.
    if (2 * reads.filter((r) => r.sure).length < AUDIT_OFFSETS) continue
    const period = (beatsMs[i + AUDIT_WINDOW_BEATS] - beatsMs[i]) / AUDIT_WINDOW_BEATS
    // Offsets are brought within a quarter beat of the first, so a hit read either side of a
    // wrap is averaged once and not as its mean with the other side. On a grid at half the tempo
    // an equal kick sits on either half and each offset may take either, so the mean is taken
    // over both halves and then put on the half most offsets heard. Which half the window is on
    // across the track is left to settleHalves.
    const first = reads[0].phase
    const aligned =
      reads.reduce((sum, r) => sum + r.phase - Math.round((r.phase - first) / 0.5) * 0.5, 0) /
      AUDIT_OFFSETS
    const onAligned = reads.filter((r) => {
      const apart = r.phase - aligned
      return Math.abs(apart - Math.round(apart)) < 0.25
    }).length
    const mean = 2 * onAligned >= AUDIT_OFFSETS ? aligned : aligned + 0.5
    heard.push({
      ms: beatsMs[i + AUDIT_WINDOW_BEATS / 2],
      offsetMs: (mean - Math.ceil(mean - 0.5)) * period,
      period,
      kick: reads.reduce((sum, r) => sum + r.kick, 0) / AUDIT_OFFSETS,
    })
  }
  const kicks = heard.map((w) => w.kick).sort((a, b) => a - b)
  const typical = kicks[kicks.length >> 1] ?? 0
  const kicked = heard.filter((w) => w.kick >= KICK_RISE_SHARE * typical)
  // A window heard on the other half is folded unless a long run of them sits at another level
  // than the kicks around it, a real jump in the music. Settled on the median period, each
  // window then moves by its own half beat.
  const typicalPeriod = percentile(
    kicked.map((w) => w.period),
    0.5,
  )
  const settled = settleHalves(
    kicked.map(({ ms, offsetMs }) => ({ ms, d: offsetMs })),
    typicalPeriod,
  )
  return {
    kicked: kicked.map(({ ms, offsetMs, period }, i) => ({
      ms,
      offsetMs:
        offsetMs +
        (Math.round((settled[i] - offsetMs) / (typicalPeriod / 2)) * period) / 2 +
        REKORDBOX_BEAT_AFTER_RISE_MS,
    })),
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

const percentile = (xs: number[], share: number): number => {
  const sorted = [...xs].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]
}

// Scales of the two half-beat measures over the locked grids of a real collection, so each
// weighs the same in the sum; measured 09/12 on 971 tracks (docs/rejilla-propia-medicion.md).
const LOW_LEVEL_SCALE = 0.5258
const ATTACK_SCALE = 0.4837

// Lows in the first quarter beat after each candidate: where the kick sounds.
function lowsAfter(lows: Float32Array, periodFrames: number, phase: number): number {
  const width = Math.max(1, Math.round(periodFrames / 4))
  let sum = 0
  let n = 0
  for (let start = phase * periodFrames; start + width < lows.length; start += periodFrames) {
    const from = Math.floor(start)
    for (let f = from; f < from + width; f++) sum += lows[f]
    n += width
  }
  return n ? sum / n : 0
}

// How much louder the eighth of a beat after each candidate is than the eighth before it: a kick
// jumps there, a bass held across the off-beat barely changes.
function attackOver(levels: Float32Array, at: number, width: number): number {
  if (at - width < 0 || at + width > levels.length) return 0
  let after = 0
  let before = 0
  for (let f = 0; f < width; f++) {
    after += Math.log(levels[at + f] + LEVEL_FLOOR)
    before += Math.log(levels[at - 1 - f] + LEVEL_FLOOR)
  }
  return (after - before) / width
}

function attackAt(levels: Float32Array, periodFrames: number, phase: number): number {
  const width = Math.max(1, Math.round(periodFrames / 8))
  let sum = 0
  let n = 0
  for (let start = phase * periodFrames; start + width < levels.length; start += periodFrames) {
    const at = Math.round(start)
    if (at - width < 0) continue
    sum += attackOver(levels, at, width)
    n++
  }
  return n ? sum / n : 0
}

// The steepest rise of the whole band lands on an off-beat bass louder than the kick in about one
// track in ten, and the audit folds that error away. The kick is both lower and sharper than that
// bass, so the beat goes where the two measures together say the kick is; positive keeps the
// fitted phase, and the further from zero, the surer.
function phaseScoreOf(
  lows: Float32Array,
  levels: Float32Array,
  sampleRate: number,
  fit: BeatGridFit,
): number {
  const periodFrames = (60 * sampleRate) / HOP / fit.bpm
  const kept = ((((fit.firstMs * fit.bpm) / 60000) % 1) + 1) % 1
  const turned = (kept + 0.5) % 1
  const low = Math.log(
    (lowsAfter(lows, periodFrames, kept) + LEVEL_FLOOR) /
      (lowsAfter(lows, periodFrames, turned) + LEVEL_FLOOR),
  )
  const attack = attackAt(levels, periodFrames, kept) - attackAt(levels, periodFrames, turned)
  return low / LOW_LEVEL_SCALE + attack / ATTACK_SCALE
}

// Least squares over the audit's offsets against time, done twice: the second time without the
// windows more than three median deviations off the first line, which are a fill or a break read
// as a kick, not the tempo drifting.
function driftLine(windows: { ms: number; offsetMs: number }[]): { a: number; b: number } | null {
  if (windows.length < MIN_SIGNAL_WINDOWS) return null
  const fitted = (pts: { ms: number; offsetMs: number }[]) => {
    const mx = pts.reduce((s, p) => s + p.ms, 0) / pts.length
    const my = pts.reduce((s, p) => s + p.offsetMs, 0) / pts.length
    let sxy = 0
    let sxx = 0
    for (const p of pts) {
      sxy += (p.ms - mx) * (p.offsetMs - my)
      sxx += (p.ms - mx) ** 2
    }
    const b = sxx ? sxy / sxx : 0
    return { a: my - b * mx, b }
  }
  const first = fitted(windows)
  const off = windows.map((w) => Math.abs(w.offsetMs - (first.a + first.b * w.ms)))
  const mad = percentile(off, 0.5) || 1
  const kept = windows.filter((_, i) => off[i] <= 3 * mad)
  return kept.length >= MIN_SIGNAL_WINDOWS ? fitted(kept) : first
}

const RETURN_GAP_BEATS = 4
const KICK_LEVEL_SHARE = 0.5
const KICK_ATTACK = 0.1

// Where the kick comes back after at least four beats without it, counted by place in the bar
// from Surco's 1: a drop or the end of a break falls on the 1, so on a track whose 1 is right the
// first count is the largest.
function kickReturnsOf(
  lows: Float32Array,
  sampleRate: number,
  beats: { ms: number; beat: number }[],
  bpm: number,
  leadMs: number,
): number[] {
  const msPerFrame = (HOP / sampleRate) * 1000
  const width = Math.max(1, Math.round((60 * sampleRate) / HOP / bpm / 8))
  const frameOf = (ms: number) => Math.round((ms - leadMs) / msPerFrame)
  const level = beats.map(({ ms }) => {
    const at = frameOf(ms)
    let sum = 0
    let n = 0
    for (let f = Math.max(0, at); f < Math.min(lows.length, at + width); f++) {
      sum += lows[f]
      n++
    }
    return n ? sum / n : 0
  })
  const attack = beats.map(({ ms }) => attackOver(lows, frameOf(ms), width))
  const typical = percentile(level, 0.5) ?? 0
  const kick = level.map((l, i) => l > KICK_LEVEL_SHARE * typical && attack[i] > KICK_ATTACK)
  const returns = [0, 0, 0, 0]
  for (let i = RETURN_GAP_BEATS; i < kick.length; i++)
    if (kick[i] && kick.slice(i - RETURN_GAP_BEATS, i).every((k) => !k))
      returns[beats[i].beat - 1]++
  return returns
}

// The grid Surco writes into rekordbox: the fitted grid bent along the kick so a tempo heard a
// hair off does not drift by the end, then turned onto the kick when it sits on the off-beat. It
// is laid again from its new anchor and period, so it still runs from the start of the file to
// its end. The signals are measured on the grid that is written, for gridIsSure.
export function ownBeatGrid(
  pcm: Float32Array,
  sampleRate: number,
  fit: BeatGridFit,
  shiftMs: number,
  durationMs: number,
): { beats: { ms: number; beat: number }[]; bpm: number; signals: GridSignals | null } | null {
  const lows = energy(lowBand(pcm, sampleRate))
  const levels = energy(pcm)
  const laid = fittedBeats(fit, shiftMs, durationMs)
  if (laid.length === 0) return null
  // The audit folds a kick heard on the other half back to the beat, so the line bends the grid
  // onto the kick or exactly half a beat from it, whichever half the fit took. A long stretch
  // that sits at another level is kept as heard, so a drift past a quarter beat is followed.
  const line = driftLine(auditGrid(pcm, sampleRate, laid, shiftMs).windows)
  // A beat at ms moves to ms + a + b·ms, so the anchor fittedBeats lays the grid from moves the
  // same way and the period stretches by 1 + b.
  const anchor = fit.firstMs + shiftMs + REKORDBOX_BEAT_AFTER_RISE_MS
  const bent = line
    ? {
        ...fit,
        bpm: fit.bpm / (1 + line.b),
        firstMs: anchor + line.a + line.b * anchor - shiftMs - REKORDBOX_BEAT_AFTER_RISE_MS,
      }
    : fit
  // The half is chosen on the bent grid: before it, a tempo heard a hair off slides the kick
  // across the two halves compared over a long track, and the louder off-beat bass can win.
  const onKick =
    phaseScoreOf(lows, levels, sampleRate, bent) >= 0
      ? bent
      : { ...bent, firstMs: bent.firstMs + 30000 / bent.bpm }
  const beats = numberedGrid(pcm, sampleRate, onKick, shiftMs, durationMs)
  if (beats.length === 0) return null
  const audit = auditGrid(
    pcm,
    sampleRate,
    beats.map((b) => b.ms),
    shiftMs,
  )
  if (audit.windows.length < MIN_SIGNAL_WINDOWS) return { beats, bpm: onKick.bpm, signals: null }
  const offsets = audit.windows.map((w) => w.offsetMs)
  const median = percentile(offsets, 0.5)
  const spread = offsets.map((o) => Math.abs(o - median))
  return {
    beats,
    bpm: onKick.bpm,
    signals: {
      phaseScore: phaseScoreOf(lows, levels, sampleRate, onKick),
      slopeMsPerMin: line ? line.b * 60000 : 0,
      kickWindows: audit.windows.length,
      heardShare: audit.windows.length / audit.total,
      spreadP50Ms: percentile(spread, 0.5),
      spreadP90Ms: percentile(spread, 0.9),
      spreadMaxMs: percentile(spread, 1),
      kickReturns: kickReturnsOf(lows, sampleRate, beats, onKick.bpm, shiftMs),
    },
  }
}
