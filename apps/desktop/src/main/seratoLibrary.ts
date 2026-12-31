import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix } from 'node:path'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  AppleMusicTrackMeta,
  CollectionTrack,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import { crateTrackPaths, seratoLinkId } from './seratoCrateFile'
import {
  crateTree,
  parseSeratoCrate,
  parseSeratoDatabase,
  type SeratoCrateNode,
  type SeratoTrack,
  seratoDatabaseTruncated,
} from './seratoDatabase'
import { recentSince } from './traktorPlaylists'

export interface SeratoLibraryRoot {
  dir: string
  root: string
}

export type SeratoLibraryTrack = SeratoTrack & { file: string }

export interface SeratoLibrary {
  tracks: SeratoLibraryTrack[]
  crates: Map<string, string[]>
  links: Map<string, string[]>
  unreadable: string[]
}

export function seratoLibraryRoots(
  home: string,
  volumes: string[],
  exists: (path: string) => boolean = existsSync,
): SeratoLibraryRoot[] {
  return [
    { dir: join(home, 'Music', '_Serato_'), root: '/' },
    ...volumes.map((volume) => ({ dir: join(volume, '_Serato_'), root: volume })),
  ].filter((r) => exists(r.dir))
}

const parsed = new Map<string, { mtimeMs: number; size: number; value: unknown }>()

function parsedFile<T>(file: string, parse: (bytes: Buffer) => T): T {
  const { mtimeMs, size } = statSync(file)
  const hit = parsed.get(file)
  if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.value as T
  const value = parse(readFileSync(file))
  parsed.set(file, { mtimeMs, size, value })
  return value
}

function readRoot({ dir, root }: SeratoLibraryRoot): SeratoLibrary {
  const fileOf = (path: string) => posix.join(root, path)
  const database = parsedFile(join(dir, 'database V2'), (bytes) => ({
    tracks: parseSeratoDatabase(bytes),
    truncated: seratoDatabaseTruncated(bytes),
  }))
  const tracks = database.tracks.map((t) => ({ ...t, file: fileOf(t.path) }))
  const subcrates = join(dir, 'Subcrates')
  const names = existsSync(subcrates) ? readdirSync(subcrates) : []
  const crates = new Map<string, string[]>()
  const links = new Map<string, string[]>()
  for (const name of names.filter((n) => n.endsWith('.crate'))) {
    const file = join(subcrates, name)
    const rows = readCrate(file)
    if (!rows) continue
    const id = name.slice(0, -'.crate'.length)
    crates.set(id, rows.files.map(fileOf))
    links.set(
      id,
      rows.links.map(({ index, path }) => seratoLinkId(index, file, path)),
    )
  }
  return { tracks, crates, links, unreadable: database.truncated ? [dir] : [] }
}

type CrateRows = { files: string[]; links: { index: number; path: string }[] }

function crateRows(bytes: Uint8Array): CrateRows {
  const files = parseSeratoCrate(bytes)
  const paths = crateTrackPaths(bytes)
  const links = paths
    ? paths.flatMap((path, index) => (path ? [{ index, path }] : []))
    : files.map((path, index) => ({ index, path }))
  return { files, links }
}

function readCrate(file: string): CrateRows | null {
  try {
    return parsedFile(file, crateRows)
  } catch {
    return null
  }
}

export function readSeratoLibrary(roots: SeratoLibraryRoot[]): SeratoLibrary {
  const library: SeratoLibrary = { tracks: [], crates: new Map(), links: new Map(), unreadable: [] }
  for (const root of roots) {
    let part: SeratoLibrary
    try {
      part = readRoot(root)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') library.unreadable.push(root.dir)
      continue
    }
    library.tracks.push(...part.tracks)
    library.unreadable.push(...part.unreadable)
    for (const [id, files] of part.crates) {
      library.crates.set(id, [...(library.crates.get(id) ?? []), ...files])
      library.links.set(id, [...(library.links.get(id) ?? []), ...(part.links.get(id) ?? [])])
    }
  }
  return library
}

function toSource(nodes: SeratoCrateNode[], crates: Map<string, string[]>): SourceNode[] {
  return nodes.map((n): SourceNode => {
    const own = crates.get(n.id)
    if (n.children.length === 0)
      return { id: n.id, name: n.name, kind: 'playlist', count: own?.length ?? 0 }
    const children = toSource(n.children, crates)
    if (own) return { id: n.id, name: n.name, kind: 'playlist', count: own.length, children }
    return { id: n.id, name: n.name, kind: 'folder', count: children.length, children }
  })
}

export function seratoTree(library: SeratoLibrary): SourceNode[] {
  return toSource(crateTree([...library.crates.keys()].map((id) => `${id}.crate`)), library.crates)
}

function newestFirst(tracks: SeratoLibraryTrack[]): SeratoLibraryTrack[] {
  return tracks
    .map((t, order) => ({ t, order }))
    .sort((a, b) => (b.t.addedAt ?? 0) - (a.t.addedAt ?? 0) || b.order - a.order)
    .map(({ t }) => t)
}

function recentTracks(library: SeratoLibrary, now: Date): SeratoLibraryTrack[] {
  const since = recentSince(now)
  return newestFirst(library.tracks.filter((t) => t.addedAt !== null && t.addedAt * 1000 >= since))
}

export function seratoRecentCount(library: SeratoLibrary, now: Date = new Date()): number {
  return recentTracks(library, now).length
}

export function seratoTrackCount(library: SeratoLibrary): number {
  return library.tracks.length
}

export function seratoCollection(library: SeratoLibrary): CollectionTrack[] {
  return newestFirst(library.tracks).map((t) => ({
    contentId: `serato:${t.file}`,
    path: t.file,
    title: t.title,
    artist: t.artist,
    ...(t.durationSec === undefined ? {} : { durationSec: t.durationSec }),
    playCount: t.playCount ?? 0,
    ...(t.addedAt ? { addedAt: t.addedAt * 1000 } : {}),
  }))
}

function metaOf(track: SeratoLibraryTrack | undefined): AppleMusicTrackMeta {
  const meta: AppleMusicTrackMeta = {}
  const bpm = Number(track?.bpm)
  if (bpm > 0) meta.bpm = String(Number(bpm.toFixed(2)))
  if (track?.key) meta.key = track.key
  if (track?.addedAt) meta.addedAt = track.addedAt * 1000
  if (track?.playCount) meta.playCount = track.playCount
  return meta
}

function entryOf(file: string, track?: SeratoLibraryTrack): SourcePlaylistEntry {
  return { path: file, separator: false, meta: metaOf(track), contentId: `serato:${file}` }
}

export function seratoPlaylist(
  library: SeratoLibrary,
  id: string,
  now: Date = new Date(),
): SourcePlaylistEntry[] {
  if (id === RECENTLY_ADDED_ID) return recentTracks(library, now).map((t) => entryOf(t.file, t))
  if (id === ALL_TRACKS_ID) return newestFirst(library.tracks).map((t) => entryOf(t.file, t))
  const byFile = new Map(library.tracks.map((t) => [t.file.normalize('NFC'), t]))
  const links = library.links.get(id) ?? []
  return (library.crates.get(id) ?? []).map((file, i) => ({
    ...entryOf(file, byFile.get(file.normalize('NFC'))),
    linkId: links[i],
  }))
}

export function seratoMembership(
  library: SeratoLibrary,
  paths: string[],
): Record<string, string[]> {
  const known = new Set(library.tracks.map((t) => t.file.normalize('NFC')))
  const crates = [...library.crates].map(
    ([id, files]) => [id, new Set(files.map((f) => f.normalize('NFC')))] as const,
  )
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const file = path.normalize('NFC')
    if (!known.has(file)) continue
    out[path] = crates
      .filter(([, files]) => files.has(file))
      .map(([id]) => id)
      .sort()
  }
  return out
}
