import type { QueryClient } from '@tanstack/react-query'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { TwinSettings } from './cueTwins'
import { restoreGridReview, surcoSavesGrid } from './gridReviewActions'
import { putGridsBack } from './putGridsBack'
import { dispatchRun, type NotBack, type ReviewStep, reviewRunNow } from './reviewRun'

// entry is the one the track had in To review when the review reached it: added again, it also
// takes back the acceptance a Leave wrote. A track skipped by the put back keeps its decision:
// the DJ changed it in the program since, and the entry would tell a grid it no longer has.
// notListed: the grid is back, and only To review could not be written.
export async function undoDecision(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  step: ReviewStep,
  entry: GridReviewEntry,
): Promise<'undone' | 'notListed' | NotBack> {
  const listedAgain = () =>
    restoreGridReview(client, entry).then(
      () => true,
      (error) => {
        window.api.logError(String(error))
        return false
      },
    )
  if (step.kind === 'left') return (await listedAgain()) ? 'undone' : 'stillLeft'
  if (!step.before) return 'failed'
  const done = surcoSavesGrid(step.contentId)
  try {
    const put = await putGridsBack(client, settings, savable, [step.before])
    if (put.back.includes(step.contentId)) return (await listedAgain()) ? 'undone' : 'notListed'
    return put.skipped.includes(step.contentId) ? 'skipped' : 'failed'
  } finally {
    done()
  }
}

// The run's last decision, taken back from whichever track is on screen, or from none while the
// next one arrives. The last by when the DJ made it: a slow Accept is told after a later decision.
export async function undoLastDecision(
  client: QueryClient,
  settings: TwinSettings,
  savable: (contentId: string) => boolean,
  onNotListed: (label: string) => void,
): Promise<void> {
  const run = reviewRunNow()
  const step = run?.history.toSorted((a, b) => a.at - b.at).at(-1)
  const item = step && run?.queue.find((i) => i.contentId === step.contentId)
  if (!run || !step || !item) return
  dispatchRun({ type: 'undoing' })
  const put = await undoDecision(client, settings, savable, step, item.entry).catch((error) => {
    window.api.logError(String(error))
    return 'failed' as const
  })
  if (put === 'notListed') onNotListed(item.label)
  // The DJ may have closed that review, and started another, by the time the program answers.
  if (reviewRunNow()?.id !== run.id) return
  if (put === 'undone' || put === 'notListed')
    dispatchRun({ type: 'undone', contentId: step.contentId })
  else dispatchRun({ type: 'notBack', why: put })
}
