import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import type { DropInput } from '../../../shared/autoCue'
import { acceptOnDraft, dropsOnGrid, withoutCallInBar } from '../../../shared/autoMarkAccept'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import {
  beatsOfDraft,
  type CueDraft,
  carriedMs,
  gridRequestOf,
  reduceDraft,
  startDraft,
  wantedOfDraft,
} from '../../../shared/cueDraft'
import type { CueFlow } from '../../../shared/cueFlows'
import { MANUAL_CUE_FLOW } from '../../../shared/cueFlows'
import { type CueQuantize, quantizeOf } from '../../../shared/cueQuantize'
import { editableGridOf } from '../../../shared/gridEdit'
import { analysedOtherAudio } from '../../../shared/otherAudio'
import { refusedMsOf, withoutRefused } from '../../../shared/proposalRefusals'
import {
  cueDropInputQuery,
  cueProfileQuery,
  cueWaveDetailQuery,
  queuedCuesQuery,
  rereadTrackFileQueries,
  trackCuesQuery,
} from '../hooks/useTrackCues'
import type { AcceptedMarks, MarksBefore } from './acceptedMarks'
import { cueProgramOf } from './cuePrograms'
import {
  type AutoMark,
  autoMarkOf,
  cueDraftKey,
  cueSessionGeneration,
  forgetAutoMark,
  keepAutoMark,
  keepAutoMarkAnswered,
  keepDraft,
  keepDrafts,
  keepMarkOnceSaved,
  keptDraftOn,
  onCueSessionReset,
  unsavedCueTracks,
} from './cueSession'
import { liveCuesOf } from './liveCuesOf'
import { cueRefusalsQuery } from './proposalRefusals'
import { heldOnShiftedAudio } from './shiftedAudioHeld'

export async function learnedTaste(client: QueryClient) {
  const read = await client.fetchQuery(cueProfileQuery).catch(() => null)
  return read?.profile?.taste ?? null
}

export async function dropInputOf(
  client: QueryClient,
  contentId: string,
  read: { grid: DropInput['grid']; phrases: DropInput['phrases'] },
): Promise<DropInput | null> {
  if (cueProgramOf(contentId).readsAudio)
    return client.fetchQuery(cueDropInputQuery(contentId)).catch(() => null)
  const words = await client.fetchQuery(cueWaveDetailQuery(contentId)).catch(() => null)
  return words ? { grid: read.grid, phrases: read.phrases, words } : null
}

async function autoMarkOne(client: QueryClient, contentId: string): Promise<AutoMark | null> {
  const read = await client.fetchQuery(trackCuesQuery(contentId)).catch(() => null)
  // An analysis of another audio is none for this file: its breaks are the other audio's. One a
  // few frames off has them off the music until the DJ relocates or reviews it.
  if (
    !read?.analysed ||
    read.grid.length === 0 ||
    analysedOtherAudio(read) ||
    heldOnShiftedAudio(client, contentId, read)
  )
    return { kind: 'unanalysed' }
  const input = await dropInputOf(client, contentId, read)
  if (!input) return { kind: 'unanalysed' }
  const queued = await client.fetchQuery(queuedCuesQuery(contentId))
  const cues =
    keptDraftOn(contentId, read, queued)?.cues ??
    (queued && queued.fingerprint === read.fingerprint ? queued.wanted : read.cues)
  const grid = withCutFirstBeat(read.grid)
  const all = dropsOnGrid(input, grid, await learnedTaste(client), read.soundFromMs)
  if (all.length === 0) return { kind: 'none' }
  const refusals = await client.fetchQuery(cueRefusalsQuery)
  const found = withoutRefused(all, refusedMsOf(refusals, contentId, read.durationMs), grid)
  // Every break refused is neither «already marked» (no CALL has to be there) nor «found none».
  if (found.length === 0) return null
  const open = withoutCallInBar(found, cues, grid)
  // The grid they were found on, so an accept or the editor carries them onto a grid moved or
  // still waiting in the queue, as each carries the cues.
  return open.length === 0
    ? { kind: 'marked' }
    : { kind: 'proposed', proposals: open, grid: editableGridOf(read.grid) }
}

export interface AutoMarkRun {
  index: number
  total: number
  contentId: string
}

let autoMarkRun: AutoMarkRun | null = null
const runListeners = new Set<() => void>()

export function keepAutoMarkRun(run: AutoMarkRun | null): void {
  autoMarkRun = run
  for (const listener of runListeners) listener()
}

function subscribeAutoMarkRun(listener: () => void): () => void {
  runListeners.add(listener)
  return () => runListeners.delete(listener)
}

export function useAutoMarkRun(): AutoMarkRun | null {
  return useSyncExternalStore(subscribeAutoMarkRun, () => autoMarkRun)
}

let latestRun = 0

// A run from the collection that was open would mark other tracks under the same ids.
onCueSessionReset(() => {
  latestRun++
  keepAutoMarkRun(null)
})

// A newer run takes the progress over: an older one finishing must not wipe it.
export async function autoMarkTracks(client: QueryClient, contentIds: string[]): Promise<void> {
  const mine = ++latestRun
  const session = cueSessionGeneration()
  try {
    for (const [i, contentId] of contentIds.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 0))
      if (mine === latestRun) keepAutoMarkRun({ index: i, total: contentIds.length, contentId })
      // Its read is kept for good, so an analysis the program made since needs asking again.
      if (autoMarkOf(contentId)?.kind === 'unanalysed')
        await Promise.all(rereadTrackFileQueries(client, contentId))
      const mark = await autoMarkOne(client, contentId)
      if (session !== cueSessionGeneration()) return
      if (mark) keepAutoMark(contentId, mark)
      else forgetAutoMark(contentId)
    }
  } finally {
    if (mine === latestRun) keepAutoMarkRun(null)
  }
}

export interface AutoMarkTarget {
  contentId: string
  path: string
  label: string
}

export interface AutoMarkSettings {
  cueFlows: CueFlow[]
  activeCueFlow: string
  cueQuantize: CueQuantize
  cueLettersByTime: boolean
}

// The drafts an accept left, with what the track had before it. After a refused save the
// proposals stay offered, and pressing Aceptar again must build on and save that draft as its
// own, with the same way back, instead of leaving it as if the DJ had made it.
const ownAccepts = new WeakMap<CueDraft, { before: MarksBefore; cues: number }>()

// Accepting every proposal from the list does to each track what the editor's accept does:
// start from the unsaved draft or what the library holds, keep the DJ's loops locked, place
// the chosen flow on each break, and leave the result as an unsaved draft for Save.
async function acceptOne(
  client: QueryClient,
  target: AutoMarkTarget,
  settings: AutoMarkSettings,
  onlySure: boolean,
): Promise<AcceptedMarks | null> {
  const mark = autoMarkOf(target.contentId)
  if (mark?.kind !== 'proposed') return null
  const taken = mark.proposals.filter((p) => p.sure || !onlySure)
  const left = mark.proposals.filter((p) => !taken.includes(p))
  if (taken.length === 0) return null
  const read = await client.fetchQuery(trackCuesQuery(target.contentId)).catch(() => null)
  if (
    !read?.analysed ||
    read.grid.length === 0 ||
    analysedOtherAudio(read) ||
    heldOnShiftedAudio(client, target.contentId, read)
  )
    return null
  const queued = await client.fetchQuery(queuedCuesQuery(target.contentId))
  const own = keptDraftOn(target.contentId, read, queued)
  const earlier = own && ownAccepts.get(own)
  // A draft left on an older version of the track is the DJ's unsaved work, and accept cannot
  // build on it: replacing it would lose that work, so the track is left as it is, proposals
  // included, and counted as pending.
  if (!own && unsavedCueTracks().has(target.contentId))
    return { contentId: target.contentId, cues: 0, mark, after: null, before: null }
  const fresh = queued !== null && queued.fingerprint === read.fingerprint
  const baseline = fresh
    ? queued.wanted
    : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  const draftKey = cueDraftKey(target.contentId, read.fingerprint, queued)
  const manual = settings.activeCueFlow === MANUAL_CUE_FLOW
  const loopIds = read.cues.filter((c) => c.loop).map((c) => c.id)
  // On a waiting save that moved the grid, as the editor opens it: started without it, our
  // save would replace that one in the queue and the grid would be lost.
  const programGrid = editableGridOf(read.grid)
  const kept =
    own ??
    startDraft(
      baseline,
      settings.activeCueFlow,
      loopIds,
      fresh && queued.grid ? queued.grid : programGrid,
      fresh && queued.grid
        ? (queued.gridFingerprint ?? read.gridFingerprint)
        : read.gridFingerprint,
      programGrid,
    )
  const grid = beatsOfDraft(kept, read)
  const ctx = {
    beats: grid.map((b) => b.ms),
    snapTo: quantizePoints(grid, quantizeOf(read, settings.cueQuantize)),
    strong: read.strong,
    phrases: read.phrases,
    soundFromMs: read.soundFromMs,
    soundToMs: read.soundToMs,
    flows: settings.cueFlows,
    lettersByTime: settings.cueLettersByTime,
    slots: cueProgramOf(target.contentId).slots,
  }
  // The suggestions follow a grid moved by hand since they were found, as the editor's do.
  const from = mark.grid ?? kept.grid
  const to = kept.grid
  const carried = from && to ? taken.map((p) => ({ ...p, ms: carriedMs(from, to, p.ms) })) : taken
  const accepted = acceptOnDraft(
    kept,
    carried.map((p) => p.ms),
    grid,
    ctx,
    settings.activeCueFlow,
    manual,
  )
  // A proposal the draft refused (no slot or CALL left) stays waiting, as in the editor, and
  // only the cues really placed are counted.
  const refused = withoutCallInBar(carried, accepted.cues, grid)
  const placed = withoutCallInBar(carried, kept.cues, grid).length - refused.length
  const waiting = mark.proposals.filter(
    (p) => left.includes(p) || refused.includes(carried[taken.indexOf(p)]),
  )
  const next: AutoMark =
    waiting.length > 0
      ? { kind: 'proposed', proposals: waiting, grid: mark.grid }
      : { kind: 'marked' }
  const wrote = wantedOfDraft(accepted.cues)
  // Nothing placed: the track holds what the program has, so what it says of the proposals
  // is already true.
  if (JSON.stringify(wrote) === JSON.stringify(baseline)) {
    keepAutoMark(target.contentId, next)
    return null
  }
  keepAutoMarkAnswered(target.contentId)
  keepDraft(
    target.contentId,
    draftKey,
    accepted,
    { path: target.path, label: target.label, fingerprint: read.fingerprint },
    fresh ? queued : null,
  )
  const written = { wanted: wrote, fingerprint: read.fingerprint, ...gridRequestOf(accepted) }
  const before: MarksBefore | null = earlier
    ? { ...earlier.before, wrote: written }
    : own
      ? null
      : {
          contentId: target.contentId,
          path: target.path,
          label: target.label,
          flowId: settings.activeCueFlow,
          cues: baseline,
          loopIds,
          fromQueue: fresh ? queued : null,
          mark,
          wrote: written,
        }
  const cues = placed + (earlier ? earlier.cues : 0)
  if (before) ownAccepts.set(accepted, { before, cues })
  keepMarkOnceSaved(accepted, next)
  return { contentId: target.contentId, cues, mark: next, after: accepted, before }
}

export async function acceptAutoMarks(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: AutoMarkSettings,
  { onlySure = false }: { onlySure?: boolean } = {},
): Promise<AcceptedMarks[]> {
  const accepted: AcceptedMarks[] = []
  for (const target of targets) {
    const one = await acceptOne(client, target, settings, onlySure)
    if (one) accepted.push(one)
  }
  return accepted
}

export interface ClearedCues {
  hot: number
  calls: number
  loops: number
  unsaved: number
  cleared: string[]
}

const QUEUED_CHUNK = 500

export async function clearCueDrafts(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: AutoMarkSettings,
): Promise<ClearedCues> {
  const result: ClearedCues = { hot: 0, calls: 0, loops: 0, unsaved: 0, cleared: [] }
  const { reads } = await liveCuesOf(targets.map((t) => t.contentId))
  const readable = targets.filter((t) => reads[t.contentId])
  const queuedOf = new Map<string, Awaited<ReturnType<typeof window.api.cues.queued>>>()
  for (let i = 0; i < readable.length; i += QUEUED_CHUNK) {
    const chunk = readable.slice(i, i + QUEUED_CHUNK)
    const answers = await Promise.all(
      chunk.map((t) => client.fetchQuery(queuedCuesQuery(t.contentId))),
    )
    chunk.forEach((t, at) => {
      queuedOf.set(t.contentId, answers[at])
    })
  }
  const drafts: Parameters<typeof keepDrafts>[0] = []
  for (const target of targets) {
    if (unsavedCueTracks().has(target.contentId)) {
      result.unsaved += 1
      continue
    }
    const read = reads[target.contentId]
    if (!read) continue
    const queued = queuedOf.get(target.contentId) ?? null
    const fresh = queued !== null && queued.fingerprint === read.fingerprint
    const baseline = fresh
      ? queued.wanted
      : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
    const loopIds = read.cues.filter((c) => c.loop).map((c) => c.id)
    const ctx = {
      beats: [],
      snapTo: quantizePoints([], settings.cueQuantize),
      strong: [],
      phrases: [],
      flows: settings.cueFlows,
      lettersByTime: settings.cueLettersByTime,
      slots: cueProgramOf(target.contentId).slots,
    }
    const cleared = reduceDraft(
      startDraft(baseline, settings.activeCueFlow, loopIds),
      { type: 'clear' },
      ctx,
    )
    const loose = baseline.filter((c) => !(c.id && loopIds.includes(c.id)))
    if (loose.length === 0) continue
    result.hot += loose.filter((c) => c.kind !== 0).length
    result.calls += loose.filter((c) => c.kind === 0).length
    result.loops += loopIds.length
    drafts.push({
      contentId: target.contentId,
      draftKey: cueDraftKey(target.contentId, read.fingerprint, queued),
      value: cleared,
      target: { path: target.path, label: target.label, fingerprint: read.fingerprint },
      base: fresh ? queued : null,
    })
    result.cleared.push(target.contentId)
  }
  keepDrafts(drafts)
  return result
}
