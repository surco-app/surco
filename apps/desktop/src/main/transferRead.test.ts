import { describe, expect, it } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { DjProgram } from '../shared/djProgram'
import type { SourceNode, SourcePlaylistEntry, TrackCues } from '../shared/types'
import { readTransfer, type TransferReadDeps } from './transferRead'

const cuesOf = (contentId: string, fingerprint = `fp-${contentId}`): TrackCues => ({
  contentId,
  analysed: true,
  grid: [
    { ms: 100, beat: 1, bpm: 120 },
    { ms: 600, beat: 2, bpm: 120 },
  ],
  strong: [],
  phrases: [],
  cues: [{ ms: 1000, kind: 1, color: null }] as TrackCues['cues'],
  wave: null,
  durationMs: 60000,
  fingerprint,
  gridFingerprint: `grid-${fingerprint}`,
})

const entry = (path: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {} as SourcePlaylistEntry['meta'],
})

interface Library {
  tree: SourceNode[]
  playlists: Record<string, string[]>
  ids: Record<string, string>
  twice?: string[]
}

const empty: Library = { tree: [], playlists: {}, ids: {} }

function fakeDeps(
  libraries: Partial<Record<DjProgram, Library>>,
  missing: string[] = [],
): TransferReadDeps {
  const of = (program: DjProgram): Library => libraries[program] ?? empty
  const programs: DjProgram[] = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj']
  return {
    read: Object.fromEntries(
      programs.map((p) => [
        p,
        {
          tree: () => of(p).tree,
          playlist: (id: string) => (of(p).playlists[id] ?? []).map(entry),
        },
      ]),
    ) as TransferReadDeps['read'],
    cues: Object.fromEntries(
      programs.map((p) => [
        p,
        {
          trackCues: async (contentId: string) =>
            Object.values(of(p).ids).includes(contentId) ? cuesOf(contentId) : null,
        },
      ]),
    ) as TransferReadDeps['cues'],
    tracksIn: async (program, paths) => {
      const { ids, twice = [] } = of(program)
      return {
        found: new Map(paths.filter((p) => ids[p] && !twice.includes(p)).map((p) => [p, ids[p]])),
        ambiguous: new Set(paths.filter((p) => twice.includes(p))),
      }
    },
    pathKey: (path) => path.toLowerCase(),
    leadOf: async () => 0,
    stat: async (path) => {
      if (missing.includes(path)) throw new Error('ENOENT')
      return {}
    },
  }
}

const traktorTree: SourceNode[] = [
  {
    id: 'history',
    name: 'HISTORY',
    kind: 'folder',
    children: [{ id: 'h1', name: 'History 2026-12-16', kind: 'playlist' }],
  },
  { id: 'prep', name: 'Preparation', kind: 'playlist' },
  {
    id: 'house',
    name: 'House',
    kind: 'folder',
    children: [
      { id: 'deep', name: 'Deep', kind: 'playlist' },
      { id: 'smart', name: 'Smart', kind: 'playlist', smart: true },
      {
        id: 'old',
        name: 'Old',
        kind: 'folder',
        children: [{ id: 'classics', name: 'Classics', kind: 'playlist' }],
      },
    ],
  },
  { id: 'techno', name: 'Techno', kind: 'playlist' },
  { id: 'stems', name: 'Stems', kind: 'playlist', unsupported: true },
]

const traktor: Library = {
  tree: traktorTree,
  playlists: {
    [ALL_TRACKS_ID]: ['/m/a.mp3', '/m/b.mp3', '/m/c.mp3', '/m/d.mp3'],
    h1: ['/m/a.mp3'],
    prep: ['/m/b.mp3'],
    deep: ['/m/a.mp3', '/m/b.mp3'],
    smart: ['/m/c.mp3'],
    classics: ['/m/c.mp3'],
    techno: ['/m/d.mp3'],
    stems: ['/m/d.mp3'],
  },
  ids: {
    '/m/a.mp3': 'traktor:a',
    '/m/b.mp3': 'traktor:b',
    '/m/c.mp3': 'traktor:c',
    '/m/d.mp3': 'traktor:d',
  },
}

describe('readTransfer', () => {
  // Colección means everything the DJ built himself; a smart list is a rule of its program,
  // which the destination cannot hold as a fixed list without lying about it.
  it('the whole collection selects every playlist but the smart ones', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: [ALL_TRACKS_ID] },
      fakeDeps({ traktor }),
    )
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3', '/m/b.mp3', '/m/c.mp3', '/m/d.mp3'])
    expect(plan.playlists.map((p) => p.path)).toEqual([
      ['House', 'Deep'],
      ['House', 'Old', 'Classics'],
      ['Techno'],
    ])
  })

  // HISTORY is Traktor's log of what was played, not a playlist the DJ made.
  it('Traktor history never travels', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['history', 'prep', 'techno'] },
      fakeDeps({ traktor }),
    )
    expect(plan.playlists.map((p) => p.path)).toEqual([['Techno']])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/d.mp3'])
  })

  // The destination rebuilds the folder structure the DJ already knows his way around.
  it('a selected folder brings its playlists with their folder path', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['house'] },
      fakeDeps({ traktor }),
    )
    expect(plan.playlists).toEqual([
      { path: ['House', 'Deep'], tracks: ['/m/a.mp3', '/m/b.mp3'], replaces: false },
      { path: ['House', 'Old', 'Classics'], tracks: ['/m/c.mp3'], replaces: false },
    ])
    expect(plan.counts.tracks).toBe(3)
  })

  it('paths selected in the list bring no playlists', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/c.mp3'] },
      fakeDeps({ traktor }),
    )
    expect(plan.playlists).toEqual([])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3', '/m/c.mp3'])
  })

  // Serato's reader answers its first row for a file, so a second copy would go unseen and
  // the transfer would write to one of two tracks the DJ cannot tell apart.
  it('a Serato destination holding a file twice reports it ambiguous', async () => {
    const serato: Library = {
      tree: [],
      playlists: { [ALL_TRACKS_ID]: ['/M/A.mp3', '/m/a.mp3', '/m/b.mp3'] },
      ids: { '/m/a.mp3': 'serato:/m/a.mp3', '/m/b.mp3': 'serato:/m/b.mp3' },
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'serato', paths: ['/m/a.mp3', '/m/b.mp3'] },
      fakeDeps({ traktor, serato }),
    )
    expect(plan.warnings.ambiguous).toEqual(['/m/a.mp3'])
    expect(plan.existing.map((t) => t.path)).toEqual(['/m/b.mp3'])
  })

  // Replacing needs the destination's own fingerprints, so the writer refuses the op if
  // the DJ changed the track in the destination meanwhile.
  it('a track already in the destination carries the fingerprints of its current cues', async () => {
    const rekordbox: Library = { tree: [], playlists: {}, ids: { '/m/a.mp3': '42' } }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3'] },
      fakeDeps({ traktor, rekordbox }),
    )
    expect(plan.existing).toMatchObject([
      { path: '/m/a.mp3', contentId: '42', fingerprint: 'fp-42', gridFingerprint: 'grid-fp-42' },
    ])
  })

  it('a file the source holds twice is reported ambiguous', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3'] },
      fakeDeps({ traktor: { ...traktor, twice: ['/m/a.mp3'] } }),
    )
    expect(plan.warnings.ambiguous).toEqual(['/m/a.mp3'])
    expect(plan.warnings.missing).toEqual([])
  })

  it('a file gone from disk is reported missing', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3'] },
      fakeDeps({ traktor }, ['/m/b.mp3']),
    )
    expect(plan.warnings.missing).toEqual(['/m/b.mp3'])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3'])
  })

  it('a playlist the destination already has at the same path is replaced', async () => {
    const rekordbox: Library = {
      tree: [{ id: '9', name: 'Techno', kind: 'playlist' }],
      playlists: {},
      ids: {},
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['techno'] },
      fakeDeps({ traktor, rekordbox }),
    )
    expect(plan.playlists).toEqual([{ path: ['Techno'], tracks: ['/m/d.mp3'], replaces: true }])
  })
})
