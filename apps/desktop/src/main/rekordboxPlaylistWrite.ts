import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import log from 'electron-log/main'
import { MY_FLOW } from '../shared/cueFlows'
import {
  type CueChangeSet,
  diffCues,
  flowOutcome,
  isEmptyChange,
  MAX_HOT_CUES,
  validWantedSet,
  type WantedCue,
} from '../shared/cueRules'
import { GRID_BPM_MAX, GRID_BPM_MIN, gridBeats, gridTempos } from '../shared/gridEdit'
import { phrasedComment } from '../shared/phraseCount'
import {
  idsNamedBy,
  namesQueued,
  queuedLinkId,
  queuedPlaylistId,
  resolvedEdit,
} from '../shared/queuedIds'
import type {
  PlaylistAddReport,
  RekordboxEditRefusal,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxQueueNotice,
  TrackCues,
} from '../shared/types'
import { backupOf } from './libraryBackups'
import { rekordboxShareDir } from './rekordboxArtwork'
import { type ContentFacts, insertContent, insertSeparatorContent } from './rekordboxContentAdd'
import { applyCueChanges, readLiveCues, readTrackCues } from './rekordboxCues'
import { type FindOptions, openRekordboxDb, rekordboxRawKey } from './rekordboxDb'
import {
  type AnlzPaths,
  anlzPathsOf,
  applyGridBpm,
  type GridWrite,
  restoreGridFiles,
  writeGridFiles,
} from './rekordboxGridWrite'
import {
  hexId,
  nodeTimestamp,
  playlistXmlPath,
  withNodeParent,
  withoutNodes,
  withPlaylistNode,
  xmlNodeIds,
} from './rekordboxMasterXml'
import { hasMatchingTable, readMatchingPairs } from './rekordboxMatching'
import { addMatching, removeMatching } from './rekordboxMatchingWrite'
import {
  addToPlaylist,
  createNode,
  deleteNode,
  EditRefused,
  editProblem,
  insertSeparator,
  moveChangesOrder,
  moveInPlaylist,
  moveNode,
  nodeAttribute,
  playlistContents,
  randomPlaylistId,
  removeFromPlaylist,
  removeTrackFromPlaylist,
  renameNode,
  reorderChangesOrder,
  reorderPlaylist,
  resolveTracks,
  separatorFor,
  trackPlaylists,
} from './rekordboxPlaylistEdit'
import { IS_PLAYLIST } from './rekordboxPlaylists'
import { isRekordboxRunning } from './rekordboxProcess'
import {
  type BatchResult,
  bumpNode,
  type CommentOp,
  type CuesOp,
  type EditOp,
  editResultOfOutcome,
  type MatchOp,
  type OpOutcome,
  opRank,
  type QueueOp,
  type TrackOp,
  type XmlDraft,
} from './rekordboxQueueOps'
import { rekordboxStamp, takeLocalUsn } from './rekordboxRows'
import { checkpointCollection, restoreCollection, writeBackup } from './rekordboxSessionBackup'
import { replaceFile } from './replaceFile'

// Writes a batch of organising operations into the user's rekordbox collection, the one
// library they cannot rebuild. Same bargain as the repoint (rekordboxLibrary.ts): the
// operations are planned on a read-only handle first, so a batch with nothing to write (or
// one the XML cannot take) never asks the user to close rekordbox; rekordbox must be closed
// (asked once, then checked again right before the write); there is a complete copy for the
// momento and one for this write before anything changes; and the operations run in one
// transaction, a savepoint each, that also covers the XML, written just before the commit. A failure is undone by SQLite's own
// rollback, not by copying files over the user's: only an XML already written goes back
// from its copy, and master.db is copied back only when its state is unknown.

export interface PlaylistWriteDeps extends FindOptions {
  // Asks the user to close rekordbox when it is open; false means it is still open.
  ensureClosed: () => Promise<boolean>
  // The momento's one pre-edit copy (rekordboxSessionBackup.ts); throws if it cannot copy.
  sessionBackup: (path: string) => Promise<void>
  now?: () => Date
  // Seams for the tests to fail the write after it has really changed something.
  onWrite?: () => void
  onRollback?: () => void
  writeXml?: (path: string, text: string) => Promise<void>
  stillQueued?: (id: string) => boolean
  pause?: () => Promise<void>
}

const OPS_PER_PAUSE = 100
const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export { replaceFile }

const isReadOnly = (err: unknown): boolean =>
  String((err as { code?: unknown })?.code).startsWith('SQLITE_READONLY')

// Whether the XML can take a new node at all, decided before rekordbox is asked to close.
// The text edit refuses a layout it would have to guess at; the ID and the parent are
// placeholders, only the layout is being checked.
async function xmlTakesNode(xmlPath: string): Promise<boolean> {
  try {
    withPlaylistNode(await readFile(xmlPath, 'utf8'), {
      id: '100',
      parentId: 'root',
      attribute: 0,
      timestamp: 0,
    })
    return true
  } catch {
    return false
  }
}

// Through replaceFile rather than a copy over it: the write kept a read-only file read-only,
// and a copy onto it is refused.
async function restoreFile(path: string): Promise<void> {
  try {
    await replaceFile(path, await readFile(backupOf(path, 'backup'), 'utf8'))
  } catch (err) {
    log.error(
      `rekordbox ${path} could not be restored from ${backupOf(path, 'backup')}: ${String(err)}`,
    )
  }
}

// Undoes the open transaction; false when even that failed, so the collection's state is
// no longer known.
function rollback(
  db: NonNullable<ReturnType<typeof openRekordboxDb>>,
  onRollback?: () => void,
): boolean {
  try {
    onRollback?.()
    if (db.inTransaction) db.exec('ROLLBACK')
    return true
  } catch (err) {
    log.error(`rekordbox playlist edit rollback failed: ${String(err)}`)
    return false
  }
}

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

interface Planned {
  op: QueueOp
  contentIds?: string[]
  refs?: number[]
  unresolved?: { notInCollection: number; ambiguous: number }
  track?: {
    entry?: string
    adds: string[]
    removes: string[]
    names: string[]
    notices: RekordboxQueueNotice[]
  }
  cues?: CueChangeSet
  grid?: GridWrite
  anlz?: AnlzPaths
  comment?: string
}

type Plan = Planned | { outcome: OpOutcome }

function playlistName(db: Db, id: string): string {
  const row = db.prepare('SELECT Name FROM djmdPlaylist WHERE ID = ?').get(id) as
    | { Name: string }
    | undefined
  return row?.Name ?? id
}

function changedOutcome(db: Db, xml: string | null, op: EditOp): OpOutcome | null {
  if (xml === null) return null
  for (const [playlistId, stamp] of Object.entries(op.stamps)) {
    if (nodeTimestamp(xml, playlistId) !== stamp)
      return {
        id: op.id,
        applied: false,
        reason: 'stale',
        notices: [{ code: 'edit-changed', playlist: playlistName(db, playlistId) }],
      }
  }
  return null
}

function planEdit(probe: Db, xml: string | null, op: EditOp, find: FindOptions): Plan {
  const { edit } = op
  const refused = (reason: RekordboxEditRefusal, report?: PlaylistAddReport): Plan => ({
    outcome: report
      ? { id: op.id, applied: false, reason, report, notices: [] }
      : { id: op.id, applied: false, reason, notices: [] },
  })
  // What names a playlist or row the queue has yet to write cannot be checked against the
  // collection as it is: the write checks it, inside the transaction, once those exist.
  const queued = namesQueued(edit)
  const problem = queued ? null : editProblem(probe, edit, op.separator !== undefined)
  if (problem) return refused(problem)
  const changed = changedOutcome(probe, xml, op)
  if (changed) return { outcome: changed }
  if (
    !queued &&
    edit.kind === 'move' &&
    !moveChangesOrder(probe, edit.playlistId, edit.linkIds, edit.beforeLinkId)
  )
    return { outcome: { id: op.id, applied: true, notices: [] } }
  if (
    !queued &&
    edit.kind === 'reorder' &&
    !reorderChangesOrder(probe, edit.playlistId, edit.linkIds)
  )
    return { outcome: { id: op.id, applied: true, notices: [] } }
  if (edit.kind === 'add') {
    const resolved = resolveTracks(probe, edit.tracks, find)
    const unresolved = { notInCollection: resolved.notInCollection, ambiguous: resolved.ambiguous }
    if (queued) return { op, contentIds: resolved.contentIds, refs: resolved.refs, unresolved }
    const present = playlistContents(probe, edit.playlistId)
    const already = resolved.contentIds.filter((id) => present.has(id)).length
    if (already === resolved.contentIds.length)
      return refused('nothing-to-add', { added: 0, already, ...unresolved })
    return { op, contentIds: resolved.contentIds, refs: resolved.refs, unresolved }
  }
  if (edit.kind === 'create' && edit.tracks) {
    const slot = edit.tracks.some((t) => t.separator) ? SEPARATOR_SLOT : undefined
    const resolved = resolveTracks(probe, edit.tracks, find, slot)
    const unresolved = { notInCollection: resolved.notInCollection, ambiguous: resolved.ambiguous }
    return { op, contentIds: resolved.contentIds, refs: resolved.refs, unresolved }
  }
  return { op }
}

function planTrack(probe: Db, xml: string | null, op: TrackOp, find: FindOptions): Plan {
  const notices: RekordboxQueueNotice[] = []
  const finish = (applied: boolean): Plan => ({ outcome: { id: op.id, applied, notices } })
  const resolved = resolveTracks(probe, [{ contentId: op.contentId, paths: [op.path] }], find)
  if (resolved.ambiguous > 0) {
    notices.push({ code: 'ambiguous', track: op.label })
    return finish(false)
  }
  const entry = resolved.contentIds[0]
  if (op.add && entry) return finish(true)
  if (!entry && op.wanted.length === 0 && !op.add) return finish(true)
  if (!entry && (!op.facts || !existsSync(op.path))) {
    notices.push({ code: op.facts ? 'file-missing' : 'not-added', track: op.label })
    return finish(false)
  }
  const changed = (pid: string): boolean =>
    xml !== null && op.stamps[pid] !== undefined && nodeTimestamp(xml, pid) !== op.stamps[pid]
  const current = entry ? trackPlaylists(probe, entry) : []
  const targetIds = [...new Set(op.wanted.flatMap((t) => (t.id ? [t.id] : [])))]
  const typed = [...new Set(op.wanted.flatMap((t) => (t.id ? [] : [t.name.trim()])))].filter(
    (n) => n !== '',
  )
  const existing = typed.flatMap((n) => {
    const pid = liveRootPlaylist(probe, n)
    return pid ? [pid] : []
  })
  const names = typed.filter((n) => !liveRootPlaylist(probe, n))
  const wantedIds = [...new Set([...targetIds, ...existing])]
  const adds: string[] = []
  for (const pid of existing) if (!current.includes(pid) && !targetIds.includes(pid)) adds.push(pid)
  for (const pid of targetIds) {
    if (current.includes(pid)) continue
    const playlist = op.wanted.find((t) => t.id === pid)?.name ?? pid
    if (nodeAttribute(probe, pid) !== 0)
      notices.push({ code: 'playlist-gone', track: op.label, playlist })
    else if (changed(pid)) notices.push({ code: 'playlist-changed', track: op.label, playlist })
    else adds.push(pid)
  }
  const removes: string[] = []
  for (const pid of current) {
    if (wantedIds.includes(pid)) continue
    if (!op.known.includes(pid) || changed(pid))
      notices.push({
        code: 'playlist-changed',
        track: op.label,
        playlist: playlistName(probe, pid),
      })
    else removes.push(pid)
  }
  if (adds.length === 0 && removes.length === 0 && names.length === 0 && !op.add)
    return finish(!!entry)
  return { op, track: { entry, adds, removes, names, notices } }
}

export function queuedWanted(op: CuesOp, read: TrackCues): WantedCue[] | null {
  if (op.wanted) return op.wanted
  const out = flowOutcome({
    existing: read.cues,
    drops: op.drops ?? [],
    previousDrops: op.previousDrops ?? [],
    beats: read.grid.map((b) => b.ms),
    strong: read.strong,
    phrases: read.phrases,
    flow: MY_FLOW,
  })
  return out.status === 'too-many' ? null : out.wanted
}

function planCuesOp(probe: Db, op: CuesOp, shareDir: string): Plan {
  const changed = (code: 'cues-changed' | 'cues-too-many' | 'cues-invalid'): Plan => ({
    outcome: { id: op.id, applied: false, notices: [{ code, track: op.label }] },
  })
  const read =
    op.wanted && !op.grid ? null : readTrackCues(probe, shareDir, op.contentId, { wave: false })
  const live = read ?? readLiveCues(probe, op.contentId)
  if (!live || live.fingerprint !== op.fingerprint) return changed('cues-changed')
  const anlz = op.grid ? anlzPathsOf(probe, shareDir, op.contentId) : null
  if (op.grid && (!read?.analysed || read.gridFingerprint !== op.gridFingerprint || !anlz))
    return changed('cues-changed')
  if (!read?.analysed && op.wanted === undefined) return changed('cues-changed')
  if (op.wanted === undefined && op.drops === undefined) return changed('cues-invalid')
  const wanted = op.wanted ?? (read ? queuedWanted(op, read) : null)
  if (wanted === null) return changed('cues-too-many')
  const valid = validWantedSet(wanted, live.cues)
  if (!valid.ok) {
    log.warn(`rekordbox cues: refused the queued set for ${op.contentId} (${valid.reason})`)
    return changed('cues-invalid')
  }
  if (wanted.filter((c) => c.kind !== 0).length > MAX_HOT_CUES) return changed('cues-too-many')
  const cues = diffCues(live.cues, wanted)
  if (!op.grid || !anlz || !read) {
    if (isEmptyChange(cues))
      return { outcome: { id: op.id, applied: true, notices: op.notices ?? [] } }
    return { op, cues }
  }
  const { bpm } = op.grid
  const zones = [op.grid, ...(op.grid.zones ?? [])]
  const sane = (z: { bpm: number; anchorMs: number; fromMs?: number }): boolean =>
    Number.isFinite(z.bpm) &&
    z.bpm >= GRID_BPM_MIN &&
    z.bpm <= GRID_BPM_MAX &&
    Number.isFinite(z.anchorMs) &&
    (z.fromMs === undefined || Number.isFinite(z.fromMs))
  if (!zones.every(sane)) return changed('cues-invalid')
  const tempos = gridTempos(op.grid, read.durationMs)
  const beats = gridBeats(op.grid, read.durationMs).map((b, i) => ({
    ms: Math.round(b.ms),
    beat: b.beat,
    bpm: tempos[i],
  }))
  if (beats.length < 2) return changed('cues-invalid')
  return { op, cues, grid: { beats, bpm }, anlz }
}

function planOp(
  probe: Db,
  xml: string | null,
  op: QueueOp,
  find: FindOptions,
  shareDir: string,
): Plan {
  if (op.kind === 'track') return planTrack(probe, xml, op, find)
  if (op.kind === 'cues') return planCuesOp(probe, op, shareDir)
  if (op.kind === 'tags')
    return { outcome: { id: op.id, applied: false, reason: 'write-failed', notices: [] } }
  if (op.kind === 'match') return planMatch(probe, op)
  if (op.kind === 'comment') return planComment(probe, op)
  return planEdit(probe, xml, op, find)
}

function planMatch(probe: Db, op: MatchOp): Plan {
  const refused = (reason: RekordboxEditRefusal): Plan => ({
    outcome: { id: op.id, applied: false, reason, notices: [] },
  })
  if (!hasMatchingTable(probe)) return refused('unreadable')
  const live = probe.prepare(
    'SELECT 1 FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0',
  )
  if (op.pair.some((id) => !live.get(id))) return refused('stale')
  const [a, b] = op.pair
  const paired = readMatchingPairs(probe).some(
    ([x, y]) => (x === a && y === b) || (x === b && y === a),
  )
  if (paired === (op.action === 'add'))
    return { outcome: { id: op.id, applied: true, notices: [] } }
  return { op }
}

function planComment(probe: Db, op: CommentOp): Plan {
  const row = probe
    .prepare('SELECT Commnt FROM djmdContent WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0')
    .get(op.contentId) as { Commnt: string | null } | undefined
  if (!row) return { outcome: { id: op.id, applied: false, reason: 'stale', notices: [] } }
  const current = row.Commnt ?? ''
  const next = phrasedComment(current, op.count, op.mode ?? 'prepend')
  if (next === current) return { outcome: { id: op.id, applied: true, notices: [] } }
  return { op, comment: next }
}

// Stands for the separator while planning: Surco's may only get its row in the write.
const SEPARATOR_SLOT = 'separator'

// The DJ's own separator first; Surco's is added to the collection only when there is none,
// and only once, since separatorFor finds it by its file the next time.
function separatorId(db: Db, surco: ContentFacts | undefined, now: Date): string | null {
  const found = separatorFor(db, surco?.path ?? null)
  if (found !== null || !surco || !existsSync(surco.path)) return found
  return insertSeparatorContent(db, surco, { now })
}

function freeId(draft: XmlDraft): string {
  for (;;) {
    const id = randomPlaylistId()
    if (!draft.taken.has(hexId(id))) return id
  }
}

function playlistRow(db: Db, id: string): boolean {
  return db.prepare('SELECT 1 FROM djmdPlaylist WHERE ID = ?').get(id) !== undefined
}

// An id the XML holds while the database does not belongs to a node rekordbox knows of and
// Surco does not; a second node under it would leave the XML with two.
function refuseXmlOnlyId(db: Db, draft: XmlDraft, id: string | undefined): void {
  if (id !== undefined && draft.taken.has(hexId(id)) && !playlistRow(db, id))
    throw new EditRefused('stale')
}

function madePlaylistIds(op: QueueOp): string[] {
  if (op.kind === 'edit') return op.made?.playlistId ? [op.made.playlistId] : []
  if (op.kind === 'track') return (op.made?.playlistIds ?? []).flatMap((id) => (id ? [id] : []))
  return []
}

function writeEdit(db: Db, draft: XmlDraft, planned: Planned, now: Date): OpOutcome {
  const op = planned.op as EditOp
  const edit = resolvedEdit(op.edit, draft.placeholders)
  if (edit === null || idsNamedBy(edit).some((id) => draft.unmade.has(id)))
    return { id: op.id, applied: false, reason: 'stale', notices: [] }
  const ctx = { now, newPlaylistId: () => freeId(draft) }
  const done = (extra: Partial<OpOutcome> = {}): OpOutcome => ({
    id: op.id,
    applied: true,
    notices: [],
    ...extra,
  })
  const remember = (refs: number[], placed: (string | null)[]): void => {
    for (const [k, link] of placed.entries())
      if (link !== null && refs[k] !== undefined)
        draft.placeholders.set(queuedLinkId(op.id, refs[k]), link)
  }
  const rowIds = (refs: number[]): (string | undefined)[] =>
    refs.map((ref) => op.made?.linkIds?.[ref])
  if (edit.kind === 'add') {
    if (namesQueued(op.edit)) {
      // The plan could not tell whether the playlist already holds these tracks: it was not
      // there yet. The answer is the one an add to an existing playlist gets.
      const present = playlistContents(db, edit.playlistId)
      const ids = planned.contentIds ?? []
      const already = ids.filter((id) => present.has(id)).length
      if (already === ids.length)
        return {
          id: op.id,
          applied: false,
          reason: 'nothing-to-add',
          report: { added: 0, already, notInCollection: 0, ambiguous: 0, ...planned.unresolved },
          notices: [],
        }
    }
    const { placed, ...counts } = addToPlaylist(
      db,
      edit.playlistId,
      planned.contentIds ?? [],
      ctx,
      undefined,
      rowIds(planned.refs ?? []),
    )
    remember(planned.refs ?? [], placed)
    bumpNode(draft, edit.playlistId)
    return done({ report: { ...counts, notInCollection: 0, ambiguous: 0, ...planned.unresolved } })
  }
  if (edit.kind === 'move') {
    moveInPlaylist(db, edit.playlistId, edit.linkIds, edit.beforeLinkId, ctx)
    bumpNode(draft, edit.playlistId)
    return done()
  }
  if (edit.kind === 'reorder') {
    reorderPlaylist(db, edit.playlistId, edit.linkIds, ctx)
    bumpNode(draft, edit.playlistId)
    return done()
  }
  if (edit.kind === 'remove') {
    removeFromPlaylist(db, edit.playlistId, edit.linkIds, ctx)
    bumpNode(draft, edit.playlistId)
    return done()
  }
  if (edit.kind === 'insertSeparator') {
    const link = insertSeparator(
      db,
      edit.playlistId,
      edit.beforeLinkId,
      ctx,
      separatorId(db, op.separator, now),
      op.made?.linkIds?.[0],
    )
    remember([0], [link])
    bumpNode(draft, edit.playlistId)
    return done()
  }
  if (edit.kind === 'create') {
    const recordedId = op.made?.playlistId
    refuseXmlOnlyId(db, draft, recordedId)
    const created = createNode(db, edit.parentId, edit.name, edit.folder, ctx, recordedId)
    if (draft.xml !== null && !draft.taken.has(hexId(created.id)))
      draft.xml = withPlaylistNode(draft.xml, {
        id: created.id,
        parentId: edit.parentId,
        attribute: created.attribute,
        timestamp: draft.now,
      })
    draft.taken.add(hexId(created.id))
    draft.placeholders.set(queuedPlaylistId(op.id), created.id)
    if (!planned.contentIds) return done({ createdId: created.id })
    let ids = planned.contentIds
    let refs = planned.refs ?? []
    let separator: string | undefined
    if (ids.includes(SEPARATOR_SLOT)) {
      separator = separatorId(db, op.separator, now) ?? undefined
      if (separator === undefined)
        log.warn(
          "rekordbox: new playlist created without separators: the collection has none and Surco's could not be added",
        )
      const kept = ids.flatMap((id, k) => (id !== SEPARATOR_SLOT || separator ? [k] : []))
      ids = kept.map((k) => (ids[k] !== SEPARATOR_SLOT ? ids[k] : (separator as string)))
      refs = kept.map((k) => refs[k])
    }
    const { placed, ...counts } = addToPlaylist(db, created.id, ids, ctx, separator, rowIds(refs))
    remember(refs, placed)
    return done({
      createdId: created.id,
      report: { ...counts, notInCollection: 0, ambiguous: 0, ...planned.unresolved },
    })
  }
  if (edit.kind === 'rename') {
    renameNode(db, edit.playlistId, edit.name, ctx)
    bumpNode(draft, edit.playlistId)
    return done()
  }
  if (edit.kind === 'moveNode') {
    const row = db.prepare('SELECT ParentID FROM djmdPlaylist WHERE ID = ?').get(edit.playlistId) as
      | { ParentID: string }
      | undefined
    if (!row) throw new EditRefused('stale')
    const { ParentID } = row
    moveNode(db, edit.playlistId, edit.parentId, edit.beforeId, ctx)
    if (draft.xml !== null && ParentID !== edit.parentId)
      draft.xml = withNodeParent(draft.xml, edit.playlistId, edit.parentId)
    bumpNode(draft, edit.playlistId)
    return done()
  }
  const gone = deleteNode(db, edit.playlistId, ctx)
  if (draft.xml !== null) draft.xml = withoutNodes(draft.xml, gone)
  return done()
}

function liveRootPlaylist(db: Db, name: string): string | undefined {
  const row = db
    .prepare(
      `SELECT p.ID FROM djmdPlaylist p WHERE p.Name = ? AND p.ParentID = 'root' AND ${IS_PLAYLIST}
        AND coalesce(p.rb_local_deleted, 0) = 0 ORDER BY p.Seq LIMIT 1`,
    )
    .get(name) as { ID: string } | undefined
  return row?.ID
}

function writeTrack(db: Db, draft: XmlDraft, planned: Planned, now: Date): OpOutcome {
  const op = planned.op as TrackOp
  const plan = planned.track as NonNullable<Planned['track']>
  const ctx = { now, newPlaylistId: () => freeId(draft) }
  if (op.wanted.some((t) => t.id !== undefined && draft.unmade.has(t.id)))
    throw new EditRefused('stale')
  const entry = plan.entry ?? insertContent(db, op.facts as ContentFacts, { now })
  const adds = [...plan.adds]
  for (const name of plan.names) {
    let pid = draft.created.get(name) ?? liveRootPlaylist(db, name)
    if (!pid) {
      const place = op.wanted.findIndex((t) => !t.id && t.name.trim() === name)
      const recordedId = op.made?.playlistIds[place] ?? undefined
      refuseXmlOnlyId(db, draft, recordedId)
      pid = createNode(db, 'root', name, false, ctx, recordedId).id
      if (draft.xml !== null && !draft.taken.has(hexId(pid)))
        draft.xml = withPlaylistNode(draft.xml, {
          id: pid,
          parentId: 'root',
          attribute: 0,
          timestamp: draft.now,
        })
      draft.taken.add(hexId(pid))
    }
    draft.created.set(name, pid)
    if (!trackPlaylists(db, entry).includes(pid)) adds.push(pid)
  }
  const rowOf = new Map<string, string>()
  for (const [i, t] of op.wanted.entries()) {
    const target = t.id ?? draft.created.get(t.name.trim()) ?? liveRootPlaylist(db, t.name.trim())
    const recorded = op.made?.linkIds[i]
    if (target !== undefined && recorded !== undefined && !rowOf.has(target))
      rowOf.set(target, recorded)
  }
  for (const pid of adds) {
    addToPlaylist(db, pid, [entry], ctx, undefined, [rowOf.get(pid)])
    bumpNode(draft, pid)
  }
  for (const pid of plan.removes) {
    removeTrackFromPlaylist(db, pid, entry, ctx)
    bumpNode(draft, pid)
  }
  return {
    id: op.id,
    applied: true,
    notices: plan.notices,
    contentId: entry,
    ...(plan.entry === undefined && { added: true as const }),
  }
}

function writeOp(db: Db, draft: XmlDraft, planned: Planned, now: Date): OpOutcome {
  if (planned.op.kind === 'track') return writeTrack(db, draft, planned, now)
  if (planned.op.kind === 'match') {
    const [a, b] = planned.op.pair
    if (planned.op.action === 'add') addMatching(db, a, b, { now })
    else removeMatching(db, a, b)
    return { id: planned.op.id, applied: true, notices: [] }
  }
  if (planned.op.kind === 'comment') {
    const stamp = rekordboxStamp(now)
    db.prepare(
      'UPDATE djmdContent SET Commnt = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
    ).run(planned.comment, takeLocalUsn(db, stamp), stamp, planned.op.contentId)
    return { id: planned.op.id, applied: true, notices: [] }
  }
  if (planned.op.kind === 'cues') {
    applyCueChanges(db, planned.op.contentId, planned.cues as CueChangeSet, { now })
    if (planned.grid) applyGridBpm(db, planned.op.contentId, planned.grid.bpm, { now })
    return { id: planned.op.id, applied: true, notices: planned.op.notices ?? [] }
  }
  return writeEdit(db, draft, planned, now)
}

function needsNode(planned: Planned): boolean {
  if (
    planned.op.kind === 'cues' ||
    planned.op.kind === 'tags' ||
    planned.op.kind === 'match' ||
    planned.op.kind === 'comment'
  )
    return false
  if (planned.op.kind === 'track') return (planned.track?.names.length ?? 0) > 0
  return planned.op.edit.kind === 'create'
}

export async function applyRekordboxBatch(
  collectionPath: string,
  ops: QueueOp[],
  deps: PlaylistWriteDeps,
): Promise<BatchResult> {
  if (!collectionPath) return { ok: false, reason: 'unreadable' }
  const xmlPath = playlistXmlPath(collectionPath)
  const shareDir = rekordboxShareDir(collectionPath)
  const hasXml = existsSync(xmlPath)
  const outcomes = new Map<string, OpOutcome>()
  const planned: Planned[] = []
  const pause = deps.pause ?? nextTurn
  const key = await rekordboxRawKey(collectionPath).catch(() => undefined)
  const probe = openRekordboxDb(collectionPath, { readonly: true, key })
  if (!probe) return { ok: false, reason: 'unreadable' }
  try {
    const current = hasXml ? await readFile(xmlPath, 'utf8') : null
    for (const [i, op] of ops.entries()) {
      if (i > 0 && i % OPS_PER_PAUSE === 0) await pause()
      const plan = planOp(probe, current, op, deps, shareDir)
      if ('outcome' in plan) outcomes.set(op.id, plan.outcome)
      else planned.push(plan)
    }
  } finally {
    probe.close()
  }
  const inOrder = (): OpOutcome[] => ops.map((op) => outcomes.get(op.id) as OpOutcome)
  if (planned.length === 0) return { ok: true, wrote: false, outcomes: inOrder() }

  if (hasXml && planned.some(needsNode) && !(await xmlTakesNode(xmlPath)))
    return { ok: false, reason: 'unreadable' }

  if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }

  const touched = hasXml ? [collectionPath, xmlPath] : [collectionPath]
  let xml: string | null = null
  try {
    checkpointCollection(collectionPath, key)
    for (const path of touched) {
      await deps.sessionBackup(path)
      await writeBackup(path, backupOf(path, 'backup'))
    }
    if (hasXml) xml = await readFile(xmlPath, 'utf8')
  } catch (err) {
    return { ok: false, reason: isReadOnly(err) ? 'read-only' : 'backup-failed' }
  }

  if (await isRekordboxRunning()) return { ok: false, reason: 'rekordbox-running' }

  const db = openRekordboxDb(collectionPath, { key })
  if (!db) return { ok: false, reason: 'unreadable' }
  const stillPlanned: Planned[] = []
  for (const [i, p] of planned.entries()) {
    if (i > 0 && i % OPS_PER_PAUSE === 0) await pause()
    if (deps.stillQueued && !deps.stillQueued(p.op.id)) {
      outcomes.set(p.op.id, { id: p.op.id, applied: false, reason: 'cancelled', notices: [] })
      continue
    }
    if (p.op.kind !== 'edit') {
      const again = planOp(db, xml, p.op, deps, shareDir)
      if ('outcome' in again) outcomes.set(p.op.id, again.outcome)
      else stillPlanned.push(again)
      continue
    }
    const changed = changedOutcome(db, xml, p.op)
    if (changed) outcomes.set(p.op.id, changed)
    else stillPlanned.push(p)
  }
  if (stillPlanned.length === 0) {
    db.close()
    return { ok: true, wrote: false, outcomes: inOrder() }
  }
  const now = deps.now?.() ?? new Date()
  const draft: XmlDraft = {
    xml,
    taken: xml === null ? new Set<string>() : xmlNodeIds(xml),
    now: now.getTime(),
    created: new Map<string, string>(),
    placeholders: new Map<string, string>(),
    unmade: new Set(
      ops.flatMap((op) => (outcomes.get(op.id)?.applied === false ? madePlaylistIds(op) : [])),
    ),
  }
  let xmlWritten = false
  let anyApplied = false
  const gridFiles: string[] = []
  try {
    for (const p of stillPlanned)
      if (p.grid && p.anlz) await writeGridFiles(p.anlz, p.grid, gridFiles)
    db.exec('BEGIN')
    for (const p of [...stillPlanned].sort((a, b) => opRank(a.op) - opRank(b.op))) {
      const saved = {
        xml: draft.xml,
        taken: new Set(draft.taken),
        created: new Map(draft.created),
        placeholders: new Map(draft.placeholders),
        unmade: new Set(draft.unmade),
      }
      db.exec('SAVEPOINT surco_op')
      try {
        const outcome = writeOp(db, draft, p, now)
        if (!outcome.applied) for (const id of madePlaylistIds(p.op)) draft.unmade.add(id)
        outcomes.set(p.op.id, outcome)
        if (outcome.applied) anyApplied = true
        db.exec('RELEASE surco_op')
      } catch (err) {
        if (!(err instanceof EditRefused)) throw err
        db.exec('ROLLBACK TO surco_op')
        db.exec('RELEASE surco_op')
        Object.assign(draft, saved)
        for (const id of madePlaylistIds(p.op)) draft.unmade.add(id)
        outcomes.set(p.op.id, { id: p.op.id, applied: false, reason: err.reason, notices: [] })
      }
    }
    deps.onWrite?.()
    if (draft.xml !== null && draft.xml !== xml) {
      await (deps.writeXml ?? replaceFile)(xmlPath, draft.xml)
      xmlWritten = true
    }
    db.exec('COMMIT')
  } catch (err) {
    const known = rollback(db, deps.onRollback)
    db.close()
    if (xmlWritten) await restoreFile(xmlPath)
    if (!known && !(await restoreCollection(collectionPath)))
      return { ok: false, reason: 'write-unknown' }
    if (!(await restoreGridFiles(gridFiles))) return { ok: false, reason: 'write-unknown' }
    if (isReadOnly(err)) return { ok: false, reason: 'read-only' }
    log.warn(`rekordbox batch failed: ${String(err)}`)
    return { ok: false, reason: 'write-failed' }
  }
  db.close()
  return { ok: true, wrote: anyApplied, outcomes: inOrder() }
}

export async function editRekordboxPlaylist(
  collectionPath: string,
  edit: RekordboxPlaylistEdit,
  deps: PlaylistWriteDeps,
): Promise<RekordboxEditResult> {
  const result = await applyRekordboxBatch(
    collectionPath,
    [{ id: 'edit', kind: 'edit', edit, stamps: {} }],
    deps,
  )
  if (!result.ok) return { applied: false, reason: result.reason }
  return editResultOfOutcome(result.outcomes[0])
}
