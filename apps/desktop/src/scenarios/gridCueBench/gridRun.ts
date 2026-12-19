import {
  auditGrid,
  type BeatGridFit,
  fitBeatGrid,
  GRID_DETECTOR,
  ownBeatGrid,
  REKORDBOX_BEAT_AFTER_RISE_MS,
} from '../../main/beatGrid'
import { rekordboxShiftMs } from '../../main/rekordboxTimeline'
import { sameClockAudit, sameClockFit } from '../../main/sameClockGrid'
import { TEMPO_SAMPLE_RATE } from '../../main/tempo'
import {
  adjustGrid,
  type GridAdjustResult,
  judgeAuto,
  splitsOneTempo,
} from '../../renderer/src/lib/gridAdjust'
import { beatsKey, judgedCheckOf } from '../../renderer/src/lib/gridAuditCheck'
import { quantizePoints, withCutFirstBeat } from '../../shared/cueBeats'
import { type CueDraft, type DraftContext, startDraft } from '../../shared/cueDraft'
import { BUNDLED_FLOWS, DEFAULT_CUE_FLOW_ID } from '../../shared/cueFlows'
import { DEFAULT_CUE_GRID_TOLERANCE } from '../../shared/cueGrid'
import { DEFAULT_CUE_QUANTIZE } from '../../shared/cueQuantize'
import { HOT_KINDS, type WantedCue } from '../../shared/cueRules'
import { CUE_SLOTS } from '../../shared/cueSlots'
import {
  checkOfAudit,
  type GridAudit,
  type GridCheck,
  gridVerdictOf,
  WORSE_SAVE_SLACK_MS,
} from '../../shared/gridAudit'
import {
  autoFitGrid,
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
} from '../../shared/gridEdit'
import { type GridEngine, gridEngine } from '../../shared/gridEngine'
import type { GridSignals } from '../../shared/gridSure'
import { programGridOf } from './programGrid'
import type { Recipe, SynthTrack, Truth } from './recipe'
import { toDetectorRate } from './synth'

export type GridCaller = 'batch' | 'editor'
export interface GridRunOptions {
  zones: boolean // true as rekordbox, false as Traktor and Engine
  caller: GridCaller
  atMs?: number // editor playhead; default 0
  toleranceMs?: number // default 10
}
export type Errors = { p50: number; p90: number; max: number }
export interface GridMetrics {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'otherAudio' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
  review?: 'tempo' | 'cueJump' | 'noBetter' | 'editor' | 'split'
  kept: boolean // the app left the program's grid as it was
  errorBeforeMs: Errors | null // each grid line to its nearest true beat
  errorAfterMs: Errors | null
  missBeforeMs: Errors | null // each true beat to its nearest grid line
  missAfterMs: Errors | null
  // The largest change of a line's signed error from one line to the next: p90 cannot tell a
  // step a synced deck is yanked by from the same offset reached as a bend. Reported only.
  jumpBeforeMs: number | null
  jumpAfterMs: number | null
  barKept: boolean | null
  savedWorse: boolean // saved and worse than before by more than WORSE_SAVE_SLACK_MS in either direction
  // For the editor this is real: the DJ may press Auto again on the grid it saved. The batch
  // skips a track it adjusted while the track keeps that grid
  // (src/renderer/src/lib/cueGridBatch.ts:162-167), so for it this measures how stable the fit
  // is, not anything the app does.
  secondPassMoves: boolean
  own: { p90: number; barRight: boolean; signals: GridSignals | null } | null
}
// How one grid reads against the truth, both ways.
export interface GridReading {
  error: Errors | null
  miss: Errors | null
}

type Beat = { ms: number; beat: number }

// The bench plays the track as a WAV file: the app's own rule gives it no clock shift in
// rekordbox, so the audit is read with that lead and the fit carries it plus the 2 ms rekordbox
// lays its beat after the rise, as rekordboxCueSource does for any file.
const BENCH_FILE = 'bench.wav'
const WAV_LEAD_MS = rekordboxShiftMs('.wav', Buffer.alloc(0), 44100)

// What the app keeps per file between presses: the decode at the detector's rate, the fit
// (BEAT_GRID_NAMESPACE) and each audit by the beats it was asked on (grid-audit-v1-<hash>).
// The fit is kept per grid engine, whose data rides on it; the decode, the audits and Surco's
// own grid are properties of the audio alone, so every engine shares them.
interface Heard {
  pcm: Float32Array
  fits: Map<GridEngine, BeatGridFit | null>
  audits: Map<string, Promise<GridAudit | null>>
  own?: ReturnType<typeof ownBeatGrid>
}
const heardTracks = new WeakMap<SynthTrack, Heard>()

function heardOf(track: SynthTrack): Heard {
  const kept = heardTracks.get(track)
  if (kept) return kept
  const heard = { pcm: toDetectorRate(track.pcm), fits: new Map(), audits: new Map() }
  heardTracks.set(track, heard)
  return heard
}

function fitOf(heard: Heard, engine: GridEngine): BeatGridFit | null {
  const kept = heard.fits.get(engine)
  if (kept !== undefined) return kept
  const fit = fitBeatGrid(heard.pcm, TEMPO_SAMPLE_RATE, engine)
  heard.fits.set(engine, fit)
  return fit
}

// cachedGridAudit's measure, with the decode and the fit already in hand: heardPerMinute counts
// the fit's fine phases over the decoded minutes, as beatGridCache does. An engine's data is all
// that sets one engine's fit apart from another's, so the audit is the same for every engine.
function auditOf(
  heard: Heard,
  fit: BeatGridFit | null,
  beats: number[],
): Promise<GridAudit | null> {
  const key = beatsKey(beats)
  const kept = heard.audits.get(key)
  if (kept) return kept
  const minutes = heard.pcm.length / TEMPO_SAMPLE_RATE / 60
  const audit = sameClockAudit(
    BENCH_FILE,
    beats,
    async (_file, asked, leadMs) => ({
      ...auditGrid(heard.pcm, TEMPO_SAMPLE_RATE, asked, leadMs),
      heardPerMinute: minutes > 0 ? (fit?.fine?.length ?? 0) / minutes : 0,
      detector: GRID_DETECTOR,
    }),
    'high',
    WAV_LEAD_MS,
  )
  heard.audits.set(key, audit)
  return audit
}

const appFitOf = (fit: BeatGridFit | null): Promise<GridFit | null> =>
  sameClockFit(BENCH_FILE, async () => fit, 'high', WAV_LEAD_MS)

function nearestTruth(ms: number, truth: number[]): number {
  let lo = 0
  let hi = truth.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (truth[mid] <= ms) lo = mid
    else hi = mid
  }
  return Math.abs(truth[lo] - ms) <= Math.abs(truth[hi] - ms) ? lo : hi
}

const rankOf = (sorted: number[], q: number): number =>
  sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)]

export function beatErrors(beats: number[], truth: number[]): Errors | null {
  if (beats.length === 0 || truth.length === 0) return null
  const errors = beats
    .map((ms) => Math.abs(truth[nearestTruth(ms, truth)] - ms))
    .sort((a, b) => a - b)
  return { p50: rankOf(errors, 0.5), p90: rankOf(errors, 0.9), max: errors[errors.length - 1] }
}

// A line near half a beat off flips its nearest true beat, and a double-tempo grid's every
// other line sits half a beat off by construction, so the change from one line to the next is
// taken modulo half the local true period: what is left is a step the audio does not take. The
// fold has a cost: a real step of about a quarter beat or more folds too, and a step of exactly
// half a beat reads as none.
export function largestJump(lines: number[], truth: number[]): number | null {
  if (lines.length < 2 || truth.length < 2) return null
  const halfPeriodAt = (i: number) => {
    const at = Math.min(i, truth.length - 2)
    return (truth[at + 1] - truth[at]) / 2
  }
  const nearest = lines.map((ms) => nearestTruth(ms, truth))
  const signed = lines.map((ms, i) => ms - truth[nearest[i]])
  return Math.max(
    ...signed.slice(1).map((e, i) => {
      const half = halfPeriodAt(nearest[i])
      const d = e - signed[i]
      return Math.abs(d - Math.round(d / half) * half)
    }),
  )
}

// Every grid the app lays sits REKORDBOX_BEAT_AFTER_RISE_MS after the hit it means, so a line
// is taken back by that much before it meets the truth.
const onTruthClock = (beats: Beat[]): Beat[] =>
  beats.map((b) => ({ ms: b.ms - REKORDBOX_BEAT_AFTER_RISE_MS, beat: b.beat }))

// The true beats where something sounds. The track sounds from its first true beat to the end of
// its last one, so a line within half a beat outside them still belongs to them; the line where
// the sound stops, a whole beat after the last, starts nothing.
function soundingTruth(truth: Truth): { beats: number[]; from: number; until: number } | null {
  const all = truth.beats.map((b) => b.ms)
  const first = all.findIndex((ms) => ms >= truth.soundFromMs)
  const last = all.findLastIndex((ms) => ms < truth.soundUntilMs)
  if (first < 0 || last < 1 || last <= first) return null
  return {
    beats: all.slice(first, last + 1),
    from: all[first] - (all[first + 1] - all[first]) / 2,
    until: all[last] + (all[last] - all[last - 1]) / 2,
  }
}

function sounding(beats: Beat[], truth: Truth): Beat[] {
  const heard = soundingTruth(truth)
  if (heard === null) return []
  return onTruthClock(beats).filter((b) => b.ms >= heard.from && b.ms < heard.until)
}

// Lines to the truth cannot see a line that is missing (a half-tempo grid has every line on a
// true beat), so the truth is also read against the lines.
function readingOf(beats: Beat[], truth: Truth): GridReading {
  const all = truth.beats.map((b) => b.ms)
  const lines = onTruthClock(beats).map((b) => b.ms)
  return {
    error: beatErrors(
      sounding(beats, truth).map((b) => b.ms),
      all,
    ),
    miss: beatErrors(soundingTruth(truth)?.beats ?? [], lines),
  }
}

const worseBy = (after: Errors | null, before: Errors | null): boolean =>
  after !== null && before !== null && after.p90 > before.p90 + WORSE_SAVE_SLACK_MS

// A grid with no line over the sounding audio, where there was one, has lost the track.
export function readsWorse(after: GridReading, before: GridReading): boolean {
  if (after.error === null) return before.error !== null
  return worseBy(after.error, before.error) || worseBy(after.miss, before.miss)
}

const jumpOf = (beats: Beat[], truth: Truth): number | null =>
  largestJump(
    sounding(beats, truth).map((b) => b.ms),
    truth.beats.map((b) => b.ms),
  )

export function movedBeyondSlack(a: Beat[], b: Beat[], truth: Truth): boolean {
  const msOf = (beats: Beat[]) => sounding(beats, truth).map((x) => x.ms)
  const there = beatErrors(msOf(a), msOf(b))
  const back = beatErrors(msOf(b), msOf(a))
  return (there?.max ?? 0) > WORSE_SAVE_SLACK_MS || (back?.max ?? 0) > WORSE_SAVE_SLACK_MS
}

function barRight(beats: Beat[], truth: Truth): boolean {
  const ones = sounding(beats, truth).filter((b) => b.beat === 1)
  const truthMs = truth.beats.map((b) => b.ms)
  return ones.length > 0 && ones.every((b) => truth.beats[nearestTruth(b.ms, truthMs)].beat === 1)
}

// The DJ's cues sit on the true beats, on the app's clock: a hot cue on each drop and on the 1
// where each section starts, so the judge's "a cue leaves its beat" has cues to watch.
function cuesOf(truth: Truth): WantedCue[] {
  const starts = truth.sections.filter((s) => s.kind !== 'silence').map((s) => s.fromMs)
  const marks = [...new Set([...truth.drops, ...starts])].sort((a, b) => a - b)
  return marks.map((ms, i) => ({
    ms: ms + REKORDBOX_BEAT_AFTER_RISE_MS,
    kind: HOT_KINDS[i] ?? 0,
    color: null,
  }))
}

const verdictOf = (check: GridCheck | null, toleranceMs: number): GridMetrics['before'] => {
  if (check === null || check.kind === 'unmeasured') return 'unmeasured'
  return gridVerdictOf(check, toleranceMs)?.kind ?? 'fine'
}

// The program as the app reads it: its stored beats, the editable grid it derives from them, a
// fresh draft on that grid and the context both callers build (cueGridBatch.ts, CuesSection.tsx),
// with the settings of a fresh install. The context has no rekordbox phrases or strong beats:
// fitting the grid moves cues by the beats alone (src/shared/cueDraft.ts:591-631), and those two
// only feed the flow's proposals.
interface Session {
  read: Beat[]
  kicks: number[]
  programGrid: EditableGrid | null
  draft: CueDraft
  ctx: DraftContext
}

function sessionOf(read: Beat[], truth: Truth, zones: boolean): Session {
  const programGrid = editableGridOf(read)
  const placed = withCutFirstBeat(read)
  return {
    read,
    kicks: read.map((b) => b.ms),
    programGrid,
    draft: startDraft(cuesOf(truth), DEFAULT_CUE_FLOW_ID, [], programGrid, '', programGrid),
    ctx: {
      beats: placed.map((b) => b.ms),
      snapTo: quantizePoints(placed, DEFAULT_CUE_QUANTIZE),
      strong: [],
      phrases: [],
      soundFromMs: truth.soundFromMs,
      flows: BUNDLED_FLOWS,
      lettersByTime: true,
      // cueProgramOf(...).slots: zones are rekordbox's, a single tempo is Traktor's.
      slots: zones ? CUE_SLOTS.rekordbox : CUE_SLOTS.traktor,
    },
  }
}

interface Pass {
  before: GridCheck | null
  result: GridAdjustResult | { kind: 'unjudged' }
  fitted: EditableGrid | null
}

// rekordbox keeps each beat's time floored to the millisecond (PQTZ, src/main/anlzWrite.ts:36-40,
// read back whole by src/main/anlz.ts:48), so the zones variants, which stand for rekordbox, hand
// the app the program's beats as rekordbox holds them, before and after a save. Traktor keeps
// its grid's start with decimals (src/main/traktorCues.ts:96) and Engine keeps beats in samples
// (src/main/engineCues.ts:37-38), so the single-tempo variants keep theirs. The epsilon keeps
// float error in a beat meant to be whole from flooring it a millisecond down.
const asStored = (beats: Beat[], zones: boolean): Beat[] =>
  zones ? beats.map((b) => ({ ms: Math.floor(b.ms + 1e-6), beat: b.beat })) : beats

// cueGridBatch.ts adjustOne for a track with nothing pending: the program's beats as they are,
// playhead 0, no bars. The bench models no gate (gridGate, src/renderer/src/lib/gridGate.ts:12-28):
// its tracks are analysed, measured and on a program that lets Auto edit the grid.
async function batchPass(
  heard: Heard,
  engine: GridEngine,
  session: Session,
  truth: Truth,
  zones: boolean,
  toleranceMs: number,
): Promise<Pass> {
  const { draft, ctx, kicks } = session
  const heardFit = fitOf(heard, engine)
  const checkOf = async (beats: number[], on = kicks) =>
    judgedCheckOf(await auditOf(heard, heardFit, beats), on)
  const before = await checkOf(kicks)
  if (draft.grid === null) return { before, result: { kind: 'unmeasured' }, fitted: null }
  const gridded = { ...draft, grid: draft.grid }
  const fit = await appFitOf(heardFit)
  const result = await adjustGrid({
    draft: gridded,
    beats: kicks,
    // With nothing pending the draft's grid is the program's (applied.changed is false), so the
    // batch hands over the beats the program stores (src/renderer/src/lib/cueGridBatch.ts:75).
    stored: kicks,
    ctx,
    fitOf: async () => fit,
    kicks,
    durationMs: truth.durationMs,
    toleranceMs,
    zones,
    // The zones variants stand for rekordbox, which writes each beat to the millisecond.
    wholeMs: zones,
    checkOf,
    engine,
  })
  if (result.kind === 'adjusted') return { before, result, fitted: result.draft.grid }
  // adjustGrid keeps the grid it put up for review to itself; the same pure call gives it back.
  const fitted =
    result.kind === 'review' && fit
      ? autoFitGrid(gridded.grid, fit, 0, kicks, zones, null, { engine })
      : null
  return { before, result, fitted: fitted === gridded.grid ? null : fitted }
}

// CuesSection.tsx autoFit: the Auto button fits at the playhead with the program's grid as bars
// and judges that fit with the batch's own judgement (judgeAuto) before the screen changes. Only
// an adjusted fit goes on screen; any other verdict leaves the program's grid there. With
// nothing pending the adjusted fit is saved, unless the old grid read as no tempo at all
// (beforeMs null) or the fit splits a grid of one tempo: then it waits on screen unsaved. The
// grid it put up for review is kept, as the batch's is, so the report can say how far Auto
// wanted to move it.
async function editorPass(
  heard: Heard,
  engine: GridEngine,
  session: Session,
  truth: Truth,
  zones: boolean,
  toleranceMs: number,
  atMs: number,
): Promise<Pass> {
  const { draft, ctx, kicks, programGrid } = session
  const heardFit = fitOf(heard, engine)
  const checkOf = async (beats: number[], on = kicks) =>
    judgedCheckOf(await auditOf(heard, heardFit, beats), on)
  const audit = await auditOf(heard, heardFit, ctx.beats)
  const before = audit ? checkOfAudit(audit, kicks) : null
  const was = draft.grid
  const fit = await appFitOf(heardFit)
  if (!was || !fit) return { before, result: { kind: 'unmeasured' }, fitted: null }
  // Cuadrar's press: the DJ sees the grid land and has ⌘Z.
  const next = autoFitGrid(was, fit, atMs, kicks, zones, programGrid, { watched: true, engine })
  const result = await judgeAuto({
    draft: { ...draft, grid: was },
    ctx,
    was: ctx.beats,
    // Nothing is pending, so the draft's grid is the program's and the editor hands over the
    // beats it stores.
    stored: kicks,
    fitted: async () => ({ grid: next, heardBpm: fit.bpm }),
    durationMs: truth.durationMs,
    toleranceMs,
    wholeMs: zones,
    checkOf,
  })
  // A split of a grid of one tempo waits on screen unsaved for the DJ, as the batch leaves it
  // for review, and the button says why.
  if (result.kind === 'adjusted' && splitsOneTempo(was, next))
    return { before, result: { kind: 'review', reason: { kind: 'split' } }, fitted: next }
  if (result.kind === 'adjusted' && result.beforeMs === null)
    return { before, result: { kind: 'unjudged' }, fitted: next }
  const shown = result.kind === 'adjusted' || result.kind === 'review'
  return { before, result, fitted: shown && next !== was ? next : null }
}

function outcomeOf(pass: Pass): Pick<GridMetrics, 'outcome' | 'review'> {
  const { result, before } = pass
  switch (result.kind) {
    case 'fine':
      return { outcome: 'untouched' }
    case 'unmeasured':
      return { outcome: 'unmeasured' }
    case 'adjusted':
      return { outcome: 'saved' }
    case 'review':
      return { outcome: 'review', review: result.reason.kind }
    // An adjusted fit the editor leaves on screen unsaved, because the grid it replaces was
    // not measured on the kicks.
    case 'unjudged':
      return before?.kind === 'tempo' ? { outcome: 'review' } : { outcome: 'unmeasured' }
  }
}

function ownOf(heard: Heard, fit: BeatGridFit | null, truth: Truth): GridMetrics['own'] {
  if (heard.own === undefined)
    heard.own = fit
      ? ownBeatGrid(heard.pcm, TEMPO_SAMPLE_RATE, fit, WAV_LEAD_MS, truth.durationMs)
      : null
  const errors = heard.own && readingOf(heard.own.beats, truth).error
  if (!heard.own || !errors) return null
  return {
    p90: errors.p90,
    barRight: barRight(heard.own.beats, truth),
    signals: heard.own.signals,
  }
}

export async function runGrid(
  track: SynthTrack,
  recipe: Recipe,
  options: GridRunOptions,
  engine: GridEngine = gridEngine,
): Promise<GridMetrics> {
  const { truth } = track
  const { zones, caller, atMs = 0, toleranceMs = DEFAULT_CUE_GRID_TOLERANCE } = options
  const heard = heardOf(track)
  const pass = (session: Session) =>
    caller === 'batch'
      ? batchPass(heard, engine, session, truth, zones, toleranceMs)
      : editorPass(heard, engine, session, truth, zones, toleranceMs, atMs)
  // programGridOf lays the program on the true hits; the app's grids sit
  // REKORDBOX_BEAT_AFTER_RISE_MS after them, so an exact program reads exact to the app too.
  const read = asStored(
    programGridOf(truth, recipe.programGrid, recipe.bpm).beats.map((b) => ({
      ms: b.ms + REKORDBOX_BEAT_AFTER_RISE_MS,
      beat: b.beat,
    })),
    zones,
  )
  const first = await pass(sessionOf(read, truth, zones))
  const { outcome, review } = outcomeOf(first)
  const after = first.fitted && gridBeats(first.fitted, truth.durationMs)
  const beforeReading = readingOf(read, truth)
  const afterReading = after ? readingOf(after, truth) : { error: null, miss: null }
  // Saved, the program holds the new grid: the next Auto starts from it as from any other.
  const again =
    outcome === 'saved' && after
      ? await pass(sessionOf(asStored(after, zones), truth, zones))
      : null
  // Both callers move a grid only for a fit judged adjusted.
  const secondGrid =
    again?.fitted && again.result.kind === 'adjusted'
      ? gridBeats(again.fitted, truth.durationMs)
      : null
  return {
    before: verdictOf(first.before, toleranceMs),
    outcome,
    ...(review ? { review } : {}),
    kept: outcome !== 'saved',
    errorBeforeMs: beforeReading.error,
    errorAfterMs: afterReading.error,
    missBeforeMs: beforeReading.miss,
    missAfterMs: afterReading.miss,
    jumpBeforeMs: jumpOf(read, truth),
    jumpAfterMs: after ? jumpOf(after, truth) : null,
    barKept: after ? barRight(after, truth) : null,
    savedWorse: outcome === 'saved' && readsWorse(afterReading, beforeReading),
    secondPassMoves:
      after !== null && secondGrid !== null && movedBeyondSlack(secondGrid, after, truth),
    own: ownOf(heard, fitOf(heard, engine), truth),
  }
}
