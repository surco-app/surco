import { type CueDraft, draftGridEdited } from '../../../shared/cueDraft'
import type { SaveCuesRequest } from '../../../shared/types'
import { gridAdjusts } from './cueSession'
import { type CollectionSettings, collectionOf } from './gridCollection'

// A grid the DJ moved in Surco: changed against the grid his draft opened on, and not the fit
// the batch kept there untouched. A request only carries a grid that differs from the
// program's, which is also so of a cues-only save over a grid Auto has waiting in the queue.
export function movedByHand(contentId: string, draft: CueDraft | undefined): boolean {
  if (!draft || !draftGridEdited(draft)) return false
  const adjust = gridAdjusts().get(contentId)
  return !(adjust?.kind === 'adjusted' && adjust.after === draft)
}

// Marks each request whose grid the DJ moved, for main to take that grid as his review once
// the program has written it (handGridReview.ts). `draftOf` gives the draft a request was
// built from, for the tracks the DJ answers with this save only.
export function markHandGrids(
  reqs: SaveCuesRequest[],
  settings: CollectionSettings,
  draftOf: (contentId: string) => CueDraft | undefined,
): SaveCuesRequest[] {
  return reqs.map((r) =>
    r.grid && movedByHand(r.contentId, draftOf(r.contentId))
      ? { ...r, handGridIn: collectionOf(settings, r.contentId) }
      : r,
  )
}
