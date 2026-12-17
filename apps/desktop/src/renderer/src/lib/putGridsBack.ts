import type { QueryClient } from '@tanstack/react-query'
import { type CueDraft, startDraft } from '../../../shared/cueDraft'
import type { WantedCue } from '../../../shared/cueRules'
import { editableGridOf, sameGrid } from '../../../shared/gridEdit'
import { cuesAsLeft, type GridLeft, readsAsLeft } from '../../../shared/gridReview'
import type { QueuedCues, TrackCueRow } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { cueDraftKey, forgetDrafts, type GridBefore, keepDraft, keptDrafts } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { saveCueDrafts } from './saveCueDrafts'

export interface PutBack {
  back: string[]
  skipped: string[]
  failed: boolean
}

// The queue keeps one save per track, so a waiting save that is not exactly Surco's carries
// something of the DJ's too.
const queuedAsLeft = (queued: QueuedCues, left: GridLeft): boolean =>
  queued.grid !== undefined &&
  sameGrid(queued.grid, left.grid) &&
  cuesAsLeft(queued.wanted, left.cues)

// rekordbox answers a save it refuses with a notice and not an error, so a save that resolved
// says nothing: the grid reached the track only if the track reads as saved, or the save waits.
// A save resolves with its apply only started, so the program is let finish first: until then
// a save about to be refused is still in the queue.
// Null when the track could not be read: nobody saw it hold another grid, so whoever asks
// must not take it for changed and throw away the way back.
export function gridTaken(
  client: QueryClient,
  contentId: string,
  left: GridLeft,
): Promise<boolean | null> {
  return saveTaken(client, contentId, left)
}

// The same for a save of the DJ's, which carries a grid only when he moved it. Only the cues
// the program keeps are compared: one that writes no CALLs reads back without them.
export async function saveTaken(
  client: QueryClient,
  contentId: string,
  left: Omit<GridLeft, 'grid'> & { grid: GridLeft['grid'] | null },
  stored: (c: { kind: number }) => boolean = () => true,
): Promise<boolean | null> {
  try {
    await window.api.cues.settle(contentId)
    const [read, queued] = await Promise.all([
      client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 }),
      client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 }),
    ])
    const grid = left.grid
    const cues = left.cues.filter(stored)
    const waiting = queued && { ...queued, wanted: queued.wanted.filter(stored) }
    const now = read && { ...read, cues: read.cues.filter(stored) }
    if (grid === null) {
      if (waiting && cuesAsLeft(waiting.wanted, cues)) return true
      return now == null ? null : cuesAsLeft(now.cues, cues)
    }
    if (waiting && queuedAsLeft(waiting, { grid, cues })) return true
    return now == null ? null : readsAsLeft(now, { grid, cues })
  } catch {
    return null
  }
}

// The program gave the saved cues ids of its own, so each cue as it reads now goes back to
// where its like sat before: Auto moves no cue past half a beat, so the nearest one is it.
function cuesBack(now: TrackCueRow[], before: GridBefore['cues']): WantedCue[] | null {
  if (now.length !== before.length) return null
  const left = [...before]
  const back: WantedCue[] = []
  for (const { id, ms, kind, color } of now) {
    const like = left
      .filter((c) => c.kind === kind)
      .reduce<(typeof left)[number] | null>(
        (a, c) => (a && Math.abs(a.ms - ms) <= Math.abs(c.ms - ms) ? a : c),
        null,
      )
    if (!like) return null
    left.splice(left.indexOf(like), 1)
    back.push({ id, ms: like.ms, kind, color })
  }
  return back
}

// Puts the grids and the cues back as they were, in one save. Only on a track that still
// holds what Surco saved and nothing waiting: anything else there is the DJ's later work,
// and it is told apart as skipped instead of written over.
// It never rejects: a read or the queue failing half way is told as failed, with no way back
// left behind as a draft, and with the saves already taken out of the queue still as back.
export async function putGridsBack(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  items: GridBefore[],
): Promise<PutBack> {
  const back: string[] = []
  const skipped: string[] = []
  const made = new Map<string, CueDraft>()
  // A way back left as a draft would read as the DJ's own edit and go with their next save.
  const failed = (): PutBack => {
    const mine = keptDrafts().filter((d) => made.get(d.contentId) === d.draft)
    forgetDrafts(mine.map((d) => d.contentId))
    return { back, skipped, failed: true }
  }
  let broke = false
  try {
    await draftWaysBack(client, items, { back, skipped, made })
  } catch (error) {
    window.api.logError(String(error))
    broke = true
  }
  if (back.length > 0) await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  if (broke) return failed()
  if (made.size === 0) return { back, skipped, failed: false }
  // Not the DJ's answer to the suggested cues: they decided nothing about them here.
  // It writes back what the program held, so main lets it through even on another audio.
  const done = await saveCueDrafts(client, settings, (id) => made.has(id), savable, {
    answered: false,
    restores: true,
  }).catch(() => null)
  if (!done?.ok) return failed()
  const written = done.mine.map((r) => r.contentId)
  await Promise.all(
    written.map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
  // A resolved save is not a grid put back: only a track seen holding the old one counts.
  // The rest keep their entry, for the way back to be tried again.
  const before = new Map(items.map((item) => [item.contentId, item]))
  const taken = await Promise.all(
    written.map(async (id) => {
      const was = before.get(id)
      return was
        ? (await gridTaken(client, id, { grid: was.grid, cues: was.cues })) === true
        : false
    }),
  )
  const went = written.filter((_, i) => taken[i])
  return { back: [...back, ...went], skipped, failed: went.length < written.length }
}

async function draftWaysBack(
  client: QueryClient,
  items: GridBefore[],
  { back, skipped, made }: { back: string[]; skipped: string[]; made: Map<string, CueDraft> },
): Promise<void> {
  const edited = new Set(keptDrafts().map((d) => d.contentId))
  for (const item of items) {
    const { contentId, left } = item
    if (edited.has(contentId)) {
      skipped.push(contentId)
      continue
    }
    const queued = await client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
    if (queued !== null) {
      if (queuedAsLeft(queued, left)) {
        // Still waiting for the program to close: taking the save out of the queue is the undo.
        await window.api.cues.undo(contentId)
        back.push(contentId)
      } else skipped.push(contentId)
      continue
    }
    const read = await client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 })
    const cues = read && readsAsLeft(read, left) ? cuesBack(read.cues, item.cues) : null
    if (!read || !cues) {
      skipped.push(contentId)
      continue
    }
    const draft = startDraft(
      cues,
      item.flowId,
      read.cues.filter((c) => c.loop).map((c) => c.id),
      item.grid,
      read.gridFingerprint,
      editableGridOf(read.grid),
    )
    keepDraft(contentId, cueDraftKey(contentId, read.fingerprint, null), draft, {
      path: item.path,
      label: item.label,
      fingerprint: read.fingerprint,
    })
    made.set(contentId, draft)
  }
}
