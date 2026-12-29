import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openEngineFile } from './engineFile'
import type { EngineDb } from './enginePlaylists'
import { threadLog } from './threadLog'

export type EnginePlays = ReadonlyMap<string, number>

const NONE: EnginePlays = new Map()

export function enginePlaysKey(originUuid: string | null, originTrackId: number | null): string {
  return `${originUuid}|${originTrackId}`
}

// The version in parentheses or brackets is left out: it is what tells a Radio from the
// Extended that replaced it.
export function engineSongKey(artist: string | null, title: string | null): string | null {
  let bare = title ?? ''
  let before: string
  do {
    before = bare
    bare = bare.replace(/\([^()]*\)|\[[^[\]]*\]/g, ' ')
  } while (bare !== before)
  const who = plain(artist ?? '')
  const what = plain(bare)
  return who && what ? `${who}\n${what}` : null
}

const plain = (text: string): string =>
  text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

const historyPath = (libraryDir: string): string => join(libraryDir, 'Database2', 'hm.db')

function stampOf(file: string): string {
  return [file, `${file}-wal`]
    .map((f) => {
      const stat = statSync(f, { throwIfNoEntry: false })
      return stat ? `${stat.mtimeMs}:${stat.size}` : ''
    })
    .join('|')
}

interface HistoryRow {
  uuid: string | null
  id: number | null
  title: string | null
  artist: string | null
  n: number
}

function historyRows(file: string): HistoryRow[] {
  const db = openEngineFile(file)
  try {
    const counted = (song: string): HistoryRow[] =>
      db
        .prepare(
          `SELECT t.originDatabaseUuid AS uuid, t.originTrackId AS id, ${song}, count(*) AS n
             FROM HistorylistEntity e
             JOIN Historylist l ON l.id = e.listId
             JOIN Track t ON t.id = e.trackId
            WHERE coalesce(l.isDeleted, 0) = 0
            GROUP BY t.id`,
        )
        .all() as HistoryRow[]
    try {
      return counted('t.title, t.artist')
    } catch (err) {
      // A history that names no songs still counts, it only has nothing to hand on.
      if (!String(err).includes('no such column')) throw err
      return counted('NULL AS title, NULL AS artist')
    }
  } finally {
    db.close()
  }
}

// Engine keeps no counter. Its history (hm.db) holds one row per time a track sounded, and
// numbers its tracks on its own, so only the origin pair ties one to the library's. A
// session deleted in Engine stays in the table flagged, and Engine no longer shows it.
// A track removed from the library leaves its plays behind: they go to the song's other
// version only when a single one stays, so no track is given plays that could be another's.
function handOver(history: HistoryRow[], library: EngineDb): EnginePlays {
  const tracks = library
    .prepare('SELECT originDatabaseUuid AS uuid, originTrackId AS id, title, artist FROM Track')
    .all() as Omit<HistoryRow, 'n'>[]
  const owned = new Set<string>()
  const songs = new Map<string, (string | null)[]>()
  for (const t of tracks) {
    // A pair missing either half names no track: nothing is tied to it by origin, and in the
    // song rule it can stand in the way of another version, never receive.
    const origin = t.uuid !== null && t.id !== null ? enginePlaysKey(t.uuid, t.id) : null
    if (origin) owned.add(origin)
    const song = engineSongKey(t.artist, t.title)
    if (song) songs.set(song, [...(songs.get(song) ?? []), origin])
  }
  const plays = new Map<string, number>()
  for (const row of history) {
    let key = enginePlaysKey(row.uuid, row.id)
    if (!owned.has(key)) {
      const song = engineSongKey(row.artist, row.title)
      const stayed = song ? songs.get(song) : undefined
      const only = stayed?.length === 1 ? stayed[0] : null
      if (!only) continue
      key = only
    }
    plays.set(key, (plays.get(key) ?? 0) + row.n)
  }
  return plays
}

let held: { file: string; stamp: string; rows: HistoryRow[] } | null = null

// The history's rows are kept until it changes: it also stores a waveform per track, so it can
// weigh far more than what is read here. The hand-over is redone from `library` every time,
// which may be a copy older than m.db on disk. null when either cannot be read, which is not a
// library never played: that costs the numbers, never the playlist.
export function readEnginePlays(libraryDir: string, library: EngineDb): EnginePlays | null {
  const file = historyPath(libraryDir)
  try {
    if (!existsSync(file)) return NONE
    const stamp = stampOf(file)
    if (held?.file !== file || held.stamp !== stamp) held = { file, stamp, rows: historyRows(file) }
    return handOver(held.rows, library)
  } catch (err) {
    threadLog.warn(`Engine DJ history read failed: ${String(err)}`)
    return null
  }
}
