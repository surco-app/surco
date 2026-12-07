import { describe, expect, it } from 'vitest'
import {
  idsNamedBy,
  isQueuedId,
  namesQueued,
  queuedLinkId,
  queuedOpOf,
  queuedPlaylistId,
  resolvedEdit,
} from './queuedIds'

describe('queued ids', () => {
  it('derives a playlist and its rows from the op, so they are the same on every read', () => {
    expect(queuedPlaylistId('op-1')).toBe(queuedPlaylistId('op-1'))
    expect(queuedLinkId('op-1', 2)).toBe('queued:op-1:2')
    expect(queuedOpOf(queuedLinkId('op-1', 2))).toBe('op-1')
    expect(queuedOpOf(queuedPlaylistId('op-1'))).toBe('op-1')
  })

  it('never mistakes an id of the program for a queued one', () => {
    expect(isQueuedId('3000')).toBe(false)
    expect(isQueuedId('6f1c0c2e-7d9c-4a52-8d57-0c3a4c9a4a10')).toBe(false)
    expect(queuedOpOf('3000')).toBeNull()
  })

  it('finds every id an edit names', () => {
    expect(
      idsNamedBy({ kind: 'move', playlistId: 'p', linkIds: ['a', 'b'], beforeLinkId: 'c' }),
    ).toEqual(['p', 'a', 'b', 'c'])
    expect(namesQueued({ kind: 'delete', playlistId: queuedPlaylistId('x') })).toBe(true)
    expect(namesQueued({ kind: 'delete', playlistId: '3000' })).toBe(false)
  })

  it('swaps queued ids for real ones and leaves the program ids alone', () => {
    const real = new Map([
      [queuedPlaylistId('c'), '777'],
      [queuedLinkId('a', 0), 'link-9'],
    ])
    expect(
      resolvedEdit(
        {
          kind: 'move',
          playlistId: queuedPlaylistId('c'),
          linkIds: [queuedLinkId('a', 0), 'h1'],
          beforeLinkId: null,
        },
        real,
      ),
    ).toEqual({ kind: 'move', playlistId: '777', linkIds: ['link-9', 'h1'], beforeLinkId: null })
  })

  it('gives nothing back when a queued id was never made, so the edit is not applied to something else', () => {
    expect(
      resolvedEdit({ kind: 'rename', playlistId: queuedPlaylistId('gone'), name: 'x' }, new Map()),
    ).toBeNull()
  })
})
