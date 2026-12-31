import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, posix, resolve, win32 } from 'node:path'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  AppleMusicTrackMeta,
  CollectionTrack,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import { recentSince } from './traktorPlaylists'
import { parseVirtualdjDatabase, type VirtualdjSong } from './virtualdjDatabase'
import { readVirtualdjLists, type VirtualdjNode, virtualdjLinkId } from './virtualdjLists'
import {
  isVirtualdjDrivePath,
  isWindowsDriveRoot,
  virtualdjPathKey,
  virtualdjSpelledLetter,
  virtualdjSpelling,
  virtualdjWindowsPath,
} from './virtualdjPaths'

export interface VirtualdjLibrary {
  songs: VirtualdjSong[]
  lists: VirtualdjNode[]
}

export interface VirtualdjRoot {
  dir: string
  root: string
  home?: boolean
}

export const isVirtualdjHome = (root: VirtualdjRoot): boolean =>
  root.root === '/' || root.home === true

export function virtualdjHomeDir(
  platform: NodeJS.Platform,
  folders: { home: string; documents: string; localAppData: string },
  exists: (path: string) => boolean = existsSync,
): string {
  if (platform !== 'win32') return join(folders.home, 'Library', 'Application Support', 'VirtualDJ')
  const documents = win32.join(folders.documents, 'VirtualDJ')
  const local = win32.join(folders.localAppData, 'VirtualDJ')
  const holds = (dir: string) => exists(win32.join(dir, 'database.xml'))
  return !holds(documents) && holds(local) ? local : documents
}

export function virtualdjDriveRoots(
  dir: string,
  volumes: string[],
  exists: (path: string) => boolean = existsSync,
): VirtualdjRoot[] {
  const drives = volumes.map((volume) => ({ dir: join(volume, 'VirtualDJ'), root: volume }))
  const homeDrive = drives.find((d) => resolve(d.dir) === resolve(dir))
  return [
    homeDrive ? { ...homeDrive, home: true } : { dir, root: '/' },
    ...drives.filter((d) => d !== homeDrive),
  ].filter((r) => exists(join(r.dir, 'database.xml')))
}

export function virtualdjWindowsRoots(
  dir: string,
  drives: () => readonly string[],
): VirtualdjRoot[] {
  if (!existsSync(join(dir, 'database.xml'))) return []
  return virtualdjDriveRoots(dir, [...drives()])
}

export function virtualdjLibraryRoots(
  dir: string,
  volumesRoot: string,
  exists?: (path: string) => boolean,
): VirtualdjRoot[] {
  let volumes: string[] = []
  try {
    volumes = readdirSync(volumesRoot).map((name) => join(volumesRoot, name))
  } catch {}
  return virtualdjDriveRoots(dir, volumes, exists)
}

// The home library is Local, so a drive keeps its name under Volumes: a drive named Local
// would otherwise share the home library's folder in a copy.
export const virtualdjRootLabel = (root: VirtualdjRoot): string =>
  root.root === '/'
    ? 'Local'
    : isWindowsDriveRoot(root.root)
      ? root.root[0].toUpperCase()
      : posix.join('Volumes', basename(root.root))

// The label a drive's copies carried before it moved under Volumes.
export const virtualdjLegacyRootLabel = (root: VirtualdjRoot): string =>
  root.root === '/' || isWindowsDriveRoot(root.root)
    ? virtualdjRootLabel(root)
    : basename(root.root)

export function virtualdjPathOf(root: VirtualdjRoot, filePath: string): string {
  if (!isVirtualdjDrivePath(filePath)) return filePath
  if (isWindowsDriveRoot(root.root))
    return virtualdjWindowsPath(filePath, root.root[0].toUpperCase())
  if (root.root !== '/') return posix.join(root.root, filePath.slice(3))
  return virtualdjWindowsPath(filePath)
}

export function virtualdjStoredPath(root: VirtualdjRoot, path: string, xml: string): string {
  if (root.root === '/') return virtualdjSpelling(path, xml)
  if (isWindowsDriveRoot(root.root))
    return virtualdjSpelling(path, xml, virtualdjSpelledLetter(xml) ?? root.root[0].toUpperCase())
  const letter = xml.match(/FilePath="([A-Za-z]):\//)?.[1] ?? 'D'
  return `${letter}:/${posix.relative(root.root, path)}`
}

const parsed = new Map<
  string,
  { mtimeMs: number; size: number; root: string; songs: VirtualdjSong[] }
>()

function readSongs(root: VirtualdjRoot): VirtualdjSong[] {
  const file = join(root.dir, 'database.xml')
  let stat: { mtimeMs: number; size: number }
  try {
    stat = statSync(file)
  } catch {
    return []
  }
  const hit = parsed.get(file)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size && hit.root === root.root)
    return hit.songs
  const songs = parseVirtualdjDatabase(readFileSync(file, 'utf8')).map((s) => ({
    ...s,
    path: virtualdjPathOf(root, s.path),
  }))
  parsed.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, root: root.root, songs })
  return songs
}

let combined: { parts: VirtualdjSong[][]; songs: VirtualdjSong[] } | undefined

export function readVirtualdjSongs(roots: VirtualdjRoot[]): VirtualdjSong[] {
  const parts = roots.map(readSongs)
  if (
    !combined ||
    combined.parts.length !== parts.length ||
    combined.parts.some((p, i) => p !== parts[i])
  )
    combined = { parts, songs: parts.flat() }
  return combined.songs
}

export function readVirtualdjLibrary(roots: VirtualdjRoot[]): VirtualdjLibrary {
  const home = roots.find(isVirtualdjHome)
  return {
    songs: readVirtualdjSongs(roots),
    lists: home ? readVirtualdjLists(join(home.dir, 'MyLists')) : [],
  }
}

export function virtualdjSongsByPath(songs: VirtualdjSong[]): Map<string, VirtualdjSong> {
  const byPath = new Map<string, VirtualdjSong>()
  for (const s of songs)
    if (!byPath.has(virtualdjPathKey(s.path))) byPath.set(virtualdjPathKey(s.path), s)
  return byPath
}

function playlists(nodes: VirtualdjNode[]): VirtualdjNode[] {
  return nodes.flatMap((n) => (n.kind === 'playlist' ? [n] : playlists(n.children ?? [])))
}

export function virtualdjListOf(library: VirtualdjLibrary, id: string): VirtualdjNode | undefined {
  return playlists(library.lists).find((n) => n.id === id)
}

// VirtualDJ has no separators of its own, so a DJ's short untitled file is a jingle or a
// sample they play. Only Surco's is a break, known by its path as VirtualDJ may not have
// scanned it yet.
export function virtualdjIsSeparator(path: string, surco?: string): boolean {
  return !!surco && virtualdjPathKey(path) === virtualdjPathKey(surco)
}

function toSource(nodes: VirtualdjNode[], tracks: (paths: string[]) => number): SourceNode[] {
  return nodes.map((n): SourceNode => {
    if (n.kind === 'playlist')
      return { id: n.id, name: n.name, kind: 'playlist', count: tracks(n.paths) }
    const children = toSource(n.children ?? [], tracks)
    return { id: n.id, name: n.name, kind: 'folder', count: children.length, children }
  })
}

export function virtualdjTree(library: VirtualdjLibrary, surco?: string): SourceNode[] {
  return toSource(
    library.lists,
    (paths) => paths.filter((p) => !virtualdjIsSeparator(p, surco)).length,
  )
}

function newestFirst(songs: VirtualdjSong[]): VirtualdjSong[] {
  return songs
    .map((s, order) => ({ s, order }))
    .sort((a, b) => (b.s.firstSeen ?? 0) - (a.s.firstSeen ?? 0) || b.order - a.order)
    .map(({ s }) => s)
}

// Surco's separator, once VirtualDJ scanned it into its database, is a break, not a track,
// as in Traktor.
function tracksOf(library: VirtualdjLibrary, surco?: string): VirtualdjSong[] {
  return library.songs.filter((s) => !virtualdjIsSeparator(s.path, surco))
}

function recentSongs(library: VirtualdjLibrary, now: Date, surco?: string): VirtualdjSong[] {
  const since = recentSince(now)
  return newestFirst(
    tracksOf(library, surco).filter((s) => s.firstSeen !== null && s.firstSeen * 1000 >= since),
  )
}

export function virtualdjRecentCount(
  library: VirtualdjLibrary,
  now: Date = new Date(),
  surco?: string,
): number {
  return recentSongs(library, now, surco).length
}

export function virtualdjTrackCount(library: VirtualdjLibrary, surco?: string): number {
  return tracksOf(library, surco).length
}

export function virtualdjCollection(library: VirtualdjLibrary, surco?: string): CollectionTrack[] {
  return newestFirst(tracksOf(library, surco)).map((s) => ({
    contentId: `virtualdj:${s.path}`,
    path: s.path,
    title: s.title,
    artist: s.artist,
    ...(s.lengthSeconds ? { durationSec: s.lengthSeconds } : {}),
    playCount: s.playCount ?? 0,
    ...(s.firstSeen ? { addedAt: s.firstSeen * 1000 } : {}),
  }))
}

function metaOf(song: VirtualdjSong | undefined): AppleMusicTrackMeta {
  const meta: AppleMusicTrackMeta = {}
  if (song?.secondsPerBeat) meta.bpm = String(Number((60 / song.secondsPerBeat).toFixed(2)))
  if (song?.key) meta.key = song.key
  if (song?.firstSeen) meta.addedAt = song.firstSeen * 1000
  const plays = song?.playCount ?? 0
  if (plays > 0) meta.playCount = plays
  return meta
}

function entryOf(path: string, song?: VirtualdjSong, separator = false): SourcePlaylistEntry {
  return {
    path,
    separator,
    meta: metaOf(song),
    contentId: `virtualdj:${song?.path ?? path}`,
  }
}

export function virtualdjPlaylist(
  library: VirtualdjLibrary,
  id: string,
  now: Date = new Date(),
  surco?: string,
): SourcePlaylistEntry[] {
  if (id === RECENTLY_ADDED_ID)
    return recentSongs(library, now, surco).map((s) => entryOf(s.path, s))
  if (id === ALL_TRACKS_ID)
    return newestFirst(tracksOf(library, surco)).map((s) => entryOf(s.path, s))
  const list = virtualdjListOf(library, id)
  if (!list) return []
  const byPath = virtualdjSongsByPath(library.songs)
  return list.paths.map((path, i) => {
    const song = byPath.get(virtualdjPathKey(path))
    return {
      ...entryOf(path, song, virtualdjIsSeparator(path, surco)),
      linkId: virtualdjLinkId(i, path),
    }
  })
}

export function virtualdjMembership(
  library: VirtualdjLibrary,
  paths: string[],
): Record<string, string[]> {
  const lists = playlists(library.lists).map(
    (n) => [n.id, new Set(n.paths.map(virtualdjPathKey))] as const,
  )
  const known = new Set([
    ...library.songs.map((s) => virtualdjPathKey(s.path)),
    ...lists.flatMap(([, files]) => [...files]),
  ])
  const out: Record<string, string[]> = {}
  for (const path of paths) {
    const file = virtualdjPathKey(path)
    if (!known.has(file)) continue
    out[path] = lists.filter(([, files]) => files.has(file)).map(([id]) => id)
  }
  return out
}
