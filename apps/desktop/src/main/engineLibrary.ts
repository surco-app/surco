import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve as resolvePath } from 'node:path'
import log from 'electron-log/main'
import type { Database } from 'sql.js'
import { errorKeyOf, errorWithKey } from '../shared/errorKeys'
import { bpmText } from '../shared/metadata'
import { starsTagToEngineRating } from '../shared/rating'
import type { AppleMusicLookupCandidate, TrackMetadata } from '../shared/types'
import {
  type EngineTrack,
  initEngineLibrary,
  lastId,
  loadSqlJs,
  TRACK_COLUMNS,
  trackRow,
} from './engine'
import { foldEngineWal } from './enginePlaylists'
import { isEngineDjRunning } from './engineProcess'
import { whileNobodyReadsEngine } from './engineReadGate'
import { renameEngineDatabase } from './engineRename'
import { slowEngineLog } from './engineSlow'
import { backupOf } from './libraryBackups'
import { pathKey } from './libraryPathKey'
import { recordedRekordboxRepoint } from './rekordboxBatch'
import { writeBackup } from './rekordboxSessionBackup'

// Registers converted files in the user's own Engine DJ library (the "Engine DJ"
// conversion destination), unlike engine.ts's export which always builds a fresh
// library in a folder the user picks. Writing into a real library the user depends on
// is what shapes everything here: the previous m.db is backed up before each write, a
// non-empty WAL (Engine DJ open) refuses the write instead of corrupting it, columns
// are intersected with the live schema so a library Engine 4.x migrated forward still
// accepts our rows, and an existing row for the same path is updated — never duplicated,
// and never stripped of the analysis Engine already stored on it.

// Memoizes the last successful dump in process memory (one entry, not disk): the
// 5-minute refocus refresh calls dumpEngineLibrary on an m.db that is almost always
// unchanged, and readFile + sql.js parsing it every time is pure waste. Keyed by
// library dir + mtimeMs so a changed file (a re-convert, an Engine analysis) or a
// different configured library both miss and re-read. Surco's own writeBatch always
// bumps the file's mtime before this memo could see it (write-then-rename, see
// engineLibrary.ts writeBatch), so no manual invalidation is needed there.
let lastDump: { libraryDir: string; mtimeMs: number; result: AppleMusicLookupCandidate[] } | null =
  null

// Reads the library's title/artist/duration triples for the "already owned" membership
// check — the Engine counterpart of the Apple Music library dump, sharing its candidate
// shape so the renderer matches both with the same index. Read-only (plain readFile, no
// locks), so it is safe while Engine DJ itself is open; a missing or unreadable database
// simply reports an empty library, leaving every row's verdict undefined.
export async function dumpEngineLibrary(libraryDir: string): Promise<AppleMusicLookupCandidate[]> {
  const dbPath = join(libraryDir, 'Database2', 'm.db')
  let mtimeMs: number
  try {
    mtimeMs = (await stat(dbPath)).mtimeMs
  } catch {
    return []
  }
  if (lastDump && lastDump.libraryDir === libraryDir && lastDump.mtimeMs === mtimeMs) {
    return lastDump.result
  }
  const SQL = await loadSqlJs()
  let db: Database
  try {
    db = new SQL.Database(await readFile(dbPath))
  } catch {
    return []
  }
  try {
    const result = db.exec('SELECT title, artist, length FROM Track')
    const candidates = (result[0]?.values ?? []).flatMap(([title, artist, length]) => {
      if (!title || !artist) return []
      return [
        {
          title: String(title),
          artist: String(artist),
          ...(typeof length === 'number' && length > 0 && { durationSec: length }),
        },
      ]
    })
    lastDump = { libraryDir, mtimeMs, result: candidates }
    return candidates
  } catch {
    // A schema this query doesn't fit (some future Engine) degrades to "no verdicts",
    // never to a failed conversion pipeline.
    return []
  } finally {
    db.close()
  }
}

// The columns a re-converted file may change on an existing row. Deliberately
// metadata-only: isAnalyzed, length, cues and playlist memberships survive a
// re-export untouched — length is Engine's own analysis output (resolveTrack never
// knows it), so updating it could only ever null a value Engine derived, on a row
// Engine will not re-analyze.
const UPDATE_COLUMNS = [
  'bpm',
  'year',
  'filename',
  'bpmAnalyzed',
  'fileBytes',
  'title',
  'artist',
  'album',
  'genre',
  'comment',
  'fileType',
  'rating',
]

// BPM columns Engine also fills from its own analysis: a tag that carries a BPM should
// update them, but a tag without one must not null out what Engine derived.
const KEEP_WHEN_NULL = new Set(['bpm', 'bpmAnalyzed'])

const FILE_COLUMNS = new Set(['filename', 'fileBytes', 'fileType'])

interface PendingAdd {
  libraryDir: string
  filePath: string
  meta: TrackMetadata
  coverPath?: string
  // The file this conversion supersedes, when the user asked Surco to keep the library
  // pointing at converted files: its row moves onto the new file instead of a second row.
  replaces?: string
  sessionBackup?: (dbPath: string) => Promise<void>
  resolve: () => void
  reject: (e: unknown) => void
}

// sql.js edits are whole-file rewrites (load bytes → mutate → export), so concurrent
// adds against one database would clobber each other. Adds queue here and a single
// drain loop writes them; everything queued while a write is in flight lands in the
// next one, so a parallel bulk conversion pays one read/write per burst, not per track.
let pending: PendingAdd[] = []
let draining = false

const writing = new Map<string, Promise<unknown>>()

const slowWrite = slowEngineLog((line) => log.warn(line))

export function withEngineDatabase<T>(dbPath: string, task: () => Promise<T>): Promise<T> {
  const asked = performance.now()
  const timed = async (): Promise<T> => {
    const began = performance.now()
    try {
      return await task()
    } finally {
      const [waited, took] = [began - asked, performance.now() - began].map(Math.round)
      slowWrite(
        waited + took,
        `Engine DJ write slow: waited ${waited} ms for the writes before it, took ${took} ms`,
      )
    }
  }
  const run = (writing.get(dbPath) ?? Promise.resolve()).then(timed, timed)
  writing.set(
    dbPath,
    run.catch(() => {}),
  )
  return run
}

// The queue for a task that rewrites the library, which first folds a journal left behind
// (foldLeftJournal). The other users of the queue (a restore, the recovery at launch) only
// need it to themselves: folding there would rewrite the DJ's m.db before anything was
// asked of it, and fold away the frames a restore refuses to overwrite.
export function writeEngineDatabase<T>(dbPath: string, task: () => Promise<T>): Promise<T> {
  return withEngineDatabase(dbPath, () => foldLeftJournal(dbPath).then(task))
}

// A restore renames its copy over m.db too, so on Windows it waits for Surco's own reads. It
// checks by itself that Engine is closed before each file it puts back.
export function restoringEngineDatabase<T>(dbPath: string, task: () => Promise<T>): Promise<T> {
  return withEngineDatabase(dbPath, () => whileNobodyReadsEngine(task))
}

// How long the writer waits before a rewrite, so the tracks of a run that finish a moment
// apart share it. A batch's conversions land seconds apart, each after the previous write
// was done, so without the wait every track rewrote the whole library alone. Each add
// still waits for its own write and still fails with it: a conversion is never reported
// done while its Engine row is missing.
let gatherMs = 2000

export function setEngineWriteGatherMs(ms: number): void {
  gatherMs = ms
}

export function addToEngineLibrary(
  libraryDir: string,
  filePath: string,
  meta: TrackMetadata,
  coverPath?: string,
  replaces?: string,
  sessionBackup?: (dbPath: string) => Promise<void>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    pending.push({
      libraryDir,
      filePath,
      meta,
      coverPath,
      replaces,
      sessionBackup,
      resolve,
      reject,
    })
    if (!draining) void drain()
  })
}

async function drain(): Promise<void> {
  draining = true
  try {
    if (gatherMs > 0) await new Promise((resolve) => setTimeout(resolve, gatherMs))
    while (pending.length) {
      const batch = pending
      pending = []
      // The library folder is a setting, so adds queued around a settings change may
      // target different libraries; group so each batch writes where it was aimed.
      const byDir = new Map<string, PendingAdd[]>()
      for (const add of batch) {
        byDir.set(add.libraryDir, [...(byDir.get(add.libraryDir) ?? []), add])
      }
      for (const [dir, adds] of byDir) {
        try {
          await writeEngineDatabase(join(dir, 'Database2', 'm.db'), () => writeBatch(dir, adds))
          for (const add of adds) add.resolve()
        } catch (e) {
          for (const add of adds) add.reject(e)
        }
      }
    }
  } finally {
    draining = false
  }
}

async function writeBatch(libraryDir: string, adds: PendingAdd[]): Promise<void> {
  const database2 = join(libraryDir, 'Database2')
  const dbPath = join(database2, 'm.db')
  // Engine DJ loads the library once at launch and never re-reads it, so a write under
  // a running Engine is invisible until restart at best — and whichever side saves
  // last wins at worst. The process check is the reliable guard; the non-empty WAL /
  // rollback-journal checks additionally catch a crashed session's unflushed writes.
  await assertEngineClosed(dbPath)
  const SQL = await loadSqlJs()
  let db: Database
  // Greater than zero, not "exists": an interrupted Engine write, a crashed session or
  // a cloud-sync placeholder leaves a ZERO-byte m.db, which carries no schema. Treating
  // that as a library copied the empty file over the backup — destroying the one copy
  // that could have recovered the user's collection — and then threw on the missing
  // Track table anyway. An empty file is no library, so it takes the rebuild path.
  if ((await fileSize(dbPath)) > 0) {
    // Keep the pre-write database around: this file is the user's real library, and a
    // backup in Surco folder is the recovery path if a write ever goes wrong.
    for (const backup of new Set(adds.map((add) => add.sessionBackup))) await backup?.(dbPath)
    await writeBackup(dbPath, backupOf(dbPath, 'backup'))
    db = new SQL.Database(await readFile(dbPath))
  } else {
    await mkdir(database2, { recursive: true })
    db = new SQL.Database()
    initEngineLibrary(db)
  }
  try {
    // Intersect with the live Track columns: a library a newer Engine has migrated may
    // have added columns (left to their defaults) or dropped ones we would have set.
    const live = new Set(db.exec('PRAGMA table_info(Track)')[0].values.map((row) => String(row[1])))
    const epoch = Math.floor(Date.now() / 1000)
    // Path matching is normalization-aware: APFS treats NFC and NFD names as one file,
    // so a byte-exact SQL compare would insert a twin row for a path Engine (or a
    // browser download) stored in the other form. Compare NFC-to-NFC in JS instead.
    const existingByPath = new Map(
      (db.exec('SELECT id, path FROM Track')[0]?.values ?? []).map(([id, p]) => [
        String(p).normalize('NFC'),
        id as number,
      ]),
    )
    for (const add of adds) {
      const track = await resolveTrack(libraryDir, add)
      const row = new Map(TRACK_COLUMNS.map((c, i) => [c, trackRow(track, epoch)[i]]))
      let existingId = existingByPath.get(track.relativePath.normalize('NFC'))
      let moved = false
      if (existingId === undefined && add.replaces) {
        existingId = rowOfReplaced(libraryDir, existingByPath, add.replaces)
        moved = existingId !== undefined
      }
      // A batch repoint that moves the cues with the file finds the row by its old path and
      // size, so the file columns of that row are left to it: changed here, it matched nothing.
      const repoint = add.replaces ? recordedRekordboxRepoint(add.filePath) : undefined
      const repointed = !!repoint?.engineShift && (moved || repoint.from === repoint.to)
      let trackId: number
      if (existingId !== undefined) {
        trackId = existingId
        // A moved row keeps the old file's size: the repoint that follows tells by it that the
        // replacement's shift is still owed, and records the new size with it (see
        // writeEngineRepoints).
        const cols = UPDATE_COLUMNS.filter(
          (c) =>
            live.has(c) &&
            !(KEEP_WHEN_NULL.has(c) && row.get(c) == null) &&
            !(repointed && FILE_COLUMNS.has(c)) &&
            !(moved && c === 'fileBytes'),
        )
        db.run(`UPDATE Track SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
          ...cols.map((c) => row.get(c) ?? null),
          trackId,
        ])
        if (moved) {
          // The row now describes another file: point it there, and clear the bitrate the
          // old file left, as Surco's own inserts do, for Engine to fill when it analyzes.
          if (!repointed)
            db.run('UPDATE Track SET path = ?, bitrate = NULL WHERE id = ?', [
              track.relativePath,
              trackId,
            ])
          for (const [p, id] of existingByPath) if (id === trackId) existingByPath.delete(p)
          existingByPath.set(track.relativePath.normalize('NFC'), trackId)
        }
      } else {
        trackId = insertEngineTrack(db, track, live, epoch)
        existingByPath.set(track.relativePath.normalize('NFC'), trackId)
      }
      // Engine renders artwork from its own AlbumArt blobs, never from the file's
      // tags, so the cover has to be stored here for the row to show any art.
      const artId = add.coverPath ? await ensureAlbumArt(db, add.coverPath) : null
      if (artId !== null) db.run('UPDATE Track SET albumArtId = ? WHERE id = ?', [artId, trackId])
    }
    // The guard above ran before the batch's reads (covers, file stats); Engine
    // launched in that window has loaded the pre-write library, and renaming over it
    // would set up the silent save-on-quit revert the guard exists to prevent. Check
    // again at the last moment so the vulnerable window shrinks from the whole batch
    // to the swap itself.
    await assertEngineClosed(dbPath)
    // Write-then-rename so a crash mid-write can never leave a truncated m.db behind.
    const tmp = `${dbPath}.surco-tmp`
    await writeFile(tmp, db.export())
    try {
      await renameEngineDatabase(tmp, dbPath, () => assertEngineClosed(dbPath))
    } catch (e) {
      // A swap that never lands (Engine relaunched into the window, the volume gone
      // read-only) must not park a half-written database blob next to the user's real
      // library under a fixed name — the same reason traktorNmlLibrary sweeps its own
      // temp. The backup taken before the write is the recovery path here, not this.
      await unlink(tmp).catch(() => {})
      throw e
    }
  } finally {
    db.close()
  }
}

// Stores the cover image as an AlbumArt row and returns its id, reusing an existing
// row for the same image (two tracks off one release share one blob). The hash keys
// the dedup; sha1-hex matches what Engine's own imports write. An unreadable cover
// returns null — the row then keeps whatever art reference it already had.
async function ensureAlbumArt(db: Database, coverPath: string): Promise<number | null> {
  let bytes: Buffer
  try {
    bytes = await readFile(coverPath)
  } catch {
    return null
  }
  return albumArtId(db, bytes)
}

export function albumArtId(db: Database, bytes: Buffer): number {
  const hash = createHash('sha1').update(bytes).digest('hex')
  const found = db.exec('SELECT id FROM AlbumArt WHERE hash = ?', [hash])
  if (found.length) return found[0].values[0][0] as number
  db.run('INSERT INTO AlbumArt (hash, albumArt) VALUES (?, ?)', [hash, new Uint8Array(bytes)])
  return lastId(db)
}

export function rootListId(db: Database, title: string): number {
  const found = db.exec('SELECT id FROM Playlist WHERE title = ? AND parentListId = 0', [title])
  if (found.length) return found[0].values[0][0] as number
  // Playlist dates are formatted strings (unlike Track dates, which are epoch seconds).
  // Inserting with nextListId = 0 appends at the sibling tail: the schema's
  // before/after-insert triggers rechain whichever root playlist used to end the list.
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  const lastEdit = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  db.run(
    'INSERT INTO Playlist (title, parentListId, isPersisted, nextListId, lastEditTime, isExplicitlyExported) VALUES (?, 0, 1, 0, ?, 1)',
    [title, lastEdit],
  )
  return lastId(db)
}

export function appendToList(
  db: Database,
  listId: number,
  trackId: number,
  uuid: string,
  ref = 0,
): void {
  const member = db.exec(
    'SELECT id FROM PlaylistEntity WHERE listId = ? AND trackId = ? AND databaseUuid = ?',
    [listId, trackId, uuid],
  )
  if (member.length) return
  // PlaylistEntity is an intrusive forward-linked list (0 = tail): insert the new
  // entity as the tail, then point the previous tail at it so Engine reads the
  // playlist back in add order.
  db.run(
    'INSERT INTO PlaylistEntity (listId, trackId, databaseUuid, nextEntityId, membershipReference) VALUES (?, ?, ?, 0, ?)',
    [listId, trackId, uuid, ref],
  )
  const entityId = lastId(db)
  db.run(
    'UPDATE PlaylistEntity SET nextEntityId = ? WHERE listId = ? AND nextEntityId = 0 AND id <> ?',
    [entityId, listId, entityId],
  )
}

// The row of the file a conversion replaces, matched on the resolved path the way
// engineRepoint.ts matches (a library stores whatever spelling the file was imported
// under). Two rows for one file match nothing: guessing would split the track's playlists,
// so the conversion then adds a row of its own as it always did. Only rows of the same
// file name are resolved, as engineRowFinder narrows them: each resolve pays an lstat per
// path component and this runs once per converted file.
function rowOfReplaced(
  libraryDir: string,
  existingByPath: Map<string, number>,
  replaces: string,
): number | undefined {
  const key = pathKey({ realPath: realpathSync })
  const target = key(replaces.normalize('NFC'))
  const name = basename(replaces.normalize('NFC')).toLowerCase()
  const ids = [...existingByPath]
    .filter(([p]) => basename(p).toLowerCase() === name)
    .filter(([p]) => key(resolvePath(libraryDir, p).normalize('NFC')) === target)
    .map(([, id]) => id)
  return ids.length === 1 ? ids[0] : undefined
}

async function resolveTrack(libraryDir: string, add: PendingAdd): Promise<EngineTrack> {
  let fileBytes: number | null = null
  try {
    fileBytes = (await stat(add.filePath)).size
  } catch {
    // The conversion just wrote this file; losing a race here only loses the size.
  }
  return engineTrackFor(libraryDir, add.filePath, add.meta, fileBytes)
}

export type EngineTrackMeta = Pick<
  TrackMetadata,
  'title' | 'artist' | 'album' | 'genre' | 'comment' | 'year'
> &
  Partial<Pick<TrackMetadata, 'bpm' | 'rating'>>

export function engineTrackFor(
  libraryDir: string,
  filePath: string,
  meta: EngineTrackMeta,
  fileBytes: number | null,
): EngineTrack {
  const bpm = Number.parseFloat(bpmText(meta.bpm ?? ''))
  const year = Number.parseInt(meta.year, 10)
  return {
    // Engine stores the path relative to the Engine Library dir, forward-slashed.
    relativePath: relative(libraryDir, filePath).split('\\').join('/'),
    filename: basename(filePath),
    fileType: extname(filePath).slice(1).toLowerCase(),
    fileBytes,
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    genre: meta.genre,
    comment: meta.comment,
    bpm: Number.isFinite(bpm) ? Math.round(bpm) : null,
    bpmAnalyzed: Number.isFinite(bpm) ? bpm : null,
    year: Number.isFinite(year) ? year : null,
    // Unknown at conversion time; Engine fills the length when it analyzes the file.
    durationSec: null,
    rating: starsTagToEngineRating(meta.rating ?? ''),
  }
}

export function insertEngineTrack(
  db: Database,
  track: EngineTrack,
  live: ReadonlySet<string>,
  epoch: number,
): number {
  const values = trackRow(track, epoch)
  const cols = TRACK_COLUMNS.filter((c) => live.has(c))
  db.run(
    `INSERT INTO Track (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => values[TRACK_COLUMNS.indexOf(c)] ?? null),
  )
  return lastId(db)
}

// One row's change, whole or not at all. Engine's schema has UNIQUE constraints and triggers
// that can turn a row down; thrown, that lost the changes of every other track in the run and
// left a queue retrying the same list for good.
export function writeEngineRow(db: Database, id: number, write: () => void): boolean {
  db.run('SAVEPOINT surco_row')
  try {
    write()
    return true
  } catch (e) {
    db.run('ROLLBACK TO surco_row')
    log.warn(`Engine DJ turned down the change of track ${id}: ${(e as Error).message}`)
    return false
  } finally {
    db.run('RELEASE surco_row')
  }
}

export async function assertEngineClosed(dbPath: string): Promise<void> {
  if (await isEngineDjRunning()) refuseEngineOpen(dbPath, 'process running')
  if (await hasPendingJournal(dbPath)) refuseEngineOpen(dbPath, 'journal beside m.db')
  lastRefusal = ''
}

export const engineOpened = (err: unknown): boolean =>
  errorKeyOf((err as Error).message) === 'engineDjOpen'

// Said in the log because the DJ only sees "Engine DJ is open", whichever it was. Once
// while the reason stays the same: a queue retries every 5 s, and a report carries only
// the latest warnings, which one repeated refusal would fill.
let lastRefusal = ''

function refuseEngineOpen(dbPath: string, why: string): never {
  const said = `Engine DJ library ${dbPath} left alone: ${why}`
  if (said !== lastRefusal) log.warn(said)
  lastRefusal = said
  // Stamped, not phrased: this throw crosses the IPC hop, which keeps only the
  // message, and the renderer is the side holding the catalogue (shared/errorKeys).
  throw errorWithKey('engineDjOpen')
}

async function hasPendingJournal(dbPath: string): Promise<boolean> {
  return (await fileSize(`${dbPath}-wal`)) > 0 || (await fileSize(`${dbPath}-journal`)) > 0
}

// A crash leaves a -wal with frames or a hot -journal beside m.db, and a -wal can keep its
// size after Engine closes. assertEngineClosed reads either as Engine holding the
// library, so one left behind blocked every write for good, through reinstalls and
// reboots. Before a write reads the library, then, a journal nobody holds is folded into
// m.db: SQLite's own recovery, the one Engine runs when it next opens the file, so the
// per-write backup taken right after holds the library as Engine would have found it.
// Only before the read: the check right before the swap stays strict, since frames that
// appear after the read are a write the swap would throw away. A writer that asks the DJ
// to quit Engine folds again once Engine is gone, since Engine leaves its -wal as it quits.
//
// Left alone, for assertEngineClosed to refuse: Engine running, another connection open
// (foldEngineWal's `alone`), and an empty m.db, where SQLite deletes the journal as
// belonging to no database even though it may be the only copy of the library.
export async function foldLeftJournal(dbPath: string): Promise<void> {
  if (!(await hasPendingJournal(dbPath))) return
  if ((await fileSize(dbPath)) <= 0 || (await isEngineDjRunning())) return
  try {
    if (!foldEngineWal(dbPath, { alone: true })) log.info(`Engine DJ ${dbPath}: journal in use`)
  } catch (err) {
    log.warn(`Engine DJ ${dbPath}: journal not folded: ${String(err)}`)
  }
}

async function fileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size
  } catch {
    return -1
  }
}
