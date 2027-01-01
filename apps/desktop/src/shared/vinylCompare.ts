// Whether a count made by ear is that of a track Surco can read. It looks at where the music
// changes, never at what each part is called: a roll and a base may sound alike to it.

const BAR = 4

// The energy of each beat of a track, in lows, mids and highs.
export interface TrackProfile {
  bands: number[][]
}

export type VinylVerdict =
  | { kind: 'match'; beats: number[]; start: number }
  // What each line lasts in the track, for the ones that differ to be put right.
  | { kind: 'differs'; beats: number[]; start: number }
  | { kind: 'other' }
  | { kind: 'unknown' }

const FLOOR_DB = -30
// Bars looked at on each side of a change.
const SIDE = 4
// A change this loud is as sure as it gets.
const SURE_DB = 9
const CLEAR = 0.5
// A line is only said to last something else when that falls on a change. More than half of one,
// so that two lines are never blamed for the one change between them.
const LINE_COST = 0.7
const BAR_COST = 0.02
const MAX_OFF = 16
const MAX_LEAD = 16
// Quieter than this, a bar is the silence before the record starts.
const SILENT_DB = -25

const mean = (values: number[], from: number, to: number): number => {
  let sum = 0
  for (let i = from; i < to; i++) sum += values[i]
  return sum / (to - from)
}

// How much the music changes at the start of each bar, from 0 to 1, and only where it changes most.
export function changesOf(profile: TrackProfile, phase: number): number[] {
  const bars = Math.floor((profile.bands[0].length - phase) / BAR)
  const raw = new Array<number>(Math.max(0, bars)).fill(0)
  for (const band of profile.bands) {
    const db = raw.map(
      (_, b) => 10 * Math.log10(mean(band, phase + b * BAR, phase + b * BAR + BAR) + 1e-12),
    )
    const top = [...db].sort((a, b) => a - b)[Math.floor(db.length * 0.9)] ?? 0
    const level = db.map((v) => Math.max(FLOOR_DB, v - top))
    for (let b = 1; b < bars; b++) {
      const wide = mean(level, b, Math.min(bars, b + SIDE)) - mean(level, Math.max(0, b - SIDE), b)
      // The bar itself has to change too, or a change would be heard bars before it comes. One
      // that comes halfway through a bar is only whole in the next.
      const way = Math.sign(wide)
      const near = Math.max(
        way * (level[b] - level[b - 1]),
        way * ((level[b + 1] ?? level[b]) - level[b - 1]),
      )
      const both = Math.max(0, Math.min(Math.abs(wide), near))
      raw[b] = Math.max(raw[b], both)
    }
  }
  return raw.map((v, b) => {
    const beside = Math.max(raw[b - 1] ?? 0, raw[b + 1] ?? 0)
    return v >= beside ? Math.min(1, v / SURE_DB) : 0
  })
}

interface Ending {
  // The last loud bar is over, and the last one heard at all. They are apart in a fade.
  loud: number
  heard: number
}

// This far under the last part of a record, it is fading.
const FADE_DB = 5
// A count may stop this many bars off the end: less than the stroke a DJ could have missed.
const END_SLACK = 3

function endingOf(profile: TrackProfile, phase: number, bars: number): Ending {
  const beats = profile.bands[0].map((_, i) =>
    profile.bands.reduce((sum, band) => sum + band[i], 0),
  )
  const top = [...beats].sort((a, b) => a - b)[Math.floor(beats.length * 0.9)] || 1
  const level = Array.from(
    { length: bars },
    (_, b) => 10 * Math.log10(mean(beats, phase + b * BAR, phase + b * BAR + BAR) / top + 1e-12),
  )
  const heard = level.findLastIndex((db) => db >= SILENT_DB) + 1
  // The last part by its own level, as many a record ends on a quieter one.
  const last = level.slice(Math.max(0, heard - 20), Math.max(1, heard - 8)).sort((a, b) => a - b)
  const usual = last[Math.floor(last.length / 2)] ?? 0
  const loud = level.findLastIndex((db) => db >= usual - FADE_DB) + 1
  return { loud: Math.min(loud, heard), heard }
}

function silentBars(profile: TrackProfile, phase: number): number {
  const beats = profile.bands[0].map((_, i) =>
    profile.bands.reduce((sum, band) => sum + band[i], 0),
  )
  const loud = [...beats].sort((a, b) => a - b)[Math.floor(beats.length * 0.9)] ?? 0
  let bar = 0
  while (
    phase + (bar + 1) * BAR <= beats.length &&
    10 * Math.log10(mean(beats, phase + bar * BAR, phase + (bar + 1) * BAR) / (loud || 1) + 1e-12) <
      SILENT_DB
  )
    bar++
  return bar
}

// The limits below come from laying Vicent's label of So Right, and those made from the changes of
// 38 other tracks, over every one of them. Looser, a count passes for that of another song.
const HEARD = 0.7
const EXPLAINED = 0.3
const MAX_LEFT = 24
// With fewer lines, or fewer changes to hear, any track would do.
const FEWEST = 4

interface Fit {
  score: number
  start: number
  bars: number[]
}

// The way of laying the lines over the track that falls on the most changes, where each line
// that does not last what was counted has to earn it.
function fitOf(
  counted: number[],
  changes: number[],
  // The beats skipped to get here, of a bar that is not whole.
  skipped: number,
  silent: number,
  ending: Ending,
): Fit | null {
  const end = changes.length + END_SLACK
  // The last line ends with the music, which is no change to hear. As counted, near is enough.
  const closes = (b: number, off: number): number => {
    const slack = off ? 0 : END_SLACK
    return b >= ending.loud - slack && b <= ending.heard + slack ? 1 : 0
  }
  const at = (b: number): number => changes[b] ?? 0
  let best = new Array<number>(end + 1).fill(-Infinity)
  // Bars of silence before the music are nobody's; with music in them, the first line is longer.
  for (let b = 0; b <= Math.min(MAX_LEAD, end); b++)
    best[b] = b <= silent ? 0 : -LINE_COST - (b + skipped) * BAR_COST
  if (silent === 0) best[0] = -skipped * BAR_COST
  const back: Int32Array[] = []
  counted.forEach((bars, i) => {
    const next = new Array<number>(end + 1).fill(-Infinity)
    const from = new Int32Array(end + 1).fill(-1)
    const last = i === counted.length - 1
    const most = last ? MAX_LEFT : MAX_OFF
    for (let b = 0; b <= end; b++) {
      if (best[b] === -Infinity) continue
      for (let off = -most; off <= most; off++) {
        const to = b + bars + off
        if (bars + off < 1 || to > end) continue
        const cost = off ? LINE_COST + Math.abs(off) * BAR_COST : 0
        const score = best[b] - cost + (last ? closes(to, off) : at(to))
        if (score > next[to]) {
          next[to] = score
          from[to] = b
        }
      }
    }
    back.push(from)
    best = next
  })
  let to = -1
  for (let b = 0; b <= end; b++) if (best[b] > (best[to] ?? -Infinity)) to = b
  if (to < 0) return null
  const score = best[to]
  const bars: number[] = []
  for (let i = counted.length - 1; i >= 0; i--) {
    const b = back[i][to]
    bars.unshift(to - b)
    to = b
  }
  return { score, start: to, bars }
}

export function compareCount(rows: number[], profile: TrackProfile): VinylVerdict {
  const counted = rows.map((beats) => beats / BAR)
  let found: { fit: Fit; phase: number; changes: number[] } | null = null
  let clearest = 0
  for (let phase = 0; phase < BAR; phase++) {
    const changes = changesOf(profile, phase)
    clearest = Math.max(clearest, changes.filter((c) => c >= CLEAR).length)
    const fit = fitOf(
      counted,
      changes,
      phase,
      silentBars(profile, phase),
      endingOf(profile, phase, changes.length),
    )
    if (fit && (!found || fit.score > found.fit.score)) found = { fit, phase, changes }
  }
  return judge(counted, found, clearest)
}

interface Support {
  heard: number
  explained: number
  left: number
  off: number
}

function supportOf(counted: number[], fit: Fit, changes: number[]): Support {
  let at = fit.start
  const edges = new Set<number>()
  for (const bars of fit.bars.slice(0, -1)) {
    at += bars
    edges.add(at)
  }
  const clear = changes.flatMap((c, b) => (c >= CLEAR && b > fit.start ? [b] : []))
  const inside = [...edges]
  return {
    heard:
      inside.filter((b) => (changes[b] ?? 0) >= CLEAR * 0.6).length / Math.max(1, inside.length),
    explained: clear.filter((b) => edges.has(b)).length / Math.max(1, clear.length),
    left: changes.length - fit.start - fit.bars.reduce((a, b) => a + b, 0),
    off: fit.bars.filter((bars, i) => bars !== counted[i]).length,
  }
}

function judge(
  counted: number[],
  found: { fit: Fit; phase: number; changes: number[] } | null,
  clearest: number,
): VinylVerdict {
  if (counted.length < FEWEST || clearest < FEWEST) return { kind: 'unknown' }
  if (!found) return { kind: 'other' }
  const s = supportOf(counted, found.fit, found.changes)
  if (s.heard < HEARD || s.explained < EXPLAINED || s.left > MAX_LEFT) return { kind: 'other' }
  const start = found.phase + found.fit.start * BAR
  const beats = found.fit.bars.map((bars) => bars * BAR)
  if (s.off === 0) return { kind: 'match', beats, start }
  return s.off <= Math.max(1, Math.floor(counted.length / 5))
    ? { kind: 'differs', beats, start }
    : { kind: 'other' }
}
