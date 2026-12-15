import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { startDraft } from '../../../shared/cueDraft'
import type { WantedCue } from '../../../shared/cueRules'
import { editableGridOf } from '../../../shared/gridEdit'
import type { TrackCueRow } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { cueDraftKey, type GridBefore, keepDraft } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { saveCueDrafts } from './saveCueDrafts'

// A save leaves the editor no step to undo, so the way back from a grid Auto saved by itself is
// kept here, for the last track only: it is the DJ's newest action.
export type AutoSavedGrid = GridBefore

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

export function useAutoSavedGrid(contentId: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => kept?.contentId === contentId,
  )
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

// Puts the grids and the cues back as they were and saves them, in one write. A track that no
// longer reads as Surco left it is skipped, so nothing of a later change is written over. False
// when the save did not go through or no track could be put back.
export async function saveGridsBack(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  saved: GridBefore[],
): Promise<boolean> {
  const back = new Set<string>()
  let queuedBack = false
  for (const was of saved) {
    const { contentId } = was
    const queued = await client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
    if (queued !== null) {
      // Still waiting for the program to close: taking the save out of the queue is the undo.
      await window.api.cues.undo(contentId)
      queuedBack = true
      continue
    }
    const read = await client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 })
    const cues = read && cuesBack(read.cues, was.cues)
    if (!read || !cues) continue
    keepDraft(
      contentId,
      cueDraftKey(contentId, read.fingerprint, null),
      startDraft(
        cues,
        was.flowId,
        read.cues.filter((c) => c.loop).map((c) => c.id),
        was.grid,
        read.gridFingerprint,
        editableGridOf(read.grid),
      ),
      { path: was.path, label: was.label, fingerprint: read.fingerprint },
    )
    back.add(contentId)
  }
  if (queuedBack) await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  if (back.size === 0) return queuedBack
  const done = await saveCueDrafts(client, settings, (id) => back.has(id), savable)
  if (!done?.ok) return false
  await Promise.all(
    [...back].map((id) => client.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })),
  )
  return true
}

export async function undoAutoSavedGrid(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
): Promise<boolean> {
  const saved = kept
  if (!saved) return false
  forgetAutoSavedGrid()
  return saveGridsBack(client, settings, savable, [saved])
}
