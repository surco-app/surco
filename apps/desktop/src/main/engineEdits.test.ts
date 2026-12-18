import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RekordboxPlaylistEdit, SourceNode } from '../shared/types'
import { loadSqlJs } from './engine'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import { applyEngineCuesBatch } from './engineCuesWrite'
import { rewriteSmartPointers } from './engineEdits'
import { openEngineDb, readEnginePlaylist, readEngineTree } from './enginePlaylists'
import { writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { isEngineDjRunning } from './engineProcess'
import type { EditOp } from './rekordboxQueueOps'

vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
beforeEach(() => vi.mocked(isEngineDjRunning).mockResolvedValue(false))
afterEach(() => vi.useRealTimers())

const deps = () => ({
  ensureClosed: vi.fn(async () => true),
  sessionBackup: vi.fn(async () => {}),
})

const dbFile = (dir: string) => join(dir, 'Database2', 'm.db')
const SMART = 'engine-smart:x-ext'

async function library(triggers: boolean): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-engineedits-'))
  const db = writeEngineLibraryFixture(dir, {
    tracks: [
      { id: 1, path: '../Music/a.mp3', title: 'a' },
      { id: 2, path: '../Music/b.mp3', title: 'b' },
      { id: 3, path: '../Music/c.mp3', title: 'c' },
      { id: 4, path: '../Music/d.mp3', title: 'd' },
      { id: 5, path: '../Music/../Music/d.mp3', title: 'd again' },
    ],
    playlists: [
      { id: 1, title: 'Bases', parentListId: 0, nextListId: 5 },
      { id: 2, title: '2K', parentListId: 1, nextListId: 3 },
      { id: 3, title: '24', parentListId: 1, nextListId: 0 },
      { id: 5, title: 'House', parentListId: 0, nextListId: 6 },
      { id: 6, title: 'Warm up', parentListId: 0, nextListId: 0 },
    ],
    entities: [
      { id: 1, listId: 5, trackId: 2, nextEntityId: 2 },
      { id: 2, listId: 5, trackId: 1, nextEntityId: 0 },
      { id: 3, listId: 2, trackId: 1, nextEntityId: 0 },
      { id: 4, listId: 1, trackId: 1, nextEntityId: 6, ref: 1 },
      { id: 5, listId: 3, trackId: 3, nextEntityId: 0 },
      { id: 6, listId: 1, trackId: 3, nextEntityId: 0, ref: 1 },
    ],
  })
  if (triggers)
    for (const trigger of ENGINE_3_SCHEMA.match(
      /CREATE TRIGGER trigger_(before|after)_insert_List [\s\S]*?END;/g,
    ) ?? [])
      db.exec(trigger)
  else db.exec('DROP TRIGGER trigger_after_delete_List')
  db.close()
  return dir
}

const op = (edit: RekordboxPlaylistEdit, id = 'e1'): EditOp => ({
  id,
  kind: 'edit',
  edit,
  stamps: {},
})

const at = (dir: string, file: string) => resolve(dir, '../Music', file)

function read<T>(dir: string, fn: (db: NonNullable<ReturnType<typeof openEngineDb>>) => T): T {
  const db = openEngineDb(dir)
  if (!db) throw new Error('library did not open')
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

const names = (nodes: SourceNode[]) => nodes.map((n) => n.name)
const tree = (dir: string) => read(dir, readEngineTree)
const titles = (dir: string, id: string) =>
  read(dir, (db) => readEnginePlaylist(db, dir, id, join(dir, 'art')).map((e) => e.preview?.title))

function raw<T>(dir: string, sql: string): T[] {
  const db = new Database(dbFile(dir), { readonly: true })
  try {
    return db.prepare(sql).all() as T[]
  } finally {
    db.close()
  }
}

function exec(dir: string, sql: string): void {
  const db = new Database(dbFile(dir))
  try {
    db.exec(sql)
  } finally {
    db.close()
  }
}

const RULES = `{"match":"all","rules":[{"col":"album","con":"LIKE","param":"'%Extended%'","v":"2.20.0"}],"rv":2}`

function smartLists(
  dir: string,
  lists: { uuid: string; parent: string; nextPath?: string; nextUuid?: string }[],
): void {
  const db = new Database(dbFile(dir))
  try {
    const insert = db.prepare(
      `INSERT INTO Smartlist (listUuid, title, parentPlaylistPath, nextPlaylistPath, nextListUuid, rules)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    for (const l of lists)
      insert.run(l.uuid, l.uuid, l.parent, l.nextPath ?? '', l.nextUuid ?? '', RULES)
  } finally {
    db.close()
  }
}

const pointers = (dir: string) =>
  raw(
    dir,
    'SELECT listUuid, parentPlaylistPath AS parent, nextPlaylistPath AS nextPath, nextListUuid AS nextUuid FROM Smartlist ORDER BY listUuid',
  )

const refs = (dir: string) =>
  raw(
    dir,
    'SELECT listId, trackId, membershipReference AS ref FROM PlaylistEntity WHERE membershipReference > 0 ORDER BY listId, trackId',
  )

describe.each([
  ['with', true],
  ['without', false],
])('Engine DJ playlist edits on a library %s Engine’s own list triggers', (_label, triggers) => {
  it('creates a playlist at the end of the top level with its tracks in order, and reports what it could not find', async () => {
    const dir = await library(triggers)
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'create',
          parentId: 'root',
          name: 'Session',
          folder: false,
          tracks: [
            { contentId: 'engine:3', paths: [] },
            { paths: [at(dir, 'a.mp3')] },
            { paths: [at(dir, 'missing.mp3')] },
            { paths: [at(dir, 'd.mp3')] },
          ],
        }),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: true,
      outcomes: [
        {
          applied: true,
          createdId: '7',
          report: { added: 2, already: 0, notInCollection: 1, ambiguous: 1 },
        },
      ],
    })
    expect(names(tree(dir))).toEqual(['Bases', 'House', 'Warm up', 'Session'])
    expect(titles(dir, '7')).toEqual(['c', 'a'])
    expect(
      raw(dir, 'SELECT id, nextListId FROM Playlist WHERE parentListId = 0 ORDER BY id'),
    ).toEqual([
      { id: 1, nextListId: 5 },
      { id: 5, nextListId: 6 },
      { id: 6, nextListId: 7 },
      { id: 7, nextListId: 0 },
    ])
  })

  // Each playlist edit reads the whole library to find its tracks: thirty lists of a
  // transfer in one go held Surco still for most of a second.
  it('lets the rest of the app run between playlist edits, and still makes them all at once', async () => {
    const dir = await library(triggers)
    const pause = vi.fn(async () => {})
    const names = ['One', 'Two', 'Three']
    const result = await applyEngineCuesBatch(
      dir,
      names.map((name, i) =>
        op(
          {
            kind: 'create',
            parentId: 'root',
            name,
            folder: false,
            tracks: [{ paths: [at(dir, 'a.mp3')] }],
          },
          `e${i}`,
        ),
      ),
      { ...deps(), pause },
    )
    expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
    const titles = read(dir, (db) =>
      (db.prepare('SELECT title FROM Playlist').all() as { title: string }[]).map((r) => r.title),
    )
    expect(titles).toEqual(expect.arrayContaining(names))
    expect(pause).toHaveBeenCalledTimes(6)
  })

  it('creates a playlist last inside a folder and files its tracks in the folder too, as Engine counts them', async () => {
    const dir = await library(triggers)
    await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'create',
          parentId: '1',
          name: 'Session',
          folder: false,
          tracks: [{ paths: [at(dir, 'a.mp3')] }, { paths: [at(dir, 'b.mp3')] }],
        }),
      ],
      deps(),
    )
    const bases = tree(dir)[0]
    expect(names(bases.children ?? [])).toEqual(['2K', '24', 'Session'])
    expect(refs(dir)).toEqual([
      { listId: 1, trackId: 1, ref: 2 },
      { listId: 1, trackId: 2, ref: 1 },
      { listId: 1, trackId: 3, ref: 1 },
    ])
  })

  // Engine has no folder of its own: a list holding other lists is one. A transfer makes the
  // folder and then the playlists inside it, so the folder is only empty in between.
  it('creates a folder as an empty list and then a playlist inside it, filed in the folder as Engine counts it', async () => {
    const dir = await library(triggers)
    const made = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: 'root', name: 'Sets', folder: true })],
      deps(),
    )
    expect(made).toMatchObject({ ok: true, outcomes: [{ applied: true, createdId: '7' }] })
    await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'create',
          parentId: '7',
          name: 'Viernes',
          folder: false,
          tracks: [{ paths: [at(dir, 'b.mp3')] }],
        }),
      ],
      deps(),
    )
    const sets = tree(dir).find((n) => n.name === 'Sets')
    expect(sets).toMatchObject({ kind: 'folder' })
    expect(names(sets?.children ?? [])).toEqual(['Viernes'])
    expect(refs(dir)).toContainEqual({ listId: 7, trackId: 2, ref: 1 })
  })

  // Taken again, a transfer deletes the folder's playlist and makes it anew inside the folder
  // it made the first time.
  it('makes a playlist again inside a folder whose only playlist was deleted', async () => {
    const dir = await library(triggers)
    await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: 'root', name: 'Sets', folder: true })],
      deps(),
    )
    const viernes = (id: string) =>
      op(
        {
          kind: 'create',
          parentId: '7',
          name: 'Viernes',
          folder: false,
          tracks: [{ paths: [at(dir, 'b.mp3')] }],
        },
        id,
      )
    await applyEngineCuesBatch(dir, [viernes('e2')], deps())
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '8' }, 'e3')], deps())
    const again = await applyEngineCuesBatch(dir, [viernes('e4')], deps())
    expect(again).toMatchObject({ outcomes: [{ applied: true }] })
  })

  it('refuses a list inside a playlist that holds tracks, which would turn them into a folder', async () => {
    const dir = await library(triggers)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: '5', name: 'X', folder: true })],
      deps(),
    )
    expect(result).toMatchObject({ outcomes: [{ applied: false, reason: 'read-only' }] })
  })

  it('creates an empty playlist when no tracks are given and hands back its id', async () => {
    const dir = await library(triggers)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: 'root', name: 'Empty', folder: false })],
      deps(),
    )
    expect(result).toMatchObject({ outcomes: [{ applied: true, createdId: '7' }] })
    expect(tree(dir).at(-1)).toEqual({ id: '7', name: 'Empty', kind: 'playlist', count: 0 })
  })

  it('creates two playlists queued together one after the other, keeping the top level one chain', async () => {
    const dir = await library(triggers)
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({ kind: 'create', parentId: 'root', name: 'One', folder: false }, 'e1'),
        op({ kind: 'create', parentId: 'root', name: 'Two', folder: false }, 'e2'),
        op({ kind: 'create', parentId: 'root', name: 'One', folder: false }, 'e3'),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      outcomes: [
        { applied: true, createdId: '7' },
        { applied: true, createdId: '8' },
        { applied: false, reason: 'bad-name' },
      ],
    })
    expect(names(tree(dir))).toEqual(['Bases', 'House', 'Warm up', 'One', 'Two'])
  })

  it('deletes a playlist in the middle of its level and links its neighbours to each other', async () => {
    const dir = await library(triggers)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'delete', playlistId: '5' })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(names(tree(dir))).toEqual(['Bases', 'Warm up'])
    expect(raw(dir, 'SELECT nextListId FROM Playlist WHERE id = 1')).toEqual([{ nextListId: 6 }])
    expect(raw(dir, 'SELECT id FROM PlaylistEntity WHERE listId = 5')).toEqual([])
  })
})

describe('Engine DJ playlist edits', () => {
  it('deletes a folder with every list in it and the folder’s own track entries', async () => {
    const dir = await library(true)
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '1' })], deps())
    expect(names(tree(dir))).toEqual(['House', 'Warm up'])
    expect(raw(dir, 'SELECT id FROM Playlist ORDER BY id')).toEqual([{ id: 5 }, { id: 6 }])
    expect(raw(dir, 'SELECT DISTINCT listId FROM PlaylistEntity')).toEqual([{ listId: 5 }])
  })

  it('takes a deleted list’s tracks out of the folder count, keeping the ones its sibling still holds', async () => {
    const dir = await library(true)
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '2' })], deps())
    expect(names(tree(dir)[0].children ?? [])).toEqual(['24'])
    expect(refs(dir)).toEqual([{ listId: 1, trackId: 3, ref: 1 }])
  })

  it('deletes an Engine smart list and hands its place to the one before it', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'a', parent: '', nextUuid: 'b' },
      { uuid: 'b', parent: '', nextUuid: 'c' },
      { uuid: 'c', parent: '' },
    ])
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'delete', playlistId: 'engine-smart:b' })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(pointers(dir)).toEqual([
      { listUuid: 'a', parent: '', nextPath: '', nextUuid: 'c' },
      { listUuid: 'c', parent: '', nextPath: '', nextUuid: '' },
    ])
  })

  it('deletes a smart list inside a folder and hands its place to the one before it there', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'a', parent: 'Bases;2K;', nextUuid: 'b' },
      { uuid: 'b', parent: 'Bases;2K;', nextUuid: 'c' },
      { uuid: 'c', parent: 'Bases;2K;' },
      { uuid: 'top', parent: '', nextUuid: 'b' },
    ])
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'delete', playlistId: 'engine-smart:b' })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(pointers(dir)).toEqual([
      { listUuid: 'a', parent: 'Bases;2K;', nextPath: '', nextUuid: 'c' },
      { listUuid: 'c', parent: 'Bases;2K;', nextPath: '', nextUuid: '' },
      { listUuid: 'top', parent: '', nextPath: '', nextUuid: 'b' },
    ])
  })

  it('deletes a smart list whose folder is gone, so a list Engine no longer shows cannot stay stuck in the queue', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'orphan', parent: 'Gone;' },
      { uuid: 'top', parent: '' },
    ])
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'delete', playlistId: 'engine-smart:orphan' })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(pointers(dir)).toEqual([{ listUuid: 'top', parent: '', nextPath: '', nextUuid: '' }])
  })

  it('deletes the smart lists under a deleted Engine folder, as Engine does', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'in-folder', parent: 'Bases;', nextPath: 'Bases;24;' },
      { uuid: 'in-child', parent: 'Bases;2K;' },
      { uuid: 'beside', parent: 'Bases 2;' },
      { uuid: 'top', parent: '' },
    ])
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '1' })], deps())
    expect(pointers(dir)).toEqual([
      { listUuid: 'beside', parent: 'Bases 2;', nextPath: '', nextUuid: '' },
      { listUuid: 'top', parent: '', nextPath: '', nextUuid: '' },
    ])
  })

  it('repoints a smart list at the playlist that followed a deleted one, hidden or not, so it keeps its place', async () => {
    const dir = await library(true)
    exec(
      dir,
      "INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId, isExplicitlyExported) VALUES (7, 'Hidden', 0, 0, 6, 1)",
    )
    smartLists(dir, [
      { uuid: 'first', parent: '', nextUuid: 'second' },
      { uuid: 'second', parent: '', nextPath: 'House;' },
    ])
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '5' })], deps())
    expect(raw(dir, 'SELECT nextListId FROM Playlist WHERE id = 1')).toEqual([{ nextListId: 7 }])
    expect(pointers(dir)).toEqual([
      { listUuid: 'first', parent: '', nextPath: '', nextUuid: 'second' },
      { listUuid: 'second', parent: '', nextPath: 'Hidden;', nextUuid: '' },
    ])
  })

  it('repoints a smart list in front of a deleted last playlist at the first smart list of the end, as Engine does', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'before-last', parent: '', nextPath: 'Warm up;' },
      { uuid: 'end-1', parent: '', nextUuid: 'end-2' },
      { uuid: 'end-2', parent: '' },
    ])
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '6' })], deps())
    expect(pointers(dir)).toEqual([
      { listUuid: 'before-last', parent: '', nextPath: '', nextUuid: 'end-1' },
      { listUuid: 'end-1', parent: '', nextPath: '', nextUuid: 'end-2' },
      { listUuid: 'end-2', parent: '', nextPath: '', nextUuid: '' },
    ])
  })

  it('rewrites smart lists into a new order even when one takes a pointer another still holds, which Engine’s UNIQUE constraint would refuse', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'c', parent: '', nextUuid: 'b' },
      { uuid: 'b', parent: '', nextUuid: 'a' },
      { uuid: 'a', parent: '' },
    ])
    const db = new (await loadSqlJs()).Database(readFileSync(dbFile(dir)))
    rewriteSmartPointers(db, 0, [
      { list: 1 },
      { list: 5 },
      { list: 6 },
      { smart: 'a' },
      { smart: 'b' },
      { smart: 'c' },
    ])
    expect(
      db.exec('SELECT listUuid, nextPlaylistPath, nextListUuid FROM Smartlist ORDER BY listUuid')[0]
        .values,
    ).toEqual([
      ['a', '', 'b'],
      ['b', '', 'c'],
      ['c', '', ''],
    ])
    db.close()
  })

  it('refuses a delete of a smart list in a library older than the measured schema, whose writes nobody has seen', async () => {
    const dir = await library(true)
    smartLists(dir, [{ uuid: 'x-ext', parent: '' }])
    exec(dir, 'UPDATE Information SET schemaVersionMajor = 2')
    const before = readFileSync(dbFile(dir))
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'delete', playlistId: SMART })],
      deps(),
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [{ applied: false, reason: 'read-only' }],
    })
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  it('deletes a playlist in a library older than the measured schema as before, leaving its smart lists as they are', async () => {
    const dir = await library(true)
    smartLists(dir, [
      { uuid: 'in-folder', parent: 'Bases;' },
      { uuid: 'top', parent: '', nextPath: 'House;' },
    ])
    exec(dir, 'UPDATE Information SET schemaVersionMajor = 2')
    await applyEngineCuesBatch(dir, [op({ kind: 'delete', playlistId: '1' })], deps())
    expect(raw(dir, 'SELECT id FROM Playlist ORDER BY id')).toEqual([{ id: 5 }, { id: 6 }])
    expect(pointers(dir)).toEqual([
      { listUuid: 'in-folder', parent: 'Bases;', nextPath: '', nextUuid: '' },
      { listUuid: 'top', parent: '', nextPath: 'House;', nextUuid: '' },
    ])
  })

  it('adds tracks at the end of a playlist, counting the ones already in it', async () => {
    const dir = await library(true)
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'add',
          playlistId: '5',
          tracks: [
            { paths: [at(dir, 'c.mp3')] },
            { contentId: 'engine:1', paths: [] },
            { paths: [at(dir, 'missing.mp3')] },
          ],
        }),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      outcomes: [
        { applied: true, report: { added: 1, already: 1, notInCollection: 1, ambiguous: 0 } },
      ],
    })
    expect(titles(dir, '5')).toEqual(['b', 'a', 'c'])
  })

  // PlaylistEntity is UNIQUE on (listId, databaseUuid, trackId): a second row for the same
  // track would fail the write, so the flag other programs honour changes nothing here. A
  // track named twice in the gesture is one track to Engine, as it is without the flag.
  it('still adds a track once and counts the one the playlist holds as already there when the gesture asks for repeats, since an Engine playlist cannot hold a track twice', async () => {
    const dir = await library(true)
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'add',
          playlistId: '5',
          tracks: [
            { paths: [at(dir, 'c.mp3')] },
            { contentId: 'engine:1', paths: [] },
            { paths: [at(dir, 'c.mp3')] },
          ],
          repeats: true,
        }),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      outcomes: [
        { applied: true, report: { added: 1, already: 1, notInCollection: 0, ambiguous: 0 } },
      ],
    })
    expect(titles(dir, '5')).toEqual(['b', 'a', 'c'])
  })

  it('files tracks added to a list inside a folder in the folder too', async () => {
    const dir = await library(true)
    await applyEngineCuesBatch(
      dir,
      [op({ kind: 'add', playlistId: '3', tracks: [{ paths: [at(dir, 'b.mp3')] }] })],
      deps(),
    )
    expect(titles(dir, '3')).toEqual(['c', 'b'])
    expect(refs(dir)).toEqual([
      { listId: 1, trackId: 1, ref: 1 },
      { listId: 1, trackId: 2, ref: 1 },
      { listId: 1, trackId: 3, ref: 1 },
    ])
  })

  it('writes nothing when every track is already in the playlist, and says why', async () => {
    const dir = await library(true)
    const before = readFileSync(dbFile(dir))
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'add', playlistId: '5', tracks: [{ contentId: 'engine:2', paths: [] }] })],
      deps(),
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [
        {
          applied: false,
          reason: 'nothing-to-add',
          report: { added: 0, already: 1, notInCollection: 0, ambiguous: 0 },
        },
      ],
    })
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  const BREAK = { separator: true as const, paths: [] }
  const LEFT_OUT =
    "Engine DJ: playlist written without separators: a playlist can't hold the same track twice, so the breaks between blocks were left out"

  it('creates a Matching playlist with its blocks back to back, since a break would be one track repeated, which Engine refuses', async () => {
    const dir = await library(true)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyEngineCuesBatch(
        dir,
        [
          op({
            kind: 'create',
            parentId: 'root',
            name: 'Matching',
            folder: false,
            tracks: [
              { paths: [at(dir, 'c.mp3')] },
              BREAK,
              { paths: [at(dir, 'a.mp3')] },
              { paths: [at(dir, 'b.mp3')] },
              BREAK,
              { paths: [at(dir, 'c.mp3')] },
            ],
          }),
        ],
        deps(),
      )
      expect(result).toMatchObject({
        outcomes: [
          {
            applied: true,
            createdId: '7',
            report: { added: 3, already: 0, notInCollection: 0, ambiguous: 0 },
          },
        ],
      })
      expect(titles(dir, '7')).toEqual(['c', 'a', 'b'])
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(LEFT_OUT)
    } finally {
      warn.mockRestore()
    }
  })

  it('says nothing about breaks when a single block, or a break that would only have stood at an edge, comes in', async () => {
    const dir = await library(true)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyEngineCuesBatch(
        dir,
        [
          op(
            {
              kind: 'create',
              parentId: 'root',
              name: 'One block',
              folder: false,
              tracks: [{ paths: [at(dir, 'a.mp3')] }, { paths: [at(dir, 'b.mp3')] }],
            },
            'e1',
          ),
          op(
            {
              kind: 'create',
              parentId: 'root',
              name: 'Gone block',
              folder: false,
              tracks: [{ paths: [at(dir, 'a.mp3')] }, BREAK, { paths: [at(dir, 'missing.mp3')] }],
            },
            'e2',
          ),
        ],
        deps(),
      )
      expect(result).toMatchObject({
        outcomes: [{ applied: true }, { applied: true, report: { added: 1, notInCollection: 1 } }],
      })
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('adds a Matching selection to a playlist without counting its breaks as missing tracks', async () => {
    const dir = await library(true)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyEngineCuesBatch(
        dir,
        [
          op({
            kind: 'add',
            playlistId: '6',
            tracks: [{ paths: [at(dir, 'a.mp3')] }, BREAK, { paths: [at(dir, 'c.mp3')] }],
          }),
        ],
        deps(),
      )
      expect(result).toMatchObject({
        outcomes: [
          { applied: true, report: { added: 2, already: 0, notInCollection: 0, ambiguous: 0 } },
        ],
      })
      expect(titles(dir, '6')).toEqual(['a', 'c'])
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith(LEFT_OUT)
    } finally {
      warn.mockRestore()
    }
  })

  it.each<[string, RekordboxPlaylistEdit, string]>([
    [
      'a name another list at that level has, which Engine’s schema forbids',
      { kind: 'create', parentId: 'root', name: 'House', folder: false },
      'bad-name',
    ],
    ['an empty name', { kind: 'create', parentId: 'root', name: '  ', folder: false }, 'bad-name'],
    [
      'a list inside a parent that is gone',
      { kind: 'create', parentId: '99', name: 'X', folder: false },
      'stale',
    ],
    [
      'a list inside a playlist, which would turn its tracks into a folder',
      { kind: 'create', parentId: '5', name: 'X', folder: false },
      'read-only',
    ],
    [
      'tracks for a playlist that is gone',
      { kind: 'add', playlistId: '99', tracks: [{ contentId: 'engine:1', paths: [] }] },
      'stale',
    ],
    [
      'tracks for a folder',
      { kind: 'add', playlistId: '1', tracks: [{ contentId: 'engine:2', paths: [] }] },
      'read-only',
    ],
    ['a delete of a list that is gone', { kind: 'delete', playlistId: '99' }, 'stale'],
    [
      'a rename, not written to Engine yet',
      { kind: 'rename', playlistId: '5', name: 'X' },
      'read-only',
    ],
    [
      'a move of a list, not written to Engine yet',
      { kind: 'moveNode', playlistId: '5', parentId: 'root', beforeId: null },
      'read-only',
    ],
    [
      'a row taken out of a playlist that does not hold it',
      { kind: 'remove', playlistId: '5', linkIds: ['1', '3'] },
      'stale',
    ],
    [
      'a move before a row the playlist does not hold',
      { kind: 'move', playlistId: '5', linkIds: ['1'], beforeLinkId: '3' },
      'stale',
    ],
    [
      'a reorder that names a row twice',
      { kind: 'reorder', playlistId: '5', linkIds: ['2', '2'] },
      'stale',
    ],
    [
      'a reorder of a playlist that is gone',
      { kind: 'reorder', playlistId: '99', linkIds: ['1'] },
      'stale',
    ],
  ])('refuses %s and leaves the library untouched', async (_what, edit, reason) => {
    const dir = await library(true)
    const before = readFileSync(dbFile(dir))
    const result = await applyEngineCuesBatch(dir, [op(edit)], deps())
    expect(result).toMatchObject({ ok: true, wrote: false, outcomes: [{ applied: false, reason }] })
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  it.each<[string, RekordboxPlaylistEdit]>([
    [
      'tracks added to it',
      { kind: 'add', playlistId: SMART, tracks: [{ contentId: 'engine:1', paths: [] }] },
    ],
    ['a list created inside it', { kind: 'create', parentId: SMART, name: 'X', folder: false }],
    ['its rename', { kind: 'rename', playlistId: SMART, name: 'X' }],
    ['its move', { kind: 'moveNode', playlistId: SMART, parentId: 'root', beforeId: null }],
    ['a row taken out of it', { kind: 'remove', playlistId: SMART, linkIds: ['1'] }],
  ])(
    'refuses %s on an Engine smart list as read-only, since Engine fills it from its rules',
    async (_what, edit) => {
      const dir = await library(true)
      const db = new Database(dbFile(dir))
      db.prepare(
        `INSERT INTO Smartlist (listUuid, title, parentPlaylistPath, nextPlaylistPath, nextListUuid, rules)
       VALUES ('x-ext', 'Extended', '', '', '', ?)`,
      ).run(
        `{"match":"all","rules":[{"col":"album","con":"LIKE","param":"'%Extended%'","v":"2.20.0"}],"rv":2}`,
      )
      db.close()
      const before = readFileSync(dbFile(dir))
      const result = await applyEngineCuesBatch(dir, [op(edit)], deps())
      expect(result).toMatchObject({
        ok: true,
        wrote: false,
        outcomes: [{ applied: false, reason: 'read-only' }],
      })
      expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
    },
  )

  const STAMP = '2026-12-18 23:30:00'
  const atStamp = () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-18T23:30:00Z'))
  }
  const edited = (dir: string) =>
    raw(dir, 'SELECT id, lastEditTime FROM Playlist WHERE lastEditTime IS NOT NULL ORDER BY id')
  const chain = (dir: string, list: number) =>
    raw(
      dir,
      `SELECT id, nextEntityId AS next FROM PlaylistEntity WHERE listId = ${list} ORDER BY id`,
    )
  const withC = (dir: string) =>
    exec(
      dir,
      `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference)
         VALUES (8, 5, 3, 'fixture-uuid', 0, 0);
       UPDATE PlaylistEntity SET nextEntityId = 8 WHERE id = 2`,
    )

  it('takes a track out of an Engine playlist and out of the folders above when no other list there holds it', async () => {
    const dir = await library(true)
    exec(
      dir,
      `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference)
         VALUES (7, 3, 1, 'fixture-uuid', 5, 0);
       UPDATE PlaylistEntity SET membershipReference = 2 WHERE id = 4`,
    )
    atStamp()
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({ kind: 'remove', playlistId: '2', linkIds: ['3'] }),
        op({ kind: 'remove', playlistId: '3', linkIds: ['5'] }, 'e2'),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: true,
      outcomes: [{ applied: true }, { applied: true }],
    })
    expect(titles(dir, '2')).toEqual([])
    expect(titles(dir, '3')).toEqual(['a'])
    expect(chain(dir, 3)).toEqual([{ id: 7, next: 0 }])
    expect(refs(dir)).toEqual([{ listId: 1, trackId: 1, ref: 1 }])
    expect(raw(dir, 'SELECT trackId FROM PlaylistEntity WHERE listId = 1')).toEqual([
      { trackId: 1 },
    ])
    expect(edited(dir)).toEqual([
      { id: 2, lastEditTime: STAMP },
      { id: 3, lastEditTime: STAMP },
    ])
  })

  it('reorders an Engine playlist by relinking nextEntityId only', async () => {
    const dir = await library(true)
    withC(dir)
    atStamp()
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'reorder', playlistId: '5', linkIds: ['8', '1'] })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true, outcomes: [{ applied: true }] })
    expect(titles(dir, '5')).toEqual(['c', 'b', 'a'])
    expect(chain(dir, 5)).toEqual([
      { id: 1, next: 2 },
      { id: 2, next: 0 },
      { id: 8, next: 1 },
    ])
    expect(edited(dir)).toEqual([{ id: 5, lastEditTime: STAMP }])
  })

  // The list sends every row it read, the ones with no file too: a reorder naming only the
  // rows with a file would send the others to the end of the DJ's playlist.
  it('keeps a row with no file in its place when the playlist is reordered', async () => {
    const dir = await library(true)
    withC(dir)
    exec(
      dir,
      `UPDATE Track SET path = NULL WHERE id = 3;
       UPDATE PlaylistEntity SET nextEntityId = 8 WHERE id = 1;
       UPDATE PlaylistEntity SET nextEntityId = 2 WHERE id = 8;
       UPDATE PlaylistEntity SET nextEntityId = 0 WHERE id = 2`,
    )
    const rowsOf = () => read(dir, (db) => readEnginePlaylist(db, dir, '5', join(dir, 'art')))
    const before = rowsOf()
    expect(before.map((e) => e.preview?.title ?? null)).toEqual(['b', null, 'a'])
    const [b, gone, a] = before.map((e) => e.linkId ?? '')
    await applyEngineCuesBatch(
      dir,
      [
        op({
          kind: 'reorder',
          playlistId: '5',
          linkIds: [a, gone, b].filter((id) => id !== ''),
        }),
      ],
      deps(),
    )
    expect(rowsOf().map((e) => e.preview?.title ?? null)).toEqual(['a', null, 'b'])
  })

  it.each<RekordboxPlaylistEdit>([
    { kind: 'move', playlistId: '5', linkIds: ['2'], beforeLinkId: '8' },
    { kind: 'move', playlistId: '5', linkIds: ['1', '2'], beforeLinkId: '2' },
    { kind: 'reorder', playlistId: '5', linkIds: ['1', '2'] },
    { kind: 'remove', playlistId: '5', linkIds: [] },
  ])(
    'leaves Engine DJ open and the library untouched for a $kind that changes nothing',
    async (edit) => {
      const dir = await library(true)
      withC(dir)
      const before = readFileSync(dbFile(dir))
      const asked = deps()
      const result = await applyEngineCuesBatch(dir, [op(edit)], asked)
      expect(result).toEqual({
        ok: true,
        wrote: false,
        outcomes: [{ id: 'e1', applied: true, notices: [] }],
      })
      expect(asked.ensureClosed).not.toHaveBeenCalled()
      expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
    },
  )

  // Each edit of a batch is tried alone against the library as it was, so a drag back to
  // where a row stood looks like no change unless the drag before it is counted.
  it('writes a drag back to its place after a drag away in the same batch, so the playlist ends as the DJ left it', async () => {
    const dir = await library(true)
    withC(dir)
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({ kind: 'move', playlistId: '5', linkIds: ['1'], beforeLinkId: null }),
        op({ kind: 'move', playlistId: '5', linkIds: ['1'], beforeLinkId: '2' }, 'e2'),
      ],
      deps(),
    )
    expect(result).toMatchObject({
      ok: true,
      outcomes: [
        { id: 'e1', applied: true },
        { id: 'e2', applied: true },
      ],
    })
    expect(titles(dir, '5')).toEqual(['b', 'a', 'c'])
  })

  // Engine files the tracks of every list inside a list in it too, hidden lists included, with
  // membershipReference counting them. A list whose lists inside are all hidden shows as a
  // playlist: its own rows are its tracks, but rows counted for a hidden list are a folder's.
  it('reorders a playlist whose only lists inside are hidden and hold nothing, since its rows are all its own', async () => {
    const dir = await library(true)
    withC(dir)
    exec(
      dir,
      `INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId, isExplicitlyExported)
         VALUES (9, 'Hidden', 5, 0, 0, 1)`,
    )
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'reorder', playlistId: '5', linkIds: ['8', '1'] })],
      deps(),
    )
    expect(result).toMatchObject({ wrote: true, outcomes: [{ applied: true }] })
    expect(titles(dir, '5')).toEqual(['c', 'b', 'a'])
  })

  it('refuses to take rows out of a playlist that holds tracks counted for a hidden list inside it', async () => {
    const dir = await library(true)
    exec(
      dir,
      `INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId, isExplicitlyExported)
         VALUES (9, 'Hidden', 5, 0, 0, 1);
       INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference)
         VALUES (10, 9, 3, 'fixture-uuid', 0, 0), (11, 5, 3, 'fixture-uuid', 0, 1);
       UPDATE PlaylistEntity SET nextEntityId = 11 WHERE id = 2`,
    )
    const before = readFileSync(dbFile(dir))
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'remove', playlistId: '5', linkIds: ['1'] })],
      deps(),
    )
    expect(result).toMatchObject({
      wrote: false,
      outcomes: [{ applied: false, reason: 'read-only' }],
    })
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  it('leaves Engine DJ open for a move that changes nothing, batched with an edit of the same playlist that is refused', async () => {
    const dir = await library(true)
    withC(dir)
    const before = readFileSync(dbFile(dir))
    const asked = deps()
    const result = await applyEngineCuesBatch(
      dir,
      [
        op({ kind: 'move', playlistId: '5', linkIds: ['2'], beforeLinkId: '8' }),
        op({ kind: 'add', playlistId: '5', tracks: [{ contentId: 'engine:1', paths: [] }] }, 'e2'),
      ],
      asked,
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [
        { id: 'e1', applied: true },
        { id: 'e2', applied: false, reason: 'nothing-to-add' },
      ],
    })
    expect(asked.ensureClosed).not.toHaveBeenCalled()
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  const hiddenUnder = (dir: string, parent: number) =>
    exec(
      dir,
      `INSERT INTO Playlist (id, title, parentListId, isPersisted, nextListId, isExplicitlyExported)
         VALUES (9, 'Hidden', ${parent}, 0, 0, 1)`,
    )

  it('adds tracks to a playlist whose only list inside is hidden and holds nothing, as the tree shows it a playlist', async () => {
    const dir = await library(true)
    hiddenUnder(dir, 5)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'add', playlistId: '5', tracks: [{ contentId: 'engine:3', paths: [] }] })],
      deps(),
    )
    expect(result).toMatchObject({ wrote: true, outcomes: [{ applied: true }] })
    expect(titles(dir, '5')).toEqual(['b', 'a', 'c'])
  })

  it('refuses tracks for a playlist that holds tracks counted for a hidden list inside it', async () => {
    const dir = await library(true)
    hiddenUnder(dir, 5)
    exec(
      dir,
      `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference)
         VALUES (10, 9, 3, 'fixture-uuid', 0, 0), (11, 5, 3, 'fixture-uuid', 0, 1);
       UPDATE PlaylistEntity SET nextEntityId = 11 WHERE id = 2`,
    )
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'add', playlistId: '5', tracks: [{ contentId: 'engine:4', paths: [] }] })],
      deps(),
    )
    expect(result).toMatchObject({
      wrote: false,
      outcomes: [{ applied: false, reason: 'read-only' }],
    })
  })

  it('refuses a list inside a playlist with tracks whose only list inside is hidden, which would turn its tracks into a folder', async () => {
    const dir = await library(true)
    hiddenUnder(dir, 5)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: '5', name: 'X', folder: false })],
      deps(),
    )
    expect(result).toMatchObject({
      wrote: false,
      outcomes: [{ applied: false, reason: 'read-only' }],
    })
  })

  it('creates a list inside an empty list whose only list inside is hidden, a folder still waiting for what goes in it', async () => {
    const dir = await library(true)
    hiddenUnder(dir, 6)
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: '6', name: 'X', folder: false })],
      deps(),
    )
    expect(result).toMatchObject({ wrote: true, outcomes: [{ applied: true }] })
  })

  it('moves rows before another row', async () => {
    const dir = await library(true)
    withC(dir)
    await applyEngineCuesBatch(
      dir,
      [op({ kind: 'move', playlistId: '5', linkIds: ['1'], beforeLinkId: '8' })],
      deps(),
    )
    expect(titles(dir, '5')).toEqual(['a', 'b', 'c'])
    await applyEngineCuesBatch(
      dir,
      [op({ kind: 'move', playlistId: '5', linkIds: ['2', '1'], beforeLinkId: null })],
      deps(),
    )
    expect(titles(dir, '5')).toEqual(['c', 'a', 'b'])
  })

  it.each<RekordboxPlaylistEdit>([
    { kind: 'remove', playlistId: '1', linkIds: ['4'] },
    { kind: 'reorder', playlistId: '1', linkIds: ['6', '4'] },
    { kind: 'move', playlistId: '1', linkIds: ['6'], beforeLinkId: '4' },
  ])(
    "refuses to reorder or take tracks out of an Engine folder, whose rows are its lists' ($kind)",
    async (edit) => {
      const dir = await library(true)
      const before = readFileSync(dbFile(dir))
      const result = await applyEngineCuesBatch(dir, [op(edit)], deps())
      expect(result).toMatchObject({
        wrote: false,
        outcomes: [{ applied: false, reason: 'read-only' }],
      })
      expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
    },
  )

  it.each<RekordboxPlaylistEdit>([
    { kind: 'remove', playlistId: '5', linkIds: ['1'] },
    { kind: 'reorder', playlistId: '5', linkIds: ['2'] },
    { kind: 'move', playlistId: '5', linkIds: ['2'], beforeLinkId: '1' },
  ])(
    'refuses $kind on a playlist in a library older than the measured schema, whose writes nobody has seen',
    async (edit) => {
      const dir = await library(true)
      exec(dir, 'UPDATE Information SET schemaVersionMajor = 2')
      const before = readFileSync(dbFile(dir))
      const result = await applyEngineCuesBatch(dir, [op(edit)], deps())
      expect(result).toMatchObject({
        wrote: false,
        outcomes: [{ applied: false, reason: 'read-only' }],
      })
      expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
    },
  )

  it('keeps the edit waiting and the library untouched while Engine DJ is open', async () => {
    const dir = await library(true)
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const before = readFileSync(dbFile(dir))
    const result = await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: 'root', name: 'Session', folder: false })],
      deps(),
    )
    expect(result).toEqual({ ok: false, reason: 'rekordbox-running' })
    expect(readFileSync(dbFile(dir)).equals(before)).toBe(true)
  })

  it('stamps a new Engine playlist with UTC time, as Engine itself does', async () => {
    const dir = await library(true)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-18T23:30:00Z'))
    await applyEngineCuesBatch(
      dir,
      [op({ kind: 'create', parentId: 'root', name: 'Session', folder: false })],
      deps(),
    )
    expect(raw(dir, "SELECT lastEditTime FROM Playlist WHERE title = 'Session'")).toEqual([
      { lastEditTime: '2026-12-18 23:30:00' },
    ])
  })
})
