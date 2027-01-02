import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import type { RekordboxPlaylistEdit } from '../shared/types'
import type { ContentFacts } from './rekordboxContentAdd'
import { openRekordboxDb } from './rekordboxDb'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import {
  ORGANISE_FIXTURE,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { isRekordboxRunning } from './rekordboxProcess'
import type { EditMade, EditOp, QueueOp, TrackOp } from './rekordboxQueueOps'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const NOW = new Date('2026-10-15T18:00:00.000Z')
const NIGHT = { paths: ['/Volumes/NoSuchNAS/Music/Night Train.aiff'] }
const PLAY = { paths: ['/Volumes/NoSuchNAS/Music/Play This Song.wav'] }
const GOWAN = { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] }
let dir: string

beforeEach(async () => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  dir = await mkdtemp(join(tmpdir(), 'surco-rborder-'))
})

async function collection(): Promise<string> {
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
  return path
}

const edit = (id: string, e: RekordboxPlaylistEdit, made?: EditMade): EditOp => ({
  id,
  kind: 'edit',
  edit: e,
  stamps: {},
  ...(made ? { made } : {}),
})

const trackOp = (id: string, over: Partial<TrackOp>): TrackOp => ({
  id,
  kind: 'track',
  path: NIGHT.paths[0],
  label: 'Night Train',
  facts: null,
  wanted: [],
  known: [],
  stamps: {},
  ...over,
})

function facts(path: string): ContentFacts {
  return {
    path,
    fileType: 11,
    fileSize: 100,
    inode: '12345',
    createdMs: NOW.getTime(),
    durationSec: 300,
    sampleRate: 44100,
    bitDepth: 16,
    bitRateKbps: 1411,
    meta: rekordboxMetaFrom({ ...emptyMetadata(), title: 'Bam Bam', artist: 'Sister Nancy' }),
  }
}

async function run(path: string, ops: QueueOp[]) {
  const result = await applyRekordboxBatch(path, ops, {
    ensureClosed: async () => true,
    sessionBackup: async () => {},
    now: () => NOW,
    ...TWIN_PATHS,
  })
  if (!result.ok) throw new Error(result.reason)
  return result.outcomes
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
    'SELECT ContentID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo',
    playlistId,
  ).map((r) => r.ContentID)

describe('a rekordbox queue written in the order it was made', () => {
  it('takes a track out of a playlist an earlier queued add put it in', async () => {
    const path = await collection()
    await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      trackOp('t1', { contentId: '101', wanted: [], known: ['3000'] }),
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('files a track into a playlist made and then renamed in the queue, and makes no other', async () => {
    const path = await collection()
    await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '777' },
      ),
      edit('n1', { kind: 'rename', playlistId: '777', name: 'Bolo 2' }),
      trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }], known: [] }),
    ])
    expect(query(path, 'SELECT ID, Name FROM djmdPlaylist WHERE Name LIKE ?', 'Bolo%')).toEqual([
      { ID: '777', Name: 'Bolo 2' },
    ])
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('files a track into a queue-made playlist inside a folder, not into a root playlist of the same name', async () => {
    const path = await collection()
    await run(path, [
      edit(
        'f1',
        { kind: 'create', parentId: 'root', name: 'Sets', folder: true },
        { playlistId: '700' },
      ),
      edit(
        'c1',
        { kind: 'create', parentId: '700', name: 'House', folder: false },
        { playlistId: '777' },
      ),
      trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'House' }], known: [] }),
    ])
    expect(contentsOf(path, '777')).toEqual(['101'])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'House')).toHaveLength(2)
  })

  it('finds in a later batch the playlist an earlier batch made', async () => {
    const path = await collection()
    await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '777' },
      ),
    ])
    await run(path, [
      trackOp('t1', { contentId: '101', wanted: [{ id: '777', name: 'Bolo' }], known: [] }),
    ])
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('says so when the playlist a track was to go into is gone', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      trackOp('t1', { contentId: '101', wanted: [{ id: '999', name: 'Lost' }], known: [] }),
    ])
    expect(outcomes[0].notices).toEqual([
      { code: 'playlist-gone', track: 'Night Train', playlist: 'Lost' },
    ])
  })

  it('leaves a playlist the change does not name alone and says nothing about it', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      trackOp('t1', { contentId: '101', wanted: [{ id: '3000', name: 'House' }], known: [] }),
    ])
    expect(outcomes[0].notices).toEqual([])
    expect(contentsOf(path, '2000')).toContain('101')
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
  })

  it('makes one playlist for two tracks that name the same new one', async () => {
    const path = await collection()
    await run(path, [
      trackOp('a', {
        contentId: '101',
        wanted: [{ name: 'Nuevo' }],
        made: { playlistIds: ['888'], linkIds: ['a0'] },
      }),
      trackOp('b', {
        path: '/Volumes/NoSuchNAS/Music/Gowan.wav',
        label: 'Gowan',
        contentId: '103',
        wanted: [{ name: 'Nuevo' }],
        made: { playlistIds: ['889'], linkIds: ['b0'] },
      }),
    ])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Nuevo')).toEqual([
      { ID: '888' },
    ])
    expect(contentsOf(path, '888')).toEqual(['101', '103'])
  })

  it('files a track named by a playlist the queue renamed away into a new one of that name', async () => {
    const path = await collection()
    await run(path, [
      edit('n1', { kind: 'rename', playlistId: '3000', name: 'House 2' }),
      trackOp('t1', {
        path: '/Volumes/NoSuchNAS/Music/Play This Song.wav',
        label: 'Play This Song',
        contentId: '102',
        wanted: [{ name: 'House' }],
        made: { playlistIds: ['888'], linkIds: ['t0'] },
      }),
    ])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'House')).toEqual([
      { ID: '888' },
    ])
    expect(contentsOf(path, '888')).toEqual(['102'])
  })

  it('refuses an add to a playlist inside a folder an earlier op deleted, as stale and not as nothing to add', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('d1', { kind: 'delete', playlistId: '1000' }),
      edit('a1', { kind: 'add', playlistId: '2000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'stale'],
    ])
  })

  it('keeps a track in the playlist it names by name after an earlier remove took it out', async () => {
    const path = await collection()
    await run(path, [
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] }),
      trackOp('t1', {
        path: PLAY.paths[0],
        label: 'Play This Song',
        contentId: '102',
        wanted: [{ name: 'House' }],
        made: { playlistIds: ['888'], linkIds: ['t0'] },
      }),
    ])
    expect(contentsOf(path, '3000')).toEqual(['110', '102'])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'House')).toEqual([
      { ID: '3000' },
    ])
  })

  it('finds nothing to add for an add queued after a track op that filed the track by name', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      trackOp('t1', {
        path: GOWAN.paths[0],
        label: 'Gowan',
        contentId: '103',
        wanted: [{ name: 'House' }],
        made: { playlistIds: ['888'], linkIds: ['t0'] },
      }),
      edit(
        'a1',
        { kind: 'add', playlistId: '3000', tracks: [{ contentId: '103', paths: [] }] },
        { linkIds: ['u0'] },
      ),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'nothing-to-add'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '103'])
  })

  // deleteNode drops the folder's whole subtree, so at the track's place Factory is not there.
  it('says the playlist is gone for a track filed into it after its folder was deleted', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('d1', { kind: 'delete', playlistId: '1000' }),
      trackOp('t1', {
        path: GOWAN.paths[0],
        label: 'Gowan',
        contentId: '103',
        wanted: [{ id: '2000', name: 'Factory' }],
        made: { playlistIds: [null], linkIds: ['t0'] },
      }),
    ])
    expect(outcomes[1]).toMatchObject({
      applied: true,
      notices: [{ code: 'playlist-gone', track: 'Gowan', playlist: 'Factory' }],
    })
    expect(query(path, 'SELECT ID FROM djmdSongPlaylist WHERE ID = ?', 't0')).toEqual([])
  })

  // Moving the folder moves the playlist with it; the playlist is still the one the DJ picked.
  it('files a track into a playlist whose folder an earlier op moved', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'f1',
        { kind: 'create', parentId: 'root', name: 'Sets', folder: true },
        { playlistId: '700' },
      ),
      edit('m1', { kind: 'moveNode', playlistId: '1000', parentId: '700', beforeId: null }),
      trackOp('t1', {
        path: GOWAN.paths[0],
        label: 'Gowan',
        contentId: '103',
        wanted: [{ id: '2000', name: 'Factory' }],
        made: { playlistIds: [null], linkIds: ['t0'] },
      }),
    ])
    expect(outcomes[2]).toMatchObject({ applied: true, notices: [] })
    expect(contentsOf(path, '2000')).toContain('103')
  })

  it('moves a playlist before one an earlier op moved to the root', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('m1', { kind: 'moveNode', playlistId: '2000', parentId: 'root', beforeId: null }),
      edit('m2', { kind: 'moveNode', playlistId: '3000', parentId: 'root', beforeId: '2000' }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(
      query<{ ID: string }>(
        path,
        "SELECT ID FROM djmdPlaylist WHERE ParentID = 'root' ORDER BY Seq",
      ).map((r) => r.ID),
    ).toEqual(['1000', '4000', '3000', '2000'])
  })

  it('asks nothing for two root creates that are both refused', async () => {
    const path = await collection()
    const ensureClosed = vi.fn(async () => true)
    const result = await applyRekordboxBatch(
      path,
      [
        edit(
          'c1',
          { kind: 'create', parentId: 'root', name: ' ', folder: false },
          { playlistId: '777' },
        ),
        edit(
          'c2',
          { kind: 'create', parentId: 'root', name: '', folder: false },
          { playlistId: '778' },
        ),
      ],
      { ensureClosed, sessionBackup: async () => {}, now: () => NOW, ...TWIN_PATHS },
    )
    expect(result).toMatchObject({ ok: true, wrote: false })
    expect(ensureClosed).not.toHaveBeenCalled()
  })

  it('lets a later edit of the batch file a track the batch itself adds to the collection', async () => {
    const path = await collection()
    const file = join(dir, 'Bam Bam.wav')
    await writeFile(file, Buffer.alloc(100))
    const outcomes = await run(path, [
      trackOp('t1', {
        path: file,
        label: 'Bam Bam',
        facts: facts(file),
        wanted: [{ id: '3000', name: 'House' }],
        made: { playlistIds: [null], linkIds: ['t0'] },
      }),
      edit(
        'a1',
        { kind: 'add', playlistId: '2000', tracks: [{ paths: [file] }] },
        { linkIds: ['u0'] },
      ),
    ])
    const entry = outcomes[0].contentId as string
    expect(entry).toBeDefined()
    expect(contentsOf(path, '3000')).toContain(entry)
    expect(contentsOf(path, '2000')).toContain(entry)
  })

  it('lets a later track operation of the batch find the entry an earlier one added', async () => {
    const path = await collection()
    const file = join(dir, 'Bam Bam.wav')
    await writeFile(file, Buffer.alloc(100))
    const base = { path: file, label: 'Bam Bam', facts: facts(file) }
    await run(path, [
      trackOp('t1', { ...base, wanted: [{ id: '3000', name: 'House' }] }),
      edit('r1', { kind: 'rename', playlistId: '2000', name: 'Renamed' }),
      trackOp('t2', { ...base, wanted: [], known: ['3000'] }),
    ])
    const entries = query<{ ID: string }>(
      path,
      'SELECT ID FROM djmdContent WHERE FolderPath = ?',
      file,
    )
    expect(entries).toHaveLength(1)
    expect(contentsOf(path, '3000')).not.toContain(entries[0].ID)
  })

  it('counts as done a later track operation that changes nothing for the file an earlier one added', async () => {
    const path = await collection()
    const file = join(dir, 'Bam Bam.wav')
    await writeFile(file, Buffer.alloc(100))
    const base = { path: file, label: 'Bam Bam', facts: facts(file) }
    const outcomes = await run(path, [
      trackOp('t1', { ...base, wanted: [{ id: '2000', name: 'Factory' }] }),
      trackOp('t2', { ...base, wanted: [{ id: '3000', name: 'House' }], known: ['3000'] }),
    ])
    expect(outcomes.map((o) => [o.id, o.applied])).toEqual([
      ['t1', true],
      ['t2', true],
    ])
  })

  it('asks nothing when what made a track operation wait for its place was refused before the write', async () => {
    const path = await collection()
    const file = join(dir, 'Bam Bam.wav')
    await writeFile(file, Buffer.alloc(100))
    const base = { path: file, label: 'Bam Bam', facts: facts(file) }
    const ensureClosed = vi.fn(async () => true)
    const result = await applyRekordboxBatch(
      path,
      [
        trackOp('t1', { ...base, wanted: [{ id: '3000', name: 'House' }], stamps: { '3000': 1 } }),
        trackOp('t2', { ...base, known: ['3000'] }),
      ],
      { ensureClosed, sessionBackup: async () => {}, now: () => NOW, ...TWIN_PATHS },
    )
    expect(result.ok && result.outcomes.map((o) => [o.id, o.applied])).toEqual([
      ['t1', false],
      ['t2', true],
    ])
    expect(ensureClosed).not.toHaveBeenCalled()
  })

  it('says nothing of a file the collection lacks when a track operation behind an edit only takes a pick away', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      trackOp('t1', {
        path: join(dir, 'Missing.wav'),
        facts: null,
        wanted: [],
        known: ['3000'],
      }),
    ])
    expect(outcomes[1]).toMatchObject({ id: 't1', applied: true, notices: [] })
  })
})
