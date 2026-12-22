import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { gridFingerprintOf } from '../hooks/useGridChecks'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import type { AutoMarkTarget } from './cueAutoMark'
import {
  adjustGrids,
  type GridBatchSettings,
  keepGridAsides,
  saveAdjustedGrids,
} from './cueGridBatch'
import { gridAdjusts, onCueSessionReset } from './cueSession'
import type { TwinSettings } from './cueTwins'

export interface GridBatchRun {
  index: number
  total: number
  label: string
  // The tracks it walks: what it does to each is told once it is over, so none shows a
  // state of the run on the way (a draft it is about to save, a save not yet in To review).
  ids: ReadonlySet<string>
}

// What an action of the block answers with, for the lines under its rows.
export interface GridActionResult {
  failed: boolean
  // Tracks left as they are because the DJ changed them since.
  skipped?: number
  // Grids saved in the program whose entry To review could not keep.
  notListed?: number
}

// Kept here and not in the block: the block mounts anew every time the selection is left and
// come back to, and a batch off a NAS goes on for minutes meanwhile.
let run: GridBatchRun | null = null
let running: Promise<{ saved: boolean | null }> | null = null
// The block's other actions (undo, save, way back, reviewed) are kept here for the same
// reason: told by the block alone, one mounted anew would start a second on top of the first.
let acting: Promise<void> | null = null
// Beside the run for the same reason: a save that fails after the block was left would be
// told to a block that is no longer there.
let saveFailed = false
let notListed = 0
let notBack = 0
// What the batch heard of the tracks it left as they were, on the grid it heard them on. The
// list's quicker reading can still see that grid off the beats: counted by it, the block went on
// offering Cuadrar for those tracks, and every press heard them the same and did nothing.
let leftAs: ReadonlyMap<string, { kind: 'fine' | 'unmeasured'; on: string | undefined }> = new Map()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function tell(next: GridBatchRun | null): void {
  run = next
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// What the last run said is about tracks of the collection that was open.
onCueSessionReset(() => {
  leftAs = new Map()
  saveFailed = false
  notListed = 0
  notBack = 0
  notify()
})

export function useGridSaveFailed(): boolean {
  return useSyncExternalStore(subscribe, () => saveFailed)
}

export function useGridNotListed(): number {
  return useSyncExternalStore(subscribe, () => notListed)
}

export function useGridNotBack(): number {
  return useSyncExternalStore(subscribe, () => notBack)
}

// What the last batch over the track said of it, while the grid is still the one it heard.
export function batchLeftAs(
  contentId: string,
  on: string | undefined,
): 'fine' | 'unmeasured' | null {
  const left = leftAs.get(contentId)
  return left && left.on === on ? left.kind : null
}

function keepLeftAs(targets: AutoMarkTarget[]): void {
  const next = new Map(leftAs)
  for (const { contentId } of targets) {
    const adjust = gridAdjusts().get(contentId)
    if (adjust?.kind === 'fine' || adjust?.kind === 'unmeasured')
      next.set(contentId, { kind: adjust.kind, on: gridFingerprintOf(contentId) })
    else next.delete(contentId)
  }
  leftAs = next
}

export function useGridBatchRun(): GridBatchRun | null {
  return useSyncExternalStore(subscribe, () => run)
}

// True while a batch or any action of the block goes on: every control waits for it.
export function useGridBatchBusy(): boolean {
  return useSyncExternalStore(subscribe, () => run !== null || acting !== null)
}

// Adjusts and then saves what it adjusted. One thing at a time: called while a run or an
// action goes on, it answers with that one, since a second would adjust and save the same
// tracks on top of the first.
// It never rejects: the block that started it may be gone, so a run that breaks is logged
// and told as a save that failed.
export function runGridBatch(
  client: QueryClient,
  targets: AutoMarkTarget[],
  settings: GridBatchSettings & TwinSettings,
): Promise<{ saved: boolean | null }> {
  if (running) return running
  if (acting) return acting.then(() => ({ saved: null }))
  if (targets.length === 0) return Promise.resolve({ saved: null })
  const total = targets.length
  const ids = new Set(targets.map((t) => t.contentId))
  saveFailed = false
  notListed = 0
  notBack = 0
  tell({ index: 0, total, label: targets[0].label, ids })
  const mine = (async () => {
    try {
      await adjustGrids(client, targets, settings, (index, target) =>
        tell({ index, total, label: target.label, ids }),
      )
      keepLeftAs(targets)
      const at = Date.now()
      await keepGridAsides(targets, settings, at)
      const done = await saveAdjustedGrids(client, targets, settings, 'untouched', at)
      saveFailed = done.saved === false
      notListed = done.notListed
      return { saved: done.saved }
    } catch (error) {
      window.api.logError(String(error))
      saveFailed = true
      return { saved: false }
    } finally {
      // What it saved is told by its entries in To review, read again here before the run
      // ends: the store's word that they changed comes later, and until then the tracks it
      // saved read as off the beats again.
      await client
        .fetchQuery({ ...gridReviewsQuery, staleTime: 0 })
        .catch((error) => window.api.logError(String(error)))
      running = null
      tell(null)
    }
  })()
  running = mine
  return mine
}

// Runs one action of the block. While a batch or another action goes on it starts nothing
// and answers with the one in flight. It never rejects, for the same reason as the batch.
export function runGridAction(action: () => Promise<GridActionResult>): Promise<void> {
  if (acting) return acting
  if (running) return running.then(() => {})
  const mine = (async () => {
    try {
      const done = await action()
      saveFailed = done.failed
      notBack = done.skipped ?? 0
      if (done.notListed !== undefined) notListed = done.notListed
    } catch (error) {
      window.api.logError(String(error))
      saveFailed = true
    } finally {
      acting = null
      notify()
    }
  })()
  acting = mine
  notify()
  return mine
}
