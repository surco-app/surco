import { existsSync, readFileSync, statSync } from 'node:fs'
import { posix } from 'node:path'
import log from 'electron-log/main'
import type { BrokenStore } from '../shared/recovery'
import { sameName, saysNew } from '../shared/sameName'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { DRIVE_NOTICE, type DriveAccess, macDriveOf, throughBootLink } from './macDrive'
import type { RekordboxRepoint } from './rekordboxBatch'
import type { OpOutcome, TagsOp, TrackOp } from './rekordboxQueueOps'
import type { SeratoTagField } from './seratoDatabaseWrite'
import { songIn } from './virtualdjCuesWrite'
import { parseVirtualdjDatabase } from './virtualdjDatabase'
import {
  virtualdjEmptyDatabase,
  virtualdjLengthWritable,
  virtualdjSongBlock,
  virtualdjTakesSongs,
  withVirtualdjSongMoved,
  withVirtualdjTags,
} from './virtualdjDatabaseWrite'
import {
  isVirtualdjHome,
  type VirtualdjRoot,
  virtualdjPathOf,
  virtualdjStoredPath,
} from './virtualdjLibrary'
import {
  commitVirtualdjDraft,
  createVirtualdjDraft,
  type VirtualdjCommit,
  type VirtualdjCommitDeps,
  type VirtualdjDraft,
  virtualdjDatabaseOf,
} from './virtualdjLibraryWrite'
import { readVirtualdjLists, type VirtualdjNode } from './virtualdjLists'
import { moveVirtualdjListRows, virtualdjListsDir } from './virtualdjListsWrite'
import { isVirtualdjDrivePath, isWindowsDriveRoot, virtualdjPathKey } from './virtualdjPaths'

const ATTEMPTS = 3
const LENGTH_TOLERANCE_S = 0.000001

const letterOf = (path: string): string => path[0].toUpperCase()

export function virtualdjRootFor(path: string, roots: VirtualdjRoot[]): VirtualdjRoot | null {
  if (isVirtualdjDrivePath(path))
    return (
      roots.find((r) => isWindowsDriveRoot(r.root) && letterOf(r.root) === letterOf(path)) ??
      roots.find(
        (r) => r.root === '/' && isVirtualdjDrivePath(r.dir) && letterOf(r.dir) === letterOf(path),
      ) ??
      null
    )
  return (
    roots.find((r) => r.root !== '/' && path.startsWith(`${r.root}/`)) ??
    (path.startsWith('/Volumes/') ? null : roots.find((r) => r.root === '/')) ??
    null
  )
}

export function virtualdjHeld(roots: VirtualdjRoot[]): (path: string) => boolean {
  const held = new Set(
    roots.flatMap((root) => {
      const file = virtualdjDatabaseOf(root)
      if (!existsSync(file)) return []
      return parseVirtualdjDatabase(readFileSync(file, 'utf8')).map((s) =>
        virtualdjPathKey(virtualdjPathOf(root, s.path)),
      )
    }),
  )
  return (path) => held.has(virtualdjPathKey(path))
}

function virtualdjListed(roots: VirtualdjRoot[]): (path: string) => boolean {
  const dir = virtualdjListsDir(roots)
  const listed = new Set(
    (dir ? readVirtualdjLists(dir) : []).flatMap(function paths(n: VirtualdjNode): string[] {
      return n.kind === 'playlist'
        ? n.paths.map(virtualdjPathKey)
        : (n.children ?? []).flatMap(paths)
    }),
  )
  return (path) => listed.has(virtualdjPathKey(path))
}

export function virtualdjHeldOrListed(roots: VirtualdjRoot[]): (path: string) => boolean {
  const held = virtualdjHeld(roots)
  const listed = virtualdjListed(roots)
  return (path) => held(path) || listed(path)
}

export function virtualdjLibraryHas(
  roots: VirtualdjRoot[],
): (path: string, from?: string) => boolean {
  const has = virtualdjHeld(roots)
  return (path, from) =>
    !virtualdjRootFor(path, roots) || has(path) || (from !== undefined && has(from))
}

export async function virtualdjCannotFollow(
  roots: VirtualdjRoot[],
  from: string,
  to: string,
  lengthOf?: (path: string) => Promise<number | undefined>,
): Promise<boolean> {
  const key = virtualdjPathKey
  for (const root of roots) {
    const file = virtualdjDatabaseOf(root)
    if (!existsSync(file)) continue
    const paths = parseVirtualdjDatabase(readFileSync(file, 'utf8')).map((s) =>
      key(virtualdjPathOf(root, s.path)),
    )
    if (!paths.includes(key(from))) continue
    if (virtualdjRootFor(to, roots) !== root || (key(to) !== key(from) && paths.includes(key(to))))
      return true
    const length = await lengthOf?.(to).catch(() => undefined)
    return length !== undefined && !virtualdjLengthWritable(length)
  }
  return false
}

function sizeOf(path: string): number | null {
  try {
    const stat = statSync(path)
    return stat.isFile() ? stat.size : null
  } catch {
    return null
  }
}

interface Held {
  xml: string
  keys: Set<string>
  stored: Set<string>
}

const heldIn = new WeakMap<VirtualdjDraft, Map<string, { rewrites: number; held: Held | null }>>()

// What a database of the draft holds, read once while only songs are added: a transfer adds
// thousands of tracks in one batch, and reading the whole database again for each one made
// 8.000 take a minute and a half.
function heldBy(draft: VirtualdjDraft, root: VirtualdjRoot): Held | null {
  const file = virtualdjDatabaseOf(root)
  let files = heldIn.get(draft)
  if (!files) {
    files = new Map()
    heldIn.set(draft, files)
  }
  const known = files.get(file)
  if (known && known.rewrites === draft.rewrites(file)) return known.held
  const xml = draft.read(file)
  const songs = xml === null ? null : draft.songsOf(file)
  const held =
    xml === null || songs === null
      ? null
      : {
          xml,
          keys: new Set(songs.map((s) => virtualdjPathKey(virtualdjPathOf(root, s.path)))),
          stored: new Set(songs.map((s) => s.path)),
        }
  files.set(file, { rewrites: draft.rewrites(file), held })
  return held
}

const heldAnywhere = (draft: VirtualdjDraft, roots: VirtualdjRoot[], path: string): boolean =>
  roots.some((root) => heldBy(draft, root)?.keys.has(virtualdjPathKey(path)))

// A Mac drive with no VirtualDJ database yet gets the one VirtualDJ would make there, in the
// draft, once a track of the batch is going in on that drive: empty is that database.
function newDriveRoot(
  draft: VirtualdjDraft,
  path: string,
  roots: VirtualdjRoot[],
  volumes: string,
): { root: VirtualdjRoot; path: string; access: DriveAccess; empty?: string } | null {
  const on = macDriveOf(path, volumes, roots, draft)
  const home = roots.find(isVirtualdjHome)
  if (!on || !home || home.root !== '/') return null
  const found = { path: on.path, access: on.access }
  const known = roots.find((r) => r.root === on.drive)
  if (known) return { ...found, root: known }
  const root: VirtualdjRoot = { dir: posix.join(on.drive, 'VirtualDJ'), root: on.drive }
  if (draft.read(virtualdjDatabaseOf(root)) !== null) return { ...found, root }
  const homeXml = draft.read(virtualdjDatabaseOf(home))
  const empty = homeXml === null ? null : virtualdjEmptyDatabase(homeXml)
  if (empty === null) return null
  return { ...found, root, empty }
}

export function applyVirtualdjTrack(
  draft: VirtualdjDraft,
  op: TrackOp,
  roots: VirtualdjRoot[],
  volumes: string,
): OpOutcome {
  const done: OpOutcome = { id: op.id, applied: true, notices: [] }
  const notAdded: OpOutcome = {
    id: op.id,
    applied: false,
    notices: [{ code: 'not-added', track: op.label }],
  }
  if (heldAnywhere(draft, roots, op.path) || (!op.add && op.wanted.length === 0)) return done
  if (op.from && heldAnywhere(draft, roots, op.from))
    return {
      id: op.id,
      applied: op.wanted.length > 0,
      uncounted: true,
      notices: op.wanted.map((target) => ({
        code: 'source-in-virtualdj',
        track: op.label,
        playlist: target.name,
      })),
    }
  // How VirtualDJ stores a network path is not measured: no database takes one new.
  if (/^[\\/]{2}/.test(op.path))
    return { ...notAdded, notices: [{ code: 'network-path', track: op.label }] }
  // A disk that did not answer is not read either: reading it would hang the batch.
  if (macDriveOf(op.path, volumes, roots, draft)?.access === 'silent')
    return { ...notAdded, notices: [{ code: 'disk-not-answering', track: op.label }] }
  const onDrive = newDriveRoot(draft, op.path, roots, volumes)
  const file = onDrive?.path ?? throughBootLink(op.path, volumes, draft)
  const root = onDrive?.root ?? virtualdjRootFor(file, roots)
  if (!root) return { ...notAdded, notices: [{ code: 'disk-unknown', track: op.label }] }
  const empty = onDrive?.empty
  const held =
    empty === undefined ? heldBy(draft, root) : { xml: empty, keys: new Set(), stored: new Set() }
  const size = sizeOf(file)
  if (size === null) return { ...notAdded, notices: [{ code: 'file-missing', track: op.label }] }
  if (!held || !op.meta) return notAdded
  // The songs added before this one spell their paths after the ones held, so the database
  // as read spells this one the same.
  const path = virtualdjStoredPath(root, file, held.xml)
  // Held under another spelling of the drive's name: already there.
  if (held.stored.has(path)) return done
  // Writing there would fail the whole batch, the other disks' tracks with it.
  if (onDrive && onDrive.access !== 'writable')
    return { ...notAdded, notices: [{ code: DRIVE_NOTICE[onDrive.access], track: op.label }] }
  if (!virtualdjTakesSongs(held.xml))
    return { ...notAdded, notices: [{ code: 'library-unwritable', track: op.label }] }
  if (empty !== undefined) draft.write(virtualdjDatabaseOf(root), empty)
  draft.append(
    virtualdjDatabaseOf(root),
    virtualdjSongBlock({
      path,
      size,
      title: op.meta.title,
      artist: op.meta.artist,
      album: op.meta.album,
      genre: op.meta.genre,
    }),
  )
  const heldNow = heldBy(draft, root) ?? held
  heldNow.stored.add(path)
  heldNow.keys.add(virtualdjPathKey(virtualdjPathOf(root, path)))
  return done
}

const TAG: Record<SeratoTagField, 'Title' | 'Author' | 'Album' | 'Genre'> = {
  tsng: 'Title',
  tart: 'Author',
  talb: 'Album',
  tgen: 'Genre',
}

const HELD: Record<SeratoTagField, 'title' | 'artist' | 'album' | 'genre'> = {
  tsng: 'title',
  tart: 'artist',
  talb: 'album',
  tgen: 'genre',
}

export function applyVirtualdjTags(
  draft: VirtualdjDraft,
  op: TagsOp,
  roots: VirtualdjRoot[],
): OpOutcome {
  const refused = (code: 'tags-not-in-library' | 'tags-changed'): OpOutcome => ({
    id: op.id,
    applied: false,
    notices: [{ code, track: op.label }],
  })
  const found = songIn(draft, roots, op.path)
  if (!found) return refused('tags-not-in-library')
  const { file, xml, song } = found
  const from = Object.entries(op.from ?? {}) as [SeratoTagField, string][]
  const fields = Object.entries(op.fields) as [SeratoTagField, string][]
  if (fields.every(([tag, to]) => saysNew(song[HELD[tag]], { from: op.from?.[tag] ?? '', to })))
    return { id: op.id, applied: true, notices: [] }
  if (!from.every(([tag, was]) => sameName(song[HELD[tag]], was))) return refused('tags-changed')
  const tags: Partial<Record<'Title' | 'Author' | 'Album' | 'Genre', string>> = {}
  for (const [tag, value] of Object.entries(op.fields) as [SeratoTagField, string][])
    tags[TAG[tag]] = value
  const next = withVirtualdjTags(xml, song.path, tags)
  if (next === null) return refused('tags-not-in-library')
  draft.write(file, next)
  return { id: op.id, applied: true, notices: [] }
}

export interface VirtualdjRepointFacts {
  size: number | null
  lengthSeconds?: number
  endSeconds?: number
  bitrateKbps?: number
}

export interface VirtualdjAudio {
  sampleRate?: number
  bitrateKbps?: number
}

export function virtualdjBitrateKbps(probe: { bitRate?: number }): number | undefined {
  return probe.bitRate ? Math.round(probe.bitRate / 1000) : undefined
}

function movedSong(
  draft: VirtualdjDraft,
  repoint: RekordboxRepoint,
  facts: VirtualdjRepointFacts,
  roots: VirtualdjRoot[],
  listed: (path: string) => boolean,
): LibraryRepointResult {
  if (facts.size === null) return { written: false, reason: 'output-missing' }
  const found = songIn(draft, roots, repoint.from)
  const landed = (): LibraryRepointResult =>
    songIn(draft, roots, repoint.to)?.song.size === facts.size
      ? { written: true }
      : { written: false, reason: 'no-match' }
  if (!found) return listed(repoint.from) ? { written: true } : landed()
  const { root, file, xml, song } = found
  const shiftedAlready =
    !!repoint.engineShift?.trimmedMs &&
    facts.lengthSeconds !== undefined &&
    song.lengthSeconds !== null &&
    Math.abs(song.lengthSeconds - facts.lengthSeconds) < LENGTH_TOLERANCE_S
  if (
    repoint.from === repoint.to &&
    (repoint.fromBytes === undefined || song.size !== repoint.fromBytes || shiftedAlready)
  )
    return landed()
  if (virtualdjRootFor(repoint.to, roots) !== root)
    return { written: false, reason: 'other-volume' }
  const wanted = virtualdjPathKey(repoint.to)
  const taken = parseVirtualdjDatabase(xml).some(
    (s) => s.path !== song.path && virtualdjPathKey(virtualdjPathOf(root, s.path)) === wanted,
  )
  if (taken)
    return { written: false, reason: existsSync(repoint.from) ? 'song-taken' : 'song-taken-gone' }
  const path = virtualdjStoredPath(root, repoint.to, xml)
  const shift = repoint.engineShift
  if (facts.endSeconds !== undefined && !virtualdjLengthWritable(facts.endSeconds))
    return { written: false, reason: 'unwritable' }
  const moved = withVirtualdjSongMoved(
    xml,
    song.path,
    {
      path,
      size: facts.size,
      lengthSeconds: facts.lengthSeconds,
      bitrateKbps: facts.bitrateKbps ?? (repoint.from === repoint.to ? undefined : null),
    },
    -(shift?.trimmedMs ?? 0) / 1000,
    shift ? (facts.endSeconds ?? null) : null,
    repoint.reanalyse === true,
  )
  if (moved === null) return { written: false, reason: 'unwritable' }
  const names = repoint.names ?? {}
  const named = Object.values(names).some(Boolean)
    ? withVirtualdjTags(moved, path, {
        Title: names.title?.to,
        Author: names.artist?.to,
        Album: names.album?.to,
        Genre: names.genre?.to,
      })
    : moved
  draft.write(file, named ?? moved)
  return { written: true }
}

const QUEUE_REASON: Partial<Record<VirtualdjCommit, string>> = {
  cancelled: 'rekordbox-running',
}

export async function repointVirtualdjTracks(
  repoints: RekordboxRepoint[],
  deps: VirtualdjCommitDeps & {
    lengthOf: (path: string) => Promise<number | undefined>
    audioOf?: (path: string) => Promise<VirtualdjAudio>
  },
): Promise<LibraryRepointResult[]> {
  const facts = await Promise.all(
    repoints.map(async (r): Promise<VirtualdjRepointFacts> => {
      const size = sizeOf(r.to)
      if (size === null) return { size }
      const [probed, audio] = await Promise.all([
        deps.lengthOf(r.to).catch(() => undefined),
        deps.audioOf?.(r.to).catch(() => undefined),
      ])
      const samples = r.engineShift?.sampleCount
      const rate = r.engineShift?.sampleRateHz ?? audio?.sampleRate
      const lengthSeconds = samples && rate ? samples / rate : undefined
      const endSeconds = lengthSeconds ?? probed
      return {
        size,
        ...(lengthSeconds === undefined ? {} : { lengthSeconds }),
        ...(endSeconds === undefined ? {} : { endSeconds }),
        ...(audio?.bitrateKbps === undefined ? {} : { bitrateKbps: audio.bitrateKbps }),
      }
    }),
  )
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const draft = createVirtualdjDraft()
    const roots = deps.roots()
    const listed = virtualdjListed(roots)
    const results = repoints.map((r, i) => movedSong(draft, r, facts[i], roots, listed))
    const broke: BrokenStore[] = []
    const telling = { ...deps, onBroken: (b: BrokenStore) => broke.push(b) }
    const unknown = () =>
      repoints.map(() => ({ written: false, reason: 'write-unknown', broke }) as const)
    const written = await commitVirtualdjDraft(draft, telling)
    if (written === 'changed') continue
    if (written === 'write-unknown') return unknown()
    if (written !== 'written' && written !== 'nothing') {
      const reason = QUEUE_REASON[written] ?? written
      return repoints.map(() => ({ written: false, reason }))
    }
    const moves = repoints.flatMap((r, i) => {
      const size = facts[i].size
      return results[i].written && size !== null ? [{ from: r.from, to: r.to, size }] : []
    })
    if (moves.length > 0) {
      const lists = await moveVirtualdjListRows(moves, telling)
      if (lists === 'write-unknown') return unknown()
      if (lists !== 'written' && lists !== 'nothing') {
        log.warn(`VirtualDJ lists not moved to the converted files yet: ${lists}`)
        const reason = lists === 'cancelled' ? 'rekordbox-running' : 'write-failed'
        return repoints.map(() => ({ written: false, reason }))
      }
    }
    return results
  }
  log.info('VirtualDJ database kept changing while Surco moved its songs, nothing written')
  return repoints.map(() => ({ written: false, reason: 'rekordbox-running' }))
}
