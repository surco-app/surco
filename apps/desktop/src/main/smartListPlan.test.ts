import { describe, expect, it } from 'vitest'
import { SMART_PLAYS_FIELD, type SmartList } from '../shared/smartList'
import type { SourceNode, SourcePlaylistEntry, TrackMetadata } from '../shared/types'
import { type PlanInput, placementParent, planSmartList } from './smartListPlan'
import type { IndexedTags } from './tagIndex'

const house = { genre: 'House' } as TrackMetadata
const techno = { genre: 'Techno' } as TrackMetadata

const list = (over: Partial<SmartList> = {}): SmartList => ({
  id: 's1',
  name: 'House',
  match: 'all',
  rules: [{ field: 'genre', op: 'has', value: 'House' }],
  links: {},
  ...over,
})

const entry = (path: string | null, linkId = `l-${path}`, separator = false): SourcePlaylistEntry =>
  ({ path, separator, linkId, meta: {} }) as SourcePlaylistEntry

const tagsFrom =
  (table: Record<string, IndexedTags>) =>
  (path: string): IndexedTags =>
    table[path] ?? 'unknown'

function input(over: Partial<PlanInput> = {}): PlanInput {
  return {
    list: list({ links: { rekordbox: { playlistId: 'p1' } } }),
    program: 'rekordbox',
    tree: [{ id: 'p1', name: 'House', kind: 'playlist' }],
    entries: [],
    collection: [],
    tagsOf: tagsFrom({}),
    indexComplete: true,
    separators: { grouping: ',', genre: ',' },
    placeInFolder: null,
    ...over,
  }
}

describe('planSmartList', () => {
  it('judges a rule with a period by the dated plays of each track', () => {
    const years: Record<string, Record<number, number>> = {
      '/a.mp3': { 2026: 2 },
      '/b.mp3': { 2025: 7 },
    }
    const plan = planSmartList(
      input({
        list: list({
          rules: [{ field: SMART_PLAYS_FIELD, op: 'gt', value: '0', period: 'lastYear' }],
        }),
        collection: ['/a.mp3', '/b.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': techno }),
        playsOf: (path) => (path === '/a.mp3' ? 2 : 7),
        datedPlaysOf: (path) => ({ byYear: years[path] ?? {}, thisYear: 2026 }),
      }),
    )
    expect(plan).toMatchObject({ edits: [{ tracks: [{ paths: ['/b.mp3'] }] }] })
  })

  it('does not rename a playlist whose name differs only by spaces the program trimmed', () => {
    const plan = planSmartList(
      input({ list: list({ name: ' House ', links: { rekordbox: { playlistId: 'p1' } } }) }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('creates the playlist where the user made it', () => {
    const plan = planSmartList(
      input({
        list: list({ placeIn: { program: 'rekordbox', parentId: '42' } }),
        tree: [{ id: '42', name: 'Sets', kind: 'folder', children: [] }],
        collection: ['/a.mp3', '/b.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': techno }),
      }),
    )
    expect(plan).toEqual({
      kind: 'edits',
      edits: [
        {
          kind: 'create',
          parentId: '42',
          name: 'House',
          folder: false,
          tracks: [{ paths: ['/a.mp3'] }],
        },
      ],
    })
  })

  it('creates at the root when the chosen folder was deleted', () => {
    const plan = planSmartList(
      input({ list: list({ placeIn: { program: 'rekordbox', parentId: '42' } }), tree: [] }),
    )
    expect(plan).toMatchObject({ edits: [{ kind: 'create', parentId: 'root' }] })
  })

  it('creates in a same-name folder in other programs', () => {
    const base = {
      list: list({ placeIn: { program: 'rekordbox', parentId: '42' } }),
      program: 'traktor' as const,
      placeInFolder: 'bases',
    }
    const tree: SourceNode[] = [
      {
        id: 'f1',
        name: 'Sets',
        kind: 'folder',
        children: [{ id: 'f2', name: 'Bases', kind: 'folder', children: [] }],
      },
    ]
    const withFolder = planSmartList(input({ ...base, tree }))
    const without = planSmartList(input({ ...base, tree: [] }))
    expect(withFolder).toMatchObject({ edits: [{ kind: 'create', parentId: 'f2' }] })
    expect(without).toMatchObject({ edits: [{ kind: 'create', parentId: 'root' }] })
  })

  it('waits for the first full index before creating', () => {
    expect(planSmartList(input({ list: list(), indexComplete: false }))).toEqual({ kind: 'wait' })
  })

  it('waits while the link is still being created', () => {
    expect(planSmartList(input({ list: list({ links: { rekordbox: { opId: 'o' } } }) }))).toEqual({
      kind: 'wait',
    })
  })

  it('adds matching tracks the playlist lacks, in collection order', () => {
    const plan = planSmartList(
      input({
        entries: [entry('/b.mp3')],
        collection: ['/c.mp3', '/b.mp3', '/a.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': house, '/c.mp3': house }),
      }),
    )
    expect(plan).toEqual({
      kind: 'edits',
      edits: [
        { kind: 'add', playlistId: 'p1', tracks: [{ paths: ['/c.mp3'] }, { paths: ['/a.mp3'] }] },
      ],
    })
  })

  it('matches paths regardless of Unicode normalization, so a track is not added twice', () => {
    const nfd = '/Música.mp3'.normalize('NFD')
    const nfc = '/Música.mp3'.normalize('NFC')
    const plan = planSmartList(
      input({
        entries: [entry(nfd)],
        collection: [nfc],
        tagsOf: tagsFrom({ [nfc]: house, [nfd]: house }),
      }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('removes tracks that stopped matching', () => {
    const plan = planSmartList(
      input({
        entries: [entry('/a.mp3', 'l1'), entry('/b.mp3', 'l2')],
        collection: ['/a.mp3', '/b.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': techno }),
      }),
    )
    expect(plan).toEqual({
      kind: 'edits',
      edits: [{ kind: 'remove', playlistId: 'p1', linkIds: ['l2'] }],
    })
  })

  it('keeps unknown tracks, since their tags could not be read', () => {
    const plan = planSmartList(
      input({
        entries: [entry('/a.mp3')],
        collection: ['/a.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': 'unknown' }),
      }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('keeps a non-matching entry without a linkId, since there is no row to name', () => {
    const plan = planSmartList(
      input({
        entries: [{ path: '/a.mp3', separator: false, meta: {} } as SourcePlaylistEntry],
        collection: ['/a.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': techno }),
      }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('keeps tracks no longer in the collection', () => {
    const plan = planSmartList(
      input({ entries: [entry('/gone.mp3')], tagsOf: tagsFrom({ '/gone.mp3': techno }) }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('never adds tracks outside the collection of the program', () => {
    const plan = planSmartList(input({ tagsOf: tagsFrom({ '/x.mp3': house }) }))
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('restores the Surco name after a rename in the program', () => {
    const plan = planSmartList(input({ tree: [{ id: 'p1', name: 'Renamed', kind: 'playlist' }] }))
    expect(plan).toEqual({
      kind: 'edits',
      edits: [{ kind: 'rename', playlistId: 'p1', name: 'House' }],
    })
  })

  it('orders edits rename, remove, add', () => {
    const plan = planSmartList(
      input({
        tree: [{ id: 'p1', name: 'Renamed', kind: 'playlist' }],
        entries: [entry('/b.mp3', 'l2')],
        collection: ['/a.mp3', '/b.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': techno }),
      }),
    )
    expect(plan).toMatchObject({
      edits: [{ kind: 'rename' }, { kind: 'remove' }, { kind: 'add' }],
    })
  })

  it('drops a playlist deleted in the program', () => {
    expect(planSmartList(input({ tree: [{ id: 'p9', name: 'Mine', kind: 'playlist' }] }))).toEqual({
      kind: 'drop',
    })
  })

  it('waits when the program shows no playlist at all, as an unplugged library reads', () => {
    expect(planSmartList(input({ tree: [] }))).toEqual({ kind: 'wait' })
    expect(
      planSmartList(input({ tree: [{ id: 'f', name: 'Sets', kind: 'folder', children: [] }] })),
    ).toEqual({ kind: 'wait' })
  })

  it('leaves a dropped program alone', () => {
    const plan = planSmartList(input({ list: list({ links: { rekordbox: { dropped: true } } }) }))
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('ignores separators and entries without a path', () => {
    const plan = planSmartList(
      input({
        entries: [entry(null, 'sep', true), entry(null, 'nopath')],
        collection: [],
      }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('returns no edits when already in sync', () => {
    const plan = planSmartList(
      input({
        entries: [entry('/a.mp3')],
        collection: ['/a.mp3', '/b.mp3'],
        tagsOf: tagsFrom({ '/a.mp3': house, '/b.mp3': techno }),
      }),
    )
    expect(plan).toEqual({ kind: 'edits', edits: [] })
  })

  it('waits when the playlist contents could not be read, so tracks are not added twice', () => {
    const plan = planSmartList(
      input({ entries: null, collection: ['/a.mp3'], tagsOf: tagsFrom({ '/a.mp3': house }) }),
    )
    expect(plan).toEqual({ kind: 'wait' })
  })
})

describe('placementParent', () => {
  it('is root without a folder name', () => {
    expect(placementParent([], null)).toBe('root')
  })

  it('picks the first folder found in depth-first tree order when two share the name', () => {
    const tree: SourceNode[] = [
      {
        id: 'f1',
        name: 'Sets',
        kind: 'folder',
        children: [{ id: 'deep', name: 'Bases', kind: 'folder', children: [] }],
      },
      { id: 'top', name: 'bases', kind: 'folder', children: [] },
    ]
    expect(placementParent(tree, 'bases')).toBe('deep')
  })

  // A Serato crate holding subcrates has tracks of its own, so it reads as a playlist, yet it is
  // where the DJ keeps the crates below it.
  it('takes a Serato parent crate as the folder of that name', () => {
    const tree: SourceNode[] = [
      { id: 'Bases', name: 'Bases', kind: 'playlist' },
      {
        id: 'Sets',
        name: 'Sets',
        kind: 'playlist',
        children: [{ id: 'Sets%%Peak', name: 'Peak', kind: 'playlist' }],
      },
    ]
    expect(placementParent(tree, 'sets')).toBe('Sets')
    expect(placementParent(tree, 'bases')).toBe('root')
  })
})
