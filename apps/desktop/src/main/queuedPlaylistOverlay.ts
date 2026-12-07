import { movedEntries, reorderedEntries } from '../shared/playlistOrder'
import { editedTree } from '../shared/playlistTree'
import { isQueuedId, queuedLinkId, queuedPlaylistId } from '../shared/queuedIds'
import { settleSeparators } from '../shared/separatorRefs'
import type { RekordboxPlaylistEdit, SourceNode, SourcePlaylistEntry } from '../shared/types'
import { type EditOp, opRank, type QueueOp } from './rekordboxQueueOps'

// What the library will hold once the edits waiting in a program's queue are written, as
// pure functions over what the library holds now. They replay the edits the way the writer
// applies them (rekordboxPlaylistWrite.ts), so the list shows what will be written, and each
// edit the writer would refuse is left out here too.

// The rows a track-bearing edit brings, one slot per track of the edit (null where the
// collection does not have it); an insertSeparator has one slot, the separator.
export type RowsOf = (op: EditOp) => (SourcePlaylistEntry | null)[]

const KINDS_WITH_ROWS: ReadonlySet<RekordboxPlaylistEdit['kind']> = new Set([
  'add',
  'create',
  'insertSeparator',
])

export const bringsRows = (op: EditOp): boolean =>
  KINDS_WITH_ROWS.has(op.edit.kind) &&
  (op.edit.kind !== 'create' || (op.edit.tracks?.length ?? 0) > 0)

// Sorted by the writer's own rank, which keeps the order of the queue within a rank.
export function queuedEdits(ops: readonly QueueOp[]): EditOp[] {
  const edits = ops.filter((op): op is EditOp => op.kind === 'edit')
  return edits.length === 0 ? edits : [...edits].sort((a, b) => opRank(a) - opRank(b))
}

// The playlists whose tracks an edit changes: the ones a count in the tree or a membership
// answer can change for.
export function playlistsWithNewTracks(edits: readonly EditOp[]): string[] {
  const ids = new Set<string>()
  for (const { id, edit } of edits) {
    if (edit.kind === 'add' || edit.kind === 'remove') ids.add(edit.playlistId)
    else if (edit.kind === 'create' && edit.tracks?.length) ids.add(queuedPlaylistId(id))
  }
  return [...ids]
}

interface Item {
  ref: number
  entry: SourcePlaylistEntry
}

// Which of an edit's tracks reach the playlist: a track is in once, the separator every time
// it is listed but never at an edge or twice in a row (resolveTracks and addToPlaylist).
function newRows(
  op: EditOp,
  tracks: number,
  rows: readonly SourcePlaylistEntry[],
  rowsOf: RowsOf,
): SourcePlaylistEntry[] {
  const slots = rowsOf(op)
  const seen = new Set<string>()
  const items: Item[] = []
  for (let ref = 0; ref < tracks; ref++) {
    const entry = slots[ref]
    if (!entry) continue
    if (!entry.separator) {
      const key = entry.contentId ?? `path:${entry.path}`
      if (seen.has(key)) continue
      seen.add(key)
    }
    items.push({ ref, entry })
  }
  const held = new Set(rows.flatMap((r) => (r.contentId ? [r.contentId] : [])))
  return settleSeparators(items, (i) => i.entry.separator)
    .filter(({ entry }) => entry.separator || !entry.contentId || !held.has(entry.contentId))
    .map(({ ref, entry }) => ({ ...entry, linkId: queuedLinkId(op.id, ref) }))
}

const known = (rows: readonly SourcePlaylistEntry[], ids: readonly string[]): boolean => {
  const links = new Set(rows.map((r) => r.linkId))
  return ids.every((id) => links.has(id))
}

function removed(rows: SourcePlaylistEntry[], linkIds: string[]): SourcePlaylistEntry[] {
  if (!known(rows, linkIds)) return rows
  const named = new Set(linkIds)
  const tracks = new Set(
    rows.flatMap((r) =>
      r.linkId && named.has(r.linkId) && !r.separator && r.contentId ? [r.contentId] : [],
    ),
  )
  return rows.filter(
    (r) =>
      !(r.linkId && named.has(r.linkId)) &&
      !(!r.separator && r.contentId && tracks.has(r.contentId)),
  )
}

export function overlaidEntries(
  base: SourcePlaylistEntry[],
  playlistId: string,
  edits: readonly EditOp[],
  rowsOf: RowsOf,
): SourcePlaylistEntry[] {
  let rows = isQueuedId(playlistId) ? [] : base
  for (const op of edits) {
    const { edit } = op
    if (edit.kind === 'create') {
      if (edit.tracks?.length && queuedPlaylistId(op.id) === playlistId)
        rows = [...rows, ...newRows(op, edit.tracks.length, rows, rowsOf)]
      continue
    }
    if (!('playlistId' in edit) || edit.playlistId !== playlistId) continue
    if (edit.kind === 'add') {
      const added = newRows(op, edit.tracks.length, rows, rowsOf)
      if (added.length > 0) rows = [...rows, ...added]
    } else if (edit.kind === 'remove') {
      rows = removed(rows, edit.linkIds)
    } else if (edit.kind === 'move') {
      const named = edit.beforeLinkId === null ? edit.linkIds : [...edit.linkIds, edit.beforeLinkId]
      if (known(rows, named)) rows = movedEntries(rows, edit.linkIds, edit.beforeLinkId)
    } else if (edit.kind === 'reorder') {
      if (known(rows, edit.linkIds) && new Set(edit.linkIds).size === edit.linkIds.length)
        rows = reorderedEntries(rows, edit.linkIds)
    } else if (edit.kind === 'insertSeparator') {
      const separator = rowsOf(op)[0]
      const at = rows.findIndex((r) => r.linkId === edit.beforeLinkId)
      if (separator && at !== -1)
        rows = [
          ...rows.slice(0, at),
          { ...separator, linkId: queuedLinkId(op.id, 0) },
          ...rows.slice(at),
        ]
    }
  }
  return rows
}

const distinctTracks = (rows: readonly SourcePlaylistEntry[]): number =>
  new Set(rows.flatMap((r) => (!r.separator && r.contentId ? [r.contentId] : []))).size

function recounted(nodes: SourceNode[], counts: ReadonlyMap<string, number>): SourceNode[] {
  return nodes.map((node) => {
    if (node.kind === 'folder') {
      const children = recounted(node.children ?? [], counts)
      return { ...node, children, count: children.length }
    }
    const count = counts.get(node.id)
    return count === undefined ? node : { ...node, count }
  })
}

// `entriesOf` gives the playlist as it will read (overlaidEntries), asked only for the
// playlists the queue adds tracks to or takes them from.
export function overlaidTree(
  base: SourceNode[],
  edits: readonly EditOp[],
  entriesOf: (playlistId: string) => readonly SourcePlaylistEntry[],
): SourceNode[] {
  let tree = base
  for (const op of edits) {
    const { kind } = op.edit
    if (kind !== 'create' && kind !== 'rename' && kind !== 'delete' && kind !== 'moveNode') continue
    if (kind === 'rename' && op.edit.name.trim() === '') continue
    if (kind === 'create' && op.edit.name.trim() === '') continue
    tree = editedTree(tree, op.edit, { createdId: queuedPlaylistId(op.id) }) ?? tree
  }
  const touched = playlistsWithNewTracks(edits)
  if (tree === base && touched.length === 0) return base
  return recounted(tree, new Map(touched.map((id) => [id, distinctTracks(entriesOf(id))])))
}

const keyOf = (path: string): string => path.normalize('NFC')

// A row is the same track as an asked file when they share a collection entry, which is how
// the library's own membership read matches (a symlinked music folder, a twin spelling), or,
// failing that, the same file name.
const identities = (rows: readonly SourcePlaylistEntry[]): Set<string> =>
  new Set(
    rows.flatMap((r) =>
      r.separator
        ? []
        : [
            ...(r.path ? [`path:${keyOf(r.path)}`] : []),
            ...(r.contentId ? [`id:${r.contentId}`] : []),
          ],
    ),
  )

const askedIdentities = (path: string, idOf: ReadonlyMap<string, string>): string[] => {
  const id = idOf.get(path)
  return [`path:${keyOf(path)}`, ...(id ? [`id:${id}`] : [])]
}

// Which playlists each asked file is in, from what the library says: a playlist the queue
// puts the file in is added, one it takes it out of or deletes is dropped.
export function overlaidMembership(
  base: Record<string, string[]>,
  paths: readonly string[],
  playlists: ReadonlyMap<
    string,
    { before: readonly SourcePlaylistEntry[]; after: readonly SourcePlaylistEntry[] }
  >,
  gone: ReadonlySet<string>,
  idOf: ReadonlyMap<string, string> = new Map(),
): Record<string, string[]> {
  if (playlists.size === 0 && gone.size === 0) return base
  const seen = new Map(
    [...playlists].map(([id, { before, after }]) => [
      id,
      { before: identities(before), after: identities(after) },
    ]),
  )
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const asked = askedIdentities(path, idOf)
    const has = (set: Set<string>): boolean => asked.some((k) => set.has(k))
    const held = (base[path] ?? []).filter((id) => {
      const s = seen.get(id)
      return !gone.has(id) && !(s && has(s.before) && !has(s.after))
    })
    const added = [...seen].flatMap(([id, s]) =>
      has(s.after) && !has(s.before) && !gone.has(id) && !held.includes(id) ? [id] : [],
    )
    const all = [...held, ...added]
    if (all.length > 0 || path in base) out[path] = all
  }
  return out
}
