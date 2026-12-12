import { describe, expect, it } from 'vitest'
import type {
  PlaylistTrackRef,
  RekordboxPlaylistEdit,
  RekordboxPlaylistTarget,
  SourceNode,
} from '../shared/types'
import {
  membershipAfter,
  playlistsNamed,
  type ReplayInput,
  type ReplayNode,
  type ReplayRow,
  type Resolved,
  replayQueue,
  waitingEntry,
} from './queueReplay'
import type { ContentFacts } from './rekordboxContentAdd'
import type { AnalysisOp, EditMade, EditOp, QueueOp, TrackOp } from './rekordboxQueueOps'

const row = (linkId: string, entry: string, separator = false): ReplayRow => ({
  linkId,
  entry,
  separator,
  live: true,
})
const separator = (linkId: string): ReplayRow => row(linkId, 'sep', true)

const playlist = (id: string, name: string, count = 0): SourceNode => ({
  id,
  name,
  kind: 'playlist',
  count,
})
const folder = (id: string, name: string, children: SourceNode[]): SourceNode => ({
  id,
  name,
  kind: 'folder',
  count: children.length,
  children,
})

const TREE: SourceNode[] = [
  folder('1000', 'Folder', [playlist('2000', 'Inside', 2)]),
  playlist('3000', 'House', 2),
  playlist('4000', 'Two', 1),
]

interface Literal {
  tree?: ReplayNode[]
  rows?: Record<string, ReplayRow[]>
  stamps?: Record<string, number>
  refs?: Record<string, Resolved[]>
  tracks?: Record<string, { entry: Resolved; fileThere: boolean; blank?: true }>
  separator?: string
  linkHomes?: Record<string, string>
  taken?: string[]
  names?: Record<string, string>
  separators?: Record<string, number>
  surcoSeparator?: string
  separatorFile?: boolean
  separatorBlank?: boolean
}

const namesIn = (nodes: readonly SourceNode[]): [string, string][] =>
  nodes.flatMap((n) => [[n.id, n.name] as [string, string], ...namesIn(n.children ?? [])])

function library(literal: Literal = {}): ReplayInput {
  return {
    tree: literal.tree ?? TREE,
    rows: new Map(Object.entries(literal.rows ?? {})),
    stamps: literal.stamps ?? null,
    refs: new Map(Object.entries(literal.refs ?? {})),
    tracks: new Map(Object.entries(literal.tracks ?? {})),
    separators: new Map(
      Object.entries(literal.separators ?? (literal.separator ? { [literal.separator]: 1 } : {})),
    ),
    surcoSeparator: literal.surcoSeparator ?? null,
    separatorFile: literal.separatorFile ?? true,
    separatorBlank: literal.separatorBlank ?? true,
    linkHomes: new Map(Object.entries(literal.linkHomes ?? {})),
    taken: new Set(literal.taken ?? []),
    names: new Map(literal.names ? Object.entries(literal.names) : namesIn(literal.tree ?? TREE)),
  }
}

const edit = (id: string, e: RekordboxPlaylistEdit, made?: EditMade): EditOp => ({
  id,
  kind: 'edit',
  edit: e,
  stamps: {},
  ...(made && { made }),
})
const tracks = (...names: string[]): PlaylistTrackRef[] =>
  names.map((n) => ({ paths: [`/m/${n}.wav`] }))
const found = (...names: string[]): Resolved[] => names.map((entry) => ({ entry }))
const add = (id: string, playlistId: string, refs: PlaylistTrackRef[], linkIds: string[]): EditOp =>
  edit(id, { kind: 'add', playlistId, tracks: refs }, { linkIds })
const create = (
  id: string,
  parentId: string,
  name: string,
  refs: PlaylistTrackRef[] | undefined,
  made: EditMade,
  isFolder = false,
): EditOp =>
  edit(
    id,
    { kind: 'create', parentId, name, folder: isFolder, ...(refs && { tracks: refs }) },
    made,
  )
const trackOp = (id: string, fields: Partial<TrackOp>): TrackOp => ({
  id,
  kind: 'track',
  path: '/m/101.wav',
  label: 'Night',
  facts: null,
  wanted: [],
  known: [],
  stamps: {},
  ...fields,
})

const NIGHT: PlaylistTrackRef = { paths: ['/m/night.wav'] }
const FACTS = { path: '/m/new.wav', durationSec: 300 } as ContentFacts
const HOUSE: RekordboxPlaylistTarget = { id: '3000', name: 'House' }

const linkIds = (rows: readonly ReplayRow[] | undefined): string[] =>
  (rows ?? []).map((r) => r.linkId)
const entries = (rows: readonly ReplayRow[] | undefined): string[] =>
  (rows ?? []).map((r) => r.entry)

const BASE = [row('h1', 'X'), row('h2', 'Y')]

const analysisOp: AnalysisOp = {
  id: 'an',
  kind: 'analysis',
  contentId: '101',
  path: '/m/night.wav',
  label: 'Night',
  size: 1000,
  mtimeMs: 1,
  bpm: 128,
  key: null,
  dir: '/own/abc',
}

// Surco's own analysis writes a track's row in the collection and no playlist: the view shows
// the library and the playlist edits around it as if it were not queued.
describe('replayQueue, an analysis of Surco', () => {
  it('leaves the tree, the rows and the playlists of every track as they were', () => {
    const input = library({ rows: { '3000': BASE } })
    const result = replayQueue(input, [analysisOp])
    expect(result.tree).toBe(input.tree)
    expect(result.rows).toEqual(input.rows)
    expect(result.gone.size).toBe(0)
    expect(result.outcomes.has('an')).toBe(false)
  })

  it('changes nothing the playlist edits before and after it show', () => {
    const input = library({ rows: { '3000': BASE }, refs: { a1: found('A') } })
    const around = [
      add('a1', '3000', tracks('A'), ['u0']),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] }),
    ]
    const without = replayQueue(input, around)
    const among = replayQueue(input, [around[0], analysisOp, around[1]])
    expect(among.tree).toEqual(without.tree)
    expect(among.rows).toEqual(without.rows)
    expect(membershipAfter('A', [], among)).toEqual(membershipAfter('A', [], without))
  })
})

describe('replayQueue, the rows of a playlist', () => {
  it('applies the operations in the order of the queue, the order the writer applies them', () => {
    const ops: QueueOp[] = [
      edit('d', { kind: 'delete', playlistId: '3000' }),
      add('a', '3000', tracks('A'), ['u0']),
      trackOp('t', { wanted: [HOUSE], known: [], made: { playlistIds: [null], linkIds: ['u1'] } }),
    ]
    const result = replayQueue(
      library({
        rows: { '3000': BASE },
        refs: { a: found('A') },
        tracks: { t: { entry: { entry: '101' }, fileThere: true } },
      }),
      ops,
    )
    expect(result.rows.has('3000')).toBe(false)
    expect(result.outcomes.get('d')).toMatchObject({ applied: true })
    expect(result.outcomes.get('a')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.outcomes.get('t')).toMatchObject({
      applied: true,
      notices: [{ code: 'playlist-gone', track: 'Night', playlist: 'House' }],
    })
  })

  it('returns the very list the library gave when nothing is queued for it', () => {
    const input = library({ rows: { '3000': BASE }, refs: { a: found('A') } })
    expect(replayQueue(input, []).rows.get('3000')).toBe(BASE)
    expect(replayQueue(input, [add('a', '4000', tracks('A'), ['u0'])]).rows.get('3000')).toBe(BASE)
  })

  it('shows a queued add at the end, with a row id the queue will map to the real one', () => {
    const result = replayQueue(library({ rows: { '3000': BASE }, refs: { a1: found('A', 'B') } }), [
      add('a1', '3000', tracks('A', 'B'), ['u0', 'u1']),
    ])
    expect(entries(result.rows.get('3000'))).toEqual(['X', 'Y', 'A', 'B'])
    expect(linkIds(result.rows.get('3000')).slice(2)).toEqual(['u0', 'u1'])
  })

  it('gives the same ids on every read, so a row stays selected across re-reads', () => {
    const input = library({ rows: { '3000': BASE }, refs: { a1: found('A') } })
    const ops = [add('a1', '3000', tracks('A'), ['u0'])]
    expect(linkIds(replayQueue(input, ops).rows.get('3000'))).toEqual(
      linkIds(replayQueue(input, ops).rows.get('3000')),
    )
  })

  it('names a row by its place in the edit, as the writer does, when an earlier track is not in the collection', () => {
    const result = replayQueue(
      library({ rows: { '3000': BASE }, refs: { a1: [null, { entry: 'A' }] } }),
      [add('a1', '3000', tracks('nope', 'A'), ['u0', 'u1'])],
    )
    expect(linkIds(result.rows.get('3000')).at(-1)).toBe('u1')
  })

  it('adds a track the playlist holds only once, and one named twice only once', () => {
    const ops = [add('a1', '3000', tracks('A', 'A'), ['u0', 'u1'])]
    const held = replayQueue(
      library({ rows: { '3000': [row('h1', 'A')] }, refs: { a1: found('A', 'A') } }),
      ops,
    )
    expect(entries(held.rows.get('3000'))).toEqual(['A'])
    const fresh = replayQueue(
      library({ rows: { '3000': BASE }, refs: { a1: found('A', 'A') } }),
      ops,
    )
    expect(entries(fresh.rows.get('3000'))).toEqual(['X', 'Y', 'A'])
  })

  it('keeps a separator out of the edges of an add, as the writer does', () => {
    const result = replayQueue(
      library({
        rows: { '3000': BASE },
        refs: { a1: [null, { entry: 'A' }, null] },
        separator: 'sep',
      }),
      [
        add(
          'a1',
          '3000',
          [{ separator: true, paths: [] }, ...tracks('A'), { separator: true, paths: [] }],
          ['u0', 'u1', 'u2'],
        ),
      ],
    )
    expect(entries(result.rows.get('3000'))).toEqual(['X', 'Y', 'A'])
  })

  // Each copy of a repeated track is a row of its own, and the writer takes out only the rows
  // named: the other copy stays.
  it('removes only the row named, and the other copy of its track stays', () => {
    const result = replayQueue(
      library({ rows: { '3000': [row('h1', 'X'), row('h2', 'Y'), row('h3', 'X')] } }),
      [edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] })],
    )
    expect(linkIds(result.rows.get('3000'))).toEqual(['h2', 'h3'])
  })

  it('moves and reorders the way the playlist will be written', () => {
    const input = library({ rows: { '3000': [row('h1', 'X'), row('h2', 'Y'), row('h3', 'Z')] } })
    const moved = replayQueue(input, [
      edit('m', { kind: 'move', playlistId: '3000', linkIds: ['h3'], beforeLinkId: 'h1' }),
    ])
    expect(linkIds(moved.rows.get('3000'))).toEqual(['h3', 'h1', 'h2'])
    const reordered = replayQueue(input, [
      edit('o', { kind: 'reorder', playlistId: '3000', linkIds: ['h2'] }),
    ])
    expect(linkIds(reordered.rows.get('3000'))).toEqual(['h2', 'h1', 'h3'])
  })

  it('moves, removes and reorders with a row only the queue had', () => {
    const input = library({ rows: { '3000': BASE }, refs: { a1: found('A', 'B') } })
    const queued = add('a1', '3000', tracks('A', 'B'), ['u0', 'u1'])
    const moved = replayQueue(input, [
      queued,
      edit('m', { kind: 'move', playlistId: '3000', linkIds: ['u1'], beforeLinkId: 'h1' }),
    ])
    expect(entries(moved.rows.get('3000'))).toEqual(['B', 'X', 'Y', 'A'])
    const removed = replayQueue(input, [
      queued,
      edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['u1'] }),
    ])
    expect(entries(removed.rows.get('3000'))).toEqual(['X', 'Y', 'A'])
    const reordered = replayQueue(input, [
      queued,
      edit('o', { kind: 'reorder', playlistId: '3000', linkIds: ['u1', 'h2'] }),
    ])
    expect(entries(reordered.rows.get('3000'))).toEqual(['B', 'Y', 'X', 'A'])
  })

  it('shows nothing of a row that was added and removed again before the queue was written', () => {
    const result = replayQueue(library({ rows: { '3000': BASE }, refs: { a1: found('A') } }), [
      add('a1', '3000', tracks('A'), ['u0']),
      edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['u0'] }),
    ])
    expect(entries(result.rows.get('3000'))).toEqual(['X', 'Y'])
  })

  it('inserts a separator before a row, which the writer gives its own id', () => {
    const result = replayQueue(library({ rows: { '3000': BASE }, separator: 'sep' }), [
      edit(
        's',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
        { linkIds: ['s0'] },
      ),
    ])
    expect(result.rows.get('3000')).toEqual([row('h1', 'X'), separator('s0'), row('h2', 'Y')])
  })

  it('leaves out an edit the writer would refuse, so nothing stays that was refused', () => {
    const result = replayQueue(library({ rows: { '3000': BASE }, separator: 'sep' }), [
      edit('r', { kind: 'remove', playlistId: '3000', linkIds: ['h1', 'gone'] }),
      edit('m', { kind: 'move', playlistId: '3000', linkIds: ['h1', 'gone'], beforeLinkId: null }),
      edit('o', { kind: 'reorder', playlistId: '3000', linkIds: ['h1', 'h1'] }),
      edit(
        's',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'gone' },
        { linkIds: ['s0'] },
      ),
    ])
    expect(result.rows.get('3000')).toEqual(BASE)
    for (const id of ['r', 'm', 'o', 's'])
      expect(result.outcomes.get(id)).toMatchObject({ applied: false, reason: 'stale' })
  })

  it('fills a playlist created in the queue with its tracks, and nothing from the library', () => {
    const result = replayQueue(library({ rows: { '3000': BASE }, refs: { c1: found('A', 'B') } }), [
      create('c1', 'root', 'N', tracks('A', 'B'), { playlistId: '777', linkIds: ['u0', 'u1'] }),
    ])
    expect(result.rows.get('777')).toEqual([row('u0', 'A'), row('u1', 'B')])
  })

  it('takes an add to a playlist created in the queue', () => {
    const result = replayQueue(library({ refs: { a1: found('C') } }), [
      create('c1', 'root', 'N', undefined, { playlistId: '777', linkIds: [] }),
      add('a1', '777', tracks('C'), ['u0']),
    ])
    expect(entries(result.rows.get('777'))).toEqual(['C'])
  })

  it('shows a track in the playlist its queued operation files it into, under the recorded row id', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [row('h1', '102')] },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
      }),
      [
        trackOp('t1', {
          wanted: [{ id: '3000', name: 'House' }],
          known: [],
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
      ],
    )
    expect(result.rows.get('3000')).toEqual([row('h1', '102'), row('u0', '101')])
    expect(membershipAfter('101', [], result)).toEqual(['3000'])
  })

  it('counts no track for a waiting file that will read as a separator, a second with no title', () => {
    const result = replayQueue(
      library({
        rows: { '3000': BASE },
        tracks: { t1: { entry: null, fileThere: true, blank: true } },
      }),
      [
        trackOp('t1', {
          path: '/m/ .wav',
          facts: FACTS,
          wanted: [{ id: '3000', name: 'House' }],
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
      ],
    )
    expect(result.rows.get('3000')).toEqual([...BASE, row('u0', waitingEntry('/m/ .wav'), true)])
    expect(result.tree.find((n) => n.id === '3000')?.count).toBe(2)
  })

  it('shows a file the collection does not have yet as a waiting entry', () => {
    const result = replayQueue(
      library({ rows: { '3000': [] }, tracks: { t1: { entry: null, fileThere: true } } }),
      [
        trackOp('t1', {
          path: '/m/new.wav',
          facts: FACTS,
          wanted: [{ id: '3000', name: 'House' }],
          known: [],
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
      ],
    )
    expect(result.rows.get('3000')).toEqual([row('u0', waitingEntry('/m/new.wav'))])
  })

  it('does not show an untick as undone when the add was queued before it', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [] },
        refs: { a1: [{ entry: '101' }] },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
      }),
      [add('a1', '3000', [NIGHT], ['u0']), trackOp('t1', { wanted: [], known: ['3000'] })],
    )
    expect(result.rows.get('3000')).toEqual([])
    expect(membershipAfter('101', [], result)).toEqual([])
  })

  it('drops from the view what rekordbox changed since it was queued', () => {
    const result = replayQueue(
      library({ rows: { '3000': [] }, stamps: { '3000': 9 }, refs: { a1: [{ entry: '101' }] } }),
      [{ ...add('a1', '3000', [NIGHT], ['u0']), stamps: { '3000': 5 } }],
    )
    expect(result.rows.get('3000')).toEqual([])
    expect(result.outcomes.get('a1')).toMatchObject({ applied: false, reason: 'stale' })
  })
})

describe('replayQueue, the tree', () => {
  it('returns the very tree the library gave when nothing is queued', () => {
    const input = library()
    expect(replayQueue(input, []).tree).toBe(input.tree)
  })

  it('counts a queued add in the playlist it goes to', () => {
    const result = replayQueue(
      library({ rows: { '4000': [row('l', 'Z')] }, refs: { a: found('A', 'B') } }),
      [add('a', '4000', tracks('A', 'B'), ['u0', 'u1'])],
    )
    expect(result.tree[2].count).toBe(3)
  })

  it('counts the tracks left after a queued remove', () => {
    const result = replayQueue(library({ rows: { '4000': [row('l', 'Z')] } }), [
      edit('r', { kind: 'remove', playlistId: '4000', linkIds: ['l'] }),
    ])
    expect(result.tree[2].count).toBe(0)
  })

  it('shows a queued create where it will go, under the id the queue will map', () => {
    const result = replayQueue(library({ refs: { c1: found('A', 'B') } }), [
      create('c1', '1000', 'New', tracks('A', 'B'), { playlistId: '777', linkIds: ['u0', 'u1'] }),
    ])
    expect(result.tree[0].children?.map((c) => [c.id, c.name, c.count])).toEqual([
      ['2000', 'Inside', 2],
      ['777', 'New', 2],
    ])
    expect(result.tree[0].count).toBe(2)
  })

  it('renames, moves and deletes nodes, and a folder counts its children again', () => {
    const result = replayQueue(library(), [
      edit('n', { kind: 'rename', playlistId: '2000', name: 'Uno' }),
      edit('m', { kind: 'moveNode', playlistId: '2000', parentId: 'root', beforeId: null }),
      edit('d', { kind: 'delete', playlistId: '4000' }),
    ])
    expect(result.tree.map((n) => [n.id, n.name, n.count])).toEqual([
      ['1000', 'Folder', 0],
      ['3000', 'House', 2],
      ['2000', 'Uno', 2],
    ])
  })

  it('applies edits in the writer order: a rename queued before an add still lands on the playlist the add fills, and a delete queued first still wins', () => {
    const result = replayQueue(
      library({ rows: { '4000': [row('l', 'Z')] }, refs: { a: found('A') } }),
      [
        edit('d', { kind: 'delete', playlistId: '2000' }),
        edit('n', { kind: 'rename', playlistId: '4000', name: 'Renamed' }),
        add('a', '4000', tracks('A'), ['u0']),
      ],
    )
    expect(result.tree[2]).toMatchObject({ id: '4000', name: 'Renamed', count: 2 })
    expect(result.tree[0].children).toEqual([])
  })

  it('leaves out an edit that cannot apply: a blank name, a parent that is not there', () => {
    const result = replayQueue(library(), [
      edit('n', { kind: 'rename', playlistId: '2000', name: '  ' }),
      create('c', 'missing', 'x', undefined, { playlistId: '777' }),
      create('c2', 'root', ' ', undefined, { playlistId: '778' }),
    ])
    expect(result.tree).toEqual(TREE)
  })

  it('marks a queue-made playlist as waiting and counts its tracks', () => {
    const result = replayQueue(library({ refs: { c1: [{ entry: '101' }] } }), [
      create('c1', 'root', 'Bolo', [NIGHT], { playlistId: '777', linkIds: ['u0'] }),
    ])
    expect(result.tree.at(-1)).toEqual({
      id: '777',
      name: 'Bolo',
      kind: 'playlist',
      count: 1,
      waiting: true,
    })
  })

  it('finds by name the root playlist an earlier operation made, and makes none', () => {
    const result = replayQueue(
      library({
        tracks: {
          t1: { entry: { entry: '101' }, fileThere: true },
          t2: { entry: { entry: '102' }, fileThere: true },
        },
      }),
      [
        trackOp('t1', {
          wanted: [{ name: 'Bolo' }],
          made: { playlistIds: ['777'], linkIds: ['u0'] },
        }),
        trackOp('t2', {
          path: '/m/102.wav',
          wanted: [{ name: 'Bolo' }],
          made: { playlistIds: ['778'], linkIds: ['u1'] },
        }),
      ],
    )
    expect(result.tree.filter((n) => n.name === 'Bolo')).toEqual([
      { id: '777', name: 'Bolo', kind: 'playlist', count: 2, waiting: true },
    ])
    expect(result.rows.get('777')).toEqual([row('u0', '101'), row('u1', '102')])
    expect(result.rows.has('778')).toBe(false)
  })

  it('takes the playlists of a deleted folder out of every membership', () => {
    const result = replayQueue(library(), [edit('d', { kind: 'delete', playlistId: '1000' })])
    expect(result.gone).toEqual(new Set(['1000', '2000']))
    expect(membershipAfter('101', ['2000'], result)).toEqual([])
  })

  it('returns the tree it was given when nothing in the queue touches playlists', () => {
    const input = library()
    const cues: QueueOp = {
      id: 'q',
      kind: 'cues',
      contentId: '101',
      fingerprint: 'f',
      wanted: [],
      label: 'Night',
    } as unknown as QueueOp
    expect(replayQueue(input, [cues]).tree).toBe(input.tree)
  })
})

describe('playlistsNamed', () => {
  it('names every playlist an operation names or makes, and the root playlists a track asks for by name', () => {
    const tree = [...TREE, playlist('5000', 'Bolo'), folder('6000', 'Bolo', [])]
    const ops: QueueOp[] = [
      add('a', '3000', tracks('A'), ['u0']),
      create('c', '1000', 'N', undefined, { playlistId: '777' }),
      trackOp('t', {
        wanted: [{ name: 'Bolo' }, { id: '4000', name: 'Two' }],
        known: ['2000'],
        made: { playlistIds: ['778', null], linkIds: ['u1', 'u2'] },
      }),
    ]
    expect(playlistsNamed(ops, tree).sort()).toEqual(
      ['1000', '2000', '3000', '4000', '5000', '777', '778'].sort(),
    )
  })

  it('names every playlist inside a folder an operation deletes, whose separators stop counting', () => {
    const tree = [folder('1000', 'Folder', [folder('1100', 'Sub', [playlist('2000', 'In')])])]
    expect(
      playlistsNamed([edit('d', { kind: 'delete', playlistId: '1000' })], tree).sort(),
    ).toEqual(['1000', '1100', '2000'].sort())
  })
})

describe('replayQueue, the writer refusals and skips', () => {
  it('refuses an add that brings nothing new, as the writer refuses it before asking to close rekordbox', () => {
    const result = replayQueue(
      library({ rows: { '3000': [row('h1', 'A')] }, refs: { a1: found('A'), a2: [null] } }),
      [add('a1', '3000', tracks('A'), ['u0']), add('a2', '3000', tracks('nope'), ['u1'])],
    )
    expect(result.outcomes.get('a1')).toMatchObject({ applied: false, reason: 'nothing-to-add' })
    expect(result.outcomes.get('a2')).toMatchObject({ applied: false, reason: 'nothing-to-add' })
    expect(result.rows.get('3000')).toEqual([row('h1', 'A')])
  })

  it('names the playlist rekordbox changed in the notice of a stale edit', () => {
    const result = replayQueue(library({ stamps: { '3000': 9 } }), [
      { ...edit('n', { kind: 'rename', playlistId: '3000', name: 'X' }), stamps: { '3000': 5 } },
    ])
    expect(result.outcomes.get('n')).toEqual({
      applied: false,
      reason: 'stale',
      notices: [{ code: 'edit-changed', playlist: 'House' }],
    })
  })

  it('names a playlist the tree does not show by the name the library gives it, in the notice of a stale edit', () => {
    const result = replayQueue(library({ stamps: {}, names: { '6000': 'Old' } }), [
      { ...add('a', '6000', tracks('A'), ['u0']), stamps: { '6000': 5 } },
    ])
    expect(result.outcomes.get('a')).toEqual({
      applied: false,
      reason: 'stale',
      notices: [{ code: 'edit-changed', playlist: 'Old' }],
    })
  })

  it('never puts in whatever holds its id what was meant for a playlist that could not be made', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [row('h1', '101')] },
        refs: { a1: found('A') },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
      }),
      [
        create('c1', 'root', 'Bolo', undefined, { playlistId: '3000' }),
        add('a1', '3000', tracks('A'), ['u0']),
        trackOp('t1', {
          wanted: [
            { id: '3000', name: 'Bolo' },
            { id: '4000', name: 'Two' },
          ],
          known: [],
          made: { playlistIds: [null, null], linkIds: ['u1', 'u2'] },
        }),
        trackOp('t2', { wanted: [], known: ['3000'] }),
      ],
    )
    expect(result.outcomes.get('c1')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.outcomes.get('a1')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.outcomes.get('t1')).toEqual({
      applied: true,
      notices: [{ code: 'playlist-gone', track: 'Night', playlist: 'Bolo' }],
    })
    expect(result.rows.get('3000')).toEqual([row('h1', '101')])
    expect(result.rows.get('4000')).toEqual([row('u2', '101')])
  })

  it('keeps the playlist of a track whose unticked playlist could not be made', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [row('h1', '101')] },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
      }),
      [
        create('c1', 'root', 'Bolo', undefined, { playlistId: '3000' }),
        trackOp('t1', { wanted: [], known: ['3000'] }),
      ],
    )
    expect(result.outcomes.get('t1')).toEqual({ applied: true, notices: [] })
    expect(result.rows.get('3000')).toEqual([row('h1', '101')])
  })

  it('takes as done a create a flush already wrote, and refuses one whose id something else holds', () => {
    const tree = [...TREE, playlist('777', 'Bolo', 1)]
    const result = replayQueue(
      library({
        tree,
        rows: { '777': [row('u0', 'A')] },
        refs: { c1: found('A', 'B') },
        linkHomes: { u0: '777' },
      }),
      [
        create('c1', 'root', ' Bolo ', tracks('A', 'B'), {
          playlistId: '777',
          linkIds: ['u0', 'u1'],
        }),
        create('c2', 'root', 'Other', undefined, { playlistId: '777' }),
      ],
    )
    expect(result.outcomes.get('c1')).toMatchObject({ applied: true })
    expect(result.outcomes.get('c2')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.tree.filter((n) => n.id === '777')).toEqual([
      { id: '777', name: 'Bolo', kind: 'playlist', count: 2 },
    ])
    expect(result.rows.get('777')).toEqual([row('u0', 'A'), row('u1', 'B')])
  })

  it('refuses a make whose recorded id only the XML holds, with the rest of its operation', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [] },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
        taken: ['777', '778'],
      }),
      [
        create('c1', 'root', 'Bolo', undefined, { playlistId: '777' }),
        trackOp('t1', {
          wanted: [HOUSE, { name: 'New' }],
          made: { playlistIds: [null, '778'], linkIds: ['u0', 'u1'] },
        }),
      ],
    )
    expect(result.outcomes.get('c1')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.outcomes.get('t1')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.rows.get('3000')).toEqual([])
    expect(result.tree).toBe(TREE)
  })

  it('skips a recorded row the playlist already holds and refuses one another playlist holds', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [row('u0', 'A')], '4000': [] },
        refs: { a1: found('A', 'B'), a2: found('C') },
        linkHomes: { u0: '3000', u9: '3000' },
      }),
      [add('a1', '3000', tracks('A', 'B'), ['u0', 'u1']), add('a2', '4000', tracks('C'), ['u9'])],
    )
    expect(result.rows.get('3000')).toEqual([row('u0', 'A'), row('u1', 'B')])
    expect(result.outcomes.get('a2')).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.rows.get('4000')).toEqual([])
  })

  it('refuses a track op for two files, a lost file and a file without facts, and lets one that wants nothing pass', () => {
    const result = replayQueue(
      library({
        tracks: {
          twins: { entry: 'twins', fileThere: true },
          lost: { entry: null, fileThere: false },
          bare: { entry: null, fileThere: true },
          none: { entry: null, fileThere: false },
        },
      }),
      [
        trackOp('twins', { wanted: [HOUSE] }),
        trackOp('lost', { wanted: [HOUSE], facts: FACTS }),
        trackOp('bare', { wanted: [HOUSE] }),
        trackOp('none', { wanted: [], known: ['3000'] }),
      ],
    )
    expect(result.outcomes.get('twins')).toEqual({
      applied: false,
      notices: [{ code: 'ambiguous', track: 'Night' }],
    })
    expect(result.outcomes.get('lost')).toEqual({
      applied: false,
      notices: [{ code: 'file-missing', track: 'Night' }],
    })
    expect(result.outcomes.get('bare')).toEqual({
      applied: false,
      notices: [{ code: 'not-added', track: 'Night' }],
    })
    expect(result.outcomes.get('none')).toEqual({ applied: true, notices: [] })
  })

  it('leaves a playlist rekordbox changed since the track op was queued, with a notice', () => {
    const result = replayQueue(
      library({
        rows: { '3000': [], '4000': [row('h1', '101')] },
        stamps: { '3000': 9, '4000': 9 },
        tracks: { t1: { entry: { entry: '101' }, fileThere: true } },
      }),
      [
        trackOp('t1', {
          wanted: [HOUSE],
          known: ['4000'],
          stamps: { '3000': 5, '4000': 5 },
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
      ],
    )
    expect(result.outcomes.get('t1')).toEqual({
      applied: true,
      notices: [
        { code: 'playlist-changed', track: 'Night', playlist: 'House' },
        { code: 'playlist-changed', track: 'Night', playlist: 'Two' },
      ],
    })
    expect(result.rows.get('3000')).toEqual([])
    expect(result.rows.get('4000')).toEqual([row('h1', '101')])
  })

  it('files a waiting file elsewhere by an edit or a later track op, under its waiting entry', () => {
    const waiting = waitingEntry('/m/new.wav')
    const result = replayQueue(
      library({
        rows: { '3000': [], '4000': [] },
        refs: { a1: [null] },
        tracks: {
          t1: { entry: null, fileThere: true },
          t2: { entry: null, fileThere: true },
        },
      }),
      [
        trackOp('t1', {
          path: '/m/new.wav',
          facts: FACTS,
          wanted: [HOUSE],
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
        add('a1', '4000', [{ paths: ['/m/new.wav'] }], ['u1']),
        trackOp('t2', { path: '/m/new.wav', facts: FACTS, wanted: [], known: ['3000'] }),
      ],
    )
    expect(result.rows.get('3000')).toEqual([])
    expect(result.rows.get('4000')).toEqual([row('u1', waiting)])
    expect(membershipAfter(waiting, [], result)).toEqual(['4000'])
  })

  it('files a later pick without facts into the waiting entry an earlier track op inserts', () => {
    const waiting = waitingEntry('/m/new.wav')
    const result = replayQueue(
      library({
        rows: { '3000': [], '4000': [] },
        tracks: {
          t1: { entry: null, fileThere: true },
          t2: { entry: null, fileThere: true },
        },
      }),
      [
        trackOp('t1', {
          path: '/m/new.wav',
          facts: FACTS,
          wanted: [HOUSE],
          made: { playlistIds: [null], linkIds: ['u0'] },
        }),
        trackOp('t2', {
          path: '/m/new.wav',
          wanted: [{ id: '4000', name: 'Two' }],
          known: ['3000'],
          made: { playlistIds: [null], linkIds: ['u1'] },
        }),
      ],
    )
    expect(result.outcomes.get('t2')).toEqual({ applied: true, notices: [] })
    expect(result.rows.get('3000')).toEqual([])
    expect(result.rows.get('4000')).toEqual([row('u1', waiting)])
  })

  it('settles the separators of a create, from the collection, from Surco, or not at all', () => {
    const refs = [
      { separator: true as const, paths: [] },
      ...tracks('A'),
      { separator: true as const, paths: [] },
      ...tracks('B'),
    ]
    const ops = (op: Partial<EditOp>): EditOp[] => [
      {
        ...create('c1', 'root', 'N', refs, {
          playlistId: '777',
          linkIds: ['u0', 'u1', 'u2', 'u3'],
        }),
        ...op,
      },
    ]
    const input = (sep?: string) =>
      library({ refs: { c1: [null, { entry: 'A' }, null, { entry: 'B' }] }, separator: sep })
    expect(replayQueue(input('sep'), ops({})).rows.get('777')).toEqual([
      row('u1', 'A'),
      separator('u2'),
      row('u3', 'B'),
    ])
    const surco = { path: '/s/blank.mp3' } as ContentFacts
    expect(replayQueue(input(), ops({ separator: surco })).rows.get('777')).toEqual([
      row('u1', 'A'),
      row('u2', waitingEntry('/s/blank.mp3'), true),
      row('u3', 'B'),
    ])
    expect(replayQueue(input(), ops({})).rows.get('777')).toEqual([row('u1', 'A'), row('u3', 'B')])
  })

  it('refuses a separator when there is none to copy, and takes as done one a flush already wrote', () => {
    const insert = (id: string, linkId: string): EditOp =>
      edit(
        id,
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
        { linkIds: [linkId] },
      )
    const none = replayQueue(library({ rows: { '3000': BASE } }), [insert('s', 's0')])
    expect(none.outcomes.get('s')).toMatchObject({ applied: false, reason: 'no-separator' })
    const written = [row('h1', 'X'), separator('s0'), row('h2', 'Y')]
    const again = replayQueue(
      library({ rows: { '3000': written }, separator: 'sep', linkHomes: { s0: '3000' } }),
      [insert('s', 's0')],
    )
    expect(again.outcomes.get('s')).toMatchObject({ applied: true })
    expect(again.rows.get('3000')).toBe(written)
  })

  const LYRICS: ReplayNode = {
    id: '5100',
    name: 'Lyrics',
    kind: 'playlist',
    smart: true,
    unshown: 'list',
  }

  it('moves a node before a sibling the tree does not show, where the writer puts it, and never shows that sibling', () => {
    const tree: ReplayNode[] = [
      folder('1000', 'Folder', [playlist('2000', 'Inside', 2)]),
      LYRICS,
      playlist('3000', 'House', 2),
      playlist('4000', 'Two', 1),
    ]
    const result = replayQueue(library({ tree }), [
      edit('v', { kind: 'moveNode', playlistId: '4000', parentId: 'root', beforeId: '5100' }),
    ])
    expect(result.outcomes.get('v')).toMatchObject({ applied: true })
    expect(result.tree.map((n) => n.id)).toEqual(['1000', '4000', '3000'])
  })

  it('renames and deletes a smart list the tree does not show, and no node of a kind no edit takes', () => {
    const tree: ReplayNode[] = [
      folder('1000', 'Folder', [playlist('2000', 'Inside', 2), LYRICS]),
      { id: '5200', name: 'Odd', kind: 'playlist', smart: true, unshown: 'other' },
      playlist('3000', 'House', 2),
    ]
    const result = replayQueue(library({ tree }), [
      edit('n1', { kind: 'rename', playlistId: '5100', name: 'Words' }),
      edit('n2', { kind: 'rename', playlistId: '5200', name: 'X' }),
      edit('d2', { kind: 'delete', playlistId: '5200' }),
      edit('d1', { kind: 'delete', playlistId: '1000' }),
      edit('n3', { kind: 'rename', playlistId: '5100', name: 'Again' }),
    ])
    expect(['n1', 'n2', 'd2', 'd1', 'n3'].map((id) => result.outcomes.get(id)?.applied)).toEqual([
      true,
      false,
      false,
      true,
      false,
    ])
    expect(result.tree).toEqual([playlist('3000', 'House', 2)])
  })

  it('never shows a node the tree does not show, even when nothing is queued', () => {
    const tree: ReplayNode[] = [folder('1000', 'Folder', [playlist('2000', 'Inside', 2), LYRICS])]
    expect(replayQueue(library({ tree }), []).tree).toEqual([
      folder('1000', 'Folder', [playlist('2000', 'Inside', 2)]),
    ])
  })

  it("refuses a separator while the collection's only one is Surco's own and unlinked, until an edit that brings it links it", () => {
    const insert = (id: string, linkId: string, over: Partial<EditOp> = {}): EditOp => ({
      ...edit(
        id,
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
        { linkIds: [linkId] },
      ),
      ...over,
    })
    const result = replayQueue(library({ rows: { '3000': BASE }, surcoSeparator: 'surco' }), [
      insert('s1', 's0'),
      insert('s2', 's1', { separator: { path: '/s/blank.mp3' } as ContentFacts }),
      insert('s3', 's2'),
    ])
    expect(['s1', 's2', 's3'].map((id) => result.outcomes.get(id)?.reason)).toEqual([
      'no-separator',
      undefined,
      undefined,
    ])
    expect(result.rows.get('3000')).toEqual([
      row('h1', 'X'),
      row('s1', 'surco', true),
      row('s2', 'surco', true),
      row('h2', 'Y'),
    ])
  })

  it("leaves out the separators of an edit when Surco's separator file is not there to add", () => {
    const surco = { path: '/s/blank.mp3' } as ContentFacts
    const result = replayQueue(
      library({
        rows: { '3000': BASE },
        refs: { c1: [{ entry: 'A' }, null, { entry: 'B' }] },
        separatorFile: false,
      }),
      [
        {
          ...edit(
            's1',
            { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
            { linkIds: ['s0'] },
          ),
          separator: surco,
        },
        {
          ...create(
            'c1',
            'root',
            'N',
            [...tracks('A'), { separator: true, paths: [] }, ...tracks('B')],
            {
              playlistId: '777',
              linkIds: ['u0', 'u1', 'u2'],
            },
          ),
          separator: surco,
        },
      ],
    )
    expect(result.outcomes.get('s1')).toMatchObject({ applied: false, reason: 'no-separator' })
    expect(result.rows.get('777')).toEqual([row('u0', 'A'), row('u2', 'B')])
  })

  it('puts a track shared by two blocks once where the breaks of a create are left out, as the writer does', () => {
    const result = replayQueue(
      library({
        rows: { '3000': BASE },
        refs: { c1: [{ entry: 'A' }, { entry: 'B' }, null, { entry: 'B' }, { entry: 'C' }] },
        separatorFile: false,
      }),
      [
        {
          ...edit(
            'c1',
            {
              kind: 'create',
              parentId: 'root',
              name: 'N',
              folder: false,
              repeats: true,
              tracks: [...tracks('A', 'B'), { separator: true, paths: [] }, ...tracks('B', 'C')],
            },
            { playlistId: '777', linkIds: ['u0', 'u1', 'u2', 'u3', 'u4'] },
          ),
          separator: { path: '/s/blank.mp3' } as ContentFacts,
        },
      ],
    )
    expect(result.rows.get('777')).toEqual([row('u0', 'A'), row('u1', 'B'), row('u4', 'C')])
  })

  it('counts as a track a separator of Surco that the DJ gave a title, as the playlist will count it', () => {
    const result = replayQueue(
      library({ rows: { '3000': BASE }, surcoSeparator: 'titled', separatorBlank: false }),
      [
        {
          ...edit(
            's1',
            { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
            { linkIds: ['s0'] },
          ),
          separator: { path: '/s/blank.mp3' } as ContentFacts,
        },
      ],
    )
    expect(result.rows.get('3000')).toEqual([row('h1', 'X'), row('s0', 'titled'), row('h2', 'Y')])
    expect(result.tree.find((n) => n.id === '3000')?.count).toBe(3)
  })

  it("takes the separator linked most at the op's place, as the writer finds it there", () => {
    const library2000 = [row('f1', 'X'), separator('f2'), row('f3', 'Y'), separator('f5')]
    const rows = { '2000': library2000, '3000': [row('h1', 'Z'), row('h2', 'other', true)] }
    const insert = edit(
      's',
      { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
      { linkIds: ['s0'] },
    )
    for (const first of [
      edit('r', { kind: 'remove', playlistId: '2000', linkIds: ['f2', 'f5'] }),
      edit('d', { kind: 'delete', playlistId: '1000' }),
    ]) {
      const result = replayQueue(library({ rows, separators: { sep: 2, other: 1 } }), [
        first,
        insert,
      ])
      expect(result.rows.get('3000')).toEqual([
        row('s0', 'other', true),
        row('h1', 'Z'),
        row('h2', 'other', true),
      ])
    }
  })

  it('refuses to move a node into itself, a smart list, or before a node of another folder', () => {
    const tree = [
      ...TREE,
      { id: '5000', name: 'Smart', kind: 'playlist' as const, smart: true as const },
    ]
    const result = replayQueue(library({ tree }), [
      edit('in', { kind: 'moveNode', playlistId: '1000', parentId: '1000', beforeId: null }),
      edit('sm', { kind: 'moveNode', playlistId: '5000', parentId: '1000', beforeId: null }),
      edit('bf', { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '4000' }),
    ])
    for (const id of ['in', 'sm', 'bf'])
      expect(result.outcomes.get(id)).toMatchObject({ applied: false, reason: 'stale' })
    expect(result.tree).toBe(tree)
  })

  it('finds by name neither a smart list nor a folder, and makes the playlist after them', () => {
    const tree = [
      ...TREE,
      { id: '5000', name: 'Bolo', kind: 'playlist' as const, smart: true as const },
      folder('6000', 'Bolo', []),
    ]
    const result = replayQueue(
      library({ tree, tracks: { t1: { entry: { entry: '101' }, fileThere: true } } }),
      [
        trackOp('t1', {
          wanted: [{ name: 'Bolo' }],
          made: { playlistIds: ['777'], linkIds: ['u0'] },
        }),
      ],
    )
    expect(result.tree.map((n) => n.id)).toEqual(['1000', '3000', '4000', '5000', '6000', '777'])
  })
})
