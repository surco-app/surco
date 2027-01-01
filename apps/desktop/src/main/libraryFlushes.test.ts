import { mkdirSync, mkdtempSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityEvent, LibraryHold } from '../shared/types'

const ON_HOLD = { broke: [], waits: true }

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

const READS = vi.hoisted(() => ({ readFile: vi.fn(), stat: vi.fn() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  READS.readFile.mockImplementation(actual.readFile)
  READS.stat.mockImplementation(actual.stat)
  return { ...actual, readFile: READS.readFile, stat: READS.stat }
})

const SETTINGS = vi.hoisted(() => ({
  syncRekordbox: true,
  rekordboxDbPath: '/c/master.db',
  syncEngineDj: false,
  engineLibraryDir: '',
  syncTraktor: false,
  traktorNmlPath: '',
  addToRekordbox: false,
  addToTraktor: false,
  addToEngineDj: false,
  addToSerato: false,
  syncSerato: false,
  addToVirtualdj: false,
  syncVirtualdj: false,
}))
const REPOINTS = vi.hoisted(() => [
  { from: '/m/a.mp3', to: '/m/a.flac', playlists: [{ name: 'House' }] },
])

vi.mock('./settings', () => ({ getSettings: () => SETTINGS }))
const RB = vi.hoisted(() => ({ path: '/c/master.db' }))
vi.mock('./rekordboxPath', () => ({ findRekordboxCollection: () => RB.path }))
const STATUS = vi.hoisted(() => ({
  rekordbox: { enabled: true, found: true },
  engine: { enabled: false, found: false },
  traktor: { enabled: false, found: false },
}))
vi.mock('./libraryStatus', () => ({ libraryStatus: () => STATUS }))
const BATCH = vi.hoisted(() => ({ open: false, ends: 0 }))
vi.mock('./rekordboxBatch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rekordboxBatch')>()),
  endRekordboxBatch: () => {
    BATCH.ends += 1
    EFFECTS.push('rekordbox take')
    return BATCH.open ? [] : REPOINTS
  },
  rekordboxBatchOpen: () => BATCH.open,
}))
const EFFECTS = vi.hoisted(() => [] as string[])
const REMOVALS = vi.hoisted(() => {
  type Asks = { ensureClosed?: () => Promise<boolean> }
  type Report = { outcome: string; reason?: string; wrote?: boolean }
  const asked = async (options?: Asks) => (await options?.ensureClosed?.()) !== false
  return {
    removeFromCollection: vi.fn(
      async (
        _nml: string,
        locs: unknown[],
        _session: unknown,
        ensureClosed?: () => Promise<boolean>,
      ) =>
        (await ensureClosed?.()) === false
          ? { written: false, reason: 'traktor-running', outcomes: locs.map(() => 'skipped') }
          : { written: true, outcomes: locs.map(() => 'removed') },
    ),
    unlistRekordboxReports: vi.fn(
      async (_db: string, paths: string[], options?: Asks): Promise<Report[]> =>
        (await asked(options))
          ? paths.map(() => ({ outcome: 'unlisted', wrote: true }))
          : paths.map(() => ({ outcome: 'skipped', reason: 'rekordbox-running' })),
    ),
    unlistEngineReports: vi.fn(
      async (_dir: string, paths: string[], options?: Asks): Promise<Report[]> =>
        (await asked(options))
          ? paths.map(() => ({ outcome: 'unlisted', wrote: true }))
          : paths.map(() => ({ outcome: 'skipped', reason: 'engine-running' })),
    ),
    removeVirtualdjSongs: vi.fn(
      async (paths: string[], options: Asks): Promise<Report[]> =>
        (await asked(options))
          ? paths.map(() => ({ outcome: 'removed' }))
          : paths.map(() => ({ outcome: 'skipped', reason: 'virtualdj-running' })),
    ),
  }
})
vi.mock('./rekordboxUnlist', () => ({ unlistRekordboxReports: REMOVALS.unlistRekordboxReports }))
vi.mock('./engineUnlist', () => ({ unlistEngineReports: REMOVALS.unlistEngineReports }))
vi.mock('./virtualdjRemove', () => ({ removeVirtualdjSongs: REMOVALS.removeVirtualdjSongs }))
vi.mock('./traktorNmlLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./traktorNmlLibrary')>()
  return {
    ...actual,
    removeFromCollection: REMOVALS.removeFromCollection,
    syncCollection: (...args: Parameters<typeof actual.syncCollection>) => {
      EFFECTS.push('traktor sync')
      return actual.syncCollection(...args)
    },
  }
})
const WRITERS = vi.hoisted(() => ({
  trackOpsFromRun: vi.fn(async () => []),
  repointTracks: vi.fn(async () => [{ written: true }]),
  updateRekordboxTags: vi.fn(async () => [{ written: true }]),
  replaceRekordboxDuplicates: vi.fn(async () => [{ written: true, outcome: 'replaced' }]),
  repointEngineTracks: vi.fn(async () => [{ written: true, id: '1' }]),
  updateEngineTags: vi.fn(async () => [{ written: true }]),
}))
vi.mock('./engineTags', () => ({ updateEngineTags: WRITERS.updateEngineTags }))
vi.mock('./engineRepoint', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./engineRepoint')>()),
  repointEngineTracks: WRITERS.repointEngineTracks,
}))
vi.mock('./rekordboxQueueFromRun', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rekordboxQueueFromRun')>()),
  trackOpsFromRun: WRITERS.trackOpsFromRun,
}))
vi.mock('./rekordboxLibrary', () => ({ repointTracks: WRITERS.repointTracks }))
vi.mock('./rekordboxTags', () => ({ updateRekordboxTags: WRITERS.updateRekordboxTags }))
vi.mock('./rekordboxDuplicates', () => ({
  replaceRekordboxDuplicates: WRITERS.replaceRekordboxDuplicates,
}))
const VIRTUALDJ_DUPLICATES = vi.hoisted(() => ({
  replaceVirtualdjDuplicates: vi.fn(async () => [{ written: true, outcome: 'repointed' }]),
}))
vi.mock('./virtualdjDuplicates', () => VIRTUALDJ_DUPLICATES)
const SERATO_DUPLICATES = vi.hoisted(() => ({
  replaceSeratoDuplicates: vi.fn(async () => [{ written: true, outcome: 'replaced' }]),
}))
vi.mock('./seratoDuplicates', () => SERATO_DUPLICATES)

const FILE_USE = vi.hoisted(() => {
  const check = vi.fn(async (_path: string) => false)
  return { check, open: vi.fn((_libraries: object, _options?: object) => check) }
})
vi.mock('./libraryFileUse', () => ({ djLibraryFileUse: FILE_USE.open }))

const ENGINE_READ = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock('./worker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./worker')>()
  ENGINE_READ.read.mockImplementation(actual.readEngine)
  return { ...actual, readEngine: ENGINE_READ.read }
})

const ENGINE_PROCESS = vi.hoisted(() => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('./engineProcess', () => ENGINE_PROCESS)
const TRAKTOR_PROCESS = vi.hoisted(() => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('./traktorProcess', () => TRAKTOR_PROCESS)
const SERATO_PROCESS = vi.hoisted(() => ({ isSeratoRunning: vi.fn(async () => false) }))
vi.mock('./seratoProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./seratoProcess')>()),
  isSeratoRunning: SERATO_PROCESS.isSeratoRunning,
}))
const VIRTUALDJ_PROCESS = vi.hoisted(() => ({ isVirtualdjRunning: vi.fn(async () => false) }))
vi.mock('./virtualdjProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./virtualdjProcess')>()),
  isVirtualdjRunning: VIRTUALDJ_PROCESS.isVirtualdjRunning,
}))
const REKORDBOX_PROCESS = vi.hoisted(() => ({ isRekordboxRunning: vi.fn(async () => true) }))
vi.mock('./rekordboxProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rekordboxProcess')>()),
  isRekordboxRunning: REKORDBOX_PROCESS.isRekordboxRunning,
}))

import { activity } from './activity'
import { writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { countKeptSamples, measureDuplicatePair, probeProperties } from './ffmpeg'
import {
  conversionPrograms,
  discardLeftBehind,
  duplicateLibraryDeps,
  engineFlushDeps,
  flushConversionBatch,
  type LibraryHost,
  librariesHolding,
  librariesKeepingOriginal,
  librariesStamp,
  libraryUntouched,
  musicLibraryStamp,
  queueLeftBehind,
  rekordboxFlushDeps,
  removalLibraryDeps,
  repointEngineQueued,
  repointRekordbox,
  SYNC_BLOCKED_KEY,
  SYNC_ISSUE_PROGRAMS,
  syncTagsInLibraries,
  tagSyncPrograms,
  traktorFlushDeps,
  traktorWrite,
} from './libraryFlushes'
import { beginNmlBatch, endNmlBatch, nmlBatchOpen, recordNmlPatch } from './nmlBatch'
import { concat, frame, track, utf16be } from './seratoDatabaseFixture'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { traktorPatchKey } from './verifyRegistry'
import type { VirtualdjRoot } from './virtualdjLibrary'

type Closers = {
  ensureTraktorClosed: () => Promise<boolean>
  ensureRekordboxClosed: () => Promise<boolean>
  ensureEngineDjClosed: () => Promise<boolean>
}

function host(overrides: Partial<Closers & LibraryHost> = {}) {
  const closers: Closers = {
    ensureTraktorClosed: vi.fn(async () => true),
    ensureRekordboxClosed: vi.fn(async () => false),
    ensureEngineDjClosed: vi.fn(async () => true),
  }
  const { ensureTraktorClosed, ensureRekordboxClosed, ensureEngineDjClosed, ...rest } = {
    ...closers,
    ...overrides,
  }
  const byProgram = {
    traktor: ensureTraktorClosed,
    rekordbox: ensureRekordboxClosed,
    engine: ensureEngineDjClosed,
    virtualdj: vi.fn(async () => true),
  }
  return {
    ensureClosed: (program) => byProgram[program](),
    showBlockedDialog: vi.fn(),
    reportIssue: vi.fn(),
    held: () => undefined,
    hold: async () => {},
    provisional: { add: vi.fn() },
    review: { add: vi.fn(), list: () => [] },
    rekordboxWitnessed: vi.fn(),
    ...rest,
    ensureTraktorClosed,
    ensureRekordboxClosed,
    ensureEngineDjClosed,
  } satisfies LibraryHost & Closers
}

const fakeSession = () => ({
  ensure: vi.fn(async () => {}),
  begin: vi.fn(),
  beginLoose: vi.fn(),
  inRunFlush: vi.fn(),
  ensureForRun: vi.fn(async () => {}),
  endRun: vi.fn(),
  hold: vi.fn(),
  failed: () => new Set<string>(),
})

const sessions = {
  traktor: fakeSession(),
  rekordbox: {
    ensure: vi.fn(async () => {}),
    begin: vi.fn(),
    beginLoose: vi.fn(),
    inRunFlush: vi.fn(),
    ensureForRun: vi.fn(async () => {}),
    endRun: vi.fn(),
    hold: vi.fn(),
    failed: () => new Set<string>(),
  },
  engine: {
    ensure: vi.fn(async () => {}),
    begin: vi.fn(),
    beginLoose: vi.fn(),
    inRunFlush: vi.fn(),
    ensureForRun: vi.fn(async () => {}),
    endRun: vi.fn(),
    hold: vi.fn(),
    failed: () => new Set<string>(),
  },
  serato: fakeSession(),
  virtualdj: fakeSession(),
}

describe('traktorWrite', () => {
  const patch = { volume: '', dir: '/:m/:', file: 'old.mp3', relocates: true as const }

  it('carries the new files the entry did not follow, so To review can leave Traktor out of them', () => {
    const write = traktorWrite([patch], {
      written: false,
      matched: 0,
      reason: 'no-matches',
      before: ['old.mp3'],
      stayed: ['/m/new.aiff'],
    })
    expect(write).toMatchObject({ stayed: ['/m/new.aiff'] })
  })

  it('carries none when every entry followed', () => {
    const write = traktorWrite([patch], { written: true, matched: 1, before: ['old.mp3'] })
    expect(write).not.toHaveProperty('stayed')
  })
})

describe('flushConversionBatch with rekordbox open', () => {
  it('queues the run instead of showing the blocked dialog, because the queue applies it later', async () => {
    const h = host()
    const queue = { enqueue: vi.fn(), applyQuietly: vi.fn() }
    await flushConversionBatch(h, sessions, { rekordbox: queue })
    expect(h.showBlockedDialog).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledWith([], REPOINTS)
    expect(queue.applyQuietly).toHaveBeenCalled()
  })
})

describe('flushConversionBatch with rekordbox open and its queue waiting', () => {
  it('queues the repoints without asking to close rekordbox, since the queue applies them once it closes', async () => {
    const h = host()
    const queue = { enqueue: vi.fn(), applyQuietly: vi.fn() }
    await flushConversionBatch(h, sessions, { rekordbox: queue })
    expect(h.ensureRekordboxClosed).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledWith([], REPOINTS)
  })

  it('treats an unanswered check for rekordbox as open and queues, because writing under a live rekordbox loses the library', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockRejectedValueOnce(new Error('pgrep missing'))
    WRITERS.repointTracks.mockClear()
    const h = host({ ensureRekordboxClosed: vi.fn(async () => true) })
    const queue = { enqueue: vi.fn(), applyQuietly: vi.fn() }
    await flushConversionBatch(h, sessions, { rekordbox: queue })
    expect(WRITERS.repointTracks).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledWith([], REPOINTS)
  })

  it('repoints right away when rekordbox is closed', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    WRITERS.repointTracks.mockClear()
    await flushConversionBatch(host(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
    })
    expect(WRITERS.repointTracks).toHaveBeenCalled()
  })
})

describe('flushConversionBatch with Traktor open', () => {
  const patch = { volume: 'HD', dir: '/:m/:', file: 'a.aiff', newFile: 'a.flac' }
  const traktorQueue = () => ({
    enqueue: vi.fn(),
    applyQuietly: vi.fn(),
    state: () => ({ tracks: 0, changes: 0, items: [] }),
  })
  async function withTraktorOpen(run: () => Promise<void>) {
    Object.assign(SETTINGS, { syncTraktor: true, traktorNmlPath: '/c/collection.nml' })
    STATUS.traktor = { enabled: true, found: true }
    TRAKTOR_PROCESS.isTraktorRunning.mockResolvedValue(true)
    beginNmlBatch()
    recordNmlPatch(patch)
    try {
      await run()
    } finally {
      if (nmlBatchOpen()) endNmlBatch()
      TRAKTOR_PROCESS.isTraktorRunning.mockResolvedValue(false)
      Object.assign(SETTINGS, { syncTraktor: false, traktorNmlPath: '' })
      STATUS.traktor = { enabled: false, found: false }
    }
  }

  it('holds the run in the Traktor queue without asking to close Traktor or showing the blocked dialog', async () => {
    await withTraktorOpen(async () => {
      const h = host()
      const traktor = traktorQueue()
      await flushConversionBatch(h, sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        traktor,
      })
      expect(h.ensureTraktorClosed).not.toHaveBeenCalled()
      expect(h.showBlockedDialog).not.toHaveBeenCalled()
      expect(traktor.enqueue).toHaveBeenCalledWith([], [expect.objectContaining({ patch })])
    })
  })

  it('treats an unanswered check for Traktor as open and holds the run, because Traktor rewrites collection.nml when it quits', async () => {
    await withTraktorOpen(async () => {
      TRAKTOR_PROCESS.isTraktorRunning.mockRejectedValue(new Error('pgrep missing'))
      EFFECTS.length = 0
      const h = host()
      const traktor = traktorQueue()
      await flushConversionBatch(h, sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        traktor,
      })
      expect(h.ensureTraktorClosed).not.toHaveBeenCalled()
      expect(EFFECTS).not.toContain('traktor sync')
      expect(traktor.enqueue).toHaveBeenCalledWith([], [expect.objectContaining({ patch })])
    })
  })

  it('still asks to close Traktor when there is no queue to hold the run', async () => {
    await withTraktorOpen(async () => {
      const h = host({ ensureTraktorClosed: vi.fn(async () => false) })
      await flushConversionBatch(h, sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      expect(h.ensureTraktorClosed).toHaveBeenCalled()
    })
  })

  it('keeps a review rename for Traktor in its queue when the DJ cancels closing it, instead of dropping it', async () => {
    await withTraktorOpen(async () => {
      const h = host({ ensureTraktorClosed: vi.fn(async () => false) })
      const traktor = traktorQueue()
      const update = [{ path: '/m/a.flac', fields: { title: { from: 'a', to: 'b' } } }]
      await syncTagsInLibraries(update, h, sessions, vi.fn(), undefined, undefined, traktor)
      expect(h.ensureTraktorClosed).toHaveBeenCalled()
      expect(traktor.enqueue).toHaveBeenCalledWith(
        [],
        [expect.objectContaining({ patch: expect.objectContaining({ tags: update[0]?.fields }) })],
      )
    })
  })
})

describe('flushConversionBatch with master.db on an unplugged drive', () => {
  it('queues the repoints for when the drive is back instead of letting them go', async () => {
    Object.assign(SETTINGS, { rekordboxDbPath: '/Volumes/Surco Desconectado/master.db' })
    STATUS.rekordbox = { enabled: true, found: false }
    try {
      const queue = { enqueue: vi.fn(), applyQuietly: vi.fn() }
      await flushConversionBatch(host(), sessions, { rekordbox: queue })
      expect(queue.enqueue).toHaveBeenCalledWith([], REPOINTS)
    } finally {
      Object.assign(SETTINGS, { rekordboxDbPath: '/c/master.db' })
      STATUS.rekordbox = { enabled: true, found: true }
    }
  })

  it('tells the DJ in Activity the changes land when the drive is connected', async () => {
    Object.assign(SETTINGS, { rekordboxDbPath: '/Volumes/Surco Desconectado/master.db' })
    STATUS.rekordbox = { enabled: true, found: false }
    const events: ActivityEvent[] = []
    const stop = activity.subscribe((event) => events.push(event))
    try {
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
    } finally {
      stop()
      Object.assign(SETTINGS, { rekordboxDbPath: '/c/master.db' })
      STATUS.rekordbox = { enabled: true, found: true }
    }
    expect(events).toContainEqual(
      expect.objectContaining({
        labelKey: 'activity.rekordboxSync',
        detailKey: 'activity.rekordboxCollectionUnplugged',
      }),
    )
  })
})

// Engine DJ abierto al acabar una conversión en su sitio: el aviso pedía volver a convertir,
// y el MP3 ya no existe. La biblioteca se queda en la cola y apunta al FLAC al cerrar Engine.
describe('flushConversionBatch with Engine DJ open', () => {
  async function withEngineOpen(running: () => Promise<boolean>, run: () => Promise<void>) {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    ENGINE_PROCESS.isEngineDjRunning.mockImplementation(running)
    try {
      await run()
    } finally {
      ENGINE_PROCESS.isEngineDjRunning.mockImplementation(async () => false)
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  }

  it('queues the repoints for when Engine DJ closes without asking to close it, since the queue applies them later', async () => {
    await withEngineOpen(
      async () => true,
      async () => {
        const h = host({ ensureEngineDjClosed: vi.fn(async () => false) })
        const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
        await flushConversionBatch(h, sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          engine: engine,
        })
        expect(h.ensureEngineDjClosed).not.toHaveBeenCalled()
        expect(h.showBlockedDialog).not.toHaveBeenCalledWith('engineSyncBlocked')
        expect(engine.enqueue).toHaveBeenCalledWith([], REPOINTS)
        expect(engine.applyQuietly).toHaveBeenCalled()
      },
    )
  })

  it('treats an unanswered check for Engine DJ as open and queues, because writing under a live Engine loses the library', async () => {
    await withEngineOpen(
      async () => {
        throw new Error('pgrep missing')
      },
      async () => {
        WRITERS.repointEngineTracks.mockClear()
        const h = host()
        const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
        await flushConversionBatch(h, sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          engine: engine,
        })
        expect(h.ensureEngineDjClosed).not.toHaveBeenCalled()
        expect(WRITERS.repointEngineTracks).not.toHaveBeenCalled()
        expect(engine.enqueue).toHaveBeenCalledWith([], REPOINTS)
      },
    )
  })

  it('writes the names a conversion changed into Engine DJ after moving the row, so Engine shows the new title', async () => {
    Object.assign(REPOINTS[0], { names: { title: { from: 'Old', to: 'New' } } })
    try {
      await withEngineOpen(
        async () => false,
        async () => {
          WRITERS.updateEngineTags.mockClear()
          await flushConversionBatch(host(), sessions, {
            rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
            engine: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          })
          expect(WRITERS.updateEngineTags).toHaveBeenCalledWith(
            '/e/Engine Library',
            [
              expect.objectContaining({
                path: '/m/a.flac',
                fields: { title: { from: 'Old', to: 'New' } },
              }),
            ],
            expect.anything(),
          )
        },
      )
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).names
    }
  })

  // A save in place of a track Engine holds moves no file: without the stars counting as
  // something to write, the run never opened Engine's library and the row kept the old ones.
  it('hands Engine DJ a save in place that only changed the stars, so its row takes them', async () => {
    const saved = { from: REPOINTS[0].from, to: REPOINTS[0].to }
    Object.assign(REPOINTS[0], { to: saved.from, engineRating: 100 })
    try {
      await withEngineOpen(
        async () => false,
        async () => {
          WRITERS.repointEngineTracks.mockClear()
          await flushConversionBatch(host(), sessions, {
            rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
            engine: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          })
          expect(WRITERS.repointEngineTracks).toHaveBeenCalledWith(
            '/e/Engine Library',
            [
              expect.objectContaining({
                from: '/m/a.mp3',
                to: '/m/a.mp3',
                engineRating: 100,
              }),
            ],
            expect.anything(),
          )
        },
      )
    } finally {
      Object.assign(REPOINTS[0], saved)
      delete (REPOINTS[0] as Record<string, unknown>).engineRating
    }
  })

  it('keeps the stars of a save in place waiting while Engine DJ is open', async () => {
    const saved = { from: REPOINTS[0].from, to: REPOINTS[0].to }
    Object.assign(REPOINTS[0], { to: saved.from, engineRating: 0 })
    try {
      await withEngineOpen(
        async () => true,
        async () => {
          const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
          await flushConversionBatch(host(), sessions, {
            rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
            engine,
          })
          expect(engine.enqueue).toHaveBeenCalledWith(
            [],
            [expect.objectContaining({ from: '/m/a.mp3', engineRating: 0 })],
          )
        },
      )
    } finally {
      Object.assign(REPOINTS[0], saved)
      delete (REPOINTS[0] as Record<string, unknown>).engineRating
    }
  })

  it('writes no names into Engine DJ while it waits for Engine to close', async () => {
    Object.assign(REPOINTS[0], { names: { title: { from: 'Old', to: 'New' } } })
    try {
      await withEngineOpen(
        async () => true,
        async () => {
          WRITERS.updateEngineTags.mockClear()
          await flushConversionBatch(host(), sessions, {
            rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
            engine: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          })
          expect(WRITERS.updateEngineTags).not.toHaveBeenCalled()
        },
      )
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).names
    }
  })

  it('still asks to close Engine DJ when there is no queue to leave the repoints in', async () => {
    await withEngineOpen(
      async () => true,
      async () => {
        const h = host({ ensureEngineDjClosed: vi.fn(async () => false) })
        await flushConversionBatch(h, sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        })
        expect(h.ensureEngineDjClosed).toHaveBeenCalled()
      },
    )
  })

  it('queues the repoints while the Engine library is on an unplugged drive', async () => {
    Object.assign(SETTINGS, {
      syncEngineDj: true,
      engineLibraryDir: '/Volumes/Surco Desconectado/Engine Library',
    })
    try {
      const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        engine: engine,
      })
      expect(engine.enqueue).toHaveBeenCalledWith([], REPOINTS)
    } finally {
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
    }
  })

  it('tells the DJ in Activity the Engine changes land when the drive is connected', async () => {
    Object.assign(SETTINGS, {
      syncEngineDj: true,
      engineLibraryDir: '/Volumes/Surco Desconectado/Engine Library',
    })
    const events: ActivityEvent[] = []
    const stop = activity.subscribe((event) => events.push(event))
    try {
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        engine: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
    } finally {
      stop()
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
    }
    expect(events).toContainEqual(
      expect.objectContaining({
        labelKey: 'activity.engineSync',
        detailKey: 'activity.engineCollectionUnplugged',
      }),
    )
  })

  // La cola solo guarda los cambios cuando la razón es la suya de "app abierta". Con la de
  // Engine tal cual, un Engine abierto justo antes de escribir tiraba la cola entera.
  it('writes the names a conversion changed once the queued move lands, so a run made while Engine was open still renames the track', async () => {
    WRITERS.updateEngineTags.mockClear()
    const named = [{ ...REPOINTS[0], names: { title: { from: 'Old', to: 'New' } } }]
    await repointEngineQueued('/e/Engine Library', named, sessions)
    expect(WRITERS.updateEngineTags).toHaveBeenCalledWith(
      '/e/Engine Library',
      [
        expect.objectContaining({
          path: '/m/a.flac',
          fields: { title: { from: 'Old', to: 'New' } },
        }),
      ],
      expect.anything(),
    )
  })

  it('writes the names of a retitle that leaves the row as it is, so a title inside the tag padding still reaches Engine', async () => {
    WRITERS.updateEngineTags.mockClear()
    WRITERS.repointEngineTracks.mockResolvedValueOnce([
      { written: false, reason: 'no-match' },
    ] as never)
    const named = [{ ...REPOINTS[0], names: { title: { from: 'Old', to: 'New' } } }]
    await repointEngineQueued('/e/Engine Library', named, sessions)
    expect(WRITERS.updateEngineTags).toHaveBeenCalledTimes(1)
  })

  it('writes no names for a move that is still waiting', async () => {
    WRITERS.updateEngineTags.mockClear()
    WRITERS.repointEngineTracks.mockResolvedValueOnce([
      { written: false, reason: 'engine-running' },
    ] as never)
    const named = [{ ...REPOINTS[0], names: { title: { from: 'Old', to: 'New' } } }]
    await repointEngineQueued('/e/Engine Library', named, sessions)
    expect(WRITERS.updateEngineTags).not.toHaveBeenCalled()
  })

  it('takes as written a move that went in while on hold and finds nothing left to do', async () => {
    WRITERS.repointEngineTracks.mockResolvedValueOnce([
      { written: false, reason: 'no-match' },
    ] as never)
    const again = [{ ...REPOINTS[0], wrote: 4000 }]
    expect(await repointEngineQueued('/e/Engine Library', again, sessions)).toEqual([
      { written: true },
    ])
  })

  it('names Engine DJ being open the way the queue keeps waiting on', async () => {
    WRITERS.repointEngineTracks.mockResolvedValueOnce([
      { written: false, reason: 'engine-running' },
    ] as never)
    const results = await repointEngineQueued('/e/Engine Library', REPOINTS, sessions)
    expect(results).toEqual([{ written: false, reason: 'rekordbox-running' }])
  })
})

describe('rekordbox writes while the queue is held after a write left the collection unknown', () => {
  const held = () =>
    host({
      ensureRekordboxClosed: vi.fn(async () => true),
      held: (program) => (program === 'rekordbox' ? ON_HOLD : undefined),
    })

  it('keeps the conversion run in the queue instead of repointing, so master.db.surco-backup stays the good copy', async () => {
    WRITERS.repointTracks.mockClear()
    const queue = { enqueue: vi.fn(), applyQuietly: vi.fn() }
    await flushConversionBatch(held(), sessions, { rekordbox: queue })
    expect(WRITERS.repointTracks).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledWith([], REPOINTS)
  })

  it('reads the run playlists by where each track came from, because its repoint waits in the queue', async () => {
    WRITERS.trackOpsFromRun.mockClear()
    await flushConversionBatch(held(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
    })
    expect(WRITERS.trackOpsFromRun).toHaveBeenCalledWith(
      '/c/master.db',
      REPOINTS,
      expect.objectContaining({ repointing: true }),
    )
  })

  it('does not write Update tags into the collection, so master.db.surco-backup stays the good copy', async () => {
    WRITERS.updateRekordboxTags.mockClear()
    await syncTagsInLibraries([{ path: '/m/a.flac', fields: {} }], held(), sessions, vi.fn())
    expect(WRITERS.updateRekordboxTags).not.toHaveBeenCalled()
  })

  it('hands Serato the review only when its sync is on, and reports nothing for it without a Serato queue', async () => {
    const update = [{ path: '/m/a.flac', fields: { title: { from: 'a', to: 'b' } } }]
    const serato = {
      roots: () => [],
      queue: { enqueue: vi.fn(), apply: vi.fn(), drop: vi.fn(), queuedOps: vi.fn(() => []) },
      isRunning: async () => false,
      onWaiting: vi.fn(),
      onApplied: vi.fn(),
    }
    expect((await syncTagsInLibraries(update, held(), sessions, vi.fn())).serato).toEqual({
      outcome: 'nothing',
    })
    expect((await syncTagsInLibraries(update, held(), sessions, vi.fn(), serato)).serato).toEqual({
      outcome: 'nothing',
    })
    Object.assign(SETTINGS, { syncSerato: true })
    try {
      expect((await syncTagsInLibraries(update, held(), sessions, vi.fn(), serato)).serato).toEqual(
        { outcome: 'missing' },
      )
    } finally {
      Object.assign(SETTINGS, { syncSerato: false })
    }
  })

  it('hands VirtualDJ the review only when its sync is on, and reports nothing for it without a VirtualDJ queue', async () => {
    const update = [{ path: '/m/a.flac', fields: { title: { from: 'a', to: 'b' } } }]
    const virtualdj = {
      roots: () => [],
      queue: { enqueue: vi.fn(), apply: vi.fn(), drop: vi.fn(), queuedOps: vi.fn(() => []) },
      isRunning: async () => false,
      onWaiting: vi.fn(),
      onApplied: vi.fn(),
    }
    const sync = (withQueue: boolean) =>
      syncTagsInLibraries(
        update,
        held(),
        sessions,
        vi.fn(),
        undefined,
        withQueue ? virtualdj : undefined,
      )
    expect((await sync(false)).virtualdj).toEqual({ outcome: 'nothing' })
    expect((await sync(true)).virtualdj).toEqual({ outcome: 'nothing' })
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      expect((await sync(true)).virtualdj).toEqual({ outcome: 'missing' })
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  })

  it('a review with nothing to sync begins no momento, so it cannot end the one in progress', async () => {
    const begin = vi.fn()
    await syncTagsInLibraries(
      [],
      host({ ensureRekordboxClosed: vi.fn(async () => true) }),
      sessions,
      begin,
    )
    expect(begin).not.toHaveBeenCalled()
    await syncTagsInLibraries(
      [{ path: '/m/a.flac', fields: {} }],
      host({ ensureRekordboxClosed: vi.fn(async () => true) }),
      sessions,
      begin,
    )
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it('still writes Update tags when the queue is not held', async () => {
    WRITERS.updateRekordboxTags.mockClear()
    await syncTagsInLibraries(
      [{ path: '/m/a.flac', fields: {} }],
      host({ ensureRekordboxClosed: vi.fn(async () => true) }),
      sessions,
      vi.fn(),
    )
    expect(WRITERS.updateRekordboxTags).toHaveBeenCalled()
  })

  it('keeps rekordbox in the step of a duplicate without writing it, so the removed copy is not trashed', async () => {
    WRITERS.replaceRekordboxDuplicates.mockClear()
    const deps = duplicateLibraryDeps(held(), sessions, () => ({ serato: [], virtualdj: [] }))
    expect(await deps.libraries.rekordbox?.([{ from: '/m/a.mp3', to: '/m/b.mp3' }])).toEqual([
      'failed',
    ])
    expect(WRITERS.replaceRekordboxDuplicates).not.toHaveBeenCalled()
  })
})

describe('duplicateLibraryDeps', () => {
  // A removed copy's row moves to the kept file the way a Replace moves it: the conversions'
  // own repoint reads the kept file's length, and another master's cues wait in the
  // provisional list for the grid rekordbox draws.
  it("moves the rekordbox row through the conversions' repoint, provisional list included", async () => {
    WRITERS.replaceRekordboxDuplicates.mockClear()
    WRITERS.repointTracks.mockClear()
    WRITERS.repointTracks.mockResolvedValueOnce([
      { written: true, id: '1', settleOnGrid: { '1': { wanted: [] } } },
    ] as never)
    const h = host({ ensureRekordboxClosed: vi.fn(async () => true) })
    const deps = duplicateLibraryDeps(h, sessions, () => ({ serato: [], virtualdj: [] }))
    await deps.libraries.rekordbox?.([{ from: '/m/a.mp3', to: '/m/b.flac' }])
    const [, , options] = WRITERS.replaceRekordboxDuplicates.mock.calls[0] as unknown as [
      string,
      unknown,
      { repoint: (path: string, list: { from: string; to: string }[]) => Promise<unknown> },
    ]
    await options.repoint('/c/master.db', [{ from: '/m/a.mp3', to: '/m/b.flac' }])
    expect(WRITERS.repointTracks).toHaveBeenCalledWith(
      '/c/master.db',
      [expect.objectContaining({ from: '/m/a.mp3', to: '/m/b.flac' })],
      expect.objectContaining({ probe: expect.anything() }),
    )
    expect(h.provisional.add).toHaveBeenCalledWith(expect.objectContaining({ contentId: '1' }))
  })

  // The write judges its own cues and playlists inside its transaction; the verdict goes where
  // a Replace's goes, as cues moved by a shift can now land wrong.
  it("hands the self-check rekordbox's verdict on the duplicate's move", async () => {
    WRITERS.replaceRekordboxDuplicates.mockClear()
    const results = [{ written: true, id: '1', witnessed: { '1': 'ok' } }]
    WRITERS.repointTracks.mockResolvedValueOnce(results as never)
    const rekordboxWitnessed = vi.fn()
    const deps = duplicateLibraryDeps(
      host({ ensureRekordboxClosed: vi.fn(async () => true), rekordboxWitnessed }),
      sessions,
      () => ({ serato: [], virtualdj: [] }),
    )
    await deps.libraries.rekordbox?.([{ from: '/m/a.mp3', to: '/m/b.flac' }])
    const [, , options] = WRITERS.replaceRekordboxDuplicates.mock.calls[0] as unknown as [
      string,
      unknown,
      { repoint: (path: string, list: { from: string; to: string }[]) => Promise<unknown> },
    ]
    const list = [{ from: '/m/a.mp3', to: '/m/b.flac' }]
    await options.repoint('/c/master.db', list)
    expect(rekordboxWitnessed).toHaveBeenCalledWith(list, results)
  })

  // A step that rebuilt the pairs from their paths would move every row blindly again.
  it("hands rekordbox's writer each pair's measure through the flush", async () => {
    WRITERS.replaceRekordboxDuplicates.mockClear()
    const measure = vi.fn()
    const deps = duplicateLibraryDeps(
      host({ ensureRekordboxClosed: vi.fn(async () => true) }),
      sessions,
      () => ({ serato: [], virtualdj: [] }),
    )
    await deps.libraries.rekordbox?.([{ from: '/m/a.mp3', to: '/m/b.flac', measure }])
    const [, items] = WRITERS.replaceRekordboxDuplicates.mock.calls[0] as unknown as [
      string,
      { measure?: unknown }[],
    ]
    expect(items[0].measure).toBe(measure)
  })

  it("measures each pair with a Replace's measure and leaves the track in the host's To review", () => {
    const review = { add: vi.fn(), list: () => [] }
    const deps = duplicateLibraryDeps(host({ review }), sessions, () => ({
      serato: [],
      virtualdj: [],
    }))
    expect(deps.measure).toBe(measureDuplicatePair)
    expect(deps.countSamples).toBe(countKeptSamples)
    expect(deps.review).toBe(review)
  })

  // The check runs once per removed copy; opening the libraries afresh for each one
  // re-read Engine's database and the whole collection.nml every time.
  it('checks every removed copy against the libraries loaded once for the run', async () => {
    FILE_USE.open.mockClear()
    const deps = duplicateLibraryDeps(host(), sessions, () => ({ serato: [], virtualdj: [] }))
    await deps.usedByLibrary('/m/a.mp3')
    await deps.usedByLibrary('/m/b.mp3')
    expect(FILE_USE.open).toHaveBeenCalledTimes(1)
    expect(FILE_USE.check.mock.calls).toEqual([['/m/a.mp3'], ['/m/b.mp3']])
  })

  it('gives a step to every library whose sync is on, found or missing, so none keeps naming the removed copy', () => {
    const settings = { ...SETTINGS }
    const status = structuredClone(STATUS)
    const steps = () =>
      Object.keys(
        duplicateLibraryDeps(host(), sessions, () => ({ serato: [], virtualdj: [] })).libraries,
      ).sort()
    try {
      Object.assign(SETTINGS, {
        syncRekordbox: true,
        syncEngineDj: true,
        engineLibraryDir: '/e',
        syncTraktor: true,
        traktorNmlPath: '/c/collection.nml',
      })
      Object.assign(STATUS, {
        rekordbox: { enabled: true, found: true },
        engine: { enabled: true, found: true },
        traktor: { enabled: true, found: true },
      })
      expect(steps()).toEqual(['engine', 'rekordbox', 'traktor'])
      Object.assign(STATUS, {
        rekordbox: { enabled: true, found: false },
        engine: { enabled: true, found: false },
        traktor: { enabled: true, found: false },
      })
      expect(steps()).toEqual(['engine', 'rekordbox', 'traktor'])
      Object.assign(SETTINGS, { syncRekordbox: false, syncEngineDj: false, syncTraktor: false })
      expect(steps()).toEqual([])
    } finally {
      Object.assign(SETTINGS, settings)
      Object.assign(STATUS, status)
    }
  })

  it('moves VirtualDJ to the kept copy when its sync is on, with its own copies folder', async () => {
    const roots = [{ dir: '/Users/v/Library/Application Support/VirtualDJ', root: '/' }]
    const ask = host()
    const settings = { ...SETTINGS }
    try {
      expect(
        duplicateLibraryDeps(ask, sessions, () => ({ serato: [], virtualdj: roots })).libraries
          .virtualdj,
      ).toBeUndefined()
      Object.assign(SETTINGS, { syncVirtualdj: true })
      expect(
        duplicateLibraryDeps(ask, sessions, () => ({ serato: [], virtualdj: [] })).libraries
          .virtualdj,
      ).toBeUndefined()
      const closing = vi.spyOn(ask, 'ensureClosed')
      const step = duplicateLibraryDeps(ask, sessions, () => ({ serato: [], virtualdj: roots }))
        .libraries.virtualdj
      expect(await step?.([{ from: '/m/a.mp3', to: '/m/b.mp3' }])).toEqual(['repointed'])
      expect(closing).toHaveBeenCalledWith('virtualdj', 'duplicates')
      const [pairs, deps] = VIRTUALDJ_DUPLICATES.replaceVirtualdjDuplicates.mock
        .lastCall as unknown as [unknown, { backupDir: string; roots: () => unknown }]
      expect(pairs).toEqual([{ from: '/m/a.mp3', to: '/m/b.mp3' }])
      expect(deps.backupDir).toBe(join('/tmp', 'virtualdj-backups'))
      expect(deps.roots()).toBe(roots)
      await (deps as unknown as { sessionBackup: () => Promise<void> }).sessionBackup()
      expect(sessions.virtualdj.ensure).toHaveBeenCalledWith(
        join('/Users/v/Library/Application Support/VirtualDJ', 'database.xml'),
      )
    } finally {
      Object.assign(SETTINGS, settings)
    }
  })

  // A song moved by a measure drops the cues past the kept file's end, as a Replace does, so the
  // writer needs the measure the pair carries and a way to read that length.
  it("hands VirtualDJ's writer each pair's measure and the kept file's length", async () => {
    const roots = [{ dir: '/Users/v/Library/Application Support/VirtualDJ', root: '/' }]
    const settings = { ...SETTINGS }
    try {
      Object.assign(SETTINGS, { syncVirtualdj: true })
      const measure = vi.fn()
      await duplicateLibraryDeps(host(), sessions, () => ({
        serato: [],
        virtualdj: roots,
      })).libraries.virtualdj?.([{ from: '/m/a.mp3', to: '/m/b.flac', measure }])
      const [pairs, deps] = VIRTUALDJ_DUPLICATES.replaceVirtualdjDuplicates.mock
        .lastCall as unknown as [
        { measure?: unknown }[],
        { lengthOf?: (path: string) => Promise<number | undefined> },
      ]
      expect(pairs[0].measure).toBe(measure)
      expect(await deps.lengthOf?.('/nowhere/missing.flac')).toBeUndefined()
      expect(deps.lengthOf).toBeTypeOf('function')
    } finally {
      Object.assign(SETTINGS, settings)
    }
  })

  // Serato has no prompt to quit it; its commit refuses while it is open, so the step never
  // asks to close it.
  it('moves Serato to the kept copy when its sync is on, with its own copies folder', async () => {
    const roots = [{ dir: '/Users/v/Music/_Serato_', root: '/' }]
    const ask = host()
    const settings = { ...SETTINGS }
    try {
      expect(
        duplicateLibraryDeps(ask, sessions, () => ({ serato: roots, virtualdj: [] })).libraries
          .serato,
      ).toBeUndefined()
      Object.assign(SETTINGS, { syncSerato: true })
      expect(
        duplicateLibraryDeps(ask, sessions, () => ({ serato: [], virtualdj: [] })).libraries.serato,
      ).toBeUndefined()
      const closing = vi.spyOn(ask, 'ensureClosed')
      const step = duplicateLibraryDeps(ask, sessions, () => ({ serato: roots, virtualdj: [] }))
        .libraries.serato
      expect(await step?.([{ from: '/m/a.mp3', to: '/m/b.mp3' }])).toEqual(['replaced'])
      expect(closing).not.toHaveBeenCalled()
      const [pairs, deps] = SERATO_DUPLICATES.replaceSeratoDuplicates.mock.lastCall as unknown as [
        unknown,
        {
          backupDir: string
          roots: () => unknown
          seratoOpen: () => Promise<boolean>
          sessionBackup: () => Promise<void>
        },
      ]
      expect(pairs).toEqual([{ from: '/m/a.mp3', to: '/m/b.mp3' }])
      expect(deps.backupDir).toBe(join('/tmp', 'serato-backups'))
      expect(deps.roots()).toBe(roots)
      SERATO_PROCESS.isSeratoRunning.mockResolvedValueOnce(true)
      expect(await deps.seratoOpen()).toBe(true)
      await deps.sessionBackup()
      expect(sessions.serato.ensure).toHaveBeenCalledWith(
        join('/Users/v/Music/_Serato_', 'database V2'),
      )
    } finally {
      Object.assign(SETTINGS, settings)
    }
  })

  it('asks Serato too, so a removed copy a crate still plays is not trashed', () => {
    FILE_USE.open.mockClear()
    const roots = [{ dir: '/Users/v/Music/_Serato_', root: '/' }]
    duplicateLibraryDeps(host(), sessions, () => ({ serato: roots, virtualdj: [] }))
    expect(FILE_USE.open).toHaveBeenCalledWith(
      expect.objectContaining({ serato: roots }),
      expect.anything(),
    )
  })
})

describe('removalLibraryDeps', () => {
  const roots = [{ dir: '/Users/v/Library/Application Support/VirtualDJ', root: '/' }]
  const everything = {
    syncRekordbox: true,
    syncEngineDj: true,
    engineLibraryDir: '/e',
    syncTraktor: true,
    traktorNmlPath: '/c/collection.nml',
    syncVirtualdj: true,
  }
  const found = {
    rekordbox: { enabled: true, found: true },
    engine: { enabled: true, found: true },
    traktor: { enabled: true, found: true },
  }

  async function withLibraries<T>(
    settings: object,
    status: object,
    run: () => Promise<T>,
  ): Promise<T> {
    const before = { ...SETTINGS }
    const statusBefore = structuredClone(STATUS)
    Object.assign(SETTINGS, settings)
    Object.assign(STATUS, status)
    try {
      return await run()
    } finally {
      Object.assign(SETTINGS, before)
      Object.assign(STATUS, statusBefore)
    }
  }

  const stepsOf = (h = host(), virtualdj: unknown[] = roots) =>
    removalLibraryDeps(h, sessions, () => ({ serato: [], virtualdj }) as never)

  it('gives a step only to the libraries whose sync is on and that were found, so the others are never asked', async () => {
    await withLibraries(everything, found, async () => {
      expect(Object.keys(stepsOf()).sort()).toEqual(['engine', 'rekordbox', 'traktor', 'virtualdj'])
    })
    await withLibraries(
      { ...everything, syncRekordbox: false, syncEngineDj: false, syncTraktor: false },
      { rekordbox: { enabled: false, found: true }, engine: { enabled: false, found: true } },
      async () => expect(Object.keys(stepsOf())).toEqual(['virtualdj']),
    )
  })

  // A collection that is not there cannot say whether it lists the file, so the trash notice
  // must say Surco couldn't check, not that a DJ program uses it.
  it('is not ready and says why in Activity when the Traktor collection is missing', async () => {
    REMOVALS.removeFromCollection.mockClear()
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    await withLibraries(
      everything,
      { ...found, traktor: { enabled: true, found: false } },
      async () => {
        expect(await stepsOf().traktor?.ready(['/m/a.mp3', '/m/b.mp3'])).toBe(false)
      },
    )
    off()
    expect(events.map((e) => e.detailKey)).toContain('activity.traktorSyncCollectionMissing')
    expect(REMOVALS.removeFromCollection).not.toHaveBeenCalled()
  })

  // With its sync on and no database found, VirtualDJ cannot say whether it lists the file, so
  // the trash notice must say Surco couldn't check rather than let the file go.
  it('is not ready when VirtualDJ sync is on and no VirtualDJ database is found, and never runs the writer', async () => {
    REMOVALS.removeVirtualdjSongs.mockClear()
    const ask = host()
    const closing = vi.spyOn(ask, 'ensureClosed')
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(ask, []).virtualdj?.ready(['/m/a.mp3'])).toBe(false)
    })
    expect(closing).not.toHaveBeenCalled()
    expect(REMOVALS.removeVirtualdjSongs).not.toHaveBeenCalled()
  })

  // Unlike VirtualDJ's one database, a Serato library only lists files on its own volume, so
  // with no _Serato_ folder found Serato lists none of them. Blocking there refused every
  // removal with no word in Activity.
  it('lets the removal go with nothing for Serato when Sync Serato is on and no Serato library is found', async () => {
    await withLibraries({ ...everything, syncSerato: true }, found, async () => {
      const step = stepsOf().serato
      expect(await step?.ready(['/m/a.mp3', '/Volumes/Gig/b.mp3'])).toBe(true)
      expect(await step?.run(['/m/a.mp3', '/Volumes/Gig/b.mp3'])).toEqual(['none', 'none'])
    })
  })

  it('gives VirtualDJ no step when its sync is off, found or not', async () => {
    await withLibraries({ ...everything, syncVirtualdj: false }, found, async () => {
      expect(stepsOf(host(), []).virtualdj).toBeUndefined()
      expect(stepsOf().virtualdj).toBeUndefined()
    })
  })

  it.each(['rekordbox', 'engine'] as const)(
    'is not ready when the %s collection is missing',
    async (program) => {
      await withLibraries(
        everything,
        { ...found, [program]: { enabled: true, found: false } },
        async () => {
          expect(await stepsOf()[program]?.ready(['/m/a.mp3'])).toBe(false)
        },
      )
    },
  )

  it('is not ready when Traktor is open and the user does not close it, with the dialog and the Activity row', async () => {
    const closed = host({ ensureTraktorClosed: vi.fn(async () => false) })
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(closed).traktor?.ready(['/m/a.mp3'])).toBe(false)
    })
    off()
    expect(closed.showBlockedDialog).toHaveBeenCalledWith('traktor')
    expect(events.map((e) => e.detailKey)).toContain('activity.traktorSyncTraktorRunning')
  })

  it('asks to close Traktor when ready, then removes the entries with the Traktor session without asking again', async () => {
    REMOVALS.removeFromCollection.mockClear()
    const ask = host()
    await withLibraries(everything, found, async () => {
      const step = stepsOf(ask).traktor
      expect(await step?.ready(['/m/a.mp3'])).toBe(true)
      expect(REMOVALS.removeFromCollection).not.toHaveBeenCalled()
      expect(await step?.run(['/m/a.mp3'])).toEqual(['removed'])
    })
    const [nml, locs, session] = REMOVALS.removeFromCollection.mock.calls[0]
    expect(nml).toBe('/c/collection.nml')
    expect(locs).toHaveLength(1)
    expect(session).toBe(sessions.traktor)
    expect(ask.ensureTraktorClosed).toHaveBeenCalledTimes(1)
  })

  // Between the prompt and the write the DJ can open Traktor again; the writer still checks.
  it('keeps the writer from writing a Traktor opened again after the prompt', async () => {
    const ask = host()
    await withLibraries(everything, found, async () => {
      const step = stepsOf(ask).traktor
      await step?.ready(['/m/a.mp3'])
      TRAKTOR_PROCESS.isTraktorRunning.mockResolvedValue(true)
      try {
        expect(await step?.run(['/m/a.mp3'])).toEqual(['skipped'])
      } finally {
        TRAKTOR_PROCESS.isTraktorRunning.mockResolvedValue(false)
      }
    })
    expect(ask.ensureTraktorClosed).toHaveBeenCalledTimes(1)
  })

  it('does not ask to close rekordbox by itself, leaving that to the writer once a file needs writing', async () => {
    REMOVALS.unlistRekordboxReports.mockClear()
    REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([{ outcome: 'none' }])
    const ask = host({ ensureRekordboxClosed: vi.fn(async () => false) })
    await withLibraries(everything, found, async () => {
      const step = stepsOf(ask).rekordbox
      expect(await step?.ready(['/m/a.mp3'])).toBe(true)
      expect(await step?.run(['/m/a.mp3'])).toEqual(['none'])
    })
    expect(ask.ensureRekordboxClosed).not.toHaveBeenCalled()
    expect(ask.showBlockedDialog).not.toHaveBeenCalled()
  })

  it('keeps the files and shows the blocked dialog when the user declines closing rekordbox at the writer', async () => {
    const declined = host({ ensureRekordboxClosed: vi.fn(async () => false) })
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(declined).rekordbox?.run(['/m/a.mp3', '/m/b.mp3'])).toEqual([
        'skipped',
        'skipped',
      ])
    })
    expect(declined.ensureRekordboxClosed).toHaveBeenCalledTimes(1)
    expect(declined.showBlockedDialog).toHaveBeenCalledWith('rekordbox')
  })

  it('hands rekordbox the paths and the session backup, and answers what the writer said per file', async () => {
    REMOVALS.unlistRekordboxReports.mockClear()
    REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([
      { outcome: 'unlisted', wrote: true },
      { outcome: 'none' },
    ])
    const open = host({ ensureRekordboxClosed: vi.fn(async () => true) })
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(open).rekordbox?.run(['/m/a.mp3', '/m/b.mp3'])).toEqual([
        'unlisted',
        'none',
      ])
    })
    const [db, paths, options] = REMOVALS.unlistRekordboxReports.mock.calls[0] as unknown as [
      string,
      string[],
      { sessionBackup: (p: string) => Promise<void>; held: () => boolean },
    ]
    expect(db).toBe('/c/master.db')
    expect(paths).toEqual(['/m/a.mp3', '/m/b.mp3'])
    await options.sessionBackup(db)
    expect(sessions.rekordbox.ensure).toHaveBeenCalledWith('/c/master.db')
    expect(options.held()).toBe(false)
  })

  it('words the rekordbox row as taken out of the playlists, counting only the files written', async () => {
    REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([
      { outcome: 'unlisted', wrote: true },
      { outcome: 'unlisted' },
    ])
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    await withLibraries(everything, found, async () => {
      await stepsOf(host({ ensureRekordboxClosed: vi.fn(async () => true) })).rekordbox?.run([
        '/m/a.mp3',
        '/m/b.mp3',
      ])
    })
    off()
    expect(
      events.find((e) => e.detailKey === 'activity.musicRemovalUnlisted')?.detailParams,
    ).toEqual({ count: 1 })
  })

  // The repoint notice says rekordbox still points at the old file, which a removal never
  // asked about: the file stays and the trash already says a DJ program uses it.
  it('names a failed backup with its own wording instead of "rekordbox is open", and raises no repoint notice for an ambiguous match', async () => {
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    const ask = host({ ensureRekordboxClosed: vi.fn(async () => true) })
    await withLibraries(everything, found, async () => {
      REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([
        { outcome: 'skipped', reason: 'backup-failed' },
      ])
      expect(await stepsOf(ask).rekordbox?.run(['/m/a.mp3'])).toEqual(['skipped'])
      REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([
        { outcome: 'failed', reason: 'ambiguous' },
        { outcome: 'unlisted', wrote: true },
      ])
      expect(await stepsOf(ask).rekordbox?.run(['/m/a.mp3', '/m/b.mp3'])).toEqual([
        'failed',
        'unlisted',
      ])
    })
    off()
    expect(ask.showBlockedDialog).not.toHaveBeenCalled()
    expect(events.map((e) => e.detailKey)).toContain('activity.rekordboxSyncBackupFailed')
    expect(ask.reportIssue).not.toHaveBeenCalled()
  })

  it('raises no repoint notice when an Engine DJ removal meets an ambiguous match', async () => {
    const ask = host({ ensureEngineDjClosed: vi.fn(async () => true) })
    await withLibraries(everything, found, async () => {
      REMOVALS.unlistEngineReports.mockResolvedValueOnce([
        { outcome: 'failed', reason: 'ambiguous' },
      ])
      expect(await stepsOf(ask).engine?.run(['/m/a.mp3'])).toEqual(['failed'])
    })
    expect(ask.reportIssue).not.toHaveBeenCalled()
  })

  it('writes no Activity row for a program that never had the deleted track, and keeps the row for a write', async () => {
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    const ask = host({
      ensureRekordboxClosed: vi.fn(async () => true),
      ensureEngineDjClosed: vi.fn(async () => true),
    })
    await withLibraries(everything, found, async () => {
      REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([{ outcome: 'none' }])
      REMOVALS.unlistEngineReports.mockResolvedValueOnce([{ outcome: 'none' }])
      REMOVALS.removeFromCollection.mockResolvedValueOnce({
        written: false,
        outcomes: ['none'],
      } as never)
      REMOVALS.removeVirtualdjSongs.mockResolvedValueOnce([{ outcome: 'none' }])
      const steps = stepsOf(ask)
      for (const program of ['rekordbox', 'engine', 'traktor', 'virtualdj'] as const)
        expect(await steps[program]?.run(['/m/a.mp3'])).toEqual(['none'])
    })
    expect(events).toEqual([])
    await withLibraries(everything, found, async () => {
      const steps = stepsOf(ask)
      for (const program of ['rekordbox', 'engine', 'traktor', 'virtualdj'] as const)
        await steps[program]?.run(['/m/a.mp3'])
    })
    off()
    const rows = new Set(events.map((e) => e.labelKey))
    expect(rows).toEqual(
      new Set([
        'activity.rekordboxSync',
        'activity.engineSync',
        'activity.traktorSync',
        'activity.virtualdjSync',
      ]),
    )
  })

  it('keeps a file when the writer fails on it, so it is not trashed with a live entry', async () => {
    REMOVALS.unlistEngineReports.mockResolvedValueOnce([
      { outcome: 'failed', reason: 'write-failed' },
    ])
    await withLibraries(everything, found, async () => {
      expect(await stepsOf().engine?.run(['/m/a.mp3'])).toEqual(['failed'])
    })
  })

  it('asks to close Engine DJ when ready, then hands the writer its session backup and a check that asks nothing', async () => {
    REMOVALS.unlistEngineReports.mockClear()
    const ask = host()
    await withLibraries(everything, found, async () => {
      const step = stepsOf(ask).engine
      expect(await step?.ready(['/m/a.mp3'])).toBe(true)
      expect(REMOVALS.unlistEngineReports).not.toHaveBeenCalled()
      expect(await step?.run(['/m/a.mp3'])).toEqual(['unlisted'])
    })
    const [dir, , options] = REMOVALS.unlistEngineReports.mock.calls[0] as unknown as [
      string,
      string[],
      { sessionBackup: (p: string) => Promise<void> },
    ]
    expect(dir).toBe('/e')
    await options.sessionBackup('/e/Database2/m.db')
    expect(sessions.engine.ensure).toHaveBeenCalledWith('/e/Database2/m.db')
    expect(ask.ensureEngineDjClosed).toHaveBeenCalledTimes(1)
  })

  it('is not ready and shows the Engine DJ blocked dialog when the user declines closing it', async () => {
    const declined = host({ ensureEngineDjClosed: vi.fn(async () => false) })
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(declined).engine?.ready(['/m/a.mp3'])).toBe(false)
    })
    expect(declined.showBlockedDialog).toHaveBeenCalledWith('engine')
  })

  it('asks to close VirtualDJ with no duplicates text when ready, then removes with its own copies folder and session backup', async () => {
    REMOVALS.removeVirtualdjSongs.mockClear()
    const ask = host()
    const closing = vi.spyOn(ask, 'ensureClosed')
    await withLibraries(everything, found, async () => {
      const step = stepsOf(ask).virtualdj
      expect(await step?.ready(['/m/a.mp3'])).toBe(true)
      expect(REMOVALS.removeVirtualdjSongs).not.toHaveBeenCalled()
      expect(await step?.run(['/m/a.mp3'])).toEqual(['removed'])
    })
    expect(closing).toHaveBeenCalledTimes(1)
    expect(closing).toHaveBeenCalledWith('virtualdj', 'removal')
    const [paths, deps] = REMOVALS.removeVirtualdjSongs.mock.lastCall as unknown as [
      string[],
      { backupDir: string; roots: () => unknown; sessionBackup: () => Promise<void> },
    ]
    expect(paths).toEqual(['/m/a.mp3'])
    expect(deps.backupDir).toBe(join('/tmp', 'virtualdj-backups'))
    expect(deps.roots()).toBe(roots)
    await deps.sessionBackup()
    expect(sessions.virtualdj.ensure).toHaveBeenCalledWith(
      join('/Users/v/Library/Application Support/VirtualDJ', 'database.xml'),
    )
  })

  it('is not ready and says why in Activity when the user does not close VirtualDJ', async () => {
    const ask = host()
    vi.spyOn(ask, 'ensureClosed').mockResolvedValue(false)
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    await withLibraries(everything, found, async () => {
      expect(await stepsOf(ask).virtualdj?.ready(['/m/a.mp3'])).toBe(false)
    })
    off()
    expect(events.map((e) => e.detailKey)).toContain('activity.virtualdjSyncRunning')
  })

  it('asks Traktor, Engine DJ and VirtualDJ to close when ready even for an absent track, then leaves no row, while rekordbox is not asked', async () => {
    const events: ActivityEvent[] = []
    const off = activity.subscribe((e) => events.push(e))
    const ask = host({
      ensureRekordboxClosed: vi.fn(async () => true),
      ensureTraktorClosed: vi.fn(async () => true),
      ensureEngineDjClosed: vi.fn(async () => true),
    })
    const closing = vi.spyOn(ask, 'ensureClosed')
    await withLibraries(everything, found, async () => {
      REMOVALS.unlistRekordboxReports.mockResolvedValueOnce([{ outcome: 'none' }])
      REMOVALS.unlistEngineReports.mockResolvedValueOnce([{ outcome: 'none' }])
      REMOVALS.removeFromCollection.mockResolvedValueOnce({
        written: false,
        outcomes: ['none'],
      } as never)
      REMOVALS.removeVirtualdjSongs.mockResolvedValueOnce([{ outcome: 'none' }])
      const steps = stepsOf(ask)
      for (const program of ['rekordbox', 'engine', 'traktor', 'virtualdj'] as const)
        expect(await steps[program]?.ready(['/m/a.mp3'])).toBe(true)
      for (const program of ['rekordbox', 'engine', 'traktor', 'virtualdj'] as const)
        expect(await steps[program]?.run(['/m/a.mp3'])).toEqual(['none'])
    })
    off()
    expect(ask.ensureRekordboxClosed).not.toHaveBeenCalled()
    expect(ask.ensureTraktorClosed).toHaveBeenCalledTimes(1)
    expect(ask.ensureEngineDjClosed).toHaveBeenCalledTimes(1)
    expect(closing).toHaveBeenCalledWith('virtualdj', 'removal')
    expect(closing).toHaveBeenCalledWith('engine', 'removal')
    expect(events).toEqual([])
  })
})

// Los campos de playlists de Traktor y Engine DJ escriben por la cola de cada programa, que
// espera a que esté cerrado, tenga o no activado el reapuntado de esa biblioteca.
describe('flushConversionBatch with playlists chosen for Traktor and Engine DJ', () => {
  it('queues each library its own track ops and applies them quietly', async () => {
    Object.assign(REPOINTS[0], {
      traktorPlaylists: { wanted: [{ id: 'fri', name: 'Friday' }], base: [] },
      enginePlaylists: { wanted: [], base: ['7'] },
    })
    try {
      const traktor = {
        enqueue: vi.fn(),
        applyQuietly: vi.fn(),
        state: () => ({ tracks: 0, changes: 0, items: [] }),
      }
      const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        traktor: traktor,
        engine: engine,
      })
      expect(traktor.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({
          kind: 'track',
          path: '/m/a.flac',
          from: '/m/a.mp3',
          wanted: [{ id: 'fri', name: 'Friday' }],
        }),
      ])
      expect(traktor.applyQuietly).toHaveBeenCalled()
      expect(engine.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'track', path: '/m/a.flac', known: ['7'] }),
      ])
      expect(engine.applyQuietly).toHaveBeenCalled()
    } finally {
      const first = REPOINTS[0] as Record<string, unknown>
      delete first.traktorPlaylists
      delete first.enginePlaylists
    }
  })
})

describe('flushConversionBatch with a converted track Traktor does not have', () => {
  const traktorQueue = () => ({
    enqueue: vi.fn(),
    applyQuietly: vi.fn(),
    state: () => ({ tracks: 0, changes: 0, items: [] }),
  })
  const flush = (traktor: ReturnType<typeof traktorQueue>) =>
    flushConversionBatch(host(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      traktor: traktor,
    })

  it('asks Traktor to register it when the DJ chose to add new tracks there', async () => {
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    Object.assign(SETTINGS, { addToTraktor: true })
    try {
      const traktor = traktorQueue()
      await flush(traktor)
      expect(traktor.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'track', path: '/m/a.flac', add: true, wanted: [] }),
      ])
      expect(traktor.applyQuietly).toHaveBeenCalled()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToTraktor: false })
    }
  })

  it('asks the Traktor collection which converted tracks it already has, so the queue does not promise adding one it holds', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-flush-nml-'))
    const nmlPath = join(dir, 'collection.nml')
    await writeFile(
      nmlPath,
      `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Plastic Dreams" ARTIST="Jaydee"><LOCATION DIR="/:m/:" FILE="a.flac" VOLUME="" VOLUMEID=""></LOCATION>
</ENTRY>
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES>
</NODE>
</PLAYLISTS>
</NML>
`,
    )
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    Object.assign(SETTINGS, { addToTraktor: true, traktorNmlPath: nmlPath })
    try {
      const traktor = traktorQueue()
      await flush(traktor)
      expect(traktor.enqueue).not.toHaveBeenCalled()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToTraktor: false, traktorNmlPath: '' })
    }
  })

  it('counts a track Traktor has under the file it was converted from only while Traktor follows moves, since only then a repoint brings that entry over', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-flush-nml-'))
    const nmlPath = join(dir, 'collection.nml')
    await writeFile(
      nmlPath,
      `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="20"><COLLECTION ENTRIES="1">
<ENTRY TITLE="Plastic Dreams" ARTIST="Jaydee"><LOCATION DIR="/:m/:" FILE="a.mp3" VOLUME="" VOLUMEID=""></LOCATION>
</ENTRY>
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="0"></SUBNODES>
</NODE>
</PLAYLISTS>
</NML>
`,
    )
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    Object.assign(SETTINGS, { addToTraktor: true, traktorNmlPath: nmlPath })
    try {
      const unsynced = traktorQueue()
      await flush(unsynced)
      expect(unsynced.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({ path: '/m/a.flac', add: true }),
      ])
      Object.assign(SETTINGS, { syncTraktor: true })
      const synced = traktorQueue()
      await flush(synced)
      expect(synced.enqueue).not.toHaveBeenCalledWith([
        expect.objectContaining({ path: '/m/a.flac', add: true }),
      ])
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToTraktor: false, traktorNmlPath: '', syncTraktor: false })
    }
  })

  it('does not read collection.nml when no converted track could be added, since a large collection costs every run', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-flush-nml-'))
    const nmlPath = join(dir, 'collection.nml')
    await writeFile(nmlPath, '<NML VERSION="20"><COLLECTION ENTRIES="0"></COLLECTION></NML>')
    Object.assign(SETTINGS, { addToTraktor: true, traktorNmlPath: nmlPath })
    READS.readFile.mockClear()
    try {
      const traktor = traktorQueue()
      await flush(traktor)
      expect(READS.readFile).not.toHaveBeenCalledWith(nmlPath, expect.anything())
      expect(traktor.enqueue).not.toHaveBeenCalled()
    } finally {
      Object.assign(SETTINGS, { addToTraktor: false, traktorNmlPath: '' })
    }
  })

  it('leaves it out of Traktor when the DJ only updates the tracks already there', async () => {
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    try {
      const traktor = traktorQueue()
      await flush(traktor)
      expect(traktor.enqueue).not.toHaveBeenCalled()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
    }
  })
})

describe('flushConversionBatch with a converted track Serato does not have', () => {
  function seratoHome(paths: string[]): SeratoLibraryRoot[] {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-serato-'))
    const vrsn = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))
    writeFileSync(
      join(dir, 'database V2'),
      concat([vrsn, ...paths.map((pfil) => track({ ttyp: 'mp3', pfil }))]),
    )
    return [{ dir, root: '/' }]
  }
  async function withRun(addToSerato: boolean, run: () => Promise<void>) {
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    Object.assign(SETTINGS, { addToSerato })
    try {
      await run()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToSerato: false })
    }
  }
  const flush = (serato: {
    enqueue: () => void
    applyQuietly: () => void
    roots: () => SeratoLibraryRoot[]
  }) =>
    flushConversionBatch(host(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      serato,
    })

  it('queues Serato adds after the three libraries of today, only with addToSerato on', async () => {
    const roots = seratoHome([])
    const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      await flush(serato)
      expect(serato.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({ kind: 'track', add: true, path: '/m/a.flac' }),
      ])
      expect(serato.applyQuietly).toHaveBeenCalled()
    })
    serato.enqueue.mockClear()
    await withRun(false, async () => {
      await flush(serato)
      expect(serato.enqueue).not.toHaveBeenCalled()
    })
  })

  it('tells main which files it added to Serato, so the new track can be marked once Serato holds it', async () => {
    const roots = seratoHome([])
    const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      expect((await flush(serato)).added?.serato).toEqual(['/m/a.flac'])
    })
  })

  it('leaves the outcome of the other libraries alone when the Serato database cannot be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-serato-'))
    mkdirSync(join(dir, 'database V2'))
    const serato = {
      enqueue: vi.fn(),
      applyQuietly: vi.fn(),
      roots: () => [{ dir, root: '/' }],
    }
    await withRun(true, async () => {
      const without = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      await expect(flush(serato)).resolves.toEqual(without)
      expect(serato.enqueue).not.toHaveBeenCalled()
    })
  })

  it('does not queue a file the Serato database already holds', async () => {
    const roots = seratoHome(['m/a.flac'])
    const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      await flush(serato)
      expect(serato.enqueue).not.toHaveBeenCalled()
    })
  })

  it('queues the names an in-place Update changed for a track Serato holds, only with syncSerato on, so Serato shows what the file now says as the other libraries do', async () => {
    const roots = seratoHome(['m/a.flac'])
    const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    Object.assign(REPOINTS[0], { names: { title: { from: 'Old', to: 'New' } } })
    try {
      Object.assign(SETTINGS, { syncSerato: true })
      await flush(serato)
      expect(serato.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({
          kind: 'tags',
          path: '/m/a.flac',
          fields: { tsng: 'New' },
          from: { tsng: 'Old' },
        }),
      ])
      expect(serato.applyQuietly).toHaveBeenCalled()
      serato.enqueue.mockClear()
      Object.assign(SETTINGS, { syncSerato: false })
      await flush(serato)
      expect(serato.enqueue).not.toHaveBeenCalled()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).names
      Object.assign(SETTINGS, { syncSerato: false })
    }
  })

  // Adding the output beside the entry Serato already holds would list the track twice: the
  // entry is moved onto the new file instead, as every other program follows a conversion.
  it('moves Serato onto the output of a conversion whose source it holds with Sync Serato on, instead of adding it beside the old entry', async () => {
    const roots = seratoHome(['m/a.mp3'])
    const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    Object.assign(SETTINGS, { syncSerato: true })
    try {
      await withRun(true, async () => {
        await flush(serato)
        expect(serato.enqueue).toHaveBeenCalledWith(
          [],
          [expect.objectContaining({ from: '/m/a.mp3', to: '/m/a.flac' })],
        )
      })
    } finally {
      Object.assign(SETTINGS, { syncSerato: false })
    }
  })

  // Once the retire let Serato release the original, the original is gone: the move is the only
  // thing that keeps the track in Serato, so the end of the batch must queue it whatever else
  // happens there, never re-deciding what the retire already decided.
  describe('a move the retire let Serato release', () => {
    const MOVE = expect.objectContaining({ from: '/m/a.mp3', to: '/m/a.flac' })
    async function released(run: (roots: SeratoLibraryRoot[]) => Promise<void>) {
      const roots = seratoHome(['m/a.mp3'])
      Object.assign(SETTINGS, { syncSerato: true })
      try {
        const held = await librariesKeepingOriginal('/m/a.mp3', '/m/a.flac', {
          traktorRead: () => '',
          rootLibraries: () => ({ serato: roots, virtualdj: [] }),
          isRunning: async () => false,
        })
        expect(held).toEqual([])
        await run(roots)
      } finally {
        Object.assign(SETTINGS, { syncSerato: false })
      }
    }

    // Another program keeping the original keeps it on disk: nothing was released, so the end
    // of the batch reads Serato again instead of moving it on the word of the check.
    it('is not recorded when another program keeps the original', async () => {
      const roots = seratoHome(['m/a.mp3'])
      Object.assign(SETTINGS, { syncSerato: true })
      const listed = vi.fn(async (_path: string) => true)
      FILE_USE.open.mockImplementation((libraries: object) =>
        (libraries as { traktor?: string }).traktor ? listed : FILE_USE.check,
      )
      try {
        const held = await librariesKeepingOriginal('/m/a.mp3', '/m/a.flac', {
          traktorRead: () => '/t/collection.nml',
          rootLibraries: () => ({ serato: roots, virtualdj: [] }),
          isRunning: async () => false,
        })
        expect(held).toEqual(['traktor'])
        writeFileSync(join(roots[0].dir, 'database V2'), 'mid-write')
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalledWith([], [MOVE])
      } finally {
        FILE_USE.open.mockImplementation(() => FILE_USE.check)
        Object.assign(SETTINGS, { syncSerato: false })
      }
    })

    // The original is read again before it retires, after a long encode: a program that took
    // it meanwhile keeps it, and the release the first read recorded no longer holds.
    it('is forgotten when a later read finds another program keeping the original', async () => {
      const roots = seratoHome(['m/a.mp3'])
      Object.assign(SETTINGS, { syncSerato: true })
      const read = () =>
        librariesKeepingOriginal('/m/a.mp3', '/m/a.flac', {
          traktorRead: () => '/t/collection.nml',
          rootLibraries: () => ({ serato: roots, virtualdj: [] }),
          isRunning: async () => false,
        })
      try {
        expect(await read()).toEqual([])
        const listed = vi.fn(async (_path: string) => true)
        FILE_USE.open.mockImplementation((libraries: object) =>
          (libraries as { traktor?: string }).traktor ? listed : FILE_USE.check,
        )
        expect(await read()).toEqual(['traktor'])
        writeFileSync(join(roots[0].dir, 'database V2'), 'mid-write')
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalledWith([], [MOVE])
      } finally {
        FILE_USE.open.mockImplementation(() => FILE_USE.check)
        Object.assign(SETTINGS, { syncSerato: false })
      }
    })

    // A later read that fails keeps the original on disk all the same: the release the first
    // read recorded goes with it.
    it('is forgotten when a later read fails', async () => {
      const roots = seratoHome(['m/a.mp3'])
      Object.assign(SETTINGS, { syncSerato: true })
      let fails = false
      const read = () =>
        librariesKeepingOriginal('/m/a.mp3', '/m/a.flac', {
          traktorRead: () => {
            if (fails) throw new Error('collection unreadable')
            return ''
          },
          rootLibraries: () => ({ serato: roots, virtualdj: [] }),
          isRunning: async () => false,
        })
      try {
        expect(await read()).toEqual([])
        fails = true
        await expect(read()).rejects.toThrow('collection unreadable')
        writeFileSync(join(roots[0].dir, 'database V2'), 'mid-write')
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalledWith([], [MOVE])
      } finally {
        Object.assign(SETTINGS, { syncSerato: false })
      }
    })

    it('is queued even when database V2 no longer reads as listing the original at the end of the batch', async () => {
      await released(async (roots) => {
        writeFileSync(join(roots[0].dir, 'database V2'), 'mid-write')
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        const outcome = await flush(serato)
        expect(serato.enqueue).toHaveBeenCalledWith([], [MOVE])
        expect(outcome.seratoMoved).toEqual(['/m/a.flac'])
      })
    })

    it('is queued even when the rest of the Serato step throws', async () => {
      await released(async () => {
        const serato = {
          enqueue: vi.fn(),
          applyQuietly: vi.fn(),
          roots: (): SeratoLibraryRoot[] => {
            throw new Error('roots unreadable')
          },
        }
        await flush(serato)
        expect(serato.enqueue).toHaveBeenCalledWith([], [MOVE])
      })
    })

    // The original is already in Copias, so a queued move left unapplied keeps Serato pointing
    // at a missing file until some later write happens to apply the queue.
    it('is applied right away even when the rest of the Serato step throws', async () => {
      await released(async () => {
        const serato = {
          enqueue: vi.fn(),
          applyQuietly: vi.fn(),
          roots: (): SeratoLibraryRoot[] => {
            throw new Error('roots unreadable')
          },
        }
        await flush(serato)
        expect(serato.applyQuietly).toHaveBeenCalledTimes(1)
      })
    })

    it('is queued even when another program fails its step first', async () => {
      await released(async (roots) => {
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        await flushConversionBatch(host(), sessions, {
          rekordbox: {
            enqueue: vi.fn(),
            applyQuietly: () => {
              throw new Error('rekordbox step failed')
            },
          },
          serato,
        })
        expect(serato.enqueue).toHaveBeenCalledWith([], [MOVE])
      })
    })

    it('is queued even when Traktor fails before any program settles', async () => {
      await released(async (roots) => {
        const serato = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
        Object.defineProperty(SETTINGS, 'traktorNmlPath', {
          configurable: true,
          get: () => {
            throw new Error('traktor before failed')
          },
        })
        try {
          await flush(serato)
        } finally {
          Object.defineProperty(SETTINGS, 'traktorNmlPath', {
            configurable: true,
            enumerable: true,
            writable: true,
            value: '',
          })
        }
        expect(serato.enqueue).toHaveBeenCalledWith([], [MOVE])
      })
    })
  })

  // Decided 22/11 (option A): Serato follows a replacement even though it costs the stars,
  // because the old file is retired and Serato would otherwise lose the track and its cues.
  describe('when a replacement lands', () => {
    const MOVE = { from: '/m/a.mp3', to: '/m/a.flac', replaced: true }
    async function replacing(
      settings: { syncSerato: boolean; addToSerato: boolean },
      extra: Record<string, unknown>,
      run: (serato: ReturnType<typeof queue>) => Promise<void>,
    ) {
      Object.assign(REPOINTS[0], { replaced: true, ...extra })
      Object.assign(SETTINGS, settings)
      try {
        await run(queue())
      } finally {
        for (const key of ['replaced', 'seratoCarryFailed', 'names']) {
          delete (REPOINTS[0] as Record<string, unknown>)[key]
        }
        Object.assign(SETTINGS, { syncSerato: false, addToSerato: false })
      }
    }
    const queue = () => ({
      enqueue: vi.fn(),
      applyQuietly: vi.fn(),
      roots: () => seratoHome(['m/a.mp3']),
    })

    it('queues a Serato repoint for a replaced file Serato holds', async () => {
      await replacing({ syncSerato: true, addToSerato: false }, {}, async (serato) => {
        await flush(serato)
        expect(serato.enqueue).toHaveBeenCalledWith([], [expect.objectContaining(MOVE)])
        expect(serato.applyQuietly).toHaveBeenCalled()
      })
    })

    // The check waits on Serato for these files only: they are the ones its queue moves.
    it('tells the check which new files Serato was asked to move, and none when it moves nothing', async () => {
      await replacing({ syncSerato: true, addToSerato: false }, {}, async (serato) => {
        expect((await flush(serato)).seratoMoved).toEqual(['/m/a.flac'])
      })
      await replacing({ syncSerato: false, addToSerato: false }, {}, async (serato) => {
        expect((await flush(serato)).seratoMoved).toBeUndefined()
      })
    })

    it('repoints Serato with only Add to Serato on, since the old file is retired either way', async () => {
      await replacing({ syncSerato: false, addToSerato: true }, {}, async (serato) => {
        await flush(serato)
        expect(serato.enqueue).toHaveBeenCalledWith([], [expect.objectContaining(MOVE)])
      })
    })

    // The 23/11 replacement test: the artist typed in Surco never reached Serato. The names
    // were queued only for a file Serato already held, and before the queue's move it holds
    // the old file, not the new one the names are written to.
    it('queues the names of a replacement with its move when Sync Serato is on', async () => {
      await replacing(
        { syncSerato: true, addToSerato: false },
        { names: { artist: { from: '', to: 'Surco Prueba' } } },
        async (serato) => {
          await flush(serato)
          expect(serato.enqueue).toHaveBeenCalledWith(
            [
              expect.objectContaining({
                kind: 'tags',
                path: '/m/a.flac',
                fields: { tart: 'Surco Prueba' },
              }),
            ],
            [expect.objectContaining(MOVE)],
          )
        },
      )
    })

    it('sends nothing but the repoint to Serato with only Add on, so Add never opens its tag writes', async () => {
      await replacing(
        { syncSerato: false, addToSerato: true },
        { names: { title: { from: 'Old', to: 'New' } }, meta: { artist: 'J', title: 'P' } },
        async (serato) => {
          await flush(serato)
          expect(serato.enqueue).toHaveBeenCalledWith([], [expect.objectContaining(MOVE)])
        },
      )
      delete (REPOINTS[0] as Record<string, unknown>).meta
    })

    it('queues no move for a replaced file outside every Serato library, which Serato cannot hold', async () => {
      await replacing({ syncSerato: true, addToSerato: true }, {}, async () => {
        const serato = {
          ...queue(),
          roots: () => [{ dir: seratoHome([])[0].dir, root: '/Volumes/Other' }],
        }
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalled()
      })
    })

    it('does not repoint Serato with both Sync and Add off', async () => {
      await replacing({ syncSerato: false, addToSerato: false }, {}, async (serato) => {
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalled()
      })
    })

    // Kept on the old file, Serato held the original for good: nothing ever freed it to retire.
    it('repoints Serato for a plain conversion with Sync Serato on, so the original can be retired like in every other program', async () => {
      Object.assign(SETTINGS, { syncSerato: true })
      try {
        const serato = queue()
        expect((await flush(serato)).seratoMoved).toEqual(['/m/a.flac'])
        expect(serato.enqueue).toHaveBeenCalledWith(
          [],
          [expect.objectContaining({ from: '/m/a.mp3', to: '/m/a.flac' })],
        )
      } finally {
        Object.assign(SETTINGS, { syncSerato: false })
      }
    })

    // Add to Serato asks only for new tracks: unlike a replacement, a plain conversion keeps
    // its original when Serato is not synced, so nothing is lost by leaving Serato on it.
    it('does not move Serato for a plain conversion with only Add to Serato on', async () => {
      Object.assign(SETTINGS, { addToSerato: true })
      try {
        const serato = queue()
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalled()
      } finally {
        Object.assign(SETTINGS, { addToSerato: false })
      }
    })

    it('does not move Serato when the cues could not be carried into a plain conversion', async () => {
      Object.assign(REPOINTS[0], { seratoCarryFailed: true })
      Object.assign(SETTINGS, { syncSerato: true })
      try {
        const serato = queue()
        await flush(serato)
        expect(serato.enqueue).not.toHaveBeenCalled()
      } finally {
        delete (REPOINTS[0] as Record<string, unknown>).seratoCarryFailed
        Object.assign(SETTINGS, { syncSerato: false })
      }
    })

    it('does not repoint Serato when the cues could not be carried into the new file, which would lose them', async () => {
      await replacing(
        { syncSerato: true, addToSerato: false },
        { seratoCarryFailed: true },
        async (serato) => {
          await flush(serato)
          expect(serato.enqueue).not.toHaveBeenCalled()
        },
      )
    })
  })
})

describe('flushConversionBatch with a converted track VirtualDJ does not have', () => {
  const SONG = (path: string) =>
    ` <Song FilePath="${path}" FileSize="3" Flag="268435456">\r\n </Song>\r\n`
  function virtualdjHome(paths: string[]): VirtualdjRoot[] {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-virtualdj-'))
    writeFileSync(
      join(dir, 'database.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n${paths.map(SONG).join('')}</VirtualDJ_Database>\r\n`,
    )
    return [{ dir, root: '/' }]
  }
  async function withRun(addToVirtualdj: boolean, run: () => Promise<void>) {
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    Object.assign(SETTINGS, { addToVirtualdj })
    try {
      await run()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToVirtualdj: false })
    }
  }
  const flush = (virtualdj: {
    enqueue: () => void
    applyQuietly: () => void
    roots: () => VirtualdjRoot[]
  }) =>
    flushConversionBatch(host(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      virtualdj,
    })

  it('queues VirtualDJ adds only with addToVirtualdj on', async () => {
    const roots = virtualdjHome([])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      await flush(virtualdj)
      expect(virtualdj.enqueue).toHaveBeenCalledWith(
        [expect.objectContaining({ kind: 'track', add: true, path: '/m/a.flac' })],
        [],
      )
      expect(virtualdj.applyQuietly).toHaveBeenCalled()
    })
    virtualdj.enqueue.mockClear()
    await withRun(false, async () => {
      await flush(virtualdj)
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
    })
  })

  it('tells the check which files it added to VirtualDJ, so a song added with no lists is read back too', async () => {
    const roots = virtualdjHome([])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      expect((await flush(virtualdj)).added?.virtualdj).toEqual(['/m/a.flac'])
    })
  })

  it('does not queue a file the VirtualDJ database already holds', async () => {
    const roots = virtualdjHome(['/m/a.flac'])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      await flush(virtualdj)
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
    })
  })

  it('does not queue the output of a conversion whose source VirtualDJ holds, so VirtualDJ never lists the track twice', async () => {
    const roots = virtualdjHome(['/m/a.mp3'])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withRun(true, async () => {
      await flush(virtualdj)
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
    })
  })

  it('leaves the outcome of the other libraries alone when the VirtualDJ database cannot be read', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-virtualdj-'))
    mkdirSync(join(dir, 'database.xml'))
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => [{ dir, root: '/' }] }
    await withRun(true, async () => {
      const without = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      await expect(flush(virtualdj)).resolves.toEqual({ ...without, virtualdj: 'failed' })
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
    })
  })
})

describe('flushConversionBatch with a converted track VirtualDJ has', () => {
  const home = (paths: string[]): VirtualdjRoot[] => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-virtualdj-'))
    writeFileSync(
      join(dir, 'database.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n${paths.map((p) => ` <Song FilePath="${p}" FileSize="3" Flag="268435456">\r\n </Song>\r\n`).join('')}</VirtualDJ_Database>\r\n`,
    )
    return [{ dir, root: '/' }]
  }
  const withSync = async (on: boolean, run: () => Promise<void>) => {
    Object.assign(SETTINGS, { syncVirtualdj: on })
    try {
      await run()
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  }

  it('hands VirtualDJ the move of the song it holds, only with its sync on', async () => {
    const roots = home(['/m/a.mp3'])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withSync(true, async () => {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        virtualdj,
      })
      expect(virtualdj.enqueue).toHaveBeenCalledWith([], REPOINTS)
      expect(virtualdj.applyQuietly).toHaveBeenCalled()
      expect(outcome.virtualdj).toBe('queued')
    })
    virtualdj.enqueue.mockClear()
    await withSync(false, async () => {
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        virtualdj,
      })
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
    })
  })

  it('moves a track rekordbox and VirtualDJ both hold in each of them', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    WRITERS.repointTracks.mockClear()
    const roots = home(['/m/a.mp3'])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withSync(true, async () => {
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        virtualdj,
      })
    })
    expect(WRITERS.repointTracks).toHaveBeenCalledWith(
      '/c/master.db',
      [expect.objectContaining({ from: '/m/a.mp3', to: '/m/a.flac' })],
      expect.anything(),
    )
    expect(virtualdj.enqueue).toHaveBeenCalledWith(
      [],
      [expect.objectContaining({ from: '/m/a.mp3', to: '/m/a.flac' })],
    )
  })

  it('hands VirtualDJ the move of a track only one of its lists holds, so the row follows the converted file', async () => {
    const roots = home(['/m/other.mp3'])
    mkdirSync(join(roots[0].dir, 'MyLists'))
    writeFileSync(
      join(roots[0].dir, 'MyLists', 'Lista.vdjfolder'),
      '<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualFolder noDuplicates="no">\r\n\t<song path="/m/a.mp3" size="3" idx="0" />\r\n</VirtualFolder>\r\n',
    )
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withSync(true, async () => {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        virtualdj,
      })
      expect(virtualdj.enqueue).toHaveBeenCalledWith([], REPOINTS)
      expect(outcome.virtualdj).toBe('queued')
    })
  })

  it('hands VirtualDJ no move for a track neither its database nor its lists have, so its queue never waits on it', async () => {
    const roots = home(['/m/other.mp3'])
    const virtualdj = { enqueue: vi.fn(), applyQuietly: vi.fn(), roots: () => roots }
    await withSync(true, async () => {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        virtualdj,
      })
      expect(virtualdj.enqueue).not.toHaveBeenCalled()
      expect(outcome.virtualdj).toBe('off')
    })
  })
})

describe('flushConversionBatch with a converted track Engine DJ does not have', () => {
  const engineQueue = () => ({ enqueue: vi.fn(), applyQuietly: vi.fn() })
  const flush = (engine: ReturnType<typeof engineQueue>) =>
    flushConversionBatch(host(), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      engine: engine,
    })
  async function engineLibrary(paths: string[]): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'surco-flush-engine-'))
    writeEngineLibraryFixture(dir, {
      tracks: paths.map((path, i) => ({ id: i + 1, path, title: `t${i}` })),
      playlists: [],
      entities: [],
    }).close()
    return dir
  }
  async function withRun(
    dir: string,
    addToEngineDj: boolean,
    run: (engine: ReturnType<typeof engineQueue>) => Promise<void>,
    syncEngineDj = false,
  ) {
    const saved = { from: REPOINTS[0].from, to: REPOINTS[0].to }
    Object.assign(REPOINTS[0], {
      from: join(dir, 'Music', 'a.mp3'),
      to: join(dir, 'Music', 'a.flac'),
      meta: { artist: 'Jaydee', title: 'Plastic Dreams' },
    })
    Object.assign(SETTINGS, { addToEngineDj, syncEngineDj, engineLibraryDir: dir })
    try {
      await run(engineQueue())
    } finally {
      Object.assign(REPOINTS[0], saved)
      delete (REPOINTS[0] as Record<string, unknown>).meta
      Object.assign(SETTINGS, { addToEngineDj: false, syncEngineDj: false, engineLibraryDir: '' })
    }
  }

  it('queues adding it to Engine DJ, so a track converted while Engine was open lands there once Engine closes', async () => {
    const dir = await engineLibrary(['Music/other.flac'])
    await withRun(dir, true, async (engine) => {
      await flush(engine)
      expect(engine.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({
          kind: 'track',
          path: join(dir, 'Music', 'a.flac'),
          add: true,
          wanted: [],
        }),
      ])
      expect(engine.applyQuietly).toHaveBeenCalled()
    })
  })

  it('tells main which files it added to Engine DJ, so the new track can be marked once Engine holds it', async () => {
    const dir = await engineLibrary(['Music/other.flac'])
    await withRun(dir, true, async (engine) => {
      expect((await flush(engine)).added?.engine).toEqual([join(dir, 'Music', 'a.flac')])
    })
  })

  it('asks the Engine library which converted tracks it already has, so a track the conversion registered is not queued again', async () => {
    const dir = await engineLibrary(['Music/a.flac'])
    await withRun(dir, true, async (engine) => {
      await flush(engine)
      expect(engine.enqueue).not.toHaveBeenCalled()
    })
  })

  it('counts a track Engine still has under the file it was converted from, since the repoint moves that row', async () => {
    const dir = await engineLibrary(['Music/a.mp3'])
    await withRun(
      dir,
      true,
      async (engine) => {
        await flush(engine)
        expect(engine.enqueue).not.toHaveBeenCalled()
      },
      true,
    )
  })

  it('still queues adding it when Engine only has the file it was converted from and the DJ keeps Engine from following moves, since no repoint will bring that row over', async () => {
    const dir = await engineLibrary(['Music/a.mp3'])
    await withRun(dir, true, async (engine) => {
      await flush(engine)
      expect(engine.enqueue).toHaveBeenCalledWith([
        expect.objectContaining({ path: join(dir, 'Music', 'a.flac'), add: true }),
      ])
    })
  })

  it('does not read the Engine database when no converted track could be added, since a large library costs every run', async () => {
    const dir = await engineLibrary(['Music/other.flac'])
    await withRun(dir, true, async (engine) => {
      delete (REPOINTS[0] as Record<string, unknown>).meta
      READS.readFile.mockClear()
      await flush(engine)
      expect(READS.readFile).not.toHaveBeenCalledWith(join(dir, 'Database2', 'm.db'))
      expect(engine.enqueue).not.toHaveBeenCalled()
    })
  })

  it('leaves it out of Engine DJ when the DJ only updates the tracks already there', async () => {
    const dir = await engineLibrary(['Music/other.flac'])
    await withRun(dir, false, async (engine) => {
      await flush(engine)
      expect(engine.enqueue).not.toHaveBeenCalled()
    })
  })
})

// The check after the batch reads each library only when its flush wrote; one held in its
// queue waits for the apply, and one that wrote nothing has nothing to be judged.
describe('flushConversionBatch outcome', () => {
  const quiet = () => ({ enqueue: vi.fn(), applyQuietly: vi.fn() })
  const traktorQueue = () => ({
    ...quiet(),
    state: () => ({ tracks: 0, changes: 0, items: [] }),
  })

  it('flushConversionBatch says rekordbox was queued when the app is open', async () => {
    const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
    expect(outcome.rekordbox).toBe('queued')
  })

  it('says rekordbox was written once its repoint ran', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    const h = host()
    const outcome = await flushConversionBatch(h, sessions, { rekordbox: quiet() })
    expect(outcome.rekordbox).toBe('written')
  })

  it('says rekordbox failed when the collection stopped the write', async () => {
    WRITERS.repointTracks.mockResolvedValueOnce([
      { written: false, reason: 'backup-failed' },
    ] as never)
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    const h = host()
    const outcome = await flushConversionBatch(h, sessions, { rekordbox: quiet() })
    expect(outcome.rekordbox).toBe('failed')
  })

  it('says rekordbox is off while its sync is', async () => {
    Object.assign(SETTINGS, { syncRekordbox: false })
    try {
      const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
      expect(outcome.rekordbox).toBe('off')
    } finally {
      Object.assign(SETTINGS, { syncRekordbox: true })
    }
  })

  it('says Engine DJ was queued while it is open and written once it is not', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    try {
      ENGINE_PROCESS.isEngineDjRunning.mockResolvedValueOnce(true)
      const open = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        engine: quiet(),
      })
      const closed = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        engine: quiet(),
      })
      expect([open.engine, closed.engine]).toEqual(['queued', 'written'])
    } finally {
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  // Engine follows only a file that moved: a run converted in place gave it nothing.
  it('says Engine DJ is off when no converted file moved', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    const to = REPOINTS[0].to
    REPOINTS[0].to = REPOINTS[0].from
    try {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        engine: quiet(),
      })
      expect(outcome.engine).toBe('off')
    } finally {
      REPOINTS[0].to = to
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  // A same-format reconvert that cut the lead-in keeps its path but moves the audio under
  // Engine's cues: the shift still has to reach the row, carrying the size that proves it is
  // still owed.
  it('hands Engine DJ a file rewritten in place when the audio moved under its cues', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    const first = REPOINTS[0] as Record<string, unknown>
    const to = REPOINTS[0].to
    Object.assign(first, {
      to: REPOINTS[0].from,
      engineShift: { trimmedMs: 1900 },
      fromBytes: 100,
    })
    WRITERS.repointEngineTracks.mockClear()
    try {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        engine: quiet(),
      })
      expect(outcome.engine).toBe('written')
      expect(WRITERS.repointEngineTracks).toHaveBeenCalledWith(
        '/e/Engine Library',
        [expect.objectContaining({ to: first.from, engineShift: { trimmedMs: 1900 } })],
        expect.anything(),
      )
    } finally {
      Object.assign(first, { to, engineShift: undefined, fromBytes: undefined })
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  // A retag or a normalize in place moves no cue, but the file under Engine's row is not the
  // one it recorded the size of: the row has to learn the new size, and the check to read it.
  it('hands Engine DJ a file rewritten in place even when no cue moved', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    const first = REPOINTS[0] as Record<string, unknown>
    const to = REPOINTS[0].to
    Object.assign(first, { to: REPOINTS[0].from, fromBytes: 100 })
    WRITERS.repointEngineTracks.mockClear()
    try {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        engine: quiet(),
      })
      expect(outcome.engine).toBe('written')
      expect(WRITERS.repointEngineTracks).toHaveBeenCalledWith(
        '/e/Engine Library',
        [expect.objectContaining({ from: first.from, to: first.from, fromBytes: 100 })],
        expect.anything(),
      )
    } finally {
      Object.assign(first, { to, fromBytes: undefined })
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  // The write keeps the row's bitrate on a file rewritten in place, and only sets it when the
  // file says what Engine would show for it now.
  it('lets Engine DJ’s write read the bitrate of the file it repoints', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    WRITERS.repointEngineTracks.mockClear()
    const wav = join(await mkdtemp(join(tmpdir(), 'surco-bitrate-')), 'a.wav')
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + 4410 * 4, 4)
    header.write('WAVEfmt ', 8)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(2, 22)
    header.writeUInt32LE(44100, 24)
    header.writeUInt32LE(44100 * 4, 28)
    header.writeUInt16LE(4, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(4410 * 4, 40)
    await writeFile(wav, Buffer.concat([header, Buffer.alloc(4410 * 4)]))
    try {
      await flushConversionBatch(host(), sessions, { rekordbox: quiet(), engine: quiet() })
      const [[, , options]] = WRITERS.repointEngineTracks.mock.calls as unknown as [
        [
          unknown,
          unknown,
          {
            bitrateOf?: (file: string) => Promise<number | undefined>
          },
        ],
      ]
      expect(await options.bitrateOf?.(wav)).toBe(1411)
    } finally {
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  // An end nested in a batch still open takes nothing: the outer end flushes, and judges.
  it('says every library is for a later end when an outer batch is still open', async () => {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    BATCH.open = true
    beginNmlBatch()
    beginNmlBatch()
    recordNmlPatch({ volume: 'HD', dir: '/:m/:', file: 'a.aiff', newFile: 'a.flac' })
    try {
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: quiet(),
        traktor: traktorQueue(),
        engine: quiet(),
      })
      expect([outcome.rekordbox, outcome.engine, outcome.traktor]).toEqual([
        'later',
        'later',
        'later',
      ])
    } finally {
      BATCH.open = false
      endNmlBatch()
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  })

  describe('Traktor', () => {
    const patch = { volume: 'HD', dir: '/:m/:', file: 'a.aiff', newFile: 'a.flac' }
    let nmlPath = ''

    async function withTraktor(run: () => Promise<void>) {
      const dir = await mkdtemp(join(tmpdir(), 'surco-flush-outcome-'))
      nmlPath = join(dir, 'collection.nml')
      await writeFile(
        nmlPath,
        `<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="A"><LOCATION DIR="/:m/:" FILE="a.aiff" VOLUME="HD"></LOCATION></ENTRY></COLLECTION></NML>`,
      )
      Object.assign(SETTINGS, { syncTraktor: true, traktorNmlPath: nmlPath })
      STATUS.traktor = { enabled: true, found: true }
      try {
        await run()
      } finally {
        Object.assign(SETTINGS, { syncTraktor: false, traktorNmlPath: '' })
        STATUS.traktor = { enabled: false, found: false }
      }
    }

    it('hands back the entry each patch matched before the write and what it did to its cues, keyed like the queue', async () => {
      await withTraktor(async () => {
        const missing = { ...patch, file: 'b.aiff', newFile: 'b.flac' }
        beginNmlBatch()
        recordNmlPatch(patch)
        recordNmlPatch(missing)
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          traktor: traktorQueue(),
        })
        expect(outcome.traktor).toEqual({
          before: new Map([
            [traktorPatchKey(patch), 'a.aiff'],
            [traktorPatchKey(missing), null],
          ]),
          cuesKept: new Map([
            [traktorPatchKey(patch), true],
            [traktorPatchKey(missing), null],
          ]),
          cuesUnmoved: new Map([
            [traktorPatchKey(patch), false],
            [traktorPatchKey(missing), null],
          ]),
          lists: new Map([
            [traktorPatchKey(patch), []],
            [traktorPatchKey(missing), null],
          ]),
          listsLost: new Map([
            [traktorPatchKey(patch), []],
            [traktorPatchKey(missing), null],
          ]),
        })
      })
    })

    it('says Traktor was queued when the DJ keeps it open', async () => {
      await withTraktor(async () => {
        beginNmlBatch()
        recordNmlPatch(patch)
        TRAKTOR_PROCESS.isTraktorRunning.mockResolvedValueOnce(true)
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          traktor: traktorQueue(),
        })
        expect(outcome.traktor).toBe('queued')
      })
    })

    it('says Traktor failed when its collection is gone and nothing waits for it', async () => {
      await withTraktor(async () => {
        STATUS.traktor = { enabled: true, found: false }
        beginNmlBatch()
        recordNmlPatch(patch)
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          traktor: traktorQueue(),
        })
        expect(outcome.traktor).toBe('failed')
      })
    })

    it('says Traktor is off when the run recorded nothing for it', async () => {
      await withTraktor(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          traktor: traktorQueue(),
        })
        expect(outcome.traktor).toBe('off')
      })
    })
  })
})

describe('flushConversionBatch order across the three programs', () => {
  it('syncs Traktor, then queues its ops, then rekordbox, then repoints and queues Engine DJ, taking the repoints once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-flush-order-'))
    const nmlPath = join(dir, 'collection.nml')
    await writeFile(
      nmlPath,
      `<NML VERSION="19"><COLLECTION ENTRIES="1"><ENTRY TITLE="A"><LOCATION DIR="/:m/:" FILE="a.aiff" VOLUME="HD"></LOCATION></ENTRY></COLLECTION></NML>`,
    )
    Object.assign(SETTINGS, {
      syncTraktor: true,
      traktorNmlPath: nmlPath,
      syncEngineDj: true,
      engineLibraryDir: '/e/Engine Library',
    })
    STATUS.traktor = { enabled: true, found: true }
    STATUS.engine = { enabled: true, found: true }
    Object.assign(REPOINTS[0], {
      traktorPlaylists: { wanted: [{ id: 'fri', name: 'Friday' }], base: [] },
      enginePlaylists: { wanted: [], base: ['7'] },
    })
    WRITERS.repointEngineTracks.mockImplementationOnce(async () => {
      EFFECTS.push('engine repoint')
      return [{ written: true, id: '1' }]
    })
    const recording = (label: string) => ({
      enqueue: vi.fn(() => {
        EFFECTS.push(label)
      }),
      applyQuietly: vi.fn(),
    })
    beginNmlBatch()
    recordNmlPatch({ volume: 'HD', dir: '/:m/:', file: 'a.aiff', newFile: 'a.flac' })
    EFFECTS.length = 0
    BATCH.ends = 0
    try {
      await flushConversionBatch(host(), sessions, {
        rekordbox: recording('rekordbox enqueue'),
        traktor: {
          ...recording('traktor enqueue'),
          state: () => ({ tracks: 0, changes: 0, items: [] }),
        },
        engine: recording('engine enqueue'),
      })
      expect(EFFECTS).toEqual([
        'traktor sync',
        'rekordbox take',
        'traktor enqueue',
        'rekordbox enqueue',
        'engine repoint',
        'engine enqueue',
      ])
      expect(BATCH.ends).toBe(1)
    } finally {
      WRITERS.repointEngineTracks.mockReset()
      const first = REPOINTS[0] as Record<string, unknown>
      delete first.traktorPlaylists
      delete first.enginePlaylists
      Object.assign(SETTINGS, {
        syncTraktor: false,
        traktorNmlPath: '',
        syncEngineDj: false,
        engineLibraryDir: '',
      })
      STATUS.traktor = { enabled: false, found: false }
      STATUS.engine = { enabled: false, found: false }
    }
  })
})

// A program whose step throws is one library that could not be written. The programs after it
// still take their moves: the retire has already sent the originals to Copias, so a move that
// never gets queued leaves that library pointing at a missing file.
describe('flushConversionBatch with one program failing its step', () => {
  async function withEngine(run: () => Promise<void>) {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    WRITERS.repointEngineTracks.mockReset()
    WRITERS.repointEngineTracks.mockImplementation(async () => [{ written: true, id: '1' }])
    try {
      await run()
    } finally {
      WRITERS.repointEngineTracks.mockReset()
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  }

  it('still moves Engine DJ when Traktor fails before any program settles', async () => {
    await withEngine(async () => {
      const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
      Object.defineProperty(SETTINGS, 'traktorNmlPath', {
        configurable: true,
        get: () => {
          throw new Error('traktor before failed')
        },
      })
      let outcome: Awaited<ReturnType<typeof flushConversionBatch>>
      try {
        outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          engine,
        })
      } finally {
        Object.defineProperty(SETTINGS, 'traktorNmlPath', {
          configurable: true,
          enumerable: true,
          writable: true,
          value: '',
        })
      }
      expect(WRITERS.repointEngineTracks).toHaveBeenCalled()
      expect(outcome.traktor).toBe('failed')
    })
  })

  async function withTraktorStatusFailing(run: () => Promise<void>) {
    Object.assign(SETTINGS, { addToTraktor: true })
    const status = STATUS.traktor
    Object.defineProperty(STATUS, 'traktor', {
      configurable: true,
      get: () => {
        throw new Error('traktor status unreadable')
      },
    })
    try {
      await run()
    } finally {
      Object.defineProperty(STATUS, 'traktor', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: status,
      })
      Object.assign(SETTINGS, { addToTraktor: false })
    }
  }

  // Adding the new tracks does not depend on the move Traktor could not prepare: every other
  // program gets its adds, so Traktor gets them too.
  it('still adds the converted tracks to Traktor when Traktor fails before taking its batch', async () => {
    Object.assign(REPOINTS[0], { meta: { artist: 'Jaydee', title: 'Plastic Dreams' } })
    try {
      await withTraktorStatusFailing(async () => {
        const traktor = {
          enqueue: vi.fn(),
          applyQuietly: vi.fn(),
          state: () => ({ tracks: 0, changes: 0, items: [] }),
        }
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
          traktor,
        })
        expect(traktor.enqueue).toHaveBeenCalledWith([
          expect.objectContaining({ kind: 'track', path: '/m/a.flac', add: true }),
        ])
        expect(outcome.traktor).toBe('failed')
      })
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).meta
    }
  })

  // Inside a bigger batch the outer end still writes what was recorded: said as failed, the
  // check would judge those tracks now and never again once the outer end writes them.
  it('leaves Traktor to the outer end when it fails inside a batch still open', async () => {
    beginNmlBatch()
    beginNmlBatch()
    try {
      await withTraktorStatusFailing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        })
        expect(outcome.traktor).toBe('later')
        expect(nmlBatchOpen()).toBe(true)
      })
    } finally {
      while (nmlBatchOpen()) endNmlBatch()
    }
  })

  // Left open, every later batch's Traktor end reads as nested in it and takes nothing, so no
  // conversion would reach Traktor again until Surco restarts.
  it('closes the Traktor batch when Traktor fails before taking it', async () => {
    beginNmlBatch()
    Object.defineProperty(SETTINGS, 'traktorNmlPath', {
      configurable: true,
      get: () => {
        throw new Error('traktor before failed')
      },
    })
    try {
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
    } finally {
      Object.defineProperty(SETTINGS, 'traktorNmlPath', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: '',
      })
    }
    expect(nmlBatchOpen()).toBe(false)
  })

  it('still moves Engine DJ when rekordbox fails its settle', async () => {
    await withEngine(async () => {
      const engine = { enqueue: vi.fn(), applyQuietly: vi.fn() }
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: {
          enqueue: vi.fn(),
          applyQuietly: () => {
            throw new Error('rekordbox step failed')
          },
        },
        engine,
      })
      expect(WRITERS.repointEngineTracks).toHaveBeenCalled()
      expect(outcome.rekordbox).toBe('failed')
    })
  })
})

function recordingHost() {
  const closed: string[] = []
  const blocked: string[] = []
  const channels: string[] = []
  const libraryHost: LibraryHost = {
    ensureClosed: async (program) => {
      closed.push(program)
      return true
    },
    showBlockedDialog: (program) => {
      const key = SYNC_BLOCKED_KEY[program]
      if (key) blocked.push(key)
    },
    reportIssue: (program) => {
      if (SYNC_ISSUE_PROGRAMS.has(program)) channels.push(program)
    },
    held: () => undefined,
    hold: async () => {},
    provisional: { add: () => {} },
    review: { add: () => {}, list: () => [] },
    rekordboxWitnessed: () => {},
  }
  return { libraryHost, closed, blocked, channels }
}

describe('what each program closes, shows and reports through the library host', () => {
  it('closes Traktor and shows its own blocked message', async () => {
    const h = recordingHost()
    const deps = traktorFlushDeps(h.libraryHost, sessions.traktor)
    await deps.ensureTraktorClosed()
    deps.showBlockedDialog()
    expect(h.closed).toEqual(['traktor'])
    expect(h.blocked).toEqual(['traktorSyncBlocked'])
  })

  it('closes rekordbox, shows its blocked message and reports on its channel', async () => {
    const h = recordingHost()
    const deps = rekordboxFlushDeps(h.libraryHost)
    await deps.ensureClosed()
    deps.showBlockedDialog()
    deps.reportIssue({} as never)
    expect(h.closed).toEqual(['rekordbox'])
    expect(h.blocked).toEqual(['rekordboxSyncBlocked'])
    expect(h.channels).toEqual(['rekordbox'])
  })

  it('closes Engine DJ, shows its blocked message and reports on its channel', async () => {
    const h = recordingHost()
    const deps = engineFlushDeps(h.libraryHost)
    await deps.ensureClosed()
    deps.showBlockedDialog()
    deps.reportIssue({} as never)
    expect(h.closed).toEqual(['engine'])
    expect(h.blocked).toEqual(['engineSyncBlocked'])
    expect(h.channels).toEqual(['engine'])
  })

  it('reports sync issues only for rekordbox and Engine DJ, since Traktor tells a blocked write through its dialog alone', () => {
    expect([...SYNC_ISSUE_PROGRAMS]).toEqual(['rekordbox', 'engine'])
  })
})

describe('conversionPrograms', () => {
  const deps = {
    traktorRead: () => '/t/collection.nml',
    rootLibraries: () => ({ serato: [], virtualdj: [] }),
    isRunning: async () => true,
  }

  it('counts a program whose Update is on only when it holds one of the tracks, so converting files it does not know never asks to close it', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockImplementation(async (path: string) => path === '/m/a.mp3')
    try {
      expect(await conversionPrograms(['/m/a.mp3', '/m/b.mp3'], deps)).toEqual([
        'rekordbox',
        'traktor',
      ])
      expect(await conversionPrograms(['/m/other.mp3'], deps)).toEqual([])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('counts a program whose Add is on for any track, since the conversion adds to it', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: false, addToTraktor: true })
    FILE_USE.check.mockImplementation(async () => false)
    try {
      expect(await conversionPrograms(['/m/a.mp3'], deps)).toEqual(['traktor'])
    } finally {
      Object.assign(SETTINGS, before)
    }
  })

  it('leaves out a program with both switches off even when it holds the track', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: false })
    FILE_USE.check.mockImplementation(async () => true)
    try {
      expect(await conversionPrograms(['/m/a.mp3'], deps)).toEqual([])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('counts a library it cannot read as reached, so an unreadable library asks rather than aborting the conversion', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockRejectedValue(new Error('master.db unreadable'))
    try {
      expect(await conversionPrograms(['/m/a.mp3'], deps)).toEqual(['rekordbox', 'traktor'])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('reads no library when every program is closed, since nothing would ask and a Convert must not wait on reading them', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true, addToEngineDj: true })
    FILE_USE.open.mockClear()
    const traktorRead = vi.fn(() => '/t/collection.nml')
    const rootLibraries = vi.fn(() => ({ serato: [], virtualdj: [] }))
    try {
      expect(
        await conversionPrograms(['/m/a.mp3'], {
          traktorRead,
          rootLibraries,
          isRunning: async () => false,
        }),
      ).toEqual([])
      expect(FILE_USE.open).not.toHaveBeenCalled()
      expect(traktorRead).not.toHaveBeenCalled()
      expect(rootLibraries).not.toHaveBeenCalled()
    } finally {
      Object.assign(SETTINGS, before)
    }
  })

  it('reads only the libraries of programs that are open, and counts one whose check fails as open', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockImplementation(async () => true)
    FILE_USE.open.mockClear()
    try {
      expect(
        await conversionPrograms(['/m/a.mp3'], {
          ...deps,
          isRunning: async (program) => {
            if (program === 'traktor') throw new Error('ps failed')
            return false
          },
        }),
      ).toEqual(['traktor'])
      expect(FILE_USE.open).toHaveBeenCalledOnce()
      expect(FILE_USE.open.mock.calls[0]?.[0]).toMatchObject({ traktor: '/t/collection.nml' })
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })
})

// A disk that does not answer hides where Serato and VirtualDJ keep their libraries. Read as
// no program at all, a conversion ran over an open rekordbox without asking to close it.
describe('the programs to close while a disk does not answer', () => {
  const silent = {
    traktorRead: () => '',
    rootLibraries: vi.fn(async () => Promise.reject(new Error('disk not answering: /Volumes/NAS'))),
    isRunning: async () => true,
  }
  const asked = [conversionPrograms, tagSyncPrograms]

  it('still counts rekordbox, and the ones whose library could not be looked for', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncSerato: true, syncVirtualdj: false })
    FILE_USE.check.mockImplementation(async () => true)
    try {
      for (const programs of asked)
        expect(await programs(['/m/a.mp3'], silent)).toEqual(['rekordbox', 'serato'])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('asks no disk when neither Serato nor VirtualDJ is open and switched on', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncSerato: false, syncVirtualdj: false })
    silent.rootLibraries.mockClear()
    try {
      for (const programs of asked) await programs(['/m/a.mp3'], silent)
      expect(silent.rootLibraries).not.toHaveBeenCalled()
    } finally {
      Object.assign(SETTINGS, before)
    }
  })
})

describe('tagSyncPrograms', () => {
  const SERATO = [{ path: '/s/_Serato_' }] as unknown as SeratoLibraryRoot[]
  const VIRTUALDJ = [{ path: '/v/database.xml' }] as unknown as VirtualdjRoot[]
  const deps = {
    traktorRead: () => '/t/collection.nml',
    rootLibraries: () => ({ serato: SERATO, virtualdj: VIRTUALDJ }),
    isRunning: async () => true,
  }

  it('counts Serato and VirtualDJ only when their Update is on and they hold a track, since Add plays no part in a review', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, {
      syncRekordbox: false,
      syncSerato: true,
      syncVirtualdj: false,
      addToVirtualdj: true,
    })
    FILE_USE.check.mockImplementation(async (path: string) => path === '/m/a.mp3')
    try {
      expect(await tagSyncPrograms(['/m/a.mp3'], deps)).toEqual(['serato'])
      expect(await tagSyncPrograms(['/m/other.mp3'], deps)).toEqual([])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('counts rekordbox, Traktor and Engine DJ whenever their Update is on, since their sync shows its own dialog held or not', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockImplementation(async () => false)
    try {
      expect(await tagSyncPrograms(['/m/a.mp3'], deps)).toEqual(['rekordbox', 'traktor'])
    } finally {
      Object.assign(SETTINGS, before)
    }
  })

  it('reads no library and counts nothing when every program is closed', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncSerato: true })
    FILE_USE.open.mockClear()
    try {
      expect(
        await tagSyncPrograms(['/m/a.mp3'], { ...deps, isRunning: async () => false }),
      ).toEqual([])
      expect(FILE_USE.open).not.toHaveBeenCalled()
    } finally {
      Object.assign(SETTINGS, before)
    }
  })

  it('counts a Serato library it cannot read as reached', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: false, syncSerato: true })
    FILE_USE.check.mockRejectedValue(new Error('Serato library unreadable'))
    try {
      expect(await tagSyncPrograms(['/m/a.mp3'], deps)).toEqual(['serato'])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })
})

// Music's library file may be elsewhere or never created. Taken as a read that failed, every
// focus asked all the loose rows again; a file that is not there is a stamp like any other.
describe('musicLibraryStamp', () => {
  it('says none for a missing file, and unknown only for a read that failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-musicdb-'))
    const file = join(dir, 'Library.musicdb')
    expect(await musicLibraryStamp(file)).toBe('none')
    writeFileSync(file, 'db')
    expect(await musicLibraryStamp(file)).toMatch(/^\d+(\.\d+)?:2$/)
    expect(await musicLibraryStamp(join(file, 'inside'))).toBeNull()
  })
})

describe('librariesHolding', () => {
  const roots = {
    serato: [{ dir: '/Users/dj/Music/_Serato_', root: '/' }] as SeratoLibraryRoot[],
    virtualdj: [{ dir: '/Users/dj/Library/VirtualDJ', root: '/' }] as VirtualdjRoot[],
  }
  const deps = { traktorRead: () => '/t/collection.nml', rootLibraries: () => roots }
  // Each case names its own collection, so none of them reuses the libraries another read.
  let collections = 0
  const fresh = () => ({ ...deps, traktorRead: () => `/t/collection-${++collections}.nml` })
  const syncOff = {
    syncRekordbox: false,
    syncEngineDj: false,
    syncTraktor: false,
    syncSerato: false,
    syncVirtualdj: false,
    engineLibraryDir: '/e/Engine Library',
  }

  async function heldBy(program: string, path = '/m/a.aiff'): Promise<LibraryHold> {
    const before = { ...SETTINGS }
    const engineBefore = { ...STATUS.engine }
    Object.assign(SETTINGS, syncOff)
    Object.assign(STATUS.engine, { enabled: false, found: true })
    FILE_USE.open.mockImplementation((libraries: object) => {
      const location = (libraries as Record<string, string | unknown[]>)[program]
      FILE_USE.check.mockImplementation(
        async (p: string) => p === '/m/a.aiff' && location.length > 0,
      )
      return FILE_USE.check
    })
    ENGINE_READ.read.mockImplementationOnce(async () =>
      program === 'engine' ? [{ path: '/m/a.aiff' }] : [],
    )
    try {
      return await librariesHolding(path, fresh())
    } finally {
      Object.assign(SETTINGS, before)
      Object.assign(STATUS.engine, engineBefore)
      FILE_USE.open.mockImplementation((_libraries: object, _options?: object) => FILE_USE.check)
      FILE_USE.check.mockImplementation(async () => false)
    }
  }

  // A program with its sync off still has an entry on this path: a copy elsewhere would
  // leave that entry on a file that no longer gets the new tags, so each one counts.
  it.each(['rekordbox', 'engine', 'traktor', 'serato', 'virtualdj'])(
    'says %s holds a file it lists, with its sync off',
    async (program) => {
      expect(await heldBy(program)).toBe('listed')
    },
  )

  it('says no library holds a file none of them lists', async () => {
    expect(await heldBy('rekordbox', '/m/elsewhere.aiff')).toBe(false)
  })

  // A batch of loose downloads asks once per track, and the answer is no for every one of
  // them, so each track read every collection again: 200 tracks were 200 full reads of
  // Engine's database on the main process. One read serves the batch until a library changes.
  async function withEngine(
    run: (db: string, at: (file: string) => string, engineReads: () => number) => Promise<void>,
  ) {
    const actual = await vi.importActual<typeof import('./libraryFileUse')>('./libraryFileUse')
    const dir = await mkdtemp(join(tmpdir(), 'surco-holding-engine-'))
    writeEngineLibraryFixture(dir, {
      tracks: [{ id: 1, path: '../Music/held.aiff', title: 'Held' }],
      playlists: [],
      entities: [],
    }).close()
    const db = join(dir, 'Database2', 'm.db')
    const engineReads = () =>
      ENGINE_READ.read.mock.calls.filter(([at, name]) => at === dir && name === 'trackPaths').length
    const before = { ...SETTINGS }
    const engineBefore = { ...STATUS.engine }
    const rekordboxBefore = { ...STATUS.rekordbox }
    Object.assign(SETTINGS, syncOff, { engineLibraryDir: dir })
    Object.assign(STATUS.engine, { found: true })
    Object.assign(STATUS.rekordbox, { found: false })
    FILE_USE.open.mockImplementation(actual.djLibraryFileUse as never)
    try {
      const reads = engineReads()
      await run(
        db,
        (file) => join(dir, '..', 'Music', file),
        () => engineReads() - reads,
      )
    } finally {
      Object.assign(SETTINGS, before)
      Object.assign(STATUS.engine, engineBefore)
      Object.assign(STATUS.rekordbox, rekordboxBefore)
      FILE_USE.open.mockImplementation((_libraries: object, _options?: object) => FILE_USE.check)
    }
  }
  const engineOnly = { traktorRead: () => '', rootLibraries: () => ({ serato: [], virtualdj: [] }) }

  it('reads a library once while it is unchanged, and again once it changes', async () => {
    await withEngine(async (db, at, engineReads) => {
      expect(await librariesHolding(at('loose-1.aiff'), engineOnly)).toBe(false)
      expect(await librariesHolding(at('loose-2.aiff'), engineOnly)).toBe(false)
      expect(engineReads()).toBe(1)

      const later = new Date(Date.now() + 10_000)
      utimesSync(db, later, later)
      expect(await librariesHolding(at('held.aiff'), engineOnly)).toBe('listed')
      expect(engineReads()).toBe(2)
    })
  })

  // In WAL mode a track the DJ adds lands in the journal beside the database, and the
  // database file itself keeps its size and time until a checkpoint: judged by it alone,
  // the library read before the add answered "not held" for the new track.
  it('reads the library again when its journal appears or goes', async () => {
    await withEngine(async (db, at, engineReads) => {
      await librariesHolding(at('loose-1.aiff'), engineOnly)
      writeFileSync(`${db}-wal`, '')
      await librariesHolding(at('loose-2.aiff'), engineOnly)
      expect(engineReads()).toBe(2)

      unlinkSync(`${db}-wal`)
      await librariesHolding(at('loose-3.aiff'), engineOnly)
      expect(engineReads()).toBe(3)
    })
  })

  // A track Engine added since its last checkpoint is only in m.db-wal. SQLite reads the
  // journal as Engine does, so that track is found; and since SQLite keeps the journal's size
  // after a checkpoint, a non-empty journal alone keeps nothing in place.
  it('finds a track only in the journal and lets a file Engine does not list go', async () => {
    await withEngine(async (db, at) => {
      const engine = new Database(db)
      try {
        engine.pragma('journal_mode = WAL')
        engine.pragma('wal_autocheckpoint = 0')
        engine
          .prepare(
            `INSERT INTO Track (id, path, filename, title, artist, length, bpm, bpmAnalyzed,
              rating, key, albumArtId, dateAdded)
             VALUES (2, '../Music/new.aiff', 'new.aiff', 'New', '', 0, 0, 0, 0, 0, NULL, 0)`,
          )
          .run()
        expect(await librariesHolding(at('new.aiff'), engineOnly)).toBe('listed')
        engine.pragma('wal_checkpoint(PASSIVE)')
        expect(statSync(`${db}-wal`).size).toBeGreaterThan(0)
        expect(await librariesHolding(at('loose-1.aiff'), engineOnly)).toBe(false)
        expect(await librariesHolding(at('held.aiff'), engineOnly)).toBe('listed')
      } finally {
        engine.close()
      }
    })
  })

  it('keeps the file where it is when Engine is found but its database is gone', async () => {
    await withEngine(async (db, at) => {
      unlinkSync(db)
      expect(await librariesHolding(at('loose-1.aiff'), engineOnly)).toBe('unverified')
    })
  })

  it('keeps the file where it is when Engine cannot be read', async () => {
    await withEngine(async (_db, at) => {
      ENGINE_READ.read.mockRejectedValueOnce(new Error('database disk image is malformed'))
      expect(await librariesHolding(at('loose-1.aiff'), engineOnly)).toBe('unverified')
    })
  })

  // A convert-all asks for every loose track of the batch at once. Each call looking at the
  // library files on its own before taking the cached read meant a thousand looks at every
  // database and every VirtualDJ list file for one batch, all of them for the same answer.
  it('reads each library once for a thousand tracks asked at the same time', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-holding-burst-'))
    writeEngineLibraryFixture(dir, {
      tracks: [{ id: 1, path: '../Music/held.aiff', title: 'Held' }],
      playlists: [],
      entities: [],
    }).close()
    const engineReads = () =>
      ENGINE_READ.read.mock.calls.filter(([at, name]) => at === dir && name === 'trackPaths').length
    const db = join(dir, 'Database2', 'm.db')
    const dbLooks = () => READS.stat.mock.calls.filter(([file]) => file === db).length
    const before = { ...SETTINGS }
    const engineBefore = { ...STATUS.engine }
    Object.assign(SETTINGS, syncOff, { engineLibraryDir: dir })
    Object.assign(STATUS.engine, { found: true })
    FILE_USE.open.mockClear()
    try {
      const burst = { ...deps, traktorRead: () => join(dir, 'collection.nml') }
      const answers = await Promise.all(
        Array.from({ length: 1000 }, (_, i) =>
          librariesHolding(
            join(dir, '..', 'Music', i === 0 ? 'held.aiff' : `loose-${i}.aiff`),
            burst,
          ),
        ),
      )
      expect(answers[0]).toBe('listed')
      expect(answers.slice(1).every((answer) => answer === false)).toBe(true)
      expect(engineReads()).toBe(1)
      expect(FILE_USE.open).toHaveBeenCalledTimes(1)
      expect(dbLooks()).toBe(1)
    } finally {
      Object.assign(SETTINGS, before)
      Object.assign(STATUS.engine, engineBefore)
    }
  })

  // Working out where the libraries are reads the settings, lists /Volumes and looks for
  // every program's root on each volume, all of it synchronous. Done once per track of a
  // thousand asked at once, it blocked the main process over 100 ms before any of them
  // reached the disk.
  it('works out where the libraries are once for a thousand tracks asked at the same time', async () => {
    const rootLibraries = vi.fn(() => roots)
    const burst = { traktorRead: () => '/t/burst.nml', rootLibraries }
    await Promise.all(
      Array.from({ length: 1000 }, (_, i) => librariesHolding(`/m/burst-${i}.aiff`, burst)),
    )
    expect(rootLibraries).toHaveBeenCalledTimes(1)
  })

  // A repoint waiting for its program to close goes to a file the collection on disk does not
  // name yet: it is the program's file all the same, whatever the spelling it is asked by.
  it('says a file a waiting repoint goes to is listed', async () => {
    const pending = () => ['/m/Café.aiff']
    expect(await librariesHolding('/m/Cafe\u0301.AIFF', { ...fresh(), pending })).toBe('listed')
    expect(await librariesHolding('/m/other.aiff', { ...fresh(), pending })).toBe(false)
  })

  // The editor asks for every loose row on load and on each focus after a library changed, and
  // a realpath of a file on a sleeping NAS can take seconds. Resolved synchronously on the main
  // process for each row, the whole window froze meanwhile: the asked file is resolved without
  // blocking it, and every library matches it by that answer.
  it('resolves each asked file without blocking the main process', async () => {
    const realPath = vi.fn(async (p: string) => {
      await new Promise((resume) => setTimeout(resume, 1))
      return `/real${p}`
    })
    const seen: string[] = []
    FILE_USE.open.mockImplementation(
      (_libraries: object, options?: { realPath?: (p: string) => string }) =>
        vi.fn(async (p: string) => {
          seen.push(options?.realPath?.(p) ?? p)
          return false
        }),
    )
    try {
      const paths = Array.from({ length: 50 }, (_, i) => `/m/nas-${i}.aiff`)
      const answers = await Promise.all(
        paths.map((path) => librariesHolding(path, { ...fresh(), realPath })),
      )
      expect(answers.every((answer) => answer === false)).toBe(true)
      expect([...seen].sort()).toEqual(paths.map((p) => `/real${p}`).sort())
    } finally {
      FILE_USE.open.mockImplementation((_libraries: object, _options?: object) => FILE_USE.check)
    }
  })

  // Each file a library is read from tells a read kept for earlier tracks from one the DJ has
  // changed since: one left out of the stamp keeps answering from the library before the
  // change, and a file just added there reads as loose.
  async function readsAfter(
    change: () => void,
    deps: Parameters<typeof librariesHolding>[1],
  ): Promise<number> {
    FILE_USE.open.mockClear()
    await librariesHolding('/m/a.aiff', deps)
    change()
    await librariesHolding('/m/b.aiff', deps)
    return FILE_USE.open.mock.calls.length
  }
  const grow = (file: string) => writeFileSync(file, `${'x'.repeat(statSync(file).size + 1)}`)

  // Two collections that are both missing stamp alike ('none'): the read kept for one must
  // not answer for the other the DJ points Surco at.
  it('reads again when the libraries are somewhere else, even with files that stamp alike', async () => {
    FILE_USE.open.mockClear()
    const at = (nml: string) => ({ ...deps, traktorRead: () => join(tmpdir(), nml) })
    await librariesHolding('/m/a.aiff', at('surco-missing-one.nml'))
    await librariesHolding('/m/a.aiff', at('surco-missing-two.nml'))
    expect(FILE_USE.open).toHaveBeenCalledTimes(2)
  })

  it('reads VirtualDJ again when one of its lists changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-holding-vdj-'))
    mkdirSync(join(dir, 'MyLists', 'Sets'), { recursive: true })
    const list = join(dir, 'MyLists', 'Sets', 'Friday.vdjfolder')
    writeFileSync(list, '<VirtualFolder />')
    const deps = {
      traktorRead: () => '',
      rootLibraries: () => ({ serato: [], virtualdj: [{ dir, root: '/' }] }),
    }
    expect(await readsAfter(() => grow(list), deps)).toBe(2)
  })

  it('reads Serato again when its database changes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-holding-serato-'))
    const database = join(dir, 'database V2')
    writeFileSync(database, 'v')
    const deps = {
      traktorRead: () => '',
      rootLibraries: () => ({ serato: [{ dir, root: '/' }], virtualdj: [] }),
    }
    expect(await readsAfter(() => grow(database), deps)).toBe(2)
  })

  // rekordbox writes a new track to master.db-wal and leaves master.db as it was until a
  // checkpoint.
  it('reads rekordbox again when its journal appears', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-holding-rekordbox-'))
    const before = RB.path
    RB.path = join(dir, 'master.db')
    writeFileSync(RB.path, 'db')
    const deps = { traktorRead: () => '', rootLibraries: () => ({ serato: [], virtualdj: [] }) }
    try {
      expect(await readsAfter(() => writeFileSync(`${RB.path}-wal`, 'row'), deps)).toBe(2)
    } finally {
      RB.path = before
    }
  })

  // A library file that is not there (a Serato folder with no database yet) is a state like
  // any other: it reads as such until it appears. Taken as unknown, every track of a batch
  // read every library again, and the first tracks of a run each started a read of their own.
  it('reads once while a library file is missing, the first tracks of a run included', async () => {
    FILE_USE.open.mockClear()
    const missing = { ...deps, traktorRead: () => join(tmpdir(), 'surco-no-such.nml') }
    await Promise.all([
      librariesHolding('/m/a.aiff', missing),
      librariesHolding('/m/b.aiff', missing),
    ])
    await librariesHolding('/m/c.aiff', missing)
    expect(FILE_USE.open).toHaveBeenCalledTimes(1)
  })

  // A library file that can't even be looked at gives nothing to tell a later change by:
  // keeping its read would answer from it for the rest of the session.
  it('reads again every time while a library file cannot be looked at', async () => {
    FILE_USE.open.mockClear()
    const dir = await mkdtemp(join(tmpdir(), 'surco-unreadable-'))
    const blocked = { ...deps, traktorRead: () => join(dir, 'not-a-dir.nml', 'collection.nml') }
    writeFileSync(join(dir, 'not-a-dir.nml'), '')
    await librariesHolding('/m/a.aiff', blocked)
    await librariesHolding('/m/b.aiff', blocked)
    expect(FILE_USE.open).toHaveBeenCalledTimes(2)
  })

  // Every track of a burst waits on the same read, so once it lands they all ran their lookup
  // in one go (realpath and the name index of each library per track): over 100 ms of main
  // blocked for a thousand tracks. They take turns with the rest of the main process instead.
  it('lets the main process run between the lookups of a burst', async () => {
    let done = 0
    let doneWhenMainRan: number | undefined
    FILE_USE.check.mockImplementation(async () => {
      if (doneWhenMainRan === undefined && done === 0)
        setImmediate(() => {
          doneWhenMainRan = done
        })
      const until = performance.now() + 1
      while (performance.now() < until) {}
      done += 1
      return false
    })
    try {
      const burst = { ...deps, traktorRead: () => '/t/turns.nml' }
      await Promise.all(
        Array.from({ length: 300 }, (_, i) => librariesHolding(`/m/turn-${i}.aiff`, burst)),
      )
      expect(done).toBe(300)
      expect(doneWhenMainRan).toBeLessThan(100)
    } finally {
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  // Working out where the libraries are can fail too (a volume that vanishes mid-listing):
  // that is a library that could not be checked, never a check that throws at its caller.
  it('says a file is unverified when the libraries cannot be located', async () => {
    const lost = {
      traktorRead: () => '',
      rootLibraries: () => {
        throw new Error('EIO: /Volumes')
      },
    }
    expect(await librariesHolding('/m/a.aiff', lost)).toBe('unverified')
  })

  // Review Focus 2: a library that cannot be read (rekordbox without its key, an NML that
  // does not parse) may still list the file, so the file stays where it is.
  it('says the file is held when a library cannot be read', async () => {
    FILE_USE.check.mockImplementation(async () => {
      throw new Error('file is not a database')
    })
    try {
      expect(await librariesHolding('/m/a.aiff', fresh())).toBe('unverified')
    } finally {
      FILE_USE.check.mockImplementation(async () => false)
    }
  })
})

describe('librariesKeepingOriginal', () => {
  it('asks only the libraries Surco found but may not write to, one at a time, and names those holding the file', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: false, syncTraktor: false })
    FILE_USE.open.mockClear()
    FILE_USE.check.mockImplementation(async () => true)
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '/t/collection.nml',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
      })

      expect(held).toEqual(['rekordbox', 'traktor'])
      expect(FILE_USE.open).toHaveBeenCalledWith(
        { rekordbox: '/c/master.db', engine: '', traktor: '', serato: [], virtualdj: [] },
        expect.anything(),
      )
      expect(FILE_USE.open).toHaveBeenCalledWith(
        { rekordbox: '', engine: '', traktor: '/t/collection.nml', serato: [], virtualdj: [] },
        expect.anything(),
      )
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('keeps the original for Traktor when its collection already has an entry under the new name, since Traktor then leaves the old entry where it was', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.open.mockClear()
    FILE_USE.check.mockImplementation(async () => true)
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '/t/collection.nml',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
      })

      expect(held).toEqual(['traktor'])
      expect(FILE_USE.check).toHaveBeenCalledWith('/m/a.mp3')
      expect(FILE_USE.check).toHaveBeenCalledWith('/m/b.mp3')
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  // An open program gets its repoint only once it closes. Retired before that, the file it
  // is playing is gone from under it while the DJ uses it.
  it('keeps the original for a synced program that lists it and is open, since its repoint waits', async () => {
    FILE_USE.check.mockImplementation(async (path: string) => path === '/m/a.mp3')
    try {
      const open = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
        isRunning: async (program) => program === 'rekordbox',
      })
      const closed = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
        isRunning: async () => false,
      })

      expect(open).toEqual(['rekordbox'])
      expect(closed).toEqual([])
    } finally {
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  // Traktor follows a conversion only in the source's own folder (the patch's newFile): into
  // another folder its entry stays on the source, which then must not be removed. The rename in
  // the same folder, the in-place retire's case, still follows.
  it('keeps the original for a synced Traktor when the new file is in another folder', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockImplementation(async (path: string) => path === '/in/a.ogg')
    try {
      const deps = {
        traktorRead: () => '/t/collection.nml',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
        isRunning: async () => false,
      }
      expect(await librariesKeepingOriginal('/in/a.ogg', '/out/a.aiff', deps)).toEqual(['traktor'])
      expect(await librariesKeepingOriginal('/in/a.ogg', '/in/a.aiff', deps)).toEqual([])
      // An open Traktor already counts through its waiting repoint: named once, since the
      // notice prints every name it is given.
      const open = { ...deps, isRunning: async (program: string) => program === 'traktor' }
      expect(await librariesKeepingOriginal('/in/a.ogg', '/out/a.aiff', open)).toEqual(['traktor'])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('lets a synced Traktor follow the rename when no entry holds the new name', async () => {
    const before = { ...SETTINGS }
    Object.assign(SETTINGS, { syncRekordbox: true, syncTraktor: true })
    FILE_USE.check.mockImplementation(async (path: string) => path === '/m/a.mp3')
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '/t/collection.nml',
        rootLibraries: () => ({ serato: [], virtualdj: [] }),
      })

      expect(held).toEqual([])
    } finally {
      Object.assign(SETTINGS, before)
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('keeps the original for Serato while its sync is off, since Serato still plays it', async () => {
    const roots = [{ dir: '/Users/dj/Music/_Serato_', root: '/' }]
    FILE_USE.open.mockClear()
    FILE_USE.check.mockImplementation(async () => true)
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '',
        rootLibraries: () => ({ serato: roots, virtualdj: [] }),
      })

      expect(held).toContain('serato')
      expect(FILE_USE.open).toHaveBeenCalledWith(
        { rekordbox: '', engine: '', traktor: '', serato: roots, virtualdj: [] },
        expect.anything(),
      )
    } finally {
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  // With Sync Serato on its queued repoint moves database V2 and the crates onto the new file,
  // so the original Serato lists is free to go, as for every other synced program. Read as
  // held, it stayed for good and the DJ was told Serato still played it after Serato moved.
  // Serato may let the file go only where that very move is queued and will land, read the
  // way the queue and the repoint read database V2: by exact path.
  describe('with Sync Serato on', () => {
    function seratoListing(paths: string[]): SeratoLibraryRoot[] {
      const dir = mkdtempSync(join(tmpdir(), 'surco-keep-serato-'))
      const vrsn = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))
      writeFileSync(
        join(dir, 'database V2'),
        concat([vrsn, ...paths.map((path) => track({ ttyp: 'mp3', pfil: path.slice(1) }))]),
      )
      return [{ dir, root: '/' }]
    }
    const keeps = (
      path: string,
      target: string,
      roots: SeratoLibraryRoot[],
      options: { running?: boolean; seratoStays?: boolean } = {},
    ) =>
      librariesKeepingOriginal(
        path,
        target,
        {
          traktorRead: () => '',
          rootLibraries: () => ({ serato: roots, virtualdj: [] }),
          isRunning: async (program) => program === 'serato' && options.running === true,
        },
        options.seratoStays,
      )
    beforeEach(() => {
      Object.assign(SETTINGS, { syncSerato: true })
      FILE_USE.check.mockImplementation(async () => true)
    })
    afterEach(() => {
      Object.assign(SETTINGS, { syncSerato: false })
      FILE_USE.check.mockImplementation(async () => false)
    })

    it('lets the original go for a closed Serato, since its queued repoint moves it to the new file', async () => {
      expect(await keeps('/m/a.mp3', '/m/a.flac', seratoListing(['/m/a.mp3']))).toEqual([])
    })

    it('keeps the original for an open Serato, since its repoint waits until it closes and it plays the original until then', async () => {
      const roots = seratoListing(['/m/a.mp3'])
      expect(await keeps('/m/a.mp3', '/m/a.flac', roots, { running: true })).toEqual(['serato'])
    })

    // Cues the new file could not carry, or a replacement whose move goes from the file it
    // replaces: no move is queued off this path, and Serato loses the track if it goes.
    it('keeps the original when the caller knows no Serato move comes from it', async () => {
      const roots = seratoListing(['/m/a.mp3'])
      expect(await keeps('/m/a.mp3', '/m/a.flac', roots, { seratoStays: true })).toEqual(['serato'])
    })

    // The queue moves only an entry it finds by exact path. Listed in another case or through a
    // link, Serato still plays the file and nothing would move it.
    it('keeps the original Serato lists under another spelling, which no queued move would follow', async () => {
      expect(await keeps('/m/a.mp3', '/m/a.flac', seratoListing(['/m/A.mp3']))).toEqual(['serato'])
    })

    // The move rewrites only the rows that spell the file exactly as the conversion does, so a
    // second entry or a crate row in another case would be left on a file already in Copias.
    it('keeps the original when Serato also names it another way the exact move would not rewrite', async () => {
      const crateOf = (rows: string[]) =>
        concat([
          frame('vrsn', utf16be('1.0/Serato ScratchLive Crate')),
          ...rows.map((row) => frame('otrk', frame('ptrk', utf16be(row)))),
        ])
      const crated = seratoListing(['/m/a.mp3'])
      mkdirSync(join(crated[0].dir, 'Subcrates'))
      writeFileSync(join(crated[0].dir, 'Subcrates', 'Set.crate'), crateOf(['m/A.mp3']))
      expect(await keeps('/m/a.mp3', '/m/a.flac', crated)).toEqual(['serato'])
      const twice = seratoListing(['/m/a.mp3', '/m/A.mp3'])
      expect(await keeps('/m/a.mp3', '/m/a.flac', twice)).toEqual(['serato'])
      const exact = seratoListing(['/m/a.mp3'])
      mkdirSync(join(exact[0].dir, 'Subcrates'))
      writeFileSync(join(exact[0].dir, 'Subcrates', 'Set.crate'), crateOf(['m/a.mp3']))
      expect(await keeps('/m/a.mp3', '/m/a.flac', exact)).toEqual([])
    })

    it('keeps the original when database V2 cannot be read, since the queue could not move it either', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'surco-keep-serato-unreadable-'))
      mkdirSync(join(dir, 'database V2'))
      expect(await keeps('/m/a.mp3', '/m/a.flac', [{ dir, root: '/' }])).toEqual(['serato'])
    })

    // repointSerato walks every crate of the library and refuses the whole apply when one is
    // cut short, so the move this retire counts on would never land and Serato would be left
    // pointing at a file already in Copias.
    it('keeps the original when a Serato crate is cut short, since the queue could not move it', async () => {
      const roots = seratoListing(['/m/a.mp3'])
      const crate = concat([
        frame('vrsn', utf16be('1.0/Serato ScratchLive Crate')),
        frame('otrk', frame('ptrk', utf16be('m/other.mp3'))),
      ])
      mkdirSync(join(roots[0].dir, 'Subcrates'))
      writeFileSync(join(roots[0].dir, 'Subcrates', 'Cut.crate'), crate.subarray(0, -3))
      expect(await keeps('/m/a.mp3', '/m/a.flac', roots)).toEqual(['serato'])
    })

    // The apply is one for every library, so a crate cut short on another drive stops this
    // move too.
    it('keeps the original when a crate of another Serato library is cut short', async () => {
      const home = seratoListing(['/m/a.mp3'])
      const drive = seratoListing([])[0].dir
      mkdirSync(join(drive, 'Subcrates'))
      writeFileSync(
        join(drive, 'Subcrates', 'Cut.crate'),
        frame('otrk', frame('ptrk', utf16be('x.mp3'))).subarray(0, -3),
      )
      const roots = [...home, { dir: drive, root: '/Volumes/Other' }]
      expect(await keeps('/m/a.mp3', '/m/a.flac', roots)).toEqual(['serato'])
    })

    // The repoint writes no move onto a path Serato already lists, nor onto another drive.
    it('keeps the original when the repoint would refuse the move', async () => {
      const roots = seratoListing(['/m/a.mp3', '/m/a.flac'])
      expect(await keeps('/m/a.mp3', '/m/a.flac', roots)).toEqual(['serato'])
      const home = seratoListing(['/m/b.mp3'])
      expect(await keeps('/m/b.mp3', '/Volumes/Other/b.flac', home)).toEqual(['serato'])
      const drive = [...home, { dir: seratoListing([])[0].dir, root: '/Volumes/Other' }]
      expect(await keeps('/m/b.mp3', '/Volumes/Other/b.flac', drive)).toEqual(['serato'])
      expect(await keeps('/Volumes/Other/c.mp3', '/Volumes/Other/c.flac', home)).toEqual(['serato'])
    })
  })

  it('keeps the original for VirtualDJ while its sync is off, since VirtualDJ still plays it', async () => {
    FILE_USE.open.mockClear()
    FILE_USE.check.mockImplementation(async () => true)
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '',
        rootLibraries: () => ({
          serato: [],
          virtualdj: [{ dir: '/Users/dj/VirtualDJ', root: '/' }],
        }),
      })

      expect(held).toEqual(['virtualdj'])
      expect(FILE_USE.open).toHaveBeenCalledWith(
        {
          rekordbox: '',
          engine: '',
          traktor: '',
          serato: [],
          virtualdj: [{ dir: '/Users/dj/VirtualDJ', root: '/' }],
        },
        expect.anything(),
      )
    } finally {
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('lets the original go for VirtualDJ with its sync on, since its song follows the new file', async () => {
    FILE_USE.open.mockClear()
    FILE_USE.check.mockImplementation(async () => true)
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
        traktorRead: () => '',
        rootLibraries: () => ({
          serato: [],
          virtualdj: [{ dir: '/Users/dj/VirtualDJ', root: '/' }],
        }),
      })
      expect(held).toEqual([])
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
      FILE_USE.check.mockImplementation(async () => false)
    }
  })

  it('keeps the original for VirtualDJ with its sync on when its song cannot follow to another disk or onto a song already there', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-keep-virtualdj-'))
    const dir = join(base, 'VirtualDJ')
    const volume = join(base, 'Volumes', 'Public')
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(volume, 'VirtualDJ'), { recursive: true })
    const song = (p: string) =>
      ` <Song FilePath="${p}" FileSize="3" Flag="268435456">\r\n </Song>\r\n`
    const db = (songs: string[]) =>
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n${songs.map(song).join('')}</VirtualDJ_Database>\r\n`
    writeFileSync(join(dir, 'database.xml'), db(['/m/a.mp3', '/m/taken.flac']))
    writeFileSync(join(volume, 'VirtualDJ', 'database.xml'), db(['D:/x.mp3']))
    const roots = [
      { dir, root: '/' },
      { dir: join(volume, 'VirtualDJ'), root: volume },
    ]
    const keeps = (path: string, target: string) =>
      librariesKeepingOriginal(path, target, {
        traktorRead: () => '',
        rootLibraries: () => ({ serato: [], virtualdj: roots }),
      })
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      expect(await keeps('/m/a.mp3', join(volume, 'a.flac'))).toEqual(['virtualdj'])
      expect(await keeps(join(volume, 'x.mp3'), '/m/x.flac')).toEqual(['virtualdj'])
      expect(await keeps('/m/a.mp3', '/m/taken.flac')).toEqual(['virtualdj'])
      expect(await keeps('/m/a.mp3', '/Volumes/Nuevo/a.flac')).toEqual(['virtualdj'])
      expect(await keeps('/m/a.mp3', '/m/a.flac')).toEqual([])
      expect(await keeps('/m/other.mp3', join(volume, 'other.flac'))).toEqual([])
      mkdirSync(join(dir, 'MyLists'))
      writeFileSync(
        join(dir, 'MyLists', 'Lista.vdjfolder'),
        '<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualFolder noDuplicates="no">\r\n\t<song path="/m/listed.mp3" size="3" idx="0" />\r\n</VirtualFolder>\r\n',
      )
      expect(await keeps('/m/listed.mp3', join(volume, 'listed.flac'))).toEqual([])
      expect(await keeps('/m/listed.mp3', '/m/taken.flac')).toEqual([])
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  })

  it('keeps the original for VirtualDJ when the converted file has a length VirtualDJ cannot take, as the move would refuse it', async () => {
    const base = mkdtempSync(join(tmpdir(), 'surco-keep-virtualdj-length-'))
    const dir = join(base, 'VirtualDJ')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'database.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n <Song FilePath="/m/a.mp3" FileSize="3" Flag="268435456">\r\n </Song>\r\n</VirtualDJ_Database>\r\n`,
    )
    const keeps = (path: string, length: number | undefined) =>
      librariesKeepingOriginal(path, '/m/a.flac', {
        traktorRead: () => '',
        rootLibraries: () => ({ serato: [], virtualdj: [{ dir, root: '/' }] }),
        lengthOf: async () => length,
      })
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      expect(await keeps('/m/a.mp3', Number.NaN)).toEqual(['virtualdj'])
      expect(await keeps('/m/a.mp3', -1)).toEqual(['virtualdj'])
      expect(await keeps('/m/a.mp3', 300)).toEqual([])
      expect(await keeps('/m/a.mp3', undefined)).toEqual([])
      expect(await keeps('/m/other.mp3', Number.NaN)).toEqual([])
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  })

  it('asks nothing of a library whose sync is on, since it follows the rename itself', async () => {
    FILE_USE.open.mockClear()
    const held = await librariesKeepingOriginal('/m/a.mp3', '/m/b.mp3', {
      traktorRead: () => '',
      rootLibraries: () => ({ serato: [], virtualdj: [] }),
    })

    expect(held).toEqual([])
    expect(FILE_USE.open).not.toHaveBeenCalled()
  })
})

// A replace asked for by the DJ with only Add to Traktor on still has to write the move,
// otherwise the old entry is left on a file Surco is about to retire and loses its cues
// and playlists. That permission is the conversion run's alone: every other Traktor write
// (review renames, duplicate repoints, cue repairs) is Sync Traktor's, and a DJ who left it
// off must find none of them in the collection. With both toggles off nothing is written.
describe('Traktor writes with only Add to Traktor on', () => {
  const relocating = {
    volume: 'HD',
    dir: '/:m/:',
    file: 'old.mp3',
    relocates: true as const,
    outputVolume: 'HD',
    outputDir: '/:m/:',
    outputFile: 'new.flac',
  }
  const traktorQueue = () => ({
    enqueue: vi.fn(),
    applyQuietly: vi.fn(),
    state: () => ({ tracks: 0, changes: 0, items: [] }),
  })
  async function addOnly(run: () => Promise<void>, found = true) {
    Object.assign(SETTINGS, {
      syncTraktor: false,
      addToTraktor: true,
      traktorNmlPath: '/c/collection.nml',
    })
    STATUS.traktor = { enabled: false, found }
    EFFECTS.length = 0
    try {
      await run()
    } finally {
      Object.assign(SETTINGS, { syncTraktor: false, addToTraktor: false, traktorNmlPath: '' })
      STATUS.traktor = { enabled: false, found: false }
    }
  }

  it('writes the move a replace recorded', async () => {
    await addOnly(async () => {
      beginNmlBatch()
      recordNmlPatch(relocating)
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      expect(EFFECTS).toContain('traktor sync')
    })
  })

  it('drops what a conversion recorded while Sync Traktor was still on, keeping only moves', async () => {
    await addOnly(async () => {
      beginNmlBatch()
      recordNmlPatch({
        volume: 'HD',
        dir: '/:m/:',
        file: 'a.mp3',
        tags: { title: { from: 'a', to: 'b' } },
      })
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      expect(EFFECTS).not.toContain('traktor sync')
    })
  })

  // A move that never reached the collection must not read as Traktor having nothing to
  // do, or the check lets the old file go while the entry still points at it.
  it('says Traktor failed when the collection is missing, instead of off', async () => {
    await addOnly(async () => {
      beginNmlBatch()
      recordNmlPatch(relocating)
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      expect(outcome.traktor).toBe('failed')
    }, false)
  })

  it('holds the move for when the collection drive is back', async () => {
    await addOnly(async () => {
      Object.assign(SETTINGS, { traktorNmlPath: '/Volumes/Surco Desconectado/collection.nml' })
      beginNmlBatch()
      recordNmlPatch(relocating)
      const traktor = traktorQueue()
      const outcome = await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
        traktor,
      })
      expect(traktor.enqueue).toHaveBeenCalledWith(
        [],
        [expect.objectContaining({ patch: expect.objectContaining({ relocates: true }) })],
      )
      expect(outcome.traktor).toBe('queued')
    }, false)
  })

  it('writes nothing once Add to Traktor is off too', async () => {
    await addOnly(async () => {
      Object.assign(SETTINGS, { addToTraktor: false })
      beginNmlBatch()
      recordNmlPatch(relocating)
      await flushConversionBatch(host(), sessions, {
        rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
      })
      expect(EFFECTS).not.toContain('traktor sync')
    })
  })

  it("never writes a review rename, since renames are Sync Traktor's to send", async () => {
    await addOnly(async () => {
      const traktor = traktorQueue()
      const update = [{ path: '/m/a.flac', fields: { title: { from: 'a', to: 'b' } } }]
      const result = await syncTagsInLibraries(
        update,
        host(),
        sessions,
        vi.fn(),
        undefined,
        undefined,
        traktor,
      )
      expect(EFFECTS).not.toContain('traktor sync')
      expect(traktor.enqueue).not.toHaveBeenCalled()
      expect(result.traktor).toEqual({ outcome: 'nothing' })
    })
  })

  it('leaves the shared Traktor permission closed for every other write', async () => {
    await addOnly(async () => {
      expect(traktorFlushDeps(host(), sessions.traktor).traktorNmlPath).toBe('')
    })
  })

  it('writes nothing when the collection is not found', () => {
    Object.assign(SETTINGS, {
      syncTraktor: false,
      addToTraktor: true,
      traktorNmlPath: '/c/collection.nml',
    })
    STATUS.traktor = { enabled: true, found: false }
    try {
      expect(traktorFlushDeps(recordingHost().libraryHost, sessions.traktor).traktorNmlPath).toBe(
        '',
      )
    } finally {
      Object.assign(SETTINGS, { syncTraktor: false, addToTraktor: false, traktorNmlPath: '' })
      STATUS.traktor = { enabled: false, found: false }
    }
  })
})

// The Copias screen shows a program Surco never writes as "untouched", a hint that its
// copies cannot hold anything Surco did. Each Add toggle writes its library on its own
// (Traktor: added tracks and replace moves; rekordbox and VirtualDJ: queued adds; Engine
// DJ: tracks added to m.db), so calling it untouched would steer the DJ away from the copy
// that undoes those writes.
describe('libraryUntouched', () => {
  it.each([
    ['rekordbox', 'syncRekordbox', 'addToRekordbox'],
    ['engine', 'syncEngineDj', 'addToEngineDj'],
    ['traktor', 'syncTraktor', 'addToTraktor'],
    ['virtualdj', 'syncVirtualdj', 'addToVirtualdj'],
  ] as const)(
    'counts %s as written whenever its Sync or Add toggle is on',
    (program, sync, add) => {
      const saved = { ...SETTINGS }
      try {
        for (const [synced, added, untouched] of [
          [false, false, true],
          [true, false, false],
          [false, true, false],
          [true, true, false],
        ] as const) {
          Object.assign(SETTINGS, { [sync]: synced, [add]: added })
          expect(libraryUntouched(program)).toBe(untouched)
        }
      } finally {
        Object.assign(SETTINGS, saved)
      }
    },
  )
})

// Without the probe the moved row keeps the replaced file's bitrate, depth, rate and length:
// the 23/11 test on a copy of a real collection showed an AIFF at the MP3's 320 kbps.
describe('repointRekordbox', () => {
  it("hands the rekordbox write a probe to read the new file's technical columns", async () => {
    WRITERS.repointTracks.mockClear()
    await repointRekordbox(
      '/c/master.db',
      [{ from: '/m/a.mp3', to: '/m/a.aiff' }],
      { rekordbox: { ensure: async () => {} } } as never,
      { add: () => {} },
    )

    const call = WRITERS.repointTracks.mock.calls[0] as unknown[]
    const batch = call[2] as { probe?: { properties: unknown } }
    expect(batch?.probe?.properties).toBe(probeProperties)
  })

  const cue = { id: 'c1', ms: 9710, kind: 1, color: null }

  // rekordbox analyses another master on its next launch and draws a grid of its own. Each
  // row has to wait in the provisional list with the cues this write left, or nothing
  // settles them on that grid and they stay a few ms off the beat the DJ set them on. The
  // cues the DJ set off the old grid go with it, or the new grid would snap them too.
  it('leaves each row of another master waiting for rekordbox to draw its grid', async () => {
    WRITERS.repointTracks.mockResolvedValueOnce([
      {
        written: true,
        id: '7',
        ids: ['7', '8'],
        settleOnGrid: {
          '7': { wanted: [cue] },
          '8': { wanted: [{ ...cue, id: 'c2' }], free: ['c3'] },
        },
      },
    ] as never)
    const provisional = { add: vi.fn() }
    await repointRekordbox(
      '/c/master.db',
      [{ from: '/m/World of Dreams.mp3', to: '/m/World of Dreams.aiff', snapToGrid: true }],
      { rekordbox: { ensure: async () => {} } } as never,
      provisional,
    )

    expect(provisional.add.mock.calls).toEqual([
      [{ contentId: '7', label: 'World of Dreams', wanted: [cue] }],
      [{ contentId: '8', label: 'World of Dreams', wanted: [{ ...cue, id: 'c2' }], free: ['c3'] }],
    ])
  })

  // A row on the same master keeps the grid its cues were set on: watching it would only
  // queue moves rekordbox never asked for.
  it('leaves nothing waiting for a row that does not settle on the grid', async () => {
    WRITERS.repointTracks.mockResolvedValueOnce([{ written: true, id: '7' }] as never)
    const provisional = { add: vi.fn() }
    await repointRekordbox(
      '/c/master.db',
      [{ from: '/m/a.mp3', to: '/m/a.aiff' }],
      { rekordbox: { ensure: async () => {} } } as never,
      provisional,
    )

    expect(provisional.add).not.toHaveBeenCalled()
  })

  // A conversion run writes rekordbox straight away when it is closed, without the queue:
  // that path has to leave the rows waiting too.
  it('leaves another master waiting when a conversion run writes rekordbox itself', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    WRITERS.repointTracks.mockResolvedValueOnce([
      { written: true, id: '7', settleOnGrid: { '7': { wanted: [cue] } } },
    ] as never)
    const provisional = { add: vi.fn() }
    await flushConversionBatch(host({ provisional }), sessions, {
      rekordbox: { enqueue: vi.fn(), applyQuietly: vi.fn() },
    })

    expect(provisional.add).toHaveBeenCalledWith({ contentId: '7', label: 'a', wanted: [cue] })
  })
})

describe('flushConversionBatch with a replacement a library did not follow', () => {
  const quiet = () => ({ enqueue: vi.fn(), applyQuietly: vi.fn() })
  async function replacing(run: () => Promise<void>) {
    Object.assign(REPOINTS[0], { replaced: true })
    try {
      await run()
    } finally {
      delete (REPOINTS[0] as Record<string, unknown>).replaced
    }
  }
  async function withEngine(run: () => Promise<void>) {
    Object.assign(SETTINGS, { syncEngineDj: true, engineLibraryDir: '/e/Engine Library' })
    STATUS.engine = { enabled: true, found: true }
    try {
      await run()
    } finally {
      Object.assign(SETTINGS, { syncEngineDj: false, engineLibraryDir: '' })
      STATUS.engine = { enabled: false, found: false }
    }
  }
  const virtualdjHome = (paths: string[]): VirtualdjRoot[] => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-flush-virtualdj-'))
    writeFileSync(
      join(dir, 'database.xml'),
      `<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n${paths.map((p) => ` <Song FilePath="${p}" FileSize="3" Flag="268435456">\r\n </Song>\r\n`).join('')}</VirtualDJ_Database>\r\n`,
    )
    return [{ dir, root: '/' }]
  }

  it.each(['no-match', 'ambiguous', 'output-missing'])(
    'names the new file rekordbox kept on the old one (%s), so To review never says its cues moved',
    async (reason) => {
      REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
      WRITERS.repointTracks.mockResolvedValueOnce([{ written: false, reason }] as never)
      await replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
        expect(outcome.stayed?.rekordbox).toEqual(['/m/a.flac'])
      })
    },
  )

  it('names the new file when rekordbox is not synced, since Add to rekordbox alone never moves the old entry', async () => {
    Object.assign(SETTINGS, { syncRekordbox: false, addToRekordbox: true })
    try {
      await replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
        expect(outcome.stayed?.rekordbox).toEqual(['/m/a.flac'])
      })
    } finally {
      Object.assign(SETTINGS, { syncRekordbox: true, addToRekordbox: false })
    }
  })

  it('names nothing for rekordbox once its entry moved', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    await replacing(async () => {
      const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
      expect(outcome.rekordbox).toBe('written')
      expect(outcome.stayed?.rekordbox).toBeUndefined()
    })
  })

  it('names nothing for rekordbox while its run waits in the queue, because the move can still land', async () => {
    await replacing(async () => {
      const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
      expect(outcome.rekordbox).toBe('queued')
      expect(outcome.stayed?.rekordbox).toBeUndefined()
    })
  })

  it('names nothing for rekordbox while the collection is held, because the held run moves it later', async () => {
    await replacing(async () => {
      const outcome = await flushConversionBatch(
        host({ held: (program) => (program === 'rekordbox' ? ON_HOLD : undefined) }),
        sessions,
        {
          rekordbox: quiet(),
        },
      )
      expect(outcome.rekordbox).toBe('queued')
      expect(outcome.stayed?.rekordbox).toBeUndefined()
    })
  })

  it('does not name a converted file that replaced nothing, since To review never listed it', async () => {
    REKORDBOX_PROCESS.isRekordboxRunning.mockResolvedValueOnce(false)
    WRITERS.repointTracks.mockResolvedValueOnce([{ written: false, reason: 'no-match' }] as never)
    const outcome = await flushConversionBatch(host(), sessions, { rekordbox: quiet() })
    expect(outcome.stayed?.rekordbox).toBeUndefined()
  })

  it('names the new file Engine DJ kept on the old one, so To review never says its cues moved', async () => {
    WRITERS.repointEngineTracks.mockResolvedValueOnce([
      { written: false, reason: 'no-match' },
    ] as never)
    await withEngine(() =>
      replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          engine: quiet(),
        })
        expect(outcome.stayed?.engine).toEqual(['/m/a.flac'])
      }),
    )
  })

  it('names nothing for Engine DJ once its entry moved', async () => {
    await withEngine(() =>
      replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          engine: quiet(),
        })
        expect(outcome.engine).toBe('written')
        expect(outcome.stayed?.engine).toBeUndefined()
      }),
    )
  })

  it('names nothing for Engine DJ while it is open and the run waits in its queue', async () => {
    ENGINE_PROCESS.isEngineDjRunning.mockResolvedValueOnce(true)
    await withEngine(() =>
      replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          engine: quiet(),
        })
        expect(outcome.engine).toBe('queued')
        expect(outcome.stayed?.engine).toBeUndefined()
      }),
    )
  })

  it('names the new file VirtualDJ never held, so a track Add to VirtualDJ only added is not shown as moved', async () => {
    const roots = virtualdjHome([])
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      await replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          virtualdj: { ...quiet(), roots: () => roots },
        })
        expect(outcome.stayed?.virtualdj).toEqual(['/m/a.flac'])
      })
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  })

  it('names nothing for VirtualDJ when it holds the old file, because the queued move lands it', async () => {
    const roots = virtualdjHome(['/m/a.mp3'])
    Object.assign(SETTINGS, { syncVirtualdj: true })
    try {
      await replacing(async () => {
        const outcome = await flushConversionBatch(host(), sessions, {
          rekordbox: quiet(),
          virtualdj: { ...quiet(), roots: () => roots },
        })
        expect(outcome.virtualdj).toBe('queued')
        expect(outcome.stayed?.virtualdj).toBeUndefined()
      })
    } finally {
      Object.assign(SETTINGS, { syncVirtualdj: false })
    }
  })
})

describe('queueLeftBehind', () => {
  const moved = { from: '/m/a.mp3', to: '/m/a.flac', replaced: true as const }
  const kept = { from: '/m/b.mp3', to: '/m/b.flac', replaced: true as const }

  it('names the new files a queued move could not land, so To review leaves the program out of them', () => {
    expect(
      queueLeftBehind([moved, kept], [{ written: true }, { written: false, reason: 'no-match' }]),
    ).toEqual(['/m/b.flac'])
  })

  it('names nothing while the program blocks the whole queue, because those moves stay queued', () => {
    expect(
      queueLeftBehind(
        [moved, kept],
        [
          { written: false, reason: 'rekordbox-running' },
          { written: false, reason: 'rekordbox-running' },
        ],
      ),
    ).toEqual([])
  })
})

describe('discardLeftBehind', () => {
  // A move the DJ discards from the queue never lands, so the program's entry stays on the
  // replaced file and To review must not say it moved there.
  it('names the new file of every replacement the discard drops, and nothing for a plain conversion', () => {
    expect(
      discardLeftBehind([
        { from: '/m/a.mp3', to: '/m/a.flac', replaced: true },
        { from: '/m/b.wav', to: '/m/b.flac' },
      ]),
    ).toEqual(['/m/a.flac'])
  })
})

// The editor asks again whether a library uses each loose row only when a library changed
// since its last answers: on every focus it compares this, a stat of each library's files.
describe('librariesStamp', () => {
  it('stays the same while the libraries are unchanged and moves once one changes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-stamp-'))
    const nml = join(dir, 'collection.nml')
    writeFileSync(nml, '<NML/>')
    const deps = {
      traktorRead: () => nml,
      rootLibraries: () => ({ serato: [], virtualdj: [] }),
    }
    const first = await librariesStamp(deps)
    expect(first).toBeDefined()
    expect(await librariesStamp(deps)).toBe(first)
    const later = new Date(Date.now() + 10_000)
    utimesSync(nml, later, later)
    expect(await librariesStamp(deps)).not.toBe(first)
  })

  // Looking for Serato and VirtualDJ on every disk waited on the main process: a sleeping NAS
  // froze the window each time it was brought forward.
  it('waits for the disks without blocking, and tells nothing when one never answers', async () => {
    const at = { traktorRead: () => '' }
    const found = async () => ({ serato: [], virtualdj: [] })
    expect(await librariesStamp({ ...at, rootLibraries: found })).toBeDefined()
    const silent = async () => Promise.reject(new Error('disk not answering: /Volumes/NAS'))
    expect(await librariesStamp({ ...at, rootLibraries: silent })).toBeUndefined()
    expect(await librariesHolding('/m/a.aiff', { ...at, rootLibraries: silent })).toBe('unverified')
  })
})
