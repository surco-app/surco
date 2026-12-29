import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { cueGridDrift } from '../shared/cueGrid'
import { engineContentId, engineSmartListId, engineSmartListUuid } from '../shared/engineContent'
import { MAJOR_CAMELOT, MAJOR_NAMES, MINOR_CAMELOT, MINOR_NAMES } from '../shared/keyNames'
import { mediaUrl } from '../shared/media'
import { engineRatingToStarsTag } from '../shared/rating'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  AppleMusicTrackMeta,
  CollectionTrack,
  SourceNode,
  SourcePlaylistEntry,
  SourcePreview,
  TrackCues,
} from '../shared/types'
import { engineCuesOf, readEnginePerformance } from './engineCues'
import { openEngineFile } from './engineFile'
import { type EnginePlays, enginePlaysKey, readEnginePlays, type TrackPlays } from './enginePlays'
import { engineRowFinder } from './engineRows'
import {
  type ChainedList,
  chainOrder,
  type Linked,
  mergeSiblings,
  type PointedSmart,
  SMARTLIST_TABLE,
} from './engineSiblings'
import { engineSmartListContent } from './engineSmartList'

export { chainOrder }

export type EngineDb = Database.Database

export function engineDatabasePath(libraryDir: string): string {
  return join(libraryDir, 'Database2', 'm.db')
}

export function openEngineDb(libraryDir: string): EngineDb | null {
  if (!libraryDir) return null
  const file = engineDatabasePath(libraryDir)
  if (!existsSync(file)) return null
  return openEngineFile(file)
}

// Folds what SQLite still keeps beside m.db into it: the frames of its -wal, and the
// rollback of a journal a crash left hot. A connection still reading an older snapshot
// blocks the fold, and SQLite says so only in the result (busy, or fewer frames
// checkpointed than the log holds), never by throwing. Synchronous in the main process,
// so a reader that blocks it answers quickly instead of freezing the window for the
// default 5 s busy wait.
//
// `alone` first takes the database for itself: an open read transaction is all that
// blocks a checkpoint, so without the lock a program that keeps the library open but
// idle would see its -wal folded and m.db replaced under it. Every WAL connection holds
// a shared lock on the file for as long as it is open, so the exclusive one is refused
// (SQLITE_BUSY) while any other is. In rollback mode only a transaction under way holds
// a lock, which is the only time such a program has a -journal to fold.
export function foldEngineWal(file: string, { alone = false } = {}): boolean {
  const db = new Database(file, { fileMustExist: true })
  try {
    db.pragma('busy_timeout = 250')
    if (alone) {
      db.pragma('locking_mode = EXCLUSIVE')
      db.exec('BEGIN EXCLUSIVE')
      db.exec('COMMIT')
    }
    const [result] = db.pragma('wal_checkpoint(TRUNCATE)') as {
      busy: number
      log: number
      checkpointed: number
    }[]
    return result.busy === 0 && result.log === result.checkpointed
  } finally {
    db.close()
  }
}

interface ListRow extends Linked {
  parent: number
  title: string
  n: number
  hidden: boolean
  counted: boolean
}

interface SmartRow {
  id: string
  next: string
  nextPath: string
  parentPath: string
  title: string | null
  rules: string | null
}

function hasSmartlists(db: EngineDb): boolean {
  return db.prepare(SMARTLIST_TABLE).get() !== undefined
}

// Engine files a smart list under the titles of its folders from the top, each followed by
// ';' ('' at the top, 'Bases;Sub;' two levels down), not under a playlist id.
function pathsOf(rows: ListRow[]): Map<number, string> {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const pathOf = (row: ListRow, depth = 0): string | null => {
    if (row.parent === 0) return `${row.title};`
    const parent = byId.get(row.parent)
    if (!parent || depth > rows.length) return null
    const above = pathOf(parent, depth + 1)
    return above === null ? null : `${above}${row.title};`
  }
  const out = new Map<number, string>()
  for (const r of rows) {
    const path = pathOf(r)
    if (path !== null) out.set(r.id, path)
  }
  return out
}

interface SmartLists {
  pointers: Map<number, PointedSmart[]>
  nodes: Map<string, SourceNode>
}

function smartListsByParent(db: EngineDb, paths: Map<number, string>): SmartLists {
  const out: SmartLists = { pointers: new Map(), nodes: new Map() }
  if (!hasSmartlists(db)) return out
  const idOfPath = new Map<string, number>([['', 0]])
  for (const [id, path] of paths) idOfPath.set(path, id)
  const smart = db
    .prepare(
      `SELECT listUuid AS id, coalesce(nextListUuid, '') AS next,
              coalesce(nextPlaylistPath, '') AS nextPath,
              coalesce(parentPlaylistPath, '') AS parentPath, title, rules
         FROM Smartlist`,
    )
    .all() as SmartRow[]
  for (const s of smart) {
    const parent = idOfPath.get(s.parentPath)
    if (parent === undefined) continue
    out.pointers.set(parent, [
      ...(out.pointers.get(parent) ?? []),
      { id: s.id, nextPath: s.nextPath, nextUuid: s.next },
    ])
    const content = s.rules === null ? null : engineSmartListContent(s.rules)
    if (content === null) continue
    out.nodes.set(s.id, {
      id: engineSmartListId(s.id),
      name: s.title ?? '',
      kind: 'playlist',
      smart: true,
      ...(content === 'stems' && { unsupported: true as const }),
    })
  }
  return out
}

export function readEngineTree(db: EngineDb): SourceNode[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.nextListId AS next, p.parentListId AS parent, p.title,
              (SELECT count(*) FROM PlaylistEntity e JOIN Track t ON t.id = e.trackId
                WHERE e.listId = p.id) AS n,
              coalesce(p.isPersisted, 1) = 0 AS hidden,
              EXISTS (SELECT 1 FROM PlaylistEntity e
                       WHERE e.listId = p.id AND e.membershipReference > 0) AS counted
         FROM Playlist p`,
    )
    .all() as ListRow[]
  const byParent = new Map<number, ListRow[]>()
  for (const r of rows) byParent.set(r.parent, [...(byParent.get(r.parent) ?? []), r])
  const paths = pathsOf(rows)
  const smart = smartListsByParent(db, paths)
  const placed = new Set<number>()
  // Engine shows a smart list among its folder's playlists where nextPlaylistPath says. One
  // filed under a playlist with tracks and no child playlists follows it as a sibling instead,
  // so the playlist keeps showing its tracks; under one with no tracks it is a group of smart
  // lists, so a folder.
  const build = (parent: number): SourceNode[] => {
    const lists = chainOrder(byParent.get(parent) ?? [])
    const byId = new Map(lists.map((r) => [r.id, r]))
    const chained: ChainedList[] = lists.map((r) => ({ id: r.id, path: paths.get(r.id) ?? null }))
    return mergeSiblings(chained, smart.pointers.get(parent) ?? []).flatMap(
      (sibling): SourceNode[] => {
        if ('smart' in sibling) {
          const node = smart.nodes.get(sibling.smart)
          return node ? [node] : []
        }
        const r = byId.get(sibling.list)
        if (!r || r.hidden || placed.has(r.id)) return []
        placed.add(r.id)
        const children = build(r.id)
        if (children.some((c) => !c.smart) || (children.length > 0 && r.n === 0))
          return [
            {
              id: String(r.id),
              name: r.title,
              kind: 'folder',
              count: children.length,
              children,
            },
          ]
        // A playlist whose lists inside are all hidden still holds their tracks, counted as a
        // folder's: Engine's writer leaves those rows to the hidden lists.
        return [
          {
            id: String(r.id),
            name: r.title,
            kind: 'playlist',
            count: r.n,
            ...(r.counted && { folderRows: true as const }),
          },
          ...children,
        ]
      },
    )
  }
  return build(0)
}

interface EntityRow extends Linked {
  trackId: number
  path: string | null
  title: string | null
  artist: string | null
  length: number | null
  bpm: number | null
  bpmAnalyzed: number | null
  rating: number | null
  key: number | null
  albumArtId: number | null
  dateAdded: number | null
  originUuid: string | null
  originTrackId: number | null
}

function bpmText(row: EntityRow): string | undefined {
  const bpm = row.bpmAnalyzed && row.bpmAnalyzed > 0 ? row.bpmAnalyzed : row.bpm
  return bpm && bpm > 0 ? String(Number(bpm.toFixed(2))) : undefined
}

function metaOf(row: EntityRow, plays: EnginePlays['of']): AppleMusicTrackMeta {
  const meta: AppleMusicTrackMeta = {}
  const bpm = bpmText(row)
  if (bpm) meta.bpm = bpm
  if (row.rating && row.rating > 0) meta.rating = row.rating
  const key = keyName(row.key)
  if (key) meta.key = key
  if (row.dateAdded && row.dateAdded > 0) meta.addedAt = row.dateAdded * 1000
  const played = plays.get(enginePlaysKey(row.originUuid, row.originTrackId))
  if (played) meta.playCount = played.total
  if (played?.byYear) meta.playsByYear = played.byYear
  return meta
}

function keyName(index: number | null): string | null {
  if (index === null || !Number.isInteger(index) || index < 0 || index > 23) return null
  const camelot = ((7 + Math.floor(index / 2)) % 12) + 1
  return index % 2 === 0
    ? MAJOR_NAMES[MAJOR_CAMELOT.indexOf(`${camelot}B`)]
    : MINOR_NAMES[MINOR_CAMELOT.indexOf(`${camelot}A`)]
}

export function artworkFileName(hash: unknown): string | null {
  return Buffer.isBuffer(hash) ? hash.toString('base64url') : null
}

function artworkFile(libraryDir: string, hash: unknown): string | null {
  const name = artworkFileName(hash)
  if (!name) return null
  for (const ext of ['jpg', 'png']) {
    const file = join(libraryDir, 'Artwork', `${name}.${ext}`)
    if (existsSync(file)) return file
  }
  return null
}

function coverFiles(
  db: EngineDb,
  libraryDir: string,
  ids: number[],
  artDir: string,
): Map<number, string> {
  const files = new Map<number, string>()
  const read = db.prepare('SELECT hash, albumArt FROM AlbumArt WHERE id = ?')
  for (const id of new Set(ids)) {
    const row = read.get(id) as { hash: unknown; albumArt: Buffer | null } | undefined
    if (!row) continue
    if (!row.albumArt || row.albumArt.length === 0) {
      const beside = artworkFile(libraryDir, row.hash)
      if (beside) files.set(id, beside)
      continue
    }
    const png = row.albumArt[0] === 0x89
    const file = join(
      artDir,
      `${createHash('sha1').update(row.albumArt).digest('hex')}.${png ? 'png' : 'jpg'}`,
    )
    if (!existsSync(file)) {
      mkdirSync(artDir, { recursive: true })
      writeFileSync(file, row.albumArt)
    }
    files.set(id, file)
  }
  return files
}

const ROW_FIELDS =
  't.id AS trackId, t.path, t.title, t.artist, t.length, t.bpm, t.bpmAnalyzed, t.rating, t.key, t.albumArtId, t.dateAdded, t.originDatabaseUuid AS originUuid, t.originTrackId'

function recentSince(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30).getTime() / 1000
}

function readRecentRows(db: EngineDb, now: Date): EntityRow[] {
  return db
    .prepare(
      `SELECT t.id, 0 AS next, ${ROW_FIELDS} FROM Track t
        WHERE t.dateAdded >= ? ORDER BY t.dateAdded DESC, t.id DESC`,
    )
    .all(recentSince(now)) as EntityRow[]
}

export function readEngineRecentCount(db: EngineDb, now: Date = new Date()): number {
  const row = db
    .prepare('SELECT count(*) AS n FROM Track WHERE dateAdded >= ?')
    .get(recentSince(now)) as { n: number }
  return row.n
}

function readAllRows(db: EngineDb): EntityRow[] {
  return db
    .prepare(
      `SELECT t.id, 0 AS next, ${ROW_FIELDS} FROM Track t
        ORDER BY t.dateAdded DESC, t.id DESC`,
    )
    .all() as EntityRow[]
}

export function readEngineTrackCount(db: EngineDb): number {
  const row = db.prepare('SELECT count(*) AS n FROM Track').get() as { n: number }
  return row.n
}

export function readEngineCollection(db: EngineDb, libraryDir: string): CollectionTrack[] {
  const rows = db
    .prepare(
      `SELECT id, path, title, artist, length, rating, originDatabaseUuid AS originUuid, originTrackId
         FROM Track ORDER BY dateAdded DESC, id DESC`,
    )
    .all() as {
    id: number
    path: string | null
    title: string | null
    artist: string | null
    length: number | null
    rating: number | null
    originUuid: string | null
    originTrackId: number | null
  }[]
  const plays = readEnginePlays(libraryDir, db)
  return rows.map((row) => {
    const played = plays?.of.get(enginePlaysKey(row.originUuid, row.originTrackId))
    return {
      contentId: engineContentId(row.id),
      path: row.path ? resolve(libraryDir, row.path) : null,
      title: row.title ?? '',
      artist: row.artist ?? '',
      ...(row.length ? { durationSec: row.length } : {}),
      rating: engineRatingToStarsTag(row.rating),
      ...(plays && { playCount: played?.total ?? 0 }),
      ...(plays?.dated && { playsByYear: played?.byYear ?? {} }),
    }
  })
}

function readPlaylistRows(db: EngineDb, id: string): EntityRow[] {
  return chainOrder(
    db
      .prepare(
        `SELECT e.id, e.nextEntityId AS next, ${ROW_FIELDS}
           FROM PlaylistEntity e JOIN Track t ON t.id = e.trackId
          WHERE e.listId = ?`,
      )
      .all(Number(id)) as EntityRow[],
  )
}

function readSmartRows(db: EngineDb, listUuid: string): EntityRow[] {
  if (!hasSmartlists(db)) return []
  const list = db.prepare('SELECT rules FROM Smartlist WHERE listUuid = ?').get(listUuid) as
    | { rules: string | null }
    | undefined
  const content = list?.rules ? engineSmartListContent(list.rules) : null
  if (content === null || content === 'stems') return []
  return db
    .prepare(
      `SELECT t.id, 0 AS next, ${ROW_FIELDS} FROM Track t
        WHERE ${content.where} ORDER BY t.dateAdded DESC, t.id DESC`,
    )
    .all(...content.params) as EntityRow[]
}

export function engineSmartTrackIds(db: EngineDb, listUuid: string): number[] {
  return readSmartRows(db, listUuid).map((r) => r.trackId)
}

function gridDriftOf(read: TrackCues | null): { gridDriftMs?: number } {
  const drift = read
    ? cueGridDrift(
        read.cues.map((c) => c.ms),
        read.grid.map((b) => b.ms),
      )
    : null
  return drift === null ? {} : { gridDriftMs: drift }
}

export function readEnginePlaylist(
  db: EngineDb,
  libraryDir: string,
  id: string,
  artDir: string,
  now: Date = new Date(),
): SourcePlaylistEntry[] {
  const smart = engineSmartListUuid(id)
  const linked = id !== RECENTLY_ADDED_ID && id !== ALL_TRACKS_ID && smart === null
  const rows =
    id === RECENTLY_ADDED_ID
      ? readRecentRows(db, now)
      : id === ALL_TRACKS_ID
        ? readAllRows(db)
        : smart !== null
          ? readSmartRows(db, smart)
          : readPlaylistRows(db, id)
  const covers = coverFiles(
    db,
    libraryDir,
    rows.flatMap((r) => (r.path && r.albumArtId ? [r.albumArtId] : [])),
    artDir,
  )
  const plays = readEnginePlays(libraryDir, db)?.of ?? new Map<string, TrackPlays>()
  return rows.map((r) => {
    const link = linked && { linkId: String(r.id) }
    if (!r.path) return { path: null, separator: false, meta: {}, ...link }
    const cover = r.albumArtId ? covers.get(r.albumArtId) : undefined
    const contentId = engineContentId(r.trackId)
    const perf = readEnginePerformance(db, r.trackId)
    const read = perf ? engineCuesOf(contentId, perf, { wave: false }) : null
    const preview: SourcePreview = {
      title: r.title?.trim() ?? '',
      artist: r.artist?.trim() ?? '',
      durationSec: r.length ?? 0,
      ...(cover ? { coverUrl: mediaUrl(cover) } : {}),
      ...(read?.analysed ? {} : { unanalysed: true }),
      ...gridDriftOf(read),
      cues: (read?.cues ?? []).map(({ ms, kind, color }) => ({ ms, kind, color })),
    }
    return {
      path: resolve(libraryDir, r.path),
      separator: false,
      meta: metaOf(r, plays),
      contentId,
      preview,
      ...link,
    }
  })
}

export interface EngineMembership {
  find: (file: string, key: (path: string) => string) => { id: number; path: string }[]
  listsOf: Map<number, string[]>
}

export function engineMembership(db: EngineDb, libraryDir: string): EngineMembership {
  const rows = db.prepare('SELECT id, path FROM Track WHERE path IS NOT NULL').all() as {
    id: number
    path: string
  }[]
  const links = db
    .prepare(
      `SELECT DISTINCT e.trackId AS trackId, e.listId AS id
         FROM PlaylistEntity e JOIN Playlist p ON p.id = e.listId
        WHERE e.membershipReference = 0 AND coalesce(p.isPersisted, 1) = 1
          AND NOT EXISTS (SELECT 1 FROM Playlist c WHERE c.parentListId = p.id)
        ORDER BY e.listId`,
    )
    .all() as { trackId: number; id: number }[]
  const listsOf = new Map<number, string[]>()
  for (const link of links) {
    const held = listsOf.get(link.trackId)
    if (held) held.push(String(link.id))
    else listsOf.set(link.trackId, [String(link.id)])
  }
  return { find: engineRowFinder(libraryDir, rows), listsOf }
}

export function engineMembershipOf(
  membership: EngineMembership,
  paths: string[],
  key: (path: string) => string,
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const found = membership.find(path, key)
    if (found.length !== 1) continue
    out[path] = membership.listsOf.get(found[0].id) ?? []
  }
  return out
}

export function readEngineMembership(
  db: EngineDb,
  libraryDir: string,
  paths: string[],
  key: (path: string) => string,
): Record<string, string[]> {
  return engineMembershipOf(engineMembership(db, libraryDir), paths, key)
}
