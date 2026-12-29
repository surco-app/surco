import { pbkdf2 } from 'node:crypto'
import { statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import Database from 'better-sqlite3-multiple-ciphers'
import { type PathMatchOptions, pathKey } from './libraryPathKey'
import { threadLog } from './threadLog'

// Reads the user's real rekordbox collection (master.db). rekordbox 6 and 7 keep it as
// SQLite encrypted with SQLCipher, so nothing here works without the three pragmas
// below, applied in this order and before the first statement.
//
// Why this module exists at all: converting an MP3 to WAV changes the file's extension,
// hence its path, and rekordbox indexes tracks by path — the converted track shows up
// with the missing-file "!" and has to be relocated by hand. Playlists, however, link a
// track by ID (djmdSongPlaylist.ContentID), never by path, so rewriting the path on the
// existing row keeps the track in every playlist it belongs to, with its cues and its
// history. That is the whole basis for repointing instead of re-importing.

// The same key for every installation; it depends on neither machine nor licence, and is
// published in the projects that document this format. Passed as PLAINTEXT: the driver
// also accepts a hex-bytes form (x'...'), which is silently wrong here and fails with
// "file is not a database" — the same error a corrupt file gives, so the mistake does not
// announce itself.
export const REKORDBOX_KEY = '402fd482c38817c35ffa8ffb8c7d93143b749e7d315df7a81732a1ff43608497'

export interface RekordboxTrack {
  id: string
  folderPath: string
  fileName: string
  fileType: number
  fileSize: number
}

// Two collection rows resolving to one file on disk. The user's library has 35 of these,
// because ~/Music/Music is a symlink to the volume they also reference directly, and 67
// of those rows are in playlists with differing FileSize — so the rows are not
// interchangeable and picking one silently would repoint half of the playlists and leave
// the other half on the replaced file. Which row to keep is a decision for the user.
export interface AmbiguousMatch {
  ambiguous: string[]
}

export function isAmbiguous(m: RekordboxTrack | AmbiguousMatch | null): m is AmbiguousMatch {
  return m !== null && 'ambiguous' in m
}

export type FindOptions = PathMatchOptions & { quiet?: boolean }

export function sameFileOnDisk(paths: string[]): boolean {
  try {
    const [first, ...rest] = paths.map((p) => statSync(p, { bigint: true }))
    return first.ino !== 0n && rest.every((s) => s.dev === first.dev && s.ino === first.ino)
  } catch {
    return false
  }
}

// rekordbox stores the format as a number, verified against a real 1,962-track
// collection rather than taken from third-party notes, which list mp3 as "0 or 1".
export const FILE_TYPES: Record<string, number> = {
  mp3: 1,
  m4a: 4,
  mp4: 4,
  flac: 5,
  wav: 11,
  aiff: 12,
  aif: 12,
}

// Streaming entries (Spotify and the like) live in djmdContent next to real files, but
// carry an identifier where the path goes and a size of zero. They have no file to
// repoint, so every lookup here excludes them rather than leaving each caller to
// remember.
export const STREAMING_FILE_TYPE = 25

type RekordboxDb = InstanceType<typeof Database>

const pbkdf2Async = promisify(pbkdf2)
const rawKeys = new Map<string, Promise<string>>()

export async function rekordboxRawKey(path: string): Promise<string> {
  const salt = Buffer.alloc(16)
  const file = await open(path, 'r')
  try {
    await file.read(salt, 0, 16, 0)
  } finally {
    await file.close()
  }
  const id = salt.toString('hex')
  let key = rawKeys.get(id)
  if (!key) {
    key = pbkdf2Async(REKORDBOX_KEY, salt, 256000, 32, 'sha512').then(
      (derived) => `x'${derived.toString('hex')}${id}'`,
    )
    rawKeys.set(id, key)
  }
  return key
}

// Opens the collection read-write but touches nothing; callers that only read simply
// never write. Returns null instead of throwing for every reason the file may not be
// usable — absent, not a rekordbox database, a future cipher — because a user who does
// not run rekordbox is the normal case, not an error to report.
export function openRekordboxDb(
  path: string,
  options: { readonly?: boolean; key?: string } = {},
): RekordboxDb | null {
  let db: RekordboxDb
  try {
    db = new Database(path, { fileMustExist: true, readonly: options.readonly ?? false })
  } catch {
    return null
  }
  try {
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(options.key ? `key="${options.key}"` : `key='${REKORDBOX_KEY}'`)
    // The pragmas above succeed even with the wrong key; the first real read is what
    // proves the file decrypted.
    db.prepare('SELECT count(*) FROM sqlite_master').get()
    return db
  } catch {
    db.close()
    return null
  }
}

interface ContentRow {
  ID: string
  FolderPath: string
  FileNameL: string | null
  FileType: number
  FileSize: number
}

// Resolving every stored path would mean thousands of filesystem calls, most of them on
// a network volume, so the rows are narrowed by file name first, in SQL without touching
// the disk, and only the handful that share the name get resolved and compared in full.
function candidateRows(db: RekordboxDb, path: string): ContentRow[] {
  return db
    .prepare(
      `SELECT ID, FolderPath, FileNameL, FileType, FileSize
         FROM djmdContent
        WHERE ${SAME_FILE_NAME}
          AND FileType <> ?
          AND (rb_local_deleted IS NULL OR rb_local_deleted = 0)`,
    )
    .all(...sameFileNameArgs(path), STREAMING_FILE_TYPE) as ContentRow[]
}

// Finds the collection entry for a file Surco is about to replace.
//
// Matching is on the RESOLVED path, not the stored string: the user's ~/Music/Music is a
// symlink to the volume their collection also references directly, so 1513 of their
// tracks are recorded under one prefix and 413 under the other while both name the same
// files. Comparison is case-insensitive too, since Surco's scan and rekordbox's import
// can spell the same path differently on macOS and Windows.
//
// Returns the single matching track, null when the collection does not have it (the
// normal case for a partly-imported library), or an ambiguous verdict when more than one
// row resolves to the file — never a guess between them.
export const rekordboxStoredPath = (path: string): string =>
  /^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\\/g, '/') : path

// What two paths must share to name one file, for the writer and the self-check alike.
export const rekordboxPathKey = (options: PathMatchOptions = {}): ((path: string) => string) => {
  const key = pathKey(options)
  return (p) => rekordboxStoredPath(key(p))
}

// SQLite's NOCASE folds neither case beyond ASCII nor Unicode forms, and macOS and the NAS
// hand Surco decomposed names while rekordbox keeps whichever form it was given. The name
// is asked for in both forms; rekordboxPathKey compares what comes back.
// rekordbox repoints FolderPath when a file is renamed but leaves FileNameL behind (87 of
// the DJ's 2366 rows, renamed "01 Title.wav" by Music), so the end of FolderPath is asked
// too, after "/" or, on a UNC path, "\\". LIKE reads "_" and "%" in a name as wildcards:
// that only lets extra rows through to the full path comparison, never a wrong one past it.
// A row without a FolderPath names no file, so it can never be the one asked for.
export const SAME_FILE_NAME = `FolderPath IS NOT NULL AND (FileNameL COLLATE NOCASE IN (?, ?)
  OR FolderPath LIKE ? OR FolderPath LIKE ? OR FolderPath LIKE ? OR FolderPath LIKE ?)`

export function sameFileNameArgs(path: string): string[] {
  const [nfc, nfd] = fileNameForms(path)
  return [nfc, nfd, `%/${nfc}`, `%/${nfd}`, `%\\${nfc}`, `%\\${nfd}`]
}

// A UNC path (\\NAS\share\...) keeps its backslashes, so its name starts after the last
// of either separator. Only there: on macOS a backslash can be part of a file name.
export function fileNameForms(path: string): [string, string] {
  const stored = rekordboxStoredPath(path)
  const cut = /^\\\\[^\\]/.test(stored)
    ? Math.max(stored.lastIndexOf('/'), stored.lastIndexOf('\\'))
    : stored.lastIndexOf('/')
  const name = stored.slice(cut + 1)
  return [name.normalize('NFC'), name.normalize('NFD')]
}

export function findTrackByPath(
  db: RekordboxDb,
  path: string,
  options: FindOptions = {},
): RekordboxTrack | AmbiguousMatch | null {
  return matchOf(candidateRows(db, path), path, options)
}

const asciiFolded = (name: string): string => name.replace(/[A-Z]/g, (c) => c.toLowerCase())

export type TrackFinder = (
  path: string,
  options?: FindOptions,
) => RekordboxTrack | AmbiguousMatch | null

export function trackFinder(db: RekordboxDb): TrackFinder {
  const byName = new Map<string, ContentRow[]>()
  const rows = db
    .prepare(
      `SELECT ID, FolderPath, FileNameL, FileType, FileSize
         FROM djmdContent
        WHERE FolderPath IS NOT NULL
          AND FileType <> ?
          AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .all(STREAMING_FILE_TYPE) as ContentRow[]
  for (const row of rows) {
    const stored = row.FileNameL === null ? [] : [row.FileNameL]
    const names = new Set([...stored, fileNameForms(row.FolderPath)[0]].map(asciiFolded))
    for (const name of names) {
      const sameName = byName.get(name)
      if (sameName) sameName.push(row)
      else byName.set(name, [row])
    }
  }
  return (path, options = {}) => {
    const names = new Set(fileNameForms(path).map(asciiFolded))
    return matchOf(
      [...new Set([...names].flatMap((name) => byName.get(name) ?? []))],
      path,
      options,
    )
  }
}

function matchOf(
  rows: ContentRow[],
  path: string,
  options: FindOptions,
): RekordboxTrack | AmbiguousMatch | null {
  const safeResolve = rekordboxPathKey(options)
  const target = safeResolve(path)
  const [fileName] = fileNameForms(path)
  const matches = rows.filter((r) => safeResolve(r.FolderPath) === target)
  // Logged on every miss, because a miss is indistinguishable from "the collection never
  // had this track" without it: the user hit "none of these tracks are in the collection"
  // for a song plainly in rekordbox, and three rounds of guessing followed. The name it
  // searched by, the resolved target and what each same-named row resolves to are the
  // three facts that separate a wrong filename from a wrong prefix from a real absence.
  if (matches.length === 0) {
    if (!options.quiet)
      threadLog.info(
        `rekordbox lookup miss: name=${JSON.stringify(fileName)} target=${JSON.stringify(target)} rows=${rows.length}` +
          rows
            .map((r) => ` | row ${r.ID} -> ${JSON.stringify(safeResolve(r.FolderPath))}`)
            .join(''),
      )
    return null
  }
  if (matches.length > 1) return { ambiguous: matches.map((r) => String(r.ID)) }
  const row = matches[0]
  return {
    id: String(row.ID),
    folderPath: row.FolderPath,
    fileName: row.FileNameL ?? fileNameForms(row.FolderPath)[0],
    fileType: row.FileType,
    fileSize: row.FileSize,
  }
}

export function rekordboxShareDir(collectionPath: string): string {
  return join(dirname(collectionPath), 'share')
}

export function insideShare(share: string, candidate: string): boolean {
  const rel = relative(resolve(share), candidate)
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith(sep)
}
