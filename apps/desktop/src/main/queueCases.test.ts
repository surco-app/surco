import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DjReadMain } from '../shared/djApi'
import type { RekordboxPlaylistTarget, SourceNode, SourcePlaylistEntry } from '../shared/types'
import { readThroughQueue } from './queueRead'
import { createQueueView, type QueueViewArg } from './queueView'
import { openRekordboxDb } from './rekordboxDb'
import { readNodeStamps } from './rekordboxMasterXml'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { isRekordboxRunning } from './rekordboxProcess'
import { createRekordboxQueue, type QueueApply, type QueueStore } from './rekordboxQueue'
import type { EditMade, EditOp, TrackOp } from './rekordboxQueueOps'
import { runRekordboxRead } from './rekordboxReads'

// The eight cases of the visible rekordbox queue, through the very pieces the app joins: what
// the field and the tree show while rekordbox is open is what the collection holds once it
// closes and the queue is written.

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const NOW = new Date('2026-10-15T18:00:00.000Z')
const NIGHT = '/Volumes/NoSuchNAS/Music/Night Train.aiff'
let dir: string

beforeEach(() => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  dir = mkdtempSync(join(tmpdir(), 'surco-cases-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

function memoryStore(text: string | null = null): QueueStore {
  return {
    read: () => text,
    write: (next) => {
      text = next
    },
    setAside: () => {
      text = null
    },
  }
}

function setup({
  store = memoryStore(),
  hold,
  fixture = ORGANISE_FIXTURE,
}: {
  store?: QueueStore
  hold?: Promise<void>
  fixture?: PlaylistFixture
} = {}) {
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, { ...fixture, xml: true })
  const queue = createRekordboxQueue({
    store,
    collection: () => path,
    applyBatch: (collectionPath, ops, ensureClosed, stillQueued) =>
      applyRekordboxBatch(collectionPath, ops, {
        ensureClosed: async () => {
          const closed = await ensureClosed()
          await hold
          return closed
        },
        stillQueued,
        sessionBackup: async () => {},
        now: () => NOW,
        ...TWIN_PATHS,
      }),
    repoint: async () => [],
    nodeStamps: async (collectionPath) => readNodeStamps(collectionPath),
    onChange: () => {},
    ordered: true,
  })
  const plain: DjReadMain = {
    available: () => true,
    tree: async () => runRekordboxRead(path, undefined, 'tree', undefined),
    recentCount: async () => 0,
    trackCount: async () => 0,
    playlist: async (id) => runRekordboxRead(path, undefined, 'playlist', id),
    membership: async (paths) => runRekordboxRead(path, undefined, 'membership', paths),
  }
  const replay = createQueueView()
  const view = vi.fn(async (arg: QueueViewArg) => replay(path, undefined, arg))
  const read = readThroughQueue(plain, {
    queue,
    view,
    freeIds: async (count, avoid) =>
      runRekordboxRead(path, undefined, 'freePlaylistIds', { count, avoid }),
  })
  return { queue, read, path, view, plain }
}

const create = (
  id: string,
  parentId: string,
  name: string,
  made: EditMade,
  folder = false,
): EditOp => ({
  id,
  kind: 'edit',
  edit: { kind: 'create', parentId, name, folder },
  stamps: {},
  made,
})

const trackOp = (id: string, over: Partial<TrackOp>): TrackOp => ({
  id,
  kind: 'track',
  path: NIGHT,
  label: 'Night Train',
  facts: null,
  wanted: [],
  known: [],
  stamps: {},
  ...over,
})

const WITH_ROOT_BOLO: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    { ID: '5000', Name: 'Bolo', Attribute: 0, ParentID: 'root', Seq: 0 },
    ...ORGANISE_FIXTURE.playlists,
  ],
  links: [
    ...ORGANISE_FIXTURE.links,
    { ID: 'b1', PlaylistID: '5000', ContentID: '103', TrackNo: 1 },
  ],
}

const withoutWaiting = (nodes: readonly SourceNode[]): SourceNode[] =>
  nodes.map(({ waiting: _, ...node }) =>
    node.children ? { ...node, children: withoutWaiting(node.children) } : node,
  )

const idsIn = (nodes: readonly SourceNode[]): string[] =>
  nodes.flatMap((n) => [n.id, ...idsIn(n.children ?? [])])

async function snapshot(read: DjReadMain, playlists: string[], paths: string[]) {
  const tree = withoutWaiting(await read.tree())
  const rows: Record<string, SourcePlaylistEntry[]> = {}
  for (const id of playlists) rows[id] = await read.playlist(id)
  const membership = Object.fromEntries(
    Object.entries(await read.membership(paths)).map(([p, ids]) => [p, [...ids].sort()]),
  )
  return { tree, rows, membership }
}

function query<T>(path: string, sql: string, ...args: string[]): T[] {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare(sql).all(...args) as T[]
  } finally {
    db.close()
  }
}

const contentsOf = (path: string, playlistId: string): string[] =>
  query<{ ContentID: string }>(
    path,
    'SELECT ContentID FROM djmdSongPlaylist WHERE PlaylistID = ? AND coalesce(rb_local_deleted, 0) = 0 ORDER BY TrackNo',
    playlistId,
  ).map((r) => r.ContentID)

const notices = (result: QueueApply) => (result.status === 'applied' ? result.notices : null)

const closed = async () => true

describe('the visible rekordbox queue, from the gesture to the collection', {
  timeout: 15000,
}, () => {
  it('1. a track ticked into a queue-made playlist inside a folder lands in that playlist', async () => {
    const { queue, read, path } = setup()
    queue.enqueue([create('f1', 'root', 'Sets', { playlistId: '700' }, true)])
    queue.enqueue([create('c1', '700', 'House', { playlistId: '777' })])
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'House' }] })])
    const before = await snapshot(read, ['777', '3000'], [NIGHT])
    expect(before.membership[NIGHT]).toContain('777')
    expect(before.membership[NIGHT]).not.toContain('3000')
    expect(before.rows['777'].map((e) => e.contentId)).toEqual(['101'])
    expect(notices(await queue.apply(closed))).toEqual([])
    expect(await snapshot(read, ['777', '3000'], [NIGHT])).toEqual(before)
    expect(contentsOf(path, '777')).toEqual(['101'])
    expect(query(path, 'SELECT ParentID FROM djmdPlaylist WHERE ID = ?', '777')).toEqual([
      { ParentID: '700' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
    expect(
      query(
        path,
        'SELECT count(*) AS n FROM djmdPlaylist WHERE ParentID = ? AND Name = ?',
        'root',
        'House',
      )[0],
    ).toEqual({ n: 1 })
  })

  it('2. a queue-made playlist renamed and then ticked is one playlist, with the new name, holding the track', async () => {
    const { queue, read, path } = setup()
    queue.enqueue([create('c1', 'root', 'Bolo', { playlistId: '777' })])
    queue.enqueue([
      {
        id: 'n1',
        kind: 'edit',
        edit: { kind: 'rename', playlistId: '777', name: 'Bolo 2' },
        stamps: {},
      },
    ])
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }] })])
    const before = await snapshot(read, ['777'], [NIGHT])
    expect(before.tree.filter((n) => n.name.startsWith('Bolo')).map((n) => [n.id, n.name])).toEqual(
      [['777', 'Bolo 2']],
    )
    expect(before.membership[NIGHT]).toContain('777')
    await queue.apply(closed)
    expect(await snapshot(read, ['777'], [NIGHT])).toEqual(before)
    expect(query(path, 'SELECT ID, Name FROM djmdPlaylist WHERE Name LIKE ?', 'Bolo%')).toEqual([
      { ID: '777', Name: 'Bolo 2' },
    ])
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  // The field already shows the waiting add as a tick; ticking the playlist again from the
  // field must not give the track a second row in it.
  it('3. a waiting playlist ticked for a track is in the field and in its rows once, before the write, after it and while it is renamed', async () => {
    const { queue, read, path } = setup()
    queue.enqueue([create('f1', 'root', 'Sets', { playlistId: '700' }, true)])
    queue.enqueue([create('c1', '700', 'Bolo', { playlistId: '777' })])
    queue.enqueue([
      {
        id: 'a1',
        kind: 'edit',
        edit: { kind: 'add', playlistId: '777', tracks: [{ paths: [NIGHT] }] },
        stamps: {},
        made: { linkIds: ['u0'] },
      },
    ])
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }] })])
    const before = await snapshot(read, ['777'], [NIGHT])
    expect(before.membership[NIGHT].filter((id) => id === '777')).toHaveLength(1)
    expect(before.rows['777'].map((e) => e.contentId)).toEqual(['101'])
    await queue.apply(closed)
    expect(await snapshot(read, ['777'], [NIGHT])).toEqual(before)
    expect(contentsOf(path, '777')).toEqual(['101'])
    queue.enqueue([
      {
        id: 'n1',
        kind: 'edit',
        edit: { kind: 'rename', playlistId: '777', name: 'Bolo 2' },
        stamps: {},
      },
    ])
    const renamed = await snapshot(read, ['777'], [NIGHT])
    expect(renamed.membership).toEqual(before.membership)
    expect(renamed.rows).toEqual(before.rows)
  })

  // A root playlist of the same name stands first in rekordbox's order, so only the id tells
  // the playlist the DJ picked from it.
  it('4. a track filed after the flush that made its playlist finds it under the id it was shown with', async () => {
    const { queue, read, path } = setup({ fixture: WITH_ROOT_BOLO })
    queue.enqueue([
      {
        id: 'c1',
        kind: 'edit',
        edit: {
          kind: 'create',
          parentId: 'root',
          name: 'Bolo',
          folder: false,
          tracks: [{ paths: ['/Volumes/NoSuchNAS/Music/Play This Song.wav'] }],
        },
        stamps: {},
        made: { playlistId: '777', linkIds: ['c0'] },
      },
    ])
    await queue.apply(closed)
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }] })])
    const before = await snapshot(read, ['777', '5000'], [NIGHT])
    expect(before.membership[NIGHT]).toContain('777')
    expect(before.membership[NIGHT]).not.toContain('5000')
    expect(before.rows['777'].map((e) => e.contentId)).toEqual(['102', '101'])
    expect(notices(await queue.apply(closed))).toEqual([])
    expect(await snapshot(read, ['777', '5000'], [NIGHT])).toEqual(before)
    expect(contentsOf(path, '777')).toEqual(['102', '101'])
    expect(contentsOf(path, '5000')).toEqual(['103'])
  })

  it('5. a waiting add the field unticks leaves the track out of the playlist, before and after, and says nothing', async () => {
    const { queue, read, path } = setup()
    queue.enqueue([
      {
        id: 'a1',
        kind: 'edit',
        edit: { kind: 'add', playlistId: '3000', tracks: [{ paths: [NIGHT] }] },
        stamps: {},
        made: { linkIds: ['u0'] },
      },
    ])
    queue.enqueue([trackOp('t1', { contentId: '101', known: ['3000'] })])
    const before = await snapshot(read, ['3000'], [NIGHT])
    expect(before.membership[NIGHT]).not.toContain('3000')
    expect(before.rows['3000'].map((e) => e.contentId)).not.toContain('101')
    expect(notices(await queue.apply(closed))).toEqual([])
    expect(await snapshot(read, ['3000'], [NIGHT])).toEqual(before)
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('6. a read asked while the queue is written shows the waiting playlist once', async () => {
    let release = () => {}
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const { queue, read, view } = setup({ hold })
    queue.enqueue([create('c1', 'root', 'Bolo', { playlistId: '777' })])
    const before = await snapshot(read, ['777'], [NIGHT])
    const applying = queue.apply(closed)
    await vi.waitFor(() => expect(queue.flushGeneration() % 2).toBe(1))
    const asked = view.mock.calls.length
    const during = read.tree()
    await new Promise((resolve) => setImmediate(resolve))
    expect(view).toHaveBeenCalledTimes(asked)
    release()
    await applying
    expect(withoutWaiting(await during)).toEqual(before.tree)
  })

  // The view answers from the library before the write; the flush runs before that answer is
  // used, so the read asks again and shows 777 as written, no longer waiting.
  it('6. a read whose view a flush overtook is asked again', async () => {
    const { queue, read, view, plain } = setup()
    queue.enqueue([create('c1', 'root', 'Bolo', { playlistId: '777' })])
    const replay = view.getMockImplementation()
    if (!replay) throw new Error('no view')
    view.mockImplementationOnce(async (arg) => {
      const answer = await replay(arg)
      await queue.apply(closed)
      return answer
    })
    const tree = vi.spyOn(plain, 'tree')
    const answer = await read.tree()
    expect(view).toHaveBeenCalledTimes(1)
    expect(tree).toHaveBeenCalledTimes(1)
    const shown = answer.find((n) => n.id === '777')
    expect(shown).toMatchObject({ name: 'Bolo' })
    expect(shown?.waiting).toBeUndefined()
  })

  it('7. a queue-made playlist deleted before the write is never shown and never made', async () => {
    const { queue, read, path } = setup()
    queue.enqueue([create('c1', 'root', 'Bolo', { playlistId: '777' })])
    queue.enqueue([
      { id: 'd1', kind: 'edit', edit: { kind: 'delete', playlistId: '777' }, stamps: {} },
    ])
    const before = await snapshot(read, [], [NIGHT])
    expect(idsIn(before.tree)).not.toContain('777')
    await queue.apply(closed)
    expect(await snapshot(read, [], [NIGHT])).toEqual(before)
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Bolo')).toEqual([])
  })

  it('8. a pick whose playlist nothing makes is not shown, and the write says the playlist is gone', async () => {
    const { queue, read } = setup()
    const lost: RekordboxPlaylistTarget = { id: '999', name: 'Lost' }
    queue.enqueue([trackOp('t1', { contentId: '101', wanted: [lost] })])
    const before = await snapshot(read, [], [NIGHT])
    expect(before.membership[NIGHT]).not.toContain('999')
    expect(notices(await queue.apply(closed))).toEqual([
      { code: 'playlist-gone', track: 'Night Train', playlist: 'Lost' },
    ])
    expect(await snapshot(read, [], [NIGHT])).toEqual(before)
  })

  it('a queue file from a released version writes what it wrote before', async () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        queues: [
          {
            collection: join(dir, 'master.db'),
            repoints: [],
            ops: [
              trackOp('t1', { contentId: '101', wanted: [{ name: 'Makina 2' }] }),
              {
                id: 'c1',
                kind: 'edit',
                edit: { kind: 'create', parentId: 'root', name: 'Makina 2', folder: false },
                stamps: {},
              },
            ],
          },
        ],
      }),
    )
    const { queue, path } = setup({ store })
    expect(notices(await queue.apply(closed))).toEqual([])
    const names = query<{ ID: string; Name: string }>(
      path,
      'SELECT ID, Name FROM djmdPlaylist WHERE coalesce(rb_local_deleted, 0) = 0',
    )
    expect(names.map((p) => p.Name).sort()).toEqual(
      [...ORGANISE_FIXTURE.playlists.map((p) => p.Name), 'Makina 2'].sort(),
    )
    const made = names.filter((p) => p.Name === 'Makina 2')
    expect(contentsOf(path, made[0].ID)).toEqual(['101'])
  })

  it('costs nothing while nothing is queued', async () => {
    const { read, view, plain } = setup()
    const tree = vi.spyOn(plain, 'tree')
    const playlist = vi.spyOn(plain, 'playlist')
    const membership = vi.spyOn(plain, 'membership')
    await snapshot(read, ['3000'], [NIGHT])
    expect(view).not.toHaveBeenCalled()
    expect([tree, playlist, membership].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1])
  })
})
