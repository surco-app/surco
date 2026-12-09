import { describe, expect, it, vi } from 'vitest'
import type { DjReadMain } from '../shared/djApi'
import { mediaUrl } from '../shared/media'
import type { PlaylistTrackRef, SourceNode, SourcePlaylistEntry } from '../shared/types'
import { type QueueReadDeps, readThroughQueue } from './queueRead'
import { createRekordboxQueue } from './rekordboxQueue'
import type { AnalysisOp, EditOp, QueueOp, TrackOp } from './rekordboxQueueOps'

const NIGHT: PlaylistTrackRef = { paths: ['/m/night.wav'] }
const PLAIN_TREE: SourceNode[] = [{ id: '3000', name: 'House', kind: 'playlist', count: 1 }]
const FRESH_TREE: SourceNode[] = [{ id: '3000', name: 'House', kind: 'playlist', count: 2 }]
const STALE_TREE: SourceNode[] = [{ id: '3000', name: 'House', kind: 'playlist', count: 9 }]

const add = (id: string, playlistId: string, tracks: PlaylistTrackRef[], linkIds: string[]) =>
  ({
    id,
    kind: 'edit',
    edit: { kind: 'add', playlistId, tracks },
    stamps: {},
    made: { linkIds },
  }) satisfies EditOp

const create = (id: string, parentId: string, name: string): EditOp => ({
  id,
  kind: 'edit',
  edit: { kind: 'create', parentId, name, folder: false },
  stamps: {},
})

const cuesOp = { id: 'k1', kind: 'cues', contentId: '101', path: '/m/a.wav' } as unknown as QueueOp
const matchOp: QueueOp = { id: 'm1', kind: 'match', action: 'add', pair: ['1', '2'], label: 'x' }
const analysisOp = { id: 'an', kind: 'analysis', contentId: '101' } as AnalysisOp

function setup({ ops }: { ops: QueueOp[] }) {
  let release = () => {}
  const queue = {
    ops,
    generation: 0,
    rev: 1,
    queuedOps: () => [...queue.ops],
    flushGeneration: () => queue.generation,
    revision: () => queue.rev,
    busy: () => false,
    settled: () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
    settle: () => release(),
    assign: vi.fn((made: ReadonlyMap<string, NonNullable<EditOp['made'] | TrackOp['made']>>) => {
      queue.ops = queue.ops.map((op) => {
        const ids = made.get(op.id)
        return ids && (op.kind === 'edit' || op.kind === 'track')
          ? ({ ...op, made: ids } as QueueOp)
          : op
      })
      queue.rev += 1
    }),
  }
  const read = {
    available: vi.fn(() => true),
    tree: vi.fn(async (): Promise<SourceNode[]> => PLAIN_TREE),
    recentCount: vi.fn(() => 0),
    trackCount: vi.fn(() => 0),
    playlist: vi.fn(async (_id: string): Promise<SourcePlaylistEntry[]> => []),
    membership: vi.fn(async (_paths: string[]): Promise<Record<string, string[]>> => ({})),
  } satisfies DjReadMain
  const deps = {
    queue,
    view: vi.fn<QueueReadDeps['view']>(async () => FRESH_TREE),
    freeIds: vi.fn<QueueReadDeps['freeIds']>(async () => []),
    allowMedia: vi.fn<(paths: string[]) => void>(),
  }
  return { read, deps, queue }
}

describe('readThroughQueue', () => {
  it('is the plain read, and asks the worker nothing more, while nothing is queued', async () => {
    const { read, deps } = setup({ ops: [] })
    await readThroughQueue(read, deps).tree()
    await readThroughQueue(read, deps).playlist('3000')
    await readThroughQueue(read, deps).membership(['/m/a.wav'])
    expect(deps.view).not.toHaveBeenCalled()
    expect(deps.freeIds).not.toHaveBeenCalled()
    expect(read.tree).toHaveBeenCalledTimes(1)
    expect(read.playlist).toHaveBeenCalledWith('3000')
    expect(read.membership).toHaveBeenCalledWith(['/m/a.wav'])
  })

  it('is the plain read while only cues, comments and Matching wait', async () => {
    const { read, deps } = setup({ ops: [cuesOp, matchOp] })
    expect(await readThroughQueue(read, deps).tree()).toBe(PLAIN_TREE)
    await readThroughQueue(read, deps).membership(['/m/a.wav'])
    expect(deps.view).not.toHaveBeenCalled()
    expect(read.membership).toHaveBeenCalledTimes(1)
  })

  it('is the plain read while only analyses of Surco wait, since they change no playlist', async () => {
    const { read, deps } = setup({ ops: [analysisOp] })
    expect(await readThroughQueue(read, deps).tree()).toBe(PLAIN_TREE)
    await readThroughQueue(read, deps).membership(['/m/a.wav'])
    expect(deps.view).not.toHaveBeenCalled()
    expect(deps.freeIds).not.toHaveBeenCalled()
  })

  it('answers the three reads from the view of the queue as it stands, and names what is asked', async () => {
    const { read, deps } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0'])] })
    const entries: SourcePlaylistEntry[] = [
      { path: '/m/night.wav', separator: false, meta: {}, linkId: 'u0', preview: cover() },
    ]
    deps.view
      .mockResolvedValueOnce(FRESH_TREE)
      .mockResolvedValueOnce(entries)
      .mockResolvedValueOnce({ '/m/night.wav': ['3000'] })
    const through = readThroughQueue(read, deps)
    expect(await through.tree()).toBe(FRESH_TREE)
    expect(await through.playlist('3000')).toBe(entries)
    expect(await through.membership(['/m/night.wav'])).toEqual({ '/m/night.wav': ['3000'] })
    expect(deps.view.mock.calls.map(([arg]) => [arg.ask, arg.revision])).toEqual([
      [{ kind: 'tree' }, 1],
      [{ kind: 'playlist', id: '3000' }, 1],
      [{ kind: 'membership', paths: ['/m/night.wav'] }, 1],
    ])
    expect(read.tree).not.toHaveBeenCalled()
    expect(deps.allowMedia).toHaveBeenCalledWith(['/m/night.wav', '/covers/night.jpg'])
  })

  it('asks again when a flush began or ended while the view was read', async () => {
    const { read, deps, queue } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0'])] })
    deps.view.mockImplementationOnce(async () => {
      queue.generation += 2
      queue.ops = []
      return STALE_TREE
    })
    read.tree.mockResolvedValue(FRESH_TREE)
    expect(await readThroughQueue(read, deps).tree()).toBe(FRESH_TREE)
    expect(read.tree).toHaveBeenCalledTimes(1)
  })

  it('waits for a flush that is writing before it reads', async () => {
    const { read, deps, queue } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0'])] })
    queue.generation = 1
    let done = false
    const asked = readThroughQueue(read, deps)
      .tree()
      .then(() => {
        done = true
      })
    await Promise.resolve()
    expect(deps.view).not.toHaveBeenCalled()
    expect(done).toBe(false)
    queue.generation = 2
    queue.ops = []
    queue.settle()
    await asked
    expect(read.tree).toHaveBeenCalledTimes(1)
    expect(deps.view).not.toHaveBeenCalled()
  })

  it('gives ids once to operations saved without them, and shows them from then on', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    deps.freeIds.mockResolvedValue(['777'])
    const through = readThroughQueue(read, deps)
    await through.tree()
    expect(queue.assign).toHaveBeenCalledWith(new Map([['c1', { playlistId: '777', linkIds: [] }]]))
    expect(deps.view.mock.calls[0][0].ops[0]).toMatchObject({ made: { playlistId: '777' } })
    expect(deps.view.mock.calls[0][0].revision).toBe(queue.rev)
    await through.tree()
    expect(deps.freeIds).toHaveBeenCalledTimes(1)
    expect(queue.assign).toHaveBeenCalledTimes(1)
  })

  it('gives no ids drawn while a flush ran, since the flush writes those very operations', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    deps.freeIds
      .mockImplementationOnce(async () => {
        queue.generation += 2
        return ['777']
      })
      .mockResolvedValueOnce(['888'])
    await readThroughQueue(read, deps).tree()
    expect(queue.assign).toHaveBeenCalledTimes(1)
    expect(queue.assign.mock.calls[0][0].get('c1')).toMatchObject({ playlistId: '888' })
  })

  it('gives no ids while a flush is writing, and the next read gives them', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    deps.freeIds.mockImplementationOnce(async () => {
      queue.generation = 1
      return ['777']
    })
    const asked = readThroughQueue(read, deps).tree()
    await vi.waitFor(() => expect(deps.freeIds).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    expect(queue.assign).not.toHaveBeenCalled()
    deps.freeIds.mockResolvedValueOnce(['888'])
    queue.generation = 2
    queue.settle()
    await asked
    expect(queue.assign.mock.calls.map(([made]) => made.get('c1'))).toEqual([
      expect.objectContaining({ playlistId: '888' }),
    ])
  })

  // An unplugged drive answers no ids at all: an empty one saved would count as given, and the
  // flush would make the playlist under it.
  it('saves no ids while the collection gives fewer than asked, and the next read draws again', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    deps.freeIds.mockResolvedValueOnce([]).mockResolvedValueOnce(['777'])
    const through = readThroughQueue(read, deps)
    expect(await through.tree()).toBe(FRESH_TREE)
    expect(queue.assign).not.toHaveBeenCalled()
    expect(deps.view.mock.calls[0][0].ops[0]).not.toHaveProperty('made')
    await through.tree()
    expect(deps.freeIds).toHaveBeenCalledTimes(2)
    expect(queue.assign.mock.calls.map(([made]) => made.get('c1'))).toEqual([
      { playlistId: '777', linkIds: [] },
    ])
  })

  // A batch plans on the very op objects assign records into, before rekordbox is closed and
  // the generation turns odd: ids given then would be written without having been planned.
  it('gives no ids while a batch plans, and still answers the reads meanwhile', async () => {
    let text: string | null = null
    let madeWhilePlanned: unknown = 'not read'
    const { read, deps } = setup({ ops: [] })
    const queue = createRekordboxQueue({
      store: { read: () => text, write: (t) => (text = t), setAside: () => {} },
      collection: () => '/c/master.db',
      ordered: true,
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
      applyBatch: async (_path, ops, ensureClosed) => {
        expect(await readThroughQueue(read, { ...deps, queue }).tree()).toBe(FRESH_TREE)
        madeWhilePlanned = (ops[0] as EditOp).made
        await ensureClosed()
        return { ok: true, wrote: false, outcomes: [] }
      },
    })
    deps.freeIds.mockResolvedValue(['777'])
    queue.enqueue([create('c1', 'root', 'Bolo')])
    await queue.apply(async () => true)
    expect(madeWhilePlanned).toBeUndefined()
    expect(deps.view.mock.calls[0][0].ops[0]).not.toHaveProperty('made')
  })

  it('never replays an operation that arrived without ids while ids were drawn for the others', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    deps.freeIds
      .mockImplementationOnce(async () => {
        queue.ops = [...queue.ops, create('c2', 'root', 'Otro')]
        return ['777']
      })
      .mockResolvedValueOnce(['888'])
    await readThroughQueue(read, deps).tree()
    expect(deps.view).toHaveBeenCalledTimes(1)
    expect(deps.view.mock.calls[0][0].ops.map((op) => 'made' in op && op.made)).toEqual([
      expect.objectContaining({ playlistId: '777' }),
      expect.objectContaining({ playlistId: '888' }),
    ])
  })

  it('gives one set of ids to reads that come together, so a waiting playlist never shows under two', async () => {
    const { read, deps, queue } = setup({ ops: [create('c1', 'root', 'Bolo')] })
    let first = true
    deps.freeIds.mockImplementation(async () => {
      const id = first ? '777' : '888'
      first = false
      return [id]
    })
    const through = readThroughQueue(read, deps)
    await Promise.all([through.tree(), through.playlist('777'), through.membership(['/m/a.wav'])])
    expect(deps.freeIds).toHaveBeenCalledTimes(1)
    expect(deps.view.mock.calls.map(([arg]) => arg.ops[0])).toEqual(
      Array(3).fill(expect.objectContaining({ made: { playlistId: '777', linkIds: [] } })),
    )
    expect(queue.ops[0]).toMatchObject({ made: { playlistId: '777' } })
  })

  it('gives a track operation saved without ids a playlist id only for a playlist it has to make', async () => {
    const t: TrackOp = {
      id: 't1',
      kind: 'track',
      path: '/m/a.wav',
      label: 'a',
      facts: null,
      wanted: [{ id: '3000', name: 'House' }, { name: 'Bolo' }],
      known: [],
      stamps: {},
    }
    const { read, deps, queue } = setup({ ops: [add('a1', '3000', [NIGHT], ['u0']), t] })
    deps.freeIds.mockResolvedValue(['555'])
    await readThroughQueue(read, deps).tree()
    expect(deps.freeIds).toHaveBeenCalledWith(1, [])
    const made = queue.assign.mock.calls[0][0].get('t1')
    expect(made).toEqual({
      playlistIds: [null, '555'],
      linkIds: [expect.any(String), expect.any(String)],
    })
  })
})

function cover() {
  return {
    title: 'Night Train',
    artist: '',
    durationSec: 256,
    coverUrl: mediaUrl('/covers/night.jpg'),
    cues: [],
  }
}
