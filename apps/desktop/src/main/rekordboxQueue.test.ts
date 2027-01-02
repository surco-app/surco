import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import type { RekordboxQueueState } from '../shared/types'
import { backupOf } from './libraryBackups'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { type RekordboxRepoint, stackRepoint } from './rekordboxBatch'
import type { ContentFacts } from './rekordboxContentAdd'
import {
  appliedPart,
  createRekordboxQueue,
  DISCARDS_KEPT,
  type QueueApply,
  type QueueDeps,
  type QueueStore,
} from './rekordboxQueue'
import { appliedNotice } from './rekordboxQueueIpc'
import type {
  AnalysisOp,
  BatchResult,
  CommentOp,
  CuesOp,
  QueueOp,
  TagsOp,
  TrackOp,
} from './rekordboxQueueOps'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

function memoryStore(
  initial: string | null = null,
): QueueStore & { text: string | null; aside: boolean } {
  const store = {
    text: initial,
    aside: false,
    read: () => store.text,
    write: (text: string) => {
      store.text = text
    },
    setAside: () => {
      store.aside = true
      store.text = null
    },
  }
  return store
}

function savedQueue<T>(store: { text: string | null }): { ops: T[] } {
  const saved = JSON.parse(store.text ?? '{}') as { queues: { ops: T[] }[] }
  return saved.queues[0]
}

const track = (id: string, path: string, over: Partial<TrackOp> = {}): TrackOp => ({
  id,
  kind: 'track',
  path,
  label: path.split('/').pop() ?? path,
  facts: null,
  wanted: [{ id: '3000', name: 'Makina' }],
  known: [],
  stamps: {},
  ...over,
})

const rename: QueueOp = {
  id: 'e1',
  kind: 'edit',
  edit: { kind: 'rename', playlistId: '3000', name: 'Makina 26' },
  stamps: {},
  label: 'Makina',
}

const applied = (ops: QueueOp[]): BatchResult => ({
  ok: true,
  wrote: true,
  outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
})

function deps(over: Partial<QueueDeps> = {}) {
  const base = {
    store: memoryStore(),
    collection: () => '/c/master.db',
    applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => applied(ops)),
    repoint: vi.fn<QueueDeps['repoint']>(async (_c, list) =>
      list.map((): LibraryRepointResult => ({ written: true })),
    ),
    nodeStamps: vi.fn<QueueDeps['nodeStamps']>(async () => ({})),
    onChange: vi.fn<(s: RekordboxQueueState) => void>(),
  }
  return Object.assign(base, over)
}

const closed = async () => true

// What the writer said broke; nothing here does.
const ON_HOLD = {
  status: 'refused',
  reason: 'write-unknown',
  broke: [{ store: 'library', files: [], unknown: true }],
}

describe('rekordbox queue', () => {
  it('survives a restart so what waits for rekordbox to close outlives Surco', () => {
    const d = deps()
    createRekordboxQueue(d).enqueue([track('a', '/m/a.wav')])
    const again = createRekordboxQueue({ ...d, onChange: vi.fn() })
    expect(again.state().tracks).toBe(1)
  })

  it('keeps only the latest operation for one track, since converting twice leaves one wish', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([track('a', '/m/a.wav')])
    q.enqueue([track('b', '/m/a.wav', { wanted: [{ name: 'Cierre' }] })])
    expect(q.state().items).toEqual([
      {
        key: 'track:/m/a.wav',
        label: 'a.wav',
        parts: [{ kind: 'collection' }, { kind: 'playlists', names: ['Cierre'] }],
      },
    ])
  })

  it('names no collection entry for a queue that never adds tracks, as Traktor and Engine DJ only file what they have', () => {
    const q = createRekordboxQueue({ ...deps(), addsTracks: false })
    q.enqueue([track('a', '/m/a.wav', { wanted: [{ name: 'Cierre' }] })])
    expect(q.state().items[0].parts).toEqual([{ kind: 'playlists', names: ['Cierre'] }])
  })

  it('names only the collection entry for a track added with no playlist, so it never reads as taken out of its playlists', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([track('a', '/m/a.wav', { wanted: [], add: true })])
    expect(q.state().items[0].parts).toEqual([{ kind: 'collection' }])
  })

  it('names the collection entry for a track added to Traktor with no playlist, so the DJ sees it is being added', () => {
    const q = createRekordboxQueue({ ...deps(), addsTracks: false })
    q.enqueue([track('a', '/m/a.wav', { wanted: [], add: true })])
    expect(q.state().items[0].parts).toEqual([{ kind: 'collection' }])
  })

  // The pill says the tracks wait for rekordbox to close: once it is closed and they are being
  // written, that is no longer true, and the pill says they are going in.
  it('says what it holds is being written from the moment rekordbox is found closed until the write ends', async () => {
    let during: RekordboxQueueState | undefined
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops, ensureClosed) => {
        if (!(await ensureClosed())) return { ok: false, reason: 'cancelled' }
        during = q.state()
        return applied(ops)
      }),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    expect(q.state().writing).toBeUndefined()
    await q.apply(async () => false)
    expect(q.state().writing).toBeUndefined()
    await q.apply(closed)
    expect(during).toMatchObject({ tracks: 1, writing: true })
    expect(d.onChange.mock.calls.some(([s]) => s.writing)).toBe(true)
    expect(d.onChange.mock.lastCall?.[0].writing).toBeUndefined()
  })

  it('counts tracks apart from tree changes, and names what happens to each', () => {
    const q = createRekordboxQueue(deps())
    const repoint: RekordboxRepoint = { from: '/m/b.mp3', to: '/m/b.wav' }
    q.enqueue([track('a', '/m/a.wav', { contentId: '101' }), rename], [repoint])
    expect(q.state()).toEqual({
      tracks: 2,
      changes: 1,
      items: [
        { key: 'track:/m/b.wav', label: 'b.wav', parts: [{ kind: 'repoint' }] },
        {
          key: 'track:/m/a.wav',
          label: 'a.wav',
          parts: [{ kind: 'playlists', names: ['Makina'] }],
        },
        { key: 'edit:e1', label: 'Makina', parts: [{ kind: 'tree', edit: 'rename' }] },
      ],
    })
  })

  it('never says a change waits for rekordbox to close while Surco is writing it, since the DJ closed it already', async () => {
    let finish: (r: BatchResult) => void = () => {}
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(
        () => new Promise<BatchResult>((r) => (finish = r)),
      ),
    })
    const q = createRekordboxQueue(d)
    const running = q.applyNew([rename], closed)
    await new Promise((r) => setTimeout(r, 5))
    expect(q.state().changes).toBe(0)
    expect(savedQueue<QueueOp>(d.store).ops).toEqual([rename])
    finish(applied([rename]))
    await running
    expect(d.onChange.mock.calls.every(([s]) => s.changes === 0)).toBe(true)
  })

  it('says the change waits once rekordbox turned out to be open, so the DJ knows it is not saved yet', async () => {
    const onSettled = vi.fn()
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({ ok: false, reason: 'cancelled' })),
      onSettled,
    })
    const q = createRekordboxQueue(d)
    await q.applyNew([rename], async () => false)
    expect(d.onChange.mock.lastCall?.[0].changes).toBe(1)
    expect(q.state().changes).toBe(1)
    expect(onSettled).not.toHaveBeenCalled()
  })

  // A batch split in several writes can fail after some of them: what they put in must leave
  // the queue, or the next try writes it again over itself, and the rest waits as before.
  it('takes out what earlier writes of a failed batch put in, keeps the rest, and says what they did', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: false,
        reason: 'write-failed',
        written: [{ id: 'a', applied: true, notices: [] }],
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav'), track('b', '/m/b.wav')])
    expect(await q.apply(closed)).toEqual({
      status: 'refused',
      reason: 'write-failed',
      applied: {
        status: 'applied',
        tracks: 1,
        changes: 0,
        notices: [],
        written: [{ path: '/m/a.wav', wanted: [{ id: '3000', name: 'Makina' }] }],
        outcomes: [{ id: 'a', applied: true, notices: [] }],
      },
    })
    expect(q.queuedOps().map((op) => op.id)).toEqual(['b'])
  })

  // Each write asks the DJ to close rekordbox again: a change he made there before closing it
  // for a later write is his, and what the failed batch leaves queued must still see it.
  it('moves no stamp of what a failed batch leaves queued over a change the DJ made between its writes', async () => {
    const d = deps({
      nodeStamps: vi.fn<QueueDeps['nodeStamps']>(async () => ({ '3000': 300 })),
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, _ops, ensureClosed) => {
        await ensureClosed()
        return {
          ok: false,
          reason: 'write-failed',
          written: [{ id: 'a', applied: true, notices: [] }],
          stamped: { '3000': { from: [250], to: 300 } },
        }
      }),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav'), track('b', '/m/b.wav', { stamps: { '3000': 100 } })])
    d.nodeStamps.mockResolvedValueOnce({ '3000': 100 })
    await q.apply(closed)
    expect((q.queuedOps()[0] as TrackOp).stamps).toEqual({ '3000': 100 })
  })

  it('moves the stamps of what a batch in several writes leaves queued by what those writes put on', async () => {
    const d = deps({
      nodeStamps: vi.fn<QueueDeps['nodeStamps']>(async () => ({ '3000': 999 })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([track('b', '/m/b.wav', { stamps: { '3000': 200 } })])
      return { ...applied(ops), stamped: { '3000': { from: [100, 200], to: 300 } } }
    })
    await q.apply(closed)
    expect((q.queuedOps()[0] as TrackOp).stamps).toEqual({ '3000': 300 })
  })

  it('keeps showing what already waited while a new change is written', async () => {
    let finish: (r: BatchResult) => void = () => {}
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(
        () => new Promise<BatchResult>((r) => (finish = r)),
      ),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    const running = q.applyNew([rename], closed)
    await new Promise((r) => setTimeout(r, 5))
    expect(q.state()).toMatchObject({ tracks: 1, changes: 0 })
    finish(applied([rename]))
    await running
  })

  it('says it is writing while an apply runs and lets a quit wait for it to finish', async () => {
    let finish: (r: BatchResult) => void = () => {}
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(
        () => new Promise<BatchResult>((r) => (finish = r)),
      ),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    expect(q.busy()).toBe(false)
    const running = q.apply(closed)
    let idle = false
    const waiting = q.settled().then(() => {
      idle = true
    })
    await new Promise((r) => setTimeout(r, 5))
    expect(q.busy()).toBe(true)
    expect(idle).toBe(false)
    finish(applied([rename]))
    await running
    await waiting
    expect(q.busy()).toBe(false)
  })

  it('holds every automatic apply after a write left the collection unknown, so the only good backup is never overwritten', async () => {
    const onSettled = vi.fn()
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: false,
        reason: 'write-unknown',
      })),
      onSettled,
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    expect(await q.apply(closed)).toEqual(ON_HOLD)
    expect(onSettled).not.toHaveBeenCalled()
    d.repoint.mockClear()
    d.applyBatch.mockClear()
    const again = createRekordboxQueue({ ...d, onChange: vi.fn() })
    expect(again.state().halted).toBe(true)
    expect(await again.apply(closed)).toEqual(ON_HOLD)
    expect(d.repoint).not.toHaveBeenCalled()
    expect(d.applyBatch).not.toHaveBeenCalled()
  })

  it('lets the user apply a held queue on purpose, and is no longer held once it writes', async () => {
    const d = deps()
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    expect(await q.apply(closed, { manual: true })).toMatchObject({ status: 'applied' })
    expect(q.state().halted).toBeUndefined()
  })

  // Its moves found no track of theirs, so nothing was written over what broke.
  it('stays held when only moves that changed nothing went before changes that are refused', async () => {
    const d = deps({
      repoint: vi.fn(async () => [{ written: false as const, reason: 'no-match' }]),
    })
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'rekordbox-running' })
    await q.apply(closed, { manual: true })
    expect(q.state().halted).toBe(true)
  })

  // What broke is still broken, so its steps are still needed. With nothing waiting, Discard ends it.
  it('stays held with nothing waiting when the only move that waited found no track', async () => {
    const d = deps({
      repoint: vi.fn(async () => [{ written: false as const, reason: 'no-match' }]),
    })
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    q.drop(rename.id)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    await q.apply(closed, { manual: true })
    expect(q.state()).toMatchObject({ halted: true, items: [] })
  })

  it('stays held when the changes that waited were already there, since nothing was written', async () => {
    const d = deps()
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    d.applyBatch.mockResolvedValueOnce({
      ok: true,
      wrote: false,
      outcomes: [{ id: rename.id, applied: true, notices: [] }],
    })
    await q.apply(closed, { manual: true })
    expect(q.state()).toMatchObject({ halted: true, items: [] })
  })

  // The file of the queue is written whole each time, and the window is told.
  it.each([
    ['only a move waited and it went in', 1, { ok: true, wrote: true, outcomes: [] }, false],
    ['the changes are refused', 0, { ok: false, reason: 'write-failed' }, true],
  ] as [string, number, BatchResult, boolean][])(
    'saves itself no more than it has to when nothing is on hold and %s',
    async (_, times, result, change) => {
      const d = deps()
      d.applyBatch.mockResolvedValue(result)
      const q = createRekordboxQueue(d)
      if (change) q.enqueue([rename])
      else q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
      const write = vi.spyOn(d.store, 'write')
      await q.apply(closed)
      expect(write).toHaveBeenCalledTimes(times)
    },
  )

  describe('with files of its library half written', () => {
    const onHold = async (names: string[], made: string[] = []) => {
      const dir = mkdtempSync(join(tmpdir(), 'surco-hold-'))
      const at = (name: string) => join(dir, name)
      for (const name of [...names, ...made]) writeFileSync(at(name), 'half')
      const d = deps()
      d.applyBatch.mockResolvedValueOnce({
        ok: false,
        reason: 'write-unknown',
        broke: [
          {
            store: 'library',
            files: [
              ...names.map((name) => ({ path: at(name), copy: at(`${name} copy`) })),
              ...made.map((name) => ({ path: at(name), copy: null })),
            ],
          },
        ],
      })
      const q = createRekordboxQueue(d)
      q.enqueue([rename])
      await q.apply(closed)
      // A later try that puts in these files whole, and no other.
      const writes = async (...written: string[]) => {
        d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
          await ensureClosed()
          for (const name of written) writeFileSync(at(name), `whole ${name}`)
          return applied(ops)
        })
        return q.apply(closed, { manual: true })
      }
      const held = () =>
        q.state().broke?.flatMap((b) => b.files.map((file) => file.path.slice(dir.length + 1)))
      return { at, d, q, writes, held }
    }

    const moveTo = (from: string, to: string) => ({ from, to })

    // A copy the DJ puts back later is from before it, and nobody asks for the move again.
    it('remembers which tracks moved since it began, also after Surco is opened again', async () => {
      const { d, q, writes } = await onHold(['database V2', 'A.crate'])
      q.enqueue([rename], [moveTo('/m/b.mp3', '/m/b.wav'), moveTo('/m/c.wav', '/m/c.wav')])
      d.repoint.mockResolvedValueOnce([{ written: true }, { written: true }])
      await writes('A.crate')
      const moved = [{ path: '/m/b.wav' }, { path: '/m/c.wav', inPlace: true }]
      expect(q.state().moved).toEqual(moved)
      expect(createRekordboxQueue(d).state().moved).toMatchObject(moved)
      q.enqueue([], [moveTo('/m/b.wav', '/m/b.aiff'), moveTo('/m/d.mp3', '/m/d.wav')])
      d.repoint.mockResolvedValueOnce([{ written: true }, { written: false, reason: 'no-match' }])
      await q.apply(closed, { manual: true })
      expect(q.state().moved).toMatchObject([
        { path: '/m/c.wav', inPlace: true },
        { path: '/m/b.aiff' },
      ])
    })

    // Put back or not, one marked for nothing is only one more to look at.
    it.each(['discard', 'discardCurrent'] as const)(
      'hands over the tracks that moved when %s ends it',
      async (ends) => {
        const onLeftOut = vi.fn()
        const { d, q, writes } = await onHold(['database V2', 'A.crate'])
        Object.assign(d, { onLeftOut })
        q.enqueue([rename], [moveTo('/m/b.mp3', '/m/b.wav')])
        await writes('A.crate')
        expect(onLeftOut).not.toHaveBeenCalled()
        q[ends]()
        expect(onLeftOut).toHaveBeenCalledExactlyOnceWith(['/m/b.wav'])
        expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [] })
      },
    )

    // The last one was written over whatever the DJ had put back by then, so it is not lost.
    it('hands over those of before when an apply ends it, and not its own', async () => {
      const onLeftOut = vi.fn()
      const { d, q, writes } = await onHold(['database V2', 'A.crate'])
      Object.assign(d, { onLeftOut })
      q.enqueue([rename], [moveTo('/m/b.mp3', '/m/b.wav')])
      await writes('A.crate')
      q.enqueue([rename], [moveTo('/m/c.mp3', '/m/c.wav')])
      await writes('database V2')
      expect(q.state().halted).toBeUndefined()
      expect(onLeftOut).toHaveBeenCalledExactlyOnceWith(['/m/b.wav'])
    })

    it('remembers no move of a library that is not on hold', async () => {
      const onLeftOut = vi.fn()
      const d = deps({ onLeftOut })
      const q = createRekordboxQueue(d)
      q.enqueue([], [moveTo('/m/b.mp3', '/m/b.wav')])
      await q.apply(closed)
      expect(q.state().moved).toBeUndefined()
      expect(onLeftOut).not.toHaveBeenCalled()
    })

    // Its cues may have moved already, and asked again they would move twice. One that changes
    // file is found at the old one or at the new one.
    it('does not ask again for the move of a file rewritten in place whose write ended unknown', async () => {
      const { d, q } = await onHold(['database V2'])
      q.enqueue([], [moveTo('/m/b.mp3', '/m/b.wav'), moveTo('/m/c.wav', '/m/c.wav')])
      d.repoint.mockResolvedValueOnce([
        { written: false, reason: 'write-unknown' },
        { written: false, reason: 'write-unknown' },
      ])
      await q.apply(closed, { manual: true })
      expect(q.queuedRepoints()).toEqual([moveTo('/m/b.mp3', '/m/b.wav')])
      expect(q.state().moved).toEqual([{ path: '/m/c.wav', inPlace: true }])
    })

    // Serato: `database V2` stayed half written, and what went in was a crate.
    it('keeps its hold for the ones a later apply did not write', async () => {
      const { q, writes, held } = await onHold(['database V2', 'A.crate'])
      await writes('A.crate')
      expect(held()).toEqual(['database V2'])
      expect(q.state()).toMatchObject({ halted: true, items: [] })
      q.enqueue([rename])
      await writes('database V2')
      expect(q.state().halted).toBeUndefined()
    })

    it('does not take what the DJ put back while his program was being closed for a write of it', async () => {
      const { at, d, q, held } = await onHold(['database V2'])
      d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
        await ensureClosed()
        return applied(ops)
      })
      await q.apply(
        async () => {
          writeFileSync(at('database V2'), 'put back')
          return true
        },
        { manual: true },
      )
      expect(held()).toEqual(['database V2'])
    })

    // Nobody will write it again, and there is nothing left to do with it.
    it('asks no more for one that had to go and is gone', async () => {
      const { at, q, writes } = await onHold(['database V2'], ['New.crate'])
      rmSync(at('New.crate'))
      await writes('database V2')
      expect(q.state().halted).toBeUndefined()
    })

    // The batch was undone, so the file it touched is the half written one again.
    it('lets go of nothing when the rest is refused, though its move went in', async () => {
      const { at, d, q, held } = await onHold(['database V2'])
      q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
      d.applyBatch.mockImplementationOnce(async () => {
        writeFileSync(at('database V2'), 'undone')
        return { ok: false, reason: 'write-failed' }
      })
      await q.apply(closed, { manual: true })
      expect(held()).toEqual(['database V2'])
    })
  })

  // The write would take the place of the one copy that puts the library back.
  it('writes nothing while it cannot keep the copy of the hold under another name', async () => {
    const at = join(mkdtempSync(join(tmpdir(), 'surco-queue-')), 'master.db')
    const copy = backupOf(at, 'backup')
    mkdirSync(dirname(copy), { recursive: true })
    writeFileSync(copy, 'sound')
    writeFileSync(join(dirname(copy), 'history'), 'in the way')
    const d = deps({ collection: () => at })
    d.applyBatch.mockResolvedValueOnce({
      ok: false,
      reason: 'write-unknown',
      broke: [{ store: 'library', files: [{ path: at, copy }] }],
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    d.applyBatch.mockClear()
    const again = await q.apply(closed, { manual: true })
    expect(again).toMatchObject({ status: 'refused', reason: 'backup-failed' })
    expect(d.applyBatch).not.toHaveBeenCalled()
    expect(q.state()).toMatchObject({ halted: true, changes: 1 })
    rmSync(join(dirname(copy), 'history'))
    expect(await q.apply(closed, { manual: true })).toMatchObject({ status: 'applied' })
  })

  // VirtualDJ's database was on hold and this try put it in whole; only its lists were turned
  // down, which left them as they were. Nothing is half written any more.
  it('is no longer held once what broke is written, though the rest is refused', async () => {
    const d = deps({ stores: ['database', 'lists'] })
    d.applyBatch.mockResolvedValueOnce({
      ok: false,
      reason: 'write-unknown',
      broke: [{ store: 'database', files: [] }],
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-failed', sound: ['database'] })
    await q.apply(closed, { manual: true })
    expect(q.state().halted).toBeUndefined()
    expect(q.state().changes).toBe(1)
  })

  it('is no longer held once the user discards', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: false,
        reason: 'write-unknown',
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    q.discard()
    expect(q.state().halted).toBeUndefined()
  })

  it('never applies what was queued for one collection to another, and counts it as waiting elsewhere', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([rename], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    at = '/real/master.db'
    const again = createRekordboxQueue({ ...d, onChange: vi.fn() })
    expect(again.state()).toEqual({ tracks: 0, changes: 0, items: [], elsewhere: 2 })
    expect(await again.apply(closed)).toEqual({ status: 'empty' })
    expect(d.repoint).not.toHaveBeenCalled()
    expect(d.applyBatch).not.toHaveBeenCalled()
  })

  // Pointing Surco at a copy of the collection used to throw away every change made there
  // while the queue still held the original's. Each collection keeps its own now.
  it('keeps the changes read from this collection in its own queue while another collection waits', () => {
    let at = '/copy/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([rename])
    at = '/real/master.db'
    q.enqueue([track('a', '/m/a.wav')])
    expect(q.state().items.map((i) => i.key)).toEqual(['track:/m/a.wav'])
    expect(q.state().elsewhere).toBe(1)
  })

  it('names the paths of the tracks the write added to rekordbox, so they can wait for its analysis', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => ({
        ok: true,
        wrote: true,
        outcomes: ops.map((o) => ({
          id: o.id,
          applied: true,
          notices: [],
          contentId: `c-${o.id}`,
          ...(o.id === 'new' ? { added: true as const } : {}),
        })),
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('new', '/m/new.wav'), track('old', '/m/old.wav')])
    expect(await q.apply(closed)).toMatchObject({
      status: 'applied',
      added: [{ path: '/m/new.wav', contentId: 'c-new' }],
    })
  })

  it('counts a track the batch inserted even when its op left the queue during the write', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, ops) => {
      q.discard()
      return {
        ok: true,
        wrote: true,
        outcomes: ops.map((o) => ({
          id: o.id,
          applied: true,
          notices: [],
          contentId: 'c-new',
          added: true as const,
        })),
      }
    })
    q.enqueue([track('new', '/m/new.wav')])
    expect(await q.apply(closed)).toMatchObject({
      added: [{ path: '/m/new.wav', contentId: 'c-new' }],
    })
  })

  it('names no added path when the write added nothing', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([track('old', '/m/old.wav')])
    expect(await q.apply(closed)).not.toHaveProperty('added')
  })

  it('applies each collection only what was queued for it, once it is the one in use', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    at = '/real/master.db'
    q.enqueue([track('a', '/m/a.wav')])
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1, changes: 0 })
    expect(d.applyBatch).toHaveBeenLastCalledWith(
      '/real/master.db',
      [track('a', '/m/a.wav')],
      expect.any(Function),
      expect.any(Function),
    )
    expect(q.isEmpty()).toBe(false)
    at = '/copy/master.db'
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 0, changes: 1 })
    expect(d.applyBatch).toHaveBeenLastCalledWith(
      '/copy/master.db',
      [rename],
      expect.any(Function),
      expect.any(Function),
    )
    expect(q.isEmpty()).toBe(true)
  })

  it('survives a restart with the queues of two collections', () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    at = '/real/master.db'
    q.enqueue([track('a', '/m/a.wav')])
    const again = createRekordboxQueue({ ...d, onChange: vi.fn() })
    expect(again.state().items.map((i) => i.key)).toEqual(['track:/m/a.wav'])
    at = '/copy/master.db'
    expect(again.state().items.map((i) => i.key)).toEqual(['edit:e1'])
  })

  // The file written before there was a queue per collection holds one collection's changes.
  // They stay that collection's, and are applied to it and to no other.
  it('keeps a queue file from before as the queue of the collection it was made for', async () => {
    const store = memoryStore(
      JSON.stringify({ version: 1, repoints: [], ops: [rename], collection: '/a/master.db' }),
    )
    let at = '/b/master.db'
    const d = deps({ store, collection: () => at })
    const q = createRekordboxQueue(d)
    expect(q.state().elsewhere).toBe(1)
    q.enqueue([track('b', '/m/b.wav')])
    at = '/a/master.db'
    expect(q.state().items.map((i) => i.key)).toEqual(['edit:e1'])
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', changes: 1 })
    expect(d.applyBatch).toHaveBeenCalledWith(
      '/a/master.db',
      [rename],
      expect.any(Function),
      expect.any(Function),
    )
    expect(store.aside).toBe(false)
  })

  // The ids an op records are optional, so a queue written before them loads and is handed to
  // the writer exactly as it was saved.
  it('hands the writer a queue saved before queued ids exactly as it was saved', async () => {
    const saved: QueueOp[] = [
      {
        id: 'e1',
        kind: 'edit',
        edit: { kind: 'add', playlistId: '3000', tracks: [{ paths: ['/m/a.wav'] }] },
        stamps: { '3000': 5 },
      },
      {
        id: 'e2',
        kind: 'edit',
        edit: { kind: 'move', playlistId: '3000', linkIds: ['h1'], beforeLinkId: null },
        stamps: {},
      },
    ]
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        queues: [{ repoints: [], ops: saved, collection: '/c/master.db' }],
      }),
    )
    const d = deps({ store })
    const q = createRekordboxQueue(d)
    expect(q.queuedOps()).toEqual(saved)
    await q.apply(closed)
    expect(d.applyBatch).toHaveBeenCalledWith(
      '/c/master.db',
      saved,
      expect.any(Function),
      expect.any(Function),
    )
  })

  it('discards only what waits for the collection in use', () => {
    let at = '/copy/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([rename])
    at = '/real/master.db'
    q.enqueue([track('a', '/m/a.wav')])
    q.discard()
    expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
  })

  // With nothing waiting for this collection, the pill shows only what waits for another,
  // and Discard is how the DJ lets go of a collection that is not coming back.
  it('discards what waits for other collections when nothing waits for this one', () => {
    let at = '/copy/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([rename])
    at = '/real/master.db'
    q.discard()
    expect(q.isEmpty()).toBe(true)
  })

  it('a restore discards only what waits for the restored collection, even when nothing waits for it', () => {
    let at = '/copy/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([rename])
    at = '/real/master.db'
    q.discardCurrent()
    expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
    q.enqueue([track('a', '/m/a.wav')])
    q.discardCurrent()
    expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
  })

  // The moves a discard drops will never be written, so whoever tracks them (To review)
  // has to hear which ones, whether the DJ discarded or a restore did.
  it('hands the repoints a discard or a restore drops to onDiscard, and none on an apply', async () => {
    const onDiscard = vi.fn()
    const q = createRekordboxQueue(deps({ onDiscard }))
    const a = { from: '/m/a.mp3', to: '/m/a.flac', replaced: true as const }
    const b = { from: '/m/b.mp3', to: '/m/b.flac', replaced: true as const }
    q.enqueue([], [a])
    await q.apply(closed)
    expect(onDiscard).not.toHaveBeenCalled()
    q.enqueue([], [a])
    q.discard()
    expect(onDiscard).toHaveBeenLastCalledWith([a], [])
    q.enqueue([rename], [b])
    q.discardCurrent()
    expect(onDiscard).toHaveBeenLastCalledWith([b], [rename])
  })

  // Surco's marks for a new track wait on their op: a discard forgets them, so whoever
  // keeps them has to hear which ops went, even with no repoint among them.
  it('hands the ops a discard or a restore drops to onDiscard too', () => {
    const onDiscard = vi.fn()
    const q = createRekordboxQueue(deps({ onDiscard }))
    q.enqueue([rename])
    q.discard()
    expect(onDiscard).toHaveBeenLastCalledWith([], [rename])
    q.enqueue([rename])
    q.discardCurrent()
    expect(onDiscard).toHaveBeenCalledTimes(2)
    expect(onDiscard).toHaveBeenLastCalledWith([], [rename])
  })

  // What hangs on an op waiting (a relocated save's answer) is let go of as it leaves the queue,
  // not when the batch returns: in between the queue still names it, and whatever asks then
  // would be kept after it left.
  it('tells the ops a batch takes out, with their outcomes, as they leave the queue', async () => {
    let stillQueued: string[] = []
    const q = createRekordboxQueue(
      deps({
        applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
          ok: false,
          reason: 'write-failed',
          written: [{ id: 'a', applied: false, notices: [] }],
        })),
        onSettled: (ops, outcomes) => {
          stillQueued = q.queuedOps().map((op) => op.id)
          settled.push([ops.map((op) => op.id), outcomes.map((o) => o.id)])
        },
      }),
    )
    const settled: [string[], string[]][] = []
    q.enqueue([track('a', '/m/a.wav'), track('b', '/m/b.wav')])
    await q.apply(closed)
    expect(settled).toEqual([[['a'], ['a']]])
    expect(stillQueued).toEqual(['b'])
  })

  // A save undone while the batch writes left the queue then, and was told then: a save queued
  // after it for the same track is not, and its answer must not go with the batch's close.
  it('tells only the ops the batch takes out, not one undone while it wrote', async () => {
    const settled: string[][] = []
    let q: ReturnType<typeof createRekordboxQueue> | undefined
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => {
        q?.drop('a')
        q?.enqueue([track('b', '/m/a.wav')])
        return {
          ok: true,
          wrote: true,
          outcomes: ops.map((o) => ({ id: o.id, applied: false, notices: [] })),
        }
      }),
      onSettled: (ops) => settled.push(ops.map((op) => op.id)),
    })
    q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav'), rename])
    await q.apply(closed)
    expect(settled).toEqual([['e1']])
    expect(q.queuedOps().map((op) => op.id)).toEqual(['b'])
  })

  // A cancelled transfer of thousands of tracks takes them all out at once: one save and one
  // broadcast, not one per op, or Surco freezes for minutes.
  it('takes many ops out with one save and one broadcast, and tells each one taken', () => {
    const onDrop = vi.fn()
    const d = deps({ onDrop })
    const write = vi.spyOn(d.store, 'write')
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav'), track('b', '/m/b.wav'), rename])
    write.mockClear()
    d.onChange.mockClear()
    q.dropMany(['a', 'e1', 'gone'])
    expect(write).toHaveBeenCalledTimes(1)
    expect(d.onChange).toHaveBeenCalledTimes(1)
    expect(q.queuedOps().map((op) => op.id)).toEqual(['b'])
    expect(onDrop.mock.calls.map(([op]) => op.id)).toEqual(['a', 'e1'])
  })

  it('lifts the hold on this collection without discarding what waits for another', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    at = '/real/master.db'
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    q.enqueue([track('a', '/m/a.wav')])
    await q.apply(closed)
    q.drop('a')
    q.discard()
    expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [], elsewhere: 1 })
  })

  it('holds only the collection a write left unknown', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    await q.apply(closed)
    at = '/real/master.db'
    q.enqueue([track('a', '/m/a.wav')])
    expect(q.state().halted).toBeUndefined()
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1 })
    at = '/copy/master.db'
    expect(q.state().halted).toBe(true)
  })

  // The DJ only sees "could not save" on screen: the log line naming the collection and the
  // reason is what tells a report from a user's machine apart from the next one.
  it('logs why a run was refused and for which collection', async () => {
    const d = deps({ collection: () => '/t/collection.nml' })
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'unreadable' })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    vi.mocked(log.warn).mockClear()
    await q.apply(closed)
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/\/t\/collection\.nml.*unreadable/))
  })

  it('logs a run refused before reaching any collection', async () => {
    let at = '/t/collection.nml'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([track('a', '/m/a.wav')])
    at = ''
    vi.mocked(log.warn).mockClear()
    await q.apply(closed)
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('unreadable'))
  })

  it('logs the notices a run hands back, the cues it could not keep among them', async () => {
    const d = deps()
    d.applyBatch.mockImplementationOnce(async (_c, ops) => ({
      ok: true,
      wrote: true,
      outcomes: ops.map((o) => ({
        id: o.id,
        applied: true,
        notices: [{ code: 'cues-slot-dropped' as const, track: 'Maniac' }],
      })),
    }))
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    vi.mocked(log.warn).mockClear()
    await q.apply(closed)
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/cues-slot-dropped.*Maniac/))
  })

  // Engine open across two batches that each rewrote the same file in place: the row still
  // records the size from before the first, and owes both cuts. Replacing the first entry
  // with the second left a size the row never had, so neither cut ever landed.
  it('stacks a second rewrite in place onto the one already waiting for the same file', async () => {
    const d = deps({ stack: stackRepoint })
    const q = createRekordboxQueue(d)
    q.enqueue(
      [],
      [{ from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: 1000 }, fromBytes: 100 }],
    )
    q.enqueue(
      [],
      [{ from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: 900 }, fromBytes: 90 }],
    )
    await q.apply(closed)
    expect(d.repoint).toHaveBeenCalledWith(expect.any(String), [
      { from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: 1900 }, fromBytes: 100 },
    ])
  })

  // rekordbox open: a replacement in place moved the audio 1.5 s and the DJ then retagged the
  // track. Both wait for the same file, and the retag must not wipe the cue move queued
  // before it, or rekordbox's pads fire 1.5 s early while Engine DJ's play right.
  it('keeps a queued cue move when a retag of the same file joins it', async () => {
    const d = deps({ stack: stackRepoint })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.aiff', to: '/m/b.aiff', audio: { cueShiftMs: 1500 } }])
    q.enqueue([], [{ from: '/m/b.aiff', to: '/m/b.aiff', fromBytes: 120 }])
    await q.apply(closed)
    expect(d.repoint).toHaveBeenCalledWith(expect.any(String), [
      { from: '/m/b.aiff', to: '/m/b.aiff', audio: { cueShiftMs: 1500 }, fromBytes: 120 },
    ])
  })

  // A damage repair queued while Engine DJ was open and staged again from a fresh scan is the
  // same repair: summed, it moved every cue twice.
  it('keeps one damage repair when the same one is queued again', async () => {
    const d = deps({ stack: stackRepoint })
    const q = createRekordboxQueue(d)
    const repair = {
      from: '/m/b.wav',
      to: '/m/b.wav',
      fromBytes: 100,
      expectTrackData: { sampleRate: 48000, sampleCount: 480000 },
      engineShift: { trimmedMs: 1240, sampleCount: 441000 },
    }
    q.enqueue([], [repair])
    q.enqueue([], [{ ...repair }])
    expect(q.queuedRepoints()).toEqual([repair])
    await q.apply(closed)
    expect(d.repoint).toHaveBeenCalledWith(expect.any(String), [repair])
  })

  // A genre rewrite while Engine DJ is open queues the file's new size behind the repair. The
  // stacked entry still has to be the guarded repair, length included.
  it('keeps a damage repair guarded when a size follow stacks on it', async () => {
    const d = deps({ stack: stackRepoint })
    const q = createRekordboxQueue(d)
    const guard = { sampleRate: 44100, sampleCount: 441000 }
    q.enqueue([], [{ from: '/m/b.wav', to: '/m/b.wav', expectTrackData: guard, fixLength: true }])
    q.enqueue([], [{ from: '/m/b.wav', to: '/m/b.wav', fromBytes: 120 }])
    expect(q.queuedRepoints()).toEqual([
      { from: '/m/b.wav', to: '/m/b.wav', fromBytes: 120, expectTrackData: guard, fixLength: true },
    ])
  })

  it('keeps the size follow under a damage repair queued after it', async () => {
    const d = deps({ stack: stackRepoint })
    const q = createRekordboxQueue(d)
    const guard = { sampleRate: 44100, sampleCount: 441000 }
    q.enqueue([], [{ from: '/m/b.wav', to: '/m/b.wav', fromBytes: 120 }])
    q.enqueue(
      [],
      [
        {
          from: '/m/b.wav',
          to: '/m/b.wav',
          expectTrackData: guard,
          engineShift: { trimmedMs: 0, sampleRateHz: 48000 },
        },
      ],
    )
    expect(q.queuedRepoints()).toEqual([
      {
        from: '/m/b.wav',
        to: '/m/b.wav',
        fromBytes: 120,
        expectTrackData: guard,
        engineShift: { trimmedMs: 0, sampleRateHz: 48000 },
      },
    ])
  })

  // An Undo restores the original while the fix's own size write is being applied. Stacked
  // onto that entry, the restore kept the fix's starting size and stayed queued after the
  // apply took the entry it had read, so the next apply asked for a size the row no longer
  // had and the row kept the fix's size for good.
  it('queues a rewrite that arrives while the same file’s repoint is being applied on its own', async () => {
    let release: () => void = () => {}
    const d = deps({ stack: stackRepoint })
    d.repoint.mockImplementationOnce(async (_c, list) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return list.map((): LibraryRepointResult => ({ written: true }))
    })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.mp3', fromBytes: 100 }])
    const first = q.apply(closed)
    await vi.waitFor(() => expect(d.repoint).toHaveBeenCalledTimes(1))
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.mp3', fromBytes: 150 }])
    release()
    await first
    await q.apply(closed)
    expect(d.repoint).toHaveBeenLastCalledWith(expect.any(String), [
      { from: '/m/b.mp3', to: '/m/b.mp3', fromBytes: 150 },
    ])
  })

  // The same, with the program found open: the entry being written stays queued, so the one
  // that arrived meanwhile stacks onto it after all and the row gets both, once.
  it.each([
    ['refused', false],
    ['threw', true],
  ])(
    'stacks a rewrite that arrived during an apply that %s onto the entry it waited behind',
    async (_, throws) => {
      let release: () => void = () => {}
      const d = deps({ stack: stackRepoint })
      d.repoint.mockImplementationOnce(async (_c, list) => {
        await new Promise<void>((resolve) => {
          release = resolve
        })
        if (throws) throw new Error('disk gone')
        return list.map(
          (): LibraryRepointResult => ({ written: false, reason: 'rekordbox-running' }),
        )
      })
      const q = createRekordboxQueue(d)
      q.enqueue(
        [],
        [{ from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: 1000 }, fromBytes: 100 }],
      )
      const first = q.apply(closed)
      await vi.waitFor(() => expect(d.repoint).toHaveBeenCalledTimes(1))
      q.enqueue(
        [],
        [{ from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: -1000 }, fromBytes: 150 }],
      )
      release()
      await first.catch(() => undefined)
      await q.apply(closed)
      expect(d.repoint).toHaveBeenLastCalledWith(expect.any(String), [
        { from: '/m/b.mp3', to: '/m/b.mp3', engineShift: { trimmedMs: 0 }, fromBytes: 100 },
      ])
    },
  )

  // La colección vive en un disco desconectado. Lo que espera se ata a ella y se aplica al
  // volver el disco, no en otra colección que el DJ tenga montada mientras tanto.
  it('binds what waits for an unplugged collection to it, so it lands there when the drive is back', async () => {
    let at = ''
    const d = deps({ collection: () => at, configured: () => '/Volumes/Disco/master.db' })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.flac' }])
    at = '/Volumes/Otro/master.db'
    expect(await q.apply(closed)).toEqual({ status: 'empty' })
    expect(d.repoint).not.toHaveBeenCalled()
    at = '/Volumes/Disco/master.db'
    expect(await q.apply(closed)).toMatchObject({ status: 'applied' })
    expect(d.repoint).toHaveBeenCalledWith('/Volumes/Disco/master.db', [
      { from: '/m/b.mp3', to: '/m/b.flac' },
    ])
  })

  // The pill read "waits for you to close rekordbox" with rekordbox closed: what it waits
  // for is the drive, so the state says so and the pill can name it.
  it('says what waits is held for a collection whose drive is not connected', () => {
    let at = ''
    const q = createRekordboxQueue(
      deps({ collection: () => at, configured: () => '/Volumes/Disco/master.db' }),
    )
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.flac' }])
    expect(q.state().unplugged).toBe(true)
    at = '/Volumes/Disco/master.db'
    expect(q.state().unplugged).toBeUndefined()
  })

  // Pointing Surco at another collection in Settings left the pill on the old one's state
  // until a restart: nothing in the queue changed, so nothing told the window.
  it('tells the window its state again when asked, as it reads for the collection now in use', () => {
    let at = '/Volumes/Disco/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.flac' }])
    at = '/copy/master.db'
    vi.mocked(d.onChange).mockClear()
    q.announce()
    expect(d.onChange).toHaveBeenCalledWith(expect.objectContaining({ tracks: 0, elsewhere: 1 }))
  })

  it('does not call a queue held while no collection is found one for another collection', () => {
    let at = '/real/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([rename])
    at = ''
    expect(q.state().elsewhere).toBeUndefined()
  })

  it('belongs to the collection in use again once emptied', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    at = '/real/master.db'
    q.discard()
    q.enqueue([rename])
    expect(q.state().elsewhere).toBeUndefined()
    expect(await q.apply(closed)).toMatchObject({ status: 'applied' })
    expect(d.applyBatch).toHaveBeenCalledWith(
      '/real/master.db',
      [rename],
      expect.any(Function),
      expect.any(Function),
    )
  })

  it('does not write what the user discarded while rekordbox was being closed, and reports nothing for it', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, ops, ensureClosed, stillQueued) => {
      await ensureClosed()
      return applied(ops.filter((o) => stillQueued(o.id)))
    })
    q.enqueue([rename])
    const result = await q.apply(async () => {
      q.discard()
      return true
    })
    expect(result).toEqual({
      status: 'applied',
      tracks: 0,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [],
    })
  })

  // A transfer queues thousands of tracks in one go, and every writer asks per op whether it
  // is still queued: both stay linear, or Surco freezes for minutes.
  it('queues and writes a transfer of tens of thousands of tracks without stalling', async () => {
    const d = deps({ ordered: true })
    d.applyBatch.mockImplementation(async (_c, ops, _ensureClosed, stillQueued) =>
      applied(ops.filter((o) => stillQueued(o.id))),
    )
    const q = createRekordboxQueue(d)
    const ops = Array.from({ length: 40000 }, (_, i) =>
      track(`t${i}`, `/m/${i}.wav`, { add: true, wanted: [] }),
    )
    const began = performance.now()
    q.enqueue(ops)
    const result = await q.apply(closed)
    expect(performance.now() - began).toBeLessThan(1500)
    expect(result).toMatchObject({ status: 'applied' })
    expect(q.queuedOps()).toEqual([])
  })

  it('still folds a later pick of a file into the earlier ones queued in the same go', () => {
    const q = createRekordboxQueue(deps({ ordered: true }))
    q.enqueue([
      track('a', '/m/a.wav', { label: 'first' }),
      track('b', '/m/b.wav'),
      track('a2', '/m/a.wav', { label: 'second' }),
    ])
    expect(q.queuedOps().map((o) => o.kind === 'track' && o.label)).toEqual([
      'second',
      'b.wav',
      'second',
    ])
    q.enqueue([track('a3', '/m/a.wav', { label: 'third' })])
    expect(q.queuedOps().map((o) => [o.id, o.kind === 'track' && o.label])).toEqual([
      ['a', 'third'],
      ['b', 'b.wav'],
      ['a2', 'third'],
      ['a3', 'third'],
    ])
  })

  it('tells the window every time the queue changes', () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    q.discard()
    expect(d.onChange).toHaveBeenCalledTimes(2)
    expect(d.onChange).toHaveBeenLastCalledWith({ tracks: 0, changes: 0, items: [] })
  })

  it('applies the repoints before the batch so a track converted to WAV is found under its new path', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    const calls: string[] = []
    d.repoint.mockImplementation(async (_c, list) => {
      calls.push('repoint')
      return list.map(() => ({ written: true }))
    })
    d.applyBatch.mockImplementation(async (_c, ops) => {
      calls.push('batch')
      return applied(ops)
    })
    q.enqueue([track('a', '/m/b.wav')], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    expect(await q.apply(closed)).toEqual({
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [{ path: '/m/b.wav', wanted: [{ id: '3000', name: 'Makina' }] }],
      outcomes: [{ id: 'a', applied: true, notices: [] }],
    })
    expect(calls).toEqual(['repoint', 'batch'])
    expect(q.isEmpty()).toBe(true)
  })

  it('drops an operation the batch refused for a conflict because rekordbox won, and says so', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: true,
        wrote: false,
        outcomes: [{ id: 'e1', applied: false, reason: 'stale', notices: [] }],
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.notices).toEqual([
      { code: 'edit-changed', playlist: 'Makina' },
    ])
    expect(result.status === 'applied' && result.outcomes[0].notices).toEqual([
      { code: 'edit-changed', playlist: 'Makina' },
    ])
    expect(q.isEmpty()).toBe(true)
  })

  // Nothing changed in the program, so the notice must not say it did.
  it('says an edit refused for any reason but a conflict could not be written', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: true,
        wrote: false,
        outcomes: [{ id: 'e1', applied: false, reason: 'read-only', notices: [] }],
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.notices).toEqual([
      { code: 'edit-refused', playlist: 'Makina' },
    ])
  })

  it('lists each track it wrote with the playlists it carried and leaves out the one rekordbox refused', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: true,
        wrote: true,
        outcomes: [
          { id: 'a', applied: true, notices: [] },
          { id: 'b', applied: false, reason: 'stale', notices: [] },
          { id: 'e1', applied: true, notices: [] },
        ],
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([
      track('a', '/m/a.wav', { wanted: [{ name: 'Surco prueba A' }] }),
      track('b', '/m/b.wav'),
      rename,
    ])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.written).toEqual([
      { path: '/m/a.wav', wanted: [{ name: 'Surco prueba A' }] },
    ])
  })

  it('clears the picks of a track the library handled without writing it, and does not count it as a track done', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: true,
        wrote: false,
        outcomes: [{ id: 'a', applied: true, uncounted: true, notices: [] }],
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav', { wanted: [{ name: 'Crate' }] })])
    const result = await q.apply(closed)
    expect(result).toMatchObject({
      status: 'applied',
      tracks: 0,
      written: [{ path: '/m/a.wav', wanted: [{ name: 'Crate' }] }],
    })
  })

  it('keeps everything when the batch is refused because nothing written means nothing lost', async () => {
    const d = deps({
      applyBatch: vi.fn<QueueDeps['applyBatch']>(async () => ({
        ok: false,
        reason: 'backup-failed',
      })),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    expect(await q.apply(closed)).toEqual({ status: 'refused', reason: 'backup-failed' })
    expect(q.state().changes).toBe(1)
  })

  it('writes no batch when the repoints stop for the whole collection', async () => {
    const d = deps({
      repoint: vi.fn<QueueDeps['repoint']>(async () => [
        { written: false, reason: 'rekordbox-running' },
      ]),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/b.wav')], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    expect(await q.apply(closed)).toEqual({ status: 'refused', reason: 'rekordbox-running' })
    expect(d.applyBatch).not.toHaveBeenCalled()
    expect(q.state().items[0].parts).toContainEqual({ kind: 'repoint' })
  })

  it('asks nothing and writes nothing when the user keeps rekordbox open', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/b.wav')], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    expect(await q.apply(async () => false)).toEqual({ status: 'refused', reason: 'cancelled' })
    expect(d.repoint).not.toHaveBeenCalled()
  })

  it('keeps operations queued while an apply is running so a finishing conversion is not swept away', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops) => {
      q.enqueue([track('b', '/m/b.wav')])
      return applied(ops)
    })
    await q.apply(closed)
    expect(q.state().items.map((i) => i.key)).toEqual(['track:/m/b.wav'])
  })

  it('never runs two applies at once', async () => {
    const d = deps()
    const q = createRekordboxQueue(d)
    let inFlight = 0
    let most = 0
    d.applyBatch.mockImplementation(async (_c, ops) => {
      inFlight++
      most = Math.max(most, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return applied(ops)
    })
    q.enqueue([track('a', '/m/a.wav')])
    await Promise.all([q.apply(closed), q.apply(closed)])
    expect(most).toBe(1)
  })

  it('sets an unreadable file aside and starts empty', () => {
    const store = memoryStore('{ not json')
    const q = createRekordboxQueue(deps({ store }))
    expect(q.isEmpty()).toBe(true)
    expect(store.aside).toBe(true)
  })

  it('tells about a repoint the library found under more than one entry instead of dropping it', async () => {
    const d = deps({
      repoint: vi.fn<QueueDeps['repoint']>(async () => [{ written: false, reason: 'ambiguous' }]),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.notices).toEqual([
      { code: 'ambiguous', track: 'b.wav' },
    ])
    expect(result.status === 'applied' && result.tracks).toBe(0)
  })

  it('moves a queued stamp along with a playlist Surco itself just wrote so it never reads as a rekordbox change', async () => {
    const store = memoryStore()
    const nodeStamps = vi
      .fn<NonNullable<QueueDeps['nodeStamps']>>()
      .mockResolvedValueOnce({ '3000': 100, '3001': 50 })
      .mockResolvedValueOnce({ '3000': 200, '3001': 50 })
    const d = deps({ store, nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([
        track('b', '/m/b.wav', { stamps: { '3000': 100, '3001': 50 } }),
        track('c', '/m/c.wav', { stamps: { '3000': 90 } }),
      ])
      return applied(ops)
    })
    await q.apply(closed)
    const saved = savedQueue<TrackOp>(store)
    expect(saved.ops.map((o) => o.stamps)).toEqual([{ '3000': 200, '3001': 50 }, { '3000': 90 }])
  })

  it('moves the revision when it moves the stamps of what still waits, so a view kept for the old stamps is never answered again', async () => {
    let during = -1
    const nodeStamps = vi
      .fn<NonNullable<QueueDeps['nodeStamps']>>()
      .mockResolvedValueOnce({ '3000': 100 })
      .mockImplementationOnce(async () => {
        during = q.revision()
        return { '3000': 200 }
      })
    const d = deps({ nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([track('b', '/m/b.wav', { stamps: { '3000': 100 } })])
      return applied(ops)
    })
    await q.apply(closed)
    expect((q.queuedOps()[0] as TrackOp).stamps).toEqual({ '3000': 200 })
    expect(q.revision()).toBeGreaterThan(during)
  })

  async function stampsAfterBatch(
    batch: (ops: QueueOp[]) => BatchResult,
    second: () => Promise<Record<string, number>>,
  ) {
    const store = memoryStore()
    const nodeStamps = vi
      .fn<QueueDeps['nodeStamps']>()
      .mockResolvedValueOnce({ '3000': 100 })
      .mockImplementationOnce(second)
    const d = deps({ store, nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([track('b', '/m/b.wav', { stamps: { '3000': 100 } })])
      return batch(ops)
    })
    const result = await q.apply(closed)
    const saved = savedQueue<TrackOp>(store)
    return { result, saved }
  }

  it('refreshes no stamp when the batch wrote nothing since no node moved', async () => {
    const { saved } = await stampsAfterBatch(
      (ops) => ({ ...applied(ops), wrote: false }),
      async () => ({ '3000': 200 }),
    )
    expect(saved.ops.map((o) => o.stamps)).toEqual([{ '3000': 100 }])
  })

  it('keeps the recorded stamp of a node the batch deleted so the op still reads as stale', async () => {
    const { saved } = await stampsAfterBatch(applied, async () => ({}))
    expect(saved.ops.map((o) => o.stamps)).toEqual([{ '3000': 100 }])
  })

  it('still reports a write whose stamp read failed afterwards and has already dropped the applied ops', async () => {
    const { result, saved } = await stampsAfterBatch(applied, async () => {
      throw new Error('xml gone')
    })
    expect(result).toMatchObject({ status: 'applied', tracks: 1 })
    expect(saved.ops.map((o) => o.id)).toEqual(['b'])
  })

  // A row the program's database turns down would be turned down again, so it leaves the queue
  // with its notice instead of holding the later moves back.
  it('lets go of a track the library turned down, and says so', async () => {
    const d = deps({
      repoint: vi.fn<QueueDeps['repoint']>(async () => [
        { written: false, reason: 'turned-down' },
        { written: true },
      ]),
    })
    const q = createRekordboxQueue(d)
    q.enqueue(
      [],
      [
        { from: '/m/a.mp3', to: '/m/a.wav' },
        { from: '/m/b.mp3', to: '/m/b.wav' },
      ],
    )
    expect(await q.apply(closed)).toMatchObject({
      status: 'applied',
      tracks: 1,
      notices: [{ code: 'repoint-turned-down', track: 'a.wav' }],
    })
    expect(await q.apply(closed)).toEqual({ status: 'empty' })
  })

  it('tells about a conversion output that is missing instead of dropping the repoint', async () => {
    const d = deps({
      repoint: vi.fn<QueueDeps['repoint']>(async () => [
        { written: false, reason: 'output-missing' },
      ]),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.wav' }])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.notices).toEqual([
      { code: 'file-missing', track: 'b.wav' },
    ])
  })

  // The converted file is already another entry of the collection, so the entry with the
  // cues and playlists stays on the old file. Dropped without a word, the run said all was
  // well while the DJ kept playing the old file and the new one sat there without cues.
  it('tells about a repoint whose new file another entry already holds instead of dropping it', async () => {
    const d = deps({
      repoint: vi.fn<QueueDeps['repoint']>(async () => [{ written: false, reason: 'occupied' }]),
    })
    const q = createRekordboxQueue(d)
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.aiff' }])
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.notices).toEqual([
      { code: 'repoint-occupied', track: 'b.aiff' },
    ])
  })
})

describe('repoints the queue holds', () => {
  // A retry asks before handing a move again: one already queued may carry the tags and
  // artwork the run gave it, and a bare move by the same source would replace it.
  it('tells a source whose repoint waits for this collection, and forgets it once applied', async () => {
    let at = '/c/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([], [{ from: '/m/b.mp3', to: '/m/b.flac' }])
    expect(q.holdsRepoint('/m/b.mp3')).toBe(true)
    expect(q.holdsRepoint('/m/c.mp3')).toBe(false)
    at = '/d/master.db'
    expect(q.holdsRepoint('/m/b.mp3')).toBe(false)
    at = '/c/master.db'
    await q.apply(closed)
    expect(q.holdsRepoint('/m/b.mp3')).toBe(false)
  })
})

describe('cues in the queue', () => {
  const cues = (id: string, drops: number[], over: Partial<CuesOp> = {}): CuesOp => ({
    id,
    kind: 'cues',
    contentId: '103',
    path: '/m/a.wav',
    label: 'a',
    drops,
    previousDrops: [],
    fingerprint: 'f',
    ...over,
  })

  it('hands back the queued cues of a track so the editor can keep showing what will be written', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([cues('c1', [1000]), cues('c2', [2000], { contentId: '104', path: '/m/b.wav' })])
    expect(q.cuesOp('103')?.drops).toEqual([1000])
    expect(q.cuesOp('999')).toBeUndefined()
  })

  // Two tracks may share a title, and the window asks by the file which save was turned down.
  it('says the file of the cues that were turned down, and only of those', async () => {
    const q = createRekordboxQueue(
      deps({
        applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => ({
          ok: true,
          wrote: true,
          outcomes: ops.map(({ id }) => ({
            id,
            applied: id === 'in',
            notices: [{ code: id === 'in' ? 'cues-slot-dropped' : 'cues-changed', track: 'a' }],
          })),
        })),
      }),
    )
    q.enqueue([cues('in', [1000]), cues('out', [2000], { contentId: '104', path: '/m/b.wav' })])
    expect(await q.apply(async () => true)).toMatchObject({
      notices: [
        { code: 'cues-slot-dropped', track: 'a' },
        { code: 'cues-changed', track: 'a', path: '/m/b.wav' },
      ],
    })
  })

  it('forgets the queued cues of a track once they are dropped, since Undo takes the save back', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([cues('c1', [1000])])
    q.drop('c1')
    expect(q.cuesOp('103')).toBeUndefined()
    expect(q.isEmpty()).toBe(true)
  })

  it('keeps the latest cues of a track and shows them on the track line, since saving twice leaves the last marking', () => {
    const store = memoryStore()
    const q = createRekordboxQueue(deps({ store }))
    q.enqueue([track('t', '/m/a.wav', { contentId: '103' }), cues('c1', [1000])])
    q.enqueue([cues('c2', [2000])])
    const saved = savedQueue<QueueOp>(store)
    expect(saved.ops.filter((o) => o.kind === 'cues')).toEqual([cues('c2', [2000])])
    expect(q.state()).toEqual({
      tracks: 1,
      changes: 0,
      items: [
        {
          key: 'track:/m/a.wav',
          label: 'a.wav',
          parts: [{ kind: 'playlists', names: ['Makina'] }, { kind: 'cues' }],
        },
      ],
    })
  })

  const tags = (id: string, fields: TagsOp['fields']): TagsOp => ({
    id,
    kind: 'tags',
    path: '/m/a.wav',
    label: 'a.wav',
    fields,
  })

  it('keeps two syncs of the same track queued apart so neither field is lost', () => {
    const store = memoryStore()
    const queue = createRekordboxQueue(deps({ store }))
    queue.enqueue([tags('a', { tsng: 'T' })])
    queue.enqueue([tags('b', { tart: 'A' })])
    expect(savedQueue<QueueOp>(store).ops).toEqual([
      tags('a', { tsng: 'T' }),
      tags('b', { tart: 'A' }),
    ])
    expect(queue.state().items).toEqual([
      { key: 'track:/m/a.wav', label: 'a.wav', parts: [{ kind: 'tags' }, { kind: 'tags' }] },
    ])
  })

  // The window lists a waiting pair among the partners, so it needs the pair, not only its name.
  it('shows a waiting Matching pair as a change of its own, not as a track', () => {
    const queue = createRekordboxQueue(deps())
    queue.enqueue([
      {
        id: 'm',
        kind: 'match',
        action: 'add',
        pair: ['1', '2'],
        label: 'Let Yourself Go · Take Me Home',
      },
    ])
    expect(queue.state()).toEqual({
      tracks: 0,
      changes: 1,
      items: [
        {
          key: 'match:m',
          label: 'Let Yourself Go · Take Me Home',
          parts: [{ kind: 'matching', action: 'add', pair: ['1', '2'] }],
        },
      ],
    })
  })

  const comment = (id: string, count: string): CommentOp => ({
    id,
    kind: 'comment',
    contentId: '103',
    path: '/m/a.wav',
    label: 'a.wav',
    count,
    mode: 'prepend',
  })

  it('shows a waiting comment on the track line, and keeps only the latest count of a track, since counting again replaces the last one', () => {
    const store = memoryStore()
    const q = createRekordboxQueue(deps({ store }))
    q.enqueue([track('t', '/m/a.wav', { contentId: '103' }), comment('k1', '7')])
    q.enqueue([comment('k2', '8 - 4')])
    expect(savedQueue<QueueOp>(store).ops.filter((o) => o.kind === 'comment')).toEqual([
      comment('k2', '8 - 4'),
    ])
    expect(q.state()).toEqual({
      tracks: 1,
      changes: 0,
      items: [
        {
          key: 'track:/m/a.wav',
          label: 'a.wav',
          parts: [{ kind: 'playlists', names: ['Makina'] }, { kind: 'comment' }],
        },
      ],
    })
  })

  const analysis = (id: string, bpm: number): AnalysisOp => ({
    id,
    kind: 'analysis',
    contentId: '103',
    path: '/m/a.wav',
    label: 'a.wav',
    size: 1000,
    mtimeMs: 1,
    bpm,
    key: null,
    dir: '/own/abc',
  })

  it('shows nothing in the pill for a waiting analysis, since its wording is not decided yet', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([analysis('a1', 128)])
    expect(q.state()).toEqual({ tracks: 0, changes: 0, items: [] })
  })

  // The files of an analysis waiting for a collection that is not the one in use are still
  // needed: it is written when Surco points at that collection again.
  it('names the ops waiting for every collection, not only the one in use', () => {
    let at = '/copy/master.db'
    const q = createRekordboxQueue(deps({ collection: () => at }))
    q.enqueue([analysis('a1', 128)])
    at = '/real/master.db'
    q.enqueue([rename])
    expect(q.queuedOps()).toEqual([rename])
    expect(q.everyQueuedOp()).toEqual([analysis('a1', 128), rename])
  })

  // The add the analysis follows was already announced: a toast per analysed track would tell
  // the DJ nothing new. The notice still goes out empty, so the window reads the new BPM, key
  // and analysed state back from the collection.
  it('tells the window of a batch that only wrote Surco’s own analyses with nothing to show', async () => {
    const empty = { tracks: 0, changes: 0, notices: [], written: [] }
    const q = createRekordboxQueue(deps())
    q.enqueue([analysis('a1', 128), { ...analysis('a2', 128), contentId: '104', path: '/m/b.wav' }])
    const result = await q.apply(closed)
    expect(result).toMatchObject({ status: 'applied', tracks: 2 })
    expect(appliedNotice(result)).toEqual(empty)
    const refused = createRekordboxQueue(
      deps({
        applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => ({
          ok: true,
          wrote: false,
          outcomes: ops.map((o) => ({ id: o.id, applied: false, reason: 'stale', notices: [] })),
        })),
      }),
    )
    refused.enqueue([analysis('a1', 128)])
    expect(appliedNotice(await refused.apply(closed))).toEqual(empty)
  })

  it('announces a batch with an analysis and another change as it would without the analysis', async () => {
    const other = { ...analysis('a2', 128), contentId: '104', path: '/m/b.wav' }
    const refusing = () =>
      deps({
        applyBatch: vi.fn<QueueDeps['applyBatch']>(async (_c, ops) => ({
          ok: true,
          wrote: true,
          outcomes: ops.map((o) =>
            o.kind === 'analysis'
              ? { id: o.id, applied: true, notices: [] }
              : { id: o.id, applied: false, reason: 'stale', notices: [] },
          ),
        })),
      })
    for (const made of [deps, refusing])
      for (const extra of [[analysis('a1', 128)], [other], [analysis('a1', 128), other]]) {
        const plain = createRekordboxQueue(made())
        plain.enqueue([comment('k', '8'), rename])
        const mixed = createRekordboxQueue(made())
        mixed.enqueue([comment('k', '8'), ...extra, rename])
        const result = await mixed.apply(closed)
        expect(appliedNotice(result)).toEqual(appliedNotice(await plain.apply(closed)))
      }
  })

  // Surco's own analysis is a write the DJ did not ask for and the pill does not list. A batch
  // of those alone that is refused stays in the log: no toast, and the DJ's later writes are
  // not held behind it. Nothing was written, so the analyses go, folders and all, and rekordbox
  // analyses the tracks itself; trying them again with every later batch would only repeat it.
  it.each(['backup-failed', 'read-only', 'unreadable', 'write-failed'] as const)(
    'drops analyses alone that were refused with %s, quietly',
    async (reason) => {
      const onDiscard = vi.fn()
      const d = deps({ onDiscard })
      d.applyBatch.mockResolvedValueOnce({ ok: false, reason })
      const q = createRekordboxQueue(d)
      q.enqueue([analysis('a1', 128)])
      const result = await q.apply(closed)
      expect(result).toMatchObject({ status: 'refused', reason })
      expect(appliedNotice(result)).toBeNull()
      expect(q.state().halted).toBeUndefined()
      expect(q.isEmpty()).toBe(true)
      expect(onDiscard).toHaveBeenCalledWith([], [analysis('a1', 128)])
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(`refused: ${reason}`))
      q.enqueue([rename])
      expect(await q.apply(closed)).toMatchObject({ status: 'applied', changes: 1 })
    },
  )

  // A batch of analyses alone in several writes: what the earlier writes put in is in the
  // collection, so it is told as written, never as discarded; only the rest is dropped.
  it('drops only the analyses a failed batch did not write, and tells the written ones as written', async () => {
    const onDiscard = vi.fn()
    const d = deps({ onDiscard })
    d.applyBatch.mockResolvedValueOnce({
      ok: false,
      reason: 'write-failed',
      written: [{ id: 'a1', applied: true, notices: [] }],
    })
    const q = createRekordboxQueue(d)
    const other = { ...analysis('a2', 128), contentId: '104', path: '/m/b.wav' }
    q.enqueue([analysis('a1', 128), other])
    const result = await q.apply(closed)
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'write-failed',
      quiet: true,
      applied: { outcomes: [{ id: 'a1', applied: true, notices: [] }] },
    })
    expect(onDiscard).toHaveBeenCalledWith([], [other])
    expect(q.isEmpty()).toBe(true)
  })

  // A write left unknown means the rollback and the restore both failed: the collection is in a
  // state nobody knows, whatever the batch held. The queue halts and the DJ is told, as for any
  // batch, and the analyses stay for the next one, which may adopt the files they left.
  it('halts and tells a write left unknown on analyses alone, keeping them queued', async () => {
    const onDiscard = vi.fn()
    const d = deps({ onDiscard })
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([analysis('a1', 128)])
    const result = await q.apply(closed)
    expect(result).toEqual(ON_HOLD)
    expect(appliedNotice(result)).toEqual({ refused: 'write-unknown', broke: ON_HOLD.broke })
    expect(q.state().halted).toBe(true)
    expect(q.everyQueuedOp()).toEqual([analysis('a1', 128)])
    expect(onDiscard).not.toHaveBeenCalled()
    expect(await q.apply(closed)).toEqual(ON_HOLD)
    expect(d.applyBatch).toHaveBeenCalledTimes(1)
  })

  it.each(['backup-failed', 'read-only', 'unreadable', 'write-failed', 'write-unknown'] as const)(
    'refuses a batch holding an analysis and a change of the DJ’s with %s as before',
    async (reason) => {
      const onDiscard = vi.fn()
      const d = deps({ onDiscard })
      d.applyBatch.mockResolvedValueOnce({ ok: false, reason })
      const q = createRekordboxQueue(d)
      q.enqueue([analysis('a1', 128), rename])
      const result = await q.apply(closed)
      expect(result).toMatchObject({ status: 'refused', reason })
      expect(appliedNotice(result)).toMatchObject({ refused: reason })
      expect(q.everyQueuedOp()).toEqual([analysis('a1', 128), rename])
      expect(q.state().halted).toBe(reason === 'write-unknown' ? true : undefined)
      expect(onDiscard).not.toHaveBeenCalled()
    },
  )

  it('keeps counting an applied analysis as a track, so the waiting list settles at once', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([analysis('a1', 128)])
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1, changes: 0 })
  })

  it('keeps only the latest analysis of a track, as with comments, since a newer one replaces the last', () => {
    const store = memoryStore()
    const q = createRekordboxQueue(deps({ store }))
    q.enqueue([analysis('a1', 128)])
    q.enqueue([analysis('a2', 126)])
    expect(savedQueue<QueueOp>(store).ops).toEqual([analysis('a2', 126)])
  })

  it('counts an applied comment as a track done, so "Listo en rekordbox" appears', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([comment('k', '8')])
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1, changes: 0 })
  })

  it('moves no stamp for a queued comment after a batch wrote, since comments carry none, and still moves the stamps queued after it', async () => {
    const store = memoryStore()
    const nodeStamps = vi
      .fn<QueueDeps['nodeStamps']>()
      .mockResolvedValueOnce({ '3000': 100 })
      .mockResolvedValueOnce({ '3000': 200 })
    const d = deps({ store, nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([comment('k', '8'), track('b', '/m/b.wav', { stamps: { '3000': 100 } })])
      return applied(ops)
    })
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1 })
    expect(savedQueue<QueueOp>(store).ops).toEqual([
      comment('k', '8'),
      track('b', '/m/b.wav', { stamps: { '3000': 200 } }),
    ])
  })

  it('counts an applied Matching pair as a change, so the notice says something landed', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([{ id: 'm', kind: 'match', action: 'remove', pair: ['1', '2'], label: 'x' }])
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 0, changes: 1 })
  })

  it('moves no stamp for queued tags after a batch wrote, since tags carry none', async () => {
    const store = memoryStore()
    const nodeStamps = vi
      .fn<QueueDeps['nodeStamps']>()
      .mockResolvedValueOnce({ '3000': 100 })
      .mockResolvedValueOnce({ '3000': 200 })
    const d = deps({ store, nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([tags('t', { tsng: 'T' })])
      return applied(ops)
    })
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1 })
    expect(savedQueue<QueueOp>(store).ops).toEqual([tags('t', { tsng: 'T' })])
  })

  it('counts the tracks a batch of cues alone wrote so "Listo en rekordbox" appears, and leaves them out of the written playlists', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([
      cues('c1', [1000]),
      cues('c2', [2000], { contentId: '104', path: '/m/b.wav', label: 'b' }),
    ])
    expect(await q.apply(closed)).toMatchObject({
      status: 'applied',
      tracks: 2,
      changes: 0,
      written: [],
    })
    expect(q.isEmpty()).toBe(true)
  })

  it('names the files whose cues it wrote, so the editor that sent them can confirm the save where the button is', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([
      track('t', '/m/z.wav'),
      cues('c1', [1000]),
      cues('c2', [2000], { contentId: '104', path: '/m/b.wav', label: 'b' }),
    ])
    expect(await q.apply(closed)).toMatchObject({
      status: 'applied',
      cues: ['/m/a.wav', '/m/b.wav'],
    })
  })

  it('moves no stamp for queued cues after a batch wrote, since cues carry none', async () => {
    const store = memoryStore()
    const nodeStamps = vi
      .fn<QueueDeps['nodeStamps']>()
      .mockResolvedValueOnce({ '3000': 100 })
      .mockResolvedValueOnce({ '3000': 200 })
    const d = deps({ store, nodeStamps })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav')])
    d.applyBatch.mockImplementationOnce(async (_c, ops, ensureClosed) => {
      await ensureClosed()
      q.enqueue([cues('c1', [1000]), track('b', '/m/b.wav', { stamps: { '3000': 100 } })])
      return applied(ops)
    })
    expect(await q.apply(closed)).toMatchObject({ status: 'applied', tracks: 1 })
    const saved = savedQueue<QueueOp>(store)
    expect(saved.ops).toEqual([
      cues('c1', [1000]),
      track('b', '/m/b.wav', { stamps: { '3000': 200 } }),
    ])
  })

  it('never applies cues queued for one collection to another', async () => {
    let at = '/copy/master.db'
    const d = deps({ collection: () => at })
    const q = createRekordboxQueue(d)
    q.enqueue([cues('c1', [1000])])
    at = '/real/master.db'
    expect(await q.apply(closed)).toEqual({ status: 'empty' })
    expect(d.applyBatch).not.toHaveBeenCalled()
  })

  it('holds queued cues after a write left the collection unknown', async () => {
    const d = deps()
    d.applyBatch.mockResolvedValueOnce({ ok: false, reason: 'write-unknown' })
    const q = createRekordboxQueue(d)
    q.enqueue([cues('c1', [1000])])
    await q.apply(closed)
    d.applyBatch.mockClear()
    expect(await q.apply(closed)).toEqual(ON_HOLD)
    expect(d.applyBatch).not.toHaveBeenCalled()
  })

  it('keeps the outcome of an edit for whoever asks by its id, even when another apply wrote it, and only once', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([rename])
    await q.apply(async () => true)
    expect(await q.apply(async () => true)).toEqual({ status: 'empty' })
    expect(q.outcomeOf('e1')).toEqual({ id: 'e1', applied: true, notices: [] })
    expect(q.outcomeOf('e1')).toBeUndefined()
  })

  // A smart list reads its queued create's outcome on every run, and a removal reads it too:
  // the first read taking it would leave the next one unable to tell what was written.
  it('lets an outcome be read again without taking it', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([rename])
    await q.apply(async () => true)
    expect(q.peekOutcome('e1')).toEqual({ id: 'e1', applied: true, notices: [] })
    expect(q.peekOutcome('e1')).toEqual({ id: 'e1', applied: true, notices: [] })
    expect(q.outcomeOf('e1')).toEqual({ id: 'e1', applied: true, notices: [] })
  })

  // Without it a discarded create looks like one written before a restart, and a smart list
  // would go looking for its playlist by name, where it could take the DJ's own.
  it('records a discarded edit as never written', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([rename])
    q.discard()
    expect(q.peekOutcome('e1')).toEqual({
      id: 'e1',
      applied: false,
      reason: 'cancelled',
      notices: [],
    })
    q.enqueue([{ ...rename, id: 'e2' }])
    q.discardCurrent()
    expect(q.peekOutcome('e2')?.applied).toBe(false)
  })

  // Discards are remembered for the whole session: without a bound, every cancelled transfer of
  // thousands of tracks would stay in memory until Surco quits.
  it('remembers only the latest discarded edits', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue(Array.from({ length: DISCARDS_KEPT + 1 }, (_, i) => ({ ...rename, id: `e${i}` })))
    q.discard()
    expect(q.peekOutcome('e0')).toBeUndefined()
    expect(q.peekOutcome('e1')?.applied).toBe(false)
    expect(q.peekOutcome(`e${DISCARDS_KEPT}`)?.applied).toBe(false)
  })

  // Whoever awaited an edit that was then discarded keeps hearing what it always heard.
  it('leaves outcomeOf without an answer for a discarded edit', () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([rename])
    q.discard()
    expect(q.outcomeOf('e1')).toBeUndefined()
  })

  it('forgets the outcome of an edit nobody asked for once two more applies ran, so edits a queue wrote on its own after the DJ closed the program do not pile up', async () => {
    const q = createRekordboxQueue(deps())
    q.enqueue([rename])
    await q.apply(async () => true)
    await q.apply(async () => true)
    await q.apply(async () => true)
    expect(q.outcomeOf('e1')).toBeUndefined()
  })
})

describe('as a log', () => {
  const createOp: QueueOp = {
    id: 'c',
    kind: 'edit',
    stamps: {},
    edit: { kind: 'create', parentId: 'root', name: 'Makina 2', folder: false },
  }
  const analysisOp: AnalysisOp = {
    id: 'an',
    kind: 'analysis',
    contentId: '103',
    path: '/m/a.wav',
    label: 'a.wav',
    size: 1000,
    mtimeMs: 1,
    bpm: 128,
    key: null,
    dir: '/own/abc',
  }

  it('keeps an analysis of Surco at its place among the playlist edits and hands the writer that order', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    q.enqueue([analysisOp])
    q.enqueue([createOp])
    expect(q.queuedOps().map((o) => o.id)).toEqual(['e1', 'an', 'c'])
    await q.apply(closed)
    expect(d.applyBatch.mock.calls[0][1].map((o) => o.id)).toEqual(['e1', 'an', 'c'])
  })

  it('loads analyses saved before the log in the order the old writer applied them', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        queues: [{ collection: '/c/master.db', repoints: [], ops: [rename, analysisOp, createOp] }],
      }),
    )
    const q = createRekordboxQueue(deps({ store, ordered: true }))
    expect(q.queuedOps().map((o) => o.id)).toEqual(['c', 'an', 'e1'])
  })

  // A build of this branch could save an empty id for a playlist to make; the writer and the
  // replay would make it under that id, so the op loads without ids and the next read draws.
  it('loads an operation saved with an empty playlist id as one still without ids', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        queues: [
          {
            collection: '/c/master.db',
            ordered: true,
            repoints: [],
            ops: [
              { ...createOp, made: { playlistId: '', linkIds: [] } },
              track('t', '/m/a.wav', {
                wanted: [{ name: 'Bolo' }],
                made: { playlistIds: [''], linkIds: ['u0'] },
              }),
              track('k', '/m/b.wav', { made: { playlistIds: [null], linkIds: ['u1'] } }),
            ],
          },
        ],
      }),
    )
    const ops = createRekordboxQueue(deps({ store, ordered: true })).queuedOps()
    expect(ops.map((o) => (o as { made?: unknown }).made)).toEqual([
      undefined,
      undefined,
      { playlistIds: [null], linkIds: ['u1'] },
    ])
  })

  // A halted queue is still what will be written once the DJ applies it: every operation stays,
  // so the reads keep replaying the playlist edits next to the analysis.
  it('keeps every operation queued and shown when a batch with an analysis left the collection unknown', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([rename, analysisOp])
    d.applyBatch.mockResolvedValue({ ok: false, reason: 'write-unknown' })
    expect(await q.apply(closed)).toEqual(ON_HOLD)
    expect(q.state()).toMatchObject({ halted: true, changes: 1 })
    expect(q.queuedOps().map((o) => o.id)).toEqual(['e1', 'an'])
  })

  it('keeps an analysis alone queued and halted when its write was left unknown', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([analysisOp])
    d.applyBatch.mockResolvedValue({ ok: false, reason: 'write-unknown' })
    await q.apply(closed)
    expect(q.state().halted).toBe(true)
    expect(q.queuedOps().map((o) => o.id)).toEqual(['an'])
  })

  it('appends a second operation for a track already queued, and gives the first the newer file facts', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([track('a', '/m/a.wav', { wanted: [{ id: '3000', name: 'House' }] })])
    q.enqueue([rename])
    q.enqueue([track('b', '/m/a.wav', { wanted: [], known: ['3000'], label: 'A (new)' })])
    expect(q.queuedOps().map((o) => o.id)).toEqual(['a', 'e1', 'b'])
    expect((q.queuedOps()[0] as TrackOp).label).toBe('A (new)')
    expect(q.state().items.filter((i) => i.key === 'track:/m/a.wav')).toHaveLength(1)
  })

  it('loads a queue saved before the log in the order the old writer applied it', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        queues: [
          {
            collection: '/c/master.db',
            repoints: [],
            ops: [track('t', '/m/a.wav', { wanted: [{ name: 'Makina 2' }] }), createOp],
          },
        ],
      }),
    )
    const q = createRekordboxQueue(deps({ store, ordered: true }))
    expect(q.queuedOps().map((o) => o.id)).toEqual(['c', 't'])
    expect(q.queuedOps().every((o) => !('made' in o))).toBe(true)
  })

  it('loads a version 1 file as the log of its collection, in the order the old writer applied it', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 1,
        repoints: [],
        ops: [rename, track('t', '/m/a.wav')],
        collection: '/c/master.db',
      }),
    )
    expect(
      createRekordboxQueue(deps({ store, ordered: true }))
        .queuedOps()
        .map((o) => o.id),
    ).toEqual(['t', 'e1'])
  })

  it('keeps what is queued from now on in the order it was queued, across a restart', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([track('t', '/m/a.wav')])
    q.enqueue([createOp])
    expect(
      createRekordboxQueue({ ...d, onChange: vi.fn() })
        .queuedOps()
        .map((o) => o.id),
    ).toEqual(['t', 'c'])
  })

  it('is odd from the moment a flush may write until its operations left the queue', async () => {
    const seen: number[] = []
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, ops, ensureClosed) => {
      seen.push(q.flushGeneration())
      await ensureClosed()
      seen.push(q.flushGeneration())
      return applied(ops)
    })
    q.enqueue([rename])
    const before = q.flushGeneration()
    await q.apply(closed)
    expect(before % 2).toBe(0)
    expect(seen).toEqual([before, before + 1])
    expect(q.flushGeneration()).toBe(before + 2)
    expect(q.queuedOps()).toEqual([])
  })

  it('does not move when rekordbox stayed open and nothing could be written', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, _ops, ensureClosed) => {
      await ensureClosed()
      return { ok: false, reason: 'cancelled' }
    })
    q.enqueue([rename])
    const before = q.flushGeneration()
    await q.apply(async () => false)
    expect(q.flushGeneration()).toBe(before)
  })

  it('names the picks a queued track carries, and those a flush could not write', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([
      track('t', '/m/a.wav', { wanted: [{ id: '3000', name: 'House' }], known: ['2000'] }),
    ])
    expect(q.state().filed).toEqual([{ path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }] }])
    d.applyBatch.mockResolvedValue({
      ok: true,
      wrote: false,
      outcomes: [{ id: 't', applied: false, notices: [{ code: 'file-missing', track: 'a.wav' }] }],
    })
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.unfiled).toEqual([
      { path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }], base: ['2000'] },
    ])
  })

  // The renderer puts an unfiled pick back on the track: an older pick refused before a later
  // one was written would undo what the DJ chose last.
  it('names as unfiled only the last pick of a track, and only when that one was not written', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    const house = { id: '3000', name: 'House' }
    const techno = { id: '4000', name: 'Techno' }
    const outcome = (id: string, ok: boolean) => ({ id, applied: ok, notices: [] })
    q.enqueue([track('t1', '/m/a.wav', { wanted: [house] })])
    q.enqueue([track('t2', '/m/a.wav', { wanted: [techno] })])
    d.applyBatch.mockResolvedValueOnce({
      ok: true,
      wrote: true,
      outcomes: [outcome('t1', false), outcome('t2', true)],
    })
    const written = await q.apply(closed)
    expect(written.status === 'applied' && written.unfiled).toBeUndefined()

    q.enqueue([track('t3', '/m/a.wav', { wanted: [house] })])
    q.enqueue([track('t4', '/m/a.wav', { wanted: [techno] })])
    d.applyBatch.mockResolvedValueOnce({
      ok: true,
      wrote: true,
      outcomes: [outcome('t3', true), outcome('t4', false)],
    })
    const refused = await q.apply(closed)
    expect(refused.status === 'applied' && refused.unfiled).toEqual([
      { path: '/m/a.wav', wanted: [techno], base: [] },
    ])
  })

  it('keeps the ids assigned to an operation saved without them', () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([createOp])
    const rev = q.revision()
    q.assign(new Map([['c', { playlistId: '777' }]]))
    expect(createRekordboxQueue({ ...d, onChange: vi.fn() }).queuedOps()[0]).toMatchObject({
      made: { playlistId: '777' },
    })
    expect(q.revision()).toBeGreaterThan(rev)
  })

  it('lists a track once in the pill however many operations it has', () => {
    const q = createRekordboxQueue(deps({ ordered: true }))
    q.enqueue([track('a', '/m/a.wav', { wanted: [{ name: 'House' }] })])
    q.enqueue([track('b', '/m/a.wav', { wanted: [{ name: 'Techno' }] })])
    expect(q.state().items[0].parts).toEqual([
      { kind: 'collection' },
      { kind: 'playlists', names: ['House', 'Techno'] },
    ])
  })

  it('keeps the facts of the operation that inserts a file when a later one for it has none', () => {
    const q = createRekordboxQueue(deps({ ordered: true }))
    const facts = { path: '/m/a.wav' } as ContentFacts
    q.enqueue([track('a', '/m/a.wav', { facts })])
    q.enqueue([track('b', '/m/a.wav', { facts: null, wanted: [] })])
    expect((q.queuedOps()[0] as TrackOp).facts).toBe(facts)
  })

  it('does not report as unfiled a track operation discarded while the write was in flight', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([track('t', '/m/a.wav')])
    d.applyBatch.mockImplementation(async () => {
      q.drop('t')
      return {
        ok: true,
        wrote: false,
        outcomes: [{ id: 't', applied: false, reason: 'cancelled', notices: [] }],
      }
    })
    const result = await q.apply(closed)
    expect(result.status === 'applied' && result.unfiled).toBeUndefined()
  })

  it('moves the revision only when it changes the operations of the collection in use', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    q.enqueue([rename])
    const rev = q.revision()
    d.applyBatch.mockResolvedValue({ ok: false, reason: 'write-unknown' })
    await q.apply(closed)
    expect(q.state().halted).toBe(true)
    expect(q.revision()).toBe(rev)
  })

  it('assigns nothing, and moves nothing, for an id no queued operation has', () => {
    const q = createRekordboxQueue(deps({ ordered: true }))
    q.enqueue([rename])
    const rev = q.revision()
    q.assign(new Map([['nobody', { playlistId: '1' }]]))
    expect(q.revision()).toBe(rev)
  })

  it('sets the ids made only on an operation of the kind they describe', () => {
    const q = createRekordboxQueue(deps({ ordered: true }))
    q.enqueue([track('t', '/m/a.wav'), rename])
    q.assign(
      new Map([
        ['t', { playlistId: '1' }],
        ['e1', { playlistIds: ['2'], linkIds: [] }],
      ]),
    )
    expect(q.queuedOps().some((o) => 'made' in o)).toBe(false)
  })

  it('is even again after the write threw', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    d.applyBatch.mockImplementation(async (_c, _ops, ensureClosed) => {
      await ensureClosed()
      throw new Error('disk gone')
    })
    q.enqueue([rename])
    const before = q.flushGeneration()
    await expect(q.apply(closed)).rejects.toThrow('disk gone')
    expect(q.flushGeneration()).toBe(before + 2)
  })

  it('is odd while a repoint is written and even once it settled', async () => {
    const d = deps({ ordered: true })
    const q = createRekordboxQueue(d)
    const seen: number[] = []
    d.repoint.mockImplementation(async (_c, list) => {
      seen.push(q.flushGeneration())
      return list.map((): LibraryRepointResult => ({ written: true }))
    })
    q.enqueue([], [{ from: '/m/a.wav', to: '/m/a.flac' } as RekordboxRepoint])
    const before = q.flushGeneration()
    await q.apply(closed)
    expect(seen).toEqual([before + 1])
    expect(q.flushGeneration()).toBe(before + 2)
  })
})

// What hears a queue's applies (new rows to wait on, Surco's marks, hand-saved grids) hears
// what the earlier writes of a failed batch put in as it hears a batch that went through.
describe('appliedPart', () => {
  const applied: Extract<QueueApply, { status: 'applied' }> = {
    status: 'applied',
    tracks: 1,
    changes: 0,
    notices: [],
    written: [],
    outcomes: [{ id: 'a', applied: true, notices: [] }],
  }

  it('takes what earlier writes put in out of a refusal', () => {
    expect(appliedPart({ status: 'refused', reason: 'write-failed', applied })).toBe(applied)
  })

  it('leaves a batch that went through, a plain refusal and a throw as they are', () => {
    const refusal = { status: 'refused', reason: 'write-failed' } as const
    expect(appliedPart(applied)).toBe(applied)
    expect(appliedPart(refusal)).toBe(refusal)
    expect(appliedPart('threw')).toBe('threw')
  })
})
