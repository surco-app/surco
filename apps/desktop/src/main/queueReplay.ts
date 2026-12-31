import { moveBefore, reorderedEntries } from '../shared/playlistOrder'
import { editedTree, subtreeIds } from '../shared/playlistTree'
import { settleSeparators, withoutBreaks } from '../shared/separatorRefs'
import { trackChange } from '../shared/trackChange'
import type {
  PlaylistTrackRef,
  RekordboxEditRefusal,
  RekordboxPlaylistEdit,
  RekordboxQueueNotice,
  SourceNode,
} from '../shared/types'
import { idsNamedBy, madePlaylistIds } from './queueMade'
import type { EditOp, QueueOp, TrackOp } from './rekordboxQueueOps'

// The library as it will be once the rekordbox queue is written, as a pure function of the
// library as read and the ops in queue order. Every rule is the writer's
// (rekordboxPlaylistWrite.ts and rekordboxPlaylistEdit.ts) decided at the op's place, so the
// list, the tree and the playlists field show what will be written and nothing the writer
// would refuse.

const nfc = (path: string): string => path.normalize('NFC')

export const waitingEntry = (path: string): string => `path:${nfc(path)}`

export interface ReplayRow {
  linkId: string
  entry: string
  separator: boolean
  live: boolean
}

export type Resolved = { entry: string } | 'twins' | null

// A live node the tree leaves out, a smart list Surco cannot read ('list') or a node of a kind it
// does not list ('other'), kept among its siblings: the writer still counts it there, names it
// as a place to move to, and renames or deletes a smart list. Never shown.
export type ReplayNode = SourceNode & { unshown?: 'list' | 'other'; children?: ReplayNode[] }

export interface ReplayInput {
  tree: ReplayNode[]
  rows: ReadonlyMap<string, ReplayRow[]>
  stamps: Readonly<Record<string, number>> | null
  refs: ReadonlyMap<string, Resolved[]>
  // blank: the entry the op would add reads as a separator (IS_SEPARATOR), a second or two with
  // no title, so rekordbox counts it as none.
  tracks: ReadonlyMap<string, { entry: Resolved; fileThere: boolean; blank?: true }>
  // separatorContent: every separator some playlist links, with its number of links. The writer
  // takes the one linked most as it stands at each op's place, so the counts move with the replay.
  separators: ReadonlyMap<string, number>
  // separatorFor: Surco's own separator, found by its file, for an op that brings it while no
  // playlist links a separator.
  surcoSeparator: string | null
  // Whether surcoSeparator reads as one by what it is (IS_SEPARATOR): once the DJ gives it a
  // title it counts as a track.
  separatorBlank: boolean
  // Whether Surco's separator file is on disk, so it can join the collection when it has none.
  separatorFile: boolean
  linkHomes: ReadonlyMap<string, string>
  // Recorded playlist ids the writer finds held by something no create of the queue made: a node
  // only the XML has, a soft-deleted row, or a cloud-synced playlist (refuseXmlOnlyId,
  // createNode). A make under one is refused.
  taken: ReadonlySet<string>
  // playlistName: the name the library gives each playlist an op's stamps name, shown or not, for
  // the notice of a stale edit.
  names: ReadonlyMap<string, string>
}

export interface ReplayOutcome {
  applied: boolean
  reason?: RekordboxEditRefusal
  notices: RekordboxQueueNotice[]
}

export interface ReplayResult {
  tree: SourceNode[]
  rows: Map<string, ReplayRow[]>
  gone: Set<string>
  outcomes: Map<string, ReplayOutcome>
}

interface State {
  tree: ReplayNode[]
  rows: Map<string, ReplayRow[]>
  gone: Set<string>
  made: Set<string>
  touched: Set<string>
  // XmlDraft.unmade: the recorded playlist id of every make refused so far.
  unmade: Set<string>
  // XmlDraft.inserted: the NFC path of each file a track op added to the collection.
  inserted: Map<string, string>
  // The playlist each recorded row id is in, for rowAlreadyThere.
  homes: Map<string, string>
  // The waiting entry of Surco's separator once an op added it.
  surcoSeparator: string | null
  // The links of each separator, as separatorContent counts them.
  uses: Map<string, number>
}

const fork = (s: State): State => ({
  ...s,
  rows: new Map(s.rows),
  gone: new Set(s.gone),
  made: new Set(s.made),
  touched: new Set(s.touched),
  unmade: new Set(s.unmade),
  inserted: new Map(s.inserted),
  homes: new Map(s.homes),
  uses: new Map(s.uses),
})

// An EditRefused of the writer: the op's savepoint is rolled back, so nothing of it stays.
class Refused {
  constructor(readonly reason: RekordboxEditRefusal) {}
}

const applied = (notices: RekordboxQueueNotice[] = []): ReplayOutcome => ({
  applied: true,
  notices,
})
const refused = (
  reason: RekordboxEditRefusal | undefined,
  notices: RekordboxQueueNotice[] = [],
): ReplayOutcome => (reason ? { applied: false, reason, notices } : { applied: false, notices })

interface Located {
  node: SourceNode
  parentId: string
}

function locate(nodes: readonly SourceNode[], id: string, parentId = 'root'): Located | undefined {
  for (const node of nodes) {
    if (node.id === id) return { node, parentId }
    const inside = locate(node.children ?? [], id, node.id)
    if (inside) return inside
  }
  return undefined
}

// nodeAttribute 0: a plain playlist, cloud-synced ones included; a smart list holds no links.
const isPlain = (s: State, id: string): boolean => {
  const node = locate(s.tree, id)?.node
  return node?.kind === 'playlist' && !node.smart
}
const isFolder = (s: State, id: string): boolean => locate(s.tree, id)?.node.kind === 'folder'

const rowsOf = (s: State, id: string): ReplayRow[] => s.rows.get(id) ?? []

function setRows(s: State, id: string, rows: ReplayRow[]): void {
  s.rows.set(id, rows)
  s.touched.add(id)
}

const holds = (s: State, id: string, entry: string): boolean =>
  isPlain(s, id) && rowsOf(s, id).some((r) => r.entry === entry)

// liveRootPlaylist: the first plain playlist of that name at the root, in rekordbox's order.
const rootPlaylistNamed = (s: State, name: string): string | undefined =>
  s.tree.find((n) => n.kind === 'playlist' && !n.smart && n.name === name)?.id

const linked = (s: State, r: ReplayRow, by: number): void => {
  if (r.separator) s.uses.set(r.entry, (s.uses.get(r.entry) ?? 0) + by)
}

// separatorContent: the separator linked most, the lowest id among equals.
function djSeparator(s: State): string | null {
  let most: [string, number] | null = null
  for (const [entry, uses] of s.uses)
    if (uses > 0 && (!most || uses > most[1] || (uses === most[1] && entry < most[0])))
      most = [entry, uses]
  return most?.[0] ?? null
}

const blank = (s: State, input: ReplayInput, entry: string): boolean =>
  s.uses.has(entry) ||
  entry === s.surcoSeparator ||
  (entry === input.surcoSeparator && input.separatorBlank)

function withoutRows(s: State, playlistId: string, doomed: (r: ReplayRow) => boolean): void {
  const rows = rowsOf(s, playlistId)
  for (const r of rows)
    if (doomed(r)) {
      s.homes.delete(r.linkId)
      linked(s, r, -1)
    }
  setRows(
    s,
    playlistId,
    rows.filter((r) => !doomed(r)),
  )
}

// A recorded row id found in this playlist was written by a flush that died before the queue
// file was saved; found in another, something else took it.
function rowAlreadyThere(s: State, playlistId: string, linkId: string): boolean {
  const home = s.homes.get(linkId)
  if (home === undefined) return false
  if (home !== playlistId) throw new Refused('stale')
  return true
}

function addToPlaylist(
  s: State,
  input: ReplayInput,
  playlistId: string,
  items: readonly { entry: string; linkId: string | undefined }[],
  separator?: string,
  repeats = false,
  beforeLinkId?: string,
): void {
  if (!isPlain(s, playlistId)) throw new Refused('stale')
  const rows = [...rowsOf(s, playlistId)]
  const before = rows.findIndex((r) => r.linkId === beforeLinkId)
  let at = before === -1 ? rows.length : before
  const present = new Set(rows.map((r) => r.entry))
  for (const { entry, linkId } of items) {
    if (linkId !== undefined && rowAlreadyThere(s, playlistId, linkId)) continue
    if (!repeats && entry !== separator && present.has(entry)) continue
    present.add(entry)
    if (linkId === undefined) continue
    const row = { linkId, entry, separator: blank(s, input, entry), live: true }
    rows.splice(at, 0, row)
    at++
    s.homes.set(linkId, playlistId)
    linked(s, row, 1)
  }
  if (rows.length !== rowsOf(s, playlistId).length) setRows(s, playlistId, rows)
}

// A playlist the queue deleted keeps its node id in the XML the writer read before the batch,
// so refuseXmlOnlyId takes a later make under that id for a node only the XML has.
const takenId = (s: State, input: ReplayInput, id: string): boolean =>
  input.taken.has(id) || (input.stamps !== null && s.gone.has(id))

// createNode with a recorded id: one already there as this very node is taken as done.
function createNode(s: State, parentId: string, name: string, folder: boolean, id: string): void {
  const held = locate(s.tree, id)
  if (held) {
    const { node } = held
    const same =
      node.name === name &&
      held.parentId === parentId &&
      (node.kind === 'folder') === folder &&
      !node.smart
    if (!same) throw new Refused('stale')
    return
  }
  s.tree =
    editedTree(s.tree, { kind: 'create', parentId, name, folder }, { createdId: id }) ?? s.tree
  s.made.add(id)
  if (!folder) setRows(s, id, [])
}

// The DJ's own separator first; Surco's, for an op that brings it, is found by its file or
// joins the collection the first time one is needed.
function separatorId(s: State, input: ReplayInput, op: EditOp): string | null {
  const own = djSeparator(s)
  if (own !== null || !op.separator) return own
  const surco = input.surcoSeparator ?? s.surcoSeparator
  if (surco !== null || !input.separatorFile) return surco
  s.surcoSeparator = waitingEntry(op.separator.path)
  return s.surcoSeparator
}

// An entry, or null for the separator slot of a create.
interface Item {
  entry: string | null
  ref: number
}

// resolveEach, editTracks and settledTracks: a track the collection lacks is left out unless
// an earlier track op added its file, a track is in once unless the gesture asked for repeats,
// and a separator never at an edge.
function editItems(
  s: State,
  input: ReplayInput,
  op: EditOp,
  tracks: readonly PlaylistTrackRef[],
  slot: boolean,
  repeats = false,
): Item[] {
  const refs = input.refs.get(op.id) ?? []
  const found: Item[] = []
  for (const [ref, track] of tracks.entries()) {
    if (track.separator) {
      if (slot) found.push({ entry: null, ref })
      continue
    }
    const resolved = refs[ref] ?? null
    if (resolved === 'twins') continue
    const path = track.paths[0]
    const entry = resolved?.entry ?? (path === undefined ? undefined : s.inserted.get(nfc(path)))
    if (entry !== undefined) found.push({ entry, ref })
  }
  const seen = new Set<string>()
  const unique = repeats
    ? found
    : found.filter((f) => f.entry === null || (!seen.has(f.entry) && !!seen.add(f.entry)))
  return settleSeparators(unique, (f) => f.entry === null)
}

const placed = (op: EditOp, items: readonly Item[], separator?: string) =>
  items.flatMap(({ entry, ref }) => {
    const id = entry ?? separator
    return id === undefined ? [] : [{ entry: id, linkId: op.made?.linkIds?.[ref] }]
  })

const knowsLinks = (rows: readonly ReplayRow[], ids: readonly string[]): boolean => {
  const known = new Set(rows.map((r) => r.linkId))
  return ids.every((id) => known.has(id))
}

// editProblem, against the library as it stands at the op's place.
function editProblem(
  s: State,
  edit: RekordboxPlaylistEdit,
  surcoSeparator: boolean,
): RekordboxEditRefusal | null {
  if (edit.kind === 'create') {
    if (edit.name.trim() === '') return 'stale'
    return edit.parentId === 'root' || isFolder(s, edit.parentId) ? null : 'stale'
  }
  if (edit.kind === 'rename' || edit.kind === 'delete') {
    const node: ReplayNode | undefined = locate(s.tree, edit.playlistId)?.node
    if (!node || node.unshown === 'other') return 'stale'
    return edit.kind === 'rename' && edit.name.trim() === '' ? 'stale' : null
  }
  if (edit.kind === 'moveNode') {
    const moving = locate(s.tree, edit.playlistId)?.node
    if (!moving || moving.smart) return 'stale'
    if (edit.parentId !== 'root' && !isFolder(s, edit.parentId)) return 'stale'
    if (subtreeIds(s.tree, edit.playlistId).includes(edit.parentId)) return 'stale'
    if (edit.beforeId === null) return null
    const siblings =
      edit.parentId === 'root' ? s.tree : (locate(s.tree, edit.parentId)?.node.children ?? [])
    return edit.beforeId === edit.playlistId || !siblings.some((n) => n.id === edit.beforeId)
      ? 'stale'
      : null
  }
  if (edit.kind === 'sortNodes')
    return edit.parentId === 'root' || isFolder(s, edit.parentId) ? null : 'stale'
  if (!isPlain(s, edit.playlistId)) return 'stale'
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
  if (!knowsLinks(rowsOf(s, edit.playlistId), named)) return 'stale'
  if (edit.kind === 'reorder' && new Set(named).size !== named.length) return 'stale'
  if (edit.kind === 'insertSeparator' && !surcoSeparator && djSeparator(s) === null)
    return 'no-separator'
  return null
}

const sameOrder = (a: readonly ReplayRow[], b: readonly ReplayRow[]): boolean =>
  a.every((r, i) => r.linkId === b[i].linkId)

function movedRows(rows: ReplayRow[], linkIds: string[], before: string | null): ReplayRow[] {
  if (before !== null && linkIds.includes(before)) return rows
  return moveBefore(rows, (r) => r.linkId, new Set(linkIds), before) ?? rows
}

function staleStamp(input: ReplayInput, op: EditOp): ReplayOutcome | null {
  if (input.stamps === null) return null
  for (const [playlistId, stamp] of Object.entries(op.stamps))
    if (input.stamps[playlistId] !== stamp)
      return refused('stale', [
        {
          code: 'edit-changed',
          playlist: input.names.get(playlistId) ?? playlistId,
        },
      ])
  return null
}

function applyEdit(s: State, input: ReplayInput, op: EditOp): ReplayOutcome {
  const { edit } = op
  const stale = staleStamp(input, op)
  if (stale) return stale
  if (idsNamedBy(edit).some((id) => s.unmade.has(id))) return refused('stale')
  const problem = editProblem(s, edit, op.separator !== undefined)
  if (problem) return refused(problem)
  if (edit.kind === 'add') {
    const items = editItems(s, input, op, edit.tracks, false, edit.repeats)
    const present = new Set(rowsOf(s, edit.playlistId).map((r) => r.entry))
    // A gesture that asks for repeats adds what the playlist already holds.
    if (items.every((i) => i.entry !== null && !edit.repeats && present.has(i.entry)))
      return refused('nothing-to-add')
    addToPlaylist(
      s,
      input,
      edit.playlistId,
      placed(op, items),
      undefined,
      edit.repeats,
      edit.beforeLinkId,
    )
    return applied()
  }
  if (edit.kind === 'move') {
    const rows = rowsOf(s, edit.playlistId)
    const moved = movedRows(rows, edit.linkIds, edit.beforeLinkId)
    if (!sameOrder(moved, rows)) setRows(s, edit.playlistId, moved)
    return applied()
  }
  if (edit.kind === 'reorder') {
    const rows = rowsOf(s, edit.playlistId)
    const reordered = reorderedEntries(rows, edit.linkIds)
    if (!sameOrder(reordered, rows)) setRows(s, edit.playlistId, reordered)
    return applied()
  }
  if (edit.kind === 'remove') {
    const doomed = new Set(edit.linkIds)
    withoutRows(s, edit.playlistId, (r) => doomed.has(r.linkId))
    return applied()
  }
  if (edit.kind === 'insertSeparator') {
    const linkId = op.made?.linkIds?.[0]
    if (linkId !== undefined && rowAlreadyThere(s, edit.playlistId, linkId)) return applied()
    const separator = separatorId(s, input, op)
    if (separator === null) throw new Refused('no-separator')
    if (linkId === undefined) return applied()
    const rows = [...rowsOf(s, edit.playlistId)]
    const row = { linkId, entry: separator, separator: blank(s, input, separator), live: true }
    rows.splice(
      rows.findIndex((r) => r.linkId === edit.beforeLinkId),
      0,
      row,
    )
    setRows(s, edit.playlistId, rows)
    s.homes.set(linkId, edit.playlistId)
    linked(s, row, 1)
    return applied()
  }
  if (edit.kind === 'create') {
    const id = op.made?.playlistId
    if (id === undefined) return applied()
    if (takenId(s, input, id)) throw new Refused('stale')
    createNode(s, edit.parentId, edit.name.trim(), edit.folder, id)
    if (!edit.tracks) return applied()
    const items = editItems(
      s,
      input,
      op,
      edit.tracks,
      edit.tracks.some((t) => t.separator),
      edit.repeats,
    )
    const separator = items.some((i) => i.entry === null)
      ? (separatorId(s, input, op) ?? undefined)
      : undefined
    const kept = separator
      ? items
      : withoutBreaks(
          items,
          (i) => i.entry === null,
          (i) => i.entry ?? '',
        )
    addToPlaylist(s, input, id, placed(op, kept, separator), separator, edit.repeats)
    return applied()
  }
  if (edit.kind === 'rename') {
    s.tree = editedTree(s.tree, { ...edit, name: edit.name.trim() }) ?? s.tree
    return applied()
  }
  if (edit.kind === 'moveNode' || edit.kind === 'sortNodes') {
    s.tree = editedTree(s.tree, edit) ?? s.tree
    return applied()
  }
  const doomed = new Set(subtreeIds(s.tree, edit.playlistId))
  for (const id of doomed) {
    for (const r of rowsOf(s, id)) linked(s, r, -1)
    s.gone.add(id)
    s.rows.delete(id)
    s.touched.delete(id)
  }
  for (const [linkId, home] of s.homes) if (doomed.has(home)) s.homes.delete(linkId)
  s.tree = editedTree(s.tree, edit) ?? s.tree
  return applied()
}

function applyTrack(s: State, input: ReplayInput, op: TrackOp): ReplayOutcome {
  const read = input.tracks.get(op.id)
  if (read?.entry === 'twins') return refused(undefined, [{ code: 'ambiguous', track: op.label }])
  const found = read?.entry?.entry
  if (op.add && found) return applied()
  const known = found ?? s.inserted.get(nfc(op.path))
  if (!known && (op.wanted.length > 0 || op.add) && (!op.facts || !read?.fileThere))
    return refused(undefined, [{ code: op.facts ? 'file-missing' : 'not-added', track: op.label }])
  // Against the stamps read before the batch: the batch's own bumps are not rekordbox's.
  const changed = (id: string): boolean =>
    input.stamps !== null && op.stamps[id] !== undefined && input.stamps[id] !== op.stamps[id]
  const current = (id: string): boolean => known !== undefined && holds(s, id, known)
  const change = trackChange(op.wanted, op.known)
  const notices: RekordboxQueueNotice[] = []
  const adds: { playlistId: string | undefined; name: string; at: number }[] = []
  const removes: string[] = []
  const filed = new Set<string>()
  for (const { target, at } of change.adds) {
    const name = target.name.trim()
    const id = target.id ?? rootPlaylistNamed(s, name)
    if (id === undefined) {
      adds.push({ playlistId: undefined, name, at })
      continue
    }
    filed.add(id)
    if (s.unmade.has(id)) {
      notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
      continue
    }
    if (current(id) || adds.some((a) => a.playlistId === id)) continue
    if (!isPlain(s, id))
      notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
    else if (changed(id))
      notices.push({ code: 'playlist-changed', track: op.label, playlist: target.name })
    else adds.push({ playlistId: id, name, at })
  }
  for (const id of change.removes) {
    if (s.unmade.has(id) || !current(id) || filed.has(id)) continue
    if (changed(id))
      notices.push({
        code: 'playlist-changed',
        track: op.label,
        playlist: locate(s.tree, id)?.node.name ?? id,
      })
    else removes.push(id)
  }
  if (adds.length === 0 && removes.length === 0 && !(op.add && !known))
    return { applied: !!known || (!op.add && op.wanted.length === 0), notices }
  const entry = known ?? waitingEntry(op.path)
  if (!known) s.inserted.set(nfc(op.path), entry)
  // From then on rekordbox reads the new entry as a separator, one that may be linked most.
  if (!known && read?.blank) s.uses.set(entry, 0)
  for (const add of adds) {
    let id = add.playlistId ?? rootPlaylistNamed(s, add.name)
    if (id === undefined) {
      const recorded = op.made?.playlistIds[add.at] ?? undefined
      if (recorded === undefined) continue
      if (takenId(s, input, recorded)) throw new Refused('stale')
      createNode(s, 'root', add.name, false, recorded)
      id = recorded
    }
    if (holds(s, id, entry)) continue
    addToPlaylist(s, input, id, [{ entry, linkId: op.made?.linkIds[add.at] }])
  }
  for (const id of removes) withoutRows(s, id, (r) => r.entry === entry)
  return applied(notices)
}

// Rows, as readRekordboxTree counts them: a track linked twice is two rows.
const trackRows = (rows: readonly ReplayRow[]): number =>
  rows.filter((r) => r.live && !r.separator).length

const shown = (nodes: readonly ReplayNode[]): ReplayNode[] => nodes.filter((n) => !n.unshown)

const unshownIn = (nodes: readonly ReplayNode[]): boolean =>
  nodes.some((n) => n.unshown || unshownIn(n.children ?? []))

function finished(nodes: readonly ReplayNode[], s: State): SourceNode[] {
  return shown(nodes).map((node) => {
    if (node.kind === 'folder') {
      const children = finished(node.children ?? [], s)
      return { ...node, children, count: children.length }
    }
    const counted = s.touched.has(node.id)
      ? { ...node, count: trackRows(rowsOf(s, node.id)) }
      : node
    return s.made.has(node.id) ? { ...counted, waiting: true as const } : counted
  })
}

export function replayQueue(input: ReplayInput, ops: readonly QueueOp[]): ReplayResult {
  let s: State = {
    tree: input.tree,
    rows: new Map(input.rows),
    gone: new Set(),
    made: new Set(),
    touched: new Set(),
    unmade: new Set(),
    inserted: new Map(),
    homes: new Map(input.linkHomes),
    surcoSeparator: null,
    uses: new Map(input.separators),
  }
  const outcomes = new Map<string, ReplayOutcome>()
  for (const op of ops) {
    if (op.kind !== 'edit' && op.kind !== 'track') continue
    const next = fork(s)
    try {
      const outcome = op.kind === 'edit' ? applyEdit(next, input, op) : applyTrack(next, input, op)
      outcomes.set(op.id, outcome)
      if (outcome.applied) s = next
    } catch (err) {
      if (!(err instanceof Refused)) throw err
      outcomes.set(op.id, refused(err.reason))
    }
    if (outcomes.get(op.id)?.applied === false)
      for (const id of madePlaylistIds(op)) s.unmade.add(id)
  }
  const tree =
    s.tree === input.tree && s.touched.size === 0 && !unshownIn(input.tree)
      ? input.tree
      : finished(s.tree, s)
  return { tree, rows: s.rows, gone: s.gone, outcomes }
}

export function playlistsNamed(ops: readonly QueueOp[], tree: readonly SourceNode[]): string[] {
  const ids = new Set<string>()
  const names = new Set<string>()
  for (const op of ops) {
    if (op.kind === 'edit') {
      const { edit } = op
      if ('playlistId' in edit) ids.add(edit.playlistId)
      if (edit.kind === 'delete') for (const id of subtreeIds(tree, edit.playlistId)) ids.add(id)
      if ('parentId' in edit) ids.add(edit.parentId)
      if (op.made?.playlistId) ids.add(op.made.playlistId)
    } else if (op.kind === 'track') {
      for (const target of op.wanted)
        if (target.id) ids.add(target.id)
        else if (target.name.trim() !== '') names.add(target.name.trim())
      for (const id of op.known) ids.add(id)
      for (const id of op.made?.playlistIds ?? []) if (id) ids.add(id)
    }
  }
  for (const node of tree)
    if (node.kind === 'playlist' && !node.smart && names.has(node.name)) ids.add(node.id)
  ids.delete('root')
  return [...ids]
}

export function membershipAfter(
  entry: string,
  base: readonly string[],
  result: ReplayResult,
): string[] {
  const holding = (id: string): boolean =>
    (result.rows.get(id) ?? []).some((r) => r.entry === entry)
  return [
    ...base.filter((id) => !result.gone.has(id) && (!result.rows.has(id) || holding(id))),
    ...[...result.rows.keys()].filter((id) => !base.includes(id) && holding(id)),
  ]
}
