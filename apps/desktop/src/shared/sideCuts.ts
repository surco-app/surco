// Where a recorded vinyl side splits into tracks, from its RMS level in dB, one value
// per SIDE_LEVEL_STEP_SEC. The window calls these on every click, so they only read
// the levels. The ranking and the fit to release lengths are the measured prototype's:
// their constants change only with a new measurement.

export const SIDE_LEVEL_STEP_SEC = 0.1

// sec is the middle of the gap; score is how far below the music it falls (dB) times
// how long it stays there (s).
export interface SideGap {
  sec: number
  score: number
}

// startSec and endSec bound the music, without lead-in and run-out.
export interface SideGaps {
  gaps: SideGap[]
  startSec: number
  endSec: number
}

// gap is false when nothing quiet was found and the cut sits where the lengths put it.
export interface SideCut {
  sec: number
  gap: boolean
}

interface RankOptions {
  minTrackSec?: number
  separationSec?: number
}

// Relative to the music around it, never absolute: surface noise sets a different
// floor on every record.
const QUIET_MARGIN_DB = 10
// Depth stops counting here, so a short dropout to digital silence can't outrank a
// real gap that only falls to surface noise.
const DEPTH_CAP_DB = 25
const CONTEXT_SEC = 20
// Skipped on both sides of a point so the gap itself doesn't count as its music.
const HOLE_SEC = 3
const WINDOW_SEC = 3
const MIN_TRACK_SEC = 45
const CLEAR_GAP_SCORE = 25

// Lengths given: two close candidates are both worth keeping, and tracks can be short.
const GUIDED_CANDIDATES = { minTrackSec: 20, separationSec: 4 }
const NEAR_SEC = 15
// Turntable speed and hand-typed release lengths: this much drift costs nothing.
const FREE_DRIFT_SEC = 2
const DRIFT_COST = 1.5
const MAX_GAP_REWARD = 30
const END_DRIFT_SEC = 3
const END_DRIFT_COST = 1.5
const BEAM_WIDTH = 200

const steps = (sec: number): number => Math.round(sec / SIDE_LEVEL_STEP_SEC)

function percentile(levels: number[], from: number, to: number, q: number): number {
  const slice = levels.slice(Math.max(0, from), Math.max(0, to))
  if (slice.length < 20) return -100
  slice.sort((a, b) => a - b)
  return slice[Math.floor(slice.length * q)]
}

// The level of the music around a point is the quieter of its two sides: a fade or a
// quiet ending is only low against one of them, a gap is low against both.
function musicAround(levels: number[], at: number): number {
  const hole = steps(HOLE_SEC)
  const context = steps(CONTEXT_SEC)
  return Math.min(
    percentile(levels, at - hole - context, at - hole, 0.6),
    percentile(levels, at + hole, at + hole + context, 0.6),
  )
}

export function rankGaps(levelsDb: ArrayLike<number>, options: RankOptions = {}): SideGaps {
  const levels = Array.from(levelsDb)
  if (levels.length === 0) return { gaps: [], startSec: 0, endSec: 0 }
  const minTrack = steps(options.minTrackSec ?? MIN_TRACK_SEC)
  const separationSec = options.separationSec ?? options.minTrackSec ?? MIN_TRACK_SEC
  const half = steps(WINDOW_SEC)
  const audible = percentile(levels, 0, levels.length, 0.5) - 20
  const first = levels.findIndex((level) => level > audible)
  let last = levels.length - 1
  while (last > 0 && levels[last] <= audible) last--

  // The surroundings barely move within half a second and sorting them is the costly
  // part, so they are measured every fifth step.
  const music: number[] = []
  for (let i = first; i <= last; i += 5) music[i] = musicAround(levels, i)

  const candidates: { at: number; index: number; score: number }[] = []
  for (let i = first + minTrack; i <= last - minTrack; i++) {
    const around = music[first + Math.round((i - first) / 5) * 5] ?? -100
    let area = 0
    let weighted = 0
    for (let k = i - half; k <= i + half; k++) {
      const depth = Math.min(DEPTH_CAP_DB, Math.max(0, around - levels[k] - QUIET_MARGIN_DB))
      area += depth
      weighted += depth * k
    }
    if (area > 0)
      candidates.push({ index: i, at: weighted / area, score: area * SIDE_LEVEL_STEP_SEC })
  }
  candidates.sort((a, b) => b.score - a.score)

  const chosen: typeof candidates = []
  for (const candidate of candidates) {
    const apart = chosen.every(
      (other) => Math.abs(other.index - candidate.index) * SIDE_LEVEL_STEP_SEC >= separationSec,
    )
    if (apart) chosen.push(candidate)
  }

  return {
    gaps: chosen.map(({ at, score }) => ({ sec: (at + 0.5) * SIDE_LEVEL_STEP_SEC, score })),
    startSec: first * SIDE_LEVEL_STEP_SEC,
    endSec: (last + 1) * SIDE_LEVEL_STEP_SEC,
  }
}

export function cutsForCount(levelsDb: ArrayLike<number>, count: number): SideCut[] {
  return rankGaps(levelsDb)
    .gaps.slice(0, Math.max(0, count - 1))
    .map(({ sec }) => ({ sec, gap: true }))
    .sort((a, b) => a.sec - b.sec)
}

export function suggestedCount(levelsDb: ArrayLike<number>): number {
  return 1 + rankGaps(levelsDb).gaps.filter((gap) => gap.score >= CLEAR_GAP_SCORE).length
}

// One cut per boundary between the given lengths. Each is measured from the cut
// before it, so speed drift doesn't pile up along the side.
export function cutsForDurations(levelsDb: ArrayLike<number>, durationsSec: number[]): SideCut[] {
  const { gaps, startSec, endSec } = rankGaps(levelsDb, GUIDED_CANDIDATES)
  let paths: { sec: number; cost: number; cuts: SideCut[] }[] = [
    { sec: startSec, cost: 0, cuts: [] },
  ]
  for (const duration of durationsSec.slice(0, -1)) {
    const next: typeof paths = []
    for (const path of paths) {
      const want = path.sec + duration
      for (const gap of gaps) {
        const off = Math.abs(gap.sec - want)
        if (off > NEAR_SEC) continue
        next.push({
          sec: gap.sec,
          cost:
            path.cost +
            DRIFT_COST * Math.max(0, off - FREE_DRIFT_SEC) -
            Math.min(MAX_GAP_REWARD, gap.score),
          cuts: [...path.cuts, { sec: gap.sec, gap: true }],
        })
      }
      next.push({ sec: want, cost: path.cost, cuts: [...path.cuts, { sec: want, gap: false }] })
    }
    paths = next.sort((a, b) => a.cost - b.cost).slice(0, BEAM_WIDTH)
  }

  const lastDuration = durationsSec[durationsSec.length - 1] ?? 0
  const total = (path: (typeof paths)[number]): number =>
    path.cost +
    END_DRIFT_COST * Math.max(0, Math.abs(endSec - path.sec - lastDuration) - END_DRIFT_SEC)
  const best = paths.reduce((a, b) => (total(b) < total(a) ? b : a))
  return best.cuts.filter((cut) => cut.sec < endSec)
}

// The quiet stretch a cut sits in, as the first and one-past-last quiet steps.
function quietRun(levels: number[], sec: number): { from: number; to: number } | null {
  const at = Math.floor(sec / SIDE_LEVEL_STEP_SEC)
  const threshold = musicAround(levels, at) - QUIET_MARGIN_DB
  if (!(levels[at] < threshold)) return null
  let from = at
  while (from > 0 && levels[from - 1] < threshold) from--
  let to = at + 1
  while (to < levels.length && levels[to] < threshold) to++
  return { from, to }
}

// cuts must be in time order. The silence of a gap belongs to neither neighbour; a cut
// without one is shared, so no music is lost.
export function trackRanges(
  levelsDb: ArrayLike<number>,
  cuts: SideCut[],
): { startSec: number; endSec: number }[] {
  const levels = Array.from(levelsDb)
  const music = rankGaps(levels)
  const ranges: { startSec: number; endSec: number }[] = []
  let startSec = music.startSec
  for (const cut of cuts) {
    const run = cut.gap ? quietRun(levels, cut.sec) : null
    ranges.push({ startSec, endSec: run ? run.from * SIDE_LEVEL_STEP_SEC : cut.sec })
    startSec = run ? run.to * SIDE_LEVEL_STEP_SEC : cut.sec
  }
  ranges.push({ startSec, endSec: music.endSec })
  return ranges
}
