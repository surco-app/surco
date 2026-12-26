import { describe, expect, it, vi } from 'vitest'
import type { FlushResult } from './libraryRepointFlush'
import {
  beforeEachLibraryFlush,
  serialLibraryFlush,
  syncLibraryTags,
  tagSyncOf,
} from './libraryTagSync'

const NOTHING = { outcome: 'nothing' } as const

describe('tagSyncOf', () => {
  // Unify left a track alone in Engine DJ because Engine spelled it another way, and the
  // sheet said nothing: the DJ found the old spelling there later and took it for a bug.
  it('counts the tracks a library kept because it spelled them its own way', () => {
    const skipped = [
      { track: 'a', reason: 'changed' },
      { track: 'b', reason: 'changed' },
      { track: 'c', reason: 'ambiguous' },
    ]
    expect(tagSyncOf({ written: 1, skipped }, 'engine-running')).toEqual({
      outcome: 'updated',
      count: 1,
      kept: 2,
    })
    expect(tagSyncOf({ written: 0, skipped }, 'engine-running')).toEqual({
      outcome: 'nothing',
      kept: 2,
    })
    expect(tagSyncOf({ written: 0, skipped: [] }, 'engine-running')).toEqual(NOTHING)
  })

  it('counts a track updated in part with the ones a library kept', () => {
    const skipped = [{ track: 'a', reason: 'changed' }]
    expect(tagSyncOf({ written: 2, skipped, keptInPart: 1 }, 'engine-running')).toEqual({
      outcome: 'updated',
      count: 2,
      kept: 2,
    })
  })
})

describe('syncLibraryTags', () => {
  // The files are already right, so a library failing must not cost the others their update.
  // The failure is returned, not only logged: the done sheet said every library got the
  // change while one had thrown.
  it('keeps going after a library throws and reports each library', async () => {
    const rekordbox = vi.fn()
    const engine = vi.fn()
    const warn = vi.fn()
    await expect(
      syncLibraryTags({
        traktor: () => Promise.reject(new Error('boom')),
        rekordbox: async () => {
          rekordbox()
          return { outcome: 'updated', count: 2 }
        },
        engine: async () => {
          engine()
          return { outcome: 'open' }
        },
        serato: async () => ({ outcome: 'queued' }),
        virtualdj: async () => ({ outcome: 'updated', count: 1 }),
        warn,
      }),
    ).resolves.toEqual({
      traktor: { outcome: 'failed' },
      rekordbox: { outcome: 'updated', count: 2 },
      engine: { outcome: 'open' },
      serato: { outcome: 'queued' },
      virtualdj: { outcome: 'updated', count: 1 },
    })
    expect(rekordbox).toHaveBeenCalled()
    expect(engine).toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('traktor', expect.any(Error))
  })

  it('syncs traktor, then rekordbox, then engine, then serato, then VirtualDJ, and a failure in the middle stops none', async () => {
    const calls: string[] = []
    const flusher =
      (library: string, fail = false) =>
      async () => {
        calls.push(library)
        if (fail) throw new Error('boom')
        return NOTHING
      }
    const report = await syncLibraryTags({
      traktor: flusher('traktor'),
      rekordbox: flusher('rekordbox', true),
      engine: flusher('engine'),
      serato: flusher('serato'),
      virtualdj: flusher('virtualdj'),
      warn: vi.fn(),
    })
    expect(calls).toEqual(['traktor', 'rekordbox', 'engine', 'serato', 'virtualdj'])
    expect(Object.keys(report)).toEqual(['traktor', 'rekordbox', 'engine', 'serato', 'virtualdj'])
    expect(report.virtualdj).toEqual(NOTHING)
    expect(report.rekordbox).toEqual({ outcome: 'failed' })
  })

  // A conversion run's flush and a review's sync both rewrite the same databases (Engine's
  // m.db outside its own queue, the same temp names); interleaved, one clobbers the other.
  it('waits for a running library flush before syncing', async () => {
    let release: () => void = () => {}
    const running = serialLibraryFlush(() => new Promise<void>((r) => (release = r)))
    const traktor = vi.fn(async () => NOTHING)
    const sync = syncLibraryTags({
      traktor,
      rekordbox: async () => NOTHING,
      engine: async () => NOTHING,
      serato: async () => NOTHING,
      virtualdj: async () => NOTHING,
      warn: vi.fn(),
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(traktor).not.toHaveBeenCalled()
    release()
    await Promise.all([running, sync])
    expect(traktor).toHaveBeenCalled()
  })

  it('begins the review momento only when its turn to write comes, so it cannot relabel a flush still writing', async () => {
    let release: () => void = () => {}
    const running = serialLibraryFlush(() => new Promise<void>((r) => (release = r)))
    const begin = vi.fn()
    const sync = syncLibraryTags({
      traktor: async () => NOTHING,
      rekordbox: async () => NOTHING,
      engine: async () => NOTHING,
      serato: async () => NOTHING,
      virtualdj: async () => NOTHING,
      warn: vi.fn(),
      begin,
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(begin).not.toHaveBeenCalled()
    release()
    await Promise.all([running, sync])
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it('runs the next flush after one rejects', async () => {
    await expect(serialLibraryFlush(() => Promise.reject(new Error('boom')))).rejects.toThrow()
    await expect(serialLibraryFlush(async () => 'next')).resolves.toBe('next')
  })
})

describe('tagSyncOf', () => {
  const run = (over: Partial<FlushResult>): FlushResult => ({ written: 0, skipped: [], ...over })

  it.each([
    ['the tracks it updated', run({ written: 3 }), { outcome: 'updated', count: 3 }],
    ['nothing when no track matched', run({}), { outcome: 'nothing' }],
    ['open when the app held it', run({ blocked: 'rekordbox-running' }), { outcome: 'open' }],
    ['missing collection', run({ blocked: 'collection-missing' }), { outcome: 'missing' }],
    [
      'failed on any other stop',
      run({ blocked: 'write-failed', written: 1 }),
      { outcome: 'failed' },
    ],
  ] as const)('says %s', (_name, result, expected) => {
    expect(tagSyncOf(result, 'rekordbox-running')).toEqual(expected)
  })
})

// The disks are looked at off the main thread right before each write, which then finds the
// libraries on them without waiting for the ones that sleep.
describe('beforeEachLibraryFlush', () => {
  it('runs before each write, and a failure of it does not stop the write', async () => {
    const order: string[] = []
    const stop = beforeEachLibraryFlush(async () => {
      order.push('disks')
      throw new Error('disk gone')
    })
    try {
      await Promise.all([
        serialLibraryFlush(async () => order.push('first')),
        serialLibraryFlush(async () => order.push('second')),
      ])
    } finally {
      stop()
    }
    await serialLibraryFlush(async () => order.push('third'))
    expect(order).toEqual(['disks', 'first', 'disks', 'second', 'third'])
  })
})
