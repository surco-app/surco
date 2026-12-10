// Counts real readFile calls so the memoization tests can assert the m.db bytes were
// (or weren't) actually re-read, without replacing the real read/parse behaviour the
// rest of this suite depends on.
const { readFileCalls } = vi.hoisted(() => ({ readFileCalls: { count: 0 } }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const readFile: typeof real.readFile = ((...args: Parameters<typeof real.readFile>) => {
    readFileCalls.count += 1
    return real.readFile(...args)
  }) as typeof real.readFile
  return { ...real, readFile }
})

// Records every path resolved, so a test can assert which library rows were looked up.
const { resolvedPaths } = vi.hoisted(() => ({ resolvedPaths: [] as string[] }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const realpathSync = ((path: string) => {
    resolvedPaths.push(String(path))
    return real.realpathSync(path)
  }) as typeof real.realpathSync
  return { ...real, realpathSync }
})

// Flipped by the test that needs the database swap to fail after the staged file has
// really been written — the one window where a leftover tmp can be observed.
const { swap } = vi.hoisted(() => ({ swap: { fails: false } }))
vi.mock('./renameRetry', async (importOriginal) => {
  const real = await importOriginal<typeof import('./renameRetry')>()
  return {
    ...real,
    renameWithRetry: async (from: string, to: string, deps?: unknown) => {
      if (swap.fails) throw Object.assign(new Error('EPERM: swap refused'), { code: 'EPERM' })
      return real.renameWithRetry(from, to, deps as Parameters<typeof real.renameWithRetry>[2])
    },
  }
})

import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { chmod, mkdtemp, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import SqliteDatabase from 'better-sqlite3-multiple-ciphers'
import initSqlJs, { type Database } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorKeyOf } from '../shared/errorKeys'
import type { TrackMetadata } from '../shared/types'
import { buildEngineDatabase } from './engine'
import {
  addToEngineLibrary,
  dumpEngineLibrary,
  setEngineWriteGatherMs,
  withEngineDatabase,
} from './engineLibrary'
import { isEngineDjRunning } from './engineProcess'
import { backupOf } from './libraryBackups'
import { copyFolder, listCopies } from './libraryHistory'
import { createSessionBackup } from './rekordboxSessionBackup'

// The real probe shells out to pgrep/tasklist; tests pin it so they never depend on
// what happens to be running on the machine (Engine DJ itself, for instance).
vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))

// The writer waits a moment before each rewrite to gather the tracks still finishing; the
// suite writes immediately unless a test is about that wait.
beforeEach(() => setEngineWriteGatherMs(0))
const meta = (over: Partial<TrackMetadata> = {}): TrackMetadata => ({
  title: 'One',
  artist: 'A',
  album: 'LP',
  albumArtist: '',
  year: '2020',
  genre: 'House',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '128',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
  ...over,
})

// Re-open the written m.db with the same SQLite engine Engine DJ would, so the tests
// assert against the real database the way Engine reads it.
async function open(path: string): Promise<Database> {
  const require = createRequire(import.meta.url)
  const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
  const wasmBinary = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  const SQL = await initSqlJs({ wasmBinary })
  return new SQL.Database(await readFile(path))
}
function rows(db: Database, sql: string): Record<string, unknown>[] {
  const stmt = db.prepare(sql)
  const out: Record<string, unknown>[] = []
  while (stmt.step()) out.push(stmt.getAsObject())
  stmt.free()
  return out
}

// A converted file the library rows will point at; the content only matters for its size.
async function makeFile(dir: string, name: string): Promise<string> {
  const p = join(dir, name)
  await writeFile(p, 'audio-bytes')
  return p
}

// What a crash leaves on disk: the database and its journal as they stood while a
// connection was still mid-work, put back after that connection is gone (closing it
// cleanly would have folded or removed the journal).
function leaveBehind(dbPath: string, journal: string, work: (db: SqliteDatabase.Database) => void) {
  const engine = new SqliteDatabase(dbPath)
  work(engine)
  copyFileSync(dbPath, `${dbPath}.crash`)
  copyFileSync(journal, `${journal}.crash`)
  if (engine.inTransaction) engine.exec('ROLLBACK')
  engine.close()
  copyFileSync(`${dbPath}.crash`, dbPath)
  copyFileSync(`${journal}.crash`, journal)
}

function beforeFolds(dbPath: string): string[] {
  const dir = dirname(backupOf(dbPath, 'backup'))
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => name.startsWith('before-fold-'))
    .map((name) => join(dir, name))
}

describe('addToEngineLibrary', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'surco-engine-'))
  })

  it('bootstraps a valid Engine library at the configured folder when none exists', async () => {
    const lib = join(root, 'fresh', 'Engine Library')
    const file = await makeFile(root, 'one.aiff')
    await addToEngineLibrary(lib, file, meta())
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'PRAGMA integrity_check').map((r) => r.integrity_check)).toEqual(['ok'])
    expect(rows(db, 'SELECT uuid FROM Information')).toHaveLength(1)
    const tracks = rows(db, 'SELECT * FROM Track')
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({
      path: '../../one.aiff',
      filename: 'one.aiff',
      fileType: 'aiff',
      title: 'One',
      artist: 'A',
      bpm: 128,
      year: 2020,
      isAvailable: 1,
      isAnalyzed: 0,
    })
    db.close()
  })

  // The whole point of the destination: conversions land in the DJ's real library, so
  // an add must extend it — never rebuild it — and leave a backup of the previous file.
  it('appends into an existing library, keeping its rows and backing up the database', async () => {
    const lib = join(root, 'existing', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(lib, 'Database2'), { recursive: true })
    await writeFile(
      dbPath,
      await buildEngineDatabase(
        [
          {
            relativePath: 'Music/old.mp3',
            filename: 'old.mp3',
            fileType: 'mp3',
            fileBytes: 10,
            title: 'Old',
            artist: 'X',
            album: '',
            genre: '',
            comment: '',
            bpm: null,
            bpmAnalyzed: null,
            year: null,
            durationSec: null,
            rating: 0,
          },
        ],
        'Sets',
      ),
    )
    const before = await readFile(dbPath)
    // A read-only backup from an earlier add: copied over in place it was refused, and the
    // whole add with it.
    mkdirSync(dirname(backupOf(join(lib, 'Database2', 'm.db'), 'backup')), { recursive: true })
    await writeFile(backupOf(join(lib, 'Database2', 'm.db'), 'backup'), 'stale')
    await chmod(backupOf(join(lib, 'Database2', 'm.db'), 'backup'), 0o444)
    const file = await makeFile(root, 'two.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Two' }))
    const db = await open(dbPath)
    expect(rows(db, 'SELECT title FROM Track ORDER BY id').map((r) => r.title)).toEqual([
      'Old',
      'Two',
    ])
    expect(rows(db, 'SELECT title FROM Playlist ORDER BY id').map((r) => r.title)).toEqual(['Sets'])
    db.close()
    expect(await readFile(backupOf(join(lib, 'Database2', 'm.db'), 'backup'))).toEqual(before)
  })

  // A run's adds reach Engine in several writes when the conversions are slow, and each
  // write's own backup replaced the last, so after a run the backup could only undo the
  // final track. The run's copy is taken once, before its first write, and holds the
  // library as it was before converting.
  it("keeps the library as it was before the run's first write, however many writes follow", async () => {
    const lib = join(root, 'run-backup', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(lib, 'Database2'), { recursive: true })
    await writeFile(dbPath, await buildEngineDatabase([], 'Sets'))
    const before = await readFile(dbPath)
    const session = createSessionBackup({})
    const sessionBackup = (path: string) => session.ensure(path)

    await addToEngineLibrary(
      lib,
      await makeFile(root, 'run-1.aiff'),
      meta({ title: 'One' }),
      undefined,
      undefined,
      sessionBackup,
    )
    await addToEngineLibrary(
      lib,
      await makeFile(root, 'run-2.aiff'),
      meta({ title: 'Two' }),
      undefined,
      undefined,
      sessionBackup,
    )

    const [first] = await listCopies(dbPath)
    expect((await readFile(join(copyFolder(first), 'm.db'))).equals(before)).toBe(true)
  })

  // A zero-byte m.db is what an interrupted Engine write, a crashed session or a
  // cloud-sync placeholder leaves behind — precisely when the backup matters most. It
  // used to take the "existing library" branch (0 >= 0), so the empty file was copied
  // OVER a good backup before the read blew up on the missing schema: the one copy that
  // could have saved the user, destroyed by a run that then failed anyway.
  it('does not overwrite the backup with an empty database', async () => {
    const lib = join(root, 'empty-db', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    const backup = backupOf(join(lib, 'Database2', 'm.db'), 'backup')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(lib, 'Database2'), { recursive: true })
    await mkdir(dirname(backup), { recursive: true })
    await writeFile(backup, await buildEngineDatabase([], 'Sets'))
    const goodBackupSize = (await stat(backup)).size
    // The interrupted write: the library file exists but carries nothing.
    await writeFile(dbPath, '')

    const file = await makeFile(root, 'empty-case.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Rebuilt' }))

    expect((await stat(backup)).size).toBe(goodBackupSize)
  })

  // With no usable library to extend, the add has to rebuild one rather than throw on a
  // schema that was never written — otherwise the conversion fails for a file the user
  // has nothing to do with.
  it('rebuilds the library when the database file is empty', async () => {
    const lib = join(root, 'empty-rebuild', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(lib, 'Database2'), { recursive: true })
    await writeFile(dbPath, '')

    const file = await makeFile(root, 'rebuild.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Rebuilt' }))

    const db = await open(dbPath)
    expect(rows(db, 'SELECT title FROM Track').map((r) => r.title)).toEqual(['Rebuilt'])
    db.close()
  })

  // The write is staged in m.db.surco-tmp and renamed over the library. When that rename
  // cannot land — Engine relaunched into the window, the volume went read-only — the
  // staged file used to stay in the user's Database2 folder for good: a partial database
  // blob sitting next to their real library under a fixed name. traktorNmlLibrary already
  // documents why a leftover tmp is not acceptable and deletes its own; this is the same
  // contract, and it was missing here.
  it('cleans up the staged database when the swap cannot land', async () => {
    const lib = join(root, 'locked-swap', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    const file = await makeFile(root, 'locked.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'First' }))
    // The swap is what fails, not the staging: everything up to it has to run for real,
    // so the tmp genuinely exists on disk by the time cleanup is expected to remove it.
    swap.fails = true

    await addToEngineLibrary(lib, file, meta({ title: 'Second' })).catch(() => {})
    swap.fails = false

    expect(existsSync(`${dbPath}.surco-tmp`)).toBe(false)
  })

  it('stores a comma-decimal BPM as a tempo, because a pasted or filled value never went through the field', async () => {
    const lib = join(root, 'comma-bpm', 'Engine Library')
    const file = await makeFile(root, 'comma.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Comma', bpm: '128,5' }))
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT * FROM Track')[0]).toMatchObject({ bpmAnalyzed: 128.5 })
    db.close()
  })

  // Re-converting an edited track must update its row, not import a duplicate — and it
  // must not reset analysis columns Engine already filled for that file.
  it('updates the existing row for a path instead of duplicating it', async () => {
    const lib = join(root, 'upsert', 'Engine Library')
    const file = await makeFile(root, 'three.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'First pass' }))
    const dbPath = join(lib, 'Database2', 'm.db')
    const before = await open(dbPath)
    before.run('UPDATE Track SET isAnalyzed = 1')
    await writeFile(dbPath, before.export())
    before.close()
    await addToEngineLibrary(lib, file, meta({ title: 'Second pass', bpm: '130' }))
    const db = await open(dbPath)
    const tracks = rows(db, 'SELECT * FROM Track')
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ title: 'Second pass', bpm: 130, isAnalyzed: 1 })
    db.close()
  })

  // A conversion that replaces a file the library already has (an MP3 upgraded to AIFF)
  // must move that row onto the new file, not add a second one: the old row holds the
  // playlists and cues, and a twin without them is the duplicate the user then has to sort
  // out by hand.
  it('moves the row of the file a conversion replaces instead of adding a second one', async () => {
    const lib = join(root, 'replace', 'Engine Library')
    const old = await makeFile(root, 'replaced.mp3')
    await addToEngineLibrary(lib, old, meta({ title: 'Old' }))
    const dbPath = join(lib, 'Database2', 'm.db')
    const before = await open(dbPath)
    before.run("UPDATE Track SET isAnalyzed = 1, quickCues = X'01020304', bitrate = 320")
    await writeFile(dbPath, before.export())
    before.close()

    const file = await makeFile(root, 'replaced.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'New' }), undefined, old)

    const db = await open(dbPath)
    const tracks = rows(
      db,
      'SELECT id, path, filename, fileType, bitrate, title, isAnalyzed, quickCues FROM Track',
    )
    expect(tracks).toEqual([
      {
        id: 1,
        path: '../../replaced.aiff',
        filename: 'replaced.aiff',
        fileType: 'aiff',
        bitrate: null,
        title: 'New',
        isAnalyzed: 1,
        quickCues: new Uint8Array([1, 2, 3, 4]),
      },
    ])
    db.close()
  })

  // Each resolve pays an lstat per path component, on a NAS library too, and a batch
  // runs this lookup once per converted file: resolving every row of the library each
  // time grew with library size times batch size.
  it('resolves only the rows that share the replaced file name', async () => {
    const lib = join(root, 'replace-narrow', 'Engine Library')
    const old = await makeFile(root, 'narrow.mp3')
    await addToEngineLibrary(lib, old, meta({ title: 'Old' }))
    for (let i = 0; i < 5; i++)
      await addToEngineLibrary(lib, await makeFile(root, `other-${i}.mp3`), meta())
    resolvedPaths.length = 0

    const file = await makeFile(root, 'narrow.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'New' }), undefined, old)

    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, "SELECT id FROM Track WHERE path LIKE '%narrow%'")).toEqual([{ id: 1 }])
    db.close()
    expect(resolvedPaths.filter((p) => p.includes('other-'))).toEqual([])
  })

  // Engine fills Track.length (and the analyzed BPM) when IT analyzes the file; Surco
  // never knows the duration at convert time. A re-convert used to write length = NULL
  // (and null BPM columns when the tag carried none) while leaving isAnalyzed = 1 — the
  // row lost its duration forever, since Engine never re-analyzes an analyzed track.
  it('keeps the length and BPM Engine analyzed when the re-convert knows nothing better', async () => {
    const lib = join(root, 'analysis', 'Engine Library')
    const file = await makeFile(root, 'four.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'First' }))
    const dbPath = join(lib, 'Database2', 'm.db')
    const before = await open(dbPath)
    before.run('UPDATE Track SET isAnalyzed = 1, length = 245, bpm = 127, bpmAnalyzed = 127.25')
    await writeFile(dbPath, before.export())
    before.close()

    await addToEngineLibrary(lib, file, meta({ title: 'Second', bpm: '' }))

    const db = await open(dbPath)
    const tracks = rows(db, 'SELECT * FROM Track')
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({
      title: 'Second',
      length: 245,
      bpm: 127,
      bpmAnalyzed: 127.25,
      isAnalyzed: 1,
    })
    db.close()
  })

  // APFS treats NFC and NFD names as one file, but the byte-exact SQL path match saw
  // two: a re-convert of a file whose on-disk name arrived NFD (browser/Soulseek
  // downloads) under an NFC-composed name from the renderer inserted a twin row — the
  // old one keeping the cues, the playlist listing both.
  it('matches an existing row whose path differs only in Unicode normalization', async () => {
    const lib = join(root, 'nfd', 'Engine Library')
    const file = await makeFile(root, 'cancio\u0301n.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'First' }))

    await addToEngineLibrary(lib, join(root, 'canci\u00f3n.aiff'), meta({ title: 'Second' }))

    const db = await open(join(lib, 'Database2', 'm.db'))
    const tracks = rows(db, 'SELECT * FROM Track')
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ title: 'Second' })
    db.close()
  })

  // The engine-open guard runs before the batch's reads (covers, file stats); Engine
  // launched in that window loads the pre-write library and its save-on-quit silently
  // reverts everything the batch added. A second check right before the rename shrinks
  // the vulnerable window from the whole batch to the swap itself.
  it('aborts the write when Engine DJ opens mid-batch, leaving the library untouched', async () => {
    const lib = join(root, 'race', 'Engine Library')
    const file = await makeFile(root, 'five.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Seed' }))
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    await expect(addToEngineLibrary(lib, file, meta({ title: 'Changed' }))).rejects.toThrow()

    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT title FROM Track')[0].title).toBe('Seed')
    db.close()
  })

  // Engine grades tracks on a 0-100 scale (20 per star), not the "1"-"5" tag value —
  // writing the raw star count reads as no stars in Engine's rating column.
  it("maps the tag's stars onto Engine's 0-100 rating scale, updating on re-convert", async () => {
    const lib = join(root, 'rating', 'Engine Library')
    const file = await makeFile(root, 'rated.aiff')
    await addToEngineLibrary(lib, file, meta({ rating: '5' }))
    const dbPath = join(lib, 'Database2', 'm.db')
    const first = await open(dbPath)
    expect(rows(first, 'SELECT rating FROM Track')[0].rating).toBe(100)
    first.close()
    await addToEngineLibrary(lib, file, meta({ rating: '3' }))
    const db = await open(dbPath)
    expect(rows(db, 'SELECT rating FROM Track')[0].rating).toBe(60)
    db.close()
  })

  // Engine DJ, like any SQLite program, can leave m.db-wal behind with frames in it: a
  // crash does, and the file can keep its size after Engine closes. Read as "Engine is
  // open", that file blocked every write for good, through uninstalls and reboots, until
  // the DJ found and deleted it by hand. With Engine closed, the frames are folded into
  // m.db and the write goes ahead without losing what Engine saved in them.
  it('writes over a journal Engine left behind, keeping what Engine saved in it', async () => {
    const lib = join(root, 'leftover-wal', 'Engine Library')
    const file = await makeFile(root, 'leftover.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    leaveBehind(dbPath, `${dbPath}-wal`, (engine) => {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'Saved by Engine'").run()
    })
    expect((await stat(`${dbPath}-wal`)).size).toBeGreaterThan(0)

    await addToEngineLibrary(lib, await makeFile(root, 'after.aiff'), meta({ title: 'After' }))

    const db = await open(dbPath)
    expect(rows(db, 'SELECT title FROM Track ORDER BY id').map((r) => r.title)).toEqual([
      'Saved by Engine',
      'After',
    ])
    db.close()
  })

  // A crash in the middle of a transaction leaves a hot rollback journal: SQLite undoes
  // the half-written transaction the next time anyone opens the file. That undo is what
  // Engine itself would do, so it no longer reads as Engine holding the library.
  it('rolls back a journal a crash left hot and then writes', async () => {
    const lib = join(root, 'leftover-journal', 'Engine Library')
    const file = await makeFile(root, 'crashed.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    leaveBehind(dbPath, `${dbPath}-journal`, (engine) => {
      engine.pragma('cache_size = 1')
      engine.exec('BEGIN')
      const half = engine.prepare("UPDATE Track SET title = 'Half written', comment = ?")
      for (let i = 0; i < 200; i++) half.run('x'.repeat(4000))
    })
    expect((await stat(`${dbPath}-journal`)).size).toBeGreaterThan(0)

    await addToEngineLibrary(lib, await makeFile(root, 'later.aiff'), meta({ title: 'Later' }))

    const db = await open(dbPath)
    expect(rows(db, 'SELECT title FROM Track ORDER BY id').map((r) => r.title)).toEqual([
      'One',
      'Later',
    ])
    db.close()
  })

  // A program still reading the library (Engine under a name the process check misses,
  // a sync tool) keeps its snapshot in the -wal, and folding past it is impossible: then
  // the library is in use, and rewriting m.db underneath would corrupt it.
  it('refuses to write while another connection still reads the journal', async () => {
    const lib = join(root, 'locked', 'Engine Library')
    const file = await makeFile(root, 'four.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    const engine = new SqliteDatabase(dbPath)
    const reader = new SqliteDatabase(dbPath)
    try {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'First'").run()
      reader.exec('BEGIN')
      reader.prepare('SELECT count(*) FROM Track').get()
      engine.prepare("UPDATE Track SET title = 'Second'").run()

      await expect(addToEngineLibrary(lib, file, meta())).rejects.toThrow('SURCO_ERR:engineDjOpen')
    } finally {
      reader.close()
      engine.close()
    }
  })

  // Only a connection inside a read transaction blocks a checkpoint. A program that keeps
  // the library open but idle would see its frames folded and m.db replaced under it.
  it('refuses to write while another connection keeps the library open, even idle', async () => {
    const lib = join(root, 'idle', 'Engine Library')
    const file = await makeFile(root, 'idle.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    const engine = new SqliteDatabase(dbPath)
    try {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'Idle'").run()

      await expect(addToEngineLibrary(lib, file, meta())).rejects.toThrow('SURCO_ERR:engineDjOpen')
      expect((await stat(`${dbPath}-wal`)).size).toBeGreaterThan(0)
    } finally {
      engine.close()
    }
  })

  // A rollback-mode program mid-transaction holds its -journal; that journal is not hot,
  // so SQLite would leave it, and a fold that reported success let the swap go ahead.
  it('refuses to write while another connection is mid-transaction in rollback mode', async () => {
    const lib = join(root, 'mid-transaction', 'Engine Library')
    const file = await makeFile(root, 'mid.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    const engine = new SqliteDatabase(dbPath)
    try {
      engine.pragma('cache_size = 1')
      engine.exec('BEGIN')
      const half = engine.prepare("UPDATE Track SET title = 'Half written', comment = ?")
      for (let i = 0; i < 200; i++) half.run('x'.repeat(4000))
      expect((await stat(`${dbPath}-journal`)).size).toBeGreaterThan(0)

      await expect(addToEngineLibrary(lib, file, meta())).rejects.toThrow('SURCO_ERR:engineDjOpen')
    } finally {
      engine.exec('ROLLBACK')
      engine.close()
    }
  })

  // Frames that appear after the library was read are a write the swap would throw away:
  // the check right before the swap refuses them rather than folding them.
  it('refuses the swap when Engine writes to the library after it was read', async () => {
    const lib = join(root, 'late-write', 'Engine Library')
    const file = await makeFile(root, 'late.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    let checks = 0
    vi.mocked(isEngineDjRunning).mockImplementation(async () => {
      checks += 1
      if (checks === 2) {
        leaveBehind(dbPath, `${dbPath}-wal`, (engine) => {
          engine.pragma('journal_mode = WAL')
          engine.pragma('wal_autocheckpoint = 0')
          engine.prepare("UPDATE Track SET title = 'Written meanwhile'").run()
        })
      }
      return false
    })
    try {
      await expect(
        addToEngineLibrary(lib, await makeFile(root, 'late-2.aiff'), meta()),
      ).rejects.toThrow('SURCO_ERR:engineDjOpen')
    } finally {
      vi.mocked(isEngineDjRunning).mockImplementation(async () => false)
    }

    const engine = new SqliteDatabase(dbPath, { readonly: true })
    expect(engine.prepare('SELECT title FROM Track').all()).toEqual([
      { title: 'Written meanwhile' },
    ])
    engine.close()
  })

  // A zero-byte m.db (an interrupted write, a cloud placeholder) beside a -wal: SQLite
  // deletes that -wal as belonging to no database, and it may be the only copy of the
  // library. It is left on disk and the write refused.
  it('leaves a journal beside an empty m.db where it is', async () => {
    const lib = join(root, 'empty-beside-wal', 'Engine Library')
    const dbPath = join(lib, 'Database2', 'm.db')
    mkdirSync(dirname(dbPath), { recursive: true })
    await writeFile(dbPath, '')
    await writeFile(`${dbPath}-wal`, 'frames of the only copy')

    await expect(
      addToEngineLibrary(lib, await makeFile(root, 'empty.aiff'), meta()),
    ).rejects.toThrow('SURCO_ERR:engineDjOpen')
    expect(await readFile(`${dbPath}-wal`, 'utf8')).toBe('frames of the only copy')
  })

  // The fold changes the DJ's library in place, before the per-write backup is taken, so
  // the files as they stood are copied aside first.
  it('keeps a copy of the library and its journal as they were before folding', async () => {
    const lib = join(root, 'fold-backup', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'kept.aiff'), meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    leaveBehind(dbPath, `${dbPath}-wal`, (engine) => {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'In the journal'").run()
    })
    const wal = await readFile(`${dbPath}-wal`)

    await addToEngineLibrary(lib, await makeFile(root, 'kept-2.aiff'), meta())

    const [first] = beforeFolds(dbPath)
    expect((await readdir(first)).sort()).toEqual(['m.db', 'm.db-wal'])
    expect(await readFile(join(first, 'm.db-wal'))).toEqual(wal)

    // A later fold of another kind of journal must not land among the first one's files:
    // put back together, a stale journal beside a newer m.db would be replayed over it.
    leaveBehind(dbPath, `${dbPath}-journal`, (engine) => {
      engine.pragma('journal_mode = DELETE')
      engine.pragma('cache_size = 1')
      engine.exec('BEGIN')
      const half = engine.prepare('UPDATE Track SET comment = ?')
      for (let i = 0; i < 200; i++) half.run('x'.repeat(4000))
    })
    await addToEngineLibrary(lib, await makeFile(root, 'kept-3.aiff'), meta())

    const second = beforeFolds(dbPath).find((dir) => dir !== first) as string
    expect((await readdir(first)).sort()).toEqual(['m.db', 'm.db-wal'])
    expect((await readdir(second)).sort()).toEqual(['m.db', 'm.db-journal'])
  })

  // A copy made while another program writes is torn, and a fold that does not happen
  // has nothing to undo: its copy goes with it, and nothing piles up per refused write.
  it('keeps no copy when the fold does not happen', async () => {
    const lib = join(root, 'refused-fold', 'Engine Library')
    const file = await makeFile(root, 'refused.aiff')
    await addToEngineLibrary(lib, file, meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    const engine = new SqliteDatabase(dbPath)
    try {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'Held'").run()
      await expect(addToEngineLibrary(lib, file, meta())).rejects.toThrow('SURCO_ERR:engineDjOpen')
    } finally {
      engine.close()
    }
    expect(beforeFolds(dbPath)).toEqual([])
  })

  // PERSIST journal mode zeroes the journal's header at commit and keeps the file at its
  // size. Nothing in it is live, and SQLite has nothing to fold, so reading its size as
  // "Engine is open" blocked every write for good.
  it('writes beside a journal whose header a clean commit zeroed', async () => {
    const lib = join(root, 'persist', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'persist.aiff'), meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    const engine = new SqliteDatabase(dbPath)
    engine.pragma('journal_mode = PERSIST')
    engine.prepare("UPDATE Track SET title = 'Committed'").run()
    engine.close()
    expect((await stat(`${dbPath}-journal`)).size).toBeGreaterThan(0)

    await addToEngineLibrary(lib, await makeFile(root, 'persist-2.aiff'), meta({ title: 'Two' }))

    const db = await open(dbPath)
    expect(rows(db, 'SELECT title FROM Track ORDER BY id').map((r) => r.title)).toEqual([
      'Committed',
      'Two',
    ])
    db.close()
  })

  // A restore and the recovery at launch take the queue only to have the library to
  // themselves. Folding there rewrote the DJ's m.db before anything was asked of it, and
  // folded away the frames a restore refuses to overwrite.
  it('folds nothing for a task that only takes the queue', async () => {
    const lib = join(root, 'queue-only', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'queue.aiff'), meta())
    const dbPath = join(lib, 'Database2', 'm.db')
    leaveBehind(dbPath, `${dbPath}-wal`, (engine) => {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      engine.prepare("UPDATE Track SET title = 'Left'").run()
    })
    const wal = await readFile(`${dbPath}-wal`)

    await withEngineDatabase(dbPath, async () => {})

    expect(await readFile(`${dbPath}-wal`)).toEqual(wal)
  })

  // The renderer is the only side with an i18next catalogue, and the IPC hop keeps
  // nothing but the message, so this guard has to stamp a key rather than phrase the
  // failure itself. Asserting on /Engine DJ/ alone passed in all five languages while
  // the sentence reached every user in Spanish.
  it('names the failure with a key the renderer can translate', async () => {
    const lib = join(root, 'keyed', 'Engine Library')
    const file = await makeFile(root, 'keyed.aiff')
    await addToEngineLibrary(lib, file, meta())
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(true)

    const error = await addToEngineLibrary(lib, file, meta()).catch((e: Error) => e)

    expect(errorKeyOf((error as Error).message)).toBe('engineDjOpen')
  })

  // Journal files are only non-empty mid-transaction, so the reliable "Engine DJ is
  // open" signal is the process itself: it loads the library once at launch, never
  // re-reads it, and our rename-over-m.db would orphan the file its connection holds.
  it('refuses to write while the Engine DJ process is running', async () => {
    const lib = join(root, 'process', 'Engine Library')
    const file = await makeFile(root, 'six.aiff')
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(true)
    await expect(addToEngineLibrary(lib, file, meta())).rejects.toThrow('SURCO_ERR:engineDjOpen')
  })

  // Bulk conversions finish in parallel; every add must land even when they overlap,
  // because the writer serializes whole-file rewrites of the same database.
  it('lands every track from overlapping adds', async () => {
    const lib = join(root, 'parallel', 'Engine Library')
    const files = await Promise.all(['p1.aiff', 'p2.aiff', 'p3.aiff'].map((n) => makeFile(root, n)))
    await Promise.all(files.map((f, i) => addToEngineLibrary(lib, f, meta({ title: `P${i + 1}` }))))
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT title FROM Track ORDER BY title').map((r) => r.title)).toEqual([
      'P1',
      'P2',
      'P3',
    ])
    db.close()
  })
})

describe('addToEngineLibrary — playlist membership', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'surco-engine-pl-'))
  })

  it('registers a track in the collection without putting it in any playlist', async () => {
    const lib = join(root, 'fresh', 'Engine Library')
    const file = await makeFile(root, 'one.aiff')
    await addToEngineLibrary(lib, file, meta())
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT * FROM Track')).toHaveLength(1)
    expect(rows(db, 'SELECT * FROM Playlist')).toHaveLength(0)
    expect(rows(db, 'SELECT * FROM PlaylistEntity')).toHaveLength(0)
    db.close()
  })
})

describe('addToEngineLibrary — album art', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'surco-engine-art-'))
  })

  async function makeCover(name: string, bytes: string): Promise<string> {
    const p = join(root, name)
    await writeFile(p, bytes)
    return p
  }

  // Engine renders artwork only from its own AlbumArt blobs — the file's embedded
  // picture is never read — so the add must store the cover and point the row at it.
  it('stores the cover as an AlbumArt blob and points the track at it', async () => {
    const lib = join(root, 'art', 'Engine Library')
    const file = await makeFile(root, 'a1.aiff')
    const cover = await makeCover('a1.jpg', 'jpeg-bytes-one')
    await addToEngineLibrary(lib, file, meta(), cover)
    const db = await open(join(lib, 'Database2', 'm.db'))
    const art = rows(db, 'SELECT id, hash, length(albumArt) AS bytes FROM AlbumArt WHERE id > 1')
    expect(art).toHaveLength(1)
    expect(art[0].bytes).toBe('jpeg-bytes-one'.length)
    expect(String(art[0].hash)).toMatch(/^[0-9a-f]{40}$/)
    expect(rows(db, 'SELECT albumArtId FROM Track')[0].albumArtId).toBe(art[0].id)
    db.close()
  })

  // Two tracks off one release share the same image; storing it once per track would
  // balloon the database with identical blobs.
  it('reuses the stored blob for a second track with the same cover', async () => {
    const lib = join(root, 'dedup-art', 'Engine Library')
    const cover = await makeCover('shared.jpg', 'jpeg-shared')
    await addToEngineLibrary(lib, await makeFile(root, 'a2.aiff'), meta({ title: 'A2' }), cover)
    await addToEngineLibrary(lib, await makeFile(root, 'a3.aiff'), meta({ title: 'A3' }), cover)
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT id FROM AlbumArt WHERE id > 1')).toHaveLength(1)
    const ids = rows(db, 'SELECT DISTINCT albumArtId FROM Track')
    expect(ids).toHaveLength(1)
    db.close()
  })

  // A re-convert with new artwork must swap the existing row's art, not strand it on
  // the old image.
  it('repoints an existing row at fresh artwork on re-convert', async () => {
    const lib = join(root, 'swap-art', 'Engine Library')
    const file = await makeFile(root, 'a4.aiff')
    await addToEngineLibrary(lib, file, meta(), await makeCover('old.jpg', 'old-art'))
    await addToEngineLibrary(lib, file, meta(), await makeCover('new.jpg', 'new-art'))
    const db = await open(join(lib, 'Database2', 'm.db'))
    const tracks = rows(db, 'SELECT albumArtId FROM Track')
    expect(tracks).toHaveLength(1)
    const art = rows(db, `SELECT albumArt FROM AlbumArt WHERE id = ${tracks[0].albumArtId}`)
    expect(new TextDecoder().decode(art[0].albumArt as Uint8Array)).toBe('new-art')
    db.close()
  })

  // No cover stays on the no-art sentinel — never a dangling albumArtId.
  it('leaves the track on the sentinel art row when no cover is given', async () => {
    const lib = join(root, 'no-art', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'a5.aiff'), meta())
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT albumArtId FROM Track')[0].albumArtId).toBe(1)
    db.close()
  })
})

describe('dumpEngineLibrary', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'surco-engine-dump-'))
  })

  // The membership check matches by title/artist/duration, the same shape the Apple
  // Music dump feeds the renderer's index with.
  it('reads the library rows as membership candidates', async () => {
    const lib = join(root, 'lib', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'd1.aiff'), meta({ title: 'Dump One' }))
    const { dumpEngineLibrary } = await import('./engineLibrary')
    expect(await dumpEngineLibrary(lib)).toEqual([{ title: 'Dump One', artist: 'A' }])
  })

  // No library yet (the user never converted there) is a normal state, not an error:
  // every row simply stays without a verdict.
  it('reports an empty library when the database is missing', async () => {
    const { dumpEngineLibrary } = await import('./engineLibrary')
    expect(await dumpEngineLibrary(join(root, 'nowhere', 'Engine Library'))).toEqual([])
  })
})

describe('dumpEngineLibrary — memoized by mtime', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'surco-engine-memo-'))
  })
  beforeEach(() => {
    readFileCalls.count = 0
  })

  // The 5-minute refocus refresh calls this on an m.db that has not changed since the
  // last successful dump; re-reading and re-parsing it every time is pure waste.
  it('does not re-read the database on a second call with an unchanged mtime', async () => {
    const lib = join(root, 'memo', 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'm1.aiff'), meta({ title: 'Memo One' }))
    readFileCalls.count = 0
    const first = await dumpEngineLibrary(lib)
    const callsAfterFirst = readFileCalls.count
    expect(callsAfterFirst).toBeGreaterThan(0)

    const second = await dumpEngineLibrary(lib)

    expect(second).toEqual(first)
    expect(readFileCalls.count).toBe(callsAfterFirst)
  })

  // Any change to the file (a re-convert, an Engine analysis) must invalidate the memo:
  // a stale in-memory result must never outlive the file it was read from.
  it('re-reads the database when its mtime changes', async () => {
    const lib = join(root, 'bump', 'Engine Library')
    const file = await makeFile(root, 'm2.aiff')
    await addToEngineLibrary(lib, file, meta({ title: 'Before' }))
    const dbPath = join(lib, 'Database2', 'm.db')
    const first = await dumpEngineLibrary(lib)
    expect(first).toEqual([{ title: 'Before', artist: 'A' }])

    const later = new Date(Date.now() + 60_000)
    await utimes(dbPath, later, later)
    await addToEngineLibrary(lib, file, meta({ title: 'After' }))

    expect(await dumpEngineLibrary(lib)).toEqual([{ title: 'After', artist: 'A' }])
  })

  // A memo keyed only by mtime (no path) would serve one library's rows for another —
  // the library folder is a user setting and can point anywhere.
  it('re-reads when a different library directory is requested', async () => {
    const libA = join(root, 'dir-a', 'Engine Library')
    const libB = join(root, 'dir-b', 'Engine Library')
    await addToEngineLibrary(libA, await makeFile(root, 'm3.aiff'), meta({ title: 'Dir A' }))
    await addToEngineLibrary(libB, await makeFile(root, 'm4.aiff'), meta({ title: 'Dir B' }))

    expect(await dumpEngineLibrary(libA)).toEqual([{ title: 'Dir A', artist: 'A' }])
    expect(await dumpEngineLibrary(libB)).toEqual([{ title: 'Dir B', artist: 'A' }])
  })

  // A failed read (missing/unreadable m.db) must not pin an empty result: once the
  // library becomes readable, the next call must actually read it.
  it('does not memoize a failed read', async () => {
    const lib = join(root, 'missing-then-present', 'Engine Library')
    expect(await dumpEngineLibrary(lib)).toEqual([])

    await addToEngineLibrary(lib, await makeFile(root, 'm5.aiff'), meta({ title: 'Appeared' }))

    expect(await dumpEngineLibrary(lib)).toEqual([{ title: 'Appeared', artist: 'A' }])
  })
})

describe('addToEngineLibrary — gathering a run', () => {
  // Every write rewrites the whole m.db (sql.js loads the file and exports it again), on
  // the main process. A batch's conversions finish a few seconds apart, so each one used to
  // arrive after the previous write and rewrite the library alone: hundreds of full
  // rewrites for one run. Waiting a moment first lets the tracks finishing close together
  // share one.
  it('writes tracks that finish a moment apart in one rewrite', async () => {
    const root = await mkdtemp(join(tmpdir(), 'surco-engine-gather-'))
    const lib = join(root, 'Engine Library')
    await addToEngineLibrary(lib, await makeFile(root, 'first.aiff'), meta({ title: 'First' }))
    const files = await Promise.all(['g1.aiff', 'g2.aiff', 'g3.aiff'].map((n) => makeFile(root, n)))
    setEngineWriteGatherMs(300)
    readFileCalls.count = 0

    const adds: Promise<void>[] = []
    for (const [i, f] of files.entries()) {
      adds.push(addToEngineLibrary(lib, f, meta({ title: `G${i + 1}` })))
      await new Promise((r) => setTimeout(r, 60))
    }
    await Promise.all(adds)

    expect(readFileCalls.count).toBe(1)
    const db = await open(join(lib, 'Database2', 'm.db'))
    expect(rows(db, 'SELECT title FROM Track ORDER BY title').map((r) => r.title)).toEqual([
      'First',
      'G1',
      'G2',
      'G3',
    ])
    db.close()
  })
})
