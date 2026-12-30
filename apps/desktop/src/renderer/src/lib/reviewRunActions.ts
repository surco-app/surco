import type { QueryClient } from '@tanstack/react-query'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TwinSettings } from './cueTwins'
import { restoreGridReview, surcoSavesGrid } from './gridReviewActions'
import { putGridsBack } from './putGridsBack'
import { dispatchRun, type ReviewStep, reviewRunNow } from './reviewRun'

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

// The run's last decision, taken back from whichever track is on screen, or from none while the
// next one arrives. taken is what the run held when the DJ pressed: a press that waited its turn is
// not for a decision made since. null: there was nothing to take back.
export async function undoLastDecision(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  taken: ReviewStep[],
): Promise<'undone' | 'skipped' | 'failed' | null> {
  const run = reviewRunNow()
  const step = run?.history.at(-1)
  const item = step && run?.queue.find((i) => i.contentId === step.contentId)
  if (!step || !item || !taken.includes(step)) return null
  const put = await undoDecision(client, settings, savable, step, item.entry).catch((error) => {
    window.api.logError(String(error))
    return 'failed' as const
  })
  if (put === 'undone') dispatchRun({ type: 'undone', contentId: step.contentId })
  return put
}
