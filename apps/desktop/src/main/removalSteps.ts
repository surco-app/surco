import type { LibraryRemoveOutcome } from '../shared/types'
import type { Activity } from './activity'
import { SERATO_SKIP_KEYS, VIRTUALDJ_SKIP_KEYS } from './duplicateReplace'
import { toNmlLocation } from './ffmpeg'
import type { LibraryRemoveReport } from './libraryRemoveReport'
import type { FlushResult, LibraryRepointResult } from './libraryRepointFlush'
import type { RemovalStep } from './removeEverywhere'
import type { NmlLocation } from './traktorNml'
import { TRAKTOR_SYNC_SKIP_KEYS } from './traktorSyncFlush'

export const REMOVAL_WRITTEN_KEY = 'activity.musicRemovalWritten'
// rekordbox and Engine DJ keep the track's row, so their Activity row must not say it left.
export const REMOVAL_UNLISTED_KEY = 'activity.musicRemovalUnlisted'

// A library that never had the deleted track has nothing to tell: saying so for every Music tab
// delete is noise, so the row is only opened once the result is known to be worth one. The
// cost is that a row for a real write appears when it ends, not while the writer runs. A
// writer that throws still leaves its error row.
function quietTrack(track: Activity['track'], quiet: (value: never) => boolean): Activity['track'] {
  return async (kind, labelKey, task, opts) => {
    let value: Awaited<ReturnType<typeof task>>
    try {
      value = await task()
    } catch (error) {
      return track(kind, labelKey, () => Promise.reject(error), opts)
    }
    if (quiet(value as never)) return value
    return track(kind, labelKey, async () => value, opts)
  }
}

export function quietWhenAbsent(track: Activity['track']): Activity['track'] {
  return quietTrack(
    track,
    (r: FlushResult) =>
      r.written === 0 &&
      // Turned down by its hold, which the window tells with a row of its own.
      r.skipped.every((s) => s.reason === 'write-unknown') &&
      !r.blocked,
  )
}

// The writer's own reason goes through, so the shared flush can tell an app left open from a
// failed backup, an ambiguous match or a write that failed, each with its own wording.
function resultOf(report: LibraryRemoveReport, runningReason: string): LibraryRepointResult {
  if (report.outcome === 'removed' || report.wrote) return { written: true }
  if (report.outcome === 'none' || report.outcome === 'unlisted')
    return { written: false, reason: 'no-match' }
  return {
    written: false,
    reason: report.reason ?? (report.outcome === 'skipped' ? runningReason : 'write-failed'),
  }
}

// The shared library flush owns the Activity row and the dialog for an app left open; this keeps
// what the writer said about each file. A flush that never ran the writer leaves every file
// as `unrun` says: unverified for a collection that is missing, skipped otherwise.
export async function removalOutcomes(
  paths: string[],
  runningReason: string,
  unrun: LibraryRemoveOutcome,
  flush: (
    run: (path: string, list: string[]) => Promise<LibraryRepointResult[]>,
  ) => Promise<unknown>,
  write: (path: string, list: string[]) => Promise<LibraryRemoveReport[]>,
): Promise<LibraryRemoveOutcome[]> {
  let outcomes: LibraryRemoveOutcome[] = paths.map(() => unrun)
  await flush(async (path, list) => {
    const reports = await write(path, list)
    outcomes = reports.map((r) => r.outcome)
    return reports.map((r) => resultOf(r, runningReason))
  })
  return outcomes
}

type TraktorRemoval = {
  written: boolean
  reason?: keyof typeof TRAKTOR_SYNC_SKIP_KEYS
  outcomes: LibraryRemoveOutcome[]
}

export interface TraktorRemovalDeps {
  nmlPath: string
  showBlockedDialog: () => void
  track: Activity['track']
  // The writer checks Traktor is closed before it reads the collection; the prompt itself
  // was settled before any library wrote.
  remove: (nmlPath: string, locs: NmlLocation[]) => Promise<TraktorRemoval>
}

export async function traktorRemovalStep(
  paths: string[],
  deps: TraktorRemovalDeps,
): Promise<LibraryRemoveOutcome[]> {
  const track = quietTrack(
    deps.track,
    (r: TraktorRemoval) => !r.reason && r.outcomes.every((o) => o === 'none'),
  )
  const result = await track(
    'export',
    'activity.traktorSync',
    () => deps.remove(deps.nmlPath, paths.map(toNmlLocation)),
    {
      summary: (r: TraktorRemoval) => {
        if (r.written)
          return {
            detailKey: REMOVAL_WRITTEN_KEY,
            detailParams: { count: r.outcomes.filter((o) => o === 'removed').length },
          }
        if (!r.reason && r.outcomes.includes('failed'))
          return { detailKey: 'activity.duplicatesUnsettled' }
        if (r.reason === 'traktor-running')
          return { detailKey: TRAKTOR_SYNC_SKIP_KEYS[r.reason], status: 'warn' as const }
        return { detailKey: TRAKTOR_SYNC_SKIP_KEYS[r.reason ?? 'no-matches'] }
      },
    },
  )
  if (result.reason === 'traktor-running') deps.showBlockedDialog()
  return result.outcomes
}

const VIRTUALDJ_REMOVAL_KEYS: Record<string, string> = {
  ...VIRTUALDJ_SKIP_KEYS,
  unreadable: 'activity.virtualdjSyncUnreadable',
  'write-failed': 'activity.virtualdjSyncWriteFailed',
  'lists-failed': 'activity.virtualdjSyncListsFailed',
}

export async function virtualdjRemovalStep(
  paths: string[],
  deps: {
    track: Activity['track']
    // The writer checks VirtualDJ is closed before it reads the database; the prompt itself
    // was settled before any library wrote.
    remove: (paths: string[]) => Promise<LibraryRemoveReport[]>
  },
): Promise<LibraryRemoveOutcome[]> {
  const track = quietTrack(deps.track, (reports: LibraryRemoveReport[]) =>
    reports.every((r) => r.outcome === 'none'),
  )
  const reports = await track('export', 'activity.virtualdjSync', () => deps.remove(paths), {
    summary: (reports: LibraryRemoveReport[]) => {
      const gone = reports.filter((r) => r.outcome === 'removed' || r.outcome === 'unlisted').length
      if (gone > 0) return { detailKey: REMOVAL_WRITTEN_KEY, detailParams: { count: gone } }
      const refused = reports.find((r) => r.outcome === 'skipped' || r.outcome === 'failed')
      if (refused)
        return {
          detailKey:
            VIRTUALDJ_REMOVAL_KEYS[refused.reason ?? ''] ?? VIRTUALDJ_REMOVAL_KEYS['write-failed'],
          status: 'warn' as const,
        }
      return { detailKey: 'activity.virtualdjSyncNothing' }
    },
  })
  return reports.map((r) => r.outcome)
}

// Serato has no prompt to quit, so an open Serato only stops the batch when it lists one of the
// files: it writes its own library over ours when it quits, and a track taken out meanwhile
// would come back. A Serato that never had them is no reason to keep the files.
export function seratoRemovalStep(deps: {
  track: Activity['track']
  seratoOpen: () => Promise<boolean>
  lists: (paths: string[]) => boolean
  cutShort: (paths: string[]) => boolean
  remove: (paths: string[]) => Promise<LibraryRemoveReport[]>
}): RemovalStep {
  const track = quietTrack(deps.track, (reports: LibraryRemoveReport[]) =>
    reports.every((r) => r.outcome === 'none'),
  )
  return {
    ready: async (paths) => {
      // A library cut short is refused by run, but only after Traktor has written: asked here,
      // before any library writes, every library keeps the file instead of half of them.
      const reason =
        (await deps.seratoOpen()) && deps.lists(paths)
          ? 'serato-running'
          : deps.cutShort(paths)
            ? 'unreadable'
            : null
      if (!reason) return true
      await deps.track('export', 'activity.seratoSync', async () => undefined, {
        summary: () => ({ detailKey: SERATO_SKIP_KEYS[reason], status: 'warn' as const }),
      })
      return false
    },
    run: async (paths) => {
      const reports = await track('export', 'activity.seratoSync', () => deps.remove(paths), {
        summary: (reports: LibraryRemoveReport[]) => {
          const gone = reports.filter(
            (r) => r.outcome === 'removed' || r.outcome === 'unlisted',
          ).length
          if (gone > 0) return { detailKey: REMOVAL_WRITTEN_KEY, detailParams: { count: gone } }
          const refused = reports.find((r) => r.outcome === 'skipped' || r.outcome === 'failed')
          if (refused)
            return {
              detailKey: SERATO_SKIP_KEYS[refused.reason ?? ''] ?? SERATO_SKIP_KEYS['write-failed'],
              status: 'warn' as const,
            }
          return { detailKey: 'activity.seratoSyncNothing' }
        },
      })
      return reports.map((r) => r.outcome)
    },
  }
}
