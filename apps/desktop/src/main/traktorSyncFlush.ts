import type { LibraryTagSync } from '../shared/types'
import type { Activity } from './activity'
import { landedOf } from './libraryTagSync'
import type { NmlPatch } from './traktorNml'
import type { SyncResult } from './traktorNmlLibrary'

// The process:batch-end flow, lifted out of the IPC handler so it can be unit-tested
// without booting Electron — same shape as processTrack.ts. Every collaborator that
// touches Electron (the quit-confirm dialog, the actual file write) arrives through
// deps; this function only sequences the four outcomes: no path configured, nothing
// recorded, Traktor still open (the user declined to close it, or the caller does not
// ask), or a sync attempt (written or skipped).

// Every non-write reason syncCollection can return, mapped to the activity row's detail
// line. 'traktor-running' can't reach flushTraktorSync in practice (ensureTraktorClosed
// already refused earlier), but syncCollection re-checks right before its own write for
// a race, so the map still needs an entry for it.
export const TRAKTOR_SYNC_SKIP_KEYS: Record<NonNullable<SyncResult['reason']>, string> = {
  'traktor-running': 'activity.traktorSyncTraktorRunning',
  'backup-failed': 'activity.traktorSyncBackupFailed',
  'no-matches': 'activity.traktorSyncNoMatches',
  unreadable: 'activity.traktorSyncUnreadable',
  'write-failed': 'activity.traktorSyncWriteFailed',
}

export interface FlushTraktorSyncDeps {
  traktorNmlPath: string
  // The toggle is on but collection.nml is not on disk.
  collectionMissing?: boolean
  // …because the drive it lives on is not mounted. The patches wait in the queue for it to
  // come back: let go, the tracks converted in place showed as missing once it did.
  unplugged?: boolean
  // Closes this call's begin/end pair and returns the accumulated patches — empty if
  // this end was nested inside a still-open outer batch (see nmlBatch.ts), in which
  // case there is nothing to sync yet and the outer batch's own end will flush later.
  endNmlBatch: () => NmlPatch[]
  // The collection is on hold (see FlushLibraryDeps.held), and only its queue writes it.
  held?: () => boolean
  // Resolves true once Traktor is confirmed not running (possibly after the user
  // accepted quitting it); false if it's running and the user declined, or if it's
  // running and the caller does not ask.
  ensureTraktorClosed: () => Promise<boolean>
  // Shown when Traktor stays open, so the user knows the collection was NOT updated. A
  // caller whose patches wait in a queue passes a no-op.
  showBlockedDialog: () => void
  syncCollection: (nmlPath: string, patches: NmlPatch[]) => Promise<SyncResult>
  track: Activity['track']
  // Where a conversion run's patches wait when the collection cannot take them now, to be
  // written once Traktor closes (see traktorPatchQueue.ts). Absent, they are let go.
  queue?: {
    // Patches from an earlier run are still waiting.
    waiting: () => boolean
    hold: (patches: NmlPatch[], nmlPath: string) => Promise<void>
  }
}

const HELD_REASONS: ReadonlySet<SyncResult['reason']> = new Set([
  'traktor-running',
  'backup-failed',
  'unreadable',
  'write-failed',
])

export async function flushTraktorSync(deps: FlushTraktorSyncDeps): Promise<LibraryTagSync> {
  const patches = deps.endNmlBatch()
  if (patches.length === 0) return { outcome: 'nothing' }
  if (!deps.traktorNmlPath) {
    if (!deps.collectionMissing) return { outcome: 'nothing' }
    const kept = deps.unplugged && deps.queue !== undefined
    await deps.track('export', 'activity.traktorSync', async () => ({ written: false }), {
      summary: () => ({
        detailKey: kept
          ? 'activity.traktorSyncCollectionUnplugged'
          : 'activity.traktorSyncCollectionMissing',
      }),
    })
    if (kept) await deps.queue?.hold(patches, deps.traktorNmlPath)
    return { outcome: 'missing' }
  }
  if (deps.held?.()) {
    await deps.queue?.hold(patches, deps.traktorNmlPath)
    return { outcome: 'nothing' }
  }
  if (!(await deps.ensureTraktorClosed())) {
    deps.showBlockedDialog()
    await logKeptOpen(deps.track)
    await deps.queue?.hold(patches, deps.traktorNmlPath)
    return { outcome: 'open' }
  }
  // Written now, these would land before the earlier run's patches, which would then undo
  // them. They join the queue instead, which writes everything in one go, oldest first.
  if (deps.queue?.waiting()) {
    await deps.queue.hold(patches, deps.traktorNmlPath)
    return { outcome: 'nothing' }
  }
  const result = await deps.track(
    'export',
    'activity.traktorSync',
    () => deps.syncCollection(deps.traktorNmlPath, patches),
    {
      summary: (result) => {
        if (result.written) {
          return {
            detailKey: 'activity.traktorSyncWritten',
            detailParams: { count: result.matched },
          }
        }
        // A skip with no reason can't happen today (every written:false branch in
        // syncCollection sets one) but the type leaves it optional, and `?? 'unreadable'`
        // would report a false cause instead of admitting the gap. Falls back to a raw
        // detail rather than inventing an i18n key for a branch that never fires.
        if (!result.reason) return { detail: 'reason unknown' }
        return { detailKey: TRAKTOR_SYNC_SKIP_KEYS[result.reason] }
      },
    },
  )
  if (result.written) return landedOf(result.matched, result.namesKept)
  if (HELD_REASONS.has(result.reason)) await deps.queue?.hold(patches, deps.traktorNmlPath)
  if (result.reason === 'traktor-running') return { outcome: 'open' }
  if (result.reason === 'no-matches') return landedOf(0, result.namesKept)
  return { outcome: 'failed' }
}

// The dialog goes away; the row stays, so Activity says why this library got nothing.
export function logKeptOpen(track: Activity['track']): Promise<unknown> {
  return track('export', 'activity.traktorSync', async () => undefined, {
    summary: () => ({ detailKey: TRAKTOR_SYNC_SKIP_KEYS['traktor-running'], status: 'warn' }),
  })
}
