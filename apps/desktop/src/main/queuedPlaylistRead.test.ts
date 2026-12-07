import { describe, expect, it, vi } from 'vitest'
import type { DjReadMain } from '../shared/djApi'
import { mediaUrl } from '../shared/media'
import { queuedLinkId, queuedPlaylistId } from '../shared/queuedIds'
import type {
  PlaylistTrackRef,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import { readWithQueuedEdits } from './queuedPlaylistRead'
import type { EditOp, QueueOp } from './rekordboxQueueOps'

const row = (linkId: string, contentId: string, path: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  linkId,
  contentId,
})
const edit = (id: string, e: RekordboxPlaylistEdit): EditOp => ({
  id,
  kind: 'edit',
  edit: e,
  stamps: {},
})

const LIBRARY: Record<string, SourcePlaylistEntry[]> = {
  '1': [row('l1', 'X', '/m/x.wav')],
  '2': [row('l2', 'Y', '/m/y.wav'), row('l3', 'Z', '/m/z.wav')],
}
const TREE: SourceNode[] = [
  { id: '1', name: 'One', kind: 'playlist', count: 1 },
  { id: '2', name: 'Two', kind: 'playlist', count: 2 },
]
const A: SourcePlaylistEntry = {
  ...row('', 'A', '/m/a.wav'),
  preview: { title: 'A', artist: '', durationSec: 1, coverUrl: mediaUrl('/share/a.jpg'), cues: [] },
}

function setup(ops: QueueOp[]) {
  const base = {
    available: () => true,
    tree: vi.fn(async () => TREE),
    recentCount: async () => 0,
    trackCount: async () => 0,
    playlist: vi.fn(async (id: string) => LIBRARY[id] ?? []),
    membership: vi.fn(async (paths: string[]) =>
      Object.fromEntries(paths.map((p) => [p, p === '/m/x.wav' ? ['1'] : []])),
    ),
  } satisfies DjReadMain
  const rows = vi.fn(async (arg: { refs: PlaylistTrackRef[] }) =>
    arg.refs.map((r) => (r.paths[0] === '/m/a.wav' ? A : null)),
  )
  const allowed: string[][] = []
  const read = readWithQueuedEdits(base, {
    ops: () => ops,
    rows,
    allowMedia: (paths) => allowed.push(paths),
  })
  return { base, read, rows, allowed }
}

const ADD: EditOp = edit('a1', {
  kind: 'add',
  playlistId: '2',
  tracks: [{ paths: ['/m/a.wav'] }],
})

describe('readWithQueuedEdits', () => {
  it('hands back what the library read untouched while nothing waits, so a big list costs nothing', async () => {
    const { read, base, rows } = setup([])
    expect(await read.tree()).toBe(TREE)
    expect(await read.playlist('2')).toBe(LIBRARY['2'])
    const asked = { '/m/x.wav': ['1'] }
    base.membership.mockResolvedValueOnce(asked)
    expect(await read.membership(['/m/x.wav'])).toBe(asked)
    expect(rows).not.toHaveBeenCalled()
  })

  it('shows a queued add at the end of its playlist and counts it in the sidebar', async () => {
    const { read } = setup([ADD])
    const list = await read.playlist('2')
    expect(list.map((e) => e.path)).toEqual(['/m/y.wav', '/m/z.wav', '/m/a.wav'])
    expect(list[2].linkId).toBe(queuedLinkId('a1', 0))
    const tree = await read.tree()
    expect(tree.map((n) => n.count)).toEqual([1, 3])
  })

  it('leaves the playlists the queue does not touch exactly as read', async () => {
    const { read } = setup([ADD])
    expect(await read.playlist('1')).toBe(LIBRARY['1'])
  })

  it('shows a playlist created in the queue, with its tracks, without reading the library for it', async () => {
    const create = edit('c1', {
      kind: 'create',
      parentId: 'root',
      name: 'New',
      folder: false,
      tracks: [{ paths: ['/m/a.wav'] }],
    })
    const { read, base } = setup([create])
    const id = queuedPlaylistId('c1')
    expect((await read.playlist(id)).map((e) => e.path)).toEqual(['/m/a.wav'])
    expect(base.playlist).not.toHaveBeenCalledWith(id)
    expect((await read.tree()).at(-1)).toMatchObject({ id, name: 'New', count: 1 })
  })

  it('lets the player play and draw the covers of the rows a queued add brings', async () => {
    const { read, allowed } = setup([ADD])
    await read.playlist('2')
    expect(allowed.flat()).toContain('/m/a.wav')
    expect(allowed.flat()).toContain('/share/a.jpg')
  })

  it('asks for the rows of an edit once, however many times the list is read', async () => {
    const { read, rows } = setup([ADD])
    await read.playlist('2')
    await read.playlist('2')
    await read.tree()
    expect(rows).toHaveBeenCalledTimes(1)
  })

  it('forgets the rows of an edit once it has left the queue, so a long session holds nothing of the past', async () => {
    let ops: QueueOp[] = [ADD]
    const rows = vi.fn(async () => [A])
    const read = readWithQueuedEdits(
      {
        available: () => true,
        tree: async () => TREE,
        recentCount: async () => 0,
        trackCount: async () => 0,
        playlist: async (id: string) => LIBRARY[id] ?? [],
        membership: async () => ({}),
      },
      { ops: () => ops, rows },
    )
    await read.playlist('2')
    ops = []
    await read.playlist('2')
    ops = [ADD]
    await read.playlist('2')
    expect(rows).toHaveBeenCalledTimes(2)
  })

  it('asks for the rows again after a read that failed, instead of holding the failure until the edit leaves the queue', async () => {
    const { read, rows } = setup([ADD])
    rows.mockRejectedValueOnce(new Error('collection mid-write'))
    await expect(read.playlist('2')).rejects.toThrow('mid-write')
    expect((await read.playlist('2')).map((e) => e.path)).toEqual([
      '/m/y.wav',
      '/m/z.wav',
      '/m/a.wav',
    ])
    expect(await read.tree()).toBeDefined()
  })

  describe('a read that straddles the write of the queue', () => {
    const create = edit('c1', { kind: 'create', parentId: 'root', name: 'New', folder: false })
    const REAL: SourceNode[] = [...TREE, { id: '4711', name: 'New', kind: 'playlist', count: 0 }]

    function straddling(before: QueueOp[], after: QueueOp[], answer: SourceNode[]) {
      let ops = before
      const read = readWithQueuedEdits(
        {
          available: () => true,
          tree: async () => {
            ops = after
            return answer
          },
          recentCount: async () => 0,
          trackCount: async () => 0,
          playlist: async () => [],
          membership: async (_paths: string[]): Promise<Record<string, string[]>> => ({}),
        },
        { ops: () => ops, rows: async () => [] },
      )
      return read.tree()
    }

    it('shows the library as it read it when the queue emptied meanwhile, never both nodes', async () => {
      const ids = (await straddling([create], [], REAL)).map((n) => n.id)
      expect(ids).toEqual(['1', '2', '4711'])
    })

    it('shows the library as it read it when the queue emptied after a read from before the write', async () => {
      const ids = (await straddling([create], [], TREE)).map((n) => n.id)
      expect(ids).toEqual(['1', '2'])
    })

    it('leaves an edit queued after the library was read for the next read', async () => {
      const ids = (await straddling([], [create], TREE)).map((n) => n.id)
      expect(ids).toEqual(['1', '2'])
    })

    it('overlays an edit that waited through the whole read', async () => {
      const ids = (await straddling([create], [create], TREE)).map((n) => n.id)
      expect(ids).toEqual(['1', '2', queuedPlaylistId('c1')])
    })
  })

  it('asks for the rows of an edit again once the collection changed, since the writer resolves them at close', async () => {
    let stamp: string | null = 'a'
    const rows = vi.fn(async () => [A])
    const read = readWithQueuedEdits(
      {
        available: () => true,
        tree: async () => TREE,
        recentCount: async () => 0,
        trackCount: async () => 0,
        playlist: async (id: string) => LIBRARY[id] ?? [],
        membership: async () => ({}),
      },
      { ops: () => [ADD], rows, stamp: () => stamp },
    )
    await read.playlist('2')
    await read.playlist('2')
    expect(rows).toHaveBeenCalledTimes(1)
    stamp = 'b'
    await read.playlist('2')
    expect(rows).toHaveBeenCalledTimes(2)
    stamp = null
    await read.playlist('2')
    await read.playlist('2')
    expect(rows).toHaveBeenCalledTimes(4)
  })

  it('reads a touched playlist once per state of the collection for counts, not on every read of the tree', async () => {
    let stamp = 'a'
    const playlist = vi.fn(async (id: string) => LIBRARY[id] ?? [])
    const read = readWithQueuedEdits(
      {
        available: () => true,
        tree: async () => TREE,
        recentCount: async () => 0,
        trackCount: async () => 0,
        playlist,
        membership: async (_paths: string[]): Promise<Record<string, string[]>> => ({}),
      },
      { ops: () => [ADD], rows: async () => [A], stamp: () => stamp },
    )
    await read.tree()
    await read.tree()
    expect(playlist).toHaveBeenCalledTimes(1)
    stamp = 'b'
    await read.tree()
    expect(playlist).toHaveBeenCalledTimes(2)
    await read.playlist('2')
    expect(playlist).toHaveBeenCalledTimes(3)
  })

  describe('the library rows kept for counts', () => {
    function reading(stamp: (() => string | null) | undefined) {
      let ops: QueueOp[] = [ADD]
      const playlist = vi.fn(async (id: string) => LIBRARY[id] ?? [])
      const read = readWithQueuedEdits(
        {
          available: () => true,
          tree: async () => TREE,
          recentCount: async () => 0,
          trackCount: async () => 0,
          playlist,
          membership: async (_paths: string[]): Promise<Record<string, string[]>> => ({}),
        },
        { ops: () => ops, rows: async () => [A], ...(stamp ? { stamp } : {}) },
      )
      return { read, playlist, setOps: (next: QueueOp[]) => (ops = next) }
    }

    it('keeps nothing when no stamp says how to tell them stale', async () => {
      const { read, playlist } = reading(undefined)
      await read.tree()
      await read.tree()
      expect(playlist).toHaveBeenCalledTimes(2)
    })

    it('lets go of a playlist once no queued edit touches it any more', async () => {
      const { read, playlist, setOps } = reading(() => 'same')
      await read.tree()
      setOps([])
      await read.tree()
      setOps([ADD])
      await read.tree()
      expect(playlist).toHaveBeenCalledTimes(2)
    })
  })

  it('moves a row the library had, and the list shows it moved', async () => {
    const move = edit('m1', {
      kind: 'move',
      playlistId: '2',
      linkIds: ['l3'],
      beforeLinkId: 'l2',
    })
    const { read } = setup([move])
    expect((await read.playlist('2')).map((e) => e.linkId)).toEqual(['l3', 'l2'])
  })
})
