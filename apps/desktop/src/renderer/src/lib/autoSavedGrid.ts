import type { QueryClient } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { type GridReviewEntry, gridReviewKey } from '../../../shared/gridReview'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { nextStepAt } from './actionUndo'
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
// On the clock of actionUndo: when it was saved, for ⌘Z to go in order.
let keptAt = 0
// Taken back, the save can be made again with ⌘⇧Z: redo writes the grid Auto saved over what the
// undo left, by the same way and checks, and review is the entry Auto's save left in To review.
// It goes as the way back goes, and with any edit of the track's draft, as a redo does.
// at is when it was taken back, on the same clock, for the redo to go in order too.
type Undone = { saved: AutoSavedGrid; redo: GridBefore; review?: GridReviewEntry; at: number }
let undone: Undone | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const listener of listeners) listener()
}
const lastOn = () => kept?.contentId ?? undone?.saved.contentId

export function keepAutoSavedGrid(saved: AutoSavedGrid, at = nextStepAt()): void {
  kept = saved
  keptAt = at
  undone = null
  tell()
}

// Laid and sent to the program, which may still turn it down. at is when it was laid: ⌘Z counts the
// grid from then on, whatever the DJ does before the program answers.
type Unanswered = { at: number; answered: Promise<void> }
const unanswered = new Map<string, Unanswered>()

export const unansweredAutoSave = (contentId: string): Unanswered | undefined =>
  unanswered.get(contentId)

export function keepAutoSavedGridOnceTaken(
  contentId: string,
  at: number,
  save: Promise<AutoSavedGrid | null>,
): Promise<void> {
  const answered = save
    .finally(() => unanswered.delete(contentId))
    .then((saved) => {
      if (saved) keepAutoSavedGrid(saved, at)
    })
  unanswered.set(contentId, { at, answered })
  return answered
}

export function forgetAutoSavedGrid(contentId?: string): void {
  const on = lastOn()
  if (on === undefined || (contentId !== undefined && on !== contentId)) return
  kept = null
  undone = null
  tell()
}

export function forgetUndoneAutoSavedGrid(contentId: string): void {
  if (undone?.saved.contentId === contentId) forgetAutoSavedGrid(contentId)
}

// Saved again since, by the DJ or by any other way, the track holds work newer than what Auto
// saved: taken back then, the old grid would be written over it. While such a save is under way
// the way back is held, as it may yet write; it goes once one of them wrote the track, and
// comes back when none did, the track still holding what Auto saved. Not this undo's own
// save, whose way back stays for a save that failed to be tried again. The redo goes and is
// held the same way, and stays through its own save too: the program may yet refuse it.
let undoing: AutoSavedGrid | null = null
let redoing: Undone | null = null
const held = new Map<string, number>()
const wroteOver = new Set<string>()
export function savingOverAutoSavedGrid(contentIds: string[]): (written: string[]) => void {
  const contentId = lastOn()
  if (
    contentId === undefined ||
    (kept !== null && kept === undoing) ||
    (undone !== null && undone === redoing) ||
    !contentIds.includes(contentId)
  )
    return () => {}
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

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const autoSavedAt = (contentId: string): number | undefined =>
  kept?.contentId === contentId && !held.has(contentId) ? keptAt : undefined

export function useAutoSavedGrid(contentId: string): boolean {
  return useSyncExternalStore(subscribe, () => autoSavedAt(contentId) !== undefined)
}

export const autoSaveUndoneAt = (contentId: string): number | undefined =>
  undone?.saved.contentId === contentId && !held.has(contentId) ? undone.at : undefined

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
    const back = put.back.includes(saved.contentId)
    const review = back && saved.review ? await reviewNow(client, saved.review) : undefined
    if (back && saved.review) await restoreGridReview(client, saved.review)
    // Cuadrar may have saved another track meanwhile: the way back is that one's now, and a
    // redo left here beside it would never be forgotten.
    const last = kept === saved
    if (back || put.skipped.includes(saved.contentId)) forgetAutoSavedGrid(saved.contentId)
    if (back && last) {
      undone = { saved, redo: redoOf(saved), review, at: nextStepAt() }
      tell()
    }
    return put
  } finally {
    undoing = null
    done()
  }
}

// The save counts as made again at `at`, when the DJ pressed.
export async function redoAutoSavedGrid(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  at?: number,
): Promise<PutBack> {
  const was = undone
  if (!was || held.has(was.saved.contentId)) return { back: [], skipped: [], failed: false }
  const { contentId } = was.saved
  const done = surcoSavesGrid(contentId)
  redoing = was
  try {
    const put = await putGridsBack(client, settings, savable, [was.redo])
    const last = undone === was
    if (put.back.includes(contentId)) {
      // Kept before the entry is given back: the track holds Cuadrar's grid by now, whatever
      // comes of To review.
      if (last) keepAutoSavedGrid(was.saved, at)
      if (was.review) await restoreGridReview(client, was.review)
    } else if (last && put.skipped.includes(contentId)) forgetAutoSavedGrid(contentId)
    return put
  } finally {
    redoing = null
    done()
  }
}

// The way back takes each cue's colour from the track as it reads, so the cues Auto left need none.
const redoOf = (saved: AutoSavedGrid): GridBefore => ({
  contentId: saved.contentId,
  path: saved.path,
  label: saved.label,
  flowId: saved.flowId,
  grid: saved.left.grid,
  cues: saved.left.cues.map((c) => ({ ...c, color: null })),
  left: { grid: saved.grid, cues: saved.cues.map(({ ms, kind }) => ({ ms, kind })) },
})

const reviewNow = async (
  client: QueryClient,
  entry: GridReviewEntry,
): Promise<GridReviewEntry | undefined> => {
  const stored = await client.fetchQuery({ ...gridReviewsQuery, staleTime: 0 }).catch(() => null)
  return stored?.entries.find((e) => gridReviewKey(e) === gridReviewKey(entry))
}
