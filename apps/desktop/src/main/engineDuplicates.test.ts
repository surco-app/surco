import { mkdirSync } from 'node:fs'
import { access, chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import initSqlJs, { type SqlJsStatic } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PairMeasure } from './duplicateReplace'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import { decodeQuickCues, inflateEngineBlob } from './engineBlobs'
import { replaceEngineDuplicates } from './engineDuplicates'
import { openingEngineDuringTheWait } from './engineLateOpen.fixture'
import { analysedTrack } from './enginePerformanceFixture'
import { isEngineDjRunning } from './engineProcess'
import { backupOf } from './libraryBackups'
import { renameWithRetry } from './renameRetry'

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
  from: string
  to: string
}

// Lists as Engine keeps them: each entity names the next one, 0 ends the list.
// A: [from, x]   B: [to, from, x]   C: [from, to]
async function library(withTo = true): Promise<Library> {
  const root = await mkdtemp(join(tmpdir(), 'surco-engine-dup-'))
  const dir = join(root, 'Engine Library')
  const music = join(root, 'music')
  await mkdir(join(dir, 'Database2'), { recursive: true })
  await mkdir(music)
  await writeFile(join(music, 'from.aiff'), Buffer.alloc(10))
  await writeFile(join(music, 'to.aiff'), Buffer.alloc(20))
  const db = new SQL.Database()
  db.exec(ENGINE_3_SCHEMA)
  db.run(`INSERT INTO Information (uuid, schemaVersionMajor) VALUES (?, 3)`, [UUID])
  const track = (path: string) =>
    db.run(`INSERT INTO Track (path, filename, fileType) VALUES (?, ?, 'aiff')`, [
      path,
      path.split('/').pop() as string,
    ])
  track('../music/from.aiff')
  track(withTo ? '../music/to.aiff' : '../music/elsewhere.aiff')
  track('../music/x.aiff')
  db.run(`UPDATE PerformanceData SET quickCues = X'0102' WHERE trackId = 1`)
  for (const title of ['A', 'B', 'C'])
    db.run(
      `INSERT INTO Playlist (title, parentListId, isPersisted, nextListId) VALUES (?, 0, 1, 0)`,
      [title],
    )
  const entity = (id: number, list: number, trackId: number, next: number) =>
    db.run(
      `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (?, ?, ?, ?, ?, 0)`,
      [id, list, trackId, UUID, next],
    )
  entity(1, 1, 1, 2)
  entity(2, 1, 3, 0)
  entity(3, 2, 2, 4)
  entity(4, 2, 1, 5)
  entity(5, 2, 3, 0)
  entity(6, 3, 1, 7)
  entity(7, 3, 2, 0)
  const dbPath = join(dir, 'Database2', 'm.db')
  await writeFile(dbPath, db.export())
  db.close()
  return { dir, dbPath, from: join(music, 'from.aiff'), to: join(music, 'to.aiff') }
}

async function change(dbPath: string, sql: string): Promise<void> {
  const db = new SQL.Database(await readFile(dbPath))
  db.exec(sql)
  await writeFile(dbPath, db.export())
  db.close()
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

beforeEach(() => vi.mocked(isEngineDjRunning).mockResolvedValue(false))

describe('replaceEngineDuplicates with both copies in the library', () => {
  it('points the entries at the kept copy and drops the ones whose list already has it', async () => {
    const lib = await library()
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(r).toEqual({ written: true, outcome: 'replaced' })
    expect(await walk(lib.dbPath, 1)).toEqual([2, 3])
    expect(await walk(lib.dbPath, 2)).toEqual([2, 3])
    expect(await walk(lib.dbPath, 3)).toEqual([2])
    expect(await rows(lib.dbPath, 'SELECT id FROM PlaylistEntity ORDER BY id')).toEqual([
      [1],
      [2],
      [3],
      [5],
      [7],
    ])
  })

  // Each resolve pays an lstat per path component, on a NAS library too: resolving every
  // row for both copies of every pair grew with library size times the pairs replaced.
  it('resolves only the rows that share a file name with the pair', async () => {
    const lib = await library()
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return p
    }
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }], {
      realPath,
    })
    expect(r).toEqual({ written: true, outcome: 'replaced' })
    expect(resolved.filter((p) => p.endsWith('x.aiff'))).toEqual([])
  })

  it('leaves the entries that belong to another database of the library alone', async () => {
    const lib = await library()
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.run(
      `INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (10, 3, 1, 'other', 0, 0), (11, 1, 2, 'other', 0, 0)`,
    )
    await writeFile(lib.dbPath, db.export())
    db.close()
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(
      await rows(
        lib.dbPath,
        `SELECT id, trackId FROM PlaylistEntity WHERE databaseUuid = 'other' ORDER BY id`,
      ),
    ).toEqual([
      [10, 1],
      [11, 2],
    ])
    expect(await rows(lib.dbPath, 'SELECT trackId FROM PlaylistEntity WHERE id = 1')).toEqual([[2]])
  })

  // What Engine DJ 4 itself changes on «Remove from Collection», compared before and after: a
  // row left behind keeps showing in the collection as the duplicate the DJ just removed.
  it('takes the removed copy out of the collection with its performance data and prepare entry', async () => {
    const lib = await library()
    await change(
      lib.dbPath,
      'INSERT INTO PreparelistEntity (trackId, trackNumber) VALUES (1, 1), (3, 2)',
    )
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(await rows(lib.dbPath, 'SELECT id, path FROM Track ORDER BY id')).toEqual([
      [2, '../music/to.aiff'],
      [3, '../music/x.aiff'],
    ])
    expect(await rows(lib.dbPath, 'SELECT trackId FROM PerformanceData ORDER BY trackId')).toEqual([
      [2],
      [3],
    ])
    expect(await rows(lib.dbPath, 'SELECT trackId FROM PreparelistEntity')).toEqual([[3]])
  })

  // The case of a copy in no playlist: nothing else in the library changes.
  it('takes out a removed copy that is in no playlist', async () => {
    const lib = await library()
    await change(lib.dbPath, 'DELETE FROM PlaylistEntity')
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(r).toEqual({ written: true, outcome: 'replaced' })
    expect(await rows(lib.dbPath, 'SELECT id FROM Track ORDER BY id')).toEqual([[2], [3]])
  })

  it('takes the cover only the removed copy had and leaves the one it shared', async () => {
    const lib = await library()
    await change(
      lib.dbPath,
      `INSERT INTO AlbumArt (id, hash) VALUES (7, 'own'), (8, 'shared');
       UPDATE Track SET albumArtId = 7 WHERE id = 1;
       UPDATE Track SET albumArtId = 8 WHERE id IN (2, 3)`,
    )
    const x = join(dirname(lib.from), 'x.aiff')
    await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to },
      { from: x, to: lib.to },
    ])
    expect(await rows(lib.dbPath, 'SELECT id FROM AlbumArt')).toEqual([[8]])
  })

  it('stamps only the playlists the removed copy was in, in UTC as Engine does', async () => {
    const lib = await library()
    await change(
      lib.dbPath,
      `INSERT INTO Playlist (title, parentListId, isPersisted, nextListId) VALUES ('D', 0, 1, 0);
       UPDATE Playlist SET lastEditTime = '2026-01-01 00:00:00'`,
    )
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }], {
      now: () => new Date('2026-12-31T18:50:12Z'),
    })
    expect(await rows(lib.dbPath, 'SELECT title, lastEditTime FROM Playlist ORDER BY id')).toEqual([
      ['A', '2026-12-31 18:50:12'],
      ['B', '2026-12-31 18:50:12'],
      ['C', '2026-12-31 18:50:12'],
      ['D', '2026-01-01 00:00:00'],
    ])
  })

  // A folder holds its lists' tracks with how many of them have each one. Left at the kept
  // copy's old count, taking it out of one list later would drop it from the folder.
  it('counts in the folder every list the kept copy ends up in', async () => {
    const lib = await library()
    await change(
      lib.dbPath,
      `DELETE FROM PlaylistEntity;
       UPDATE Playlist SET parentListId = 1 WHERE id IN (2, 3);
       INSERT INTO PlaylistEntity (id, listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES
         (1, 1, 1, '${UUID}', 2, 1), (2, 1, 2, '${UUID}', 0, 1),
         (3, 2, 1, '${UUID}', 0, 0), (4, 3, 2, '${UUID}', 0, 0)`,
    )
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(
      await rows(
        lib.dbPath,
        'SELECT listId, trackId, membershipReference FROM PlaylistEntity ORDER BY listId',
      ),
    ).toEqual([
      [1, 2, 2],
      [2, 2, 0],
      [3, 2, 0],
    ])
  })

  it("throws away the removed copy's waveform and no other", async () => {
    const lib = await library()
    const waves = join(lib.dir, 'Database2', 'OverviewData', UUID)
    await mkdir(waves, { recursive: true })
    for (const id of [1, 2]) await writeFile(join(waves, `${id}.rgb`), 'w')
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(await readdir(waves)).toEqual(['2.rgb'])
  })

  it("keeps the removed copy's waveform when the library could not be written", async () => {
    const lib = await library()
    const waves = join(lib.dir, 'Database2', 'OverviewData', UUID)
    await mkdir(waves, { recursive: true })
    await writeFile(join(waves, '1.rgb'), 'w')
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(await readdir(waves)).toEqual(['1.rgb'])
  })

  // Three copies, two removed: a pair whose kept copy another pair removes would hand its
  // playlists to a track that is gone.
  it('leaves alone a pair whose kept copy another pair removes', async () => {
    const lib = await library()
    const x = join(dirname(lib.from), 'x.aiff')
    const results = await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to },
      { from: lib.to, to: x },
    ])
    expect(results).toEqual([
      { written: false, reason: 'kept-taken' },
      { written: true, outcome: 'replaced' },
    ])
    expect(await rows(lib.dbPath, 'SELECT id FROM Track ORDER BY id')).toEqual([[1], [3]])
  })

  it('refuses while Engine DJ is open', async () => {
    const lib = await library()
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    expect(await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])).toEqual([
      { written: false, reason: 'engine-running' },
    ])
    expect(await walk(lib.dbPath, 1)).toEqual([1, 3])
    await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
  })

  it('refuses when Engine DJ opens after the rows were read', async () => {
    const lib = await library()
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])).toEqual([
      { written: false, reason: 'engine-running' },
    ])
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
  })

  // The write waits for Surco's own read of a big library, long enough for the DJ to open
  // Engine, whose changes the swap would throw away.
  it('refuses when Engine DJ opens while the write waits for a read', async () => {
    const lib = await library()
    expect(
      await openingEngineDuringTheWait(lib.dbPath, () =>
        replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }]),
      ),
    ).toEqual([{ written: false, reason: 'engine-running' }])
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
  })

  it('keeps the library as it was in a backup and takes the session copy first', async () => {
    const lib = await library()
    const sessionBackup = vi.fn(async () => {
      await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
    })
    await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }], { sessionBackup })
    expect(sessionBackup).toHaveBeenCalledWith(lib.dbPath)
    expect(await walk(backupOf(lib.dbPath, 'backup'), 2)).toEqual([2, 1, 3])
  })

  // A copy keeps the mode of what it copied: a read-only file left a read-only backup, and
  // copying the next one over it was refused, blocking every later write.
  it('replaces a read-only backup left by an earlier write', async () => {
    const lib = await library()
    mkdirSync(dirname(backupOf(lib.dbPath, 'backup')), { recursive: true })
    await writeFile(backupOf(lib.dbPath, 'backup'), 'stale')
    await chmod(backupOf(lib.dbPath, 'backup'), 0o444)
    const [result] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(result.written).toBe(true)
    expect(await walk(backupOf(lib.dbPath, 'backup'), 2)).toEqual([2, 1, 3])
  })

  it('writes nothing when the session backup fails', async () => {
    const lib = await library()
    const results = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }], {
      sessionBackup: async () => Promise.reject(new Error('disk full')),
    })
    expect(results).toEqual([{ written: false, reason: 'backup-failed' }])
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
  })

  it('reports a failed swap, keeps the library and leaves no temporary file', async () => {
    const lib = await library()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('EPERM'))
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(r).toEqual({ written: false, reason: 'write-failed' })
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
    expect(await readdir(join(lib.dir, 'Database2'))).not.toContain('m.db.surco-tmp')
  })
})

describe('replaceEngineDuplicates removing two neighbours of one list', () => {
  it('keeps the chain whole when the later one goes before the earlier, with no delete trigger', async () => {
    const lib = await library()
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.run('DROP TRIGGER trigger_before_delete_PlaylistEntity')
    await writeFile(lib.dbPath, db.export())
    db.close()
    const x = join(dirname(lib.from), 'x.aiff')
    const results = await replaceEngineDuplicates(lib.dir, [
      { from: x, to: lib.to },
      { from: lib.from, to: lib.to },
    ])
    expect(results.map((r) => r.written)).toEqual([true, true])
    expect(await walk(lib.dbPath, 2)).toEqual([2])
    expect(await rows(lib.dbPath, 'SELECT nextEntityId FROM PlaylistEntity WHERE id = 3')).toEqual([
      [0],
    ])
  })
})

describe('replaceEngineDuplicates with one copy in the library', () => {
  it('repoints the removed copy at the kept file, keeping its id and lists', async () => {
    const lib = await library(false)
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    expect(await rows(lib.dbPath, 'SELECT path FROM Track WHERE id = 1')).toEqual([
      ['../music/to.aiff'],
    ])
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
  })

  // Engine allows one row per path (C_path), so a second repoint onto it cannot land.
  it('repoints only the first removed copy onto a kept file and fails the next', async () => {
    const lib = await library(false)
    const [first, second] = await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to },
      { from: join(lib.dir, '..', 'music', 'x.aiff'), to: lib.to },
    ])
    expect(first).toEqual({ written: true, outcome: 'repointed' })
    expect(second).toEqual({ written: false, reason: 'kept-taken' })
    expect(await rows(lib.dbPath, 'SELECT path FROM Track WHERE id = 3')).toEqual([
      ['../music/x.aiff'],
    ])
  })

  it('touches nothing when the removed copy is not in the library', async () => {
    const lib = await library()
    const [r] = await replaceEngineDuplicates(lib.dir, [
      { from: join(lib.dir, 'nope.aiff'), to: lib.to },
    ])
    expect(r).toEqual({ written: false, reason: 'no-match' })
    await expect(access(backupOf(lib.dbPath, 'backup'))).rejects.toThrow()
  })
})

describe('replaceEngineDuplicates when a statement fails', () => {
  it('reports write-failed and leaves the library on disk as it was', async () => {
    const lib = await library()
    const SQLdb = new SQL.Database(await readFile(lib.dbPath))
    SQLdb.run(
      `CREATE TRIGGER refuse BEFORE UPDATE OF trackId ON PlaylistEntity BEGIN SELECT RAISE(ABORT, 'no'); END`,
    )
    await writeFile(lib.dbPath, SQLdb.export())
    SQLdb.close()
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to }])
    expect(r).toEqual({ written: false, reason: 'write-failed' })
    expect(await walk(lib.dbPath, 2)).toEqual([2, 1, 3])
  })
})

// The kept copy can be another download, rip or master: a lone removed copy's row moves onto it
// the way a Replace moves it, through Engine's own repoint with the measured shift.
describe('replaceEngineDuplicates moving a lone removed copy by its measure', () => {
  const RATE = 44100
  const KICK_SEC = 10

  async function analysed(withTo = false): Promise<Library> {
    const lib = await library(withTo)
    const db = new SQL.Database(await readFile(lib.dbPath))
    const perf = analysedTrack(1, [{ label: 'Kick', sample: KICK_SEC * RATE, argb: 0xffcc0000 }])
    db.run(
      'UPDATE PerformanceData SET trackData = ?, beatData = ?, quickCues = ? WHERE trackId = 1',
      [perf.trackData as Buffer, perf.beatData as Buffer, perf.quickCues as Buffer],
    )
    db.run('UPDATE Track SET isAnalyzed = 1 WHERE id = 1')
    await writeFile(lib.dbPath, db.export())
    db.close()
    return lib
  }

  async function row(lib: Library) {
    const [[path, isAnalyzed, quickCues, beatData]] = await rows(
      lib.dbPath,
      'SELECT path, isAnalyzed, quickCues, beatData FROM Track JOIN PerformanceData ON trackId = Track.id WHERE Track.id = 1',
    )
    const kick = decodeQuickCues(inflateEngineBlob(quickCues as Uint8Array))?.slots[0].cue?.sample
    return { path, isAnalyzed, kickSec: (kick ?? 0) / RATE, beatData }
  }

  const measured = (shift: PairMeasure['shift']) =>
    vi.fn(
      async (): Promise<PairMeasure> => ({
        shift,
        replaceAudio: { oldShiftMs: 0, newShiftMs: 0, sampleRateHz: RATE },
      }),
    )

  // The kick the DJ set at 10 s sounds 120 ms later on the kept file: the pad has to follow it.
  // The same recording measured end to end keeps the grid it shifts, as a Replace keeps it.
  it('shifts the cues by a measured move and keeps the grid it shifts', async () => {
    const lib = await analysed()
    const measure = measured({ moved: 120 })
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to, measure }])
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    const after = await row(lib)
    expect(after.path).toBe('../music/to.aiff')
    expect(after.kickSec).toBeCloseTo(KICK_SEC + 0.12, 4)
    expect(after.isAnalyzed).toBe(1)
    expect(after.beatData).not.toBeNull()
    expect(measure).toHaveBeenCalledTimes(1)
  })

  // The kept file is 61 s long: Engine's list shows that, not the old 60 s moved by the shift.
  it("stores the kept file's own length", async () => {
    const lib = await analysed()
    const samples = vi.fn(async () => RATE * 61)
    await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to, measure: measured({ moved: 120 }), samples },
    ])
    const [[length, trackData]] = await rows(
      lib.dbPath,
      'SELECT length, trackData FROM Track JOIN PerformanceData ON trackId = Track.id WHERE Track.id = 1',
    )
    expect(length).toBe(61)
    expect(Number(inflateEngineBlob(trackData as Uint8Array).readBigInt64BE(8))).toBe(RATE * 61)
  })

  // Another master measured on its envelope: its grid and waveform are not the old file's, so
  // Engine analyses it again, and the cues still follow the shift.
  it('shifts the cues of another master and has Engine analyse it again', async () => {
    const lib = await analysed()
    await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to, measure: measured({ moved: -300, master: 'other' }) },
    ])
    const after = await row(lib)
    expect(after.kickSec).toBeCloseTo(KICK_SEC - 0.3, 4)
    expect(after.isAnalyzed).toBe(0)
    expect(after.beatData).toBeNull()
  })

  // The same audio at the same spot: the grid the DJ may have corrected by hand stays.
  it('keeps the analysis and the cues of the same audio with no shift', async () => {
    const lib = await analysed()
    const before = await rows(
      lib.dbPath,
      'SELECT quickCues, beatData, trackData FROM PerformanceData WHERE trackId = 1',
    )
    await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to, measure: measured({ moved: 0 }) },
    ])
    expect(
      await rows(
        lib.dbPath,
        'SELECT quickCues, beatData, trackData FROM PerformanceData WHERE trackId = 1',
      ),
    ).toEqual(before)
    expect((await row(lib)).isAnalyzed).toBe(1)
  })

  // No measure vouches for anything: the row still moves, no cue moves, Engine analyses again.
  it('moves the row with no cue moved and has Engine analyse it again when nothing matched', async () => {
    const lib = await analysed()
    const [r] = await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to, measure: measured({ unmoved: 'noMatch' }) },
    ])
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    const after = await row(lib)
    expect(after.path).toBe('../music/to.aiff')
    expect(after.kickSec).toBeCloseTo(KICK_SEC, 4)
    expect(after.isAnalyzed).toBe(0)
    expect(after.beatData).toBeNull()
  })

  // Decoding costs seconds: only a row Engine actually moves onto the kept file takes it.
  it('measures nothing when both copies are in the library or the removed one is not', async () => {
    const lib = await analysed(true)
    const measure = measured({ moved: 0 })
    await replaceEngineDuplicates(lib.dir, [
      { from: lib.from, to: lib.to, measure },
      { from: join(lib.dir, 'nope.aiff'), to: lib.to, measure },
    ])
    expect(measure).not.toHaveBeenCalled()
  })

  // The decode runs between the read and the write: Engine opened meanwhile would write its
  // old library back over this one on quit.
  it('writes nothing when Engine opens while the pair is measured', async () => {
    const lib = await analysed()
    const before = await readFile(lib.dbPath)
    const measure = vi.fn(async (): Promise<PairMeasure> => {
      vi.mocked(isEngineDjRunning).mockResolvedValue(true)
      return { shift: { moved: 120 }, replaceAudio: { oldShiftMs: 0, newShiftMs: 0 } }
    })
    const [r] = await replaceEngineDuplicates(lib.dir, [{ from: lib.from, to: lib.to, measure }])
    expect(measure).toHaveBeenCalled()
    expect(r).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(before)
  })
})
