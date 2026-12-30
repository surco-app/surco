import { type OtherAudioPiece, relocatedGrid, shiftAt } from './analysisShift'
import { CUT_KICK_MS, withCutFirstBeat } from './cueBeats'
import { type CueFlow, type FlowPhrase, MIX_IN } from './cueFlows'
import { CUE_GRID_TOLERANCE, nearestBeatMs } from './cueGrid'
import {
  ALL_SLOTS,
  type CueSlots,
  callsFull,
  type ExistingCue,
  evaluateFlow,
  findDrops,
  flowDrops,
  flowOutcome,
  HOT_KINDS,
  nearestBeat,
  type RejectedCue,
  rejectedCues,
  relocatedMs,
  SAME_POSITION_MS,
  START_MS,
  type StrongPart,
  type WantedCue,
  withinCalls,
} from './cueRules'
import {
  carryOntoGrid,
  type EditableGrid,
  gridBeats,
  linesCarriedOver,
  readsOnOwnLines,
  sameGrid,
  zoneAt,
} from './gridEdit'
import { HOT_CUE_DEFAULT_INDEX } from './rekordboxCueColors'
import type { SaveCuesRequest, TrackCues } from './types'

export interface DraftCue extends WantedCue {
  key: string
}

export type DraftNotice = 'too-many' | null

export interface DraftSnapshot {
  cues: DraftCue[]
  flowId: string
  generatedBy: string
  trimmed: number[]
  edited: string[]
  placed: string[]
  origin: Record<string, string>
  grid: EditableGrid | null
  relocated?: OtherAudioPiece[]
}

export interface CueDraft {
  cues: DraftCue[]
  flowId: string
  generatedBy: string
  past: DraftSnapshot[]
  future: DraftSnapshot[]
  selected: string | null
  notice: DraftNotice
  trimmed: number[]
  edited: string[]
  placed: string[]
  origin: Record<string, string>
  locked: string[]
  marked: string[]
  nextKey: number
  grid: EditableGrid | null
  baseGrid: EditableGrid | null
  startGrid: EditableGrid | null
  baseGridFingerprint: string
  gridGesture?: number
  // Set while the cues and grid sit on today's audio, moved from an analysis of another one.
  relocated?: OtherAudioPiece[]
}

export interface DraftContext {
  beats: number[]
  snapTo: number[]
  strong: StrongPart[]
  phrases: FlowPhrase[]
  soundFromMs?: number
  soundToMs?: number
  flows: CueFlow[]
  lettersByTime?: boolean
  slots?: CueSlots
}

const kindsOf = (ctx: DraftContext): number[] => (ctx.slots ?? ALL_SLOTS).kinds

export type DraftAction =
  | { type: 'mark-drop'; ms: number; byHand?: boolean }
  | { type: 'select'; key: string | null }
  | { type: 'move'; key: string; ms: number }
  | { type: 'remove'; key: string }
  | { type: 'move-point'; key: string; ms: number }
  | { type: 'remove-point'; key: string }
  | { type: 'recolour'; key: string; color: number }
  | { type: 'reletter'; key: string; kind: number }
  | { type: 'add-hot'; ms: number; kind?: number }
  | { type: 'add-call'; ms: number }
  | { type: 'use-flow'; flowId: string }
  | { type: 'clear' }
  | { type: 'batch'; actions: DraftAction[]; whole?: boolean; joinLast?: true }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'cancel-grid-gesture'; depth: number }
  | { type: 'set-grid'; grid: EditableGrid; gesture?: number }
  | { type: 'snap-to-beat'; keys: string[] }
  | { type: 'fit-grid'; grid: EditableGrid; beats: number[] }
  | { type: 'relocate'; pieces: OtherAudioPiece[]; grid: EditableGrid }

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS
const isHot = (c: { kind: number }): boolean => c.kind !== 0

export function startDraft(
  cues: WantedCue[],
  flowId: string,
  locked: string[] = [],
  grid: EditableGrid | null = null,
  gridFingerprint = '',
  programGrid: EditableGrid | null = grid,
): CueDraft {
  return {
    cues: cues.map((c, i) => ({ ...c, key: c.id ?? `n${i}` })),
    flowId,
    generatedBy: flowId,
    past: [],
    future: [],
    selected: null,
    notice: null,
    trimmed: [],
    edited: [],
    placed: [],
    origin: {},
    locked,
    marked: [],
    nextKey: cues.length,
    grid,
    baseGrid: programGrid,
    startGrid: grid,
    baseGridFingerprint: gridFingerprint,
  }
}

export function draftGridChanged(state: CueDraft): boolean {
  return state.grid !== null && !sameGrid(state.grid, state.baseGrid)
}

// The cut first kick joins the beats cues are placed on, not only the ones drawn: a line the
// DJ sees but cannot put a cue on sent the A to the second line every time.
export const beatsOfDraft = (draft: CueDraft, read: TrackCues) =>
  withCutFirstBeat(
    draft.grid && draftGridChanged(draft) ? gridBeats(draft.grid, read.durationMs) : read.grid,
  )

export function draftGridEdited(state: CueDraft): boolean {
  return !sameGrid(state.grid, state.startGrid)
}

export function gridRequestOf(
  state: CueDraft,
): Pick<SaveCuesRequest, 'grid' | 'gridFingerprint' | 'relocated' | 'ownLines'> {
  const relocated = state.relocated ? { relocated: state.relocated } : {}
  // A relocated save carries its grid even where it reads as the base one: main reindexes
  // rekordbox's phrases onto the grid it writes and refuses a relocated save with none.
  if (!state.grid || (!state.relocated && !draftGridChanged(state))) return relocated
  return {
    grid: state.grid,
    gridFingerprint: state.baseGridFingerprint,
    ...relocated,
    ...(readsOnOwnLines(state.grid) ? { ownLines: true as const } : {}),
  }
}

export function draftDrops(cues: DraftCue[], locked: string[] = []): number[] {
  return findDrops(
    cues.filter((c) => !isHot(c) && !locked.includes(c.key)).map((c) => c.ms),
    cues.filter(isHot).map((c) => c.ms),
  )
}

function handPoints(state: CueDraft): number[] {
  return state.cues.filter((c) => !isHot(c) && state.marked.includes(c.key)).map((c) => c.ms)
}

export function draftPoints(
  state: CueDraft,
  ctx: DraftContext,
  flowId: string = state.generatedBy,
): number[] {
  return flowDrops(flowById(ctx, flowId), {
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    drops: draftDrops(state.cues, state.locked),
    byHand: handPoints(state),
  })
}

// A flow that marks its point keeps the drop as a CALL, so marking one needs room for it.
export const dropFits = (state: CueDraft, ctx: DraftContext): boolean =>
  !flowById(ctx, state.flowId).markPoint || !callsFull(state.cues, ctx.slots)

export function freeLetters(
  cues: WantedCue[],
  current?: number,
  kinds: number[] = HOT_KINDS,
): number[] {
  return kinds.filter((k) => k === current || !cues.some((c) => c.kind === k))
}

export function wantedOfDraft(cues: DraftCue[]): WantedCue[] {
  return cues.map(({ key: _key, ...c }) => c)
}

const needsGrid = (action: DraftAction): boolean =>
  action.type === 'mark-drop' ||
  action.type === 'add-hot' ||
  action.type === 'add-call' ||
  action.type === 'move' ||
  action.type === 'move-point'

const flowById = (ctx: DraftContext, id: string): CueFlow =>
  ctx.flows.find((f) => f.id === id) ?? MIX_IN

const snap = (ctx: DraftContext, ms: number): number => ctx.snapTo[nearestBeat(ctx.snapTo, ms)]

function snapshot(state: CueDraft): DraftSnapshot {
  return {
    cues: state.cues,
    flowId: state.flowId,
    generatedBy: state.generatedBy,
    trimmed: state.trimmed,
    edited: state.edited,
    placed: state.placed,
    origin: state.origin,
    grid: state.grid,
    relocated: state.relocated,
  }
}

function restore(state: CueDraft, at: DraftSnapshot): CueDraft {
  return {
    ...state,
    cues: at.cues,
    flowId: at.flowId,
    generatedBy: at.generatedBy,
    trimmed: at.trimmed,
    edited: at.edited,
    placed: at.placed,
    origin: at.origin,
    grid: at.grid,
    relocated: at.relocated,
    selected: null,
    notice: null,
  }
}

function commit(state: CueDraft, cues: DraftCue[], over: Partial<CueDraft> = {}): CueDraft {
  return {
    ...state,
    notice: null,
    trimmed: [],
    ...over,
    cues,
    past: [...state.past, snapshot(state)],
    future: [],
  }
}

function withoutPoint(state: CueDraft, ctx: DraftContext, key: string): DraftCue[] | null {
  const target = state.cues.find((c) => c.key === key)
  const flowId = target && state.origin[target.key]
  if (!target || isHot(target) || !flowId || ctx.beats.length === 0) return null
  const track = {
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    byHand: handPoints(state),
  }
  const flow = flowById(ctx, flowId)
  const points = flowDrops(flow, { ...track, drops: draftDrops(state.cues, state.locked) })
  if (!points.some((p) => near(p, target.ms))) return null
  const others = points.filter((p) => !near(p, target.ms))
  const plan = (drops: number[]) =>
    evaluateFlow(flow, { ...track, drops: flowDrops(flow, { ...track, drops }) }).cues
  const kept = plan(others)
  const hot: number[] = []
  const calls: number[] = []
  for (const c of [...plan(points), ...plan([target.ms])]) {
    if (kept.some((k) => k.place === c.place && near(k.ms, c.ms))) continue
    if (c.place !== 'call') hot.push(c.ms)
    if (c.place !== 'hot') calls.push(c.ms)
  }
  const byHand = new Set([...state.edited, ...state.placed, ...state.locked])
  const ours = (c: DraftCue): boolean => state.origin[c.key] === flowId && !byHand.has(c.key)
  const gone = new Set<string>([target.key])
  for (const c of state.cues)
    if (isHot(c) && ours(c) && hot.some((ms) => near(ms, c.ms))) gone.add(c.key)
  const held = (ms: number): boolean =>
    others.some((p) => near(p, ms)) ||
    state.cues.some((h) => isHot(h) && !gone.has(h.key) && near(h.ms, ms))
  for (const c of state.cues)
    if (!isHot(c) && ours(c) && calls.some((ms) => near(ms, c.ms)) && !held(c.ms)) gone.add(c.key)
  return state.cues.filter((c) => !gone.has(c.key))
}

function regenerate(
  state: CueDraft,
  ctx: DraftContext,
  drops: number[],
  flow: CueFlow,
  point: number,
  byHand: number[],
): CueDraft {
  // flowOutcome keeps any hot cue in the first seconds as the DJ's own start cue. One the
  // flow drew itself while fewer points were marked must instead face the new plan, or
  // marking the last break first leaves a start cue the full plan has no room for.
  // Its CALL twin goes out with it: left in view alone it reads as a drop no longer marked, and
  // the start cue the new plan draws again would come back without it.
  const mine = new Set([...state.edited, ...state.placed, ...state.locked])
  const drawn = (c: DraftCue): boolean => !!state.origin[c.key] && !mine.has(c.key)
  const staleHot = state.cues.filter((c) => isHot(c) && c.ms < START_MS && drawn(c))
  const stale = (c: DraftCue): boolean =>
    staleHot.includes(c) || (!isHot(c) && drawn(c) && staleHot.some((h) => near(h.ms, c.ms)))
  const existing: ExistingCue[] = state.cues
    .filter((c) => !stale(c))
    .map((c) => ({
      id: c.key,
      ms: c.ms,
      kind: c.kind,
      color: c.color,
      loop: state.locked.includes(c.key),
    }))
  const out = flowOutcome({
    existing,
    drops,
    previousDrops: draftDrops(state.cues, state.locked),
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    flow,
    kept: state.placed,
    slots: ctx.slots,
    byHand,
  })
  if (out.status === 'too-many') return { ...state, notice: 'too-many' }
  if (out.status === 'manual') return fillMissing(state, ctx, drops, flow, point, byHand)
  const gone = deletedFlowCues(state, ctx, flow)
  const wanted = out.wanted.filter(
    (w) =>
      w.id !== undefined ||
      drops.some((d) => near(d, w.ms)) ||
      !gone.some((g) => g.hot === isHot(w) && near(g.ms, w.ms)),
  )
  const byKey = new Map(state.cues.map((c) => [c.key, c]))
  let nextKey = state.nextKey
  const origin = { ...state.origin }
  const relettered =
    wanted.length === out.wanted.length ? wanted : inPlanOrder(wanted, kindsOf(ctx))
  const generated = relettered.map((w): DraftCue => {
    const was = w.id === undefined ? undefined : byKey.get(w.id)
    if (was) {
      if (origin[was.key]) origin[was.key] = flow.id
      return { ...was, ms: w.ms, kind: w.kind, color: w.color }
    }
    nextKey += 1
    origin[`n${nextKey}`] = flow.id
    return { key: `n${nextKey}`, ms: w.ms, kind: w.kind, color: w.color }
  })
  const cues = keepEdited(state, generated, kindsOf(ctx))
  if (cues === null) return { ...state, notice: 'too-many' }
  return commit(state, cues, {
    flowId: flow.id,
    generatedBy: flow.id,
    nextKey,
    origin,
    selected: null,
    notice: null,
    trimmed: out.trimmed,
  })
}

function deletedFlowCues(
  state: CueDraft,
  ctx: DraftContext,
  flow: CueFlow,
): { ms: number; hot: boolean }[] {
  const track = {
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    byHand: handPoints(state),
  }
  const drops = flowDrops(flow, { ...track, drops: draftDrops(state.cues, state.locked) })
  if (drops.length === 0) return []
  const pairCalls = (ctx.slots ?? ALL_SLOTS).pairCalls
  const there = (ms: number, hot: boolean): boolean =>
    state.cues.some((c) => isHot(c) === hot && near(c.ms, ms))
  return evaluateFlow(flow, { ...track, drops }, kindsOf(ctx).length).cues.flatMap((c) => [
    ...(c.place !== 'call' && !there(c.ms, true) ? [{ ms: c.ms, hot: true }] : []),
    ...((c.place === 'call' || (c.place === 'both' && pairCalls)) && !there(c.ms, false)
      ? [{ ms: c.ms, hot: false }]
      : []),
  ])
}

function inPlanOrder(wanted: WantedCue[], kinds: number[]): WantedCue[] {
  const order = wanted.filter(isHot).sort((a, b) => a.ms - b.ms)
  return wanted.map((w) => (isHot(w) ? { ...w, kind: kinds[order.indexOf(w)] } : w))
}

function fillMissing(
  state: CueDraft,
  ctx: DraftContext,
  drops: number[],
  flow: CueFlow,
  point: number,
  byHand: number[],
): CueDraft {
  const wantedOf = (points: number[]): WantedCue[] => {
    const out = flowOutcome({
      existing: [],
      drops: points,
      previousDrops: [],
      beats: ctx.beats,
      strong: ctx.strong,
      phrases: ctx.phrases,
      soundFromMs: ctx.soundFromMs,
      soundToMs: ctx.soundToMs,
      flow,
      slots: ctx.slots,
      byHand,
    })
    return out.status === 'too-many' ? [] : out.wanted
  }
  const same = (a: WantedCue, b: WantedCue): boolean => isHot(a) === isHot(b) && near(a.ms, b.ms)
  const before = wantedOf(drops.filter((d) => !near(d, point)))
  const planned = wantedOf(drops).filter((c) => !before.some((b) => same(b, c)))
  const skipped = planned.filter((c) => isHot(c) && state.cues.some((o) => same(o, c)))
  const fresh = planned.filter(
    (c) =>
      !state.cues.some((o) => same(o, c)) && (isHot(c) || !skipped.some((h) => near(h.ms, c.ms))),
  )
  const away = (ms: number): number => Math.abs(point - ms)
  const free = freeLetters(state.cues, undefined, kindsOf(ctx))
  const hot = fresh.filter(isHot).sort((a, b) => away(a.ms) - away(b.ms))
  const left = hot.slice(free.length)
  const placed = fresh.filter(
    (c) =>
      !left.includes(c) && (isHot(c) || near(point, c.ms) || !left.some((h) => near(h.ms, c.ms))),
  )
  const letter = new Map(
    hot
      .slice(0, free.length)
      .sort((a, b) => a.ms - b.ms)
      .map((c, i) => [c, free[i]]),
  )
  if (placed.length === 0)
    return left.length > 0 ? { ...state, trimmed: left.map((c) => c.ms) } : state
  let nextKey = state.nextKey
  const added = placed.map((c): DraftCue => {
    nextKey += 1
    return { key: `n${nextKey}`, ms: c.ms, kind: letter.get(c) ?? 0, color: c.color }
  })
  return commit(state, [...state.cues, ...added], {
    flowId: flow.id,
    generatedBy: flow.id,
    nextKey,
    origin: { ...state.origin, ...Object.fromEntries(added.map((c) => [c.key, flow.id])) },
    selected: null,
    trimmed: left.map((c) => c.ms).sort((a, b) => a - b),
  })
}

function keepEdited(state: CueDraft, generated: DraftCue[], kinds: number[]): DraftCue[] | null {
  const mine = (key: string): boolean => state.edited.includes(key) || state.locked.includes(key)
  const edited = state.cues.filter((c) => mine(c.key))
  if (edited.length === 0) return generated
  const kept = generated.map((c) => edited.find((e) => e.key === c.key) ?? c)
  for (const e of edited) {
    if (kept.some((c) => c.key === e.key)) continue
    const pair = pairOf(state.cues, e)
    kept.push(e)
    if (pair && !kept.some((c) => c.key === pair.key)) kept.push(pair)
  }
  const held = new Set(edited.filter(isHot).map((e) => e.kind))
  const free = kinds.filter((k) => !held.has(k))
  const others = kept.filter((c) => isHot(c) && !mine(c.key)).sort((a, b) => a.ms - b.ms)
  if (others.length > free.length) return null
  const letter = new Map(others.map((c, i) => [c.key, free[i]]))
  return kept.map((c) => (letter.has(c.key) ? { ...c, kind: letter.get(c.key) as number } : c))
}

function pairOf(cues: DraftCue[], target: DraftCue): DraftCue | undefined {
  return isHot(target) ? cues.find((c) => !isHot(c) && near(c.ms, target.ms)) : undefined
}

function placeOnce(
  state: CueDraft,
  ctx: DraftContext,
  ms: number,
  flow: CueFlow,
  byHand: boolean,
  hand: number[],
): CueDraft {
  const out = flowOutcome({
    existing: [],
    drops: [ms],
    previousDrops: [],
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    flow,
    point: ms,
    slots: ctx.slots,
    byHand: hand,
  })
  if (out.status === 'too-many') return { ...state, notice: 'too-many' }
  const taken = (c: WantedCue): boolean =>
    state.cues.some((o) => isHot(o) === isHot(c) && near(o.ms, c.ms))
  const skipped = out.wanted.filter((c) => isHot(c) && taken(c))
  const fresh = out.wanted.filter(
    (c) => !taken(c) && (isHot(c) || !skipped.some((h) => near(h.ms, c.ms))),
  )
  if (fresh.length === 0) return state
  const free = freeLetters(state.cues, undefined, kindsOf(ctx))
  const hot = fresh.filter(isHot).sort((a, b) => a.ms - b.ms)
  if (hot.length > free.length) return { ...state, notice: 'too-many' }
  const letter = new Map(hot.map((c, i) => [c, free[i]]))
  let nextKey = state.nextKey
  const added = fresh.map((c): DraftCue => {
    nextKey += 1
    return { key: `n${nextKey}`, ms: c.ms, kind: letter.get(c) ?? 0, color: c.color }
  })
  const own = byHand ? added.filter(isHot).map((c) => c.key) : []
  const origin = byHand
    ? state.origin
    : { ...state.origin, ...Object.fromEntries(added.map((c) => [c.key, flow.id])) }
  return commit(state, [...state.cues, ...added], {
    nextKey,
    origin,
    selected: null,
    trimmed: out.status === 'plan' ? out.trimmed : [],
    edited: [...state.edited, ...own],
    placed: [...state.placed, ...own],
  })
}

const RELETTERED: DraftAction['type'][] = [
  'mark-drop',
  'add-hot',
  'move',
  'remove',
  'move-point',
  'remove-point',
  'clear',
]

function inTrackOrder(cues: DraftCue[], locked: string[], kinds: number[]): DraftCue[] {
  const fixed = cues.filter((c) => isHot(c) && locked.includes(c.key))
  const free = kinds.filter((k) => !fixed.some((c) => c.kind === k))
  const order = cues
    .filter((c) => isHot(c) && !locked.includes(c.key))
    .sort((a, b) => a.ms - b.ms)
    .map((c) => c.key)
  return cues.map((c) => {
    const at = order.indexOf(c.key)
    return at === -1 || free[at] === c.kind ? c : { ...c, kind: free[at] }
  })
}

// A position on a beat of the old grid goes to the same beat of the new one. Off it, a fit puts
// it on the nearest beat of the fitted grid, while a grid moved by hand leaves it where it was.
export function carriedMs(
  from: EditableGrid | null,
  to: EditableGrid,
  ms: number,
  fitBeats?: number[],
): number {
  return (
    (from && carryOntoGrid(from, to, ms, SAME_POSITION_MS)) ??
    (fitBeats ? nearestBeatMs(ms, fitBeats) : ms)
  )
}

// rekordbox refuses a cue before 0:00, and a track that starts on the kick has the first line of
// a fit a hair before it. A cue the fit carries there is laid at 0:00, no further off its kick
// than the strictest tolerance a DJ can pick; one carried further back is left before the start
// for the judgement of the fit to set aside.
const BEFORE_START_MS = Math.min(...CUE_GRID_TOLERANCE)

const keptInTrack = (ms: number): number => (ms < 0 && ms >= -BEFORE_START_MS ? 0 : ms)

// The beats go on back past the start of the file, where no program saves a cue and one there
// has the whole set refused. A kick cut a hair before the start is heard at 0:00; from further
// back, the beat to land on is the first one the file has.
function beatInFile(ms: number, beats: number[]): number {
  const at = nearestBeatMs(ms, beats)
  if (at >= 0) return at
  if (at >= -CUT_KICK_MS) return 0
  const period = beats[1] - beats[0]
  // The sum can come out a hair under zero, which is refused as much as a second would be.
  return Math.max(0, at + Math.ceil(-at / period) * period)
}

// Where a cue on a beat of the draft's grid sits on the program's. Auto at twice the stored
// tempo has a beat between every two of the program's, which no beat of it carries onto: it
// sits halfway between where the beats either side of it carry.
function storedBeatOf(draft: EditableGrid, stored: EditableGrid, ms: number): number | null {
  const carried = carryOntoGrid(draft, stored, ms, SAME_POSITION_MS)
  if (carried !== null) return carried
  const period = 60000 / zoneAt(draft, ms).bpm
  const before = carryOntoGrid(draft, stored, ms - period, SAME_POSITION_MS)
  const after = carryOntoGrid(draft, stored, ms + period, SAME_POSITION_MS)
  return before !== null && after !== null ? (before + after) / 2 : null
}

export function reduceDraft(state: CueDraft, action: DraftAction, ctx: DraftContext): CueDraft {
  const stepped = step(state, action, ctx)
  const next =
    action.type !== 'set-grid' &&
    action.type !== 'select' &&
    stepped !== state &&
    stepped.gridGesture !== undefined
      ? { ...stepped, gridGesture: undefined }
      : stepped
  if (!ctx.lettersByTime || next.cues === state.cues || !RELETTERED.includes(action.type))
    return next
  return { ...next, cues: inTrackOrder(next.cues, next.locked, kindsOf(ctx)) }
}

function step(state: CueDraft, action: DraftAction, ctx: DraftContext): CueDraft {
  const flow = flowById(ctx, state.flowId)
  const generator = flowById(ctx, state.generatedBy)
  if (action.type === 'select') return { ...state, selected: action.key }
  if (action.type === 'use-flow') return { ...state, flowId: action.flowId }
  if (action.type === 'snap-to-beat') {
    if (ctx.beats.length < 2) return state
    const keys = action.keys.filter((k) => !state.locked.includes(k))
    const moved = state.cues.map((c) =>
      keys.includes(c.key) ? { ...c, ms: beatInFile(c.ms, ctx.beats) } : c,
    )
    if (moved.every((c, i) => c.ms === state.cues[i].ms)) return state
    return commit(state, moved, { edited: [...state.edited, ...keys] })
  }
  // The grid comes from the program, not the draft: one Auto or a hand edit already moved is
  // replaced, never moved twice. A cue on a beat of the draft's grid goes back to that beat of
  // the program's grid first, since Auto may have carried it onto today's audio already. A loop
  // is never moved in the draft, so it moves from where the program has it; its end moves in
  // the save, with its own piece.
  if (action.type === 'relocate') {
    if (state.relocated) return state
    const moved = state.cues.map((c) => {
      if (state.locked.includes(c.key)) return { ...c, ms: relocatedMs(c.ms, action.pieces) }
      const stored = (state.grid && storedBeatOf(state.grid, action.grid, c.ms)) ?? c.ms
      return { ...c, ms: Math.max(0, stored + shiftAt(stored, action.pieces)) }
    })
    const keys = moved.filter((c, i) => c.ms !== state.cues[i].ms).map((c) => c.key)
    return commit(state, moved, {
      grid: relocatedGrid(action.grid, action.pieces),
      edited: [...state.edited, ...keys.filter((k) => !state.edited.includes(k))],
      relocated: action.pieces,
    })
  }
  if (action.type === 'fit-grid' || action.type === 'set-grid') {
    const gesture = action.type === 'set-grid' ? action.gesture : undefined
    const sameGesture = gesture !== undefined && gesture === state.gridGesture
    // A gesture carries every cue from where it sat before the gesture began. Carried step by
    // step, a cue whose beat went past the start of the track was left behind near 0:00, and
    // the grid coming back in bigger steps no longer had a beat near it to take it along.
    const before = sameGesture ? state.past[state.past.length - 1] : undefined
    // Measured from the grid before the gesture began, so a drag's small steps never add up to
    // another beat unseen.
    if (action.type === 'set-grid')
      linesCarriedOver((before ?? state).grid, action.grid, ctx.beats[ctx.beats.length - 1] ?? 0)
    const moved = state.cues.map((c) => {
      if (state.locked.includes(c.key)) return c
      // Engine DJ can hold a cue before the start, and takes it back there from no save: moved,
      // the grid could never be put back as it was.
      if (action.type === 'fit-grid' && c.ms < 0) return c
      const was = before?.cues.find((o) => o.key === c.key)
      // While its beat lies before the start the cue waits where the last step left it.
      const ms =
        before?.grid && was
          ? (carryOntoGrid(before.grid, action.grid, was.ms, SAME_POSITION_MS) ?? c.ms)
          : carriedMs(
              state.grid,
              action.grid,
              c.ms,
              action.type === 'fit-grid' ? action.beats : undefined,
            )
      const kept = action.type === 'fit-grid' ? keptInTrack(ms) : ms
      return kept === c.ms ? c : { ...c, ms: kept }
    })
    const keys = moved.filter((c, i) => c !== state.cues[i]).map((c) => c.key)
    const since = before ?? state
    const changed = before
      ? moved.filter((c) => before.cues.find((o) => o.key === c.key)?.ms !== c.ms).map((c) => c.key)
      : keys
    const edited = [...since.edited, ...changed.filter((k) => !since.edited.includes(k))]
    if (sameGesture) {
      const stepped = commit(state, moved, { grid: action.grid, edited, gridGesture: gesture })
      return { ...stepped, past: state.past, future: state.future }
    }
    if (action.type === 'set-grid' && keys.length === 0)
      return {
        ...state,
        grid: action.grid,
        gridGesture: gesture,
        past: [...state.past, snapshot(state)],
        future: [],
      }
    return commit(state, moved, { grid: action.grid, edited, gridGesture: gesture })
  }
  if (action.type === 'batch') {
    // A whole batch is one edit to the DJ (a conversion is a remove and an add): a step refused
    // halfway would leave the remove alone and lose the cue.
    let next = state
    for (const a of action.actions) {
      const stepped = reduceDraft(next, a, ctx)
      if (action.whole && stepped.cues === next.cues) return state
      next = stepped
    }
    if (next.cues === state.cues) return { ...next, past: state.past, future: state.future }
    // joinLast folds the batch into the step before it: an Accept that fits the grid and then
    // places the cues on it is one press, so one undo takes both back.
    if (action.joinLast) return { ...next, past: state.past, future: [] }
    return { ...next, past: [...state.past, snapshot(state)], future: [] }
  }
  if (action.type === 'undo') {
    const previous = state.past[state.past.length - 1]
    if (!previous) return state
    return {
      ...restore(state, previous),
      past: state.past.slice(0, -1),
      future: [...state.future, snapshot(state)],
    }
  }
  // depth is how many steps back there were when the gesture took its first step, so the
  // snapshot there is the draft from before it, however many steps a cue key or a selection
  // pressed mid-gesture split it into. Dropping them all with no redo leaves the draft as if
  // the gesture never happened.
  if (action.type === 'cancel-grid-gesture') {
    const before = state.past[action.depth]
    if (!before) return state
    const back = restore(state, before)
    return {
      ...back,
      selected: back.cues.some((c) => c.key === state.selected) ? state.selected : null,
      past: state.past.slice(0, action.depth),
      future: [],
      gridGesture: undefined,
    }
  }
  if (action.type === 'redo') {
    const next = state.future[state.future.length - 1]
    if (!next) return state
    return {
      ...restore(state, next),
      past: [...state.past, snapshot(state)],
      future: state.future.slice(0, -1),
    }
  }
  if (action.type === 'clear') {
    const kept = state.cues.filter((c) => state.locked.includes(c.key))
    if (kept.length === state.cues.length) return state
    return commit(state, kept, {
      selected: null,
      edited: state.edited.filter((k) => state.locked.includes(k)),
      placed: state.placed.filter((k) => state.locked.includes(k)),
    })
  }
  if (needsGrid(action) && ctx.beats.length === 0) return state
  if (action.type === 'remove-point' || action.type === 'move-point') {
    const cues = withoutPoint(state, ctx, action.key)
    const plain: DraftAction =
      action.type === 'move-point'
        ? { type: 'move', key: action.key, ms: action.ms }
        : { type: 'remove', key: action.key }
    if (cues === null) return reduceDraft(state, plain, ctx)
    if (action.type === 'remove-point') return commit(state, cues, { selected: null })
    const target = state.cues.find((c) => c.key === action.key) as DraftCue
    if (near(snap(ctx, action.ms), target.ms)) return state
    // Moving a point adds no CALL, so a track already past the limit keeps its count.
    const slots = ctx.slots
    const room =
      slots?.calls === undefined
        ? ctx
        : {
            ...ctx,
            slots: {
              ...slots,
              calls: Math.max(slots.calls, state.cues.filter((c) => !isHot(c)).length),
            },
          }
    // The point is placed again by the flow that placed it, whatever flow is chosen now.
    const moved = reduceDraft(
      { ...state, cues, selected: null, flowId: state.origin[target.key] },
      { type: 'mark-drop', ms: action.ms, byHand: state.marked.includes(target.key) },
      room,
    )
    if (moved.cues === cues) return { ...state, notice: moved.notice }
    return { ...moved, flowId: state.flowId, past: [...state.past, snapshot(state)] }
  }
  if (action.type === 'mark-drop') {
    const ms = snap(ctx, action.ms)
    const drops = draftDrops(state.cues, state.locked)
    if (drops.some((d) => near(d, ms)) || !dropFits(state, ctx)) return state
    const hand = action.byHand ? [...handPoints(state), ms] : handPoints(state)
    const drawn = !flow.markPoint
      ? placeOnce(state, ctx, ms, flow, true, hand)
      : flow.id !== generator.id
        ? placeOnce(state, ctx, ms, flow, false, hand)
        : regenerate(state, ctx, [...drops, ms], flow, ms, hand)
    const capped = withinCalls(
      drawn.cues,
      (c) => !state.cues.some((o) => o.key === c.key),
      ctx.slots,
    )
    const unchanged =
      capped.length === state.cues.length && capped.every((c, i) => c === state.cues[i])
    if (capped.length < drawn.cues.length && unchanged) return state
    const next = capped.length === drawn.cues.length ? drawn : { ...drawn, cues: capped }
    const point = next.cues.find((c) => !isHot(c) && near(c.ms, ms) && !state.cues.includes(c))
    return action.byHand && point ? { ...next, marked: [...next.marked, point.key] } : next
  }
  if (action.type === 'add-hot' || action.type === 'add-call') {
    const ms = snap(ctx, action.ms)
    const hot = action.type === 'add-hot'
    const wanted = action.type === 'add-hot' ? action.kind : undefined
    const free = freeLetters(state.cues, undefined, kindsOf(ctx))
    const kind = !hot ? 0 : wanted === undefined ? free.at(0) : free.find((k) => k === wanted)
    if (
      kind === undefined ||
      (!hot && callsFull(state.cues, ctx.slots)) ||
      state.cues.some((c) => isHot(c) === hot && near(c.ms, ms))
    )
      return state
    const key = `n${state.nextKey + 1}`
    const cue: DraftCue = { key, ms, kind, color: hot ? HOT_CUE_DEFAULT_INDEX : null }
    return commit(state, [...state.cues, cue], {
      nextKey: state.nextKey + 1,
      selected: key,
      ...(hot ? { edited: [...state.edited, key] } : { placed: [...state.placed, key] }),
    })
  }
  const target = state.cues.find((c) => c.key === action.key)
  if (!target || state.locked.includes(target.key)) return state
  if (action.type === 'remove') {
    const pair = pairOf(state.cues, target)
    const gone = pair && !state.locked.includes(pair.key) ? pair.key : undefined
    return commit(
      state,
      state.cues.filter((c) => c.key !== target.key && c.key !== gone),
      { selected: null },
    )
  }
  if (action.type === 'recolour') {
    if (!isHot(target)) return state
    return commit(
      state,
      state.cues.map((c) => (c.key === target.key ? { ...c, color: action.color } : c)),
      { edited: [...state.edited, target.key] },
    )
  }
  if (action.type === 'reletter') {
    if (!isHot(target) || !kindsOf(ctx).includes(action.kind) || action.kind === target.kind)
      return state
    const holder = state.cues.find((c) => isHot(c) && c.kind === action.kind)
    if (holder && state.locked.includes(holder.key)) return state
    return commit(
      state,
      state.cues.map((c) =>
        c.key === target.key
          ? { ...c, kind: action.kind }
          : c.key === holder?.key
            ? { ...c, kind: target.kind }
            : c,
      ),
      { edited: [...state.edited, target.key, ...(holder ? [holder.key] : [])] },
    )
  }
  const ms = snap(ctx, action.ms)
  const pair = pairOf(state.cues, target)
  if (pair && state.locked.includes(pair.key)) return state
  const moving = new Set([target.key, pair?.key])
  const taken = (hot: boolean): boolean =>
    state.cues.some((c) => !moving.has(c.key) && isHot(c) === hot && near(c.ms, ms))
  const ontoDrop = isHot(target) && !pair && state.cues.some((c) => !isHot(c) && near(c.ms, ms))
  if (near(ms, target.ms) || taken(isHot(target)) || (pair && taken(false)) || ontoDrop)
    return state
  return commit(
    state,
    state.cues.map((c) => (moving.has(c.key) ? { ...c, ms } : c)),
    { edited: [...state.edited, target.key] },
  )
}

export interface DraftGhost {
  added: DraftCue[]
  gone: string[]
  rejected: RejectedCue[]
}

const sameCue = (a: DraftCue, b: DraftCue): boolean =>
  a.key === b.key && a.ms === b.ms && a.kind === b.kind && a.color === b.color

function rejectsOf(state: CueDraft, action: DraftAction, ctx: DraftContext): RejectedCue[] {
  if (action.type !== 'mark-drop' || ctx.beats.length === 0) return []
  const ms = snap(ctx, action.ms)
  const track = {
    beats: ctx.beats,
    strong: ctx.strong,
    phrases: ctx.phrases,
    soundFromMs: ctx.soundFromMs,
    soundToMs: ctx.soundToMs,
    byHand: action.byHand ? [...handPoints(state), ms] : handPoints(state),
  }
  const drops = draftDrops(state.cues, state.locked)
  if (drops.some((d) => near(d, ms))) return []
  const flow = flowById(ctx, state.flowId)
  const once = !flow.markPoint || flow.id !== state.generatedBy
  const base = once ? [] : flowDrops(flow, { ...track, drops })
  const before = rejectedCues(flow, { ...track, drops: base })
  const same = (a: RejectedCue, b: RejectedCue): boolean =>
    a.rule === b.rule && a.reason === b.reason && near(a.ms, b.ms)
  return rejectedCues(flow, { ...track, drops: [...base, ms] }).filter(
    (c) => !before.some((b) => same(b, c)),
  )
}

export function ghostOf(state: CueDraft, action: DraftAction, ctx: DraftContext): DraftGhost {
  const next = reduceDraft(state, action, ctx)
  return {
    added: next.cues.filter((c) => !state.cues.some((s) => sameCue(s, c))),
    gone: state.cues.filter((s) => !next.cues.some((c) => sameCue(s, c))).map((s) => s.key),
    // What the limit of letters leaves out cannot be placed, so the ghost does not offer it.
    rejected: rejectsOf(state, action, ctx).filter((c) => c.reason !== 'limit'),
  }
}
