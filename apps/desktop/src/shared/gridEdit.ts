import { nearestBeatMs } from './cueGrid'
import { type GridEngine, gridEngine } from './gridEngine'
import { engineSays, type GridEngineData, type GridLaying } from './gridEngine/engine'
import { settleHalves } from './halfBeat'

export interface GridZone {
  fromMs: number
  bpm: number
  anchorMs: number
}

export interface EditableGrid {
  bpm: number
  anchorMs: number
  zones?: GridZone[]
}

export interface GridFit {
  bpm: number
  firstMs: number
  phases?: { ms: number; firstMs: number }[]
  fine?: { ms: number; firstMs: number }[]
  // Heard by an older detector, handed back because the file could not be heard again now.
  stale?: boolean
  engineData?: GridEngineData
}

// 'engine': the grid engine asked for the track to be heard again for its data.
export type GridFitPriority = 'high' | 'low' | 'engine'

export const SAME_CLOCK_FILE = /\.(wav|aif|aiff|flac)$/i

export const GRID_BPM_MIN = 40
export const GRID_BPM_MAX = 300

const CONSTANT_TOLERANCE_MS = 2
const ZONE_BREAK_MS = 3
const MIN_ZONE_BEATS = 4
export const SAME_TEMPO_RATIO = 0.01
export const START_SLACK_MS = 0.5

const periodOf = (bpm: number): number => 60000 / bpm
const barBeat = (k: number): number => (((k % 4) + 4) % 4) + 1

type StoredBeat = { ms: number; beat: number; bpm?: number }

function fitRun(beats: StoredBeat[], tolerance: number): EditableGrid | null {
  const n = beats.length
  const meanI = (n - 1) / 2
  const meanMs = beats.reduce((sum, b) => sum + b.ms, 0) / n
  let num = 0
  let den = 0
  beats.forEach((b, i) => {
    num += (i - meanI) * (b.ms - meanMs)
    den += (i - meanI) ** 2
  })
  const period = num / den
  const start = meanMs - period * meanI
  if (beats.some((b, i) => Math.abs(b.ms - (start + period * i)) > tolerance)) return null
  const downbeat = beats.find((b) => b.beat === 1)
  const anchorMs = downbeat ? downbeat.ms : beats[0].ms + ((5 - beats[0].beat) % 4) * period
  if (beats.some((b) => b.beat !== barBeat(Math.round((b.ms - anchorMs) / period)))) return null
  return { bpm: periodOf(period), anchorMs }
}

function runsOf(beats: StoredBeat[], byTempo: boolean): [number, number][] {
  const runs: [number, number][] = []
  let start = 0
  for (let i = 1; i < beats.length; i++) {
    const follows =
      beats[i].beat === (beats[i - 1].beat % 4) + 1 &&
      (!byTempo || beats[i].bpm === beats[i - 1].bpm)
    const gap = beats[i].ms - beats[i - 1].ms
    const usual = i - start < 2 ? gap : (beats[i - 1].ms - beats[start].ms) / (i - 1 - start)
    if (follows && Math.abs(gap - usual) <= ZONE_BREAK_MS) continue
    runs.push([start, i])
    start = i
  }
  runs.push([start, beats.length])
  return runs
}

const longEnough = (runs: [number, number][]): boolean =>
  runs.every(([a, b]) => b - a >= MIN_ZONE_BEATS)

function lineCost(ms: number[], from: number, to: number): number {
  const n = to - from
  const meanI = (n - 1) / 2
  let meanMs = 0
  for (let i = from; i < to; i++) meanMs += ms[i] / n
  let num = 0
  let den = 0
  for (let i = from; i < to; i++) {
    num += (i - from - meanI) * (ms[i] - meanMs)
    den += (i - from - meanI) ** 2
  }
  const slope = den === 0 ? 0 : num / den
  let cost = 0
  for (let i = from; i < to; i++) cost += (ms[i] - meanMs - slope * (i - from - meanI)) ** 2
  return cost
}

function fittedPieces(
  beats: StoredBeat[],
  tolerance: number,
): { from: number; grid: EditableGrid }[] | null {
  const whole = fitRun(beats, tolerance)
  if (whole) return [{ from: 0, grid: whole }]
  if (beats.length < 2 * MIN_ZONE_BEATS) return null
  const ms = beats.map((b) => b.ms)
  let best = MIN_ZONE_BEATS
  let bestCost = Number.POSITIVE_INFINITY
  for (let at = MIN_ZONE_BEATS; at <= beats.length - MIN_ZONE_BEATS; at++) {
    const cost = lineCost(ms, 0, at) + lineCost(ms, at, beats.length)
    if (cost < bestCost) {
      bestCost = cost
      best = at
    }
  }
  const left = fittedPieces(beats.slice(0, best), tolerance)
  const right = fittedPieces(beats.slice(best), tolerance)
  if (!left || !right) return null
  return [...left, ...right.map((piece) => ({ ...piece, from: piece.from + best }))]
}

export function editableGridOf(beats: StoredBeat[]): EditableGrid | null {
  if (beats.length < 2) return null
  const byTempo = runsOf(beats, true)
  const runs = longEnough(byTempo) ? byTempo : runsOf(beats, false)
  if (runs.length > 1 && !longEnough(runs)) return null
  const tolerance = runs.length === 1 ? Number.POSITIVE_INFINITY : CONSTANT_TOLERANCE_MS
  const pieces: { from: number; grid: EditableGrid }[] = []
  for (const [a, b] of runs) {
    const fitted = fittedPieces(beats.slice(a, b), tolerance)
    if (!fitted) return null
    pieces.push(...fitted.map((piece) => ({ ...piece, from: piece.from + a })))
  }
  const [base, ...rest] = pieces
  if (rest.length === 0) return base.grid
  return {
    ...base.grid,
    zones: rest.map((piece) => ({
      fromMs: beats[piece.from].ms,
      bpm: piece.grid.bpm,
      anchorMs: piece.grid.anchorMs,
    })),
  }
}

function zonesOf(grid: EditableGrid): GridZone[] {
  return [
    { fromMs: Number.NEGATIVE_INFINITY, bpm: grid.bpm, anchorMs: grid.anchorMs },
    ...(grid.zones ?? []),
  ]
}

function boundaryOf(zone: GridZone): number {
  return zone.fromMs - periodOf(zone.bpm) / 2
}

function zoneIndexAt(grid: EditableGrid, ms: number): number {
  const zones = zonesOf(grid)
  let index = 0
  zones.forEach((z, i) => {
    if (i > 0 && boundaryOf(z) <= ms) index = i
  })
  return index
}

export function zoneAt(grid: EditableGrid, ms: number): EditableGrid {
  const zone = zonesOf(grid)[zoneIndexAt(grid, ms)]
  return { bpm: zone.bpm, anchorMs: zone.anchorMs }
}

const CARRY_REACH_MS = (4 * 60000) / GRID_BPM_MIN

const nearestIndex = (beats: number[], ms: number): number =>
  beats.reduce((best, b, i) => (Math.abs(b - ms) < Math.abs(beats[best] - ms) ? i : best), 0)

export function carryOntoGrid(
  from: EditableGrid,
  to: EditableGrid,
  ms: number,
  toleranceMs: number,
): number | null {
  const was = gridBeats(from, ms + CARRY_REACH_MS).map((b) => b.ms)
  const now = gridBeats(to, ms + CARRY_REACH_MS).map((b) => b.ms)
  if (was.length === 0 || now.length === 0) return null
  const at = nearestIndex(was, ms)
  if (Math.abs(was[at] - ms) > toleranceMs) return null
  const counted = at - Math.round((from.anchorMs - was[0]) / periodOf(from.bpm))
  const ratio = zoneAt(to, ms).bpm / zoneAt(from, ms).bpm
  const beat = counted * (ratio > 1.5 ? 2 : ratio < 0.75 ? 0.5 : 1)
  if (!Number.isInteger(beat)) return null
  const target = Math.round((to.anchorMs - now[0]) / periodOf(to.bpm)) + beat
  return target >= 0 && target < now.length ? now[target] : null
}

export function anchorNear(grid: EditableGrid, ms: number): boolean {
  return (grid.zones ?? []).some((z) => Math.abs(z.fromMs - ms) < periodOf(z.bpm) / 2)
}

export function editAt(
  grid: EditableGrid,
  ms: number,
  edit: (zone: EditableGrid) => EditableGrid | null,
): EditableGrid | null {
  const index = zoneIndexAt(grid, ms)
  const zones = zonesOf(grid)
  const next = edit({ bpm: zones[index].bpm, anchorMs: zones[index].anchorMs })
  if (!next) return null
  if (index === 0) return { ...grid, bpm: next.bpm, anchorMs: next.anchorMs }
  return {
    ...grid,
    zones: (grid.zones ?? []).map((z, i) =>
      i === index - 1 ? { ...z, bpm: next.bpm, anchorMs: next.anchorMs } : z,
    ),
  }
}

export function toggleAnchor(grid: EditableGrid, ms: number): EditableGrid {
  const zones = grid.zones ?? []
  const existing = zones.findIndex((z) => Math.abs(z.fromMs - ms) < periodOf(z.bpm) / 2)
  if (existing >= 0) {
    const left = zones.filter((_, i) => i !== existing)
    const { zones: _, ...base } = grid
    return left.length > 0 ? { ...base, zones: left } : base
  }
  const zone = zonesOf(grid)[zoneIndexAt(grid, ms)]
  const fromMs = nearestOn(ms, zone.anchorMs, periodOf(zone.bpm))
  const added = { fromMs, bpm: zone.bpm, anchorMs: zone.anchorMs }
  return { ...grid, zones: [...zones, added].sort((a, b) => a.fromMs - b.fromMs) }
}

export function gridBeats(grid: EditableGrid, durationMs: number): { ms: number; beat: number }[] {
  const zones = zonesOf(grid)
  const out: { ms: number; beat: number }[] = []
  zones.forEach((zone, i) => {
    const period = periodOf(zone.bpm)
    const from = i === 0 ? -START_SLACK_MS : boundaryOf(zone)
    const to = i + 1 < zones.length ? boundaryOf(zones[i + 1]) : durationMs
    for (let k = Math.ceil((from - zone.anchorMs) / period); zone.anchorMs + k * period < to; k++)
      out.push({ ms: Math.max(0, zone.anchorMs + k * period), beat: barBeat(k) })
  })
  return out
}

export function gridTempos(grid: EditableGrid, durationMs: number): number[] {
  return gridBeats(grid, durationMs).map((b) => zonesOf(grid)[zoneIndexAt(grid, b.ms)].bpm)
}

export function shiftGrid(grid: EditableGrid, deltaMs: number): EditableGrid {
  return { ...grid, anchorMs: grid.anchorMs + deltaMs }
}

export function retempoGrid(grid: EditableGrid, bpm: number, pivotMs: number): EditableGrid | null {
  if (bpm < GRID_BPM_MIN || bpm > GRID_BPM_MAX) return null
  const old = periodOf(grid.bpm)
  const k = Math.round((pivotMs - grid.anchorMs) / old)
  return { bpm, anchorMs: grid.anchorMs + k * old - k * periodOf(bpm) }
}

export function scaleGrid(grid: EditableGrid, factor: 2 | 0.5): EditableGrid | null {
  const bpm = grid.bpm * factor
  return bpm < GRID_BPM_MIN || bpm > GRID_BPM_MAX ? null : { bpm, anchorMs: grid.anchorMs }
}

const SAME_EPSILON = 1e-6

const near = (a: number, b: number): boolean => Math.abs(a - b) < SAME_EPSILON

export function sameGrid(a: EditableGrid | null, b: EditableGrid | null): boolean {
  if (a === null || b === null) return a === b
  const za = zonesOf(a)
  const zb = zonesOf(b)
  return (
    za.length === zb.length &&
    za.every(
      (z, i) =>
        (i === 0 || near(z.fromMs, zb[i].fromMs)) &&
        near(z.bpm, zb[i].bpm) &&
        near(z.anchorMs, zb[i].anchorMs),
    )
  )
}

export function downbeatAt(grid: EditableGrid, ms: number): EditableGrid {
  return { ...grid, anchorMs: ms }
}

const nearestOn = (ms: number, firstMs: number, period: number): number =>
  firstMs + Math.round((ms - firstMs) / period) * period

const NEIGHBOUR_STRETCHES = 5
const MIN_NEIGHBOUR_STRETCHES = 3
const MIN_DRIFT_STRETCHES = 8

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// The magnet asks for the kick near the pointer on every mouse move, and sorting and cleaning
// every measured stretch each time is the costly part, so it is done once per fit.
const steadyOf = new WeakMap<GridFit, readonly Stretch[]>()
const zonedOf = new WeakMap<GridFit, readonly Stretch[]>()

function steadyStretches(fit: GridFit): readonly Stretch[] {
  const kept = steadyOf.get(fit)
  if (kept) return kept
  const steady = measuredSteady(fit, false)
  steadyOf.set(fit, steady)
  return steady
}

// Only a grid that may open zones can follow a part at another tempo; one tempo for the whole
// track cannot, and leaning its one line towards that part slides the rest off the kick (Do iT).
function zonedStretches(fit: GridFit): readonly Stretch[] {
  const kept = zonedOf.get(fit)
  if (kept) return kept
  const steady = measuredSteady(fit, true)
  zonedOf.set(fit, steady)
  return steady
}

function measuredSteady(fit: GridFit, follow: boolean): Stretch[] {
  const period = periodOf(fit.bpm)
  const fine = fit.fine ?? []
  const reach = LONG_STRETCH_BEATS * period
  const measured = [
    ...fine,
    ...(fit.phases ?? []).filter((p) => !fine.some((f) => Math.abs(f.ms - p.ms) < reach)),
  ].sort((a, b) => a.ms - b.ms)
  const raw = measured.map((p) => ({
    ms: p.ms,
    d: p.firstMs - nearestOn(p.firstMs, fit.firstMs, period),
  }))
  // Folded one by one, kicks that come back 0.44 of a beat late after a pause read as the
  // off-beat hats a few ms from the line, and Auto laid the part after the pause on the hats
  // (Music After Death); settled by run, only a run level with its surroundings folds.
  const settled = settleHalves(raw, period)
  const read = raw.map((p, i) => ({ ms: p.ms, d: settled[i] }))
  return withoutExcursions(
    follow ? followed(read, period) : read.filter((p) => Math.abs(p.d) <= period / 8),
    HELD_OUTRO_BEATS * period,
  )
}

// A part at another tempo drifts from the track's tempo further than an eighth of a beat, where
// its readings fold onto the other side of the beat (Eternity, 200 ms over a minute and a half).
// A reading is taken on, half a beat at a time, from either of the two heard just before it
// while it lands within a jump of one, so one stray reading never breaks the drift. One that
// lands nowhere near, as after a break where half a beat either way fits as well, is read on
// its own and kept only near the line, unless it opens a run that holds a new level (below).
function followed(points: Stretch[], period: number): Stretch[] {
  const half = period / 2
  const out: Stretch[] = []
  // A level holds only while it is heard: two scraps of misreadings at one level with a silence
  // between them span the beats from first to last without anything holding it in between. The
  // audit reads every eight beats and drops a window it is not sure of, so up to two readings
  // missing in a row are no silence.
  const heldUntil: number[] = []
  for (let i = points.length - 1; i >= 0; i--) {
    const next = points[i + 1]
    heldUntil[i] =
      next &&
      Math.abs(next.d - points[i].d) <= JUMP_MS &&
      next.ms - points[i].ms <= HELD_GAP_BEATS * period
        ? heldUntil[i + 1]
        : points[i].ms
  }
  // Kicks that come back after a pause 60 ms or 0.44 of a beat away carry on from nothing heard
  // before, yet readings that hold that level among themselves for as long as the audit takes to
  // warn of a displaced part are the music, not a misreading, unless the step to them is one
  // jumpsBetween does not call a jump (below).
  const opensLevel = (i: number) => {
    const before = out.at(-1)
    return (
      heldUntil[i] - points[i].ms >= HELD_OUTRO_BEATS * period &&
      (!before || jumpsBetween(before, points[i]))
    )
  }
  // A reading settleHalves left on the other half is a jump of the music it already weighed by
  // run: carried half a beat onto a reading before the pause it lands near the hats (Music
  // After Death, 6 ms from the last kick before the pause), so it only carries at its own half.
  const carriedFrom = (back: number, p: Stretch) => {
    const before = out.at(-back)
    if (!before) return null
    const turns = Math.abs(p.d) > period / 4 ? 0 : Math.round((before.d - p.d) / half)
    const d = p.d + turns * half
    return Math.abs(d - before.d) <= back * JUMP_MS ? d : null
  }
  points.forEach((p, i) => {
    const d = carriedFrom(1, p) ?? carriedFrom(2, p)
    if (d !== null) out.push({ ms: p.ms, d })
    else if (Math.abs(p.d) <= period / 8 || opensLevel(i)) out.push(p)
  })
  return out
}

const LONG_STRETCH_BEATS = 16
const JUMP_MS = 7
// A tempo drifts on while nothing is heard, so two readings a dozen seconds apart on a ramp
// (Symbol "Innocence" speeding up into its outro) differ by more than a jump between
// neighbours would; the same allowance the grid check gives a gap. Only an outro, which can
// never come back to the line, earns it: inside a track a run of offbeat readings after a gap
// would pass for a ramp too (A Second Chance, 20 ms off).
const DRIFT_MS_PER_SECOND = 0.4
const STEADY_GAP_MS = 4000

// Across a long break a step no larger than a line carried through it strays by proves nothing:
// it never opens a level in followed, so a drift before the break is never carried into
// readings past an eighth of a beat after it (the owner's rule of 14/12).
const jumpsBetween = (before: Stretch, after: Stretch): boolean =>
  Math.abs(after.d - before.d) >
  JUMP_MS + (DRIFT_MS_PER_SECOND * Math.max(0, after.ms - before.ms - STEADY_GAP_MS)) / 1000
const MAX_EXCURSION_MS = 40000
const MIN_HEARD_MS = 10000
const EDGE_STRETCHES = 5

// The span of the eight windows the audit takes to warn of a displaced ending: what the list
// lights up for, Auto has to be able to follow, or the warning never goes out.
const HELD_OUTRO_BEATS = 56
const HELD_GAP_BEATS = 24

function withoutExcursions(points: Stretch[], heldOutroMs: number): Stretch[] {
  if (points.length === 0) return points
  const cuts = [0]
  for (let i = 1; i < points.length; i++)
    if (Math.abs(points[i].d - points[i - 1].d) > JUMP_MS) cuts.push(i)
  cuts.push(points.length)
  const parts = cuts.slice(1).map((end, i) => points.slice(cuts[i], end))
  const span = (part: Stretch[]) => part[part.length - 1].ms - part[0].ms
  const levelAt = (part: Stretch[]) => median(part.map((p) => p.d))
  const kept = parts.map((part) => span(part) >= MIN_HEARD_MS)
  if (!kept.some(Boolean)) return points
  const trusted = kept.map((k, i) => k && span(parts[i]) >= MAX_EXCURSION_MS)
  const edges = parts.flatMap((part, i) => {
    if (!trusted[i]) return []
    const head = part.slice(0, EDGE_STRETCHES)
    const tail = part.slice(-EDGE_STRETCHES)
    return [
      { ms: head[0].ms, d: levelAt(head) },
      { ms: tail[tail.length - 1].ms, d: levelAt(tail) },
    ]
  })
  const expected = (ms: number): number | null => {
    if (edges.length === 0) return null
    const after = edges.findIndex((e) => e.ms >= ms)
    if (after === 0) return edges[0].d
    if (after < 0) return edges[edges.length - 1].d
    const a = edges[after - 1]
    const b = edges[after]
    return a.d + ((b.d - a.d) * (ms - a.ms)) / (b.ms - a.ms)
  }
  const agrees = (i: number) => {
    const part = parts[i]
    const level = levelAt(part)
    const start = part[0].ms
    const end = part[part.length - 1].ms
    const before = edges.filter((e) => e.ms <= start).at(-1)
    const after = edges.find((e) => e.ms >= end)
    const want = expected((start + end) / 2)
    if (want === null) return true
    return [before?.d, after?.d, want].some(
      (d) => d !== undefined && Math.abs(level - d) <= JUMP_MS,
    )
  }
  const stays = (i: number) => kept[i] && (trusted[i] || agrees(i))
  const outro = kept.lastIndexOf(true)
  const lastHeard = points[points.length - 1].ms
  const isOutro = outro > 0 && lastHeard - parts[outro][parts[outro].length - 1].ms <= MIN_HEARD_MS
  const held = isOutro && span(parts[outro]) >= heldOutroMs
  const outroRamp =
    isOutro &&
    stays(outro - 1) &&
    !jumpsBetween(parts[outro - 1][parts[outro - 1].length - 1], parts[outro][0])
  // A tempo that climbs in ten seconds leaves a few readings on the way, each too far from the
  // last to be its neighbour (Symbol "Innocence" read on the kick: 25 ms between 6:08 and
  // 6:19). They walk from the level before to the outro's, which a misreading's do not.
  const walkedFrom =
    isOutro && !outroRamp ? parts.map((_, i) => i < outro && stays(i)).lastIndexOf(true) : -1
  const walked = (() => {
    if (walkedFrom < 0 || walkedFrom === outro - 1) return false
    const from = levelAt(parts[walkedFrom].slice(-EDGE_STRETCHES))
    const to = levelAt(parts[outro].slice(0, EDGE_STRETCHES))
    const between = parts.slice(walkedFrom + 1, outro).flat()
    return between.every(
      (p) => p.d >= Math.min(from, to) - JUMP_MS && p.d <= Math.max(from, to) + JUMP_MS,
    )
  })()
  return parts
    .filter(
      (_, i) =>
        stays(i) ||
        (i === outro && (outroRamp || walked || held)) ||
        (walked && i > walkedFrom && i < outro),
    )
    .flat()
}

function phaseNear(fit: GridFit, ms: number): number {
  const near = [...steadyStretches(fit)]
    .sort((a, b) => Math.abs(a.ms - ms) - Math.abs(b.ms - ms))
    .slice(0, NEIGHBOUR_STRETCHES)
  if (near.length < MIN_NEIGHBOUR_STRETCHES) return fit.firstMs
  return fit.firstMs + median(near.map((p) => p.d))
}

function phaseIn(fit: GridFit, fromMs: number, toMs: number, atMs: number): number | null {
  const inside = steadyStretches(fit).filter((p) => p.ms >= fromMs && p.ms < toMs)
  if (inside.length < MIN_NEIGHBOUR_STRETCHES) return null
  const slope = driftSlope(fit)
  return fit.firstMs + median(inside.map((p) => p.d - slope * p.ms)) + slope * atMs
}

function zoneSpan(grid: EditableGrid, index: number): [number, number] {
  const zones = zonesOf(grid)
  return [
    index === 0 ? Number.NEGATIVE_INFINITY : boundaryOf(zones[index]),
    index + 1 < zones.length ? boundaryOf(zones[index + 1]) : Number.POSITIVE_INFINITY,
  ]
}

function driftSlope(fit: GridFit): number {
  const steady = steadyStretches(fit)
  if (steady.length < MIN_DRIFT_STRETCHES) return 0
  const slopes: number[] = []
  steady.forEach((a, i) => {
    for (const b of steady.slice(i + 1)) if (b.ms !== a.ms) slopes.push((b.d - a.d) / (b.ms - a.ms))
  })
  return slopes.length === 0 ? 0 : median(slopes)
}

function driftCorrectedBpm(fit: GridFit): number {
  return fit.bpm / (1 + driftSlope(fit))
}

// To the nearer of the beat and the off-beat. Between two lines of a grid at half the tempo heard
// there is a whole beat of the fit, so the offset can be several half beats long.
const offbeatFolded = (offsetMs: number, period: number): number => {
  const far = Math.abs(offsetMs) - period / 4
  return far > 0
    ? offsetMs - Math.sign(offsetMs) * Math.ceil(far / (period / 2)) * (period / 2)
    : offsetMs
}

// Past a quarter beat from the beat Surco hears, the grid's lines name the other side as the
// kick, which keeps a grid on the kick where the detector hears the offbeat. A little past it
// they sit about as near either side and name nothing, and the audit, folded at a quarter beat,
// cannot tell the offbeat from the kick either: a grid 110 ms late at 140 was moved onto the
// offbeat and saved half a beat off. There Auto leaves the grid. A sixteenth of a beat is six
// times the worst miss of the heard beat over the bench's tracks (0.010 of a beat), and ends
// short of a grid 60 ms off the kick at 140, which is still moved there when the detector hears
// the offbeat (0.36 of a beat from the beat heard).
const SIDE_UNCLEAR_BEATS = 1 / 16

const sideUnclear = (offsetMs: number, period: number): boolean => {
  const fromHeard = Math.abs(offsetMs - Math.round(offsetMs / period) * period)
  return fromHeard > period / 4 && fromHeard < period * (1 / 4 + SIDE_UNCLEAR_BEATS)
}

// The grids laid on the beat heard across the program's lines, by the engine's word and in front
// of the DJ. Kept on the grid itself, so whoever reads it after reads it on its own lines by the
// very decision that laid it there, and not by working that out again.
const ownLines = new WeakSet<EditableGrid>()

export const readsOnOwnLines = (grid: EditableGrid | null): boolean =>
  grid !== null && ownLines.has(grid)

// Whether every line of from inside the track, (0, untilMs), has one of to within a quarter of
// grid's beat. Both run in order, and to reaches past both ends, so a line the track's edge cuts
// from one grid and not the other is not taken for a moved one.
function linesNear(from: number[], to: number[], grid: EditableGrid, untilMs: number): boolean {
  let j = 0
  return from.every((ms) => {
    if (ms <= 0 || ms >= untilMs) return true
    while (j + 1 < to.length && Math.abs(to[j + 1] - ms) <= Math.abs(to[j] - ms)) j++
    return Math.abs(to[j] - ms) < periodOf(zoneAt(grid, ms).bpm) / 4
  })
}

// A touch-up of the DJ's: the same zones or one anchor more, as G pins with zones, and inside the
// track no line of either grid a quarter beat or more from the other's nearest line. Past a quarter
// beat a line sits nearer another beat, and a grid joined, doubled or halved is another grid, not
// the one it was.
export function isTouchUp(was: EditableGrid, now: EditableGrid, untilMs: number): boolean {
  const added = zonesOf(now).length - zonesOf(was).length
  if (added !== 0 && added !== 1) return false
  const slowest = Math.min(...[...zonesOf(was), ...zonesOf(now)].map((z) => z.bpm))
  const reach = untilMs + 2 * periodOf(slowest)
  const before = gridBeats(was, reach).map((b) => b.ms)
  const after = gridBeats(now, reach).map((b) => b.ms)
  if (!before.some((ms) => ms > 0 && ms < untilMs)) return false
  return linesNear(after, before, was, untilMs) && linesNear(before, after, was, untilMs)
}

// A grid read on its own lines stays so through the DJ's touch-ups: the lines it was read on are
// still the ones it has. Anything more and it is read on the program's lines again.
export function linesCarriedOver(
  was: EditableGrid | null,
  now: EditableGrid,
  untilMs: number,
): EditableGrid {
  if (was !== null && ownLines.has(was) && isTouchUp(was, now, untilMs)) ownLines.add(now)
  return now
}

// A grid saved read on its own lines waits in the program's queue as data and comes back from it,
// over IPC or after a restart, as another object: the flag it was saved with marks it again.
export function queuedGridOf(queued: {
  grid?: EditableGrid
  ownLines?: true
}): EditableGrid | undefined {
  if (queued.grid && queued.ownLines) ownLines.add(queued.grid)
  return queued.grid
}

// watched: the DJ pressed Cuadrar, sees the move over the wave and can undo it.
export interface GridLay {
  watched?: boolean
  engine?: GridEngine
}

// What the grid engine is told, and nothing of what it decides: whether the zone laid is at the
// tempo heard (any zone, with zones), and each reading's beat heard with the program's line
// nearest it, along the whole track and not only at the playhead.
export function gridLayingOf(
  grid: EditableGrid,
  fit: GridFit,
  atMs: number,
  kicks: number[],
  zones: boolean,
): GridLaying {
  const sameTempo = zones
    ? zonesOf(grid).some((zone) => tempoKinOf(fit.bpm, zone.bpm) === 'same')
    : tempoKinOf(driftCorrectedBpm(fit), zoneAt(grid, atMs).bpm) === 'same'
  const period = periodOf(fit.bpm)
  const lineNear = (ms: number) => {
    if (kicks.length >= 2) return nearestBeatMs(ms, kicks)
    const zone = zoneAt(grid, ms)
    return nearestOn(ms, zone.anchorMs, periodOf(zone.bpm))
  }
  const readings = (fit.phases ?? []).map((p) => {
    const heardMs = nearestOn(p.ms, p.firstMs, period)
    return { heardMs, lineMs: lineNear(heardMs) }
  })
  return { fit, sameTempo, readings }
}

// Only at the tempo heard is the beat heard a line of the grid, so only there is it asked.
const laysOnHeard = (laying: GridLaying, engine: GridEngine): boolean =>
  laying.sameTempo && engineSays(() => engine.laysOnHeard(laying))

// Where the beat goes for the beat heard, off its nearest line of the program, or null where Auto
// leaves the grid. On the engine's word the beat goes where it is heard. Where that is across the
// program's lines it goes there only in front of the DJ: a batch saves with nobody looking, and
// where the engine and the program's lines name different beats it saves neither.
function beatFor(
  heard: number,
  off: number,
  span: number,
  onHeard: boolean,
  watched: boolean,
): number | null {
  if (onHeard) return watched || offbeatFolded(off, span) === off ? heard : null
  if (sideUnclear(off, span)) return null
  return heard - off + offbeatFolded(off, span)
}

// A grid at double or half the tempo heard has its lines on beats of the fit, or the fit's beats
// on its lines, so the phase still says where its kicks are. At any other tempo it says nothing.
type TempoKin = 'same' | 'octave' | 'none'

function tempoKinOf(heardBpm: number, gridBpm: number): TempoKin {
  const near = (bpm: number) => Math.abs(heardBpm - bpm) / bpm < SAME_TEMPO_RATIO
  if (near(gridBpm)) return 'same'
  return near(gridBpm * 2) || near(gridBpm / 2) ? 'octave' : 'none'
}

// Auto moves the lines onto the kicks but leaves the bar where the program counts it: a
// grid nudged past half a beat would otherwise snap beat 1 onto the neighbouring kick and
// shift every bar and phrase by a beat. A draft about a whole beat or more away from the
// program's bar was moved on purpose with the downbeat button, and keeps its own; the cut
// sits at three quarters so a downbeat change nudged a few ms back still reads as one.
const NUDGE_BEATS = 0.75

function barFrom(bars: EditableGrid | null, zone: EditableGrid, ms: number): number {
  if (!bars) return zone.anchorMs
  const program = zoneAt(bars, ms)
  const beats = (zone.anchorMs - program.anchorMs) / periodOf(program.bpm)
  return Math.abs(beats - 4 * Math.round(beats / 4)) < NUDGE_BEATS
    ? program.anchorMs
    : zone.anchorMs
}

export function fitGrid(
  grid: EditableGrid,
  fit: GridFit,
  atMs?: number,
  kicks: number[] = [],
  bars: EditableGrid | null = null,
  lay: GridLay = {},
): EditableGrid {
  const first =
    atMs === undefined
      ? fit.firstMs
      : (phaseIn(fit, ...zoneSpan(grid, zoneIndexAt(grid, atMs)), atMs) ?? phaseNear(fit, atMs))
  const bpm = driftCorrectedBpm(fit)
  // A zone left alone hands back the very grid given, which is how callers tell nothing moved.
  if (tempoKinOf(bpm, zoneAt(grid, atMs ?? 0).bpm) === 'none') return grid
  const { watched = false, engine = gridEngine } = lay
  const onHeard =
    engine.lays && laysOnHeard(gridLayingOf(grid, fit, atMs ?? 0, kicks, false), engine)
  let crossed = false
  const fitted = editAt(grid, atMs ?? 0, (zone) => {
    const kin = tempoKinOf(bpm, zone.bpm)
    const tempo = kin === 'same' ? bpm : zone.bpm
    const at = atMs ?? first
    const heard = nearestOn(at, first, periodOf(fit.bpm))
    const off =
      heard -
      (kicks.length >= 2
        ? nearestBeatMs(heard, kicks)
        : nearestOn(heard, zone.anchorMs, periodOf(zone.bpm)))
    const span =
      kin === 'same' ? periodOf(fit.bpm) : Math.min(periodOf(fit.bpm), periodOf(zone.bpm))
    const laysHeard = kin === 'same' && onHeard
    const beatAt = beatFor(heard, off, span, laysHeard, watched)
    if (beatAt === null) return null
    crossed = laysHeard && offbeatFolded(off, span) !== off
    return {
      bpm: tempo,
      anchorMs: nearestOn(barFrom(bars, zone, beatAt), beatAt, periodOf(tempo)),
    }
  })
  if (!fitted) return grid
  if (crossed) ownLines.add(fitted)
  return fitted
}

const BREAK_MS = 4
const BREAK_RUN = 3
const MIN_RUN_STRETCHES = 6

type Stretch = { ms: number; d: number }

function lineOf(points: readonly Stretch[]): {
  at: (ms: number) => number
  slope: number
  sse: number
} {
  const meanMs = points.reduce((sum, p) => sum + p.ms, 0) / points.length
  const meanD = points.reduce((sum, p) => sum + p.d, 0) / points.length
  let num = 0
  let den = 0
  for (const p of points) {
    num += (p.ms - meanMs) * (p.d - meanD)
    den += (p.ms - meanMs) ** 2
  }
  const slope = den === 0 ? 0 : num / den
  const at = (ms: number) => meanD + slope * (ms - meanMs)
  return { at, slope, sse: points.reduce((sum, p) => sum + (p.d - at(p.ms)) ** 2, 0) }
}

type Cut = { ms: number; step: boolean }

// One line over every stretch at once that bends at each cut and only steps where the audio
// does. Zones fitted each on their own met wherever their lines happened to cross, so the grid
// jumped 12-16 ms in one beat at a change of tempo the audio rides through without a jump
// (Symbol "Innocence"). Time runs in seconds so the squares stay in range for the solve.
function bentLineOf(points: readonly Stretch[], cuts: readonly Cut[]) {
  const size = 2 + cuts.reduce((n, cut) => n + (cut.step ? 2 : 1), 0)
  const row = new Float64Array(size)
  const fill = (segment: number, s: number) => {
    row[0] = 1
    row[1] = s
    let at = 2
    cuts.forEach((cut, j) => {
      const on = j < segment
      row[at++] = on ? s - cut.ms / 1000 : 0
      if (cut.step) row[at++] = on ? 1 : 0
    })
  }
  const normal = Array.from({ length: size }, () => new Array<number>(size + 1).fill(0))
  let segment = 0
  for (const p of points) {
    while (segment < cuts.length && cuts[segment].ms <= p.ms) segment++
    fill(segment, p.ms / 1000)
    for (let i = 0; i < size; i++) {
      if (row[i] === 0) continue
      for (let j = 0; j < size; j++) normal[i][j] += row[i] * row[j]
      normal[i][size] += row[i] * p.d
    }
  }
  const weights = solved(normal)
  const lineAt = (segment: number, ms: number) => {
    fill(segment, ms / 1000)
    let sum = 0
    for (let i = 0; i < size; i++) sum += row[i] * weights[i]
    return sum
  }
  const segmentOf = (ms: number) => cuts.filter((cut) => cut.ms <= ms).length
  const at = (ms: number) => lineAt(segmentOf(ms), ms)
  const slopes = [0, ...cuts].map(
    (_, segment) => (lineAt(segment, 1000) - lineAt(segment, 0)) / 1000,
  )
  let sse = 0
  segment = 0
  for (const p of points) {
    while (segment < cuts.length && cuts[segment].ms <= p.ms) segment++
    sse += (p.d - lineAt(segment, p.ms)) ** 2
  }
  return { at, lineAt, slopes, sse }
}

function solved(augmented: number[][]): number[] {
  const n = augmented.length
  const m = augmented.map((row) => [...row])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++)
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row
    ;[m[col], m[pivot]] = [m[pivot], m[col]]
    for (let row = 0; row < n; row++) {
      if (row === col || m[col][col] === 0) continue
      const factor = m[row][col] / m[col][col]
      for (let k = col; k <= n; k++) m[row][k] -= factor * m[col][k]
    }
  }
  return m.map((row, i) => (row[i] === 0 ? 0 : row[n] / row[i]))
}

// A splice in the master moves every kick at once between two neighbouring readings. Across
// a break the kicks may have drifted unheard, so there the grid steps only when the kicks
// settle right after it and the readings on each side, carried on into the break, miss each
// other too: a splice (Blackhole, 13 ms across 23 s) steps and a ramp the break cuts into
// (Symbol's outro) bends. After a minute or more
// unheard a tempo may have bent far (Arnika, two minutes, ramping on both sides), so there the
// kicks need not settle nor hold a level, only jump and miss. A line carried a minute into a
// break strays with the noise of its readings, so the miss allowed there grows with the break:
// Arnika misses by 168 ms, a steady track's noise by some 26 ms over 72 s. Music After Death
// comes back 180 ms off after 20 s with its first reading 6 ms past the rest, and bending
// through the pause left the last kicks before it 25-37 ms off: kicks that settle from the
// second reading on step too, unless that first reading sits on the way from the level before
// to the one after, as a ramp's do (Symbol). A master is spliced
// once in a place: jumps a few readings apart are a tempo on the move, which the bends follow.
const LONG_GAP_MS = 60000
const MAX_CUTS = 48

function splicesOf(points: readonly Stretch[]): Cut[] {
  const levelOf = (from: number, to: number) => median(points.slice(from, to).map((p) => p.d))
  const reachOf = (from: number, to: number, ms: number) => lineOf(points.slice(from, to)).at(ms)
  const settles = (i: number) => {
    const after = points.slice(i, i + EDGE_STRETCHES).map((p) => p.d)
    return Math.max(...after) - Math.min(...after) <= JUMP_MS
  }
  const settlesAfterOne = (i: number) => {
    if (!settles(i + 1)) return false
    const first = points[i].d
    const from = levelOf(i - EDGE_STRETCHES, i)
    const to = levelOf(i + 1, i + 1 + EDGE_STRETCHES)
    const onTheWay =
      Math.abs(first - to) > JUMP_MS && first >= Math.min(from, to) && first <= Math.max(from, to)
    return !onTheWay
  }
  return points
    .slice(1)
    .map((p, i) => ({ p, before: points[i], i: i + 1 }))
    .filter(({ p, before, i }) => {
      if (i < EDGE_STRETCHES || i + EDGE_STRETCHES > points.length) return false
      const gap = p.ms - before.ms
      const middle = (p.ms + before.ms) / 2
      const wide = 2 * EDGE_STRETCHES
      const missed = (by: number) =>
        Math.abs(reachOf(i, i + wide, middle) - reachOf(Math.max(0, i - wide), i, middle)) > by
      if (Math.abs(p.d - before.d) <= JUMP_MS) return false
      if (gap >= LONG_GAP_MS) return missed(JUMP_MS + (DRIFT_MS_PER_SECOND * gap) / 1000)
      return (
        Math.abs(levelOf(i, i + EDGE_STRETCHES) - levelOf(i - EDGE_STRETCHES, i)) > JUMP_MS &&
        (gap <= STEADY_GAP_MS || ((settles(i) || settlesAfterOne(i)) && missed(JUMP_MS)))
      )
    })
    .filter(({ i }, at, found) => {
      const alone = (other: { i: number } | undefined) =>
        !other || Math.abs(other.i - i) > EDGE_STRETCHES
      return alone(found[at - 1]) && alone(found[at + 1])
    })
    .map(({ p, before }) => ({ ms: (p.ms + before.ms) / 2, step: true }))
}

function bentFit(points: readonly Stretch[], fitPeriod: number) {
  let cuts = splicesOf(points)
  let line = bentLineOf(points, cuts)
  while (cuts.length < MAX_CUTS) {
    let best: { cuts: Cut[]; line: ReturnType<typeof bentLineOf> } | null = null
    const edges = [Number.NEGATIVE_INFINITY, ...cuts.map((c) => c.ms), Number.POSITIVE_INFINITY]
    for (let s = 0; s + 1 < edges.length; s++) {
      const segment = points.filter((p) => p.ms >= edges[s] && p.ms < edges[s + 1])
      if (segment.length < 2 * MIN_RUN_STRETCHES || !breaksAway(segment, line.at)) continue
      for (let i = MIN_RUN_STRETCHES; i <= segment.length - MIN_RUN_STRETCHES; i++) {
        const ms = (segment[i - 1].ms + segment[i].ms) / 2
        const tried = [...cuts, { ms, step: false }].sort((a, b) => a.ms - b.ms)
        const fitted = bentLineOf(points, tried)
        if (fitted.sse < (best?.line.sse ?? line.sse)) best = { cuts: tried, line: fitted }
      }
    }
    if (!best) break
    cuts = best.cuts
    line = best.line
  }
  return withoutTwins(points, cuts, line, fitPeriod)
}

// One tempo laid where the readings asked for no cut must still hold every one of them within a
// jump. A tempo heard 0.15 % fast folds its readings into short parts minutes apart, and the
// single line through them landed half a beat off over the gaps; the grid the track had is the
// better guess then. Each reading's offset from the grid is folded to a quarter beat, so this
// cannot see a grid half a beat off everywhere (the bench's known gap `half-beat`).
function holdsEvery(grid: EditableGrid, fit: GridFit, points: readonly Stretch[]): boolean {
  const fitPeriod = periodOf(fit.bpm)
  return points.every((p) => {
    const heard = fit.firstMs + p.d + Math.round((p.ms - fit.firstMs - p.d) / fitPeriod) * fitPeriod
    const zone = zoneAt(grid, heard)
    const off = heard - nearestOn(heard, zone.anchorMs, periodOf(zone.bpm))
    return Math.abs(offbeatFolded(off, fitPeriod)) <= JUMP_MS
  })
}

// rekordbox keeps a hundredth of a BPM per beat, so two zones that round alike read back as
// one and the cut between them is lost on the next edit; they are fitted as one before saving.
function withoutTwins(
  points: readonly Stretch[],
  cuts: Cut[],
  line: ReturnType<typeof bentLineOf>,
  fitPeriod: number,
) {
  const hundredths = (slope: number) => Math.round(6000000 / (fitPeriod * (1 + slope)))
  const twin = cuts.findIndex(
    (cut, i) => !cut.step && hundredths(line.slopes[i]) === hundredths(line.slopes[i + 1]),
  )
  if (twin < 0) return { cuts, line }
  const kept = cuts.filter((_, i) => i !== twin)
  return withoutTwins(points, kept, bentLineOf(points, kept), fitPeriod)
}

function breaksAway(points: readonly Stretch[], at: (ms: number) => number): boolean {
  const sides = points.map((p) => {
    const off = p.d - at(p.ms)
    return Math.abs(off) > BREAK_MS ? Math.sign(off) : 0
  })
  return sides.some(
    (side, i) =>
      side !== 0 && sides.slice(i, i + BREAK_RUN).filter((s) => s === side).length === BREAK_RUN,
  )
}

export function autoFitGrid(
  grid: EditableGrid,
  fit: GridFit,
  atMs: number,
  kicks: number[],
  zones: boolean,
  bars: EditableGrid | null = null,
  lay: GridLay = {},
): EditableGrid {
  // Without zones Auto only moves the zone under the playhead, so that zone's tempo is the one
  // that has to be kin to what Surco hears, not the first zone's.
  if (!zones) return fitGrid(grid, fit, atMs, kicks, bars, lay)
  // With zones Auto lays the whole grid anew at the tempo heard, so any zone that counts that
  // tempo vouches for it, and the new grid starts from that zone's own lines.
  const kins = zonesOf(grid).map((zone) => tempoKinOf(fit.bpm, zone.bpm))
  const kin = kins.find((k) => k === 'same') ?? kins.find((k) => k === 'octave') ?? 'none'
  if (kin === 'none') return grid
  const { bpm, anchorMs } = zonesOf(grid)[kins.indexOf(kin)]
  const base = { bpm, anchorMs }
  const steady = kin === 'same' ? zonedStretches(fit) : []
  const fitPeriod = periodOf(fit.bpm)
  const { cuts, line } = bentFit(steady, fitPeriod)
  if (cuts.length === 0) {
    const laid = fitGrid(base, fit, atMs, kicks, bars, lay)
    return holdsEvery(laid, fit, steady) ? laid : grid
  }
  const lines = line.slopes.map((slope, segment) => ({
    period: fitPeriod * (1 + slope),
    phaseAt: (ms: number) => fit.firstMs + line.lineAt(segment, ms),
  }))
  const firstMs = steady[0].ms
  const heard = nearestOn(firstMs, lines[0].phaseAt(firstMs), fitPeriod)
  const off =
    heard -
    (kicks.length >= 2
      ? nearestBeatMs(heard, kicks)
      : nearestOn(heard, base.anchorMs, periodOf(base.bpm)))
  const { watched = false, engine = gridEngine } = lay
  const onHeard = engine.lays && laysOnHeard(gridLayingOf(grid, fit, atMs, kicks, true), engine)
  const beatAt = beatFor(heard, off, fitPeriod, onHeard, watched)
  if (beatAt === null) return grid
  const flip = beatAt - heard
  const first = {
    bpm: 60000 / lines[0].period,
    anchorMs: nearestOn(barFrom(bars, base, beatAt), beatAt, lines[0].period),
  }
  const out: GridZone[] = []
  let previous: EditableGrid = first
  lines.slice(1).forEach((line, i) => {
    const startMs = cuts[i].ms
    const period = periodOf(previous.bpm)
    const k = Math.round((startMs - previous.anchorMs) / period)
    const beatMs = previous.anchorMs + k * period
    // Each zone keeps the half the first one was put on against the kicks, and steps as far
    // as its line does: the readings are settled by run, so a step past a quarter beat is a
    // jump of the music (Music After Death, 0.44 of a beat) and folding it lays the hats.
    const fromMs = nearestOn(beatMs, line.phaseAt(beatMs) + flip, fitPeriod)
    const zone = {
      fromMs,
      bpm: 60000 / line.period,
      anchorMs: fromMs - (barBeat(k) - 1) * line.period,
    }
    out.push(zone)
    previous = zone
  })
  const bent = { ...first, zones: out }
  if (onHeard && offbeatFolded(off, fitPeriod) !== off) ownLines.add(bent)
  return bent
}

export function gridOffsets(
  beats: number[],
  fit: GridFit,
  playheadMs: number,
  durationMs: number,
  kicks: number[] = beats,
): { hereMs: number; endMs: number } {
  const offsetAt = (ms: number): number => {
    const beat = nearestBeatMs(ms, beats)
    return Math.round(beat - detectedBeatNear(fit, beat, kicks))
  }
  return { hereMs: offsetAt(playheadMs), endMs: offsetAt(durationMs) }
}

export function gridFingerprint(grid: { ms: number; beat: number }[]): string {
  return grid.map((b) => `${b.ms}|${b.beat}`).join(';')
}

export function detectedBeatNear(fit: GridFit, ms: number, beats: number[]): number {
  const period = periodOf(fit.bpm)
  const heard = nearestOn(ms, phaseNear(fit, ms), period)
  if (beats.length < 2) return heard
  const off = heard - nearestBeatMs(heard, beats)
  return nearestOn(ms, heard - off + offbeatFolded(off, period), period)
}

export function pinGrid(
  grid: EditableGrid,
  pins: number[],
  ms: number,
  zones: boolean,
): EditableGrid | null {
  const index = zoneIndexAt(grid, ms)
  const inZone = pins.filter((p) => zoneIndexAt(grid, p) === index)
  if (inZone.length === 0)
    return editAt(grid, ms, (zone) =>
      shiftGrid(zone, ms - nearestOn(ms, zone.anchorMs, periodOf(zone.bpm))),
    )
  const pivot = inZone.reduce((best, p) => (Math.abs(p - ms) < Math.abs(best - ms) ? p : best))
  const base =
    zones && inZone.length >= 2 && !anchorNear(grid, pivot) ? toggleAnchor(grid, pivot) : grid
  return editAt(base, ms, (zone) => {
    const n = Math.round((ms - pivot) / periodOf(zone.bpm))
    return n === 0 ? null : retempoGrid(zone, (60000 * n) / (ms - pivot), pivot)
  })
}
