import { REKORDBOX_BEAT_AFTER_RISE_MS } from '../../main/beatGrid'
import type { AutoCueEngine } from '../../shared/autoCue/engine'
import type { DropInput, DropProposal } from '../../shared/autoCue/types'
import { acceptOnDraft, proposalsOnGrid } from '../../shared/autoMarkAccept'
import { quantizePoints, withCutFirstBeat } from '../../shared/cueBeats'
import { type DraftContext, type DraftCue, startDraft } from '../../shared/cueDraft'
import { BUNDLED_FLOWS, type FlowPhrase, MY_FLOW } from '../../shared/cueFlows'
import { DEFAULT_CUE_QUANTIZE } from '../../shared/cueQuantize'
import { diffCues, findDrops, flowOutcome, nearestBeat } from '../../shared/cueRules'
import { CUE_SLOTS } from '../../shared/cueSlots'
import { musicEndMs } from '../../shared/musicEnd'
import { wordsOf } from './bandWords'
import { programGridOf } from './programGrid'
import type { HandCue, Recipe, SynthTrack, Truth } from './recipe'

export interface CueRunOptions {
  flowId: string
  grid: 'truth' | 'program'
  accept: 'sure' | 'all'
  secondPass?: boolean
}
export interface CueMetrics {
  drops: { expected: number; found: number; right: number; sure: number; sureRight: number }
  cues: {
    expected: number
    exact: number
    otherBeat: number
    barsOff: { 8: number; 16: number; 32: number }
    inSilence: number
    extra: number
    missing: number
    offDownbeat: number
    outside: number
  }
  perfect: boolean
  // What a second Auto mark on the marked track inserts, moves or removes, for the runs that ask.
  secondPassChanges?: number
}

type Beat = { ms: number; beat: number }
// What the metrics read of a cue: where it is, and whether it is a CALL (kind 0) or a hot cue.
type Placed = Pick<DraftCue, 'ms' | 'kind'>

const TOLERANCE_MS = 10
const BARS_OFF = [8, 16, 32] as const
// The rekordbox waveform the app reads soundFromMs from has 150 columns a second (anlz.ts).
const WORDS_PER_SECOND = 150

const wordsOfTrack = new WeakMap<SynthTrack, Uint16Array>()

function trackWords(track: SynthTrack): Uint16Array {
  const kept = wordsOfTrack.get(track)
  if (kept) return kept
  const words = wordsOf(track.pcm, track.sampleRate)
  wordsOfTrack.set(track, words)
  return words
}

// soundStartMs (anlz.ts): only a column of no height at all is silence.
function soundFromOf(words: Uint16Array): number | undefined {
  const first = words.findIndex((w) => ((w >> 2) & 0x1f) > 0)
  return first < 0 ? undefined : (first * 1000) / WORDS_PER_SECOND
}

// soundEndMs (anlz.ts): the end of the last column with any height.
function soundToOf(words: Uint16Array): number | undefined {
  const last = words.findLastIndex((w) => ((w >> 2) & 0x1f) > 0)
  return last < 0 ? undefined : ((last + 1) * 1000) / WORDS_PER_SECOND
}

// The app's grids sit REKORDBOX_BEAT_AFTER_RISE_MS after the hit they mean, as gridRun lays
// them, so an exact grid and a drop on it read exact to the app.
const onAppClock = (ms: number): number => ms + REKORDBOX_BEAT_AFTER_RISE_MS
const onTruthClock = (ms: number): number => ms - REKORDBOX_BEAT_AFTER_RISE_MS

function readGrid(truth: Truth, recipe: Recipe, grid: CueRunOptions['grid']): Beat[] {
  const alteration = grid === 'truth' ? { kind: 'exact' as const } : recipe.programGrid
  return programGridOf(truth, alteration, recipe.bpm).beats.map((b) => ({
    ms: onAppClock(b.ms),
    beat: b.beat,
  }))
}

// rekordbox hears a phrase where the music changes and pins it to a line of its own grid.
function phrasesOn(read: Beat[], truth: Truth, recipe: Recipe): FlowPhrase[] {
  const downbeats = truth.beats.filter((b) => b.beat === 1)
  const lines = read.map((b) => b.ms)
  return (recipe.phrases ?? []).flatMap(({ bar, kind }) => {
    const at = downbeats[bar]
    return at ? [{ ms: lines[nearestBeat(lines, onAppClock(at.ms))], kind }] : []
  })
}

interface Reading {
  grid: Beat[]
  phrases: FlowPhrase[]
  soundFromMs?: number
  soundToMs?: number
  musicEndMs?: number
}

// autoMarkNew (shared/autoMarkNew.ts) on a track with no cues, with the settings a fresh install
// has (settings.ts defaults) and rekordbox's slots: the grid with its cut first kick, the
// proposals on it, and the flow placed on each break as the editor's Accept does.
function contextOf(reading: Reading): { grid: Beat[]; ctx: DraftContext } {
  const grid = withCutFirstBeat(reading.grid)
  const ctx: DraftContext = {
    beats: grid.map((b) => b.ms),
    snapTo: quantizePoints(grid, DEFAULT_CUE_QUANTIZE),
    strong: [],
    phrases: reading.phrases,
    soundFromMs: reading.soundFromMs,
    soundToMs: reading.soundToMs,
    musicEndMs: reading.musicEndMs,
    // My flow beside the bundled ones: the one shipped flow with a first-beat rule, kept for
    // users who still use it.
    flows: [...BUNDLED_FLOWS, MY_FLOW],
    lettersByTime: true,
    slots: CUE_SLOTS.rekordbox,
  }
  return { grid, ctx }
}

function marked(reading: Reading, proposals: number[], flowId: string): DraftCue[] {
  if (proposals.length === 0) return []
  const { grid, ctx } = contextOf(reading)
  return acceptOnDraft(startDraft([], flowId, []), proposals, grid, ctx, flowId, false).cues
}

// The flow planned again over the track as the first pass left it, as a drop marked later or the
// completion when rekordbox closes plan an already marked track. A batch's second Auto mark
// never gets this far: a break that already has its CALL is not proposed again. A track the first
// pass left empty, with no drop proposed, is no marked track and has no second pass.
function secondPassChanges(reading: Reading, flowId: string, first: DraftCue[]): number {
  if (first.length === 0) return 0
  const existing = first.map((c) => ({ id: c.key, ms: c.ms, kind: c.kind, color: c.color }))
  const { ctx } = contextOf(reading)
  const flow = ctx.flows.find((f) => f.id === flowId)
  if (!flow) throw new Error(`no flow ${flowId}`)
  const drops = findDrops(
    existing.filter((c) => c.kind === 0).map((c) => c.ms),
    existing.filter((c) => c.kind !== 0).map((c) => c.ms),
  )
  const out = flowOutcome({
    existing,
    drops,
    previousDrops: drops,
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    musicEndMs: ctx.musicEndMs,
    flow,
    previousFlow: flow,
    slots: ctx.slots,
  })
  if (out.status === 'too-many') return existing.length
  const { insert, update, remove } = diffCues(existing, out.wanted)
  return insert.length + update.length + remove.length
}

const within = (a: number, b: number, tolerance = TOLERANCE_MS): boolean =>
  Math.abs(a - b) <= tolerance

// The length of the true bar around `ms`, from the gap between the true beats there.
function barMsAt(truth: Truth, ms: number): number {
  const trueBeats = truth.beats.map((b) => b.ms)
  if (trueBeats.length < 2) return 0
  const beatsPerBar = Math.max(1, ...truth.beats.map((b) => b.beat))
  const at = Math.min(nearestBeat(trueBeats, ms), trueBeats.length - 2)
  return (trueBeats[at + 1] - trueBeats[at]) * beatsPerBar
}

// On the true beats, so a countdown reads in the bars the DJ hears; a cue off the beats (in the
// silence before the first) keeps its offset from the nearest one.
function barsAway(trueBeats: number[], ms: number, bars: number, beatsPerBar: number) {
  const at = nearestBeat(trueBeats, ms)
  const to = at + bars * beatsPerBar
  return to < 0 || to >= trueBeats.length ? null : ms + trueBeats[to] - trueBeats[at]
}

function cueMetrics(
  found: Placed[],
  expected: Placed[],
  truth: Truth,
): Omit<CueMetrics['cues'], 'inSilence' | 'outside' | 'offDownbeat'> {
  const trueBeats = truth.beats.map((b) => b.ms)
  const beatsPerBar = Math.max(1, ...truth.beats.map((b) => b.beat))
  const sameKind = (a: Placed, b: Placed) => (a.kind === 0) === (b.kind === 0)
  const shiftedBy = (bars: number) => (want: number, got: number) =>
    [bars, -bars].some((b) => {
      const there = barsAway(trueBeats, want, b, beatsPerBar)
      return there !== null && within(there, got)
    })
  // Matched tier by tier, so a cue that is exact for one expected cue is never spent on
  // another as a cue 16 bars away.
  const tiers: [string, (want: number, got: number) => boolean][] = [
    ['exact', (want, got) => within(want, got)],
    // Less than a bar either way: a cue two beats early is as wrong as one two beats late, though
    // it falls in the bar before.
    ['otherBeat', (want, got) => Math.abs(want - got) < barMsAt(truth, want)],
    ...BARS_OFF.map((bars): [string, (want: number, got: number) => boolean] => [
      String(bars),
      shiftedBy(bars),
    ]),
  ]
  const free = new Set(found)
  const open = new Set(expected)
  const counts = new Map<string, number>()
  for (const [tier, matches] of tiers)
    for (const want of [...open]) {
      const got = [...free].find(
        (c) => sameKind(c, want) && matches(onTruthClock(want.ms), onTruthClock(c.ms)),
      )
      if (!got) continue
      free.delete(got)
      open.delete(want)
      counts.set(tier, (counts.get(tier) ?? 0) + 1)
    }
  return {
    expected: expected.length,
    exact: counts.get('exact') ?? 0,
    otherBeat: counts.get('otherBeat') ?? 0,
    barsOff: { 8: counts.get('8') ?? 0, 16: counts.get('16') ?? 0, 32: counts.get('32') ?? 0 },
    extra: free.size,
    missing: open.size,
  }
}

const HOT = 1
const CALL = 0

function handPlaced(recipeId: string, cues: HandCue[], truth: Truth): Placed[] {
  const downbeats = truth.beats.filter((b) => b.beat === 1)
  return cues.flatMap(({ bar, place }) => {
    const downbeat = downbeats[bar]
    if (!downbeat)
      throw new Error(
        `${recipeId}: hand-written cue at bar ${bar}, past the track's ${downbeats.length} bars`,
      )
    const ms = onAppClock(downbeat.ms)
    const kinds = place === 'both' ? [HOT, CALL] : [place === 'hot' ? HOT : CALL]
    return kinds.map((kind) => ({ ms, kind }))
  })
}

function dropMetrics(proposals: DropProposal[], truth: Truth): CueMetrics['drops'] {
  const heard = proposals.map((p) => ({ ...p, ms: onTruthClock(p.ms) }))
  const sure = heard.filter((p) => p.sure)
  // Counted over the true drops, so two proposals on one break count it once.
  const heardBy = (from: typeof heard, near: (ms: number, drop: number) => boolean) =>
    truth.drops.filter((drop) => from.some((p) => near(p.ms, drop))).length
  return {
    expected: truth.drops.length,
    found: heardBy(heard, (ms, drop) => Math.abs(ms - drop) < barMsAt(truth, drop)),
    right: heardBy(heard, within),
    sure: sure.length,
    sureRight: heardBy(sure, within),
  }
}

// A track's cues are perfect when every expected cue is exact, none is extra, none sits in
// silence, outside the track or off the 1, and every true drop was heard right. A track with no
// drop and nothing proposed is perfect. Missing cues need no check of their own, because a
// missing cue leaves fewer exact cues than expected.
export function perfectOf(drops: CueMetrics['drops'], cues: CueMetrics['cues']): boolean {
  return (
    cues.exact === cues.expected &&
    cues.extra === 0 &&
    cues.inSilence === 0 &&
    cues.outside === 0 &&
    cues.offDownbeat === 0 &&
    drops.right === drops.expected
  )
}

export function runCues(
  track: SynthTrack,
  recipe: Recipe,
  engine: AutoCueEngine,
  options: CueRunOptions,
): CueMetrics {
  const { truth } = track
  const words = trackWords(track)
  const soundFromMs = soundFromOf(words)
  const soundToMs = soundToOf(words)
  const readingOf = (grid: Beat[]): Reading => ({
    grid,
    phrases: phrasesOn(grid, truth, recipe),
    soundFromMs,
    soundToMs,
    musicEndMs: musicEndMs(words, grid),
  })
  const truthReading = readingOf(readGrid(truth, recipe, 'truth'))
  const reading = readingOf(readGrid(truth, recipe, options.grid))

  const input: DropInput = { grid: reading.grid, phrases: reading.phrases, words }
  // Taste null: a fresh install has learned nothing yet.
  const proposals = proposalsOnGrid(
    engine.dropProposals(input, null),
    withCutFirstBeat(reading.grid),
    reading.soundFromMs,
  )
  // cueAutoMark.ts acceptOne: "accept the sure ones" takes only those.
  const taken = proposals.filter((p) => p.sure || options.accept === 'all')

  const takenMs = taken.map((p) => p.ms)
  const found = marked(reading, takenMs, options.flowId)
  // The flow on the true drops, less any cue where nothing sounds: a deck started there plays
  // silence, so the right answer is no cue at all, and leaving it out must not read as missing.
  const sounds = (c: DraftCue) =>
    onTruthClock(c.ms) >= truth.soundFromMs && onTruthClock(c.ms) <= truth.soundUntilMs
  const hand = recipe.handCues?.[options.flowId]
  const expected = hand
    ? handPlaced(recipe.id, hand, truth)
    : marked(truthReading, truth.drops.map(onAppClock), options.flowId).filter(sounds)
  const drops = dropMetrics(proposals, truth)
  const counted = cueCounts(found, expected, truth)
  return {
    drops,
    cues: counted,
    perfect: perfectOf(drops, counted),
    ...(options.secondPass
      ? { secondPassChanges: secondPassChanges(reading, options.flowId, found) }
      : {}),
  }
}

// The cues placed against the ones expected, on the app's clock, as a run counts them.
export function cueCounts(found: Placed[], expected: Placed[], truth: Truth): CueMetrics['cues'] {
  const downbeats = truth.beats.filter((b) => b.beat === 1).map((b) => b.ms)
  const firstBeat = truth.beats[0]?.ms ?? 0
  const lastBeat = truth.beats[truth.beats.length - 1]?.ms ?? 0
  const heard = found.map((c) => onTruthClock(c.ms))
  const amongBeats = heard.filter(
    (ms) => ms >= firstBeat - TOLERANCE_MS && ms <= lastBeat + TOLERANCE_MS,
  )
  return {
    ...cueMetrics(found, expected, truth),
    inSilence: heard.filter((ms) => ms < truth.soundFromMs || ms > truth.soundUntilMs).length,
    offDownbeat: amongBeats.filter((ms) => !downbeats.some((d) => within(d, ms))).length,
    outside: found.filter((c) => c.ms < 0 || c.ms > truth.durationMs).length,
  }
}
