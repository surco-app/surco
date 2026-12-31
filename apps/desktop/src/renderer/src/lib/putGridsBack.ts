import type { QueryClient } from '@tanstack/react-query'
import { type CueDraft, startDraft } from '../../../shared/cueDraft'
import type { WantedCue } from '../../../shared/cueRules'
import { editableGridOf } from '../../../shared/gridEdit'
import { type GridLeft, readsAsLeft } from '../../../shared/gridReview'
import type { TrackCueRow } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { withinAnswerLimit } from './answerLimit'
import { savingOverAutoSavedGrid } from './autoSavedGrid'
import { cueDraftKey, forgetDrafts, type GridBefore, keepDraft, keptDrafts } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { hearQueueAnswer } from './hearQueueAnswer'
import { saveCueDrafts } from './saveCueDrafts'
import { queuedAsLeft, saveTaken } from './saveTaken'

export interface PutBack {
  back: string[]
  skipped: string[]
  failed: boolean
  // The grids went back and To review was not written: it goes on listing that many tracks, or
  // does not list again the one it had.
  stillListed?: number
  notListed?: true
}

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
// Undos wait for one another, so a read that is not answered in time is told as failed too. What
// it writes is waited for to the end.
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
  // Not awaited: it waits for whatever is on screen to read again, and nothing here needs that.
  if (back.length > 0) void client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  if (broke) return failed()
  if (made.size === 0) return { back, skipped, failed: false }
  const answers = new Map(
    items
      .filter(({ contentId }) => made.has(contentId))
      .map(({ contentId, path }) => [contentId, hearQueueAnswer(contentId, path)]),
  )
  // Not the DJ's answer to the suggested cues: they decided nothing about them here.
  // It writes back what the program held, so main lets it through even on another audio.
  const done = await saveCueDrafts(client, settings, (id) => made.has(id), savable, {
    answered: false,
    restores: true,
    reading: withinAnswerLimit,
  }).catch(() => null)
  const written = done?.ok ? done.mine.map((r) => r.contentId) : []
  for (const [id, stopHearing] of answers) if (!written.includes(id)) stopHearing()
  if (!done?.ok) return failed()
  // A resolved save is not a grid put back: only a track seen holding the old one counts.
  // The rest keep their entry, for the way back to be tried again. When the track cannot be read, or
  // not in time, only a save still waiting or one the program says it wrote counts: one it turned
  // down is out of the queue with no error, and told as back it would lose its way back with the
  // grid still there.
  const before = new Map(items.map((item) => [item.contentId, item]))
  const taken = await Promise.all(
    written.map(async (id) => {
      const was = before.get(id)
      const answer = answers.get(id)
      if (!was || !answer) return false
      // The save resolves with the program still writing, and that has no limit. The reads do.
      await window.api.cues.settle(id).catch(() => {})
      const wrote = answer() === 'written'
      // Drops a read from before the write that is still going, which the one below would join.
      void client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })
      const left = { grid: was.grid, cues: was.cues }
      const went = gridTaken(client, id, left).then((took) => took ?? wrote)
      return withinAnswerLimit(went, () => wrote)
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
    const queued = await withinAnswerLimit(
      client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 }),
    )
    if (queued !== null) {
      if (queuedAsLeft(queued, left)) {
        // Still waiting for the program to close: taking the save out of the queue is the undo.
        const wroteOver = savingOverAutoSavedGrid([contentId])
        try {
          await window.api.cues.undo(contentId)
        } catch (error) {
          wroteOver([])
          throw error
        }
        wroteOver([contentId])
        back.push(contentId)
      } else skipped.push(contentId)
      continue
    }
    const read = await withinAnswerLimit(
      client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 }),
    )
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
