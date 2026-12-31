import { ALL_TRACKS_ID } from '../shared/allTracks'
import { cueGridDrift } from '../shared/cueGrid'
import { HOT_KINDS } from '../shared/cueRules'
import { MAJOR_NAMES, MINOR_NAMES } from '../shared/keyNames'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import {
  TRAKTOR_CUE_HEX,
  TRAKTOR_HISTORY,
  TRAKTOR_HOT_OFFSET,
  traktorContentId,
} from '../shared/traktorContent'
import type {
  AppleMusicTrackMeta,
  CollectionTrack,
  RowCue,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import { attr, findEntries } from './traktorNml'
import { rekordboxColorOf } from './traktorNmlCues'
import {
  type ModelNode,
  nodeById,
  type PlaylistModel,
  parsePlaylists,
  rowLinkId,
} from './traktorPlaylistModel'

const GRID_TYPE = 4
const RECENT_DAYS = 30
const CUE_RE = /<CUE_V2\b[^>]*>/g

// Traktor colours a hot cue by its type (cue, fade in, fade out, load, loop) and writes a
// COLOR only for the few it paints itself, like the white AutoGrid cue.
export const TRAKTOR_TYPE_COLOR: Record<number, string> = {
  0: TRAKTOR_CUE_HEX,
  1: '#ff8c00',
  2: '#ff8c00',
  3: '#c3af04',
  4: '#ffffff',
  5: '#3ceb50',
}

// The collection the DJ pointed Settings at wins, because some keep theirs outside
// Documents (see traktorNmlPath.ts); otherwise the newest Traktor on the machine, which
// is how the tab knows Traktor is installed at all.
export function nmlPath(
  configured: string,
  detected: () => string[],
  exists: (path: string) => boolean,
): string {
  if (configured !== '' && exists(configured)) return configured
  return detected().find(exists) ?? ''
}

function toTree(nodes: ModelNode[], separators: ReadonlySet<string>): SourceNode[] {
  return nodes.flatMap((n): SourceNode[] => {
    if (n.kind === 'smartlist') return []
    if (n.kind === 'playlist') {
      const count = n.rows.filter((r) => !separators.has(r.key)).length
      return [{ id: n.id, name: n.name, kind: 'playlist', count }]
    }
    const children = toTree(n.children, separators)
    return [{ id: n.id, name: n.name, kind: 'folder', count: children.length, children }]
  })
}

// The counts leave separators out, which costs a pass over the whole collection; a caller
// that never reads the counts passes no separators and skips it.
export function readTraktorTree(
  nml: string,
  separators: ReadonlySet<string> = separatorKeys(nml),
): SourceNode[] {
  return toTree(parsePlaylists(nml)?.root.children ?? [], separators)
}

interface Track {
  key: string
  block: string
  imported: number
}

function importedAt(date: string): number {
  const [y, m, d] = date.split('/').map(Number)
  return y && m && d ? new Date(y, m - 1, d).getTime() : 0
}

function collection(nml: string): Track[] {
  return findEntries(nml)
    .filter((e) => e.file)
    .map((e) => {
      const block = nml.slice(e.start, e.end)
      const info = block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
      return {
        key: `${e.volume}${e.dir}${e.file}`,
        block,
        imported: importedAt(attr(info, 'IMPORT_DATE')),
      }
    })
}

// Traktor stores a path as VOLUME + DIR ("/:Users/:dj/:") + FILE. A drive letter is
// Windows; the boot disk's own name (or none) is the root of macOS; any other volume is
// mounted under /Volumes.
export function traktorFileOf(block: string, bootVolume: string): string {
  const location = block.match(/<LOCATION\b[^>]*>/)?.[0] ?? ''
  return traktorPathOf(
    attr(location, 'VOLUME'),
    attr(location, 'DIR'),
    attr(location, 'FILE'),
    bootVolume,
  )
}

export function traktorPathOf(
  volume: string,
  dir: string,
  file: string,
  bootVolume: string,
): string {
  const path = `${dir.replace(/\/:/g, '/')}${file}`
  if (/^[A-Za-z]:$/.test(volume)) return `${volume}${path.replace(/\//g, '\\')}`
  return volume === '' || volume === bootVolume ? path : `/Volumes/${volume}${path}`
}

function metaOf(block: string): AppleMusicTrackMeta {
  const meta: AppleMusicTrackMeta = {}
  const bpm = Number(attr(block.match(/<TEMPO\b[^>]*>/)?.[0] ?? '', 'BPM'))
  if (bpm > 0) meta.bpm = String(Number(bpm.toFixed(2)))
  const info = block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
  const ranking = Number(attr(info, 'RANKING'))
  if (ranking > 0) meta.rating = Math.round((ranking * 100) / 255)
  const key = keyOf(block) ?? attr(info, 'KEY').trim()
  if (key) meta.key = key
  const added = importedAt(attr(info, 'IMPORT_DATE'))
  if (added) meta.addedAt = added
  const plays = Number(attr(info, 'PLAYCOUNT'))
  if (plays > 0) meta.playCount = plays
  return meta
}

function keyOf(block: string): string | null {
  const value = attr(block.match(/<MUSICAL_KEY\b[^>]*>/)?.[0] ?? '', 'VALUE')
  if (!/^\d+$/.test(value)) return null
  const index = Number(value)
  return (index < 12 ? MAJOR_NAMES[index] : MINOR_NAMES[index - 12]) ?? null
}

function cuesOf(block: string): RowCue[] {
  return [...block.matchAll(CUE_RE)]
    .map(([cue]) => cue)
    .filter((cue) => Number(attr(cue, 'TYPE')) !== GRID_TYPE)
    .map((cue) => ({ cue, hotcue: Number(attr(cue, 'HOTCUE') || '-1') }))
    .filter(({ hotcue }) => hotcue !== 0)
    .map(({ cue, hotcue }) => {
      const kind = HOT_KINDS[hotcue - TRAKTOR_HOT_OFFSET] ?? 0
      const color = attr(cue, 'COLOR') || TRAKTOR_TYPE_COLOR[Number(attr(cue, 'TYPE'))]
      return {
        ms: Number(attr(cue, 'START')),
        kind,
        color: kind === 0 ? null : rekordboxColorOf(color ?? null),
      }
    })
}

function gridBeatsOf(block: string): number[] {
  const marker = block
    .match(/<CUE_V2\b[^>]*>\s*<GRID\b[^>]*>/g)
    ?.find((el) => Number(attr(el, 'TYPE')) === GRID_TYPE)
  const bpm = Number(attr(marker?.match(/<GRID\b[^>]*>/)?.[0] ?? '', 'BPM'))
  if (!marker || !(bpm > 0)) return []
  const anchor = Number(attr(marker, 'START'))
  return [anchor, anchor + 60000 / bpm]
}

// The thumbnail Traktor keeps for a cover id, as a URL the list can draw, or undefined when
// its cache holds none. See traktorCoverFile.
export type TraktorCoverUrlOf = (coverId: string) => string | undefined

function entryOf(
  track: Track | undefined,
  bootVolume: string,
  coverUrlOf?: TraktorCoverUrlOf,
): SourcePlaylistEntry {
  if (!track) return { path: null, separator: false, meta: {} }
  const head = track.block.match(/<ENTRY\b[^>]*>/)?.[0] ?? ''
  const info = track.block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
  const coverId = attr(info, 'COVERARTID')
  const coverUrl = coverId ? coverUrlOf?.(coverId) : undefined
  const cues = cuesOf(track.block)
  const drift = cueGridDrift(
    cues.map((c) => c.ms),
    gridBeatsOf(track.block),
  )
  return {
    path: traktorFileOf(track.block, bootVolume),
    separator: false,
    meta: metaOf(track.block),
    contentId: traktorContentId(track.key),
    preview: {
      title: attr(head, 'TITLE').trim(),
      artist: attr(head, 'ARTIST').trim(),
      durationSec: Number(attr(info, 'PLAYTIME_FLOAT') || attr(info, 'PLAYTIME')) || 0,
      ...(drift === null ? {} : { gridDriftMs: drift }),
      ...(coverUrl ? { coverUrl } : {}),
      cues,
    },
  }
}

// The collection's keys and, for adding a dropped file, the keys behind each file path
// (composed, as macOS may hand the same name decomposed).
export function traktorCollectionIndex(
  nml: string,
  bootVolume: string,
): { keys: Set<string>; byPath: Map<string, string[]> } {
  const tracks = collection(nml)
  const byPath = new Map<string, string[]>()
  for (const t of tracks) {
    const path = traktorFileOf(t.block, bootVolume).normalize('NFC')
    byPath.set(path, [...(byPath.get(path) ?? []), t.key])
  }
  return { keys: new Set(tracks.map((t) => t.key)), byPath }
}

// A separator is recognised by what it is, as in rekordbox: a blank file of a second or two.
export function isTraktorSeparator(block: string): boolean {
  const head = block.match(/<ENTRY\b[^>]*>/)?.[0] ?? ''
  const playtime = attr(block.match(/<INFO\b[^>]*>/)?.[0] ?? '', 'PLAYTIME')
  return attr(head, 'TITLE').trim() === '' && playtime !== '' && Number(playtime) <= 2
}

function isSeparator(track: Track): boolean {
  return isTraktorSeparator(track.block)
}

function separatorKeys(nml: string): Set<string> {
  return new Set(
    collection(nml)
      .filter(isSeparator)
      .map((t) => t.key),
  )
}

// The DJ's own separator, to copy when one is inserted: among the separator files, the one
// the playlists use most. One no playlist holds may be an untagged sample or a broken file,
// so it is never taken for theirs.
export function traktorSeparatorKey(
  nml: string,
  model: PlaylistModel | null = parsePlaylists(nml),
): string | null {
  const uses = new Map([...separatorKeys(nml)].map((key) => [key, 0]))
  const walk = (node: ModelNode): void => {
    for (const row of node.rows) {
      const n = uses.get(row.key)
      if (n !== undefined) uses.set(row.key, n + 1)
    }
    node.children.forEach(walk)
  }
  if (model) walk(model.root)
  const [top] = [...uses].sort((a, b) => b[1] - a[1])
  return top && top[1] > 0 ? top[0] : null
}

export function recentSince(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - RECENT_DAYS).getTime()
}

// Traktor dates an import to the day only; within a day the later ENTRY is the later
// import, since Traktor appends new tracks to the end of the collection.
function newestFirst(tracks: Track[]): Track[] {
  return tracks
    .map((t, order) => ({ t, order }))
    .sort((a, b) => b.t.imported - a.t.imported || b.order - a.order)
    .map(({ t }) => t)
}

function recentTracks(nml: string, now: Date): Track[] {
  const since = recentSince(now)
  return newestFirst(collection(nml).filter((t) => t.imported >= since && !isSeparator(t)))
}

export function readTraktorRecentCount(nml: string, now: Date = new Date()): number {
  return recentTracks(nml, now).length
}

function allTracks(nml: string): Track[] {
  return newestFirst(collection(nml).filter((t) => !isSeparator(t)))
}

export function readTraktorCollection(nml: string, bootVolume: string): CollectionTrack[] {
  return allTracks(nml).map((track) => {
    const head = track.block.match(/<ENTRY\b[^>]*>/)?.[0] ?? ''
    const info = track.block.match(/<INFO\b[^>]*>/)?.[0] ?? ''
    const durationSec = Number(attr(info, 'PLAYTIME_FLOAT') || attr(info, 'PLAYTIME')) || 0
    return {
      contentId: traktorContentId(track.key),
      path: traktorFileOf(track.block, bootVolume),
      title: attr(head, 'TITLE').trim(),
      artist: attr(head, 'ARTIST').trim(),
      ...(durationSec > 0 ? { durationSec } : {}),
      playCount: Number(attr(info, 'PLAYCOUNT')) || 0,
      ...(track.imported ? { addedAt: track.imported } : {}),
    }
  })
}

export function readTraktorTrackCount(nml: string): number {
  return allTracks(nml).length
}

export function readTraktorPlaylist(
  nml: string,
  id: string,
  bootVolume: string,
  now: Date = new Date(),
  coverUrlOf?: TraktorCoverUrlOf,
): SourcePlaylistEntry[] {
  const entry = (t: Track | undefined) => entryOf(t, bootVolume, coverUrlOf)
  if (id === RECENTLY_ADDED_ID) return recentTracks(nml, now).map(entry)
  if (id === ALL_TRACKS_ID) return allTracks(nml).map(entry)
  const list = nodeById(parsePlaylists(nml), id)
  if (list?.kind !== 'playlist') return []
  const tracks = collection(nml)
  const byKey = new Map(tracks.map((t) => [t.key, t]))
  const separators = new Set(tracks.filter(isSeparator).map((t) => t.key))
  return list.rows.map((row, i) => ({
    ...entry(byKey.get(row.key)),
    ...(separators.has(row.key) && { separator: true }),
    linkId: rowLinkId(list, i),
  }))
}

export function readTraktorPlayedTogether(
  nml: string,
  ids: readonly string[],
  bootVolume: string,
): string[][] {
  const model = parsePlaylists(nml)
  if (!model) return []
  const tracks = collection(nml)
  const byKey = new Map(tracks.map((t) => [t.key, t]))
  const separators = new Set(tracks.filter(isSeparator).map((t) => t.key))
  const sequences: string[][] = []
  for (const id of ids) {
    const list = nodeById(model, id)
    if (list?.kind !== 'playlist') continue
    let current: string[] = []
    for (const row of list.rows) {
      const track = byKey.get(row.key)
      if (track && !separators.has(row.key)) {
        current.push(traktorFileOf(track.block, bootVolume).normalize('NFC'))
        continue
      }
      if (current.length > 0) sequences.push(current)
      current = []
    }
    if (current.length > 0) sequences.push(current)
  }
  return sequences
}

export function traktorMembershipOf(
  nml: string,
  bootVolume: string,
): (path: string) => string[] | undefined {
  const { byPath } = traktorCollectionIndex(nml, bootVolume)
  const listsOf = new Map<string, string[]>()
  const walk = (node: ModelNode): void => {
    if (node.kind === 'playlist' && !(node.parent?.id === 'root' && node.name === TRAKTOR_HISTORY))
      for (const key of new Set(node.rows.map((r) => r.key))) {
        const held = listsOf.get(key)
        if (held) held.push(node.id)
        else listsOf.set(key, [node.id])
      }
    node.children.forEach(walk)
  }
  const model = parsePlaylists(nml)
  if (model) walk(model.root)
  return (path) => {
    const keys = byPath.get(path.normalize('NFC')) ?? []
    return keys.length === 1 ? (listsOf.get(keys[0]) ?? []) : undefined
  }
}

export function readTraktorMembership(
  nml: string,
  paths: string[],
  bootVolume: string,
): Record<string, string[]> {
  const playlistsOf = traktorMembershipOf(nml, bootVolume)
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const playlists = playlistsOf(path)
    if (playlists) out[path] = playlists
  }
  return out
}
