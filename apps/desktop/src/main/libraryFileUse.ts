import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { LibraryProgram, WritableProgram } from '../shared/djProgram'
import { programsInOrder } from '../shared/djProgram'
import { engineContentId } from '../shared/engineContent'
import type { LibraryCopyInfo, LibraryCopyPresence, LibraryTracks } from '../shared/types'
import { loadSqlJs } from './engine'
import { engineRowFinder } from './engineRepoint'
import { toNmlLocation } from './ffmpeg'
import { HELD_TWICE, type HeldTwice, type PathMatchOptions, pathKey } from './libraryPathKey'
import { isAmbiguous, openRekordboxDb, rekordboxRawKey, trackFinder } from './rekordboxDb'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { attr, findEntries, nmlCopyInfo } from './traktorNml'
import { readVirtualdjLibrary, type VirtualdjRoot } from './virtualdjLibrary'
import type { VirtualdjNode } from './virtualdjLists'
import {
  findRekordboxTrack,
  readSerato,
  readTraktor,
  readVirtualdj,
  traktorHoldsFile,
} from './worker'

interface LocationOf {
  rekordbox: string
  engine: string
  traktor: string
  serato: SeratoLibraryRoot[]
  virtualdj: VirtualdjRoot[]
}

export type LibraryLocations = { [P in LibraryProgram]: LocationOf[P] }

// Each library's location, or an empty one when its sync is off.
export type SyncedLibraries = Pick<LibraryLocations, WritableProgram>

type RootProgram = {
  [P in LibraryProgram]: LocationOf[P] extends string ? never : P
}[LibraryProgram]

export type RootLibraries = Pick<LibraryLocations, RootProgram>

const PROGRAM_ORDER = programsInOrder(['rekordbox', 'engine', 'traktor', 'serato', 'virtualdj'])

// Read only, and it throws when a library it should look in cannot be read: the caller
// keeps the file then, since that library may still use it.
export function usedByDjLibrary(
  path: string,
  libraries: LibraryLocations,
  options: PathMatchOptions = {},
): Promise<boolean> {
  return djLibraryFileUse(libraries, options)(path)
}

type FileUseOf = {
  [P in LibraryProgram]: (
    location: LocationOf[P],
    options: PathMatchOptions,
  ) => (path: string) => Promise<boolean>
}

const FILE_USE: FileUseOf = {
  rekordbox: (collection, options) => {
    let rekordboxKey: Promise<string> | undefined
    return async (path) => {
      rekordboxKey ??= rekordboxRawKey(collection)
      const match = await findRekordboxTrack(collection, await rekordboxKey, path, {
        ...options,
        quiet: true,
      }).catch(() => {
        throw new Error(`rekordbox collection unreadable: ${collection}`)
      })
      return match !== null
    }
  },
  engine: (libraryDir, options) => {
    const key = pathKey(options)
    let engineRows: ReturnType<typeof readEngineRows> | undefined
    return async (path) => {
      engineRows ??= readEngineRows(libraryDir)
      return (await engineRows)(path, key).length > 0
    }
  },
  traktor: (nmlPath, options) => (path) => traktorHoldsFile(nmlPath, path, options),
  // Both libraries are whole files parsed in one go, over 100 ms on the main process for a
  // big one (measured with 20000 tracks), so the parse runs on the collection thread and only
  // the file names come back. A thread that fails rejects, which callers read as unreadable,
  // and is not kept: the next file reads the library again.
  serato: (roots, options) => {
    let seratoFile: Promise<(path: string) => string | undefined> | undefined
    return async (path) => {
      seratoFile ??= readSerato(roots, 'files', undefined)
        .then((files) => fileFinder(files, options))
        .catch((e) => {
          seratoFile = undefined
          throw e
        })
      return (await seratoFile)(path) !== undefined
    }
  },
  virtualdj: (roots, options) => {
    let virtualdjFile: Promise<(path: string) => string | undefined> | undefined
    return async (path) => {
      virtualdjFile ??= readVirtualdj(roots, 'files', undefined)
        .then((files) => fileFinder(files, options))
        .catch((e) => {
          virtualdjFile = undefined
          throw e
        })
      return (await virtualdjFile)(path) !== undefined
    }
  },
}

function fileUseOf<P extends LibraryProgram>(
  program: P,
  libraries: LibraryLocations,
  options: PathMatchOptions,
): (path: string) => Promise<boolean> {
  return FILE_USE[program](libraries[program], options)
}

// The same check for a whole run of files. Each library is read once, when the first file
// reaches it, and the rekordbox key is derived once: a duplicate replace asks per removed
// copy, after it has settled every library, so nothing changes them between two files.
export function djLibraryFileUse(
  libraries: LibraryLocations,
  options: PathMatchOptions = {},
): (path: string) => Promise<boolean> {
  const asked = PROGRAM_ORDER.filter((program) => libraries[program].length > 0).map((program) =>
    fileUseOf(program, libraries, options),
  )
  return async (path) => {
    for (const holds of asked) if (await holds(path)) return true
    return false
  }
}

async function readEngineRows(libraryDir: string) {
  const SQL = await loadSqlJs()
  const db = new SQL.Database(await readFile(join(libraryDir, 'Database2', 'm.db')))
  try {
    const rows = (db.exec('SELECT path FROM Track')[0]?.values ?? []).map(([stored]) => ({
      path: String(stored),
    }))
    return engineRowFinder(libraryDir, rows)
  } finally {
    db.close()
  }
}

const LIVE = '(rb_local_deleted IS NULL OR rb_local_deleted = 0)'

async function rekordboxInfo(
  collection: string,
  paths: string[],
  options: PathMatchOptions,
): Promise<LibraryCopyPresence[]> {
  const db = openRekordboxDb(collection, {
    readonly: true,
    key: await rekordboxRawKey(collection),
  })
  if (!db) throw new Error(`rekordbox collection unreadable: ${collection}`)
  try {
    const trackOf = trackFinder(db)
    return paths.map((path) => {
      const match = trackOf(path, options)
      if (match === null || isAmbiguous(match)) return null
      const count = (sql: string) => (db.prepare(sql).get(match.id) as { n: number }).n
      return {
        cues: count(`SELECT count(*) AS n FROM djmdCue WHERE ContentID = ? AND ${LIVE}`),
        playlists: count(
          `SELECT count(DISTINCT PlaylistID) AS n FROM djmdSongPlaylist WHERE ContentID = ? AND ${LIVE}`,
        ),
      }
    })
  } finally {
    db.close()
  }
}

async function engineInfo(
  libraryDir: string,
  paths: string[],
  options: PathMatchOptions,
): Promise<LibraryCopyPresence[]> {
  const SQL = await loadSqlJs()
  const db = new SQL.Database(await readFile(join(libraryDir, 'Database2', 'm.db')))
  try {
    const key = pathKey(options)
    const uuid = String(db.exec('SELECT uuid FROM Information')[0].values[0][0])
    const rows = (db.exec('SELECT id, path FROM Track')[0]?.values ?? []).map(([id, stored]) => ({
      id: Number(id),
      path: String(stored),
    }))
    const find = engineRowFinder(libraryDir, rows)
    return paths.map((path) => {
      const found = find(path, key)
      if (found.length !== 1) return null
      const lists = db.exec(
        'SELECT count(DISTINCT listId) FROM PlaylistEntity WHERE trackId = ? AND databaseUuid = ?',
        [found[0].id, uuid],
      )
      return { playlists: Number(lists[0]?.values[0][0] ?? 0) }
    })
  } finally {
    db.close()
  }
}

function virtualdjInfo(
  roots: VirtualdjRoot[],
  paths: string[],
  options: PathMatchOptions,
): LibraryCopyPresence[] {
  const library = readVirtualdjLibrary(roots)
  const find = fileFinder(
    library.songs.map((s) => s.path),
    options,
  )
  const lists = listsOf(library.lists)
  return paths.map((path) => {
    const at = find(path)
    const song = at && library.songs.find((s) => s.path === at)
    if (!song) return null
    const file = song.path.normalize('NFC')
    return {
      cues: song.pois.filter((p) => p.kind === 'cue' && (p.num ?? 0) >= 1 && (p.num ?? 0) <= 8)
        .length,
      playlists: lists.filter((n) => n.paths.some((p) => p.normalize('NFC') === file)).length,
    }
  })
}

function listsOf(nodes: VirtualdjNode[]): VirtualdjNode[] {
  return nodes.flatMap((n) => (n.kind === 'playlist' ? [n] : listsOf(n.children ?? [])))
}

async function seratoInfo(
  roots: SeratoLibraryRoot[],
  paths: string[],
  options: PathMatchOptions,
): Promise<LibraryCopyPresence[]> {
  const { files, crates } = await readSerato(roots, 'listing', undefined)
  const find = fileFinder(files, options)
  const key = pathKey(options)
  const crateKeys = crates.map((crate) => new Set(crate.map(key)))
  return paths.map((path) => {
    if (find(path) === undefined) return null
    const wanted = key(path)
    return { playlists: crateKeys.filter((keys) => keys.has(wanted)).length }
  })
}

type CopyInfoLibraries = SyncedLibraries & { serato: SeratoLibraryRoot[] }

type CopyInfoOf = {
  [P in LibraryProgram]: (
    location: CopyInfoLibraries[P],
    paths: string[],
    options: PathMatchOptions,
  ) => LibraryCopyPresence[] | Promise<LibraryCopyPresence[]>
}

const COPY_INFO: CopyInfoOf = {
  rekordbox: rekordboxInfo,
  engine: engineInfo,
  traktor: async (nmlPath, paths) => {
    const nml = await readFile(nmlPath, 'utf8')
    return paths.map((p) => nmlCopyInfo(nml, toNmlLocation(p)))
  },
  serato: seratoInfo,
  virtualdj: virtualdjInfo,
}

function copyInfoOf<P extends LibraryProgram>(
  program: P,
  libraries: CopyInfoLibraries,
  paths: string[],
  options: PathMatchOptions,
) {
  return COPY_INFO[program](libraries[program], paths, options)
}

// Read only, for the duplicate detail: what each enabled library holds for each copy. A
// library that cannot be read is left out rather than reported, since this only informs.
export async function libraryCopyInfo(
  paths: string[],
  libraries: CopyInfoLibraries,
  options: PathMatchOptions = {},
): Promise<Record<string, LibraryCopyInfo>> {
  const info: Record<string, LibraryCopyInfo> = Object.fromEntries(paths.map((p) => [p, {}]))
  const fill = (library: keyof LibraryCopyInfo, found: LibraryCopyPresence[]) =>
    paths.forEach((p, i) => {
      info[p][library] = found[i]
    })
  for (const library of PROGRAM_ORDER) {
    if (libraries[library].length === 0) continue
    try {
      fill(library, await copyInfoOf(library, libraries, paths, options))
    } catch {}
  }
  return info
}

export interface LibraryGenre {
  source: WritableProgram
  value: string
}

// Read only, for the damage scan: the genre each library keeps for each file. A library that
// cannot be read, lacks the file or holds it twice is left out, as in libraryCopyInfo.
export async function libraryGenresOf(
  paths: string[],
  libraries: SyncedLibraries,
  options: PathMatchOptions = {},
): Promise<Record<string, LibraryGenre[]>> {
  const out: Record<string, LibraryGenre[]> = Object.fromEntries(paths.map((p) => [p, []]))
  const add = (source: LibraryGenre['source'], found: (string | null)[]) =>
    paths.forEach((p, i) => {
      if (found[i]) out[p].push({ source, value: found[i] })
    })
  if (libraries.rekordbox) {
    try {
      const db = openRekordboxDb(libraries.rekordbox, {
        readonly: true,
        key: await rekordboxRawKey(libraries.rekordbox),
      })
      if (db)
        try {
          const trackOf = trackFinder(db)
          const genre = db.prepare(
            'SELECT g.Name AS name FROM djmdContent c JOIN djmdGenre g ON g.ID = c.GenreID WHERE c.ID = ?',
          )
          add(
            'rekordbox',
            paths.map((p) => {
              const match = trackOf(p, { ...options, quiet: true })
              if (match === null || isAmbiguous(match)) return null
              return (genre.get(match.id) as { name: string } | undefined)?.name ?? null
            }),
          )
        } finally {
          db.close()
        }
    } catch {}
  }
  if (libraries.engine) {
    try {
      const SQL = await loadSqlJs()
      const db = new SQL.Database(await readFile(join(libraries.engine, 'Database2', 'm.db')))
      try {
        const rows = (db.exec('SELECT id, path, genre FROM Track')[0]?.values ?? []).map(
          ([id, stored, genre]) => ({ id: Number(id), path: String(stored), genre }),
        )
        const find = engineRowFinder(libraries.engine, rows)
        add(
          'engine',
          paths.map((p) => {
            const found = find(p, pathKey(options))
            return found.length === 1 && found[0].genre ? String(found[0].genre) : null
          }),
        )
      } finally {
        db.close()
      }
    } catch {}
  }
  if (libraries.traktor) {
    try {
      const nml = await readFile(libraries.traktor, 'utf8')
      const entries = findEntries(nml)
      const same = (a: string, b: string) => a.normalize('NFC') === b.normalize('NFC')
      add(
        'traktor',
        paths.map((p) => {
          const at = toNmlLocation(p)
          const found = entries.filter(
            (e) =>
              same(e.dir, at.dir) &&
              same(e.file, at.file) &&
              (!at.volume || same(e.volume, at.volume)),
          )
          if (found.length !== 1) return null
          const info = nml.slice(found[0].start, found[0].end).match(/<INFO\b[^>]*>/)?.[0]
          return info ? attr(info, 'GENRE') || null : null
        }),
      )
    } catch {}
  }
  return out
}

type Lookup = string | HeldTwice | undefined

type TracksOf = {
  [P in LibraryProgram]: (
    location: LocationOf[P],
    paths: string[],
    options: PathMatchOptions,
  ) => Promise<Lookup[]>
}

// Each throws when its library cannot be read. Engine DJ, Serato and VirtualDJ read theirs once
// for the whole run of files. rekordbox and Traktor are asked once per file on the collection
// thread, which keeps the parsed library while its file is unchanged, so only the first file
// reads it.
const PATHS_PER_TURN = 500

// Each lookup resolves the file's real path on disk, so a transfer's thousands of new tracks
// looked up in one go held Surco still: the rest of the app runs between groups of them.
async function inTurns<T>(paths: string[], look: (path: string) => T): Promise<T[]> {
  const out: T[] = []
  for (const [i, path] of paths.entries()) {
    if (i > 0 && i % PATHS_PER_TURN === 0) await new Promise((resolve) => setImmediate(resolve))
    out.push(look(path))
  }
  return out
}

const TRACKS_OF: TracksOf = {
  rekordbox: async (collection, paths, options) => {
    const key = await rekordboxRawKey(collection)
    const ids: Lookup[] = []
    for (const path of paths) {
      const match = await findRekordboxTrack(collection, key, path, { ...options, quiet: true })
      ids.push(match === null ? undefined : isAmbiguous(match) ? HELD_TWICE : match.id)
    }
    return ids
  },
  engine: async (libraryDir, paths, options) => {
    const SQL = await loadSqlJs()
    const db = new SQL.Database(await readFile(join(libraryDir, 'Database2', 'm.db')))
    try {
      const rows = (db.exec('SELECT id, path FROM Track')[0]?.values ?? []).map(([id, stored]) => ({
        id: Number(id),
        path: String(stored),
      }))
      const find = engineRowFinder(libraryDir, rows)
      const key = pathKey(options)
      return await inTurns(paths, (path): Lookup => {
        const found = find(path, key)
        if (found.length > 1) return HELD_TWICE
        return found.length === 1 ? engineContentId(found[0].id) : undefined
      })
    } finally {
      db.close()
    }
  },
  traktor: async (nmlPath, paths) => {
    const ids: Lookup[] = []
    for (const path of paths)
      ids.push(await readTraktor(nmlPath, '', 'trackOf', toNmlLocation(path)))
    return ids
  },
  serato: async (roots, paths, options) => {
    const find = fileFinder(await readSerato(roots, 'files', undefined), options)
    return inTurns(paths, (path) => {
      const found = find(path)
      return found ? `serato:${found}` : undefined
    })
  },
  virtualdj: async (roots, paths, options) => {
    const find = fileFinder(
      readVirtualdjLibrary(roots).songs.map((s) => s.path),
      options,
    )
    return inTurns(paths, (path) => {
      const found = find(path)
      return found ? `virtualdj:${found}` : undefined
    })
  },
}

function tracksOf<P extends LibraryProgram>(
  program: P,
  libraries: LibraryLocations,
  paths: string[],
  options: PathMatchOptions,
): Promise<Lookup[]> {
  return TRACKS_OF[program](libraries[program], paths, options)
}

function fileFinder(
  files: string[],
  options: PathMatchOptions,
): (path: string) => string | undefined {
  const key = pathKey(options)
  const nameOf = (file: string) => basename(file.normalize('NFC')).toLowerCase()
  // Indexed by name once: a batch looks up every loose track in one go, and a scan of the
  // whole library per lookup blocked the main process for seconds on a big one.
  const byName = new Map<string, string[]>()
  for (const file of files) {
    const name = nameOf(file)
    const same = byName.get(name)
    if (same) same.push(file)
    else byName.set(name, [file])
  }
  return (path) => {
    const wanted = key(path)
    return byName.get(nameOf(path))?.find((file) => key(file) === wanted)
  }
}

// Read only: the id each library gives the file, for the cue editor to place a flow on the
// same track everywhere. A library that cannot be read, lacks the file or holds it twice is
// left out, since there is then no one track to write to.
export async function libraryTracksOf(
  path: string,
  libraries: LibraryLocations,
  options: PathMatchOptions = {},
): Promise<LibraryTracks> {
  const out: LibraryTracks = {}
  for (const library of PROGRAM_ORDER) {
    if (libraries[library].length === 0) continue
    try {
      const [track] = await tracksOf(library, libraries, [path], options)
      if (typeof track === 'string') out[library] = track
    } catch {}
  }
  return out
}

export interface TracksIn {
  found: Map<string, string>
  ambiguous: Set<string>
}

// Read only, for marking new tracks: the id one program's library gives each file, with one
// read of that library. It throws when the library is not set or cannot be read, so a track
// is only taken as gone from a library that was read and lacks it. A file it holds twice is
// told apart from one it lacks, since that track is still there.
export async function libraryTracksIn(
  program: LibraryProgram,
  libraries: LibraryLocations,
  paths: string[],
  options: PathMatchOptions = {},
): Promise<TracksIn> {
  if (libraries[program].length === 0) throw new Error(`${program} library is not set`)
  const ids = await tracksOf(program, libraries, paths, options)
  const out: TracksIn = { found: new Map(), ambiguous: new Set() }
  paths.forEach((path, i) => {
    const id = ids[i]
    if (typeof id === 'string') out.found.set(path, id)
    else if (id) out.ambiguous.add(path)
  })
  return out
}
