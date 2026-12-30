import { existsSync, readFileSync } from 'node:fs'
import path, { resolve } from 'node:path'
import { parseAdded } from '../shared/addedAt'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { cueGridDrift, cuesOffBar } from '../shared/cueGrid'
import { MATCHING_ID } from '../shared/matching'
import { withBlockSeparators } from '../shared/matchingBlocks'
import { mediaUrl } from '../shared/media'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  AppleMusicTrackMeta,
  CollectionTrack,
  RowCue,
  SourceNode,
  SourcePlaylistEntry,
  SourcePreview,
} from '../shared/types'
import { beatGrid } from './anlz'
import { insideShare, type openRekordboxDb, STREAMING_FILE_TYPE } from './rekordboxDb'
import { readMatchingBlocks } from './rekordboxMatching'
import { localDate } from './rekordboxRows'
import { smartListContent } from './rekordboxSmartList'

// Reads the user's rekordbox playlists as a source of tracks: the folder tree and one
// playlist's rows. Read-only by construction — every caller opens the collection with
// { readonly: true } — so browsing can never be what damages a collection.

type RekordboxDb = NonNullable<ReturnType<typeof openRekordboxDb>>

// A separator is recognised by what it is, not where it lives: the user's is a blank
// 1 s MP3 under PioneerDJ/Imported from Device, linked 345 times, and another DJ's will
// sit anywhere. Length is in whole seconds.
export const IS_SEPARATOR = `(c.Length <= 2 AND trim(coalesce(c.Title, '')) = '')`
export const LIVE_LINK = `coalesce(s.rb_local_deleted, 0) = 0 AND coalesce(c.rb_local_deleted, 0) = 0`

interface PlaylistRow {
  ID: string
  Name: string
  Attribute: number
  ParentID: string
  SmartList: string | null
  n: number
}

export const SMART = 4
// rekordbox stores -128 instead of 0 on a playlist synced through Cloud Library Sync (the
// user's Acapellas, measured 02/12) and lists it, with its tracks, like any other.
export const CLOUD_SYNCED = -128
export const IS_PLAYLIST = `p.Attribute IN (0, ${CLOUD_SYNCED})`
const SMART_ROWS = `coalesce(c.rb_local_deleted, 0) = 0 AND c.FileType <> ${STREAMING_FILE_TYPE}`

export function smartPlaylistContent(
  db: RekordboxDb,
  id: string,
  now: Date,
): { where: string; params: (string | number)[] } | null {
  const row = db
    .prepare(
      `SELECT SmartList FROM djmdPlaylist WHERE ID = ? AND Attribute = ${SMART} AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(id) as { SmartList: string | null } | undefined
  const content = row?.SmartList ? smartListContent(row.SmartList, now) : null
  return content && { where: `${SMART_ROWS} AND ${content.where}`, params: content.params }
}

export function readRekordboxTree(db: RekordboxDb, now: Date = new Date()): SourceNode[] {
  // Rows, as rekordbox counts them: a track linked twice in one playlist is two rows in
  // the list too. Streaming rows are counted as well (the open toast announces them);
  // they cannot be told apart here without the disk.
  const rows = db
    .prepare(
      `SELECT p.ID, p.Name, p.Attribute, p.ParentID, p.SmartList,
              (SELECT count(*) FROM djmdSongPlaylist s JOIN djmdContent c ON c.ID = s.ContentID
                WHERE s.PlaylistID = p.ID AND ${LIVE_LINK} AND NOT ${IS_SEPARATOR}) AS n
         FROM djmdPlaylist p
        WHERE coalesce(p.rb_local_deleted, 0) = 0 AND p.Attribute IN (0, 1, ${SMART}, ${CLOUD_SYNCED})
        ORDER BY p.Seq`,
    )
    .all() as PlaylistRow[]
  const byParent = new Map<string, PlaylistRow[]>()
  for (const r of rows) {
    const siblings = byParent.get(String(r.ParentID)) ?? []
    siblings.push(r)
    byParent.set(String(r.ParentID), siblings)
  }
  const build = (parent: string): SourceNode[] =>
    (byParent.get(parent) ?? []).flatMap((r): SourceNode[] => {
      if (r.Attribute === 1) {
        const children = build(String(r.ID))
        return [
          { id: String(r.ID), name: r.Name, kind: 'folder', count: children.length, children },
        ]
      }
      if (r.Attribute === SMART) {
        return r.SmartList !== null && smartListContent(r.SmartList, now) !== null
          ? [{ id: String(r.ID), name: r.Name, kind: 'playlist', smart: true }]
          : []
      }
      return [{ id: String(r.ID), name: r.Name, kind: 'playlist', count: r.n }]
    })
  return build('root')
}

export interface EntryRow {
  linkId: string
  contentId: string
  FolderPath: string
  FileType: number
  BPM: number | null
  Rating: number | null
  DJPlayCount: number | null
  StockDate?: string | null
  ScaleName: string | null
  sep: number
  Title?: string | null
  Artist?: string | null
}

// rekordbox stores BPM ×100 (13807 is 138.07). Trailing zeros are dropped so a whole
// tempo reads "150", the way Surco's own bpm field holds it.
function bpmText(raw: number | null): string | undefined {
  return raw && raw > 0 ? String(Number((raw / 100).toFixed(2))) : undefined
}

function metaOf(row: EntryRow): AppleMusicTrackMeta {
  const meta: AppleMusicTrackMeta = {}
  const bpm = bpmText(row.BPM)
  if (bpm) meta.bpm = bpm
  if (row.ScaleName?.trim()) meta.key = row.ScaleName.trim()
  // 0..5 stars in rekordbox; the shared shape uses Music's 0..100 so one fill rule serves
  // both sources.
  if (row.Rating && row.Rating > 0) meta.rating = row.Rating * 20
  const plays = Number(row.DJPlayCount)
  if (plays > 0) meta.playCount = plays
  const added = row.StockDate?.trim()
  if (added) meta.dateAdded = added
  return meta
}

// The spelling a file dropped on Surco has on this platform: rekordbox on Windows stores
// C:/... and a drop arrives as C:\..., and the crate must see one file, not two. Composed
// vs decomposed names are left to the renderer's comparison, since NTFS, unlike macOS,
// would not open a decomposed name under its composed spelling. An empty path stays empty:
// normalised it becomes ".", the current folder, which the expand would walk. Symlinked
// prefixes are not resolved here, so a link and its target still read as two files.
export function entryPath(stored: string, impl: typeof path = path): string {
  return stored ? impl.normalize(stored) : stored
}

export function readRekordboxPlaylist(db: RekordboxDb, id: string): SourcePlaylistEntry[] {
  const rows = db
    .prepare(
      `SELECT s.ID AS linkId, c.ID AS contentId, c.FolderPath, c.FileType, c.BPM, c.Rating, c.DJPlayCount, c.StockDate, k.ScaleName, ${IS_SEPARATOR} AS sep,
              c.Title, a.Name AS Artist
         FROM djmdSongPlaylist s
         JOIN djmdContent c ON c.ID = s.ContentID
         LEFT JOIN djmdKey k ON k.ID = c.KeyID
         LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
        WHERE s.PlaylistID = ? AND ${LIVE_LINK}
        ORDER BY s.TrackNo`,
    )
    .all(id) as EntryRow[]
  return rows.map(entryOf)
}

function entryOf(row: EntryRow): SourcePlaylistEntry {
  const ids = { linkId: String(row.linkId), contentId: String(row.contentId) }
  if (row.sep) return { path: entryPath(row.FolderPath), separator: true, meta: {}, ...ids }
  if (row.FileType === STREAMING_FILE_TYPE) {
    const streamed = { artist: row.Artist ?? '', title: row.Title ?? '' }
    return {
      path: null,
      separator: false,
      meta: {},
      ...ids,
      ...(streamed.title ? { streamed } : {}),
    }
  }
  return { path: entryPath(row.FolderPath), separator: false, meta: metaOf(row), ...ids }
}

const ALL = `coalesce(c.rb_local_deleted, 0) = 0 AND NOT ${IS_SEPARATOR}`
const RECENT = `${ALL} AND c.StockDate >= ?`

function recentSince(now: Date): string {
  return localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30))
}

function contentRows(
  db: RekordboxDb,
  where: string,
  params: (string | number)[],
): (EntryRow & { created_at: unknown })[] {
  return db
    .prepare(
      `SELECT c.ID AS linkId, c.ID AS contentId, c.FolderPath, c.FileType, c.BPM, c.Rating, c.DJPlayCount, c.StockDate, c.created_at, k.ScaleName, 0 AS sep
         FROM djmdContent c
         LEFT JOIN djmdKey k ON k.ID = c.KeyID
        WHERE ${where}
        ORDER BY c.StockDate DESC, c.created_at DESC`,
    )
    .all(...params) as (EntryRow & { created_at: unknown })[]
}

function readContent(
  db: RekordboxDb,
  where: string,
  params: (string | number)[],
): SourcePlaylistEntry[] {
  return contentRows(db, where, params).map(entryOf)
}

// SQLite's order for the values of one column: NULL, then numbers, then text.
function sqliteDesc(a: unknown, b: unknown): number {
  const rank = (v: unknown): number => (v == null ? 0 : typeof v === 'number' ? 1 : 2)
  if (rank(a) !== rank(b)) return rank(b) - rank(a)
  if (a === b || a == null) return 0
  return (a as string | number) < (b as string | number) ? 1 : -1
}

export function readRecentlyAddedCount(db: RekordboxDb, now: Date = new Date()): number {
  const row = db
    .prepare(`SELECT count(*) AS n FROM djmdContent c WHERE ${RECENT}`)
    .get(recentSince(now)) as { n: number }
  return row.n
}

function addedOn(stockDate: string | null): { addedAt?: number } {
  const at = parseAdded(stockDate?.trim() ?? '')
  return Number.isFinite(at) ? { addedAt: at } : {}
}

export function readRekordboxCollection(db: RekordboxDb): CollectionTrack[] {
  const rows = db
    .prepare(
      `SELECT c.ID AS contentId, c.FolderPath, c.FileType, c.Title, c.Length, c.BPM, c.DJPlayCount,
              c.StockDate, a.Name AS Artist, k.ScaleName
         FROM djmdContent c LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
         LEFT JOIN djmdKey k ON k.ID = c.KeyID
        WHERE ${ALL} AND c.FileType <> ?
        ORDER BY c.StockDate DESC, c.created_at DESC`,
    )
    .all(STREAMING_FILE_TYPE) as {
    contentId: string
    FolderPath: string
    FileType: number
    Title: string | null
    Length: number | null
    BPM: number | null
    DJPlayCount: number | null
    StockDate: string | null
    Artist: string | null
    ScaleName: string | null
  }[]
  return rows.map((row) => ({
    contentId: String(row.contentId),
    path: row.FileType === STREAMING_FILE_TYPE ? null : entryPath(row.FolderPath),
    title: row.Title ?? '',
    artist: row.Artist ?? '',
    ...(row.Length ? { durationSec: row.Length } : {}),
    ...(row.BPM && row.BPM > 0 ? { bpm: Number(bpmText(row.BPM)) } : {}),
    ...(row.ScaleName?.trim() ? { key: row.ScaleName.trim() } : {}),
    playCount: Number(row.DJPlayCount) || 0,
    ...addedOn(row.StockDate),
  }))
}

export function readRekordboxTrackCount(db: RekordboxDb): number {
  const row = db.prepare(`SELECT count(*) AS n FROM djmdContent c WHERE ${ALL}`).get() as {
    n: number
  }
  return row.n
}

interface PreviewRow {
  contentId: string
  Title: string | null
  Artist: string | null
  Length: number | null
  ImagePath: string | null
  AnalysisDataPath: string | null
}

interface CueRow {
  contentId: string
  InMsec: number
  OutMsec: number | null
  Kind: number
  ColorTableIndex: number | null
}

const PLAYLIST_CONTENT = `SELECT s.ContentID FROM djmdSongPlaylist s
  WHERE s.PlaylistID = ? AND coalesce(s.rb_local_deleted, 0) = 0`

export function shareFile(share: string, stored: string | null): string | null {
  if (!stored) return null
  const file = resolve(share, `.${stored}`)
  return insideShare(share, file) ? file : null
}

export function coverFileOf(
  share: string,
  imagePath: string | null,
  exists: (p: string) => boolean = existsSync,
): string | null {
  const full = shareFile(share, imagePath)
  if (!full) return null
  const medium = full.replace(/\.jpg$/i, '_m.jpg')
  if (medium !== full && exists(medium)) return medium
  return exists(full) ? full : null
}

function gridOf(analysisPath: string): { ms: number; beat: number }[] {
  try {
    return beatGrid(readFileSync(analysisPath))
  } catch {
    return []
  }
}

function gridDriftOf(
  analysis: string | null,
  cues: RowCue[],
  points: number[],
): Pick<SourcePreview, 'gridDriftMs' | 'cueOffBar'> {
  if (!analysis || cues.length === 0) return {}
  const beats = gridOf(analysis)
  const at = cues.map((c) => c.ms)
  const drift = cueGridDrift(
    at,
    beats.map((b) => b.ms),
  )
  const offBar = cuesOffBar(points, beats)
  return {
    ...(drift === null ? {} : { gridDriftMs: drift }),
    ...(offBar === null ? {} : { cueOffBar: offBar }),
  }
}

function inBlocks(rows: SourcePlaylistEntry[], blocks: string[][]): SourcePlaylistEntry[] {
  const byId = new Map(rows.map((r) => [r.contentId, r]))
  return withBlockSeparators(blocks.map((block) => block.flatMap((id) => byId.get(id) ?? [])))
}

export function readRekordboxPlaylistWithPreview(
  db: RekordboxDb,
  share: string,
  id: string,
  exists: (p: string) => boolean = existsSync,
  now: Date = new Date(),
): SourcePlaylistEntry[] {
  const blocks = id === MATCHING_ID ? readMatchingBlocks(db) : []
  const matched = blocks.flat()
  const content =
    id === RECENTLY_ADDED_ID
      ? { where: RECENT, params: [recentSince(now)] }
      : id === ALL_TRACKS_ID
        ? { where: ALL, params: [] }
        : id === MATCHING_ID
          ? { where: `${ALL} AND c.ID IN (${matched.map(() => '?').join(',')})`, params: matched }
          : smartPlaylistContent(db, id, now)
  const read = content
    ? readContent(db, content.where, content.params)
    : readRekordboxPlaylist(db, id)
  const entries = id === MATCHING_ID ? inBlocks(read, blocks) : read
  const contentIds = content
    ? `SELECT c.ID FROM djmdContent c WHERE ${content.where}`
    : PLAYLIST_CONTENT
  const params = content ? content.params : [id]
  return withPreviews(db, share, entries, contentIds, params, exists)
}

// The rows of these collection entries, as a playlist lists them, for the tracks a queued
// edit will put in a playlist.
// A whole collection brought into a playlist names more entries than SQLite binds in one
// statement, so they are read in parts and put back in the order one query gives.
export function readEntriesOfContent(
  db: RekordboxDb,
  share: string,
  ids: string[],
  exists: (p: string) => boolean = existsSync,
): SourcePlaylistEntry[] {
  const rows: (EntryRow & { created_at: unknown })[] = []
  const previews = new Map<string, SourcePreview>()
  for (let at = 0; at < ids.length; at += 500) {
    const part = ids.slice(at, at + 500)
    const where = `c.ID IN (${part.map(() => '?').join(',')})`
    rows.push(...contentRows(db, where, part))
    for (const [id, preview] of previewsOf(
      db,
      share,
      `SELECT c.ID FROM djmdContent c WHERE ${where}`,
      part,
      exists,
    ))
      previews.set(id, preview)
  }
  rows.sort(
    (a, b) => sqliteDesc(a.StockDate, b.StockDate) || sqliteDesc(a.created_at, b.created_at),
  )
  return withPreview(rows.map(entryOf), previews)
}

function withPreviews(
  db: RekordboxDb,
  share: string,
  entries: SourcePlaylistEntry[],
  contentIds: string,
  params: (string | number)[],
  exists: (p: string) => boolean,
): SourcePlaylistEntry[] {
  return withPreview(entries, previewsOf(db, share, contentIds, params, exists))
}

function withPreview(
  entries: SourcePlaylistEntry[],
  previews: ReadonlyMap<string, SourcePreview>,
): SourcePlaylistEntry[] {
  return entries.map((e) => {
    const preview = e.contentId ? previews.get(e.contentId) : undefined
    return e.path && !e.separator && preview ? { ...e, preview } : e
  })
}

function previewsOf(
  db: RekordboxDb,
  share: string,
  contentIds: string,
  params: (string | number)[],
  exists: (p: string) => boolean,
): Map<string, SourcePreview> {
  const rows = db
    .prepare(
      `SELECT c.ID AS contentId, c.Title, a.Name AS Artist, c.Length, c.ImagePath, c.AnalysisDataPath
         FROM djmdContent c LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
        WHERE c.ID IN (${contentIds})`,
    )
    .all(...params) as PreviewRow[]
  const cueRows = db
    .prepare(
      `SELECT ContentID AS contentId, InMsec, OutMsec, Kind, ColorTableIndex FROM djmdCue
        WHERE coalesce(rb_local_deleted, 0) = 0 AND ContentID IN (${contentIds})
        ORDER BY InMsec`,
    )
    .all(...params) as CueRow[]
  const cues = new Map<string, RowCue[]>()
  // A loop is held from wherever the DJ wants it: it says nothing of the bar a cue starts.
  const points = new Map<string, number[]>()
  for (const c of cueRows) {
    const id = String(c.contentId)
    cues.set(id, [
      ...(cues.get(id) ?? []),
      { ms: c.InMsec, kind: c.Kind, color: c.ColorTableIndex },
    ])
    if (c.OutMsec === null || c.OutMsec === -1)
      points.set(id, [...(points.get(id) ?? []), c.InMsec])
  }
  const previews = new Map<string, SourcePreview>()
  for (const r of rows) {
    const cover = coverFileOf(share, r.ImagePath, exists)
    const analysis = shareFile(share, r.AnalysisDataPath)
    const rowCues = cues.get(String(r.contentId)) ?? []
    previews.set(String(r.contentId), {
      title: r.Title?.trim() ?? '',
      artist: r.Artist?.trim() ?? '',
      durationSec: r.Length ?? 0,
      ...(cover ? { coverUrl: mediaUrl(cover) } : {}),
      ...(analysis ? { analysisPath: analysis } : {}),
      ...gridDriftOf(analysis, rowCues, points.get(String(r.contentId)) ?? []),
      cues: rowCues,
    })
  }
  return previews
}
