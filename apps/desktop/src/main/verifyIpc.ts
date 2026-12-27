import { access, readFile, stat } from 'node:fs/promises'
import { ipcMain, type WebContents } from 'electron'
import log from 'electron-log/main'
import type { Verification, VerifyProgram } from '../shared/verification'
import { type EngineDb, openEngineDb } from './enginePlaylists'
import type { EngineShift } from './engineRepoint'
import { pathKey } from './libraryPathKey'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { type FindOptions, openRekordboxDb, rekordboxRawKey } from './rekordboxDb'
import { COLLECTION_WIDE, type QueueApply } from './rekordboxQueue'
import { stillWaiting } from './rekordboxQueueWatch'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { queuedNmlPatch } from './traktorPatchQueue'
import { checkEngine, type EngineBefore, snapshotEngineRow } from './verifyEngine'
import { checkFile, fileReaders } from './verifyFile'
import {
  createVerifyRegistry,
  type QueueApplied,
  type VerifyEntry,
  type VerifyRegistryDeps,
} from './verifyRegistry'
import { checkRekordbox, type RekordboxBefore, snapshotRekordboxRow } from './verifyRekordbox'
import { checkSerato } from './verifySerato'
import { checkTraktor } from './verifyTraktor'
import { checkVirtualdj, snapshotVirtualdjSong, type VirtualdjBefore } from './verifyVirtualdj'
import type { VirtualdjRoot } from './virtualdjLibrary'

// Every open window hears how a conversion's check went, as (trackId, verification): the
// preload hands both to the renderer the way the progress events do.
export function verifyUpdateSender(contents: () => WebContents[]) {
  return (trackId: string, verification: Verification): void => {
    for (const c of contents()) if (!c.isDestroyed()) c.send('verify:update', trackId, verification)
  }
}

export function registerVerifyIpc(registry: {
  retry: (trackId: string) => Promise<'rerun-job' | 'rechecked'>
  musicAdded: (trackId: string, pid: string) => Promise<void>
}): void {
  ipcMain.handle('verify:retry', async (_e, trackId: unknown) => {
    return registry.retry(String(trackId))
  })
  ipcMain.handle('verify:musicAdded', async (_e, trackId: unknown, pid: unknown) => {
    return registry.musicAdded(String(trackId), String(pid))
  })
}

// The written file's size, or one no row can have when it is gone.
const sizeOf = (path: string) =>
  stat(path).then(
    (s) => s.size,
    () => -1,
  )

// Read-only, and closed the moment the answer is in: an open handle keeps the next write's
// wal_checkpoint busy and that write's backup fails.
function withDb<D extends { close: () => unknown }, T>(
  path: string,
  open: (path: string) => D | null,
  read: (db: D) => T,
): T | 'unreadable' {
  const db = path ? open(path) : null
  if (!db) return 'unreadable'
  try {
    return read(db)
  } finally {
    db.close()
  }
}

// Opened with the key derived once per collection (off the main thread): the passphrase
// makes every open derive it again, on the main thread.
const rekordboxKey = (path: string) =>
  path ? rekordboxRawKey(path).catch(() => undefined) : undefined
const openRekordboxReadOnly = (key: string | undefined) => (path: string) =>
  openRekordboxDb(path, { readonly: true, key })

// The source's row in each library about to follow it, before anything writes. An empty
// path is a library not in play. Never rejects: a library it cannot read is unreadable.
export async function snapshotLibraries(
  from: string,
  at: { rekordbox: string; engine: string; virtualdj?: VirtualdjRoot[] },
  realPath: (p: string) => string,
): Promise<{ rekordbox?: RekordboxBefore; engine?: EngineBefore; virtualdj?: VirtualdjBefore }> {
  const out: { rekordbox?: RekordboxBefore; engine?: EngineBefore; virtualdj?: VirtualdjBefore } =
    {}
  if (at.rekordbox) {
    const open = openRekordboxReadOnly(await rekordboxKey(at.rekordbox))
    out.rekordbox = withDb(at.rekordbox, open, (db) =>
      snapshotRekordboxRow(db, from, { realPath, quiet: true }),
    )
  }
  if (at.engine) {
    // Opening reads the database file itself, which can throw where rekordbox's open cannot.
    try {
      out.engine = withDb(at.engine, openEngineDb, (db) =>
        snapshotEngineRow(db, at.engine, from, pathKey({ realPath })),
      )
    } catch {
      out.engine = 'unreadable'
    }
  }
  if (at.virtualdj && at.virtualdj.length > 0) {
    try {
      out.virtualdj = snapshotVirtualdjSong(at.virtualdj, from)
    } catch {
      out.virtualdj = 'unreadable'
    }
  }
  return out
}

interface ReaderOptions {
  realPath: (p: string) => string
  bootVolume: () => string
  openEngine?: (dir: string) => EngineDb | null
  checkEngine?: typeof checkEngine
  checkRekordbox?: typeof checkRekordbox
}

// One read of each library for a whole batch, after its flush or its queue applied.
export function libraryReaders(
  paths: {
    rekordbox: () => string
    engine: () => string
    traktor: () => string
    virtualdj?: () => VirtualdjRoot[]
    serato?: () => SeratoLibraryRoot[]
  },
  options: ReaderOptions,
): Pick<
  VerifyRegistryDeps,
  'readRekordbox' | 'readEngine' | 'readTraktor' | 'readVirtualdj' | 'readSerato'
> {
  const find: FindOptions = { realPath: options.realPath, quiet: true }
  const key = pathKey({ realPath: options.realPath })
  const openEngine = options.openEngine ?? openEngineDb
  const judgeEngine = options.checkEngine ?? checkEngine
  const judgeRekordbox = options.checkRekordbox ?? checkRekordbox
  const sizes = (list: VerifyEntry[]) => Promise.all(list.map((e) => sizeOf(e.to)))
  return {
    readRekordbox: async (list) => {
      const size = await sizes(list)
      const path = paths.rekordbox()
      return withDb(path, openRekordboxReadOnly(await rekordboxKey(path)), (db) =>
        judgeRekordbox(
          db,
          list.map((e, i) => ({
            from: e.from,
            to: e.to,
            samplesKept: e.samplesKept,
            reanalysed: e.cueShiftMs !== undefined,
            before: e.rekordbox ?? 'unreadable',
            ...(e.rekordboxWitness ? { witnessed: e.rekordboxWitness } : {}),
            added: e.rekordbox === 'absent',
            size: size[i],
            ...(e.playlists?.rekordbox ? { playlists: e.playlists.rekordbox } : {}),
          })),
          find,
        ),
      )
    },
    readEngine: async (list) => {
      const size = await sizes(list)
      const dir = paths.engine()
      return withDb(dir, openEngine, (db) =>
        judgeEngine(
          db,
          dir,
          list.map((e, i) => ({
            from: e.from,
            to: e.to,
            samplesKept: e.samplesKept,
            before: e.engine ?? 'unreadable',
            size: size[i],
            added: (e.engineStep === true || !!e.playlists?.engine) && typeof e.engine !== 'object',
            shift: e.engineShift,
            reanalysed: e.reanalyse === true,
            ...(e.fromBytes === undefined ? {} : { fromBytes: e.fromBytes }),
            ...(e.names ? { names: e.names } : {}),
            ...(e.playlists?.engine ? { playlists: e.playlists.engine } : {}),
          })),
          key,
        ),
      )
    },
    readTraktor: async (list) => {
      const path = paths.traktor()
      if (!path) return 'unreadable'
      return checkTraktor(await readFile(path, 'utf8'), list, options.bootVolume())
    },
    readVirtualdj: async (list) => {
      const size = await sizes(list)
      const roots = paths.virtualdj?.() ?? []
      if (roots.length === 0) return 'unreadable'
      return checkVirtualdj(
        roots,
        list.map((e, i) => ({
          from: e.from,
          to: e.to,
          before: e.virtualdj ?? 'unreadable',
          size: size[i],
          ...(e.playlists?.virtualdj ? { playlists: e.playlists.virtualdj } : {}),
        })),
      )
    },
    readSerato: async (list) => {
      const roots = paths.serato?.() ?? []
      if (roots.length === 0) return 'unreadable'
      return checkSerato(
        roots,
        list.map((e) => ({ from: e.from, to: e.to })),
      )
    },
  }
}

type Library = VerifyProgram

interface RequeueTarget<T> {
  enqueue: (ops: [], repoints: T[]) => void
  apply: () => void
  // Where the library is now, empty while it is not there.
  at: () => string
  holds: (from: string) => boolean
}

// A retry hands a library still on the old file the move again, with the cue shift, the
// re-analysis, the snap to another master's grid and the names fixed in the review that the
// first repoint carried: that one never touched the row, and all of them go with the move in
// the same write. A row already moved is not found by the old path, so nothing shifts twice.
// rekordbox takes the review's tags with the move too, as its check does not read them. The
// grid and the stars of Traktor's patch are left out, so a repoint still queued for the source,
// which may carry them, is left as it is and only applied. The stars a save changed for Engine
// DJ go with the move: by a retry the editor holds them as loaded, and no later save hands
// them again. True when the library is not there to take it now.
type Move = {
  from: string
  to: string
  audio?: { cueShiftMs: number }
  engineShift?: EngineShift
  fromBytes?: number
  engineRating?: number
  reanalyse?: true
  snapToGrid?: true
  names?: VerifyEntry['names']
  meta?: VerifyEntry['meta']
}
export function libraryRequeue(queues: {
  rekordbox: RequeueTarget<Move>
  engine: RequeueTarget<Move>
  traktor: RequeueTarget<ReturnType<typeof queuedNmlPatch>>
  virtualdj: RequeueTarget<Move>
  serato: RequeueTarget<Move>
}): VerifyRegistryDeps['requeue'] {
  const move =
    (queue: RequeueTarget<Move>, withTags = false) =>
    (e: VerifyEntry) => {
      if (!queue.holds(e.from))
        queue.enqueue(
          [],
          [
            {
              from: e.from,
              to: e.to,
              ...(e.cueShiftMs === undefined ? {} : { audio: { cueShiftMs: e.cueShiftMs } }),
              ...(e.engineShift ? { engineShift: e.engineShift } : {}),
              ...(e.fromBytes === undefined ? {} : { fromBytes: e.fromBytes }),
              ...(e.engineRating === undefined ? {} : { engineRating: e.engineRating }),
              ...(e.reanalyse ? { reanalyse: true as const } : {}),
              ...(e.snapToGrid ? { snapToGrid: true as const } : {}),
              ...(e.names ? { names: e.names } : {}),
              ...(withTags && e.meta ? { meta: e.meta } : {}),
            },
          ],
        )
    }
  const handAgain: Record<Library, (e: VerifyEntry) => void> = {
    rekordbox: move(queues.rekordbox, true),
    engine: move(queues.engine),
    traktor: (e) => {
      const p = e.traktorPatch
      const queued =
        p &&
        queuedNmlPatch({
          volume: p.volume,
          dir: p.dir,
          file: p.file,
          newFile: p.newFile,
          // A replace only ever moves the entry whole: without this the retry is a plain
          // patch that leaves it on the old file, however many times the DJ checks again.
          ...(p.relocates ? { relocates: true } : {}),
          ...(p.cueShift ? { cueShift: p.cueShift } : {}),
          // Each name yields to one the DJ typed since (see replaceTags).
          ...(p.tags ? { tags: p.tags } : {}),
          // Where the file is: an entry that cannot take the new name (another holds
          // it) keeps its cues, so a retry shifts them only along with the move.
          outputVolume: p.outputVolume,
          outputDir: p.outputDir,
          outputFile: p.outputFile,
        })
      if (queued && !queues.traktor.holds(queued.from)) queues.traktor.enqueue([], [queued])
    },
    virtualdj: move(queues.virtualdj),
    serato: move(queues.serato),
  }
  return (place, e) => {
    handAgain[place](e)
    queues[place].apply()
    return !queues[place].at()
  }
}

// How each queue apply went, for the tracks held pending on it. Repoints that came back
// without a collection-wide refusal left the queue: whatever the rest of the apply did,
// they are read back. Otherwise a program still open keeps them pending, and any other
// refusal, a throw or a discarded queue is a failed apply, never left pending: a refusal or a
// throw leaves them queued for the next apply to write, a discard does not.
export function queueVerification(registry: {
  afterQueueApplied: (place: Library, result: QueueApplied, stillQueued?: boolean) => Promise<void>
  afterQueueWaits: (place: Library) => Promise<void>
  afterTrackOps: (place: Library) => Promise<void>
}) {
  const repointed: Partial<Record<Library, QueueApplied>> = {}
  const logged = (work: Promise<void>): void => {
    work.catch((err) => log.warn(`verification after a queue apply failed: ${String(err)}`))
  }
  return {
    repointed(place: Library, results: LibraryRepointResult[], write?: QueueApplied): void {
      if (results.every((r) => r.written || !COLLECTION_WIDE.has(r.reason)))
        repointed[place] = write ?? 'written'
    },
    settled(place: Library, result: QueueApply | 'threw'): void {
      const written = repointed[place]
      delete repointed[place]
      if (written) logged(registry.afterQueueApplied(place, written))
      else if (result !== 'threw' && result.status === 'applied')
        logged(registry.afterTrackOps(place))
      else if (result !== 'threw' && stillWaiting(result)) logged(registry.afterQueueWaits(place))
      else if (result === 'threw' || (result.status === 'refused' && !stillWaiting(result)))
        logged(registry.afterQueueApplied(place, 'failed', true))
    },
    discarded(place: Library): void {
      delete repointed[place]
      logged(registry.afterQueueApplied(place, 'failed', false))
    },
  }
}

export interface AppVerifyOptions {
  paths: Parameters<typeof libraryReaders>[0]
  queues: Parameters<typeof libraryRequeue>[0]
  emit: VerifyRegistryDeps['emit']
  readMusic: VerifyRegistryDeps['readMusic']
  realPath: (p: string) => string
  bootVolume: () => string
}

export function appVerifyRegistry(o: AppVerifyOptions): ReturnType<typeof createVerifyRegistry> {
  return createVerifyRegistry({
    emit: o.emit,
    ...libraryReaders(o.paths, { realPath: o.realPath, bootVolume: o.bootVolume }),
    readFile: (e) => checkFile(e, fileReaders),
    readMusic: o.readMusic,
    requeue: libraryRequeue(o.queues),
    exists: (path) =>
      access(path).then(
        () => true,
        () => false,
      ),
    // Built per path so the home music link is resolved as it stands now, not as it stood
    // when the app started (a NAS mounted later).
    pathKey: (path) => pathKey({ realPath: o.realPath })(path),
  })
}
