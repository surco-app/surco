import { existsSync, readFileSync, realpathSync } from 'node:fs'
import type { SourceNode, SourcePlaylistEntry } from '../shared/types'
import { reservedPlaylistIds } from './queueMade'
import {
  membershipAfter,
  playlistsNamed,
  type ReplayInput,
  type ReplayNode,
  type ReplayResult,
  type Resolved,
  replayQueue,
  waitingEntry,
} from './queueReplay'
import { collectionMemo, stampOf, withCollection } from './rekordboxCollection'
import { type ContentFacts, storedShape } from './rekordboxContentAdd'
import {
  type FindOptions,
  isAmbiguous,
  type openRekordboxDb,
  rekordboxShareDir,
} from './rekordboxDb'
import { hexId, nodeTimestamps, playlistXmlPath, xmlNodeIds } from './rekordboxMasterXml'
import {
  linksOf,
  type Resolution,
  resolveEach,
  separatorUses,
  surcoSeparatorAt,
} from './rekordboxPlaylistEdit'
import { type MembershipSnapshot, membershipSnapshot } from './rekordboxMembership'
import {
  CLOUD_SYNCED,
  IS_SEPARATOR,
  readEntriesOfContent,
  readRekordboxPlaylistWithPreview,
  readRekordboxTree,
  SMART,
} from './rekordboxPlaylists'
import type { QueueOp, TrackOp } from './rekordboxQueueOps'

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

interface PlaylistRow {
  ID: string
  Name: string
  Attribute: number
  ParentID: string
}

// An id that resolved wins over a twin seen on an earlier path, as in settledTracks.
const resolved = (r: Resolution): Resolved => (r.id ? { entry: r.id } : r.twins ? 'twins' : null)

const recordedRows = (ops: readonly QueueOp[]): string[] =>
  ops.flatMap((op) => (op.kind === 'edit' || op.kind === 'track' ? (op.made?.linkIds ?? []) : []))

function ids(nodes: readonly SourceNode[], into = new Map<string, SourceNode>()) {
  for (const node of nodes) {
    into.set(node.id, node)
    ids(node.children ?? [], into)
  }
  return into
}

// The tree as read, with every live node it leaves out put back among its siblings in the
// order the writer keeps them (liveChildren), for the replay to place moves around them.
function treeWithUnshown(db: Db): ReplayNode[] {
  const tree = readRekordboxTree(db)
  const shown = ids(tree)
  const rows = db
    .prepare(
      `SELECT ID, Name, Attribute, ParentID FROM djmdPlaylist
        WHERE coalesce(rb_local_deleted, 0) = 0 ORDER BY Seq, ID`,
    )
    .all() as PlaylistRow[]
  if (rows.length === shown.size) return tree
  const byParent = new Map<string, PlaylistRow[]>()
  for (const r of rows)
    byParent.set(String(r.ParentID), [...(byParent.get(String(r.ParentID)) ?? []), r])
  const build = (parent: string): ReplayNode[] =>
    (byParent.get(parent) ?? []).map((r): ReplayNode => {
      const node = shown.get(String(r.ID))
      if (node?.kind === 'folder') return { ...node, children: build(node.id) }
      if (node) return node
      return {
        id: String(r.ID),
        name: r.Name,
        kind: 'playlist',
        smart: true,
        unshown: r.Attribute === SMART ? 'list' : 'other',
      }
    })
  return build('root')
}

// Everything the replay needs, from one handle. The caller holds a read transaction around it.
export function loadReplayInput(
  db: Db,
  collectionPath: string,
  ops: readonly QueueOp[],
  find: FindOptions,
  exists: (path: string) => boolean = existsSync,
): ReplayInput {
  const xmlPath = playlistXmlPath(collectionPath)
  const xml = existsSync(xmlPath) ? readFileSync(xmlPath, 'utf8') : null
  const xmlIds = xml === null ? new Set<string>() : xmlNodeIds(xml)
  const tree = treeWithUnshown(db)
  const rows = new Map(
    [...linksOf(db, playlistsNamed(ops, tree))].map(([id, held]) => [
      id,
      held.map((l) => ({
        linkId: String(l.ID),
        entry: String(l.ContentID),
        separator: l.sep === 1,
        live: l.live === 1,
      })),
    ]),
  )
  const refs = new Map<string, Resolved[]>()
  const tracks = new Map<string, { entry: Resolved; fileThere: boolean; blank?: true }>()
  const shape = db.prepare(
    `SELECT ${IS_SEPARATOR} AS blank FROM (SELECT ? AS Length, ? AS Title) c`,
  )
  const readsBlank = (facts: ContentFacts): boolean => {
    const { Title, Length } = storedShape(facts)
    return (shape.get(Length, Title) as { blank: number }).blank === 1
  }
  for (const op of ops) {
    if (op.kind === 'edit') {
      const { edit } = op
      const named = edit.kind === 'add' || edit.kind === 'create' ? edit.tracks : undefined
      if (named) refs.set(op.id, resolveEach(db, named, find).map(resolved))
    } else if (op.kind === 'track') {
      const [entry] = resolveEach(db, [{ contentId: op.contentId, paths: [op.path] }], find)
      tracks.set(op.id, {
        entry: resolved(entry),
        fileThere: exists(op.path),
        ...(op.facts && readsBlank(op.facts) && { blank: true as const }),
      })
    }
  }
  const rowHome = db.prepare('SELECT PlaylistID FROM djmdSongPlaylist WHERE ID = ?')
  const linkHomes = new Map<string, string>()
  for (const id of recordedRows(ops)) {
    const home = rowHome.get(id) as { PlaylistID: string } | undefined
    if (home) linkHomes.set(id, String(home.PlaylistID))
  }
  const playlistRow = db.prepare('SELECT Name, Attribute FROM djmdPlaylist WHERE ID = ?')
  const row = (id: string) => playlistRow.get(id) as { Name: string; Attribute: number } | undefined
  const inTree = ids(tree)
  const taken = new Set(
    reservedPlaylistIds(ops).filter((id) => {
      const held = row(id)
      if (!held) return xmlIds.has(hexId(id))
      return !inTree.has(id) || held.Attribute === CLOUD_SYNCED
    }),
  )
  const names = new Map<string, string>()
  for (const op of ops)
    if (op.kind === 'edit')
      for (const id of Object.keys(op.stamps)) {
        const held = row(id)
        if (held) names.set(id, held.Name)
      }
  const surco = ops.find((op) => op.kind === 'edit' && op.separator)
  const surcoPath = surco?.kind === 'edit' ? (surco.separator?.path ?? null) : null
  const surcoSeparator = surcoPath === null ? null : surcoSeparatorAt(db, surcoPath)
  const blank = db.prepare(`SELECT ${IS_SEPARATOR} AS blank FROM djmdContent c WHERE c.ID = ?`)
  return {
    tree,
    rows,
    stamps: xml === null ? null : nodeTimestamps(xml),
    refs,
    tracks,
    separators: separatorUses(db),
    surcoSeparator,
    separatorBlank:
      surcoSeparator !== null && (blank.get(surcoSeparator) as { blank: number }).blank === 1,
    separatorFile: surcoPath !== null && exists(surcoPath),
    linkHomes,
    taken,
    names,
  }
}

export type QueueAsk =
  | { kind: 'tree' }
  | { kind: 'playlist'; id: string }
  | { kind: 'membership'; paths: string[] }

export interface QueueViewArg {
  ops: QueueOp[]
  revision: number
  ask: QueueAsk
}

export type QueueViewAnswer = SourceNode[] | SourcePlaylistEntry[] | Record<string, string[]>

interface Replayed {
  stamp: string
  input: ReplayInput
  result: ReplayResult
  // The file and the track op of every entry the queue adds to the collection.
  waiting: Map<string, { path: string; op?: TrackOp }>
}

const FIND: FindOptions = { realPath: (p: string) => realpathSync(p) }

function waitingOf(ops: readonly QueueOp[]): Replayed['waiting'] {
  const waiting: Replayed['waiting'] = new Map()
  for (const op of ops) {
    if (op.kind === 'edit' && op.separator)
      waiting.set(waitingEntry(op.separator.path), { path: op.separator.path })
    if (op.kind === 'track') waiting.set(waitingEntry(op.path), { path: op.path, op })
  }
  return waiting
}

// A row for a file rekordbox does not have yet: what the conversion knows of it, and no
// collection entry, so nothing reads analysis or a cover rekordbox has not made.
function waitingRow(path: string, op: TrackOp | undefined, linkId: string): SourcePlaylistEntry {
  const meta = op?.meta ?? op?.facts?.meta
  const title = op?.facts ? storedShape(op.facts).Title : (meta?.title ?? '')
  return {
    path,
    separator: false,
    meta: {},
    linkId,
    preview: {
      title,
      artist: meta?.artist ?? '',
      durationSec: op?.facts?.durationSec ?? 0,
      cues: [],
    },
  }
}

function find(nodes: readonly SourceNode[], id: string): SourceNode | undefined {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = find(node.children ?? [], id)
    if (inside) return inside
  }
  return undefined
}

function playlistOf(db: Db, path: string, view: Replayed, id: string): SourcePlaylistEntry[] {
  const share = rekordboxShareDir(path)
  const plain = () => readRekordboxPlaylistWithPreview(db, share, id)
  const { result } = view
  if (result.gone.has(id)) return []
  const rows = result.rows.get(id)
  if (!rows || find(result.tree, id)?.smart) return plain()
  const live = rows.filter((r) => r.live)
  const had = new Map(plain().map((e) => [e.linkId, e]))
  const brought = [
    ...new Set(
      live.filter((r) => !had.has(r.linkId) && !view.waiting.has(r.entry)).map((r) => r.entry),
    ),
  ]
  const byEntry = new Map(readEntriesOfContent(db, share, brought).map((e) => [e.contentId, e]))
  return live.flatMap((r): SourcePlaylistEntry[] => {
    const kept = had.get(r.linkId)
    if (kept) return [kept]
    const waiting = view.waiting.get(r.entry)
    if (waiting && r.separator)
      return [{ path: waiting.path, separator: true, meta: {}, linkId: r.linkId }]
    if (waiting) return [waitingRow(waiting.path, waiting.op, r.linkId)]
    const entry = byEntry.get(r.entry)
    if (entry && r.separator)
      return [
        {
          path: entry.path,
          separator: true,
          meta: {},
          contentId: entry.contentId,
          linkId: r.linkId,
        },
      ]
    return entry ? [{ ...entry, linkId: r.linkId }] : []
  })
}

function membershipOf(
  snapshot: MembershipSnapshot | null,
  view: Replayed,
  paths: string[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const match = snapshot?.trackOf(path, { ...FIND, quiet: true }) ?? null
    let entry: string | undefined
    if (match && !isAmbiguous(match)) entry = match.id
    else if (match === null) {
      const waiting = view.waiting.get(waitingEntry(path))
      const resolved = waiting?.op && view.input.tracks.get(waiting.op.id)?.entry
      if (waiting?.op)
        entry = resolved && resolved !== 'twins' ? resolved.entry : waitingEntry(path)
    }
    if (entry === undefined) continue
    out[path] = membershipAfter(entry, snapshot?.playlistsOf.get(entry) ?? [], view.result)
  }
  return out
}

const emptyFor = (ask: QueueAsk): QueueViewAnswer => (ask.kind === 'membership' ? {} : [])

// The library as the queue will leave it, replayed once per state of the collection, of its
// XML and of the queue: the tree, the open playlist and the playlists field are asked one after
// another, and all three answer from the same replay.
export function createQueueView(
  load: typeof loadReplayInput = loadReplayInput,
  snapshot: (path: string, key?: string) => MembershipSnapshot | null = collectionMemo(
    membershipSnapshot,
  ),
): (path: string, key: string | undefined, arg: QueueViewArg) => QueueViewAnswer {
  let held: Replayed | null = null
  return (path, key, { ops, revision, ask }) =>
    withCollection(
      path,
      (db) => {
        db.exec('BEGIN')
        try {
          const stamp = [path, stampOf(path), stampOf(playlistXmlPath(path)), revision].join('|')
          if (held?.stamp !== stamp) {
            const input = load(db, path, ops, FIND)
            held = { stamp, input, result: replayQueue(input, ops), waiting: waitingOf(ops) }
          }
          if (ask.kind === 'tree') return held.result.tree
          if (ask.kind === 'playlist') return playlistOf(db, path, held, ask.id)
          return membershipOf(snapshot(path, key), held, ask.paths)
        } finally {
          db.exec('COMMIT')
        }
      },
      emptyFor(ask),
      key,
    )
}
