import type { RekordboxQueue } from './rekordboxQueue'

export type WithdrawQueue = Pick<RekordboxQueue, 'settled' | 'busy' | 'queuedOps' | 'dropMany'>

// A write under way may already have an edit in it, so it settles first, and one that starts
// meanwhile leaves the edit to it.
export async function withdrawFrom(queue: WithdrawQueue, opIds: string[]): Promise<boolean> {
  await queue.settled()
  if (queue.busy()) return false
  const waiting = new Set(queue.queuedOps().map((op) => op.id))
  if (opIds.length === 0 || !opIds.every((id) => waiting.has(id))) return false
  queue.dropMany(opIds)
  return true
}
