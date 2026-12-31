import { copyFileSync } from 'node:fs'
import { access, chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import initSqlJs, { type SqlJsStatic } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import { isEngineDjRunning } from './engineProcess'
import { unlistEngineReports } from './engineUnlist'

import { backupOf } from './libraryBackups'
import { renameWithRetry } from './renameRetry'

async function unlistOutcomes(...args: Parameters<typeof unlistEngineReports>) {
  return (await unlistEngineReports(...args)).map((r) => r.outcome)
}

vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('./renameRetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./renameRetry')>()
  return { ...actual, renameWithRetry: vi.fn(actual.renameWithRetry) }
})

let SQL: SqlJsStatic
beforeAll(async () => {
  const require = createRequire(import.meta.url)
  const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
  SQL = await initSqlJs({
    wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  })
})

const UUID = 'db-uuid'

interface Library {
  dir: string
  dbPath: string
  file: (name: string) => string
}

// Tracks 1..6 are a..f. Each list is an array of track ids in order, linked the way
// Engine does it: every entity names the next one, 0 ends the list.
async function library(lists: number[][]): Promise<Library> {
  const root = await mkdtemp(join(tmpdir(), 'surco-engine-unlist-'))
  const dir = join(root, 'Engine Library')
  const music = join(root, 'music')
  await mkdir(join(dir, 'Database2'), { recursive: true })
  await mkdir(music)
  const db = new SQL.Database()
  db.exec(ENGINE_3_SCHEMA)
  db.run(`INSERT INTO Information (uuid, schemaVersionMajor) VALUES (?, 3)`, [UUID])
  for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
    await writeFile(join(music, `${name}.aiff`), Buffer.alloc(10))
    db.run(`INSERT INTO Track (path, filename, fileType) VALUES (?, ?, 'aiff')`, [
      `../music/${name}.aiff`,
      `${name}.aiff`,
    ])
  }
  db.run(`UPDATE PerformanceData SET quickCues = X'0102' WHERE trackId = 2`)
  let entityId = 1
  for (const [i, tracks] of lists.entries()) {
    db.run(
      `INSERT INTO Playlist (title, parentListId, isPersisted, nextListId) VALUES (?, 0, 1, 0)`,
      [`L${i + 1}`],
    )
    for (const [k, trackId] of tracks.entries())
      db.run(
        `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (?, ?, ?, ?, ?, 0)`,
        [entityId + k, i + 1, trackId, UUID, k === tracks.length - 1 ? 0 : entityId + k + 1],
      )
    entityId += tracks.length
  }
  const dbPath = join(dir, 'Database2', 'm.db')
  await writeFile(dbPath, db.export())
  db.close()
  return { dir, dbPath, file: (name) => join(music, `${name}.aiff`) }
}

async function rows(dbPath: string, sql: string): Promise<unknown[][]> {
  const db = new SQL.Database(await readFile(dbPath))
  const values = db.exec(sql)[0]?.values ?? []
  db.close()
  return values
}

// Follows the links from the entity nobody points at, so a broken chain shows up as a
// shorter or looping walk.
async function walk(dbPath: string, list: number): Promise<number[]> {
  const entities = (
    await rows(
      dbPath,
      `SELECT id, trackId, nextEntityId FROM PlaylistEntity WHERE listId = ${list}`,
    )
  ).map(([id, trackId, next]) => ({ id: Number(id), trackId: Number(trackId), next: Number(next) }))
  if (entities.length === 0) return []
  const pointed = new Set(entities.map((e) => e.next))
  const heads = entities.filter((e) => !pointed.has(e.id))
  expect(heads).toHaveLength(1)
  const tracks: number[] = []
  let at = heads[0]
  for (let i = 0; at && i <= entities.length; i++) {
    tracks.push(at.trackId)
    const next = at.next
    at = entities.find((e) => e.id === next) as (typeof entities)[number]
  }
  expect(tracks).toHaveLength(entities.length)
  return tracks
}

// What Engine leaves as it quits or crashes: m.db and a -wal with frames still in it, as
// they stood before its connection closed (closing cleanly would have folded the -wal).
function quitLeavingWal(dbPath: string, sql: string) {
  const engine = new Database(dbPath)
  engine.pragma('journal_mode = WAL')
  engine.pragma('wal_autocheckpoint = 0')
  engine.exec(sql)
  copyFileSync(dbPath, `${dbPath}.crash`)
  copyFileSync(`${dbPath}-wal`, `${dbPath}-wal.crash`)
  engine.close()
  copyFileSync(`${dbPath}.crash`, dbPath)
  copyFileSync(`${dbPath}-wal.crash`, `${dbPath}-wal`)
}

beforeEach(() => vi.mocked(isEngineDjRunning).mockResolvedValue(false))

describe('unlistEngineReports', () => {
  it('takes a track from the middle of a list and links its neighbours', async () => {
    const lib = await library([[1, 2, 3]])
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['unlisted'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
  })

  it('keeps the Track row and its performance data, so the history that names its id stays valid', async () => {
    const lib = await library([[1, 2, 3]])
    await unlistOutcomes(lib.dir, [lib.file('b')])
    expect(await rows(lib.dbPath, `SELECT id FROM Track ORDER BY id`)).toHaveLength(6)
    expect(
      await rows(lib.dbPath, `SELECT quickCues FROM PerformanceData WHERE trackId = 2`),
    ).toEqual([[new Uint8Array([1, 2])]])
  })

  it('relinks when the track heads a list', async () => {
    const lib = await library([[2, 1, 3]])
    await unlistOutcomes(lib.dir, [lib.file('b')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
  })

  it('ends the list at the previous track when the track was last', async () => {
    const lib = await library([[1, 3, 2]])
    await unlistOutcomes(lib.dir, [lib.file('b')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
  })

  it('leaves an empty list when the track was the only one', async () => {
    const lib = await library([[2]])
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['unlisted'])
    expect(await walk(lib.dbPath, 1)).toEqual([])
  })

  it('takes the track out of every list that holds it and leaves the others alone', async () => {
    const lib = await library([
      [1, 2, 3],
      [2, 4],
      [5, 6],
    ])
    await unlistOutcomes(lib.dir, [lib.file('b')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
    expect(await walk(lib.dbPath, 2)).toEqual([4])
    expect(await walk(lib.dbPath, 3)).toEqual([5, 6])
  })

  it('keeps the chain when two requested tracks are neighbours in one list', async () => {
    const lib = await library([[1, 2, 3, 4]])
    await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('c')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 4])
  })

  it('keeps the chain when the neighbours are requested in the opposite order', async () => {
    const lib = await library([[1, 2, 3, 4]])
    await unlistOutcomes(lib.dir, [lib.file('c'), lib.file('b')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 4])
  })

  it('links the neighbours itself when the database has no delete trigger', async () => {
    const lib = await library([[1, 2, 3, 4, 5]])
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.run('DROP TRIGGER trigger_before_delete_PlaylistEntity')
    await writeFile(lib.dbPath, db.export())
    db.close()
    await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('d'), lib.file('c')])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 5])
  })

  it('answers every copy of a path given twice with the same outcome', async () => {
    const lib = await library([[1, 2, 3]])
    expect(await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('b')])).toEqual([
      'unlisted',
      'unlisted',
    ])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
  })

  // Two spellings the first pass told apart can still land on one Track row, and a second
  // delete of the same playlist entry would fail the whole batch.
  it('takes a track out once when two spellings of its file reach the same row', async () => {
    const lib = await library([[1, 2, 3]])
    const linked = '/links/Cafe\u0301/b.aiff'
    const realPath = (p: string) => (p === linked.normalize('NFC') ? lib.file('b') : p)
    expect(await unlistOutcomes(lib.dir, [linked, lib.file('b')], { realPath })).toEqual([
      'unlisted',
      'unlisted',
    ])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
  })

  it('reports a track the library does not have as none, without asking whether Engine is open', async () => {
    const lib = await library([[1, 2]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    expect(await unlistOutcomes(lib.dir, [join(lib.dir, '..', 'music', 'zzz.aiff')])).toEqual([
      'none',
    ])
    await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
  })

  it('reports a track in no list as unlisted without writing, even with Engine open', async () => {
    const lib = await library([[1, 2]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const before = await readFile(lib.dbPath)
    expect(await unlistOutcomes(lib.dir, [lib.file('f')])).toEqual(['unlisted'])
    expect(await readFile(lib.dbPath)).toEqual(before)
    await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
  })

  it('skips while Engine DJ is open and writes nothing', async () => {
    const lib = await library([[1, 2, 3]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['skipped'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2, 3])
    await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
  })

  it('skips when Engine DJ opens after the rows were read', async () => {
    const lib = await library([[1, 2, 3]])
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(false).mockResolvedValue(true)
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['skipped'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2, 3])
  })

  it('takes the session copy, then the backup, before writing', async () => {
    const lib = await library([[1, 2, 3]])
    const sessionBackup = vi.fn(async () => {
      await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
    })
    await unlistOutcomes(lib.dir, [lib.file('b')], { sessionBackup })
    expect(sessionBackup).toHaveBeenCalledWith(lib.dbPath)
    expect(await walk(backupOf(lib.dbPath, 'backup'), 1)).toEqual([1, 2, 3])
  })

  it('skips and writes nothing when the session backup fails', async () => {
    const lib = await library([[1, 2, 3]])
    const outcomes = await unlistOutcomes(lib.dir, [lib.file('b')], {
      sessionBackup: async () => Promise.reject(new Error('disk full')),
    })
    expect(outcomes).toEqual(['skipped'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2, 3])
  })

  it('writes through a temporary file and fails, leaving the library as it was, when the swap fails', async () => {
    const lib = await library([[1, 2, 3]])
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('EPERM'))
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['failed'])
    expect(vi.mocked(renameWithRetry)).toHaveBeenCalledWith(`${lib.dbPath}.surco-tmp`, lib.dbPath)
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2, 3])
    expect(await readdir(join(lib.dir, 'Database2'))).not.toContain('m.db.surco-tmp')
  })

  it('fails for a file that two rows point at, rather than guess', async () => {
    const lib = await library([[1, 2, 3]])
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.run(
      `INSERT INTO Track (path, filename, fileType) VALUES ('../music/./b.aiff', 'b.aiff', 'aiff')`,
    )
    await writeFile(lib.dbPath, db.export())
    db.close()
    expect(await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('c')])).toEqual([
      'failed',
      'unlisted',
    ])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2])
  })

  it('fails when the library cannot be read', async () => {
    const lib = await library([[1, 2, 3]])
    await writeFile(lib.dbPath, 'not a database')
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['failed'])
  })

  it('replaces a read-only backup left by an earlier write', async () => {
    const lib = await library([[1, 2, 3]])
    await unlistOutcomes(lib.dir, [lib.file('a')])
    await chmod(backupOf(lib.dbPath, 'backup'), 0o444)
    expect(await unlistOutcomes(lib.dir, [lib.file('b')])).toEqual(['unlisted'])
  })
})

describe('unlistEngineReports with a way to ask for Engine DJ to close', () => {
  it('asks before reading even for files it will not write, since the newest rows may sit in a WAL the read does not see', async () => {
    const lib = await library([[1, 2]])
    const ensureClosed = vi.fn(async () => {
      await writeFile(lib.dbPath, 'not a database')
      return true
    })
    expect(
      await unlistOutcomes(lib.dir, [join(lib.dir, '..', 'music', 'zzz.aiff')], {
        ensureClosed,
      }),
    ).toEqual(['failed'])
    expect(ensureClosed).toHaveBeenCalledTimes(1)
  })

  it('still answers none or unlisted with Engine open when no way to ask is given, since nothing needs writing', async () => {
    const lib = await library([[1, 2]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    expect(
      await unlistOutcomes(lib.dir, [join(lib.dir, '..', 'music', 'zzz.aiff'), lib.file('f')]),
    ).toEqual(['none', 'unlisted'])
  })

  it('asks once when a file needs writing and writes after the answer', async () => {
    const lib = await library([[1, 2, 3]])
    const ensureClosed = vi.fn(async () => true)
    expect(await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('c')], { ensureClosed })).toEqual(
      ['unlisted', 'unlisted'],
    )
    expect(ensureClosed).toHaveBeenCalledTimes(1)
    expect(await walk(lib.dbPath, 1)).toEqual([1])
  })

  // Engine writes its -wal as it quits and can leave it there. Read as "Engine is open",
  // that -wal failed the write right after the DJ closed Engine at Surco's request.
  it('writes after Engine quits at the request, keeping what Engine left in its journal', async () => {
    const lib = await library([[1, 2, 3]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const ensureClosed = vi.fn(async () => {
      vi.mocked(isEngineDjRunning).mockResolvedValue(false)
      quitLeavingWal(lib.dbPath, "UPDATE Track SET title = 'Saved on quit' WHERE id = 1")
      return true
    })
    expect(await unlistOutcomes(lib.dir, [lib.file('b')], { ensureClosed })).toEqual(['unlisted'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
    expect(await rows(lib.dbPath, 'SELECT title FROM Track WHERE id = 1')).toEqual([
      ['Saved on quit'],
    ])
  })

  it('skips and writes nothing when the user declines', async () => {
    const lib = await library([[1, 2, 3]])
    expect(
      await unlistEngineReports(lib.dir, [lib.file('b')], { ensureClosed: async () => false }),
    ).toEqual([{ outcome: 'skipped', reason: 'engine-running' }])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 2, 3])
  })
})

describe('unlistEngineReports', () => {
  it('says which file was written and which only had no list', async () => {
    const lib = await library([[1, 2]])
    expect(await unlistEngineReports(lib.dir, [lib.file('a'), lib.file('f')])).toEqual([
      { outcome: 'unlisted', wrote: true },
      { outcome: 'unlisted' },
    ])
  })

  it('names ambiguous for a file two rows point at, and backup-failed for a failed session copy', async () => {
    const lib = await library([[1, 2, 3]])
    expect(
      await unlistEngineReports(lib.dir, [lib.file('b')], {
        sessionBackup: async () => Promise.reject(new Error('disk full')),
      }),
    ).toEqual([{ outcome: 'skipped', reason: 'backup-failed' }])
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.run(
      `INSERT INTO Track (path, filename, fileType) VALUES ('../music/./b.aiff', 'b.aiff', 'aiff')`,
    )
    await writeFile(lib.dbPath, db.export())
    db.close()
    expect(await unlistEngineReports(lib.dir, [lib.file('b')])).toEqual([
      { outcome: 'failed', reason: 'ambiguous' },
    ])
  })
})

describe('unlistEngineReports taking the tracks out of the collection', () => {
  it('drops the row of a track in playlists and of one in none, and leaves the rest', async () => {
    const lib = await library([[1, 2, 3]])
    expect(
      await unlistOutcomes(lib.dir, [lib.file('b'), lib.file('e'), '/nowhere/z.aiff'], {
        drop: true,
      }),
    ).toEqual(['removed', 'removed', 'none'])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
    expect(await rows(lib.dbPath, 'SELECT id FROM Track ORDER BY id')).toEqual([[1], [3], [4], [6]])
    expect(await rows(lib.dbPath, 'SELECT count(*) FROM PerformanceData')).toEqual([[4]])
  })

  it('leaves the row alone while Engine DJ is open', async () => {
    const lib = await library([[1, 2, 3]])
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    expect(await unlistOutcomes(lib.dir, [lib.file('b')], { drop: true })).toEqual(['skipped'])
    expect(await rows(lib.dbPath, 'SELECT count(*) FROM Track')).toEqual([[6]])
  })
})
