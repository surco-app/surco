import type { LibraryRemoveOutcome } from '../shared/types'
import type { LibraryRemoveReport } from './libraryRemoveReport'
import { isAmbiguous, openRekordboxDb, rekordboxPathKey, trackFinder } from './rekordboxDb'
import {
  deletePlaylistEntry,
  LIVE,
  type ReplaceOptions,
  writePlaylistEntries,
} from './rekordboxDuplicates'
import { isRekordboxRunning } from './rekordboxProcess'

// A file the user throws away leaves every rekordbox playlist, so no set points at a file
// that is gone. Its djmdContent row stays with its cues: nothing measured shows rekordbox
// takes a deleted row well, so the row is kept until that is measured.

type Entry = { ID: string; PlaylistID: string }

const SKIPPED = new Set(['rekordbox-running', 'write-unknown', 'backup-failed'])

export interface UnlistOptions extends ReplaceOptions {
  // Asked only once there is something to write, so a DJ who keeps rekordbox open all day is
  // not prompted for a track it never listed. Absent means rekordbox running is a refusal.
  ensureClosed?: () => Promise<boolean>
}

export async function unlistRekordboxTracks(
  collectionPath: string,
  requested: string[],
  options: UnlistOptions = {},
): Promise<LibraryRemoveOutcome[]> {
  const reports = await unlistRekordboxReports(collectionPath, requested, options)
  return reports.map((r) => r.outcome)
}

export async function unlistRekordboxReports(
  collectionPath: string,
  requested: string[],
  options: UnlistOptions = {},
): Promise<LibraryRemoveReport[]> {
  const key = rekordboxPathKey(options)
  const paths = [...new Map(requested.map((p) => [key(p), p])).values()]
  const reports = await unlistUnique(collectionPath, paths, options)
  const byKey = new Map(paths.map((p, i) => [key(p), reports[i]]))
  return requested.map((p) => byKey.get(key(p)) as LibraryRemoveReport)
}

async function unlistUnique(
  collectionPath: string,
  paths: string[],
  options: UnlistOptions,
): Promise<LibraryRemoveReport[]> {
  const all = (outcome: LibraryRemoveOutcome, reason: string): LibraryRemoveReport[] =>
    paths.map(() => ({ outcome, reason }))
  if (options.held?.()) return all('skipped', 'write-unknown')
  const db = openRekordboxDb(collectionPath, { readonly: true })
  if (!db) return all('failed', 'unreadable')
  const outcomes: LibraryRemoveReport[] = []
  const pending: number[] = []
  const contentIds = new Set<string>()
  try {
    const trackOf = trackFinder(db)
    const listed = db.prepare(
      `SELECT count(*) AS n FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE}`,
    )
    for (const [index, path] of paths.entries()) {
      const track = trackOf(path, options)
      if (isAmbiguous(track)) outcomes.push({ outcome: 'failed', reason: 'ambiguous' })
      else if (track === null) outcomes.push({ outcome: 'none' })
      else {
        outcomes.push({ outcome: 'unlisted' })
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
  for (const index of pending)
    outcomes[index] = reason
      ? { outcome: SKIPPED.has(reason) ? 'skipped' : 'failed', reason }
      : { outcome: 'unlisted', wrote: true }
  return outcomes
}

async function writeUnlists(
  collectionPath: string,
  contentIds: Set<string>,
  options: UnlistOptions,
): Promise<string | null> {
  const closed = options.ensureClosed ? await options.ensureClosed() : !(await isRekordboxRunning())
  if (!closed) return 'rekordbox-running'
  return writePlaylistEntries(collectionPath, options, (db, usn) => {
    const changed = new Set<string>()
    const entriesOf = db.prepare(
      `SELECT ID, PlaylistID FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE} ORDER BY PlaylistID, TrackNo`,
    )
    for (const id of contentIds)
      for (const entry of entriesOf.all(id) as Entry[]) {
        deletePlaylistEntry(db, usn, entry)
        changed.add(entry.PlaylistID)
      }
    return changed
  })
}
