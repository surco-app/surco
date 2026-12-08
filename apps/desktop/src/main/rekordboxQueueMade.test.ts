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
const NIGHT = { paths: ['/Volumes/Public/Music/Night Train.aiff'] }
const GOWAN = { paths: ['/Volumes/Public/Music/Gowan.wav'] }
const MISSING = { paths: ['/Volumes/Public/Music/Nowhere.wav'] }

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
  path: '/Volumes/Public/Music/Gowan.wav',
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
      trackOp({ path: '/Volumes/Public/Music/Play This Song.wav', wanted: [], known: ['3000'] }),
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
        path: '/Volumes/Public/Music/Play This Song.wav',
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
