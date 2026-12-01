import log from 'electron-log/main'
import type { LibraryRemoveOutcome } from '../shared/types'
import { backupOf } from './libraryBackups'
import { isAmbiguous, openRekordboxDb, rekordboxPathKey, trackFinder } from './rekordboxDb'
import {
  deletePlaylistEntry,
  LIVE,
  type ReplaceOptions,
  stampPlaylists,
} from './rekordboxDuplicates'
import { playlistXmlPath } from './rekordboxMasterXml'
import { isRekordboxRunning } from './rekordboxProcess'
import { checkpointCollection, writeBackup } from './rekordboxSessionBackup'
import { nextUsn } from './rekordboxTags'

// A file the user throws away leaves every rekordbox playlist, so no set points at a file
// that is gone. Its djmdContent row stays with its cues: nothing measured shows rekordbox
// takes a deleted row well, so the row is kept until that is measured.

type Entry = { ID: string; PlaylistID: string }

const SKIPPED = new Set(['rekordbox-running', 'write-unknown', 'backup-failed'])

export async function unlistRekordboxTracks(
  collectionPath: string,
  requested: string[],
  options: ReplaceOptions = {},
): Promise<LibraryRemoveOutcome[]> {
  const key = rekordboxPathKey(options)
  const paths = [...new Map(requested.map((p) => [key(p), p])).values()]
  const outcomes = await unlistUnique(collectionPath, paths, options)
  const byKey = new Map(paths.map((p, i) => [key(p), outcomes[i]]))
  return requested.map((p) => byKey.get(key(p)) as LibraryRemoveOutcome)
}

async function unlistUnique(
  collectionPath: string,
  paths: string[],
  options: ReplaceOptions,
): Promise<LibraryRemoveOutcome[]> {
  const all = (outcome: LibraryRemoveOutcome): LibraryRemoveOutcome[] => paths.map(() => outcome)
  if (options.held?.()) return all('skipped')
  const db = openRekordboxDb(collectionPath, { readonly: true })
  if (!db) return all('failed')
  const outcomes: LibraryRemoveOutcome[] = []
  const pending: number[] = []
  const contentIds = new Set<string>()
  try {
    const trackOf = trackFinder(db)
    const listed = db.prepare(
      `SELECT count(*) AS n FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE}`,
    )
    for (const [index, path] of paths.entries()) {
      const track = trackOf(path, options)
      if (isAmbiguous(track)) outcomes.push('failed')
      else if (track === null) outcomes.push('none')
      else {
        outcomes.push('unlisted')
        if ((listed.get(track.id) as { n: number }).n === 0) continue
        pending.push(index)
        contentIds.add(track.id)
      }
    }
  } finally {
    db.close()
  }
  if (pending.length === 0) return outcomes
  const reason = await writeUnlists(collectionPath, contentIds, options)
  if (reason) {
    const refused = SKIPPED.has(reason) ? 'skipped' : 'failed'
    for (const index of pending) outcomes[index] = refused
  }
  return outcomes
}

async function writeUnlists(
  collectionPath: string,
  contentIds: Set<string>,
  options: ReplaceOptions,
): Promise<string | null> {
  if (await isRekordboxRunning()) return 'rekordbox-running'
  try {
    checkpointCollection(collectionPath)
    await options.sessionBackup?.(collectionPath)
    await writeBackup(collectionPath, backupOf(collectionPath, 'backup'))
  } catch {
    return 'backup-failed'
  }
  if (await isRekordboxRunning()) return 'rekordbox-running'
  const write = openRekordboxDb(collectionPath)
  if (!write) return 'unreadable'
  const changed = new Set<string>()
  try {
    write.transaction(() => {
      const usn = nextUsn(write)
      const entriesOf = write.prepare(
        `SELECT ID, PlaylistID FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE} ORDER BY PlaylistID, TrackNo`,
      )
      for (const id of contentIds)
        for (const entry of entriesOf.all(id) as Entry[]) {
          deletePlaylistEntry(write, usn, entry)
          changed.add(entry.PlaylistID)
        }
    })()
  } catch (e) {
    if (String((e as { code?: unknown })?.code).startsWith('SQLITE_READONLY')) return 'read-only'
    log.warn(`rekordbox unlist: write failed: ${(e as Error).message}`)
    return 'write-failed'
  } finally {
    write.close()
  }
  await stampPlaylists(playlistXmlPath(collectionPath), changed)
  return null
}
