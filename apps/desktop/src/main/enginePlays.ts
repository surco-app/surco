import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openEngineFile } from './engineFile'
import { threadLog } from './threadLog'

export type EnginePlays = ReadonlyMap<string, number>

const NONE: EnginePlays = new Map()

export function enginePlaysKey(originUuid: string | null, originTrackId: number | null): string {
  return `${originUuid}|${originTrackId}`
}

const historyPath = (libraryDir: string): string => join(libraryDir, 'Database2', 'hm.db')

function stampOf(file: string): string {
  return [file, `${file}-wal`]
    .map((f) => {
      const stat = statSync(f, { throwIfNoEntry: false })
      return stat ? `${stat.mtimeMs}:${stat.size}` : ''
    })
    .join('|')
}

// Engine keeps no counter. Its history (hm.db) holds one row per time a track sounded, and
// numbers its tracks on its own, so only the origin pair ties one to the library's. A
// session deleted in Engine stays in the table flagged, and Engine no longer shows it.
function countPlays(file: string): EnginePlays {
  const db = openEngineFile(file)
  try {
    const rows = db
      .prepare(
        `SELECT t.originDatabaseUuid AS uuid, t.originTrackId AS id, count(*) AS n
           FROM HistorylistEntity e
           JOIN Historylist l ON l.id = e.listId
           JOIN Track t ON t.id = e.trackId
          WHERE coalesce(l.isDeleted, 0) = 0
          GROUP BY t.originDatabaseUuid, t.originTrackId`,
      )
      .all() as { uuid: string | null; id: number | null; n: number }[]
    return new Map(rows.map((r) => [enginePlaysKey(r.uuid, r.id), r.n]))
  } finally {
    db.close()
  }
}

let held: { file: string; stamp: string; plays: EnginePlays } | null = null

// Kept until the file changes: it also stores a waveform per track, so it can weigh far more
// than what is read here. null when it cannot be read, which is not a library never played:
// that costs the numbers, never the playlist.
export function readEnginePlays(libraryDir: string): EnginePlays | null {
  const file = historyPath(libraryDir)
  try {
    if (!existsSync(file)) return NONE
    const stamp = stampOf(file)
    if (held?.file === file && held.stamp === stamp) return held.plays
    held = { file, stamp, plays: countPlays(file) }
    return held.plays
  } catch (err) {
    threadLog.warn(`Engine DJ history read failed: ${String(err)}`)
    return null
  }
}
