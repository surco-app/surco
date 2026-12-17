import type { DjCueQueueMain } from '../shared/djApi'
import type { CopyReason, RekordboxQueueApplied } from '../shared/types'
import { serialLibraryFlush } from './libraryTagSync'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import { stillWaiting } from './rekordboxQueueWatch'

export function appliedNotice(result: QueueApply): RekordboxQueueApplied | null {
  if (result.status === 'empty') return null
  if (result.status === 'refused')
    return result.quiet || result.reason === 'cancelled' || result.reason === 'rekordbox-running'
      ? null
      : { refused: result.reason }
  const created = result.outcomes.flatMap((o) =>
    o.applied && o.createdId ? [{ opId: o.id, createdId: o.createdId }] : [],
  )
  // What the DJ should see when Surco writes its own analysis is an open design decision. Until
  // it is decided the analysis is left out of the count the window is told, so a batch of
  // analyses alone shows no toast but still has the window read the collection again. The
  // queue's own count still holds it, so the waiting list settles the moment it is written.
  const tracks = result.tracks - (result.analysed ?? 0)
  return {
    tracks,
    changes: result.changes,
    notices: result.notices,
    written: result.written,
    ...(result.cues && { cues: result.cues }),
    ...(created.length > 0 && { created }),
    ...(result.unfiled && { unfiled: result.unfiled }),
  }
}

export interface QueueIpcHost {
  isClosed: () => Promise<boolean>
  onWaiting?: () => void
  onReady?: () => void
  beginMoment?: (reason: CopyReason) => void
  // How an apply by hand went and a discarded queue, for the tracks held pending on it.
  onSettled?: (result: QueueApply | 'threw') => void
  // What earlier writes of a refused batch put in, told the window apart from the refusal.
  onWritten?: (notice: RekordboxQueueApplied) => void
  onDiscarded?: () => void
}

export function rekordboxQueueSection(
  queue: Pick<RekordboxQueue, 'state' | 'discard' | 'apply'>,
  host: QueueIpcHost,
): DjCueQueueMain {
  return {
    read: () => queue.state(),
    apply: () =>
      serialLibraryFlush(async () => {
        host.beginMoment?.('queue')
        let result: QueueApply
        try {
          result = await queue.apply(() => host.isClosed(), { manual: true })
        } catch (err) {
          host.onSettled?.('threw')
          throw err
        }
        host.onSettled?.(result)
        const written =
          result.status === 'refused' && result.applied && appliedNotice(result.applied)
        if (written) host.onWritten?.(written)
        if (stillWaiting(result)) host.onWaiting?.()
        return appliedNotice(result)
      }),
    discard: async () => {
      queue.discard()
      host.onDiscarded?.()
    },
    ready: () => host.onReady?.(),
  }
}
