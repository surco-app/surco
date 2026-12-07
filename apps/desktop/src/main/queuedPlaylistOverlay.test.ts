import { describe, expect, it } from 'vitest'
import { queuedLinkId, queuedPlaylistId } from '../shared/queuedIds'
import type { RekordboxPlaylistEdit, SourceNode, SourcePlaylistEntry } from '../shared/types'
import {
  overlaidEntries,
  overlaidMembership,
  overlaidTree,
  queuedEdits,
  type RowsOf,
} from './queuedPlaylistOverlay'
import type { EditOp, QueueOp } from './rekordboxQueueOps'

const row = (
  linkId: string,
  contentId: string,
  path = `/m/${contentId}.wav`,
): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  linkId,
  contentId,
})
const separator = (linkId: string, contentId = 'sep'): SourcePlaylistEntry => ({
  path: '/m/blank.mp3',
  separator: true,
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
const tracks = (...names: string[]) => names.map((n) => ({ paths: [`/m/${n}.wav`] }))
const library: Record<string, SourcePlaylistEntry> = {
  A: row('', 'A'),
  B: row('', 'B'),
  C: row('', 'C'),
}
const rowsOf: RowsOf = (op) => {
  const e = op.edit
  if (e.kind === 'insertSeparator') return [separator('')]
  const refs = e.kind === 'add' || e.kind === 'create' ? (e.tracks ?? []) : []
  return refs.map((t) => {
    if (t.separator) return separator('')
    const name = t.paths[0].split('/').pop()?.replace('.wav', '') ?? ''
    return library[name] ?? null
  })
}
const linkIds = (rows: SourcePlaylistEntry[]): (string | undefined)[] => rows.map((r) => r.linkId)
const contents = (rows: SourcePlaylistEntry[]): (string | undefined)[] =>
  rows.map((r) => r.contentId)

const BASE = [row('h1', 'X'), row('h2', 'Y')]

describe('queuedEdits', () => {
  it('keeps only the edits, in the order the writer applies them', () => {
    const ops: QueueOp[] = [
      edit('d', { kind: 'delete', playlistId: '1' }),
      edit('a', { kind: 'add', playlistId: '1', tracks: tracks('A') }),
      edit('c', { kind: 'create', parentId: 'root', name: 'N', folder: false }),
      edit('m', { kind: 'move', playlistId: '1', linkIds: ['h1'], beforeLinkId: null }),
      {
        id: 't',
        kind: 'track',
        path: '/p',
        label: 'p',
        facts: null,
        wanted: [],
        known: [],
        stamps: {},
      },
    ]
    expect(queuedEdits(ops).map((o) => o.id)).toEqual(['c', 'a', 'm', 'd'])
  })
})

describe('overlaidEntries', () => {
  it('returns the very list the library gave when nothing is queued for it', () => {
    expect(overlaidEntries(BASE, '3000', [], rowsOf)).toBe(BASE)
    const other = [edit('a', { kind: 'add', playlistId: '9', tracks: tracks('A') })]
    expect(overlaidEntries(BASE, '3000', other, rowsOf)).toBe(BASE)
  })

  it('shows a queued add at the end, with a row id the queue will map to the real one', () => {
    const edits = [edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('A', 'B') })]
    const rows = overlaidEntries(BASE, '3000', edits, rowsOf)
    expect(contents(rows)).toEqual(['X', 'Y', 'A', 'B'])
    expect(linkIds(rows).slice(2)).toEqual([queuedLinkId('a1', 0), queuedLinkId('a1', 1)])
  })

  it('gives the same ids on every read, so a row stays selected across re-reads', () => {
    const edits = [edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('A') })]
    expect(linkIds(overlaidEntries(BASE, '3000', edits, rowsOf))).toEqual(
      linkIds(overlaidEntries(BASE, '3000', edits, rowsOf)),
    )
  })

  it('names a row by its place in the edit, as the writer does, when an earlier track is not in the collection', () => {
    const edits = [edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('nope', 'A') })]
    expect(linkIds(overlaidEntries(BASE, '3000', edits, rowsOf)).at(-1)).toBe(queuedLinkId('a1', 1))
  })

  it('adds a track the playlist holds only once, and one named twice only once', () => {
    const edits = [edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('A', 'A') })]
    const held = [row('h1', 'A')]
    expect(contents(overlaidEntries(held, '3000', edits, rowsOf))).toEqual(['A'])
    expect(contents(overlaidEntries(BASE, '3000', edits, rowsOf))).toEqual(['X', 'Y', 'A'])
  })

  it('keeps a separator out of the edges of an add, as the writer does', () => {
    const edits = [
      edit('a1', {
        kind: 'add',
        playlistId: '3000',
        tracks: [{ separator: true, paths: [] }, ...tracks('A'), { separator: true, paths: [] }],
      }),
    ]
    expect(contents(overlaidEntries(BASE, '3000', edits, rowsOf))).toEqual(['X', 'Y', 'A'])
  })

  it('removes a row of the library and every other row of its track', () => {
    const rows = [row('h1', 'X'), row('h2', 'Y'), row('h3', 'X')]
    const edits = [edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] })]
    expect(linkIds(overlaidEntries(rows, '3000', edits, rowsOf))).toEqual(['h2'])
  })

  it('moves and reorders the way the playlist will be written', () => {
    const rows = [row('h1', 'X'), row('h2', 'Y'), row('h3', 'Z')]
    const moved = [
      edit('m', { kind: 'move', playlistId: '3000', linkIds: ['h3'], beforeLinkId: 'h1' }),
    ]
    expect(linkIds(overlaidEntries(rows, '3000', moved, rowsOf))).toEqual(['h3', 'h1', 'h2'])
    const reordered = [edit('o', { kind: 'reorder', playlistId: '3000', linkIds: ['h2'] })]
    expect(linkIds(overlaidEntries(rows, '3000', reordered, rowsOf))).toEqual(['h2', 'h1', 'h3'])
  })

  it('moves, removes and reorders with a row only the queue had', () => {
    const add = edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('A', 'B') })
    const queued = queuedLinkId('a1', 1)
    const moved = edit('m', {
      kind: 'move',
      playlistId: '3000',
      linkIds: [queued],
      beforeLinkId: 'h1',
    })
    expect(contents(overlaidEntries(BASE, '3000', [add, moved], rowsOf))).toEqual([
      'B',
      'X',
      'Y',
      'A',
    ])
    const removed = edit('r', { kind: 'remove', playlistId: '3000', linkIds: [queued] })
    expect(contents(overlaidEntries(BASE, '3000', [add, removed], rowsOf))).toEqual(['X', 'Y', 'A'])
    const reordered = edit('o', { kind: 'reorder', playlistId: '3000', linkIds: [queued, 'h2'] })
    expect(contents(overlaidEntries(BASE, '3000', [add, reordered], rowsOf))).toEqual([
      'B',
      'Y',
      'X',
      'A',
    ])
  })

  it('shows nothing of a row that was added and removed again before the queue was written', () => {
    const edits = [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: tracks('A') }),
      edit('r', { kind: 'remove', playlistId: '3000', linkIds: [queuedLinkId('a1', 0)] }),
    ]
    expect(contents(overlaidEntries(BASE, '3000', edits, rowsOf))).toEqual(['X', 'Y'])
  })

  it('inserts a separator before a row, which the writer gives its own id', () => {
    const edits = [edit('s', { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' })]
    const rows = overlaidEntries(BASE, '3000', edits, rowsOf)
    expect(linkIds(rows)).toEqual(['h1', queuedLinkId('s', 0), 'h2'])
    expect(rows[1].separator).toBe(true)
  })

  it('leaves out an edit the writer would refuse, so nothing stays that was refused', () => {
    const edits = [
      edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['h1', 'gone'] }),
      edit('m', { kind: 'move', playlistId: '3000', linkIds: ['h1', 'gone'], beforeLinkId: null }),
      edit('o', { kind: 'reorder', playlistId: '3000', linkIds: ['h1', 'h1'] }),
      edit('s', { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'gone' }),
    ]
    expect(overlaidEntries(BASE, '3000', edits, rowsOf)).toEqual(BASE)
  })

  it('fills a playlist created in the queue with its tracks, and nothing from the library', () => {
    const create = edit('c1', {
      kind: 'create',
      parentId: 'root',
      name: 'N',
      folder: false,
      tracks: tracks('A', 'B'),
    })
    const rows = overlaidEntries(BASE, queuedPlaylistId('c1'), [create], rowsOf)
    expect(contents(rows)).toEqual(['A', 'B'])
    expect(linkIds(rows)).toEqual([queuedLinkId('c1', 0), queuedLinkId('c1', 1)])
  })

  it('takes an add to a playlist created in the queue', () => {
    const create = edit('c1', { kind: 'create', parentId: 'root', name: 'N', folder: false })
    const add = edit('a1', { kind: 'add', playlistId: queuedPlaylistId('c1'), tracks: tracks('C') })
    expect(contents(overlaidEntries([], queuedPlaylistId('c1'), [create, add], rowsOf))).toEqual([
      'C',
    ])
  })
})

const node = (id: string, name: string, count = 0, children?: SourceNode[]): SourceNode =>
  children
    ? { id, name, kind: 'folder', count: children.length, children }
    : { id, name, kind: 'playlist', count }

const TREE: SourceNode[] = [node('F', 'Folder', 0, [node('1', 'One', 2)]), node('2', 'Two', 1)]

describe('overlaidTree', () => {
  const none = (): SourcePlaylistEntry[] => []

  it('returns the very tree the library gave when nothing is queued', () => {
    expect(overlaidTree(TREE, [], none)).toBe(TREE)
  })

  it('counts a queued add in the playlist it goes to', () => {
    const edits = [edit('a', { kind: 'add', playlistId: '2', tracks: tracks('A', 'B') })]
    const tree = overlaidTree(TREE, edits, (id) =>
      overlaidEntries([row('l', 'Z')], id, edits, rowsOf),
    )
    expect(tree[1].count).toBe(3)
  })

  it('counts the tracks left after a queued remove', () => {
    const edits = [edit('r', { kind: 'remove', playlistId: '2', linkIds: ['l'] })]
    const tree = overlaidTree(TREE, edits, (id) =>
      overlaidEntries([row('l', 'Z')], id, edits, rowsOf),
    )
    expect(tree[1].count).toBe(0)
  })

  it('shows a queued create where it will go, under the id the queue will map', () => {
    const edits = [
      edit('c1', {
        kind: 'create',
        parentId: 'F',
        name: 'New',
        folder: false,
        tracks: tracks('A', 'B'),
      }),
    ]
    const tree = overlaidTree(TREE, edits, (id) => overlaidEntries([], id, edits, rowsOf))
    expect(tree[0].children?.map((c) => [c.id, c.name, c.count])).toEqual([
      ['1', 'One', 2],
      [queuedPlaylistId('c1'), 'New', 2],
    ])
    expect(tree[0].count).toBe(2)
  })

  it('renames, moves and deletes nodes, and a folder counts its children again', () => {
    const edits = [
      edit('n', { kind: 'rename', playlistId: '1', name: 'Uno' }),
      edit('m', { kind: 'moveNode', playlistId: '1', parentId: 'root', beforeId: null }),
      edit('d', { kind: 'delete', playlistId: '2' }),
    ]
    const tree = overlaidTree(TREE, edits, none)
    expect(tree.map((n) => [n.id, n.name, n.count])).toEqual([
      ['F', 'Folder', 0],
      ['1', 'Uno', 2],
    ])
  })

  it('applies edits in the writer order: a rename queued before an add still lands on the playlist the add fills, and a delete queued first still wins', () => {
    const rename = edit('n', { kind: 'rename', playlistId: '2', name: 'Renamed' })
    const add = edit('a', { kind: 'add', playlistId: '2', tracks: tracks('A') })
    const del = edit('d', { kind: 'delete', playlistId: '1' })
    const edits = queuedEdits([del, rename, add])
    const tree = overlaidTree(TREE, edits, (id) =>
      overlaidEntries([row('l', 'Z')], id, edits, rowsOf),
    )
    expect(tree[1]).toMatchObject({ id: '2', name: 'Renamed', count: 2 })
    expect(tree[0].children).toEqual([])
  })

  it('leaves out an edit that cannot apply: a blank name, a parent that is not there', () => {
    const edits = [
      edit('n', { kind: 'rename', playlistId: '1', name: '  ' }),
      edit('c', { kind: 'create', parentId: 'missing', name: 'x', folder: false }),
      edit('c2', { kind: 'create', parentId: 'root', name: ' ', folder: false }),
    ]
    expect(overlaidTree(TREE, edits, none)).toEqual(TREE)
  })
})

describe('overlaidMembership', () => {
  const before = [row('a', 'X', '/m/x.wav')]
  const after = [row('a', 'X', '/m/x.wav'), row('b', 'A', '/m/a.wav')]

  it('returns the very answer the library gave when nothing is queued', () => {
    const base = { '/m/a.wav': ['1'] }
    expect(overlaidMembership(base, ['/m/a.wav'], new Map(), new Set())).toBe(base)
  })

  it('lists a playlist a queued add puts the file in, so the editor agrees with the list', () => {
    const lists = new Map([['9', { before, after }]])
    expect(overlaidMembership({ '/m/a.wav': ['1'] }, ['/m/a.wav'], lists, new Set())).toEqual({
      '/m/a.wav': ['1', '9'],
    })
  })

  it('drops a playlist a queued remove takes the file out of, and one that is deleted', () => {
    const lists = new Map([['9', { before: after, after: before }]])
    expect(
      overlaidMembership({ '/m/a.wav': ['9', '1', '2'] }, ['/m/a.wav'], lists, new Set(['2'])),
    ).toEqual({ '/m/a.wav': ['1'] })
  })

  it('finds a file by its collection entry, so a symlinked folder or a converted file is the same track as the list shows', () => {
    const lists = new Map([['9', { before: [], after: [row('b', 'A', '/Volumes/real/a.wav')] }]])
    const idOf = new Map([['/Users/dj/Music/a.wav', 'A']])
    expect(overlaidMembership({}, ['/Users/dj/Music/a.wav'], lists, new Set(), idOf)).toEqual({
      '/Users/dj/Music/a.wav': ['9'],
    })
  })

  it('finds the file whatever the Unicode form of its name', () => {
    const lists = new Map([['9', { before: [], after: [row('b', 'A', '/m/café.wav')] }]])
    expect(overlaidMembership({}, ['/m/café.wav'], lists, new Set())).toEqual({
      '/m/café.wav': ['9'],
    })
  })
})
