import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import log from 'electron-log/main'
import type { MeasuredPair } from './duplicateReplace'
import { backupOf } from './libraryBackups'
import type { RekordboxRepoint } from './rekordboxBatch'
import {
  type FindOptions,
  isAmbiguous,
  openRekordboxDb,
  rekordboxRawKey,
  trackFinder,
} from './rekordboxDb'
import { type RepointResult, repointTracks } from './rekordboxLibrary'
import { playlistXmlPath, withNodeTimestamp } from './rekordboxMasterXml'
import { isRekordboxRunning } from './rekordboxProcess'
import { rekordboxRepointFor } from './rekordboxRepointFor'
import { checkpointCollection, writeBackup } from './rekordboxSessionBackup'
import { nextUsn, stamp } from './rekordboxTags'
import { replaceFile } from './replaceFile'

// When the user removes a duplicate copy from Music, rekordbox moves to the copy they kept.
// With only the removed copy in the collection its row is repointed (rekordboxLibrary.ts),
// so cues and playlists follow. The kept copy can be another download, rip or master, so a
// measured pair moves as a Replace moves it: cues by the shift, the analysis cleared unless
// the measure vouches for the same audio, the kept file's length. With both, the removed
// copy's playlist entries move to the kept row; an entry whose playlist already holds the
// kept copy is deleted, as rekordbox deletes playlist entries itself. The removed copy's own
// row stays, with its cues: nothing shows that rekordbox hides a row marked
// rb_local_deleted, so it is left out of every playlist instead, and its file stays on disk.

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

export const LIVE = '(rb_local_deleted IS NULL OR rb_local_deleted = 0)'

export type DuplicateReplaceResult =
  | { written: true; outcome: 'repointed' | 'replaced' }
  | { written: false; reason: string }

export interface ReplaceOptions extends FindOptions {
  sessionBackup?: (path: string) => Promise<void>
  held?: () => boolean
  // The conversions' own repoint, which reads the kept file's length and puts another
  // master's cues in the provisional list (libraryFlushes repointRekordbox).
  repoint?: (collectionPath: string, list: RekordboxRepoint[]) => Promise<RepointResult[]>
}

// One run is one operation for rekordbox: every row it touches carries the same usn.
function touch(db: Db, usn: number, id: string, set: Record<string, unknown>): void {
  const columns = { ...set, rb_local_usn: usn, updated_at: stamp() }
  const names = Object.keys(columns)
  db.prepare(
    `UPDATE djmdSongPlaylist SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE ID = ?`,
  ).run(...Object.values(columns), id)
}

interface Entry {
  ID: string
  PlaylistID: string
  TrackNo: number | null
}

// Whether a playlist already holds the kept copy is read before anything moves, so a song
// the DJ put in a playlist twice keeps both places. Returns the playlists it changed.
function replace(db: Db, usn: number, fromId: string, toId: string): Set<string> {
  const entries = db
    .prepare(
      `SELECT ID, PlaylistID, TrackNo FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE} ORDER BY PlaylistID, TrackNo`,
    )
    .all(fromId) as Entry[]
  const holding = new Set(
    (
      db
        .prepare(`SELECT DISTINCT PlaylistID FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE}`)
        .all(toId) as { PlaylistID: string }[]
    ).map((r) => r.PlaylistID),
  )
  const changed = new Set<string>()
  for (const entry of entries) {
    changed.add(entry.PlaylistID)
    if (!holding.has(entry.PlaylistID)) {
      touch(db, usn, entry.ID, { ContentID: toId })
      continue
    }
    deletePlaylistEntry(db, usn, entry)
  }
  return changed
}

// The position is read at delete time, not from the caller's list, because an earlier
// delete in the same playlist has already moved this entry up.
export function deletePlaylistEntry(
  db: Db,
  usn: number,
  entry: { ID: string; PlaylistID: string },
): void {
  const at = db.prepare(`SELECT TrackNo FROM djmdSongPlaylist WHERE ID = ?`).get(entry.ID) as {
    TrackNo: number | null
  }
  db.prepare(`DELETE FROM djmdSongPlaylist WHERE ID = ?`).run(entry.ID)
  if (at.TrackNo === null) return
  // rekordbox numbers each playlist 1..n with no gaps; the real collection has none.
  const after = db
    .prepare(
      `SELECT ID, TrackNo FROM djmdSongPlaylist WHERE PlaylistID = ? AND TrackNo > ? AND ${LIVE}`,
    )
    .all(entry.PlaylistID, at.TrackNo) as { ID: string; TrackNo: number }[]
  for (const row of after) touch(db, usn, row.ID, { TrackNo: row.TrackNo - 1 })
}

export async function replaceRekordboxDuplicates(
  collectionPath: string,
  pairs: MeasuredPair[],
  options: ReplaceOptions = {},
): Promise<DuplicateReplaceResult[]> {
  const results: (DuplicateReplaceResult | undefined)[] = pairs.map(() => undefined)
  const settle = (r: DuplicateReplaceResult) => results.map((x) => x ?? r)
  if (options.held?.()) return settle({ written: false, reason: 'write-unknown' })
  if (await isRekordboxRunning()) return settle({ written: false, reason: 'rekordbox-running' })
  const key = await rekordboxRawKey(collectionPath).catch(() => undefined)
  const db = openRekordboxDb(collectionPath, { readonly: true, key })
  if (!db) return settle({ written: false, reason: 'unreadable' })
  const repoints: number[] = []
  const replaces: { index: number; fromId: string; toId: string }[] = []
  try {
    const trackOf = trackFinder(db)
    for (const [index, { from, to }] of pairs.entries()) {
      const source = trackOf(from, options)
      const kept = trackOf(to, options)
      if (isAmbiguous(source) || isAmbiguous(kept))
        results[index] = { written: false, reason: 'ambiguous' }
      else if (source === null || source.id === kept?.id)
        results[index] = { written: false, reason: 'no-match' }
      else if (kept === null) {
        // A second removed copy onto the same kept file would leave two rows on one file.
        if (repoints.some((i) => pairs[i].to === to))
          results[index] = { written: false, reason: 'kept-taken' }
        else repoints.push(index)
      } else replaces.push({ index, fromId: source.id, toId: kept.id })
    }
  } finally {
    db.close()
  }

  if (replaces.length > 0) {
    const reason = await writeReplaces(collectionPath, replaces, options)
    for (const r of replaces)
      results[r.index] = reason
        ? { written: false, reason }
        : { written: true, outcome: 'replaced' }
  }
  if (repoints.length > 0) {
    const repoint =
      options.repoint ??
      ((path, list) => repointTracks(path, list, { sessionBackup: options.sessionBackup }))
    // Taken once the collection says the row moves, not before: a pair rekordbox does not
    // hold, or holds twice, costs no decode.
    const moves = await Promise.all(repoints.map((i) => asReplace(pairs[i])))
    const repointed = await repoint(
      collectionPath,
      moves.map((move) => ({ ...move, ...options })),
    )
    repointed.forEach((r, k) => {
      results[repoints[k]] = r.written
        ? { written: true, outcome: 'repointed' }
        : { written: false, reason: r.reason }
    })
  }
  return settle({ written: false, reason: 'no-match' })
}

async function asReplace({ from, to, measure }: MeasuredPair): Promise<RekordboxRepoint> {
  if (!measure) return { from, to }
  const { shift, replaceAudio } = await measure()
  // Never null: that is a conversion onto its own path, and a lone removed copy is never on the
  // kept file's path (the same row would have matched both and been no-match).
  return rekordboxRepointFor(from, to, {
    replaces: from,
    replaceShift: shift,
    replaceAudio,
  }) as RekordboxRepoint
}

function writeReplaces(
  collectionPath: string,
  replaces: { fromId: string; toId: string }[],
  options: ReplaceOptions,
): Promise<string | null> {
  return writePlaylistEntries(collectionPath, options, (db, usn) => {
    const changed = new Set<string>()
    for (const r of replaces) for (const id of replace(db, usn, r.fromId, r.toId)) changed.add(id)
    return changed
  })
}

// Every playlist-entry write to master.db goes through here: the session copy and the
// backup come first, rekordbox may have opened while they were taken, and the body runs in
// one transaction under one usn. Returns why nothing was written, or null once it was.
export async function writePlaylistEntries(
  collectionPath: string,
  options: ReplaceOptions,
  body: (db: Db, usn: number) => Set<string>,
): Promise<string | null> {
  const xmlPath = playlistXmlPath(collectionPath)
  // With the passphrase every open re-runs SQLCipher's 256000-round derivation, about 150 ms
  // each, synchronously on the main process. The key derived once per collection opens it
  // at once.
  const key = await rekordboxRawKey(collectionPath).catch(() => undefined)
  try {
    checkpointCollection(collectionPath, key)
    await options.sessionBackup?.(collectionPath)
    await writeBackup(collectionPath, backupOf(collectionPath, 'backup'))
  } catch {
    return 'backup-failed'
  }
  if (await isRekordboxRunning()) return 'rekordbox-running'
  const write = openRekordboxDb(collectionPath, { key })
  if (!write) return 'unreadable'
  let changed = new Set<string>()
  try {
    write.transaction(() => {
      changed = body(write, nextUsn(write))
    })()
  } catch (e) {
    if (String((e as { code?: unknown })?.code).startsWith('SQLITE_READONLY')) return 'read-only'
    log.warn(`rekordbox playlists: write failed: ${(e as Error).message}`)
    return 'write-failed'
  } finally {
    write.close()
  }
  await stampPlaylists(xmlPath, changed)
  return null
}

// The playlists' entries changed, so their nodes take a new Timestamp as every other
// playlist write gives them: rekordbox's stick sync goes by it to resync a playlist.
async function stampPlaylists(xmlPath: string, ids: Set<string>): Promise<void> {
  if (ids.size === 0 || !existsSync(xmlPath)) return
  try {
    const now = Date.now()
    let xml = await readFile(xmlPath, 'utf8')
    for (const id of ids) xml = withNodeTimestamp(xml, id, now)
    await replaceFile(xmlPath, xml)
  } catch (e) {
    log.warn(`rekordbox playlists: timestamps not written: ${(e as Error).message}`)
  }
}
