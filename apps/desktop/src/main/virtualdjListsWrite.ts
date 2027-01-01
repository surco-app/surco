import { isUtf8 } from 'node:buffer'
import {
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import log from 'electron-log/main'
import { validVirtualdjListName as validVirtualdjName } from '../shared/playlistNames'
import { sortedSlots } from '../shared/playlistOrder'
import type { BrokenFile, BrokenStore } from '../shared/recovery'
import { settleSeparators, withoutBreaks } from '../shared/separatorRefs'
import type {
  PlaylistAddReport,
  PlaylistTrackRef,
  RekordboxEditRefusal,
  RekordboxPlaylistEdit,
  RekordboxQueueNotice,
} from '../shared/types'
import { escapeXml } from '../shared/xml'
import { folderToPutBack, toMoveOut } from './recoveryFiles'
import type {
  BatchResult,
  CrateStamp,
  EditOp,
  OpOutcome,
  QueueOp,
  TrackOp,
} from './rekordboxQueueOps'
import { type FileStamp, fileStampOf } from './seratoLibraryWrite'
import { isVirtualdjHome, type VirtualdjRoot } from './virtualdjLibrary'
import type { VirtualdjCommit, VirtualdjCommitDeps } from './virtualdjLibraryWrite'
import { LIST_BACKUPS, takeBackups } from './virtualdjLibraryWrite'
import { EXT, parseVirtualdjLinkId, SUB, virtualdjListRows } from './virtualdjLists'
import { virtualdjPathKey, virtualdjSpelling } from './virtualdjPaths'

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\r\n'
const NEW_LIST = `${XML_HEAD}<VirtualFolder noDuplicates="no">\r\n</VirtualFolder>\r\n`
const NEW_FOLDER = `${XML_HEAD}<VirtualFolder />\r\n`
const ORDER = 'order'
const WRITING = '.surco-write'
const ATTEMPTS = 3

export function virtualdjListsDir(roots: VirtualdjRoot[]): string | null {
  const home = roots.find(isVirtualdjHome)
  return home ? join(home.dir, 'MyLists') : null
}

export function validVirtualdjListName(name: string): boolean {
  return validVirtualdjName(name, process.platform)
}

interface Snapshot {
  files: Map<string, Buffer>
  dirs: Set<string>
  stamps: Map<string, FileStamp | null>
  temps: string[]
}

interface ListsDraft {
  root: string
  disk: Snapshot
  files: Map<string, Buffer>
  dirs: Set<string>
  // Where each row of a list was on disk, null for one added since. A link names a row by the
  // place it was read at, and an earlier edit of the batch may have moved it. Held with the text
  // it is true of, since not every writer keeps it.
  places: Map<string, { text: string; from: (number | null)[] }>
  // Logged only once this draft is written: a write that finds the lists changed starts over.
  warnings: string[]
}

function snapshotOf(root: string): Snapshot {
  const snap: Snapshot = { files: new Map(), dirs: new Set(), stamps: new Map(), temps: [] }
  const walk = (dir: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    snap.dirs.add(dir)
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith(WRITING)) snap.temps.push(path)
      else if (entry.isFile()) {
        snap.stamps.set(path, fileStampOf(path))
        snap.files.set(path, readFileSync(path))
      }
    }
  }
  walk(root)
  return snap
}

function createListsDraft(root: string): ListsDraft {
  const disk = snapshotOf(root)
  return {
    root,
    disk,
    files: new Map(disk.files),
    dirs: new Set(disk.dirs),
    places: new Map(),
    warnings: [],
  }
}

const textOf = (d: ListsDraft, file: string): string | null =>
  d.files.get(file)?.toString('utf8') ?? null

function put(d: ListsDraft, file: string, text: string): void {
  d.dirs.add(dirname(file))
  d.files.set(file, Buffer.from(text, 'utf8'))
}

function levelOf(d: ListsDraft, parentId: string): string | null {
  if (parentId === 'root') return d.root
  let level = d.root
  for (const name of parentId.split('/')) {
    level = join(level, `${name}${SUB}`)
    if (!d.dirs.has(level)) return null
  }
  return level
}

const namesAt = (d: ListsDraft, level: string): string[] =>
  [...d.files.keys()]
    .filter((file) => dirname(file) === level && file.endsWith(EXT))
    .map((file) => basename(file).slice(0, -EXT.length))

const nfc = (name: string): string => name.normalize('NFC')

const fold = (name: string): string => nfc(name).toLowerCase()

const taken = (d: ListsDraft, level: string, name: string, own?: string): boolean =>
  namesAt(d, level).some((n) => n !== own && fold(n) === fold(name))

function orderAt(d: ListsDraft, level: string): string[] {
  const lines = (textOf(d, join(level, ORDER)) ?? '').split('\n').map((l) => l.replace(/\r$/, ''))
  if (lines.at(-1) === '') lines.pop()
  const listed = new Set(lines.map(nfc))
  return [
    ...lines,
    ...namesAt(d, level)
      .filter((n) => !listed.has(nfc(n)))
      .sort(),
  ]
}

const setOrder = (d: ListsDraft, level: string, names: string[]): void =>
  put(d, join(level, ORDER), names.map((n) => `${n}\n`).join(''))

interface ListNode {
  level: string
  name: string
  file: string
  sub: string
}

function nodeOf(d: ListsDraft, id: string): ListNode | null {
  const names = id.split('/')
  const name = names.pop() as string
  const level = levelOf(d, names.length === 0 ? 'root' : names.join('/'))
  if (level === null) return null
  const file = join(level, `${name}${EXT}`)
  if (!d.files.has(file)) return null
  return { level, name, file, sub: join(level, `${name}${SUB}`) }
}

const inside = (path: string, dir: string): boolean =>
  path === dir || path.startsWith(`${dir}${sep}`)

function moveNode(d: ListsDraft, node: ListNode, level: string, name: string): void {
  const file = join(level, `${name}${EXT}`)
  const sub = join(level, `${name}${SUB}`)
  const swap = (path: string): string =>
    path === node.file ? file : sub + path.slice(node.sub.length)
  for (const [path, bytes] of [...d.files])
    if (path === node.file || inside(path, node.sub)) {
      d.files.delete(path)
      d.files.set(swap(path), bytes)
    }
  for (const dir of [...d.dirs])
    if (inside(dir, node.sub)) {
      d.dirs.delete(dir)
      d.dirs.add(swap(dir))
    }
}

function removeNode(d: ListsDraft, node: ListNode): void {
  for (const path of [...d.files.keys()])
    if (path === node.file || inside(path, node.sub)) d.files.delete(path)
  for (const dir of [...d.dirs]) if (inside(dir, node.sub)) d.dirs.delete(dir)
}

function listFileOf(lists: string, id: string): string {
  const names = id.split('/')
  const name = names.pop() as string
  return join(lists, ...names.map((n) => `${n}${SUB}`), `${name}${EXT}`)
}

const rowsOf = (bytes: Buffer): CrateStamp => ({
  tracks: virtualdjListRows(bytes.toString('utf8')).map((r) => r.path),
})

const sameTracks = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((t, i) => t === b[i])

function listingOf(snap: Snapshot, sub: string): string[] {
  return [...snap.files.keys(), ...[...snap.dirs].filter((dir) => dir !== sub)]
    .filter((path) => inside(path, sub))
    .map((path) => relative(sub, path))
    .sort()
}

function stampNode(snap: Snapshot, file: string, files: Record<string, CrateStamp | null>): void {
  const bytes = snap.files.get(file)
  if (!bytes) return
  files[file] = rowsOf(bytes)
  const sub = `${file.slice(0, -EXT.length)}${SUB}`
  if (!snap.dirs.has(sub)) return
  files[sub] = { tracks: listingOf(snap, sub) }
  for (const [path, inner] of snap.files)
    if (inside(path, sub) && path.endsWith(EXT)) files[path] = rowsOf(inner)
}

const childId = (parentId: string, name: string): string =>
  parentId === 'root' ? name : `${parentId}/${name}`

export function virtualdjEditFiles(
  edit: RekordboxPlaylistEdit,
  roots: VirtualdjRoot[],
): Record<string, CrateStamp | null> {
  const lists = virtualdjListsDir(roots)
  if (!lists || edit.kind === 'insertSeparator') return {}
  const snap = snapshotOf(lists)
  const files: Record<string, CrateStamp | null> = {}
  if (edit.kind === 'create') {
    files[listFileOf(lists, childId(edit.parentId, edit.name.trim()))] = null
    return files
  }
  // The order file is not stamped, as for a move: the lists named are found again when written.
  if (edit.kind === 'sortNodes') return {}
  const own = listFileOf(lists, edit.playlistId)
  if (
    edit.kind === 'add' ||
    edit.kind === 'move' ||
    edit.kind === 'remove' ||
    edit.kind === 'reorder'
  ) {
    const bytes = snap.files.get(own)
    if (bytes) files[own] = rowsOf(bytes)
    return files
  }
  stampNode(snap, own, files)
  const name = basename(own).slice(0, -EXT.length)
  const target =
    edit.kind === 'rename'
      ? join(dirname(own), `${edit.name.trim()}${EXT}`)
      : edit.kind === 'moveNode'
        ? listFileOf(lists, childId(edit.parentId, name))
        : own
  if (fold(target) !== fold(own)) files[target] = null
  return files
}

export function badVirtualdjName(edit: RekordboxPlaylistEdit, roots: VirtualdjRoot[]): boolean {
  if (edit.kind !== 'create' && edit.kind !== 'rename' && edit.kind !== 'moveNode') return false
  if (edit.kind !== 'moveNode' && !validVirtualdjListName(edit.name)) return true
  const lists = virtualdjListsDir(roots)
  if (!lists) return false
  const d = createListsDraft(lists)
  if (edit.kind === 'create') {
    const level = levelOf(d, edit.parentId)
    return level !== null && taken(d, level, edit.name.trim())
  }
  const node = nodeOf(d, edit.playlistId)
  if (!node) return false
  if (edit.kind === 'rename') return taken(d, node.level, edit.name.trim(), node.name)
  const level = levelOf(d, edit.parentId)
  return level !== null && level !== node.level && taken(d, level, node.name)
}

type Row = { text: string } | { path: string; size: number }

const IDX_RE = /(\sidx=")[^"]*(")/

function withIdx(text: string, idx: number): string {
  if (IDX_RE.test(text)) return text.replace(IDX_RE, `$1${idx}$2`)
  return text.replace(/(\s*\/?>)(\s*)$/, ` idx="${idx}"$1$2`)
}

function lineSpans(xml: string): { start: number; end: number; text: string; path: string }[] {
  return virtualdjListRows(xml).map((row) => {
    let start = row.start
    while (start > 0 && (xml[start - 1] === ' ' || xml[start - 1] === '\t')) start--
    let end = row.end
    if (xml.startsWith('\r\n', end)) end += 2
    else if (xml[end] === '\n') end += 1
    return { start, end, text: xml.slice(start, end), path: row.path }
  })
}

function rewrittenList(xml: string, rows: Row[]): string | null {
  const spans = lineSpans(xml)
  const eol = xml.includes('\r\n') || !xml.includes('\n') ? '\r\n' : '\n'
  let head: string
  let tail: string
  let indent = '\t'
  if (spans.length > 0) {
    const placed = [...spans].sort((a, b) => a.start - b.start)
    if (placed.some((s, i) => i > 0 && xml.slice(placed[i - 1].end, s.start).trim() !== ''))
      return null
    head = xml.slice(0, Math.min(...spans.map((s) => s.start)))
    tail = xml.slice(Math.max(...spans.map((s) => s.end)))
    indent = spans[0].text.slice(0, spans[0].text.indexOf('<'))
  } else {
    const close = xml.lastIndexOf('</VirtualFolder>')
    const empty = xml.match(/<VirtualFolder\b([^>]*?)\s*\/>/)
    if (close >= 0) {
      head = xml.slice(0, close)
      tail = xml.slice(close)
    } else if (empty?.index !== undefined) {
      head = `${xml.slice(0, empty.index)}<VirtualFolder${empty[1]}>${eol}`
      tail = `</VirtualFolder>${xml.slice(empty.index + empty[0].length)}`
    } else return null
  }
  const body = rows.map((row, idx) => {
    if (!('text' in row))
      return `${indent}<song path="${escapeXml(row.path)}" size="${row.size}" idx="${idx}" />${eol}`
    const text = withIdx(row.text, idx)
    return text.endsWith('\n') ? text : `${text}${eol}`
  })
  return `${head}${body.join('')}${tail}`
}

type Refused = { refused: RekordboxEditRefusal; report?: PlaylistAddReport }

function sizeOf(file: string): number | null {
  try {
    const stat = statSync(file)
    return stat.isFile() ? stat.size : null
  } catch {
    return null
  }
}

// A separator ref is never a track: it becomes a row for Surco's separator file, as often as
// it comes (a list may hold a file twice), or nothing without one, and it never counts. A
// track the list holds, or named twice, is skipped so an automatic write run twice adds
// nothing; with `repeats` (a user gesture) it goes in again as one more row.
// A link names a line by its place, so it stands only while that line is still the same file.
function placeOfLink(from: (number | null)[], spans: Spans, id: string): number | null {
  const link = parseVirtualdjLinkId(id)
  if (!link) return null
  const place = from.indexOf(link.index)
  const row = spans[place]
  return row && virtualdjPathKey(row.path) === virtualdjPathKey(link.path) ? place : null
}

type Spans = ReturnType<typeof lineSpans>

function placesOf(d: ListsDraft, file: string, xml: string, spans: Spans): (number | null)[] {
  const held = d.places.get(file)
  return held?.text === xml ? held.from : spans.map((_, i) => i)
}

function putRows(d: ListsDraft, file: string, xml: string, spans: Spans, rows: Row[]): boolean {
  const next = rewrittenList(xml, rows)
  if (next === null) return false
  const from = placesOf(d, file, xml, spans)
  const placeOf = new Map<Row, number>(spans.map((span, i) => [span, i]))
  put(d, file, next)
  d.places.set(file, {
    text: next,
    from: rows.map((row) => from[placeOf.get(row) ?? -1] ?? null),
  })
  return true
}

function addTracks(
  d: ListsDraft,
  playlistId: string,
  tracks: PlaylistTrackRef[],
  separator: string | null = null,
  repeats = false,
  beforeLinkId?: string,
): { report: PlaylistAddReport } | Refused {
  const node = nodeOf(d, playlistId)
  const xml = node && !d.dirs.has(node.sub) ? textOf(d, node.file) : null
  if (!node || xml === null) return { refused: 'stale' }
  const spans = lineSpans(xml)
  const before =
    beforeLinkId === undefined
      ? spans.length
      : placeOfLink(placesOf(d, node.file, xml, spans), spans, beforeLinkId)
  if (before === null) return { refused: 'stale' }
  const report: PlaylistAddReport = { added: 0, already: 0, notInCollection: 0, ambiguous: 0 }
  const there = new Set(spans.map((s) => virtualdjPathKey(s.path)))
  const placed: ({ path: string; size: number } | null)[] = []
  for (const track of tracks) {
    if (track.separator) {
      placed.push(null)
      continue
    }
    const file = track.paths[track.paths.length - 1] ?? ''
    const size = sizeOf(file)
    if (!repeats && there.has(virtualdjPathKey(file))) report.already++
    else if (size === null) report.notInCollection++
    else {
      there.add(virtualdjPathKey(file))
      placed.push({ path: virtualdjSpelling(file, xml), size })
      report.added++
    }
  }
  if (report.added === 0) return { refused: 'nothing-to-add', report }
  const settled = settleSeparators(placed, (row) => row === null)
  const size = separator === null ? null : sizeOf(separator)
  const blank =
    separator !== null && size !== null ? { path: virtualdjSpelling(separator, xml), size } : null
  if (separator !== null && blank === null && settled.includes(null))
    d.warnings.push(
      "VirtualDJ: new list created without separators: Surco's separator file is gone",
    )
  const placedRows: Row[] = blank
    ? settled.map((row) => row ?? blank)
    : withoutBreaks(
        settled,
        (row) => row === null,
        (row) => virtualdjPathKey(row?.path ?? ''),
      ).flatMap((row) => row ?? [])
  report.added = placedRows.filter((row) => row !== blank).length
  const rows: Row[] = [...spans.slice(0, before), ...placedRows, ...spans.slice(before)]
  if (!putRows(d, node.file, xml, spans, rows)) return { refused: 'unreadable' }
  return { report }
}

function editRows(
  d: ListsDraft,
  edit: Extract<RekordboxPlaylistEdit, { kind: 'move' | 'remove' | 'reorder' }>,
): RekordboxEditRefusal | null {
  const node = nodeOf(d, edit.playlistId)
  const xml = node && !d.dirs.has(node.sub) ? textOf(d, node.file) : null
  if (!node || xml === null) return 'stale'
  const spans = lineSpans(xml)
  const from = placesOf(d, node.file, xml, spans)
  const positions = (ids: string[]): number[] | null => {
    const out: number[] = []
    for (const id of ids) {
      const place = placeOfLink(from, spans, id)
      if (place === null) return null
      out.push(place)
    }
    return out
  }
  const moving = positions(edit.linkIds)
  if (!moving) return 'stale'
  const all = spans.map((_, i) => i)
  const rest = all.filter((i) => !moving.includes(i))
  let order = rest
  if (edit.kind === 'reorder') {
    if (new Set(moving).size !== moving.length) return 'stale'
    order = [...moving, ...rest]
  }
  if (edit.kind === 'move') {
    const before = edit.beforeLinkId === null ? [] : positions([edit.beforeLinkId])
    if (!before) return 'stale'
    const at = before.length === 0 ? rest.length : rest.indexOf(before[0])
    if (at === -1) return 'stale'
    order = [...rest.slice(0, at), ...all.filter((i) => moving.includes(i)), ...rest.slice(at)]
  }
  const rows = order.map((i) => spans[i])
  return putRows(d, node.file, xml, spans, rows) ? null : 'unreadable'
}

function staleList(d: ListsDraft, op: EditOp): boolean {
  for (const [file, seen] of Object.entries(op.files ?? {})) {
    if (file.endsWith(SUB)) {
      const there = d.disk.dirs.has(file)
      if (seen === null && !there) continue
      if (seen === null || !there || !sameTracks(listingOf(d.disk, file), seen.tracks)) return true
      continue
    }
    const bytes = d.disk.files.get(file)
    if (seen === null && !bytes) continue
    if (seen === null || !bytes || !sameTracks(rowsOf(bytes).tracks, seen.tracks)) return true
  }
  return false
}

function applyTreeEdit(
  d: ListsDraft,
  edit: Extract<
    RekordboxPlaylistEdit,
    { kind: 'create' | 'rename' | 'delete' | 'moveNode' | 'sortNodes' }
  >,
): { createdId?: string } | RekordboxEditRefusal {
  if (edit.kind === 'create') {
    const name = edit.name.trim()
    if (!validVirtualdjListName(name)) return 'bad-name'
    const level = levelOf(d, edit.parentId)
    if (level === null) return 'stale'
    if (taken(d, level, name)) return 'bad-name'
    const order = orderAt(d, level)
    const file = join(level, `${name}${EXT}`)
    if (edit.folder) {
      put(d, file, NEW_FOLDER)
      put(d, join(level, `${name}${SUB}`, ORDER), '')
    } else put(d, file, NEW_LIST)
    setOrder(d, level, [...order, name])
    return { createdId: edit.parentId === 'root' ? name : `${edit.parentId}/${name}` }
  }
  if (edit.kind === 'sortNodes') {
    const level = levelOf(d, edit.parentId)
    if (level === null) return 'stale'
    const names = edit.ids.map((id) => nfc(id.split('/').at(-1) ?? ''))
    setOrder(d, level, sortedSlots(orderAt(d, level), nfc, names))
    return {}
  }
  const node = nodeOf(d, edit.playlistId)
  if (!node) return 'stale'
  const order = orderAt(d, node.level).filter((n) => nfc(n) !== nfc(node.name))
  if (edit.kind === 'delete') {
    removeNode(d, node)
    setOrder(d, node.level, order)
    return {}
  }
  if (edit.kind === 'rename') {
    const name = edit.name.trim()
    if (!validVirtualdjListName(name) || taken(d, node.level, name, node.name)) return 'bad-name'
    if (name === node.name) return {}
    const named = orderAt(d, node.level).map((n) => (nfc(n) === nfc(node.name) ? name : n))
    moveNode(d, node, node.level, name)
    setOrder(d, node.level, named)
    return {}
  }
  const level = levelOf(d, edit.parentId)
  if (level === null || inside(level, node.sub)) return 'stale'
  const same = level === node.level
  if (!same && taken(d, level, node.name)) return 'bad-name'
  const base = same ? order : orderAt(d, level)
  const beforeName = nfc(edit.beforeId?.split('/').at(-1) ?? '')
  const before = edit.beforeId === null ? -1 : base.findIndex((n) => nfc(n) === beforeName)
  const placed =
    before === -1
      ? [...base, node.name]
      : [...base.slice(0, before), node.name, ...base.slice(before)]
  if (!same) {
    moveNode(d, node, level, node.name)
    setOrder(d, node.level, order)
  }
  setOrder(d, level, placed)
  return {}
}

function applyListEdit(d: ListsDraft, op: EditOp): OpOutcome {
  const refused = (reason: RekordboxEditRefusal, report?: PlaylistAddReport): OpOutcome => ({
    id: op.id,
    applied: false,
    reason,
    notices: reason === 'stale' ? [{ code: 'edit-changed', playlist: op.label ?? '' }] : [],
    ...(report && { report }),
  })
  const done = (extra: Partial<OpOutcome> = {}): OpOutcome => ({
    id: op.id,
    applied: true,
    notices: [],
    ...extra,
  })
  if (staleList(d, op)) return refused('stale')
  const { edit } = op
  if (edit.kind === 'add') {
    const added = addTracks(d, edit.playlistId, edit.tracks, null, edit.repeats, edit.beforeLinkId)
    return 'refused' in added ? refused(added.refused, added.report) : done(added)
  }
  if (edit.kind === 'move' || edit.kind === 'remove' || edit.kind === 'reorder') {
    const failed = editRows(d, edit)
    return failed ? refused(failed) : done()
  }
  if (edit.kind === 'insertSeparator') return refused('write-failed')
  const tree = applyTreeEdit(d, edit)
  if (typeof tree === 'string') return refused(tree)
  if (edit.kind !== 'create' || !edit.tracks || !tree.createdId) return done(tree)
  const filled = addTracks(d, tree.createdId, edit.tracks, op.separator?.path ?? null, edit.repeats)
  if ('refused' in filled && filled.refused !== 'nothing-to-add') return refused(filled.refused)
  return done({ ...tree, ...(filled.report && { report: filled.report }) })
}

function listFiles(d: ListsDraft): string[] {
  return [...d.files.keys()].filter(
    (file) => file.endsWith(EXT) && !d.dirs.has(`${file.slice(0, -EXT.length)}${SUB}`),
  )
}

function pickedList(d: ListsDraft, target: TrackOp['wanted'][number]): string | null {
  if (target.id) {
    const node = nodeOf(d, target.id)
    return node && !d.dirs.has(node.sub) ? node.file : null
  }
  const name = target.name.trim()
  if (!validVirtualdjListName(name)) return null
  const there = namesAt(d, d.root).find((n) => fold(n) === fold(name))
  const file = join(d.root, `${there ?? name}${EXT}`)
  if (there) return d.dirs.has(join(d.root, `${there}${SUB}`)) ? null : file
  const order = orderAt(d, d.root)
  put(d, file, NEW_LIST)
  setOrder(d, d.root, [...order, name])
  return file
}

function applyListTrack(d: ListsDraft, op: TrackOp): OpOutcome {
  const notices: RekordboxQueueNotice[] = []
  const key = virtualdjPathKey(op.path)
  const holds = (xml: string): boolean =>
    lineSpans(xml).some((s) => virtualdjPathKey(s.path) === key)
  const changed = (file: string) =>
    notices.push({
      code: 'playlist-changed',
      track: op.label,
      playlist: basename(file).slice(0, -EXT.length),
    })
  const wanted = new Set<string>()
  for (const target of op.wanted) {
    const file = pickedList(d, target)
    const xml = file && textOf(d, file)
    if (!file || xml === null) {
      notices.push({ code: 'playlist-gone', track: op.label, playlist: target.name })
      continue
    }
    wanted.add(file)
    if (holds(xml)) continue
    const size = sizeOf(op.path)
    if (size === null) {
      notices.push({ code: 'file-missing', track: op.label })
      continue
    }
    const spans = lineSpans(xml)
    const added = { path: virtualdjSpelling(op.path, xml), size }
    if (!putRows(d, file, xml, spans, [...spans, added])) changed(file)
  }
  const known = new Set(op.known.map((id) => listFileOf(d.root, id)))
  for (const file of listFiles(d)) {
    const xml = textOf(d, file)
    if (wanted.has(file) || xml === null || !holds(xml)) continue
    const spans = lineSpans(xml)
    const left = spans.filter((s) => virtualdjPathKey(s.path) !== key)
    if (!known.has(file) || !putRows(d, file, xml, spans, left)) changed(file)
  }
  return { id: op.id, applied: true, notices }
}

export interface VirtualdjRowMove {
  from: string
  to: string
  size: number
}

const withRowAttr = (text: string, name: string, value: string): string =>
  text.replace(new RegExp(`(\\s${name}=")[^"]*(")`), (_m, open, close) => `${open}${value}${close}`)

function rewriteHoldingLists(
  d: ListsDraft,
  keys: Set<string>,
  rowsOf: (spans: ReturnType<typeof lineSpans>, xml: string) => Row[],
  leftWarning: string,
): void {
  for (const file of listFiles(d)) {
    const xml = textOf(d, file)
    if (xml === null) continue
    const spans = lineSpans(xml)
    if (!spans.some((s) => keys.has(virtualdjPathKey(s.path)))) continue
    const next = rewrittenList(xml, rowsOf(spans, xml))
    if (next !== null) put(d, file, next)
    else log.warn(`VirtualDJ list ${file} ${leftWarning}`)
  }
}

function movedRows(d: ListsDraft, moves: VirtualdjRowMove[]): void {
  const byFrom = new Map(moves.map((m) => [virtualdjPathKey(m.from), m]))
  rewriteHoldingLists(
    d,
    new Set(byFrom.keys()),
    (spans, xml) => {
      const holds = new Set(spans.map((s) => virtualdjPathKey(s.path)))
      return spans.flatMap((s): Row[] => {
        const move = byFrom.get(virtualdjPathKey(s.path))
        if (!move) return [s]
        const to = virtualdjPathKey(move.to)
        if (to !== virtualdjPathKey(move.from) && holds.has(to)) return []
        return [
          {
            text: withRowAttr(
              withRowAttr(s.text, 'path', escapeXml(virtualdjSpelling(move.to, xml))),
              'size',
              `${move.size}`,
            ),
          },
        ]
      })
    },
    'left on the old files, its rows could not be read',
  )
}

export async function moveVirtualdjListRows(
  moves: VirtualdjRowMove[],
  deps: VirtualdjCommitDeps,
): Promise<VirtualdjCommit> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const lists = virtualdjListsDir(deps.roots())
    if (!lists) return 'nothing'
    const d = createListsDraft(lists)
    movedRows(d, moves)
    const written = await commitLists(d, deps)
    if (written !== 'changed') return written
  }
  return 'cancelled'
}

export async function dropVirtualdjListRows(
  paths: string[],
  deps: VirtualdjCommitDeps,
): Promise<VirtualdjCommit> {
  const keys = new Set(paths.map(virtualdjPathKey))
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const lists = virtualdjListsDir(deps.roots())
    if (!lists) return 'nothing'
    const d = createListsDraft(lists)
    rewriteHoldingLists(
      d,
      keys,
      (spans) => spans.filter((s) => !keys.has(virtualdjPathKey(s.path))),
      'keeps its rows, they could not be read',
    )
    const written = await commitLists(d, deps)
    if (written !== 'changed') return written
  }
  return 'cancelled'
}

// The copies hold files alone, and the DJ puts the whole folder back: one left empty by its last
// list would not come back with it.
function copiedLists(d: ListsDraft, copies: Map<string, string>): string | null {
  const [first] = copies
  if (!first) return null
  const [file, copy] = first
  const folder = copy.slice(0, -relative(d.root, file).length - 1)
  for (const dir of d.disk.dirs) mkdirSync(join(folder, relative(d.root, dir)), { recursive: true })
  return folder
}

type Step = { run: () => void; undo: () => void; files: string[] }

async function commitLists(d: ListsDraft, deps: VirtualdjCommitDeps): Promise<VirtualdjCommit> {
  const writes = [...d.files].filter(([file, bytes]) => !d.disk.files.get(file)?.equals(bytes))
  const removals = [...d.disk.files.keys()].filter((file) => !d.files.has(file))
  const newDirs = [...d.dirs]
    .filter((dir) => !d.disk.dirs.has(dir))
    .sort((a, b) => a.length - b.length)
  const goneDirs = [...d.disk.dirs]
    .filter((dir) => !d.dirs.has(dir))
    .sort((a, b) => b.length - a.length)
  if (writes.length + removals.length + newDirs.length + goneDirs.length === 0) return 'nothing'
  if (writes.some(([file]) => !isUtf8(d.disk.files.get(file) ?? Buffer.alloc(0)))) {
    log.warn('VirtualDJ list holds bytes that are not UTF-8, nothing written')
    return 'unreadable'
  }
  for (const tmp of new Set([...d.disk.temps, ...writes.map(([file]) => `${file}${WRITING}`)]))
    try {
      rmSync(tmp, { force: true })
    } catch (e) {
      log.warn(`VirtualDJ temp ${tmp} not removed`, e)
    }
  if (await deps.virtualdjOpen()) return 'cancelled'
  let copied: string | null
  try {
    await deps.sessionBackup?.()
    copied = copiedLists(
      d,
      takeBackups([...d.disk.files.keys()], {
        ...deps,
        backupDir: join(deps.backupDir, LIST_BACKUPS),
      }),
    )
  } catch (e) {
    log.warn('VirtualDJ lists backup failed', e)
    return 'backup-failed'
  }
  const restore = (file: string): void => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, d.disk.files.get(file) as Buffer)
  }
  const temps = new Set<string>()
  const steps: Step[] = [
    ...removals.map((file) => ({
      run: () => rmSync(file),
      undo: () => restore(file),
      files: [file],
    })),
    ...goneDirs.map((dir) => ({
      run: () => rmdirSync(dir),
      undo: () => mkdirSync(dir, { recursive: true }),
      files: [],
    })),
    ...newDirs.map((dir) => ({ run: () => mkdirSync(dir), undo: () => rmdirSync(dir), files: [] })),
    ...writes.map(([file, bytes]) => {
      const tmp = `${file}${WRITING}`
      return {
        run: () => {
          temps.add(tmp)
          writeFileSync(tmp, bytes)
          renameSync(tmp, file)
          temps.delete(tmp)
        },
        undo: () => (d.disk.files.has(file) ? restore(file) : rmSync(file, { force: true })),
        files: [file],
      }
    }),
  ]
  const touched = new Set<string>()
  const done: Step[] = []
  const broken = (): BrokenFile[] =>
    copied
      ? [
          folderToPutBack(
            d.root,
            copied,
            // One it never got to make tells nothing of whether the DJ put the folder back.
            [...touched].filter((file) => d.disk.files.has(file) || existsSync(file)),
          ),
        ]
      : toMoveOut([...temps, ...done.flatMap((step) => step.files)])
  const rollback = (): boolean => {
    try {
      for (const tmp of temps) rmSync(tmp, { force: true })
      for (const step of done.reverse()) step.undo()
      return true
    } catch (e) {
      log.error('VirtualDJ lists rollback failed', e)
      deps.onBroken?.({ store: 'lists', files: broken() })
      return false
    }
  }
  const refusal = async (): Promise<VirtualdjCommit | null> => {
    if (await deps.virtualdjOpen()) return 'cancelled'
    for (const [file, stamp] of d.disk.stamps) {
      if (touched.has(file)) continue
      const now = fileStampOf(file)
      if (now?.mtimeMs !== stamp?.mtimeMs || now?.size !== stamp?.size) return 'changed'
    }
    return null
  }
  try {
    for (const step of steps) {
      const refused = await refusal()
      if (refused) return rollback() ? refused : 'write-unknown'
      for (const file of step.files) touched.add(file)
      step.run()
      done.push(step)
    }
    return 'written'
  } catch (e) {
    log.warn('VirtualDJ lists write failed', e)
    return rollback() ? 'write-failed' : 'write-unknown'
  }
}

export async function applyVirtualdjListOps(
  ops: QueueOp[],
  deps: VirtualdjCommitDeps & {
    ensureClosed: () => Promise<boolean>
    stillQueued?: (id: string) => boolean
  },
): Promise<BatchResult> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (!(await deps.ensureClosed())) return { ok: false, reason: 'cancelled' }
    const lists = virtualdjListsDir(deps.roots())
    if (!lists) return { ok: false, reason: 'unreadable' }
    const d = createListsDraft(lists)
    const outcomes = ops.map(
      (op): OpOutcome =>
        deps.stillQueued && !deps.stillQueued(op.id)
          ? { id: op.id, applied: false, reason: 'cancelled', notices: [] }
          : op.kind === 'edit'
            ? applyListEdit(d, op)
            : op.kind === 'track'
              ? applyListTrack(d, op)
              : { id: op.id, applied: false, reason: 'write-failed', notices: [] },
    )
    const broke: BrokenStore[] = []
    const written = await commitLists(d, { ...deps, onBroken: (b) => broke.push(b) })
    if (written === 'changed') continue
    if (written !== 'written' && written !== 'nothing')
      return { ok: false, reason: written, ...(broke.length > 0 && { broke }) }
    for (const warning of d.warnings) log.warn(warning)
    return { ok: true, wrote: written === 'written', outcomes }
  }
  log.info('VirtualDJ lists kept changing while Surco wrote, nothing written')
  return { ok: false, reason: 'cancelled' }
}
