import type { DjCueQueueMain } from '../shared/djApi'
import { serialLibraryFlush } from './libraryTagSync'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import { appliedNotice, type QueueIpcHost } from './rekordboxQueueIpc'
import { stillWaiting } from './rekordboxQueueWatch'

export function waitingCueQueueSection(
  queue: Pick<RekordboxQueue, 'state' | 'discard' | 'apply'>,
  host: {
    isRunning: () => Promise<boolean>
    onWaiting?: () => void
    onReady?: () => void
  } & Pick<QueueIpcHost, 'onSettled' | 'onDiscarded'>,
): DjCueQueueMain {
  return {
    read: () => queue.state(),
    apply: () =>
      serialLibraryFlush(async () => {
        let result: QueueApply
        try {
          result = await queue.apply(async () => !(await host.isRunning()), { manual: true })
        } catch (err) {
          host.onSettled?.('threw')
          throw err
        }
        host.onSettled?.(result)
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
