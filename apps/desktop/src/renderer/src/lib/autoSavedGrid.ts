import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { type GridBefore, onCueSessionReset } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { type Adjusted, restoreGridReview, surcoSavesGrid } from './gridReviewActions'
import { type PutBack, putGridsBack } from './putGridsBack'

// A save leaves the editor no step to undo, so the way back from a grid Auto saved by itself is
// kept here, for the last track only, and for as long as it is the track's last save.
// review is the entry the track had in To review before Auto saved over a grid Surco had
// adjusted: taken back, the track holds that grid again and the entry has to say so.
export type AutoSavedGrid = GridBefore & { review?: Adjusted }

let kept: AutoSavedGrid | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const listener of listeners) listener()
}

export function keepAutoSavedGrid(saved: AutoSavedGrid): void {
  kept = saved
  tell()
}

export function forgetAutoSavedGrid(contentId?: string): void {
  if (!kept || (contentId !== undefined && kept.contentId !== contentId)) return
  kept = null
  tell()
}

// Saved again since, by the DJ or by any other way, the track holds work newer than what Auto
// saved: taken back then, the old grid would be written over it. While such a save is under way
// the way back is held, as it may yet write; it goes once one of them wrote the track, and
// comes back when none did, the track still holding what Auto saved. Not this undo's own
// save, whose way back stays for a save that failed to be tried again.
let undoing: AutoSavedGrid | null = null
const held = new Map<string, number>()
const wroteOver = new Set<string>()
export function savingOverAutoSavedGrid(contentIds: string[]): (written: string[]) => void {
  if (!kept || kept === undoing || !contentIds.includes(kept.contentId)) return () => {}
  const contentId = kept.contentId
  held.set(contentId, (held.get(contentId) ?? 0) + 1)
  tell()
  let settled = false
  return (written) => {
    if (settled) return
    settled = true
    if (written.includes(contentId)) wroteOver.add(contentId)
    const left = (held.get(contentId) ?? 1) - 1
    if (left > 0) {
      held.set(contentId, left)
      return
    }
    held.delete(contentId)
    if (wroteOver.delete(contentId)) forgetAutoSavedGrid(contentId)
    tell()
  }
}

export function useAutoSavedGrid(contentId: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => kept?.contentId === contentId && !held.has(contentId),
  )
}

// What the session knew about this track goes with it: the id names another track in the
// next collection.
onCueSessionReset(() => forgetAutoSavedGrid())

// The way back stays while the track did not go back, so a failed save can be tried again.
// Not so for a track skipped: it no longer holds what Auto saved, so this way back will never
// apply, and kept it would leave the undo doing nothing for ever.
export async function undoAutoSavedGrid(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
): Promise<PutBack> {
  const saved = kept
  if (!saved || held.has(saved.contentId)) return { back: [], skipped: [], failed: false }
  const done = surcoSavesGrid(saved.contentId)
  undoing = saved
  try {
    const put = await putGridsBack(client, settings, savable, [saved])
    if (put.back.includes(saved.contentId) && saved.review)
      await restoreGridReview(client, saved.review)
    if (put.back.includes(saved.contentId) || put.skipped.includes(saved.contentId))
      forgetAutoSavedGrid(saved.contentId)
    return put
  } finally {
    undoing = null
    done()
  }
}
