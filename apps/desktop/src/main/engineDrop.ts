import { unlink } from 'node:fs/promises'
import { join } from 'node:path'
import log from 'electron-log/main'
import type { Database, SqlValue } from 'sql.js'
import { editTime } from './engineEdits'

// Taking a track out of an Engine DJ library, as Engine DJ 4 (schema 3.0.2) does on «Remove
// from Collection», compared before and after on a real library: its playlist entries, its row,
// its performance data, its cover when no other track has it, and its waveform file. The
// history is another database (hm.db) with its own copy of each track, and Engine leaves it
// as it is.

const values = (db: Database, sql: string, params: SqlValue[]): SqlValue[][] =>
  db.exec(sql, params)[0]?.values ?? []

const hasTable = (db: Database, name: string): boolean =>
  values(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [name]).length > 0

// The neighbour inherits the entity's link so the list stays one chain. Engine's own delete
// trigger does the same, but only for trackId > 0, and the result must not depend on it, so
// the relink is explicit. The link is read now, not taken from an earlier read: removing
// the entity after it first leaves this one pointing further on.
export function deletePlaylistEntity(db: Database, id: number): void {
  const [listId, next] = values(
    db,
    'SELECT listId, nextEntityId FROM PlaylistEntity WHERE id = ?',
    [id],
  )[0].map(Number)
  db.run('UPDATE PlaylistEntity SET nextEntityId = ? WHERE nextEntityId = ? AND listId = ?', [
    next,
    id,
    listId,
  ])
  db.run('DELETE FROM PlaylistEntity WHERE id = ?', [id])
}

export function stampListsOf(db: Database, uuid: string, trackId: number, now: Date): void {
  db.run(
    `UPDATE Playlist SET lastEditTime = ? WHERE id IN
       (SELECT listId FROM PlaylistEntity WHERE trackId = ? AND databaseUuid = ?)`,
    [editTime(now), trackId, uuid],
  )
}

// sql.js leaves foreign keys off, so what Engine's ON DELETE CASCADE would take goes by hand.
export function dropEngineTrack(db: Database, uuid: string, trackId: number, now: Date): void {
  stampListsOf(db, uuid, trackId, now)
  const entities = values(
    db,
    'SELECT id FROM PlaylistEntity WHERE trackId = ? AND databaseUuid = ?',
    [trackId, uuid],
  )
  for (const [id] of entities) deletePlaylistEntity(db, Number(id))
  for (const table of ['PreparelistEntity', 'PerformanceData'])
    if (hasTable(db, table)) db.run(`DELETE FROM ${table} WHERE trackId = ?`, [trackId])
  const cover = values(db, 'SELECT albumArtId FROM Track WHERE id = ?', [trackId])[0]?.[0] ?? null
  db.run('DELETE FROM Track WHERE id = ?', [trackId])
  // A row with no hash is no cover of a track, so nothing says it was this one's.
  if (cover !== null)
    db.run(
      `DELETE FROM AlbumArt WHERE id = ? AND hash IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM Track WHERE albumArtId = AlbumArt.id)`,
      [cover],
    )
}

// Only once the library without the track is on disk: a write that failed leaves it with its wave.
export async function dropEngineWaves(
  libraryDir: string,
  uuid: string,
  trackIds: number[],
): Promise<void> {
  for (const id of trackIds)
    await unlink(join(libraryDir, 'Database2', 'OverviewData', uuid, `${id}.rgb`)).catch(
      (e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') log.warn(`Engine DJ library: waveform not removed: ${e.message}`)
      },
    )
}
