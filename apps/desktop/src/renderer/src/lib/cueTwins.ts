import type { QueryClient } from '@tanstack/react-query'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import {
  beatsOfDraft,
  type CueDraft,
  type DraftContext,
  draftPoints,
  reduceDraft,
  startDraft,
  wantedOfDraft,
} from '../../../shared/cueDraft'
import type { CueFlow } from '../../../shared/cueFlows'
import { HOT_KINDS, SAME_POSITION_MS, type WantedCue } from '../../../shared/cueRules'
import { DJ_PROGRAMS, type DjProgram, programOf } from '../../../shared/djProgram'
import { gridBeats } from '../../../shared/gridEdit'
import type { CueLibrary, LibraryTracks, SaveCuesRequest, TrackCues } from '../../../shared/types'
import { queuedCuesQuery, surcoGridQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { CUE_PROGRAMS } from './cuePrograms'
import { unsavedCueTracks } from './cueSession'

export interface CarriedBreaks {
  flowId: string
  points: number[]
}

export interface TwinSource {
  contentId: string
  path: string
  label: string
  breaks: CarriedBreaks[]
}

export interface TwinSettings {
  cueFlows: CueFlow[]
  cueLettersByTime: boolean
  cueFlowToRekordbox: boolean
  cueFlowToTraktor: boolean
  cueFlowToEngine: boolean
  cueFlowToSerato: boolean
  cueFlowToVirtualdj: boolean
}

export const twinSettingsOf = (settings: TwinSettings): TwinSettings => ({
  cueFlows: settings.cueFlows,
  cueLettersByTime: settings.cueLettersByTime,
  cueFlowToRekordbox: settings.cueFlowToRekordbox,
  cueFlowToTraktor: settings.cueFlowToTraktor,
  cueFlowToEngine: settings.cueFlowToEngine,
  cueFlowToSerato: settings.cueFlowToSerato,
  cueFlowToVirtualdj: settings.cueFlowToVirtualdj,
})

export type TwinPlan =
  | {
      library: DjProgram
      contentId: string
      status: 'planned'
      hot: number
      calls: number
      left: number
      request: SaveCuesRequest
    }
  | { library: DjProgram; contentId: string; status: 'full'; left: number }
  | { library: DjProgram; contentId: string; status: 'unsaved' }

const LIBRARIES = DJ_PROGRAMS

export const FLOW_TO: Record<
  DjProgram,
  | 'cueFlowToRekordbox'
  | 'cueFlowToTraktor'
  | 'cueFlowToEngine'
  | 'cueFlowToSerato'
  | 'cueFlowToVirtualdj'
> = {
  rekordbox: 'cueFlowToRekordbox',
  traktor: 'cueFlowToTraktor',
  engine: 'cueFlowToEngine',
  serato: 'cueFlowToSerato',
  virtualdj: 'cueFlowToVirtualdj',
}

const wanted = (library: DjProgram, settings: TwinSettings): boolean => settings[FLOW_TO[library]]

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

// The breaks the DJ marked with a flow since the cues were last saved, each with the flow
// that placed it: a flow's points in the draft that a cue that flow placed sits on. The DJ
// can switch flows between breaks, so the flow the draft was opened with says nothing about
// a break. Cues read back from a library carry no origin, so neither saved breaks nor CALLs
// placed by hand count.
export function carriedBreaks(draft: CueDraft, ctx: DraftContext): CarriedBreaks[] {
  const placed = draft.cues.filter((c) => draft.origin[c.key])
  const flowIds = [...new Set(placed.map((c) => draft.origin[c.key]))]
  const taken: number[] = []
  const breaks: CarriedBreaks[] = []
  for (const flowId of flowIds) {
    const points = draftPoints(draft, ctx, flowId).filter(
      (p) =>
        !taken.some((t) => near(t, p)) &&
        placed.some((c) => draft.origin[c.key] === flowId && near(c.ms, p)),
    )
    taken.push(...points)
    if (points.length > 0) breaks.push({ flowId, points })
  }
  return breaks
}

// A break lands on the other program's nearest beat, never its nearest bar: the programs can
// count the bar from different beats, and the bar would move every cue by a beat or more.
function contextOf(read: TrackCues, library: CueLibrary, settings: TwinSettings): DraftContext {
  const grid = withCutFirstBeat(read.grid)
  return {
    beats: grid.map((b) => b.ms),
    snapTo: quantizePoints(grid, 'beat'),
    strong: read.strong,
    phrases: read.phrases,
    soundFromMs: read.soundFromMs,
    soundToMs: read.soundToMs,
    flows: settings.cueFlows,
    lettersByTime: settings.cueLettersByTime,
    slots: CUE_PROGRAMS[library].slots,
  }
}

// In the other program a flow only adds: every cue already there stays exactly as it was,
// since the DJ may have set it up by hand in that program, and what the flow placed takes
// the letters left free, in track order, as far as they go. A CALL that only paired a hot
// cue left without a letter goes with it.
function onlyAdded(baseline: WantedCue[], placed: WantedCue[], kinds: number[]): WantedCue[] {
  const fresh = placed.filter(
    (c) => !baseline.some((b) => (b.kind === 0) === (c.kind === 0) && near(b.ms, c.ms)),
  )
  const free = kinds.filter((k) => !baseline.some((b) => b.kind === k))
  const hot = fresh.filter((c) => c.kind !== 0).sort((a, b) => a.ms - b.ms)
  const letter = new Map(hot.slice(0, free.length).map((c, i) => [c, free[i]]))
  const left = hot.slice(free.length)
  const added = fresh.flatMap((c): WantedCue[] => {
    if (c.kind !== 0) return letter.has(c) ? [{ ...c, kind: letter.get(c) as number }] : []
    return left.some((h) => near(h.ms, c.ms)) ? [] : [c]
  })
  return [...baseline, ...added]
}

async function gridded(
  client: QueryClient,
  library: DjProgram,
  contentId: string,
): Promise<TrackCues | null> {
  const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
  if (!read) return null
  if (read.analysed) return read.grid.length > 0 ? read : null
  if (!CUE_PROGRAMS[library].twinsOnSurcoGrid) return null
  const surco = await client.fetchQuery(surcoGridQuery(contentId)).catch(() => null)
  return surco && surco.grid.length > 0 ? { ...read, analysed: true, grid: surco.grid } : null
}

async function planOne(
  client: QueryClient,
  source: TwinSource,
  library: DjProgram,
  contentId: string,
  settings: TwinSettings,
): Promise<TwinPlan | null> {
  const gridRead = await gridded(client, library, contentId)
  if (!gridRead) return null
  const queued = await client.fetchQuery(queuedCuesQuery(contentId))
  const fresh = queued !== null && queued.fingerprint === gridRead.fingerprint
  const baseline = fresh
    ? queued.wanted
    : gridRead.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  // The twin's save replaces a save of the DJ still waiting in the queue, so a grid they queued
  // is the one the track will have: the flow lands on its beats and the save keeps it.
  const queuedGrid = fresh && queued.grid ? queued.grid : null
  const read = queuedGrid
    ? { ...gridRead, grid: gridBeats(queuedGrid, gridRead.durationMs) }
    : gridRead
  const kept = fresh
    ? {
        ...(queuedGrid
          ? {
              grid: queuedGrid,
              gridFingerprint: queued.gridFingerprint ?? gridRead.gridFingerprint,
              ...(queued.ownLines ? { ownLines: queued.ownLines } : {}),
            }
          : {}),
        ...(queued.relocated ? { relocated: queued.relocated } : {}),
      }
    : {}
  const ctx = contextOf(read, library, settings)
  const start = startDraft(
    baseline,
    source.breaks[0].flowId,
    read.cues.filter((c) => c.loop).map((c) => c.id),
  )
  const marked = (from: CueDraft) =>
    source.breaks.reduce(
      (draft, { flowId, points }) =>
        reduceDraft(
          reduceDraft(draft, { type: 'use-flow', flowId }, ctx),
          { type: 'batch', actions: points.map((ms) => ({ type: 'mark-drop' as const, ms })) },
          ctx,
        ),
      from,
    )
  const placed = marked(start)
  const result = onlyAdded(baseline, wantedOfDraft(placed.cues), ctx.slots?.kinds ?? HOT_KINDS)
  const added = result.slice(baseline.length)
  const hot = added.filter((c) => c.kind !== 0).length
  const calls = CUE_PROGRAMS[library].writesCalls ? added.length - hot : 0
  const meant = wantedOfDraft(marked(startDraft([], source.breaks[0].flowId)).cues).filter(
    (c) => c.kind !== 0 && !baseline.some((b) => b.kind !== 0 && near(b.ms, c.ms)),
  ).length
  const left = Math.max(0, meant - hot)
  if (hot + calls === 0) return left > 0 ? { library, contentId, status: 'full', left } : null
  return {
    library,
    contentId,
    status: 'planned',
    hot,
    calls,
    left,
    request: {
      contentId,
      path: source.path,
      label: source.label,
      fingerprint: read.fingerprint,
      wanted: result,
      ...kept,
    },
  }
}

// What placing the flow on the same breaks does to the same file in each other program the
// DJ chose, worked out on that program's own grid and cues. A track left unsaved there is
// the DJ's work in progress, so it is only reported unless named in `overwrite`.
export async function twinPlans(
  client: QueryClient,
  source: TwinSource,
  settings: TwinSettings,
  overwrite: ReadonlySet<string> = new Set(),
): Promise<TwinPlan[]> {
  if (source.breaks.length === 0) return []
  const own = programOf(source.contentId)
  const twins = await client
    .fetchQuery({
      queryKey: ['cue-twins', source.path],
      queryFn: () => window.api.cues.twins(source.path),
      staleTime: Number.POSITIVE_INFINITY,
    })
    .catch((): LibraryTracks => ({}))
  const plans: TwinPlan[] = []
  for (const library of LIBRARIES) {
    const contentId = twins[library]
    if (library === own || !contentId || !wanted(library, settings)) continue
    if (unsavedCueTracks().has(contentId) && !overwrite.has(contentId)) {
      plans.push({ library, contentId, status: 'unsaved' })
      continue
    }
    const plan = await planOne(client, source, library, contentId, settings)
    if (plan) plans.push(plan)
  }
  return plans
}

export interface DraftToCarry {
  contentId: string
  path: string
  label: string
  draft: CueDraft
}

// The same for drafts saved together, each on its own grid. A track that is one of them is
// saved with its own draft, so no other draft's flow is planned over it, and a track two
// drafts reach is planned once, by the first.
export async function twinPlansOf(
  client: QueryClient,
  drafts: DraftToCarry[],
  settings: TwinSettings,
  overwrite: ReadonlySet<string> = new Set(),
): Promise<TwinPlan[]> {
  const saving = new Set(drafts.map((d) => d.contentId))
  const plans: TwinPlan[] = []
  for (const { contentId, path, label, draft } of drafts) {
    if (!draft.cues.some((c) => draft.origin[c.key])) continue
    const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
    if (!read?.analysed || read.grid.length === 0) continue
    // On the beats the editor shows the draft on: a draft moved off the program's grid (Auto,
    // Recolocar) counts its flow's CALLs there, not on the program's beats.
    const shown = { ...read, grid: beatsOfDraft(draft, read) }
    const breaks = carriedBreaks(draft, contextOf(shown, programOf(contentId), settings))
    const source = { contentId, path, label, breaks }
    for (const plan of await twinPlans(client, source, settings, overwrite)) {
      if (saving.has(plan.contentId)) continue
      saving.add(plan.contentId)
      plans.push(plan)
    }
  }
  return plans
}

// For a query's function: built here, it keeps nothing of the render that asks for the plans.
export const planTwins =
  (...args: Parameters<typeof twinPlansOf>) =>
  (): Promise<TwinPlan[]> =>
    twinPlansOf(...args)
