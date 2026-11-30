import { extname } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { RekordboxPlaylistTarget } from '../shared/types'
import type { PlaceCheck, VerifyDetailKey } from '../shared/verification'
import {
  FILE_TYPES,
  type FindOptions,
  fileNameForms,
  rekordboxPathKey,
  SAME_FILE_NAME,
  STREAMING_FILE_TYPE,
  sameFileOnDisk,
} from './rekordboxDb'
import { formatOf } from './verifyFile'

type RekordboxDb = InstanceType<typeof Database>

export interface RekordboxSnapshot {
  id: string
  cues: number
  // Where each live cue was, so a cue moved without changing how many there are is seen.
  // Absent from a snapshot taken before it was kept.
  cueMs?: number[]
  // The playlists the row was in, so one that lost the track is seen. Absent from a snapshot
  // taken before it was kept.
  playlists?: { id: string; name: string }[]
  analysisDataPath: string
  analysed: number
}

// What the collection said about the source before the conversion: its row, no row at all
// (rekordbox does not have the track and is not checked), several rows, or a read that failed.
export type RekordboxBefore =
  | RekordboxSnapshot
  | RekordboxSnapshot[]
  | 'absent'
  | 'ambiguous'
  | 'unreadable'

// added when the flush created a row for the file instead of repointing one; size is the
// written file's size on disk. reanalysed when the repoint emptied the analysis on purpose,
// so rekordbox analyses the file it now points at.
export interface RekordboxExpect {
  from: string
  to: string
  samplesKept: boolean
  reanalysed?: boolean
  // How the repoint moved the cues in rekordbox's timeline (the repoint's audio).
  cueShiftMs?: number
  before: RekordboxBefore
  added: boolean
  size: number
  playlists?: RekordboxPlaylistTarget[]
}

interface Row {
  ID: string
  FolderPath: string
  FileType: number
  FileSize: number
  AnalysisDataPath: string | null
  Analysed: number | null
}

const LIVE = 'coalesce(rb_local_deleted, 0) = 0'

// Every row on the file, compared by where its path lands: rekordbox keeps the spelling it
// was given, through the ~/Music/Music link or not, NFD or NFC. Unlike findTrackByPath it
// returns all of them, so two rows on one file are seen as two and never one picked.
function rowsOn(db: RekordboxDb, path: string, find: FindOptions): Row[] {
  const key = rekordboxPathKey(find)
  const rows = db
    .prepare(
      `SELECT ID, FolderPath, FileType, FileSize, AnalysisDataPath, Analysed
         FROM djmdContent
        WHERE ${SAME_FILE_NAME}
          AND FileType <> ?
          AND ${LIVE}`,
    )
    .all(...fileNameForms(path), STREAMING_FILE_TYPE) as Row[]
  const target = key(path)
  return rows.filter((r) => key(r.FolderPath) === target)
}

const liveCues = (db: RekordboxDb, id: string) =>
  (
    db.prepare(`SELECT count(*) AS n FROM djmdCue WHERE ContentID = ? AND ${LIVE}`).get(id) as {
      n: number
    }
  ).n

const cueStarts = (db: RekordboxDb, id: string) =>
  (
    db.prepare(`SELECT InMsec FROM djmdCue WHERE ContentID = ? AND ${LIVE}`).all(id) as {
      InMsec: number
    }[]
  )
    .map((c) => c.InMsec)
    .sort((a, b) => a - b)

const playlistsOf = (db: RekordboxDb, id: string) =>
  (
    db
      .prepare(
        `SELECT DISTINCT p.ID AS id, p.Name AS name
           FROM djmdSongPlaylist s JOIN djmdPlaylist p ON p.ID = s.PlaylistID
          WHERE s.ContentID = ? AND p.Attribute = 0
            AND coalesce(s.rb_local_deleted, 0) = 0 AND coalesce(p.rb_local_deleted, 0) = 0`,
      )
      .all(id) as { id: string; name: string }[]
  ).map((p) => ({ id: String(p.id), name: p.name }))

// rekordbox stores a cue to the millisecond, and the shift is taken to a fraction of one.
const CUE_SAME_MS = 1

// Every cue where the repoint's shift put it, clamped at the start as shiftCues does.
function cuesWhereShifted(before: number[], shiftMs: number, now: number[]): boolean {
  const want = before.map((ms) => Math.max(0, ms + shiftMs)).sort((a, b) => a - b)
  return want.length === now.length && want.every((ms, i) => Math.abs(ms - now[i]) <= CUE_SAME_MS)
}

// The source's row as it is before anything writes, so the check can say the cues and the
// grid survived.
export function snapshotRekordboxRow(
  db: RekordboxDb,
  from: string,
  find: FindOptions,
): RekordboxBefore {
  try {
    const rows = rowsOn(db, from, find)
    if (rows.length === 0) return 'absent'
    if (rows.length > 1 && !sameFileOnDisk([from, ...rows.map((r) => r.FolderPath)]))
      return 'ambiguous'
    const snaps = rows.map((row) => ({
      id: String(row.ID),
      cues: liveCues(db, String(row.ID)),
      cueMs: cueStarts(db, String(row.ID)),
      playlists: playlistsOf(db, String(row.ID)),
      analysisDataPath: row.AnalysisDataPath ?? '',
      analysed: row.Analysed ?? 0,
    }))
    return snaps.length > 1 ? snaps : snaps[0]
  } catch {
    return 'unreadable'
  }
}

const check = (
  state: PlaceCheck['state'],
  key: VerifyDetailKey,
  params?: Record<string, string | number | string[]>,
): PlaceCheck => ({ place: 'rekordbox', state, detail: params ? { key, params } : { key } })

// Without the row as it was before the write, no later read can judge it.
const noPhoto = (): PlaceCheck => ({ ...check('unreadable', 'rekordboxUnreadable'), final: true })

const formatOfType = (fileType: number) => {
  const ext = Object.keys(FILE_TYPES).find((e) => FILE_TYPES[e] === fileType)
  return ext ? formatOf(`.${ext}`) : String(fileType)
}

// One read-only pass over the collection for the whole batch, after its flush.
export function checkRekordbox(
  db: RekordboxDb,
  list: RekordboxExpect[],
  find: FindOptions,
): PlaceCheck[] {
  return list.map((e) => {
    try {
      return judge(db, e, find)
    } catch {
      return check('unreadable', 'rekordboxUnreadable')
    }
  })
}

function judge(db: RekordboxDb, e: RekordboxExpect, find: FindOptions): PlaceCheck {
  if (e.before === 'unreadable') return noPhoto()
  const on = rowsOn(db, e.to, find)
  if (Array.isArray(e.before)) return judgeTwins(db, e, e.before, on, find)
  if (on.length > 1) return check('mismatch', 'rekordboxAmbiguous', { count: on.length })
  if (on.length === 0) {
    const old = rowsOn(db, e.from, find)
    if (old.length > 1) return check('mismatch', 'rekordboxAmbiguous', { count: old.length })
    if (old.length === 1)
      return check('mismatch', 'rekordboxStillOld', { format: formatOf(extname(e.from)) })
    return check('mismatch', 'rekordboxMissing')
  }

  // The source had several rows: whichever one moved, the others are still in playlists on
  // the old file or beside the new one, so it never reads as done, added or not.
  if (e.before === 'ambiguous') {
    const ids = new Set([...on, ...rowsOn(db, e.from, find)].map((r) => String(r.ID)))
    return check('mismatch', 'rekordboxAmbiguous', { count: ids.size })
  }

  return judgeRow(db, e, on[0], typeof e.before === 'object' ? e.before : null)
}

function judgeTwins(
  db: RekordboxDb,
  e: RekordboxExpect,
  twins: RekordboxSnapshot[],
  on: Row[],
  find: FindOptions,
): PlaceCheck {
  const left = rowsOn(db, e.from, find)
  const ids = new Set([...twins.map((t) => t.id), ...[...on, ...left].map((r) => String(r.ID))])
  if (ids.size !== twins.length || on.length !== twins.length)
    return check('mismatch', 'rekordboxAmbiguous', { count: ids.size })
  const checks = on.map((row) =>
    judgeRow(db, e, row, twins.find((t) => t.id === String(row.ID)) ?? null),
  )
  return checks.find((c) => c.state !== 'ok') ?? checks[0]
}

function judgeRow(
  db: RekordboxDb,
  e: RekordboxExpect,
  row: Row,
  before: RekordboxSnapshot | null,
): PlaceCheck {
  const id = String(row.ID)
  if (!e.added) {
    if (!before) return noPhoto()
    if (id !== before.id) return check('mismatch', 'rekordboxOtherRow')
  }
  if (row.FileType !== FILE_TYPES[extname(e.to).slice(1).toLowerCase()])
    return check('mismatch', 'rekordboxStillOld', { format: formatOfType(row.FileType) })
  if (row.FileSize !== e.size) return check('mismatch', 'rekordboxSizeDiffers')

  const cues = liveCues(db, id)
  if (!e.added && before) {
    if (cues < before.cues)
      return check('mismatch', 'rekordboxCuesLost', { before: before.cues, after: cues })
    if (cues > before.cues)
      return check('mismatch', 'rekordboxCuesChanged', { before: before.cues, after: cues })
    if (before.cueMs && !cuesWhereShifted(before.cueMs, e.cueShiftMs ?? 0, cueStarts(db, id)))
      return check('mismatch', 'rekordboxCuesMisplaced')
    // The 30/10 report: a conversion that kept the samples emptied rekordbox's analysis,
    // and rekordbox drew a new grid over audio that had not moved.
    if (
      e.samplesKept &&
      !e.reanalysed &&
      ((row.AnalysisDataPath ?? '') !== before.analysisDataPath ||
        (row.Analysed ?? 0) !== before.analysed)
    )
      return check('mismatch', 'rekordboxAnalysisEmptied')
    // rekordbox never analyses a repointed file by itself (measured 24/10): the old analysis
    // still on a row that was to be analysed again draws the old file's waveform and grid
    // over the new audio.
    if (
      e.reanalysed &&
      (before.analysisDataPath !== '' || before.analysed !== 0) &&
      (row.AnalysisDataPath ?? '') === before.analysisDataPath &&
      (row.Analysed ?? 0) === before.analysed
    )
      return check('mismatch', 'rekordboxAnalysisStale')
  }
  // The job's own playlists, when it carries them, are the DJ's edit and may leave one out on
  // purpose; otherwise the repoint keeps the row in every playlist it was in.
  const lost = !e.added && !e.playlists && before?.playlists?.find((t) => !holds(db, t, id))
  if (lost) return check('mismatch', 'rekordboxPlaylistMissing', { playlist: lost.name })
  const ok = { format: formatOf(extname(e.to)), cues }
  if (!e.playlists?.length) return check('ok', 'rekordboxOk', ok)
  const missing = e.playlists.find((t) => !holds(db, t, id))
  if (missing) return check('mismatch', 'rekordboxPlaylistMissing', { playlist: missing.name })
  return check('ok', 'rekordboxOk', { ...ok, playlists: e.playlists.map((t) => t.name) })
}

// A playlist typed in the picker had no id: the write made it at the root under that name.
function holds(db: RekordboxDb, target: RekordboxPlaylistTarget, contentId: string): boolean {
  const where = target.id ? 'p.ID = ?' : `p.Name = ? AND p.ParentID = 'root'`
  return (
    db
      .prepare(
        `SELECT 1 FROM djmdSongPlaylist s JOIN djmdPlaylist p ON p.ID = s.PlaylistID
          WHERE ${where} AND s.ContentID = ? AND p.Attribute = 0
            AND coalesce(s.rb_local_deleted, 0) = 0 AND coalesce(p.rb_local_deleted, 0) = 0
          LIMIT 1`,
      )
      .get(target.id ?? target.name.trim(), contentId) !== undefined
  )
}
