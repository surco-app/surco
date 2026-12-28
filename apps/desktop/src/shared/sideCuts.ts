// Where a recorded vinyl side splits into tracks, from its RMS level in dB, one value
// per SIDE_LEVEL_STEP_SEC. The window calls these on every click, so they only read
// the levels. The ranking and the fit to release lengths are the measured prototype's:
// their constants change only with a new measurement.

export const SIDE_LEVEL_STEP_SEC = 0.1

// The files a side can be cut from: every sample of a lossless one comes back as it was,
// and cutting a lossy one would encode it again.
export function isLosslessFile(path: string): boolean {
  return /\.(wav|flac|aiff?)$/i.test(path)
}

// sec is the middle of the gap, or its pause when a quiet stretch of a song pulls the middle
// out of it; score is how far below the music it falls (dB) times how long it stays there (s).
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

export interface PlacedCut extends SideCut {
  // Placed by hand: no change of the number of tracks undoes it.
  pinned?: boolean
  // Where it was proposed, when the hand moved it from there.
  from?: number
  // The cut of the release in use whose place it took.
  standsFor?: number
  // Halves a track, with no gap left to propose: which one it was, for the last to go first.
  half?: number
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

// Trimming measures silence from the noise floor, not from the music as the ranking
// does: a fade or a quiet intro sits far below the music and still belongs to the song.
const NOISE_MARGIN_DB = 6
const GAP_REACH_SEC = 3
// How far the middle of a gap can be pulled out of its pause: up to 1.9 s in 120 test sides.
const PAUSE_REACH_SEC = 2
const FLOOR_STEPS = 5
// A shorter burst of noise is a click on the record, not the music coming back.
const MUSIC_STEPS = 3
const EDGE_DIP_STEPS = 2
const PAD_SEC = 0.1
// Quiet for longer than this is part of a song, not a gap between two: keeping silence
// costs far less than losing music, so nothing is trimmed there.
const MAX_GAP_SEC = 8
// The first second of groove at an end of the side has this many steps at the level of its
// gaps, give or take the spread. The rest is the thump of the needle, and no fade, fast or
// slow, stays that long in so narrow a band.
const LANDING_STEPS = 10
const LANDING_LEVEL_STEPS = 7
const LANDING_SPREAD_DB = 3
// How far below the middle level of a side its groove has to be. A steady pad that opens and
// closes the side is seldom that quiet. The price is the silence kept on noisy records with
// the needle up: 6 of 225 gaps in the test sides.
const GROOVE_DEPTH_DB = 30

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

// First and last step of the music. With nothing above the threshold (silence read as
// -Infinity) the whole recording counts.
function musicBounds(levels: number[]): { first: number; last: number } {
  const audible = percentile(levels, 0, levels.length, 0.5) - 20
  const first = levels.findIndex((level) => level > audible)
  if (first < 0) return { first: 0, last: levels.length - 1 }
  let last = levels.length - 1
  while (last > 0 && levels[last] <= audible) last--
  return { first, last }
}

// The lowest half second centred between two steps.
function lowestHalfSecond(
  levels: number[],
  from: number,
  to: number,
): { step: number; db: number } {
  const half = Math.floor(FLOOR_STEPS / 2)
  let step = from
  let db = Number.POSITIVE_INFINITY
  for (let i = Math.max(half, from); i <= Math.min(levels.length - 1 - half, to); i++) {
    let sum = 0
    for (let k = i - half; k <= i + half; k++) sum += levels[k]
    if (sum / FLOOR_STEPS >= db) continue
    db = sum / FLOOR_STEPS
    step = i
  }
  return { step, db }
}

// The first step of the music met walking from a gap in one direction.
function musicFrom(
  levels: number[],
  from: number,
  direction: 1 | -1,
  threshold: number,
): number | null {
  let loud = 0
  for (let k = from; k >= 0 && k < levels.length; k += direction) {
    loud = levels[k] > threshold ? loud + 1 : 0
    if (loud === MUSIC_STEPS) return k - direction * (MUSIC_STEPS - 1)
  }
  return null
}

// The last step of the music before the quiet run a step is in, and the first one after it.
// null when the step is in the music.
function quietRun(
  levels: number[],
  at: number,
  threshold: number,
): { before: number | null; after: number | null } | null {
  let low = at
  while (low >= 0 && levels[low] > threshold) low--
  let high = at
  while (high < levels.length && levels[high] > threshold) high++
  if (high - low - 1 >= MUSIC_STEPS) return null
  return {
    before: musicFrom(levels, low, -1, threshold),
    after: musicFrom(levels, high, 1, threshold),
  }
}

// A quiet intro or a fade beside a pause counts as gap too and pulls its middle into the song.
// Cut there, one track would keep a piece of the other, so it goes to the pause.
function intoPause(levels: number[], at: number): number {
  const reach = steps(PAUSE_REACH_SEC)
  const pause = lowestHalfSecond(levels, Math.ceil(at) - reach, Math.floor(at) + reach)
  return quietRun(levels, Math.floor(at + 0.5), pause.db + NOISE_MARGIN_DB) ? at : pause.step
}

export function rankGaps(levelsDb: ArrayLike<number>, options: RankOptions = {}): SideGaps {
  const levels = Array.from(levelsDb)
  if (levels.length === 0) return { gaps: [], startSec: 0, endSec: 0 }
  const minTrack = steps(options.minTrackSec ?? MIN_TRACK_SEC)
  const separationSec = options.separationSec ?? options.minTrackSec ?? MIN_TRACK_SEC
  const half = steps(WINDOW_SEC)
  const { first, last } = musicBounds(levels)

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
    gaps: chosen.map(({ at, score }) => ({
      sec: (intoPause(levels, at) + 0.5) * SIDE_LEVEL_STEP_SEC,
      score,
    })),
    startSec: first * SIDE_LEVEL_STEP_SEC,
    endSec: (last + 1) * SIDE_LEVEL_STEP_SEC,
  }
}

// What is measured over a whole side is kept for as long as its levels are: ranking one takes
// about 100 ms and the window asks on every click, and trimming one asks on every move of a
// dragged cut.
function remembered<T>(measure: (levelsDb: ArrayLike<number>) => T) {
  const known = new WeakMap<ArrayLike<number>, T>()
  return (levelsDb: ArrayLike<number>): T => {
    const kept = known.get(levelsDb)
    if (kept !== undefined) return kept
    const measured = measure(levelsDb)
    known.set(levelsDb, measured)
    return measured
  }
}

const rankingOf = remembered((levelsDb) => rankGaps(levelsDb))

export function cutsForCount(levelsDb: ArrayLike<number>, count: number): SideCut[] {
  return rankingOf(levelsDb)
    .gaps.slice(0, Math.max(0, count - 1))
    .map(({ sec }) => ({ sec, gap: true }))
    .sort((a, b) => a.sec - b.sec)
}

export function suggestedCount(levelsDb: ArrayLike<number>): number {
  return 1 + rankingOf(levelsDb).gaps.filter((gap) => gap.score >= CLEAR_GAP_SCORE).length
}

// The middle of every gap of the side, the clearest first.
export function gapSeconds(levelsDb: ArrayLike<number>): number[] {
  return rankingOf(levelsDb).gaps.map(({ sec }) => sec)
}

// How long the music lasts, without the lead-in and the run-out.
export function musicSeconds(levelsDb: ArrayLike<number>): number {
  const { startSec, endSec } = rankingOf(levelsDb)
  return endSec - startSec
}

// Whether a cut put here by hand is in a gap, by the ranking's own measure. Over half a
// second, or the space between two beats would pass for one.
export function isQuietAt(levelsDb: ArrayLike<number>, sec: number): boolean {
  const levels = Array.from(levelsDb)
  const at = Math.floor(sec / SIDE_LEVEL_STEP_SEC)
  const from = Math.max(0, at - Math.floor(FLOOR_STEPS / 2))
  const around = levels.slice(from, from + FLOOR_STEPS)
  const level = around.reduce((sum, value) => sum + value, 0) / around.length
  return level < musicAround(levels, at) - QUIET_MARGIN_DB
}

// One cut per boundary between the given lengths. Each is measured from the cut
// before it, so speed drift doesn't pile up along the side. There can be fewer than
// length - 1: a boundary past the end of the audio, or not after the one before it, is
// dropped.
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
        if (gap.sec <= path.sec) continue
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
  return best.cuts.filter(
    (cut, i) => cut.sec < endSec && cut.sec > (best.cuts[i - 1]?.sec ?? startSec),
  )
}

// Where the music on each side of a cut ends and starts again, in seconds, always with the
// cut between them. A quieter pause seconds away says nothing about this one, so the floor
// is read in the pause of the cut and nowhere else. It may be a quiet passage of a song, so
// it never counts above the side's own.
function gapEdges(
  levels: number[],
  sec: number,
  sideFloorDb: number,
): { endSec: number; startSec: number } | null {
  // Seconds are sums of tenths, which can fall a hair short of the step they name.
  const at = Math.min(levels.length - 1, Math.floor(sec / SIDE_LEVEL_STEP_SEC + 1e-6))
  const thresholdOver = (floorDb: number): number =>
    Math.min(floorDb, sideFloorDb) + NOISE_MARGIN_DB
  const around = quietRun(levels, at, thresholdOver(lowestHalfSecond(levels, at, at).db))
  if (!around) return null
  const { db: floorDb } = lowestHalfSecond(
    levels,
    (around.before ?? -1) + 1,
    (around.after ?? levels.length) - 1,
  )
  const run = quietRun(levels, at, thresholdOver(floorDb))
  if (!run || run.before === null || run.after === null) return null
  if (run.after - run.before - 1 > steps(MAX_GAP_SEC)) return null
  return {
    endSec: Math.min(sec, (run.before + 1) * SIDE_LEVEL_STEP_SEC + PAD_SEC),
    startSec: Math.max(sec, run.after * SIDE_LEVEL_STEP_SEC - PAD_SEC),
  }
}

// Moves a bound of the side outwards for as long as there is something above the noise.
function reachOut(levels: number[], from: number, direction: 1 | -1, threshold: number): number {
  let edge = from
  let quiet = 0
  for (let k = from + direction; k >= 0 && k < levels.length; k += direction) {
    if (levels[k] > threshold) {
      edge = k
      quiet = 0
    } else if (++quiet > EDGE_DIP_STEPS) break
  }
  return edge
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

// Whether the needle came down on, or was lifted off, a groove this quiet at one end of the
// recording: null when that end is no quieter than the groove. The groove holds its level
// from the start, where a fade that ends in silence only passes through it.
function grooveAtEnd(levels: number[], grooveDb: number, direction: 1 | -1): boolean | null {
  const end = direction === 1 ? 0 : levels.length - 1
  const landing = musicFrom(levels, end, direction, grooveDb - NOISE_MARGIN_DB)
  if (landing === end) return null
  if (landing === null) return false
  let level = 0
  for (let i = 0; i < LANDING_STEPS; i++)
    if (Math.abs(levels[landing + direction * i] - grooveDb) < LANDING_SPREAD_DB) level++
  return level >= LANDING_LEVEL_STEPS
}

// How quiet the record gets. The quietest of the file is that, unless it was recorded with
// the needle up: then its clear gaps tell, but only far below the music and if the ends show
// the same groove. Without that proof a quiet passage would pass for the floor, and be trimmed.
function sideFloor(levels: number[], gaps: SideGap[]): number {
  const quietest = percentile(levels, 0, levels.length, 0.01)
  const reach = steps(GAP_REACH_SEC)
  const grooveDb = Math.min(
    ...gaps
      .filter((gap) => gap.score >= CLEAR_GAP_SCORE)
      .map(({ sec }) => lowestHalfSecond(levels, steps(sec) - reach, steps(sec) + reach).db),
  )
  if (grooveDb > percentile(levels, 0, levels.length, 0.5) - GROOVE_DEPTH_DB) return quietest
  const ends = [grooveAtEnd(levels, grooveDb, 1), grooveAtEnd(levels, grooveDb, -1)]
  return ends.includes(true) && !ends.includes(false) ? grooveDb : quietest
}

// The noise floor of a side, and the first and last step of what it holds.
const extentOf = remembered((levelsDb) => {
  const levels = Array.from(levelsDb)
  const floorDb = sideFloor(levels, rankingOf(levelsDb).gaps)
  const threshold = floorDb + NOISE_MARGIN_DB
  const music = musicBounds(levels)
  return {
    floorDb,
    first: reachOut(levels, music.first, -1, threshold),
    last: reachOut(levels, music.last, 1, threshold),
  }
})

// cuts must be in time order. The silence of a gap belongs to neither neighbour; a cut
// without one is shared, so no music is lost. No range ends before it starts, overlaps
// the next or leaves the file, whatever the cuts: a gap is never widened past the cuts
// on either side of it.
export function trackRanges(
  levelsDb: ArrayLike<number>,
  cuts: SideCut[],
): { startSec: number; endSec: number }[] {
  const levels = Array.from(levelsDb)
  const length = levels.length * SIDE_LEVEL_STEP_SEC
  const { floorDb: sideFloorDb, first, last } = extentOf(levelsDb)
  const secs = cuts.map((cut) => clamp(cut.sec, 0, length))
  const ranges: { startSec: number; endSec: number }[] = []
  // A cut in the lead-in pulls the first start back with it.
  let startSec = Math.min(secs[0] ?? length, Math.max(0, first * SIDE_LEVEL_STEP_SEC - PAD_SEC))
  cuts.forEach((cut, i) => {
    const edges = cut.gap ? gapEdges(levels, secs[i], sideFloorDb) : null
    const next = secs[i + 1] ?? length
    const endSec = clamp(edges?.endSec ?? secs[i], Math.max(startSec, secs[i - 1] ?? 0), next)
    ranges.push({ startSec, endSec })
    startSec = clamp(edges?.startSec ?? secs[i], endSec, next)
  })
  const musicEnd = Math.min(length, (last + 1) * SIDE_LEVEL_STEP_SEC + PAD_SEC)
  ranges.push({ startSec, endSec: Math.max(startSec, musicEnd) })
  return ranges
}
