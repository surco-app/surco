import log from 'electron-log/main'
import { beatsAsLeft, type GridRef } from '../shared/gridReview'
import type { QueueApply } from './rekordboxQueue'

export interface HandGridReviewDeps {
  read: (contentId: string) => Promise<{
    grid: { ms: number; beat: number }[]
    gridFingerprint: string
  } | null>
  accept: (ref: GridRef, gridFingerprint: string) => boolean
  changed: () => void
}

// A grid the DJ moved and saved himself is his review of it, so the next batch does not lay
// its own fit over it. Recorded here, where every write of a program's queue ends, because a
// save waits there for as long as the program stays open. Taken as the track reads after the
// write, and only if it reads as the grid he saved: the fingerprint is the program's, beat by
// beat as it rounded them.
export function createHandGridReview(
  deps: HandGridReviewDeps,
): (result: QueueApply | 'threw') => Promise<void> {
  return async (result) => {
    if (result === 'threw' || result.status !== 'applied' || !result.handGrids) return
    let accepted = false
    for (const { ref, grid } of result.handGrids) {
      const read = await deps.read(ref.contentId).catch((err) => {
        log.warn(`hand-saved grid of ${ref.contentId} unreadable after the write: ${String(err)}`)
        return null
      })
      if (read && beatsAsLeft(read.grid, grid) && deps.accept(ref, read.gridFingerprint))
        accepted = true
    }
    if (accepted) deps.changed()
  }
}
