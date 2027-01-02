import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import log from 'electron-log/main'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import type { ReplaceShift } from '../shared/replaceShift'
import type { TrackMetadata } from '../shared/types'
import { buildEngineDatabase } from './engine'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import {
  decodeBeatGrid,
  decodeLoops,
  decodeOverview,
  decodeQuickCues,
  decodeTrackData,
  deflateEngineBlob,
  encodeLoops,
  inflateEngineBlob,
} from './engineBlobs'
import { openingEngineDuringTheWait } from './engineLateOpen.fixture'
import { addToEngineLibrary, setEngineWriteGatherMs } from './engineLibrary'
import { analysedTrack, overviewBlob, quickCuesBlob } from './enginePerformanceFixture'
import { isEngineDjRunning } from './engineProcess'
import {
  engineBitrateKbps,
  engineLengthOf,
  engineRowFinder,
  repointEngineTracks,
} from './engineRepoint'
import { backupOf } from './libraryBackups'
import {
  beginRekordboxBatch,
  endRekordboxBatch,
  type RekordboxRepoint,
  recordRekordboxRepoint,
} from './rekordboxBatch'
import { rekordboxRepointFor } from './rekordboxRepointFor'

// The real probe shells out to pgrep/tasklist; tests pin it so they never depend on what
// happens to be running on the machine (Engine DJ itself, for instance).
vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))

let SQL: SqlJsStatic
beforeAll(async () => {
  const require = createRequire(import.meta.url)
  const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
  SQL = await initSqlJs({
    wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  })
})
beforeEach(() => vi.mocked(isEngineDjRunning).mockResolvedValue(false))

const CUES = new Uint8Array([0, 0, 0, 8, 1, 2, 3, 4])
const GRID = new Uint8Array([0, 0, 0, 4, 5, 6])

interface Library {
  dir: string
  dbPath: string
  oldFile: string
  newFile: string
  music: string
}

// A library laid out the way the user's is: m.db under <library>/Database2 and the music
// beside the library folder, so stored paths start with "../". One track for old.mp3,
// in a playlist, with cues and a beatgrid, plus a new.aiff on disk to move it onto.
async function library(
  schema: '2.18' | '3.0.2',
  rows: string[] = ['../music/old.mp3'],
): Promise<Library> {
  const root = await mkdtemp(join(tmpdir(), 'surco-engine-repoint-'))
  const dir = join(root, 'Engine Library')
  const music = join(root, 'music')
  await mkdir(join(dir, 'Database2'), { recursive: true })
  await mkdir(music)
  const oldFile = join(music, 'old.mp3')
  const newFile = join(music, 'new.aiff')
  await writeFile(oldFile, Buffer.alloc(100))
  await writeFile(newFile, Buffer.alloc(4321))

  let db: Database
  if (schema === '2.18') {
    db = new SQL.Database(
      await buildEngineDatabase(
        rows.map((path) => ({
          relativePath: path,
          filename: 'old.mp3',
          fileType: 'mp3',
          fileBytes: 100,
          title: 'One',
          artist: 'A',
          album: 'LP',
          genre: 'House',
          comment: '',
          bpm: 128,
          bpmAnalyzed: 128,
          year: 2020,
          durationSec: null,
          rating: 0,
        })),
        'Crate',
      ),
    )
    db.run('UPDATE Track SET bitrate = 320, quickCues = ?, beatData = ?', [CUES, GRID])
  } else {
    db = new SQL.Database()
    db.exec(ENGINE_3_SCHEMA)
    db.run(
      "INSERT INTO Information (uuid, schemaVersionMajor, schemaVersionMinor, schemaVersionPatch) VALUES ('lib-uuid', 3, 0, 2)",
    )
    db.run(
      "INSERT INTO Playlist (title, parentListId, isPersisted, nextListId, isExplicitlyExported) VALUES ('Crate', 0, 1, 0, 1)",
    )
    for (const path of rows) {
      db.run(
        "INSERT INTO Track (path, filename, fileType, fileBytes, bitrate, title) VALUES (?, 'old.mp3', 'mp3', 100, 320, 'One')",
        [path],
      )
      const id = db.exec('SELECT last_insert_rowid()')[0].values[0][0]
      db.run('UPDATE PerformanceData SET quickCues = ?, beatData = ? WHERE trackId = ?', [
        CUES,
        GRID,
        id,
      ])
      db.run(
        "INSERT INTO PlaylistEntity (listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (1, ?, 'lib-uuid', 0, 0)",
        [id],
      )
    }
  }
  const dbPath = join(dir, 'Database2', 'm.db')
  await writeFile(dbPath, db.export())
  db.close()
  return { dir, dbPath, oldFile, newFile, music }
}

async function openDb(path: string): Promise<Database> {
  return new SQL.Database(await readFile(path))
}

async function rate(lib: Library, rating: number): Promise<void> {
  const db = await openDb(lib.dbPath)
  db.run('UPDATE Track SET rating = ?', [rating])
  await writeFile(lib.dbPath, db.export())
  db.close()
}

function one(db: Database, sql: string): Record<string, unknown> {
  const stmt = db.prepare(sql)
  stmt.step()
  const row = stmt.getAsObject()
  stmt.free()
  return row
}

function performance(db: Database, schema: '2.18' | '3.0.2') {
  const table = schema === '2.18' ? 'Track' : 'PerformanceData'
  const key = schema === '2.18' ? 'id' : 'trackId'
  return one(db, `SELECT quickCues, beatData FROM ${table} WHERE ${key} = 1`)
}

describe.each(['2.18', '3.0.2'] as const)('repointEngineTracks on a %s library', (schema) => {
  // The whole point: the row the playlists and the cues hang from stays the same row, so a
  // better copy of a track never has to be put back in every crate by hand.
  it('points the existing row at the new file and keeps its playlists and cues', async () => {
    const lib = await library(schema)
    const [result] = await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }])
    expect(result).toEqual({ written: true, id: '1' })

    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT COUNT(*) AS n FROM Track').n).toBe(1)
    expect(one(db, 'SELECT id, path, filename, fileType, fileBytes, bitrate FROM Track')).toEqual({
      id: 1,
      path: '../music/new.aiff',
      filename: 'new.aiff',
      fileType: 'aiff',
      fileBytes: 4321,
      // Left for Engine to fill on its next analysis, as Surco's own inserts do: the old
      // MP3's 320 would describe an AIFF as a lossy file.
      bitrate: null,
    })
    expect(one(db, 'SELECT trackId FROM PlaylistEntity').trackId).toBe(1)
    const perf = performance(db, schema)
    expect(perf.quickCues).toEqual(CUES)
    expect(perf.beatData).toEqual(GRID)
  })

  // A rewrite in place keeps the row's file, and Engine shows its bitrate in the track list
  // and does not analyze an analyzed track again: cleared, it stayed blank for good.
  it('keeps the bitrate of a row rewritten in place when nothing says what it is now', async () => {
    const lib = await library(schema)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 100 },
    ])
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT fileBytes, bitrate FROM Track')).toEqual({
      fileBytes: 150,
      bitrate: 320,
    })
    db.close()
  })

  it('records the bitrate a row rewritten in place has now, when the file says', async () => {
    const lib = await library(schema)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    const bitrateOf = vi.fn(async () => 1411)
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 100 }], {
      bitrateOf,
    })
    expect(bitrateOf).toHaveBeenCalledWith(lib.oldFile)
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT bitrate FROM Track')).toEqual({ bitrate: 1411 })
    db.close()
  })

  // A moved row describes another file: it takes that file's bitrate when it can be told,
  // and none otherwise, never the old file's.
  it.each([
    ['the new file’s bitrate', 1411, 1411],
    ['none when the file cannot say', undefined, null],
  ])('records %s on a moved row', async (_, said, stored) => {
    const lib = await library(schema)
    const bitrateOf = vi.fn(async () => said)
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }], { bitrateOf })
    expect(bitrateOf).toHaveBeenCalledWith(lib.newFile)
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT bitrate FROM Track')).toEqual({ bitrate: stored })
    db.close()
  })

  // A lossy file re-encoded in place at another quality: the old figure would be wrong.
  it('clears the bitrate of a row rewritten in place whose file reports none', async () => {
    const lib = await library(schema)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 100 }], {
      bitrateOf: async () => null,
    })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT bitrate FROM Track')).toEqual({ bitrate: null })
    db.close()
  })

  // FLAC is never probed: no figure Engine keeps for it was measured.
  it('does not probe a FLAC', async () => {
    const lib = await library(schema)
    const flac = join(lib.music, 'new.flac')
    await writeFile(flac, Buffer.alloc(10))
    const bitrateOf = vi.fn(async () => 900)
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: flac }], { bitrateOf })
    expect(bitrateOf).not.toHaveBeenCalled()
  })

  // A retag that fits in the tag's padding leaves the file the size it was: the row already
  // says everything true about it, so Engine's library is not backed up nor written at all.
  it('writes nothing for a row rewritten in place that still describes the file', async () => {
    const lib = await library(schema)
    const bytes = await readFile(lib.dbPath)
    const [result] = await repointEngineTracks(
      lib.dir,
      [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 100 }],
      { bitrateOf: async () => 320 },
    )
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
    expect(existsSync(backupOf(lib.dbPath, 'backup'))).toBe(false)
  })

  it('still writes a row rewritten in place to the same size when its bitrate changed', async () => {
    const lib = await library(schema)
    const [result] = await repointEngineTracks(
      lib.dir,
      [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 100 }],
      { bitrateOf: async () => 256 },
    )
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT fileBytes, bitrate FROM Track')).toEqual({
      fileBytes: 100,
      bitrate: 256,
    })
    db.close()
  })

  // Engine DJ keeps the stars only in its row, never reads them from the file: a save that
  // rated the track in Surco and left Engine's row alone showed the DJ the old stars there.
  it.each([
    ['the stars the DJ set', 60, 100],
    ['no stars when the DJ cleared them', 60, 0],
  ])('writes %s on a save that left the file the size it was', async (_, had, engineRating) => {
    const lib = await library(schema)
    await rate(lib, had)
    const [result] = await repointEngineTracks(
      lib.dir,
      [
        {
          from: lib.oldFile,
          to: lib.oldFile,
          fromBytes: 100,
          engineRating,
        },
      ],
      { bitrateOf: async () => 320 },
    )
    expect(result).toEqual({ written: true, id: '1' })
    expect(existsSync(backupOf(lib.dbPath, 'backup'))).toBe(true)
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating, fileBytes, bitrate FROM Track')).toEqual({
      rating: engineRating,
      fileBytes: 100,
      bitrate: 320,
    })
    db.close()
  })

  // Stars the save did not change say nothing: the DJ may have rated the track in Engine
  // since Surco read it, and a save of something else must not take that back.
  it('leaves the stars Engine holds alone on a save that did not change them', async () => {
    const lib = await library(schema)
    await rate(lib, 80)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 100 },
    ])
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating, fileBytes FROM Track')).toEqual({ rating: 80, fileBytes: 150 })
    db.close()
  })

  it('writes the stars with the move onto a new file', async () => {
    const lib = await library(schema)
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile, engineRating: 40 }])
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating, path FROM Track')).toEqual({
      rating: 40,
      path: '../music/new.aiff',
    })
    db.close()
  })

  // The row's size is the guard that lands a shift once. Stars move nothing, so a row whose
  // size is not the one the save saw still takes them, and nothing else.
  it('writes the stars alone on a row whose size is not the one the save saw', async () => {
    const lib = await library(schema)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 140, engineRating: 100 },
    ])
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating, fileBytes FROM Track')).toEqual({ rating: 100, fileBytes: 100 })
    db.close()
  })

  // The same row reached twice in one run by saves that only rate it: the second must see
  // the stars the first one planned, not the ones the library was read with.
  it('ends on the last stars when a run rates the same row twice and moves nothing', async () => {
    const lib = await library(schema)
    await writeFile(lib.oldFile, Buffer.alloc(150))
    const results = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 140, engineRating: 100 },
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 140, engineRating: 0 },
    ])
    expect(results.map((r) => r.written)).toEqual([true, true])
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT IFNULL(rating, 0) AS rating FROM Track')).toEqual({ rating: 0 })
    db.close()
  })

  it('writes nothing for stars the row already holds', async () => {
    const lib = await library(schema)
    await rate(lib, 60)
    const bytes = await readFile(lib.dbPath)
    const [result] = await repointEngineTracks(
      lib.dir,
      [
        {
          from: lib.oldFile,
          to: lib.oldFile,
          fromBytes: 100,
          engineRating: 60,
        },
      ],
      { bitrateOf: async () => 320 },
    )
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // Surco shows the file's stars when the file has them, and Engine never mirrors those: its
  // row often holds other stars than the editor loaded. Stars the DJ set in Surco are the
  // last word, whatever the row held.
  it.each([
    ['none, the file alone carrying them', 0],
    ['others than the editor loaded', 80],
  ])('writes the stars the DJ set over a row that held %s', async (_, had) => {
    const lib = await library(schema)
    await rate(lib, had)
    const [result] = await repointEngineTracks(
      lib.dir,
      [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 100, engineRating: 100 }],
      { bitrateOf: async () => 320 },
    )
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating FROM Track')).toEqual({ rating: 100 })
    db.close()
  })

  // Two saves of a track in one run, each onto a new file: the second finds the row through
  // the first, and its stars are the last the DJ set.
  it('ends on the last stars when a run moves the row twice and rates it twice', async () => {
    const lib = await library(schema)
    const last = join(lib.music, 'last.aiff')
    await writeFile(last, Buffer.alloc(999))
    const results = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile, engineRating: 100 },
      { from: lib.newFile, to: last, engineRating: 0 },
    ])
    expect(results.map((r) => r.written)).toEqual([true, true])
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating, path FROM Track')).toEqual({
      rating: 0,
      path: '../music/last.aiff',
    })
    db.close()
  })

  it('leaves the stars for later while Engine DJ is open', async () => {
    const lib = await library(schema)
    const bytes = await readFile(lib.dbPath)
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.oldFile, fromBytes: 100, engineRating: 100 },
    ])
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  it('still moves a row to a new file of the same size', async () => {
    const lib = await library(schema)
    await writeFile(lib.newFile, Buffer.alloc(100))
    const [result] = await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }])
    expect(result).toEqual({ written: true, id: '1' })
  })

  // Engine imported only part of the user's music, so most conversions have no row there.
  // Nothing may be written for them, not even an unchanged copy of the library.
  it('leaves the library untouched for a file it never had', async () => {
    const lib = await library(schema)
    const before = await stat(lib.dbPath)
    const [result] = await repointEngineTracks(lib.dir, [
      { from: join(lib.music, 'other.mp3'), to: lib.newFile },
    ])
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect((await stat(lib.dbPath)).mtimeMs).toBe(before.mtimeMs)
  })

  // Engine keeps the library in memory and writes it back on exit, so a write made while it
  // runs would be lost or would clobber what the user did in the meantime.
  it('refuses while Engine DJ is open', async () => {
    const lib = await library(schema)
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const bytes = await readFile(lib.dbPath)
    const [result] = await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }])
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // The write waits for Surco's own read of a big library, long enough for the DJ to open
  // Engine, whose changes the swap would throw away.
  it('refuses when Engine DJ opens while the write waits for a read', async () => {
    const lib = await library(schema)
    const bytes = await readFile(lib.dbPath)
    const [result] = await openingEngineDuringTheWait(lib.dbPath, () =>
      repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }]),
    )
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // Two rows for one file means the library is already confused about it; moving one and
  // leaving the other would split its playlists between two files without saying so.
  it('refuses to choose between two rows for the same file', async () => {
    const lib = await library(schema, ['../music/old.mp3', '../link/old.mp3'])
    await symlink(lib.music, join(lib.dir, '..', 'link'))
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile, realPath: realpathSync },
    ])
    expect(result).toEqual({ written: false, reason: 'ambiguous', ids: ['1', '2'] })
  })

  // Engine stores whatever spelling the file was imported under; the user's music folder
  // has been reachable through a link, and the row must still be found from the real path.
  it('finds a row stored through a symlinked folder', async () => {
    const lib = await library(schema, ['../link/old.mp3'])
    await symlink(lib.music, join(lib.dir, '..', 'link'))
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile, realPath: realpathSync },
    ])
    expect(result).toEqual({ written: true, id: '1' })
  })

  // Resolving a stored path pays an lstat per path component, which on the NAS a library
  // lives on is hundreds of ms per hundred rows. Resolving every row of the library for
  // every converted track made a batch's flush grow with library size times batch size.
  it('resolves only the rows that share the file name', async () => {
    const others = Array.from({ length: 40 }, (_, i) => `../music/other-${i}.mp3`)
    const lib = await library(schema, ['../music/old.mp3', ...others])
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return realpathSync(p)
    }
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile, realPath },
    ])
    expect(result).toEqual({ written: true, id: '1' })
    expect(resolved.filter((p) => p.includes('other-'))).toEqual([])
  })

  // The new file already has a row of its own (added by hand, or by an earlier convert).
  // Folding the old row onto it would collide on Engine's unique path, and picking which
  // one keeps the cues is the user's call, not ours.
  it('does not move a row onto a file that already has one', async () => {
    const lib = await library(schema, ['../music/old.mp3', '../music/new.aiff'])
    const [result] = await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }])
    expect(result).toEqual({ written: false, reason: 'occupied' })
  })

  // Two tracks converted onto one name both passed against the library as it was read, and
  // Engine's one-row-per-path rule then failed the whole run's write.
  // Engine's schema carries UNIQUE constraints and triggers that can turn one row down. Thrown,
  // that lost the whole run's changes and, in the queue, left them all waiting for good.
  it('writes the rest of the run when the library turns one row down, and says which', async () => {
    const lib = await library('3.0.2', ['../music/old.mp3', '../music/other.mp3'])
    const other = join(lib.music, 'other.mp3')
    await writeFile(other, Buffer.alloc(100))
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.exec(
      "CREATE TRIGGER turn_down BEFORE UPDATE OF rating ON Track WHEN NEW.id = 1 BEGIN SELECT RAISE(ABORT, 'turned down'); END",
    )
    await writeFile(lib.dbPath, db.export())
    db.close()

    const results = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile, engineRating: 60 },
      { from: other, to: other, engineRating: 80 },
    ])

    expect(results).toEqual([
      { written: false, reason: 'turned-down' },
      { written: true, id: '2' },
    ])
    const after = new SQL.Database(await readFile(lib.dbPath))
    expect(after.exec('SELECT path, rating FROM Track ORDER BY id')[0].values).toEqual([
      ['../music/old.mp3', null],
      ['../music/other.mp3', 80],
    ])
    after.close()
  })

  it('moves only the first of two tracks the run sends to the same file', async () => {
    const lib = await library(schema, ['../music/old.mp3', '../music/other.mp3'])
    const results = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: lib.newFile },
      { from: join(lib.music, 'other.mp3'), to: lib.newFile },
    ])
    expect(results).toEqual([
      { written: true, id: '1' },
      { written: false, reason: 'occupied' },
    ])
    const db = await openDb(lib.dbPath)
    expect(db.exec('SELECT id, path FROM Track ORDER BY id')[0].values).toEqual([
      [1, '../music/new.aiff'],
      [2, '../music/other.mp3'],
    ])
    db.close()
  })

  it('backs the library up, and takes the run copy, before writing', async () => {
    const lib = await library(schema)
    const original = await readFile(lib.dbPath)
    const sessionBackup = vi.fn(async () => {})
    await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }], { sessionBackup })
    expect(await readFile(backupOf(lib.dbPath, 'backup'))).toEqual(original)
    expect(sessionBackup).toHaveBeenCalledWith(lib.dbPath)
  })

  // A copy keeps the mode of what it copied: a read-only file left a read-only backup, and
  // copying the next one over it was refused, blocking every later write.
  it('replaces a read-only backup left by an earlier write', async () => {
    const lib = await library(schema)
    const original = await readFile(lib.dbPath)
    mkdirSync(dirname(backupOf(lib.dbPath, 'backup')), { recursive: true })
    await writeFile(backupOf(lib.dbPath, 'backup'), 'stale')
    await chmod(backupOf(lib.dbPath, 'backup'), 0o444)
    const [result] = await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.newFile }])
    expect(result.written).toBe(true)
    expect(await readFile(backupOf(lib.dbPath, 'backup'))).toEqual(original)
  })

  it('reports a new file that is no longer there', async () => {
    const lib = await library(schema)
    const [result] = await repointEngineTracks(lib.dir, [
      { from: lib.oldFile, to: join(lib.music, 'gone.aiff') },
    ])
    expect(result).toEqual({ written: false, reason: 'output-missing' })
  })
})

it('reports a library it cannot read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'surco-engine-repoint-'))
  await mkdir(join(root, 'Database2'))
  await writeFile(join(root, 'Database2', 'm.db'), 'not a database')
  await writeFile(join(root, 'new.aiff'), 'x')
  const [result] = await repointEngineTracks(root, [
    { from: join(root, 'old.mp3'), to: join(root, 'new.aiff') },
  ])
  expect(result).toEqual({ written: false, reason: 'unreadable' })
})

const RATE = 44100
const ENGINE_META = { title: 'One', artist: 'A', album: 'LP', genre: 'House' } as TrackMetadata
const TRIM_MS = 1900
const HOT_SEC = [1, 5, 12]
const LOOP_SEC: [number, number] = [8, 10]
const MAIN_SEC: [number, number] = [6, 0.5]

function mainCueTail(adjusted: number, isAdjusted: boolean, fallback: number) {
  const tail = Buffer.alloc(17)
  tail.writeDoubleBE(adjusted, 0)
  tail[8] = isAdjusted ? 1 : 0
  tail.writeDoubleBE(fallback, 9)
  return tail
}

async function analysedLibrary(schema: '2.18' | '3.0.2'): Promise<Library> {
  const lib = await library(schema)
  const perf = analysedTrack(1)
  const loops = encodeLoops([
    {
      label: 'Break',
      start: LOOP_SEC[0] * RATE,
      end: LOOP_SEC[1] * RATE,
      startSet: true,
      endSet: true,
      argb: 0xff00cc00,
    },
    { label: '', start: -1, end: -1, startSet: false, endSet: false, argb: 0 },
  ])
  const db = await openDb(lib.dbPath)
  db.run(
    'UPDATE PerformanceData SET trackData = ?, beatData = ?, quickCues = ?, loops = ? WHERE trackId = 1',
    [
      perf.trackData as Buffer,
      perf.beatData as Buffer,
      quickCuesBlob(
        HOT_SEC.map((s, i) => ({ label: `C${i}`, sample: s * RATE, argb: 0xffcc0000 })),
        mainCueTail(MAIN_SEC[0] * RATE, true, MAIN_SEC[1] * RATE),
      ),
      loops,
    ],
  )
  await writeFile(lib.dbPath, db.export())
  db.close()
  return lib
}

function defaultGrid(raw: Buffer): number[] {
  const count = Number(raw.readBigInt64BE(17))
  return Array.from({ length: count }, (_, i) => raw.readDoubleLE(25 + i * 24))
}

async function positionsOf(lib: Library) {
  const db = await openDb(lib.dbPath)
  try {
    const row = one(
      db,
      'SELECT trackData, beatData, quickCues, loops FROM PerformanceData WHERE trackId = 1',
    )
    const track = decodeTrackData(inflateEngineBlob(row.trackData as Uint8Array))
    const rate = track?.sampleRate ?? 0
    const beats = inflateEngineBlob(row.beatData as Uint8Array)
    const cues = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))
    const sec = (sample: number) => (sample < 0 ? sample : sample / rate)
    return {
      rate,
      lengthSec: (track?.sampleCount ?? 0) / rate,
      gridRate: beats.readDoubleBE(0),
      gridLengthSec: beats.readDoubleBE(8) / rate,
      hot: cues?.slots.map((s) => (s.cue ? s.cue.sample / rate : null)),
      main: [sec(cues?.tail.readDoubleBE(0) ?? 0), sec(cues?.tail.readDoubleBE(9) ?? 0)],
      mainAdjusted: cues?.tail[8],
      loops: decodeLoops(Buffer.from(row.loops as Uint8Array))?.loops.map((l) => [
        sec(l.start),
        sec(l.end),
      ]),
      grid: decodeBeatGrid(beats)?.markers.map((m) => m.sample / rate),
      defaultGrid: defaultGrid(beats).map((s) => s / rate),
    }
  } finally {
    db.close()
  }
}

describe.each(['2.18', '3.0.2'] as const)(
  'repointEngineTracks after a trim, on a %s library',
  (schema) => {
    // Engine keeps every cue, loop and beat as a sample count from the file's first sample.
    // Cutting the lead-in makes the music start that much earlier, so each position has to
    // come down by the same amount or every pad fires late by the length of the cut.
    it('moves every hot cue, the main cue, every loop and both grids earlier by the cut', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      const [result] = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
      ])
      expect(result).toEqual({ written: true, id: '1' })
      const after = await positionsOf(lib)
      const cut = TRIM_MS / 1000
      expect(after.rate).toBe(RATE)
      expect(after.hot).toEqual([
        0,
        expect.closeTo(HOT_SEC[1] - cut, 6),
        expect.closeTo(HOT_SEC[2] - cut, 6),
        null,
        null,
        null,
        null,
        null,
      ])
      expect(after.main).toEqual([expect.closeTo(MAIN_SEC[0] - cut, 6), 0])
      expect(after.mainAdjusted).toBe(1)
      expect(after.loops).toEqual([
        [expect.closeTo(LOOP_SEC[0] - cut, 6), expect.closeTo(LOOP_SEC[1] - cut, 6)],
        [-1, -1],
      ])
      expect(after.grid).toEqual(before.grid?.map((s) => expect.closeTo(s - cut, 6)))
      expect(after.defaultGrid).toEqual(before.defaultGrid.map((s) => expect.closeTo(s - cut, 6)))
      expect(after.lengthSec).toBeCloseTo(before.lengthSec - cut, 4)
      expect(after.gridLengthSec).toBeCloseTo(before.gridLengthSec - cut, 4)
    })

    // A replacement measured 1.5 s later is handed to Engine as a trim of minus 1.5 s. The
    // pad the DJ set on the kick at 10 s has to fire at 11.5 s of the new file, where that
    // kick now sounds; the other sign would fire it at 8.5 s, three seconds early.
    it('lands a quick cue set at 10 s at 11.5 s after a replacement measured 1.5 s later', async () => {
      const lib = await analysedLibrary(schema)
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET quickCues = ? WHERE trackId = 1', [
        quickCuesBlob(
          [{ label: 'Kick', sample: 10 * RATE, argb: 0xffcc0000 }],
          mainCueTail(MAIN_SEC[0] * RATE, true, MAIN_SEC[1] * RATE),
        ),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()
      await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: -1500 } },
      ])
      const after = await openDb(lib.dbPath)
      const row = one(after, 'SELECT quickCues FROM PerformanceData WHERE trackId = 1')
      after.close()
      const sample = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))?.slots[0].cue
        ?.sample
      expect(Math.abs((sample ?? 0) - 11.5 * RATE)).toBeLessThanOrEqual(1)
    })

    // Another master is analysed again and moved by its envelope shift at once. Emptying the old
    // analysis must not lose the move: the pad on the kick at 10 s has to fire at 9.7 s of a
    // master that sounds 300 ms earlier, counted at the old rate when the new file's was not
    // probed, while the old grid goes so Engine draws the new one.
    it('moves the cues of another master it empties for analysis, at the old rate unprobed', async () => {
      const lib = await analysedLibrary(schema)
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET quickCues = ? WHERE trackId = 1', [
        quickCuesBlob(
          [{ label: 'Kick', sample: 10 * RATE, argb: 0xffcc0000 }],
          mainCueTail(MAIN_SEC[0] * RATE, true, MAIN_SEC[1] * RATE),
        ),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: 300 },
          reanalyse: true,
        },
      ])
      const after = await openDb(lib.dbPath)
      const row = one(after, 'SELECT quickCues, beatData FROM PerformanceData WHERE trackId = 1')
      after.close()
      const sample = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))?.slots[0].cue
        ?.sample
      expect(Math.abs((sample ?? 0) - 9.7 * RATE)).toBeLessThanOrEqual(1)
      expect(row.beatData).toBeNull()
    })

    // Engine stores cues in samples: a cue at 10 s is sample 441 000 on a 44.1 kHz row. Left
    // like that on a 48 kHz replacement it would sound at 9.19 s, early on the booth.
    it('keeps a cue at 10 s at 10 s when a 44.1 kHz track is replaced by a 48 kHz one', async () => {
      const lib = await analysedLibrary(schema)
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET quickCues = ? WHERE trackId = 1', [
        quickCuesBlob(
          [{ label: 'Kick', sample: 10 * RATE, argb: 0xffcc0000 }],
          mainCueTail(MAIN_SEC[0] * RATE, true, MAIN_SEC[1] * RATE),
        ),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: 0, sampleRateHz: 48000 },
        },
      ])
      const after = await openDb(lib.dbPath)
      const row = one(after, 'SELECT quickCues FROM PerformanceData WHERE trackId = 1')
      after.close()
      const sample = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))?.slots[0].cue
        ?.sample
      expect(Math.abs((sample ?? 0) - 10 * 48000)).toBeLessThanOrEqual(1)
    })

    // A conversion that also resamples leaves Engine's sample counts describing the old
    // rate: each position is rewritten at the new one, and the rate Engine reads them by
    // with it.
    it('rewrites every position at the converted file’s sample rate', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: TRIM_MS, sampleRateHz: 48000 },
        },
      ])
      const after = await positionsOf(lib)
      const cut = TRIM_MS / 1000
      expect(after.rate).toBe(48000)
      expect(after.gridRate).toBe(48000)
      expect(after.hot?.slice(0, 3)).toEqual([
        0,
        expect.closeTo(HOT_SEC[1] - cut, 6),
        expect.closeTo(HOT_SEC[2] - cut, 6),
      ])
      expect(after.loops?.[0]).toEqual([
        expect.closeTo(LOOP_SEC[0] - cut, 6),
        expect.closeTo(LOOP_SEC[1] - cut, 6),
      ])
      expect(after.grid).toEqual(before.grid?.map((s) => expect.closeTo(s - cut, 6)))
      expect(after.lengthSec).toBeCloseTo(before.lengthSec - cut, 4)
    })

    it('a resample with no trim keeps every position where it was in time', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: 0, sampleRateHz: 96000 },
        },
      ])
      const after = await positionsOf(lib)
      expect(after.rate).toBe(96000)
      expect(after.hot).toEqual(before.hot?.map((s) => (s === null ? null : expect.closeTo(s, 6))))
      expect(after.grid).toEqual(before.grid?.map((s) => expect.closeTo(s, 6)))
    })

    // Engine's length is the one figure a cut at the end changes, and only the conversion
    // knows it exactly: the head cut alone leaves it long by whatever the end trim took.
    it('records the length the conversion wrote, end trim included', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: 0, sampleCount: RATE * 50 },
        },
      ])
      const after = await positionsOf(lib)
      expect(after.lengthSec).toBe(50)
      expect(after.gridLengthSec).toBe(50)
      expect(after.hot).toEqual(before.hot)
      expect(after.grid).toEqual(before.grid)
    })

    // Engine's track list shows Track.length, whole seconds rounded the way a real library
    // stores them (334.507 s of samples is 335), so a cut left it showing the old duration.
    it('records the length the track list shows, in rounded seconds', async () => {
      const lib = await analysedLibrary(schema)
      const seed = await openDb(lib.dbPath)
      seed.run('UPDATE Track SET length = 60')
      await writeFile(lib.dbPath, seed.export())
      seed.close()
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: 0, sampleCount: Math.round(RATE * 50.6) },
        },
      ])
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT length FROM Track')).toEqual({ length: 51 })
      db.close()
    })

    it('records the exact length at the new rate when a trim also resamples', async () => {
      const lib = await analysedLibrary(schema)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: TRIM_MS, sampleRateHz: 48000, sampleCount: 2_000_003 },
        },
      ])
      const after = await positionsOf(lib)
      expect(after.lengthSec * 48000).toBeCloseTo(2_000_003, 6)
      expect(after.gridLengthSec * 48000).toBeCloseTo(2_000_003, 6)
    })

    // The queue pools repoints by the file they start from, so a track converted and then
    // converted again from that output arrives as two steps. Read against the library as it
    // was, the second found no row on the first one's file: the row stayed on a file the
    // second conversion replaced, every position short of the second cut.
    it('follows a track converted twice onto the last file, moving its cues by both cuts', async () => {
      const lib = await analysedLibrary(schema)
      const flac = join(lib.music, 'new.flac')
      await writeFile(flac, Buffer.alloc(999))
      const results = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
        { from: lib.newFile, to: flac, engineShift: { trimmedMs: 100 } },
      ])
      expect(results).toEqual([
        { written: true, id: '1' },
        { written: true, id: '1' },
      ])
      expect((await positionsOf(lib)).hot?.[1]).toBeCloseTo(HOT_SEC[1] - (TRIM_MS + 100) / 1000, 6)
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT count(*) AS n, path, fileBytes FROM Track')).toEqual({
        n: 1,
        path: '../music/new.flac',
        fileBytes: 999,
      })
      db.close()
    })

    // Another program retagged the file, so the row's size was old before Surco's save. Left
    // there the save's check warned the DJ on every later save, with nothing they could do.
    it('takes the new size of a retag onto a row on an old one, the audio being what Engine analysed', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await writeFile(lib.oldFile, Buffer.alloc(150))
      const [result] = await repointEngineTracks(
        lib.dir,
        [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 140 }],
        { audioOf: async () => ({ sampleRate: RATE, seconds: before.lengthSec }) },
      )
      expect(result).toEqual({ written: true, id: '1' })
      expect(await positionsOf(lib)).toEqual(before)
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT fileBytes FROM Track')).toEqual({ fileBytes: 150 })
      db.close()
    })

    // An earlier cut or resample that never reached Engine leaves the row on the size its retry asks for:
    // a retag that wrote the new one over it would keep the cues off the audio for good.
    it.each([
      [
        'plays a little shorter than what Engine analysed',
        async (seconds: number) => ({ sampleRate: RATE, seconds: seconds - 0.02 }),
      ],
      [
        'plays at another rate than what Engine analysed',
        async (seconds: number) => ({ sampleRate: 48000, seconds }),
      ],
      ['cannot be measured', async () => null],
      ['fails to be measured', () => Promise.reject(new Error('no'))],
    ])('leaves a row on an old size when the file %s', async (_, measured) => {
      const lib = await analysedLibrary(schema)
      const { lengthSec } = await positionsOf(lib)
      const bytes = await readFile(lib.dbPath)
      await writeFile(lib.oldFile, Buffer.alloc(150))
      const [result] = await repointEngineTracks(
        lib.dir,
        [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 140 }],
        { audioOf: () => measured(lengthSec) },
      )
      expect(result).toEqual({ written: false, reason: 'no-match' })
      expect(await readFile(lib.dbPath)).toEqual(bytes)
    })

    // The save's check warns the DJ about this row, and a report that did not say what kept it
    // back left no way to tell a cut still owed from a length measured wrong.
    it('says in the log what kept a row on an old size', async () => {
      const lib = await analysedLibrary(schema)
      const { lengthSec } = await positionsOf(lib)
      await writeFile(lib.oldFile, Buffer.alloc(150))
      const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
      await repointEngineTracks(lib.dir, [{ from: lib.oldFile, to: lib.oldFile, fromBytes: 140 }], {
        audioOf: async () => ({ sampleRate: 48000, seconds: lengthSec - 0.02 }),
      })
      const said = warn.mock.calls.map(([line]) => String(line)).join('\n')
      warn.mockRestore()
      expect(said).toContain(basename(lib.oldFile))
      expect(said).toContain(`${lengthSec.toFixed(3)} s at ${RATE} Hz`)
      expect(said).toContain(`${(lengthSec - 0.02).toFixed(3)} s at 48000 Hz`)
    })

    it('never moves the cues of a row on an old size, whatever the file plays', async () => {
      const lib = await analysedLibrary(schema)
      const { lengthSec } = await positionsOf(lib)
      const bytes = await readFile(lib.dbPath)
      const [result] = await repointEngineTracks(
        lib.dir,
        [
          {
            from: lib.oldFile,
            to: lib.oldFile,
            fromBytes: 140,
            engineShift: { trimmedMs: TRIM_MS },
          },
        ],
        { audioOf: async () => ({ sampleRate: RATE, seconds: lengthSec }) },
      )
      expect(result).toEqual({ written: false, reason: 'no-match' })
      expect(await readFile(lib.dbPath)).toEqual(bytes)
    })

    // The size guard asks whether the cut already came off, which the row cannot have taken
    // when this same run is only now moving it onto the file.
    it('follows a track whose output was then rewritten in place, moving its cues by both cuts', async () => {
      const lib = await analysedLibrary(schema)
      const results = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
        { from: lib.newFile, to: lib.newFile, fromBytes: 1234, engineShift: { trimmedMs: 100 } },
      ])
      expect(results).toEqual([
        { written: true, id: '1' },
        { written: true, id: '1' },
      ])
      expect((await positionsOf(lib)).hot?.[1]).toBeCloseTo(HOT_SEC[1] - (TRIM_MS + 100) / 1000, 6)
    })

    // The retry and the queue hand the same move again. The row already left the old path
    // with the first write, so the second finds nothing to move and nothing shifts twice.
    it('shifts once when the same move is handed again', async () => {
      const lib = await analysedLibrary(schema)
      const move = { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } }
      await repointEngineTracks(lib.dir, [move])
      const once = await positionsOf(lib)
      const [again] = await repointEngineTracks(lib.dir, [move])
      expect(again).toEqual({ written: false, reason: 'no-match' })
      expect(await positionsOf(lib)).toEqual(once)
    })

    // The 23/11 replacement test on a copy of a real library, with "Add to Engine DJ" and
    // "Sync" both on: the add moved the row onto the new file during the conversion, the
    // repoint then found nothing on the old path, and every cue stayed 1.5 s early with the
    // grid and the length of the old file. The shift lands once whichever write moves the row.
    it('shifts a replacement once when the Engine DJ destination already moved its row', async () => {
      setEngineWriteGatherMs(0)
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await addToEngineLibrary(lib.dir, lib.newFile, ENGINE_META, undefined, lib.oldFile)
      const move = {
        from: lib.oldFile,
        to: lib.newFile,
        fromBytes: 100,
        engineShift: { trimmedMs: -1500 },
      }
      const [result] = await repointEngineTracks(lib.dir, [move])
      expect(result).toEqual({ written: true, id: '1' })
      const once = await positionsOf(lib)
      expect(once.hot?.[1]).toBeCloseTo(HOT_SEC[1] + 1.5, 6)
      expect(once.grid).toEqual(before.grid?.map((s) => expect.closeTo(s + 1.5, 6)))
      expect(once.lengthSec).toBeCloseTo(before.lengthSec + 1.5, 4)
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT path, fileBytes FROM Track')).toEqual({
        path: '../music/new.aiff',
        fileBytes: 4321,
      })
      db.close()
      const [again] = await repointEngineTracks(lib.dir, [move])
      expect(again).toEqual({ written: false, reason: 'no-match' })
      expect(await positionsOf(lib)).toEqual(once)
    })

    // A same-format reconvert with a trim rewrites the file on its own path, so the row never
    // moves and the path alone cannot say whether the cut already came off. The size Engine
    // recorded can: the source's size before the write means the shift is still owed, and the
    // write swaps it for the new one, so a retry or a queued apply finds it and shifts nothing.
    it('shifts a row rewritten in place once, while it still has the source’s size', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      await writeFile(lib.oldFile, Buffer.alloc(4321))
      const move = {
        from: lib.oldFile,
        to: lib.oldFile,
        fromBytes: 100,
        engineShift: { trimmedMs: TRIM_MS },
      }
      const [result] = await repointEngineTracks(lib.dir, [move])
      expect(result).toEqual({ written: true, id: '1' })
      const once = await positionsOf(lib)
      expect(once.hot?.[1]).toBeCloseTo(HOT_SEC[1] - TRIM_MS / 1000, 6)
      expect(once.grid).toEqual(before.grid?.map((s) => expect.closeTo(s - TRIM_MS / 1000, 6)))
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT path, fileBytes FROM Track')).toEqual({
        path: '../music/old.mp3',
        fileBytes: 4321,
      })
      db.close()
      const [again] = await repointEngineTracks(lib.dir, [move])
      expect(again).toEqual({ written: false, reason: 'no-match' })
      expect(await positionsOf(lib)).toEqual(once)
    })

    it('still shifts a row rewritten in place to the size it already had', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      const [result] = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.oldFile, fromBytes: 100, engineShift: { trimmedMs: TRIM_MS } },
      ])
      expect(result).toEqual({ written: true, id: '1' })
      expect((await positionsOf(lib)).grid).toEqual(
        before.grid?.map((s) => expect.closeTo(s - TRIM_MS / 1000, 6)),
      )
    })

    it('leaves a row rewritten in place alone when nothing says the cut is still owed', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)
      const bytes = await readFile(lib.dbPath)
      const [result] = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.oldFile, engineShift: { trimmedMs: TRIM_MS } },
      ])
      expect(result).toEqual({ written: false, reason: 'no-match' })
      expect(await positionsOf(lib)).toEqual(before)
      expect(await readFile(lib.dbPath)).toEqual(bytes)
    })

    // A loop is a length as much as a place: one set inside the lead-in, or across its end,
    // collapsed onto the new start would be a zero-length loop Engine cannot play. It lands on
    // the new start and keeps its length, as Traktor's loops do.
    it('keeps the length of a loop that started inside the cut', async () => {
      const lib = await analysedLibrary(schema)
      const loop = (start: number, end: number) => ({
        label: '',
        start: start * RATE,
        end: end * RATE,
        startSet: true,
        endSet: true,
        argb: 0xff00cc00,
      })
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET loops = ? WHERE trackId = 1', [
        encodeLoops([loop(0.5, 1.5), loop(1.5, 3.5)]),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()
      await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
      ])
      expect((await positionsOf(lib)).loops).toEqual([
        [0, expect.closeTo(1, 6)],
        [0, expect.closeTo(2, 6)],
      ])
    })

    // Engine can hold a row's cues and grid without its trackData. The grid carries the same
    // rate, so the cues still have a unit to move in, and missing it would leave them late.
    it('moves the cues of a row with no trackData by the rate its grid carries', async () => {
      const lib = await analysedLibrary(schema)
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET trackData = NULL WHERE trackId = 1')
      await writeFile(lib.dbPath, db.export())
      db.close()
      await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
      ])
      const after = await openDb(lib.dbPath)
      const row = one(after, 'SELECT trackData, quickCues FROM PerformanceData WHERE trackId = 1')
      after.close()
      expect(row.trackData).toBeNull()
      const cues = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))
      expect(cues?.slots.map((s) => (s.cue ? s.cue.sample / RATE : null)).slice(0, 3)).toEqual([
        0,
        expect.closeTo(HOT_SEC[1] - TRIM_MS / 1000, 6),
        expect.closeTo(HOT_SEC[2] - TRIM_MS / 1000, 6),
      ])
    })

    // Engine's own overview: 1024 entries over the whole 60 s track, each as loud as the second
    // it covers counts from 1, so an entry tells which second of the old audio it draws.
    async function secondsOverview(lib: Library) {
      const run = (RATE * 60) / 1024
      const head = Buffer.alloc(24)
      head.writeBigInt64BE(1024n, 0)
      head.writeBigInt64BE(1024n, 8)
      head.writeDoubleBE(run, 16)
      const entries = Array.from({ length: 1024 }, (_, i) => {
        const second = Math.floor((i * run) / RATE) + 1
        return [second, second, second]
      })
      const raw = Buffer.concat([head, Buffer.from(entries.flat()), Buffer.from([60, 60, 60])])
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET overviewWaveFormData = ? WHERE trackId = 1', [
        deflateEngineBlob(raw),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()
    }

    async function overviewOf(lib: Library) {
      const db = await openDb(lib.dbPath)
      const overview = inflateEngineBlob(
        one(db, 'SELECT overviewWaveFormData FROM PerformanceData WHERE trackId = 1')
          .overviewWaveFormData as Uint8Array,
      )
      db.close()
      return { run: overview.readDoubleBE(16), ...decodeOverview(overview) }
    }

    const entryAt = (sec: number, lengthSec: number) => Math.floor((sec / lengthSec) * 1024)

    // The overview is the whole-track waveform Engine draws the cues over. Left alone after a
    // cut, the cues sit on the right beats while the drawing under them still shows the
    // lead-in; after a resample its run is counted at the old rate and the drawing stretches.
    it('drops the cut from the overview and spreads it over the new length at the new rate', async () => {
      const lib = await analysedLibrary(schema)
      await secondsOverview(lib)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: TRIM_MS, sampleRateHz: 48000 },
        },
      ])
      const length = 60 - TRIM_MS / 1000
      const overview = await overviewOf(lib)
      expect(overview.entries).toHaveLength(1024)
      expect(overview.run).toBeCloseTo((length * 48000) / 1024, 3)
      expect(overview.entries?.[0]).toEqual([2, 2, 2])
      expect(overview.entries?.[entryAt(10.5, length)]).toEqual([13, 13, 13])
      expect(overview.entries?.[1023]).toEqual([60, 60, 60])
      expect(overview.max).toEqual([60, 60, 60])
    })

    // The 23/11 test in the real Engine DJ 5.3.0: Engine writes every overview with 1024 entries
    // spanning the whole track, and the one Surco wrote with 1032 after a 1.5 s shift left the
    // track list's thumbnail and the deck's strip black. The same wave resampled onto 1024
    // entries of the new length drew fine, the loud bar still under the same beat.
    it.each([
      ['a cut', { trimmedMs: TRIM_MS }],
      ['audio that starts later', { trimmedMs: -1500 }],
      ['a cut and a resample', { trimmedMs: TRIM_MS, sampleRateHz: 48000 }],
      ['a resample alone', { trimmedMs: 0, sampleRateHz: 48000 }],
    ])('keeps 1024 overview entries over the whole new file after %s', async (_, shift) => {
      const lib = await analysedLibrary(schema)
      const samples = RATE * 60
      const head = Buffer.alloc(24)
      head.writeBigInt64BE(1024n, 0)
      head.writeBigInt64BE(1024n, 8)
      head.writeDoubleBE(samples / 1024, 16)
      const loud = Math.floor((30 * RATE) / (samples / 1024))
      const entries = Array.from({ length: 1024 }, (_, i) =>
        i === loud ? [200, 150, 100] : [1, 2, 3],
      )
      const raw = Buffer.concat([head, Buffer.from(entries.flat()), Buffer.from([200, 150, 100])])
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET overviewWaveFormData = ? WHERE trackId = 1', [
        deflateEngineBlob(raw),
      ])
      await writeFile(lib.dbPath, db.export())
      db.close()

      await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: shift },
      ])

      const { rate, lengthSec } = await positionsOf(lib)
      const after = await openDb(lib.dbPath)
      const overview = inflateEngineBlob(
        one(after, 'SELECT overviewWaveFormData FROM PerformanceData WHERE trackId = 1')
          .overviewWaveFormData as Uint8Array,
      )
      after.close()
      expect(Number(overview.readBigInt64BE(0))).toBe(1024)
      expect(Number(overview.readBigInt64BE(8))).toBe(1024)
      expect(overview.readDoubleBE(16)).toBeCloseTo((lengthSec * rate) / 1024, 6)
      const decoded = decodeOverview(overview)
      expect(decoded?.entries).toHaveLength(1024)
      const at = (30 - shift.trimmedMs / 1000) / lengthSec
      expect(decoded?.entries.findIndex((e) => e[0] === 200)).toBe(Math.floor(at * 1024))
      expect(decoded?.max).toEqual([200, 150, 100])
    })

    // Restoring the original a cut replaced moves the row back: the cut put back before every
    // position and the source's rate and length. The overview's dropped entries are gone, so
    // the lead-in comes back as silence, which is what a cut lead-in is.
    it('moves a cut and resampled row back onto the original', async () => {
      const lib = await analysedLibrary(schema)
      await secondsOverview(lib)
      const before = await positionsOf(lib)
      await repointEngineTracks(lib.dir, [
        {
          from: lib.oldFile,
          to: lib.newFile,
          engineShift: { trimmedMs: TRIM_MS, sampleRateHz: 48000 },
        },
      ])
      await repointEngineTracks(lib.dir, [
        {
          from: lib.newFile,
          to: lib.oldFile,
          engineShift: { trimmedMs: -TRIM_MS, sampleRateHz: RATE, sampleCount: RATE * 60 },
        },
      ])
      const back = await positionsOf(lib)
      expect(back.rate).toBe(RATE)
      expect(back.lengthSec).toBe(60)
      expect(back.hot?.slice(1, 3)).toEqual([
        expect.closeTo(HOT_SEC[1], 6),
        expect.closeTo(HOT_SEC[2], 6),
      ])
      expect(back.grid).toEqual(before.grid?.map((s) => expect.closeTo(s, 6)))
      const overview = await overviewOf(lib)
      expect(overview.entries).toHaveLength(1024)
      expect(overview.run).toBeCloseTo((RATE * 60) / 1024, 3)
      expect(overview.entries?.[entryAt(1, 60)]).toEqual([0, 0, 0])
      expect(overview.entries?.[entryAt(10.5, 60)]).toEqual([11, 11, 11])
      expect(overview.max).toEqual([60, 60, 60])
    })

    // A blob Surco cannot read is kept as Engine wrote it: guessing at its layout could only
    // corrupt it, and the path still has to follow the file.
    it('moves the row and leaves blobs it cannot read as they were', async () => {
      const lib = await library(schema)
      const [result] = await repointEngineTracks(lib.dir, [
        { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } },
      ])
      expect(result).toEqual({ written: true, id: '1' })
      const perf = performance(await openDb(lib.dbPath), schema)
      expect(perf.quickCues).toEqual(CUES)
      expect(perf.beatData).toEqual(GRID)
    })
  },
)

// Measured on 23 analysed rows of a real m.db on 31/10: Engine shows the length rounded to the
// nearest second of what its own trackData holds.
// Engine as a destination with sync on runs the job's own Engine step before the batch's
// repoint. That step used to move the row onto the new file, or record the new size of one
// rewritten in place, so the repoint then found nothing owed and every cue, loop and beat
// stayed where the cut audio no longer is: each pad fired late by the length of the trim.
describe.each(['2.18', '3.0.2'] as const)(
  'a trimmed conversion Engine DJ also receives as a destination, on a %s library',
  (schema) => {
    beforeEach(() => setEngineWriteGatherMs(0))

    async function convert(lib: Library, repoint: RekordboxRepoint) {
      beginRekordboxBatch()
      recordRekordboxRepoint(repoint)
      await addToEngineLibrary(lib.dir, repoint.to, emptyMetadata(), undefined, repoint.from)
      return repointEngineTracks(lib.dir, endRekordboxBatch())
    }

    it('moves the cues with the row onto the new file', async () => {
      const lib = await analysedLibrary(schema)
      const before = await positionsOf(lib)

      const [result] = await convert(lib, {
        from: lib.oldFile,
        to: lib.newFile,
        engineShift: { trimmedMs: TRIM_MS },
      })

      expect(result).toEqual({ written: true, id: '1' })
      const after = await positionsOf(lib)
      expect(after.hot?.[1]).toBeCloseTo(HOT_SEC[1] - TRIM_MS / 1000, 6)
      expect(after.grid).toEqual(before.grid?.map((s) => expect.closeTo(s - TRIM_MS / 1000, 6)))
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT count(*) AS n, path, fileBytes FROM Track')).toEqual({
        n: 1,
        path: '../music/new.aiff',
        fileBytes: 4321,
      })
      db.close()
    })

    it('moves the cues of a row rewritten in place', async () => {
      const lib = await analysedLibrary(schema)
      await writeFile(lib.oldFile, Buffer.alloc(4321))

      const [result] = await convert(lib, {
        from: lib.oldFile,
        to: lib.oldFile,
        fromBytes: 100,
        audio: { cueShiftMs: -TRIM_MS },
        engineShift: { trimmedMs: TRIM_MS },
      })

      expect(result).toEqual({ written: true, id: '1' })
      expect((await positionsOf(lib)).hot?.[1]).toBeCloseTo(HOT_SEC[1] - TRIM_MS / 1000, 6)
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT fileBytes FROM Track')).toEqual({ fileBytes: 4321 })
      db.close()
    })

    it('shifts nothing again when the source is converted once more onto the same file', async () => {
      const lib = await analysedLibrary(schema)
      const move = { from: lib.oldFile, to: lib.newFile, engineShift: { trimmedMs: TRIM_MS } }
      await convert(lib, move)
      const once = await positionsOf(lib)
      await writeFile(lib.newFile, Buffer.alloc(5000))

      const [again] = await convert(lib, move)

      expect(again).toEqual({ written: false, reason: 'no-match' })
      expect(await positionsOf(lib)).toEqual(once)
      const db = await openDb(lib.dbPath)
      expect(one(db, 'SELECT fileBytes FROM Track')).toEqual({ fileBytes: 5000 })
      db.close()
    })
  },
)

// The 23/11 test in the real Engine DJ 5.3.0: a FLAC of another recording replaced an MP3 and
// the row kept the MP3's grid, key and overview, 210 ms off every beat of the new audio, and
// Engine never analyses a row that says it is analysed. Emptied of trackData, overview and
// beatData with isAnalyzed at 0, Engine analysed it again on its next start and kept the hot
// cues byte for byte. Without a measure vouching for the same audio, that is what it gets.
describe.each(['2.18', '3.0.2'] as const)(
  'a replacement by another recording, on a %s library',
  (schema) => {
    beforeEach(() => setEngineWriteGatherMs(0))

    async function replacedLibrary(): Promise<Library> {
      const lib = await analysedLibrary(schema)
      const db = await openDb(lib.dbPath)
      db.run('UPDATE PerformanceData SET overviewWaveFormData = ? WHERE trackId = 1', [
        overviewBlob([[1, 2, 3]]),
      ])
      db.run('UPDATE Track SET isAnalyzed = 1 WHERE id = 1')
      await writeFile(lib.dbPath, db.export())
      db.close()
      return lib
    }

    async function replace(lib: Library, replaceShift: ReplaceShift, sampleRateHz?: number) {
      const repoint = rekordboxRepointFor('/downloads/new.flac', lib.newFile, {
        replaces: lib.oldFile,
        replaceShift,
        replaceAudio: {
          oldShiftMs: 26.12,
          newShiftMs: 0,
          ...(sampleRateHz ? { sampleRateHz } : {}),
        },
        fromBytes: 100,
      })
      if (!repoint) throw new Error('the replacement told the libraries nothing')
      beginRekordboxBatch()
      recordRekordboxRepoint(repoint)
      await addToEngineLibrary(lib.dir, lib.newFile, emptyMetadata(), undefined, lib.oldFile)
      return repointEngineTracks(lib.dir, endRekordboxBatch())
    }

    async function rowOf(lib: Library) {
      const db = await openDb(lib.dbPath)
      try {
        return one(
          db,
          `SELECT t.isAnalyzed, t.path, p.trackData, p.overviewWaveFormData, p.beatData, p.quickCues, p.loops
             FROM Track t JOIN PerformanceData p ON p.trackId = t.id WHERE t.id = 1`,
        )
      } finally {
        db.close()
      }
    }

    it.each(['noMatch', 'drift', 'unreadable'] as const)(
      "empties Engine's analysis of the old file and keeps the cues and loops when the shift is %s",
      async (unmoved) => {
        const lib = await replacedLibrary()
        const before = await rowOf(lib)

        expect(await replace(lib, { unmoved })).toEqual([{ written: true, id: '1' }])

        expect(await rowOf(lib)).toEqual({
          isAnalyzed: 0,
          path: '../music/new.aiff',
          trackData: null,
          overviewWaveFormData: null,
          beatData: null,
          quickCues: before.quickCues,
          loops: before.loops,
        })
      },
    )

    // Engine counts cues in samples: a replacement at another rate keeps each cue at its time,
    // so the cues still take the new rate even though the analysis that carried it goes.
    it('keeps each cue at its time at the new rate while the analysis goes', async () => {
      const lib = await replacedLibrary()

      await replace(lib, { unmoved: 'noMatch' }, 48000)

      const row = await rowOf(lib)
      expect(row.beatData).toBeNull()
      const cues = decodeQuickCues(inflateEngineBlob(row.quickCues as Uint8Array))
      expect(cues?.slots.slice(0, 3).map((s) => s.cue?.sample)).toEqual(
        HOT_SEC.map((s) => s * 48000),
      )
    })

    // The same audio measured at the same spot: Engine's grid still fits, and may be one the DJ
    // corrected by hand.
    it('keeps the analysis of a replacement measured as the same audio', async () => {
      const lib = await replacedLibrary()
      const before = await rowOf(lib)

      await replace(lib, { moved: 0 })

      expect(await rowOf(lib)).toEqual({ ...before, path: '../music/new.aiff' })
    })
  },
)

describe('engineLengthOf', () => {
  it.each([
    [9609216, 44100, 218],
    [13248522, 44100, 300],
    [14751744, 44100, 335],
  ])('%i samples at %i Hz → %i s', (count, rate, sec) => {
    expect(engineLengthOf(count, rate)).toBe(sec)
  })
})

// The damage review repairs a row in place: from and to are the same file and its size never
// changes, so the only proof the repair has not landed yet is the trackData the scan read.
describe.each(['2.18', '3.0.2'] as const)('a damage repair on a %s library', (schema) => {
  const scanned = { sampleRate: RATE, sampleCount: RATE * 60 }

  async function lengthOf(lib: Library): Promise<unknown> {
    const db = await openDb(lib.dbPath)
    try {
      return one(db, 'SELECT length FROM Track WHERE id = 1').length
    } finally {
      db.close()
    }
  }

  const repair = (lib: Library, extra: object) => ({
    from: lib.oldFile,
    to: lib.oldFile,
    fromBytes: 100,
    expectTrackData: scanned,
    ...extra,
  })

  it("sets the length from the row's own trackData when the repair asks", async () => {
    const lib = await analysedLibrary(schema)
    const [result] = await repointEngineTracks(lib.dir, [repair(lib, { fixLength: true })])
    expect(result).toEqual({ written: true, id: '1' })
    expect(await lengthOf(lib)).toBe(60)
  })

  // Engine leaves fileBytes empty on some rows: the size cannot vouch for the repair there,
  // and the trackData the scan read is what keeps it from landing twice.
  it('repairs a row with no size by its trackData alone and records the size', async () => {
    const lib = await analysedLibrary(schema)
    const db = await openDb(lib.dbPath)
    db.run('UPDATE Track SET fileBytes = NULL')
    await writeFile(lib.dbPath, db.export())
    db.close()
    const move = {
      from: lib.oldFile,
      to: lib.oldFile,
      expectTrackData: scanned,
      engineShift: { trimmedMs: 0, sampleRateHz: 48000, sampleCount: 48000 * 60 },
    }
    expect((await repointEngineTracks(lib.dir, [move]))[0]).toEqual({ written: true, id: '1' })
    const after = await openDb(lib.dbPath)
    expect(one(after, 'SELECT fileBytes FROM Track').fileBytes).toBe(100)
    after.close()
    expect((await repointEngineTracks(lib.dir, [move]))[0]).toEqual({
      written: false,
      reason: 'no-match',
    })
  })

  it('writes nothing when the row no longer holds the trackData the scan read', async () => {
    const lib = await analysedLibrary(schema)
    const bytes = await readFile(lib.dbPath)
    const [result] = await repointEngineTracks(lib.dir, [
      repair(lib, {
        expectTrackData: { sampleRate: 48000, sampleCount: 48000 * 60 },
        engineShift: { trimmedMs: 0, sampleRateHz: 48000, sampleCount: 48000 * 60 },
      }),
    ])
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // A repair stacked with a save that rated the track (see stackRepoint): the repair already
  // landed, so its positions stay, but the stars are not the repair's to drop.
  it('writes the stars alone when the row no longer holds the trackData the scan read', async () => {
    const lib = await analysedLibrary(schema)
    const before = await lengthOf(lib)
    const [result] = await repointEngineTracks(lib.dir, [
      repair(lib, {
        expectTrackData: { sampleRate: 48000, sampleCount: 48000 * 60 },
        engineShift: { trimmedMs: 0, sampleRateHz: 48000, sampleCount: 48000 * 60 },
        fixLength: true,
        engineRating: 80,
      }),
    ])
    expect(result).toEqual({ written: true, id: '1' })
    const db = await openDb(lib.dbPath)
    expect(one(db, 'SELECT rating FROM Track WHERE id = 1')).toEqual({ rating: 80 })
    db.close()
    expect(await lengthOf(lib)).toBe(before)
  })

  it('moves the positions once when the same repair is handed again', async () => {
    const lib = await analysedLibrary(schema)
    const move = repair(lib, {
      engineShift: { trimmedMs: 0, sampleRateHz: 48000, sampleCount: 48000 * 60 },
    })
    expect((await repointEngineTracks(lib.dir, [move]))[0]).toEqual({ written: true, id: '1' })
    const once = await positionsOf(lib)
    expect(once.rate).toBe(48000)
    expect((await repointEngineTracks(lib.dir, [move]))[0]).toEqual({
      written: false,
      reason: 'no-match',
    })
    expect(await positionsOf(lib)).toEqual(once)
  })
})

// Engine's own rows for PCM, read from a real library (30/10), are the stream's bitrate in
// rounded kbps (rate × depth × channels). A lossy file's is its stream bitrate too. What it
// stores for FLAC or ALAC was not measured, so those say nothing.
describe('engineBitrateKbps', () => {
  it.each([
    ['pcm_s16le', 1_411_200, 1411],
    ['pcm_s24be', 2_116_800, 2117],
    ['pcm_s16be', 1_536_000, 1536],
    ['pcm_s24le', 2_304_000, 2304],
    ['pcm_s16le', 2_822_400, 2822],
    ['mp3', 320_000, 320],
    ['aac', 255_896, 256],
  ])('is %s at %i b/s = %i', (codecName, bitRate, kbps) => {
    expect(engineBitrateKbps({ codecName, bitRate })).toBe(kbps)
  })

  it('is none for a lossy stream that reports no bitrate', () => {
    expect(engineBitrateKbps({ codecName: 'mp3' })).toBeNull()
  })

  it.each(['flac', 'alac'])('says nothing for %s', (codecName) => {
    expect(engineBitrateKbps({ codecName, bitRate: 900_000 })).toBeUndefined()
  })
})

describe('engineRowFinder', () => {
  it('resolves a file on disk only when the library has a row of that name, since a selection of thousands asks for files Engine DJ never held', () => {
    const key = vi.fn((path: string) => path.toLowerCase())
    const find = engineRowFinder('/lib/Engine Library', [{ path: '/music/Held.wav' }])
    expect(find('/music/Never Imported.wav', key)).toEqual([])
    expect(key).not.toHaveBeenCalled()
    expect(find('/MUSIC/held.wav', key)).toEqual([{ path: '/music/Held.wav' }])
  })
})
