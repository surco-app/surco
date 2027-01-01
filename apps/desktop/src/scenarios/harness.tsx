import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { access, mkdir, mkdtemp, rm, rmdir, stat, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { app } from 'electron'
import log from 'electron-log/main'
import type React from 'react'
import { useRef } from 'react'
import { expect } from 'vitest'
import { createActiveConversions } from '../main/activeConversions'
import { activity } from '../main/activity'
import { registerAppleMusicIpc } from '../main/appleMusicIpc'
import { loadLibraryCache } from '../main/appleMusicLibraryCache'
import * as appleMusic from '../main/applemusic'
import { registerAudioIpc, registerSplitSideIpc } from '../main/audioIpc'
import { convertAudioArgs } from '../main/convertAudioArgs'
import { hasCoverSource, prepareProcessedCover } from '../main/cover'
import { registerDamageIpc } from '../main/damageIpc'
import { damageDeps } from '../main/damageWiring'
import { replaceDuplicates } from '../main/duplicateReplace'
import { applyEngineCuesBatch } from '../main/engineCuesWrite'
import { addToEngineLibrary } from '../main/engineLibrary'
import { isEngineDjRunning } from '../main/engineProcess'
import { expandPaths } from '../main/expand'
import {
  convertAudio,
  probeAudio,
  probeDuration,
  readMeta,
  readTags,
  toNmlLocation,
} from '../main/ffmpeg'
import {
  engineRows,
  rekordboxRows,
  seratoRows,
  traktorRows,
  virtualdjRows,
} from '../main/heldMoveRows'
import { fileIdentity, isSameFile, looksLikeSameFile, removeRenamedOriginal } from '../main/inplace'
import {
  currentLibraryStatus,
  djLibrariesUse,
  duplicateLibraryDeps,
  flushConversionBatch,
  type LibraryHost,
  librariesHolding,
  librariesKeepingOriginal,
  rekordboxCollectionPath,
  removalLibraryDeps,
  repointEngineQueued,
  repointRekordbox,
  SYNC_BLOCKED_KEY,
  SYNC_ISSUE_PROGRAMS,
  syncTagsInLibraries,
  traktorWrite,
  usedByAnyLibrary,
} from '../main/libraryFlushes'
import { followingAll, librarySizeFollower } from '../main/librarySizeFollow'
import { serialLibraryFlush } from '../main/libraryTagSync'
import { registerListReviewIpc } from '../main/listReviewIpc'
import { listReviewDeps } from '../main/listReviewWiring'
import { createMediaAccess } from '../main/mediaAccess'
import { musicReviewLog } from '../main/musicReviewLog'
import { beginNmlBatch, nmlBatchOutputs, redirectNmlPatch } from '../main/nmlBatch'
import { configureBackupStore } from '../main/originalKeeper'
import { createOutputReservations } from '../main/outputReservations'
import { runProcessTrack } from '../main/processTrack'
import { trashRecoverably } from '../main/recoverableTrash'
import {
  attachPlaylists,
  beginRekordboxBatch,
  REPOINT_MOVES,
  redirectRekordboxRepoint,
  rekordboxBatchTargets,
  SERATO_MOVES,
  stackRepoint,
} from '../main/rekordboxBatch'
import { readNodeStamps } from '../main/rekordboxMasterXml'
import { applyRekordboxBatch } from '../main/rekordboxPlaylistWrite'
import { isRekordboxRunning } from '../main/rekordboxProcess'
import { createRekordboxQueue, type QueueApply, type RekordboxQueue } from '../main/rekordboxQueue'
import { stillWaiting } from '../main/rekordboxQueueWatch'
import { createSessionBackup } from '../main/rekordboxSessionBackup'
import { entryStillAt } from '../main/removeEverywhere'
import { applySeratoBatch } from '../main/seratoBatch'
import { seratoLibraryRoots } from '../main/seratoLibrary'
import { isSeratoRunning } from '../main/seratoProcess'
import { repointSerato } from '../main/seratoRepoint'
import { getSettings, recordConversion, recordStat, replaceSettings } from '../main/settings'
import { registerShellIpc } from '../main/shellIpc'
import { createStickyConflict, type StickyConflict } from '../main/stickyConflict'
import { createSurcoTrash, type SurcoTrash } from '../main/surcoTrash'
import { createTmpManifest } from '../main/tmpManifest'
import { applyTraktorBatch } from '../main/traktorCuesWrite'
import { bootVolumeName, syncCollection } from '../main/traktorNmlLibrary'
import {
  heldTraktorPaths,
  NML_MOVES,
  type QueuedNmlPatch,
  syncQueuedPatches,
} from '../main/traktorPatchQueue'
import { isTraktorRunning } from '../main/traktorProcess'
import { registerTrashIpc } from '../main/trashIpc'
import { checkFile, fileReaders } from '../main/verifyFile'
import { appVerifyRegistry, queueVerification, snapshotLibraries } from '../main/verifyIpc'
import {
  checkAppleMusic,
  fileLikeForMusic,
  musicHoldsFile,
  musicPathKey,
  musicReaders,
} from '../main/verifyMusic'
import type { FlushOutcome, TraktorWrite } from '../main/verifyRegistry'
import { withRecordedRun } from '../main/verifyRun'
import { applyVirtualdjBatch } from '../main/virtualdjBatch'
import { virtualdjLibraryRoots } from '../main/virtualdjLibrary'
import { isVirtualdjRunning } from '../main/virtualdjProcess'
import { repointVirtualdjTracks, virtualdjBitrateKbps } from '../main/virtualdjTrackWrite'
import { onWatchedFilesChanged } from '../main/watchedFiles'
import { dirRoots, FolderWatcher } from '../main/watcher'
import type { Api, CuesApi } from '../preload/api'
import { AlbumMatchRows } from '../renderer/src/components/AlbumMatchRows'
import { FindReplaceModal } from '../renderer/src/components/FindReplaceModal'
import { useAppleMusicFill } from '../renderer/src/hooks/useAppleMusicFill'
import { useBakedReport } from '../renderer/src/hooks/useBakedReport'
import { useConfirmFlows } from '../renderer/src/hooks/useConfirmFlows'
import { useLibraryVerdict } from '../renderer/src/hooks/useLibraryVerdict'
import {
  type MusicReview,
  pendingGroups,
  type ReviewFilter,
  useMusicReview,
} from '../renderer/src/hooks/useMusicReview'
import type { ConfirmModal } from '../renderer/src/hooks/useOverlays'
import { useQualityAnalysis } from '../renderer/src/hooks/useQualityAnalysis'
import { useRetireSuperseded } from '../renderer/src/hooks/useRetireSuperseded'
import { useTrackLibrary } from '../renderer/src/hooks/useTrackLibrary'
import { useTrackProcessing } from '../renderer/src/hooks/useTrackProcessing'
import { useTracksView } from '../renderer/src/hooks/useTracksView'
import { useVerificationUpdates } from '../renderer/src/hooks/useVerificationUpdates'
import { waveformOptions } from '../renderer/src/hooks/useWaveform'
import { removeAnalysisQueries } from '../renderer/src/lib/analysisQueries'
import {
  entryDurationSec,
  isAmbiguousCandidate,
  type ReplaceCandidate,
  type StaleLibraryCopy,
} from '../renderer/src/lib/appleMusicLibrary'
import { musicEntries } from '../renderer/src/lib/appleMusicSource'
import { onAppliesLater } from '../renderer/src/lib/appliesLater'
import { acceptReviewPatch } from '../renderer/src/lib/autoMatch'
import type { BatchOutcome, BatchSummary } from '../renderer/src/lib/batch'
import {
  type Destination,
  fromDestination,
  type SettingsDestination,
  toDestination,
} from '../renderer/src/lib/destination'
import {
  type LibraryCopyRef,
  pickLibraryCopy,
  replaceCopyPatch,
} from '../renderer/src/lib/libraryCopy'
import { librarySourceOf } from '../renderer/src/lib/librarySource'
import { listReviewEntries } from '../renderer/src/lib/listReviewEntries'
import { listReviewSource } from '../renderer/src/lib/listReviewSource'
import { pathKey } from '../renderer/src/lib/pathKey'
import { createQueryClient } from '../renderer/src/lib/queryClient'
import { LIBRARY_NAME } from '../renderer/src/lib/reviewLibraries'
import { musicSource, type ReviewSource } from '../renderer/src/lib/reviewSource'
import { SettingsProvider } from '../renderer/src/lib/settingsContext'
import { detectTrim } from '../renderer/src/lib/trim'
import { fakePrepare } from '../renderer/src/test/prepare'
import type { TrackItem } from '../renderer/src/types'
import { trashLimits } from '../shared/backupPolicy'
import { normalizeImportFields } from '../shared/defaults'
import type { DjApi } from '../shared/djApi'
import { DJ_PROGRAMS, type DjProgram, type WritableProgram } from '../shared/djProgram'
import { resolveJobFormat } from '../shared/format'
import { holdOf } from '../shared/recovery'
import { keepsOwnFormat } from '../shared/trackOrigin'
import type {
  FormatSetting,
  LibraryHold,
  ProcessJob,
  ProcessResult,
  RekordboxQueueState,
  Release,
  SearchResult,
  Settings,
  TrackMetadata,
} from '../shared/types'
import type { Verification, VerifyProgram } from '../shared/verification'
import { ipcHandlers } from './electronFake'
import '../renderer/src/i18n'

const PLENTY_OF_DISK = 500 * 1024 ** 3

export type ConflictChoice = 'overwrite' | 'keepBoth' | 'skip'

export interface ScenarioOptions {
  settings: Partial<Settings>
  destination?: SettingsDestination
  onConflict?: (outputName: string) => ConflictChoice
  // The box under the question, ticked: the first answer goes for the rest of the run.
  conflictForAll?: boolean
  verify?: boolean
  sabotage?: Sabotage
  realMusic?: boolean
  djAsk?: DjAsk
  // The files whose date the app remembers, which it takes as there without asking the disk.
  remembers?: (path: string) => boolean
  // An earlier write left Engine's library neither saved nor undone.
  engineOnHold?: true
}

export interface DjAsk {
  open: DjProgram[]
  close: (program: DjProgram) => void
}

// What a scenario does to a file or a library while or after Surco writes it and before the
// self-check reads it back, so the check has something real to catch.
export interface Sabotage {
  afterConvert?: (finalPath: string) => void | Promise<void>
  beforeMusicCheck?: () => void | Promise<void>
  // Right before the batch's libraries are written, for a sabotage that lands inside the write.
  beforeLibraryWrite?: () => void | Promise<void>
  beforeLibraryCheck?: () => void | Promise<void>
}

type QueueChecks = ReturnType<typeof queueVerification>

// The verify wiring of the boot running now, filled in once it is built.
interface Checks {
  current?: QueueChecks
  rekordboxWritten?: ReturnType<typeof appVerifyRegistry>['rekordboxWritten']
}

type Library = WritableProgram

interface VerifyWiring {
  registry: ReturnType<typeof appVerifyRegistry>
  checks: QueueChecks
  statuses: Map<string, Verification['status'][]>
  retries: Map<string, 'rerun-job' | 'rechecked'>
  inFlight: Set<Promise<unknown>>
}

const musicIsFake = (appleMusic as Record<string, unknown>).scenarioFake === true
const drivesMusic = (options: ScenarioOptions): boolean => musicIsFake || options.realMusic === true

// Main's DJ_PROCESSES, through the mocks each scenario sets.
const RUNNING: Record<DjProgram, () => Promise<boolean>> = {
  rekordbox: () => isRekordboxRunning(),
  traktor: () => isTraktorRunning(),
  engine: () => isEngineDjRunning(),
  serato: () => isSeratoRunning(),
  virtualdj: () => isVirtualdjRunning(),
}

// Main's pendingLibraryTargets (index.ts), over the queues of the boot running now.
let bootQueues: Queues | undefined
const queuesNow = (): Queues => {
  if (!bootQueues) throw new Error('scenario: main has no queues yet')
  return bootQueues
}
const pendingLibraryTargets = (): string[] =>
  bootQueues
    ? [
        ...(['rekordbox', 'engine', 'serato', 'virtualdj'] as const).flatMap((program) =>
          (bootQueues?.[program].queuedRepoints() ?? []).map((r) => r.to),
        ),
        ...heldTraktorPaths(bootQueues.traktor.queuedRepoints(), bootVolumeName()).values(),
        ...rekordboxBatchTargets(),
        ...nmlBatchOutputs(),
      ]
    : []

// Main's queuedMovesOf (index.ts), over a boot's queues.
export const queuedMovesIn = (queues: Queues, program: DjProgram): Map<string, string> =>
  program === 'traktor'
    ? heldTraktorPaths(queues.traktor.queuedRepoints(), bootVolumeName())
    : new Map(queues[program].queuedRepoints().map((r) => [r.from, r.to]))

// Main's libraryHoldsFile and musicHoldOf (index.ts), with Music asked only when the scenario
// drives it: the same tag read, made only once Music can match it, and the same limiter.
async function libraryHoldsFile(
  path: string,
  meta: TrackMetadata | undefined,
  askMusic: boolean,
  music: { run: typeof appleMusic.runOsascript; closed: appleMusic.ClosedMusicFacts['of'] },
  byFileName = false,
): Promise<LibraryHold> {
  const libraries = await librariesHolding(path, {
    traktorRead: traktorWritePath,
    rootLibraries,
    pending: pendingLibraryTargets,
  })
  if (libraries) return libraries
  if (!askMusic || process.platform !== 'darwin') return false
  return musicHoldOf(path, meta, music, byFileName)
}

async function musicHoldOf(
  path: string,
  meta: TrackMetadata | undefined,
  music: { run: typeof appleMusic.runOsascript; closed: appleMusic.ClosedMusicFacts['of'] },
  byFileName = false,
): Promise<LibraryHold> {
  const titles = async () => {
    const own = await readMeta(path)
    return [...new Set([meta?.title ?? '', own.tags.title].filter(Boolean))]
  }
  try {
    return await appleMusic.musicMayHoldFile(
      path,
      titles,
      music.closed(path),
      (script, options) => appleMusic.appleMusicLimiter.run(() => music.run(script, options)),
      musicPathKey,
      byFileName,
    )
  } catch {
    return 'unverified'
  }
}

// The saved library and the media folder as main reads them, the media folder from the Music
// the scenario drives.
const closedMusicFacts = () =>
  appleMusic.closedMusicFacts(loadLibraryCache, appleMusic.appleMusicMediaFolder)
const musicBatchRunner = appleMusic.batchMusicRunner()

const musicBatchFacts = closedMusicFacts()
const resetMusicBatch = () => {
  musicBatchRunner.reset()
  musicBatchFacts.reset()
}

function noMusic(): Promise<never> {
  return Promise.reject(new Error('scenario: this test did not load the Apple Music fake'))
}

const rendererListeners = new Map<string, Set<(...args: never[]) => void>>()
const sender = {
  send: (channel: string, ...args: unknown[]) => {
    for (const listener of rendererListeners.get(channel) ?? []) listener(...(args as never[]))
  },
  isDestroyed: () => false,
}
const mediaAccess = createMediaAccess()

export function listen(channel: string, listener: (...args: never[]) => void): () => void {
  const set = rendererListeners.get(channel) ?? new Set()
  rendererListeners.set(channel, set)
  set.add(listener)
  return () => set.delete(listener)
}

const mainInFlight = new Set<Promise<unknown>>()

export function invokeMain<T>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = ipcHandlers.get(channel)
  if (!handler) throw new Error(`scenario: main never registered ${channel}`)
  const call = Promise.resolve(handler({ sender }, ...(args as never[]))) as Promise<T>
  mainInFlight.add(call)
  const done = () => mainInFlight.delete(call)
  call.then(done, done)
  return call
}

export async function mainSettled(): Promise<void> {
  while (mainInFlight.size > 0) await Promise.allSettled([...mainInFlight])
}

function tmpManifest(): ReturnType<typeof createTmpManifest> {
  return createTmpManifest(join(app.getPath('userData'), 'pending-tmp.json'), {
    readFileSync: (p) => readFileSync(p, 'utf8'),
    writeFileSync,
    existsSync,
    renameSync,
    unlink,
    pathExists: (p) =>
      access(p).then(
        () => true,
        () => false,
      ),
  })
}

function processTrackInMain(
  job: ProcessJob,
  reservations: ReturnType<typeof createOutputReservations>,
  options: ScenarioOptions,
  errors: string[],
  appleMusicSends: string[],
  stickyConflict: StickyConflict,
  verify?: VerifyWiring,
): Promise<ProcessResult> {
  const manifest = tmpManifest()
  const withMusic = drivesMusic(options)
  return runProcessTrack(job, {
    settings: getSettings(),
    platform: process.platform,
    sendProgress: () => {},
    hasCoverSource,
    prepareProcessedCover,
    isPathReserved: reservations.isReserved,
    reservePath: reservations.reserve,
    releasePath: reservations.release,
    registerActiveConversion: () => {},
    unregisterActiveConversion: () => {},
    beginJob: () => {},
    endJob: () => {},
    trackTmp: manifest.track,
    untrackTmp: manifest.untrack,
    convertAudio: (...args) => {
      const s = getSettings()
      const output = args[1]
      const converting = convertAudio(
        ...convertAudioArgs(args, {
          quality: {
            mp3Quality: s.mp3Quality,
            bitDepth: s.outputBitDepth,
            sampleRate: s.outputSampleRate,
            flacCompression: s.flacCompression,
          },
          finderCovers: s.flacFinderCovers && process.platform === 'darwin',
          isCancelled: () => false,
        }),
      )
      const afterConvert = options.sabotage?.afterConvert
      return afterConvert
        ? converting.then(async (result) => {
            await afterConvert(output)
            return result
          })
        : converting
    },
    recordConversion,
    removeRenamedOriginal,
    addToAppleMusic: async (target, meta, coverPath) => {
      appleMusicSends.push(target)
      return withMusic
        ? appleMusic.addToAppleMusic(target, meta, coverPath)
        : `scenario-pid-${appleMusicSends.length}`
    },
    updateInAppleMusic: (pid, meta, coverPath) =>
      withMusic ? appleMusic.updateInAppleMusic(pid, meta, coverPath) : noMusic(),
    relinkAppleMusicEntry: (pid, path) =>
      withMusic ? appleMusic.relinkAppleMusicEntry(pid, path) : noMusic(),
    ...(withMusic && {
      findAppleMusicEntry: async (
        path: string,
        meta: TrackMetadata,
        launch?: boolean | 'ifHeld',
      ) => {
        const own = (await readTags(path)).title
        const titles = [...new Set([meta.title, own].filter(Boolean))]
        return appleMusic.musicEntryForFile(path, titles, launch !== false)
      },
      refreshAppleMusicEntry: (pid: string) => appleMusic.refreshAppleMusicEntry(pid),
      musicPlaysFile: (path: string) =>
        appleMusic.musicPlaysFile(
          path,
          (script, options) =>
            appleMusic.appleMusicLimiter.run(() => musicBatchRunner.run(script, options)),
          musicPathKey,
        ),
    }),
    librariesKeepingOriginal: (path, target, seratoStays) =>
      librariesKeepingOriginal(
        path,
        target,
        {
          traktorRead: traktorWritePath,
          rootLibraries,
          lengthOf: async (p) => (await probeDuration(p)) ?? undefined,
          isRunning: (program) => RUNNING[program](),
        },
        seratoStays,
      ),
    libraryHolds: (path, meta, askMusic) =>
      libraryHoldsFile(path, meta, withMusic && askMusic, {
        run: musicBatchRunner.run,
        closed: musicBatchFacts.of,
      }),
    isEngineDjRunning,
    engineHeld: () => queuesNow().engine.state().halted === true,
    addToEngineDj: (target, meta, coverPath, replaces) => {
      const s = getSettings()
      return addToEngineLibrary(
        s.engineLibraryDir,
        target,
        meta,
        coverPath,
        s.syncEngineDj ? replaces : undefined,
        (db) => sessions.engine.ensure(db),
      )
    },
    allowMedia: (path) => mediaAccess.allow(path),
    existsSync,
    isSameFile,
    looksLikeSameFile,
    fileIdentity,
    mkdir,
    mkdtemp,
    rm,
    rmdir,
    confirmConflict: async (outputName) => {
      if (!options.onConflict) {
        errors.push(`unexpected conflict prompt for ${outputName}`)
        return 'skip'
      }
      const { onConflict } = options
      return stickyConflict.resolve(async () => ({
        decision: onConflict(outputName),
        remember: options.conflictForAll === true,
      }))
    },
    appleMusicEntryLocation: (pid) =>
      withMusic ? appleMusic.appleMusicEntryLocation(pid) : noMusic(),
    appleMusicMediaFolder: async () => (withMusic ? appleMusic.appleMusicMediaFolder() : undefined),
    appleMusicEntry: (pid) => (withMusic ? appleMusic.appleMusicEntry(pid) : noMusic()),
    deleteAppleMusic: (pid, label) =>
      withMusic ? appleMusic.deleteFromAppleMusic(pid, label) : noMusic(),
    carryAppleMusicHistory: (fromPid, toPid, label) =>
      withMusic ? appleMusic.carryOverToAppleMusicCopy(fromPid, toPid, label) : noMusic(),
    markAppleMusicReplacing: async (pid, label, marked) =>
      withMusic
        ? appleMusic.appleMusicLimiter.run(() =>
            appleMusic.markAppleMusicReplacing(pid, label, marked),
          )
        : 'missing',
    appleMusicPlaylists: async (pid) =>
      withMusic
        ? appleMusic
            .readMusicEntryFacts(pid, undefined, { withPlaylists: true })
            .then((facts) => (facts === 'missing' ? [] : facts.playlists))
        : [],
    fileBytes: (path) =>
      stat(path).then(
        (s) => s.size,
        () => undefined,
      ),
    followLibrarySize: followLibrariesSize,
    attachPlaylists,
    verifyFile: (expect, signal) => checkFile(expect, fileReaders, { signal }),
    verifyMusic: async (expect, signal) => {
      await options.sabotage?.beforeMusicCheck?.()
      return withMusic
        ? checkAppleMusic(expect, musicReaders, { signal })
        : { place: 'appleMusic', state: 'ok', detail: { key: 'musicOneNoPlaylists' } }
    },
    redirectRepoint: (to, landed) => {
      redirectRekordboxRepoint(to, landed)
      return redirectNmlPatch(to, landed, toNmlLocation(landed))
    },
    ...(verify && {
      snapshotLibraries: (from: string) => {
        const s = getSettings()
        return snapshotLibraries(
          from,
          {
            rekordbox: s.syncRekordbox ? rekordboxCollectionPath() : '',
            engine: s.syncEngineDj ? engineLibraryPath() : '',
            virtualdj: s.syncVirtualdj ? virtualdjRoots() : [],
          },
          (p) => realpathSync(p),
        )
      },
      registerVerification: (entry) => verify.registry.register(withRecordedRun(entry)),
      realPath: (p: string) => realpathSync(p),
    }),
  })
}

const engineLibraryPath = (): string =>
  currentLibraryStatus().engine.found ? getSettings().engineLibraryDir : ''

const sessions = {
  rekordbox: createSessionBackup({}),
  traktor: createSessionBackup({}),
  engine: createSessionBackup({}),
  serato: createSessionBackup({}),
  virtualdj: createSessionBackup({}),
}

function libraryHost(errors: string[]): LibraryHost {
  return {
    ensureClosed: async (program) => {
      if (program === 'traktor') return !(await isTraktorRunning())
      if (program === 'rekordbox') return !(await isRekordboxRunning())
      if (!(await isEngineDjRunning())) return true
      errors.push('asked to close Engine DJ')
      return false
    },
    showBlockedDialog: (program) =>
      errors.push(`library sync blocked: ${SYNC_BLOCKED_KEY[program]}`),
    reportIssue: (program, issue) => {
      if (SYNC_ISSUE_PROGRAMS.has(program))
        errors.push(`${program}:sync-issue: ${JSON.stringify(issue)}`)
    },
    held: (program) => holdOf(queuesNow()[program].state()),
    hold: (program, broke) => queuesNow()[program].hold(broke),
    provisional: { add: () => {} },
    review: { add: () => {}, list: () => [] },
    rekordboxWitnessed: () => {},
  }
}

const WATCH_DEBOUNCE_MS = 500
const WATCH_SWEEP_MS = 1_000
let watcher: FolderWatcher | undefined
let djAsk: DjAsk | undefined
let stillOpen = new Set<DjProgram>()
let asked: DjProgram[][] = []
let announced: DjProgram[] = []
onAppliesLater((program) => announced.push(program))

// The IPC handlers are registered once, so the file follower reaches the Engine queue of
// whichever scenario is running, as index.ts's reaches the app's.
let engineQueueNow: RekordboxQueue | undefined
let virtualdjQueueNow: RekordboxQueue | undefined
let rekordboxApplyNow: () => Promise<QueueApply | 'threw'> = async () => ({ status: 'empty' })
let rekordboxRepointsNow: () => { from: string; to: string }[] = () => []
// The USB export's handlers are registered once too: they write and read the rekordbox queue
// of the scenario running.
export const rekordboxQueueNow = {
  applyNow: () => rekordboxApplyNow(),
  pendingPaths: () => new Map(rekordboxRepointsNow().map((r) => [r.from, r.to])),
}
const followEngineSize = librarySizeFollower({
  enabled: () => getSettings().syncEngineDj,
  enqueue: (ops, repoints) => engineQueueNow?.enqueue(ops, repoints),
  apply: () => {
    const queue = engineQueueNow
    if (queue) void serialLibraryFlush(() => queue.apply(async () => !(await isEngineDjRunning())))
  },
})
const followVirtualdjSize = librarySizeFollower({
  enabled: () => getSettings().syncVirtualdj,
  enqueue: (ops, repoints) => virtualdjQueueNow?.enqueue(ops, repoints),
  apply: () => {
    const queue = virtualdjQueueNow
    if (queue) void serialLibraryFlush(() => queue.apply(async () => !(await isVirtualdjRunning())))
  },
})
export const followLibrariesSize = followingAll(followEngineSize, followVirtualdjSize)

const NO_VOLUMES = join(app.getPath('userData'), 'no-volumes')

export const seratoRoots = () => seratoLibraryRoots(app.getPath('home'), [])
export const virtualdjRoots = () => {
  const dir = getSettings().virtualdjLibraryDir
  return dir ? virtualdjLibraryRoots(dir, NO_VOLUMES) : []
}
const rootLibraries = () => ({ serato: seratoRoots(), virtualdj: virtualdjRoots() })

function storeInMemory(saved: string | null = null) {
  let stored = saved
  return {
    read: () => stored,
    write: (text: string) => {
      stored = text
    },
    setAside: () => {
      stored = null
    },
  }
}

function engineQueueInMemory(checks: { current?: QueueChecks }, onHold?: boolean): RekordboxQueue {
  const collection = getSettings().engineLibraryDir
  const held = { version: 2, queues: [{ collection, repoints: [], ops: [], halted: true }] }
  return createRekordboxQueue({
    store: storeInMemory(onHold ? JSON.stringify(held) : null),
    collection: () => getSettings().engineLibraryDir,
    applyBatch: (libraryDir, ops, ensureClosed) =>
      applyEngineCuesBatch(libraryDir, ops, {
        ensureClosed,
        sessionBackup: (path) => sessions.engine.ensure(path),
      }),
    repoint: async (libraryDir, list) => {
      const results = await repointEngineQueued(libraryDir, list, sessions)
      checks.current?.repointed('engine', results)
      return results
    },
    moves: {
      ...REPOINT_MOVES,
      holds: (at, paths) => engineRows(at, paths, { realPath: (p: string) => realpathSync(p) }),
    },
    nodeStamps: async () => ({}),
    onChange: () => {},
    addsTracks: false,
    stack: stackRepoint,
  })
}

const traktorWritePath = (): string => {
  const path = getSettings().traktorNmlPath
  return path && existsSync(path) ? path : ''
}

function traktorQueueInMemory(checks: { current?: QueueChecks }): RekordboxQueue<QueuedNmlPatch> {
  return createRekordboxQueue<QueuedNmlPatch>({
    store: storeInMemory(),
    collection: traktorWritePath,
    configured: () => getSettings().traktorNmlPath,
    applyBatch: (nml, ops, ensureClosed) =>
      applyTraktorBatch(nml, ops, { ensureClosed, session: sessions.traktor }),
    repoint: async (nml, patches) => {
      let write: TraktorWrite = 'failed'
      const results = await syncQueuedPatches(
        nml,
        patches,
        async (path, list) => {
          const result = await syncCollection(path, list, sessions.traktor)
          write = traktorWrite(list, result)
          return result
        },
        bootVolumeName(),
      )
      checks.current?.repointed('traktor', results, write)
      return results
    },
    moves: { ...NML_MOVES, holds: traktorRows },
    nodeStamps: async () => ({}),
    onChange: () => {},
    addsTracks: false,
  })
}

const virtualdjLibraryDir = (): string => {
  const dir = getSettings().virtualdjLibraryDir
  return dir && existsSync(join(dir, 'database.xml')) ? dir : ''
}

function virtualdjQueueInMemory(checks: { current?: QueueChecks }): RekordboxQueue {
  const backupDir = join(app.getPath('userData'), 'virtualdj-backups')
  return createRekordboxQueue({
    store: storeInMemory(),
    collection: virtualdjLibraryDir,
    configured: () => getSettings().virtualdjLibraryDir,
    applyBatch: (_library, ops, ensureClosed, stillQueued) =>
      applyVirtualdjBatch(ops, {
        roots: virtualdjRoots,
        volumes: join(app.getPath('userData'), 'Volumes'),
        backupDir,
        ensureClosed,
        stillQueued,
        virtualdjOpen: isVirtualdjRunning,
      }),
    repoint: async (_library, list) => {
      const results = await repointVirtualdjTracks(list, {
        roots: virtualdjRoots,
        backupDir,
        virtualdjOpen: isVirtualdjRunning,
        lengthOf: async (path) => (await probeDuration(path)) ?? undefined,
        audioOf: async (path) => {
          const audio = await probeAudio(path)
          return {
            sampleRate: Number(audio.sampleRate) || undefined,
            bitrateKbps: virtualdjBitrateKbps(audio),
          }
        },
      })
      checks.current?.repointed('virtualdj', results)
      return results
    },
    moves: {
      ...REPOINT_MOVES,
      looksFirst: true,
      holds: (_, paths) => virtualdjRows(virtualdjRoots(), paths),
    },
    nodeStamps: async () => ({}),
    onChange: () => {},
    addsTracks: false,
    stack: stackRepoint,
  })
}

function seratoQueueInMemory(checks: { current?: QueueChecks }): RekordboxQueue {
  return createRekordboxQueue({
    store: storeInMemory(),
    collection: () => join(app.getPath('home'), 'Music', '_Serato_'),
    applyBatch: (_library, ops, ensureClosed, stillQueued) =>
      applySeratoBatch(ops, {
        roots: seratoRoots,
        volumes: join(app.getPath('userData'), 'Volumes'),
        backupDir: join(app.getPath('userData'), 'serato-backups'),
        ensureClosed,
        stillQueued,
        rewritten: followLibrariesSize,
        seratoOpen: isSeratoRunning,
      }),
    repoint: async (_library, list) => {
      const results = await repointSerato(list, {
        roots: seratoRoots,
        backupDir: join(app.getPath('userData'), 'serato-backups'),
        seratoOpen: isSeratoRunning,
      })
      checks.current?.repointed('serato', results)
      return results
    },
    moves: { ...SERATO_MOVES, holds: (_, paths) => seratoRows(seratoRoots(), paths) },
    nodeStamps: async () => ({}),
    onChange: () => {},
    addsTracks: false,
  })
}

const applySerato = (queues: Queues): Promise<QueueApply> =>
  serialLibraryFlush(() => queues.serato.apply(async () => !(await isSeratoRunning())))

// Main's Serato apply for a retry's move (programQueues.serato.applyQuietly), which tells the
// self-check how it went the way the writable programs' applies do.
function applySeratoQuietly(queues: Queues, verify: VerifyWiring): void {
  void tracked(
    verify.inFlight,
    applySerato(queues).then(
      (result) => verify.checks.settled('serato', result),
      () => verify.checks.settled('serato', 'threw'),
    ),
  )
}

function rekordboxQueueInMemory(checks: Checks): RekordboxQueue {
  return createRekordboxQueue({
    store: storeInMemory(),
    collection: rekordboxCollectionPath,
    configured: () => getSettings().rekordboxDbPath,
    applyBatch: (collectionPath, ops, ensureClosed, stillQueued) =>
      applyRekordboxBatch(collectionPath, ops, {
        ensureClosed,
        stillQueued,
        sessionBackup: (path) => sessions.rekordbox.ensure(path),
        realPath: (p: string) => realpathSync(p),
      }),
    repoint: async (collectionPath, list) => {
      const results = await repointRekordbox(collectionPath, list, sessions, {
        add: () => {},
      })
      checks.rekordboxWritten?.(list, results)
      checks.current?.repointed('rekordbox', results)
      return results
    },
    moves: {
      ...REPOINT_MOVES,
      looksFirst: true,
      holds: (at, paths) => rekordboxRows(at, paths, { realPath: (p: string) => realpathSync(p) }),
    },
    nodeStamps: async (collectionPath) => readNodeStamps(collectionPath),
    onChange: () => {},
  })
}

export interface Queues {
  rekordbox: RekordboxQueue
  engine: RekordboxQueue
  traktor: RekordboxQueue<QueuedNmlPatch>
  virtualdj: RekordboxQueue
  serato: RekordboxQueue
}

const libraryAt: Record<Library, () => string> = {
  rekordbox: rekordboxCollectionPath,
  engine: engineLibraryPath,
  traktor: traktorWritePath,
  virtualdj: virtualdjLibraryDir,
}

const programClosed: Record<Library, () => Promise<boolean>> = {
  rekordbox: async () => !(await isRekordboxRunning()),
  engine: async () => !(await isEngineDjRunning()),
  traktor: async () => !(await isTraktorRunning()),
  virtualdj: async () => !(await isVirtualdjRunning()),
}

const applyQueue = (queues: Queues, place: Library): Promise<QueueApply> =>
  serialLibraryFlush(() => queues[place].apply(programClosed[place]))

function tracked<T>(inFlight: Set<Promise<unknown>>, work: Promise<T>): Promise<T> {
  inFlight.add(work)
  const done = () => inFlight.delete(work)
  work.then(done, done)
  return work
}

// The app's quiet apply: nothing is tried while the library is not there.
const applyQuietly = (verify: VerifyWiring, queues: Queues, place: Library) => {
  if (!libraryAt[place]()) return
  void tracked(
    verify.inFlight,
    applyQueue(queues, place).then(
      (result) => verify.checks.settled(place, result),
      () => verify.checks.settled(place, 'threw'),
    ),
  )
}

// What the app's queue watch does once the program is seen closed (rekordboxQueueWatch.ts):
// an apply that finds it open again, or a queue with nothing in it, reports nothing.
async function applyOnClose(
  queues: Queues,
  place: Library,
  checks?: QueueChecks,
): Promise<QueueApply | 'threw'> {
  if (queues[place].isEmpty()) return { status: 'empty' }
  if (!libraryAt[place]()) return { status: 'refused', reason: 'unreadable' }
  let result: QueueApply
  try {
    result = await applyQueue(queues, place)
  } catch {
    checks?.settled(place, { status: 'refused', reason: 'write-failed' })
    return 'threw'
  }
  if (!stillWaiting(result) && result.status !== 'empty') checks?.settled(place, result)
  return result
}

function verifyWiring(queues: Queues, checks: Checks, withMusic: boolean): VerifyWiring {
  const statuses = new Map<string, Verification['status'][]>()
  const inFlight = new Set<Promise<unknown>>()
  const registry = appVerifyRegistry({
    emit: (trackId, verification) => {
      statuses.set(trackId, [...(statuses.get(trackId) ?? []), verification.status])
      sender.send('verify:update', trackId, verification)
    },
    paths: {
      rekordbox: libraryAt.rekordbox,
      engine: libraryAt.engine,
      traktor: libraryAt.traktor,
      virtualdj: virtualdjRoots,
      serato: seratoRoots,
    },
    realPath: (p) => realpathSync(p),
    bootVolume: () => bootVolumeName(),
    // Retry reads Music again for a first read that failed: with Music driven it is the real
    // check, or a Retry would say ok over whatever Music holds.
    readMusic: async (expect) =>
      withMusic
        ? checkAppleMusic(expect, musicReaders)
        : { place: 'appleMusic', state: 'ok', detail: { key: 'musicOneNoPlaylists' } },
    queues: {
      rekordbox: {
        enqueue: queues.rekordbox.enqueue,
        apply: () => applyQuietly(verify, queues, 'rekordbox'),
        at: libraryAt.rekordbox,
        holds: queues.rekordbox.holdsRepoint,
      },
      engine: {
        enqueue: queues.engine.enqueue,
        apply: () => applyQuietly(verify, queues, 'engine'),
        at: libraryAt.engine,
        holds: queues.engine.holdsRepoint,
      },
      traktor: {
        enqueue: queues.traktor.enqueue,
        apply: () => applyQuietly(verify, queues, 'traktor'),
        at: libraryAt.traktor,
        holds: queues.traktor.holdsRepoint,
      },
      virtualdj: {
        enqueue: queues.virtualdj.enqueue,
        apply: () => applyQuietly(verify, queues, 'virtualdj'),
        at: libraryAt.virtualdj,
        holds: queues.virtualdj.holdsRepoint,
      },
      serato: {
        enqueue: queues.serato.enqueue,
        apply: () => applySeratoQuietly(queues, verify),
        at: () => seratoRoots()[0]?.dir ?? '',
        holds: queues.serato.holdsRepoint,
      },
    },
  })
  const wired = queueVerification({
    afterQueueApplied: (place, result, stillQueued) =>
      tracked(inFlight, registry.afterQueueApplied(place, result, stillQueued)),
    afterQueueWaits: (place) => tracked(inFlight, registry.afterQueueWaits(place)),
    afterTrackOps: (place) => tracked(inFlight, registry.afterTrackOps(place)),
  })
  checks.current = wired
  checks.rekordboxWritten = registry.rekordboxWritten
  const verify: VerifyWiring = { registry, checks: wired, statuses, retries: new Map(), inFlight }
  return verify
}

type LaterApply = { place: VerifyProgram; start: () => Promise<QueueApply> }

// The batch end in the app's order: the flush writes, the sabotage lands on what it wrote,
// the libraries are read back for the tracks registered before this end, and only then do
// the queue applies the flush asked for run, one after another, each judged as it lands.
async function judgedFlush(
  verify: VerifyWiring,
  flush: () => Promise<FlushOutcome>,
  later: LaterApply[],
  sabotage: Sabotage | undefined,
): Promise<void> {
  const upTo = verify.registry.cut()
  let outcome: FlushOutcome = {
    rekordbox: 'failed',
    engine: 'failed',
    traktor: 'failed',
    virtualdj: 'failed',
  }
  await sabotage?.beforeLibraryWrite?.()
  try {
    outcome = await flush()
  } finally {
    await sabotage?.beforeLibraryCheck?.()
    await verify.registry.afterFlush(outcome, upTo)
  }
  for (const { place, start } of later)
    verify.checks.settled(place, await start().catch(() => 'threw' as const))
}

const WIRED_READS: Partial<Record<DjProgram, Record<string, unknown>>> = {
  rekordbox: {
    available: false,
    tree: [],
    recentCount: 0,
    trackCount: 0,
    playlist: [],
    membership: {},
  },
  engine: { available: false, membership: {} },
  traktor: { available: false, membership: {} },
}

function wiredRead<T>(program: DjProgram, op: string): Promise<T> {
  const answers = WIRED_READS[program]
  if (!answers || !(op in answers)) {
    throw new Error(`scenario: window.api.dj.${op}('${program}') is not wired`)
  }
  return Promise.resolve(answers[op] as T)
}

const WIRED_EDITING: DjProgram[] = ['rekordbox', 'traktor']

function wiredEdit<T>(program: DjProgram, op: string, answer: T): Promise<T> {
  if (!WIRED_EDITING.includes(program)) {
    throw new Error(`scenario: window.api.dj.${op}('${program}') is not wired`)
  }
  return Promise.resolve(answer)
}

function notWiredDj(op: string, program: DjProgram): never {
  throw new Error(`scenario: window.api.dj.${op}('${program}') is not wired`)
}

function wiredDj(): DjApi {
  return {
    available: (p) => wiredRead(p, 'available'),
    tree: (p) => wiredRead(p, 'tree'),
    recentCount: (p) => wiredRead(p, 'recentCount'),
    trackCount: (p) => wiredRead(p, 'trackCount'),
    playlist: (p) => wiredRead(p, 'playlist'),
    membership: (p) => wiredRead(p, 'membership'),
    collection: (p) => wiredRead(p, 'collection'),
    matching: async () => [],
    playYears: async () => [],
    playedTogether: async () => [],
    editPlaylist: (p) => wiredEdit(p, 'editPlaylist', { applied: false, reason: 'unreadable' }),
    hasSeparator: (p) => wiredEdit(p, 'hasSeparator', false),
    match: (p) => notWiredDj('match', p),
    matchAll: (p) => notWiredDj('matchAll', p),
    cueQueue: async () => ({ tracks: 0, changes: 0, items: [] }),
    applyCueQueue: async () => null,
    discardCueQueue: async () => {},
    withdrawEdits: async () => false,
    cueQueueReady: async () => {},
    onCueQueueChanged: () => () => {},
    onCueQueueApplied: () => () => {},
    exportCollection: (p) => notWiredDj('exportCollection', p),
    pickLibraryPath: (p) => notWiredDj('pickLibraryPath', p),
    running: (p) => notWiredDj('running', p),
    askToApply: async (programs) => {
      asked.push(programs)
      return Object.fromEntries(
        programs.map((p) => [p, stillOpen.has(p) ? 'later' : 'now'] as const),
      )
    },
    quitProgram: async (p) => {
      stillOpen.delete(p)
      djAsk?.close(p)
      return true
    },
    openRekordbox: async () => true,
    onConfirmClose: () => () => {},
    onConfirmCloseWithdrawn: () => () => {},
    answerConfirmClose: () => {},
    onSyncIssue: () => () => {},
    rekordboxAwaiting: async () => ({ tracks: 0, withCues: 0, paths: [] }),
    onRekordboxAwaitingChanged: () => () => {},
  }
}

function notWiredCues(op: string): never {
  throw new Error(`scenario: window.api.cues.${op} is not wired`)
}

function notWiredTransfer(op: string): never {
  throw new Error(`scenario: window.api.transfer.${op} is not wired`)
}

function wiredCues(): CuesApi {
  return {
    trackCues: async () => null,
    liveCues: async () => ({}),
    silentCues: async () => ({}),
    waveDetail: async () => null,
    waveFine: () => notWiredCues('waveFine'),
    analysisShift: async () => null,
    dropInput: async () => null,
    twins: () => notWiredCues('twins'),
    auditionLead: async () => 0,
    deckLead: async () => 0,
    surcoGrid: async () => null,
    gridFit: () => notWiredCues('gridFit'),
    gridAudit: () => notWiredCues('gridAudit'),
    queued: async () => null,
    undo: async () => {},
    answerRelocated: async () => false,
    save: async () => ({ skipped: [] }),
    settle: async () => {},
    stopHearing: async () => {},
    saveComments: async () => ({ failed: [], unwritten: [] }),
    cancelComments: async () => {},
    onCommentProgress: () => () => {},
  }
}

function scenarioApi(
  options: ScenarioOptions,
  errors: string[],
  appleMusicSends: string[],
  flushes: Promise<void>[],
  queues: Queues,
  verify?: VerifyWiring,
): Api {
  const reservations = createOutputReservations()
  const expandedListeners = new Set<(paths: string[]) => void>()
  const notAudioListeners = new Set<(count: number) => void>()
  const folderListeners = new Set<(root: string, files: string[]) => void>()
  watcher = new FolderWatcher(
    (root, files) =>
      onWatchedFilesChanged(
        mediaAccess,
        reservations.isReserved,
        (r, f) => {
          for (const listener of folderListeners) listener(r, f)
        },
        root,
        files,
      ),
    // The OS watch loses a file that lands in the instant it is starting, which is what
    // the app's periodic sweep is for. At the app's one minute a scenario would time out
    // waiting for it, so the sweep runs every second here.
    WATCH_DEBOUNCE_MS,
    WATCH_SWEEP_MS,
  )
  const stickyConflict = createStickyConflict()
  const wired: Partial<Api> = {
    platform: process.platform,
    // No scenario has a rekordbox collection: the source rail stays without it, and the
    // queries App mounts get an answer instead of the proxy's "not wired" throw.
    dj: wiredDj(),
    cues: wiredCues(),
    // A scenario closes its app without a quit question: main's guard is not in the harness.
    quit: { onAsk: () => () => {}, onWithdrawn: () => () => {}, seen: () => {}, answer: () => {} },
    // The sound engine is off in every scenario: App asks its state on mount and must not
    // reach the proxy's "not wired" throw.
    similar: {
      status: async () => ({ state: 'off' }),
      onStatus: () => () => {},
      enable: async () => ({ state: 'off' }),
      disable: async () => {},
      compute: async () => false,
      missing: async () => [],
      heard: async () => 0,
      rank: async () => [],
      fit: async () => ({ seedVocal: null, rows: [] }),
    },
    // App listens for transfer events on mount; no scenario takes tracks to another program.
    transfer: {
      plan: () => notWiredTransfer('plan'),
      start: () => notWiredTransfer('start'),
      undo: () => notWiredTransfer('undo'),
      forget: () => notWiredTransfer('forget'),
      onEvent: () => () => {},
    },
    rowWaves: async () => ({}),
    prewarmPlayback: () => {},
    checkZoom: () => {},
    rekordboxCountCompletable: async () => 0,
    cueProfile: async () => ({
      profile: null,
      edits: { count: 0, sinceLearn: 0, corrected: 0 },
      marked: 0,
    }),
    learnCueProfile: async () => {
      throw new Error('no collection to learn from')
    },
    recordCueEdit: async () => {},
    forgetCueEdit: async () => {},
    cueRefusals: async () => [],
    refuseProposal: async () => {},
    forgetRefusals: async () => {},
    onCueProfileChanged: () => () => {},
    onVerifyUpdate: (listener) => listen('verify:update', listener),
    ...(verify && {
      retryVerification: async (trackId) => {
        const answer = await verify.registry.retry(trackId)
        verify.retries.set(trackId, answer)
        return answer
      },
    }),
    copiesStatus: async () => [],
    onCopiesChanged: () => () => {},
    onReplacedChanged: () => () => {},
    gridReviews: {
      list: async () => ({ entries: [], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept: async () => true,
      reviewAudio: async () => true,
      replace: async () => true,
      onChanged: () => () => {},
    },
    prepare: fakePrepare(),
    // The tree reads the lists on mount; no scenario makes one yet, so a write fails loud.
    smartLists: {
      list: async () => [],
      save: async () => {
        throw new Error('scenario: smart lists are not wired')
      },
      remove: async () => {
        throw new Error('scenario: smart lists are not wired')
      },
      duplicate: async () => {
        throw new Error('scenario: smart lists are not wired')
      },
      preview: async () => {
        throw new Error('scenario: smart lists are not wired')
      },
      nameTaken: async () => {
        throw new Error('scenario: smart lists are not wired')
      },
      onChanged: () => () => {},
      onIndexed: () => () => {},
    },
    traktorCanSave: async () => false,
    usbVolumes: async () => ({ volumes: [], lastKey: null }),
    onUsbVolumesChanged: () => () => {},
    onUsbEvent: () => () => {},
    expandPaths: async (paths, reportNotAudio = false) => {
      let notAudio = 0
      const expanded = await expandPaths(
        paths,
        (batch) => {
          mediaAccess.allowAll(batch)
          for (const listener of expandedListeners) listener(batch)
        },
        () => notAudio++,
        options.remembers,
      )
      mediaAccess.allowAll(expanded)
      if (reportNotAudio && notAudio > 0)
        for (const listener of notAudioListeners) listener(notAudio)
      const roots = await dirRoots(paths)
      if (roots.length) watcher?.watch(roots)
      return expanded
    },
    onExpandedBatch: (listener) => {
      expandedListeners.add(listener)
      return () => expandedListeners.delete(listener)
    },
    onNotAudioSkipped: (listener) => {
      notAudioListeners.add(listener)
      return () => notAudioListeners.delete(listener)
    },
    onOpenFiles: () => () => {},
    onFoldersChanged: (listener) => {
      folderListeners.add(listener)
      return () => folderListeners.delete(listener)
    },
    onFilesChanged: () => () => {},
    sourceChanged: async () => false,
    reportSnapshot: () => {},
    takePendingFiles: async () => [],
    takePendingCueFlows: async () => [],
    onCueFlow: () => () => {},
    openCueFlowFile: async () => {},
    importCueFlow: async () => {},
    exportCueFlow: async () => null,
    unwatchFolders: async () => watcher?.close(),
    recordStat: (key, by) => recordStat(key, by),
    readMeta: (path) => invokeMain('audio:meta', path),
    readMetaLight: (path) => invokeMain('audio:metaLight', path),
    readMetaCached: (rows, onScreen) => invokeMain('audio:metaCached', rows, onScreen),
    spectrogram: (path, priority) => invokeMain('audio:spectrogram', path, priority),
    loudness: (path, priority) => invokeMain('audio:loudness', path, priority),
    fingerprint: (path, priority) => invokeMain('audio:fingerprint', path, priority),
    comparePair: (a, b) => invokeMain('audio:pair', a, b),
    sameAudio: (a, b) => invokeMain('audio:sameAudio', a, b),
    peekAnalysis: (family, path) => invokeMain('audio:peek', family, path),
    bpm: (path, priority) => invokeMain('audio:bpm', path, priority),
    key: (path, priority) => invokeMain('audio:key', path, priority),
    clicks: (path, priority) => invokeMain('audio:clicks', path, priority),
    waveform: (path, priority) => invokeMain('audio:waveform', path, priority),
    waveformScan: (path) => invokeMain('audio:waveform-scan', path),
    sideLevels: (path) => invokeMain('audio:sideLevels', path),
    sidePeaks: (path, pieces) => invokeMain('audio:sidePeaks', path, pieces),
    splitSide: (path, pieces) => invokeMain('audio:splitSide', path, pieces),
    resplitSide: (path, pieces, retire, beside) =>
      invokeMain('audio:resplitSide', path, pieces, retire, beside),
    undoResplit: (path, undo, keep) => invokeMain('audio:undoResplit', path, undo, keep),
    cancelSplitSide: (path) => invokeMain('audio:cancelSplitSide', path),
    cancelAnalysis: (path) => invokeMain('audio:cancelAnalysis', path),
    onWindowFocus: () => () => {},
    libraryStatus: async () => currentLibraryStatus(),
    tagSyncPrograms: async () => djAsk?.open ?? [],
    syncLibraryTags: (updates) =>
      syncTagsInLibraries(
        updates,
        libraryHost(errors),
        sessions,
        () => {},
        {
          roots: seratoRoots,
          queue: queues.serato,
          isRunning: isSeratoRunning,
          onWaiting: () => errors.push('Serato tags left waiting'),
          onApplied: () => {},
        },
        {
          roots: virtualdjRoots,
          queue: queues.virtualdj,
          isRunning: isVirtualdjRunning,
          onWaiting: () => errors.push('VirtualDJ tags left waiting'),
          onApplied: () => {},
        },
        {
          enqueue: queues.traktor.enqueue,
          state: queues.traktor.state,
          applyQuietly: () => void applyQueue(queues, 'traktor'),
        },
      ),
    applyListFixes: (request) => invokeMain('listreview:applyFixes', request),
    cancelListFixes: () => invokeMain('listreview:cancelFixes'),
    onListFixProgress: (listener) => listen('listreview:fixProgress', listener),
    removeListDuplicates: (removals) => invokeMain('listreview:removeDuplicates', removals),
    onListRemovalPhase: (listener) => listen('listreview:removalPhase', listener),
    scanDamage: (paths) => invokeMain('damage:scan', paths),
    repairDamage: (items) => invokeMain('damage:repair', items),
    trashRestore: (id, from) => invokeMain('trash:restore', id, from),
    reportBaked: (files) => void invokeMain('files:baked', files),
    trashFiles: (files) => invokeMain('shell:trash', files),
    trashHolds: (paths) => invokeMain('shell:trashHolds', paths),
    keepsTrash: (path) => invokeMain('shell:keepsTrash', path),
    sameFile: (a, b) => invokeMain('files:sameFile', a, b),
    fileIdentity: (path) => invokeMain('files:identity', path),
    retireSuperseded: (path, titles) => invokeMain('shell:retireSuperseded', path, titles),
    // Only the log line saying why an old file was kept; there is no main log to write to.
    logInfo: () => {},
    properties: (path) => invokeMain('audio:properties', path),
    readTags: (path) => invokeMain('audio:tags', path),
    readCoverFull: (path) => invokeMain('audio:coverFull', path),
    fileExists: (path) => invokeMain('audio:fileExists', path),
    // A review closed on a Mac stops the look in Music whether or not one began; a scenario
    // without Music has none to stop.
    cancelMusicFileEntries: async () => {},
    ...(drivesMusic(options) && {
      appleMusicEntryLocation: (pid) => invokeMain('applemusic:entryLocation', pid),
      appleMusicEntryMeta: (path, pids) => invokeMain('applemusic:entryMeta', path, pids),
      loadAppleMusicLibrary: () => invokeMain('applemusic:library'),
      loadAppleMusicLibraryCached: () => invokeMain('applemusic:libraryCached'),
      appleMusicFileEntries: (candidates, launch) =>
        invokeMain('applemusic:fileEntries', candidates, launch),
      cancelMusicFileEntries: () => invokeMain('applemusic:cancelFileEntries'),
      loadMusicReview: () => invokeMain('applemusic:reviewDump'),
      applyMusicFixes: (fixes) => invokeMain('applemusic:applyFixes', fixes),
      cancelMusicFixes: () => invokeMain('applemusic:cancelFixes'),
      onMusicFixProgress: (listener) => listen('applemusic:fixProgress', listener),
      setMusicField: (pid, field, from, to, location) =>
        invokeMain('applemusic:setField', pid, field, from, to, location),
      removeMusicDuplicate: (request) => invokeMain('applemusic:removeDuplicate', request),
      replaceDuplicatesInLibraries: (pairs) =>
        replaceDuplicates(pairs, {
          ...duplicateLibraryDeps(libraryHost(errors), sessions, rootLibraries),
          trash: (path) => trashRecoverably(path).then(({ where }) => where),
          log: { track: activity.track, copyOf: musicReviewLog.copyOf },
        }),
      loadAppleMusicPlaylists: () => invokeMain('applemusic:playlists'),
      loadAppleMusicPlaylistTracks: (pid, from, to) =>
        invokeMain('applemusic:playlistTracks', pid, from, to),
      // The fake Music has no library database, and main's reader would open the real one in
      // ~/Music: answered as unreadable, the tab asks Music, as it does when the read fails.
      loadAppleMusicLibraryPlaylistTracks: async () => null,
      relocateAppleMusicTracks: async () => [],
      verifyAppleMusicLocations: async () => [],
      loadAppleMusicPlaylistsCached: () => invokeMain('applemusic:playlistsCached'),
      loadAppleMusicPlaylistCached: (pid) => invokeMain('applemusic:playlistCached', pid),
      appleMusicArtwork: (pids, how) => invokeMain('applemusic:artwork', pids, how),
      addToAppleMusic: (job) => invokeMain('applemusic:add', job),
      updateAppleMusic: (job) => invokeMain('applemusic:update', job),
      deleteAppleMusic: (pid, track) => invokeMain('applemusic:delete', pid, track),
    }),
    conversionPrograms: async () => djAsk?.open ?? [],
    libraryHolds: (paths, askMusic) => {
      const facts = closedMusicFacts()
      return appleMusic.oneMusicLookup((run) =>
        Promise.all(
          paths.map((path) =>
            libraryHoldsFile(
              path,
              undefined,
              drivesMusic(options) && askMusic,
              { run, closed: facts.of },
              true,
            ),
          ),
        ),
      )
    },
    // A scenario's libraries change under it between steps: never taken as unchanged.
    libraryStamp: async () => null,
    beginConversionBatch: () => {
      resetMusicBatch()
      beginNmlBatch()
      beginRekordboxBatch()
      sessions.rekordbox.begin('run')
      sessions.engine.begin('run')
    },
    endConversionBatch: () => {
      resetMusicBatch()
      const applies: Partial<Record<Library, Promise<QueueApply>>> = {}
      const seratoApplies: Promise<QueueApply>[] = []
      const later: LaterApply[] = []
      const applyLater = (place: Library) => () => {
        if (!libraryAt[place]()) return
        const start = () => applyQueue(queues, place)
        if (verify) later.push({ place, start })
        else applies[place] = start()
      }
      let wrote = true
      const flush = () =>
        serialLibraryFlush(() =>
          flushConversionBatch(libraryHost(errors), sessions, {
            rekordbox: {
              enqueue: queues.rekordbox.enqueue,
              applyQuietly: applyLater('rekordbox'),
              witnessed: verify?.registry.rekordboxWritten,
            },
            traktor: {
              enqueue: queues.traktor.enqueue,
              state: queues.traktor.state,
              applyQuietly: applyLater('traktor'),
            },
            engine: { enqueue: queues.engine.enqueue, applyQuietly: applyLater('engine') },
            virtualdj: {
              enqueue: queues.virtualdj.enqueue,
              applyQuietly: applyLater('virtualdj'),
              roots: virtualdjRoots,
            },
            serato: {
              enqueue: queues.serato.enqueue,
              applyQuietly: () => {
                if (verify) later.push({ place: 'serato', start: () => applySerato(queues) })
                else seratoApplies.push(applySerato(queues))
              },
              roots: seratoRoots,
            },
          }).then((outcome) => {
            wrote = outcome.rekordbox !== 'later'
            return outcome
          }),
        )
      const flushed = verify
        ? judgedFlush(verify, flush, later, options.sabotage).then(() =>
            Promise.all(seratoApplies).then(() => {}),
          )
        : flush().then(() =>
            Promise.all([...Object.values(applies), ...seratoApplies]).then(() => {}),
          )
      flushes.push(flushed)
      return flushed.then(() => wrote)
    },
    processTrack: (job) =>
      processTrackInMain(
        job,
        reservations,
        options,
        errors,
        appleMusicSends,
        stickyConflict,
        verify,
      ),
  }
  return new Proxy(wired as Api, {
    get(target, key) {
      if (key in target) return target[key as keyof Api]
      throw new Error(`scenario: window.api.${String(key)} is not wired`)
    },
  })
}

function clickEnabled(button: HTMLElement): void {
  if ((button as HTMLButtonElement).disabled)
    throw new Error(`scenario: ${button.dataset.testid} is disabled, the user could not press it`)
  fireEvent.click(button)
}

function searchResultOf(release: Release): SearchResult {
  return { provider: release.provider, id: release.id, title: release.title }
}

export interface Scenario {
  tracks: () => TrackItem[]
  drop: (...paths: string[]) => Promise<void>
  // The destination is the editor's hand pick, as App hands it on: a selection of library
  // tracks converted with none is copied next to the originals.
  convertAll: (
    answer?: 'confirm' | 'cancel',
    format?: FormatSetting,
    destination?: Destination,
  ) => Promise<void>
  importPlaylist: (
    persistentId: string,
    name: string,
  ) => Promise<{ name: string; imported: number; missing: number }>
  prompts: Pick<ConfirmModal, 'title' | 'message'>[]
  patchTrack: (fileName: string, patch: Partial<TrackItem>) => void
  editMeta: (fileName: string, patch: Partial<TrackItem['meta']>) => void
  acceptMatch: (fileName: string, release: Release, position: string) => void
  findAndReplace: (find: string, replace: string, options?: { regex?: boolean }) => string
  applyAlbum: (release: Release) => void
  trimDetectedSilence: () => Promise<void>
  rows: () => TrackItem[]
  summary: () => BatchSummary | null
  reviewNotice: (dropped: string[]) => ReturnType<typeof pendingGroups>
  openListReview: () => Promise<() => MusicReview>
  // 'convert' is the body's plain press; 'replace' is Replace picked for the Apple Music copy.
  // The destination is the menu's pick, as App hands it on; with none the run takes Settings'.
  convertInEditor: (
    fileName: string,
    press?: 'convert' | 'replace',
    pick?: Destination,
  ) => Promise<{ replaces: boolean; target: ReplaceCandidate | null }>
  // The editor's Update on the library copy the open row stands for, as App wires it.
  updateLibraryCopy: (fileName: string, copy: LibraryCopyRef) => Promise<BatchOutcome>
  openMusicReview: (filter?: ReviewFilter) => Promise<() => MusicReview>
  waitForNewTracks: () => Promise<string[]>
  loadNewTracks: () => Promise<void>
  dismissNewTracks: () => void
  close: () => void
  waitForAnalysis: () => Promise<void>
  trash: SurcoTrash
  errors: string[]
  // The note that an original stayed because a program still plays it: "name: programs".
  originalsHeld: string[]
  // The note that a track kept its name because these programs cannot follow a rename.
  namesHeld: { name: string; programs: DjProgram[] }[]
  sentToAppleMusic: string[]
  rekordboxWaiting: () => number
  rekordboxClosed: () => Promise<QueueApply | 'threw'>
  engineQueue: () => RekordboxQueueState
  engineClosed: () => Promise<QueueApply | 'threw'>
  traktorQueue: () => RekordboxQueueState
  traktorClosed: () => Promise<QueueApply | 'threw'>
  virtualdjClosed: () => Promise<QueueApply | 'threw'>
  retry: (fileName: string) => Promise<'rerun-job' | 'rechecked'>
  verification: (fileName: string) => Verification | undefined
  statuses: (fileName: string) => Verification['status'][]
  settled: () => Promise<void>
  queues: Queues
  asked: () => DjProgram[][]
  // The programs the DJ was told a change waits for until they close.
  announced: () => DjProgram[]
}

// The main process every scenario runs against: settings, the backup store, the real IPC
// handlers, and the window.api bridge wired to them. Shared by the hook-level harness and
// the whole-app one, so both drive the same main.
export interface MainBoot {
  settings: Settings
  trash: SurcoTrash
  errors: string[]
  sentToAppleMusic: string[]
  flushes: Promise<void>[]
  queues: Queues
  verify?: VerifyWiring
  api: Api
}

const consoleLevel = log.transports.console.level

export function bootMain(options: ScenarioOptions): MainBoot {
  log.transports.console.level = consoleLevel
  djAsk = options.djAsk
  stillOpen = new Set(options.djAsk?.open)
  asked = []
  announced = []
  const settings = replaceSettings({
    ...options.settings,
    ...(options.destination && fromDestination(options.destination)),
  })
  const trash = createSurcoTrash(
    join(app.getPath('userData'), 'trash'),
    () => trashLimits(getSettings()),
    async () => PLENTY_OF_DISK,
  )
  configureBackupStore(trash, () => getSettings().backupPolicy)
  if (!ipcHandlers.has('audio:meta')) {
    registerAudioIpc((path) => mediaAccess.allow(path), mediaAccess.isAllowed)
    registerSplitSideIpc({
      media: mediaAccess,
      conversions: createActiveConversions(),
      tmpFiles: tmpManifest(),
      keepAwake: { hold: (work) => work(() => {}) },
      trash,
      usedByLibraries: (paths) =>
        djLibrariesUse(paths, {
          traktorRead: traktorWritePath,
          rootLibraries,
          pending: pendingLibraryTargets,
        }),
      // No date is remembered here: the caches ask the disk each time.
      noteWritten: async () => {},
    })
    registerTrashIpc(trash, mediaAccess, { followEngineSize })
    registerShellIpc(
      mediaAccess,
      (path, titles) =>
        usedByAnyLibrary(path, titles, {
          traktorRead: traktorWritePath,
          rootLibraries,
          ...(drivesMusic(options) && { musicEntries: musicReaders.entriesForFile }),
          fileTitle: async (file) => (await readTags(file)).title,
          fileLike: fileLikeForMusic,
          ...(drivesMusic(options) && { musicHolds: musicHoldsFile }),
        }),
      (path) =>
        librariesHolding(path, {
          traktorRead: traktorWritePath,
          rootLibraries,
          pending: pendingLibraryTargets,
        }),
      async (paths) => {
        if (!drivesMusic(options) || process.platform !== 'darwin') return paths.map(() => false)
        const facts = closedMusicFacts()
        return appleMusic.oneMusicLookup((run) =>
          Promise.all(
            paths.map(
              async (path) =>
                (await musicHoldOf(path, undefined, { run, closed: facts.of })) === 'listed',
            ),
          ),
        )
      },
      drivesMusic(options) && process.platform === 'darwin'
        ? {
            steps: async () => removalLibraryDeps(libraryHost(errors), sessions, rootLibraries),
            checkMusic: async (persistentId, location) =>
              entryStillAt(await appleMusic.appleMusicEntry(persistentId), location),
            deleteMusic: (persistentId, location) =>
              appleMusic.deleteFromAppleMusic(persistentId, null, location),
            serial: serialLibraryFlush,
          }
        : undefined,
    )
    if (drivesMusic(options)) registerAppleMusicIpc({ followLibrarySize: followEngineSize })
    registerListReviewIpc(
      listReviewDeps({
        mediaAccess,
        tmp: { track: () => {}, untrack: () => {} },
        hostFor: () => libraryHost(errors),
        sessions,
        followLibrarySize: followEngineSize,
        rootLibraries,
      }),
    )
    registerDamageIpc(
      damageDeps({
        mediaAccess,
        tmp: { track: () => {}, untrack: () => {} },
        hostFor: () => libraryHost(errors),
        sessions,
        beginMoment: () => {},
        backups: () => trash.list(),
        followEngineSize,
        // Registered once, and each scenario brings its own queues.
        traktorQueue: {
          enqueue: (...args) => queuesNow().traktor.enqueue(...args),
          state: () => queuesNow().traktor.state(),
          applyQuietly: () => void applyQueue(queuesNow(), 'traktor'),
        },
        engineQueue: {
          enqueue: (...args) => queuesNow().engine.enqueue(...args),
          applyQuietly: () => void applyQueue(queuesNow(), 'engine'),
        },
      }),
    )
  }
  const errors: string[] = []
  const sentToAppleMusic: string[] = []
  const flushes: Promise<void>[] = []
  const checks: Checks = {}
  const queues: Queues = {
    rekordbox: rekordboxQueueInMemory(checks),
    engine: engineQueueInMemory(checks, options.engineOnHold),
    traktor: traktorQueueInMemory(checks),
    virtualdj: virtualdjQueueInMemory(checks),
    serato: seratoQueueInMemory(checks),
  }
  engineQueueNow = queues.engine
  virtualdjQueueNow = queues.virtualdj
  bootQueues = queues
  const verify = options.verify ? verifyWiring(queues, checks, drivesMusic(options)) : undefined
  rekordboxApplyNow = () => applyOnClose(queues, 'rekordbox', verify?.checks)
  rekordboxRepointsNow = () => queues.rekordbox.queuedRepoints()
  const api = scenarioApi(options, errors, sentToAppleMusic, flushes, queues, verify)
  return {
    settings,
    trash,
    errors,
    sentToAppleMusic,
    flushes,
    queues,
    verify,
    api,
  }
}

export function closeMain(): void {
  log.transports.console.level = false
  watcher?.close()
}

export async function openSurco(options: ScenarioOptions): Promise<Scenario> {
  const { settings, trash, errors, sentToAppleMusic, flushes, queues, verify, api } =
    bootMain(options)
  const prompts: ConfirmModal[] = []
  const originalsHeld: string[] = []
  const namesHeld: { name: string; programs: DjProgram[] }[] = []
  // Read as they are noted, since a row can leave the list with its notes.
  const tellOutcomes = (name: string, patch: Partial<TrackItem>): void => {
    if (patch.status === 'error' && patch.errorDetail) errors.push(`${name}: ${patch.error}`)
    for (const { key, tone, detail, params } of patch.outcomes ?? []) {
      if (tone === 'bad') errors.push(`${name}: ${detail}`)
      if (patch.status === 'done' && key.startsWith('originalHeld'))
        originalsHeld.push(`${name}: ${params?.programs}`)
      if (patch.status === 'done' && (key === 'nameHeld' || key === 'nameHeldUnread')) {
        const told = String(params?.programs ?? '').split(', ')
        namesHeld.push({
          name,
          programs: DJ_PROGRAMS.filter((p) => told.includes(LIBRARY_NAME[p])),
        })
      }
    }
  }
  let running: Promise<void> | undefined
  ;(window as unknown as { api: Api }).api = api

  const queryClient = createQueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const rowsCache = { current: new Map() }
  const { result } = renderHook(
    () => {
      const analyzeRef = useRef<(tracks: TrackItem[]) => void>(() => {})
      const forgetRef = useRef<(ids: string[]) => void>(() => {})
      const library = useTrackLibrary({
        setSelection: () => {},
        onForget: () => {},
        onRemove: (removed) => {
          removeAnalysisQueries(
            queryClient,
            removed.map((t) => t.inputPath),
          )
          forgetRef.current(removed.map((t) => t.id))
        },
        onClear: () => {},
        onMetaLoaded: (track) => {
          if (settings.autoAnalyze) analyzeRef.current([track])
        },
        onDuplicatesSkipped: () => {},
        onNoAudioFound: () => errors.push('no audio found in the drop'),
        onMetaReadFailed: (count) => errors.push(`${count} metadata reads failed`),
      })
      const processing = useTrackProcessing({
        tracks: library.tracks,
        tracksRef: library.tracksRef,
        settings,
        updateTrack: (id, patch) => {
          tellOutcomes(library.tracksRef.current.find((t) => t.id === id)?.listLabel ?? id, patch)
          library.updateTrack(id, patch)
        },
        refreshTrackFromDisk: library.refreshTrackFromDisk,
        rereadTrackMeta: library.rereadTrackMeta,
      })
      useBakedReport(library.tracks)
      useVerificationUpdates({ tracksRef: library.tracksRef, updateTrack: library.updateTrack })
      useRetireSuperseded({
        tracks: library.tracks,
        updateTrack: library.updateTrack,
        removeTracks: library.removeTracks,
        reportTrashFailure: (fileName) => errors.push(`retire failed: ${fileName}`),
        onFileGone: () => {},
        refreshLength: library.refreshLengthFromDisk,
        onTrimDropped: (id) => errors.push(`trim dropped: ${id}`),
        onTrimBaked: () => {},
      })
      const quality = useQualityAnalysis({
        targetsRef: library.tracksRef,
        onErrors: (ids) => errors.push(`${ids.length} tracks could not be analysed`),
      })
      analyzeRef.current = (tracks) => quality.analyzeAllQuality(tracks)
      forgetRef.current = quality.forgetTracks
      const view = useTracksView(
        library.tracks,
        rowsCache,
        librarySourceOf(settings, process.platform === 'darwin'),
      )
      const confirmFlows = useConfirmFlows({
        settings,
        removeTracks: library.removeTracks,
        updateTrack: library.updateTrack,
        deriveTracks: () => {},
        onTrashKept: () => {},
        sayResult: () => {},
        onTrimDropped: (id) => errors.push(`trim dropped: ${id}`),
        onTrimBaked: () => {},
        refreshLength: library.refreshLengthFromDisk,
        saveSettings: () => {},
        processAll: (...args) => {
          running = processing.processAll(...args)
          return running
        },
        openConfirm: (modal) => prompts.push(modal),
        reportTrashFailure: (fileName) => errors.push(`trash failed: ${fileName}`),
        onFileGone: () => {},
        offerTrashUndo: () => {},
        onOldMusicCopyRemoved: () => {},
        onMusicEntriesRemoved: () => {},
        reportOldCopyRemoveFailure: () => errors.push('old Apple Music copy not removed'),
        tracksRef: library.tracksRef,
      })
      return { library, processing, confirmFlows, quality, view }
    },
    { wrapper },
  )

  const tracks = () => result.current.library.tracksRef.current
  const trackNamed = (fileName: string): TrackItem => {
    const track = tracks().find((t) => basename(t.inputPath) === fileName)
    if (!track) throw new Error(`scenario: no track named ${fileName} in the list`)
    return track
  }

  const mountReview = async (
    source: ReviewSource,
    initialFilter: ReviewFilter,
  ): Promise<() => MusicReview> => {
    const review = renderHook(() =>
      useMusicReview({
        source,
        initialFilter,
        ignored: [],
        saveIgnored: () => {},
        onFilesChanged: async (updates) => {
          for (const { path, fields } of updates) {
            result.current.library.patchReviewedFields(path, fields)
            for (const row of tracks().filter((r) => r.inputPath === path))
              await result.current.library.refreshTrackFromDisk(row.id, path)
          }
        },
      }),
    )
    await waitFor(() => expect(review.result.current.status).not.toBe('loading'))
    return () => review.result.current
  }

  return {
    tracks,
    rows: () => result.current.view.tracksView,
    summary: () => result.current.processing.batchSummary,
    reviewNotice: (dropped) =>
      pendingGroups(
        listReviewEntries(result.current.view.tracksView).entries,
        [],
        new Set(dropped),
      ),
    openListReview: async () => {
      const source = listReviewSource({
        rows: () => result.current.view.tracksView,
        mac: process.platform === 'darwin',
        launchMusic: () => false,
        onRowsRemoved: (paths) =>
          result.current.library.removeTracks(
            tracks()
              .filter((t) => paths.includes(t.inputPath))
              .map((t) => t.id),
          ),
      })
      return mountReview(source, 'all')
    },
    openMusicReview: (filter = 'all') => mountReview(musicSource, filter),
    convertInEditor: async (fileName, press = 'convert', pick) => {
      const id = trackNamed(fileName).id
      await waitFor(() => expect(result.current.view.libraryIndex).not.toBeNull())
      const editor = renderHook(() => {
        const item = tracks().find((t) => t.id === id) as TrackItem
        const onChange = (patch: Partial<TrackItem>) =>
          result.current.library.updateTrack(id, patch)
        const verdict = useLibraryVerdict({
          item,
          libraryIndex: result.current.view.libraryIndex,
          librarySource: librarySourceOf(settings, process.platform === 'darwin'),
          suggestedMeta: undefined,
          onChange,
          describesCopy: true,
        })
        const target = verdict.replaceTarget
        useAppleMusicFill({
          item,
          onChange,
          candidates: item.musicPersistentId
            ? [item.musicPersistentId]
            : !target
              ? []
              : isAmbiguousCandidate(target)
                ? target.ambiguous
                : [target.persistentId],
        })
        return verdict
      })
      const target = editor.result.current.replaceTarget
      if (target && !isAmbiguousCandidate(target))
        await waitFor(() =>
          expect((editor.result.current.replaceTarget as StaleLibraryCopy)?.path).toBeTruthy(),
        )
      const offered = editor.result.current.replaceTarget
      const replaces = !!offered && !isAmbiguousCandidate(offered)
      const destination =
        pick ??
        toDestination(
          settings.addToAppleMusic,
          settings.outputFormat === 'flac',
          settings.overwriteOriginal,
          settings.convertBesideOriginal,
        )
      await act(async () => {
        const open = tracks().find((t) => t.id === id) as TrackItem
        if (press === 'replace') {
          if (!offered || isAmbiguousCandidate(offered))
            throw new Error(`${fileName}: no Apple Music copy to replace`)
          // The harness runs no comparison, so the copy stands as found but unmeasured; the
          // pick still applies the Editor's length rule, with Music's length as the copy's.
          const copy = pickLibraryCopy(
            [
              {
                program: 'appleMusic',
                path: offered.path ?? '',
                format: '',
                verdict: 'unmeasurable',
                better: false,
                durationSec: entryDurationSec(
                  result.current.view.libraryIndex,
                  offered.persistentId,
                ),
                music: offered,
              },
            ],
            open.duration,
          )
          if (!copy || copy.held) throw new Error(`${fileName}: the Apple Music copy is not ready`)
          result.current.library.updateTrack(id, replaceCopyPatch(copy, open.inputPath))
        } else if (
          // Like the Editor's plain press: only the Music entry that IS the open file is named,
          // so the convert retags it instead of importing a sibling. Music reports the resolved
          // path, and the fixtures sit under the temp folder's /var symlink, so both sides are
          // resolved to stand for the one string a real library and its file share.
          offered &&
          !isAmbiguousCandidate(offered) &&
          offered.path &&
          existsSync(offered.path) &&
          pathKey(realpathSync(offered.path)) === pathKey(realpathSync(open.inputPath))
        )
          result.current.library.updateTrack(id, { musicPersistentId: offered.persistentId })
        const track = tracks().find((t) => t.id === id) as TrackItem
        const format = resolveJobFormat(
          settings.outputFormat,
          track.inputPath,
          'aiff',
          settings.keepMp3Sources,
          keepsOwnFormat(track),
        )
        const normalize = track.normalize ?? settings.normalize
        const declick = track.declick ?? settings.declick
        let converting: Promise<unknown> = Promise.resolve()
        result.current.confirmFlows.askConvertOne(
          () => {
            converting = result.current.processing.processOne(
              id,
              format,
              normalize,
              undefined,
              destination,
              declick,
            )
          },
          { destination, track, format, normalize, declick },
        )
        await converting
        await Promise.all(flushes)
      })
      return { replaces, target: offered }
    },
    waitForNewTracks: async () => {
      await waitFor(() => expect(result.current.library.pendingNew).not.toEqual([]), {
        timeout: 5_000,
      })
      return result.current.library.pendingNew.flatMap(({ paths }) => paths)
    },
    loadNewTracks: async () => {
      act(() =>
        result.current.library.loadPending((paths) => void result.current.library.addPaths(paths)),
      )
      await waitFor(() => expect(tracks().some((t) => t.loadingMeta)).toBe(false), {
        timeout: 20_000,
      })
    },
    dismissNewTracks: () => act(() => result.current.library.dismissPending()),
    close: () => watcher?.close(),
    waitForAnalysis: async () => {
      await waitFor(
        () => {
          expect(result.current.quality.analysis).toBeNull()
          expect(result.current.view.tracksView.every((row) => row.spectrum)).toBe(true)
        },
        { timeout: 60_000 },
      )
    },
    trash,
    errors,
    originalsHeld,
    namesHeld,
    sentToAppleMusic,
    queues,
    asked: () => asked,
    announced: () => announced,
    rekordboxWaiting: () => queues.rekordbox.state().tracks,
    rekordboxClosed: () => applyOnClose(queues, 'rekordbox', verify?.checks),
    engineQueue: () => queues.engine.state(),
    traktorQueue: () => queues.traktor.state(),
    verification: (fileName) => trackNamed(fileName).verification,
    statuses: (fileName) => verify?.statuses.get(trackNamed(fileName).id) ?? [],
    settled: async () => {
      if (!verify) throw new Error('scenario: settled() needs openSurco({ verify: true })')
      await act(async () => {
        await Promise.all(flushes)
        while (verify.inFlight.size > 0) await Promise.allSettled([...verify.inFlight])
      })
      await waitFor(
        () =>
          expect(
            tracks()
              .filter((t) => t.status === 'done')
              .map((t) => t.verification?.status ?? 'undefined')
              .filter((status) => status === 'checking' || status === 'undefined'),
          ).toEqual([]),
        { timeout: 10_000 },
      )
    },
    engineClosed: () => applyOnClose(queues, 'engine', verify?.checks),
    traktorClosed: () => applyOnClose(queues, 'traktor', verify?.checks),
    virtualdjClosed: () => applyOnClose(queues, 'virtualdj', verify?.checks),
    updateLibraryCopy: async (fileName, copy) => {
      const id = trackNamed(fileName).id
      let outcome: BatchOutcome = 'skipped'
      await act(async () => {
        outcome = await result.current.processing.updateLibraryCopy(id, copy)
        await Promise.all(flushes)
      })
      return outcome
    },
    retry: async (fileName) => {
      if (!verify) throw new Error('scenario: retry() needs openSurco({ verify: true })')
      const id = trackNamed(fileName).id
      verify.retries.delete(id)
      await act(async () => {
        await result.current.processing.retryVerification(id)
        await Promise.all(flushes)
      })
      const answer = verify.retries.get(id)
      if (!answer) throw new Error(`scenario: the retry of ${fileName} never reached main`)
      return answer
    },
    prompts,
    drop: async (...paths) => {
      await act(async () => {
        await result.current.library.addPaths(await window.api.expandPaths(paths))
      })
      await waitFor(() => expect(tracks().some((t) => t.loadingMeta)).toBe(false), {
        timeout: 20_000,
      })
    },
    patchTrack: (fileName, patch) => {
      const track = trackNamed(fileName)
      act(() => result.current.library.updateTrack(track.id, patch))
    },
    editMeta: (fileName, patch) => {
      const track = trackNamed(fileName)
      act(() => result.current.library.updateTrack(track.id, { meta: { ...track.meta, ...patch } }))
    },
    acceptMatch: (fileName, release, position) => {
      const track = trackNamed(fileName)
      const releaseTrack = release.tracklist.find((t) => t.position === position)
      if (!releaseTrack) throw new Error(`scenario: release has no track at ${position}`)
      const patch = acceptReviewPatch(
        {
          ...track,
          reviewMatch: { release, track: releaseTrack, result: searchResultOf(release) },
        },
        normalizeImportFields(settings.importFields),
        settings.genrePresets,
        settings.fullReleaseDate,
        false,
        settings.ignoredGenres,
      )
      if (!patch) throw new Error('scenario: the match produced no patch')
      act(() => result.current.library.updateTrack(track.id, patch))
    },
    findAndReplace: (find, replace, { regex = false } = {}) => {
      const modal = render(
        <FindReplaceModal
          tracks={tracks()}
          customFields={settings.customFields}
          onApply={(patches) => result.current.library.deriveTracks(patches)}
          onClose={() => {}}
        />,
      )
      if (regex) fireEvent.click(modal.getByTestId('find-replace-regex'))
      fireEvent.change(modal.getByTestId('find-replace-find'), { target: { value: find } })
      fireEvent.change(modal.getByTestId('find-replace-replace'), { target: { value: replace } })
      const preview = modal.getByTestId('find-replace-preview').textContent ?? ''
      clickEnabled(modal.getByTestId('find-replace-apply'))
      modal.unmount()
      return preview
    },
    applyAlbum: (release) => {
      const rows = render(
        <SettingsProvider settings={settings}>
          <AlbumMatchRows
            files={tracks()}
            release={release}
            onApply={(patches, provider) => {
              for (const p of patches)
                result.current.library.updateTrack(p.id, {
                  ...p.patch,
                  matched: true,
                  matchProvider: provider,
                })
            }}
          />
        </SettingsProvider>,
      )
      act(() => clickEnabled(rows.getByTestId('match-apply')))
      rows.unmount()
    },
    trimDetectedSilence: async () => {
      for (const t of tracks().filter((track) => !track.trim)) {
        const wave = await queryClient.fetchQuery(waveformOptions(t.inputPath))
        const suggestion = wave ? detectTrim(wave) : undefined
        if (suggestion) act(() => result.current.library.updateTrack(t.id, { trim: suggestion }))
      }
    },
    importPlaylist: async (persistentId, name) => {
      const before = tracks().length
      const entries = musicEntries(await window.api.loadAppleMusicPlaylistTracks(persistentId))
      await act(async () => {
        await result.current.library.openSourcePlaylist(entries, 'appleMusic')
      })
      await waitFor(() => expect(tracks().some((t) => t.loadingMeta)).toBe(false), {
        timeout: 20_000,
      })
      return {
        name,
        imported: tracks().length - before,
        missing: entries.filter((e) => e.path === null).length,
      }
    },
    convertAll: async (answer = 'confirm', format, destination) => {
      running = undefined
      const asked = prompts.length
      act(() => result.current.confirmFlows.askConvertAll(tracks(), format, undefined, destination))
      await waitFor(() => expect(running !== undefined || prompts.length > asked).toBe(true))
      if (!running && answer === 'confirm') act(() => prompts[prompts.length - 1].onConfirm())
      await act(async () => {
        await running
        await Promise.all(flushes)
      })
    },
  }
}
