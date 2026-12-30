import { type OtherAudioPiece, shiftAt } from './analysisShift'
import {
  type CueFlow,
  type CueRule,
  type FlowPhrase,
  type FlowPlace,
  MY_FLOW,
  type RepeatWhen,
  ROOM_GAP,
  repeatWhenOf,
} from './cueFlows'

export const SAME_POSITION_MS = 50
export const START_MS = 3000
export const BAR_TOLERANCE = 0.25
export const BEATS_PER_BAR = 4
export const DISTANCES = [16, 32, 48] as const
export const MAX_HOT_CUES = 8
export const CHORUS_BY_MOOD: Record<number, number> = { 1: 5, 2: 9, 3: 9 }

export type CountdownKind = 16 | 32 | 48 | 'inicio'

export interface PlannedCue {
  ms: number
  kind: CountdownKind
}

export interface Phrase {
  beat: number
  kind: number
}

export interface StrongPart {
  start: number
  end: number
}

export function findDrops(memoryMs: number[], hotMs: number[]): number[] {
  return memoryMs
    .filter((m) => hotMs.every((h) => Math.abs(m - h) > SAME_POSITION_MS))
    .sort((a, b) => a - b)
}

export function classify(
  cueMs: number,
  drops: number[],
  bpm: number,
): { kind: CountdownKind | null; bars: number | null } {
  const following = drops.filter((d) => d > cueMs + SAME_POSITION_MS)
  const bars = following.length > 0 ? (following[0] - cueMs) / (240000 / bpm) : null
  const distance = DISTANCES.find((n) => bars && Math.abs(bars - n) < BAR_TOLERANCE) ?? null
  if (distance === null && cueMs < START_MS) return { kind: 'inicio', bars }
  return { kind: distance, bars }
}

export function nearestBeat(beatsMs: number[], ms: number): number {
  let lo = 0
  let hi = beatsMs.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (beatsMs[mid] < ms) lo = mid + 1
    else hi = mid
  }
  let best = lo > 0 && Math.abs(beatsMs[lo - 1] - ms) <= Math.abs(beatsMs[lo] - ms) ? lo - 1 : lo
  while (best > 0 && beatsMs[best - 1] === beatsMs[best]) best--
  return best
}

export function strongParts(mood: number, phrases: Phrase[], beatsMs: number[]): StrongPart[] {
  const starts = [...phrases.map((p) => p.beat), beatsMs.length]
  const out: StrongPart[] = []
  phrases.forEach((p, i) => {
    const end = starts[i + 1]
    if (p.kind === CHORUS_BY_MOOD[mood] && p.beat <= beatsMs.length)
      out.push({ start: beatsMs[p.beat - 1], end: beatsMs[Math.min(end, beatsMs.length) - 1] })
  })
  return out
}

export function planCues(
  dropsMs: number[],
  beatsMs: number[],
  strong: StrongPart[] = [],
): PlannedCue[] {
  return evaluateFlow(MY_FLOW, { beats: beatsMs, drops: dropsMs, strong, phrases: [] }).cues.map(
    (c) => ({ ms: c.ms, kind: c.rule === 0 ? (c.bars as 16 | 32 | 48) : 'inicio' }),
  )
}

export function fitsPlan(existingHotMs: number[], plan: { ms: number }[]): boolean {
  return existingHotMs.every(
    (ms) => ms < START_MS || plan.some((p) => Math.abs(ms - p.ms) <= SAME_POSITION_MS),
  )
}

export interface FlowTrack {
  beats: number[]
  drops: number[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
  byHand?: number[]
  soundFromMs?: number
  // Where the sound ends, when rekordbox's wave tells: no cue of a rule kept in the music goes
  // after it.
  soundToMs?: number
  // The points marked just now, whose hot cues give way first at the limit of letters.
  fresh?: number[]
}

export interface FlowCue {
  ms: number
  place: FlowPlace
  color: number | null
  rule: number
  repetition: number
  bars: number
}

export interface FlowPlan {
  cues: FlowCue[]
  trimmed: FlowCue[]
}

export type RejectReason = 'strong' | 'point' | 'start' | 'end' | 'limit' | 'section' | 'near'

export interface RejectedCue extends FlowCue {
  reason: RejectReason
}

const isPlannedHot = (c: FlowCue): boolean => c.place !== 'call'

export function ruleColor(rule: CueRule, repetition: number): number {
  return 'fixed' in rule.color
    ? rule.color.fixed
    : rule.color.each[Math.min(repetition, rule.color.each.length) - 1]
}

// A grid may start in the silence before the music, and a cue there starts the deck on nothing
// (Eternity: three empty beats; Carte Blanche + Real: two). A beat sounds when the sound has
// started by a quarter of a beat past it, since a kick's line can sit a few ms before its rise.
const reachOf = (beats: number[]): number => (beats[1] - beats[0]) / 4

export function firstBeatOf(track: { beats: number[]; soundFromMs?: number }): number {
  const { beats, soundFromMs } = track
  if (soundFromMs === undefined || beats.length < 2) return beats[0]
  const reach = reachOf(beats)
  return beats.find((ms) => ms + reach >= soundFromMs) ?? beats[0]
}

// The mirror of the first beat that sounds: a beat still sounds when the sound lasts until a
// quarter of a beat before it.
function lastBeatOf(track: { beats: number[]; soundToMs?: number }): number | null {
  const { beats, soundToMs } = track
  if (soundToMs === undefined || beats.length < 2) return null
  const reach = reachOf(beats)
  return beats.filter((ms) => ms - reach <= soundToMs).at(-1) ?? null
}

function originsOf(rule: CueRule, track: FlowTrack, drops: number[]): number[] {
  if (rule.from === 'drop')
    return rule.pastFirstBar ? drops.filter((d) => d >= (track.beats[BEATS_PER_BAR] ?? 0)) : drops
  if (rule.from === 'first-beat') return [firstBeatOf(track)]
  if (rule.from === 'last-beat') return [track.beats[track.beats.length - 1]]
  const phrases = [...track.phrases].sort((a, b) => a.ms - b.ms)
  const of = phrases.filter((p) => p.kind === rule.from).map((p) => p.ms)
  if (!rule.lastRun) return of
  const last = phrases
    .filter((p, i) => p.kind === rule.from && phrases[i - 1]?.kind !== p.kind)
    .at(-1)
  const lastDrop = drops.at(-1)
  return last && (lastDrop === undefined || last.ms > lastDrop + SAME_POSITION_MS) ? [last.ms] : []
}

function startsStrongRun(strong: StrongPart[], ms: number): boolean {
  return (
    strong.some((s) => Math.abs(s.start - ms) <= SAME_POSITION_MS) &&
    !strong.some((s) => s.start + SAME_POSITION_MS < ms && ms <= s.end + SAME_POSITION_MS)
  )
}

function crowded(strong: StrongPart[], ms: number): boolean {
  const inside = strong.some((s) => s.start - SAME_POSITION_MS <= ms && ms < s.end)
  return inside && !startsStrongRun(strong, ms)
}

function misfit(
  ms: number,
  rule: CueRule,
  previous: number | null,
  next: number | null,
  strong: StrongPart[],
): RejectReason | null {
  if (rule.direction === 'forward')
    return next === null || ms < next - SAME_POSITION_MS ? null : 'point'
  if (previous !== null && ms <= previous + SAME_POSITION_MS) return 'point'
  if (rule.when === 'previous') {
    const holdsPrevious = (s: StrongPart): boolean =>
      previous !== null && s.start - SAME_POSITION_MS <= previous && previous < s.end
    return strong.some((s) => holdsPrevious(s) && s.start - SAME_POSITION_MS <= ms && ms < s.end)
      ? 'strong'
      : null
  }
  return crowded(strong, ms) ? 'strong' : null
}

function unmet(
  when: RepeatWhen,
  ms: number,
  strong: StrongPart[],
  phrases: FlowPhrase[],
  earlier: FlowCue[],
  beats: number[],
): RejectReason | null {
  if (when.fits && crowded(strong, ms)) return 'strong'
  const at = nearestBeat(beats, ms)
  const within = (bars: number | null, side: 1 | -1): boolean =>
    bars !== null &&
    earlier.some((c) => {
      const d = (nearestBeat(beats, c.ms) - at) * side
      return d > 0 && d < bars * BEATS_PER_BAR
    })
  if (within(when.before, -1) || within(when.after, 1)) return 'near'
  if (when.sections.length === 0) return null
  const current = phrases
    .filter((p) => p.ms <= ms + SAME_POSITION_MS)
    .reduce<FlowPhrase | null>((last, p) => (last && last.ms > p.ms ? last : p), null)
  return current && when.sections.includes(current.kind) ? null : 'section'
}

function beatMsAt(beats: number[], at: number): number {
  if (at >= 0 && at < beats.length) return beats[at]
  const step = beats.length > 1 ? beats[1] - beats[0] : 500
  return at < 0 ? beats[0] + at * step : beats[beats.length - 1] + (at - beats.length + 1) * step
}

function allowed(
  rule: CueRule,
  ms: number,
  earlier: FlowCue[],
  drops: number[],
  beats: number[],
): boolean {
  if (rule.when === 'first')
    return (
      drops.length > 0 && ms < drops[0] - SAME_POSITION_MS && !earlier.some((c) => c.ms < drops[0])
    )
  if (rule.when === 'clear') {
    const at = nearestBeat(beats, ms)
    return earlier.every((c) => Math.abs(nearestBeat(beats, c.ms) - at) >= BEATS_PER_BAR)
  }
  if (rule.when === 'room') {
    const at = nearestBeat(beats, ms)
    const ahead = (rule.gap ?? ROOM_GAP) * BEATS_PER_BAR
    return earlier.every((c) => {
      const d = nearestBeat(beats, c.ms) - at
      return d < 0 || d >= ahead
    })
  }
  return true
}

// A point just marked takes the letters that are left, nearest the point first: its hot cues
// give way before any the track already had, which the DJ placed and may have played with.
function trimToLimit(cues: FlowCue[], limit: number, fresh: (c: FlowCue) => boolean): FlowPlan {
  let kept = cues
  const trimmed: FlowCue[] = []
  const candidates = cues
    .filter((c) => isPlannedHot(c) && c.repetition > 1)
    .sort((a, b) => Number(fresh(b)) - Number(fresh(a)) || b.bars - a.bars || a.ms - b.ms)
  for (const c of candidates) {
    if (kept.filter(isPlannedHot).length <= limit) break
    kept = kept.filter((k) => k !== c)
    trimmed.push(c)
  }
  return { cues: [...kept].sort((a, b) => a.ms - b.ms), trimmed }
}

function walkFlow(
  flow: CueFlow,
  track: FlowTrack,
  limit: number,
): FlowPlan & { rejected: RejectedCue[] } {
  const { beats } = track
  if (beats.length === 0) return { cues: [], trimmed: [], rejected: [] }
  const drops = [...track.drops].sort((a, b) => a - b)
  // The beats a grid draws in the silence before the music are off the track for a countdown:
  // a hot cue there starts the deck on nothing.
  const sounding = beats.indexOf(firstBeatOf(track))
  // The mirror for the end, for the rules that ask for it: a cue after the last beat that sounds
  // starts the deck on nothing too. Without the end of the sound, the grid's last beat stands
  // for it.
  const lastSounding = lastBeatOf(track)
  const ending = lastSounding === null ? beats.length - 1 : beats.indexOf(lastSounding)
  const placed: FlowCue[] = []
  const rejected: RejectedCue[] = []
  const freshCues = new Set<FlowCue>()
  flow.rules.forEach((rule, index) => {
    const own: FlowCue[] = []
    const cueOf = (ms: number, repetition: number): FlowCue => ({
      ms,
      place: rule.place,
      color: rule.place === 'call' ? null : ruleColor(rule, repetition),
      rule: index,
      repetition,
      bars: repetition * rule.bars,
    })
    const add = (ms: number, repetition: number, fresh: boolean): void => {
      if ([...placed, ...own].some((c) => Math.abs(c.ms - ms) <= SAME_POSITION_MS)) return
      const cue = cueOf(ms, repetition)
      own.push(cue)
      if (fresh) freshCues.add(cue)
    }
    const reject = (
      start: number,
      step: number,
      from: number,
      to: number,
      reason: RejectReason,
    ) => {
      for (let k = from; k <= to; k++)
        rejected.push({ ...cueOf(beatMsAt(beats, start + k * step), k), reason })
    }
    const origins = originsOf(rule, track, drops)
    origins.forEach((origin, i) => {
      const start = nearestBeat(beats, origin)
      const hand = rule.from === 'drop' && (track.byHand ?? []).some((p) => near(p, origin))
      const fresh = rule.from === 'drop' && (track.fresh ?? []).some((p) => near(p, origin))
      const fits = rule.when === 'fits' && !hand
      const checked = rule.when === 'fits' || rule.when === 'previous'
      const left = (ms: number, repetition: number): RejectReason | null =>
        unmet(
          repeatWhenOf(rule, repetition),
          ms,
          hand ? [] : track.strong,
          track.phrases,
          placed,
          beats,
        )
      if (rule.bars === 0) {
        const ms = beats[start]
        if (rule.inMusic && start > ending) {
          rejected.push({ ...cueOf(ms, 1), reason: 'end' })
          return
        }
        const reason = left(ms, 1)
        if (reason) rejected.push({ ...cueOf(ms, 1), reason })
        else if (allowed(rule, ms, placed, drops, beats)) add(ms, 1, fresh)
        return
      }
      const previous = i > 0 ? origins[i - 1] : null
      const next = i + 1 < origins.length ? origins[i + 1] : null
      const step = rule.bars * BEATS_PER_BAR * (rule.direction === 'back' ? -1 : 1)
      const times = rule.repeat === 'edge' ? beats.length : rule.repeat
      const last = rule.repeat === 'edge' ? null : rule.repeat
      for (let k = 1; k <= times; k++) {
        const at = start + k * step
        // Walking forward from an origin in the silence, the next repetitions reach the music.
        if (step > 0 && at < sounding) {
          rejected.push({ ...cueOf(beats[at], k), reason: 'start' })
          continue
        }
        if (rule.inMusic && step < 0 && at > ending && at < beats.length) {
          rejected.push({ ...cueOf(beats[at], k), reason: 'end' })
          continue
        }
        if (rule.inMusic && step > 0 && at > ending && at < beats.length) {
          if (last !== null) reject(start, step, k, last, 'end')
          break
        }
        if (at < sounding || at >= beats.length) {
          if (last !== null) reject(start, step, k, last, at < sounding ? 'start' : 'end')
          break
        }
        const ms = beats[at]
        const reason = checked ? misfit(ms, rule, previous, next, hand ? [] : track.strong) : null
        if (reason) {
          reject(start, step, k, last ?? k, reason)
          break
        }
        const unmetBy = left(ms, k)
        if (unmetBy) rejected.push({ ...cueOf(ms, k), reason: unmetBy })
        else if (allowed(rule, ms, placed, drops, beats)) add(ms, k, fresh)
        if (fits && rule.direction === 'back' && startsStrongRun(track.strong, ms)) {
          if (last !== null) reject(start, step, k + 1, last, 'strong')
          break
        }
      }
    })
    placed.push(...own)
  })
  const plan = trimToLimit(placed, limit, (c) => freshCues.has(c))
  const all = [...rejected, ...plan.trimmed.map((c) => ({ ...c, reason: 'limit' as const }))]
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS
  return {
    ...plan,
    rejected: all.filter(
      (c, i) =>
        !drops.some((d) => same(d, c.ms)) &&
        !plan.cues.some((p) => same(p.ms, c.ms)) &&
        all.findIndex((o) => same(o.ms, c.ms)) === i,
    ),
  }
}

export function evaluateFlow(
  flow: CueFlow,
  track: FlowTrack,
  limit: number = MAX_HOT_CUES,
): FlowPlan {
  const { cues, trimmed } = walkFlow(flow, track, limit)
  return { cues, trimmed }
}

export function rejectedCues(flow: CueFlow, track: FlowTrack): RejectedCue[] {
  return walkFlow(flow, track, MAX_HOT_CUES).rejected
}

export const HOT_KINDS = [1, 2, 3, 5, 6, 7, 8, 9]

// The hot cue letters a library has buttons for, and whether it wants a CALL beside each
// hot cue (rekordbox's CDJs show only CALLs as memory points; Traktor draws hot cues as
// markers already, so the twin would only stack a second mark on the first).
export interface CueSlots {
  kinds: number[]
  pairCalls: boolean
  calls?: number
}

export const ALL_SLOTS: CueSlots = { kinds: HOT_KINDS, pairCalls: true }

// The twin under each hot cue is a CALL like any other, so it counts towards the limit.
export const callsFull = (cues: { kind: number }[], slots: CueSlots = ALL_SLOTS): boolean =>
  slots.calls !== undefined && cues.filter((c) => c.kind === 0).length >= slots.calls

// Only the CALLs about to be added give way: the ones a track already has stay, even past the
// limit, as rekordbox itself keeps them.
export function withinCalls<T extends { kind: number }>(
  cues: T[],
  added: (c: T) => boolean,
  slots: CueSlots = ALL_SLOTS,
): T[] {
  const kept: T[] = cues.filter((c) => c.kind !== 0 || !added(c))
  return cues.filter((c) => {
    if (kept.includes(c)) return true
    if (callsFull(kept, slots)) return false
    kept.push(c)
    return true
  })
}

// The limit is on the hot cues Surco adds. The ones a track already has stay, even past it:
// the DJ set them in the program itself, and refusing them refused the grid saved with them.
export const hotCuesFit = (wanted: { kind: number }[], existing: { kind: number }[]): boolean =>
  wanted.filter((c) => c.kind !== 0).length <=
  Math.max(MAX_HOT_CUES, existing.filter((c) => c.kind !== 0).length)

export interface ExistingCue {
  id: string
  ms: number
  kind: number
  color: number | null
  loop?: boolean
}

export interface CueChangeSet {
  insert: { ms: number; kind: number; color: number | null }[]
  // outMs moves a loop's end, for a loop relocated onto today's audio.
  update: { id: string; kind: number; color: number | null; ms?: number; outMs?: number }[]
  remove: string[]
}

export interface DrawnHotCue {
  ms: number
  kind: number
  color: number | null
}

export interface WantedCue {
  id?: string
  ms: number
  kind: number
  color: number | null
}

export type InvalidWantedReason =
  | 'shape'
  | 'ms'
  | 'id'
  | 'duplicate-id'
  | 'kind'
  | 'duplicate-letter'
  | 'color'
  | 'loop'

const COLOR_TABLE_SIZE = 62

function wantedProblem(w: WantedCue, was: ExistingCue | undefined): InvalidWantedReason | null {
  if (typeof w !== 'object' || w === null) return 'shape'
  if (typeof w.ms !== 'number' || !Number.isFinite(w.ms)) return 'ms'
  // Engine DJ can hold a pad before the start of the file: left where it is, it must not keep
  // the DJ from saving the others.
  if (w.ms < 0 && was?.ms !== w.ms) return 'ms'
  if (w.id !== undefined && typeof w.id !== 'string') return 'id'
  if (!(w.kind === 0 || HOT_KINDS.includes(w.kind) || (was && was.kind === w.kind))) return 'kind'
  const kept = was !== undefined && was.color === w.color && (was.kind === 0) === (w.kind === 0)
  const color =
    w.kind === 0
      ? w.color === null
      : w.color === null ||
        (Number.isInteger(w.color) && w.color >= 1 && w.color <= COLOR_TABLE_SIZE)
  return color || kept ? null : 'color'
}

// Where a position of the analysis's timeline sounds in today's file, for a save relocated onto
// it: the cues, and each end of a loop, move with the piece of audio they mark.
export const relocatedMs = (ms: number, pieces: OtherAudioPiece[]): number =>
  Math.max(0, ms + shiftAt(ms, pieces))

export function validWantedSet(
  wanted: WantedCue[],
  existing: ExistingCue[],
  relocated?: OtherAudioPiece[],
): { ok: true } | { ok: false; reason: InvalidWantedReason } {
  if (!Array.isArray(wanted)) return { ok: false, reason: 'shape' }
  const live = new Map(existing.map((c) => [c.id, c]))
  const ids = new Set<string>()
  const letters = new Set<number>()
  for (const w of wanted) {
    const reason = wantedProblem(w, w?.id === undefined ? undefined : live.get(w.id))
    if (reason) return { ok: false, reason }
    if (w.id !== undefined) {
      if (ids.has(w.id)) return { ok: false, reason: 'duplicate-id' }
      ids.add(w.id)
    }
    if (w.kind !== 0) {
      if (letters.has(w.kind)) return { ok: false, reason: 'duplicate-letter' }
      letters.add(w.kind)
    }
  }
  // A loop moved alone would shift only its start, so it stays as it is, unless the save was
  // relocated and the loop moved with its piece: the write moves its end with its own.
  const untouched = (l: ExistingCue): boolean =>
    wanted.some(
      (w) =>
        w.id === l.id &&
        (w.ms === l.ms || (relocated !== undefined && w.ms === relocatedMs(l.ms, relocated))) &&
        w.kind === l.kind &&
        w.color === l.color,
    )
  if (!existing.filter((c) => c.loop).every(untouched)) return { ok: false, reason: 'loop' }
  return { ok: true }
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

export function isEmptyChange(changes: CueChangeSet): boolean {
  return changes.insert.length === 0 && changes.update.length === 0 && changes.remove.length === 0
}

export interface FlowInput {
  existing: ExistingCue[]
  drops: number[]
  previousDrops: number[]
  beats: number[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
  flow: CueFlow
  previousFlow?: CueFlow
  point?: number
  // The cues the DJ placed by hand: a hot cue among them stays though no plan fits it, and a
  // CALL among them is never deleted as a drop no longer marked.
  kept?: string[]
  slots?: CueSlots
  byHand?: number[]
  soundFromMs?: number
  soundToMs?: number
}

export type FlowOutcome =
  | { status: 'plan'; wanted: WantedCue[]; hot: DrawnHotCue[]; trimmed: number[] }
  | { status: 'manual'; wanted: WantedCue[] }
  | { status: 'too-many'; needed: number }

const keep = (c: ExistingCue): WantedCue => ({ id: c.id, ms: c.ms, kind: c.kind, color: c.color })

export function flowDrops(flow: CueFlow, track: FlowTrack): number[] {
  const all = [...new Set(track.drops)].sort((a, b) => a - b)
  if (!flow.rules.some((r) => r.place === 'call')) return all
  const regenerates = (kept: number[]): boolean => {
    const calls = evaluateFlow(flow, { ...track, drops: kept }).cues.filter(
      (c) => c.place === 'call',
    )
    return all.every((d) => kept.includes(d) || calls.some((c) => near(c.ms, d)))
  }
  let drops = all
  for (let i = 0; i < drops.length; i++) {
    const kept = drops.filter((_, j) => j !== i)
    if (!regenerates(kept)) continue
    drops = kept
    i = -1
  }
  return drops
}

export function flowOutcome(input: FlowInput): FlowOutcome {
  const { existing, beats, strong, phrases, flow, byHand, soundFromMs, soundToMs } = input
  const end = { soundToMs }
  const hot = existing.filter((c) => c.kind !== 0)
  const memory = existing.filter((c) => c.kind === 0)
  const slots = input.slots ?? ALL_SLOTS
  const letters = slots.kinds
  const markedDrops = flowDrops(flow, {
    beats,
    drops: input.drops,
    strong,
    phrases,
    byHand,
    soundFromMs,
    ...end,
  })
  const currentDrops = memory.filter((m) => !m.loop && hot.every((h) => !near(m.ms, h.ms)))
  // A CALL the DJ placed by hand is never a drop the plan takes away: unmarking one removes
  // the cue itself.
  const removed = new Set(
    currentDrops
      .filter((m) => !markedDrops.some((d) => near(d, m.ms)) && !input.kept?.includes(m.id))
      .map((m) => m.id),
  )
  const unmarked = (ms: number): boolean =>
    !flow.markPoint && input.point !== undefined && near(ms, input.point)
  // A drop is kept by its own CALL: a new one with no room for it is left out whole, as a
  // countdown placed without it would point at a break the track no longer remembers.
  const calls: { kind: number }[] = memory.filter((m) => !removed.has(m.id))
  const wantedDrops = markedDrops.filter((ms) => {
    if (memory.some((m) => near(m.ms, ms)) || unmarked(ms)) return true
    if (callsFull(calls, slots)) return false
    calls.push({ kind: 0 })
    return true
  })
  const added: WantedCue[] = wantedDrops
    .filter((ms) => !memory.some((m) => near(m.ms, ms)) && !unmarked(ms))
    .map((ms) => ({ ms, kind: 0, color: null }))
  const fresh = wantedDrops.filter((d) => !input.previousDrops.some((p) => near(p, d)))
  const plan = evaluateFlow(
    flow,
    { beats, drops: wantedDrops, strong, phrases, byHand, soundFromMs, fresh, ...end },
    letters.length,
  )
  const previousFlow = input.previousFlow ?? flow
  // The plan the cues on the track were drawn from: with the start on the first beat that
  // sounds, where Surco puts it, and on the first beat of the grid, where it used to.
  const oldPlans = [soundFromMs, undefined].map((from) =>
    evaluateFlow(
      previousFlow,
      {
        beats,
        drops: flowDrops(previousFlow, {
          beats,
          drops: input.previousDrops,
          strong,
          phrases,
          byHand,
          soundFromMs: from,
          ...end,
        }),
        strong,
        phrases,
        byHand,
        soundFromMs: from,
        ...end,
      },
      letters.length,
    ),
  )
  const hotOf = (p: FlowPlan) => p.cues.filter((c) => c.place !== 'call')
  const start = flow.rules.find((r) => r.from === 'first-beat' && r.place !== 'call')
  const firstBeat = firstBeatOf({ beats, soundFromMs })
  // A start rule that keeps the cue it finds takes the DJ's own start as the start cue, colour
  // and letter as they are: one from the first beat that sounds to a bar after it. A cue in the
  // silence before the music is not a start, and the one Surco left on the grid's first beat
  // still moves to the first beat that sounds as the start cue.
  const firstIndex = beats.indexOf(firstBeat)
  const barOn = beatMsAt(beats, firstIndex + BEATS_PER_BAR)
  const inStartBar = (h: ExistingCue): boolean =>
    !h.loop && h.ms >= firstBeat - SAME_POSITION_MS && h.ms <= barOn + SAME_POSITION_MS
  // Such a start is the plan's own start cue, wherever the music starts: past the first seconds
  // it fit no plan, and the whole track was left to the DJ with no flow laid around it.
  const fits = hot.every(
    (h) =>
      input.kept?.includes(h.id) ||
      fitsPlan([h.ms], hotOf(plan)) ||
      oldPlans.some((old) => fitsPlan([h.ms], hotOf(old))) ||
      (start?.keepsCue === true && inStartBar(h)),
  )
  // A drop the flow's own CALL lands on was left out of the marked drops as that CALL, so it is
  // no drop the DJ took away: leaving every cue as it was keeps it, as the plan does.
  const flowCall = (m: ExistingCue): boolean =>
    plan.cues.some((c) => c.place === 'call' && near(c.ms, m.ms))
  const manual = (): FlowOutcome => ({
    status: 'manual',
    wanted: withinCalls(
      [
        ...memory.filter((m) => !removed.has(m.id) || flowCall(m)).map(keep),
        ...added,
        ...hot.map(keep),
      ],
      (c) => c.id === undefined,
      slots,
    ),
  })
  if (!fits) return manual()

  // The start cue Surco left on the first beat of the grid before it looked for the first one
  // that sounds. It is that same cue the plan now wants further in, so it is moved there: kept
  // where it was, the track would get a second start cue beside one that loads on silence.
  const inSilence =
    beats.length > 0 &&
    firstBeat !== beats[0] &&
    hotOf(plan).some((p) => near(p.ms, firstBeat)) &&
    !hot.some((h) => near(h.ms, firstBeat))
      ? hot.find(
          (h) =>
            near(h.ms, beats[0]) &&
            !h.loop &&
            !input.kept?.includes(h.id) &&
            !(byHand ?? []).some((p) => near(p, h.ms)),
        )
      : undefined
  // The memory cue that went with that start. Left alone on the grid's first beat it would
  // read as a drop marked in the silence, so it goes with the start or goes away.
  const inSilencePair = inSilence
    ? memory.find(
        (m) =>
          near(m.ms, inSilence.ms) &&
          !m.loop &&
          !removed.has(m.id) &&
          !wantedDrops.some((d) => near(d, m.ms)),
      )
    : undefined
  const planStart = start?.keepsCue
    ? hotOf(plan).find((c) => c.rule === flow.rules.indexOf(start))
    : undefined
  const others = hotOf(plan).filter((c) => c !== planStart)
  const ownStarts = start?.keepsCue
    ? hot.filter((h) => inStartBar(h) && others.every((p) => !near(h.ms, p.ms)))
    : []
  // Such a rule never restyles a cue either: the other hot cues of the first seconds, which an
  // older start rule took as starts and recoloured, stay as the DJ left them. With the DJ's own
  // start there, the one on the grid's first beat in the silence stays too, with its CALL.
  const asLeft = start?.keepsCue
    ? hot.filter(
        (h) =>
          !h.loop &&
          (h !== inSilence || ownStarts.length > 0) &&
          !ownStarts.includes(h) &&
          h.ms < START_MS &&
          hotOf(plan).every((p) => !near(h.ms, p.ms)),
      )
    : []
  // Such a rule cannot tell its own old start on the grid's first beat from a cue the DJ put
  // there, so that cue moves to the first beat that sounds with its own colour and letter.
  const movedAsIs =
    planStart && ownStarts.length === 0 && inSilence
      ? { ...inSilence, ms: planStart.ms }
      : undefined
  const fromPlan = ownStarts.length > 0 || movedAsIs ? others : hotOf(plan)
  const planned: { ms: number; color: number | null; paired: boolean; kind?: number }[] = [
    ...fromPlan.map((c) => ({ ms: c.ms, color: c.color, paired: c.place === 'both' })),
    ...(movedAsIs
      ? [{ ms: movedAsIs.ms, color: movedAsIs.color, paired: false, kind: movedAsIs.kind }]
      : []),
    ...[...ownStarts, ...asLeft].map((h) => ({
      ms: h.ms,
      color: h.color,
      paired: false,
      kind: h.kind,
    })),
    ...hot
      .filter(
        (h) =>
          !start?.keepsCue &&
          h !== inSilence &&
          h.ms < START_MS &&
          hotOf(plan).every((p) => !near(h.ms, p.ms)),
      )
      .map((h) => ({
        ms: h.ms,
        color: start ? ruleColor(start, 1) : h.color,
        paired: start?.place === 'both',
      })),
  ].sort((a, b) => a.ms - b.ms)
  const free = letters.filter(
    (k) => ![...ownStarts, ...asLeft, ...(movedAsIs ? [movedAsIs] : [])].some((h) => h.kind === k),
  )
  // More hot cues than letters is only too many when Surco would add one: the DJ's own past H
  // stay as they are, with the letters he gave them, as rekordbox itself keeps them.
  if (planned.filter((w) => w.kind === undefined).length > free.length)
    return planned.every((p) => hot.some((h) => near(h.ms, p.ms)))
      ? manual()
      : { status: 'too-many', needed: planned.length }
  const nextFree = free[Symbol.iterator]()

  const used = new Set<string>()
  const carried = new Set<string>()
  const placed: WantedCue[] = []
  const drawn: DrawnHotCue[] = planned.map((w) => {
    const moved =
      inSilence && !used.has(inSilence.id) && near(w.ms, firstBeat) ? inSilence : undefined
    const there = hot.find((h) => !used.has(h.id) && near(h.ms, w.ms))
    // A letter past the program's buttons is one the DJ gave in the program itself: it stays,
    // and the plan letters the rest from A. A start kept as the DJ left it keeps its own.
    const kind =
      w.kind ??
      (there && !letters.includes(there.kind) ? there.kind : (nextFree.next().value as number))
    const taken = there ?? moved
    if (taken) used.add(taken.id)
    const pair = moved && !there ? inSilencePair : undefined
    if (pair) removed.add(pair.id)
    placed.push(
      there
        ? { id: there.id, ms: there.ms, kind, color: w.color }
        : { id: moved?.id, ms: w.ms, kind, color: w.color },
    )
    // Moved as it is, the cue takes its CALL along, since it may be the DJ's pair.
    if (pair && movedAsIs) {
      carried.add(pair.id)
      placed.push({ id: pair.id, ms: w.ms, kind: 0, color: pair.color })
    }
    if (
      w.paired &&
      slots.pairCalls &&
      // Engine DJ can hold a hot cue before the start of the file. It stays, but a new CALL there
      // is one no program takes, and the whole save would be refused over it.
      w.ms >= 0 &&
      !memory.some((m) => near(m.ms, w.ms)) &&
      ![...added, ...placed].some((c) => c.id === undefined && c.kind === 0 && near(c.ms, w.ms))
    ) {
      if (pair) carried.add(pair.id)
      placed.push({ id: pair?.id, ms: w.ms, kind: 0, color: pair?.color ?? null })
    }
    return { ms: there ? there.ms : w.ms, kind, color: w.color }
  })
  for (const h of hot) {
    if (used.has(h.id)) continue
    removed.add(h.id)
    const pairedMemory = memory.find(
      (m) => near(m.ms, h.ms) && !removed.has(m.id) && !wantedDrops.some((d) => near(d, m.ms)),
    )
    if (pairedMemory) removed.add(pairedMemory.id)
  }
  for (const c of plan.cues) {
    if (c.place !== 'call') continue
    const there = memory.find((m) => !carried.has(m.id) && near(m.ms, c.ms))
    if (there) removed.delete(there.id)
    else if (![...added, ...placed].some((w) => w.kind === 0 && near(w.ms, c.ms)))
      placed.push({ ms: c.ms, kind: 0, color: null })
  }
  return {
    status: 'plan',
    wanted: withinCalls(
      [...memory.filter((m) => !removed.has(m.id)).map(keep), ...added, ...placed],
      (c) => c.id === undefined,
      slots,
    ),
    hot: drawn,
    trimmed: plan.trimmed.map((c) => c.ms),
  }
}

export function diffCues(existing: ExistingCue[], wanted: WantedCue[]): CueChangeSet {
  const byId = new Map(existing.map((c) => [c.id, c]))
  const kept = new Set<string>()
  const changes: CueChangeSet = { insert: [], update: [], remove: [] }
  for (const w of wanted) {
    const was = w.id === undefined ? undefined : byId.get(w.id)
    if (!was) {
      changes.insert.push({ ms: w.ms, kind: w.kind, color: w.color })
      continue
    }
    kept.add(was.id)
    if (was.ms !== w.ms) changes.update.push({ id: was.id, kind: w.kind, color: w.color, ms: w.ms })
    else if (was.kind !== w.kind || was.color !== w.color)
      changes.update.push({ id: was.id, kind: w.kind, color: w.color })
  }
  changes.remove = existing.filter((c) => !kept.has(c.id)).map((c) => c.id)
  return changes
}
