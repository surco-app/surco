import { type GridReviews, gridRefOf } from '../shared/gridReview'
import type { SaveCuesRequest } from '../shared/types'
import type { GridReviewStore } from './gridReviewStore'
import type { BatchResult, QueueOp } from './rekordboxQueueOps'

// Relocated by nothing, a save moves nothing and writes no wave.
export const relocatedSave = (req: Pick<SaveCuesRequest, 'relocated'>): boolean =>
  (req.relocated?.length ?? 0) > 0

export function answersOf(reviews: GridReviews, contentId: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(reviews.audioReviewed ?? {}).filter(
      ([key]) => gridRefOf(key).contentId === contentId,
    ),
  )
}

// The page answers a relocated save on its track's audio as soon as the program takes it, while
// it still waits in the queue for rekordbox to close. Undone, discarded or refused, the save
// never moved the cues nor wrote today's wave: left answered, Surco would mark and batch the
// track on an analysis that still sits off the file. Only the answers the save gave go, those
// the track did not hold as they are before it.
export function takeBackAnswers(
  ops: QueueOp[],
  store: Pick<GridReviewStore, 'list' | 'forgetAudio'>,
): boolean {
  const given = ops.flatMap((op) => {
    if (op.kind !== 'cues' || !relocatedSave(op)) return []
    const before = op.answeredBefore ?? {}
    return Object.entries(answersOf(store.list(), op.contentId))
      .filter(([key, audio]) => before[key] !== audio)
      .map(([key]) => gridRefOf(key))
  })
  return given.length > 0 && store.forgetAudio(given)
}

// A batch refused whole leaves its saves queued for the next close, their answers with them.
export function takeBackUnapplied(
  ops: QueueOp[],
  result: BatchResult,
  store: Pick<GridReviewStore, 'list' | 'forgetAudio'>,
): boolean {
  const told = result.ok ? result.outcomes : (result.written ?? [])
  const unapplied = new Set(told.filter((o) => !o.applied).map((o) => o.id))
  return takeBackAnswers(
    ops.filter((op) => unapplied.has(op.id)),
    store,
  )
}
