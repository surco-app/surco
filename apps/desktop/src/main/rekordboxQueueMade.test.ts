import { readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RekordboxPlaylistEdit } from '../shared/types'
import { openRekordboxDb } from './rekordboxDb'
import { playlistXmlPath, withPlaylistNode, xmlNodeIds } from './rekordboxMasterXml'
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
const GOWAN = { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] }
const MISSING = { paths: ['/Volumes/NoSuchNAS/Music/Nowhere.wav'] }

beforeEach(() => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
})

async function collection(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbmade-')), 'master.db')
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

const trackOp = (over: Partial<TrackOp>): TrackOp => ({
  id: 't',
  kind: 'track',
  path: '/Volumes/NoSuchNAS/Music/Gowan.wav',
  label: 'Bam Bam',
  facts: null,
  wanted: [],
  known: [],
  stamps: {},
  ...over,
})

async function withXmlOnlyNode(path: string, id: string): Promise<void> {
  const xmlPath = playlistXmlPath(path)
  const xml = readFileSync(xmlPath, 'utf8')
  writeFileSync(
    xmlPath,
    withPlaylistNode(xml, { id, parentId: 'root', attribute: 0, timestamp: 1 }),
  )
}

async function run(path: string, ops: QueueOp[], over: Record<string, unknown> = {}) {
  const result = await applyRekordboxBatch(path, ops, {
    ensureClosed: async () => true,
    sessionBackup: async () => {},
    now: () => NOW,
    ...TWIN_PATHS,
    ...over,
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

describe('queued operations written under the ids they recorded', () => {
  it('makes a playlist under the id its op recorded, in the database and in the XML', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '777' },
      ),
    ])
    expect(outcomes[0]).toMatchObject({ applied: true, createdId: '777' })
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '777')).toEqual([
      { Name: 'Bolo' },
    ])
    expect(xmlNodeIds(readFileSync(playlistXmlPath(path), 'utf8')).has('309')).toBe(true)
  })

  it('gives each added row the id recorded for its track, leaving out the track the collection lacks', async () => {
    const path = await collection()
    await run(path, [
      edit(
        'a1',
        { kind: 'add', playlistId: '3000', tracks: [MISSING, GOWAN, NIGHT] },
        { linkIds: ['u0', 'u1', 'u2'] },
      ),
    ])
    expect(
      query(path, 'SELECT ID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo', '3000'),
    ).toEqual([{ ID: 'h1' }, { ID: 'h2' }, { ID: 'u1' }, { ID: 'u2' }])
  })

  it('takes a create whose playlist is already there as done', async () => {
    const path = await collection()
    const create = edit(
      'c1',
      { kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [NIGHT] },
      { playlistId: '777', linkIds: ['u0'] },
    )
    await run(path, [create])
    const again = await run(path, [create])
    expect(again[0]).toMatchObject({ applied: true, createdId: '777' })
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Bolo')).toHaveLength(1)
    expect(contentsOf(path, '777')).toEqual(['101'])
  })

  it('refuses a create whose id something else took, and what names it', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '3000' },
      ),
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      edit('n1', { kind: 'rename', playlistId: '3000', name: 'Mine' }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'stale'],
      [false, 'stale'],
      [false, 'stale'],
    ])
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Bolo')).toEqual([])
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '3000')).toEqual([
      { Name: 'House' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('refuses a create whose id the XML holds while the database does not', async () => {
    const path = await collection()
    await withXmlOnlyNode(path, '999')
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '999' },
      ),
    ])
    expect(outcomes[0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE ID = ?', '999')).toEqual([])
  })

  it('refuses a track whose new playlist id the XML holds while the database does not', async () => {
    const path = await collection()
    await withXmlOnlyNode(path, '999')
    const outcomes = await run(path, [
      trackOp({ wanted: [{ name: 'Nuevo' }], made: { playlistIds: ['999'], linkIds: ['t0'] } }),
    ])
    expect(outcomes[0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(query(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', 'Nuevo')).toEqual([])
    expect(readFileSync(playlistXmlPath(path), 'utf8').match(/Id="3E7"/g)).toHaveLength(1)
  })

  it('says the playlist is gone for a track filed under an id that a refused create left to something else', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '3000' },
      ),
      trackOp({ path: NIGHT.paths[0], wanted: [{ id: '3000', name: 'House' }] }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'stale'],
      [true, undefined],
    ])
    expect(outcomes[1].notices).toEqual([
      { code: 'playlist-gone', track: 'Bam Bam', playlist: 'House' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  // A big batch goes in several writes: a create refused in one still binds what a later
  // write files under its id, as it does inside one write.
  it('says the playlist is gone for a track a later write files under the id of a refused create', async () => {
    const path = await collection()
    const outcomes = await run(
      path,
      [
        edit(
          'c1',
          { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
          { playlistId: '3000' },
        ),
        trackOp({ path: NIGHT.paths[0], wanted: [{ id: '3000', name: 'House' }] }),
      ],
      { perWrite: 1 },
    )
    expect(outcomes[1].notices).toEqual([
      { code: 'playlist-gone', track: 'Bam Bam', playlist: 'House' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('still files a track into its other playlist when one target is an id a refused create left to something else', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '3000' },
      ),
      trackOp({
        wanted: [
          { id: '3000', name: 'House' },
          { id: '2000', name: 'Factory' },
        ],
      }),
    ])
    expect(outcomes[1]).toMatchObject({
      applied: true,
      notices: [{ code: 'playlist-gone', track: 'Bam Bam', playlist: 'House' }],
    })
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
    expect(contentsOf(path, '2000')).toContain('103')
  })

  it('never takes a track out of the real playlist that holds the id of a refused create', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '3000' },
      ),
      trackOp({ path: '/Volumes/NoSuchNAS/Music/Play This Song.wav', wanted: [], known: ['3000'] }),
    ])
    expect(outcomes[1].applied).toBe(true)
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('says the playlist is gone for a target under a refused create id even when its holder has the track', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '3000' },
      ),
      trackOp({
        path: '/Volumes/NoSuchNAS/Music/Play This Song.wav',
        wanted: [{ id: '3000', name: 'Bolo' }],
      }),
    ])
    expect(outcomes[1].notices).toEqual([
      { code: 'playlist-gone', track: 'Bam Bam', playlist: 'Bolo' },
    ])
  })

  it('keeps refusing what names the id of a create dropped from the queue', async () => {
    const path = await collection()
    const outcomes = await run(
      path,
      [
        edit(
          'c1',
          { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
          { playlistId: '3000' },
        ),
        edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      ],
      { stillQueued: (id: string) => id !== 'c1' },
    )
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'cancelled'],
      [false, 'stale'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('writes an add queued before a create refused at planning that recorded the same id, which it cannot have meant', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      {
        ...edit(
          'c1',
          { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
          { playlistId: '3000' },
        ),
        stamps: { '3000': 1 },
      },
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'stale'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
  })

  it('files a track under a target named with spaces by the id recorded for it', async () => {
    const path = await collection()
    await run(path, [
      trackOp({ wanted: [{ name: ' Nuevo ' }], made: { playlistIds: ['888'], linkIds: ['t0'] } }),
    ])
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '888')).toEqual([
      { Name: 'Nuevo' },
    ])
  })

  it('refuses a row whose recorded id another playlist already holds', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['f1'] }),
    ])
    expect(outcomes[0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('writes a separator under the id recorded for it', async () => {
    const path = await collection()
    await run(path, [
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h2' },
        { linkIds: ['sep1'] },
      ),
    ])
    expect(query(path, 'SELECT ID FROM djmdSongPlaylist WHERE ID = ?', 'sep1')).toHaveLength(1)
  })

  it('files a track into a new playlist under the id its op recorded for that name', async () => {
    const path = await collection()
    const op = trackOp({
      wanted: [{ name: 'Nuevo' }],
      made: { playlistIds: ['888'], linkIds: ['t0'] },
    })
    await run(path, [op])
    expect(query(path, 'SELECT Name, ParentID FROM djmdPlaylist WHERE ID = ?', '888')).toEqual([
      { Name: 'Nuevo', ParentID: 'root' },
    ])
    expect(query(path, 'SELECT PlaylistID FROM djmdSongPlaylist WHERE ID = ?', 't0')).toEqual([
      { PlaylistID: '888' },
    ])
  })
})

describe('queued operations naming what an earlier one recorded', () => {
  it('removes a row by the id recorded for its track, counted among the tracks of the add and not among those the collection had', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'a1',
        { kind: 'add', playlistId: '3000', tracks: [MISSING, GOWAN] },
        { linkIds: ['u0', 'u1'] },
      ),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['u1'] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('leaves nothing of an add whose rows were all removed before the queue was written', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['u0'] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(
      query(
        path,
        'SELECT ID FROM djmdSongPlaylist WHERE PlaylistID = ? AND coalesce(rb_local_deleted, 0) = 0',
        '3000',
      ),
    ).toEqual([{ ID: 'h1' }, { ID: 'h2' }])
  })

  it('refuses what names a row of an add that was dropped from the queue meanwhile', async () => {
    const path = await collection()
    const outcomes = await run(
      path,
      [
        edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
        edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['u0'] }),
      ],
      { stillQueued: (id: string) => id !== 'a1' },
    )
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'cancelled'],
      [false, 'stale'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('never lets a row id no op recorded stand for a row the queue added', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['zz-0'] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, false])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
  })

  it('refuses only the move of a playlist rekordbox no longer has, when it goes into a folder the queue made', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: true },
        { playlistId: '777' },
      ),
      edit('x1', { kind: 'moveNode', playlistId: '9999', parentId: '777', beforeId: null }),
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['u0'] }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'stale'],
      [true, undefined],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
    expect(query(path, 'SELECT Name FROM djmdPlaylist WHERE ID = ?', '777')).toEqual([
      { Name: 'Bolo' },
    ])
  })

  it('reports an add that adds nothing to a playlist the queue made as it does for one rekordbox has', async () => {
    const path = await collection()
    const queued = await run(path, [
      edit(
        'c1',
        { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        { playlistId: '777' },
      ),
      edit('a1', { kind: 'add', playlistId: '777', tracks: [MISSING] }, { linkIds: ['u0'] }),
    ])
    const existing = await run(path, [
      edit('a2', { kind: 'add', playlistId: '3000', tracks: [MISSING] }, { linkIds: ['u1'] }),
    ])
    expect(queued[1]).toMatchObject({ applied: false, reason: 'nothing-to-add' })
    expect(queued[1].report).toEqual(existing[0].report)
  })
})
