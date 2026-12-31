import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DjMainProgram, DjMainTable } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import {
  SMART_ADDED_FIELD,
  SMART_DURATION_FIELD,
  SMART_FORMAT_FIELD,
  SMART_PLAYS_FIELD,
} from '../shared/smartList'
import type {
  PlaysByYear,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  SourceNode,
  TrackMetadata,
} from '../shared/types'
import { createRekordboxQueue } from './rekordboxQueue'
import type { OpOutcome, QueueOp } from './rekordboxQueueOps'
import { createSmartListStore, type SmartListStore } from './smartListStore'
import {
  createdIdInQueue,
  createSmartSync,
  followingSmartMoves,
  forgetDiscarded,
  type QueuedCreate,
  type SmartSyncDeps,
} from './smartListSync'
import { createTagIndex, type TagIndex } from './tagIndex'

const PROGRAMS: DjProgram[] = ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj']

const TAGS: Record<string, TrackMetadata> = {
  '/m/house.mp3': { genre: 'House' } as TrackMetadata,
  '/m/techno.mp3': { genre: 'Techno' } as TrackMetadata,
}

interface FakeProgram {
  program: DjMainProgram
  tree: SourceNode[]
  playlists: Map<string, string[]>
  saves: RekordboxPlaylistEdit[]
  collection: string[]
  plays: Record<string, number>
  playsByYear: Record<string, PlaysByYear>
  addedAt: Record<string, number>
  durations: Record<string, number>
  ratings: Record<string, string>
  answer?: (edit: RekordboxPlaylistEdit) => RekordboxEditResult | undefined
  gate?: Promise<void>
  collectionCalls: number
}

function fakeProgram(prefix: string): FakeProgram {
  let next = 1
  const fake: FakeProgram = {
    tree: [],
    playlists: new Map(),
    saves: [],
    collection: ['/m/house.mp3', '/m/techno.mp3'],
    plays: {},
    playsByYear: {},
    addedAt: {},
    durations: {},
    ratings: {},
    collectionCalls: 0,
    program: undefined as unknown as DjMainProgram,
  }
  const save = async (edit: RekordboxPlaylistEdit): Promise<RekordboxEditResult> => {
    fake.saves.push(edit)
    await fake.gate
    const custom = fake.answer?.(edit)
    if (custom) return custom
    switch (edit.kind) {
      case 'create': {
        const id = `${prefix}${next++}`
        fake.tree.push({ id, name: edit.name, kind: 'playlist' })
        fake.playlists.set(
          id,
          (edit.tracks ?? []).map((t) => t.paths[0] as string),
        )
        return { applied: true, createdId: id }
      }
      case 'add':
        fake.playlists.get(edit.playlistId)?.push(...edit.tracks.map((t) => t.paths[0] as string))
        return { applied: true }
      case 'delete':
        fake.tree = fake.tree.filter((n) => n.id !== edit.playlistId)
        fake.playlists.delete(edit.playlistId)
        return { applied: true }
      default:
        return { applied: true }
    }
  }
  fake.program = {
    read: {
      available: () => true,
      tree: () => fake.tree,
      recentCount: () => 0,
      trackCount: () => fake.collection.length,
      playlist: (id) =>
        (fake.playlists.get(id) ?? []).map((path, i) => ({
          path,
          separator: false,
          meta: {} as never,
          linkId: `${id}-${i}`,
        })),
      membership: () => ({}),
      collection: () => {
        fake.collectionCalls++
        return fake.collection.map((path, i) => ({
          contentId: String(i),
          path,
          title: '',
          artist: '',
          ...(path in fake.plays && { playCount: fake.plays[path] }),
          ...(path in fake.playsByYear && { playsByYear: fake.playsByYear[path] }),
          ...(path in fake.addedAt && { addedAt: fake.addedAt[path] }),
          ...(path in fake.durations && { durationSec: fake.durations[path] }),
          ...(path in fake.ratings && { rating: fake.ratings[path] }),
        }))
      },
    },
    edit: { save: vi.fn(save) },
    running: async () => false,
  }
  return fake
}

function fakeIndex(): TagIndex {
  return {
    refresh: async () => {},
    forget: () => {},
    tagsOf: (path) => TAGS[path] ?? 'unknown',
    complete: () => true,
    unseen: async () => [],
    pending: () => false,
    flush: async () => {},
  }
}

async function setup(enabled: DjProgram[] = ['rekordbox', 'traktor']) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
  const store: SmartListStore = createSmartListStore(join(dir, 'smart-lists.json'))
  const fakes = Object.fromEntries(PROGRAMS.map((p) => [p, fakeProgram(`${p}-`)])) as Record<
    DjProgram,
    FakeProgram
  >
  const table = Object.fromEntries(PROGRAMS.map((p) => [p, fakes[p].program])) as DjMainTable
  const deps: SmartSyncDeps = {
    store,
    index: fakeIndex(),
    table,
    enabled: () => enabled,
    separators: () => ({ grouping: ',', genre: ',' }),
    createdIdOf: vi.fn((): QueuedCreate => 'waiting'),
    dropQueued: vi.fn(),
    editsQueued: () => false,
    changed: vi.fn(),
    indexed: vi.fn(),
    now: () => new Date(2026, 5, 1),
  }
  const list = store.save({
    id: 'house',
    name: 'House',
    match: 'all',
    rules: [{ field: 'genre', op: 'has', value: 'House' }],
  })
  return { store, fakes, deps, list, sync: createSmartSync(deps) }
}

describe('createSmartSync', () => {
  it('writes a new list into every enabled program, and never into one whose setting is off', async () => {
    const { fakes, store, deps, sync } = await setup()
    await sync.run()
    for (const p of ['rekordbox', 'traktor'] as const) {
      expect(fakes[p].saves).toEqual([
        {
          kind: 'create',
          parentId: 'root',
          name: 'House',
          folder: false,
          tracks: [{ contentId: '0', paths: ['/m/house.mp3'] }],
        },
      ])
    }
    expect(fakes.engine.saves).toEqual([])
    expect(fakes.engine.collectionCalls).toBe(0)
    expect(store.get('house')?.links).toEqual({
      rekordbox: { playlistId: 'rekordbox-1' },
      traktor: { playlistId: 'traktor-1' },
    })
    expect(deps.changed).toHaveBeenCalledTimes(1)
  })

  // Found by path, every track is resolved through its folders: about 30 ms a file on a network
  // drive, seconds of a frozen app for a list of hundreds, in the main process.
  it('names each track by the id the collection read gave it, so no file is resolved by path', async () => {
    const { fakes, sync } = await setup(['rekordbox'])
    fakes.rekordbox.collection = ['/m/techno.mp3', '/m/house.mp3']
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([
      expect.objectContaining({
        kind: 'create',
        tracks: [{ contentId: '1', paths: ['/m/house.mp3'] }],
      }),
    ])

    fakes.rekordbox.saves = []
    fakes.rekordbox.playlists.set('rekordbox-1', [])
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([
      {
        kind: 'add',
        playlistId: 'rekordbox-1',
        tracks: [{ contentId: '1', paths: ['/m/house.mp3'] }],
      },
    ])
  })

  // Two rows of the collection for one file: every program refuses to guess which one the
  // playlist takes, so asking only resolved the file on the drive again, on every pass.
  it('leaves out a file the collection holds twice', async () => {
    const { fakes, sync } = await setup(['rekordbox'])
    fakes.rekordbox.collection = ['/m/house.mp3', '/m/techno.mp3', '/m/house.mp3'.normalize('NFD')]
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([expect.objectContaining({ kind: 'create', tracks: [] })])

    fakes.rekordbox.saves = []
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([])
  })

  it('waits for a queued create, so the program open never gets the list twice', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    rb.answer = (edit) =>
      edit.kind === 'create' ? { applied: false, queued: true, opId: 'q1' } : undefined
    await sync.run()
    expect(store.get('house')?.links.rekordbox).toEqual({ opId: 'q1' })

    rb.saves = []
    await sync.run()
    expect(deps.createdIdOf).toHaveBeenCalledWith('rekordbox', 'q1')
    expect(rb.saves).toEqual([])

    rb.tree.push({ id: '77', name: 'House', kind: 'playlist' })
    rb.playlists.set('77', [])
    vi.mocked(deps.createdIdOf).mockReturnValue({ id: '77' })
    await sync.run()
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: '77' })
    expect(rb.saves).toEqual([
      { kind: 'add', playlistId: '77', tracks: [{ contentId: '0', paths: ['/m/house.mp3'] }] },
    ])
  })

  it('recreates after a discarded queued create, so the list does not stay missing for good', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('refused')
    await sync.run()
    expect(fakes.rekordbox.saves.map((e) => e.kind)).toEqual(['create'])
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'rekordbox-1' })
  })

  it('adopts the playlist of a queued create lost across a restart, so it is not duplicated', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    store.save({ id: 'other', name: 'House', match: 'all', rules: [] })
    store.setLink('other', 'rekordbox', { playlistId: '5' })
    rb.tree.push(
      { id: '5', name: 'House', kind: 'playlist' },
      { id: '6', name: 'House', kind: 'playlist' },
      { id: 'f', name: 'Sets', kind: 'folder', children: [] },
    )
    rb.playlists.set('5', [])
    rb.playlists.set('6', ['/m/house.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    await sync.run(['house'])
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: '6' })
    expect(rb.saves.filter((e) => e.kind === 'create')).toEqual([])
  })

  it('adopts the playlist of a lost create whose name the program trimmed', async () => {
    const { fakes, store, deps, list, sync } = await setup(['engine'])
    fakes.engine.tree.push({ id: '6', name: 'House', kind: 'playlist' })
    store.save({ ...list, name: 'House ' })
    store.setLink('house', 'engine', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    await sync.run(['house'])
    expect(store.get('house')?.links.engine).toEqual({ playlistId: '6' })
  })

  it('creates a new playlist beside a hand-made one of the name whose tracks the rules do not pick', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    rb.tree.push({ id: '6', name: 'House', kind: 'playlist' })
    rb.playlists.set('6', ['/m/house.mp3', '/m/techno.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    await sync.run()
    expect(rb.playlists.get('6')).toEqual(['/m/house.mp3', '/m/techno.mp3'])
    expect(rb.saves.filter((e) => 'playlistId' in e && e.playlistId === '6')).toEqual([])
    expect(rb.saves.map((e) => e.kind)).toEqual(['create'])
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'rekordbox-1' })
  })

  it('does not take a playlist holding a track whose tags are unknown', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    rb.collection.push('/m/unread.mp3')
    rb.tree.push({ id: '6', name: 'House', kind: 'playlist' })
    rb.playlists.set('6', ['/m/house.mp3', '/m/unread.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    await sync.run()
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'rekordbox-1' })
  })

  it('does not adopt when two playlists share the name, since one may be the DJ own', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    rb.tree.push(
      { id: '6', name: 'House', kind: 'playlist' },
      { id: '7', name: 'House', kind: 'playlist' },
    )
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    expect(store.get('house')?.links.rekordbox).toEqual({ opId: 'q1' })
    expect(rb.saves).toEqual([])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('creates again when a lost queued create left no playlist', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    await sync.run()
    expect(fakes.rekordbox.saves.map((e) => e.kind)).toEqual(['create'])
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'rekordbox-1' })
  })

  it('keeps waiting when the only playlist of the name is not where the create would go', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    fakes.rekordbox.tree.push({
      id: 'f',
      name: 'Sets',
      kind: 'folder',
      children: [{ id: '7', name: 'House', kind: 'playlist' }],
    })
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([])
    expect(store.get('house')?.links.rekordbox).toEqual({ opId: 'q1' })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('does not adopt a hand-made playlist after the queue was discarded', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    let text: string | null = null
    const queue = createRekordboxQueue({
      store: {
        read: () => text,
        write: (t) => {
          text = t
        },
        setAside: () => {},
      },
      collection: () => '/c/master.db',
      applyBatch: async () => ({ ok: true, wrote: true, outcomes: [] }),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    queue.enqueue([
      {
        id: 'q1',
        kind: 'edit',
        edit: { kind: 'create', parentId: 'root', name: 'House', folder: false },
        stamps: {},
      },
    ])
    queue.discard()
    deps.createdIdOf = (_p, opId) => createdIdInQueue(queue, opId)
    rb.tree.push({ id: 'mine', name: 'House', kind: 'playlist' })
    rb.playlists.set('mine', ['/m/techno.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    await createSmartSync(deps).run()
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'rekordbox-1' })
    expect(rb.playlists.get('mine')).toEqual(['/m/techno.mp3'])
    expect(rb.saves.map((e) => e.kind)).toEqual(['create'])
  })

  it('coalesces overlapping runs, so a burst of changes does not duplicate playlists', async () => {
    const { fakes, sync } = await setup()
    const runs = [sync.run(), sync.run(), sync.run()]
    await Promise.all(runs)
    for (const p of ['rekordbox', 'traktor'] as const) {
      expect(fakes[p].collectionCalls).toBe(2)
      expect(fakes[p].saves.filter((e) => e.kind === 'create')).toHaveLength(1)
    }
  })

  // A fix Music did not answer for may land after the pass that followed it, which then saw
  // the file as it was: the pass after reads it once more, and no pass after that one.
  it('reads once more, in the pass after, a file whose write may land late', async () => {
    const { deps } = await setup()
    const refreshed: string[][] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void refreshed.push(paths) },
    })
    sync.readAgain(['/m/house.mp3'])
    await sync.run(undefined, ['/m/house.mp3'])
    expect(refreshed).toEqual([['/m/house.mp3']])
    await sync.run(undefined, [])
    expect(refreshed).toEqual([['/m/house.mp3'], ['/m/house.mp3']])
    await sync.run(undefined, [])
    expect(refreshed).toHaveLength(2)
  })

  // The rules dialog opened right after the fix read the file for its counts, before Music
  // had written: that spent the read owed, and the tags stayed as they were until a launch.
  it('still reads the file once more in the pass after when the rules dialog counted meanwhile', async () => {
    const { deps } = await setup()
    const refreshed: string[][] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void refreshed.push(paths) },
    })
    sync.readAgain(['/m/house.mp3'])
    await sync.run(undefined, ['/m/house.mp3'])
    await sync.previewCounts({
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    refreshed.length = 0
    await sync.run(undefined, [])
    expect(refreshed).toEqual([['/m/house.mp3']])
    await sync.run(undefined, [])
    expect(refreshed).toHaveLength(1)
  })

  it('reads again only the files whose tags were saved, not every track of every collection', async () => {
    const { deps } = await setup()
    const refreshed: string[][] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void refreshed.push(paths) },
    })
    await sync.run(undefined, ['/m/house.mp3'])
    expect(refreshed).toEqual([['/m/house.mp3']])
    await sync.run(undefined, 'all')
    expect(refreshed.slice(1)).toEqual([
      ['/m/house.mp3', '/m/techno.mp3'],
      ['/m/house.mp3', '/m/techno.mp3'],
    ])
  })

  // Reading every tag of every collection can take minutes on a network drive: only launch asks
  // for it, and every other pass reads only the files the index has not seen.
  it('reads only the files the index has not seen when no full sweep is asked for', async () => {
    const { deps } = await setup(['rekordbox'])
    const refreshed: string[][] = []
    const sync = createSmartSync({
      ...deps,
      index: {
        ...fakeIndex(),
        refresh: async (paths) => void refreshed.push(paths),
        complete: (paths) => paths.every((path) => path === '/m/house.mp3'),
      },
    })
    await sync.run()
    expect(refreshed).toEqual([['/m/techno.mp3']])
  })

  it('reads no collection and no tag while there is no list and nothing left to delete', async () => {
    const { fakes, store, deps } = await setup(['rekordbox', 'traktor'])
    store.remove('house')
    const refreshed: string[][] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void refreshed.push(paths) },
    })
    await sync.run(undefined, 'all')
    await sync.run(undefined, ['/m/house.mp3'])
    expect(fakes.rekordbox.collectionCalls).toBe(0)
    expect(fakes.traktor.collectionCalls).toBe(0)
    expect(refreshed).toEqual([])
  })

  // A pass with no list reads nothing, yet the index may hold those files already: the rules
  // dialog reads the collection for its counts, and the index outlives the lists it was read for.
  it('reads, for the first list, the files whose tags were written while there was none', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const onDisk = { ...TAGS }
    const stamps: Record<string, string> = { '/m/house.mp3': '1:1', '/m/techno.mp3': '1:1' }
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const index = createTagIndex(join(dir, 'tag-index.json'), {
      stamp: async (path) => stamps[path] ?? null,
      read: async (path) => onDisk[path] ?? null,
      write: async () => {},
    })
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    await sync.previewCounts(rules)
    await vi.waitFor(() => expect(deps.indexed).toHaveBeenCalled())
    onDisk['/m/techno.mp3'] = { genre: 'House' } as TrackMetadata
    stamps['/m/techno.mp3'] = '2:1'
    await sync.run(undefined, ['/m/techno.mp3'])
    const made = store.save({ name: 'House', ...rules })
    await sync.run([made.id])
    expect(fakes.rekordbox.playlists.get('rekordbox-1')).toEqual(['/m/house.mp3', '/m/techno.mp3'])
  })

  // The list was made with the drive unplugged. Its files count as seen, so no pass read them
  // again and the playlist stayed empty until Surco was opened again.
  it('reads again the files it could not read, once their drive is back', async () => {
    const { fakes, deps } = await setup(['rekordbox'])
    let mounted = false
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const index = createTagIndex(join(dir, 'tag-index.json'), {
      stamp: async () => (mounted ? '1:1' : null),
      read: async (path) => (mounted ? (TAGS[path] ?? null) : null),
      write: async () => {},
    })
    let now = new Date(2026, 5, 1, 12, 0)
    const sync = createSmartSync({ ...deps, index, now: () => now })
    await sync.run()
    mounted = true
    now = new Date(2026, 5, 1, 12, 5)
    await sync.run()
    expect(fakes.rekordbox.playlists.get('rekordbox-1')).toEqual(['/m/house.mp3'])
  })

  // With no list a pass reads nothing, and the dialog went on counting the collection of the
  // first time it was opened, even of another library.
  it('counts on the collection as it is now after a pass with no list', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const sync = createSmartSync(deps)
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 })
    fakes.rekordbox.collection = ['/m/techno.mp3']
    await sync.run()
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 0 })
  })

  // The dialog of the first list counted on the tags from before, and the list saved came out
  // with other tracks than the count had said.
  it('counts, in the rules dialog, on the tags written while there was no list', async () => {
    const { store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const onDisk = { ...TAGS }
    const stamps: Record<string, string> = { '/m/house.mp3': '1:1', '/m/techno.mp3': '1:1' }
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const index = createTagIndex(join(dir, 'tag-index.json'), {
      stamp: async (path) => stamps[path] ?? null,
      read: async (path) => onDisk[path] ?? null,
      write: async () => {},
    })
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    await sync.previewCounts(rules)
    await vi.waitFor(async () => expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 }))
    onDisk['/m/techno.mp3'] = { genre: 'House' } as TrackMetadata
    stamps['/m/techno.mp3'] = '2:1'
    await sync.run(undefined, ['/m/techno.mp3'])
    // Pending while they are read, like any track not seen yet, and never the old count.
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: null })
    await vi.waitFor(async () => expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 2 }))
  })

  // Launch checks every track against the disk, but not while there is no list to match.
  it('checks every track against the disk for the first list made after a launch without one', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const file = join(dir, 'tag-index.json')
    const before = createTagIndex(file, {
      stamp: async () => '1:1',
      read: async (path) => TAGS[path] ?? null,
    })
    await before.refresh(['/m/house.mp3', '/m/techno.mp3'])
    await before.flush()
    const index = createTagIndex(file, {
      stamp: async (path) => (path === '/m/techno.mp3' ? '2:1' : '1:1'),
      read: async () => ({ genre: 'House' }) as TrackMetadata,
      write: async () => {},
    })
    const sync = createSmartSync({ ...deps, index })
    await sync.run(undefined, 'all')
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    // The rules dialog, which every new list goes through, reads the index kept from before.
    await sync.previewCounts(rules)
    const made = store.save({ name: 'House', ...rules })
    await sync.run([made.id])
    // In the pass after the one that made the list, which no longer waits for the check.
    await vi.waitFor(() =>
      expect(fakes.rekordbox.playlists.get('rekordbox-1')).toEqual([
        '/m/house.mp3',
        '/m/techno.mp3',
      ]),
    )
  })

  // A stat of every track is minutes on a NAS: waited for, the list the DJ just saved showed
  // nowhere in the tree all that time.
  it('makes the first list before checking every track against the disk as a launch without one left owed', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const events: string[] = []
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const sync = createSmartSync({
      ...deps,
      index: {
        ...fakeIndex(),
        refresh: async (paths) => {
          events.push(`refresh ${paths.length}`)
          if (paths.length === fakes.rekordbox.collection.length) await held
        },
      },
    })
    await sync.run(undefined, 'all')
    const made = store.save({
      name: 'House',
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    await sync.run([made.id])
    expect(store.get(made.id)?.links.rekordbox).toEqual(
      expect.objectContaining({ playlistId: 'rekordbox-1' }),
    )
    await vi.waitFor(() => expect(events).toEqual([`refresh ${fakes.rekordbox.collection.length}`]))
    release()
  })

  // The program closed or its drive unplugged when the first list is saved: the check owed
  // read nothing of it, and once it answered the list filled with the tags of the session before.
  it('still owes the check of every track to a program that could not be read when it ran', async () => {
    const { fakes, store, deps } = await setup(['rekordbox'])
    store.remove('house')
    const refreshed: number[] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void refreshed.push(paths.length) },
    })
    await sync.run(undefined, 'all')
    fakes.rekordbox.program.read.available = () => false
    const made = store.save({
      name: 'House',
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    await sync.run([made.id])
    await sync.run()
    expect(refreshed).toEqual([])
    fakes.rekordbox.program.read.available = () => true
    await sync.run()
    await vi.waitFor(() => expect(refreshed).toEqual([fakes.rekordbox.collection.length]))
    await sync.run()
    await sync.run()
    expect(refreshed).toEqual([fakes.rekordbox.collection.length])
  })

  // Serato synced and its drive unplugged all session: the check it is owed joined a pass
  // already waiting and became a check of every track of every program, a stat of each file
  // of the NAS every time a pass fell during another.
  it('checks every track only in the program that is owed it when its pass joins one waiting', async () => {
    const { fakes, store, deps } = await setup(['rekordbox', 'serato'])
    store.remove('house')
    fakes.rekordbox.collection = ['/m/house.mp3', '/m/techno.mp3', '/m/trance.mp3']
    const full: number[] = []
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: async (paths) => void full.push(paths.length) },
    })
    await sync.run(undefined, 'all')
    fakes.serato.program.read.available = () => false
    const made = store.save({
      name: 'House',
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    await sync.run([made.id])
    await vi.waitFor(() => expect(full).toEqual([3]))
    for (let i = 0; i < 3; i++) {
      void sync.run()
      await Promise.all([sync.run(), sync.run()])
      await sync.run(undefined, [])
    }
    expect(full).toEqual([3])
  })

  // Serato synced and its drive unplugged all session: every pass ran a second one behind it
  // to pay a check that could not be paid.
  it('runs no pass of its own for a check owed to a program it could not read', async () => {
    const { fakes, store, deps } = await setup(['rekordbox', 'serato'])
    store.remove('house')
    const sync = createSmartSync(deps)
    await sync.run(undefined, 'all')
    let asked = 0
    fakes.serato.program.read.available = () => {
      asked += 1
      return false
    }
    const made = store.save({
      name: 'House',
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20))
    await sync.run([made.id])
    await settled()
    const before = asked
    for (let i = 0; i < 3; i++) {
      await sync.run(undefined, [])
      await settled()
    }
    expect(asked - before).toBe(3)
  })

  it('still owes the check of every track to a program whose read threw', async () => {
    const { fakes, deps } = await setup(['rekordbox'])
    const refreshed: number[] = []
    let fail = true
    const sync = createSmartSync({
      ...deps,
      index: {
        ...fakeIndex(),
        refresh: async (paths) => {
          if (fail) throw new Error('drive went away')
          refreshed.push(paths.length)
        },
      },
    })
    await sync.run(undefined, 'all')
    fail = false
    await sync.run()
    await vi.waitFor(() => expect(refreshed).toEqual([fakes.rekordbox.collection.length]))
  })

  it('makes a follow-up pass full when any call during a pass asks for a full one', async () => {
    const { deps } = await setup(['rekordbox'])
    const refreshed: string[][] = []
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const sync = createSmartSync({
      ...deps,
      index: {
        ...fakeIndex(),
        refresh: async (paths) => {
          refreshed.push(paths)
          await gate
        },
      },
    })
    const first = sync.run(undefined, ['/a.mp3'])
    const second = sync.run(undefined, ['/b.mp3'])
    const third = sync.run(undefined, 'all')
    release()
    await Promise.all([first, second, third])
    expect(refreshed).toEqual([['/a.mp3'], ['/m/house.mp3', '/m/techno.mp3']])
  })

  it('removes a list while a full pass still reads the tags, so the delete does not wait for it', async () => {
    const { fakes, list, deps } = await setup(['rekordbox'])
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const sync = createSmartSync({
      ...deps,
      index: { ...fakeIndex(), refresh: () => gate },
    })
    const running = sync.run()
    await sync.remove({ ...list, links: { rekordbox: { playlistId: 'r9' } } })
    expect(fakes.rekordbox.saves).toEqual([{ kind: 'delete', playlistId: 'r9' }])
    release()
    await running
  })

  it('widens the follow-up pass to every list when any queued call asks for all', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    store.save({ id: 'techno', name: 'Techno', match: 'all', rules: [] })
    store.save({ id: 'disco', name: 'Disco', match: 'all', rules: [] })
    await Promise.all([sync.run(['house']), sync.run(['techno']), sync.run()])
    expect(
      fakes.rekordbox.saves.map((e) => (e.kind === 'create' ? e.name : e.kind)).sort(),
    ).toEqual(['Disco', 'House', 'Techno'])
  })

  it('keeps syncing the other lists when one list fails, and still reports the link it resolved', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    store.save({ id: 'techno', name: 'Techno', match: 'all', rules: [] })
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    rb.tree.push({ id: 'r1', name: 'House', kind: 'playlist' })
    rb.playlists.set('r1', [])
    vi.mocked(deps.createdIdOf).mockReturnValue({ id: 'r1' })
    rb.answer = (edit) => {
      if (edit.kind === 'add') throw new Error('disk full')
      return undefined
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    warn.mockRestore()
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'r1' })
    expect(rb.saves.map((e) => (e.kind === 'create' ? e.name : e.kind))).toEqual(['add', 'Techno'])
    expect(deps.changed).toHaveBeenCalledTimes(1)
  })

  it('reports a resolved link even when the next save of that list throws', async () => {
    const { fakes, store, deps, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    rb.tree.push({ id: 'r1', name: 'House', kind: 'playlist' })
    rb.playlists.set('r1', [])
    vi.mocked(deps.createdIdOf).mockReturnValue({ id: 'r1' })
    rb.answer = () => {
      throw new Error('disk full')
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    warn.mockRestore()
    expect(store.get('house')?.links.rekordbox).toEqual({ playlistId: 'r1' })
    expect(deps.changed).toHaveBeenCalledTimes(1)
  })

  it('drops a list whose create gave no id, so every run does not add another copy', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    fakes.rekordbox.answer = (edit) => (edit.kind === 'create' ? { applied: true } : undefined)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    await sync.run()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    expect(store.get('house')?.links.rekordbox).toEqual({ dropped: true })
    expect(fakes.rekordbox.saves.map((e) => e.kind)).toEqual(['create'])
  })

  it('warns when the delete of an orphan playlist is refused', async () => {
    const { fakes, store, list, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    let release = () => {}
    rb.gate = new Promise((resolve) => {
      release = resolve
    })
    rb.answer = (edit) =>
      edit.kind === 'delete' ? { applied: false, reason: 'rekordbox-running' } : undefined
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const running = sync.run()
    await vi.waitFor(() => expect(rb.saves).toHaveLength(1))
    store.remove('house')
    release()
    await Promise.all([running, sync.remove(list)])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('refused delete'),
      'rekordbox-running',
    )
    warn.mockRestore()
  })

  it('keeps going when one program fails, so a broken library does not stop the others', async () => {
    const { fakes, store, sync } = await setup()
    fakes.traktor.program.read.tree = () => {
      throw new Error('nml unreadable')
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    expect(fakes.rekordbox.saves.map((e) => e.kind)).toEqual(['create'])
    expect(store.get('house')?.links.traktor).toBeUndefined()
  })

  it('leaves the list unlinked when a create is refused, so the next run tries again', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    fakes.rekordbox.answer = () => ({ applied: false, reason: 'rekordbox-running' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    warn.mockRestore()
    expect(store.get('house')?.links).toEqual({})
  })

  it('marks the list dropped when its playlist was deleted in the program, so Surco does not recreate it', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    fakes.rekordbox.tree.push({ id: 'mine', name: 'Mine', kind: 'playlist' })
    store.setLink('house', 'rekordbox', { playlistId: 'gone' })
    await sync.run()
    expect(store.get('house')?.links.rekordbox).toEqual({ dropped: true })
  })

  it('leaves a program whose library is not there, so an unplugged drive does not drop or recreate the list', async () => {
    const { fakes, store, sync } = await setup(['engine', 'virtualdj'])
    fakes.engine.program.read.available = () => false
    store.setLink('house', 'engine', { playlistId: '5' })
    await sync.run()
    expect(store.get('house')?.links.engine).toEqual({ playlistId: '5' })
    expect(fakes.engine.saves).toEqual([])
    expect(fakes.engine.collectionCalls).toBe(0)
    expect(store.get('house')?.links.virtualdj).toEqual({
      playlistId: 'virtualdj-1',
      parentId: 'root',
      parentPath: [],
    })
  })

  it('never touches a playlist of another library that has the id of the list playlist', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.setLink('house', 'engine', { playlistId: '5' })
    library = '/B'
    fakes.engine.tree.push({ id: '5', name: 'Warm up', kind: 'playlist' })
    fakes.engine.playlists.set('5', ['/m/techno.mp3'])
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.engine.saves.filter((e) => 'playlistId' in e && e.playlistId === '5')).toEqual([])
    expect(fakes.engine.playlists.get('5')).toEqual(['/m/techno.mp3'])
    expect(scoped.get('house')?.links.engine).toEqual({ playlistId: 'engine-1' })
    library = '/A'
    expect(scoped.get('house')?.links.engine).toEqual({ playlistId: '5' })
  })

  it('leaves a DJ playlist of the name in another library alone when the rules do not pick its tracks', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.setLink('house', 'engine', { playlistId: '5' })
    library = '/B'
    fakes.engine.tree.push({ id: '8', name: 'House', kind: 'playlist' })
    fakes.engine.playlists.set('8', ['/m/techno.mp3'])
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.engine.playlists.get('8')).toEqual(['/m/techno.mp3'])
    expect(fakes.engine.saves.map((e) => e.kind)).toEqual(['create'])
    expect(scoped.get('house')?.links.engine).toEqual({ playlistId: 'engine-1' })
  })

  it('takes the only playlist of the name in a library the list moved to, rather than a copy', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.setLink('house', 'engine', { playlistId: '5' })
    library = '/B'
    fakes.engine.tree.push({ id: '8', name: 'House', kind: 'playlist' })
    fakes.engine.playlists.set('8', ['/m/house.mp3'])
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.engine.saves.filter((e) => e.kind === 'create')).toEqual([])
    expect(scoped.get('house')?.links.engine).toEqual({ playlistId: '8' })
  })

  // Serato and VirtualDJ name a crate's id after its name and the crates above it.
  const renameByName = (fake: FakeProgram) => (edit: RekordboxPlaylistEdit) => {
    if (edit.kind !== 'rename' && edit.kind !== 'moveNode') return undefined
    const take = (nodes: SourceNode[]): SourceNode | undefined => {
      for (const [i, node] of nodes.entries()) {
        if (node.id === edit.playlistId) return nodes.splice(i, 1)[0]
        const inside = take(node.children ?? [])
        if (inside) return inside
      }
      return undefined
    }
    const node = take(fake.tree)
    if (!node) return { applied: false as const, reason: 'stale' as const }
    const name = edit.kind === 'rename' ? edit.name : node.name
    const parentId = edit.kind === 'moveNode' ? edit.parentId : 'root'
    const id = parentId === 'root' ? name : `${parentId}%%${name}`
    const parent = fake.tree.find((n) => n.id === parentId)
    if (parent) parent.children = [...(parent.children ?? []), { ...node, id, name }]
    else fake.tree.push({ ...node, id, name })
    fake.playlists.set(id, fake.playlists.get(edit.playlistId) ?? [])
    fake.playlists.delete(edit.playlistId)
    return { applied: true as const }
  }

  it('follows a Serato crate renamed from Surco, whose id changes with its name', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    const serato = fakes.serato
    serato.answer = renameByName(serato)
    serato.tree.push({ id: 'Old', name: 'Old', kind: 'playlist' })
    serato.playlists.set('Old', ['/m/house.mp3'])
    store.setLink('house', 'serato', { playlistId: 'Old', parentId: 'root' })
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({
      playlistId: 'House',
      parentId: 'root',
      parentPath: [],
    })
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({
      playlistId: 'House',
      parentId: 'root',
      parentPath: [],
    })
    expect(serato.saves.map((e) => e.kind)).toEqual(['rename'])
  })

  it('finds a VirtualDJ list again once a queued rename was written while it was open', async () => {
    const { fakes, store, sync } = await setup(['virtualdj'])
    fakes.virtualdj.tree.push({ id: 'House', name: 'House', kind: 'playlist' })
    store.setLink('house', 'virtualdj', { playlistId: 'Old', parentId: 'root' })
    await sync.run()
    expect(store.get('house')?.links.virtualdj).toEqual({
      playlistId: 'House',
      parentId: 'root',
      parentPath: [],
    })
  })

  it('follows a Serato crate dragged into another crate in the tree', async () => {
    const { fakes, store, deps, sync } = await setup(['serato'])
    const serato = fakes.serato
    serato.answer = renameByName(serato)
    serato.tree.push(
      { id: 'House', name: 'House', kind: 'playlist' },
      { id: 'Sets', name: 'Sets', kind: 'folder', children: [] },
    )
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root' })
    const table = followingSmartMoves(deps.table, sync.followEdit)
    await table.serato.edit?.save(
      { kind: 'moveNode', playlistId: 'House', parentId: 'Sets', beforeId: null },
      undefined,
    )
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({
      playlistId: 'Sets%%House',
      parentId: 'Sets',
      parentPath: ['Sets'],
    })
  })

  // The move is written in the program by then: a store that cannot be written must not make
  // the tree tell the DJ it failed.
  it('answers with what the program wrote when the store cannot follow a move', async () => {
    const { fakes, store, deps } = await setup(['serato'])
    const serato = fakes.serato
    serato.answer = renameByName(serato)
    serato.tree.push(
      { id: 'House', name: 'House', kind: 'playlist' },
      { id: 'Sets', name: 'Sets', kind: 'folder', children: [] },
    )
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root' })
    const sync = createSmartSync({
      ...deps,
      store: {
        ...store,
        setLink: () => {
          throw new Error('smart-lists.json unreadable')
        },
      },
    })
    const table = followingSmartMoves(deps.table, sync.followEdit)
    const result = await table.serato.edit?.save(
      { kind: 'moveNode', playlistId: 'House', parentId: 'Sets', beforeId: null },
      undefined,
    )
    expect(result).toEqual(expect.objectContaining({ applied: true }))
  })

  // The name the program refused stays refused wherever the crate goes, or every pass after the
  // move would ask for it again.
  it('keeps the name a program refused on a Serato crate moved from Surco', async () => {
    const { fakes, store, deps, sync } = await setup(['serato'])
    const serato = fakes.serato
    serato.answer = renameByName(serato)
    serato.tree.push(
      { id: 'Old', name: 'Old', kind: 'playlist' },
      { id: 'Sets', name: 'Sets', kind: 'folder', children: [] },
    )
    serato.playlists.set('Old', ['/m/house.mp3'])
    store.setLink('house', 'serato', {
      playlistId: 'Old',
      parentId: 'root',
      parentPath: [],
      refusedName: 'House',
    })
    const table = followingSmartMoves(deps.table, sync.followEdit)
    await table.serato.edit?.save(
      { kind: 'moveNode', playlistId: 'Old', parentId: 'Sets', beforeId: null },
      undefined,
    )
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({
      playlistId: 'Sets%%Old',
      parentId: 'Sets',
      parentPath: ['Sets'],
      refusedName: 'House',
    })
    expect(serato.saves.map((e) => e.kind)).toEqual(['moveNode'])
  })

  it('keeps the name a program refused on a Serato crate whose folder the DJ renamed', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    const serato = fakes.serato
    serato.tree = [
      {
        id: 'Sets',
        name: 'Sets',
        kind: 'folder',
        children: [{ id: 'Sets%%Old', name: 'Old', kind: 'playlist' }],
      },
    ]
    serato.playlists.set('Sets%%Old', ['/m/house.mp3'])
    store.setLink('house', 'serato', {
      playlistId: 'Sets%%Old',
      parentId: 'Sets',
      parentPath: ['Sets'],
      refusedName: 'House',
    })
    serato.tree = [
      {
        id: 'Gigs',
        name: 'Gigs',
        kind: 'folder',
        children: [{ id: 'Gigs%%Old', name: 'Old', kind: 'playlist' }],
      },
    ]
    serato.playlists.set('Gigs%%Old', ['/m/house.mp3'])
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({
      playlistId: 'Gigs%%Old',
      parentId: 'Gigs',
      parentPath: ['Gigs'],
      refusedName: 'House',
    })
    expect(serato.saves).toEqual([])
  })

  // A crate moved in Serato changes no other program, whose collections can take long to read.
  it('reads only the program a crate was moved in to follow the move', async () => {
    const { fakes, store, deps, sync } = await setup(['serato', 'rekordbox'])
    const serato = fakes.serato
    serato.answer = renameByName(serato)
    serato.tree.push(
      { id: 'House', name: 'House', kind: 'playlist' },
      { id: 'Sets', name: 'Sets', kind: 'folder', children: [] },
    )
    serato.playlists.set('House', ['/m/house.mp3'])
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root', parentPath: [] })
    const table = followingSmartMoves(deps.table, sync.followEdit)
    await table.serato.edit?.save(
      { kind: 'moveNode', playlistId: 'House', parentId: 'Sets', beforeId: null },
      undefined,
    )
    await vi.waitFor(() =>
      expect(store.get('house')?.links.serato).toEqual({
        playlistId: 'Sets%%House',
        parentId: 'Sets',
        parentPath: ['Sets'],
      }),
    )
    expect(fakes.rekordbox.collectionCalls).toBe(0)
    expect(fakes.rekordbox.saves).toEqual([])
  })

  // Ids of named-id programs: each name joined to the names above it.
  const renumber = (fake: FakeProgram, sep: string): void => {
    const walk = (nodes: SourceNode[], parentId: string): SourceNode[] =>
      nodes.map((node) => {
        const id = parentId === 'root' ? node.name : `${parentId}${sep}${node.name}`
        if (id !== node.id && fake.playlists.has(node.id)) {
          fake.playlists.set(id, fake.playlists.get(node.id) ?? [])
          fake.playlists.delete(node.id)
        }
        return node.children ? { ...node, id, children: walk(node.children, id) } : { ...node, id }
      })
    fake.tree = walk(fake.tree, 'root')
  }
  const editsByName = (fake: FakeProgram, sep: string) => (edit: RekordboxPlaylistEdit) => {
    if (edit.kind !== 'rename' && edit.kind !== 'moveNode') return undefined
    const take = (nodes: SourceNode[]): SourceNode | undefined => {
      for (const [i, node] of nodes.entries()) {
        if (node.id === edit.playlistId) return nodes.splice(i, 1)[0]
        const inside = take(node.children ?? [])
        if (inside) return inside
      }
      return undefined
    }
    const find = (nodes: SourceNode[], id: string): SourceNode | undefined =>
      nodes.find((n) => n.id === id) ??
      nodes.map((n) => find(n.children ?? [], id)).find((n) => n !== undefined)
    if (edit.kind === 'rename') {
      const node = find(fake.tree, edit.playlistId)
      if (!node) return { applied: false as const, reason: 'stale' as const }
      node.name = edit.name
    } else {
      const node = take(fake.tree)
      if (!node) return { applied: false as const, reason: 'stale' as const }
      const parent = find(fake.tree, edit.parentId)
      if (parent) parent.children = [...(parent.children ?? []), node]
      else fake.tree.push(node)
    }
    renumber(fake, sep)
    return { applied: true as const }
  }
  const NAMED: [DjProgram, string][] = [
    ['serato', '%%'],
    ['virtualdj', '/'],
  ]
  const setsTree = (sep: string): SourceNode[] => [
    {
      id: 'Sets',
      name: 'Sets',
      kind: 'folder',
      children: [{ id: `Sets${sep}House`, name: 'House', kind: 'playlist' }],
    },
    { id: 'Old', name: 'Old', kind: 'folder', children: [] },
  ]

  for (const [program, sep] of NAMED) {
    it(`follows a ${program} list whose folder is renamed from Surco`, async () => {
      const { fakes, store, deps, sync } = await setup([program])
      const fake = fakes[program]
      fake.answer = editsByName(fake, sep)
      fake.tree = setsTree(sep)
      fake.playlists.set(`Sets${sep}House`, ['/m/house.mp3'])
      store.setLink('house', program, {
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const table = followingSmartMoves(deps.table, sync.followEdit)
      await table[program].edit?.save(
        { kind: 'rename', playlistId: 'Sets', name: 'Gigs' },
        undefined,
      )
      await sync.run()
      expect(store.get('house')?.links[program]).toEqual({
        playlistId: `Gigs${sep}House`,
        parentId: 'Gigs',
        parentPath: ['Gigs'],
      })
    })

    it(`follows a ${program} list whose folder is moved into another`, async () => {
      const { fakes, store, deps, sync } = await setup([program])
      const fake = fakes[program]
      fake.answer = editsByName(fake, sep)
      fake.tree = setsTree(sep)
      store.setLink('house', program, {
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const table = followingSmartMoves(deps.table, sync.followEdit)
      await table[program].edit?.save(
        { kind: 'moveNode', playlistId: 'Sets', parentId: 'Old', beforeId: null },
        undefined,
      )
      await sync.run()
      expect(store.get('house')?.links[program]).toEqual({
        playlistId: `Old${sep}Sets${sep}House`,
        parentId: `Old${sep}Sets`,
        parentPath: ['Old', 'Sets'],
      })
    })

    it(`names back a ${program} list the DJ renamed inside the program`, async () => {
      const { fakes, store, sync } = await setup([program])
      const fake = fakes[program]
      fake.answer = editsByName(fake, sep)
      fake.tree = setsTree(sep)
      const sets = fake.tree[0]
      sets?.children?.push({ id: `Sets${sep}Mine`, name: 'Mine', kind: 'playlist' })
      fake.playlists.set(`Sets${sep}House`, ['/m/house.mp3'])
      fake.playlists.set(`Sets${sep}Mine`, ['/m/techno.mp3'])
      store.setLink('house', program, {
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const house = sets?.children?.[0]
      if (house) house.name = 'Warm'
      renumber(fake, sep)
      await sync.run()
      expect(fake.saves).toEqual([{ kind: 'rename', playlistId: `Sets${sep}Warm`, name: 'House' }])
      expect(store.get('house')?.links[program]).toEqual({
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      expect(fake.playlists.get(`Sets${sep}Mine`)).toEqual(['/m/techno.mp3'])
    })

    // The plays move on their own while the DJ plays, so a track played since the last sync no
    // longer fits «never played» in a playlist that is still Surco's.
    it(`names back a ${program} list renamed the night one of its tracks was played`, async () => {
      const { fakes, store, sync } = await setup([program])
      const fake = fakes[program]
      fake.answer = editsByName(fake, sep)
      fake.tree = setsTree(sep)
      store.save({
        id: 'house',
        name: 'House',
        match: 'all',
        rules: [
          { field: 'genre', op: 'has', value: 'House' },
          { field: SMART_PLAYS_FIELD, op: 'eq', value: '0' },
        ],
      })
      fake.plays = { '/m/house.mp3': 1, '/m/techno.mp3': 0 }
      const sets = fake.tree[0]
      sets?.children?.push({ id: `Sets${sep}Mine`, name: 'Mine', kind: 'playlist' })
      fake.playlists.set(`Sets${sep}House`, ['/m/house.mp3'])
      fake.playlists.set(`Sets${sep}Mine`, ['/m/techno.mp3'])
      store.setLink('house', program, {
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const house = sets?.children?.[0]
      if (house) house.name = 'Warm'
      renumber(fake, sep)
      await sync.run()
      expect(fake.saves[0]).toEqual({
        kind: 'rename',
        playlistId: `Sets${sep}Warm`,
        name: 'House',
      })
      expect(fake.playlists.get(`Sets${sep}Mine`)).toEqual(['/m/techno.mp3'])
    })

    // With the plays alone to go by, any playlist would pass for Surco's and be emptied.
    it(`never takes a ${program} playlist of the DJ's for a list on the plays alone`, async () => {
      const { fakes, store, sync } = await setup([program])
      const fake = fakes[program]
      fake.answer = editsByName(fake, sep)
      fake.tree = setsTree(sep)
      store.save({
        id: 'house',
        name: 'House',
        match: 'all',
        rules: [{ field: SMART_PLAYS_FIELD, op: 'eq', value: '0' }],
      })
      fake.plays = { '/m/house.mp3': 1, '/m/techno.mp3': 0 }
      fake.playlists.set(`Sets${sep}House`, ['/m/house.mp3'])
      store.setLink('house', program, {
        playlistId: `Sets${sep}Gone`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const house = fake.tree[0]?.children?.[0]
      if (house) house.name = 'Mine'
      renumber(fake, sep)
      await sync.run()
      expect(fake.playlists.get(`Sets${sep}Mine`)).toEqual(['/m/house.mp3'])
    })

    it(`follows a ${program} list whose folder the DJ renamed inside the program`, async () => {
      const { fakes, store, sync } = await setup([program])
      const fake = fakes[program]
      fake.tree = setsTree(sep)
      store.setLink('house', program, {
        playlistId: `Sets${sep}House`,
        parentId: 'Sets',
        parentPath: ['Sets'],
      })
      const sets = fake.tree[0]
      if (sets) sets.name = 'Gigs'
      renumber(fake, sep)
      await sync.run()
      expect(store.get('house')?.links[program]).toEqual({
        playlistId: `Gigs${sep}House`,
        parentId: 'Gigs',
        parentPath: ['Gigs'],
      })
    })
  }

  it('waits rather than take a crate of the name elsewhere whose tracks the rules do not pick', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    fakes.serato.tree.push({
      id: 'Gigs',
      name: 'Gigs',
      kind: 'folder',
      children: [{ id: 'Gigs%%House', name: 'House', kind: 'playlist' }],
    })
    fakes.serato.playlists.set('Gigs%%House', ['/m/techno.mp3'])
    const link = { playlistId: 'Sets%%House', parentId: 'Sets', parentPath: ['Sets'] }
    store.setLink('house', 'serato', link)
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual(link)
    expect(fakes.serato.saves).toEqual([])
  })

  it('waits rather than drop a crate when two crates of its name stand elsewhere', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    for (const parent of ['Gigs', 'Radio'])
      fakes.serato.tree.push({
        id: parent,
        name: parent,
        kind: 'folder',
        children: [{ id: `${parent}%%House`, name: 'House', kind: 'playlist' }],
      })
    const link = { playlistId: 'Sets%%House', parentId: 'Sets', parentPath: ['Sets'] }
    store.setLink('house', 'serato', link)
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual(link)
    expect(fakes.serato.saves).toEqual([])
  })

  it('still drops a Serato crate the DJ deleted', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    fakes.serato.tree.push({ id: 'Mine', name: 'Mine', kind: 'playlist' })
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root' })
    await sync.run()
    expect(store.get('house')?.links.serato).toEqual({ dropped: true })
  })

  it('queues the edits of a list once while its program is open, not again on every pass', async () => {
    const { fakes, store, deps } = await setup(['traktor'])
    const traktor = fakes.traktor
    traktor.tree.push({ id: 't1', name: 'House', kind: 'playlist' })
    traktor.playlists.set('t1', ['/m/techno.mp3'])
    store.setLink('house', 'traktor', { playlistId: 't1' })
    const queued = new Set<string>()
    traktor.answer = (edit) => {
      if (!('playlistId' in edit)) return undefined
      queued.add(edit.playlistId)
      return { applied: false, queued: true, opId: `q${traktor.saves.length}` }
    }
    const sync = createSmartSync({
      ...deps,
      editsQueued: (program, playlistId) => program === 'traktor' && queued.has(playlistId),
    })
    await sync.run()
    await sync.run()
    expect(traktor.saves.map((e) => e.kind)).toEqual(['remove', 'add'])
  })

  it('names every playlist and folder of the synced programs, for a copy to keep clear of', async () => {
    const { fakes, sync } = await setup(['rekordbox'])
    fakes.rekordbox.tree.push({
      id: 'f',
      name: 'Sets',
      kind: 'folder',
      children: [{ id: 'p', name: 'House (2)', kind: 'playlist' }],
    })
    fakes.traktor.tree.push({ id: 't', name: 'Off', kind: 'playlist' })
    expect([...(await sync.takenNames())].sort()).toEqual(['House (2)', 'Sets'])
  })

  // Engine DJ, Serato and VirtualDJ refuse a second playlist of a name in one folder: a list of
  // such a name would be refused on every pass, so the dialog refuses it first.
  it('tells a name taken where the list playlist would go in a program that refuses a second one', async () => {
    const { fakes, store, sync } = await setup(['engine', 'serato', 'rekordbox'])
    fakes.engine.tree.push({ id: '4', name: 'Warm', kind: 'playlist' })
    fakes.serato.tree.push({
      id: 'Sets',
      name: 'Sets',
      kind: 'folder',
      children: [{ id: 'Sets%%peak', name: 'peak', kind: 'playlist' }],
    })
    fakes.rekordbox.tree.push({ id: 'r1', name: 'Deep', kind: 'playlist' })
    expect(await sync.nameTaken({ name: 'Warm' })).toBe(true)
    expect(await sync.nameTaken({ name: 'warm' })).toBe(false)
    expect(await sync.nameTaken({ name: 'Peak' })).toBe(false)
    expect(
      await sync.nameTaken({ name: 'Peak', placeIn: { program: 'serato', parentId: 'Sets' } }),
    ).toBe(true)
    expect(await sync.nameTaken({ name: 'Deep' })).toBe(false)
    store.setLink('house', 'engine', { playlistId: '4' })
    expect(await sync.nameTaken({ id: 'house', name: 'Warm' })).toBe(false)
    expect(await sync.nameTaken({ name: 'Warm' })).toBe(true)
  })

  // The rules dialog closes only once this answers, and a rekordbox tree read waits seconds while
  // the index reads tags off a network drive. rekordbox and Traktor take any name.
  it('tells a name free without reading a tree when no synced program refuses a second one', async () => {
    const { fakes, sync } = await setup(['rekordbox', 'traktor'])
    for (const program of ['rekordbox', 'traktor'] as const)
      fakes[program].program.read.tree = () => new Promise(() => {})
    expect(
      await sync.nameTaken({ name: 'House', placeIn: { program: 'rekordbox', parentId: 'f' } }),
    ).toBe(false)
  })

  it('reads the tree of a program that takes any name only for the folder the list goes in', async () => {
    const { fakes, sync } = await setup(['engine', 'rekordbox'])
    fakes.engine.tree.push({
      id: '7',
      name: 'Sets',
      kind: 'folder',
      children: [{ id: '8', name: 'Warm', kind: 'playlist' }],
    })
    fakes.rekordbox.tree.push({ id: 'f', name: 'Sets', kind: 'folder', children: [] })
    const rekordboxTree = vi.spyOn(fakes.rekordbox.program.read, 'tree')
    expect(
      await sync.nameTaken({ name: 'Warm', placeIn: { program: 'rekordbox', parentId: 'root' } }),
    ).toBe(false)
    expect(rekordboxTree).not.toHaveBeenCalled()
    expect(
      await sync.nameTaken({ name: 'Warm', placeIn: { program: 'rekordbox', parentId: 'f' } }),
    ).toBe(true)
  })

  it('stops writing to a program whose library is switched during a pass', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.save({ ...list, id: 'techno', name: 'Techno', links: {} })
    fakes.engine.answer = (edit) => {
      if (edit.kind === 'create') library = '/B'
      return undefined
    }
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.engine.saves.map((e) => e.kind)).toEqual(['create'])
    expect(scoped.get('house')?.links.engine).toBeUndefined()
    expect(scoped.get('techno')?.links.engine).toBeUndefined()
  })

  it('drops a list only in the library its playlist went missing from, when the library is switched while it is read', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/B'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.setLink('house', 'engine', { playlistId: '7' })
    library = '/A'
    scoped.setLink('house', 'engine', { playlistId: '5' })
    fakes.engine.tree.push({ id: '9', name: 'Warm up', kind: 'playlist' })
    const read = fakes.engine.program.read.playlist
    fakes.engine.program.read.playlist = (id) => {
      library = '/B'
      return read(id)
    }
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.engine.saves).toEqual([])
    expect(scoped.get('house')?.links.engine).toEqual({ playlistId: '7' })
    library = '/A'
    expect(scoped.get('house')?.links.engine).toEqual({ dropped: true })
  })

  it('never deletes a removed list crate by its path in a library switched to while its tracks are read', async () => {
    const { fakes, list, deps } = await setup(['virtualdj'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, links: {} })
    scoped.setLink('house', 'virtualdj', { playlistId: 'House', parentId: 'root', parentPath: [] })
    scoped.remove('house')
    fakes.virtualdj.tree.push({ id: 'House', name: 'House', kind: 'playlist' })
    fakes.virtualdj.playlists.set('House', ['/m/house.mp3'])
    const read = fakes.virtualdj.program.read.playlist
    fakes.virtualdj.program.read.playlist = (id) => {
      library = '/B'
      return read(id)
    }
    await createSmartSync({ ...deps, store: scoped }).run()
    expect(fakes.virtualdj.saves).toEqual([])
    library = '/A'
    expect(scoped.buried('virtualdj').map((b) => b.listId)).toEqual(['house'])
  })

  it('places a list chosen in a folder of one library by that folder name in another', async () => {
    const { fakes, list, deps } = await setup(['engine'])
    let library = '/A'
    const scoped = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-lib-')), 's.json'),
      () => library,
    )
    scoped.save({ ...list, placeIn: { program: 'engine', parentId: '3' }, links: {} })
    fakes.engine.tree = [{ id: '3', name: 'Sets', kind: 'folder', children: [] }]
    const sync = createSmartSync({ ...deps, store: scoped })
    await sync.run()
    expect(fakes.engine.saves[0]).toMatchObject({ kind: 'create', parentId: '3' })
    library = '/B'
    fakes.engine.saves = []
    fakes.engine.tree = [
      { id: '3', name: 'Mine', kind: 'folder', children: [] },
      { id: '9', name: 'Sets', kind: 'folder', children: [] },
    ]
    await sync.run()
    expect(fakes.engine.saves[0]).toMatchObject({ kind: 'create', parentId: '9' })
  })

  it('does not ask again for a create a program refused for its name until the name changes', async () => {
    const { fakes, store, list: saved, sync } = await setup(['serato'])
    const { links: _links, ...list } = saved
    fakes.serato.answer = (edit) =>
      edit.kind === 'create' && edit.name.includes('/')
        ? { applied: false, reason: 'bad-name' }
        : undefined
    store.save({ ...list, name: 'Bases / Makina' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    await sync.run()
    expect(fakes.serato.saves.map((e) => e.kind)).toEqual(['create'])
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    store.save({ ...list, name: 'Bases makina' })
    await sync.run()
    expect(fakes.serato.saves.map((e) => e.kind)).toEqual(['create', 'create'])
    expect(store.get('house')?.links.serato).toMatchObject({ playlistId: 'serato-1' })
  })

  it('keeps a playlist in step without asking again for a rename its program refused', async () => {
    const { fakes, store, sync } = await setup(['virtualdj'])
    const vdj = fakes.virtualdj
    vdj.tree.push({ id: 'Old', name: 'Old', kind: 'playlist' })
    store.setLink('house', 'virtualdj', { playlistId: 'Old', parentId: 'root', parentPath: [] })
    vdj.answer = (edit) =>
      edit.kind === 'rename' ? { applied: false, reason: 'bad-name' } : undefined
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await sync.run()
    await sync.run()
    warn.mockRestore()
    expect(vdj.saves.map((e) => e.kind)).toEqual(['rename', 'add'])
  })

  it('syncs only the lists asked for', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    store.save({ id: 'techno', name: 'Techno', match: 'all', rules: [] })
    await sync.run(['techno'])
    expect(fakes.rekordbox.saves.map((e) => e.kind === 'create' && e.name)).toEqual(['Techno'])
  })

  it('places the list in the folder of the same name chosen in another program', async () => {
    const { fakes, store, list, sync } = await setup()
    fakes.rekordbox.tree.push({ id: 'f1', name: 'Smart', kind: 'folder', children: [] })
    fakes.traktor.tree.push({ id: 'tf', name: 'smart', kind: 'folder', children: [] })
    store.save({ ...list, placeIn: { program: 'rekordbox', parentId: 'f1' } })
    await sync.run()
    expect(fakes.traktor.saves[0]).toMatchObject({ kind: 'create', parentId: 'tf' })
    expect(fakes.rekordbox.saves[0]).toMatchObject({ kind: 'create', parentId: 'f1' })
  })

  it('does not call changed when nothing was written', async () => {
    const { store, deps, sync } = await setup(['rekordbox'])
    store.setLink('house', 'rekordbox', { dropped: true })
    await sync.run()
    expect(deps.changed).not.toHaveBeenCalled()
  })

  it('does not write a list removed while a run is in flight, so no orphan playlist is left behind', async () => {
    const { fakes, store, list, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    rb.tree.push({ id: 'r1', name: 'Old', kind: 'playlist' })
    rb.playlists.set('r1', [])
    store.setLink('house', 'rekordbox', { playlistId: 'r1' })
    let release = () => {}
    rb.gate = new Promise((resolve) => {
      release = resolve
    })
    const running = sync.run()
    await vi.waitFor(() => expect(rb.saves).toHaveLength(1))
    store.remove('house')
    const removing = sync.remove({ ...list, links: { rekordbox: { playlistId: 'r1' } } })
    let removed = false
    void removing.then(() => {
      removed = true
    })
    await vi.waitFor(() => expect(rb.saves).toHaveLength(1))
    expect(removed).toBe(false)
    expect(rb.saves).toHaveLength(1)
    release()
    await Promise.all([running, removing])
    expect(rb.saves).toEqual([
      { kind: 'rename', playlistId: 'r1', name: 'House' },
      { kind: 'delete', playlistId: 'r1' },
    ])
  })

  it('deletes a playlist created for a list removed while it was being created', async () => {
    const { fakes, store, list, sync } = await setup(['rekordbox'])
    const rb = fakes.rekordbox
    let release = () => {}
    rb.gate = new Promise((resolve) => {
      release = resolve
    })
    const running = sync.run()
    await vi.waitFor(() => expect(rb.saves).toHaveLength(1))
    store.remove('house')
    const removing = sync.remove(list)
    release()
    await Promise.all([running, removing])
    expect(rb.saves.map((e) => e.kind)).toEqual(['create', 'delete'])
    expect(rb.tree).toEqual([])
  })

  it('deletes the playlist in every program when the list is removed', async () => {
    const { fakes, list, sync } = await setup(['rekordbox', 'traktor', 'engine'])
    await sync.remove({
      ...list,
      links: {
        rekordbox: { playlistId: 'r9' },
        traktor: { opId: 'q' },
        engine: { playlistId: 'e9' },
        serato: { playlistId: 's9' },
      },
    })
    expect(fakes.rekordbox.saves).toEqual([{ kind: 'delete', playlistId: 'r9' }])
    expect(fakes.engine.saves).toEqual([{ kind: 'delete', playlistId: 'e9' }])
    expect(fakes.traktor.saves).toEqual([])
    expect(fakes.serato.saves).toEqual([])
  })

  it('deletes the playlist of a list removed while its program was off once the program is on again', async () => {
    const enabled: DjProgram[] = ['rekordbox']
    const { fakes, store, deps } = await setup(enabled)
    const sync = createSmartSync({ ...deps, enabled: () => enabled })
    fakes.traktor.tree.push({ id: 't1', name: 'House', kind: 'playlist' })
    store.setLink('house', 'traktor', { playlistId: 't1' })
    const removed = store.remove('house')
    if (!removed) throw new Error('not removed')
    await sync.remove(removed)
    expect(fakes.traktor.saves).toEqual([])
    enabled.push('traktor')
    await sync.run()
    expect(fakes.traktor.saves).toEqual([{ kind: 'delete', playlistId: 't1' }])
    expect(store.buried('traktor')).toEqual([])
    await sync.run()
    expect(fakes.traktor.saves).toHaveLength(1)
  })

  it('forgets a removed list without deleting a crate of its name the DJ made again by hand', async () => {
    const enabled: DjProgram[] = ['rekordbox']
    const { fakes, store, deps } = await setup(enabled)
    const sync = createSmartSync({ ...deps, enabled: () => enabled })
    fakes.serato.tree.push({ id: 'House', name: 'House', kind: 'playlist' })
    fakes.serato.playlists.set('House', ['/m/techno.mp3'])
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root' })
    store.remove('house')
    enabled.push('serato')
    await sync.run()
    expect(fakes.serato.saves).toEqual([])
    expect(store.buried('serato')).toEqual([])
  })

  it('removes a list without deleting a crate of its name the DJ made again by hand while Serato is on', async () => {
    const { fakes, store, sync } = await setup(['serato'])
    fakes.serato.tree.push({ id: 'House', name: 'House', kind: 'playlist' })
    fakes.serato.playlists.set('House', ['/m/techno.mp3'])
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root', parentPath: [] })
    const removed = store.remove('house')
    if (!removed) throw new Error('not removed')
    await sync.remove(removed)
    expect(fakes.serato.saves).toEqual([])
    expect(store.buried('serato')).toEqual([])
  })

  it('deletes the crate a removed list left in Serato while its tracks are still the list own', async () => {
    const enabled: DjProgram[] = ['rekordbox']
    const { fakes, store, deps } = await setup(enabled)
    const sync = createSmartSync({ ...deps, enabled: () => enabled })
    fakes.serato.tree.push({ id: 'House', name: 'House', kind: 'playlist' })
    fakes.serato.playlists.set('House', ['/m/house.mp3'])
    store.setLink('house', 'serato', { playlistId: 'House', parentId: 'root' })
    store.remove('house')
    enabled.push('serato')
    await sync.run()
    expect(fakes.serato.saves).toEqual([{ kind: 'delete', playlistId: 'House' }])
  })

  it('forgets a removed list whose playlist the DJ already deleted, without asking the program', async () => {
    const enabled: DjProgram[] = ['rekordbox']
    const { fakes, store, deps } = await setup(enabled)
    const sync = createSmartSync({ ...deps, enabled: () => enabled })
    fakes.traktor.tree.push({ id: 'mine', name: 'Mine', kind: 'playlist' })
    store.setLink('house', 'traktor', { playlistId: 't1' })
    store.remove('house')
    enabled.push('traktor')
    await sync.run()
    expect(fakes.traktor.saves).toEqual([])
    expect(store.buried('traktor')).toEqual([])
  })

  // A create written before a restart leaves no outcome: the playlist it made, of the list's
  // name where the list would be and holding only its tracks, would be left orphaned.
  it('deletes the playlist a lost create made when its list is removed', async () => {
    const { fakes, deps, list, sync } = await setup(['rekordbox'])
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    fakes.rekordbox.tree.push({ id: 'r5', name: 'House', kind: 'playlist' })
    fakes.rekordbox.playlists.set('r5', ['/m/house.mp3'])
    await sync.remove({ ...list, links: { rekordbox: { opId: 'q1' } } })
    expect(fakes.rekordbox.saves).toEqual([{ kind: 'delete', playlistId: 'r5' }])
  })

  it('leaves a DJ playlist of the name alone when a removed list create was lost', async () => {
    const { fakes, deps, store, list, sync } = await setup(['rekordbox'])
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    fakes.rekordbox.tree.push({ id: 'r5', name: 'House', kind: 'playlist' })
    fakes.rekordbox.playlists.set('r5', ['/m/techno.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    store.remove('house')
    await sync.remove({ ...list, links: { rekordbox: { opId: 'q1' } } })
    expect(fakes.rekordbox.saves).toEqual([])
    expect(store.buried('rekordbox')).toEqual([])
  })

  it('deletes the playlist a lost create made once the program of a removed list is on again', async () => {
    const enabled: DjProgram[] = ['traktor']
    const { fakes, store, deps } = await setup(enabled)
    const sync = createSmartSync({ ...deps, enabled: () => enabled })
    vi.mocked(deps.createdIdOf).mockReturnValue('lost')
    fakes.rekordbox.tree.push({ id: 'r5', name: 'House', kind: 'playlist' })
    fakes.rekordbox.playlists.set('r5', ['/m/house.mp3'])
    store.setLink('house', 'rekordbox', { opId: 'q1' })
    store.remove('house')
    enabled.push('rekordbox')
    await sync.run()
    expect(fakes.rekordbox.saves).toEqual([{ kind: 'delete', playlistId: 'r5' }])
    expect(store.buried('rekordbox')).toEqual([])
  })

  it('drops the queued create of a removed list, even in a program turned off, so it never lands as an orphan', async () => {
    const { fakes, deps, list, sync } = await setup(['rekordbox'])
    await sync.remove({ ...list, links: { rekordbox: { opId: 'q1' }, traktor: { opId: 'q2' } } })
    expect(deps.dropQueued).toHaveBeenCalledWith('rekordbox', 'q1')
    expect(deps.dropQueued).toHaveBeenCalledWith('traktor', 'q2')
    expect(fakes.rekordbox.saves).toEqual([])
  })

  it('deletes the playlist a queued create already made, since no run linked it to the list yet', async () => {
    const { fakes, deps, list, sync } = await setup(['rekordbox'])
    vi.mocked(deps.createdIdOf).mockReturnValue({ id: '77' })
    await sync.remove({ ...list, links: { rekordbox: { opId: 'q1' } } })
    expect(fakes.rekordbox.saves).toEqual([{ kind: 'delete', playlistId: '77' }])
    expect(deps.dropQueued).not.toHaveBeenCalled()
  })

  it('counts only known matching tracks per program, each collection path as the planner would add it', async () => {
    const { fakes, sync } = await setup(['rekordbox', 'traktor', 'engine'])
    fakes.traktor.collection = ['/m/house.mp3', '/m/unread.mp3', '/m/techno.mp3', '/m/house.mp3']
    fakes.engine.program.read.collection = () => {
      throw new Error('locked')
    }
    const counts = await sync.previewCounts({
      match: 'all',
      rules: [{ field: 'genre', op: 'has', value: 'House' }],
    })
    expect(counts).toEqual({ rekordbox: 1, traktor: 2 })
    for (const p of PROGRAMS) expect(fakes[p].saves).toEqual([])
  })

  // The counts follow every keystroke of the rules: reading each collection each time would
  // make typing wait on the libraries.
  it('counts on the collections the last pass read, reading one only when there is none', async () => {
    const { fakes, sync } = await setup(['rekordbox'])
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    await sync.previewCounts(rules)
    expect(fakes.rekordbox.collectionCalls).toBe(1)
    await sync.previewCounts(rules)
    expect(fakes.rekordbox.collectionCalls).toBe(1)
    await sync.run()
    const afterPass = fakes.rekordbox.collectionCalls
    fakes.rekordbox.collection = ['/m/techno.mp3']
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 })
    expect(fakes.rekordbox.collectionCalls).toBe(afterPass)
  })

  // With no list yet the index was never built: counting on it showed 0 for a collection full of
  // matches. A count is shown only once every track of its collection was read.
  it('counts a program as pending while its unseen tracks are read, then asks the dialog to count again', async () => {
    const { fakes, deps } = await setup(['rekordbox', 'traktor'])
    fakes.traktor.collection = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const reads: string[] = []
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const index = createTagIndex(join(dir, 'tag-index.json'), {
      stamp: async () => '1:1',
      read: async (path) => {
        reads.push(path)
        await gate
        return TAGS[path] ?? null
      },
      write: async () => {},
    })
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: null, traktor: 0 })
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: null, traktor: 0 })
    expect(deps.indexed).not.toHaveBeenCalled()
    release()
    await vi.waitFor(() => expect(deps.indexed).toHaveBeenCalledTimes(1))
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1, traktor: 0 })
    expect(reads.sort()).toEqual(['/m/house.mp3', '/m/techno.mp3'])
    expect(deps.indexed).toHaveBeenCalledTimes(1)
  })

  // Checking the stamp of every indexed track again, on a network drive, would hold the counts
  // up for minutes on every open of the dialog.
  it('reads for the counts only the tracks the index has not seen', async () => {
    const { fakes, deps } = await setup(['rekordbox'])
    fakes.rekordbox.collection = ['/m/house.mp3', '/m/techno.mp3', '/m/new.mp3']
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const file = join(dir, 'tag-index.json')
    const before = createTagIndex(file, {
      stamp: async () => '1:1',
      read: async (path) => TAGS[path] ?? null,
    })
    await before.refresh(['/m/house.mp3', '/m/techno.mp3'])
    await before.flush()
    const stamped: string[] = []
    const index = createTagIndex(file, {
      stamp: async (path) => {
        stamped.push(path)
        return '1:1'
      },
      read: async () => ({ genre: 'House' }) as TrackMetadata,
      write: async () => {},
    })
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    await sync.previewCounts(rules)
    await vi.waitFor(() => expect(deps.indexed).toHaveBeenCalled())
    expect(stamped).toEqual(['/m/new.mp3'])
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 2 })
  })

  // A file whose stat or read fails, or an index that keeps no entry for it, must not make the
  // dialog read it again on every count: the count would wait, and ask again, for ever.
  it('counts once the unseen tracks were tried, even those the index could not read', async () => {
    const { fakes, deps } = await setup(['rekordbox'])
    fakes.rekordbox.collection = ['/m/house.mp3', '/m/gone.mp3']
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartsync-'))
    const real = createTagIndex(join(dir, 'tag-index.json'), {
      stamp: async (path) => {
        if (path === '/m/gone.mp3') throw new Error('offline')
        return '1:1'
      },
      read: async (path) => TAGS[path] ?? null,
      write: async () => {},
    })
    const refresh = vi.fn(real.refresh)
    const index: TagIndex = {
      ...real,
      refresh,
      unseen: async (paths) =>
        paths.filter((p) => p === '/m/gone.mp3' || real.tagsOf(p) === 'unknown'),
    }
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: null })
    await vi.waitFor(() => expect(deps.indexed).toHaveBeenCalledTimes(1))
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 })
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(deps.indexed).toHaveBeenCalledTimes(1)
  })

  it('counts what the index knows when reading the unseen tracks fails, instead of pending for ever', async () => {
    const { deps } = await setup(['rekordbox'])
    const index: TagIndex = {
      refresh: async () => {
        throw new Error('disk gone')
      },
      forget: () => {},
      tagsOf: (path) => TAGS[path] ?? 'unknown',
      complete: () => false,
      unseen: async (paths) => paths,
      pending: () => false,
      flush: async () => {},
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sync = createSmartSync({ ...deps, index })
    const rules = {
      match: 'all' as const,
      rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
    }
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: null })
    await vi.waitFor(() => expect(deps.indexed).toHaveBeenCalledTimes(1))
    expect(await sync.previewCounts(rules)).toEqual({ rekordbox: 1 })
    warn.mockRestore()
  })
})

describe('a rule on the plays', () => {
  const played = (value: string, op: 'gt' | 'lt' = 'gt') => ({
    match: 'all' as const,
    rules: [{ field: SMART_PLAYS_FIELD, op, value }],
  })

  // Andrea asked for «a range of years and a minimum of plays». Each program counts its own, so
  // the same list holds what was played in each.
  it('fills the playlist of each program with what that program played', async () => {
    const { fakes, store, sync } = await setup()
    store.save({ id: 'house', name: 'House', ...played('4') })
    fakes.rekordbox.plays = { '/m/house.mp3': 5, '/m/techno.mp3': 0 }
    fakes.traktor.plays = { '/m/house.mp3': 0, '/m/techno.mp3': 9 }
    await sync.run()
    expect(fakes.rekordbox.saves).toMatchObject([{ tracks: [{ paths: ['/m/house.mp3'] }] }])
    expect(fakes.traktor.saves).toMatchObject([{ tracks: [{ paths: ['/m/techno.mp3'] }] }])
  })

  it('follows the plays of the last night once the program is read again', async () => {
    const { fakes, store, sync } = await setup(['rekordbox'])
    store.save({ id: 'house', name: 'House', ...played('4') })
    fakes.rekordbox.plays = { '/m/house.mp3': 5, '/m/techno.mp3': 4 }
    await sync.run()
    fakes.rekordbox.plays = { '/m/house.mp3': 5, '/m/techno.mp3': 5 }
    await sync.run()
    expect(fakes.rekordbox.saves.at(-1)).toMatchObject({
      kind: 'add',
      tracks: [{ paths: ['/m/techno.mp3'] }],
    })
  })

  // Read as zero plays, an unreadable history would empty the playlist before a night.
  it('leaves the playlist as it is while the program cannot tell the plays', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...played('4') })
    fakes.engine.plays = { '/m/house.mp3': 5, '/m/techno.mp3': 0 }
    await sync.run()
    const before = fakes.engine.saves.length
    fakes.engine.plays = {}
    await sync.run()
    expect(fakes.engine.saves).toHaveLength(before)
  })

  it('waits to make the playlist until the program can tell the plays', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...played('4') })
    await sync.run()
    expect(fakes.engine.saves).toEqual([])
  })

  it('counts each program on its own plays, and gives no count where they are not known', async () => {
    const { fakes, sync } = await setup(['rekordbox', 'traktor', 'engine'])
    fakes.rekordbox.plays = { '/m/house.mp3': 5, '/m/techno.mp3': 0 }
    fakes.traktor.plays = { '/m/house.mp3': 0, '/m/techno.mp3': 0 }
    expect(await sync.previewCounts(played('1', 'lt'))).toEqual({ rekordbox: 1, traktor: 2 })
  })
})

describe('a rule on the day a track was added', () => {
  const lately = {
    match: 'all' as const,
    rules: [{ field: SMART_ADDED_FIELD, op: 'inLast' as const, value: '30' }],
  }
  const day = (month: number, date: number): number => new Date(2026, month - 1, date, 12).getTime()

  it('fills the playlist of each program by its own dates, and moves on with the days', async () => {
    const { fakes, store, sync, deps } = await setup()
    store.save({ id: 'house', name: 'House', ...lately })
    fakes.rekordbox.addedAt = { '/m/house.mp3': day(12, 20), '/m/techno.mp3': day(3, 1) }
    fakes.traktor.addedAt = { '/m/house.mp3': day(3, 1), '/m/techno.mp3': day(12, 20) }
    deps.now = () => new Date(2026, 11, 30)
    await sync.run()
    expect(fakes.rekordbox.saves).toMatchObject([{ tracks: [{ paths: ['/m/house.mp3'] }] }])
    expect(fakes.traktor.saves).toMatchObject([{ tracks: [{ paths: ['/m/techno.mp3'] }] }])
    deps.now = () => new Date(2027, 0, 20)
    await sync.run()
    expect(fakes.rekordbox.saves.at(-1)).toMatchObject({ kind: 'remove' })
  })

  // The date will never come: waited for, one such track would keep the playlist from being made.
  it('makes the playlist without a track that has no date, and counts the others', async () => {
    const { fakes, store, sync, deps } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...lately })
    fakes.engine.addedAt = { '/m/house.mp3': day(12, 20) }
    deps.now = () => new Date(2026, 11, 30)
    await sync.run()
    expect(fakes.engine.saves).toMatchObject([
      { kind: 'create', tracks: [{ paths: ['/m/house.mp3'] }] },
    ])
    expect(await sync.previewCounts(lately)).toEqual({ engine: 1 })
  })

  it('still waits for plays not read yet beside a track with no date', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({
      id: 'house',
      name: 'House',
      match: 'all',
      rules: [...lately.rules, { field: SMART_PLAYS_FIELD, op: 'gt', value: '1' }],
    })
    await sync.run()
    expect(fakes.engine.saves).toEqual([])
  })
})

describe('rules on the length and the format of a track', () => {
  const long = {
    match: 'all' as const,
    rules: [{ field: SMART_DURATION_FIELD, op: 'gt' as const, value: '6:00' }],
  }

  // Waited for, one track Engine has not analysed would keep the playlist from being made.
  it('makes the playlist by the lengths the program says, without a track it says none of', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...long })
    fakes.engine.durations = { '/m/house.mp3': 400 }
    await sync.run()
    expect(fakes.engine.saves).toMatchObject([
      { kind: 'create', tracks: [{ paths: ['/m/house.mp3'] }] },
    ])
    expect(await sync.previewCounts(long)).toEqual({ engine: 1 })
  })

  it('keeps a track in the playlist when the program stops saying its length', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...long })
    fakes.engine.durations = { '/m/house.mp3': 400, '/m/techno.mp3': 100 }
    await sync.run()
    fakes.engine.durations = { '/m/techno.mp3': 100 }
    await sync.run()
    expect(fakes.engine.saves).toHaveLength(1)
  })

  it('tells the tracks apart by the format of their file', async () => {
    const { sync } = await setup(['engine'])
    const format = (op: 'is' | 'isNot') => ({
      match: 'all' as const,
      rules: [{ field: SMART_FORMAT_FIELD, op, value: 'MP3' }],
    })
    expect(await sync.previewCounts(format('is'))).toEqual({ engine: 2 })
    expect(await sync.previewCounts(format('isNot'))).toEqual({ engine: 0 })
  })
})

describe('a rule on the plays of a period', () => {
  const thisYear = {
    match: 'all' as const,
    rules: [
      { field: SMART_PLAYS_FIELD, op: 'gt' as const, value: '0', period: 'thisYear' as const },
    ],
  }
  const lastYear = {
    ...thisYear,
    rules: thisYear.rules.map((rule) => ({ ...rule, period: 'lastYear' as const })),
  }
  const dated = (fake: FakeProgram): void => {
    fake.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 0 }
    fake.playsByYear = { '/m/house.mp3': { 2026: 3 }, '/m/techno.mp3': {} }
  }

  it('takes this year from the clock of each pass, so a list left open over New Year moves on', async () => {
    const { fakes, store, sync, deps } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...thisYear })
    dated(fakes.engine)
    deps.now = () => new Date(2026, 11, 31, 23, 50)
    await sync.run()
    expect(fakes.engine.saves).toMatchObject([
      { kind: 'create', tracks: [{ paths: ['/m/house.mp3'] }] },
    ])
    deps.now = () => new Date(2027, 0, 1, 0, 10)
    await sync.run()
    expect(fakes.engine.saves.at(-1)).toMatchObject({ kind: 'remove' })
  })

  it('counts by the local year half an hour into New Year', async () => {
    // East of Greenwich it is still the old year in UTC, which is what a UTC machine would hide.
    vi.stubEnv('TZ', 'Europe/Madrid')
    try {
      const { fakes, sync, deps } = await setup(['engine'])
      dated(fakes.engine)
      deps.now = () => new Date(2027, 0, 1, 0, 30)
      expect(await sync.previewCounts(thisYear)).toEqual({ engine: 0 })
      expect(await sync.previewCounts(lastYear)).toEqual({ engine: 1 })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  const leftAlone = async (program: DjProgram): Promise<void> => {
    const { fakes, store, sync } = await setup([program])
    const fake = fakes[program]
    store.save({ id: 'house', name: 'House', ...thisYear })
    fake.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 0 }
    fake.tree = [{ id: 'House', name: 'House', kind: 'playlist' }]
    fake.playlists.set('House', ['/m/house.mp3', '/m/techno.mp3'])
    store.setLink('house', program, { playlistId: 'House', parentId: 'root', parentPath: [] })
    await sync.run()
    expect(fake.collectionCalls).toBe(1)
    expect(fake.saves).toEqual([])
    expect(store.get('house')?.links[program]).toMatchObject({ playlistId: 'House' })
  }

  it.each(['rekordbox', 'traktor', 'serato', 'virtualdj'] as const)(
    'leaves the %s playlist as it is, whose plays have no date',
    leftAlone,
  )

  it('leaves the Engine DJ playlist as it is while its history has no readable dates', () =>
    leftAlone('engine'))

  it('gives no count for a period where the plays have no date', async () => {
    const { fakes, sync } = await setup(['rekordbox', 'traktor', 'engine'])
    fakes.rekordbox.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 0 }
    fakes.traktor.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 0 }
    dated(fakes.engine)
    expect(await sync.previewCounts(thisYear)).toEqual({ engine: 1 })
  })

  // house sounded ten times and only four have a date, so no year of it can be counted.
  const partlyDated = (fake: FakeProgram): void => {
    fake.plays = { '/m/house.mp3': 10, '/m/techno.mp3': 2 }
    fake.playsByYear = { '/m/house.mp3': { 2026: 4 }, '/m/techno.mp3': { 2026: 2 } }
  }

  it('makes a new playlist without a track some of whose plays have no date', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...thisYear })
    partlyDated(fakes.engine)
    await sync.run()
    expect(fakes.engine.saves).toMatchObject([
      { kind: 'create', tracks: [{ paths: ['/m/techno.mp3'] }] },
    ])
  })

  it('counts the other tracks when some plays of one have no date', async () => {
    const { fakes, sync } = await setup(['engine'])
    partlyDated(fakes.engine)
    expect(await sync.previewCounts(thisYear)).toEqual({ engine: 1 })
  })

  it.each([{ held: ['/m/house.mp3', '/m/techno.mp3'] }, { held: ['/m/techno.mp3'] }])(
    'neither removes nor adds a partly dated track: $held',
    async ({ held }) => {
      const { fakes, store, sync } = await setup(['engine'])
      store.save({ id: 'house', name: 'House', ...thisYear })
      partlyDated(fakes.engine)
      fakes.engine.tree = [{ id: 'House', name: 'House', kind: 'playlist' }]
      fakes.engine.playlists.set('House', held)
      store.setLink('house', 'engine', { playlistId: 'House', parentId: 'root', parentPath: [] })
      await sync.run()
      expect(fakes.engine.saves).toEqual([])
    },
  )

  // A rule on the plays of all time needs no date, so the missing ones change nothing there.
  it('judges a partly dated track by its total where the rule has no period', async () => {
    const { fakes, sync } = await setup(['engine'])
    partlyDated(fakes.engine)
    const rules = [{ field: SMART_PLAYS_FIELD, op: 'gt' as const, value: '5' }]
    expect(await sync.previewCounts({ match: 'all', rules })).toEqual({ engine: 1 })
  })

  it('still waits to make the playlist, with no count, where no play has a date', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'House', ...thisYear })
    fakes.engine.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 0 }
    await sync.run()
    expect(fakes.engine.saves).toEqual([])
    expect(await sync.previewCounts(thisYear)).toEqual({})
  })

  // A later version's period is unreadable for every track: made now, the playlist would be empty.
  it('still waits where the period is one it does not know, whatever the dates', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    const rules = thisYear.rules.map((rule) => ({ ...rule, period: 'lastMonth' as 'thisYear' }))
    store.save({ id: 'house', name: 'House', match: 'all', rules })
    partlyDated(fakes.engine)
    await sync.run()
    expect(fakes.engine.saves).toEqual([])
  })

  // Judged without its period, the playlist would be taken for the DJ's and made twice.
  it('knows its own playlist again by the plays of the period it was made with', async () => {
    const { fakes, store, sync, deps } = await setup(['engine'])
    fakes.engine.plays = { '/m/house.mp3': 3, '/m/techno.mp3': 1 }
    fakes.engine.playsByYear = { '/m/house.mp3': { 2025: 3 }, '/m/techno.mp3': { 2026: 1 } }
    fakes.engine.tree = [{ id: 'old', name: 'House', kind: 'playlist' }]
    fakes.engine.playlists.set('old', ['/m/house.mp3'])
    const rules = thisYear.rules.map((rule) => ({ ...rule, op: 'eq' as const }))
    store.save({ id: 'house', name: 'House', match: 'all', rules })
    store.setLink('house', 'engine', { opId: 'q' })
    deps.createdIdOf = () => 'lost'
    await sync.run()
    expect(store.get('house')?.links.engine).toMatchObject({ playlistId: 'old' })
  })
})

describe('a rule on the rating', () => {
  const starred = {
    match: 'all' as const,
    rules: [{ field: 'rating', op: 'gt' as const, value: '3' }],
  }
  const withFileStars = (index: TagIndex): void => {
    index.tagsOf = (path) =>
      ({ ...TAGS[path], rating: path === '/m/house.mp3' ? '5' : '' }) as TrackMetadata
  }

  // Engine DJ keeps the stars in its library and never in the file, so read off the file the
  // tracks rated there would be missing from the list with nothing said.
  it('goes by the stars of a program that tells them, and by the file in the others', async () => {
    const { fakes, store, sync, deps } = await setup(['engine', 'traktor'])
    withFileStars(deps.index)
    store.save({ id: 'house', name: 'Best', ...starred })
    fakes.engine.ratings = { '/m/house.mp3': '', '/m/techno.mp3': '4' }
    await sync.run()
    expect(fakes.engine.saves).toMatchObject([{ tracks: [{ paths: ['/m/techno.mp3'] }] }])
    expect(fakes.traktor.saves).toMatchObject([{ tracks: [{ paths: ['/m/house.mp3'] }] }])
  })

  it('takes out of the playlist a track that lost its stars in the program', async () => {
    const { fakes, store, sync } = await setup(['engine'])
    store.save({ id: 'house', name: 'Best', ...starred })
    fakes.engine.ratings = { '/m/house.mp3': '5', '/m/techno.mp3': '4' }
    await sync.run()
    fakes.engine.ratings = { '/m/house.mp3': '5', '/m/techno.mp3': '2' }
    await sync.run()
    expect(fakes.engine.saves.at(-1)).toMatchObject({ kind: 'remove', linkIds: ['engine-1-1'] })
  })

  it('counts in the rules dialog what the playlist will hold', async () => {
    const { fakes, sync, deps } = await setup(['engine', 'traktor'])
    withFileStars(deps.index)
    fakes.engine.ratings = { '/m/house.mp3': '4', '/m/techno.mp3': '4' }
    expect(await sync.previewCounts(starred)).toEqual({ engine: 2, traktor: 1 })
  })

  // A create whose answer was lost is only taken back if the rules pick every track in it, so
  // judged by the file the playlist would be left behind and made twice.
  it('knows its own playlist again by the stars it was made with', async () => {
    const { fakes, store, sync, deps } = await setup(['engine'])
    fakes.engine.ratings = { '/m/house.mp3': '5', '/m/techno.mp3': '' }
    fakes.engine.tree = [{ id: 'old', name: 'Best', kind: 'playlist' }]
    fakes.engine.playlists.set('old', ['/m/house.mp3'])
    store.save({ id: 'house', name: 'Best', ...starred })
    store.setLink('house', 'engine', { opId: 'q' })
    deps.createdIdOf = () => 'lost'
    await sync.run()
    expect(store.get('house')?.links.engine).toMatchObject({ playlistId: 'old' })
  })
})

describe('createdIdInQueue', () => {
  const queue = (outcome: OpOutcome | undefined, queued: string[], busy = false) => ({
    peekOutcome: vi.fn(() => outcome),
    busy: () => busy,
    everyQueuedOp: () => queued.map((id) => ({ id }) as QueueOp),
  })

  it('answers the id a written create made', () => {
    expect(
      createdIdInQueue(queue({ id: 'q', applied: true, createdId: '9', notices: [] }, []), 'q'),
    ).toEqual({ id: '9' })
  })

  it('answers lost for a written create that gave no id, so the sync looks for it by name', () => {
    expect(createdIdInQueue(queue({ id: 'q', applied: true, notices: [] }, []), 'q')).toBe('lost')
  })

  it('answers refused for a refused create, so the next run creates the list again', () => {
    expect(
      createdIdInQueue(
        queue({ id: 'q', applied: false, reason: 'write-failed', notices: [] }, []),
        'q',
      ),
    ).toBe('refused')
  })

  it('waits while the create is still queued or the queue is writing', () => {
    expect(createdIdInQueue(queue(undefined, ['q']), 'q')).toBe('waiting')
    expect(createdIdInQueue(queue(undefined, [], true), 'q')).toBe('waiting')
  })

  // Outcomes are kept in memory only: waiting for one lost to a restart would keep the list
  // out of the program for good, and recreating it could duplicate a playlist already written.
  it('answers lost for a create that left the queue without an outcome', () => {
    expect(createdIdInQueue(queue(undefined, ['other']), 'q')).toBe('lost')
  })
})

describe('forgetDiscarded', () => {
  it('clears the link of a discarded queued create so a restart cannot adopt', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-smartforget-'))
    const store = createSmartListStore(join(dir, 'smart-lists.json'))
    const rules = { match: 'all' as const, rules: [] }
    store.save({ id: 'a', name: 'A', ...rules, links: { rekordbox: { opId: 'q1' } } })
    store.save({ id: 'b', name: 'B', ...rules, links: { rekordbox: { opId: 'q2' } } })
    store.save({
      id: 'c',
      name: 'C',
      ...rules,
      links: { rekordbox: { playlistId: 'q1' }, traktor: { opId: 'q1' } },
    })
    expect(forgetDiscarded(store, 'rekordbox', ['q1', 'other'])).toBe(true)
    const reopened = createSmartListStore(join(dir, 'smart-lists.json'))
    expect(reopened.get('a')?.links).toEqual({})
    expect(reopened.get('b')?.links).toEqual({ rekordbox: { opId: 'q2' } })
    expect(reopened.get('c')?.links).toEqual({
      rekordbox: { playlistId: 'q1' },
      traktor: { opId: 'q1' },
    })
    expect(forgetDiscarded(store, 'rekordbox', ['q9'])).toBe(false)
  })
})
