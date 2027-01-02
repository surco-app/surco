import { readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { MY_FLOW } from '../shared/cueFlows'
import { emptyMetadata } from '../shared/metadata'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn(() => 'window') },
}))
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('./rekordboxDb', async (importOriginal) => {
  const real = await importOriginal<typeof import('./rekordboxDb')>()
  return { ...real, openRekordboxDb: vi.fn(real.openRekordboxDb) }
})
vi.mock('./worker', async (importOriginal) => {
  const real = await importOriginal<typeof import('./worker')>()
  return { ...real, readRekordbox: vi.fn(real.readRekordbox) }
})

import type { DjEditMain } from '../shared/djApi'
import type {
  CollectionTrack,
  RekordboxPlaylistEdit,
  RekordboxQueueState,
  SourcePlaylistEntry,
} from '../shared/types'
import { registerCuesIpc } from './cuesIpc'
import { queueWithApplyInFlight } from './editRaceFixture'
import { rekordboxCueSource } from './rekordboxCueSource'
import { openRekordboxDb, rekordboxRawKey } from './rekordboxDb'
import { readMatchingPairs } from './rekordboxMatching'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import {
  collectionAvailable,
  collectionMemo,
  type RekordboxEditHost,
  rekordboxEdit,
  rekordboxQueueReads,
  rekordboxRead,
  withCollection,
} from './rekordboxPlaylistsIpc'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { createRekordboxQueue, type QueueApply, type RekordboxQueue } from './rekordboxQueue'
import type { EditOp } from './rekordboxQueueOps'
import { readRekordbox } from './worker'

describe('withCollection', () => {
  it('falls back when there is no collection, the normal case for a user without rekordbox', () => {
    expect(withCollection('', () => 'read', 'none')).toBe('none')
  })

  // A collection that is there but does not read is not an empty one: answering empty
  // would show "no playlists" and close the open playlist as if it had been deleted.
  it('fails when the file is not a rekordbox database, so the renderer can say it could not read it', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    await writeFile(path, 'not a database')
    expect(() => withCollection(path, () => 'read', 'none')).toThrow()
  })

  it('reads a real collection', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { content: [], keys: [], playlists: [], links: [] })
    expect(withCollection(path, () => 'read', 'none')).toBe('read')
  })

  it('fails when the read itself fails, rekordbox mid-write or a renamed column, rather than answering empty', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { content: [], keys: [], playlists: [], links: [] })
    expect(() =>
      withCollection(
        path,
        () => {
          throw new Error('no such column')
        },
        'none',
      ),
    ).toThrow('no such column')
  })
})

// Asked on every focus for the rail: decrypting the whole collection for a yes/no would
// run the SQLCipher key derivation in the main process each time Surco comes back, for
// every user with rekordbox installed. Whether it reads is what the tree reports.
describe('collectionAvailable', () => {
  it('answers from the file being there, without decrypting it', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    await writeFile(path, 'not a database')
    expect(collectionAvailable(path)).toBe(true)
  })

  it('is false with no collection, or one that is gone', async () => {
    expect(collectionAvailable('')).toBe(false)
    expect(collectionAvailable(join(tmpdir(), 'surco-no-such', 'master.db'))).toBe(false)
  })
})

function queueFor(
  path: string,
  sessionBackup = vi.fn(async () => {}),
  onChange: (state: RekordboxQueueState) => void = () => {},
) {
  let text: string | null = null
  return createRekordboxQueue({
    store: {
      read: () => text,
      write: (t) => {
        text = t
      },
      setAside: () => {
        text = null
      },
    },
    collection: () => path,
    applyBatch: (c, ops, ensureClosed) =>
      applyRekordboxBatch(c, ops, { ensureClosed, sessionBackup }),
    repoint: async () => [],
    nodeStamps: async () => ({}),
    onChange,
  })
}

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls]
    .reverse()
    .find(([name]) => name === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

let section: DjEditMain

function register(collection: () => string, host: RekordboxEditHost): void {
  section = rekordboxEdit(collection, host)
}

const save = (edit: RekordboxPlaylistEdit, label?: string) => section.save(edit, label)

describe('rekordboxEdit Matching', () => {
  it('pairs two tracks in the collection when rekordbox is closed', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    register(() => path, { isRunning: async () => false, queue: queueFor(path) })
    expect(await section.match?.('add', ['101', '102'], 'Night Train · Play This Song')).toEqual({
      applied: true,
    })
    const db = openRekordboxDb(path, { readonly: true })
    expect(db && readMatchingPairs(db)).toEqual([['101', '102']])
  })

  it('never tells the window a pair waits for rekordbox to close while it is closed, however many are removed', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const told = vi.fn<(state: RekordboxQueueState) => void>()
    register(() => path, { isRunning: async () => false, queue: queueFor(path, undefined, told) })
    expect(await section.match?.('remove', ['101', '102'], 'x')).toEqual({ applied: true })
    expect(told.mock.calls.filter(([s]) => s.changes > 0)).toEqual([])
  })

  it('unpairs many tracks in one write, so clearing Matching does not take one write per pair', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [
        { ContentID1: '101', ContentID2: '102' },
        { ContentID1: '102', ContentID2: '103' },
      ],
    })
    const queue = queueFor(path)
    const applyNew = vi.spyOn(queue, 'applyNew')
    register(() => path, { isRunning: async () => false, queue })
    expect(
      await section.matchAll?.('remove', [
        { pair: ['101', '102'], label: 'a' },
        { pair: ['102', '103'], label: 'b' },
      ]),
    ).toEqual([{ applied: true }, { applied: true }])
    expect(applyNew).toHaveBeenCalledTimes(1)
    const db = openRekordboxDb(path, { readonly: true })
    expect(db && readMatchingPairs(db)).toEqual([])
  })

  it('answers for each pair on its own, so one that is gone from rekordbox does not hide the ones unpaired', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    register(() => path, { isRunning: async () => false, queue: queueFor(path) })
    expect(
      await section.matchAll?.('remove', [
        { pair: ['101', '999'], label: 'gone' },
        { pair: ['101', '102'], label: 'a' },
      ]),
    ).toEqual([{ applied: false, reason: 'stale' }, { applied: true }])
  })

  it('leaves every pair waiting when rekordbox is open', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [
        { ContentID1: '101', ContentID2: '102' },
        { ContentID1: '102', ContentID2: '103' },
      ],
    })
    const queue = queueFor(path)
    register(() => path, { isRunning: async () => true, queue })
    expect(
      await section.matchAll?.('remove', [
        { pair: ['101', '102'], label: 'a' },
        { pair: ['102', '103'], label: 'b' },
      ]),
    ).toEqual([
      { applied: false, queued: true, opId: expect.any(String) },
      { applied: false, queued: true, opId: expect.any(String) },
    ])
    expect(queue.queuedOps()).toHaveLength(2)
  })

  it('leaves the pair waiting for rekordbox to close, like any other write', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const queue = queueFor(path)
    const onWaiting = vi.fn()
    register(() => path, { isRunning: async () => true, queue, onWaiting })
    const result = await section.match?.('remove', ['101', '102'], 'x')
    expect(result).toEqual({ applied: false, queued: true, opId: expect.any(String) })
    expect(onWaiting).toHaveBeenCalled()
    expect(queue.queuedOps()).toMatchObject([
      { kind: 'match', action: 'remove', pair: ['101', '102'] },
    ])
  })

  // The DJ sees a waiting pair among the partners and removes it there: it never reached
  // rekordbox, so taking it out of the queue is the whole removal, and the partner goes at once
  // instead of waiting for rekordbox to close to add and then unpair it.
  it('takes a waiting pair out of the queue when the DJ unpairs it, writing nothing', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    register(() => path, { isRunning: async () => true, queue })
    await section.match?.('add', ['101', '102'], 'x')
    expect(await section.match?.('remove', ['102', '101'], 'x')).toEqual({ applied: true })
    expect(queue.queuedOps()).toEqual([])
  })

  // Answered as written with one add still waiting, rekordbox would get the pair back on close
  // and the DJ's unpairing would be lost without a word.
  it('takes every waiting pairing of the pair out of the queue when the DJ unpairs it', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    queue.enqueue([
      { id: 'w1', kind: 'match', action: 'add', pair: ['101', '102'], label: 'x' },
      { id: 'o', kind: 'match', action: 'add', pair: ['103', '101'], label: 'other' },
      { id: 'w2', kind: 'match', action: 'add', pair: ['102', '101'], label: 'x' },
    ])
    register(() => path, { isRunning: async () => true, queue })
    expect(await section.match?.('remove', ['101', '102'], 'x')).toEqual({ applied: true })
    expect(queue.queuedOps()).toMatchObject([{ id: 'o' }])
  })

  it('takes a waiting unpairing back when the DJ undoes it, leaving the pair as rekordbox has it', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const queue = queueFor(path)
    register(() => path, { isRunning: async () => true, queue })
    await section.match?.('remove', ['101', '102'], 'x')
    expect(
      await section.matchAll?.('add', [
        { pair: ['103', '101'], label: 'other' },
        { pair: ['101', '102'], label: 'x' },
      ]),
    ).toEqual([{ applied: false, queued: true, opId: expect.any(String) }, { applied: true }])
    expect(queue.queuedOps()).toMatchObject([
      { kind: 'match', action: 'add', pair: ['103', '101'] },
    ])
  })
  // rekordbox writes its own collection while it is open, so what waits may no longer match it:
  // the DJ paired the tracks in rekordbox too after Surco queued the pair. Dropping the waiting
  // add is then not the removal, which still has to be written when rekordbox closes.
  const waitingFor = (path: string, action: 'add' | 'remove') => {
    const queue = queueFor(path)
    queue.enqueue([{ id: 'w', kind: 'match', action, pair: ['101', '102'], label: 'x' }])
    register(() => path, { isRunning: async () => true, queue })
    return queue
  }

  it('still unpairs a pair rekordbox has by now when an add for it was waiting', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const queue = waitingFor(path, 'add')
    expect(await section.match?.('remove', ['101', '102'], 'x')).toEqual({
      applied: false,
      queued: true,
      opId: expect.any(String),
    })
    expect(queue.queuedOps()).toMatchObject([
      { kind: 'match', action: 'remove', pair: ['101', '102'] },
    ])
  })

  it('still pairs a pair rekordbox no longer has when an unpairing for it was waiting', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = waitingFor(path, 'remove')
    expect(await section.match?.('add', ['102', '101'], 'x')).toEqual({
      applied: false,
      queued: true,
      opId: expect.any(String),
    })
    expect(queue.queuedOps()).toMatchObject([
      { kind: 'match', action: 'add', pair: ['102', '101'] },
    ])
  })

  // A read that fails says nothing of how rekordbox stands, so the waiting step stays: taking
  // it back blind could leave the pair opposite to what the DJ asked. The undo waits behind it
  // and, written last, still leaves the pair as asked.
  it('drops nothing when the pairs cannot be read, and queues the undo behind the waiting step', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const queue = waitingFor(path, 'remove')
    vi.mocked(readRekordbox).mockRejectedValueOnce(new Error('database is locked'))
    expect(await section.match?.('add', ['101', '102'], 'x')).toEqual({
      applied: false,
      queued: true,
      opId: expect.any(String),
    })
    expect(queue.queuedOps()).toMatchObject([
      { id: 'w', kind: 'match', action: 'remove' },
      { kind: 'match', action: 'add', pair: ['101', '102'] },
    ])
  })

  // In the app every flush and every Matching step wait their turn on the same library chain,
  // but nothing in the take-back itself relied on it: a flush that wrote the waiting step while
  // rekordbox's pairs were being read left a read from before the write, the waiting step was
  // dropped as if it had never reached rekordbox, and the DJ's undo was answered as done while
  // the pair stayed as the dropped step left it.
  it('still writes the undo when a flush writes the waiting step while the pairs are read', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    let running = true
    let wrote: () => void = () => {}
    const written = new Promise<void>((resolve) => {
      wrote = resolve
    })
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    let text: string | null = null
    const queue = createRekordboxQueue({
      store: {
        read: () => text,
        write: (t) => {
          text = t
        },
        setAside: () => {
          text = null
        },
      },
      collection: () => path,
      applyBatch: async (c, ops, ensureClosed, stillQueued) => {
        const result = await applyRekordboxBatch(c, ops, {
          ensureClosed,
          stillQueued,
          sessionBackup: async () => {},
        })
        wrote()
        await gate
        return result
      },
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    queue.enqueue([{ id: 'w', kind: 'match', action: 'remove', pair: ['101', '102'], label: 'x' }])
    register(() => path, { isRunning: async () => running, queue })
    const read = vi.mocked(readRekordbox).getMockImplementation()
    vi.mocked(readRekordbox).mockImplementationOnce(async (...args) => {
      const answer = await read?.(...args)
      running = false
      void queue.apply(async () => !running)
      await written
      return answer as never
    })

    const undoing = section.match?.('add', ['101', '102'], 'x')
    await written
    await new Promise((resolve) => setTimeout(resolve, 0))
    open()
    await undoing
    await queue.settled()

    const db = openRekordboxDb(path, { readonly: true })
    expect(db && readMatchingPairs(db)).toEqual([['101', '102']])
  })

  it('answers a pair named twice in one step the same both times, writing it once', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      matches: [{ ContentID1: '101', ContentID2: '102' }],
    })
    const queue = waitingFor(path, 'add')
    const [first, second] =
      (await section.matchAll?.('remove', [
        { pair: ['101', '102'], label: 'a' },
        { pair: ['102', '101'], label: 'b' },
      ])) ?? []
    expect(first).toEqual({ applied: false, queued: true, opId: expect.any(String) })
    expect(second).toEqual(first)
    expect(queue.queuedOps()).toMatchObject([{ kind: 'match', action: 'remove' }])
  })
})

describe('rekordboxEdit', () => {
  it('grants the files and covers of the playlist it read, so the rows can play and paint before any disk walk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbipc-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const allowMedia = vi.fn()
    const read = rekordboxRead(
      () => path,
      () => path,
      { allowMedia },
    )
    const entries = (await read.playlist('2000')) as SourcePlaylistEntry[]
    const paths = entries.flatMap((e) => (e.path && !e.separator ? [e.path] : []))
    expect(paths.length).toBeGreaterThan(0)
    expect(entries.every((e) => e.separator || e.path === null || e.preview)).toBe(true)
    expect(allowMedia).toHaveBeenCalledWith(expect.arrayContaining(paths))
  })

  it('opens the playlist with the key already stretched, since stretching the passphrase on every open held the main process for 80 ms', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    vi.mocked(openRekordboxDb).mockClear()
    await read.playlist('2000')
    expect(openRekordboxDb).toHaveBeenCalledWith(path, {
      readonly: true,
      key: await rekordboxRawKey(path),
    })
  })

  it('reads the tree and the separator check with the stretched key too, since both run back to back on every focus and held the main process for 226 ms', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    register(() => path, {
      isRunning: async () => false,
      queue: queueFor(path),
    })
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    const key = await rekordboxRawKey(path)
    vi.mocked(openRekordboxDb).mockClear()
    await read.tree()
    await section.hasSeparator?.()
    await read.recentCount()
    expect(vi.mocked(openRekordboxDb).mock.calls).toEqual([
      [path, { readonly: true, key }],
      [path, { readonly: true, key }],
      [path, { readonly: true, key }],
    ])
  })

  it('reads a track opened in the editor, its cues and its playlists, with the stretched key, since the two back to back held the main process for 210 ms', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    registerCuesIpc({
      collection: () => path,
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: {
        rekordbox: rekordboxCueSource({
          collection: () => path,
          queue: { enqueue: vi.fn(), cuesOp: vi.fn(), drop: vi.fn() },
          applyQuietly: vi.fn(),
          beatGrid: async () => null,
          gridAudit: async () => null,
          words: async () => null,
          ownAnalysed: () => false,
        }),
        engine: null,
        traktor: null,
        serato: null,
        virtualdj: null,
      },
    })
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    const key = await rekordboxRawKey(path)
    vi.mocked(openRekordboxDb).mockClear()
    await Promise.resolve(handler('cues:trackCues')({}, 'c1')).catch(() => null)
    await Promise.resolve(read.membership(['/m/a.wav'])).catch(() => null)
    expect(vi.mocked(openRekordboxDb).mock.calls).toEqual([
      [path, { readonly: true, key }],
      [path, { readonly: true, key }],
    ])
  })

  it('writes the edit at once when rekordbox is closed', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    register(() => path, {
      isRunning: async () => false,
      queue: queueFor(path),
    })
    const result = await save({
      kind: 'move',
      playlistId: '2000',
      linkIds: ['f6'],
      beforeLinkId: 'f1',
    })
    expect(result).toEqual({ applied: true })
  })

  it('reports a queued edit as waiting, never as refused, and names it so its result can be matched later', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    const enqueue = vi.spyOn(queue, 'enqueue')
    const onWaiting = vi.fn()
    register(() => path, { isRunning: async () => true, queue, onWaiting })
    const result = await save(
      { kind: 'create', parentId: 'root', name: 'Sesion', folder: false, tracks: [] },
      'Sesion',
    )
    const opId = (enqueue.mock.calls[0][0][0] as { id: string }).id
    expect(result).toEqual({ applied: false, queued: true, opId })
    expect(onWaiting).toHaveBeenCalledOnce()
  })

  it('a playlist edit is a small change of its collection, marked before the queue applies', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const order: string[] = []
    const queue = queueFor(path)
    const apply = queue.apply.bind(queue)
    queue.apply = (...args) => {
      order.push('apply')
      return apply(...args)
    }
    register(() => path, {
      isRunning: async () => false,
      queue,
      beginLoose: (p) => order.push(`loose:${p}`),
    })
    await save({ kind: 'move', playlistId: '2000', linkIds: ['f6'], beforeLinkId: 'f1' })
    expect(order).toEqual([`loose:${path}`, 'apply'])
  })

  it('says whether the collection has a separator to copy', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    register(() => path, {
      isRunning: async () => false,
      queue: queueFor(path),
    })
    expect(await section.hasSeparator?.()).toBe(true)
  })

  // Making Surco's separator runs ffmpeg once; a DJ with a separator of their own never
  // needs it, so it is only asked for when the collection has none.
  it("asks for Surco's separator only when a new playlist has breaks and the collection has no separator", async () => {
    const own = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(own, ORGANISE_FIXTURE)
    const none = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(none, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    const blocks = {
      kind: 'create' as const,
      parentId: 'root',
      name: 'Bolo',
      folder: false,
      tracks: [
        { contentId: '101', paths: [] },
        { separator: true as const, paths: [] },
      ],
    }
    const separator = vi.fn(async () => null)
    register(() => own, { isRunning: async () => false, queue: queueFor(own), separator })
    await save(blocks)
    await save({ ...blocks, tracks: [{ contentId: '101', paths: [] }] })
    expect(separator).not.toHaveBeenCalled()
    register(() => none, { isRunning: async () => false, queue: queueFor(none), separator })
    await save({ ...blocks, tracks: [{ contentId: '101', paths: [] }] })
    expect(separator).not.toHaveBeenCalled()
    await save(blocks)
    expect(separator).toHaveBeenCalledOnce()
  })

  // Losing the breaks is better than losing the playlist, but never silently.
  it("creates the playlist and says why when Surco's separator cannot be made", async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      register(() => path, {
        isRunning: async () => false,
        queue: queueFor(path),
        separator: async () => {
          throw new Error('ffmpeg is gone')
        },
      })
      const result = await save({
        kind: 'create',
        parentId: 'root',
        name: 'Bolo',
        folder: false,
        tracks: [
          { contentId: '101', paths: [] },
          { separator: true, paths: [] },
          { contentId: '102', paths: [] },
        ],
      })
      expect(result).toMatchObject({ applied: true, report: { added: 2 } })
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ffmpeg is gone/))
    } finally {
      warn.mockRestore()
    }
  })

  // Making Surco's separator runs ffmpeg; a change the DJ makes to the playlist meanwhile must
  // still refuse the insert, as it would before the wait, never be taken as what they saw.
  it('refuses a separator insert when the playlist changed while Surco made its separator', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
      xml: true,
    })
    const xml = join(path, '..', 'masterPlaylists6.xml')
    register(() => path, {
      isRunning: async () => false,
      queue: queueFor(path),
      separator: async () => {
        await writeFile(
          xml,
          readFileSync(xml, 'utf8').replace(
            /(<NODE Id="7D0"[^>]*Timestamp=")\d+/,
            (_m, head) => `${head}1767225700000`,
          ),
        )
        return {
          path: '/sep/Surco separator.mp3',
          fileType: 1,
          fileSize: 41_000,
          inode: '1',
          createdMs: 0,
          durationSec: 1.04,
          sampleRate: 44_100,
          bitDepth: 16,
          bitRateKbps: 320,
          meta: rekordboxMetaFrom(emptyMetadata()),
        }
      },
    })
    const result = await save(
      { kind: 'insertSeparator', playlistId: '2000', beforeLinkId: 'f6' },
      'Factory',
    )
    expect(result).toMatchObject({ applied: false, reason: 'stale' })
  })

  it('counts the tracks added in the last 30 days, the number the tree shows beside Recently added', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    const today = new Date().toLocaleDateString('sv-SE')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c, i) => (i < 2 ? { ...c, StockDate: today } : c)),
    })
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    expect(await read.recentCount()).toBe(2)
  })

  // The write's transaction spans an await: two at once would fight over SQLite's busy
  // timeout, so the second must not even look at rekordbox until the first is done.
  it('runs two edits sent at once one after the other', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const order: string[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    let calls = 0
    const isRunning = vi.fn(async () => {
      const n = ++calls
      order.push(`start${n}`)
      if (n === 1) await gate
      order.push(`end${n}`)
      return false
    })
    register(() => path, {
      isRunning,
      queue: queueFor(path),
    })
    const edit = save
    const first = edit({ kind: 'move', playlistId: '2000', linkIds: ['f6'], beforeLinkId: 'f1' })
    const second = edit({ kind: 'move', playlistId: '2000', linkIds: ['f5'], beforeLinkId: 'f1' })
    await vi.waitFor(() => expect(order).toEqual(['start1']))
    await new Promise((r) => setTimeout(r, 50))
    expect(order).toEqual(['start1'])
    release()
    await Promise.all([first, second])
    expect(order).toEqual(['start1', 'end1', 'start2', 'end2'])
  })

  it('keeps the edit queued while rekordbox is open', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const queue = queueFor(path)
    register(() => path, {
      isRunning: async () => true,
      queue,
    })
    const result = await save({ kind: 'rename', playlistId: '3000', name: 'House 26' }, 'House')
    expect(result).toEqual({ applied: false, queued: true, opId: expect.any(String) })
    expect(queue.state().items).toEqual([
      {
        key: expect.stringMatching(/^edit:/),
        label: 'House',
        parts: [{ kind: 'tree', edit: 'rename' }],
      },
    ])
  })

  it('does not wake the watcher after a refusal that is not rekordbox being open', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const onWaiting = vi.fn()
    const queue = {
      applyNew: vi.fn(async () => ({ status: 'refused', reason: 'backup-failed' }) as const),
      drop: vi.fn(),
      outcomeOf: vi.fn(),
      queuedOps: () => [],
      busy: () => false,
    }
    register(() => path, {
      isRunning: async () => false,
      queue,
      onWaiting,
    })
    const edit: RekordboxPlaylistEdit = { kind: 'rename', playlistId: '3000', name: 'House 26' }
    expect(await save(edit)).toEqual({
      applied: false,
      reason: 'backup-failed',
    })
    expect(onWaiting).not.toHaveBeenCalled()
  })

  it('takes a refused edit out of the queue, so a retry after "nothing changed" does not write it twice', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const queue = queueFor(
      path,
      vi.fn(async () => {
        throw new Error('disk full')
      }),
    )
    queue.enqueue([
      {
        id: 'other',
        kind: 'edit',
        edit: { kind: 'rename', playlistId: '2000', name: 'Factory 26' },
        stamps: {},
        label: 'Factory',
      },
    ])
    register(() => path, { isRunning: async () => false, queue })
    expect(
      await save({ kind: 'create', parentId: 'root', name: 'Makina 2', folder: false }, 'Makina 2'),
    ).toEqual({ applied: false, reason: 'backup-failed' })
    expect(queue.state().items.map((i) => i.label)).toEqual(['Factory'])
  })

  it("tells the window what the other queued operations did, without the route's own edit", async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const other = { code: 'playlist-changed', track: 'Bam Bam', playlist: 'House' } as const
    const own = { code: 'edit-changed', playlist: 'House' } as const
    const applyNew = vi.fn<RekordboxQueue['applyNew']>(
      async (): Promise<QueueApply> => ({
        status: 'applied',
        tracks: 0,
        changes: 1,
        notices: [own, other],
        written: [{ path: '/m/a.wav', wanted: [] }],
        outcomes: [
          { id: ownId(), applied: false, reason: 'stale', notices: [own] },
          { id: 'e2', applied: true, notices: [] },
          { id: 't', applied: false, notices: [other] },
        ],
      }),
    )
    const ownId = (): string => applyNew.mock.calls[0][0][0].id
    const queue = {
      applyNew,
      drop: vi.fn(),
      outcomeOf: vi.fn(),
      queuedOps: () => [],
      busy: () => false,
    }
    const onApplied = vi.fn()
    register(() => path, {
      isRunning: async () => false,
      queue,
      onApplied,
    })
    await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })
    expect(onApplied).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: 1,
        notices: [other],
        written: [{ path: '/m/a.wav', wanted: [] }],
      }),
    )
  })

  // The edit writes the whole queue, which may go in several writes: when a later one fails,
  // what the earlier ones put in reaches the window with the refusal of the rest in one
  // notice, as from the queue itself, and the edit's refusal says it was told there. Its own
  // line would say nothing changed and cover the one that says what went in.
  it('tells what earlier writes of a failed batch put in with the refusal of the rest, and answers its edit as told', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const applyNew = vi.fn<RekordboxQueue['applyNew']>(
      async (): Promise<QueueApply> => ({
        status: 'refused',
        reason: 'write-failed',
        applied: {
          status: 'applied',
          tracks: 1,
          changes: 0,
          notices: [],
          written: [{ path: '/m/a.wav', wanted: [] }],
          outcomes: [{ id: 't', applied: true, notices: [] }],
        },
      }),
    )
    const queue = {
      applyNew,
      drop: vi.fn(),
      outcomeOf: vi.fn(),
      queuedOps: () => [],
      busy: () => false,
    }
    const onApplied = vi.fn()
    register(() => path, { isRunning: async () => false, queue, onApplied })
    expect(await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })).toEqual({
      applied: false,
      reason: 'write-failed',
      told: true,
    })
    expect(onApplied).toHaveBeenCalledWith({
      status: 'refused',
      reason: 'write-failed',
      applied: expect.objectContaining({
        tracks: 1,
        written: [{ path: '/m/a.wav', wanted: [] }],
        outcomes: [{ id: 't', applied: true, notices: [] }],
      }),
    })
    expect(queue.drop).toHaveBeenCalledWith(applyNew.mock.calls[0][0][0].id)
  })

  it('answers the refusal itself when earlier writes of a failed batch put in only what the window is not told', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const queue = {
      applyNew: vi.fn<RekordboxQueue['applyNew']>(
        async (): Promise<QueueApply> => ({
          status: 'refused',
          reason: 'write-failed',
          applied: {
            status: 'applied',
            tracks: 1,
            analysed: 1,
            changes: 0,
            notices: [],
            written: [],
            outcomes: [{ id: 'a', applied: true, notices: [] }],
          },
        }),
      ),
      drop: vi.fn(),
      outcomeOf: vi.fn(),
      queuedOps: () => [],
      busy: () => false,
    }
    const onApplied = vi.fn()
    register(() => path, { isRunning: async () => false, queue, onApplied })
    expect(await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })).toEqual({
      applied: false,
      reason: 'write-failed',
    })
    expect(onApplied).toHaveBeenCalledWith(expect.objectContaining({ quiet: true }))
  })

  it('answers its own edit as written when an earlier write of a failed batch put it in', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const applyNew = vi.fn<RekordboxQueue['applyNew']>(
      async (ops): Promise<QueueApply> => ({
        status: 'refused',
        reason: 'write-failed',
        applied: {
          status: 'applied',
          tracks: 0,
          changes: 1,
          notices: [],
          written: [],
          outcomes: [{ id: ops[0].id, applied: true, notices: [] }],
        },
      }),
    )
    const queue = {
      applyNew,
      drop: vi.fn(),
      outcomeOf: vi.fn(),
      queuedOps: () => [],
      busy: () => false,
    }
    const onApplied = vi.fn()
    register(() => path, { isRunning: async () => false, queue, onApplied })
    expect(await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })).toMatchObject({
      applied: true,
    })
    expect(queue.drop).not.toHaveBeenCalled()
  })

  it('tells the window nothing when only its own edit was in the batch', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const onApplied = vi.fn()
    register(() => path, {
      isRunning: async () => false,
      queue: queueFor(path),
      onApplied,
    })
    await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })
    expect(onApplied).not.toHaveBeenCalled()
  })

  it('wakes the watcher when the edit waits for rekordbox to close', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
    const onWaiting = vi.fn()
    register(() => path, {
      isRunning: async () => true,
      queue: queueFor(path),
      onWaiting,
    })
    await save({ kind: 'rename', playlistId: '3000', name: 'House 26' })
    expect(onWaiting).toHaveBeenCalledTimes(1)
  })

  it('says rekordbox is there from the file alone, so the tab shows without decrypting', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    let configured = ''
    const read = rekordboxRead(
      () => configured,
      () => configured,
      {},
    )
    expect(await read.available()).toBe(false)
    configured = path
    expect(await read.available()).toBe(true)
  })

  it('counts every track of the collection and lists it as rows to match against', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    const rows = (await read.collection?.()) as CollectionTrack[]
    expect(await read.trackCount()).toBeGreaterThan(0)
    expect(rows.map((r) => r.title)).toContain('Night Train')
    expect(rows.find((r) => r.title === 'Night Train')?.path).toBe(
      '/Volumes/NoSuchNAS/Music/Night Train.aiff',
    )
  })

  it('grants the files of the collection it read, so Update can retag the library copy the editor found in it', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const allowMedia = vi.fn()
    const read = rekordboxRead(
      () => path,
      () => path,
      { allowMedia },
    )
    await read.collection?.()
    expect(allowMedia).toHaveBeenCalledWith(
      expect.arrayContaining(['/Volumes/NoSuchNAS/Music/Night Train.aiff']),
    )
  })

  it('answers which playlists hold each file of the collection, so the field can fill in', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    expect(await read.membership(['/Volumes/NoSuchNAS/Music/Night Train.aiff'])).toEqual({
      '/Volumes/NoSuchNAS/Music/Night Train.aiff': ['2000'],
    })
  })

  it('answers the next selection from the same read while the collection is untouched, since every selection change asks', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const build = vi.fn(
      (db: NonNullable<ReturnType<typeof openRekordboxDb>>) =>
        (db.prepare('SELECT count(*) AS n FROM djmdSongPlaylist').get() as { n: number }).n,
    )
    const links = collectionMemo(build)
    const first = links(path)
    expect(links(path)).toBe(first)
    expect(build).toHaveBeenCalledTimes(1)
  })

  it('shows a playlist change written after the first answer, so a kept read never hides what the DJ just did', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const read = rekordboxRead(
      () => path,
      () => path,
      {},
    )
    const file = '/Volumes/NoSuchNAS/Music/Night Train.aiff'
    expect(await read.membership([file])).toEqual({ [file]: ['2000'] })
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdSongPlaylist SET rb_local_deleted = 1 WHERE PlaylistID = ?').run('2000')
    db.close()
    expect(await read.membership([file])).toEqual({ [file]: [] })
  })

  it('answers no membership without a collection', async () => {
    const read = rekordboxRead(
      () => '',
      () => '',
      {},
    )
    expect(await read.membership(['/m/a.wav'])).toEqual({})
  })

  it('queues a create with the id its playlist will have and an add with the ids of its rows', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    register(() => path, { isRunning: async () => true, queue })
    const create = {
      kind: 'create' as const,
      parentId: 'root',
      name: 'Bolo',
      folder: false,
      tracks: [{ contentId: '101', paths: [] }],
    }
    await save(create, 'Bolo')
    await save({ ...create, name: 'Otro' }, 'Otro')
    const [first, second] = queue.queuedOps().map((op) => (op as EditOp).made)
    const taken = new Set(ORGANISE_FIXTURE.playlists.map((p) => p.ID))
    expect(Number(first?.playlistId)).toBeGreaterThanOrEqual(100)
    expect(taken.has(first?.playlistId as string)).toBe(false)
    expect(first?.linkIds).toHaveLength(1)
    expect(second?.playlistId).not.toBe(first?.playlistId)
  })

  it('still queues a create when its id cannot be reserved, and says so in the log', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    register(() => path, { isRunning: async () => true, queue })
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const failure = new Error('database is locked')
    const read = vi.mocked(readRekordbox).getMockImplementation()
    vi.mocked(readRekordbox).mockImplementation(async (...args) => {
      if (args[2] === 'freePlaylistIds') throw failure
      return read ? read(...args) : (undefined as never)
    })
    try {
      await save({ kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, 'Bolo')
      expect(queue.queuedOps()).toHaveLength(1)
      expect((queue.queuedOps()[0] as EditOp).made).toBeUndefined()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('without its id'), failure)
    } finally {
      vi.mocked(readRekordbox).mockImplementation(read as never)
      warn.mockRestore()
    }
  })

  // The id is drawn free in the collection the edit writes, while the tree shows the one the
  // view reads. Should they ever part, the log is where the clash it can cause gets explained.
  it('notes in the log a create whose id comes from another collection than the view reads', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const queue = queueFor(path)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      register(() => path, { isRunning: async () => true, queue, viewCollection: () => path })
      await save({ kind: 'create', parentId: 'root', name: 'Bolo', folder: false }, 'Bolo')
      expect(warn).not.toHaveBeenCalled()
      register(() => path, {
        isRunning: async () => true,
        queue,
        viewCollection: () => '/elsewhere/master.db',
      })
      await save({ kind: 'create', parentId: 'root', name: 'Otro', folder: false }, 'Otro')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('/elsewhere/master.db'))
      expect(queue.queuedOps()).toHaveLength(2)
      expect((queue.queuedOps()[1] as EditOp).made?.playlistId).toBeDefined()
    } finally {
      warn.mockRestore()
    }
  })
})

describe('rekordboxEdit with an apply already running', () => {
  it('says the edit was written when that apply wrote it, not that it failed', async () => {
    const race = queueWithApplyInFlight('Nueva')
    const saving = rekordboxEdit(() => '/library/master.db', {
      isRunning: async () => false,
      queue: race.queue,
    }).save({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false }, 'Nueva')
    await race.release()
    expect(await saving).toEqual({ applied: true, createdId: 'Nueva' })
  })
})

describe('rekordboxQueueReads', () => {
  const NIGHT = '/Volumes/NoSuchNAS/Music/Night Train.aiff'
  const queued: EditOp = {
    id: 'a1',
    kind: 'edit',
    edit: { kind: 'add', playlistId: '3000', tracks: [{ paths: [NIGHT] }] },
    stamps: {},
    made: { linkIds: ['u0'] },
  }

  it('asks the playlists of a converted file by the file the library still lists while its repoint waits', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const converted = '/Volumes/NoSuchNAS/Music/Night Train.wav'
    const { view } = rekordboxQueueReads(
      () => path,
      () => new Map([[NIGHT, converted]]),
    )
    const answer = await view({
      ops: [queued],
      revision: 1,
      ask: { kind: 'membership', paths: [converted] },
    })
    expect(answer).toEqual({ [converted]: ['2000', '3000'] })
  })

  it('answers the tree, a playlist and the playlists field with nothing at all without a collection', async () => {
    const { view } = rekordboxQueueReads(
      () => '',
      () => new Map(),
    )
    const arg = { ops: [queued], revision: 1 }
    expect(await view({ ...arg, ask: { kind: 'tree' } })).toEqual([])
    expect(await view({ ...arg, ask: { kind: 'playlist', id: '3000' } })).toEqual([])
    expect(await view({ ...arg, ask: { kind: 'membership', paths: [NIGHT] } })).toEqual({})
  })

  it('draws playlist ids free in the collection and apart from the ones asked to avoid', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbipc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    const { freeIds } = rekordboxQueueReads(
      () => path,
      () => new Map(),
    )
    const ids = await freeIds(2, ['555'])
    expect(ids).toHaveLength(2)
    expect(ids.some((id) => ['555', '1000', '2000', '3000', '4000'].includes(id))).toBe(false)
  })
})
