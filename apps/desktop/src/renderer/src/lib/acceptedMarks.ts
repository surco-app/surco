import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { type CueDraft, startDraft } from '../../../shared/cueDraft'
import { SAME_POSITION_MS, type WantedCue } from '../../../shared/cueRules'
import { type DjProgram, programOf } from '../../../shared/djProgram'
import type { QueuedCues, SaveCuesRequest, TrackCueRow, TrackCues } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import {
  type AutoMark,
  cueDraftKey,
  forgetDrafts,
  keepAutoMark,
  keepDraft,
  keptDrafts,
  unsavedCueTracks,
} from './cueSession'
import type { TwinSettings } from './cueTwins'
import { type CueDraftsSaved, saveCueDrafts } from './saveCueDrafts'

export interface MarksBefore {
  contentId: string
  path: string
  label: string
  flowId: string
  // The baseline accept started from, with the program's ids.
  cues: WantedCue[]
  loopIds: string[]
  // The baseline was a save still waiting for the program.
  fromQueue: boolean
  // The proposals as they were, so undo gives them back. Null for a twin, which had none.
  mark: AutoMark | null
  // What the save asked for, to know our own waiting save and the cues it added.
  wrote: WantedCue[]
}

export interface AcceptedMarks {
  contentId: string
  cues: number
  // The draft accept left, so a later edit is not saved as ours.
  after: CueDraft
  // Null when the track already had changes waiting: its draft stays the DJ's to save.
  before: MarksBefore | null
}

export type AcceptedMarksSaved =
  | {
      ok: true
      saved: AcceptedMarks[]
      pending: number
      programs: DjProgram[]
      befores: MarksBefore[]
      done: Extract<CueDraftsSaved, { ok: true }>
    }
  | { ok: false }

export type MarksBackOutcome = 'back' | 'dropped' | 'changed' | 'locked' | 'failed'

export interface MarksBack {
  ok: boolean
  skipped: number
  tracks: { contentId: string; outcome: MarksBackOutcome }[]
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_POSITION_MS

// The twin's cues as the save planned on them: the flow only adds after what the twin held, and
// the plan read it through the same queries, so the cache still holds what it started from.
function twinBefore(
  client: QueryClient,
  req: SaveCuesRequest,
  source: MarksBefore,
): MarksBefore | null {
  const read = client.getQueryData<TrackCues | null>(trackCuesQuery(req.contentId).queryKey)
  const queued = client.getQueryData<QueuedCues | null>(queuedCuesQuery(req.contentId).queryKey)
  if (!read) return null
  const fromQueue = !!queued && queued.fingerprint === read.fingerprint
  const cues = fromQueue
    ? queued.wanted
    : read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color }))
  if (JSON.stringify(req.wanted.slice(0, cues.length)) !== JSON.stringify(cues)) return null
  return {
    contentId: req.contentId,
    path: req.path,
    label: req.label,
    flowId: source.flowId,
    cues,
    loopIds: read.cues.filter((c) => c.loop).map((c) => c.id),
    fromQueue,
    mark: null,
    wrote: req.wanted,
  }
}

async function forgetWritten(client: QueryClient, ids: string[]): Promise<void> {
  await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  await Promise.all(
    ids.map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
}

// Saves, in one write, the tracks whose accepted draft is still exactly what accept left. A
// track the DJ had changes waiting on, or edited since, stays a draft for them to save.
export async function saveAcceptedMarks(
  client: QueryClient,
  accepted: AcceptedMarks[],
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
): Promise<AcceptedMarksSaved | null> {
  const kept = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
  const mine = accepted.filter((a) => a.before !== null && kept.get(a.contentId) === a.after)
  if (mine.length === 0) return null
  const ids = new Set(mine.map((a) => a.contentId))
  const done = await saveCueDrafts(client, settings, (id) => ids.has(id) && savable(id), savable)
  if (!done?.ok) return { ok: false }
  const written = new Set(done.mine.map((r) => r.contentId))
  const saved = mine.filter((a) => written.has(a.contentId))
  const befores = saved.flatMap((a) => (a.before ? [a.before] : []))
  const twins = done.twins.flatMap((req) => {
    const source = befores.find((b) => b.path === req.path)
    const before = source && twinBefore(client, req, source)
    return before ? [before] : []
  })
  await forgetWritten(
    client,
    [...done.mine, ...done.twins].map((r) => r.contentId),
  )
  return {
    ok: true,
    saved,
    pending: accepted.length - saved.length,
    programs: done.programs,
    befores: [...befores, ...twins],
    done,
  }
}

// Each cue the track had before, on the cue the program reads now. rekordbox keeps a database
// id per cue across a save, so there the id says which cue it is. Traktor names a cue by its
// place in the entry and Engine DJ, Serato and VirtualDJ by its slot, and accept may give the
// cues new letters, so after our save the same id can name another cue: there the cue is the
// one on the same spot, since accept never moves a cue the track had. Anything left over must
// be a cue the save added; any other cue came later and would be lost, so the track is left.
function cuesBack(
  now: TrackCueRow[],
  before: WantedCue[],
  wrote: WantedCue[],
  idsStable: boolean,
): WantedCue[] | null {
  const left = [...now]
  const back: WantedCue[] = []
  for (const cue of before) {
    const spot = left.filter((r) => near(r.ms, cue.ms))
    const row =
      idsStable && cue.id !== undefined
        ? spot.find((r) => r.id === cue.id)
        : [...spot].sort(
            (a, b) =>
              Number(a.kind !== cue.kind) - Number(b.kind !== cue.kind) ||
              Math.abs(a.ms - cue.ms) - Math.abs(b.ms - cue.ms),
          )[0]
    if (!row) return null
    left.splice(left.indexOf(row), 1)
    back.push({ ...cue, id: row.id })
  }
  return left.every((r) => wrote.some((w) => near(w.ms, r.ms))) ? back : null
}

const loopIdsOf = (before: MarksBefore, back: WantedCue[]): string[] =>
  before.cues.flatMap((c, i) => {
    const id = back[i].id
    return c.id !== undefined && before.loopIds.includes(c.id) && id !== undefined ? [id] : []
  })

// Puts each track back as it was before the accept and saves them all in one write. A track
// is skipped, and said so, when the DJ changed it since in Surco or in the program.
export async function undoAcceptedMarks(
  client: QueryClient,
  befores: MarksBefore[],
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
): Promise<MarksBack> {
  const outcomes = new Map<string, MarksBackOutcome>()
  const putBack: { before: MarksBefore; draft: CueDraft }[] = []
  for (const before of befores) {
    const { contentId } = before
    if (unsavedCueTracks().has(contentId)) {
      outcomes.set(contentId, 'changed')
      continue
    }
    const queued = await client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
    const ours = queued !== null && JSON.stringify(queued.wanted) === JSON.stringify(before.wrote)
    if (queued !== null && !ours) {
      outcomes.set(contentId, 'changed')
      continue
    }
    // Taking a waiting save out drops the whole queued save of the track. When the accept was
    // built on an earlier waiting save, ours replaced it, so dropping would lose that one too:
    // it is written back instead.
    if (ours && !before.fromQueue) {
      const dropped = await window.api.cues.undo(contentId).then(
        () => true,
        () => false,
      )
      outcomes.set(contentId, dropped ? 'dropped' : 'failed')
      if (dropped && before.mark) keepAutoMark(contentId, before.mark)
      continue
    }
    if (!savable(contentId)) {
      outcomes.set(contentId, 'locked')
      continue
    }
    const read = await client
      .fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 })
      .catch(() => null)
    const back = !read
      ? null
      : ours
        ? before.cues
        : cuesBack(read.cues, before.cues, before.wrote, programOf(contentId) === 'rekordbox')
    if (!read || !back) {
      outcomes.set(contentId, 'changed')
      continue
    }
    const draft = startDraft(back, before.flowId, ours ? before.loopIds : loopIdsOf(before, back))
    keepDraft(
      contentId,
      cueDraftKey(contentId, read.fingerprint, queued),
      draft,
      { path: before.path, label: before.label, fingerprint: read.fingerprint },
      ours ? queued : null,
    )
    putBack.push({ before, draft })
  }
  let ok = ![...outcomes.values()].includes('failed')
  if (putBack.length > 0) {
    const ids = new Set(putBack.map((p) => p.before.contentId))
    const done = await saveCueDrafts(client, settings, (id) => ids.has(id), savable)
    const saved = done?.ok === true
    // Kept only for this save: when it fails, no draft is left that the DJ never made.
    if (!saved) {
      const now = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
      forgetDrafts(
        putBack.flatMap((p) =>
          now.get(p.before.contentId) === p.draft ? [p.before.contentId] : [],
        ),
      )
      ok = false
    }
    for (const { before } of putBack) {
      outcomes.set(before.contentId, saved ? 'back' : 'failed')
      if (saved && before.mark) keepAutoMark(before.contentId, before.mark)
    }
  }
  const touched = [...outcomes].flatMap(([id, outcome]) =>
    outcome === 'back' || outcome === 'dropped' ? [id] : [],
  )
  if (touched.length > 0) await forgetWritten(client, touched)
  const tracks = befores.map((b) => ({
    contentId: b.contentId,
    outcome: outcomes.get(b.contentId) ?? 'changed',
  }))
  return {
    ok,
    skipped: tracks.filter((t) => t.outcome === 'changed' || t.outcome === 'locked').length,
    tracks,
  }
}

export interface MarksDone {
  forIds: string
  cues: number
  tracks: number
  pending: number
  programs: DjProgram[]
  befores: MarksBefore[]
}

// The line and its Deshacer belong to the selection they were made for, and come back with it.
let marksDone: MarksDone | null = null
const listeners = new Set<() => void>()

export function keepMarksDone(done: MarksDone | null): void {
  marksDone = done
  for (const listener of listeners) listener()
}

function subscribeMarksDone(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMarksDone(forIds: string): MarksDone | null {
  return useSyncExternalStore(subscribeMarksDone, () =>
    marksDone?.forIds === forIds ? marksDone : null,
  )
}
