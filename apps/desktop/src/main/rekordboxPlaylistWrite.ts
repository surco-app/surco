import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import log from 'electron-log/main'
import { MY_FLOW } from '../shared/cueFlows'
import {
  type CueChangeSet,
  diffCues,
  flowOutcome,
  hotCuesFit,
  isEmptyChange,
  relocatedMs,
  validWantedSet,
  type WantedCue,
} from '../shared/cueRules'
import { CUE_SLOTS } from '../shared/cueSlots'
import { GRID_BPM_MAX, GRID_BPM_MIN, gridBeats, gridTempos } from '../shared/gridEdit'
import { phrasedComment } from '../shared/phraseCount'
import type { BrokenFile } from '../shared/recovery'
import { withoutBreaks } from '../shared/separatorRefs'
import { trackChange } from '../shared/trackChange'
import type {
  PlaylistAddReport,
  RekordboxEditRefusal,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxQueueNotice,
  TrackCues,
} from '../shared/types'
import { backupOf } from './libraryBackups'
import { reindexedPhrases } from './phraseReindex'
import { idsNamedBy, madePlaylistIds, touchedBy } from './queueMade'
import { keepsCopyOf, toMoveOut, toPutBack } from './recoveryFiles'
import {
  type AnalysisPlan,
  analysisPathOf,
  applyAnalysisRow,
  type CreationLog,
  planAnalysis,
  removeAnalysisFiles,
  writeAnalysisFiles,
} from './rekordboxAnalysisWrite'
import { rekordboxShareDir } from './rekordboxArtwork'
import { type ContentFacts, insertContent, insertSeparatorContent } from './rekordboxContentAdd'
import { applyCueChanges, readLiveCues, readTrackCues } from './rekordboxCues'
import { type FindOptions, openRekordboxDb, rekordboxRawKey, type TrackFinder } from './rekordboxDb'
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
  nodeTimestamps,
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
  lazyTrackFinder,
  moveChangesOrder,
  moveInPlaylist,
  moveNode,
  nodeAttribute,
  playlistContents,
  type Resolution,
  type ResolvedTracks,
  randomPlaylistId,
  removeFromPlaylist,
  removeTrackFromPlaylist,
  renameNode,
  reorderChangesOrder,
  reorderPlaylist,
  resolveEach,
  resolveTracks,
  separatorFor,
  settledTracks,
  sortNodes,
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
  type OwnStamp,
  type QueueOp,
  type TrackOp,
  type XmlDraft,
} from './rekordboxQueueOps'
import { rekordboxStamp, takeLocalUsn } from './rekordboxRows'
import { checkpointCollection, restoreCollection, writeBackup } from './rekordboxSessionBackup'
import { type AnalysisWaves, waveSpanMs, writeWaveFiles } from './rekordboxWaveWrite'
import { replaceFile, replaceTempOf } from './replaceFile'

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
  // How much one write takes; overridable so tests need no thousands of files.
  perWrite?: number
  onRollback?: () => void
  writeXml?: (path: string, text: string) => Promise<void>
  stillQueued?: (id: string) => boolean
  pause?: () => Promise<void>
  // Today's waveforms of a track's file, for a save relocated onto today's audio.
  waves?: (file: string) => Promise<AnalysisWaves | null>
}

// An op only adds to the draft's sets, and they keep their order, so undoing a failed op
// drops what came after the size it started at. Copying them before every op made a batch of
// 8.000 new tracks quadratic.
export function keepFirst(entries: Set<string> | Map<string, string>, size: number): void {
  let at = 0
  for (const key of entries.keys()) if (at++ >= size) entries.delete(key)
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
async function restoreFile(path: string): Promise<boolean> {
  try {
    await replaceFile(path, await readFile(backupOf(path, 'backup'), 'utf8'))
    return true
  } catch (err) {
    log.error(
      `rekordbox ${path} could not be restored from ${backupOf(path, 'backup')}: ${String(err)}`,
    )
    return false
  }
}

function toUndo(
  collectionPath: string,
  lost: boolean,
  files: string[],
  created: CreationLog,
): BrokenFile[] {
  const back = [...(lost ? [collectionPath] : []), ...files]
  return [
    ...toMoveOut([
      ...created.flatMap(({ path, folder }) => (folder ? [] : [path])),
      ...files.map(replaceTempOf),
    ]),
    // SQLite would play what is left in them over the copy. They come and go with whoever opens
    // the collection, so they are named though they are not there now.
    ...(lost ? sqliteSides(collectionPath).map((path) => ({ path, copy: null, left: {} })) : []),
    ...toPutBack(back.map((path) => [path, backupOf(path, 'backup')])),
  ]
}

const sqliteSides = (path: string): string[] => [`${path}-wal`, `${path}-shm`]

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
  // Something earlier in the batch changes what this op names: it is decided at its place
  // inside the transaction, not on the read-only handle.
  dependent?: true
  each?: Resolution[]
  track?: { entry?: string; makes: boolean }
  cues?: CueChangeSet
  grid?: GridWrite
  anlz?: AnlzPaths
  waves?: AnalysisWaves
  // A relocated save's phrases moved onto the beats of the grid it leaves (phraseReindex.ts),
  // from the analysis bytes read when the waves are written, not on the plan: that runs on the
  // main thread, once on the probe and again inside the transaction.
  phrases?: (ext: Buffer) => Buffer | null
  comment?: string
  analysis?: AnalysisPlan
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

const editRefused = (
  op: EditOp,
  reason: RekordboxEditRefusal,
  report?: PlaylistAddReport,
): OpOutcome =>
  report
    ? { id: op.id, applied: false, reason, report, notices: [] }
    : { id: op.id, applied: false, reason, notices: [] }

// What checks an edit against the collection, on whichever handle holds the collection as it
// stands at the edit's place: null when the edit has something to write.
function editDecided(db: Db, op: EditOp, edit: RekordboxPlaylistEdit): OpOutcome | null {
  const problem = editProblem(db, edit, op.separator !== undefined)
  if (problem) return editRefused(op, problem)
  if (
    (edit.kind === 'move' &&
      !moveChangesOrder(db, edit.playlistId, edit.linkIds, edit.beforeLinkId)) ||
    (edit.kind === 'reorder' && !reorderChangesOrder(db, edit.playlistId, edit.linkIds))
  )
    return { id: op.id, applied: true, notices: [] }
  return null
}

// A gesture that asks for repeats adds what the playlist already holds, so only an add that
// resolved no track at all has nothing to write.
function nothingToAdd(
  db: Db,
  op: EditOp,
  playlistId: string,
  resolved: ResolvedTracks,
  repeats = false,
) {
  const present = playlistContents(db, playlistId)
  const already = repeats ? 0 : resolved.contentIds.filter((id) => present.has(id)).length
  if (already !== resolved.contentIds.length) return null
  return editRefused(op, 'nothing-to-add', {
    added: 0,
    already,
    notInCollection: resolved.notInCollection,
    ambiguous: resolved.ambiguous,
  })
}

const editSlot = (edit: RekordboxPlaylistEdit): string | undefined =>
  edit.kind === 'create' && edit.tracks?.some((t) => t.separator) ? SEPARATOR_SLOT : undefined

function planEdit(
  probe: Db,
  xml: string | null,
  op: EditOp,
  find: FindOptions,
  dependent: boolean,
  finder: () => TrackFinder,
): Plan {
  const { edit } = op
  // The stamp first, as at the edit's place: the view decides every edit there and must name
  // the same reason.
  const changed = changedOutcome(probe, xml, op)
  if (changed) return { outcome: changed }
  const decided = dependent ? null : editDecided(probe, op, edit)
  if (decided) return { outcome: decided }
  const tracks = edit.kind === 'add' || edit.kind === 'create' ? edit.tracks : undefined
  const each = tracks && resolveEach(probe, tracks, find, editSlot(edit), finder)
  if (edit.kind === 'add' && each && !dependent) {
    const settled = settledTracks(each, edit.tracks, undefined, edit.repeats)
    const none = nothingToAdd(probe, op, edit.playlistId, settled, edit.repeats)
    if (none) return { outcome: none }
  }
  return { op, ...(dependent && { dependent: true as const }), ...(each && { each }) }
}

// What a track op's change comes to on the collection as it stands at its place. A playlist
// named without an id that no root playlist holds yet has no id here: it is made at the write.
interface TrackWork {
  adds: { playlistId: string | undefined; name: string; at: number }[]
  removes: string[]
  notices: RekordboxQueueNotice[]
}

function trackWork(
  db: Db,
  xml: string | null,
  op: TrackOp,
  entry: string | undefined,
  unmade: ReadonlySet<string>,
): TrackWork {
  const work: TrackWork = { adds: [], removes: [], notices: [] }
  // Against the XML as read before the batch: the batch's own bumps are not rekordbox's.
  const changed = (pid: string): boolean =>
    xml !== null && op.stamps[pid] !== undefined && nodeTimestamp(xml, pid) !== op.stamps[pid]
  const current = entry ? trackPlaylists(db, entry) : []
  const change = trackChange(op.wanted, op.known)
  const filed = new Set<string>()
  for (const { target, at } of change.adds) {
    const name = target.name.trim()
    const pid = target.id ?? liveRootPlaylist(db, name)
    if (pid === undefined) {
      work.adds.push({ playlistId: undefined, name, at })
      continue
    }
    filed.add(pid)
    if (unmade.has(pid)) {
      work.notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
      continue
    }
    if (current.includes(pid) || work.adds.some((a) => a.playlistId === pid)) continue
    if (nodeAttribute(db, pid) !== 0)
      work.notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
    else if (changed(pid))
      work.notices.push({ code: 'playlist-changed', track: op.label, playlist: target.name })
    else work.adds.push({ playlistId: pid, name, at })
  }
  for (const pid of change.removes) {
    if (unmade.has(pid) || !current.includes(pid) || filed.has(pid)) continue
    if (changed(pid))
      work.notices.push({
        code: 'playlist-changed',
        track: op.label,
        playlist: playlistName(db, pid),
      })
    else work.removes.push(pid)
  }
  return work
}

const insertable = (op: TrackOp): boolean => !!op.facts && existsSync(op.path)

const makesPlaylist = (op: TrackOp): boolean => op.wanted.some((t) => !t.id && t.name.trim() !== '')

function planTrack(
  probe: Db,
  xml: string | null,
  op: TrackOp,
  find: FindOptions,
  dependent: boolean,
  finder: () => TrackFinder,
): Plan {
  const notices: RekordboxQueueNotice[] = []
  const finish = (applied: boolean): Plan => ({ outcome: { id: op.id, applied, notices } })
  const resolved = resolveTracks(
    probe,
    [{ contentId: op.contentId, paths: [op.path] }],
    find,
    undefined,
    false,
    finder,
  )
  if (resolved.ambiguous > 0) {
    notices.push({ code: 'ambiguous', track: op.label })
    return finish(false)
  }
  const entry = resolved.contentIds[0]
  if (op.add && entry) return finish(true)
  if (!entry && op.wanted.length === 0 && !op.add)
    return dependent ? { op, dependent: true, track: { entry, makes: false } } : finish(true)
  // An earlier op of the batch may insert the file (a dependent op): the write decides then.
  if (!entry && !dependent && !insertable(op)) {
    notices.push({ code: op.facts ? 'file-missing' : 'not-added', track: op.label })
    return finish(false)
  }
  if (dependent) return { op, dependent: true, track: { entry, makes: makesPlaylist(op) } }
  const work = trackWork(probe, xml, op, entry, new Set())
  if (work.adds.length === 0 && work.removes.length === 0 && !op.add)
    return { outcome: { id: op.id, applied: !!entry, notices: work.notices } }
  return { op, track: { entry, makes: work.adds.some((a) => a.playlistId === undefined) } }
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
    soundFromMs: read.soundFromMs,
    flow: MY_FLOW,
    slots: CUE_SLOTS.rekordbox,
  })
  return out.status === 'too-many' ? null : out.wanted
}

// A loop a relocated save moved, by its piece as validWantedSet holds it to, moves its end with
// the piece of audio the end marks, which a jump between the two may make another.
function withLoopEnds(db: Db, op: CuesOp, cues: CueChangeSet): CueChangeSet {
  const pieces = op.relocated
  if (!pieces || cues.update.every((u) => u.ms === undefined)) return cues
  const outOf = db.prepare(
    `SELECT OutMsec FROM djmdCue WHERE ID = ? AND ContentID = ? AND coalesce(rb_local_deleted, 0) = 0`,
  )
  return {
    ...cues,
    update: cues.update.map((u) => {
      if (u.ms === undefined) return u
      const out = (outOf.get(u.id, op.contentId) as { OutMsec: number | null } | undefined)?.OutMsec
      return out === null || out === undefined || out < 0
        ? u
        : { ...u, outMs: relocatedMs(out, pieces) }
    }),
  }
}

// spanMs: the length of today's audio a relocated save writes its wave for, known once the
// wave is drawn. The grid is laid to its end: the old analysis's span would leave the end of a
// longer file without beats, or put beats past the end of a shorter one.
function planCuesOp(probe: Db, op: CuesOp, shareDir: string, spanMs?: number): Plan {
  const changed = (code: 'cues-changed' | 'cues-too-many' | 'cues-invalid'): Plan => ({
    outcome: { id: op.id, applied: false, notices: [{ code, track: op.label }] },
  })
  // A relocated save also rewrites the analysis's waves, so it needs the analysis as much as a
  // grid does.
  const analysis = !!op.grid || !!op.relocated
  const read =
    op.wanted && !analysis ? null : readTrackCues(probe, shareDir, op.contentId, { wave: false })
  const live = read ?? readLiveCues(probe, op.contentId)
  if (!live || live.fingerprint !== op.fingerprint) return changed('cues-changed')
  const anlz = analysis ? anlzPathsOf(probe, shareDir, op.contentId) : null
  if (analysis && (!read?.analysed || !anlz)) return changed('cues-changed')
  if (op.grid && read?.gridFingerprint !== op.gridFingerprint) return changed('cues-changed')
  // The editor sends every relocated save with its grid (cueDraft.ts gridRequestOf): rekordbox's
  // phrases are reindexed onto the grid the save writes, and with none they would stay on the
  // old audio's grid while cues and wave move onto today's.
  if (op.relocated?.length && !op.grid) return changed('cues-invalid')
  if (!read?.analysed && op.wanted === undefined) return changed('cues-changed')
  if (op.wanted === undefined && op.drops === undefined) return changed('cues-invalid')
  const wanted = op.wanted ?? (read ? queuedWanted(op, read) : null)
  if (wanted === null) return changed('cues-too-many')
  const valid = validWantedSet(wanted, live.cues, op.relocated)
  if (!valid.ok) {
    log.warn(`rekordbox cues: refused the queued set for ${op.contentId} (${valid.reason})`)
    return changed('cues-invalid')
  }
  if (!hotCuesFit(wanted, live.cues)) return changed('cues-too-many')
  const cues = withLoopEnds(probe, op, diffCues(live.cues, wanted))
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
  const durationMs = spanMs ?? read.durationMs
  const tempos = gridTempos(op.grid, durationMs)
  // The editor reads PQTZ's whole milliseconds back and fits a line through them, so a floored
  // save would come back about half a millisecond early and creep on every edit; rounded, it
  // reads back where it was saved.
  const beats = gridBeats(op.grid, durationMs).map((b, i) => ({
    ms: Math.round(b.ms),
    beat: b.beat,
    bpm: tempos[i],
  }))
  if (beats.length < 2) return changed('cues-invalid')
  return {
    op,
    cues,
    grid: { beats, bpm },
    anlz,
    ...(op.relocated?.length
      ? {
          phrases: (ext: Buffer) =>
            reindexedPhrases(
              ext,
              read.grid.map((b) => b.ms),
              beats.map((b) => b.ms),
              op.relocated ?? [],
            ),
        }
      : {}),
  }
}

function planOp(
  probe: Db,
  xml: string | null,
  op: QueueOp,
  find: FindOptions,
  shareDir: string,
  dependent: boolean,
  finder: () => TrackFinder,
  spanMs?: number,
): Plan {
  if (op.kind === 'track') return planTrack(probe, xml, op, find, dependent, finder)
  if (op.kind === 'cues') return planCuesOp(probe, op, shareDir, spanMs)
  if (op.kind === 'tags')
    return { outcome: { id: op.id, applied: false, reason: 'write-failed', notices: [] } }
  if (op.kind === 'match') return planMatch(probe, op)
  if (op.kind === 'comment') return planComment(probe, op)
  if (op.kind === 'analysis') {
    const plan = planAnalysis(probe, op, shareDir)
    return 'outcome' in plan ? plan : { op, analysis: plan }
  }
  return planEdit(probe, xml, op, find, dependent, finder)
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

const madeIds = (op: QueueOp): string[] => [
  ...madePlaylistIds(op),
  ...(op.kind === 'edit' || op.kind === 'track' ? (op.made?.linkIds ?? []) : []),
]

const nfc = (path: string): string => path.normalize('NFC')

const firstPaths = (edit: RekordboxPlaylistEdit): string[] =>
  edit.kind === 'add' || edit.kind === 'create'
    ? (edit.tracks ?? []).flatMap((t) => t.paths.slice(0, 1).map(nfc))
    : []

const ROOT_NAME_CHANGES = new Set<RekordboxPlaylistEdit['kind']>([
  'create',
  'rename',
  'moveNode',
  'delete',
])

function parentsInCollection(db: Db): Map<string, Set<string>> {
  const parents = new Map<string, Set<string>>()
  const rows = db
    .prepare('SELECT ID, ParentID FROM djmdPlaylist WHERE coalesce(rb_local_deleted, 0) = 0')
    .all() as { ID: string | number; ParentID: string | number }[]
  for (const r of rows) parents.set(String(r.ID), new Set([String(r.ParentID)]))
  return parents
}

// Every folder a playlist sits in, before or after any move the batch makes: a delete or a
// move of the folder changes the playlist without naming it.
function withAncestors(ids: string[], parents: ReadonlyMap<string, Set<string>>): string[] {
  const seen = new Set<string>()
  const walk = (id: string): void => {
    if (seen.has(id)) return
    seen.add(id)
    for (const parent of parents.get(id) ?? []) walk(parent)
  }
  for (const id of ids) walk(id)
  return [...seen]
}

// The ops whose answer an earlier op of the batch can change: one that shares a playlist with
// it or finds by name a root playlist an earlier op touches (the root itself aside: two ops at
// the root change each other's answer only when one names the other's playlist), names a
// playlist or row an earlier op makes or touches, or inserts the entry of one of its files (an
// edit's tracks or a track op's own file); a track op that finds a playlist by name, once
// something earlier may have made, renamed, moved or deleted a root playlist; one inside a
// folder an earlier op deletes or moves; and a separator that brings none of Surco's once an
// earlier op may have added Surco's.
function dependentOps(
  ops: readonly QueueOp[],
  parents: Map<string, Set<string>>,
  rootNamed: (name: string) => string | undefined,
): Set<string> {
  for (const op of ops) {
    if (op.kind !== 'edit') continue
    const { edit } = op
    const child =
      edit.kind === 'create'
        ? op.made?.playlistId
        : edit.kind === 'moveNode'
          ? edit.playlistId
          : undefined
    if (child === undefined || !('parentId' in edit)) continue
    const known = parents.get(child) ?? new Set<string>()
    known.add(edit.parentId)
    parents.set(child, known)
  }
  const touched = new Set<string>()
  const moved = new Set<string>()
  const made = new Set<string>()
  const files = new Set<string>()
  let rootNamesChanged = false
  let bringsSeparator = false
  const out = new Set<string>()
  for (const op of ops) {
    const findsByName = op.kind === 'track' && makesPlaylist(op)
    const own = [
      ...touchedBy(op),
      ...(op.kind === 'track'
        ? op.wanted.flatMap((t) => {
            const found = t.id ? undefined : rootNamed(t.name.trim())
            return found ? [found] : []
          })
        : []),
    ].filter((id) => id !== 'root')
    if (
      own.some((id) => touched.has(id)) ||
      withAncestors(own, parents).some((id) => moved.has(id)) ||
      (findsByName && rootNamesChanged) ||
      (op.kind === 'track' && files.has(nfc(op.path))) ||
      (op.kind === 'edit' &&
        op.edit.kind === 'insertSeparator' &&
        !op.separator &&
        bringsSeparator) ||
      (op.kind === 'edit' &&
        (idsNamedBy(op.edit).some((id) => made.has(id) || (id !== 'root' && touched.has(id))) ||
          firstPaths(op.edit).some((p) => files.has(p))))
    )
      out.add(op.id)
    for (const id of own) touched.add(id)
    if (op.kind === 'edit' && (op.edit.kind === 'delete' || op.edit.kind === 'moveNode'))
      moved.add(op.edit.playlistId)
    for (const id of madeIds(op)) made.add(id)
    if (op.kind === 'track') files.add(nfc(op.path))
    if (op.kind === 'edit' && op.separator) bringsSeparator = true
    if (findsByName || (op.kind === 'edit' && ROOT_NAME_CHANGES.has(op.edit.kind)))
      rootNamesChanged = true
  }
  return out
}

// A track of an add or a create that the collection lacked when planned is the entry an
// earlier track op of the batch inserted for its file, if one did.
function editTracks(planned: Planned, draft: XmlDraft): ResolvedTracks {
  const { edit } = planned.op as EditOp
  const tracks = edit.kind === 'add' || edit.kind === 'create' ? (edit.tracks ?? []) : []
  const each = (planned.each ?? []).map((r, k): Resolution => {
    const path = tracks[k].paths[0]
    const late = r.id === null && !r.twins && path ? draft.inserted.get(nfc(path)) : undefined
    return late === undefined ? r : { id: late, twins: false }
  })
  const repeats = edit.kind === 'add' || edit.kind === 'create' ? edit.repeats : undefined
  return settledTracks(each, tracks, editSlot(edit), repeats)
}

function writeEdit(db: Db, draft: XmlDraft, planned: Planned, now: Date): OpOutcome {
  const op = planned.op as EditOp
  const { edit } = op
  if (idsNamedBy(edit).some((id) => draft.unmade.has(id)))
    return { id: op.id, applied: false, reason: 'stale', notices: [] }
  if (planned.dependent) {
    const decided = editDecided(db, op, edit)
    if (decided) return decided
  }
  const ctx = { now, newPlaylistId: () => freeId(draft) }
  const done = (extra: Partial<OpOutcome> = {}): OpOutcome => ({
    id: op.id,
    applied: true,
    notices: [],
    ...extra,
  })
  const resolved = editTracks(planned, draft)
  const unresolved = { notInCollection: resolved.notInCollection, ambiguous: resolved.ambiguous }
  const rowIds = (refs: number[]): (string | undefined)[] =>
    refs.map((ref) => op.made?.linkIds?.[ref])
  if (edit.kind === 'add') {
    // The plan could not tell whether the playlist already holds these tracks: what comes
    // before in the batch changes it. The answer is the one an add planned alone gets.
    const none = planned.dependent
      ? nothingToAdd(db, op, edit.playlistId, resolved, edit.repeats)
      : null
    if (none) return none
    const { added, already } = addToPlaylist(
      db,
      edit.playlistId,
      resolved.contentIds,
      ctx,
      undefined,
      rowIds(resolved.refs),
      edit.repeats,
      edit.beforeLinkId,
    )
    bumpNode(draft, edit.playlistId)
    return done({ report: { added, already, ...unresolved } })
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
    insertSeparator(
      db,
      edit.playlistId,
      edit.beforeLinkId,
      ctx,
      separatorId(db, op.separator, now),
      op.made?.linkIds?.[0],
    )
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
    if (!edit.tracks) return done({ createdId: created.id })
    let ids = resolved.contentIds
    let refs = resolved.refs
    let separator: string | undefined
    if (ids.includes(SEPARATOR_SLOT)) {
      separator = separatorId(db, op.separator, now) ?? undefined
      if (separator === undefined)
        log.warn(
          "rekordbox: new playlist created without separators: the collection has none and Surco's could not be added",
        )
      const slots = ids.map((_, k) => k)
      const kept = separator
        ? slots
        : withoutBreaks(
            slots,
            (k) => ids[k] === SEPARATOR_SLOT,
            (k) => ids[k],
          )
      ids = kept.map((k) => (ids[k] !== SEPARATOR_SLOT ? ids[k] : (separator as string)))
      refs = kept.map((k) => refs[k])
    }
    const { added, already } = addToPlaylist(
      db,
      created.id,
      ids,
      ctx,
      separator,
      rowIds(refs),
      edit.repeats,
    )
    return done({
      createdId: created.id,
      report: { added, already, ...unresolved },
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
  if (edit.kind === 'sortNodes') {
    sortNodes(db, edit.parentId, edit.ids, ctx)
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

function writeTrack(
  db: Db,
  draft: XmlDraft,
  planned: Planned,
  now: Date,
  xml: string | null,
): OpOutcome {
  const op = planned.op as TrackOp
  const known = planned.track?.entry ?? draft.inserted.get(nfc(op.path))
  if (!known && (op.wanted.length > 0 || op.add) && !insertable(op))
    return {
      id: op.id,
      applied: false,
      notices: [{ code: op.facts ? 'file-missing' : 'not-added', track: op.label }],
    }
  const ctx = { now, newPlaylistId: () => freeId(draft) }
  const work = trackWork(db, xml, op, known, draft.unmade)
  if (work.adds.length === 0 && work.removes.length === 0 && !(op.add && !known))
    return {
      id: op.id,
      applied: !!known || (!op.add && op.wanted.length === 0),
      notices: work.notices,
    }
  const entry = known ?? insertContent(db, op.facts as ContentFacts, { now })
  if (!known) draft.inserted.set(nfc(op.path), entry)
  for (const add of work.adds) {
    let pid = add.playlistId ?? liveRootPlaylist(db, add.name)
    if (pid === undefined) {
      const recordedId = op.made?.playlistIds[add.at] ?? undefined
      refuseXmlOnlyId(db, draft, recordedId)
      pid = createNode(db, 'root', add.name, false, ctx, recordedId).id
      if (draft.xml !== null && !draft.taken.has(hexId(pid)))
        draft.xml = withPlaylistNode(draft.xml, {
          id: pid,
          parentId: 'root',
          attribute: 0,
          timestamp: draft.now,
        })
      draft.taken.add(hexId(pid))
    }
    if (trackPlaylists(db, entry).includes(pid)) continue
    addToPlaylist(db, pid, [entry], ctx, undefined, [op.made?.linkIds[add.at]])
    bumpNode(draft, pid)
  }
  for (const pid of work.removes) {
    removeTrackFromPlaylist(db, pid, entry, ctx)
    bumpNode(draft, pid)
  }
  return {
    id: op.id,
    applied: true,
    notices: work.notices,
    contentId: entry,
    ...(!known && { added: true as const }),
  }
}

function writeOp(
  db: Db,
  draft: XmlDraft,
  planned: Planned,
  now: Date,
  xml: string | null,
): OpOutcome {
  if (planned.op.kind === 'track') return writeTrack(db, draft, planned, now, xml)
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
  if (planned.analysis) {
    const { op, target } = planned.analysis
    const analysisPath = analysisPathOf(target)
    applyAnalysisRow(db, op, analysisPath, { now })
    return { id: op.id, applied: true, notices: [], analysisPath }
  }
  if (planned.op.kind === 'cues') {
    applyCueChanges(db, planned.op.contentId, planned.cues as CueChangeSet, { now })
    if (planned.grid) applyGridBpm(db, planned.op.contentId, planned.grid.bpm, { now })
    // rekordbox reads a track's length off the file when it imports it and never again: the
    // analysis now on today's audio takes the row's length with it, in whole seconds as a
    // repoint writes it.
    const spanMs = planned.waves && waveSpanMs(planned.waves)
    if (spanMs) {
      const stamp = rekordboxStamp(now)
      db.prepare(
        'UPDATE djmdContent SET Length = ?, rb_local_usn = ?, updated_at = ? WHERE ID = ?',
      ).run(Math.floor(spanMs / 1000), takeLocalUsn(db, stamp), stamp, planned.op.contentId)
    }
    return { id: planned.op.id, applied: true, notices: planned.op.notices ?? [] }
  }
  return writeEdit(db, draft, planned, now)
}

function needsNode(planned: Planned): boolean {
  if (
    planned.op.kind === 'cues' ||
    planned.op.kind === 'tags' ||
    planned.op.kind === 'match' ||
    planned.op.kind === 'comment' ||
    planned.op.kind === 'analysis'
  )
    return false
  if (planned.op.kind === 'track') return planned.track?.makes ?? false
  return planned.op.edit.kind === 'create'
}

// Measured with the transfer scenario at 8.000 tracks: 300 new tracks take about 45 ms of
// SQLite and 30 ms more to commit and close, and a playlist of 300 about the same. A cue save
// takes 0,3 ms and its commit up to 1 ms more as the table grows, since the collection is
// encrypted page by page and the saves touch pages all over it. Weighed so, each write stays
// under 100 ms of the main process.
const PER_WRITE = 300
const CUES_WEIGHT = 6

// What an op weighs in a write: one row, and one more per track a playlist edit links.
const weightOf = (op: QueueOp): number => {
  if (op.kind === 'cues') return CUES_WEIGHT
  return 1 + (op.kind === 'edit' && 'tracks' in op.edit ? (op.edit.tracks?.length ?? 0) : 0)
}

// The write is one synchronous SQLite transaction: over a transfer's thousands of ops it held
// Surco still for over a second. A bigger batch goes in several writes, each whole and each
// with every guard of its own, and the app runs between them; another of Surco's rekordbox
// writes may land there, and the next write is worked out on the collection as it then is. A
// write that fails keeps what the earlier ones put in, and says so, for the queue to take
// those ops out; the session copy taken before the first still puts the whole batch back.
export async function applyRekordboxBatch(
  collectionPath: string,
  ops: QueueOp[],
  deps: PlaylistWriteDeps,
): Promise<BatchResult> {
  const limit = deps.perWrite ?? PER_WRITE
  const parts: QueueOp[][] = [[]]
  let weight = 0
  for (const op of ops) {
    const w = weightOf(op)
    if (weight > 0 && weight + w > limit) {
      parts.push([])
      weight = 0
    }
    parts[parts.length - 1].push(op)
    weight += w
  }
  if (parts.length === 1) return applyRekordboxWrite(collectionPath, ops, deps)
  const outcomes: OpOutcome[] = []
  let wrote = false
  // What one write leaves for the next, as inside one write: the ids of the makes it refused,
  // and the stamps it put on playlists, so a later op does not take them for rekordbox's. Only
  // the very stamps a write put on: a change the DJ made in rekordbox before closing it for a
  // later write is his, and that op must still see it.
  const unmade = new Set<string>()
  const own = new Map<string, OwnStamp>()
  const stamped = (id: string, from: number, to: number) => {
    const last = own.get(id)
    own.set(id, { from: last?.to === from ? [...last.from, from] : [from], to })
  }
  for (const [i, part] of parts.entries()) {
    if (i > 0) await (deps.pause ?? nextTurn)()
    const result = await applyRekordboxWrite(
      collectionPath,
      part.map((op) => withOwnStamps(op, own)),
      deps,
      unmade,
      stamped,
    )
    if (!result.ok)
      return outcomes.length > 0
        ? { ...result, written: outcomes, stamped: Object.fromEntries(own) }
        : result
    outcomes.push(...result.outcomes)
    wrote ||= result.wrote
    for (const [k, op] of part.entries())
      if (!result.outcomes[k].applied) for (const id of madePlaylistIds(op)) unmade.add(id)
  }
  return { ok: true, wrote, outcomes, stamped: Object.fromEntries(own) }
}

const withOwnStamps = (op: QueueOp, own: Map<string, OwnStamp>): QueueOp => {
  if (own.size === 0 || !('stamps' in op)) return op
  const stamps = { ...op.stamps }
  for (const [id, stamp] of Object.entries(stamps)) {
    const moved = own.get(id)
    if (moved?.from.includes(stamp)) stamps[id] = moved.to
  }
  return { ...op, stamps }
}

async function applyRekordboxWrite(
  collectionPath: string,
  ops: QueueOp[],
  deps: PlaylistWriteDeps,
  unmade: ReadonlySet<string> = new Set(),
  stamped?: (id: string, from: number, to: number) => void,
): Promise<BatchResult> {
  if (!collectionPath) return { ok: false, reason: 'unreadable' }
  const xmlPath = playlistXmlPath(collectionPath)
  const shareDir = rekordboxShareDir(collectionPath)
  const hasXml = existsSync(xmlPath)
  // Asked before anything opens the collection, which may fold its -wal into it.
  const copied = new Set([collectionPath, xmlPath].filter(keepsCopyOf))
  const outcomes = new Map<string, OpOutcome>()
  const planned: Planned[] = []
  let dependent = new Set<string>()
  const pause = deps.pause ?? nextTurn
  const key = await rekordboxRawKey(collectionPath).catch(() => undefined)
  const probe = openRekordboxDb(collectionPath, { readonly: true, key })
  if (!probe) return { ok: false, reason: 'unreadable' }
  const probeFinder = lazyTrackFinder(probe)
  try {
    const current = hasXml ? await readFile(xmlPath, 'utf8') : null
    // An op refused before the write changes nothing a later op names, so what waited only for
    // it is planned again on its own: a batch left with nothing to write must not ask the DJ to
    // close rekordbox. A refused make still binds what names its id (unmade).
    let refused = new Set<string>()
    for (;;) {
      dependent = dependentOps(
        ops.filter((op) => !refused.has(op.id)),
        parentsInCollection(probe),
        (name) => (name === '' ? undefined : liveRootPlaylist(probe, name)),
      )
      outcomes.clear()
      planned.length = 0
      for (const [i, op] of ops.entries()) {
        if (i > 0 && i % OPS_PER_PAUSE === 0) await pause()
        const plan = planOp(probe, current, op, deps, shareDir, dependent.has(op.id), probeFinder)
        if ('outcome' in plan) outcomes.set(op.id, plan.outcome)
        else planned.push(plan)
      }
      const now = new Set(
        ops.flatMap((op) =>
          outcomes.get(op.id)?.applied === false && madePlaylistIds(op).length === 0 ? [op.id] : [],
        ),
      )
      if (now.size === refused.size) break
      refused = now
    }
  } finally {
    probe.close()
  }
  const inOrder = (): OpOutcome[] => ops.map((op) => outcomes.get(op.id) as OpOutcome)
  // Drawn while rekordbox may still be open, so the DJ is not asked to close it for a decode. A
  // save with no wave to write is refused whole: rekordbox would keep cues and grid on today's
  // audio under the old audio's wave.
  for (const p of [...planned]) {
    if (p.op.kind !== 'cues' || !p.op.relocated || !p.anlz) continue
    const waves = (await deps.waves?.(p.op.path)) ?? null
    if (waves) {
      p.waves = waves
      continue
    }
    log.warn(`rekordbox cues: no waveform of today's audio for ${p.op.contentId}, save refused`)
    planned.splice(planned.indexOf(p), 1)
    outcomes.set(p.op.id, {
      id: p.op.id,
      applied: false,
      reason: 'write-failed',
      notices: [{ code: 'cues-no-wave', track: p.op.label }],
    })
  }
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
      if (!copied.has(path)) await writeBackup(path, backupOf(path, 'backup'))
    }
    if (hasXml) xml = await readFile(xmlPath, 'utf8')
  } catch (err) {
    return { ok: false, reason: isReadOnly(err) ? 'read-only' : 'backup-failed' }
  }

  if (await isRekordboxRunning()) return { ok: false, reason: 'rekordbox-running' }

  const db = openRekordboxDb(collectionPath, { key })
  if (!db) return { ok: false, reason: 'unreadable' }
  const stillPlanned: Planned[] = []
  const finder = lazyTrackFinder(db)
  for (const [i, p] of planned.entries()) {
    if (i > 0 && i % OPS_PER_PAUSE === 0) await pause()
    if (deps.stillQueued && !deps.stillQueued(p.op.id)) {
      outcomes.set(p.op.id, { id: p.op.id, applied: false, reason: 'cancelled', notices: [] })
      continue
    }
    if (p.op.kind !== 'edit') {
      const again = planOp(
        db,
        xml,
        p.op,
        deps,
        shareDir,
        dependent.has(p.op.id),
        finder,
        p.waves && waveSpanMs(p.waves),
      )
      if ('outcome' in again) outcomes.set(p.op.id, again.outcome)
      else stillPlanned.push(p.waves ? { ...again, waves: p.waves } : again)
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
    unmade: new Set(unmade),
    inserted: new Map<string, string>(),
  }
  let xmlWritten = false
  let anyApplied = false
  const anlzFiles: string[] = []
  // Each analysis's files go in before the transaction, like the grid's, and come out again on
  // their own when that one operation fails, so the rest of the batch still goes through.
  const created: CreationLog = []
  const toWrite = new Map<string, Planned>()
  for (const p of stillPlanned) {
    if (!p.analysis || p.analysis.adopt) {
      toWrite.set(p.op.id, p)
      continue
    }
    const { op, target } = p.analysis
    try {
      await writeAnalysisFiles(op.dir, target, created, op.id)
      toWrite.set(p.op.id, p)
    } catch (err) {
      log.warn(`rekordbox analysis for ${op.contentId} could not be written: ${String(err)}`)
      await removeAnalysisFiles(created, op.id)
      outcomes.set(op.id, { id: op.id, applied: false, reason: 'write-failed', notices: [] })
    }
  }
  try {
    for (const p of toWrite.values()) {
      if (p.grid && p.anlz) await writeGridFiles(p.anlz, p.grid, anlzFiles)
      if (p.waves && p.anlz) await writeWaveFiles(p.anlz, p.waves, anlzFiles, p.phrases)
    }
    db.exec('BEGIN')
    for (const op of ops) {
      const p = toWrite.get(op.id)
      // A make refused before the write binds only what comes after it in the queue: an op
      // queued before it cannot have meant the playlist it would have made.
      if (!p) {
        if (outcomes.get(op.id)?.applied === false)
          for (const id of madePlaylistIds(op)) draft.unmade.add(id)
        continue
      }
      const saved = {
        xml: draft.xml,
        taken: draft.taken.size,
        unmade: draft.unmade.size,
        inserted: draft.inserted.size,
      }
      db.exec('SAVEPOINT surco_op')
      try {
        const outcome = writeOp(db, draft, p, now, xml)
        if (!outcome.applied) for (const id of madePlaylistIds(p.op)) draft.unmade.add(id)
        outcomes.set(p.op.id, outcome)
        if (outcome.applied) anyApplied = true
        db.exec('RELEASE surco_op')
      } catch (err) {
        const refused = err instanceof EditRefused
        if (!refused && p.op.kind !== 'analysis') throw err
        db.exec('ROLLBACK TO surco_op')
        db.exec('RELEASE surco_op')
        draft.xml = saved.xml
        keepFirst(draft.taken, saved.taken)
        keepFirst(draft.unmade, saved.unmade)
        keepFirst(draft.inserted, saved.inserted)
        for (const id of madePlaylistIds(p.op)) draft.unmade.add(id)
        if (p.op.kind === 'analysis') {
          if (!refused) log.warn(`rekordbox analysis row ${p.op.contentId} failed: ${String(err)}`)
          await removeAnalysisFiles(created, p.op.id)
        }
        const reason = refused ? err.reason : 'write-failed'
        outcomes.set(p.op.id, { id: p.op.id, applied: false, reason, notices: [] })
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
    const left = xmlWritten && !(await restoreFile(xmlPath)) ? [xmlPath] : []
    const lost = !known && !(await restoreCollection(collectionPath))
    await removeAnalysisFiles(created)
    left.push(...(await restoreGridFiles(anlzFiles)))
    if (lost || left.length > 0)
      return {
        ok: false,
        reason: 'write-unknown',
        broke: [{ store: 'library', files: toUndo(collectionPath, lost, left, created) }],
      }
    if (isReadOnly(err)) return { ok: false, reason: 'read-only' }
    log.warn(`rekordbox batch failed: ${String(err)}`)
    return { ok: false, reason: 'write-failed' }
  }
  db.close()
  if (stamped && xmlWritten && xml !== null && draft.xml !== null) {
    const was = nodeTimestamps(xml)
    for (const [id, stamp] of Object.entries(nodeTimestamps(draft.xml)))
      if (was[id] !== undefined && was[id] !== stamp) stamped(id, was[id], stamp)
  }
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
  if (!result.ok)
    return { applied: false, reason: result.reason, ...(result.broke && { broke: result.broke }) }
  return editResultOfOutcome(result.outcomes[0])
}
