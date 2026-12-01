import type { LibraryRemoveOutcome } from '../shared/types'
import type { Activity } from './activity'
import { toNmlLocation } from './ffmpeg'
import type { LibraryRepointResult } from './libraryRepointFlush'
import type { NmlLocation } from './traktorNml'
import { logKeptOpen, TRAKTOR_SYNC_SKIP_KEYS } from './traktorSyncFlush'

export const REMOVAL_WRITTEN_KEY = 'activity.musicRemovalWritten'

const LANDED = new Set<LibraryRemoveOutcome>(['removed', 'unlisted'])

function resultOf(outcome: LibraryRemoveOutcome, runningReason: string): LibraryRepointResult {
  if (LANDED.has(outcome)) return { written: true }
  if (outcome === 'none') return { written: false, reason: 'no-match' }
  // The writer only reports why it refused as 'skipped' or 'failed'; the shared flush needs a
  // reason to stop at, and an app left open is the one a skip almost always means.
  return { written: false, reason: outcome === 'skipped' ? runningReason : 'write-failed' }
}

// The shared library flush owns the prompt to close the app and the Activity row; this keeps
// what the writer said about each file. A flush that never ran the writer (the app left open,
// the user declining, the collection missing) leaves every file skipped.
export async function removalOutcomes(
  paths: string[],
  runningReason: string,
  flush: (
    run: (path: string, list: string[]) => Promise<LibraryRepointResult[]>,
  ) => Promise<unknown>,
  write: (path: string, list: string[]) => Promise<LibraryRemoveOutcome[]>,
): Promise<LibraryRemoveOutcome[]> {
  let outcomes: LibraryRemoveOutcome[] = paths.map(() => 'skipped')
  await flush(async (path, list) => {
    outcomes = await write(path, list)
    return outcomes.map((o) => resultOf(o, runningReason))
  })
  return outcomes
}

export interface TraktorRemovalDeps {
  nmlPath: string
  ensureTraktorClosed: () => Promise<boolean>
  showBlockedDialog: () => void
  track: Activity['track']
  remove: (
    nmlPath: string,
    locs: NmlLocation[],
  ) => Promise<{
    written: boolean
    reason?: keyof typeof TRAKTOR_SYNC_SKIP_KEYS
    outcomes: LibraryRemoveOutcome[]
  }>
}

export async function traktorRemovalStep(
  paths: string[],
  deps: TraktorRemovalDeps,
): Promise<LibraryRemoveOutcome[]> {
  if (!(await deps.ensureTraktorClosed())) {
    deps.showBlockedDialog()
    await logKeptOpen(deps.track)
    return paths.map(() => 'skipped')
  }
  const result = await deps.track(
    'export',
    'activity.traktorSync',
    () => deps.remove(deps.nmlPath, paths.map(toNmlLocation)),
    {
      summary: (r: Awaited<ReturnType<TraktorRemovalDeps['remove']>>) => {
        if (r.written)
          return {
            detailKey: REMOVAL_WRITTEN_KEY,
            detailParams: { count: r.outcomes.filter((o) => o === 'removed').length },
          }
        return { detailKey: TRAKTOR_SYNC_SKIP_KEYS[r.reason ?? 'no-matches'] }
      },
    },
  )
  return result.outcomes
}

export async function virtualdjRemovalStep(
  paths: string[],
  deps: {
    ensureClosed: () => Promise<boolean>
    track: Activity['track']
    remove: (paths: string[]) => Promise<LibraryRemoveOutcome[]>
  },
): Promise<LibraryRemoveOutcome[]> {
  if (!(await deps.ensureClosed())) {
    await deps.track('export', 'activity.virtualdjSync', async () => undefined, {
      summary: () => ({ detailKey: 'activity.virtualdjSyncRunning', status: 'warn' as const }),
    })
    return paths.map(() => 'skipped')
  }
  return deps.track('export', 'activity.virtualdjSync', () => deps.remove(paths), {
    summary: (outcomes: LibraryRemoveOutcome[]) => {
      const removed = outcomes.filter((o) => o === 'removed').length
      if (removed > 0) return { detailKey: REMOVAL_WRITTEN_KEY, detailParams: { count: removed } }
      if (outcomes.includes('skipped'))
        return { detailKey: 'activity.virtualdjSyncRunning', status: 'warn' as const }
      if (outcomes.includes('failed'))
        return { detailKey: 'activity.virtualdjSyncBackupFailed', status: 'warn' as const }
      return { detailKey: 'activity.virtualdjSyncNothing' }
    },
  })
}
