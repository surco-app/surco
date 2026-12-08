import { existsSync, readFileSync } from 'node:fs'
import type { SourceNode } from '../shared/types'
import { reservedPlaylistIds } from './queueMade'
import { playlistsNamed, type ReplayInput, type ReplayNode, type Resolved } from './queueReplay'
import { type ContentFacts, storedShape } from './rekordboxContentAdd'
import type { FindOptions, openRekordboxDb } from './rekordboxDb'
import { hexId, nodeTimestamps, playlistXmlPath, xmlNodeIds } from './rekordboxMasterXml'
import {
  links,
  type Resolution,
  resolveEach,
  separatorUses,
  surcoSeparatorAt,
} from './rekordboxPlaylistEdit'
import { CLOUD_SYNCED, IS_SEPARATOR, readRekordboxTree, SMART } from './rekordboxPlaylists'
import type { QueueOp } from './rekordboxQueueOps'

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
    playlistsNamed(ops, tree).map((id) => [
      id,
      links(db, id).map((l) => ({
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
