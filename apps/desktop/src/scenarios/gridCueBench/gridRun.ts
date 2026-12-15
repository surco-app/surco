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
import { beatsKey, measuredCheckOf } from '../../renderer/src/lib/gridAuditCheck'
import { adjustGrid, type GridAdjustResult, judgeFitted } from '../../renderer/src/lib/gridAdjust'
import { quantizePoints, withCutFirstBeat } from '../../shared/cueBeats'
import { type CueDraft, type DraftContext, startDraft } from '../../shared/cueDraft'
import { BUNDLED_FLOWS, DEFAULT_CUE_FLOW_ID } from '../../shared/cueFlows'
import { DEFAULT_CUE_GRID_TOLERANCE } from '../../shared/cueGrid'
import { DEFAULT_CUE_QUANTIZE } from '../../shared/cueQuantize'
import { HOT_KINDS, type WantedCue } from '../../shared/cueRules'
import { CUE_SLOTS } from '../../shared/cueSlots'
import { checkOfAudit, type GridAudit, type GridCheck, gridVerdictOf } from '../../shared/gridAudit'
import {
  autoFitGrid,
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
  SAME_TEMPO_RATIO,
  sameGrid,
} from '../../shared/gridEdit'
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
type Errors = { p50: number; p90: number; max: number }
export interface GridMetrics {
  before: 'fine' | 'shifted' | 'partial' | 'tempo' | 'unmeasured'
  outcome: 'untouched' | 'saved' | 'review' | 'unmeasured'
  review?: 'tempo' | 'cueJump' | 'noBetter'
  errorBeforeMs: Errors | null
  errorAfterMs: Errors | null
  barKept: boolean | null
  savedWorse: boolean // saved and errorAfter.p90 > errorBefore.p90 + 1
  secondPassMoves: boolean
  own: { p90: number; barRight: boolean; signals: GridSignals | null } | null
}

type Beat = { ms: number; beat: number }

// The bench plays the track as a WAV file: the app's own rule gives it no clock shift in
// rekordbox, so the audit is read with that lead and the fit carries it plus the 2 ms rekordbox
// lays its beat after the rise, as rekordboxCueSource does for any file.
const BENCH_FILE = 'bench.wav'
const WAV_LEAD_MS = rekordboxShiftMs('.wav', Buffer.alloc(0), 44100)
// A saved grid that misses the truth by more than this beyond the one it replaced is worse.
const WORSE_SLACK_MS = 1

// What the app keeps per file between presses: the decode at the detector's rate, the fit
// (BEAT_GRID_NAMESPACE) and each audit by the beats it was asked on (grid-audit-v1-<hash>).
// Surco's own grid is a property of the audio alone, so it is kept with them.
interface Heard {
  pcm: Float32Array
  fit: BeatGridFit | null
  audits: Map<string, Promise<GridAudit | null>>
  own?: ReturnType<typeof ownBeatGrid>
}
const heardTracks = new WeakMap<SynthTrack, Heard>()

function heardOf(track: SynthTrack): Heard {
  const kept = heardTracks.get(track)
  if (kept) return kept
  const pcm = toDetectorRate(track.pcm)
  const heard = { pcm, fit: fitBeatGrid(pcm, TEMPO_SAMPLE_RATE), audits: new Map() }
  heardTracks.set(track, heard)
  return heard
}

// cachedGridAudit's measure, with the decode and the fit already in hand: heardPerMinute counts
// the fit's fine phases over the decoded minutes, as beatGridCache does.
function auditOf(heard: Heard, beats: number[]): Promise<GridAudit | null> {
  const key = beatsKey(beats)
  const kept = heard.audits.get(key)
  if (kept) return kept
  const minutes = heard.pcm.length / TEMPO_SAMPLE_RATE / 60
  const audit = sameClockAudit(
    BENCH_FILE,
    beats,
    async (_file, asked, leadMs) => ({
      ...auditGrid(heard.pcm, TEMPO_SAMPLE_RATE, asked, leadMs),
      heardPerMinute: minutes > 0 ? (heard.fit?.fine?.length ?? 0) / minutes : 0,
      detector: GRID_DETECTOR,
    }),
    'high',
    WAV_LEAD_MS,
  )
  heard.audits.set(key, audit)
  return audit
}

const appFitOf = (heard: Heard): Promise<GridFit | null> =>
  sameClockFit(BENCH_FILE, async () => heard.fit, 'high', WAV_LEAD_MS)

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

export function beatErrors(beats: number[], truth: number[]): Errors {
  const errors = beats
    .map((ms) => Math.abs(truth[nearestTruth(ms, truth)] - ms))
    .sort((a, b) => a - b)
  return { p50: rankOf(errors, 0.5), p90: rankOf(errors, 0.9), max: errors[errors.length - 1] }
}

// Only where something sounds does a beat have a truth to miss, and every grid the app lays
// sits REKORDBOX_BEAT_AFTER_RISE_MS after the hit it means. The track sounds from its first true
// beat to the end of its last one, so a line within half a beat outside them still belongs to
// them; the line where the sound stops, a whole beat after the last, starts nothing.
function sounding(beats: Beat[], truth: Truth): Beat[] {
  const all = truth.beats.map((b) => b.ms)
  const first = all.findIndex((ms) => ms >= truth.soundFromMs)
  const last = all.findLastIndex((ms) => ms < truth.soundUntilMs)
  if (first < 0 || last < 1 || last <= first) return []
  const from = all[first] - (all[first + 1] - all[first]) / 2
  const until = all[last] + (all[last] - all[last - 1]) / 2
  return beats
    .map((b) => ({ ms: b.ms - REKORDBOX_BEAT_AFTER_RISE_MS, beat: b.beat }))
    .filter((b) => b.ms >= from && b.ms < until)
}

function errorsOf(beats: Beat[], truth: Truth): Errors | null {
  const heard = sounding(beats, truth)
  if (heard.length === 0) return null
  return beatErrors(
    heard.map((b) => b.ms),
    truth.beats.map((b) => b.ms),
  )
}

function barRight(beats: Beat[], truth: Truth): boolean {
  const ones = sounding(beats, truth).filter((b) => b.beat === 1)
  const truthMs = truth.beats.map((b) => b.ms)
  return ones.length > 0 && ones.every((b) => truth.beats[nearestTruth(b.ms, truthMs)].beat === 1)
}

// The DJ's cues sit on the truth: a hot cue on each drop and on the 1 where each section starts,
// so the judge's "a cue leaves its beat" has cues to watch.
function cuesOf(truth: Truth): WantedCue[] {
  const starts = truth.sections.filter((s) => s.kind !== 'silence').map((s) => s.fromMs)
  const marks = [...new Set([...truth.drops, ...starts])].sort((a, b) => a - b)
  return marks.map((ms, i) => ({ ms, kind: HOT_KINDS[i] ?? 0, color: null }))
}

const verdictOf = (check: GridCheck | null, toleranceMs: number): GridMetrics['before'] => {
  if (check === null || check.kind === 'unmeasured') return 'unmeasured'
  return gridVerdictOf(check, toleranceMs)?.kind ?? 'fine'
}

// The program as the app reads it: its stored beats, the editable grid it derives from them, a
// fresh draft on that grid and the context both callers build (cueGridBatch.ts, CuesSection.tsx).
interface Session {
  read: Beat[]
  kicks: number[]
  programGrid: EditableGrid | null
  draft: CueDraft
  ctx: DraftContext
}

function sessionOf(read: Beat[], truth: Truth): Session {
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
      slots: CUE_SLOTS.rekordbox,
    },
  }
}

interface Pass {
  before: GridCheck | null
  result: GridAdjustResult | { kind: 'unjudged' }
  fitted: EditableGrid | null
}

// cueGridBatch.ts adjustOne: the program's beats as they are, playhead 0, no bars.
async function batchPass(
  heard: Heard,
  session: Session,
  truth: Truth,
  zones: boolean,
  toleranceMs: number,
): Promise<Pass> {
  const { draft, ctx, kicks } = session
  const checkOf = async (beats: number[]) => measuredCheckOf(await auditOf(heard, beats), kicks)
  const before = await checkOf(kicks)
  if (draft.grid === null) return { before, result: { kind: 'unmeasured' }, fitted: null }
  const gridded = { ...draft, grid: draft.grid }
  const fit = await appFitOf(heard)
  const result = await adjustGrid({
    draft: gridded,
    beats: kicks,
    ctx,
    fitOf: async () => fit,
    kicks,
    durationMs: truth.durationMs,
    toleranceMs,
    zones,
    checkOf,
  })
  if (result.kind === 'adjusted') return { before, result, fitted: result.draft.grid }
  // adjustGrid keeps the grid it put up for review to itself; the same pure call gives it back.
  const fitted =
    result.kind === 'review' && fit ? autoFitGrid(gridded.grid, fit, 0, kicks, zones) : null
  return { before, result, fitted: fitted === gridded.grid ? null : fitted }
}

// CuesSection.tsx: the Auto button fits at the playhead with the program's grid as bars, and
// autoFit judges only when the check on screen is measured. Otherwise the grid moves on screen
// and waits there, unsaved.
async function editorPass(
  heard: Heard,
  session: Session,
  truth: Truth,
  zones: boolean,
  toleranceMs: number,
  atMs: number,
): Promise<Pass> {
  const { draft, ctx, kicks, programGrid } = session
  const audit = await auditOf(heard, ctx.beats)
  const before = audit ? checkOfAudit(audit, kicks) : null
  const was = draft.grid
  const fit = await appFitOf(heard)
  if (!was || !fit) return { before, result: { kind: 'unmeasured' }, fitted: null }
  const next = autoFitGrid(was, fit, atMs, kicks, zones, programGrid)
  const fitted = next === was ? null : next
  if (before?.kind !== 'measured') return { before, result: { kind: 'unjudged' }, fitted }
  if (fitted === null) return { before, result: { kind: 'fine' }, fitted }
  const result = await judgeFitted({
    draft: { ...draft, grid: was },
    ctx,
    was: ctx.beats,
    grid: next,
    before,
    otherTempo: Math.abs(fit.bpm - was.bpm) / was.bpm >= SAME_TEMPO_RATIO,
    heardBpm: fit.bpm,
    durationMs: truth.durationMs,
    toleranceMs,
    checkOf: async (beats) => measuredCheckOf(await auditOf(heard, beats), kicks),
  })
  return { before, result, fitted: next }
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
    case 'unjudged':
      return before?.kind === 'tempo' ? { outcome: 'review' } : { outcome: 'unmeasured' }
  }
}

function ownOf(heard: Heard, truth: Truth): GridMetrics['own'] {
  if (heard.own === undefined)
    heard.own = heard.fit
      ? ownBeatGrid(heard.pcm, TEMPO_SAMPLE_RATE, heard.fit, WAV_LEAD_MS, truth.durationMs)
      : null
  const errors = heard.own && errorsOf(heard.own.beats, truth)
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
): Promise<GridMetrics> {
  const { truth } = track
  const { zones, caller, atMs = 0, toleranceMs = DEFAULT_CUE_GRID_TOLERANCE } = options
  const heard = heardOf(track)
  const pass = (session: Session) =>
    caller === 'batch'
      ? batchPass(heard, session, truth, zones, toleranceMs)
      : editorPass(heard, session, truth, zones, toleranceMs, atMs)
  const read = programGridOf(truth, recipe.programGrid).beats
  const first = await pass(sessionOf(read, truth))
  const { outcome, review } = outcomeOf(first)
  const after = first.fitted && gridBeats(first.fitted, truth.durationMs)
  const errorBeforeMs = errorsOf(read, truth)
  const errorAfterMs = after ? errorsOf(after, truth) : null
  // Saved, the program holds the new grid: the next Auto starts from it as from any other.
  const again = outcome === 'saved' && after ? await pass(sessionOf(after, truth)) : null
  return {
    before: verdictOf(first.before, toleranceMs),
    outcome,
    ...(review ? { review } : {}),
    errorBeforeMs,
    errorAfterMs,
    barKept: after ? barRight(after, truth) : null,
    savedWorse:
      outcome === 'saved' &&
      errorAfterMs !== null &&
      errorBeforeMs !== null &&
      errorAfterMs.p90 > errorBeforeMs.p90 + WORSE_SLACK_MS,
    // The batch moves a grid only by saving it; the editor's button moves it on screen at once.
    secondPassMoves:
      again !== null &&
      (caller === 'batch'
        ? again.result.kind === 'adjusted'
        : again.fitted !== null && !sameGrid(again.fitted, first.fitted)),
    own: ownOf(heard, truth),
  }
}
