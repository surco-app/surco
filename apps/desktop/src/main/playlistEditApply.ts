import type { RekordboxEditResult } from '../shared/types'
import { type QueueApply, type RekordboxQueue, withoutOp } from './rekordboxQueue'
import { editResultOfOutcome, type QueueOp } from './rekordboxQueueOps'
import { stillWaiting } from './rekordboxQueueWatch'

export interface PlaylistEditHost {
  isRunning: () => Promise<boolean>
  queue: Pick<RekordboxQueue, 'applyNew' | 'drop' | 'outcomeOf'>
  onApplied?: (result: QueueApply) => void
  onWaiting?: () => void
  beginLoose?: (collectionPath: string) => void
}

export async function applyEditOps(
  host: PlaylistEditHost,
  ops: QueueOp[],
  loosePath?: string,
): Promise<RekordboxEditResult[]> {
  if (loosePath !== undefined) host.beginLoose?.(loosePath)
  const result = await host.queue.applyNew(ops, async () => !(await host.isRunning()))
  if (result.status === 'applied') {
    const others = ops.reduce((rest, op) => withoutOp(rest, op.id), result)
    if (others.tracks > 0 || others.changes > 0 || others.notices.length > 0)
      host.onApplied?.(others)
  }
  if (stillWaiting(result)) {
    host.onWaiting?.()
    return ops.map((op) => ({ applied: false, queued: true, opId: op.id }))
  }
  if (result.status === 'refused') {
    // The edit writes the whole queue, which may go in several writes: what earlier ones put in
    // is heard as from the queue itself. When the window is told of it, the same notice carries
    // the refusal of the rest, since the edit's own line would say nothing changed and cover it.
    const { applied } = result
    const others = applied && ops.reduce((rest, op) => withoutOp(rest, op.id), applied)
    const told =
      !!others &&
      (others.tracks - (others.analysed ?? 0) > 0 ||
        others.changes > 0 ||
        others.notices.length > 0)
    if (others) host.onApplied?.({ ...result, ...(!told && { quiet: true }), applied: others })
    return ops.map((op) => {
      const written = applied?.outcomes.find((o) => o.id === op.id)
      if (written) return editResultOfOutcome(written)
      host.queue.drop(op.id)
      return {
        applied: false,
        reason: result.reason,
        ...(result.broke && { broke: result.broke }),
        ...(told && { told: true as const }),
      }
    })
  }
  return ops.map((op) => {
    const written = host.queue.outcomeOf(op.id)
    const outcome =
      result.status === 'applied' ? result.outcomes.find((o) => o.id === op.id) : undefined
    return editResultOfOutcome(outcome ?? written)
  })
}
