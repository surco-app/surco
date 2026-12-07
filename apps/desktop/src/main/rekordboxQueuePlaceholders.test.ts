import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { queuedLinkId, queuedPlaylistId } from '../shared/queuedIds'
import type { RekordboxPlaylistEdit } from '../shared/types'
import { openRekordboxDb } from './rekordboxDb'
import {
  ORGANISE_FIXTURE,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { isRekordboxRunning } from './rekordboxProcess'
import type { EditOp, QueueOp } from './rekordboxQueueOps'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const NOW = new Date('2026-10-15T18:00:00.000Z')
const NIGHT = { paths: ['/Volumes/Public/Music/Night Train.aiff'] }
const GOWAN = { paths: ['/Volumes/Public/Music/Gowan.wav'] }
const VACATION = { paths: ['/Volumes/Public/Music/Vacation.wav'] }

beforeEach(() => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
})

async function collection(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbqueued-')), 'master.db')
  writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
  return path
}

const edit = (id: string, e: RekordboxPlaylistEdit): EditOp => ({
  id,
  kind: 'edit',
  edit: e,
  stamps: {},
})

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

const idOf = (path: string, name: string): string =>
  query<{ ID: string }>(path, 'SELECT ID FROM djmdPlaylist WHERE Name = ?', name)[0].ID

describe('queued ids resolved when the queue is written', () => {
  it('puts the tracks of an add after a playlist created in the same queue into that playlist', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }),
      edit('a1', { kind: 'add', playlistId: queuedPlaylistId('c1'), tracks: [NIGHT, GOWAN] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, idOf(path, 'Bolo'))).toEqual(['101', '103'])
  })

  it('moves a row that only the queue had, by the id its add gave it', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT, GOWAN] }),
      edit('m1', {
        kind: 'move',
        playlistId: '3000',
        linkIds: [queuedLinkId('a1', 1)],
        beforeLinkId: 'h1',
      }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, '3000')).toEqual(['103', '102', '110', '101'])
  })

  it('numbers a row by its place among the tracks of the add, not among those the collection had', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', {
        kind: 'add',
        playlistId: '3000',
        tracks: [{ paths: ['/Volumes/Public/Music/missing.wav'] }, GOWAN],
      }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: [queuedLinkId('a1', 1)] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('leaves nothing of an add whose rows were all removed before the queue was written', async () => {
    const path = await collection()
    const before = contentsOf(path, '3000')
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: [queuedLinkId('a1', 0)] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, '3000')).toEqual(before)
  })

  it('reorders a playlist around a row only the queue had', async () => {
    const path = await collection()
    await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [VACATION] }),
      edit('o1', {
        kind: 'reorder',
        playlistId: '3000',
        linkIds: [queuedLinkId('a1', 0), 'h2'],
      }),
    ])
    expect(contentsOf(path, '3000')).toEqual(['104', '110', '102'])
  })

  it('inserts a separator before a row only the queue had', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [VACATION] }),
      edit('s1', {
        kind: 'insertSeparator',
        playlistId: '3000',
        beforeLinkId: queuedLinkId('a1', 0),
      }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, true])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '109', '104'])
  })

  it('renames, nests and deletes a playlist created in the same queue', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: true }),
      edit('c2', {
        kind: 'create',
        parentId: queuedPlaylistId('c1'),
        name: 'Inside',
        folder: false,
      }),
      edit('n1', { kind: 'rename', playlistId: queuedPlaylistId('c1'), name: 'Renamed' }),
      edit('x1', {
        kind: 'moveNode',
        playlistId: queuedPlaylistId('c2'),
        parentId: '1000',
        beforeId: null,
      }),
    ])
    expect(outcomes.every((o) => o.applied)).toBe(true)
    const parent = query<{ ParentID: string }>(
      path,
      'SELECT ParentID FROM djmdPlaylist WHERE Name = ?',
      'Inside',
    )[0].ParentID
    expect(parent).toBe('1000')
    expect(idOf(path, 'Renamed')).toBeTruthy()
  })

  it('refuses what names a playlist whose creation was refused, and writes it nowhere else', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'missing', name: 'Bolo', folder: false }),
      edit('a1', { kind: 'add', playlistId: queuedPlaylistId('c1'), tracks: [NIGHT] }),
      edit('n1', { kind: 'rename', playlistId: queuedPlaylistId('c1'), name: 'Other' }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'stale'],
      [false, 'stale'],
      [false, 'stale'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
    expect(
      query(path, 'SELECT ID FROM djmdPlaylist WHERE Name IN (?, ?)', 'Bolo', 'Other'),
    ).toEqual([])
  })

  it('refuses what names a row of an add that was dropped from the queue meanwhile', async () => {
    const path = await collection()
    const outcomes = await run(
      path,
      [
        edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }),
        edit('r1', { kind: 'remove', playlistId: '3000', linkIds: [queuedLinkId('a1', 0)] }),
      ],
      { stillQueued: (id: string) => id !== 'a1' },
    )
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [false, 'cancelled'],
      [false, 'stale'],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('refuses only the move of a playlist rekordbox no longer has, when it goes into a folder made in the queue', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: true }),
      edit('x1', {
        kind: 'moveNode',
        playlistId: '9999',
        parentId: queuedPlaylistId('c1'),
        beforeId: null,
      }),
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }),
    ])
    expect(outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'stale'],
      [true, undefined],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
    expect(idOf(path, 'Bolo')).toBeTruthy()
  })

  it('reports an add that adds nothing to a playlist made in the queue as it does for one rekordbox has', async () => {
    const path = await collection()
    const missing = { paths: ['/Volumes/Public/Music/missing.wav'] }
    const queued = await run(path, [
      edit('c1', { kind: 'create', parentId: 'root', name: 'Bolo', folder: false }),
      edit('a1', { kind: 'add', playlistId: queuedPlaylistId('c1'), tracks: [missing] }),
    ])
    const existing = await run(path, [
      edit('a2', { kind: 'add', playlistId: '3000', tracks: [missing] }),
    ])
    expect(queued[1]).toMatchObject({ applied: false, reason: 'nothing-to-add' })
    expect(queued[1].report).toEqual(existing[0].report)
    const held = await run(path, [
      edit('a3', { kind: 'add', playlistId: '3000', tracks: [{ contentId: '102', paths: [] }] }),
    ])
    expect(held[0]).toMatchObject({ applied: false, reason: 'nothing-to-add' })
  })

  it('never lets a queued id stand for a row of a different op', async () => {
    const path = await collection()
    const outcomes = await run(path, [
      edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: [queuedLinkId('zz', 0)] }),
    ])
    expect(outcomes.map((o) => o.applied)).toEqual([true, false])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '101'])
  })
})
