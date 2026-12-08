import { describe, expect, it } from 'vitest'
import { isQueuedId, queuedPlaylistId } from './queuedIds'

describe('queued ids', () => {
  it('derives a playlist from the op, so it is the same on every read', () => {
    expect(queuedPlaylistId('op-1')).toBe(queuedPlaylistId('op-1'))
    expect(isQueuedId(queuedPlaylistId('op-1'))).toBe(true)
  })

  it('never mistakes an id of the program for a queued one', () => {
    expect(isQueuedId('3000')).toBe(false)
    expect(isQueuedId('6f1c0c2e-7d9c-4a52-8d57-0c3a4c9a4a10')).toBe(false)
  })
})
