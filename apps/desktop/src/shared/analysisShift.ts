import { type EditableGrid, type GridZone, zoneAt } from './gridEdit'

export type OtherAudioFormat = 'lossless' | 'mp3' | 'aac'

// The file's duration minus the span of its PWV5, measured on 2,393 analysed tracks (16/12): WAV
// and AIFF come out −6.6 … 0 ms, MP3 −90 … +18 (its codec delay, median −64), M4A −54 … 0.
// Each band keeps a margin over that, so only a file edited after rekordbox analysed it leaves
// its band: Music After Death came out +132 ms.
export const ANALYSIS_SHIFT_SPAN_BANDS: Record<OtherAudioFormat, [number, number]> = {
  lossless: [-20, 20],
  mp3: [-120, 40],
  aac: [-90, 20],
}

export function formatOfFile(path: string, lossless?: boolean): OtherAudioFormat {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
  if (ext === 'mp3') return 'mp3'
  if (['m4a', 'mp4', 'aac'].includes(ext)) return lossless ? 'lossless' : 'aac'
  return 'lossless'
}

export function spanSuspect(format: OtherAudioFormat, fileMs: number, spanMs: number): boolean {
  const [low, high] = ANALYSIS_SHIFT_SPAN_BANDS[format]
  const off = fileMs - spanMs
  return off < low || off > high
}

export interface OtherAudioPiece {
  fromMs: number
  shiftMs: number
}

export interface OtherAudioShift {
  pieces: OtherAudioPiece[]
  sure: boolean
  // Sure, but today's wave of the file cannot be drawn (main/ownAnalysis.ts wavesDrawable):
  // the save of a relocation would be refused.
  relocatable?: false
}

const PER_SECOND = 150

export const ANALYSIS_SHIFT_WINDOW_SECONDS = 10
export const ANALYSIS_SHIFT_STEP_SECONDS = 5
export const ANALYSIS_SHIFT_REACH_SECONDS = 1.5
export const ANALYSIS_SHIFT_MIN_CORRELATION = 0.9
// The margin of REPLACE_PEAK_MARGIN (main/replaceShiftMeasure): a loop whose next bar fits
// nearly as well as the true lag must not decide where the cues go.
export const ANALYSIS_SHIFT_PEAK_MARGIN = 0.05
export const ANALYSIS_SHIFT_TOLERANCE_MS = 3
export const ANALYSIS_SHIFT_SURE_SHARE = 0.8
export const ANALYSIS_SHIFT_MAX_PIECES = 4
export const ANALYSIS_SHIFT_MIN_PIECE_SECONDS = 20
// An edit adds or cuts audio by tens of ms at least (145 ms in Music After Death); two pieces a
// few ms apart are a clock drifting slowly that the ±3 ms of a piece split somewhere, often in a
// fade where windows fail and its silence passes for the pause. One shift per piece does not
// describe a drift, so such a track is not sure, and the pieces stay as measured for the notice.
export const ANALYSIS_SHIFT_MIN_JUMP_MS = 10
// Music After Death (17/12) jumps inside a 25 s fade whose echoes Surco draws at height 1 for
// whole seconds, a quiet stretch where cues still sit: only columns of no height at all are a
// pause, and the jump falls in the 6.4 s of true silence at its end. Ten columns (67 ms) are
// well under the 150 ms pause of the old file, 22 columns.
export const ANALYSIS_SHIFT_PAUSE_LEVEL = 0
export const ANALYSIS_SHIFT_PAUSE_COLUMNS = 10
// Between the last window of one piece and the first of the next the jump can sit in any pause;
// it takes the longest, but only one at least this many times longer than any other tells where.
// In Music After Death the silence is 9.7 times the longest gap between echoes.
export const ANALYSIS_SHIFT_PAUSE_LEAD = 2
// rekordbox and Surco draw the same audio a few heights apart column by column: on Music After
// Death the raw heights correlate only 0.83 to 0.90, under the floor in all but a handful of
// windows. Averaged over 3 columns (20 ms) they reach 0.92 to 0.99 at the lag of the hand
// measure; over 5 or more the peak widens and the parabola lands 5 to 10 ms off.
export const ANALYSIS_SHIFT_SMOOTH_COLUMNS = 3

// Only the height: rekordbox and Surco split the bands differently, so the same audio comes out
// in other colours but with the same loudness contour.
const heightOf = (word: number): number => (word >> 2) & 0x1f

function smoothed(h: Float64Array): Float64Array {
  const half = ANALYSIS_SHIFT_SMOOTH_COLUMNS >> 1
  return h.map((_, i) => {
    let sum = 0
    for (let j = i - half; j <= i + half; j++) sum += h[j] ?? 0
    return sum / ANALYSIS_SHIFT_SMOOTH_COLUMNS
  })
}

interface Sums {
  sum: Float64Array
  squares: Float64Array
}

// Running sums of today's heights, so each lag of a window costs only its cross products: a 10 min
// track measures in 62 ms instead of 97, under the 100 ms that would block the main process.
function sumsOf(h: Float64Array): Sums {
  const sum = new Float64Array(h.length + 1)
  const squares = new Float64Array(h.length + 1)
  for (let i = 0; i < h.length; i++) {
    sum[i + 1] = sum[i] + h[i]
    squares[i + 1] = squares[i] + h[i] * h[i]
  }
  return { sum, squares }
}

// A spread this small is silence: running sums leave a rounding residue where there is none.
const FLAT = 1e-6

// The Pearson correlation of `n` columns of `was` from `start` against `now` at each lag up to
// `reach` either way, with silence beyond either end of `now`. Silence fits nothing, so a flat
// stretch scores −1.
function curveOf(
  was: Float64Array,
  now: Float64Array,
  sums: Sums,
  start: number,
  n: number,
  reach: number,
): Float64Array {
  let sa = 0
  let saa = 0
  for (let i = start; i < start + n; i++) {
    sa += was[i]
    saa += was[i] * was[i]
  }
  const spreadA = saa - (sa * sa) / n
  const curve = new Float64Array(2 * reach + 1)
  for (let k = 0; k < curve.length; k++) {
    const b0 = start + k - reach
    const lo = Math.max(0, b0)
    const hi = Math.min(now.length, b0 + n)
    let sb = 0
    let sbb = 0
    let sab = 0
    if (hi > lo) {
      sb = sums.sum[hi] - sums.sum[lo]
      sbb = sums.squares[hi] - sums.squares[lo]
      for (let j = lo; j < hi; j++) sab += was[start - b0 + j] * now[j]
    }
    const spreadB = sbb - (sb * sb) / n
    curve[k] =
      spreadA > FLAT && spreadB > FLAT ? (sab - (sa * sb) / n) / Math.sqrt(spreadA * spreadB) : -1
  }
  return curve
}

interface Vote {
  centre: number
  shift: number | null
}

// The lag in columns (positive = today's file sounds later) of `was` from `start`, refined
// between columns by the parabola through the peak, or null when the peak does not look like
// the same audio or another peak fits nearly as well.
function windowShift(
  was: Float64Array,
  now: Float64Array,
  sums: Sums,
  start: number,
  n: number,
): number | null {
  const reach = Math.round(ANALYSIS_SHIFT_REACH_SECONDS * PER_SECOND)
  const curve = curveOf(was, now, sums, start, n, reach)
  let best = 0
  for (let k = 1; k < curve.length; k++) if (curve[k] > curve[best]) best = k
  if (curve[best] < ANALYSIS_SHIFT_MIN_CORRELATION || best === 0 || best === curve.length - 1) {
    return null
  }
  let rival = -1
  for (let k = 1; k < curve.length - 1; k++) {
    if (k !== best && curve[k] >= curve[k - 1] && curve[k] >= curve[k + 1]) {
      rival = Math.max(rival, curve[k])
    }
  }
  if (rival >= Math.min(ANALYSIS_SHIFT_MIN_CORRELATION, curve[best] - ANALYSIS_SHIFT_PEAK_MARGIN)) {
    return null
  }
  const [l, c, r] = [curve[best - 1], curve[best], curve[best + 1]]
  const bend = l - 2 * c + r
  return best - reach + (bend < 0 ? (l - r) / (2 * bend) : 0)
}

// Every pause of `now` that reaches into columns from…to, whole even where it runs past them.
function pausesIn(now: Float64Array, from: number, to: number): [number, number][] {
  const out: [number, number][] = []
  const quiet = (i: number): boolean => i < now.length && now[i] <= ANALYSIS_SHIFT_PAUSE_LEVEL
  let i = Math.max(0, from)
  while (i > 0 && quiet(i - 1)) i--
  while (i < Math.min(now.length, to)) {
    if (!quiet(i)) {
      i++
      continue
    }
    const start = i
    while (quiet(i)) i++
    if (i - start >= ANALYSIS_SHIFT_PAUSE_COLUMNS) out.push([start, i])
  }
  return out
}

const pauseLength = ([from, to]: [number, number]): number => to - from

const toMs = (columns: number): number => (columns * 1000) / PER_SECOND

// `was` is the PWV5 rekordbox analysed, `now` the same words from today's file on rekordbox's
// timeline, both 150 a second. Each window of `was` is searched for in `now`; windows in a row
// that agree make a piece. Null when no window holds music.
export function measureOtherAudio(was: Uint16Array, now: Uint16Array): OtherAudioShift | null {
  const a = Float64Array.from(was, heightOf)
  const b = Float64Array.from(now, heightOf)
  const sa = smoothed(a)
  const sb = smoothed(b)
  const sums = sumsOf(sb)
  const n = ANALYSIS_SHIFT_WINDOW_SECONDS * PER_SECOND
  const step = ANALYSIS_SHIFT_STEP_SECONDS * PER_SECOND
  const windows: Vote[] = []
  for (let start = 0; start + n <= a.length; start += step) {
    if (!a.subarray(start, start + n).some((h) => h > ANALYSIS_SHIFT_PAUSE_LEVEL)) continue
    windows.push({ centre: start + n / 2, shift: windowShift(sa, sb, sums, start, n) })
  }
  if (windows.length === 0) return null
  const held = windows.filter((w): w is Vote & { shift: number } => w.shift !== null)
  const tolerance = (ANALYSIS_SHIFT_TOLERANCE_MS * PER_SECOND) / 1000
  const runs: { first: number; last: number; shifts: number[] }[] = []
  for (const w of held) {
    const run = runs.at(-1)
    const mean = run && run.shifts.reduce((s, x) => s + x, 0) / run.shifts.length
    if (run && mean !== undefined && Math.abs(w.shift - mean) <= tolerance) {
      run.last = w.centre
      run.shifts.push(w.shift)
    } else runs.push({ first: w.centre, last: w.centre, shifts: [w.shift] })
  }
  // A window read a few ms off, as noise near a fade does, starts a run of its own that the
  // windows after it pull back to the level before: two pieces at the same level are one audio
  // with no jump between them, so they join before the track is judged.
  const meanOf = (r: { shifts: number[] }): number =>
    r.shifts.reduce((s, x) => s + x, 0) / r.shifts.length
  for (let i = 1; i < runs.length; ) {
    const [before, run] = [runs[i - 1], runs[i]]
    if (Math.abs(meanOf(before) - meanOf(run)) > tolerance) {
      i++
      continue
    }
    runs.splice(i - 1, 2, {
      first: before.first,
      last: run.last,
      shifts: [...before.shifts, ...run.shifts],
    })
    i = Math.max(1, i - 1)
  }
  const shifts = runs.map(meanOf)
  let everyJumpInAPause = true
  const starts = runs.map((run, i) => {
    if (i === 0) return 0
    const before = runs[i - 1]
    const pauses = pausesIn(
      b,
      Math.floor(before.last + shifts[i - 1]),
      Math.ceil(run.first + shifts[i]),
    )
    const [longest, next] = [...pauses].sort((x, y) => pauseLength(y) - pauseLength(x))
    if (
      !longest ||
      (next && pauseLength(longest) < ANALYSIS_SHIFT_PAUSE_LEAD * pauseLength(next))
    ) {
      everyJumpInAPause = false
      return (before.last + run.first) / 2
    }
    // The pause starts on the old timeline where the piece before it ended and ends where the
    // piece after it began, so its middle lies inside the old pause however much it grew.
    const [from, to] = longest
    return (from - shifts[i - 1] + to - shifts[i]) / 2
  })
  const pieces = runs.map((_, i) => ({
    fromMs: Math.round(toMs(starts[i])),
    shiftMs: Math.round(toMs(shifts[i])),
  }))
  const ends = [...pieces.slice(1).map((p) => p.fromMs), toMs(a.length)]
  const sure =
    held.length >= ANALYSIS_SHIFT_SURE_SHARE * windows.length &&
    pieces.length <= ANALYSIS_SHIFT_MAX_PIECES &&
    pieces.every(
      (p, i) =>
        i === 0 || Math.abs(p.shiftMs - pieces[i - 1].shiftMs) >= ANALYSIS_SHIFT_MIN_JUMP_MS,
    ) &&
    pieces.every((p, i) => ends[i] - p.fromMs >= ANALYSIS_SHIFT_MIN_PIECE_SECONDS * 1000) &&
    everyJumpInAPause
  return { pieces, sure }
}

export function shiftAt(ms: number, pieces: OtherAudioPiece[]): number {
  let shift = pieces[0]?.shiftMs ?? 0
  for (const piece of pieces) if (piece.fromMs <= ms) shift = piece.shiftMs
  return shift
}

// Each beat moves with the audio it marks. At a jump the grid splits into a zone of its own
// tempo that starts on the first beat after it, so the beats either side keep their bar count:
// the zone before still ends half a beat before that one.
export function relocatedGrid(grid: EditableGrid, pieces: OtherAudioPiece[]): EditableGrid {
  const periodOf = (zone: { bpm: number }): number => 60000 / zone.bpm
  // A loop and not findLastIndex: the web build compiles this file against an older lib.
  const pieceOf = (ms: number): number => {
    for (let i = pieces.length - 1; i >= 0; i--) if (pieces[i].fromMs <= ms) return i
    return -1
  }
  const moved = (zone: GridZone, piece: number): GridZone => ({
    ...zone,
    fromMs: zone.fromMs + (pieces[piece]?.shiftMs ?? 0),
    anchorMs: zone.anchorMs + (pieces[piece]?.shiftMs ?? 0),
  })
  const stored = (grid.zones ?? []).map((zone) => ({ zone, piece: pieceOf(zone.fromMs) }))
  const jumps = pieces.map((piece, i) => {
    if (i === 0) return null
    const { bpm, anchorMs } = zoneAt(grid, piece.fromMs)
    const period = 60000 / bpm
    const fromMs = anchorMs + Math.ceil((piece.fromMs - anchorMs) / period) * period
    // A zone of the grid that starts at the jump's first beat, or before it, already carries
    // the music from the jump on: a second zone there would duplicate it or override it.
    const taken = stored.some((s) => s.piece === i && s.zone.fromMs < fromMs + period / 2)
    return taken ? null : moved({ fromMs, bpm, anchorMs }, i)
  })
  const opened = [
    ...stored.map(({ zone, piece }) => ({ at: moved(zone, piece), piece })),
    ...jumps.flatMap((at, piece) => (at ? [{ at, piece }] : [])),
  ]
  // After a backward jump, a zone that starts just before it lands on or past the zone that
  // opens the music after it, the jump's own or one of the grid that took the jump, and would
  // take that music back to the shift before. That zone already has the tempo the jump falls in.
  const zones = opened
    .filter(
      ({ at, piece }) =>
        !opened.some((o) => o.piece > piece && at.fromMs >= o.at.fromMs - periodOf(at) / 2),
    )
    .map(({ at }) => at)
    .sort((a, b) => a.fromMs - b.fromMs)
  const base = { bpm: grid.bpm, anchorMs: grid.anchorMs + shiftAt(0, pieces) }
  return zones.length > 0 ? { ...base, zones } : base
}
