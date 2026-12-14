import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { startDraft } from '../../../shared/cueDraft'
import type { WantedCue } from '../../../shared/cueRules'
import { type EditableGrid, editableGridOf } from '../../../shared/gridEdit'
import type { TrackCueRow } from '../../../shared/types'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { cueDraftKey, keepDraft } from './cueSession'
import type { TwinSettings } from './cueTwins'
import { saveCueDrafts } from './saveCueDrafts'

// The grid and cues a track had before Auto saved over them with nobody pressing Save. A save
// leaves the editor no step to undo, so the way back is kept here, for the last track only:
// it is the DJ's newest action.
export interface AutoSavedGrid {
  contentId: string
  path: string
  label: string
  flowId: string
  grid: EditableGrid
  cues: Pick<TrackCueRow, 'ms' | 'kind' | 'color'>[]
}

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
function cuesBack(now: TrackCueRow[], before: AutoSavedGrid['cues']): WantedCue[] | null {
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

// Puts the grid and the cues back as they were and saves them. False when the track no longer
// reads as Auto left it, so nothing of a later change is written over.
export async function undoAutoSavedGrid(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
): Promise<boolean> {
  const saved = kept
  if (!saved) return false
  forgetAutoSavedGrid()
  const { contentId } = saved
  const queued = await client.fetchQuery({ ...queuedCuesQuery(contentId), staleTime: 0 })
  if (queued !== null) {
    // Still waiting for the program to close: taking the save out of the queue is the undo.
    await window.api.cues.undo(contentId)
    await client.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
    return true
  }
  const read = await client.fetchQuery({ ...trackCuesQuery(contentId), staleTime: 0 })
  const cues = read && cuesBack(read.cues, saved.cues)
  if (!read || !cues) return false
  keepDraft(
    contentId,
    cueDraftKey(contentId, read.fingerprint, null),
    startDraft(
      cues,
      saved.flowId,
      read.cues.filter((c) => c.loop).map((c) => c.id),
      saved.grid,
      read.gridFingerprint,
      editableGridOf(read.grid),
    ),
    { path: saved.path, label: saved.label, fingerprint: read.fingerprint },
  )
  const done = await saveCueDrafts(client, settings, (id) => id === contentId, savable)
  if (!done?.ok) return false
  await client.invalidateQueries({ queryKey: trackCuesQuery(contentId).queryKey })
  return true
}
