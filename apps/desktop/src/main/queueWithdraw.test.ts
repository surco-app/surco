import { describe, expect, it, vi } from 'vitest'
import { withdrawFrom } from './queueWithdraw'
import type { QueueOp } from './rekordboxQueueOps'

const waiting = (id: string): QueueOp => ({
  id,
  kind: 'edit',
  edit: { kind: 'reorder', playlistId: 'p', linkIds: [] },
  stamps: {},
})

const queue = (ids: string[], busy = false) => ({
  settled: vi.fn(async () => {}),
  busy: () => busy,
  queuedOps: () => ids.map(waiting),
  dropMany: vi.fn(),
})

describe('withdrawFrom', () => {
  it('takes the edits out while they all wait', async () => {
    const q = queue(['a', 'b', 'c'])
    expect(await withdrawFrom(q, ['a', 'c'])).toBe(true)
    expect(q.settled).toHaveBeenCalled()
    expect(q.dropMany).toHaveBeenCalledWith(['a', 'c'])
  })

  // Half a gesture taken back would leave an order the DJ never saw.
  it('leaves the queue alone when one was written already, or a write is under way', async () => {
    const written = queue(['a'])
    expect(await withdrawFrom(written, ['a', 'b'])).toBe(false)
    expect(written.dropMany).not.toHaveBeenCalled()
    const writing = queue(['a'], true)
    expect(await withdrawFrom(writing, ['a'])).toBe(false)
    expect(writing.dropMany).not.toHaveBeenCalled()
  })
})
