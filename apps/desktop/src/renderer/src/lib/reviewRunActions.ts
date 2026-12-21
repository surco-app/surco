import type { QueryClient } from '@tanstack/react-query'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TwinSettings } from './cueTwins'
import { restoreGridReview, surcoSavesGrid } from './gridReviewActions'
import { putGridsBack } from './putGridsBack'
import type { ReviewStep } from './reviewRun'

// entry is the one the track had in To review when the review reached it: added again, it also
// takes back the acceptance a Leave wrote. A track skipped by the put back keeps its decision:
// the DJ changed it in the program since, and the entry would tell a grid it no longer has.
export async function undoDecision(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  step: ReviewStep,
  entry: GridReviewEntry,
): Promise<'undone' | 'skipped' | 'failed'> {
  if (step.kind === 'left') {
    await restoreGridReview(client, entry)
    return 'undone'
  }
  if (!step.before) return 'failed'
  const done = surcoSavesGrid(step.contentId)
  try {
    const put = await putGridsBack(client, settings, savable, [step.before])
    if (put.back.includes(step.contentId)) {
      await restoreGridReview(client, entry)
      return 'undone'
    }
    return put.skipped.includes(step.contentId) ? 'skipped' : 'failed'
  } finally {
    done()
  }
}
