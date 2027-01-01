import { existsSync, realpathSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { app } from 'electron'
import log from 'electron-log/main'
import {
  DJ_PROGRAMS,
  type DjProgram,
  LIBRARY_PROGRAMS,
  type LibraryProgram,
  READ_ONLY_PROGRAMS,
  WRITABLE_PROGRAMS,
  type WritableProgram,
  writableInOrder,
} from '../shared/djProgram'
import type { Hold } from '../shared/recovery'
import type {
  LibraryHold,
  LibraryStatus,
  LibraryTagUpdate,
  RekordboxSyncIssue,
} from '../shared/types'
import { activity } from './activity'
import type { ReasonOf } from './djProcesses'
import {
  libraryOutcomes,
  type ReplaceDuplicatesDeps,
  seratoDuplicateStep,
  traktorDuplicateStep,
  virtualdjDuplicateStep,
} from './duplicateReplace'
import { loadSqlJs } from './engine'
import { replaceEngineDuplicates } from './engineDuplicates'
import { isEngineDjRunning } from './engineProcess'
import { engineBitrateKbps, engineRowFinder, repointEngineTracks } from './engineRepoint'
import { ENGINE_KEYS, flushEngineSync } from './engineSyncFlush'
import { updateEngineTags } from './engineTags'
import { unlistEngineReports } from './engineUnlist'
import {
  countKeptSamples,
  measureDuplicatePair,
  probeAudio,
  probeDuration,
  probeProperties,
  toNmlLocation,
} from './ffmpeg'
import {
  djLibraryFileUse,
  type LibraryLocations,
  type RootLibraries,
  type SyncedLibraries,
  usedByDjLibrary,
} from './libraryFileUse'
import { pathKey } from './libraryPathKey'
import { flushLibraryRepoints, type LibraryRepointResult } from './libraryRepointFlush'
import { libraryStatus } from './libraryStatus'
import { nmlTagPatches } from './libraryTagPatches'
import { serialLibraryFlush, syncLibraryTags, tagSyncOf } from './libraryTagSync'
import { endNmlBatch, nmlBatchOpen } from './nmlBatch'
import { reservedPlaylistIds } from './queueMade'
import type { LeftStore } from './recoveryFiles'
import { endRekordboxBatch, type RekordboxRepoint, rekordboxBatchOpen } from './rekordboxBatch'
import { replaceRekordboxDuplicates } from './rekordboxDuplicates'
import { type FlushResult, flushRekordboxSync, REKORDBOX_KEYS } from './rekordboxFlush'
import { type RepointResult, repointTracks } from './rekordboxLibrary'
import { findRekordboxCollection } from './rekordboxPath'
import { isRekordboxRunning } from './rekordboxProcess'
import type { ProvisionalList } from './rekordboxProvisional'
import { COLLECTION_WIDE, type RekordboxQueue } from './rekordboxQueue'
import { libraryTrackOps, queueConversionRun, trackOpsFromRun } from './rekordboxQueueFromRun'
import type { QueueOp } from './rekordboxQueueOps'
import type { createSessionBackup } from './rekordboxSessionBackup'
import { updateRekordboxTags } from './rekordboxTags'
import { unlistRekordboxReports } from './rekordboxUnlist'
import {
  quietWhenAbsent,
  REMOVAL_UNLISTED_KEY,
  REMOVAL_WRITTEN_KEY,
  removalOutcomes,
  seratoRemovalStep,
  traktorRemovalStep,
  virtualdjRemovalStep,
} from './removalSteps'
import type { RemovalStep } from './removeEverywhere'
import type { ReplacedStore } from './replacedStore'
import { seratoCopyKey } from './seratoCopies'
import { seratoLibraryHas } from './seratoCrateEdits'
import { cratesReadable, seratoRootOf } from './seratoCrateFile'
import { replaceSeratoDuplicates } from './seratoDuplicates'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { createSeratoDraft } from './seratoLibraryWrite'
import { isSeratoRunning } from './seratoProcess'
import { removeSeratoTracks, seratoCutShortFor, seratoListsAny } from './seratoRemove'
import { seratoTagOps, syncSeratoTags } from './seratoTagSync'
import { getSettings } from './settings'
import { readEmbeddedCover } from './tags'
import type { NmlPatch } from './traktorNml'
import {
  bootVolumeName,
  removeFromCollection,
  replaceDuplicatesInCollection,
  type SyncResult,
  syncCollection,
} from './traktorNmlLibrary'
import { holdInQueue } from './traktorPatchQueue'
import { traktorCollectionIndex } from './traktorPlaylists'
import { isTraktorRunning } from './traktorProcess'
import { flushTraktorSync } from './traktorSyncFlush'
import { sourceRoot } from './usbExport'
import { type FlushOutcome, type TraktorWrite, traktorPatchKey } from './verifyRegistry'
import { virtualdjCopyKey } from './virtualdjCopies'
import { replaceVirtualdjDuplicates } from './virtualdjDuplicates'
import type { VirtualdjRoot } from './virtualdjLibrary'
import { isVirtualdjRunning } from './virtualdjProcess'
import { removeVirtualdjSongs } from './virtualdjRemove'
import { syncVirtualdjTags } from './virtualdjTagSync'
import {
  virtualdjBitrateKbps,
  virtualdjCannotFollow,
  virtualdjHeldOrListed,
  virtualdjLibraryHas,
} from './virtualdjTrackWrite'
import { readEngine, readSerato } from './worker'

export type SyncBlockedKey = 'traktorSyncBlocked' | 'rekordboxSyncBlocked' | 'engineSyncBlocked'

export const SYNC_BLOCKED_KEY: Record<WritableProgram, SyncBlockedKey | null> = {
  rekordbox: 'rekordboxSyncBlocked',
  traktor: 'traktorSyncBlocked',
  engine: 'engineSyncBlocked',
  virtualdj: null,
}

const REPORTS_SYNC_ISSUES: Record<WritableProgram, boolean> = {
  rekordbox: true,
  traktor: false,
  engine: true,
  virtualdj: false,
}

export const SYNC_ISSUE_PROGRAMS: ReadonlySet<DjProgram> = new Set(
  WRITABLE_PROGRAMS.filter((program) => REPORTS_SYNC_ISSUES[program]),
)

export interface LibraryHost {
  ensureClosed: <P extends WritableProgram>(program: P, reason?: ReasonOf<P>) => Promise<boolean>
  showBlockedDialog: (program: WritableProgram) => void
  reportIssue: (program: DjProgram, issue: RekordboxSyncIssue) => void
  // What a write left neither saved nor undone in the program's library: until that is settled
  // only its own queue writes to it, when the DJ presses Apply now, or a copy is restored.
  held: (program: DjProgram) => Hold | undefined
  hold: (program: DjProgram, broke: LeftStore[]) => Promise<void>
  provisional: Pick<ProvisionalList, 'add'>
  // To review, where a duplicate moved like a Replace is left for the DJ to check.
  review: Pick<ReplacedStore, 'add' | 'list'>
  // The self-check, for the verdict a rekordbox write judged on its own rows.
  rekordboxWitnessed: (list: RekordboxRepoint[], results: RepointResult[]) => void
}

type Holds = Pick<LibraryHost, 'held' | 'reportIssue'>

// For a writer that cannot wait in the queue: nothing is written, and the DJ is told why.
function turnsDown(host: Holds, program: DjProgram): boolean {
  const hold = host.held(program)
  if (!hold) return false
  host.reportIssue(program, { blocked: 'write-unknown', ambiguous: [], hold })
  return true
}

// For the writers of several files that do not go through the queue: one that is left half way
// puts the library on hold as the queue does.
async function holdIfBroken<R>(
  host: Pick<LibraryHost, 'held' | 'hold' | 'reportIssue'>,
  program: DjProgram,
  write: (onBroken: (broke: LeftStore) => void) => Promise<R>,
): Promise<R> {
  const broke: LeftStore[] = []
  const result = await write((store) => broke.push(store))
  if (broke.length > 0) {
    await host.hold(program, broke)
    turnsDown(host, program)
  }
  return result
}

export async function restoreUnlessHeld<R>(
  host: Holds,
  program: DjProgram,
  restore: () => Promise<R>,
): Promise<R | { ok: false; reason: 'write-unknown' }> {
  return turnsDown(host, program) ? { ok: false, reason: 'write-unknown' } : restore()
}

type SessionBackup = ReturnType<typeof createSessionBackup>
export type Sessions = Record<LibraryProgram, SessionBackup>

// A collection can live on an external drive. Gone because that drive is not mounted, it
// comes back when the drive does, unlike one deleted from a disk that is there.
function closedWithoutAsking(isRunning: () => Promise<boolean>): () => Promise<boolean> {
  return async () => !(await isRunning().catch(() => true))
}

function onUnpluggedDrive(path: string): boolean {
  const root = path ? sourceRoot(path, process.platform) : null
  return root !== null && !existsSync(root)
}

export function currentLibraryStatus(seratoFound = false): LibraryStatus {
  return libraryStatus(getSettings(), existsSync, seratoFound)
}

export function rekordboxCollectionPath(): string {
  return currentLibraryStatus().rekordbox.found
    ? findRekordboxCollection({ configured: getSettings().rekordboxDbPath })
    : ''
}

const NO_LIBRARIES: LibraryLocations = {
  rekordbox: '',
  engine: '',
  traktor: '',
  serato: [],
  virtualdj: [],
}

function onlyLibrary<P extends LibraryProgram>(
  program: P,
  location: LibraryLocations[P],
): LibraryLocations {
  return { ...NO_LIBRARIES, [program]: location }
}

const UPDATE_SETTING = {
  rekordbox: 'syncRekordbox',
  traktor: 'syncTraktor',
  engine: 'syncEngineDj',
  serato: 'syncSerato',
  virtualdj: 'syncVirtualdj',
} as const satisfies Record<DjProgram, keyof ReturnType<typeof getSettings>>

// rekordbox is left out: Surco can only take a track out of its playlists there, and it would
// still be in the collection.
export const canRemoveFrom = (program: DjProgram): boolean =>
  program !== 'rekordbox' && getSettings()[UPDATE_SETTING[program]]

const ADD_SETTING = {
  rekordbox: 'addToRekordbox',
  traktor: 'addToTraktor',
  engine: 'addToEngineDj',
  serato: 'addToSerato',
  virtualdj: 'addToVirtualdj',
} as const satisfies Record<DjProgram, keyof ReturnType<typeof getSettings>>

type ProgramsDeps = {
  traktorRead: () => string
  // Every disk is asked for its library, so it may wait: a sleeping NAS froze the window here.
  rootLibraries: () => RootLibraries | Promise<RootLibraries>
  isRunning: (program: DjProgram) => Promise<boolean>
}

async function openPrograms(deps: ProgramsDeps): Promise<DjProgram[]> {
  const running = await Promise.all(
    DJ_PROGRAMS.map((program) => deps.isRunning(program).catch(() => true)),
  )
  return DJ_PROGRAMS.filter((_, i) => running[i])
}

async function libraryLocations(
  deps: Pick<ProgramsDeps, 'traktorRead' | 'rootLibraries'>,
): Promise<LibraryLocations> {
  const roots = await deps.rootLibraries()
  const settings = getSettings()
  const status = currentLibraryStatus()
  return {
    rekordbox: status.rekordbox.found
      ? findRekordboxCollection({ configured: settings.rekordboxDbPath })
      : '',
    engine: status.engine.found ? settings.engineLibraryDir : '',
    traktor: deps.traktorRead(),
    serato: roots.serato,
    virtualdj: roots.virtualdj,
  }
}

// Only Serato and VirtualDJ keep a library on each disk, so without them no disk is asked. One
// that does not answer leaves both unknown, told apart from a program with no library.
async function locationsOf(
  programs: DjProgram[],
  deps: ProgramsDeps,
): Promise<{ locations: LibraryLocations; unanswered: Set<DjProgram> }> {
  const none = { serato: [], virtualdj: [] }
  const onDisks = programs.filter((program) => program in none)
  const unanswered = new Set<DjProgram>()
  const roots =
    onDisks.length === 0
      ? none
      : await Promise.resolve(deps.rootLibraries()).catch(() => {
          for (const program of onDisks) unanswered.add(program)
          return none
        })
  return { locations: await libraryLocations({ ...deps, rootLibraries: () => roots }), unanswered }
}

export async function conversionPrograms(
  paths: string[],
  deps: ProgramsDeps,
): Promise<DjProgram[]> {
  const settings = getSettings()
  const open = (await openPrograms(deps)).filter(
    (program) => settings[ADD_SETTING[program]] || settings[UPDATE_SETTING[program]],
  )
  if (open.length === 0) return []
  const { locations, unanswered } = await locationsOf(open, deps)
  const reached: DjProgram[] = []
  for (const program of open) {
    if (unanswered.has(program)) {
      reached.push(program)
      continue
    }
    if (locations[program].length === 0) continue
    if (settings[ADD_SETTING[program]]) {
      reached.push(program)
      continue
    }
    if (await holdsAny(program, locations[program], paths)) reached.push(program)
  }
  return reached
}

const SYNC_ASKS_ITSELF: ReadonlySet<DjProgram> = new Set(['rekordbox', 'traktor', 'engine'])

export async function tagSyncPrograms(paths: string[], deps: ProgramsDeps): Promise<DjProgram[]> {
  const settings = getSettings()
  const open = (await openPrograms(deps)).filter((program) => settings[UPDATE_SETTING[program]])
  if (open.length === 0) return []
  const { locations, unanswered } = await locationsOf(open, deps)
  const reached: DjProgram[] = []
  for (const program of open) {
    if (unanswered.has(program)) {
      reached.push(program)
      continue
    }
    if (locations[program].length === 0) continue
    if (SYNC_ASKS_ITSELF.has(program) || (await holdsAny(program, locations[program], paths)))
      reached.push(program)
  }
  return reached
}

async function holdsAny(
  program: LibraryProgram,
  location: LibraryLocations[LibraryProgram],
  paths: string[],
): Promise<boolean> {
  const holds = djLibraryFileUse(onlyLibrary(program, location), {
    realPath: (p: string) => realpathSync(p),
  })
  try {
    for (const path of paths) if (await holds(path)) return true
    return false
  } catch {
    return true
  }
}

// The files each library is read from, with their size and modification time: what tells
// a library read for an earlier track from one the DJ has changed since. rekordbox and Engine
// are SQLite databases that may run in WAL mode, where a new row lands in the "-wal" journal
// and the database file keeps its size and time until a checkpoint, so the journal counts
// too, its appearing and going included. VirtualDJ's lists are files of their own in MyLists.
// A file that is not there reads as 'none', a state a later change is told from like any
// other (a Serato folder may have no database yet). Undefined when a file is there but can't
// be looked at: there is nothing to tell a later change by.
async function libraryStamp(locations: LibraryLocations): Promise<string | undefined> {
  const engineDb = locations.engine && join(locations.engine, 'Database2', 'm.db')
  const read = [
    locations.rekordbox,
    engineDb,
    locations.traktor,
    ...locations.serato.map((root) => join(root.dir, 'database V2')),
    ...locations.virtualdj.map((root) => join(root.dir, 'database.xml')),
  ].filter(Boolean)
  const journals = [locations.rekordbox, engineDb].filter(Boolean).map((db) => `${db}-wal`)
  const listDirs = locations.virtualdj.map((root) => join(root.dir, 'MyLists'))
  const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'
  try {
    const stampOf = async (file: string) => {
      const { mtimeMs, size } = await stat(file)
      return `${mtimeMs}:${size}`
    }
    const ifThere = (file: string) =>
      stampOf(file).catch((e) => {
        if (missing(e)) return 'none'
        throw e
      })
    const listFiles = async (dir: string): Promise<string[]> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch((e) => {
        if (missing(e)) return []
        throw e
      })
      const nested = await Promise.all(
        entries.map((entry) =>
          entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
        ),
      )
      return nested.flat()
    }
    const lists = (await Promise.all(listDirs.map(listFiles))).flat()
    return JSON.stringify([
      locations,
      await Promise.all(read.map(ifThere)),
      await Promise.all(journals.map(ifThere)),
      lists,
      await Promise.all(lists.map(stampOf)),
    ])
  } catch {
    return undefined
  }
}

// Music's part of the editor's stamp. A library file that is not there (moved elsewhere, never
// created) stamps as such: taken as a failed read, every focus asked every loose row again.
export async function musicLibraryStamp(file: string): Promise<string | null> {
  try {
    const { mtimeMs, size } = await stat(file)
    return `${mtimeMs}:${size}`
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : null
  }
}

// The same stamp librariesHolding keeps its read by, for the editor to tell on a window focus
// whether any library changed since it last asked about its rows.
export async function librariesStamp(deps: LibraryDeps): Promise<string | undefined> {
  const locations = await libraryLocations(deps).catch(() => undefined)
  return locations && libraryStamp(locations)
}

const pendingKey = (path: string): string => path.normalize('NFC').toLowerCase()

type Holding = {
  stamp: string | undefined
  resolve: (path: string) => Promise<void>
  holds: (path: string) => Promise<boolean>
}

let holding: Holding | undefined

type LibraryDeps = {
  traktorRead: () => string
  rootLibraries: ProgramsDeps['rootLibraries']
  // Where a file really lands, without blocking: injected so a test can stand in for a NAS.
  realPath?: (path: string) => Promise<string>
  // Where repoints not yet written take their tracks: a program open with its queue waiting,
  // or a batch whose one flush is still to come.
  pending?: () => Iterable<string>
}

// The look at the libraries in flight, kept before its first await: a convert-all or the
// editor asks for every track at once, and each call working out the locations (settings,
// /Volumes and every root on it) and stamping the files on its own blocked the main process
// over 100 ms for a thousand tracks. Calls that arrive while it runs share it, and so the read
// it settles on; the next call after it looks again, so a change to a library is still seen.
let looking: { deps: LibraryDeps; holding: Promise<Holding> } | undefined

function holdingFor(deps: LibraryDeps): Promise<Holding> {
  if (
    looking?.deps.traktorRead === deps.traktorRead &&
    looking.deps.rootLibraries === deps.rootLibraries
  )
    return looking.holding
  const look = { deps, holding: lookAt(deps) }
  looking = look
  const done = () => {
    if (looking === look) looking = undefined
  }
  look.holding.then(done, done)
  return look.holding
}

async function lookAt(deps: LibraryDeps): Promise<Holding> {
  const locations = await libraryLocations(deps)
  const stamp = await libraryStamp(locations)
  if (!holding || stamp === undefined || holding.stamp !== stamp)
    holding = { stamp, ...libraryFileUse(locations, deps.realPath ?? realpath) }
  return holding
}

// The editor asks for every loose row on load and on each focus after a library changed, and a
// realpath of a file on a sleeping NAS blocks seconds: done synchronously for each row, the
// whole app froze. Each asked file (and the home music folder pathKey rewrites by) is
// resolved ahead without blocking, and the libraries match by those answers. Only a library
// entry spelled otherwise than the asked file is still resolved in place, as it was.
function libraryFileUse(
  locations: LibraryLocations,
  realPathOf: (path: string) => Promise<string>,
): Pick<Holding, 'resolve' | 'holds'> {
  const resolved = new Map<string, string | null>()
  const resolve = async (path: string): Promise<void> => {
    for (const spelling of new Set([path, path.normalize('NFC')]))
      if (!resolved.has(spelling))
        resolved.set(spelling, await realPathOf(spelling).catch(() => null))
  }
  const options = {
    realPath: (p: string) => {
      const known = resolved.get(p)
      if (known === null) throw new Error(`not resolvable: ${p}`)
      return known ?? realpathSync(p)
    },
  }
  let lookup: Promise<(path: string) => Promise<boolean>> | undefined
  const build = (): ((path: string) => Promise<boolean>) => {
    const others = djLibraryFileUse({ ...locations, engine: '' }, options)
    const key = pathKey(options)
    let engineFind: Promise<ReturnType<typeof engineRowFinder>> | undefined
    return async (path) => {
      if (locations.engine) {
        engineFind ??= readEngine(locations.engine, 'trackPaths', undefined).then((rows) =>
          engineRowFinder(locations.engine, rows),
        )
        if ((await engineFind)(path, key).length > 0) return true
      }
      return others(path)
    }
  }
  return {
    resolve: async (path) => {
      lookup ??= resolve(`${homedir()}/Music/Music`).then(build)
      await Promise.all([resolve(path), lookup])
    },
    holds: async (path) => {
      lookup ??= resolve(`${homedir()}/Music/Music`).then(build)
      return (await lookup)(path)
    },
  }
}

// How long a run of lookups keeps the main process before letting it handle anything else.
const LOOKUP_SLICE_MS = 10

const lookups: { queue: Promise<unknown>; since: number } = { queue: Promise.resolve(), since: 0 }

// Every track of a burst waits on the same read, so once it landed they all ran their lookup
// in one go (realpath and each library's name index per track): over 100 ms of main blocked
// for a thousand tracks. They run one after another instead, and past a slice the next one
// waits for the event loop to turn.
function inTurn<T>(lookup: () => Promise<T>): Promise<T> {
  const turn = lookups.queue.then(async () => {
    if (performance.now() - lookups.since > LOOKUP_SLICE_MS) {
      await new Promise((resume) => setImmediate(resume))
      lookups.since = performance.now()
    }
    return lookup()
  })
  lookups.queue = turn.catch(() => undefined)
  return turn
}

// Whether any library found lists the file. The sync settings are not looked at: a program
// the DJ only reads from keeps its entry on this path all the same, and a copy elsewhere
// would leave that entry on a file that no longer gets the new tags. A library that cannot
// be read may list it too, so it counts as holding the file, said apart as 'unverified'.
//
// A batch of loose downloads asks once per track and the answer is no for all of them, so a
// fresh read per track went through every collection each time. The read is kept until a
// library's file changes or another is found. A failed read is not kept: the next track
// tries again.
//
// Engine is read on the collection thread with SQLite itself, which takes in a track still in
// m.db-wal as Engine does; a read of m.db alone missed it, and a non-empty journal is no sign
// of one (SQLite keeps its size after a checkpoint, and a crash leaves one behind).
export async function librariesHolding(path: string, deps: LibraryDeps): Promise<LibraryHold> {
  // A file a waiting repoint goes to is the program's file already: read off disk, the
  // collection still named the old one, so the row of a track just converted turned loose and
  // its next press copied it to the output folder or added it to Music.
  if (deps.pending) {
    const wanted = pendingKey(path)
    for (const to of deps.pending()) if (pendingKey(to) === wanted) return 'listed'
  }
  let current: Holding | undefined
  try {
    current = await holdingFor(deps)
    const { holds } = current
    await current.resolve(path)
    return (await inTurn(() => holds(path))) && 'listed'
  } catch {
    if (current && holding === current) holding = undefined
    return 'unverified'
  }
}

// Which of these files a DJ program may be using, for a recut or its undo: one read of each
// library serves them all, and one that cannot be read may be using any. Music is left out on
// purpose. Only a script reading every location could say, a minute or more over a NAS, and
// nothing the DJ presses waits on that. A song Surco knows is in Music (musicPersistentId) is
// kept out by the window, which never sends its file to be retired or undone.
export async function djLibrariesUse(paths: string[], deps: LibraryDeps): Promise<boolean[]> {
  const held = await Promise.all(paths.map((path) => librariesHolding(path, deps)))
  return held.map(Boolean)
}

// The moves the retire let Serato release, by original, to the new file: that original is gone
// by the end of the batch, so queueSeratoRun queues these as they are rather than reading
// database V2 again, which may by then be mid-write or rewritten by a Serato opened since.
const seratoReleases = new Map<string, string>()

export async function librariesKeepingOriginal(
  path: string,
  target: string,
  deps: {
    traktorRead: () => string
    rootLibraries: () => RootLibraries
    lengthOf?: (path: string) => Promise<number | undefined>
    isRunning?: (program: DjProgram) => Promise<boolean>
  },
  seratoStays?: boolean,
): Promise<DjProgram[]> {
  // Only a read that finishes records a release: one that fails keeps the original on disk.
  seratoReleases.delete(path)
  const settings = getSettings()
  const status = currentLibraryStatus()
  const virtualdjRoots = deps.rootLibraries().virtualdj
  // A synced program that is open gets its repoint only once it closes, and until then it
  // plays the original: retired now, the file goes from under the DJ while they use it.
  const waiting: SyncedLibraries = {
    rekordbox: settings.syncRekordbox ? rekordboxCollectionPath() : '',
    engine: settings.syncEngineDj && status.engine.found ? settings.engineLibraryDir : '',
    traktor: settings.syncTraktor ? deps.traktorRead() : '',
    virtualdj: settings.syncVirtualdj ? virtualdjRoots : [],
  }
  const locations: SyncedLibraries = {
    rekordbox:
      !settings.syncRekordbox && status.rekordbox.found
        ? findRekordboxCollection({ configured: settings.rekordboxDbPath })
        : '',
    engine: !settings.syncEngineDj && status.engine.found ? settings.engineLibraryDir : '',
    traktor: settings.syncTraktor ? '' : deps.traktorRead(),
    virtualdj: settings.syncVirtualdj ? [] : virtualdjRoots,
  }
  const held: DjProgram[] = []
  for (const program of WRITABLE_PROGRAMS) {
    const at =
      locations[program].length > 0
        ? locations[program]
        : waiting[program].length > 0 && (await deps.isRunning?.(program).catch(() => true))
          ? waiting[program]
          : undefined
    if (!at) continue
    const only = onlyLibrary(program, at)
    if (await djLibraryFileUse(only, { realPath: (p: string) => realpathSync(p) })(path))
      held.push(program)
  }
  const nml = settings.syncTraktor ? deps.traktorRead() : ''
  if (nml) {
    const traktor = djLibraryFileUse(
      { ...NO_LIBRARIES, traktor: nml },
      { realPath: (p: string) => realpathSync(p) },
    )
    // Traktor's patch follows a conversion only in the source's own folder (newFile, see
    // recordConversionPatch): into another folder its entry stays on the source. In the same
    // folder it follows unless an entry already holds the new name.
    if ((await traktor(path)) && (dirname(path) !== dirname(target) || (await traktor(target))))
      held.push('traktor')
  }
  if (
    settings.syncVirtualdj &&
    (await virtualdjCannotFollow(virtualdjRoots, path, target, deps.lengthOf))
  )
    held.push('virtualdj')
  const readOnly = deps.rootLibraries()
  let releases = false
  // With Sync Serato on, queueSeratoRun moves database V2 and the crates onto the new file, so
  // Serato counts only while it is open, as a synced program does. Only where that very move is
  // queued and lands, read by exact path as the queue and the repoint read it: the caller's
  // `seratoStays` covers a conversion with no move off this path (cues not carried, a
  // replacement whose move goes from the file it replaces). In any doubt Serato is read as
  // before, and listing the file in any spelling keeps it.
  const seratoFollows =
    settings.syncSerato &&
    !seratoStays &&
    seratoMoveLands(path, target, readOnly.serato) &&
    !(await deps.isRunning?.('serato').catch(() => true))
  for (const program of READ_ONLY_PROGRAMS) {
    if (readOnly[program].length === 0) continue
    if (program === 'serato' && seratoFollows) {
      if (await seratoNamesOtherwise(readOnly.serato, path)) held.push('serato')
      else releases = true
      continue
    }
    const only = onlyLibrary(program, readOnly[program])
    if (await djLibraryFileUse(only, { realPath: (p: string) => realpathSync(p) })(path))
      held.push(program)
  }
  // Only an original that retires is released: one another program keeps stays on disk, and the
  // end of the batch reads Serato again for it.
  if (releases && held.length === 0) seratoReleases.set(path, target)
  return [...new Set(held)]
}

// Whether any library may still use the file, before Surco retires it on its own. Every
// library found counts, its sync on or not: one the DJ only reads from still loses the track
// when the file goes. One whose sync is on but cannot be read counts as using it. Music is
// asked by the titles the entry may carry, the one the file itself is tagged with among them,
// and rejects when it cannot answer. A file with no title is looked for in every location
// Music holds, and counts as used when that cannot be read.
export async function usedByAnyLibrary(
  path: string,
  titles: string[],
  deps: {
    traktorRead: () => string
    rootLibraries: () => RootLibraries
    musicEntries?: (
      path: string,
      titles: string[],
      like?: { durationSec: number; size: number },
    ) => Promise<string[]>
    fileTitle?: (path: string) => Promise<string | undefined>
    fileLike?: (path: string) => Promise<{ durationSec: number; size: number } | null>
    musicHolds?: (path: string) => Promise<boolean>
  },
): Promise<boolean> {
  const settings = getSettings()
  const status = currentLibraryStatus()
  const used = await usedByDjLibrary(
    path,
    {
      rekordbox:
        settings.syncRekordbox || status.rekordbox.found
          ? findRekordboxCollection({ configured: settings.rekordboxDbPath })
          : '',
      engine: settings.syncEngineDj || status.engine.found ? settings.engineLibraryDir : '',
      traktor: (settings.syncTraktor && settings.traktorNmlPath) || deps.traktorRead(),
      ...deps.rootLibraries(),
    },
    { realPath: (p: string) => realpathSync(p) },
  )
  if (used || !deps.musicEntries) return used
  const tagged = (await deps.fileTitle?.(path).catch(() => undefined))?.trim()
  if (!tagged) return deps.musicHolds ? deps.musicHolds(path) : true
  const like = await deps.fileLike?.(path).catch(() => null)
  if (!like) return true
  return (await deps.musicEntries(path, [...new Set([...titles, tagged])], like)).length > 0
}

// Another master's rows wait in the provisional list until rekordbox has analysed the new
// file, when their cues settle on the grid it drew (see adjustmentOps).
export async function repointRekordbox(
  collectionPath: string,
  list: RekordboxRepoint[],
  sessions: Pick<Sessions, 'rekordbox'>,
  provisional: Pick<ProvisionalList, 'add'>,
) {
  const results = await repointTracks(
    collectionPath,
    list.map((repoint) => ({ ...repoint, realPath: (p: string) => realpathSync(p) })),
    {
      sessionBackup: (db) => sessions.rekordbox.ensure(db),
      readCover: readEmbeddedCover,
      probe: { properties: probeProperties, duration: (p) => probeDuration(p) },
    },
  )
  for (const [i, result] of results.entries()) {
    if (!result.written || !result.settleOnGrid) continue
    const label = basename(list[i].to, extname(list[i].to))
    for (const [contentId, waiting] of Object.entries(result.settleOnGrid))
      provisional.add({ contentId, label, ...waiting })
  }
  return results
}

// Whether Surco never writes this library, for the Copias screen. Each Add toggle writes on
// its own: Traktor gets added tracks and a replace's moved entry, rekordbox and VirtualDJ
// queued adds, Engine DJ tracks added to m.db. So a library is untouched only with both its
// Sync and its Add toggle off.
export function libraryUntouched(program: LibraryProgram): boolean {
  const settings = getSettings()
  return !settings[UPDATE_SETTING[program]] && !settings[ADD_SETTING[program]]
}

export function traktorFlushDeps(host: LibraryHost, session: SessionBackup) {
  return {
    // Same rule as rekordbox below: the toggle grants permission, the path only says
    // where. Before these toggles a filled-in path meant both, which is why anyone
    // already syncing is migrated to syncTraktor: true (see syncToggleMigration.ts).
    traktorNmlPath:
      getSettings().syncTraktor && currentLibraryStatus().traktor.found
        ? getSettings().traktorNmlPath
        : '',
    collectionMissing: getSettings().syncTraktor && !currentLibraryStatus().traktor.found,
    unplugged: onUnpluggedDrive(getSettings().traktorNmlPath),
    held: () => host.held('traktor') !== undefined,
    ensureTraktorClosed: () => host.ensureClosed('traktor'),
    showBlockedDialog: () => host.showBlockedDialog('traktor'),
    syncCollection: (nmlPath: string, patches: Parameters<typeof syncCollection>[1]) =>
      syncCollection(nmlPath, patches, session),
    track: activity.track.bind(activity),
  }
}

export function rekordboxFlushDeps(host: LibraryHost) {
  return {
    // The toggle decides, not the path: a collection sitting in its standard location is
    // not permission to write to it. An empty path here skips the flush entirely.
    collectionPath: getSettings().syncRekordbox ? rekordboxCollectionPath() : '',
    collectionMissing: getSettings().syncRekordbox && !currentLibraryStatus().rekordbox.found,
    held: () => host.held('rekordbox') !== undefined,
    ensureClosed: () => host.ensureClosed('rekordbox'),
    track: activity.track.bind(activity),
    showBlockedDialog: () => host.showBlockedDialog('rekordbox'),
    reportIssue: (issue: RekordboxSyncIssue) => host.reportIssue('rekordbox', issue),
  }
}

export function engineFlushDeps(host: LibraryHost) {
  // With no m.db there yet there is nothing to write to.
  const engineDir = getSettings().engineLibraryDir
  return {
    collectionPath:
      getSettings().syncEngineDj && currentLibraryStatus().engine.found ? engineDir : '',
    collectionMissing: getSettings().syncEngineDj && !currentLibraryStatus().engine.found,
    held: () => host.held('engine') !== undefined,
    ensureClosed: () => host.ensureClosed('engine'),
    track: activity.track.bind(activity),
    showBlockedDialog: () => host.showBlockedDialog('engine'),
    reportIssue: (issue: RekordboxSyncIssue) => host.reportIssue('engine', issue),
  }
}

// Logged in every case, on top of the dialog for the app being open and the notice
// for everything else the run could not do (see flushLibraryRepoints).
export function logLibraryFlush(label: string, result: FlushResult): void {
  if (result.written > 0 || result.blocked || result.skipped.length > 0) {
    log.info(
      `${label}: ${result.written} written` +
        `${result.blocked ? `, stopped by ${result.blocked}` : ''}` +
        // Named, not counted: three runs of "1 skipped" said nothing about WHY, and the
        // reason is the whole diagnosis — an ambiguous match, a missing output and a
        // track the collection never had are different problems with different fixes.
        `${result.skipped.length > 0 ? `, skipped ${result.skipped.map((s) => `${s.reason} (${s.track})`).join('; ')}` : ''}`,
    )
  }
}

export interface ConversionRun {
  repoints: RekordboxRepoint[]
  later: boolean
  addable: boolean
}

export interface ConversionFlusher<P extends WritableProgram> {
  before(): Promise<void>
  after(run: ConversionRun): Promise<FlushOutcome[P]>
}

export type ConversionQueues = {
  rekordbox: {
    enqueue: RekordboxQueue['enqueue']
    applyQuietly: () => void
    queuedOps?: RekordboxQueue['queuedOps']
    // Hears what the flush's own write did to the rows it moved, for the check.
    witnessed?: (list: RekordboxRepoint[], results: RepointResult[]) => void
  }
  traktor?: Parameters<typeof holdInQueue>[0]
  engine?: { enqueue: RekordboxQueue['enqueue']; applyQuietly: () => void }
  serato?: {
    enqueue: RekordboxQueue['enqueue']
    applyQuietly: () => void
    roots: () => SeratoLibraryRoot[]
  }
  virtualdj?: {
    enqueue: RekordboxQueue['enqueue']
    applyQuietly: () => void
    roots: () => VirtualdjRoot[]
  }
}

export const FLUSH_ORDER = writableInOrder(['traktor', 'rekordbox', 'engine', 'virtualdj'])

// A convert-all run ends (however it ended — finished, cancelled, or failed, the
// renderer calls this from its finally block): flush whatever Traktor cue patches the
// batch recorded into collection.nml in one write. A failure here must never surface as
// a conversion failure — the audio is already correct on disk by this point — so every
// branch below only logs and returns, never throws back at the renderer.
//
// It answers what became of each library, for the check that reads them back: written,
// held in its queue, not in play, failed, or left for the outer end of a nested batch.
// Traktor's write carries the entry each patch matched in the collection it replaced.
export async function flushConversionBatch(
  host: LibraryHost,
  sessions: Sessions,
  queues: ConversionQueues,
): Promise<FlushOutcome> {
  const added: NonNullable<FlushOutcome['added']> = {}
  const noting =
    <A extends unknown[]>(
      place: keyof NonNullable<FlushOutcome['added']>,
      enqueue: (ops: QueueOp[], ...rest: A) => void,
    ) =>
    (ops: QueueOp[], ...rest: A) => {
      const paths = ops.flatMap((op) => (op.kind === 'track' && op.add ? [op.path] : []))
      if (paths.length > 0) added[place] = [...(added[place] ?? []), ...paths]
      enqueue(ops, ...rest)
    }
  const stayed: NonNullable<FlushOutcome['stayed']> = {}
  const staying = (place: 'rekordbox' | 'engine' | 'virtualdj') => (paths: string[]) => {
    if (paths.length > 0) stayed[place] = [...(stayed[place] ?? []), ...paths]
  }
  const flushers: { [P in WritableProgram]: ConversionFlusher<P> } = {
    traktor: traktorConversionFlusher(
      host,
      sessions,
      queues.traktor && { ...queues.traktor, enqueue: noting('traktor', queues.traktor.enqueue) },
    ),
    rekordbox: rekordboxConversionFlusher(
      host,
      sessions,
      { ...queues.rekordbox, enqueue: noting('rekordbox', queues.rekordbox.enqueue) },
      staying('rekordbox'),
    ),
    engine: engineConversionFlusher(
      host,
      sessions,
      queues.engine && { ...queues.engine, enqueue: noting('engine', queues.engine.enqueue) },
      staying('engine'),
    ),
    virtualdj: virtualdjConversionFlusher(
      queues.virtualdj && {
        ...queues.virtualdj,
        enqueue: noting('virtualdj', queues.virtualdj.enqueue),
      },
      staying('virtualdj'),
    ),
  }
  const outcome: Partial<FlushOutcome> = {}
  let seratoMoved: string[] = []
  let run!: ConversionRun
  // A program whose step throws is one library left unwritten, never the end of the batch: the
  // retire has already sent the originals to Copias, so every other program still takes its
  // moves. Serato's step runs even when the shared steps around them throw: a move its retire
  // released has no other way back to the track.
  const broken = new Set<WritableProgram>()
  try {
    try {
      for (const program of FLUSH_ORDER) {
        try {
          await flushers[program].before()
        } catch (err) {
          log.error(`${program}: preparing the converted tracks failed: ${String(err)}`)
          broken.add(program)
        }
      }
    } finally {
      // The run's repoints, taken once: rekordbox and Engine DJ each apply the same list to
      // their own library, and closing the batch twice would hand the second one nothing.
      const repoints = endRekordboxBatch()
      run = {
        repoints,
        later: rekordboxBatchOpen(),
        addable: repoints.some((repoint) => repoint.meta),
      }
    }
    // A program whose move could not be prepared still adds the new tracks: adding them does
    // not depend on the move, and every other program gets its adds.
    for (const program of FLUSH_ORDER) {
      try {
        await settle(outcome, program, flushers[program], run)
      } catch (err) {
        log.error(`${program}: queueing the converted tracks failed: ${String(err)}`)
        outcome[program] = 'failed'
      }
      if (broken.has(program)) outcome[program] = 'failed'
    }
  } finally {
    const released = run.later ? [] : takeSeratoReleases(run.repoints)
    if (queues.serato) {
      const serato = { ...queues.serato, enqueue: noting('serato', queues.serato.enqueue) }
      let queuedReleased: RekordboxRepoint[] = []
      try {
        if (released.length > 0) serato.enqueue([], released)
        queuedReleased = released
      } catch (err) {
        log.error(`serato: queueing the moves of retired originals failed: ${String(err)}`)
      }
      try {
        seratoMoved = queueSeratoRun(serato, run, released)
      } catch (err) {
        log.warn(`serato: queueing the converted tracks failed: ${String(err)}`)
        if (released.length > 0) serato.applyQuietly()
      }
      seratoMoved = [...new Set([...queuedReleased.map((r) => r.to), ...seratoMoved])]
    } else if (released.length > 0)
      log.error(
        `serato: no queue for the moves of retired originals: ${released.map((r) => r.from)}`,
      )
  }
  return {
    ...(outcome as FlushOutcome),
    added,
    stayed,
    ...(seratoMoved.length > 0 ? { seratoMoved } : {}),
  }
}

// The new files of the run's replacements whose entry did not move: the library never had
// the old file, could not move it, or was not asked to. To review leaves the library out of
// them, so its pill never tells the DJ cues moved there when they did not.
function leftBehind(
  repoints: RekordboxRepoint[],
  moved: (repoint: RekordboxRepoint) => boolean,
): string[] {
  return repoints.filter((r) => r.replaced && !moved(r)).map((r) => r.to)
}

// The same for a queue's apply. A reason that stops the whole collection keeps every move
// queued, so none of them has stayed yet.
export function queueLeftBehind(
  list: RekordboxRepoint[],
  results: LibraryRepointResult[],
): string[] {
  if (results.some((r) => !r.written && COLLECTION_WIDE.has(r.reason))) return []
  return leftBehind(list, (r) => results[list.indexOf(r)]?.written === true)
}

// A discarded queue writes none of its moves.
export const discardLeftBehind = (list: RekordboxRepoint[]): string[] =>
  leftBehind(list, () => false)

const writtenBy = (items: RekordboxRepoint[], results: LibraryRepointResult[]) =>
  items.filter((_, i) => results[i]?.written)

function virtualdjConversionFlusher(
  queue: ConversionQueues['virtualdj'],
  stay: (paths: string[]) => void,
): ConversionFlusher<'virtualdj'> {
  return {
    before: async () => {},
    after: async ({ repoints, later, addable }) => {
      if (later) return 'later'
      if (!queue) return 'off'
      try {
        const { addToVirtualdj, syncVirtualdj } = getSettings()
        const roots = queue.roots()
        const held = syncVirtualdj ? virtualdjHeldOrListed(roots) : () => false
        const moves = repoints.filter(
          (r) => (r.from !== r.to || r.fromBytes !== undefined) && held(r.from),
        )
        const ops = libraryTrackOps(
          repoints,
          'virtualdj',
          undefined,
          addToVirtualdj,
          addToVirtualdj && addable ? virtualdjLibraryHas(roots) : undefined,
        )
        stay(leftBehind(repoints, (r) => moves.includes(r)))
        if (ops.length + moves.length === 0) return 'off'
        queue.enqueue(ops, moves)
        queue.applyQuietly()
        return 'queued'
      } catch (err) {
        log.warn(`virtualdj: queueing the converted tracks failed: ${String(err)}`)
        return 'failed'
      }
    },
  }
}

// Whether queueSeratoRun queues a move off `from`: Serato lists it, by exact path, in the
// library of its own drive. seratoLibraryHas alone answers yes for a file no library covers.
function seratoQueuesMove(
  from: string,
  roots: SeratoLibraryRoot[],
  has: (path: string) => boolean,
): boolean {
  return seratoRootOf(from, roots) !== null && has(from)
}

// The move rewrites only the database and crate rows that spell the file exactly as `from`
// does. A row that names it another way (case, a link, its real path) is left on the original
// once it retires, so it keeps it, and so does a library that cannot be read. Rows are
// narrowed by name first, as the loose read does, so a big library is not resolved row by row.
async function seratoNamesOtherwise(roots: SeratoLibraryRoot[], from: string): Promise<boolean> {
  try {
    const { files, crates } = await readSerato(roots, 'listing', undefined)
    const exact = from.normalize('NFC')
    const nameOf = (file: string) => basename(file.normalize('NFC')).toLowerCase()
    const key = pathKey({ realPath: (p: string) => realpathSync(p) })
    const wanted = key(from)
    return [...files, ...crates.flat()].some(
      (file) =>
        nameOf(file) === nameOf(from) && file.normalize('NFC') !== exact && key(file) === wanted,
    )
  } catch {
    return true
  }
}

// Whether that move would also be written: repointSerato refuses one onto another drive or onto
// a path Serato already lists. A library that cannot be read answers no, and so does a crate cut
// short in any Serato library, since the queue applies every library's moves at once and
// repointSerato refuses all of them for it.
function seratoMoveLands(from: string, to: string, roots: SeratoLibraryRoot[]): boolean {
  try {
    const has = seratoLibraryHas(roots)
    return (
      seratoQueuesMove(from, roots, has) &&
      seratoRootOf(to, roots)?.dir === seratoRootOf(from, roots)?.dir &&
      !has(to) &&
      roots.every((root) => cratesReadable(createSeratoDraft(), root))
    )
  } catch {
    return false
  }
}

// The run's moves the retire released, each still the move it released (no carry that failed
// since), and every release forgotten: the batch that recorded them has ended.
function takeSeratoReleases(repoints: RekordboxRepoint[]): RekordboxRepoint[] {
  const released = repoints.filter(
    (r) => !r.seratoCarryFailed && r.from !== r.to && seratoReleases.get(r.from) === r.to,
  )
  seratoReleases.clear()
  return released
}

// The new files whose move it queued, for the check to wait on. The moves already queued as
// released are left out.
function queueSeratoRun(
  queue: NonNullable<ConversionQueues['serato']>,
  run: ConversionRun,
  released: RekordboxRepoint[],
): string[] {
  const { addToSerato, syncSerato } = getSettings()
  const named = syncSerato
    ? run.repoints.flatMap((r) => (r.names ? [{ path: r.to, fields: r.names }] : []))
    : []
  // Serato follows a conversion that moves a file it holds when Sync Serato is on, as every
  // other program does, so the original is free to retire once the move applies; the track
  // loses its Serato stars. A replacement it follows with Add to Serato alone too, as Traktor
  // does: the old file is retired either way, and the entry left on it loses its cues and
  // crates. Tags, adds and crates stay behind their own settings, so this gate opens only the
  // repoint. Cues that could not be carried into the new file keep Serato on the old one.
  // A file outside every Serato library is never held there, and a move queued for it would
  // wait for nothing.
  const roots = queue.roots()
  const held = syncSerato || addToSerato ? seratoLibraryHas(roots) : (_path: string) => false
  const moves = run.repoints.filter(
    (r) =>
      !released.includes(r) &&
      (syncSerato || (r.replaced && addToSerato)) &&
      !r.seratoCarryFailed &&
      r.from !== r.to &&
      seratoQueuesMove(r.from, roots, held),
  )
  const ops = [
    ...libraryTrackOps(
      run.repoints,
      'serato',
      undefined,
      addToSerato,
      addToSerato && run.addable ? seratoLibraryHas(queue.roots()) : undefined,
    ),
    ...(named.length > 0
      ? seratoTagOps(
          named,
          roots,
          (path) => held(path) || [...released, ...moves].some((r) => r.to === path),
        )
      : []),
  ]
  if (moves.length > 0) queue.enqueue(ops, moves)
  else if (ops.length > 0) queue.enqueue(ops)
  if (ops.length + moves.length + released.length > 0) queue.applyQuietly()
  return moves.map((r) => r.to)
}

async function settle<P extends WritableProgram>(
  outcome: Partial<FlushOutcome>,
  program: P,
  flusher: ConversionFlusher<P>,
  run: ConversionRun,
): Promise<void> {
  outcome[program] = await flusher.after(run)
}

// Add to Traktor alone opens the collection for a conversion run's replace moves and
// nothing else: the DJ asked for the swap, and an entry left on a file Surco retires loses
// its cues and playlists. Every other Traktor write (review renames, duplicate repoints,
// cue repairs) goes through traktorFlushDeps, which only Sync Traktor opens. Patches
// recorded while Sync Traktor was still on are dropped here unless they relocate, so
// switching it off mid-run sends no stars, names, covers or cues.
function conversionTraktorDeps(host: LibraryHost, session: SessionBackup) {
  const deps = traktorFlushDeps(host, session)
  const settings = getSettings()
  if (settings.syncTraktor || !settings.addToTraktor) {
    return { deps, allowed: (patches: NmlPatch[]) => patches }
  }
  const found = currentLibraryStatus().traktor.found
  // A missing collection is a move that did not happen, not one with nothing to do: said
  // as missing, the check keeps the old file, and on an unplugged drive the move waits in
  // the queue for it to come back.
  return {
    deps: {
      ...deps,
      traktorNmlPath: found ? settings.traktorNmlPath : '',
      collectionMissing: !found,
    },
    allowed: (patches: NmlPatch[]) => patches.filter((patch) => patch.relocates),
  }
}

function traktorConversionFlusher(
  host: LibraryHost,
  sessions: Sessions,
  traktorQueue: ConversionQueues['traktor'],
): ConversionFlusher<'traktor'> {
  let traktor: FlushOutcome['traktor'] = 'off'
  const traktorBefore = async (taken: () => void) => {
    const { deps: traktorDeps, allowed } = conversionTraktorDeps(host, sessions.traktor)
    const traktorHold = traktorQueue && holdInQueue(traktorQueue, bootVolumeName)
    let patches: NmlPatch[] = []
    let synced: { patches: NmlPatch[]; result: SyncResult } | undefined
    let traktorHeld = false
    // An end nested in a batch still open takes nothing: the outer end flushes, and judges.
    let traktorLater = false
    await flushTraktorSync({
      ...traktorDeps,
      ...(traktorHold && {
        ensureTraktorClosed: closedWithoutAsking(isTraktorRunning),
        showBlockedDialog: () => {},
      }),
      endNmlBatch: () => {
        taken()
        patches = allowed(endNmlBatch())
        traktorLater = nmlBatchOpen()
        return patches
      },
      syncCollection: async (path, list) => {
        const result = await traktorDeps.syncCollection(path, list)
        synced = { patches: list, result }
        return result
      },
      queue: traktorHold && {
        waiting: traktorHold.waiting,
        hold: (list, path) => {
          traktorHeld = true
          return traktorHold.hold(list, path)
        },
      },
    })
    traktor = traktorLater
      ? 'later'
      : patches.length === 0
        ? 'off'
        : traktorHeld
          ? 'queued'
          : synced
            ? traktorWrite(synced.patches, synced.result)
            : traktorDeps.collectionMissing
              ? 'failed'
              : 'off'
  }
  return {
    before: async () => {
      let ended = false
      try {
        await traktorBefore(() => {
          ended = true
        })
      } catch (err) {
        if (ended) throw err
        // Left open, every later batch's end would read as nested in this one and take
        // nothing: Traktor would get no conversion again until Surco restarts. Nested in a
        // batch still open, the outer end writes what was recorded and is the one to judge it.
        endNmlBatch()
        if (!nmlBatchOpen()) throw err
        log.warn(`traktor: preparing the converted tracks failed inside a batch: ${String(err)}`)
        traktor = 'later'
      }
    },
    after: async ({ repoints, addable }) => {
      const addToTraktor = getSettings().addToTraktor
      const traktorOps = libraryTrackOps(
        repoints,
        'traktor',
        undefined,
        addToTraktor,
        addToTraktor && addable
          ? await traktorCollectionHas(getSettings().traktorNmlPath, getSettings().syncTraktor)
          : undefined,
      )
      if (traktorQueue && traktorOps.length > 0) {
        traktorQueue.enqueue(traktorOps)
        traktorQueue.applyQuietly()
      }
      return traktor
    },
  }
}

function rekordboxConversionFlusher(
  host: LibraryHost,
  sessions: Sessions,
  queue: ConversionQueues['rekordbox'],
  stay: (paths: string[]) => void,
): ConversionFlusher<'rekordbox'> {
  return {
    before: async () => {},
    after: async ({ repoints, later: repointsLater }) => {
      // rekordbox next, and independently: the two collections are separate libraries, so
      // one being open or unwritable must not stop the other from being updated.
      const rekordbox = rekordboxFlushDeps(host)
      const collectionPath = rekordboxCollectionPath()
      const rekordboxUnplugged = onUnpluggedDrive(getSettings().rekordboxDbPath)
      let rekordboxResult: FlushResult | undefined
      let rekordboxQueued = false
      const moved: RekordboxRepoint[] = []
      await queueConversionRun(repoints, {
        collectionPath,
        held: rekordbox.collectionPath !== '' && rekordbox.held(),
        unplugged: rekordboxUnplugged,
        flushRepoints: async (list) => {
          const result = await flushRekordboxSync({
            ...rekordbox,
            ensureClosed: closedWithoutAsking(isRekordboxRunning),
            unplugged: rekordboxUnplugged,
            showBlockedDialog: () => {},
            endBatch: () => list,
            repointTracks: async (path, items) => {
              const results = await repointRekordbox(path, items, sessions, host.provisional)
              queue.witnessed?.(items, results)
              moved.push(...writtenBy(items, results))
              return results
            },
          })
          logLibraryFlush('rekordbox repoint', result)
          rekordboxResult = result
          return result
        },
        readOps: (list) =>
          trackOpsFromRun(collectionPath, list, {
            repointing: rekordbox.collectionPath !== '',
            probe: { properties: probeProperties, duration: (p) => probeDuration(p) },
            find: { realPath: (p: string) => realpathSync(p) },
            addNew: getSettings().addToRekordbox,
            reserved: () => reservedPlaylistIds(queue.queuedOps?.() ?? []),
          }),
        enqueue: (ops, waiting) => {
          if (waiting && waiting.length > 0) rekordboxQueued = true
          queue.enqueue(ops, waiting)
        },
        apply: queue.applyQuietly,
      })
      if (!rekordboxQueued) stay(leftBehind(repoints, (r) => moved.includes(r)))
      return repointOutcome(
        repointsLater,
        repoints.length,
        rekordboxQueued,
        rekordboxResult,
        rekordbox.collectionPath,
      )
    },
  }
}

function engineConversionFlusher(
  host: LibraryHost,
  sessions: Sessions,
  engineQueue: ConversionQueues['engine'],
  stay: (paths: string[]) => void,
): ConversionFlusher<'engine'> {
  return {
    before: async () => {},
    after: async ({ repoints, later: repointsLater, addable }) => {
      // Engine DJ last, again independently. Its library is the one the Engine destination
      // writes to. With Engine open the run waits in its queue without asking to close it, as
      // rekordbox's does: the dialog asked to convert again, which an in-place conversion
      // cannot, its source being gone. A check that cannot tell counts as Engine being open.
      const engineRepoints = repoints.filter(
        (repoint) =>
          repoint.from !== repoint.to ||
          repoint.fromBytes !== undefined ||
          repoint.names ||
          repoint.engineRating !== undefined,
      )
      const engineUnplugged = onUnpluggedDrive(getSettings().engineLibraryDir)
      const engineDeps = engineFlushDeps(host)
      const moved: RekordboxRepoint[] = []
      const engineResult = await flushEngineSync({
        ...engineDeps,
        ...(engineQueue && {
          ensureClosed: closedWithoutAsking(isEngineDjRunning),
          showBlockedDialog: () => {},
          unplugged: engineUnplugged,
        }),
        endBatch: () => engineRepoints,
        repointTracks: async (libraryDir, list) => {
          const results = await repointEngine(libraryDir, list, sessions)
          moved.push(...writtenBy(list, results))
          return results
        },
      })
      logLibraryFlush('Engine DJ repoint', engineResult)
      const named = repoints.filter((repoint) => repoint.names)
      if (engineDeps.collectionPath && !engineResult.blocked && named.length > 0) {
        const tags = await updateEngineTags(
          engineDeps.collectionPath,
          named.map((repoint) => ({
            path: repoint.to,
            fields: repoint.names ?? {},
            realPath: (p: string) => realpathSync(p),
          })),
          { sessionBackup: (path) => sessions.engine.ensure(path) },
        ).catch((e) => {
          log.warn('Engine DJ names after a conversion failed', e)
          return []
        })
        if (tags.some((r) => !r.written)) log.info(`Engine DJ names: ${JSON.stringify(tags)}`)
      }
      const unplugged = engineResult.blocked === 'collection-missing' && engineUnplugged
      const engineQueued =
        engineQueue !== undefined &&
        (engineResult.blocked === ENGINE_KEYS.runningReason ||
          engineResult.blocked === 'write-unknown' ||
          unplugged)
      if (engineQueued) {
        engineQueue.enqueue([], engineRepoints)
        engineQueue.applyQuietly()
      } else stay(leftBehind(repoints, (r) => moved.includes(r)))
      const addToEngineDj = getSettings().addToEngineDj
      const engineOps = libraryTrackOps(
        repoints,
        'engine',
        undefined,
        addToEngineDj,
        addToEngineDj && addable
          ? await engineLibraryHas(getSettings().engineLibraryDir, getSettings().syncEngineDj)
          : undefined,
      )
      if (engineQueue && engineOps.length > 0) {
        engineQueue.enqueue(engineOps)
        engineQueue.applyQuietly()
      }
      return repointOutcome(
        repointsLater,
        engineRepoints.length,
        engineQueued,
        engineResult,
        engineDeps.collectionPath,
      )
    },
  }
}

function repointOutcome(
  later: boolean,
  count: number,
  queued: boolean,
  result: FlushResult | undefined,
  collectionPath: string,
): FlushOutcome['rekordbox'] {
  if (later) return 'later'
  if (count === 0) return 'off'
  if (queued) return 'queued'
  if (result?.blocked) return 'failed'
  return collectionPath ? 'written' : 'off'
}

// A collection write as the check needs it: the entry each patch matched, by the identity
// the queue keeps (traktorPatchKey). A write that never read the collection knows nothing.
export function traktorWrite(patches: NmlPatch[], result: SyncResult): TraktorWrite {
  const before = result.before
  if (!before) return 'failed'
  const { cuesKept, cuesUnmoved, lists, listsLost } = result
  const keyed = <T>(values: T[]) =>
    new Map(patches.map((p, i) => [traktorPatchKey(p), values[i] ?? null]))
  return {
    before: keyed(before),
    ...(cuesKept ? { cuesKept: keyed(cuesKept) } : {}),
    ...(cuesUnmoved ? { cuesUnmoved: keyed(cuesUnmoved) } : {}),
    ...(lists ? { lists: keyed(lists) } : {}),
    ...(listsLost ? { listsLost: keyed(listsLost) } : {}),
    ...(result.stayed ? { stayed: result.stayed } : {}),
  }
}

type LibraryHas = (path: string, from?: string, replaced?: boolean) => boolean

function pathsHeld(path: string, from: string | undefined, followsFrom: boolean): string[] {
  return followsFrom && from !== undefined ? [path, from] : [path]
}

async function traktorCollectionHas(
  nmlPath: string,
  followsFrom: boolean,
): Promise<LibraryHas | undefined> {
  let nml: string
  try {
    nml = await readFile(nmlPath, 'utf8')
  } catch {
    return undefined
  }
  const { byPath } = traktorCollectionIndex(nml, bootVolumeName())
  // A replace looks at the old file even when Sync Traktor is off: that entry is the one
  // that moves, and adding the new file beside it would strand the old one.
  return (path, from, replaced) =>
    pathsHeld(path, from, followsFrom || replaced === true).some((p) =>
      byPath.has(p.normalize('NFC')),
    )
}

async function engineLibraryHas(
  libraryDir: string,
  followsFrom: boolean,
): Promise<LibraryHas | undefined> {
  let rows: { path: string }[]
  try {
    const SQL = await loadSqlJs()
    const db = new SQL.Database(await readFile(join(libraryDir, 'Database2', 'm.db')))
    try {
      rows = (db.exec('SELECT path FROM Track WHERE path IS NOT NULL')[0]?.values ?? []).map(
        ([stored]) => ({ path: String(stored) }),
      )
    } finally {
      db.close()
    }
  } catch {
    return undefined
  }
  const find = engineRowFinder(libraryDir, rows)
  const key = pathKey({ realPath: (p: string) => realpathSync(p) })
  return (path, from) => pathsHeld(path, from, followsFrom).some((p) => find(p, key).length > 0)
}

const ENGINE_STILL_TO_TRY: ReadonlySet<string> = new Set([
  ENGINE_KEYS.runningReason,
  'output-missing',
  'backup-failed',
  'write-failed',
  'unreadable',
])

function repointEngine(
  libraryDir: string,
  list: RekordboxRepoint[],
  sessions: Pick<Sessions, 'engine'>,
) {
  return repointEngineTracks(
    libraryDir,
    list.map((repoint) => ({ ...repoint, realPath: (p: string) => realpathSync(p) })),
    {
      sessionBackup: (path) => sessions.engine.ensure(path),
      bitrateOf: async (file) => engineBitrateKbps(await probeAudio(file)),
      audioOf: async (file) => {
        const [probe, seconds] = await Promise.all([probeAudio(file), probeDuration(file)])
        return seconds === null ? null : { sampleRate: Number(probe.sampleRate), seconds }
      },
    },
  )
}

// The queue knows one reason for the app being open, the name it got from rekordbox, and
// keeps the repoints only for that one.
export async function repointEngineQueued(
  libraryDir: string,
  list: RekordboxRepoint[],
  sessions: Pick<Sessions, 'engine'>,
): Promise<LibraryRepointResult[]> {
  const results = await repointEngine(libraryDir, list, sessions)
  const named = list.filter((repoint, i) => {
    const result = results[i]
    return repoint.names && result && (result.written || !ENGINE_STILL_TO_TRY.has(result.reason))
  })
  if (named.length > 0)
    await updateEngineTags(
      libraryDir,
      named.map((repoint) => ({
        path: repoint.to,
        fields: repoint.names ?? {},
        realPath: (p: string) => realpathSync(p),
      })),
      { sessionBackup: (path) => sessions.engine.ensure(path) },
    ).catch((e) => log.warn('Engine DJ names after a queued move failed', e))
  return results.map((result) =>
    !result.written && result.reason === ENGINE_KEYS.runningReason
      ? { written: false, reason: 'rekordbox-running' }
      : result,
  )
}

// The names a metadata review fixed (or undid) follow the file into each library the way
// an Update's do: same toggles, same prompt to close the app, same dialogs and Activity
// rows as the end of a conversion run. Each library hears about every field Music took,
// written to the file or not, and answers with what it did so the done sheet can say so.
// The review is its own momento, begun when its turn in the write chain comes so it never
// relabels a flush still writing, and only when there is something to sync.
export function syncTagsInLibraries(
  updates: LibraryTagUpdate[],
  host: LibraryHost,
  sessions: Sessions,
  beginMoment: () => void,
  serato?: Omit<Parameters<typeof syncSeratoTags>[1], 'enabled'>,
  virtualdj?: Omit<Parameters<typeof syncVirtualdjTags>[1], 'enabled'>,
  traktorQueue?: ConversionQueues['traktor'],
) {
  const withRealPath = updates.map((u) => ({ ...u, realPath: (p: string) => realpathSync(p) }))
  return syncLibraryTags({
    traktor: () =>
      flushTraktorSync({
        ...traktorFlushDeps(host, sessions.traktor),
        endNmlBatch: () => nmlTagPatches(updates, toNmlLocation),
        queue: traktorQueue && holdInQueue(traktorQueue, bootVolumeName),
      }),
    rekordbox: async () => {
      const result = await flushLibraryRepoints(
        {
          ...rekordboxFlushDeps(host),
          held: () => turnsDown(host, 'rekordbox'),
          endBatch: () => updates,
          labelOf: (u) => u.path,
          repointTracks: (collectionPath, list) =>
            updateRekordboxTags(collectionPath, list, {
              realPath: (p: string) => realpathSync(p),
              sessionBackup: (path) => sessions.rekordbox.ensure(path),
            }),
        },
        { ...REKORDBOX_KEYS, written: 'activity.rekordboxTagsWritten' },
      )
      logLibraryFlush('rekordbox tags', result)
      return tagSyncOf(result, REKORDBOX_KEYS.runningReason)
    },
    engine: async () => {
      const result = await flushLibraryRepoints(
        {
          ...engineFlushDeps(host),
          held: () => turnsDown(host, 'engine'),
          endBatch: () => withRealPath,
          labelOf: (u) => u.path,
          repointTracks: (libraryDir, list) =>
            updateEngineTags(libraryDir, list, {
              sessionBackup: (path) => sessions.engine.ensure(path),
            }),
        },
        { ...ENGINE_KEYS, written: 'activity.engineTagsWritten' },
      )
      logLibraryFlush('Engine DJ tags', result)
      return tagSyncOf(result, ENGINE_KEYS.runningReason)
    },
    serato: async () =>
      serato
        ? syncSeratoTags(updates, { ...serato, enabled: getSettings().syncSerato })
        : { outcome: 'nothing' },
    virtualdj: async () =>
      virtualdj
        ? syncVirtualdjTags(updates, { ...virtualdj, enabled: getSettings().syncVirtualdj })
        : { outcome: 'nothing' },
    warn: (library, error) => log.warn(`library:syncTags ${library} failed`, error),
    ...(updates.length > 0 && { begin: beginMoment }),
  })
}

type DuplicateSteps = {
  [P in LibraryProgram]: ReplaceDuplicatesDeps['libraries'][P]
}

// A removed duplicate copy: each library with its sync on moves to the copy the user kept,
// through the same prompts, dialogs and Activity rows as the other flushes.
export function duplicateLibraryDeps(
  host: LibraryHost,
  sessions: Sessions,
  rootLibraries: () => RootLibraries,
): Omit<ReplaceDuplicatesDeps, 'trash' | 'musicStep' | 'log'> {
  const realPath = (p: string) => realpathSync(p)
  const rekordbox = rekordboxFlushDeps(host)
  const engine = engineFlushDeps(host)
  const traktor = traktorFlushDeps(host, sessions.traktor)
  const keys = { written: 'activity.duplicatesReplaced' }
  const steps: DuplicateSteps = {
    rekordbox:
      rekordbox.collectionPath || rekordbox.collectionMissing
        ? (list) =>
            libraryOutcomes(
              list,
              (run) =>
                flushLibraryRepoints(
                  {
                    ...rekordbox,
                    endBatch: () => list,
                    labelOf: (p) => p.from,
                    repointTracks: run,
                  },
                  { ...REKORDBOX_KEYS, ...keys },
                ),
              (path, items) =>
                replaceRekordboxDuplicates(path, items, {
                  realPath,
                  sessionBackup: (db) => sessions.rekordbox.ensure(db),
                  repoint: async (db, repoints) => {
                    const results = await repointRekordbox(db, repoints, sessions, host.provisional)
                    host.rekordboxWitnessed(repoints, results)
                    return results
                  },
                }),
            )
        : undefined,
    engine:
      engine.collectionPath || engine.collectionMissing
        ? (list) =>
            libraryOutcomes(
              list,
              (run) =>
                flushLibraryRepoints(
                  { ...engine, endBatch: () => list, labelOf: (p) => p.from, repointTracks: run },
                  { ...ENGINE_KEYS, ...keys },
                ),
              (path, items) =>
                replaceEngineDuplicates(path, items, {
                  realPath,
                  sessionBackup: (db) => sessions.engine.ensure(db),
                }),
            )
        : undefined,
    traktor: traktor.collectionMissing
      ? async (list) => {
          await traktor.track('export', 'activity.traktorSync', async () => ({}), {
            summary: () => ({ detailKey: 'activity.traktorSyncCollectionMissing' }),
          })
          return list.map(() => 'skipped' as const)
        }
      : traktor.traktorNmlPath
        ? (list) =>
            traktorDuplicateStep(list, {
              nmlPath: traktor.traktorNmlPath,
              ensureTraktorClosed: traktor.ensureTraktorClosed,
              showBlockedDialog: traktor.showBlockedDialog,
              track: traktor.track,
              replace: (nmlPath, pairs) =>
                replaceDuplicatesInCollection(nmlPath, pairs, sessions.traktor),
            })
        : undefined,
    serato:
      getSettings().syncSerato && rootLibraries().serato.length > 0
        ? (list) =>
            seratoDuplicateStep(list, {
              track: activity.track.bind(activity),
              replace: (pairs) =>
                holdIfBroken(host, 'serato', (onBroken) =>
                  replaceSeratoDuplicates(pairs, {
                    onBroken,
                    backupDir: join(app.getPath('userData'), 'serato-backups'),
                    roots: () => rootLibraries().serato,
                    seratoOpen: isSeratoRunning,
                    sessionBackup: () =>
                      sessions.serato.ensure(seratoCopyKey(rootLibraries().serato)),
                  }),
                ),
            })
        : undefined,
    virtualdj:
      getSettings().syncVirtualdj && rootLibraries().virtualdj.length > 0
        ? (list) =>
            virtualdjDuplicateStep(list, {
              ensureClosed: () => host.ensureClosed('virtualdj', 'duplicates'),
              track: activity.track.bind(activity),
              replace: (pairs) =>
                holdIfBroken(host, 'virtualdj', (onBroken) =>
                  replaceVirtualdjDuplicates(pairs, {
                    onBroken,
                    backupDir: join(app.getPath('userData'), 'virtualdj-backups'),
                    roots: () => rootLibraries().virtualdj,
                    virtualdjOpen: isVirtualdjRunning,
                    sessionBackup: () =>
                      sessions.virtualdj.ensure(virtualdjCopyKey(rootLibraries().virtualdj)),
                    audioOf: async (path) => ({
                      bitrateKbps: virtualdjBitrateKbps(await probeAudio(path)),
                    }),
                    lengthOf: async (path) => (await probeDuration(path)) ?? undefined,
                  }),
                ),
            })
        : undefined,
  }
  const libraries: ReplaceDuplicatesDeps['libraries'] = {}
  for (const program of LIBRARY_PROGRAMS) {
    const step = steps[program]
    if (step)
      libraries[program] = async (list) =>
        turnsDown(host, program) ? list.map(() => 'failed') : step(list)
  }
  return {
    libraries,
    usedByLibrary: djLibraryFileUse(
      {
        rekordbox: rekordbox.collectionPath,
        engine: engine.collectionPath,
        traktor: traktor.traktorNmlPath,
        ...rootLibraries(),
      },
      { realPath },
    ),
    serial: serialLibraryFlush,
    warn: (message, error) => log.warn(message, error),
    measure: measureDuplicatePair,
    countSamples: countKeptSamples,
    review: host.review,
  }
}

// A library that cannot take the batch at all: what it runs only leaves its Activity row, and
// the batch stops before any library writes.
function notReady(tell: (paths: string[]) => Promise<unknown>): RemovalStep {
  return {
    ready: async (paths) => {
      await tell(paths)
      return false
    },
    run: async (paths) => paths.map(() => 'unverified'),
  }
}

// The prompt comes before any library writes. A decline runs the writer with a no that asks
// nothing, so its own Activity row and dialog say why; once the prompt is settled the writer
// keeps its guard by checking the process without asking again.
function askedFirst(
  ask: () => Promise<boolean>,
  isRunning: () => Promise<boolean>,
  runWith: (ensureClosed: () => Promise<boolean>) => RemovalStep['run'],
): RemovalStep {
  return {
    ready: async (paths) => {
      if (await ask()) return true
      await runWith(async () => false)(paths)
      return false
    },
    run: runWith(closedWithoutAsking(isRunning)),
  }
}

// A file thrown away from the Music tab: each library with its sync on takes the entry out,
// through the same prompts, dialogs, session backups and Activity rows as the other flushes.
// Traktor, Engine DJ and VirtualDJ ask to close before their collection is read, because what
// is on disk can be stale while the program is open. Only rekordbox asks once it has something
// to write, so a DJ who keeps it open is not asked about a track they never listed.
export function removalLibraryDeps(
  host: LibraryHost,
  sessions: Sessions,
  rootLibraries: () => RootLibraries,
  { dropsEngineRow = false }: { dropsEngineRow?: boolean } = {},
): Partial<Record<LibraryProgram, RemovalStep>> {
  const rekordbox = rekordboxFlushDeps(host)
  const engine = engineFlushDeps(host)
  const traktor = traktorFlushDeps(host, sessions.traktor)
  const keys = { written: REMOVAL_UNLISTED_KEY }
  const rekordboxRun: RemovalStep['run'] = (paths) =>
    removalOutcomes(
      paths,
      REKORDBOX_KEYS.runningReason,
      rekordbox.collectionMissing ? 'unverified' : 'skipped',
      (run) =>
        flushLibraryRepoints(
          {
            ...rekordbox,
            // Asked once it has something to write: a file that no playlist lists goes anyway.
            held: undefined,
            ensureClosed: undefined,
            // Its notice says rekordbox still points at the old file, which a removal never
            // asked: the file stays, and the trash already says a DJ program uses it.
            reportIssue: undefined,
            track: quietWhenAbsent(rekordbox.track),
            endBatch: () => paths,
            labelOf: (p) => p,
            repointTracks: run,
          },
          { ...REKORDBOX_KEYS, ...keys },
        ),
      (path, list) =>
        unlistRekordboxReports(path, list, {
          ensureClosed: rekordbox.ensureClosed,
          realPath: (p: string) => realpathSync(p),
          sessionBackup: (db) => sessions.rekordbox.ensure(db),
          held: () => turnsDown(host, 'rekordbox'),
        }),
    )
  const engineRun =
    (ensureClosed: () => Promise<boolean>): RemovalStep['run'] =>
    (paths) =>
      removalOutcomes(
        paths,
        ENGINE_KEYS.runningReason,
        engine.collectionMissing ? 'unverified' : 'skipped',
        (run) =>
          flushLibraryRepoints(
            {
              ...engine,
              ensureClosed: undefined,
              // Its notice says Engine DJ still points at the old file, which a removal never
              // asked: the file stays, and the trash already says a DJ program uses it.
              reportIssue: undefined,
              track: quietWhenAbsent(engine.track),
              endBatch: () => paths,
              labelOf: (p) => p,
              repointTracks: run,
            },
            { ...ENGINE_KEYS, ...keys, ...(dropsEngineRow && { written: REMOVAL_WRITTEN_KEY }) },
          ),
        (dir, list) =>
          unlistEngineReports(dir, list, {
            drop: dropsEngineRow,
            ensureClosed,
            sessionBackup: (db) => sessions.engine.ensure(db),
          }),
      )
  const traktorRun =
    (ensureClosed: () => Promise<boolean>): RemovalStep['run'] =>
    (paths) =>
      traktorRemovalStep(paths, {
        nmlPath: traktor.traktorNmlPath,
        showBlockedDialog: traktor.showBlockedDialog,
        track: traktor.track,
        remove: (nmlPath, locs) =>
          removeFromCollection(nmlPath, locs, sessions.traktor, ensureClosed),
      })
  const virtualdjRun =
    (ensureClosed: () => Promise<boolean>): RemovalStep['run'] =>
    (paths) =>
      virtualdjRemovalStep(paths, {
        track: activity.track.bind(activity),
        remove: (list) =>
          holdIfBroken(host, 'virtualdj', (onBroken) =>
            removeVirtualdjSongs(list, {
              onBroken,
              ensureClosed,
              backupDir: join(app.getPath('userData'), 'virtualdj-backups'),
              roots: () => rootLibraries().virtualdj,
              virtualdjOpen: isVirtualdjRunning,
              sessionBackup: () =>
                sessions.virtualdj.ensure(virtualdjCopyKey(rootLibraries().virtualdj)),
            }),
          ),
      })
  const steps: { [P in LibraryProgram]: RemovalStep | undefined } = {
    rekordbox: rekordbox.collectionMissing
      ? notReady(rekordboxRun)
      : rekordbox.collectionPath
        ? { ready: async () => true, run: rekordboxRun }
        : undefined,
    engine: engine.collectionMissing
      ? notReady(engineRun(async () => true))
      : engine.collectionPath
        ? askedFirst(() => host.ensureClosed('engine', 'removal'), isEngineDjRunning, engineRun)
        : undefined,
    traktor: traktor.collectionMissing
      ? notReady(() =>
          traktor.track('export', 'activity.traktorSync', async () => ({}), {
            summary: () => ({ detailKey: 'activity.traktorSyncCollectionMissing' }),
          }),
        )
      : traktor.traktorNmlPath
        ? askedFirst(traktor.ensureTraktorClosed, isTraktorRunning, traktorRun)
        : undefined,
    virtualdj: !getSettings().syncVirtualdj
      ? undefined
      : rootLibraries().virtualdj.length === 0
        ? notReady(async () => {})
        : askedFirst(
            () => host.ensureClosed('virtualdj', 'removal'),
            isVirtualdjRunning,
            virtualdjRun,
          ),
    // Each Serato library lists only files on its own volume (seratoRootOf), so with no _Serato_
    // folder found none of these files is in Serato and there is nothing to remove.
    serato: !getSettings().syncSerato
      ? undefined
      : rootLibraries().serato.length === 0
        ? { ready: async () => true, run: async (paths) => paths.map(() => 'none') }
        : seratoRemovalStep({
            track: activity.track.bind(activity),
            seratoOpen: isSeratoRunning,
            lists: (paths) => seratoListsAny(paths, rootLibraries().serato),
            cutShort: (paths) => seratoCutShortFor(paths, rootLibraries().serato),
            remove: (paths) =>
              holdIfBroken(host, 'serato', (onBroken) =>
                removeSeratoTracks(paths, {
                  onBroken,
                  backupDir: join(app.getPath('userData'), 'serato-backups'),
                  roots: () => rootLibraries().serato,
                  seratoOpen: isSeratoRunning,
                  sessionBackup: () =>
                    sessions.serato.ensure(seratoCopyKey(rootLibraries().serato)),
                }),
              ),
          }),
  }
  const libraries: Partial<Record<LibraryProgram, RemovalStep>> = {}
  for (const program of LIBRARY_PROGRAMS) {
    const step = steps[program]
    if (step)
      libraries[program] = {
        ready: async (paths) =>
          (program === 'rekordbox' || !turnsDown(host, program)) && (await step.ready(paths)),
        run: step.run,
      }
  }
  return libraries
}
