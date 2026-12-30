import { randomInt, randomUUID } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import { sortedSlots } from '../shared/playlistOrder'
import { settleSeparators } from '../shared/separatorRefs'
import type { PlaylistTrackRef, RekordboxPlaylistEdit } from '../shared/types'
import {
  type FindOptions,
  isAmbiguous,
  rekordboxStoredPath,
  STREAMING_FILE_TYPE,
  type TrackFinder,
  trackFinder,
} from './rekordboxDb'
import { CLOUD_SYNCED, IS_PLAYLIST, IS_SEPARATOR, SMART } from './rekordboxPlaylists'
import { rekordboxStamp, takeLocalUsn, unusedRowId } from './rekordboxRows'

// The organising edits, each on a collection already opened read-write and inside the
// caller's transaction (rekordboxPlaylistWrite.ts holds the guard, the backups and the
// rollback). Every edit leaves the touched playlist numbered 1..N, as rekordbox keeps them,
// and never touches djmdContent: a playlist only links collection entries.

type Db = InstanceType<typeof Database>

// An edit that cannot apply to the collection as it is now: a row or playlist removed in
// rekordbox since Surco read it, or no separator to copy. Thrown inside the transaction so
// nothing is half written.
export class EditRefused extends Error {
  constructor(readonly reason: 'stale' | 'no-separator') {
    super(reason)
  }
}

export interface EditContext {
  now: Date
  // Seam for the tests and for skipping IDs the XML already holds (Task 4).
  newPlaylistId?: () => string
}

interface Link {
  ID: string
  ContentID: string
  TrackNo: number
  sep: number
  live?: number
}

// Every live link of the playlist, in its order. A link whose content row is gone still
// holds a number, so it is kept here (LEFT JOIN): numbering around it would collide.
const LINK_COLUMNS = `s.ID, s.ContentID, s.TrackNo, coalesce(${IS_SEPARATOR}, 0) AS sep,
              c.ID IS NOT NULL AND coalesce(c.rb_local_deleted, 0) = 0 AS live`
const LINK_ROWS = 'FROM djmdSongPlaylist s LEFT JOIN djmdContent c ON c.ID = s.ContentID'

export function links(db: Db, playlistId: string): Link[] {
  return db
    .prepare(
      `SELECT ${LINK_COLUMNS} ${LINK_ROWS}
        WHERE s.PlaylistID = ? AND coalesce(s.rb_local_deleted, 0) = 0
        ORDER BY s.TrackNo, s.ID`,
    )
    .all(playlistId) as Link[]
}

// The links of many playlists, each as links() gives them, in one pass over the table: a
// folder the queue deletes names every playlist inside it, and one query each scanned the
// table once per playlist.
export function linksOf(db: Db, playlistIds: readonly string[]): Map<string, Link[]> {
  const out = new Map<string, Link[]>(playlistIds.map((id) => [id, []]))
  for (let at = 0; at < playlistIds.length; at += 500) {
    const ids = playlistIds.slice(at, at + 500)
    const rows = db
      .prepare(
        `SELECT ${LINK_COLUMNS}, s.PlaylistID ${LINK_ROWS}
          WHERE s.PlaylistID IN (${ids.map(() => '?').join(',')})
            AND coalesce(s.rb_local_deleted, 0) = 0
          ORDER BY s.PlaylistID, s.TrackNo, s.ID`,
      )
      .all(...ids) as (Link & { PlaylistID: string })[]
    for (const { PlaylistID, ...link } of rows) out.get(String(PlaylistID))?.push(link)
  }
  return out
}

export function nodeAttribute(db: Db, id: string): number | null {
  const row = db
    .prepare(
      `SELECT Attribute FROM djmdPlaylist WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(id) as { Attribute: number } | undefined
  if (!row) return null
  return row.Attribute === CLOUD_SYNCED ? 0 : row.Attribute
}

function requirePlaylist(db: Db, id: string): void {
  if (nodeAttribute(db, id) !== 0) throw new EditRefused('stale')
}

function requireLinks(all: Link[], ids: string[]): void {
  const known = new Set(all.map((l) => l.ID))
  if (ids.some((id) => !known.has(id))) throw new EditRefused('stale')
}

// Numbers the playlist 1..N in the order given. Rows whose number changes share one change
// number, as rekordbox stamps a reorder (measured: Factory's rows carry one usn after a
// move); rows that keep their place are left alone.
function writeOrder(
  db: Db,
  order: Link[],
  stamp: string,
  usnOf = () => takeLocalUsn(db, stamp),
): void {
  if (order.every((l, i) => l.TrackNo === i + 1)) return
  const usn = usnOf()
  const update = db.prepare(
    `UPDATE djmdSongPlaylist SET TrackNo = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?`,
  )
  order.forEach((l, i) => {
    if (l.TrackNo !== i + 1) update.run(i + 1, usn, stamp, l.ID)
  })
}

// rekordbox 7 identifies a playlist row by a UUID (measured on all 9432 links), and gives
// each new row its own change number.
function insertLink(
  db: Db,
  playlistId: string,
  contentId: string,
  trackNo: number,
  stamp: string,
  usn = takeLocalUsn(db, stamp),
  id: string = randomUUID(),
): Link {
  db.prepare(
    `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, rb_data_status,
       rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn, created_at,
       updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, ?, ?, ?)`,
  ).run(id, playlistId, contentId, trackNo, randomUUID(), usn, stamp, stamp)
  return { ID: id, ContentID: contentId, TrackNo: trackNo, sep: 0 }
}

// The id a queued op recorded for a row it makes: found in this playlist, a flush that died
// before the queue file was saved already wrote it; found in another, something else took it.
function rowAlreadyThere(db: Db, playlistId: string, id: string): boolean {
  const row = db.prepare('SELECT PlaylistID FROM djmdSongPlaylist WHERE ID = ?').get(id) as
    | { PlaylistID: string }
    | undefined
  if (!row) return false
  if (String(row.PlaylistID) !== playlistId) throw new EditRefused('stale')
  return true
}

const lastTrackNo = (all: Link[]): number => all.reduce((max, l) => Math.max(max, l.TrackNo), 0)

export interface ResolvedTracks {
  contentIds: string[]
  // The place in the list given of the track each content id came from, so a row the queue
  // promised for that place can be found once it is written.
  refs: number[]
  notInCollection: number
  ambiguous: number
}

export interface Resolution {
  id: string | null
  twins: boolean
}

// The index of the collection's files on a handle, built the first time a path is looked up.
// A batch shares one across its ops: built per op, 8.000 new tracks held Surco still for
// seconds.
export function lazyTrackFinder(db: Db): () => TrackFinder {
  let built: TrackFinder | undefined
  return () => {
    built ??= trackFinder(db)
    return built
  }
}

// The collection entry of each track given, in the order given. A row read from a rekordbox
// playlist names its entry already; everything else is looked up by path with the same rules
// the repoint uses (resolved symlinks, and a refusal rather than a guess between two rows for
// one file). A separator ref is never a track: it is `separator`, or nothing when none is given.
export function resolveEach(
  db: Db,
  tracks: PlaylistTrackRef[],
  options: FindOptions = {},
  separator?: string,
  finder: () => TrackFinder = lazyTrackFinder(db),
): Resolution[] {
  const known = db.prepare(
    `SELECT 1 FROM djmdContent c WHERE c.ID = ? AND coalesce(c.rb_local_deleted, 0) = 0
        AND c.FileType <> ? AND NOT ${IS_SEPARATOR}`,
  )
  return tracks.map((track) => {
    if (track.separator) return { id: separator ?? null, twins: false }
    if (track.contentId && known.get(track.contentId, STREAMING_FILE_TYPE))
      return { id: track.contentId, twins: false }
    let id: string | null = null
    let twins = false
    for (const path of track.paths) {
      const match = finder()(path, options)
      if (match === null) continue
      if (isAmbiguous(match)) {
        twins = true
        continue
      }
      if (!known.get(match.id, STREAMING_FILE_TYPE)) continue
      id = match.id
      break
    }
    return { id, twins }
  })
}

// The collection entries for the tracks to add. A track the collection does not have is
// counted, never created. A track named twice resolves once, unless the gesture asked for
// `repeats`.
export function resolveTracks(
  db: Db,
  tracks: PlaylistTrackRef[],
  options: FindOptions = {},
  separator?: string,
  repeats = false,
  finder?: () => TrackFinder,
): ResolvedTracks {
  return settledTracks(
    resolveEach(db, tracks, options, separator, finder),
    tracks,
    separator,
    repeats,
  )
}

export function settledTracks(
  each: readonly Resolution[],
  tracks: PlaylistTrackRef[],
  separator?: string,
  repeats = false,
): ResolvedTracks {
  const found: { id: string; ref: number }[] = []
  let notInCollection = 0
  let ambiguous = 0
  for (const [ref, { id, twins }] of each.entries()) {
    if (id) found.push({ id, ref })
    else if (twins) ambiguous++
    else if (!tracks[ref].separator) notInCollection++
  }
  const seen = new Set<string>()
  const unique = repeats
    ? found
    : found.filter((f) => f.id === separator || (!seen.has(f.id) && !!seen.add(f.id)))
  const settled = settleSeparators(unique, (f) => f.id === separator)
  return {
    contentIds: settled.map((f) => f.id),
    refs: settled.map((f) => f.ref),
    notInCollection,
    ambiguous,
  }
}

export function playlistContents(db: Db, playlistId: string): Set<string> {
  return new Set(links(db, playlistId).map((l) => l.ContentID))
}

// A track goes into a playlist once, so an automatic write run twice adds nothing. With
// `repeats` (a user gesture) it goes in every time it is listed, as one more ordinary link,
// which is how rekordbox itself stores a repeated track. The separator, if named, goes in
// every time it is listed and is never counted as an added track.
export function addToPlaylist(
  db: Db,
  playlistId: string,
  contentIds: string[],
  ctx: EditContext,
  separator?: string,
  linkIds?: readonly (string | undefined)[],
  repeats = false,
  beforeLinkId?: string,
): { added: number; already: number } {
  requirePlaylist(db, playlistId)
  const stamp = rekordboxStamp(ctx.now)
  const order = links(db, playlistId)
  if (beforeLinkId !== undefined) requireLinks(order, [beforeLinkId])
  const present = new Set(order.map((l) => l.ContentID))
  let next = lastTrackNo(order)
  const at = order.findIndex((l) => l.ID === beforeLinkId)
  const tail = at === -1 ? [] : order.splice(at)
  let added = 0
  let already = 0
  for (const [k, id] of contentIds.entries()) {
    const recorded = linkIds?.[k]
    if (recorded !== undefined && rowAlreadyThere(db, playlistId, recorded)) {
      if (id !== separator) already++
      continue
    }
    if (id === separator) {
      next += 1
      const link = insertLink(db, playlistId, id, next, stamp, undefined, recorded)
      order.push(link)
      continue
    }
    if (!repeats && present.has(id)) {
      already++
      continue
    }
    next += 1
    const link = insertLink(db, playlistId, id, next, stamp, undefined, recorded)
    present.add(id)
    order.push(link)
    added++
  }
  // The new rows were numbered after the last one; the order puts them where they were asked for.
  writeOrder(db, [...order, ...tail], stamp)
  return { added, already }
}

// Each row named goes and no other: the list shows every copy of a repeated track as its
// own row, so the caller names all of them when it means the track. Links are deleted, as
// rekordbox does with cloud sync off (measured: no soft-deleted link among 9432).
export function removeFromPlaylist(
  db: Db,
  playlistId: string,
  linkIds: string[],
  ctx: EditContext,
): number {
  requirePlaylist(db, playlistId)
  const order = links(db, playlistId)
  requireLinks(order, linkIds)
  const doomed = new Set(linkIds)
  const remove = db.prepare('DELETE FROM djmdSongPlaylist WHERE ID = ?')
  for (const id of doomed) remove.run(id)
  writeOrder(
    db,
    order.filter((l) => !doomed.has(l.ID)),
    rekordboxStamp(ctx.now),
  )
  return doomed.size
}

// The moved rows keep their own relative order and land right before the target (or at the
// end); every other row, shown in Surco or not, keeps its place relative to the rest.
function movedOrder(order: Link[], linkIds: string[], beforeLinkId: string | null): Link[] {
  const moving = new Set(linkIds)
  if (beforeLinkId !== null && moving.has(beforeLinkId)) return order
  const moved = order.filter((l) => moving.has(l.ID))
  const rest = order.filter((l) => !moving.has(l.ID))
  const at = beforeLinkId === null ? rest.length : rest.findIndex((l) => l.ID === beforeLinkId)
  rest.splice(at, 0, ...moved)
  return rest
}

export function moveInPlaylist(
  db: Db,
  playlistId: string,
  linkIds: string[],
  beforeLinkId: string | null,
  ctx: EditContext,
): void {
  requirePlaylist(db, playlistId)
  const order = links(db, playlistId)
  requireLinks(order, beforeLinkId === null ? linkIds : [...linkIds, beforeLinkId])
  if (beforeLinkId !== null && linkIds.includes(beforeLinkId)) return
  writeOrder(db, movedOrder(order, linkIds, beforeLinkId), rekordboxStamp(ctx.now))
}

// A drop onto a row's own place leaves the order as it is; the writer checks this before
// asking the user to close rekordbox, which would otherwise be a cost for no write.
export function moveChangesOrder(
  db: Db,
  playlistId: string,
  linkIds: string[],
  beforeLinkId: string | null,
): boolean {
  const order = links(db, playlistId)
  return movedOrder(order, linkIds, beforeLinkId).some((l, i) => l.ID !== order[i].ID)
}

// A row named twice would be placed twice and leave its twin out of the numbering, so it is
// as stale as a row that is gone.
function reorderedOrder(order: Link[], linkIds: string[]): Link[] {
  requireLinks(order, linkIds)
  if (new Set(linkIds).size !== linkIds.length) throw new EditRefused('stale')
  const named = new Set(linkIds)
  const byId = new Map(order.map((l) => [l.ID, l]))
  return [...linkIds.map((id) => byId.get(id) as Link), ...order.filter((l) => !named.has(l.ID))]
}

export function reorderPlaylist(
  db: Db,
  playlistId: string,
  linkIds: string[],
  ctx: EditContext,
): void {
  requirePlaylist(db, playlistId)
  writeOrder(db, reorderedOrder(links(db, playlistId), linkIds), rekordboxStamp(ctx.now))
}

// The same check as moveChangesOrder: an order equal to the stored one must not cost the user
// a closed rekordbox.
export function reorderChangesOrder(db: Db, playlistId: string, linkIds: string[]): boolean {
  const order = links(db, playlistId)
  return reorderedOrder(order, linkIds).some((l, i) => l.ID !== order[i].ID)
}

// The DJ's own separator, found by what it is (a blank file of a second or two) and, among
// several, the one linked most: the measured collection links one 345 times. A blank file no
// playlist links may be an untagged sample or a broken file, so it is never taken for theirs.
const SEPARATOR_USES = `SELECT c.ID, count(s.ID) AS uses FROM djmdContent c
         LEFT JOIN djmdSongPlaylist s ON s.ContentID = c.ID AND coalesce(s.rb_local_deleted, 0) = 0
        WHERE coalesce(c.rb_local_deleted, 0) = 0 AND c.FileType <> ? AND ${IS_SEPARATOR}
        GROUP BY c.ID HAVING uses > 0`

export function separatorContent(db: Db): string | null {
  const row = db
    .prepare(`${SEPARATOR_USES} ORDER BY uses DESC, c.ID LIMIT 1`)
    .get(STREAMING_FILE_TYPE) as { ID: string } | undefined
  return row ? String(row.ID) : null
}

// Every separator separatorContent chooses among, with its links.
export function separatorUses(db: Db): Map<string, number> {
  const rows = db.prepare(SEPARATOR_USES).all(STREAMING_FILE_TYPE) as { ID: string; uses: number }[]
  return new Map(rows.map((r) => [String(r.ID), r.uses]))
}

// Surco's own separator is also found by its file, so a row whose title was filled in later
// (no longer a separator by IS_SEPARATOR) is never added to the collection a second time.
// Surco stored that path itself, so it is asked for as insertContent wrote it, without
// reading the whole collection on the main thread.
export function separatorFor(db: Db, surcoPath: string | null): string | null {
  const own = separatorContent(db)
  if (own !== null || surcoPath === null) return own
  return surcoSeparatorAt(db, surcoPath)
}

export function surcoSeparatorAt(db: Db, surcoPath: string): string | null {
  const row = db
    .prepare(
      `SELECT ID FROM djmdContent
        WHERE FolderPath = ? AND coalesce(rb_local_deleted, 0) = 0 ORDER BY ID LIMIT 1`,
    )
    .get(rekordboxStoredPath(surcoPath.normalize('NFC'))) as { ID: string } | undefined
  return row ? String(row.ID) : null
}

export function insertSeparator(
  db: Db,
  playlistId: string,
  beforeLinkId: string,
  ctx: EditContext,
  separator: string | null = separatorContent(db),
  linkId?: string,
): void {
  requirePlaylist(db, playlistId)
  if (linkId !== undefined && rowAlreadyThere(db, playlistId, linkId)) return
  if (!separator) throw new EditRefused('no-separator')
  const order = links(db, playlistId)
  requireLinks(order, [beforeLinkId])
  const stamp = rekordboxStamp(ctx.now)
  // One gesture, one change number: the new row and the rows it renumbers share it.
  const usn = takeLocalUsn(db, stamp)
  const link = insertLink(db, playlistId, separator, lastTrackNo(order) + 1, stamp, usn, linkId)
  order.splice(
    order.findIndex((l) => l.ID === beforeLinkId),
    0,
    link,
  )
  writeOrder(db, order, stamp, () => usn)
}

// Whether an edit can apply to the collection as it is now, checked on a read-only handle
// before rekordbox is asked to close: an edit that cannot apply must not cost the user a
// closed rekordbox. `surcoSeparator` says Surco brings a separator of its own when the
// collection has none.
export function editProblem(
  db: Db,
  edit: RekordboxPlaylistEdit,
  surcoSeparator = false,
): 'stale' | 'no-separator' | null {
  if (edit.kind === 'create') {
    if (edit.name.trim() === '') return 'stale'
    return edit.parentId === 'root' || nodeAttribute(db, edit.parentId) === 1 ? null : 'stale'
  }
  if (edit.kind === 'rename' || edit.kind === 'delete') {
    if (!renamable(nodeAttribute(db, edit.playlistId))) return 'stale'
    return edit.kind === 'rename' && edit.name.trim() === '' ? 'stale' : null
  }
  if (edit.kind === 'moveNode') {
    return moveRefused(db, edit.playlistId, edit.parentId, edit.beforeId) ? 'stale' : null
  }
  if (edit.kind === 'sortNodes') return sortRefused(db, edit.parentId) ? 'stale' : null
  if (nodeAttribute(db, edit.playlistId) !== 0) return 'stale'
  const known = new Set(links(db, edit.playlistId).map((l) => l.ID))
  const named =
    edit.kind === 'move'
      ? [...edit.linkIds, ...(edit.beforeLinkId === null ? [] : [edit.beforeLinkId])]
      : edit.kind === 'remove' || edit.kind === 'reorder'
        ? edit.linkIds
        : edit.kind === 'insertSeparator'
          ? [edit.beforeLinkId]
          : edit.kind === 'add' && edit.beforeLinkId !== undefined
            ? [edit.beforeLinkId]
            : []
  if (named.some((id) => !known.has(id))) return 'stale'
  if (edit.kind === 'reorder' && new Set(named).size !== named.length) return 'stale'
  if (edit.kind === 'insertSeparator' && !surcoSeparator && separatorContent(db) === null)
    return 'no-separator'
  return null
}

// pyrekordbox's rule for a new playlist ID: random, within 28 bits, never below 100.
export function randomPlaylistId(): string {
  return String(randomInt(100, 2 ** 28))
}

// A new playlist or folder goes last among its live siblings, which is where rekordbox puts
// one created from its own menu.
export function createNode(
  db: Db,
  parentId: string,
  name: string,
  folder: boolean,
  ctx: EditContext,
  recordedId?: string,
): { id: string; attribute: 0 | 1 } {
  if (parentId !== 'root' && nodeAttribute(db, parentId) !== 1) throw new EditRefused('stale')
  const attribute = folder ? 1 : 0
  if (recordedId !== undefined) {
    const held = db
      .prepare(
        'SELECT Name, Attribute, ParentID, rb_local_deleted AS gone FROM djmdPlaylist WHERE ID = ?',
      )
      .get(recordedId) as
      | { Name: string; Attribute: number; ParentID: string | number; gone: number | null }
      | undefined
    // The same node, made by a flush that died before the queue file was saved.
    if (held) {
      const same =
        !held.gone &&
        held.Name === name.trim() &&
        String(held.ParentID) === parentId &&
        Number(held.Attribute) === attribute
      if (!same) throw new EditRefused('stale')
      return { id: recordedId, attribute }
    }
  }
  const stamp = rekordboxStamp(ctx.now)
  const { last } = db
    .prepare(
      `SELECT coalesce(max(Seq), 0) AS last FROM djmdPlaylist
        WHERE ParentID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(parentId) as { last: number }
  const id = recordedId ?? unusedRowId(db, 'djmdPlaylist', ctx.newPlaylistId ?? randomPlaylistId)
  db.prepare(
    `INSERT INTO djmdPlaylist (ID, Seq, Name, ImagePath, Attribute, ParentID, SmartList, UUID,
       rb_data_status, rb_local_data_status, rb_local_deleted, rb_local_synced, usn, rb_local_usn,
       created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, NULL, ?, 0, 0, 0, 0, NULL, ?, ?, ?)`,
  ).run(
    id,
    Number(last) + 1,
    name.trim(),
    attribute,
    parentId,
    randomUUID(),
    takeLocalUsn(db, stamp),
    stamp,
    stamp,
  )
  return { id, attribute }
}

const renamable = (attribute: number | null): boolean =>
  attribute === 0 || attribute === 1 || attribute === SMART

function requireNode(db: Db, id: string): void {
  if (!renamable(nodeAttribute(db, id))) throw new EditRefused('stale')
}

export function renameNode(db: Db, id: string, name: string, ctx: EditContext): void {
  requireNode(db, id)
  if (name.trim() === '') throw new EditRefused('stale')
  const stamp = rekordboxStamp(ctx.now)
  db.prepare('UPDATE djmdPlaylist SET Name = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?').run(
    name.trim(),
    takeLocalUsn(db, stamp),
    stamp,
    id,
  )
}

export function nodeSubtree(db: Db, id: string): string[] {
  const children = db.prepare(
    `SELECT ID FROM djmdPlaylist WHERE ParentID = ? AND coalesce(rb_local_deleted, 0) = 0 ORDER BY Seq`,
  )
  const found = [id]
  for (let i = 0; i < found.length; i++) {
    for (const row of children.all(found[i]) as { ID: string }[]) found.push(String(row.ID))
  }
  return found
}

export function deleteNode(db: Db, id: string, ctx: EditContext): string[] {
  requireNode(db, id)
  const { ParentID, Seq } = db
    .prepare('SELECT ParentID, Seq FROM djmdPlaylist WHERE ID = ?')
    .get(id) as { ParentID: string; Seq: number }
  const doomed = nodeSubtree(db, id)
  const unlink = db.prepare('DELETE FROM djmdSongPlaylist WHERE PlaylistID = ?')
  const drop = db.prepare('DELETE FROM djmdPlaylist WHERE ID = ?')
  for (const node of doomed) {
    unlink.run(node)
    drop.run(node)
  }
  const stamp = rekordboxStamp(ctx.now)
  const after = db
    .prepare(
      `SELECT ID, Seq FROM djmdPlaylist WHERE ParentID = ? AND Seq > ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .all(ParentID, Seq) as { ID: string; Seq: number }[]
  const renumber = db.prepare(
    'UPDATE djmdPlaylist SET Seq = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  )
  for (const sibling of after)
    renumber.run(sibling.Seq - 1, takeLocalUsn(db, stamp), stamp, sibling.ID)
  return doomed
}

function liveChildren(db: Db, parentId: string): { ID: string; Seq: number }[] {
  return db
    .prepare(
      `SELECT ID, Seq FROM djmdPlaylist
        WHERE ParentID = ? AND coalesce(rb_local_deleted, 0) = 0 ORDER BY Seq, ID`,
    )
    .all(parentId) as { ID: string; Seq: number }[]
}

function moveRefused(db: Db, id: string, parentId: string, beforeId: string | null): boolean {
  const attribute = nodeAttribute(db, id)
  if (attribute !== 0 && attribute !== 1) return true
  if (parentId !== 'root' && nodeAttribute(db, parentId) !== 1) return true
  if (nodeSubtree(db, id).includes(parentId)) return true
  if (beforeId === null) return false
  return beforeId === id || !liveChildren(db, parentId).some((c) => String(c.ID) === beforeId)
}

export function moveNode(
  db: Db,
  id: string,
  parentId: string,
  beforeId: string | null,
  ctx: EditContext,
): void {
  if (moveRefused(db, id, parentId, beforeId)) throw new EditRefused('stale')
  const { ParentID } = db.prepare('SELECT ParentID FROM djmdPlaylist WHERE ID = ?').get(id) as {
    ParentID: string
  }
  const stamp = rekordboxStamp(ctx.now)
  const target = liveChildren(db, parentId).filter((c) => String(c.ID) !== id)
  const at = beforeId === null ? target.length : target.findIndex((c) => String(c.ID) === beforeId)
  db.prepare(
    'UPDATE djmdPlaylist SET ParentID = ?, Seq = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  ).run(parentId, at + 1, takeLocalUsn(db, stamp), stamp, id)
  const renumber = db.prepare(
    'UPDATE djmdPlaylist SET Seq = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  )
  const settle = (siblings: { ID: string; Seq: number }[]) =>
    siblings.forEach((sibling, index) => {
      if (sibling.Seq !== index + 1)
        renumber.run(index + 1, takeLocalUsn(db, stamp), stamp, sibling.ID)
    })
  settle([...target.slice(0, at), { ID: id, Seq: at + 1 }, ...target.slice(at)])
  if (ParentID !== parentId) settle(liveChildren(db, ParentID))
}

const sortRefused = (db: Db, parentId: string): boolean =>
  parentId !== 'root' && nodeAttribute(db, parentId) !== 1

// Smart playlists take their new place too: a move already renumbers the ones beside it.
export function sortNodes(db: Db, parentId: string, ids: string[], ctx: EditContext): void {
  if (sortRefused(db, parentId)) throw new EditRefused('stale')
  const stamp = rekordboxStamp(ctx.now)
  const renumber = db.prepare(
    'UPDATE djmdPlaylist SET Seq = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
  )
  sortedSlots(liveChildren(db, parentId), (c) => String(c.ID), ids).forEach((child, index) => {
    if (child.Seq !== index + 1) renumber.run(index + 1, takeLocalUsn(db, stamp), stamp, child.ID)
  })
}

export function trackPlaylists(db: Db, contentId: string): string[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT p.ID FROM djmdSongPlaylist s JOIN djmdPlaylist p ON p.ID = s.PlaylistID
          WHERE s.ContentID = ? AND coalesce(s.rb_local_deleted, 0) = 0
            AND coalesce(p.rb_local_deleted, 0) = 0 AND ${IS_PLAYLIST}`,
      )
      .all(contentId) as { ID: string }[]
  ).map((r) => String(r.ID))
}

export function removeTrackFromPlaylist(
  db: Db,
  playlistId: string,
  contentId: string,
  ctx: EditContext,
): number {
  requirePlaylist(db, playlistId)
  const order = links(db, playlistId)
  const doomed = order.filter((l) => l.ContentID === contentId)
  if (doomed.length === 0) return 0
  const remove = db.prepare('DELETE FROM djmdSongPlaylist WHERE ID = ?')
  for (const l of doomed) remove.run(l.ID)
  writeOrder(
    db,
    order.filter((l) => l.ContentID !== contentId),
    rekordboxStamp(ctx.now),
  )
  return doomed.length
}
