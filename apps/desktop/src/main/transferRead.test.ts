import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { DjProgram } from '../shared/djProgram'
import { type TransferInput, transferPlanner } from '../shared/transferPlan'
import type { SourceNode, SourcePlaylistEntry, TrackCues } from '../shared/types'
import { planInTurns, readTransfer, sessionReads, type TransferReadDeps } from './transferRead'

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

// A question home never answers outlives its test in the plan's memory of hung folders: each
// test answers its own at the end, so the next one starts with home answering.
const hanging: (() => void)[] = []
const hang = () => new Promise<object>((done) => hanging.push(() => done({})))
afterEach(async () => {
  for (const answer of hanging.splice(0)) answer()
  await new Promise((r) => setTimeout(r, 0))
})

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
    addsOn: async () => () => null,
    platform: 'darwin',
    smartListIds: () => new Set(),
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
  afterEach(() => vi.restoreAllMocks())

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

  // A Surco list already reaches every synced program; carried, it would land a second time as a
  // fixed playlist no rule keeps up to date.
  it('leaves out the Surco lists of a folder that travels', async () => {
    const deps = fakeDeps({ traktor })
    deps.smartListIds = (program) => new Set(program === 'traktor' ? ['deep'] : [])
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['house'] },
      deps,
    )
    expect(plan.playlists.map((p) => p.path)).toEqual([['House', 'Old', 'Classics']])
  })

  // Which of the source's playlists stay behind also depends on what the lists have where
  // the transfer goes.
  it('asks for the Surco lists of the source as seen from the destination', async () => {
    const deps = fakeDeps({ traktor })
    const asked = vi.fn(() => new Set<string>())
    deps.smartListIds = asked
    await readTransfer({ from: 'traktor', to: 'rekordbox', playlistIds: ['house'] }, deps)
    expect(asked).toHaveBeenCalledWith('traktor', 'rekordbox')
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

  // How Serato keeps a library on Windows is not measured: neither its crates nor the cues of
  // the tracks it holds may be written there, whatever window asked.
  it('refuses a transfer into Serato on Windows before reading anything', async () => {
    const deps = fakeDeps({ traktor })
    const tracksIn = vi.fn(deps.tracksIn)
    deps.tracksIn = tracksIn
    deps.platform = 'win32'
    await expect(
      readTransfer({ from: 'traktor', to: 'serato', playlistIds: ['techno'] }, deps),
    ).rejects.toThrow('not-on-windows')
    expect(tracksIn).not.toHaveBeenCalled()
    deps.platform = 'darwin'
    await expect(
      readTransfer({ from: 'traktor', to: 'serato', playlistIds: ['techno'] }, deps),
    ).resolves.toBeDefined()
  })

  // The destination's own word on each file it lacks: a file it cannot add is told in the plan,
  // while one it holds still takes its cues.
  it('asks the destination whether it can add each file it does not hold', async () => {
    const rekordbox: Library = { tree: [], playlists: {}, ids: { '/m/a.mp3': '42' } }
    const deps = fakeDeps({ traktor, rekordbox })
    const asked: string[] = []
    deps.addsOn = async (to) => (path) => {
      asked.push(`${to} ${path}`)
      return 'networkPath'
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3'] },
      deps,
    )
    expect(asked).toEqual(['rekordbox /m/b.mp3'])
    expect(plan.existing.map((t) => t.path)).toEqual(['/m/a.mp3'])
    expect(plan.warnings.networkPath).toEqual(['/m/b.mp3'])
    expect(plan.added).toEqual([])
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

  it('a track the destination holds but never analysed is planned as one it cannot write yet', async () => {
    const engine: Library = {
      tree: [],
      playlists: {},
      ids: { '/m/a.mp3': 'engine:7', '/m/b.mp3': 'engine:8' },
    }
    const deps = fakeDeps({ traktor, engine })
    const read = deps.cues.engine.trackCues
    deps.cues.engine = {
      trackCues: async (id) => {
        const cues = await read(id)
        return cues && { ...cues, analysed: id === 'engine:8' }
      },
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'engine', paths: ['/m/a.mp3', '/m/b.mp3'] },
      deps,
    )
    expect(plan.existing.map((t) => t.path)).toEqual(['/m/b.mp3'])
    expect(plan.warnings.unanalysed).toEqual(['/m/a.mp3'])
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

  // A sleeping NAS keeps a stat waiting tens of seconds, and Llevar read every track of it:
  // each disk gets a short while, and its tracks are told for not answering, not as missing.
  it('tells the tracks on a disk that does not answer in time, asking it no more', async () => {
    const nas = ['/Volumes/NAS/x.mp3', '/Volumes/NAS/y.mp3']
    const deps = fakeDeps({
      traktor: {
        ...traktor,
        ids: { ...traktor.ids, [nas[0]]: 'traktor:x', [nas[1]]: 'traktor:y' },
      },
    })
    const stat = vi.fn((path: string) =>
      path.startsWith('/Volumes/NAS/') ? new Promise<never>(() => {}) : Promise.resolve({}),
    )
    const addsOn = vi.fn(async (_to: string, _paths: string[]) => () => null)
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', ...nas] },
      { ...deps, stat, addsOn, diskBoundMs: 20 },
    )
    expect(plan.warnings.silentDisk).toEqual(nas)
    expect(plan.warnings.missing).toEqual([])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3'])
    expect(stat.mock.calls.filter(([p]) => p.startsWith('/Volumes/NAS/'))).toHaveLength(1)
    // Its tracks are told already: the check of what the destination can add asks it no more.
    expect(addsOn.mock.calls[0][1]).toEqual(['/m/a.mp3'])
  })

  // A cloud folder at home can keep its files waiting: the rest of the boot disk's tracks, on
  // the internal SSD, still go.
  it('tells only the folder that kept the boot disk waiting, not every track at home', async () => {
    const stat = vi.fn((path: string) =>
      path.startsWith('/m/cloud/') ? hang() : Promise.resolve({}),
    )
    const deps = fakeDeps({
      traktor: { ...traktor, ids: { ...traktor.ids, '/m/cloud/x.mp3': 'traktor:x' } },
    })
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/cloud/x.mp3', '/m/b.mp3'] },
      { ...deps, stat, diskBoundMs: 20 },
    )
    expect(plan.warnings.silentDisk).toEqual(['/m/cloud/x.mp3'])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/b.mp3'])
  })

  // A share mounted under home that hangs held one of libuv's four threads per track: after
  // four, every file read in Surco waited, and the healthy tracks of the internal disk were
  // told as not answering too. The folder that hung is asked no more; the others still are.
  it('asks a hung folder under home once, and still carries the healthy tracks elsewhere at home', async () => {
    const hung = [
      ...Array.from({ length: 5 }, (_, i) => `/Users/dj/NAS/m/h${i}.mp3`),
      '/Users/dj/NAS/m/deep/h5.mp3',
    ]
    const healthy = ['/Users/dj/Music/a.mp3', '/Users/dj/Music/b.mp3', '/Users/dj/c.mp3']
    const all = [...hung.slice(0, 3), healthy[0], ...hung.slice(3), ...healthy.slice(1)]
    const stat = vi.fn((path: string) => (path.includes('/NAS/') ? hang() : Promise.resolve({})))
    const deps = fakeDeps({
      traktor: { ...traktor, ids: Object.fromEntries(all.map((p) => [p, `traktor:${p}`])) },
    })
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: all },
      { ...deps, stat, diskBoundMs: 20 },
    )
    expect(plan.warnings.silentDisk.sort()).toEqual([...hung].sort())
    expect(plan.added.map((t) => t.path).sort()).toEqual([...healthy].sort())
    expect(stat.mock.calls.filter(([p]) => p.includes('/NAS/'))).toHaveLength(1)
  })

  // Two folders that hang say home itself is in trouble: a third question could take the
  // threads every file read in Surco waits on, so the tracks not yet asked are told instead.
  it('stops asking home after two hung folders, and tells the tracks it did not ask', async () => {
    const paths = [
      '/Users/dj/A/a.mp3',
      '/Users/dj/Music/ok.mp3',
      '/Users/dj/B/b.mp3',
      '/Users/dj/C/c.mp3',
    ]
    const stat = vi.fn((path: string) => (/\/(A|B|C)\//.test(path) ? hang() : Promise.resolve({})))
    const deps = fakeDeps({
      traktor: { ...traktor, ids: Object.fromEntries(paths.map((p) => [p, `traktor:${p}`])) },
    })
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths },
      { ...deps, stat, diskBoundMs: 20 },
    )
    expect(plan.added.map((t) => t.path)).toEqual(['/Users/dj/Music/ok.mp3'])
    expect(plan.warnings.silentDisk).toEqual([
      '/Users/dj/A/a.mp3',
      '/Users/dj/B/b.mp3',
      '/Users/dj/C/c.mp3',
    ])
    expect(stat.mock.calls.map(([p]) => p)).not.toContain('/Users/dj/C/c.mp3')
  })

  // The preview is planned again at every tick in the tree and Llevar plans once more: a hung
  // share asked again by each plan soon held every thread a file read in Surco waits on.
  it('asks a hung folder under home once across plans, and again once it answered', async () => {
    const paths = [
      '/Users/dj/NAS/ArtistA/a.mp3',
      '/Users/dj/NAS/ArtistB/b.mp3',
      '/Users/dj/NAS/ArtistC/c.mp3',
    ]
    let shareHung = true
    const stat = vi.fn((path: string) =>
      shareHung && path.includes('/NAS/') ? hang() : Promise.resolve({}),
    )
    const deps = fakeDeps({
      traktor: { ...traktor, ids: Object.fromEntries(paths.map((p) => [p, `traktor:${p}`])) },
    })
    const plan = () =>
      readTransfer({ from: 'traktor', to: 'rekordbox', paths }, { ...deps, stat, diskBoundMs: 20 })
    for (const _ of [1, 2, 3]) expect((await plan()).warnings.silentDisk).toEqual(paths)
    expect(stat).toHaveBeenCalledTimes(2)
    shareHung = false
    for (const answer of hanging.splice(0)) answer()
    await new Promise((r) => setTimeout(r, 0))
    expect((await plan()).added.map((t) => t.path)).toEqual(paths)
  })

  // A file in home itself names no folder of its own: silencing home would tell every track.
  it('tells only a hung file that sits in home itself, not all of home', async () => {
    const paths = ['/Users/dj/x.mp3', '/Users/dj/Music/ok.mp3']
    const stat = vi.fn((path: string) => (path === paths[0] ? hang() : Promise.resolve({})))
    const deps = fakeDeps({
      traktor: { ...traktor, ids: Object.fromEntries(paths.map((p) => [p, `traktor:${p}`])) },
    })
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths },
      { ...deps, stat, diskBoundMs: 20 },
    )
    expect(plan.warnings.silentDisk).toEqual(['/Users/dj/x.mp3'])
    expect(plan.added.map((t) => t.path)).toEqual(['/Users/dj/Music/ok.mp3'])
  })

  // On Windows the system drive is home too: a OneDrive file that hangs is one folder, not C:.
  it('tells only the folder of a hung OneDrive file on Windows, not all of the system drive', async () => {
    const paths = ['C:\\Users\\dj\\OneDrive\\x.mp3', 'C:\\Users\\dj\\Music\\ok.mp3']
    const stat = vi.fn((path: string) => (path.includes('OneDrive') ? hang() : Promise.resolve({})))
    const deps = fakeDeps({
      traktor: { ...traktor, ids: Object.fromEntries(paths.map((p) => [p, `traktor:${p}`])) },
    })
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths },
      { ...deps, platform: 'win32', stat, diskBoundMs: 20 },
    )
    expect(plan.warnings.silentDisk).toEqual([paths[0]])
    expect(plan.added.map((t) => t.path)).toEqual([paths[1]])
  })

  // A new plan with a NAS still hung took one more thread each time the modal opened.
  it('does not ask again, in a new plan, a disk whose question still waits', async () => {
    const stat = vi.fn((path: string) =>
      path.startsWith('/Volumes/Hung/') ? new Promise<never>(() => {}) : Promise.resolve({}),
    )
    const deps = { ...fakeDeps({ traktor }), stat, diskBoundMs: 20 }
    for (const _ of [1, 2])
      await readTransfer(
        { from: 'traktor', to: 'rekordbox', paths: ['/Volumes/Hung/a.mp3', '/m/a.mp3'] },
        deps,
      )
    expect(stat.mock.calls.filter(([p]) => p.startsWith('/Volumes/Hung/'))).toHaveLength(1)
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

  // Serato's collection can hold 20.000 rows and each key may resolve a path on a NAS;
  // main must stay answering while they are counted.
  it('counting the destination rows yields to main every few hundred paths', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => `/m/${i}.mp3`)
    const serato: Library = { tree: [], playlists: { [ALL_TRACKS_ID]: rows }, ids: {} }
    const source: Library = {
      ...traktor,
      playlists: { [ALL_TRACKS_ID]: rows },
      ids: Object.fromEntries(rows.map((r) => [r, `traktor:${r}`])),
    }
    let sinceTurn = 0
    let longest = 0
    const deps = fakeDeps({ traktor: source, serato })
    deps.pathKey = (path) => {
      sinceTurn++
      longest = Math.max(longest, sinceTurn)
      return path
    }
    const realSetImmediate = setImmediate
    vi.spyOn(globalThis, 'setImmediate').mockImplementation(((fn: () => void) => {
      sinceTurn = 0
      return realSetImmediate(fn)
    }) as typeof setImmediate)
    await readTransfer({ from: 'traktor', to: 'serato', paths: rows }, deps)
    expect(longest).toBeGreaterThan(0)
    expect(longest).toBeLessThanOrEqual(500)
  })

  // Traktor recreates its built-ins and refuses their deletion, so a replace would stop the
  // runner halfway; a playlist of that name is created as a plain one instead.
  it('a Traktor built-in in the destination is never replaced', async () => {
    const rekordbox: Library = {
      tree: [{ id: '1', name: 'Preparation', kind: 'playlist' }],
      playlists: { '1': ['/m/a.mp3'] },
      ids: { '/m/a.mp3': '1' },
    }
    const plan = await readTransfer(
      { from: 'rekordbox', to: 'traktor', playlistIds: ['1'] },
      fakeDeps({ rekordbox, traktor }),
    )
    expect(plan.playlists).toEqual([
      { path: ['Preparation'], tracks: ['/m/a.mp3'], replaces: false },
    ])
  })

  // A smart list is the DJ's rule and a folder holds his playlists; replacing either with a
  // fixed list would destroy what he built, so the fixed list goes beside it.
  it('a smart list or a folder at the same path in the destination is never replaced', async () => {
    const rekordbox: Library = {
      tree: [
        { id: '9', name: 'Techno', kind: 'playlist', smart: true },
        {
          id: '10',
          name: 'House',
          kind: 'folder',
          children: [{ id: '11', name: 'Deep', kind: 'folder', children: [] }],
        },
      ],
      playlists: {},
      ids: {},
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['techno', 'deep'] },
      fakeDeps({ traktor, rekordbox }),
    )
    expect(plan.playlists.map((p) => p.replaces)).toEqual([false, false])
  })

  // Without the destination's fingerprint the writer could not refuse a stale op, so cues it
  // cannot read are never written over; one such track is named and the others still go.
  it('a destination track whose cues cannot be read is listed unreadable, its cues left alone', async () => {
    const rekordbox: Library = { tree: [], playlists: {}, ids: { '/m/a.mp3': '42' } }
    const deps = fakeDeps({ traktor, rekordbox })
    deps.cues.rekordbox = { trackCues: async () => null }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', playlistIds: ['deep'] },
      deps,
    )
    expect(plan.warnings.unreadable).toEqual(['/m/a.mp3'])
    expect(plan.existing).toEqual([])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/b.mp3'])
    expect(plan.playlists).toMatchObject([
      { path: ['House', 'Deep'], tracks: ['/m/a.mp3', '/m/b.mp3'] },
    ])
  })

  // A file the source library does not hold has no cues to carry, and the DJ is told it was
  // not found there rather than having it silently arrive empty.
  it('a file on disk the source does not hold is reported missing', async () => {
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/elsewhere.mp3'] },
      fakeDeps({ traktor }),
    )
    expect(plan.warnings.missing).toEqual(['/m/elsewhere.mp3'])
    expect(plan.added.map((t) => t.path)).toEqual(['/m/a.mp3'])
  })

  it('a file the source holds but whose cues it cannot read is reported unreadable', async () => {
    const deps = fakeDeps({ traktor })
    deps.cues.traktor = {
      trackCues: async (contentId) => (contentId === 'traktor:b' ? null : cuesOf(contentId)),
    }
    const plan = await readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3'] },
      deps,
    )
    expect(plan.warnings.unreadable).toEqual(['/m/b.mp3'])
    expect(plan.warnings.missing).toEqual([])
  })

  it('a path selected twice is read once', async () => {
    const deps = fakeDeps({ traktor })
    const stat = vi.fn(deps.stat)
    deps.stat = stat
    await readTransfer({ from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/a.mp3'] }, deps)
    expect(stat).toHaveBeenCalledTimes(1)
  })
})

// Fitting the grid of thousands of tracks in one go would hold main, and every window with it.
describe('planInTurns', () => {
  it('gives way between tracks and plans what the planner plans in one go', async () => {
    const input: TransferInput = {
      from: 'traktor',
      to: 'rekordbox',
      tracks: Array.from({ length: 1200 }, (_, i) => ({
        path: `/m/${i}.mp3`,
        cues: cuesOf(`traktor:${i}`),
        leadFrom: 0,
        leadTo: 0,
      })),
      playlists: [{ path: ['Peak'], tracks: ['/m/1.mp3'] }],
      inDestination: new Map(),
      ambiguous: new Set(),
      existingPlaylists: new Set(),
    }
    const turn = vi.fn(async () => {})
    const planner = transferPlanner(input)
    for (const source of input.tracks) planner.add(source)
    await expect(planInTurns(input, turn)).resolves.toEqual(planner.done())
    expect(turn.mock.calls.length).toBeGreaterThanOrEqual(5)
  })
})

// Every tick in the modal plans again: what the previous plan read of a track is not read twice.
describe('sessionReads', () => {
  const spied = () => {
    const rekordbox: Library = { tree: [], playlists: {}, ids: { '/m/a.mp3': '42' } }
    const deps = fakeDeps({ traktor, rekordbox })
    const stat = vi.fn(deps.stat)
    const leadOf = vi.fn(deps.leadOf)
    const tracksIn = vi.fn(deps.tracksIn)
    const sourceCues = vi.fn(deps.cues.traktor.trackCues)
    const destinationCues = vi.fn(deps.cues.rekordbox.trackCues)
    deps.stat = stat
    deps.leadOf = leadOf
    deps.tracksIn = tracksIn
    deps.cues.traktor = { trackCues: sourceCues }
    deps.cues.rekordbox = { trackCues: destinationCues }
    return { deps, stat, leadOf, tracksIn, sourceCues, destinationCues }
  }

  it('reads a track once across the plans of one modal', async () => {
    const { deps, stat, leadOf, sourceCues, destinationCues } = spied()
    const { reads } = sessionReads(deps)
    await readTransfer({ from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3'] }, reads)
    await readTransfer({ from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3'] }, reads)
    expect(stat).toHaveBeenCalledTimes(2)
    expect(sourceCues).toHaveBeenCalledTimes(2)
    expect(destinationCues).toHaveBeenCalledTimes(1)
    expect(leadOf).toHaveBeenCalledTimes(4)
  })

  // The writer refuses a set whose fingerprint moved: start must carry the destination as it is.
  it('reads the destination again for the start', async () => {
    const { deps } = spied()
    const session = sessionReads(deps)
    const req = { from: 'traktor' as const, to: 'rekordbox' as const, paths: ['/m/a.mp3'] }
    await readTransfer(req, session.reads)
    deps.cues.rekordbox = { trackCues: async (id) => cuesOf(id, 'moved') }
    const plan = await readTransfer(req, session.fresh('rekordbox'))
    expect(plan.existing).toMatchObject([{ fingerprint: 'moved' }])
  })
})

describe('readTransfer superseded', () => {
  // A newer tick answers first; the older read stops instead of reading the whole library.
  it('stops between tracks once a newer plan was asked', async () => {
    const deps = fakeDeps({ traktor })
    const sourceCues = vi.fn(deps.cues.traktor.trackCues)
    deps.cues.traktor = { trackCues: sourceCues }
    let newer = false
    const read = readTransfer(
      { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3', '/m/b.mp3', '/m/c.mp3'] },
      deps,
      () => newer,
    )
    newer = true
    await expect(read).rejects.toThrow('superseded')
    expect(sourceCues).not.toHaveBeenCalled()
  })
})
