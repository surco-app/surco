import type { Database, SqlValue } from 'sql.js'
import { engineSmartListId, engineSmartListUuid, engineTrackId } from '../shared/engineContent'
import { validEngineListName } from '../shared/playlistNames'
import { moveBefore, reorderedEntries, sortedSlots } from '../shared/playlistOrder'
import { settleSeparators } from '../shared/separatorRefs'
import type {
  PlaylistAddReport,
  PlaylistTrackRef,
  RekordboxEditRefusal,
  RekordboxPlaylistEdit,
} from '../shared/types'
import { lastId } from './engine'
import { appendToList } from './engineLibrary'
import { engineRowFinder } from './engineRepoint'
import {
  chainOrder,
  type EngineSibling,
  mergeSiblings,
  SMARTLIST_TABLE,
  smartPointers,
} from './engineSiblings'
import { foldersAbove, recountFolder, trackRows } from './engineTrackPlaylists'

export type EngineEditDone =
  | {
      applied: true
      createdId?: string
      report?: PlaylistAddReport
      breaksLeftOut?: true
      unchanged?: true
    }
  | { applied: false; reason: RekordboxEditRefusal; report?: PlaylistAddReport }

interface List {
  id: number
  parent: number
}

function rows(db: Database, sql: string, params: SqlValue[] = []): SqlValue[][] {
  return db.exec(sql, params)[0]?.values ?? []
}

function listOf(db: Database, id: string): List | null {
  const n = Number(id)
  if (!Number.isInteger(n) || n <= 0) return null
  const found = rows(db, 'SELECT id, parentListId FROM Playlist WHERE id = ?', [n])[0]
  return found ? { id: Number(found[0]), parent: Number(found[1]) } : null
}

// Engine files the tracks of every list inside a list in it too, hidden lists included, with
// membershipReference counting them. A list whose lists inside are all hidden shows as a
// playlist, and its rows are its own unless one is counted for a list inside it.
function holdsFolderRows(db: Database, id: number): boolean {
  return (
    rows(db, 'SELECT 1 FROM PlaylistEntity WHERE listId = ? AND membershipReference > 0 LIMIT 1', [
      id,
    ]).length > 0 || hasVisibleChild(db, id)
  )
}

function hasVisibleChild(db: Database, id: number): boolean {
  return (
    rows(
      db,
      'SELECT 1 FROM Playlist WHERE parentListId = ? AND coalesce(isPersisted, 1) = 1 LIMIT 1',
      [id],
    ).length > 0
  )
}

// Engine files smart lists by the titles of the playlists above them joined with ';', so a
// title holding one would make every path under it read as another folder.
function badListName(db: Database, parent: number, name: string, self = 0): boolean {
  return (
    !validEngineListName(name) ||
    rows(db, 'SELECT 1 FROM Playlist WHERE parentListId = ? AND title = ? AND id != ?', [
      parent,
      name,
      self,
    ]).length > 0
  )
}

// A folder holding a track as a row of its own cannot also count it for a list inside it
// (UNIQUE(listId, databaseUuid, trackId)): appendToList would keep the own row and the count
// would be lost. How Engine settles that is unmeasured, so such an edit writes nothing.
function ownRowIn(db: Database, folders: number[], tracks: number[]): boolean {
  if (folders.length === 0 || tracks.length === 0) return false
  return (
    rows(
      db,
      `SELECT 1 FROM PlaylistEntity WHERE membershipReference = 0
        AND listId IN (${folders.map(() => '?').join(',')})
        AND trackId IN (${tracks.map(() => '?').join(',')}) LIMIT 1`,
      [...folders, ...tracks],
    ).length > 0
  )
}

function holdsTracks(db: Database, id: number): boolean {
  return rows(db, 'SELECT 1 FROM PlaylistEntity WHERE listId = ? LIMIT 1', [id]).length > 0
}

function uuidOf(db: Database): string {
  return String(rows(db, 'SELECT uuid FROM Information')[0][0])
}

export function editTime(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`
}

function resolveTracks(
  db: Database,
  libraryDir: string,
  tracks: PlaylistTrackRef[],
  key: (path: string) => string,
): { ids: (number | null)[]; notInCollection: number; ambiguous: number } {
  const all = trackRows(db)
  const known = new Set(all.map((r) => r.id))
  const find = engineRowFinder(libraryDir, all)
  const ids: (number | null)[] = []
  let notInCollection = 0
  let ambiguous = 0
  for (const track of tracks) {
    if (track.separator) {
      ids.push(null)
      continue
    }
    const byId = track.contentId ? engineTrackId(track.contentId) : null
    if (byId !== null && known.has(byId)) {
      ids.push(byId)
      continue
    }
    let id: number | null = null
    let twins = false
    for (const path of track.paths) {
      const found = find(path, key)
      if (found.length > 1) twins = true
      if (found.length === 1) {
        id = found[0].id
        break
      }
    }
    if (id !== null) ids.push(id)
    else if (twins) ambiguous++
    else notInCollection++
  }
  return { ids, notInCollection, ambiguous }
}

function fill(
  db: Database,
  listId: number,
  libraryDir: string,
  tracks: PlaylistTrackRef[],
  key: (path: string) => string,
): { report: PlaylistAddReport; breaksLeftOut: boolean } | 'read-only' {
  const resolved = resolveTracks(db, libraryDir, tracks, key)
  const present = new Set(
    rows(db, 'SELECT trackId FROM PlaylistEntity WHERE listId = ?', [listId]).map((r) =>
      Number(r[0]),
    ),
  )
  const seen = new Set<number>()
  const order: (number | null)[] = []
  for (const id of resolved.ids) {
    if (id !== null && seen.has(id)) continue
    if (id !== null) seen.add(id)
    order.push(id)
  }
  const kept = order.filter((id) => id === null || !present.has(id))
  const adds = kept.filter((id) => id !== null)
  const folders = foldersAbove(db, [listId])
  if (ownRowIn(db, folders, adds)) return 'read-only'
  const uuid = uuidOf(db)
  for (const id of adds) appendToList(db, listId, id, uuid)
  for (const folder of folders) for (const id of adds) recountFolder(db, folder, id, uuid)
  return {
    report: {
      added: adds.length,
      already: seen.size - adds.length,
      notInCollection: resolved.notInCollection,
      ambiguous: resolved.ambiguous,
    },
    breaksLeftOut: settleSeparators(kept, (id) => id === null).includes(null),
  }
}

function create(
  db: Database,
  edit: Extract<RekordboxPlaylistEdit, { kind: 'create' }>,
  libraryDir: string,
  key: (path: string) => string,
  now: Date,
): EngineEditDone {
  // Engine has no folder of its own: a list holding other lists is one, so a folder is made as
  // an empty list. A list inside one that holds tracks would turn them into a folder's; an
  // empty one is a folder still waiting for what goes in it.
  let parent = 0
  if (edit.parentId !== 'root') {
    const list = listOf(db, edit.parentId)
    if (!list) return { applied: false, reason: 'stale' }
    if (!hasVisibleChild(db, list.id) && holdsTracks(db, list.id))
      return { applied: false, reason: 'read-only' }
    parent = list.id
  }
  const name = edit.name.trim()
  if (badListName(db, parent, name)) return { applied: false, reason: 'bad-name' }
  db.run('UPDATE Playlist SET nextListId = -1 WHERE parentListId = ? AND nextListId = 0', [parent])
  db.run(
    `INSERT INTO Playlist (title, parentListId, isPersisted, nextListId, lastEditTime,
       isExplicitlyExported) VALUES (?, ?, 1, 0, ?, 1)`,
    [name, parent, editTime(now)],
  )
  const id = lastId(db)
  db.run('UPDATE Playlist SET nextListId = ? WHERE parentListId = ? AND nextListId = -1', [
    id,
    parent,
  ])
  if (!edit.tracks) return { applied: true, createdId: String(id) }
  const filled = fill(db, id, libraryDir, edit.tracks, key)
  if (filled === 'read-only') return { applied: false, reason: 'read-only' }
  const { report, breaksLeftOut } = filled
  return { applied: true, createdId: String(id), report, ...(breaksLeftOut && { breaksLeftOut }) }
}

function add(
  db: Database,
  edit: Extract<RekordboxPlaylistEdit, { kind: 'add' }>,
  libraryDir: string,
  key: (path: string) => string,
  now: Date,
): EngineEditDone {
  const list = listOf(db, edit.playlistId)
  if (!list) return { applied: false, reason: 'stale' }
  if (holdsFolderRows(db, list.id)) return { applied: false, reason: 'read-only' }
  const { beforeLinkId } = edit
  if (beforeLinkId !== undefined) {
    if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
    if (!orderOf(db, list.id).includes(beforeLinkId)) return { applied: false, reason: 'stale' }
  }
  const there = new Set(orderOf(db, list.id))
  const filled = fill(db, list.id, libraryDir, edit.tracks, key)
  if (filled === 'read-only') return { applied: false, reason: 'read-only' }
  const { report, breaksLeftOut } = filled
  if (report.added === 0) return { applied: false, reason: 'nothing-to-add', report }
  if (beforeLinkId !== undefined) {
    const order = orderOf(db, list.id)
    const added = new Set(order.filter((id) => !there.has(id)))
    relinkRows(db, moveBefore(order, (id) => id, added, beforeLinkId) ?? order)
    stamp(db, list.id, now)
  }
  return { applied: true, report, ...(breaksLeftOut && { breaksLeftOut }) }
}

function subtree(db: Database, id: number): number[] {
  const children = rows(db, 'SELECT id FROM Playlist WHERE parentListId = ?', [id]).map((r) =>
    Number(r[0]),
  )
  return [...children.flatMap((c) => subtree(db, c)), id]
}

// Only the writes measured on Engine's 3.x schema (Engine 5.3) are made to smart lists.
export function schemaMeasured(db: Database): boolean {
  return Number(rows(db, 'SELECT schemaVersionMajor FROM Information')[0]?.[0] ?? 0) >= 3
}

function hasSmartlists(db: Database): boolean {
  return rows(db, SMARTLIST_TABLE).length > 0
}

export function pathOfList(db: Database, id: number): string {
  let path = ''
  const seen = new Set<number>()
  for (let at = id; at !== 0 && !seen.has(at); ) {
    seen.add(at)
    const row = rows(db, 'SELECT title, parentListId FROM Playlist WHERE id = ?', [at])[0]
    if (!row) break
    path = `${String(row[0])};${path}`
    at = Number(row[1])
  }
  return path
}

function siblingsOf(db: Database, parent: number): EngineSibling[] {
  const lists = chainOrder(
    rows(db, 'SELECT id, nextListId FROM Playlist WHERE parentListId = ?', [parent]).map((r) => ({
      id: Number(r[0]),
      next: Number(r[1]),
    })),
  ).map((l) => ({ id: l.id, path: pathOfList(db, l.id) }))
  const smart = hasSmartlists(db)
    ? rows(
        db,
        `SELECT listUuid, coalesce(nextPlaylistPath, ''), coalesce(nextListUuid, '') FROM Smartlist
          WHERE coalesce(parentPlaylistPath, '') = ?`,
        [pathOfList(db, parent)],
      ).map((r) => ({ id: String(r[0]), nextPath: String(r[1]), nextUuid: String(r[2]) }))
    : []
  return mergeSiblings(lists, smart)
}

// Engine keeps each smart list's place by what follows it, so after a change under a parent
// every smart list there is pointed again at what now follows it. The ones that change are
// cleared first: UNIQUE(parentPlaylistPath, nextPlaylistPath, nextListUuid) would otherwise
// refuse a pointer another of them still holds until its own turn comes.
export function rewriteSmartPointers(
  db: Database,
  parent: number,
  order: EngineSibling[] = siblingsOf(db, parent),
): void {
  if (!hasSmartlists(db)) return
  const path = pathOfList(db, parent)
  const held = new Map(
    rows(
      db,
      `SELECT listUuid, coalesce(nextPlaylistPath, ''), coalesce(nextListUuid, '') FROM Smartlist
        WHERE coalesce(parentPlaylistPath, '') = ?`,
      [path],
    ).map((r) => [String(r[0]), `${String(r[1])}\n${String(r[2])}`]),
  )
  const changed = [...smartPointers(order, (id) => pathOfList(db, id))].filter(
    ([uuid, p]) => held.get(uuid) !== `${p.nextPlaylistPath}\n${p.nextListUuid}`,
  )
  for (const [uuid] of changed)
    db.run('UPDATE Smartlist SET nextPlaylistPath = NULL, nextListUuid = NULL WHERE listUuid = ?', [
      uuid,
    ])
  for (const [uuid, p] of changed)
    db.run('UPDATE Smartlist SET nextPlaylistPath = ?, nextListUuid = ? WHERE listUuid = ?', [
      p.nextPlaylistPath,
      p.nextListUuid,
      uuid,
    ])
}

function parentAt(db: Database, path: string): number | undefined {
  let at = 0
  for (const title of path.split(';').slice(0, -1)) {
    const found = rows(db, 'SELECT id FROM Playlist WHERE title = ? AND parentListId = ?', [
      title,
      at,
    ])[0]
    if (!found) return undefined
    at = Number(found[0])
  }
  return at
}

// Engine deletes a smart list's row and hands its place to the one before it. One filed under
// a folder that is gone has no siblings left to hand it to.
function removeSmart(db: Database, uuid: string): EngineEditDone {
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  if (!hasSmartlists(db)) return { applied: false, reason: 'stale' }
  const found = rows(
    db,
    "SELECT coalesce(parentPlaylistPath, '') FROM Smartlist WHERE listUuid = ?",
    [uuid],
  )[0]
  if (!found) return { applied: false, reason: 'stale' }
  const parent = parentAt(db, String(found[0]))
  const order =
    parent === undefined
      ? []
      : siblingsOf(db, parent).filter((s) => !('smart' in s && s.smart === uuid))
  db.run('DELETE FROM Smartlist WHERE listUuid = ?', [uuid])
  if (parent !== undefined) rewriteSmartPointers(db, parent, order)
  return { applied: true }
}

function remove(db: Database, edit: Extract<RekordboxPlaylistEdit, { kind: 'delete' }>) {
  const smart = engineSmartListUuid(edit.playlistId)
  if (smart !== null) return removeSmart(db, smart)
  const list = listOf(db, edit.playlistId)
  if (!list) return { applied: false as const, reason: 'stale' as const }
  const measured = schemaMeasured(db) && hasSmartlists(db)
  // A smart list that stood in front of the deleted playlist keeps its place in the merged
  // order, so the order is read while the playlist is still there to be found by its path.
  const order = measured
    ? siblingsOf(db, list.parent).filter((s) => !('list' in s && s.list === list.id))
    : []
  const path = pathOfList(db, list.id)
  const doomed = subtree(db, list.id)
  const tracks = [
    ...new Set(
      rows(
        db,
        `SELECT trackId FROM PlaylistEntity WHERE listId IN (${doomed.map(() => '?').join(',')})`,
        doomed,
      ).map((r) => Number(r[0])),
    ),
  ]
  for (const id of doomed) {
    const at = rows(db, 'SELECT parentListId, nextListId FROM Playlist WHERE id = ?', [id])[0]
    db.run('DELETE FROM PlaylistEntity WHERE listId = ?', [id])
    db.run('DELETE FROM Playlist WHERE id = ?', [id])
    db.run('UPDATE Playlist SET nextListId = ? WHERE parentListId = ? AND nextListId = ?', [
      at[1],
      at[0],
      id,
    ])
  }
  // Engine takes the smart lists filed under the playlist and under every list inside it.
  if (measured) {
    db.run('DELETE FROM Smartlist WHERE substr(parentPlaylistPath, 1, length(?)) = ?', [path, path])
    rewriteSmartPointers(db, list.parent, order)
  }
  const uuid = uuidOf(db)
  for (let folder = list.parent; folder !== 0; folder = listOf(db, String(folder))?.parent ?? 0)
    for (const id of tracks) recountFolder(db, folder, id, uuid)
  return { applied: true as const }
}

function orderOf(db: Database, listId: number): string[] {
  return chainOrder(
    rows(db, 'SELECT id, nextEntityId FROM PlaylistEntity WHERE listId = ?', [listId]).map((r) => ({
      id: Number(r[0]),
      next: Number(r[1]),
    })),
  ).map((r) => String(r.id))
}

type RowEdit = Extract<RekordboxPlaylistEdit, { kind: 'remove' | 'move' | 'reorder' }>

// A folder's rows are the tracks of the lists inside it, counted by membershipReference, not
// an order the DJ made: they are left to the lists that hold them, even in a folder that also
// holds tracks of its own.
function rowsOf(db: Database, edit: RowEdit): { list: List; order: string[] } | EngineEditDone {
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  const list = listOf(db, edit.playlistId)
  if (!list) return { applied: false, reason: 'stale' }
  if (holdsFolderRows(db, list.id)) return { applied: false, reason: 'read-only' }
  const order = orderOf(db, list.id)
  const named =
    edit.kind === 'move' && edit.beforeLinkId !== null
      ? [...edit.linkIds, edit.beforeLinkId]
      : edit.linkIds
  if (named.some((id) => !order.includes(id)) || new Set(edit.linkIds).size !== edit.linkIds.length)
    return { applied: false, reason: 'stale' }
  return { list, order }
}

function stamp(db: Database, listId: number, now: Date): void {
  db.run('UPDATE Playlist SET lastEditTime = ? WHERE id = ?', [editTime(now), listId])
}

// Engine's BEFORE DELETE trigger hands a row's nextEntityId to the one before it, so each row
// goes with a plain DELETE. Engine stamps the playlist and recounts the folders above it, but
// leaves their lastEditTime as it was.
function removeRows(db: Database, list: List, linkIds: string[], now: Date): void {
  const tracks = linkIds.map((id) =>
    Number(rows(db, 'SELECT trackId FROM PlaylistEntity WHERE id = ?', [Number(id)])[0][0]),
  )
  for (const id of linkIds) db.run('DELETE FROM PlaylistEntity WHERE id = ?', [Number(id)])
  const uuid = uuidOf(db)
  for (const folder of foldersAbove(db, [list.id]))
    for (const id of tracks) recountFolder(db, folder, id, uuid)
  stamp(db, list.id, now)
}

function relinkRows(db: Database, order: string[]): void {
  for (const [i, id] of order.entries())
    db.run('UPDATE PlaylistEntity SET nextEntityId = ? WHERE id = ?', [
      Number(order[i + 1] ?? 0),
      Number(id),
    ])
}

// Engine reorders a playlist by its nextEntityId chain alone, and stamps the playlist. The
// order is worked out as rekordbox's writer does, so the list draws what lands in Engine.
function editRows(db: Database, edit: RowEdit, now: Date): EngineEditDone {
  const found = rowsOf(db, edit)
  if ('applied' in found) return found
  const { list, order } = found
  if (edit.kind === 'remove') {
    if (edit.linkIds.length === 0) return { applied: true, unchanged: true }
    removeRows(db, list, edit.linkIds, now)
    return { applied: true }
  }
  const next =
    edit.kind === 'move'
      ? (moveBefore(order, (id) => id, new Set(edit.linkIds), edit.beforeLinkId) ?? order)
      : reorderedEntries(
          order.map((linkId) => ({ linkId })),
          edit.linkIds,
        ).map((e) => e.linkId)
  if (next.every((id, i) => id === order[i])) return { applied: true, unchanged: true }
  relinkRows(db, next)
  stamp(db, list.id, now)
  return { applied: true }
}

function renameSmart(db: Database, uuid: string, name: string): EngineEditDone {
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  if (!hasSmartlists(db)) return { applied: false, reason: 'stale' }
  const found = rows(
    db,
    "SELECT title, coalesce(parentPlaylistPath, '') FROM Smartlist WHERE listUuid = ?",
    [uuid],
  )[0]
  if (!found) return { applied: false, reason: 'stale' }
  if (name === String(found[0])) return { applied: true, unchanged: true }
  if (
    name === '' ||
    rows(
      db,
      "SELECT 1 FROM Smartlist WHERE coalesce(parentPlaylistPath, '') = ? AND title = ? AND listUuid != ?",
      [String(found[1]), name, uuid],
    ).length > 0
  )
    return { applied: false, reason: 'bad-name' }
  db.run('UPDATE Smartlist SET title = ? WHERE listUuid = ?', [name, uuid])
  return { applied: true }
}

// Engine files smart lists by the titles of the playlists above them, so renaming a playlist
// rewrites that prefix in every smart list under it, hidden lists included, and in every one
// that points at it or a list inside it as the playlist that follows.
function rename(
  db: Database,
  edit: Extract<RekordboxPlaylistEdit, { kind: 'rename' }>,
  now: Date,
): EngineEditDone {
  const name = edit.name.trim()
  const smart = engineSmartListUuid(edit.playlistId)
  if (smart !== null) return renameSmart(db, smart, name)
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  const list = listOf(db, edit.playlistId)
  if (!list) return { applied: false, reason: 'stale' }
  const old = pathOfList(db, list.id)
  const next = `${pathOfList(db, list.parent)}${name};`
  if (next === old) return { applied: true, unchanged: true }
  if (badListName(db, list.parent, name, list.id)) return { applied: false, reason: 'bad-name' }
  db.run('UPDATE Playlist SET title = ? WHERE id = ?', [name, list.id])
  stamp(db, list.id, now)
  repath(db, old, next)
  return { applied: true }
}

function repath(db: Database, old: string, next: string): void {
  if (!hasSmartlists(db)) return
  for (const column of ['parentPlaylistPath', 'nextPlaylistPath'])
    db.run(
      `UPDATE Smartlist SET ${column} = ? || substr(${column}, length(?) + 1)
        WHERE substr(${column}, 1, length(?)) = ?`,
      [next, old, old, old],
    )
}

type MoveEdit = Extract<RekordboxPlaylistEdit, { kind: 'moveNode' }>

const same = (a: EngineSibling, b: EngineSibling): boolean =>
  'list' in a ? 'list' in b && a.list === b.list : 'smart' in b && a.smart === b.smart

function siblingOf(id: string): EngineSibling {
  const smart = engineSmartListUuid(id)
  return smart === null ? { list: Number(id) } : { smart }
}

// The tree draws only visible siblings, so a drop lands just before the one it was dropped
// on in the merged order, hidden playlists included, or last when it names none.
function placed(
  order: EngineSibling[],
  node: EngineSibling,
  beforeId: string | null,
): EngineSibling[] | null {
  const rest = order.filter((s) => !same(s, node))
  if (beforeId === null) return [...rest, node]
  const before = siblingOf(beforeId)
  const at = rest.findIndex((s) => same(s, before))
  return at < 0 ? null : [...rest.slice(0, at), node, ...rest.slice(at)]
}

// The tree draws the smart lists filed under a playlist that holds tracks right after it, as
// its siblings, so a drop on one of them comes with the playlist's parent and lands right
// after the playlist: before whatever follows it there, or last when nothing does. One inside
// a folder is drawn inside it, so naming it with the folder's parent stays stale.
function droppedBefore(
  db: Database,
  order: EngineSibling[],
  node: EngineSibling,
  beforeId: string | null,
): string | null {
  const smart = beforeId === null ? null : engineSmartListUuid(beforeId)
  if (smart === null || !hasSmartlists(db) || order.some((s) => same(s, { smart }))) return beforeId
  const found = rows(
    db,
    "SELECT coalesce(parentPlaylistPath, '') FROM Smartlist WHERE listUuid = ?",
    [smart],
  )[0]
  const holder = found ? parentAt(db, String(found[0])) : undefined
  const at = order.findIndex((s) => 'list' in s && s.list === holder)
  if (at < 0 || holder === undefined || !intoTracks(db, holder)) return beforeId
  const next = order.slice(at + 1).find((s) => !same(s, node))
  if (next === undefined) return null
  return 'list' in next ? String(next.list) : engineSmartListId(next.smart)
}

function destination(db: Database, parentId: string): List | 'root' | EngineEditDone {
  if (parentId === 'root') return 'root'
  const list = listOf(db, parentId)
  if (!list) return { applied: false, reason: 'stale' }
  return list
}

// As for create, a list dropped inside a playlist holding tracks would turn them into a
// folder's.
function intoTracks(db: Database, parent: number): boolean {
  return parent !== 0 && !hasVisibleChild(db, parent) && holdsTracks(db, parent)
}

function foldersFrom(db: Database, folder: number): number[] {
  return folder === 0 ? [] : [folder, ...foldersAbove(db, [folder])]
}

// Engine moves a playlist by its place in the nextListId chain, stamping it and the folder it
// lands in. The folder it leaves loses the rows only it held there, and the one it lands in
// gains the ones it lacked at the end of its own chain, so every folder above either side is
// recounted, deepest first so a folder counts after the ones inside it.
function moveList(db: Database, edit: MoveEdit, now: Date): EngineEditDone {
  const list = listOf(db, edit.playlistId)
  if (!list) return { applied: false, reason: 'stale' }
  const into = destination(db, edit.parentId)
  if (typeof into === 'object' && 'applied' in into) return into
  const parent = into === 'root' ? 0 : into.id
  const moved = subtree(db, list.id)
  if (moved.includes(parent)) return { applied: false, reason: 'stale' }
  if (intoTracks(db, parent)) return { applied: false, reason: 'read-only' }
  const node: EngineSibling = { list: list.id }
  const from = siblingsOf(db, list.parent)
  const target = parent === list.parent ? from : siblingsOf(db, parent)
  const order = placed(target, node, droppedBefore(db, target, node, edit.beforeId))
  if (!order) return { applied: false, reason: 'stale' }
  if (parent === list.parent && order.every((s, i) => same(s, from[i])))
    return { applied: true, unchanged: true }
  const title = String(rows(db, 'SELECT title FROM Playlist WHERE id = ?', [list.id])[0][0])
  if (
    parent !== list.parent &&
    rows(db, 'SELECT 1 FROM Playlist WHERE parentListId = ? AND title = ? AND id != ?', [
      parent,
      title,
      list.id,
    ]).length > 0
  )
    return { applied: false, reason: 'bad-name' }
  const oldPath = pathOfList(db, list.id)
  const left = foldersFrom(db, list.parent)
  const gaining = foldersFrom(db, parent)
  const tracks = [
    ...new Set(
      rows(
        db,
        `SELECT trackId FROM PlaylistEntity WHERE listId IN (${moved.map(() => '?').join(',')})`,
        moved,
      ).map((r) => Number(r[0])),
    ),
  ]
  if (parent !== list.parent && ownRowIn(db, [...left, ...gaining], tracks))
    return { applied: false, reason: 'read-only' }
  const after = order.slice(order.findIndex((s) => same(s, node)) + 1).find((s) => 'list' in s)
  const ahead = after && 'list' in after ? after.list : 0
  const was = Number(rows(db, 'SELECT nextListId FROM Playlist WHERE id = ?', [list.id])[0][0])
  // UNIQUE(parentListId, nextListId): the moved list lets go of its next first, so the one
  // before it can take it, and the one that pointed at its new next can point at it.
  db.run('UPDATE Playlist SET nextListId = NULL WHERE id = ?', [list.id])
  db.run('UPDATE Playlist SET nextListId = ? WHERE parentListId = ? AND nextListId = ?', [
    was,
    list.parent,
    list.id,
  ])
  db.run('UPDATE Playlist SET nextListId = ? WHERE parentListId = ? AND nextListId = ?', [
    list.id,
    parent,
    ahead,
  ])
  db.run('UPDATE Playlist SET parentListId = ?, nextListId = ? WHERE id = ?', [
    parent,
    ahead,
    list.id,
  ])
  stamp(db, list.id, now)
  if (parent !== list.parent) {
    if (parent !== 0) stamp(db, parent, now)
    repath(db, oldPath, pathOfList(db, list.id))
    rewriteSmartPointers(
      db,
      list.parent,
      from.filter((s) => !same(s, node)),
    )
    const depth = (folder: number): number => foldersAbove(db, [folder]).length
    const uuid = uuidOf(db)
    for (const folder of [...new Set([...left, ...gaining])].sort((a, b) => depth(b) - depth(a)))
      for (const id of tracks) recountFolder(db, folder, id, uuid)
  }
  rewriteSmartPointers(db, parent, order)
  return { applied: true }
}

// Engine moves a smart list by its parentPlaylistPath and its pointers alone: no edit time.
// The moved one lets go of its pointers first, so UNIQUE(parentPlaylistPath,
// nextPlaylistPath, nextListUuid) never sees two of them pointing at the same place.
function moveSmart(db: Database, uuid: string, edit: MoveEdit): EngineEditDone {
  if (!hasSmartlists(db)) return { applied: false, reason: 'stale' }
  const found = rows(
    db,
    "SELECT title, coalesce(parentPlaylistPath, '') FROM Smartlist WHERE listUuid = ?",
    [uuid],
  )[0]
  if (!found) return { applied: false, reason: 'stale' }
  if (edit.beforeId === edit.playlistId) return { applied: true, unchanged: true }
  const into = destination(db, edit.parentId)
  if (typeof into === 'object' && 'applied' in into) return into
  const parent = into === 'root' ? 0 : into.id
  if (intoTracks(db, parent)) return { applied: false, reason: 'read-only' }
  const node: EngineSibling = { smart: uuid }
  const was = parentAt(db, String(found[1]))
  const from = was === undefined ? [] : siblingsOf(db, was)
  const target = was === parent ? from : siblingsOf(db, parent)
  const order = placed(target, node, droppedBefore(db, target, node, edit.beforeId))
  if (!order) return { applied: false, reason: 'stale' }
  if (was === parent && order.every((s, i) => same(s, from[i])))
    return { applied: true, unchanged: true }
  const path = pathOfList(db, parent)
  if (
    was !== parent &&
    rows(
      db,
      "SELECT 1 FROM Smartlist WHERE coalesce(parentPlaylistPath, '') = ? AND title = ? AND listUuid != ?",
      [path, String(found[0]), uuid],
    ).length > 0
  )
    return { applied: false, reason: 'bad-name' }
  db.run(
    'UPDATE Smartlist SET parentPlaylistPath = ?, nextPlaylistPath = NULL, nextListUuid = NULL WHERE listUuid = ?',
    [path, uuid],
  )
  if (was !== undefined && was !== parent)
    rewriteSmartPointers(
      db,
      was,
      from.filter((s) => !same(s, node)),
    )
  rewriteSmartPointers(db, parent, order)
  db.run(
    "UPDATE Smartlist SET nextPlaylistPath = coalesce(nextPlaylistPath, ''), nextListUuid = coalesce(nextListUuid, '') WHERE listUuid = ?",
    [uuid],
  )
  return { applied: true }
}

function moveNode(db: Database, edit: MoveEdit, now: Date): EngineEditDone {
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  const smart = engineSmartListUuid(edit.playlistId)
  return smart === null ? moveList(db, edit, now) : moveSmart(db, smart, edit)
}

// Engine has no order of its own to write, only what follows each list, so a sort is the moves
// a DJ would make by hand, last child first; one already in its place writes nothing.
function sortNodes(
  db: Database,
  edit: Extract<RekordboxPlaylistEdit, { kind: 'sortNodes' }>,
  now: Date,
): EngineEditDone {
  if (!schemaMeasured(db)) return { applied: false, reason: 'read-only' }
  const into = destination(db, edit.parentId)
  if (typeof into === 'object' && 'applied' in into) return into
  const idOf = (s: EngineSibling): string =>
    'list' in s ? String(s.list) : engineSmartListId(s.smart)
  const order = sortedSlots(siblingsOf(db, into === 'root' ? 0 : into.id), idOf, edit.ids).map(idOf)
  let unchanged = true
  for (let i = order.length - 1; i >= 0; i--) {
    const moved = moveNode(
      db,
      {
        kind: 'moveNode',
        playlistId: order[i],
        parentId: edit.parentId,
        beforeId: order[i + 1] ?? null,
      },
      now,
    )
    if (!moved.applied) return moved
    if (!moved.unchanged) unchanged = false
  }
  return { applied: true, ...(unchanged && { unchanged: true }) }
}

// Engine fills a smart list from its rules, so nothing Surco writes may land in one. Deleting,
// renaming or moving one writes nothing into it.
export function touchesSmartList(edit: RekordboxPlaylistEdit): boolean {
  if (edit.kind === 'delete' || edit.kind === 'rename') return false
  const ids = [
    'playlistId' in edit && edit.kind !== 'moveNode' ? edit.playlistId : null,
    'parentId' in edit ? edit.parentId : null,
  ]
  return ids.some((id) => id !== null && engineSmartListUuid(id) !== null)
}

export function applyEngineEdit(
  db: Database,
  edit: RekordboxPlaylistEdit,
  libraryDir: string,
  key: (path: string) => string,
  now: Date = new Date(),
): EngineEditDone {
  if (touchesSmartList(edit)) return { applied: false, reason: 'read-only' }
  if (edit.kind === 'create') return create(db, edit, libraryDir, key, now)
  if (edit.kind === 'add') return add(db, edit, libraryDir, key, now)
  if (edit.kind === 'delete') return remove(db, edit)
  if (edit.kind === 'remove' || edit.kind === 'move' || edit.kind === 'reorder')
    return editRows(db, edit, now)
  if (edit.kind === 'rename') return rename(db, edit, now)
  if (edit.kind === 'moveNode') return moveNode(db, edit, now)
  if (edit.kind === 'sortNodes') return sortNodes(db, edit, now)
  return { applied: false, reason: 'read-only' }
}
