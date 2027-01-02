import type { DjCueQueueMain } from '../shared/djApi'
import type { CopyReason, RekordboxQueueApplied } from '../shared/types'
import { serialLibraryFlush } from './libraryTagSync'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import { stillWaiting } from './rekordboxQueueWatch'

export function appliedNotice(result: QueueApply): RekordboxQueueApplied | null {
  if (result.status === 'empty') return null
  if (result.status === 'refused') {
    const told =
      result.quiet || result.reason === 'cancelled' || result.reason === 'rekordbox-running'
    const written = result.applied && appliedNotice(result.applied)
    const broke = result.broke && { broke: result.broke }
    if (written) return told ? written : { ...written, rest: result.reason, ...broke }
    return told ? null : { refused: result.reason, ...broke }
  }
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

// The DJ who pressed is told that it still waits, which the one who did not press already sees.
export function pressedNotice(result: QueueApply): RekordboxQueueApplied | null {
  if (result.status !== 'refused' || !stillWaiting(result)) return appliedNotice(result)
  const written = result.applied && appliedNotice(result.applied)
  return written ? { ...written, rest: result.reason } : { refused: result.reason }
}

export interface QueueIpcHost {
  isClosed: () => Promise<boolean>
  onWaiting?: () => void
  onReady?: () => void
  beginMoment?: (reason: CopyReason) => void
  // How an apply by hand went and a discarded queue, for the tracks held pending on it.
  onSettled?: (result: QueueApply | 'threw') => void
  onDiscarded?: () => void
}

import { type WithdrawQueue, withdrawFrom } from './queueWithdraw'
export function rekordboxQueueSection(
  queue: Pick<RekordboxQueue, 'state' | 'discard' | 'apply'> & WithdrawQueue,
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
        if (stillWaiting(result)) host.onWaiting?.()
        return pressedNotice(result)
      }),
    discard: async () => {
      queue.discard()
      host.onDiscarded?.()
    },
    withdraw: (opIds) => withdrawFrom(queue, opIds),
    ready: () => host.onReady?.(),
  }
}
