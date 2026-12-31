import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { sortedSlots } from '../shared/playlistOrder'
import { settleSeparators, withoutBreaks } from '../shared/separatorRefs'
import {
  TRAKTOR_BUILT_IN,
  TRAKTOR_HISTORY,
  traktorContentId,
  traktorKey,
} from '../shared/traktorContent'
import type { PlaylistAddReport, PlaylistTrackRef, RekordboxEditRefusal } from '../shared/types'
import type { RekordboxMeta } from './rekordboxMetadata'
import {
  type EditOp,
  type OpOutcome,
  opRank,
  type QueueOp,
  type TrackOp,
} from './rekordboxQueueOps'
import { attr, escapeAttr, volumeOf, withAttr } from './traktorNml'
import {
  type ModelNode,
  type ModelRow,
  nodeById,
  type PlaylistModel,
  parsePlaylists,
  serializePlaylists,
  stampOf,
} from './traktorPlaylistModel'
import { traktorCollectionIndex, traktorFileOf, traktorSeparatorKey } from './traktorPlaylists'

const builtIn = (node: ModelNode): boolean =>
  node.parent?.id === 'root' && TRAKTOR_BUILT_IN.has(node.name)
const history = (node: ModelNode): boolean => builtIn(node) && node.name === TRAKTOR_HISTORY

const rowText = (key: string, eol: string): string =>
  `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${escapeAttr(key)}"></PRIMARYKEY>${eol}</ENTRY>`

function newNode(parent: ModelNode, name: string, folder: boolean): ModelNode {
  const uuid = folder ? '' : randomBytes(16).toString('hex')
  const open = `<NODE TYPE="${folder ? 'FOLDER' : 'PLAYLIST'}" NAME="${escapeAttr(name)}">`
  const inner = folder
    ? '<SUBNODES COUNT="0">'
    : `<PLAYLIST ENTRIES="0" TYPE="LIST" UUID="${uuid}">`
  return {
    id: uuid,
    kind: folder ? 'folder' : 'playlist',
    name,
    uuid,
    open,
    inner,
    rows: [],
    children: [],
    parent,
    text: '',
    dirty: true,
  }
}

// Every id an edit names is looked up in the collection as read, before any edit of the
// batch applies: what the DJ saw while Traktor was open is that file, so a move and a
// remove queued on one playlist both mean the rows as they were.
interface Resolved {
  op: EditOp
  node: ModelNode | null
  rows: ModelRow[]
  before: ModelRow | null
  parent: ModelNode | null
}

function rowAt(node: ModelNode | null, linkId: string): ModelRow | undefined {
  if (!node) return undefined
  const [uuid, index, ...key] = linkId.split(':')
  const row = uuid === node.uuid ? node.rows[Number(index)] : undefined
  return row && row.key === key.join(':') ? row : undefined
}

function resolve(model: PlaylistModel | null, op: EditOp): Resolved | null {
  const { edit } = op
  const id = edit.kind === 'create' || edit.kind === 'sortNodes' ? edit.parentId : edit.playlistId
  const node = nodeById(model, id)
  if (!node) return null
  const rows =
    edit.kind === 'move' || edit.kind === 'remove' || edit.kind === 'reorder'
      ? edit.linkIds.map((l) => rowAt(node, l))
      : []
  if (rows.some((r) => r === undefined)) return null
  if (edit.kind === 'reorder' && new Set(rows).size !== rows.length) return null
  const beforeId =
    edit.kind === 'move'
      ? edit.beforeLinkId
      : edit.kind === 'insertSeparator'
        ? edit.beforeLinkId
        : edit.kind === 'add'
          ? (edit.beforeLinkId ?? null)
          : null
  const before = beforeId === null ? null : (rowAt(node, beforeId) ?? null)
  if (beforeId !== null && before === null) return null
  const parent =
    edit.kind === 'moveNode'
      ? edit.parentId === 'root'
        ? (model?.root ?? null)
        : nodeById(model, edit.parentId)
      : null
  return { op, node, rows: rows as ModelRow[], before, parent }
}

function stale(op: EditOp, model: PlaylistModel | null): OpOutcome | null {
  for (const [id, stamp] of Object.entries(op.stamps)) {
    const node = nodeById(model, id)
    if (!node || stampOf(node) !== stamp)
      return {
        id: op.id,
        applied: false,
        reason: 'stale',
        notices: [{ code: 'edit-changed', playlist: node?.name ?? op.label ?? '' }],
      }
  }
  return null
}

interface Sources {
  index: ReturnType<typeof traktorCollectionIndex>
  separator: string | null
  // Why separator is null, for the warning when a new playlist loses its breaks.
  missing: string
  // Logged by the caller at the real write: the batch is also worked out while planning.
  warnings: string[]
  eol: string
  // Tracks not added since their disk has no name Traktor knows or did not answer in time.
  diskless: Map<string, 'disk-unknown' | 'disk-not-answering'>
}

// A separator ref is never a track: it becomes `separator` in place, as often as it comes,
// or nothing when there is none, and it never counts in the report. A track the playlist
// holds, or named twice, is skipped so an automatic write run twice adds nothing; with
// `repeats` (a user gesture) it goes in again, as Traktor itself allows.
const LOST_BREAK = '\0lost-break'

function resolveKeys(
  tracks: readonly PlaylistTrackRef[],
  rows: readonly { key: string }[],
  src: Pick<Sources, 'index'>,
  separator: string | null = null,
  repeats = false,
): { keys: string[]; report: PlaylistAddReport } {
  const report: PlaylistAddReport = { added: 0, already: 0, notInCollection: 0, ambiguous: 0 }
  const present = new Set(rows.map((r) => r.key))
  const keys: string[] = []
  const breakKey = separator ?? LOST_BREAK
  for (const t of tracks) {
    if (t.separator) {
      keys.push(breakKey)
      continue
    }
    const byId = t.contentId ? traktorKey(t.contentId) : null
    const found =
      byId && src.index.keys.has(byId)
        ? [byId]
        : [...new Set(t.paths.flatMap((p) => src.index.byPath.get(p.normalize('NFC')) ?? []))]
    if (found.length > 1) report.ambiguous++
    else if (found.length === 0) report.notInCollection++
    else if (!repeats && (present.has(found[0]) || keys.includes(found[0]))) report.already++
    else keys.push(found[0])
  }
  const settled =
    separator === null
      ? withoutBreaks(
          keys,
          (k) => k === LOST_BREAK,
          (k) => k,
        )
      : settleSeparators(keys, (k) => k === separator)
  return {
    keys: settled,
    report: { ...report, added: settled.filter((k) => k !== separator).length },
  }
}

function apply(r: Resolved, src: Sources): OpOutcome {
  const { op } = r
  const node = r.node as ModelNode
  const { edit } = op
  const refused = (reason: RekordboxEditRefusal, report?: PlaylistAddReport): OpOutcome => ({
    id: op.id,
    applied: false,
    reason,
    ...(report && { report }),
    notices: [],
  })
  const done = (extra: Partial<OpOutcome> = {}): OpOutcome => ({
    id: op.id,
    applied: true,
    notices: [],
    ...extra,
  })
  const playlist = node.kind === 'playlist' && !history(node)
  if (edit.kind === 'create') {
    const name = edit.name.trim()
    if (node.kind !== 'folder' || name === '') return refused('stale')
    const child = newNode(node, name, edit.folder)
    node.children.push(child)
    node.dirty = true
    if (edit.folder) return done()
    if (!edit.tracks) return done({ createdId: child.uuid })
    const { keys, report } = resolveKeys(edit.tracks, child.rows, src, src.separator, edit.repeats)
    if (src.separator === null && keepsBreak(r, src.index))
      src.warnings.push(`Traktor: new playlist created without separators: ${src.missing}`)
    child.rows.push(...keys.map((key) => ({ key, text: rowText(key, src.eol) })))
    return done({ createdId: child.uuid, report })
  }
  if (edit.kind === 'rename') {
    const name = edit.name.trim()
    if (node.kind === 'smartlist' || node.id === 'root' || builtIn(node) || name === '')
      return refused('stale')
    node.open = withAttr(node.open, 'NAME', escapeAttr(name))
    node.name = name
    node.dirty = true
    return done()
  }
  if (edit.kind === 'delete') {
    if (node.id === 'root' || builtIn(node) || !node.parent) return refused('stale')
    node.parent.children = node.parent.children.filter((c) => c !== node)
    node.parent.dirty = true
    return done()
  }
  if (edit.kind === 'moveNode') {
    const { parent } = r
    const from = node.parent
    if (node.id === 'root' || builtIn(node) || node.kind === 'smartlist' || !from)
      return refused('stale')
    if (parent?.kind !== 'folder' || edit.beforeId === node.id) return refused('stale')
    for (let up: ModelNode | null = parent; up; up = up.parent)
      if (up === node) return refused('stale')
    const target =
      edit.beforeId === null ? null : parent.children.find((c) => c.id === edit.beforeId)
    if (edit.beforeId !== null && !target) return refused('stale')
    from.children = from.children.filter((c) => c !== node)
    const at = target ? parent.children.indexOf(target) : parent.children.length
    parent.children.splice(at, 0, node)
    node.parent = parent
    from.dirty = true
    parent.dirty = true
    return done()
  }
  if (edit.kind === 'sortNodes') {
    if (node.kind !== 'folder') return refused('stale')
    const next = sortedSlots(node.children, (c) => c.id, edit.ids)
    if (next.some((c, i) => c !== node.children[i])) {
      node.children = next
      node.dirty = true
    }
    return done()
  }
  if (!playlist) return refused('stale')
  if (edit.kind === 'add') {
    const { keys, report } = resolveKeys(edit.tracks, node.rows, src, null, edit.repeats)
    if (keys.length === 0) return refused('nothing-to-add', report)
    // An earlier edit of the batch may have taken that row out since it was looked up.
    const before = r.before ? node.rows.indexOf(r.before) : node.rows.length
    if (before === -1) return refused('stale')
    node.rows.splice(before, 0, ...keys.map((key) => ({ key, text: rowText(key, src.eol) })))
    node.dirty = true
    return done({ report })
  }
  if (edit.kind === 'remove') {
    node.rows = node.rows.filter((row) => !r.rows.includes(row))
    node.dirty = true
    return done()
  }
  if (edit.kind === 'move') {
    const moving = node.rows.filter((row) => r.rows.includes(row))
    const rest = node.rows.filter((row) => !r.rows.includes(row))
    const at = r.before && rest.includes(r.before) ? rest.indexOf(r.before) : rest.length
    const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)]
    if (next.some((row, i) => row !== node.rows[i])) {
      node.rows = next
      node.dirty = true
    }
    return done()
  }
  if (edit.kind === 'reorder') {
    const named = r.rows.filter((row) => node.rows.includes(row))
    const next = [...named, ...node.rows.filter((row) => !r.rows.includes(row))]
    if (next.some((row, i) => row !== node.rows[i])) {
      node.rows = next
      node.dirty = true
    }
    return done()
  }
  if (!src.separator) return refused('no-separator')
  const at = r.before ? node.rows.indexOf(r.before) : -1
  if (at < 0) return refused('stale')
  node.rows.splice(at, 0, { key: src.separator, text: rowText(src.separator, src.eol) })
  node.dirty = true
  return done()
}

function keyOfTrack(op: TrackOp, index: Sources['index']): string | null {
  const byId = op.contentId ? traktorKey(op.contentId) : null
  if (byId && index.keys.has(byId)) return byId
  for (const path of [op.path, ...(op.from ? [op.from] : [])]) {
    const found = index.byPath.get(path.normalize('NFC')) ?? []
    if (found.length === 1) return found[0]
  }
  return null
}

function playlistsOf(model: PlaylistModel | null): ModelNode[] {
  const out: ModelNode[] = []
  const walk = (node: ModelNode): void => {
    if (node.kind === 'playlist' && !history(node)) out.push(node)
    node.children.forEach(walk)
  }
  if (model) walk(model.root)
  return out
}

function applyTrack(op: TrackOp, model: PlaylistModel | null, src: Sources): OpOutcome {
  const key = keyOfTrack(op, src.index)
  const diskless = src.diskless.get(op.id)
  if (!key && diskless)
    return { id: op.id, applied: false, notices: [{ code: diskless, track: op.label }] }
  if (!key || !model)
    return { id: op.id, applied: false, notices: [{ code: 'not-in-library', track: op.label }] }
  // The entry a track added is told by its id, so a later step finds it exactly, never by a
  // path search that a disk not answering could send to another disk's entry.
  const entry = op.add ? { contentId: traktorContentId(key) } : {}
  if (op.add && op.wanted.length === 0) return { id: op.id, applied: true, ...entry, notices: [] }
  const notices: OpOutcome['notices'] = []
  const lists = playlistsOf(model)
  const holding = lists.filter((l) => l.rows.some((r) => r.key === key))
  const wantedIds = new Set<string>()
  for (const target of op.wanted) {
    const name = target.name.trim()
    let node = target.id
      ? lists.find((l) => l.id === target.id)
      : lists.find((l) => l.parent === model.root && l.name === name)
    if (!node && !target.id && name !== '') {
      node = newNode(model.root, name, false)
      model.root.children.push(node)
      model.root.dirty = true
      lists.push(node)
    }
    if (!node) {
      notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
      continue
    }
    wantedIds.add(node.id)
    if (holding.includes(node)) continue
    node.rows.push({ key, text: rowText(key, src.eol) })
    node.dirty = true
  }
  for (const node of holding) {
    if (wantedIds.has(node.id)) continue
    if (!op.known.includes(node.id)) {
      notices.push({ code: 'playlist-changed', track: op.label, playlist: node.name })
      continue
    }
    node.rows = node.rows.filter((r) => r.key !== key)
    node.dirty = true
  }
  return { id: op.id, applied: true, ...entry, notices }
}

// The mount folders, under /Volumes, of every file the ops name, the tracks a playlist edit
// adds by path too: the disks whose volume names the edit needs read before it. Llevar makes
// its playlists in batches of their own, with no track op in them.
export function traktorMountsOf(ops: readonly QueueOp[]): string[] {
  const paths: string[] = []
  for (const op of ops)
    if (op.kind === 'track' || op.kind === 'edit')
      onDisks(op, (path) => {
        paths.push(path)
        return path
      })
  const mounts = paths.flatMap((path) => traktorMountOf(path) ?? [])
  return [...new Set(mounts)]
}

export function traktorMountOf(path: string): string | null {
  const volume = locationOf(path).volume
  return volume && !/^[A-Za-z]:$/.test(volume) ? volume : null
}

function locationOf(path: string): { volume: string | null; dir: string; file: string } {
  const drive = path.match(/^([A-Za-z]:)[\\/]/)
  const mounted = path.match(/^\/Volumes\/([^/]+)\//)
  const volume = drive ? drive[1] : mounted ? mounted[1] : null
  const rest = drive || mounted ? path.slice((drive ?? mounted)?.[0].length) : path
  const parts = rest.split(/[\\/]/).filter(Boolean)
  const file = parts.pop() ?? ''
  return { volume, dir: `/:${parts.map((p) => `${p}/:`).join('')}`, file }
}

function attrs(pairs: [string, string][]): string {
  return pairs
    .filter(([, value]) => value !== '')
    .map(([name, value]) => ` ${name}="${escapeAttr(value)}"`)
    .join('')
}

interface NewEntry {
  block: string
  key: string
}

function collectionEntry(
  path: string,
  meta: RekordboxMeta,
  disk: { volume: string; id: string },
  eol: string,
  now: Date,
  playtime = '',
  // Where the file is mounted, when Traktor names it otherwise: its size is read there.
  file = path,
): NewEntry | null {
  const loc = locationOf(path)
  if (!loc.file) return null
  const date = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`
  const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()
  let kb = ''
  try {
    kb = String(Math.round(statSync(file).size / 1024))
  } catch {}
  const year = Number.parseInt(meta.year, 10)
  const location = `<LOCATION${attrs([
    ['DIR', loc.dir],
    ['FILE', loc.file],
    ['VOLUME', disk.volume],
    ['VOLUMEID', disk.id],
  ])}>`
  const block = [
    `<ENTRY${attrs([
      ['MODIFIED_DATE', date],
      ['MODIFIED_TIME', String(seconds)],
      ['TITLE', meta.title],
      ['ARTIST', meta.artist],
    ])}>${location}</LOCATION>`,
    ...(meta.album ? [`<ALBUM${attrs([['TITLE', meta.album]])}></ALBUM>`] : []),
    '<MODIFICATION_INFO AUTHOR_TYPE="user"></MODIFICATION_INFO>',
    `<INFO${attrs([
      ['GENRE', meta.genre],
      ['LABEL', meta.label],
      ['COMMENT', meta.comment],
      ['REMIXER', meta.remixer],
      ['RELEASE_DATE', Number.isFinite(year) ? `${year}/1/1` : ''],
      ['PLAYTIME', playtime],
      ['IMPORT_DATE', date],
      ['FILESIZE', kb],
    ])}></INFO>`,
    '</ENTRY>',
  ].join(eol)
  return {
    block,
    // The key every reader gives an entry: its VOLUME, DIR and FILE as written.
    key: `${attr(location, 'VOLUME')}${attr(location, 'DIR')}${attr(location, 'FILE')}`,
  }
}

const eolOf = (nml: string): string => (nml.includes('\r\n') ? '\r\n' : '\n')

// Every new entry goes in at the end of the collection in one rewrite of the text: a
// transfer adds thousands, and a rewrite per entry made that quadratic.
function withCollectionEntries(nml: string, blocks: string[]): string {
  const close = nml.indexOf('</COLLECTION>')
  if (blocks.length === 0 || close < 0) return nml
  const eol = eolOf(nml)
  const lead = /\n$/.test(nml.slice(0, close)) ? '' : eol
  const added = `${nml.slice(0, close)}${lead}${blocks.map((b) => `${b}${eol}`).join('')}${nml.slice(close)}`
  return added.replace(/<COLLECTION\b[^>]*>/, (open) =>
    open.replace(/(\sENTRIES=")(\d+)(")/, (_m, a, n, b) => `${a}${Number(n) + blocks.length}${b}`),
  )
}

// A disk the collection already names lends its id. Traktor on a Mac names a disk by its name,
// VOLUMEID too (a real Mac collection with five disks does so for all of them), so a disk the
// collection names nowhere yet is named that way, composed as the collection spells names. The
// name is the volume's own, read before (named): macOS mounts a second disk of one name as
// «USB 1», and a disk whose name was not read is refused, not guessed. On Windows a drive's id
// is one only Traktor works out, and a network path names no drive.
function diskOf(
  nml: string,
  volume: string | null,
  bootVolume: string,
  named: string | null,
): { volume: string; id: string } | null {
  const known = volumeOf(nml, volume, bootVolume)
  if (known || (volume !== null && /^[A-Za-z]:$/.test(volume))) return known
  const name = (volume === null ? bootVolume : (named ?? '')).normalize('NFC')
  if (!name) return null
  return volumeOf(nml, name, bootVolume) ?? { volume: name, id: name }
}

// A path as Traktor names it: on a disk mounted at /Volumes/<folder>, under the disk's volume
// name, and on the boot disk reached through its link in /Volumes, from /. Traktor reads its
// entries back that way, so a track looked up by the mount folder is never found and is added
// again on every run.
export function traktorPathOn(
  path: string,
  volumeNames: Readonly<Record<string, string>>,
  bootVolume: string,
): string {
  const mount = traktorMountOf(path)
  if (mount === null) return path
  const boot = bootVolume.normalize('NFC')
  const rest = path.slice(`/Volumes/${mount}`.length)
  // The boot disk's name is the folder in /Volumes that links to /, with no name to read.
  if (boot && mount.normalize('NFC') === boot) return rest
  const name = volumeNames[mount]
  if (!name) return path
  return name.normalize('NFC') === boot ? rest : `/Volumes/${name}${rest}`
}

function onDisks(op: EditOp | TrackOp, on: (path: string) => string): EditOp | TrackOp {
  if (op.kind === 'track')
    return { ...op, path: on(op.path), ...(op.from ? { from: on(op.from) } : {}) }
  const edit = op.edit
  if ((edit.kind !== 'add' && edit.kind !== 'create') || !edit.tracks) return op
  const tracks = edit.tracks.map((t) => ({ ...t, paths: t.paths.map(on) }))
  return { ...op, edit: { ...edit, tracks } }
}

function withCollectionEntry(
  nml: string,
  path: string,
  meta: RekordboxMeta,
  bootVolume: string,
  now: Date,
  playtime = '',
): { nml: string; key: string } | null {
  const disk = volumeOf(nml, locationOf(path).volume, bootVolume)
  if (!disk || nml.indexOf('</COLLECTION>') < 0) return null
  const entry = collectionEntry(path, meta, disk, eolOf(nml), now, playtime)
  return entry && { nml: withCollectionEntries(nml, [entry.block]), key: entry.key }
}

const SEPARATOR_SLOT = '\0separator'

// Whether the edit, once applied, holds a separator: Surco's file is only added to the
// collection for a break that ends up in a playlist.
function keepsBreak(r: Resolved, index: Sources['index']): boolean {
  const { edit } = r.op
  const node = r.node as ModelNode
  if (edit.kind === 'insertSeparator') return node.kind === 'playlist' && !history(node)
  if (edit.kind !== 'create' || edit.folder || node.kind !== 'folder') return false
  if (edit.name.trim() === '' || !edit.tracks?.some((t) => t.separator)) return false
  return resolveKeys(edit.tracks, [], { index }, SEPARATOR_SLOT).keys.includes(SEPARATOR_SLOT)
}

// The DJ's own separator first. Surco's is found by its file, so an entry whose title the DJ
// filled in later is never added a second time; it gets the blank title and short playtime
// Traktor's separators have, which isSeparator reads. Every write works the batch out twice,
// before and after Traktor closes, so this reads the collection as few times as it can.
function withSurcoSeparator(
  nml: string,
  model: PlaylistModel,
  resolved: Resolved[],
  index: Sources['index'],
  bootVolume: string,
  now: Date,
): Pick<Sources, 'separator' | 'missing'> & { nml: string; added: string | null } {
  const own = traktorSeparatorKey(nml, model)
  const surco = resolved.find((r) => !!r.op.separator)?.op.separator
  const notAdded = {
    nml,
    separator: null,
    added: null,
    missing: "Surco's could not be added to the collection",
  }
  if (own !== null) return { nml, separator: own, added: null, missing: '' }
  if (!surco) return { ...notAdded, missing: 'the collection has no separator' }
  const known = index.byPath.get(surco.path.normalize('NFC'))
  if (known?.length === 1) return { nml, separator: known[0], added: null, missing: '' }
  if (!resolved.some((r) => keepsBreak(r, index))) return notAdded
  // The model was read before the entry: it only moves if the entry goes in ahead of it.
  if (nml.indexOf('</COLLECTION>') > model.start) return notAdded
  const playtime = String(Math.max(1, Math.round(surco.durationSec)))
  const entry = withCollectionEntry(nml, surco.path, surco.meta, bootVolume, now, playtime)
  if (entry === null) return notAdded
  return { nml: entry.nml, separator: entry.key, added: surco.path, missing: '' }
}

export function applyTraktorEdits(
  read: string,
  askedOps: (EditOp | TrackOp)[],
  bootVolume: string,
  now: Date = new Date(),
  volumeNames: Readonly<Record<string, string>> = {},
  silentMounts: readonly string[] = [],
): { nml: string; outcomes: Map<string, OpOutcome>; added: string[]; warnings: string[] } {
  const asked = new Map(askedOps.map((op) => [op.id, op]))
  const allOps = askedOps.map((op) =>
    onDisks(op, (path) => traktorPathOn(path, volumeNames, bootVolume)),
  )
  const added: string[] = []
  const index = traktorCollectionIndex(read, bootVolume)
  // The entries added below go at the end of the collection, so the disk an earlier entry
  // names is the one the collection named before them.
  const disks = new Map<string | null, ReturnType<typeof diskOf>>()
  const takesTracks = read.includes('</COLLECTION>') && parsePlaylists(read) !== null
  const eol = eolOf(read)
  const blocks: string[] = []
  const diskless: Sources['diskless'] = new Map()
  for (const op of allOps) {
    if (op.kind !== 'track' || !op.meta || !takesTracks) continue
    if (keyOfTrack(op, index)) continue
    const original = (asked.get(op.id) as TrackOp).path
    const mount = traktorMountOf(original)
    const volume = locationOf(op.path).volume
    const at = mount ?? volume
    if (!disks.has(at))
      disks.set(at, diskOf(read, volume, bootVolume, mount === null ? null : volumeNames[mount]))
    const disk = disks.get(at)
    if (!disk)
      diskless.set(
        op.id,
        mount !== null && silentMounts.includes(mount) ? 'disk-not-answering' : 'disk-unknown',
      )
    const entry = disk && collectionEntry(op.path, op.meta, disk, eol, now, '', original)
    if (!entry) continue
    blocks.push(entry.block)
    const path = traktorFileOf(entry.block, bootVolume).normalize('NFC')
    index.keys.add(entry.key)
    index.byPath.set(path, [...(index.byPath.get(path) ?? []), entry.key])
    added.push(original)
  }
  let nml = withCollectionEntries(read, blocks)
  const model = parsePlaylists(nml)
  const outcomes = new Map<string, OpOutcome>()
  const resolved: Resolved[] = []
  const ops = allOps.filter((op): op is EditOp => op.kind === 'edit')
  for (const op of ops) {
    const changed = stale(op, model)
    const r = changed ? null : resolve(model, op)
    if (changed) outcomes.set(op.id, changed)
    else if (!r) outcomes.set(op.id, { id: op.id, applied: false, reason: 'stale', notices: [] })
    else resolved.push(r)
  }
  // Only an edit takes a separator: finding the collection's own reads every entry.
  const surco =
    model && resolved.length > 0
      ? withSurcoSeparator(nml, model, resolved, index, bootVolume, now)
      : { nml, separator: null, added: null, missing: '' }
  if (model) {
    model.start += surco.nml.length - nml.length
    model.end += surco.nml.length - nml.length
  }
  nml = surco.nml
  if (surco.added !== null) added.push(surco.added)
  const src: Sources = {
    index,
    separator: surco.separator,
    missing: surco.missing,
    warnings: [],
    eol: eolOf(nml),
    diskless,
  }
  for (const r of [...resolved].sort((a, b) => opRank(a.op) - opRank(b.op)))
    outcomes.set(r.op.id, apply(r, src))
  for (const op of allOps) if (op.kind === 'track') outcomes.set(op.id, applyTrack(op, model, src))
  return { nml: serializePlaylists(nml, model), outcomes, added, warnings: src.warnings }
}
