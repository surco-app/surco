import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn(() => 'window') },
}))

import type { DjEditMain } from '../shared/djApi'
import type { RekordboxPlaylistEdit } from '../shared/types'
import { queueWithApplyInFlight } from './editRaceFixture'
import type { ContentFacts } from './rekordboxContentAdd'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import type { EditOp, QueueOp } from './rekordboxQueueOps'
import { traktorEdit } from './traktorPlaylistEditIpc'
import { PLAYLISTS_SAMPLE } from './traktorPlaylistFixture'
import { traktorStamps, traktorSubtreeStamps } from './traktorPlaylistModel'

let section: DjEditMain

const WITH_SEPARATOR = PLAYLISTS_SAMPLE.replace(
  '<COLLECTION ENTRIES="0"></COLLECTION>',
  '<COLLECTION ENTRIES="1"><ENTRY TITLE=""><LOCATION DIR="/:m/:" FILE="sep.mp3" VOLUME="HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME="1"></INFO></ENTRY></COLLECTION>',
)

const BLOCKS: RekordboxPlaylistEdit = {
  kind: 'create',
  parentId: 'root',
  name: 'Bolo',
  folder: false,
  tracks: [{ paths: ['/m/a.mp3'] }, { separator: true, paths: [] }, { paths: ['/m/b.mp3'] }],
}

const FACTS = { path: '/sep/Surco separator.mp3', durationSec: 1 } as ContentFacts

const save = (edit: RekordboxPlaylistEdit, label?: string) => section.save(edit, label)

async function collection(text = PLAYLISTS_SAMPLE): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), 'surco-traktoredit-')), 'collection.nml')
  await writeFile(file, text)
  return file
}

function setup(
  path: string,
  result: (op: QueueOp) => QueueApply,
  separator?: () => Promise<ContentFacts | null>,
) {
  const queued: QueueOp[] = []
  const queue = {
    enqueue: vi.fn<RekordboxQueue['enqueue']>((ops) => {
      queued.push(...ops)
      return true
    }),
    apply: vi.fn<RekordboxQueue['apply']>(async (ensureClosed) => {
      await ensureClosed()
      return result(queued[queued.length - 1])
    }),
    applyNew: vi.fn<RekordboxQueue['applyNew']>(async (ops, ensureClosed): Promise<QueueApply> => {
      queue.enqueue(ops)
      return queue.apply(ensureClosed)
    }),
    drop: vi.fn<RekordboxQueue['drop']>(),
    outcomeOf: vi.fn<RekordboxQueue['outcomeOf']>(),
  }
  const host = {
    collection: () => path,
    queue,
    isRunning: vi.fn(async () => false),
    onApplied: vi.fn(),
    onWaiting: vi.fn(),
    ...(separator && { separator }),
  }
  section = traktorEdit(host)
  return { host, queued }
}

const applied = (op: QueueOp): QueueApply => ({
  status: 'applied',
  tracks: 0,
  changes: 1,
  notices: [],
  written: [],
  outcomes: [{ id: op.id, applied: true, notices: [] }],
})

describe('traktorEdit', () => {
  it('queues the edit with the stamp of the playlist it names, so a change made in Traktor meanwhile is caught', async () => {
    const file = await collection()
    const { queued } = setup(file, applied)
    const edit: RekordboxPlaylistEdit = {
      kind: 'remove',
      playlistId: 'fri',
      linkIds: ['fri:0:HD/:m/:a.mp3'],
    }
    expect(await save(edit, 'Friday')).toEqual({ applied: true })
    expect((queued[0] as EditOp).stamps).toEqual({ fri: traktorStamps(PLAYLISTS_SAMPLE).fri })
  })

  // The delete takes everything below the folder, so a change anywhere in it must catch it.
  it('stamps a folder delete with every node it would take', async () => {
    const file = await collection()
    const { queued } = setup(file, applied)
    await save({ kind: 'delete', playlistId: 'folder:Sets#2' })
    const stamps = (queued[0] as EditOp).stamps
    expect(Object.keys(stamps).sort()).toEqual(['folder:Sets#2', 'folder:Sets#2/Old'])
    expect(stamps).toEqual(traktorSubtreeStamps(PLAYLISTS_SAMPLE, 'folder:Sets#2'))
  })

  it('a playlist edit is a small change of its collection, marked before the queue applies', async () => {
    const file = await collection()
    const { host } = setup(file, applied)
    const order: string[] = []
    host.queue.apply.mockImplementationOnce(async () => {
      order.push('apply')
      return applied({ id: 'x' } as QueueOp)
    })
    section = traktorEdit({ ...host, beginLoose: (p) => order.push(`loose:${p}`) })
    await save({ kind: 'delete', playlistId: 'dnb' })
    expect(order).toEqual([`loose:${file}`, 'apply'])
  })

  it('reports a queued edit as waiting, never as refused, and names it so its result can be matched later', async () => {
    const file = await collection()
    const { host, queued } = setup(file, () => ({ status: 'refused', reason: 'cancelled' }))
    host.isRunning.mockResolvedValue(true)
    const edit: RekordboxPlaylistEdit = {
      kind: 'create',
      parentId: 'root',
      name: 'Sesion',
      folder: false,
      tracks: [],
    }
    const answer = await save(edit, 'Sesion')
    expect(answer).toEqual({ applied: false, queued: true, opId: queued[0].id })
    expect(host.onWaiting).toHaveBeenCalledOnce()
  })

  it('keeps an edit waiting while Traktor stays open and wakes the watcher', async () => {
    const file = await collection()
    const { host } = setup(file, () => ({ status: 'refused', reason: 'cancelled' }))
    const edit: RekordboxPlaylistEdit = { kind: 'rename', playlistId: 'dnb', name: 'DnB' }
    host.isRunning.mockResolvedValue(true)
    expect(await save(edit)).toEqual({ applied: false, queued: true, opId: expect.any(String) })
    expect(host.onWaiting).toHaveBeenCalled()
    expect(host.queue.drop).not.toHaveBeenCalled()
  })

  it('takes a refused edit out of the queue, so it is never written later', async () => {
    const file = await collection()
    const { host, queued } = setup(file, () => ({ status: 'refused', reason: 'write-failed' }))
    await save({ kind: 'delete', playlistId: 'dnb' })
    expect(host.queue.drop).toHaveBeenCalledWith(queued[0].id)
  })

  it('edits nothing without a confirmed collection', async () => {
    const { host } = setup('', applied)
    expect(await save({ kind: 'delete', playlistId: 'dnb' })).toEqual({
      applied: false,
      reason: 'unreadable',
    })
    expect(host.queue.enqueue).not.toHaveBeenCalled()
  })

  // Surco brings its own separator to a collection without one, so "Insert separator above"
  // works for every DJ, not only for those who made one in Traktor.
  it('lets any collection it reads take a separator, the DJ’s own or Surco’s', async () => {
    setup(await collection(WITH_SEPARATOR), applied)
    expect(await section.hasSeparator?.()).toBe(true)
    setup(await collection(), applied)
    expect(await section.hasSeparator?.()).toBe(true)
  })

  // Making Surco's separator runs ffmpeg once; a DJ with a separator of their own never
  // needs it, so it is only asked for when the collection has none.
  it("asks for Surco's separator only when a new playlist has breaks and the collection has no separator", async () => {
    const separator = vi.fn(async () => FACTS)
    const own = setup(await collection(WITH_SEPARATOR), applied, separator)
    await save(BLOCKS)
    await save({ ...BLOCKS, tracks: [{ paths: ['/m/a.mp3'] }] })
    expect(separator).not.toHaveBeenCalled()
    expect(own.queued.some((op) => (op as EditOp).separator)).toBe(false)
    const none = setup(await collection(), applied, separator)
    await save({ ...BLOCKS, tracks: [{ paths: ['/m/a.mp3'] }] })
    expect(separator).not.toHaveBeenCalled()
    await save(BLOCKS)
    await save({ kind: 'insertSeparator', playlistId: 'fri', beforeLinkId: 'fri:2:HD/:m/:a.mp3' })
    expect(separator).toHaveBeenCalledTimes(2)
    expect(none.queued.map((op) => (op as EditOp).separator)).toEqual([undefined, FACTS, FACTS])
  })

  // Losing the breaks is better than losing the playlist, but never silently.
  it("creates the playlist and says why when Surco's separator cannot be made", async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const { queued } = setup(await collection(), applied, async () => {
        throw new Error('ffmpeg is gone')
      })
      expect(await save(BLOCKS)).toEqual({ applied: true })
      expect((queued[0] as EditOp).separator).toBeUndefined()
      expect(warn).toHaveBeenCalledOnce()
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ffmpeg is gone/))
    } finally {
      warn.mockRestore()
    }
  })
})

describe('traktorEdit with an apply already running', () => {
  it('says the edit was written when that apply wrote it, not that it failed', async () => {
    const race = queueWithApplyInFlight('Nueva')
    const saving = traktorEdit({
      collection: () => '/library/collection.nml',
      queue: race.queue,
      isRunning: async () => false,
    }).save({ kind: 'create', parentId: 'root', name: 'Nueva', folder: false }, 'Nueva')
    await race.release()
    expect(await saving).toEqual({ applied: true, createdId: 'Nueva' })
  })
})
