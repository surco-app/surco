import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { PlaysByYear } from '../shared/types'
import { openEngineFile } from './engineFile'
import type { EngineDb } from './enginePlaylists'
import { threadLog } from './threadLog'

export interface TrackPlays {
  total: number
  byYear?: PlaysByYear
}

export interface EnginePlays {
  // false when something sounded and no session that holds it has a date, so no track can be
  // said to have no plays in a year.
  dated: boolean
  of: ReadonlyMap<string, TrackPlays>
}

const NONE: EnginePlays = { dated: true, of: new Map() }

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

// A play belongs to the year its session began, not to the day it sounded: Engine groups its
// history that way, and a New Year's Eve set opened there shows whole under the old year.
export function engineSessionYear(startTime: unknown): number | null {
  const year = sessionDate(startTime)?.getFullYear() ?? Number.NaN
  return year >= 1990 && year <= new Date().getFullYear() + 1 ? year : null
}

// No history of several years has been seen, and SQLite's DATETIME holds whatever was written:
// read as seconds only, another form would make every year vanish without a word.
function sessionDate(value: unknown): Date | null {
  if (typeof value === 'string') {
    if (/^\d+(\.\d+)?$/.test(value)) return sessionDate(Number(value))
    const text =
      /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?))?$/.exec(
        value,
      )
    // Joined with a T, a date that names no zone is read on the local clock, which a date
    // alone is not.
    return text ? new Date(`${text[1]}T${text[2] ?? '00:00'}`) : null
  }
  if (typeof value !== 'number' || !(value > 0)) return null
  // In seconds this would be past the year 5000, so it can only be milliseconds.
  return new Date(value > 100_000_000_000 ? value : value * 1000)
}

interface HistoryTrack {
  uuid: string | null
  id: number | null
  title: string | null
  artist: string | null
}

interface HistoryRow extends HistoryTrack {
  n: number
  byYear?: Record<number, number>
}

interface History {
  rows: HistoryRow[]
  dated: boolean
}

interface SessionRow extends HistoryTrack {
  trackId: number
  listId: number
  startTime: unknown
  n: number
}

function addToYear(into: { byYear?: Record<number, number> }, year: number, n: number): void {
  into.byYear ??= {}
  into.byYear[year] = (into.byYear[year] ?? 0) + n
}

function historyRows(file: string): History {
  const db = openEngineFile(file)
  try {
    const columnsOf = (table: string): Set<string> =>
      new Set((db.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name))
    const inTrack = columnsOf('Track')
    const inSession = columnsOf('Historylist')
    // A history that names no songs or dates no sessions still counts, it only has nothing to
    // hand on or no year to tell.
    const optional = (columns: Set<string>, alias: string, name: string): string =>
      columns.has(name) ? `${alias}.${name}` : `NULL AS ${name}`
    const played = db
      .prepare(
        `SELECT t.id AS trackId, t.originDatabaseUuid AS uuid, t.originTrackId AS id,
                ${optional(inTrack, 't', 'title')}, ${optional(inTrack, 't', 'artist')},
                l.id AS listId, ${optional(inSession, 'l', 'startTime')}, count(*) AS n
           FROM HistorylistEntity e
           JOIN Historylist l ON l.id = e.listId
           JOIN Track t ON t.id = e.trackId
          WHERE coalesce(l.isDeleted, 0) = 0
          GROUP BY t.id, l.id`,
      )
      .all() as SessionRow[]
    const years = new Map<number, number | null>()
    const rows = new Map<number, HistoryRow>()
    let dated = played.length === 0
    for (const { trackId, listId, startTime, n, ...track } of played) {
      let year = years.get(listId)
      if (year === undefined) {
        year = engineSessionYear(startTime)
        years.set(listId, year)
      }
      let row = rows.get(trackId)
      if (!row) {
        row = { ...track, n: 0 }
        rows.set(trackId, row)
      }
      row.n += n
      if (year === null) continue
      addToYear(row, year, n)
      dated = true
    }
    return { rows: [...rows.values()], dated }
  } finally {
    db.close()
  }
}

// Engine keeps no counter. Its history (hm.db) holds one row per time a track sounded, and
// numbers its tracks on its own, so only the origin pair ties one to the library's. A
// session deleted in Engine stays in the table flagged, and Engine no longer shows it.
// A track removed from the library leaves its plays behind: they go to the song's other
// version only when a single one stays, so no track is given plays that could be another's.
function handOver(history: HistoryRow[], library: EngineDb): EnginePlays['of'] {
  const tracks = library
    .prepare('SELECT originDatabaseUuid AS uuid, originTrackId AS id, title, artist FROM Track')
    .all() as HistoryTrack[]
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
  const plays = new Map<string, TrackPlays & { byYear?: Record<number, number> }>()
  for (const row of history) {
    let key = enginePlaysKey(row.uuid, row.id)
    if (!owned.has(key)) {
      const song = engineSongKey(row.artist, row.title)
      const stayed = song ? songs.get(song) : undefined
      const only = stayed?.length === 1 ? stayed[0] : null
      if (!only) continue
      key = only
    }
    let sum = plays.get(key)
    if (!sum) {
      sum = { total: 0 }
      plays.set(key, sum)
    }
    sum.total += row.n
    for (const [year, n] of Object.entries(row.byYear ?? {})) addToYear(sum, Number(year), n)
  }
  return plays
}

let held: ({ file: string; stamp: string } & History) | null = null

// The history's rows are kept until it changes: it also stores a waveform per track, so it can
// weigh far more than what is read here. The hand-over is redone from `library` every time,
// which may be a copy older than m.db on disk. null when either cannot be read, which is not a
// library never played: that costs the numbers, never the playlist.
export function readEnginePlays(libraryDir: string, library: EngineDb): EnginePlays | null {
  const file = historyPath(libraryDir)
  try {
    if (!existsSync(file)) return NONE
    const stamp = stampOf(file)
    if (held?.file !== file || held.stamp !== stamp) held = { file, stamp, ...historyRows(file) }
    return { dated: held.dated, of: handOver(held.rows, library) }
  } catch (err) {
    threadLog.warn(`Engine DJ history read failed: ${String(err)}`)
    return null
  }
}

// The latest first. A year only removed tracks played, with no version to inherit it, is left
// out: it would be zero all over the library.
export function enginePlayYears(libraryDir: string, library: EngineDb): number[] {
  const plays = readEnginePlays(libraryDir, library)
  if (!plays?.dated) return []
  const years = new Set<number>()
  for (const { byYear } of plays.of.values())
    for (const year of Object.keys(byYear ?? {})) years.add(Number(year))
  return [...years].sort((a, b) => b - a)
}
