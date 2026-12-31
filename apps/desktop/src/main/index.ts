import { randomUUID } from 'node:crypto'
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import {
  access,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  type NativeImage,
  nativeImage,
  type OpenDialogOptions,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  screen,
  session,
  shell,
  type WebContents,
} from 'electron'
import log from 'electron-log/main'
import electronUpdater from 'electron-updater'
import { cacheBytesOf, smallCacheBytesFor } from '../shared/analysisCacheSize'
import type { TunedTaste } from '../shared/autoCue'
import { trashLimits } from '../shared/backupPolicy'
import { activeCueFlow } from '../shared/cueFlows'
import {
  DJ_CUE_QUEUE_CHANGED,
  DJ_REKORDBOX_AWAITING_CHANGED,
  DJ_SYNC_ISSUE,
  type DjMainTable,
  type DjReadMain,
} from '../shared/djApi'
import {
  type CueProgram,
  DJ_PROGRAMS,
  type DjProgram,
  exportsUsbOn,
  programOf,
  type WritableProgram,
} from '../shared/djProgram'
import { DJ_REACH_SETTINGS } from '../shared/djSettings'
import { isDonationUrl } from '../shared/donate'
import { errorWithKey } from '../shared/errorKeys'
import { insideFolder } from '../shared/format'
import { MEDIA_SCHEME } from '../shared/media'
import { resolveBindings } from '../shared/shortcutDefaults'
import { chordToAccelerator } from '../shared/shortcuts'
import { smartPlaylistIds } from '../shared/smartList'
import type {
  CoverExportJob,
  DuplicateReplaceOutcome,
  LibraryHold,
  LibraryStatus,
  LibraryTagUpdate,
  ProcessJob,
  SessionData,
  SessionEdit,
  Settings,
  TrackMetadata,
  WaveformResult,
} from '../shared/types'
import { WINDOW_MIN_SIZE } from '../shared/windowSize'
import { createActiveConversions } from './activeConversions'
import { activity } from './activity'
import {
  analysisCacheStats,
  carryAnalysis,
  clearAnalysisCache,
  configureFileSignatures,
  peekVerdict,
  pruneAnalysisCache,
  WAVEFORM_NAMESPACE,
} from './analysisCache'
import { analysisLimiter } from './analysisLimiter'
import { registerAppleMusicIpc } from './appleMusicIpc'
import { loadLibraryCache } from './appleMusicLibraryCache'
import { locateMusicTracks, musicLocationNow, readMusicGroupings } from './appleMusicPlaylists'
import {
  addToAppleMusic,
  appleMusicEntry,
  appleMusicEntryLocation,
  appleMusicHoldsFile,
  appleMusicLimiter,
  appleMusicMediaFolder,
  batchMusicRunner,
  buildMusicRunningScript,
  type ClosedMusicFacts,
  carryOverToAppleMusicCopy,
  closedMusicFacts,
  deleteFromAppleMusic,
  libraryCacheHoldsTitle,
  markAppleMusicReplacing,
  musicEntryForFile,
  musicListsFiles,
  musicMayHoldFile,
  musicPlaysFile,
  oneMusicLookup,
  readMusicEntryFacts,
  refreshAppleMusicEntry,
  relinkAppleMusicEntry,
  runOsascript,
  updateInAppleMusic,
} from './applemusic'
import { appMenuTemplate } from './appMenu'
import { registerAudioIpc, registerSplitSideIpc, splitsRunning, stopSplits } from './audioIpc'
import { createAutoMarkPending } from './autoMarkPending'
import { createAutoMarker } from './autoMarkWiring'
import { bakenCommand } from './bakenPath'
import { cachedBeatGrid, cachedGridAudit, stopHearing } from './beatGridCache'
import { setBeatportSession } from './beatport'
import { beatportSession, connectBeatport, disconnectBeatport } from './beatportCredentials'
import { ffmpegPath } from './binaries'
import { createBusyPaths } from './busyPaths'
import { AUDIO_ONLY_NAMESPACES } from './carriedAnalysis'
import { clipboardHasImage, readClipboardImage, writeClipboardImage } from './clipboardImage'
import { createQuitIntent, handleGuardedClose } from './closeToQuit'
import { writeCommentToFile } from './commentFileWrite'
import { convertAudioArgs } from './convertAudioArgs'
import { type CopiesProgram, registerCopiesIpc, restoreProgramCopy } from './copiesIpc'
import type { CoverSource } from './cover'
import { createCoverMemo, hasCoverSource, prepareProcessedCover } from './cover'
import { downloadCover, resolveDraggedCover } from './coverDownload'
import { coverThumbPathOf, pruneCoverThumbs } from './coverThumbs'
import {
  installCrashGuards,
  logHandlerFailures,
  wireChildProcessGone,
  wireQuitTrail,
  wireRendererRecovery,
  wireUnresponsive,
} from './crashGuards'
import { createCrashState } from './crashState'
import {
  cueFlowArgs,
  isCueFlowPath,
  readCueFlowFile,
  registersAppScheme,
  routeCueFlow,
  textOfAppLink,
} from './cueFlowIncoming'
import { createCueRefusals } from './cueRefusals'
import { registerCuesIpc } from './cuesIpc'
import { createCueTaste } from './cueTaste'
import { registerCueTasteIpc } from './cueTasteIpc'
import { createSharedEdits } from './cueTasteShared'
import { cachedCueWaveFine } from './cueWaveFineCache'
import { cachedCueWaveWords } from './cueWaveWordsCache'
import { registerDamageIpc } from './damageIpc'
import { damageDeps } from './damageWiring'
import { deckPcmStream } from './deckPcm'
import { registerDjIpc } from './djIpc'
import {
  anyDjProgramRunning,
  createAskToApply,
  createEnsureClosed,
  createQuitProgram,
  DJ_PROCESSES,
  reasonOfDetail,
} from './djProcesses'
import { parseDockFrames } from './dockFrames'
import { type ReplacePair, replaceDuplicates } from './duplicateReplace'
import { registerEmbeddingIpc } from './embeddingIpc'
import { engineCueSource } from './engineCueSource'
import { applyEngineCuesBatch } from './engineCuesWrite'
import {
  addToEngineLibrary,
  dumpEngineLibrary,
  foldLeftJournal,
  restoringEngineDatabase,
  withEngineDatabase,
} from './engineLibrary'
import { engineEdit } from './enginePlaylistEditIpc'
import { engineDatabasePath } from './enginePlaylists'
import { engineRead } from './enginePlaylistsIpc'
import { expandPaths } from './expand'
import { collectionExporters, registerExportIpc } from './exportIpc'
import { registerFeedbackIpc } from './feedback'
import {
  convertAudio,
  hasMovingPicture,
  probeAudio,
  probeDuration,
  probeHeaderDuration,
  probeProperties,
  readMeta,
  readTags,
  toNmlLocation,
} from './ffmpeg'
import { createFileLength } from './fileLength'
import { createFileSignatures } from './fileSignatures'
import { underTheOpenCollection } from './gridReviewCollection'
import { registerGridReviewIpc } from './gridReviewIpc'
import { createGridReviewStore } from './gridReviewStore'
import { createHandGridReview } from './handGridReview'
import { createMenuT, resolveMenuLocale } from './i18n'
import { fileIdentity, isSameFile, looksLikeSameFile, removeRenamedOriginal } from './inplace'
import { createKeepAwake } from './keepAwake'
import { createReplacements } from './landedPath'
import { setLibraryBackupRoot } from './libraryBackups'
import {
  type LibraryLocations,
  libraryCopyInfo,
  libraryTracksIn,
  libraryTracksOf,
  type RootLibraries,
} from './libraryFileUse'
import {
  conversionPrograms,
  currentLibraryStatus,
  discardLeftBehind,
  djLibrariesUse,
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
  rekordboxCollectionPath,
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
  usedByAnyLibrary,
} from './libraryFlushes'
import { listCopies, takeCopy } from './libraryHistory'
import { createLibraryLooks } from './libraryLooks'
import { pathKey } from './libraryPathKey'
import { enginePendingLog, rekordboxPendingLog } from './libraryRestore'
import { followingAll, librarySizeFollower } from './librarySizeFollow'
import { beforeEachLibraryFlush, serialLibraryFlush } from './libraryTagSync'
import { registerListReviewIpc } from './listReviewIpc'
import { listReviewDeps } from './listReviewWiring'
import { createLostFiles } from './lostFiles'
import { registerLostFilesIpc } from './lostFilesIpc'
import { DISK_PROBE, diskOfPath, trackPaths } from './macDrive'
import { macVolumeNames } from './macVolumeName'
import { registerMatchingIpc } from './matchingIpc'
import { createMatchingStore, followConversion } from './matchingStore'
import { createMediaAccess } from './mediaAccess'
import { serveMedia } from './mediaProtocol'
import { mediaFileHeld, releaseMediaFile, trackMediaStream } from './mediaStreams'
import { mediaWriteSettled } from './mediaWrites'
import { createMemoryWatch, processSamples } from './memoryWatch'
import { createMissingFiles } from './missingFiles'
import { createMoments } from './moments'
import { isIssuedPair } from './musicDuplicates'
import { rewriteTagFields } from './musicFieldWrite'
import { createGroupingFill } from './musicGroupingFill'
import { groupingFillDeps, scheduleGroupingFill, volumeAnswers } from './musicGroupingFillWiring'
import { musicReviewLog } from './musicReviewLog'
import { isInternalNavigation, isWebUrl } from './navigation'
import { beginNmlBatch, foldNmlBatch, nmlBatchOutputs, redirectNmlPatch } from './nmlBatch'
import { filesFromArgv, routeOpenedFile } from './openedFiles'
import { configureBackupStore } from './originalKeeper'
import { createOutputReservations } from './outputReservations'
import { createOwnAnalysis } from './ownAnalysis'
import {
  cleanupPlaybackTemps,
  recordPlaybackTempsIn,
  resolvePlayable,
  resolveRecovered,
} from './playback'
import { registerPrepareIpc } from './prepareIpc'
import { createPrepareStore, followPrepared } from './prepareStore'
import { runProcessTrack } from './processTrack'
import { programLeadOfFile } from './programClock'
import { createProgramQueue, type ProgramQueue, type ProgramQueueDeps } from './programQueue'
import { getProvider } from './providers'
import { readFollowingQueue } from './queuedMembership'
import { readThroughQueue } from './queueRead'
import { createQuitConfirm } from './quitConfirm'
import { holdQuitUntilFlushed } from './quitFlush'
import { createQuitGuard, quitDialog } from './quitGuard'
import { trashRecoverably, trashWithoutRoom } from './recoverableTrash'
import { createAwaitingList, noteSettled, settledAdditions } from './rekordboxAwaiting'
import {
  attachEngineRating,
  attachPlaylists,
  beginRekordboxBatch,
  foldRekordboxBatch,
  redirectRekordboxRepoint,
  rekordboxBatchOpen,
  rekordboxBatchTargets,
  stackRepoint,
} from './rekordboxBatch'
import { completeOnClose } from './rekordboxCompleteOnClose'
import { readContentFacts } from './rekordboxContentAdd'
import { rekordboxCueSource } from './rekordboxCueSource'
import { launchRekordbox } from './rekordboxLaunch'
import { markedTracks, readCollectionMarksAt } from './rekordboxLearnFlow'
import { playlistXmlPath, readNodeStamps } from './rekordboxMasterXml'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import {
  analyseAdditions,
  createOwnAnalysedList,
  discardAnalyses,
  ownAnalysisRunner,
  ownAnalysisTurns,
  settleOwnAnalysed,
  settlingOwnAnalysed,
  sweepOwnAnalysis,
  withOwnAnalyses,
} from './rekordboxOwnAnalysed'
import { findRekordboxCollection } from './rekordboxPath'
import {
  keyOf,
  registerPathAliasesIpc,
  rekordboxEdit,
  rekordboxQueueReads,
  rekordboxRead,
} from './rekordboxPlaylistsIpc'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { adjustProvisional, createProvisionalList } from './rekordboxProvisional'
import { appliedPart, fileStore } from './rekordboxQueue'
import { rekordboxQueueSection } from './rekordboxQueueIpc'
import type { QueueOp } from './rekordboxQueueOps'
import { createSessionBackup } from './rekordboxSessionBackup'
import { rekordboxShiftOfFile } from './rekordboxTimeline'
import { todayWavesRunner, wavesWritten } from './rekordboxWaveWrite'
import { takeBackAnswers, takeBackUnapplied } from './relocatedAnswers'
import { entryStillAt } from './removeEverywhere'
import { statBumpOf, windowSnapshotOf } from './rendererInput'
import { registerReplacedIpc } from './replacedIpc'
import {
  createReplacedStore,
  followingPrograms,
  keepReplacedForReview,
  leaveOutWhereStayed,
} from './replacedStore'
import { registerRisesIpc } from './risesIpc'
import { registerRowWavesIpc } from './rowWavesIpc'
import { applySeratoBatch } from './seratoBatch'
import {
  listSeratoCopies,
  recoverSeratoCopies,
  removeOldSeratoSessionCopy,
  restoreSeratoCopy,
  seratoCopyKey,
  takeSeratoCopy,
} from './seratoCopies'
import { seratoCueSource } from './seratoCueSource'
import { seratoLibraryRoots } from './seratoLibrary'
import { recoverSeratoTemps } from './seratoLibraryWrite'
import { seratoEdit } from './seratoPlaylistEditIpc'
import { seratoRead } from './seratoPlaylistsIpc'
import { repointSerato, settleSeratoRepoint } from './seratoRepoint'
import {
  clearPreviousSession,
  loadLastSession,
  loadPreviousSession,
  saveLastSession,
} from './session'
import {
  configDirHasSettings,
  defaultConfigDir,
  getConfigDir,
  getSettings,
  migrateBackupLimits,
  migrateBackupPolicy,
  migrateFindReplaceKey,
  migrateImportFields,
  migrateMixInBars,
  migrateOtherTagsLast,
  migrateProviderDefaults,
  recordConversion,
  recordDonationOpened,
  recordStat,
  runMigrations,
  sanitizeSettingsPatch,
  saveSettings,
  setConfigDir,
  settingsForRenderer,
  settingsPatchEffects,
  smartListLibrary,
} from './settings'
import { MUSIC_ANSWER_MS, registerShellIpc } from './shellIpc'
import { createDayWatch } from './smartListDays'
import { registerSmartListIpc } from './smartListIpc'
import { createSmartListStore } from './smartListStore'
import {
  createdIdInQueue,
  createSmartSync,
  followingSmartMoves,
  forgetDiscarded,
  type SmartSync,
} from './smartListSync'
import { sourceStat } from './sourceStat'
import { createStickyConflict } from './stickyConflict'
import { leftAloneAmong } from './surcoLeavesAlone'
import { surcoSeparatorFile } from './surcoSeparator'
import { createSurcoTrash } from './surcoTrash'
import { snapshotTagsInWorker, tagChangeDetail } from './tagChanges'
import { createTagIndex, forgetConverted } from './tagIndex'
import { tagIndexDeps } from './tagIndexWiring'
import { sendLogsTo } from './threadLog'
import { createTmpManifest } from './tmpManifest'
import { traktorCueSource } from './traktorCueSource'
import { applyTraktorBatch } from './traktorCuesWrite'
import { onTraktorDisks } from './traktorDisks'
import { bootVolumeName, syncCollection } from './traktorNmlLibrary'
import {
  cachedTraktorDetection,
  collectionsTraktorUses,
  collectionTraktorUses,
  detectTraktorNmlPaths,
  sameCollection,
} from './traktorNmlPath'
import {
  discardedRelocations,
  heldTraktorPaths,
  holdInQueue,
  type QueuedNmlPatch,
  stackNmlPatch,
  syncQueuedPatches,
} from './traktorPatchQueue'
import { traktorEdit } from './traktorPlaylistEditIpc'
import { nmlPath } from './traktorPlaylists'
import { traktorRead } from './traktorPlaylistsIpc'
import { addsOnFor } from './transferAdds'
import { registerTransferIpc } from './transferIpc'
import { boundedRootLibraries } from './transferRoots'
import type { TransferRunner } from './transferRun'
import { registerTrashIpc } from './trashIpc'
import { wireUpdateDelivery } from './updateDelivery'
import { classifyUpdateError, isFeedStillUploading, summarizeUpdateError } from './updateErrors'
import { updateMode } from './updateMode'
import { restartIntoUpdate } from './updateQuit'
import { armUpdateRecheck, onlyWhenAutoUpdates } from './updateRecheck'
import { createUpdateRetry } from './updateRetry'
import { registerUsbExportIpc } from './usbExportIpc'
import { WINDOWS_DRIVES } from './usbVolumes'
import { checkFile, fileReaders } from './verifyFile'
import {
  appVerifyRegistry,
  queueVerification,
  registerVerifyIpc,
  snapshotLibraries,
  verifyUpdateSender,
} from './verifyIpc'
import {
  checkAppleMusic,
  fileLikeForMusic,
  type MusicExpect,
  musicHoldsFile,
  musicPathKey,
  musicReaders,
} from './verifyMusic'
import type { FlushOutcome, TraktorWrite } from './verifyRegistry'
import { withRecordedRun } from './verifyRun'
import { applyVirtualdjBatch } from './virtualdjBatch'
import {
  listVirtualdjCopies,
  recoverVirtualdjCopies,
  restoreVirtualdjCopy,
  takeVirtualdjCopy,
  virtualdjCopyKey,
} from './virtualdjCopies'
import { virtualdjCueSource } from './virtualdjCueSource'
import { virtualdjLibraryRoots, virtualdjWindowsRoots } from './virtualdjLibrary'
import { virtualdjEdit } from './virtualdjPlaylistEditIpc'
import { virtualdjRead } from './virtualdjPlaylistsIpc'
import { repointVirtualdjTracks, virtualdjBitrateKbps } from './virtualdjTrackWrite'
import { waitingCueQueueSection } from './waitingCueQueueIpc'
import { onWatchedFilesChanged } from './watchedFiles'
import { dirRoots, FolderWatcher } from './watcher'
import { limitWebPermissions } from './webPermissions'
import { createWindowConfirm } from './windowConfirm'
import { loadWindowState, resolveWindowBounds, saveWindowState, showWhenReady } from './windowState'
import {
  analysisWavesInThread,
  ownAnalysisInThread,
  readRekordbox,
  readSerato,
  readTraktor,
  releaseOwnAnalysisThread,
  runInWorker,
} from './worker'
import { zoomFit } from './zoomFit'

// At module load so even a throw during startup leaves a trace in the log file.
installCrashGuards(process, log)
logHandlerFailures(ipcMain, log)
const crashState = createCrashState(
  createMemoryWatch({
    metrics: () => processSamples(app.getAppMetrics()),
    now: Date.now,
    logger: log,
    highMb: 3072,
    size: 20,
  }),
)
wireChildProcessGone(app, log, (type) => crashState.watch.dump(`${type} gone`))
wireQuitTrail(app, log, {
  version: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  os: process.getSystemVersion(),
})
setLibraryBackupRoot(join(app.getPath('userData'), 'backups'))

if (!app.requestSingleInstanceLock()) app.exit(0)
app.on('second-instance', (_event, argv) => {
  openFilesFromArgv(argv)
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

// Must run before app ready: a privileged scheme can stream and respond to fetch,
// which is what lets the renderer's <audio> element seek through a local file
// served by surco:// instead of buffering the whole thing across IPC.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_SCHEME,
    // corsEnabled: the mix decks fetch media in CORS mode so Web Audio may read it.
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

// macOS hands over files opened from Finder ("Open With Surco"), dropped on the dock
// icon, or double-clicked through the open-file event — never argv. One event per file.
// On a cold launch it fires before the window (and renderer) exist, so buffer those
// paths for the renderer to drain on mount via files:pending; once a window is up, push
// live opens straight to it. Registered at module load so the early cold-launch events
// aren't missed.
const pendingFiles: string[] = []
// Tracks every path the renderer may legitimately stream through surco://; the
// protocol handler refuses anything not in here. Module-scoped because the
// open-file event below can fire before the window (and registerIpc) exist.
const mediaAccess = createMediaAccess()
// Closes the race a concurrent batch opens: module-scoped so every process:track
// call (each its own IPC invocation) shares one registry of output paths currently
// being written.
const outputReservations = createOutputReservations()
// Lets process:cancel reach an encode already in flight, not just ones not yet
// started — module-scoped for the same reason as outputReservations above.
const activeConversions = createActiveConversions()
const keepAwake = createKeepAwake(powerSaveBlocker)
// One hold per batch the renderer began, kept until that batch's library flush settles: the
// waits between tracks (a Music artwork read, a re-read of a changed file) run in the
// renderer, where no track job holds the Mac.
const batchHolds: (() => void)[] = []
// A page that reloads, closes or dies sends no end for the batches it began.
const dropBatchHolds = (): void => {
  for (const release of batchHolds.splice(0)) release()
}
const seratoWriting = createBusyPaths()
const quitIntent = createQuitIntent()
let cueSavesClosed = false
let unsavedCueTracks: ReadonlySet<string> = new Set()
// A file-name conflict prompts once per collision, so a batch of similarly-named rips used
// to interrupt N times. When the user ticks "apply to the rest", that decision is remembered
// here and reused for every later conflict in the same run — module-scoped so it persists
// across the separate process:track IPC calls a batch fans out into, and cleared at the top
// of each run (process:batch-begin) so it never leaks a stale choice into the next batch.
const stickyConflict = createStickyConflict()
async function takeCopyAndAnnounce(...args: Parameters<typeof takeCopy>) {
  try {
    return await takeCopy(...args)
  } finally {
    broadcast('copies:changed', null)
  }
}
// One dated copy of the rekordbox collection per momento (a conversion run, a cue save...),
// taken before the momento's first write. Module-scoped for the same reason as
// stickyConflict: a run fans out into separate process:track calls, and they all have to
// agree that the copy is already taken.
const rekordboxSessionBackup = createSessionBackup({
  take: takeCopyAndAnnounce,
  companionsOf: (path) => (basename(path) === 'master.db' ? [playlistXmlPath(path)] : []),
  skip: (path) => basename(path) === 'masterPlaylists6.xml',
})
// The same for the Engine DJ library, which a run can repoint as well.
const engineSessionBackup = createSessionBackup({ take: takeCopyAndAnnounce })
const traktorSessionBackup = createSessionBackup({ take: takeCopyAndAnnounce })
const virtualdjSessionBackup = createSessionBackup({
  take: async (_path, _companions, reason) => {
    try {
      return takeVirtualdjCopy(virtualdjCopies(), reason)
    } finally {
      broadcast('copies:changed', null)
    }
  },
})
const seratoSessionBackup = createSessionBackup({
  take: async (_path, _companions, reason) => {
    try {
      return takeSeratoCopy(seratoCopies(), reason)
    } finally {
      broadcast('copies:changed', null)
    }
  },
})
const seratoSessionCopy = () => seratoSessionBackup.ensure(seratoCopyKey(seratoRoots()))
const seratoCopies = () => ({
  backupDir: join(app.getPath('userData'), 'serato-backups'),
  roots: seratoRoots,
})
// What Traktor names each disk mounted in /Volumes, every disk asked at once.
const traktorVolumeNames = (mounts: string[]) => macVolumeNames('/Volumes', mounts)

// macOS makes and removes a folder there for each disk it mounts or lets go, and looking at
// /Volumes itself reaches no disk. Windows has nothing of the kind.
const missingLibraries = createMissingFiles(() => {
  if (process.platform === 'win32') return undefined
  try {
    return String(statSync('/Volumes').mtimeMs)
  } catch {
    return undefined
  }
})
function seratoRoots() {
  try {
    const volumes = readdirSync('/Volumes').map((name) => join('/Volumes', name))
    return seratoLibraryRoots(app.getPath('home'), volumes, missingLibraries.exists)
  } catch {
    return seratoLibraryRoots(app.getPath('home'), [])
  }
}
const virtualdjDir = (): string => getSettings().virtualdjLibraryDir
const virtualdjLibrary = (): string =>
  existsSync(join(virtualdjDir(), 'database.xml')) ? virtualdjDir() : ''
const virtualdjRoots = () =>
  process.platform === 'win32'
    ? virtualdjWindowsRoots(virtualdjDir(), () => WINDOWS_DRIVES)
    : virtualdjLibraryRoots(virtualdjDir(), '/Volumes', missingLibraries.exists)
const virtualdjSessionCopy = () => virtualdjSessionBackup.ensure(virtualdjCopyKey(virtualdjRoots()))
const virtualdjCopies = () => ({
  backupDir: join(app.getPath('userData'), 'virtualdj-backups'),
  roots: virtualdjRoots,
})
const rootLibraries = (): RootLibraries => ({
  serato: seratoRoots(),
  virtualdj: virtualdjRoots(),
})
const libraryDisks = () => ({
  home: app.getPath('home'),
  virtualdjDir: virtualdjDir(),
  ...(process.platform === 'win32' ? { letters: WINDOWS_DRIVES } : { volumes: '/Volumes' }),
  note: missingLibraries.noting(),
})
// The same libraries for whoever only reads them: each disk is looked at off the main thread,
// where a sleeping NAS froze the window. Off the plan or the answer after a short while...
const promptRootLibraries = (): Promise<RootLibraries> => boundedRootLibraries(libraryDisks())
// ...or waited for, and an error past a minute, where a library left out would be a wrong answer.
const everyRootLibrary = (timeoutMs = 60_000): Promise<RootLibraries> =>
  boundedRootLibraries({
    ...libraryDisks(),
    silent: 'fail',
    probe: { ...DISK_PROBE, timeoutMs },
  })
// A library may have been made on a disk since it was found without one. Windows remembers
// nothing of its disks, so there is nothing to look at again.
const libraryLooks = createLibraryLooks({
  ask: async (ms) => {
    if (process.platform !== 'win32') await everyRootLibrary(ms)
  },
  forget: missingLibraries.forget,
})
beforeEachLibraryFlush(libraryLooks.again)
// The batch may have made the first library of the drives its tracks are on.
const afterAdding = (ops: QueueOp[]) => () =>
  missingLibraries.forget(trackPaths(ops).map(diskOfPath))
// What is shown of the libraries: a disk is given time to wake, since a copy told without its
// cues may be the one removed, and one that never answers leaves out its own library alone.
const shownRootLibraries = (): Promise<RootLibraries> =>
  everyRootLibrary().catch(promptRootLibraries)

let endConversionBatch: ((sender: WebContents) => Promise<boolean>) | undefined

const sessions = {
  rekordbox: rekordboxSessionBackup,
  traktor: traktorSessionBackup,
  engine: engineSessionBackup,
  serato: seratoSessionBackup,
  virtualdj: virtualdjSessionBackup,
}
const moments = createMoments(sessions)
let flushEmbeddings: () => Promise<void> = async () => {}
let embeddingsPending: () => boolean = () => false
// Comment writes to the audio files run from the cues IPC, registered inside whenReady.
let commentsWriting: () => boolean = () => false
let stopComments: () => Promise<void> = async () => {}
// The grouping fill from Music, built inside whenReady; the quit waits for a write landing.
let groupingFillPending: () => boolean = () => false
let stopGroupingFill: () => Promise<void> = async () => {}
let updateQuitting = false
const broadcast = (channel: string, payload: unknown): void => {
  for (const win of BrowserWindow.getAllWindows())
    if (!win.webContents.isDestroyed()) win.webContents.send(channel, payload)
}
// The file dates seen last launch answer the cache lookups at once; each is checked against
// the disk in the background once the opening reads have had their head start.
const FILE_CHECK_DELAY_MS = 3000
const fileDatesStore = fileStore(join(app.getPath('userData'), 'file-dates.json'))
const matchingStore = createMatchingStore(join(app.getPath('userData'), 'matching-pairs.json'))
const smartListStore = createSmartListStore(
  join(app.getPath('userData'), 'smart-lists.json'),
  (program) => smartListLibrary(getSettings(), program),
)
const tagIndex = createTagIndex(
  join(app.getPath('userData'), 'tag-index.json'),
  tagIndexDeps({ current: (path) => fileSignatures.current(path) }),
)
// Built with the DJ table inside registerIpc; the queue watches below fire only after that.
let smartSync: SmartSync | null = null
const syncSmartLists = (only?: string[], paths?: string[] | 'all'): void => {
  smartSync?.run(only, paths).catch((err) => log.warn(`smart lists did not sync: ${String(err)}`))
}
setInterval(
  createDayWatch({
    now: () => new Date(),
    lists: () => smartListStore.all(),
    sync: () => syncSmartLists(),
  }),
  60_000,
).unref()
const syncSmartListsWritten = (paths: string[]): void => syncSmartLists(undefined, paths)
// onClosed fires just before the watch may apply the program's queue. Waiting for the queue to
// settle usually lets this run read a queued create's playlist; when the apply starts later,
// the create keeps waiting and the next trigger links it.
const syncSmartListsOnClose = (program: CueProgram): void => {
  setTimeout(() => {
    void programQueues[program].queue.settled().then(() => syncSmartLists())
  }, 0)
}
const replacedStore = createReplacedStore(join(app.getPath('userData'), 'replaced-tracks.json'))
const replacements = createReplacements()
const prepareStore = createPrepareStore(join(app.getPath('userData'), 'prepare.json'))
const gridReviewStore = underTheOpenCollection(
  createGridReviewStore(join(app.getPath('userData'), 'grid-reviews.json')),
  { configured: () => getSettings().rekordboxDbPath ?? '', found: () => findRekordboxCollection() },
)
const answersTakenBack = (changed: boolean): void => {
  if (changed) broadcast('gridReviews:changed', null)
}
const leaveOutAndTell = (program: CueProgram, paths: string[]): void => {
  if (leaveOutWhereStayed(replacedStore, program, paths)) broadcast('replaced:changed', null)
}
const leaveTraktorOutWhereStayed = (write: FlushOutcome['traktor']): void => {
  if (typeof write === 'object' && write.stayed) leaveOutAndTell('traktor', write.stayed)
}
const fileSignatures = createFileSignatures({
  load: () => {
    try {
      return JSON.parse(fileDatesStore.read() ?? '{}')
    } catch {
      return {}
    }
  },
  save: (dates) => fileDatesStore.write(JSON.stringify(dates)),
  stat: sourceStat,
  verifyStat: (path) => sourceStat(path),
  onChanged: (files) => broadcast('files:changed', files),
  defer: (run) => setTimeout(() => void run(), FILE_CHECK_DELAY_MS),
})
configureFileSignatures(fileSignatures)
setInterval(() => fileSignatures.flush(), 5000).unref()
app.on('will-quit', () => fileSignatures.flush())
const engineLibraryPath = (): string =>
  currentLibraryStatus().engine.found ? getSettings().engineLibraryDir : ''
// The tab reads the collection Settings names or, without one, the newest Traktor found;
// cues are written only to the one the DJ confirmed in Settings (see traktorNmlPath.ts).
// The cue column asks for this path once per row, and reading the Native Instruments folder
// each time took ~0.5 s of the main thread while a 20,000-track playlist opened (measured
// 04/12): detection runs only without a usable collection in Settings, and is kept while
// the folder's date stays the same.
const installedTraktors = cachedTraktorDetection(
  (dir) => {
    try {
      return readdirSync(dir)
    } catch {
      return []
    }
  },
  (dir) => {
    try {
      return statSync(dir).mtimeMs
    } catch {
      return null
    }
  },
)
const traktorReadPath = (): string =>
  nmlPath(getSettings().traktorNmlPath, () => installedTraktors(app.getPath('home')), existsSync)
// Whether a DJ program or Music uses the file. Music counts too: an entry on this path would
// stay on a file that no longer gets the new tags. Whether Music is asked is the caller's word
// (askMusic), so the run and the editor's question follow one rule. A Music that can't answer
// counts as holding it, like an unreadable library, and a closed one is never opened (see
// musicMayHoldFile).
type MusicLookup = {
  run: typeof runOsascript
  closed: ClosedMusicFacts['of']
}
const musicBatchRunner = batchMusicRunner()
const musicBatchFacts = closedMusicFacts()
const musicBatch: MusicLookup = { run: musicBatchRunner.run, closed: musicBatchFacts.of }
const resetMusicBatch = () => {
  musicBatchRunner.reset()
  musicBatchFacts.reset()
}
const libraryHoldsFile = async (
  path: string,
  meta: TrackMetadata | undefined,
  askMusic: boolean,
  music: MusicLookup,
  byFileName = false,
): Promise<LibraryHold> => {
  const libraries = await librariesHolding(path, {
    traktorRead: traktorReadPath,
    rootLibraries: everyRootLibrary,
    pending: pendingLibraryTargets,
  })
  if (libraries) return libraries
  if (!askMusic || process.platform !== 'darwin') return false
  return musicHoldOf(path, meta, music, byFileName)
}
const musicHoldOf = async (
  path: string,
  meta: TrackMetadata | undefined,
  music: MusicLookup,
  byFileName: boolean,
): Promise<LibraryHold> => {
  // The tags are read only once Music can match them, and outside the limiter: held through a
  // read on a slow disk, it kept every other file's question to Music waiting.
  const titles = async () => {
    const own = await readMeta(path)
    return [...new Set([meta?.title ?? '', own.tags.title].filter(Boolean))]
  }
  try {
    return await musicMayHoldFile(
      path,
      titles,
      music.closed(path),
      (script, options) => appleMusicLimiter.run(() => music.run(script, options)),
      musicPathKey,
      byFileName,
    )
  } catch {
    return 'unverified'
  }
}
const holdsInAnyLibrary = async (path: string, titles: string[]): Promise<boolean> => {
  await settleSeratoRepoint(path, {
    queue: programQueues.serato.queue,
    serial: serialLibraryFlush,
    isRunning: DJ_PROCESSES.serato.isRunning,
    onApplied: programQueues.serato.announceApplied,
    onThrew: () => queueChecks.settled('serato', 'threw'),
  })
  await libraryLooks.beforeLettingGo()
  return usedByAnyLibrary(path, titles, {
    traktorRead: traktorReadPath,
    rootLibraries,
    ...(process.platform === 'darwin' && { musicEntries: musicReaders.entriesForFile }),
    fileTitle: async (file) => (await readTags(file)).title,
    fileLike: fileLikeForMusic,
    ...(process.platform === 'darwin' && { musicHolds: musicHoldsFile }),
  })
}
const traktorWritePath = (): string => {
  const path = getSettings().traktorNmlPath
  return path && existsSync(path) ? path : ''
}
const libraryLocations = async (
  roots: () => Promise<RootLibraries>,
): Promise<LibraryLocations> => ({
  rekordbox: rekordboxCollectionPath(),
  engine: getSettings().engineLibraryDir,
  traktor: traktorReadPath(),
  ...(await roots()),
})
const autoMarkPending = createAutoMarkPending(
  fileStore(join(app.getPath('userData'), 'auto-mark-pending.json')),
)
const autoMarker = createAutoMarker({
  enabled: () => getSettings().cueAutoMarkNew,
  settings: getSettings,
  pending: autoMarkPending,
  tracksOf: async (paths, program) =>
    libraryTracksIn(program, await libraryLocations(everyRootLibrary), paths, {
      realPath: (p: string) => realpathSync(p),
    }),
  exists: (path) =>
    access(path).then(
      () => true,
      () => false,
    ),
  source: (program) => cueSources[program],
  queue: (program) => {
    const { queue, applyQuietly } = programQueues[program]
    return {
      enqueue: (ops) => queue.enqueue(ops),
      queuedOps: () => queue.queuedOps(),
      cuesOp: (contentId) => queue.cuesOp(contentId),
      state: () => queue.state(),
      busy: () => queue.busy(),
      applyQuietly: () => applyQuietly(),
    }
  },
  taste: () => cueTaste.profile()?.taste ?? null,
  refused: () => cueRefusals.refusals(),
  unsaved: () => unsavedCueTracks,
  reviews: () => gridReviewStore.list(),
  provisional: { add: (entry) => provisionalCues.add(entry) },
  review: replacedStore,
  listed: () => broadcast('replaced:changed', null),
  poke: (program) => programQueues[program].watch.poke(),
})
// A section is ready once the renderer has its queue: tracks still waiting from an earlier run
// are tried then, the way rekordbox's provisional cues are adjusted at launch.
const markAndPoke = (program: CueProgram) => () => {
  void autoMarker.mark(program)
  programQueues[program].watch.poke()
}
// Surco's own analysis of a track it added to rekordbox, written there before rekordbox analyses
// it. Behind a setting no control shows, off by default (rekordboxOwnAnalysis in types.ts).
const ownAnalysisRoot = join(app.getPath('userData'), 'own-analysis')
const ownAnalysis = createOwnAnalysis({
  root: ownAnalysisRoot,
  run: ownAnalysisRunner({
    ffmpegPath,
    properties: probeProperties,
    duration: (path) => probeDuration(path),
    shift: rekordboxShiftOfFile,
    limit: (task) => analysisLimiter.run(task, 'low'),
    work: ownAnalysisInThread,
  }),
})
// A save the DJ waits on, so its decode goes ahead of the background passes.
const todayWaves = todayWavesRunner({
  ffmpegPath,
  properties: probeProperties,
  duration: (path) => probeDuration(path),
  shift: rekordboxShiftOfFile,
  work: analysisWavesInThread,
})
const ownAnalysisFolders = {
  queued: (): QueueOp[] => rekordboxQueue.everyQueuedOp(),
  discard: ownAnalysis.discard,
  turn: ownAnalysisTurns(),
}
const ownAnalysed = createOwnAnalysedList(
  fileStore(join(app.getPath('userData'), 'rekordbox-own-analysed.json')),
)
const ownAnalysedNow = settlingOwnAnalysed(ownAnalysed, () =>
  settleOwnAnalysed({ list: ownAnalysed, collection: rekordboxCollectionPath, key: keyOf }),
)
const settleOwnRekordboxAnalysed = ownAnalysedNow.settle
// Off the opening path, and before any analysis starts, so the sweep never meets one half-way.
const ownAnalysisSwept = new Promise((done) => setTimeout(done, FILE_CHECK_DELAY_MS)).then(() =>
  sweepOwnAnalysis(ownAnalysisRoot, ownAnalysisFolders.queued()),
)
const analyseRekordboxAdditions = analyseAdditions({
  enabled: () => getSettings().rekordboxOwnAnalysis,
  analyse: async (path) => {
    await ownAnalysisSwept
    return ownAnalysis.analyse(path)
  },
  discard: ownAnalysis.discard,
  enqueue: (op) => rekordboxQueue.enqueue([op]),
  apply: () => applyRekordboxQueueQuietly(),
  collection: rekordboxCollectionPath,
  list: ownAnalysed,
  queued: ownAnalysisFolders.queued,
  turn: ownAnalysisFolders.turn,
  waiting: () => rekordboxQueue.queuedOps(),
  writable: async (at) => readRekordbox(at, await keyOf(at), 'rekordbox7', undefined),
  rested: releaseOwnAnalysisThread,
})
const reviewHandGrids = createHandGridReview({
  read: (contentId) => cueSources[programOf(contentId)].trackCues(contentId),
  accept: (ref, gridFingerprint) => gridReviewStore.accept(ref, gridFingerprint),
  changed: () => broadcast('gridReviews:changed', null),
})
// Registered with the IPC, inside whenReady; every queue tells it of its applies and discards.
let transferRunner: TransferRunner | null = null
// What the open Llevar a modal read of a library is stale once that library's queue wrote.
let forgetTransferReads: ((program: DjProgram) => void) | null = null
const queueSettled: ProgramQueueDeps['settled'] = (program, result) => {
  queueChecks.settled(program, result)
  const done = appliedPart(result)
  // Every write of the rekordbox queue ends here, the one a batch asks for at once and the
  // one that waits for rekordbox to close, so this is the only place that knows a row was added.
  noteSettled(program, done, awaiting, rekordboxQueueWatch)
  void analyseRekordboxAdditions(settledAdditions(program, done))
  void autoMarker.settled(program, done)
  forgetTransferReads?.(program)
  transferRunner
    ?.settled(program, result)
    .catch((err) => log.warn(`transfer did not hear a queue apply: ${String(err)}`))
  reviewHandGrids(done).catch((err) =>
    log.warn(`hand-saved grids could not be taken as reviewed: ${String(err)}`),
  )
}
// The DJ's discard and a restore from Copias both end here, even with nothing queued.
const queueDiscarded = (program: CueProgram): void => {
  queueChecks.discarded(program)
  transferRunner
    ?.cleared(program)
    .catch((err) => log.warn(`transfer did not hear a queue cleared: ${String(err)}`))
}
const programQueueDeps: ProgramQueueDeps = {
  broadcast,
  settled: queueSettled,
  discarded: (program, ops) => {
    if (program === 'rekordbox') answersTakenBack(takeBackAnswers(ops, gridReviewStore))
    autoMarker.discarded(
      program,
      ops.map((op) => op.id),
    )
    if (program === 'rekordbox') void discardAnalyses(ops, ownAnalysisFolders)
    if (
      forgetDiscarded(
        smartListStore,
        program,
        ops.map((op) => op.id),
      )
    ) {
      broadcast('smartLists:changed', null)
      syncSmartLists()
    }
    transferRunner
      ?.discarded(program, ops)
      .catch((err) => log.warn(`transfer did not hear a queue discard: ${String(err)}`))
  },
  dropped: (program, op) => {
    if (program === 'rekordbox') answersTakenBack(takeBackAnswers([op], gridReviewStore))
    transferRunner
      ?.dropped(program, op)
      .catch((err) => log.warn(`transfer did not hear an op taken out: ${String(err)}`))
  },
  moments,
  serial: serialLibraryFlush,
  processes: DJ_PROCESSES,
}
// Where repoints not written yet take their tracks: each program's waiting queue, and the
// rekordbox and Traktor batches whose one write comes at the batch's end.
const pendingLibraryTargets = (): string[] => [
  ...(['rekordbox', 'engine', 'serato', 'virtualdj'] as const).flatMap((program) =>
    programQueues[program].queue.queuedRepoints().map((r) => r.to),
  ),
  ...heldTraktorPaths(programQueues.traktor.queue.queuedRepoints(), bootVolumeName()).values(),
  ...rekordboxBatchTargets(),
  ...nmlBatchOutputs(),
]
// While a repoint waits in its program's queue the library still lists the old file, so the
// playlists field reads a converted track's membership through these moves.
const queuedMovesOf = (program: DjProgram): Map<string, string> =>
  program === 'traktor'
    ? heldTraktorPaths(programQueues.traktor.queue.queuedRepoints(), bootVolumeName())
    : new Map(programQueues[program].queue.queuedRepoints().map((r) => [r.from, r.to]))
const programQueues = {
  rekordbox: createProgramQueue(
    {
      program: 'rekordbox',
      queue: {
        store: fileStore(join(app.getPath('userData'), 'rekordbox-queue.json')),
        collection: rekordboxCollectionPath,
        configured: () => getSettings().rekordboxDbPath,
        applyBatch: withOwnAnalyses(
          (collectionPath, ops, ensureClosed, stillQueued) =>
            applyRekordboxBatch(collectionPath, ops, {
              ensureClosed,
              stillQueued,
              sessionBackup: (path) => sessions.rekordbox.ensure(path),
              realPath: (p: string) => realpathSync(p),
              waves: todayWaves,
            }).then((result) => {
              for (const file of wavesWritten(ops, result)) todayWaves.forget(file)
              return result
            }),
          {
            enabled: () => getSettings().rekordboxOwnAnalysis,
            list: ownAnalysed,
            ...ownAnalysisFolders,
          },
        ),
        repoint: async (collectionPath, list) => {
          const results = await repointRekordbox(collectionPath, list, sessions, provisionalCues)
          leaveOutAndTell('rekordbox', queueLeftBehind(list, results))
          verifyRegistry.rekordboxWritten(list, results)
          queueChecks.repointed('rekordbox', results)
          return results
        },
        nodeStamps: async (collectionPath) => readNodeStamps(collectionPath),
        onChange: (state) =>
          broadcast(DJ_CUE_QUEUE_CHANGED, { program: 'rekordbox', value: state }),
        stack: stackRepoint,
        ordered: true,
        onDiscard: (list) => leaveOutAndTell('rekordbox', discardLeftBehind(list)),
        onSettled: (ops, outcomes) =>
          answersTakenBack(takeBackUnapplied(ops, outcomes, gridReviewStore)),
      },
      alwaysWatch: () =>
        getSettings().completeCuesOnClose ||
        provisionalCues.all().length > 0 ||
        awaiting.state().tracks > 0 ||
        autoMarker.waiting('rekordbox'),
      onClosed: () => {
        void completeOnClose({
          enabled: () => getSettings().completeCuesOnClose,
          collection: rekordboxCollectionPath,
          flow: () => activeCueFlow(getSettings()),
          queue: rekordboxQueue,
          unsaved: () => unsavedCueTracks,
          otherAudio: (ids) =>
            leftAloneAmong(
              ids,
              async (some) => (await cueSources.rekordbox.lengthsOf?.(some)) ?? {},
              () => gridReviewStore.list(),
            ),
        })
        adjustProvisionalCues()
        void awaiting.settle()
        void settleOwnRekordboxAnalysed().finally(() => autoMarker.mark('rekordbox'))
        syncSmartListsOnClose('rekordbox')
      },
      // rekordbox may still be writing its collection just after it quits.
      onStillClosed: () => void awaiting.retry(),
    },
    programQueueDeps,
  ),
  engine: createProgramQueue(
    {
      program: 'engine',
      queue: {
        store: fileStore(join(app.getPath('userData'), 'engine-cue-queue.json')),
        collection: engineLibraryPath,
        configured: () => getSettings().engineLibraryDir,
        applyBatch: (libraryDir, ops, ensureClosed, stillQueued) =>
          applyEngineCuesBatch(libraryDir, ops, {
            ensureClosed,
            stillQueued,
            sessionBackup: (path) => sessions.engine.ensure(path),
          }),
        repoint: async (libraryDir, list) => {
          const results = await repointEngineQueued(libraryDir, list, sessions)
          leaveOutAndTell('engine', queueLeftBehind(list, results))
          queueChecks.repointed('engine', results)
          return results
        },
        nodeStamps: async () => ({}),
        onChange: (state) => broadcast(DJ_CUE_QUEUE_CHANGED, { program: 'engine', value: state }),
        addsTracks: false,
        stack: stackRepoint,
        onDiscard: (list) => leaveOutAndTell('engine', discardLeftBehind(list)),
      },
      alwaysWatch: () => autoMarker.waiting('engine'),
      onClosed: () => {
        void autoMarker.mark('engine')
        syncSmartListsOnClose('engine')
      },
    },
    programQueueDeps,
  ),
  traktor: createProgramQueue<QueuedNmlPatch, 'traktor'>(
    {
      program: 'traktor',
      queue: {
        store: fileStore(join(app.getPath('userData'), 'traktor-cue-queue.json')),
        collection: traktorWritePath,
        configured: () => getSettings().traktorNmlPath,
        applyBatch: (nml, ops, ensureClosed, stillQueued) =>
          applyTraktorBatch(nml, ops, {
            ensureClosed,
            stillQueued,
            session: sessions.traktor,
            volumeNames: traktorVolumeNames,
          }),
        repoint: async (nml, patches) => {
          let write: TraktorWrite = 'failed'
          const results = await syncQueuedPatches(
            nml,
            patches,
            async (path, list) => {
              const result = await syncCollection(path, list, sessions.traktor)
              write = traktorWrite(list, result)
              leaveTraktorOutWhereStayed(write)
              return result
            },
            bootVolumeName(),
          )
          queueChecks.repointed('traktor', results, write)
          return results
        },
        nodeStamps: async () => ({}),
        onChange: (state) => broadcast(DJ_CUE_QUEUE_CHANGED, { program: 'traktor', value: state }),
        addsTracks: false,
        stack: stackNmlPatch,
        onDiscard: (patches) =>
          leaveOutAndTell('traktor', discardedRelocations(patches, bootVolumeName())),
      },
      alwaysWatch: () => autoMarker.waiting('traktor'),
      onClosed: () => {
        void autoMarker.mark('traktor')
        syncSmartListsOnClose('traktor')
      },
    },
    programQueueDeps,
  ),
  serato: createProgramQueue(
    {
      program: 'serato',
      queue: {
        store: fileStore(join(app.getPath('userData'), 'serato-cue-queue.json')),
        collection: () => join(app.getPath('home'), 'Music', '_Serato_'),
        applyBatch: (_library, ops, ensureClosed, stillQueued) =>
          applySeratoBatch(ops, {
            roots: seratoRoots,
            volumes: '/Volumes',
            backupDir: join(app.getPath('userData'), 'serato-backups'),
            ensureClosed,
            stillQueued,
            converting: (file) =>
              activeConversions.isConverting(file) || outputReservations.holds(file),
            writing: seratoWriting,
            tracking: tmpManifest,
            rewritten: followLibrarySize,
            seratoOpen: DJ_PROCESSES.serato.isRunning,
            sessionBackup: seratoSessionCopy,
          }).finally(afterAdding(ops)),
        repoint: async (_library, list) => {
          const results = await repointSerato(list, {
            roots: seratoRoots,
            backupDir: join(app.getPath('userData'), 'serato-backups'),
            seratoOpen: DJ_PROCESSES.serato.isRunning,
            sessionBackup: seratoSessionCopy,
          })
          queueChecks.repointed('serato', results)
          return results
        },
        nodeStamps: async () => ({}),
        onChange: (state) => broadcast(DJ_CUE_QUEUE_CHANGED, { program: 'serato', value: state }),
        addsTracks: false,
        onDiscard: (list) => leaveOutAndTell('serato', discardLeftBehind(list)),
      },
      alwaysWatch: () => autoMarker.waiting('serato'),
      onClosed: () => {
        void autoMarker.mark('serato')
        syncSmartListsOnClose('serato')
      },
    },
    programQueueDeps,
  ),
  virtualdj: createProgramQueue(
    {
      program: 'virtualdj',
      queue: {
        store: fileStore(join(app.getPath('userData'), 'virtualdj-cue-queue.json')),
        collection: virtualdjLibrary,
        configured: virtualdjDir,
        applyBatch: (_library, ops, ensureClosed, stillQueued) =>
          applyVirtualdjBatch(ops, {
            roots: virtualdjRoots,
            volumes: '/Volumes',
            backupDir: join(app.getPath('userData'), 'virtualdj-backups'),
            ensureClosed,
            stillQueued,
            virtualdjOpen: DJ_PROCESSES.virtualdj.isRunning,
            sessionBackup: virtualdjSessionCopy,
          }).finally(afterAdding(ops)),
        repoint: async (_library, list) => {
          const results = await repointVirtualdjTracks(list, {
            roots: virtualdjRoots,
            backupDir: join(app.getPath('userData'), 'virtualdj-backups'),
            virtualdjOpen: DJ_PROCESSES.virtualdj.isRunning,
            sessionBackup: virtualdjSessionCopy,
            lengthOf: async (path) => (await probeDuration(path)) ?? undefined,
            audioOf: async (path) => {
              const audio = await probeAudio(path)
              return {
                sampleRate: Number(audio.sampleRate) || undefined,
                bitrateKbps: virtualdjBitrateKbps(audio),
              }
            },
          })
          leaveOutAndTell('virtualdj', queueLeftBehind(list, results))
          queueChecks.repointed('virtualdj', results)
          return results
        },
        nodeStamps: async () => ({}),
        onChange: (state) =>
          broadcast(DJ_CUE_QUEUE_CHANGED, { program: 'virtualdj', value: state }),
        addsTracks: false,
        stack: stackRepoint,
        onDiscard: (list) => leaveOutAndTell('virtualdj', discardLeftBehind(list)),
      },
      alwaysWatch: () => autoMarker.waiting('virtualdj'),
      onClosed: () => {
        void autoMarker.mark('virtualdj')
        syncSmartListsOnClose('virtualdj')
      },
    },
    programQueueDeps,
  ),
} satisfies { [P in CueProgram]: { program: P } }
const rekordboxQueue = programQueues.rekordbox.queue
const announceApplied = programQueues.rekordbox.announceApplied
const rekordboxQueueWatch = programQueues.rekordbox.watch
const applyRekordboxQueueQuietly = programQueues.rekordbox.applyQuietly
const engineCueQueue = programQueues.engine.queue
const engineCueQueueWatch = programQueues.engine.watch
const applyEngineCueQueueQuietly = programQueues.engine.applyQuietly
const traktorCueQueue = programQueues.traktor.queue
const announceTraktorApplied = programQueues.traktor.announceApplied
const traktorCueQueueWatch = programQueues.traktor.watch
// A conversion run's collection patches held because Traktor stayed open or the write
// failed: written as soon as Traktor is closed, without asking again. Held for a drive that
// is unplugged, nothing is tried: the watch waits for the collection to be back.
const applyTraktorCueQueueQuietly = programQueues.traktor.applyQuietly
const seratoCueQueue = programQueues.serato.queue
const seratoCueQueueWatch = programQueues.serato.watch
const virtualdjCueQueue = programQueues.virtualdj.queue
const virtualdjCueQueueWatch = programQueues.virtualdj.watch
const provisionalCues = createProvisionalList(
  fileStore(join(app.getPath('userData'), 'rekordbox-provisional.json')),
  () => {
    rekordboxQueueWatch.poke()
    tellAwaiting()
  },
)
const awaiting = createAwaitingList({
  store: fileStore(join(app.getPath('userData'), 'rekordbox-awaiting.json')),
  collection: rekordboxCollectionPath,
  provisional: () => provisionalCues.all(),
  key: keyOf,
  onChange: (state) => broadcast(DJ_REKORDBOX_AWAITING_CHANGED, state),
})
// The count of tracks with cues depends on the provisional list, which the awaiting list
// does not watch, so a change there is told to the window by hand.
function tellAwaiting(): void {
  awaiting.tell()
}
const markedRekordboxTracks = async (): Promise<number> =>
  markedTracks(rekordboxCollectionPath(), await keyOf(rekordboxCollectionPath()))
sendLogsTo(log)
const DJ_IDLE_AFTER_S = 60
const DJ_IDLE_CHECK_MS = 2000
const djIdle = (): boolean =>
  BrowserWindow.getFocusedWindow() === null || powerMonitor.getSystemIdleTime() >= DJ_IDLE_AFTER_S
const whenDjIdle = (): Promise<void> =>
  new Promise((resolve) => {
    const check = (): void => {
      if (djIdle()) resolve()
      else setTimeout(check, DJ_IDLE_CHECK_MS).unref()
    }
    check()
  })
// Idle for the DJ and nothing sounding: a deck left playing on its own is a set going on.
const whenFillIdle = async (): Promise<void> => {
  await whenDjIdle()
  while (sounding) {
    await new Promise((resolve) => setTimeout(resolve, DJ_IDLE_CHECK_MS).unref())
    await whenDjIdle()
  }
}
// Late enough that the opening reads of every collection have gone first, and often enough
// that a grouping typed in Music reaches the smart lists within minutes.
const GROUPING_FILL_FIRST_MS = 2 * 60_000
const GROUPING_FILL_EVERY_MS = 10 * 60_000
const cueTaste = createCueTaste(fileStore(join(app.getPath('userData'), 'cue-taste.json')), {
  marked: markedRekordboxTracks,
  readCollection: (rest) =>
    readCollectionMarksAt(rekordboxCollectionPath(), rest, (id) => !!rekordboxQueue.cuesOp(id)),
  whenIdle: whenDjIdle,
  tune: (tracks) => runInWorker<TunedTaste | null>({ type: 'tuneDrops', tracks }),
  shared: createSharedEdits(getConfigDir),
  onLearned: () => broadcast('cues:profileChanged', null),
})
const cueRefusals = createCueRefusals(fileStore(join(app.getPath('userData'), 'cue-refusals.json')))
const adjustProvisionalCues = (): void => {
  adjustProvisional({
    list: provisionalCues,
    collection: rekordboxCollectionPath,
    queue: rekordboxQueue,
    newId: randomUUID,
    unsaved: () => unsavedCueTracks,
  })
  tellAwaiting()
}
const adjustProvisionalCuesOnLaunch = async (): Promise<void> => {
  const closed = !(await DJ_PROCESSES.rekordbox.isRunning())
  if (provisionalCues.all().length > 0 && closed) adjustProvisionalCues()
  if (closed) void awaiting.settle()
  const settled = closed ? settleOwnRekordboxAnalysed() : undefined
  rekordboxQueueWatch.poke()
  await settled
}
const cueSourceHost = {
  collection: rekordboxCollectionPath,
  beatGrid: cachedBeatGrid,
  gridAudit: cachedGridAudit,
  words: cachedCueWaveWords,
  fine: cachedCueWaveFine,
}
// A wave Surco already drew (decoded from the file, so its length), or else the header, never
// a decode.
const fileLengthMs = createFileLength({
  peek: (path) =>
    peekVerdict<WaveformResult, number>(WAVEFORM_NAMESPACE, path, (wave) => wave.durationSec),
  header: probeHeaderDuration,
})
const cueSources = {
  rekordbox: rekordboxCueSource({
    ...cueSourceHost,
    queue: rekordboxQueue,
    applyQuietly: () => applyRekordboxQueueQuietly(),
    ownAnalysed: (collection, contentId) => ownAnalysedNow.has(collection, contentId),
    fileMs: fileLengthMs,
  }),
  engine: engineCueSource(
    {
      libraryDir: () => getSettings().engineLibraryDir,
      queue: engineCueQueue,
      applyQuietly: () => applyEngineCueQueueQuietly(),
      words: cachedCueWaveWords,
      fileMs: fileLengthMs,
      reviews: () => gridReviewStore.list(),
    },
    rekordboxCollectionPath,
    cachedBeatGrid,
    cachedGridAudit,
  ),
  traktor: traktorCueSource(
    {
      nml: traktorReadPath,
      bootVolume: () => bootVolumeName(),
      queue: traktorCueQueue,
      applyQuietly: () => applyTraktorCueQueueQuietly(),
      words: cachedCueWaveWords,
      fine: cachedCueWaveFine,
      fileMs: fileLengthMs,
      reviews: () => gridReviewStore.list(),
    },
    rekordboxCollectionPath,
    cachedBeatGrid,
    cachedGridAudit,
  ),
  serato: seratoCueSource(
    {
      queue: seratoCueQueue,
      applyQuietly: () => programQueues.serato.applyQuietly(),
      words: cachedCueWaveWords,
      fine: cachedCueWaveFine,
      fileMs: fileLengthMs,
      reviews: () => gridReviewStore.list(),
    },
    rekordboxCollectionPath,
  ),
  virtualdj: virtualdjCueSource(
    {
      roots: virtualdjRoots,
      words: cachedCueWaveWords,
      fine: cachedCueWaveFine,
      fileMs: fileLengthMs,
      reviews: () => gridReviewStore.list(),
      beatGrid: cachedBeatGrid,
      queue: virtualdjCueQueue,
      applyQuietly: () => programQueues.virtualdj.applyQuietly(),
    },
    rekordboxCollectionPath,
  ),
}
const followEngineSize = librarySizeFollower({
  enabled: () => getSettings().syncEngineDj,
  enqueue: engineCueQueue.enqueue,
  apply: () => applyEngineCueQueueQuietly(),
})
const followVirtualdjSize = librarySizeFollower({
  enabled: () => getSettings().syncVirtualdj,
  enqueue: virtualdjCueQueue.enqueue,
  apply: () => programQueues.virtualdj.applyQuietly(),
})
const followLibrarySize = followingAll(followEngineSize, followVirtualdjSize)
// What each conversion is checked against after its batch and each queue apply (see
// verifyRegistry.ts).
const musicUnreadable = async () =>
  ({ place: 'appleMusic', state: 'unreadable', detail: { key: 'musicUnreadable' } }) as const
const verifyRegistry = appVerifyRegistry({
  emit: verifyUpdateSender(() => BrowserWindow.getAllWindows().map((w) => w.webContents)),
  paths: {
    rekordbox: rekordboxCollectionPath,
    engine: engineLibraryPath,
    traktor: traktorWritePath,
    virtualdj: virtualdjRoots,
    serato: seratoRoots,
  },
  realPath: (p) => realpathSync(p),
  bootVolume: () => bootVolumeName(),
  // Music exists only on macOS.
  readMusic:
    process.platform === 'darwin'
      ? (e: MusicExpect) => checkAppleMusic(e, musicReaders)
      : musicUnreadable,
  queues: {
    rekordbox: {
      enqueue: rekordboxQueue.enqueue,
      apply: () => applyRekordboxQueueQuietly(),
      at: rekordboxCollectionPath,
      holds: rekordboxQueue.holdsRepoint,
    },
    engine: {
      enqueue: engineCueQueue.enqueue,
      apply: () => applyEngineCueQueueQuietly(),
      at: engineLibraryPath,
      holds: engineCueQueue.holdsRepoint,
    },
    traktor: {
      enqueue: traktorCueQueue.enqueue,
      apply: () => applyTraktorCueQueueQuietly(),
      at: traktorWritePath,
      holds: traktorCueQueue.holdsRepoint,
    },
    virtualdj: {
      enqueue: virtualdjCueQueue.enqueue,
      apply: () => programQueues.virtualdj.applyQuietly(),
      at: virtualdjLibrary,
      holds: virtualdjCueQueue.holdsRepoint,
    },
    serato: {
      enqueue: seratoCueQueue.enqueue,
      apply: () => programQueues.serato.applyQuietly(),
      at: () => seratoRoots()[0]?.dir ?? '',
      holds: seratoCueQueue.holdsRepoint,
    },
  },
})
const queueChecks = queueVerification(verifyRegistry)
// A batch adding N tracks that share one album cover used to re-run the ffmpeg encode N
// times. Shares one prepareProcessedCover per distinct (source, opts) across the
// concurrent process:track calls a batch fans out into — same module-scoped-per-run
// shape as stickyConflict above, replaced (not reset) at process:batch-begin so a
// finished batch's entries are never reused across an unrelated later run.
let coverMemo = createCoverMemo(prepareProcessedCover)
// The trail a crash or force-quit mid-encode leaves for the NEXT launch to sweep.
// Always userData (never a user music folder), so a corrupt or stale manifest
// only ever risks deleting paths this app itself wrote.
const tmpManifest = createTmpManifest(join(app.getPath('userData'), 'pending-tmp.json'), {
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
recordPlaybackTempsIn(tmpManifest)
// Surco's own trash: every original a conversion replaces or renames away, and every
// delete on a volume with no OS Trash, kept for a while (see surcoTrash.ts). Local disk
// on purpose, like the manifest above: the one place a bad write can be undone from.
const surcoTrash = createSurcoTrash(join(app.getPath('userData'), 'trash'), () =>
  trashLimits(getSettings()),
)
configureBackupStore(surcoTrash, () => getSettings().backupPolicy, trashWithoutRoom)
// Up means drained, not loaded: the page finishes loading before React subscribes to
// open-files, and a push in that gap is lost. The list subscribes as it drains files:pending.
let filesDrained = false
function openFile(path: string): void {
  mediaAccess.allow(path)
  const win = BrowserWindow.getAllWindows()[0]
  routeOpenedFile(path, {
    window: () => (win ? { drained: filesDrained } : null),
    ready: () => app.isReady(),
    createWindow,
    send: (paths) => win?.webContents.send('open-files', paths),
    pending: pendingFiles,
  })
}
// A shared cue flow takes the same cold-launch path as an opened audio file: buffered
// until the renderer drains cueFlow:pending on mount, pushed on cue-flow once it is up.
// Up means drained, not loaded: the page finishes loading before React subscribes, and a
// push in that gap is lost. The renderer subscribes first and drains right after.
const pendingCueFlows: string[] = []
let cueFlowsDrained = false
function takeCueFlow(text: string): void {
  const win = BrowserWindow.getAllWindows()[0]
  routeCueFlow(text, {
    window: () => (win ? { drained: cueFlowsDrained } : null),
    ready: () => app.isReady(),
    createWindow,
    send: (flow) => win?.webContents.send('cue-flow', flow),
    pending: pendingCueFlows,
  })
}
async function openCueFlowFile(path: string): Promise<void> {
  takeCueFlow((await readCueFlowFile(path)) ?? '')
}
app.on('open-file', (event, path) => {
  event.preventDefault()
  if (isCueFlowPath(path)) void openCueFlowFile(path)
  else openFile(path)
})
// A clicked surcoapp:// link on macOS. On a cold launch it fires before app ready, which
// is why it is registered here at module load next to open-file.
app.on('open-url', (event, url) => {
  event.preventDefault()
  takeCueFlow(textOfAppLink(url))
})
if (
  registersAppScheme({
    platform: process.platform,
    packaged: app.isPackaged,
    windowsStore: process.windowsStore === true,
  })
)
  app.setAsDefaultProtocolClient('surcoapp')
// Windows has no open-file or open-url: "Open with Surco" and a clicked surcoapp:// link
// arrive as argv, on a cold launch here and to the running instance through
// second-instance above.
function openFilesFromArgv(argv: string[]): void {
  if (process.platform !== 'win32') return
  for (const path of filesFromArgv(argv, existsSync)) openFile(path)
  const { files, links } = cueFlowArgs(argv, existsSync)
  for (const path of files) void openCueFlowFile(path)
  for (const link of links) takeCueFlow(textOfAppLink(link))
}
openFilesFromArgv(process.argv)

// A single flat file name (the cover-export .jpg): slashes are illegal characters here
// and become dashes. Deliberately different from inplace.ts's sanitizeOutputName, where
// "/" is a real subfolder separator the file-name template supports — collapsing the two
// would either break subfolders there or let a "/" escape the save dialog's folder here.
function sanitizeFilename(name: string): string {
  return name
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

// The locale every native menu/dialog string resolves against: a language pinned
// in Settings wins over the OS, so "Surco in Spanish" means the menu bar and
// native dialogs too, not just the renderer UI.
function menuLocale(): string {
  return resolveMenuLocale(getSettings().language, app.getLocale())
}

const ensureClosed = createEnsureClosed({
  processes: DJ_PROCESSES,
  ask: createWindowConfirm({
    ipc: ipcMain,
    native: (win, opts) =>
      (win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)).then(
        (r) => r.response,
      ),
  }),
  t: (key) => createMenuT(menuLocale())(key),
})

const quitConfirm = createQuitConfirm({
  ipc: ipcMain,
  native: async (win, running, exporting, unsavedCues, playing) => {
    const options = quitDialog(createMenuT(menuLocale()), running, exporting, unsavedCues, playing)
    const { response } = await (win
      ? dialog.showMessageBox(win, options)
      : dialog.showMessageBox(options))
    return response === 0
  },
})

const askToApply = createAskToApply({ processes: DJ_PROCESSES })
const quitProgram = createQuitProgram({ processes: DJ_PROCESSES })

// Set while a user-triggered update check is in flight so the updater's result
// events surface a dialog or toast; the silent startup check leaves it false and
// stays quiet.
let manualUpdateCheck = false

// Assigned inside the packaged-only updater block; the menu item and the toast's
// Retry button both funnel through it so every check shares the same failure path.
let requestUpdateCheck: (() => void) | null = null

// Set by registerIpc on macOS and Windows; the quit guard asks about a running export and
// stops it before the app goes.
let usbExport: { busy: () => boolean; stop: () => Promise<void> } | null = null

const currentUpdateMode = (): ReturnType<typeof updateMode> =>
  updateMode({ packaged: app.isPackaged, windowsStore: process.windowsStore === true })

function checkForUpdates(win: BrowserWindow): void {
  const mode = currentUpdateMode()
  if (mode !== 'updater') {
    const t = createMenuT(menuLocale())
    const message = t(mode === 'store' ? 'updatesFromStore' : 'updatesDevOnly')
    dialog.showMessageBox(win, { type: 'info', message })
    return
  }
  manualUpdateCheck = true
  requestUpdateCheck?.()
}

function buildAppMenu(win: BrowserWindow): void {
  const t = createMenuT(menuLocale())
  // The About panel's credits follow the menu's language: the menu rebuilds on
  // every Settings language change, so refreshing them here keeps the panel in
  // step without its own listener (options merge over the boot-time defaults).
  app.setAboutPanelOptions({ credits: t('aboutCredits') })
  // Every custom item triggers a command by id, the same registry the palette
  // and keyboard shortcuts use. Items whose accelerator is already owned by the
  // renderer keymap pass registerAccelerator:false so the shortcut shows in the
  // menu without firing twice — and use keymapMenuClick so the keyboard
  // accelerator is left to the keymap (preserving its "not while typing in a
  // field" guard; Space would otherwise start playback mid-search and ⌘⌫ would
  // delete a track mid-edit), while a mouse click of the item still runs it.
  const run = (id: string): void => win.webContents.send('menu:command', id)
  // Menu accelerators are display-only labels generated from the same bindings the
  // renderer keymap uses (registerAccelerator:false leaves the keystroke to it), so a
  // rebind in Settings shows here too. Undefined when the command was unbound.
  const bindings = resolveBindings(getSettings().shortcutOverrides, process.platform === 'darwin')
  const accel = (id: string): string | undefined => {
    const chord = bindings.get(id)
    return chord?.length ? chordToAccelerator(chord) : undefined
  }
  const template = appMenuTemplate({
    appName: app.name,
    t,
    accel,
    run,
    checkForUpdates: () => checkForUpdates(win),
    mac: process.platform === 'darwin',
    windows: process.platform === 'win32',
    view: {
      listWaves: getSettings().showListWaves,
      stackedWaves: getSettings().showStackedWaves ?? true,
      listPositions: getSettings().showListPositions,
      railNames: getSettings().showRailNames,
      sidebar: getSettings().showSidebar,
    },
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

const WINDOW_DEFAULT_SIZE = { width: 1320, height: 820 }

function windowStatePath(): string {
  return join(app.getPath('userData'), 'window-state.json')
}

function createWindow(): BrowserWindow {
  const savedState = loadWindowState(windowStatePath())
  const win = new BrowserWindow({
    ...resolveWindowBounds(
      savedState?.bounds ?? null,
      screen.getAllDisplays().map((display) => display.workArea),
      WINDOW_DEFAULT_SIZE,
      WINDOW_MIN_SIZE,
    ),
    minWidth: WINDOW_MIN_SIZE.width,
    minHeight: WINDOW_MIN_SIZE.height,
    show: false,
    // Without this the window is SHOWN before it can paint, so it sits black for ~4s.
    // ready-to-show fires off the load, not off a rendered frame: measured at 232ms while
    // the renderer's first frame only arrived at ~4000ms — that gap is the black rectangle.
    // The flag lets the still-hidden window compose, so ready-to-show waits for real
    // content and the window appears (measured ~4160ms) just after the first frame
    // (~4021ms) instead of nearly four seconds before it. It trades "empty window sooner"
    // for "no black window at all", which is the point of the show-when-ready pattern.
    // The ~4s to that first frame is NOT app work — the main process finishes under 152ms,
    // imports evaluate in 77ms, an IPC round trip answers in 1ms, and a bare rAF before
    // React fires at 73ms; it reproduces with the CSS import removed, with hardware
    // acceleration off, and running electron directly instead of through preview.
    paintWhenInitiallyHidden: true,
    titleBarStyle: 'hiddenInset',
    // Centre the macOS traffic lights in the 48px (h-12) toolbar: the default inset sits them
    // near the top of a standard-height title bar, so on the taller toolbar they float high.
    // y = (toolbar height − dot height) / 2; x keeps the platform's standard left inset.
    trafficLightPosition: { x: 19, y: 18 },
    backgroundColor: '#09090d',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      // The renderer runs untrusted-ish content (Discogs data, file tags); the OS
      // sandbox is defense-in-depth on top of contextIsolation. Requires the CJS
      // preload emitted by electron.vite.config.ts.
      sandbox: true,
    },
  })

  showWhenReady(win, savedState?.maximized ?? false)
  // Closed before it was ever shown, the window has nothing new to save, and it would be saved
  // as not maximized.
  win.once('ready-to-show', () =>
    win.on('close', () => {
      try {
        saveWindowState(windowStatePath(), {
          bounds: win.getNormalBounds(),
          maximized: win.isMaximized(),
        })
      } catch (err) {
        log.warn('window state save failed', String(err))
      }
    }),
  )
  wireRendererRecovery(win.webContents, log, (crash) => {
    crashState.record(crash)
    crashState.watch.dump('render process gone')
  })
  wireUnresponsive(win.webContents, log, Date.now, 10_000)
  // Stream background-work events (Discogs/Bandcamp searches, cover downloads,
  // conversions) to the renderer's activity panel. Detach on close so the emitter
  // never sends into a destroyed webContents.
  const offActivity = activity.subscribe((event) => {
    if (!win.isDestroyed()) win.webContents.send('activity:event', event)
  })
  win.on('closed', offActivity)
  // Closing mid-batch used to kill the running conversions and silently drop everything
  // still queued, so the DJ came back to a half-converted crate with no sign of where it
  // stopped. Ask first, and only while ffmpeg is actually running — a quiet app must
  // still close on the first click. The flag makes the confirmed close fall straight
  // through instead of re-prompting, and covers ⌘Q too, since app.quit() closes the
  // window and lands right back here.
  // A USB export is asked about the same way; a confirmed quit stops it at the next track
  // (or lets the databases finish) and closes once baken has reported.
  // Each window starts with cue saves open: a window closed on macOS leaves Surco running.
  cueSavesClosed = false
  // A new window, or a reload of this one, has a renderer that is not listening yet.
  cueFlowsDrained = false
  filesDrained = false
  const quitGuard = createQuitGuard({
    count: activeConversions.count,
    batchOpen: rekordboxBatchOpen,
    exporting: () => usbExport?.busy() ?? false,
    settle: () => usbExport?.stop() ?? Promise.resolve(),
    writing: () =>
      rekordboxQueue.busy() ||
      engineCueQueue.busy() ||
      traktorCueQueue.busy() ||
      seratoCueQueue.busy() ||
      virtualdjCueQueue.busy(),
    finishWriting: () =>
      Promise.all([
        rekordboxQueue.settled(),
        engineCueQueue.settled(),
        traktorCueQueue.settled(),
        seratoCueQueue.settled(),
        virtualdjCueQueue.settled(),
      ]).then(() => undefined),
    unsavedCues: () => unsavedCueTracks.size,
    playing: () => sounding,
    onConfirm: () => {
      cueSavesClosed = true
    },
    // Staying turns down an update's quit too: the next plain quit must not install it.
    confirm: (running, exporting, unsavedCues, playing) =>
      quitConfirm(win, running, exporting, unsavedCues, playing).then((quit) => {
        if (!quit) updateQuitting = false
        return quit
      }),
  })
  win.on('close', (event) =>
    handleGuardedClose(event, {
      guard: quitGuard,
      intent: quitIntent,
      killAll: activeConversions.killAll,
      close: () => win.close(),
    }),
  )
  // Let the renderer pause its background analyze sweep while the window is hidden,
  // so it stops spawning ffmpeg in the background, and resume it on focus.
  win.on('blur', () => win.webContents.send('window:focus', false))
  win.on('focus', () => win.webContents.send('window:focus', true))
  win.on('focus', () => void libraryLooks.again())
  // The renderer dies with the window without sending a final pause, so a track
  // playing at close would otherwise leave the Dock animating forever.
  win.on('closed', stopDockAnimation)
  // A page that dies or a window that closes never says it stopped, and silence must not
  // keep asking on the next quit.
  win.on('closed', () => {
    sounding = false
  })
  win.webContents.on('render-process-gone', () => {
    sounding = false
  })
  win.on('closed', dropBatchHolds)
  win.webContents.on('render-process-gone', dropBatchHolds)
  buildAppMenu(win)

  // Popups are always denied; a web link is handed to the browser, anything else
  // (file://, a custom scheme, javascript:) is dropped so it can't be launched
  // outside the sandbox.
  win.webContents.setWindowOpenHandler((details) => {
    if (isWebUrl(details.url)) shell.openExternal(details.url)
    if (isDonationUrl(details.url)) recordDonationOpened()
    return { action: 'deny' }
  })

  const appUrl = process.env.ELECTRON_RENDERER_URL
    ? process.env.ELECTRON_RENDERER_URL
    : `file://${join(__dirname, '../renderer/index.html')}`
  // The SPA never navigates its own top frame, so a navigation off the app origin
  // means a compromised renderer trying to load a remote page (escaping the local
  // CSP). Block it; a web link goes to the browser instead.
  win.webContents.on('will-navigate', (event, url) => {
    if (isInternalNavigation(url, appUrl)) return
    event.preventDefault()
    if (isWebUrl(url)) shell.openExternal(url)
  })

  win.webContents.on('did-start-loading', () => {
    dropBatchHolds()
    const rekordbox = foldRekordboxBatch()
    const nml = foldNmlBatch()
    if (rekordbox || nml) endConversionBatch?.(win.webContents)
  })
  win.webContents.on('did-start-loading', () => {
    cueFlowsDrained = false
    filesDrained = false
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

// One folder watcher per window: it re-scans the folders a crate was loaded from and tells
// that window's renderer the folder's current audio list, which the renderer diffs to
// surface "N new tracks". Lazily created on the first folder load and torn down with the
// window so a closed crate stops holding OS watches.
const folderWatchers = new WeakMap<BrowserWindow, FolderWatcher>()

function watcherFor(win: BrowserWindow): FolderWatcher {
  let watcher = folderWatchers.get(win)
  if (!watcher) {
    watcher = new FolderWatcher((root, files) => {
      if (win.isDestroyed()) return
      // Grant the new tracks media access before announcing them, or the surco:// handler
      // would 403 a play on a watched track — it'd appear in the list and player but stay mute.
      onWatchedFilesChanged(
        mediaAccess,
        outputReservations.isReserved,
        (r, f) => win.webContents.send('folders:changed', r, f),
        root,
        files,
      )
    })
    folderWatchers.set(win, watcher)
    win.on('closed', () => watcher?.close())
  }
  return watcher
}

// Dock playing animation (macOS): the renderer rasterizes the icon frames — main
// has no DOM to render the SVG — and reports the <audio> element's play/pause.
let dockFrames: NativeImage[] = []
let dockResting: NativeImage | null = null
let dockPlaying = false
// Whether the list's player or a deck is sounding, as the page reports it: quitting asks first
// then, as rekordbox does, so a stray ⌘Q never cuts the music in the room.
let sounding = false
// The files a deck or an audition holds, as the page reports them, NFC.
let heldPaths = new Set<string>()
let dockTimer: NodeJS.Timeout | null = null

function syncDockAnimation(): void {
  const wasAnimating = dockTimer !== null
  if (dockTimer) {
    clearInterval(dockTimer)
    dockTimer = null
  }
  if (dockPlaying && dockFrames.length > 0) {
    let frame = 0
    dockTimer = setInterval(() => {
      app.dock?.setIcon(dockFrames[frame])
      frame = (frame + 1) % dockFrames.length
    }, 100)
  } else if (wasAnimating && dockResting) {
    // Restore only after having animated, so the shipped .icns stays untouched
    // until the player is first used.
    app.dock?.setIcon(dockResting)
  }
}

function stopDockAnimation(): void {
  dockPlaying = false
  syncDockAnimation()
}

// Dragging a track row out needs an icon the instant the gesture starts: startDrag
// rejects an empty icon and can't await one mid-drag. The track's own art makes the
// drag legible, but only when it's at hand as a data: URL — createFromDataURL is
// synchronous, unlike fetching a Discogs http cover, which would have to await. A
// track with no usable cover falls back to the app icon, loaded once.
const TRACK_DRAG_ICON_POINTS = 48
function dragIconOf(image: NativeImage): NativeImage {
  const pixels = TRACK_DRAG_ICON_POINTS * 2
  return nativeImage.createFromBuffer(image.resize({ width: pixels, height: pixels }).toPNG(), {
    scaleFactor: 2,
  })
}
let trackDragIconCache: NativeImage | null = null
function genericDragIcon(): NativeImage {
  if (!trackDragIconCache)
    trackDragIconCache = dragIconOf(
      nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png')),
    )
  return trackDragIconCache
}
function trackDragIcon(coverUrl?: string): NativeImage {
  const stored = coverUrl ? coverThumbPathOf(coverUrl) : null
  const cover = stored
    ? nativeImage.createFromPath(stored)
    : coverUrl?.startsWith('data:')
      ? nativeImage.createFromDataURL(coverUrl)
      : null
  if (cover && !cover.isEmpty()) return dragIconOf(cover)
  return genericDragIcon()
}

function registerIpc(): void {
  // Synchronous so the preload can expose api.version as a plain value.
  ipcMain.on('window:zoom-check', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    const area = screen.getDisplayMatching(win.getBounds()).workArea
    const fit = zoomFit(e.sender.getZoomLevel(), area, WINDOW_MIN_SIZE)
    if (fit.level !== e.sender.getZoomLevel()) e.sender.setZoomLevel(fit.level)
    win.setMinimumSize(fit.minimum.width, fit.minimum.height)
    const bounds = win.getBounds()
    if (bounds.width >= fit.minimum.width && bounds.height >= fit.minimum.height) return
    const width = Math.max(bounds.width, fit.minimum.width)
    const height = Math.max(bounds.height, fit.minimum.height)
    win.setBounds({
      x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
      width,
      height,
    })
  })

  ipcMain.on('app:version', (e) => {
    e.returnValue = app.getVersion()
  })

  ipcMain.on('dock:frames', (_e, payload: unknown) => {
    const parsed = parseDockFrames(payload)
    if (!parsed) return
    dockResting = nativeImage.createFromDataURL(parsed.resting)
    dockFrames = parsed.frames.map((frame) => nativeImage.createFromDataURL(frame))
    // Frames can land after the first play already started (they rasterize async),
    // so apply the current state instead of waiting for the next play/pause.
    syncDockAnimation()
  })

  ipcMain.on('playback:sounding', (_e, on: unknown) => {
    sounding = on === true
  })
  ipcMain.on('playback:held', (_e, paths: unknown) => {
    heldPaths = new Set(
      Array.isArray(paths)
        ? paths.filter((p): p is string => typeof p === 'string').map((p) => p.normalize('NFC'))
        : [],
    )
  })

  ipcMain.on('dock:playing', (_e, playing: boolean) => {
    // Re-sending the current state must not restart the cycle mid-loop (switching
    // tracks while playing re-fires 'play' without an intervening pause).
    if (playing === dockPlaying) return
    dockPlaying = playing
    syncDockAnimation()
  })

  ipcMain.handle('settings:get', () => settingsForRenderer(getSettings()))
  ipcMain.handle('settings:set', (e, patch: Partial<Settings>) => {
    const next = saveSettings(sanitizeSettingsPatch(patch))
    const effects = settingsPatchEffects(patch)
    if (effects.rebuildMenu) {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (win) buildAppMenu(win)
    }
    if (effects.pokeRekordboxWatch) rekordboxQueueWatch.poke()
    if (effects.clearAutoMarkPending) autoMarkPending.clearWaiting()
    const queues = { rekordbox: rekordboxQueue, engine: engineCueQueue, traktor: traktorCueQueue }
    for (const program of effects.announce) queues[program].announce()
    if (effects.syncSmartLists) {
      // A library switch changes which links the windows' lists carry, before any sync writes.
      broadcast('smartLists:changed', null)
      syncSmartLists()
    }
    return settingsForRenderer(next)
  })

  setBeatportSession(beatportSession)
  ipcMain.handle('beatport:connect', async (_e, username: string, password: string) =>
    settingsForRenderer(await connectBeatport(username, password)),
  )
  ipcMain.handle('beatport:disconnect', () => settingsForRenderer(disconnectBeatport()))

  // Fire-and-forget lifetime-tally bumps from the renderer (imports, listens, match
  // applies). The key is allowlisted here — this channel takes renderer input, so an
  // arbitrary string must not reach the settings file as a new property.
  ipcMain.on('stats:record', (_e, key: unknown, by?: unknown) => {
    const bump = statBumpOf(key, by)
    if (bump) recordStat(bump.key, bump.by)
  })

  // Renderer crashes forwarded into the shared log file, so a "the app went blank"
  // report has something a user can attach. Validated like stats:record — this
  // channel takes renderer input.
  ipcMain.on('log:renderer', (_e, message: unknown, stack?: unknown) => {
    if (typeof message !== 'string') return
    log.error('[renderer]', message, typeof stack === 'string' ? stack : '')
  })
  // A decision the renderer takes that the log should keep (why an original stayed).
  ipcMain.on('diag:snapshot', (_e, snapshot: unknown) => {
    const window = windowSnapshotOf(snapshot)
    if (window) crashState.watch.window(window)
  })
  ipcMain.on('log:info', (_e, message: unknown) => {
    if (typeof message === 'string') log.info('[renderer]', message)
  })

  // The reopen-last-session pair: the renderer saves the loaded paths and staged
  // edits as they change and asks for them back at launch to offer restoring the
  // previous crate — edits included, so a crash never loses unapplied metadata.
  ipcMain.handle('session:get', () => loadLastSession())
  ipcMain.handle('session:get-previous', () => loadPreviousSession())
  ipcMain.handle('session:clear-previous', () => clearPreviousSession())
  ipcMain.handle(
    'session:set',
    (
      _e,
      paths: string[],
      edits: Record<string, SessionEdit>,
      view?: unknown,
      baked?: SessionData['baked'],
      sides?: SessionData['sides'],
    ) => saveLastSession(paths, edits, view, baked, sides),
  )
  // The renderer's last write as its page goes away. The reply is set even when the write
  // throws, or the blocked renderer would never be let go.
  ipcMain.on(
    'session:set-sync',
    (
      e,
      paths: string[],
      edits: Record<string, SessionEdit>,
      view?: unknown,
      baked?: SessionData['baked'],
      sides?: SessionData['sides'],
    ) => {
      try {
        saveLastSession(paths, edits, view, baked, sides)
      } finally {
        e.returnValue = null
      }
    },
  )

  ipcMain.handle('settings:getConfigDir', () => getConfigDir())
  ipcMain.handle('settings:defaultConfigDir', () => defaultConfigDir())
  // Switching the settings folder takes effect immediately (no Save step): it moves
  // where settings.json lives, returning the settings now in effect from that folder.
  const pickedConfigDirs = new Set<string>()
  ipcMain.handle('settings:setConfigDir', (_e, dir: string | null) => {
    if (dir !== null && !pickedConfigDirs.has(dir)) throw errorWithKey('pathNotAllowed')
    return settingsForRenderer(setConfigDir(dir))
  })

  ipcMain.handle('cache:stats', () => analysisCacheStats())
  ipcMain.handle('cache:clear', () => clearAnalysisCache())

  ipcMain.handle('settings:configDirHasSettings', (_e, dir: string) => {
    if (!pickedConfigDirs.has(dir)) throw errorWithKey('pathNotAllowed')
    return configDirHasSettings(dir)
  })

  ipcMain.handle('dialog:pickConfigDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: createMenuT(menuLocale())('dialogConfigDir'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (canceled) return null
    pickedConfigDirs.add(filePaths[0])
    return filePaths[0]
  })

  ipcMain.handle('dialog:pickFiles', async () => {
    // macOS lets one dialog select both files and folders; Windows and Linux force a
    // directory-only picker the moment 'openDirectory' is present, so only mac gets it.
    // The renderer expands whatever comes back, so a picked folder imports like a dropped one.
    const properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> =
      process.platform === 'darwin'
        ? ['openFile', 'openDirectory', 'multiSelections']
        : ['openFile', 'multiSelections']
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: createMenuT(menuLocale())('dialogPickTracks'),
      properties,
      filters: [
        {
          name: 'Audio',
          extensions: [
            'wav',
            'flac',
            'aif',
            'aiff',
            'mp3',
            'm4a',
            'mp4',
            'aac',
            'ogg',
            'oga',
            'opus',
          ],
        },
      ],
    })
    if (canceled) return []
    mediaAccess.allowAll(filePaths)
    return filePaths
  })

  // Asked right before a conversion: a row read under a remembered date may show tags the
  // file no longer has, and those must be read again before anything is written.
  ipcMain.handle('files:sourceChanged', (_e, path: string) =>
    mediaAccess.isAllowed(path) ? fileSignatures.changed(path) : false,
  )
  ipcMain.handle('files:expand', async (e, paths: string[], reportNotAudio = false) => {
    // One feed row per drop/pick: the folder walk is the import's visible unit of work
    // (per-file tag reads flow through the analyze rows already).
    // Each batch the walk finds is granted access and pushed to the renderer right away,
    // so rows appear while the rest of a slow (network) tree is still being walked. The
    // grant must ride the batch, not the final result: a row the renderer shows before
    // the walk ends still needs its file readable to load tags and play.
    const streamBatch = (batch: string[]): void => {
      mediaAccess.allowAll(batch)
      if (!e.sender.isDestroyed()) e.sender.send('files:expanded', batch)
    }
    let notAudio = 0
    const expanded = await activity.track(
      'import',
      'activity.import',
      () => expandPaths(paths, streamBatch, () => notAudio++, fileSignatures.knows),
      {
        summary: (files) => ({
          detailKey: 'activity.trackCount',
          detailParams: { count: files.length },
        }),
      },
    )
    mediaAccess.allowAll(expanded)
    if (reportNotAudio && notAudio > 0 && !e.sender.isDestroyed())
      e.sender.send('files:notAudio', notAudio)
    // Watch the folders the user dropped or picked so tracks copied in later surface as
    // "N new tracks"; a single dropped file has no folder to grow, so dirRoots drops it.
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) {
      const roots = await dirRoots(paths, fileSignatures.knows)
      if (roots.length) watcherFor(win).watch(roots)
    }
    return expanded
  })

  // The renderer calls this when the crate is cleared so a torn-down library stops
  // auto-detecting. The instance stays in the map and is reused by the next folder
  // load — close() drops its watches and timers, and watch() reopens it (see
  // watcher.ts), so the next crate starts from a clean slate on the same object.
  ipcMain.handle('folders:unwatch', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) folderWatchers.get(win)?.close()
  })

  // Drains the cold-launch open-file buffer; the renderer calls this once on mount so
  // files chosen via "Open With Surco" before it existed land in the list.
  ipcMain.handle('files:pending', () => {
    filesDrained = true
    return pendingFiles.splice(0)
  })
  ipcMain.handle('cueFlow:pending', () => {
    cueFlowsDrained = true
    return pendingCueFlows.splice(0)
  })
  ipcMain.handle('cueFlow:openFile', (_e, path: string) => openCueFlowFile(path))

  ipcMain.handle('dialog:pickOutputDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: createMenuT(menuLocale())('dialogOutputDir'),
      properties: ['openDirectory', 'createDirectory'],
    })
    return canceled ? null : filePaths[0]
  })

  // Proposes, never imposes (see traktorNmlPath.ts): only paths that actually exist
  // are worth offering, since the version folder itself is what changes on every
  // Traktor update — an ipcMain.handle can't take fs as a dependency, so existsSync
  // is applied here rather than inside the pure detector.
  const traktorCandidates = (): string[] =>
    detectTraktorNmlPaths(app.getPath('home'), (dir) => {
      try {
        return readdirSync(dir)
      } catch {
        return []
      }
    })
  const traktorInUse = (): string[] =>
    collectionsTraktorUses(
      traktorCandidates(),
      (path) => {
        try {
          return readFileSync(path, 'utf8')
        } catch {
          return null
        }
      },
      existsSync,
      bootVolumeName(),
    )
  // The Root Dir of an installed Traktor first: that is where Traktor reads its collection,
  // and an updated Traktor can keep the folder of an older version.
  ipcMain.handle('traktor:detectNmlPath', () => {
    return traktorInUse()[0] ?? traktorCandidates().find((path) => existsSync(path)) ?? null
  })
  // Saved into a collection no Traktor reads, nothing ever reached Traktor and nothing said
  // so: Settings and the cue editor name the collection Traktor uses instead.
  ipcMain.handle('traktor:collectionInUse', (_e, path: string) =>
    collectionTraktorUses(path, traktorInUse(), (a, b) =>
      sameCollection(a, b, realpathSync.native, process.platform),
    ),
  )

  // The rekordbox counterpart, and deliberately simpler: its collection lives in one
  // fixed place per platform, so there is nothing to propose and accept — Settings only
  // needs to know whether one is there, to enable the toggle and show which file it is.
  ipcMain.handle('rekordbox:collection', () =>
    findRekordboxCollection({ configured: getSettings().rekordboxDbPath }),
  )

  registerExportIpc(() => createMenuT(menuLocale()), takeCueFlow)

  // The Engine-library counterpart of applemusic:library: the title/artist/duration
  // snapshot the renderer matches the crate against when Engine DJ is the destination.
  // Read-only, so it is safe while Engine DJ itself is open.
  ipcMain.handle('engine:library', () =>
    activity.track(
      'export',
      'activity.engineLibrary',
      () => dumpEngineLibrary(getSettings().engineLibraryDir),
      {
        summary: (lib) => ({
          detailKey: 'activity.trackCount',
          detailParams: { count: lib.length },
        }),
      },
    ),
  )

  ipcMain.handle('search:query', (_e, query: string, provider, priority, hints, retryOnLimit) =>
    getProvider(provider).search(query, priority, hints, retryOnLimit),
  )
  ipcMain.handle('search:release', (_e, ref: number | string, provider, priority) =>
    getProvider(provider).getRelease(ref, priority),
  )

  const djLibrariesHold = (path: string) =>
    librariesHolding(path, {
      traktorRead: traktorReadPath,
      rootLibraries: everyRootLibrary,
      pending: pendingLibraryTargets,
    })
  const { musicReads } = registerAppleMusicIpc({
    libraryHolds: djLibrariesHold,
    trackTmp: tmpManifest.track,
    untrackTmp: tmpManifest.untrack,
    followLibrarySize,
    allowMedia: (path) => mediaAccess.allow(path),
    tagsWritten: syncSmartListsWritten,
    tagsUnanswered: (paths) => smartSync?.readAgain(paths),
  })
  const allowMedia = (paths: string[]) => mediaAccess.allowAll(paths)
  const rekordboxCollectionNow = () =>
    findRekordboxCollection({ configured: getSettings().rekordboxDbPath })
  registerPathAliasesIpc()
  const exporters = collectionExporters(() => createMenuT(menuLocale()))
  const pickLibraryPath =
    (
      title: Parameters<ReturnType<typeof createMenuT>>[0],
      options: Pick<OpenDialogOptions, 'properties' | 'filters'>,
    ) =>
    async (): Promise<string | null> => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: createMenuT(menuLocale())(title),
        ...options,
      })
      return canceled ? null : filePaths[0]
    }
  ipcMain.handle('dj:ask-to-apply', (_e, programs: CueProgram[]) => askToApply(programs))
  ipcMain.handle('dj:quit-program', (_e, program: unknown) => quitProgram(program))
  ipcMain.handle('dj:open-rekordbox', () => launchRekordbox())
  registerMatchingIpc(matchingStore)
  registerReplacedIpc(replacedStore)
  registerPrepareIpc(prepareStore, () => broadcast('prepare:changed', null))
  registerGridReviewIpc(gridReviewStore, () => broadcast('gridReviews:changed', null))
  const djTable = {
    rekordbox: {
      read: readThroughQueue(
        readFollowingQueue(
          rekordboxRead(rekordboxCollectionNow, rekordboxCollectionPath, { allowMedia }),
          () => queuedMovesOf('rekordbox'),
        ),
        {
          queue: rekordboxQueue,
          ...rekordboxQueueReads(rekordboxCollectionPath, () => queuedMovesOf('rekordbox')),
          allowMedia,
        },
      ),
      edit: rekordboxEdit(rekordboxCollectionNow, {
        isRunning: DJ_PROCESSES.rekordbox.isRunning,
        queue: rekordboxQueue,
        onApplied: announceApplied,
        onWaiting: rekordboxQueueWatch.poke,
        beginLoose: moments.beginLoose,
        viewCollection: rekordboxCollectionPath,
      }),
      exportCollection: exporters.rekordbox,
      // The rekordbox counterpart. Its collection is always named master.db, so the filter
      // names that rather than a generic .db — picking the wrong database would point Surco at
      // something it would then refuse to open.
      pickLibraryPath: pickLibraryPath('dialogRekordboxCollection', {
        properties: ['openFile'],
        filters: [{ name: 'rekordbox master.db', extensions: ['db'] }],
      }),
      running: DJ_PROCESSES.rekordbox.isRunning,
      cueQueue: rekordboxQueueSection(rekordboxQueue, {
        isClosed: async () => !(await DJ_PROCESSES.rekordbox.isRunning()),
        onWaiting: rekordboxQueueWatch.poke,
        onReady: () => {
          // The marking asks the list of Surco's own analyses which tracks are Surco's, so here and
          // when rekordbox closes it waits for that list to settle.
          void adjustProvisionalCuesOnLaunch().finally(() => autoMarker.mark('rekordbox'))
        },
        beginMoment: (reason) => moments.begin(reason, ['rekordbox']),
        onSettled: (result) => queueSettled('rekordbox', result),
        onDiscarded: () => queueDiscarded('rekordbox'),
      }),
    },
    engine: {
      read: readFollowingQueue(
        engineRead(() => getSettings().engineLibraryDir, {
          artDir: () => join(app.getPath('userData'), 'engine-artwork'),
          allowMedia,
        }),
        () => queuedMovesOf('engine'),
      ),
      edit: engineEdit({
        libraryDir: engineLibraryPath,
        queue: engineCueQueue,
        isRunning: DJ_PROCESSES.engine.isRunning,
        onApplied: programQueues.engine.announceApplied,
        onWaiting: engineCueQueueWatch.poke,
        beginLoose: moments.beginLoose,
      }),
      pickLibraryPath: pickLibraryPath('dialogEngineLibrary', {
        properties: ['openDirectory', 'createDirectory'],
      }),
      running: DJ_PROCESSES.engine.isRunning,
      cueQueue: rekordboxQueueSection(engineCueQueue, {
        isClosed: async () => !(await DJ_PROCESSES.engine.isRunning()),
        onWaiting: engineCueQueueWatch.poke,
        onReady: markAndPoke('engine'),
        beginMoment: (reason) => moments.begin(reason, ['engine']),
        onSettled: (result) => queueSettled('engine', result),
        onDiscarded: () => queueDiscarded('engine'),
      }),
    },
    traktor: {
      read: readFollowingQueue(
        traktorRead(traktorReadPath, { bootVolume: () => bootVolumeName(), allowMedia }),
        () => queuedMovesOf('traktor'),
      ),
      edit: traktorEdit({
        collection: traktorWritePath,
        queue: traktorCueQueue,
        isRunning: DJ_PROCESSES.traktor.isRunning,
        onApplied: announceTraktorApplied,
        onWaiting: traktorCueQueueWatch.poke,
        beginLoose: moments.beginLoose,
      }),
      exportCollection: exporters.traktor,
      pickLibraryPath: pickLibraryPath('dialogTraktorCollection', {
        properties: ['openFile'],
        filters: [{ name: 'Traktor Collection', extensions: ['nml'] }],
      }),
      running: DJ_PROCESSES.traktor.isRunning,
      cueQueue: rekordboxQueueSection(traktorCueQueue, {
        isClosed: async () => !(await DJ_PROCESSES.traktor.isRunning()),
        onWaiting: traktorCueQueueWatch.poke,
        onReady: markAndPoke('traktor'),
        beginMoment: (reason) => moments.begin(reason, ['traktor']),
        onSettled: (result) => queueSettled('traktor', result),
        onDiscarded: () => queueDiscarded('traktor'),
      }),
    },
    serato: {
      read: readFollowingQueue(seratoRead({ roots: seratoRoots, allowMedia }), () =>
        queuedMovesOf('serato'),
      ),
      edit: seratoEdit({
        roots: seratoRoots,
        queue: seratoCueQueue,
        isRunning: DJ_PROCESSES.serato.isRunning,
        onApplied: programQueues.serato.announceApplied,
        onWaiting: seratoCueQueueWatch.poke,
      }),
      exportCollection: exporters.serato,
      running: DJ_PROCESSES.serato.isRunning,
      cueQueue: waitingCueQueueSection(seratoCueQueue, {
        isRunning: DJ_PROCESSES.serato.isRunning,
        onWaiting: seratoCueQueueWatch.poke,
        onReady: markAndPoke('serato'),
        onSettled: (result) => queueSettled('serato', result),
        onDiscarded: () => queueDiscarded('serato'),
      }),
    },
    virtualdj: {
      read: readFollowingQueue(
        virtualdjRead({ roots: virtualdjRoots, allowMedia, separatorFile: surcoSeparatorFile }),
        () => queuedMovesOf('virtualdj'),
      ),
      edit: virtualdjEdit({
        roots: virtualdjRoots,
        queue: virtualdjCueQueue,
        isRunning: DJ_PROCESSES.virtualdj.isRunning,
        onApplied: programQueues.virtualdj.announceApplied,
        onWaiting: virtualdjCueQueueWatch.poke,
      }),
      running: DJ_PROCESSES.virtualdj.isRunning,
      pickLibraryPath: pickLibraryPath('dialogVirtualdjLibrary', {
        properties: ['openDirectory'],
      }),
      cueQueue: waitingCueQueueSection(virtualdjCueQueue, {
        isRunning: DJ_PROCESSES.virtualdj.isRunning,
        onWaiting: virtualdjCueQueueWatch.poke,
        onReady: markAndPoke('virtualdj'),
        onSettled: (result) => queueSettled('virtualdj', result),
        onDiscarded: () => queueDiscarded('virtualdj'),
      }),
    },
  } satisfies DjMainTable
  const smartListPrograms = (): DjProgram[] => {
    const settings = getSettings()
    return DJ_PROGRAMS.filter((program) => settings[DJ_REACH_SETTINGS[program].sync])
  }
  registerDjIpc(
    followingSmartMoves(djTable, (program, edit, result) =>
      smartSync?.followEdit(program, edit, result),
    ),
  )
  smartSync = createSmartSync({
    store: smartListStore,
    index: tagIndex,
    table: djTable,
    enabled: smartListPrograms,
    separators: () => {
      const settings = getSettings()
      return { grouping: settings.groupingSeparator, genre: settings.genreSeparator }
    },
    createdIdOf: (program, opId) => createdIdInQueue(programQueues[program].queue, opId),
    dropQueued: (program, opId) => programQueues[program].queue.drop(opId),
    editsQueued: (program, playlistId) =>
      program !== 'rekordbox' &&
      programQueues[program].queue
        .queuedOps()
        .some(
          (op) =>
            op.kind === 'edit' && 'playlistId' in op.edit && op.edit.playlistId === playlistId,
        ),
    changed: () => broadcast('smartLists:changed', null),
    indexed: () => broadcast('smartLists:indexed', null),
    now: () => new Date(),
  })
  registerSmartListIpc({
    store: smartListStore,
    sync: smartSync,
    changed: () => broadcast('smartLists:changed', null),
    enabled: smartListPrograms,
    platform: process.platform,
  })
  const embeddings = registerEmbeddingIpc({ broadcast, dates: fileSignatures })
  flushEmbeddings = embeddings.flush
  embeddingsPending = embeddings.pending
  const comments = registerCuesIpc({
    collection: rekordboxCollectionPath,
    closed: () => cueSavesClosed,
    beginMoment: moments.begin,
    flow: () => activeCueFlow(getSettings()),
    provisional: provisionalCues,
    writeCommentToFile: (path, count, mode) =>
      writeCommentToFile(path, count, mode, {
        allowed: (p) => mediaAccess.isAllowed(p),
        idle: (p) => seratoWriting.idle(p),
        readComment: (p) => runInWorker<string>({ type: 'heldComment', file: p }),
        mtime: async (p) => (await stat(p)).mtimeMs,
        rewrite: (p, changes) => rewriteTagFields(p, changes, tmpManifest, followLibrarySize),
        carry: async (p, from, to) => {
          await carryAnalysis(p, from, to, AUDIO_ONLY_NAMESPACES)
          await embeddings.carry(p, from, to)
        },
        noteWritten: (p) => fileSignatures.changed(p),
      }),
    twins: async (file) =>
      libraryTracksOf(file, await libraryLocations(shownRootLibraries), {
        realPath: (p: string) => realpathSync(p),
      }),
    sources: cueSources,
    settle: (program) => programQueues[program].settle(),
    stopHearing,
    reviews: gridReviewStore,
    reviewsChanged: () => broadcast('gridReviews:changed', null),
  })
  commentsWriting = comments.commentsWriting
  stopComments = comments.stopComments
  // Music keeps a WAV's grouping in its library only, and smart lists read the file: the
  // grouping is written into files without one, unseen, and only while Music is already open.
  const groupingFill = createGroupingFill(
    groupingFillDeps({
      platform: process.platform,
      settings: getSettings,
      musicRunning: async () =>
        (await appleMusicLimiter.run(() => runOsascript(buildMusicRunningScript()))).trim() ===
        'true',
      musicReads,
      readRows: () => readMusicGroupings(),
      locateTracks: (tracks) => locateMusicTracks(tracks),
      locationNow: (persistentId) => musicLocationNow(persistentId),
      held: (p) =>
        heldPaths.has(p.normalize('NFC')) ||
        mediaFileHeld(p) ||
        activeConversions.isConverting(p) ||
        outputReservations.holds(p) ||
        seratoWriting.has(p),
      writing: (p) => seratoWriting.idle(p),
      readMeta,
      fresh: (p) => fileSignatures.fresh(p),
      carry: async (p, from, to) => {
        await carryAnalysis(p, from, to, AUDIO_ONLY_NAMESPACES)
        await embeddings.carry(p, from, to)
      },
      forget: (paths) => tagIndex.forget(paths),
      syncSmartLists,
      idle: whenFillIdle,
      reachable: (volume) => volumeAnswers(volume),
      looked: fileStore(join(app.getPath('userData'), 'music-groupings-looked.json')),
      tmp: tmpManifest,
      followLibrarySize,
    }),
  )
  const stopFillRounds = scheduleGroupingFill(
    groupingFill.round,
    GROUPING_FILL_FIRST_MS,
    GROUPING_FILL_EVERY_MS,
  )
  groupingFillPending = groupingFill.pending
  stopGroupingFill = () => {
    stopFillRounds()
    return groupingFill.stop()
  }
  registerCueTasteIpc({
    taste: cueTaste,
    marked: markedRekordboxTracks,
    learnFromEdits: () => getSettings().cueLearnFromEdits,
    refusals: cueRefusals,
  })
  ipcMain.handle('traktor:canSave', () => traktorWritePath() !== '')
  registerRowWavesIpc(rekordboxCollectionPath)
  registerRisesIpc(rekordboxCollectionPath, (path) => fileSignatures.mtimeOf(path))
  const heldPathsOf = (pq: ProgramQueue) => ({
    applyNow: () => pq.applyNow(),
    pendingPaths: () => new Map(pq.queue.queuedRepoints().map((r) => [r.from, r.to])),
  })
  usbExport = registerUsbExportIpc({
    collection: () => findRekordboxCollection({ configured: getSettings().rekordboxDbPath }),
    userData: app.getPath('userData'),
    home: homedir(),
    appData: app.getPath('appData'),
    baken: () =>
      bakenCommand({
        platform: process.platform,
        packaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appPath: app.getAppPath(),
        exists: existsSync,
      }),
    ensureClosed: (program, win, detail) =>
      ensureClosed(program, win, reasonOfDetail(program, detail)),
    queues: {
      rekordbox: heldPathsOf(programQueues.rekordbox),
      engine: heldPathsOf(programQueues.engine),
      serato: heldPathsOf(programQueues.serato),
      virtualdj: heldPathsOf(programQueues.virtualdj),
      traktor: {
        applyNow: () => programQueues.traktor.applyNow(),
        pendingPaths: () =>
          heldTraktorPaths(programQueues.traktor.queue.queuedRepoints(), bootVolumeName()),
      },
    },
    engineLibrary: engineLibraryPath,
    serato: exportsUsbOn('serato', process.platform) ? { roots: seratoRoots } : undefined,
    traktor: exportsUsbOn('traktor', process.platform)
      ? { nml: traktorReadPath, bootVolume: () => bootVolumeName() }
      : undefined,
    virtualdj: exportsUsbOn('virtualdj', process.platform)
      ? { roots: virtualdjRoots, separatorFile: surcoSeparatorFile }
      : undefined,
  })

  // Reaches an encode already in flight: cancelBatch's own flag only stops jobs
  // not yet started, so a stalled network mount would otherwise keep a batch (and
  // the Cancel button) stuck until the app is force-quit.
  ipcMain.on('process:cancel', (_e, jobId: unknown) => {
    if (typeof jobId === 'string') activeConversions.cancel(jobId)
  })

  ipcMain.on('cues:unsaved', (_e, contentIds: unknown) => {
    if (Array.isArray(contentIds) && contentIds.every((id) => typeof id === 'string'))
      unsavedCueTracks = new Set(contentIds)
  })

  // A convert-all run starts: forget any "apply to the rest" conflict choice the previous
  // run left, so this batch begins asking again rather than silently reusing a stale one.
  // beginNmlBatch (not a raw reset) also handles processOne firing its own begin/end
  // while THIS batch is still open (⌘⏎ during a running convert-all, see nmlBatch.ts) —
  // nesting is tracked there so a lone convert mid-batch can never wipe it.
  ipcMain.on('process:batch-begin', () => {
    batchHolds.push(keepAwake.begin())
    resetMusicBatch()
    beginNmlBatch()
    // A new run gets its own dated pre-run copy; without this the newest one would describe
    // the collection before the FIRST run since launch, not before the run in progress.
    if (beginRekordboxBatch()) {
      moments.begin('run')
      stickyConflict.reset()
      coverMemo = createCoverMemo(prepareProcessedCover)
    }
  })

  // The collaborators every library flush shares, whatever it is flushing: the conversion
  // run's repoints and the names a review fixed both close the app, warn and report the
  // same way. What differs (the list and the writer) is passed by each caller.
  const showSyncBlockedDialog = (
    win: BrowserWindow | null,
    messageKey: Parameters<ReturnType<typeof createMenuT>>[0],
  ) => {
    const t = createMenuT(menuLocale())
    const opts = { type: 'warning' as const, message: t(messageKey) }
    if (win) dialog.showMessageBox(win, opts)
    else dialog.showMessageBox(opts)
  }

  ipcMain.handle(
    'library:status',
    async (): Promise<LibraryStatus> =>
      currentLibraryStatus((await shownRootLibraries()).serato.length > 0),
  )

  const hostFor = (win: BrowserWindow | null, sender: WebContents): LibraryHost => ({
    ensureClosed: (program, reason) => ensureClosed(program, win, reason),
    showBlockedDialog: (program) => {
      const key = SYNC_BLOCKED_KEY[program]
      if (key) showSyncBlockedDialog(win, key)
    },
    reportIssue: (program, issue) => {
      if (SYNC_ISSUE_PROGRAMS.has(program) && !sender.isDestroyed())
        sender.send(DJ_SYNC_ISSUE, { program, value: issue })
    },
    rekordboxHeld: () => rekordboxQueue.state().halted === true,
    provisional: provisionalCues,
    rekordboxWitnessed: verifyRegistry.rekordboxWritten,
    review: {
      list: () => replacedStore.list(),
      add: (entry) => {
        replacedStore.add(entry)
        broadcast('replaced:changed', null)
      },
    },
  })

  // Queued behind any review sync still writing, and the other way round.
  // The libraries are read back for the batch's tracks inside the same turn of the write
  // chain: a queue apply the flush started runs after it, so the tracks it holds are already
  // pending when it lands. The flush judges the tracks registered before this end arrived,
  // so a batch begun meanwhile waits for its own; a library a nested end took nothing from
  // is left for the end that does.
  ipcMain.handle('process:batch-end', (e) => endConversionBatch?.(e.sender))
  const programsDeps = {
    traktorRead: traktorReadPath,
    // Asked before a conversion shows any progress: a disk that takes longer counts its
    // programs as reached, and they are asked to close.
    rootLibraries: () => boundedRootLibraries({ ...libraryDisks(), silent: 'fail' }),
    isRunning: (program: CueProgram) => DJ_PROCESSES[program].isRunning(),
  }
  ipcMain.handle('dj:rekordboxAwaiting', () => awaiting.state())
  ipcMain.handle('process:programs-for', (_e, paths: string[]) =>
    conversionPrograms(paths, programsDeps),
  )
  ipcMain.handle('library:holds', (_e, paths: string[], askMusic: boolean) => {
    const facts = closedMusicFacts()
    return oneMusicLookup((run) =>
      Promise.all(
        paths.map((path) =>
          libraryHoldsFile(path, undefined, askMusic, { run, closed: facts.of }, true),
        ),
      ),
    )
  })
  // What tells the editor, back in the window, whether a library changed since it asked about
  // its rows: the libraries' own stamp, and Music's saved library when Music is asked too.
  // Null when a file can't be looked at, which the editor takes as a change. Music rewrites its
  // library on play counts too, and no file of it changes only with its tracks, so listening in
  // Music asks the rows again on the next focus: a round that resolves paths without blocking
  // and reads tags only when Music, open or saved, has names to match them against.
  ipcMain.handle('library:stamp', async (_e, askMusic: boolean) => {
    const libraries = await librariesStamp({
      traktorRead: traktorReadPath,
      rootLibraries: everyRootLibrary,
    })
    if (libraries === undefined) return null
    if (!askMusic || process.platform !== 'darwin') return libraries
    const musicdb = join(
      homedir(),
      'Music',
      'Music',
      'Music Library.musiclibrary',
      'Library.musicdb',
    )
    const music = await musicLibraryStamp(musicdb)
    return music === null ? null : `${libraries}|${music}`
  })
  ipcMain.handle('library:tag-sync-programs', (_e, paths: string[]) =>
    tagSyncPrograms(paths, programsDeps),
  )
  const finishConversionBatch = (sender: WebContents): Promise<boolean> => {
    resetMusicBatch()
    const upTo = verifyRegistry.cut()
    return moments.runFlush(serialLibraryFlush, rekordboxBatchOpen, async (later) => {
      let outcome: FlushOutcome = {
        rekordbox: 'failed',
        engine: 'failed',
        traktor: 'failed',
        virtualdj: 'failed',
      }
      try {
        outcome = await flushConversionBatch(
          hostFor(BrowserWindow.fromWebContents(sender), sender),
          sessions,
          {
            rekordbox: {
              enqueue: rekordboxQueue.enqueue,
              queuedOps: rekordboxQueue.queuedOps,
              applyQuietly: () => applyRekordboxQueueQuietly(later),
              witnessed: verifyRegistry.rekordboxWritten,
            },
            traktor: {
              enqueue: traktorCueQueue.enqueue,
              state: traktorCueQueue.state,
              applyQuietly: () => applyTraktorCueQueueQuietly(later),
            },
            engine: {
              enqueue: engineCueQueue.enqueue,
              applyQuietly: () => applyEngineCueQueueQuietly(later),
            },
            serato: {
              enqueue: seratoCueQueue.enqueue,
              applyQuietly: () => programQueues.serato.applyQuietly(later),
              roots: seratoRoots,
            },
            virtualdj: {
              enqueue: virtualdjCueQueue.enqueue,
              applyQuietly: () => programQueues.virtualdj.applyQuietly(later),
              roots: virtualdjRoots,
            },
          },
        )
        leaveTraktorOutWhereStayed(outcome.traktor)
        for (const [program, paths] of Object.entries(outcome.stayed ?? {}))
          leaveOutAndTell(program as WritableProgram, paths)
        void autoMarker.afterFlush(outcome.added)
      } finally {
        await verifyRegistry
          .afterFlush(outcome, upTo)
          .catch((err) => log.warn(`verification after the batch failed: ${String(err)}`))
        syncSmartLists()
      }
      return outcome.rekordbox !== 'later'
    })
  }
  endConversionBatch = (sender) => {
    // Taken as the end arrives, not when its flush settles: a batch begun meanwhile (a reload's
    // new page) pushes its own hold, which this flush must leave alone.
    const release = batchHolds.shift()
    return keepAwake.hold(() => finishConversionBatch(sender)).finally(() => release?.())
  }

  registerVerifyIpc(verifyRegistry)

  ipcMain.handle('library:syncTags', (e, updates: LibraryTagUpdate[]) =>
    syncTagsInLibraries(
      updates,
      hostFor(BrowserWindow.fromWebContents(e.sender), e.sender),
      sessions,
      () => moments.begin('review'),
      {
        roots: seratoRoots,
        queue: seratoCueQueue,
        isRunning: DJ_PROCESSES.serato.isRunning,
        onWaiting: seratoCueQueueWatch.poke,
        onApplied: programQueues.serato.announceApplied,
      },
      {
        roots: virtualdjRoots,
        queue: virtualdjCueQueue,
        isRunning: DJ_PROCESSES.virtualdj.isRunning,
        onWaiting: virtualdjCueQueueWatch.poke,
        onApplied: programQueues.virtualdj.announceApplied,
      },
      {
        enqueue: traktorCueQueue.enqueue,
        state: traktorCueQueue.state,
        applyQuietly: () => applyTraktorCueQueueQuietly(),
      },
    ).finally(() =>
      syncSmartLists(
        undefined,
        updates.map((update) => update.path),
      ),
    ),
  )

  // Read only, for the duplicate detail: what each enabled library holds for each copy.
  ipcMain.handle('library:copyInfo', async (e, paths: string[]) => {
    if (paths.length === 0) return {}
    const win = BrowserWindow.fromWebContents(e.sender)
    const roots = await shownRootLibraries()
    return libraryCopyInfo(
      paths,
      {
        rekordbox: rekordboxFlushDeps(hostFor(win, e.sender)).collectionPath,
        engine: engineFlushDeps(hostFor(win, e.sender)).collectionPath,
        traktor: traktorFlushDeps(hostFor(win, e.sender), sessions.traktor).traktorNmlPath,
        serato: getSettings().syncSerato ? roots.serato : [],
        virtualdj: getSettings().syncVirtualdj ? roots.virtualdj : [],
      },
      { realPath: (p: string) => realpathSync(p) },
    )
  })

  registerDamageIpc(
    damageDeps({
      mediaAccess,
      tmp: tmpManifest,
      hostFor: (sender) => hostFor(BrowserWindow.fromWebContents(sender), sender),
      sessions,
      beginMoment: () => moments.begin('review'),
      backups: () => surcoTrash.list(),
      followEngineSize,
      followVirtualdjSize,
      traktorQueue: {
        enqueue: traktorCueQueue.enqueue,
        state: traktorCueQueue.state,
        applyQuietly: () => applyTraktorCueQueueQuietly(),
      },
      engineQueue: {
        enqueue: engineCueQueue.enqueue,
        applyQuietly: () => applyEngineCueQueueQuietly(),
      },
      serial: serialLibraryFlush,
      queued: () => ({
        engine: engineCueQueue.queuedRepoints(),
        traktor: traktorCueQueue.queuedRepoints(),
      }),
      tagsWritten: syncSmartListsWritten,
    }),
  )

  // A review removed duplicate copies from Music: the libraries follow, and a removed copy's
  // file goes to the Trash only once no library needs it.
  ipcMain.handle(
    'library:replaceDuplicates',
    async (e, pairs: ReplacePair[]): Promise<DuplicateReplaceOutcome[]> => {
      if (process.platform !== 'darwin' || pairs.length === 0) return []
      if (!pairs.every(isIssuedPair)) throw errorWithKey('pathNotAllowed')
      moments.begin('duplicates')
      await libraryLooks.beforeLettingGo()
      return replaceDuplicates(pairs, {
        ...duplicateLibraryDeps(
          hostFor(BrowserWindow.fromWebContents(e.sender), e.sender),
          sessions,
          rootLibraries,
        ),
        trash: (path) => trashRecoverably(path).then(({ where }) => where),
        log: { track: activity.track, copyOf: musicReviewLog.copyOf },
      })
    },
  )

  const listReview = listReviewDeps({
    mediaAccess,
    tmp: tmpManifest,
    hostFor: (sender) => hostFor(BrowserWindow.fromWebContents(sender), sender),
    sessions,
    followLibrarySize,
    tagsWritten: syncSmartListsWritten,
    rootLibraries,
  })
  registerListReviewIpc({
    ...listReview,
    removal: async (sender) => {
      await libraryLooks.beforeLettingGo()
      return listReview.removal(sender)
    },
    beginMoment: moments.begin,
  })

  // Awaited by the renderer before it starts an in-place export: the surco:// stream
  // holds an OS handle on the very file the export renames over, and only main can
  // confirm the descriptor is closed. Tearing down the <audio> element alone just
  // asks Chromium to cancel, which reaches main asynchronously — the race the user
  // reported as "it updates on the third or fourth try".
  ipcMain.handle('player:release', (_e, path: string) => releaseMediaFile(path))
  // The same allowlist the surco:// handler applies: only a path the app handed out warms.
  ipcMain.on('player:prewarm', (_e, path: string) => {
    if (mediaAccess.isAllowed(path)) void resolvePlayable(path).catch(() => {})
  })

  const convertTrack = (e: IpcMainInvokeEvent, job: ProcessJob, moved: () => void) =>
    runProcessTrack(job, {
      settings: getSettings(),
      platform: process.platform,
      isAllowed: mediaAccess.isAllowed,
      sendProgress: (stage) => {
        moved()
        if (!e.sender.isDestroyed()) e.sender.send('process:progress', { id: job.id, stage })
      },
      hasCoverSource,
      prepareProcessedCover: coverMemo.prepare,
      noteWritten: fileSignatures.changed,
      isPathReserved: outputReservations.isReserved,
      reservePath: outputReservations.reserve,
      releasePath: outputReservations.release,
      registerActiveConversion: activeConversions.register,
      unregisterActiveConversion: activeConversions.unregister,
      beginJob: activeConversions.beginJob,
      endJob: activeConversions.endJob,
      seratoWriting,
      trackTmp: tmpManifest.track,
      untrackTmp: tmpManifest.untrack,
      convertAudio: async (...args) => {
        const [input, output, , meta] = args
        const track = meta.artist && meta.title ? `${meta.artist} - ${meta.title}` : job.outputName
        // The quality knobs are global preferences, so they're read here (at job time)
        // rather than threaded through every renderer job.
        const s = getSettings()
        // Read before the conversion: with "replace the original" the input is gone once
        // the job lands, and the comparison the panel shows is against what the file was.
        const tagsBefore = await snapshotTagsInWorker(input)
        let tagsAfter: string[] | null = null
        return activity.track(
          'convert',
          'activity.convert',
          () =>
            convertAudio(
              ...convertAudioArgs(args, {
                quality: {
                  mp3Quality: s.mp3Quality,
                  bitDepth: s.outputBitDepth,
                  sampleRate: s.outputSampleRate,
                  flacCompression: s.flacCompression,
                },
                // Resolved here like the quality knobs, with the platform folded in:
                // the setting can ride a synced settings folder onto a non-Mac, where
                // the Finder header would be pure downside.
                finderCovers: s.flacFinderCovers && process.platform === 'darwin',
                isCancelled: () => activeConversions.isCancelled(job.id),
              }),
            ).then(async (result) => {
              tagsAfter = await snapshotTagsInWorker(output)
              return result
            }),
          {
            labelParams: { track },
            // The before/after the user did by hand in mp3tag, on every conversion: which
            // fields changed and how many stayed, so a field renamed, invented or lost
            // shows in the panel the moment it happens rather than in a bug report.
            summary: () => tagChangeDetail(tagsBefore, tagsAfter) ?? {},
          },
        )
      },
      recordConversion,
      removeRenamedOriginal,
      // Wrap the Apple Music add/update the same way convertAudio is wrapped above, so the
      // activity panel times them too. The osascript add waits out Music's import (up to
      // 60s on a big library), so this is the step users watch drag — surfacing its ms lets
      // them see whether it really is growing. labelParams.track mirrors the manual add row.
      //
      // appleMusicLimiter (concurrency 1) serializes the adds so parallel conversions don't
      // pile osascripts on Music; it wraps activity.track so the queue wait stays out of the
      // measured ms — the row times the real import work, not how long it waited for a slot.
      addToAppleMusic: (target, meta, coverPath) => {
        const track = meta.artist && meta.title ? `${meta.artist} - ${meta.title}` : job.outputName
        return appleMusicLimiter.run(() =>
          activity.track(
            'applemusic',
            'activity.appleMusicAdd',
            () =>
              addToAppleMusic(target, meta, coverPath).catch((err) => {
                // The conversion path's own add — the one a "convert and send" runs, and the
                // one that reaches users. It failed silently into the renderer's toast, which
                // shows AppleScript's wording and names neither the file nor the step.
                log.error('process:appleMusic add failed', target, err)
                throw err
              }),
            { labelParams: { track } },
          ),
        )
      },
      updateInAppleMusic: (persistentId, meta, coverPath) => {
        const track = meta.artist && meta.title ? `${meta.artist} - ${meta.title}` : job.outputName
        return appleMusicLimiter.run(() =>
          activity.track(
            'applemusic',
            'activity.appleMusicUpdate',
            () =>
              updateInAppleMusic(persistentId, meta, coverPath).catch((err) => {
                // Writes every field onto an existing library copy, so it touches far more
                // of Music's scripting surface than the add — and fails the same silent way.
                log.error('process:appleMusic update failed', persistentId, err)
                throw err
              }),
            { labelParams: { track } },
          ),
        )
      },
      librariesKeepingOriginal: async (path, target, seratoStays) => {
        await libraryLooks.beforeLettingGo()
        return librariesKeepingOriginal(
          path,
          target,
          {
            traktorRead: traktorReadPath,
            rootLibraries,
            lengthOf: async (p) => (await probeDuration(p)) ?? undefined,
            isRunning: (program) => DJ_PROCESSES[program].isRunning(),
          },
          seratoStays,
        )
      },
      refreshAppleMusicEntry: (persistentId) =>
        appleMusicLimiter.run(() => refreshAppleMusicEntry(persistentId)),
      relinkAppleMusicEntry: (persistentId, path) =>
        appleMusicLimiter.run(() =>
          relinkAppleMusicEntry(persistentId, path).catch((err) => {
            log.error('process:appleMusic relink failed', persistentId, path, err)
            throw err
          }),
        ),
      findAppleMusicEntry: async (path, meta, launch) => {
        const own = await readMeta(path)
        const titles = [...new Set([meta.title, own.tags.title].filter(Boolean))]
        if (titles.length === 0) return undefined
        const open =
          launch === undefined ||
          launch === true ||
          (launch === 'ifHeld' &&
            (libraryCacheHoldsTitle(loadLibraryCache(), titles) ||
              insideFolder(path, await appleMusicMediaFolder())))
        return appleMusicLimiter.run(() =>
          musicEntryForFile(path, titles, open, undefined, musicPathKey),
        )
      },
      hasMovingPicture,
      libraryHolds: (path, meta, askMusic) => libraryHoldsFile(path, meta, askMusic, musicBatch),
      // Through the batch's runner: one read of every location serves the whole batch.
      musicPlaysFile: (path) =>
        musicPlaysFile(
          path,
          (script, options) => appleMusicLimiter.run(() => musicBatch.run(script, options)),
          musicPathKey,
        ),
      isEngineDjRunning: DJ_PROCESSES.engine.isRunning,
      // The library folder is read at add time (not captured with the job) so a queue of
      // conversions follows a mid-run settings change; addToEngineLibrary serializes the
      // database writes itself, so no limiter is needed here.
      addToEngineDj: async (target, meta, coverPath, replaces) => {
        const win = BrowserWindow.fromWebContents(e.sender)
        if (!(await ensureClosed('engine', win))) {
          throw new Error(createMenuT(menuLocale())('engineOpenError'))
        }
        const track = meta.artist && meta.title ? `${meta.artist} - ${meta.title}` : job.outputName
        return activity.track(
          'export',
          'activity.engineAdd',
          () => {
            const s = getSettings()
            return addToEngineLibrary(
              s.engineLibraryDir,
              target,
              meta,
              coverPath,
              // Only with the toggle on: moving a row is keeping the library in step with
              // converted files, which the user opted into, not just adding new ones.
              s.syncEngineDj ? replaces : undefined,
              (db) => engineSessionBackup.ensureForRun(db),
            )
          },
          { labelParams: { track } },
        )
      },
      allowMedia: (path) => mediaAccess.allow(path),
      attachPlaylists,
      attachEngineRating,
      fileRating: async (path) => {
        const read = await readMeta(path)
        return read.failed ? undefined : (read.tags.rating ?? '')
      },
      existsSync,
      isSameFile,
      looksLikeSameFile,
      fileIdentity,
      mkdir,
      mkdtemp,
      rm,
      rmdir,
      appleMusicMediaFolder,
      appleMusicHoldsFile: (path, titles) =>
        appleMusicLimiter.run(() => appleMusicHoldsFile(path, titles, undefined, musicPathKey)),
      fileBytes: (path) =>
        stat(path).then(
          (s) => s.size,
          () => undefined,
        ),
      followLibrarySize,
      // The conflict prompt is the one Electron-bound branch: build the same warning
      // box as before and map its buttons back to the decision runProcessTrack expects.
      confirmConflict: (outputName, reservedOnly) =>
        // A prior conflict in this run may already have answered for the rest — resolve
        // reuses that without prompting again. Cleared at process:batch-begin, never
        // spanning two runs. Otherwise it shows the box and remembers the choice only when
        // the "apply to the rest" checkbox was ticked.
        stickyConflict.resolve(async () => {
          // Its turn can come after the run was cancelled: nobody is left to ask for.
          if (activeConversions.isCancelled(job.id)) return { decision: 'skip', remember: false }
          const t = createMenuT(menuLocale())
          const win = BrowserWindow.fromWebContents(e.sender)
          const opts = {
            type: 'warning' as const,
            message: outputName,
            detail: t(reservedOnly ? 'conflictReserved' : 'conflictExists'),
            buttons: [t('conflictOverwrite'), t('conflictKeepBoth'), t('conflictSkip')],
            defaultId: 1,
            cancelId: 2,
            checkboxLabel: t('conflictApplyRemaining'),
            checkboxChecked: false,
          }
          const { response, checkboxChecked } = win
            ? await dialog.showMessageBox(win, opts)
            : await dialog.showMessageBox(opts)
          const decision = response === 2 ? 'skip' : response === 1 ? 'keepBoth' : 'overwrite'
          return { decision, remember: checkboxChecked }
        }),
      appleMusicEntryLocation,
      appleMusicEntry: (persistentId) => appleMusicLimiter.run(() => appleMusicEntry(persistentId)),
      deleteAppleMusic: deleteFromAppleMusic,
      carryAppleMusicHistory: (fromPid, toPid, label) =>
        appleMusicLimiter.run(() => carryOverToAppleMusicCopy(fromPid, toPid, label)),
      markAppleMusicReplacing: (pid, label, marked) =>
        appleMusicLimiter.run(() => markAppleMusicReplacing(pid, label, marked)),
      appleMusicPlaylists: (pid) =>
        readMusicEntryFacts(pid, undefined, { withPlaylists: true }).then((facts) =>
          facts === 'missing' ? [] : facts.playlists,
        ),
      redirectRepoint: (to, landed) => {
        redirectRekordboxRepoint(to, landed)
        return redirectNmlPatch(to, landed, toNmlLocation(landed))
      },
      verifyFile: (expect, signal) => checkFile(expect, fileReaders, { signal }),
      // Read only in the libraries that will follow the file.
      snapshotLibraries: (from) => {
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
      // The Traktor patch is recorded inside the conversion; the job never sees it.
      registerVerification: (entry) => verifyRegistry.register(withRecordedRun(entry)),
      realPath: (p) => realpathSync(p),
      // Music exists only on macOS, where the Music step is the only caller.
      verifyMusic:
        process.platform === 'darwin'
          ? (expect, signal) => checkAppleMusic(expect, musicReaders, { signal })
          : async () => ({
              place: 'appleMusic',
              state: 'unreadable',
              detail: { key: 'musicUnreadable' },
            }),
    }).then((result) => {
      replacements.note(job, result)
      followConversion(matchingStore, job, result, existsSync)
      forgetConverted(tagIndex, job, result)
      keepReplacedForReview(
        replacedStore,
        job,
        result,
        followingPrograms(getSettings()),
        Date.now(),
        existsSync,
      )
      if (followPrepared(prepareStore, job, result, existsSync)) broadcast('prepare:changed', null)
      return result
    })
  ipcMain.handle('process:track', (e, job: ProcessJob) =>
    keepAwake.hold((moved) => convertTrack(e, job, moved)),
  )

  // Saves the artwork the way it gets embedded — run through the same resize/square
  // pipeline — so what the user exports matches what lands in the output file.
  ipcMain.handle('cover:export', async (_e, job: CoverExportJob) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(job, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (!prepared) return null
    try {
      const { canceled, filePath } = await dialog.showSaveDialog({
        title: createMenuT(menuLocale())('dialogExportCover'),
        defaultPath: `${sanitizeFilename(job.name)}.jpg`,
        filters: [{ name: 'JPEG', extensions: ['jpg'] }],
      })
      if (canceled || !filePath) return null
      await copyFile(prepared.path, filePath)
      return filePath
    } finally {
      await prepared.cleanup()
    }
  })

  // startDrag must hand the OS a file that already exists, and it can't run after
  // an await inside dragstart, so the renderer prepares the processed cover ahead
  // of the gesture and hands back its path. Deleting it here would race the
  // in-flight drag that copies from it, so it rides the tmp manifest instead: the
  // next launch sweeps it (Windows never purges %TEMP% on its own). Allowed in
  // mediaAccess because cover:drag validates the path it gets back against it.
  ipcMain.handle('cover:prepareDrag', async (_e, src: CoverSource) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(src, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (prepared) {
      tmpManifest.track(prepared.path)
      mediaAccess.allow(prepared.path)
    }
    return prepared?.path ?? null
  })

  // An image dragged from a browser carries no file — only candidate URLs (the <img>'s
  // own src, plus the link it sat inside, which is often a page, not a picture). Try each
  // in turn and keep the first that downloads as a real image, handing the renderer a
  // local path (so convert/drag/export need no second network trip) plus a data-URL
  // preview built from those same bytes. The preview must be a data URL because the
  // renderer CSP only allows img-src from self/data/blob/Discogs — a raw remote URL would
  // render as a broken thumbnail. Null when nothing resolves to an image, so the drop is
  // a clean no-op instead of a red ffmpeg error on undecodable bytes.
  ipcMain.handle('cover:resolveDragged', (_e, urls: string[]) =>
    resolveDraggedCover(urls, async (url) => {
      const path = await downloadCover(url)
      return { path, bytes: await readFile(path) }
    }),
  )

  // Same allowlist the shell:* channels apply: a drag hands the OS a file path, so
  // only paths this app itself produced (prepareDrag's covers) may ride it.
  ipcMain.on('cover:drag', (e, path: string) => {
    if (!mediaAccess.isAllowed(path)) return
    e.sender.startDrag({
      file: path,
      icon: nativeImage.createFromPath(path).resize({ width: 128, height: 128 }),
    })
  })

  // The dragged source file already exists on disk, so unlike a cover it needs no
  // prepare pass — hand the OS the untouched path so a row can be dropped straight
  // onto Spek (or any app) to inspect the original track.
  ipcMain.on('track:drag', (e, { paths, coverUrl }: { paths: string[]; coverUrl?: string }) => {
    // Every draggable row is a track the app handed the renderer, so an unknown path
    // here can only be a forged message — refuse the whole drag like shell:* refuses.
    if (paths.length === 0 || !paths.every((p) => mediaAccess.isAllowed(p))) return
    // `files` carries the whole selection; `file` is the (required) single-item field
    // Electron ignores once `files` is set. One icon represents the whole drag.
    e.sender.startDrag({ file: paths[0], files: paths, icon: trackDragIcon(coverUrl) })
  })

  // Copy the artwork to the system clipboard so it can be pasted onto another track
  // (or into another app). The source is resolved and processed exactly like an
  // export/drag, then handed to the clipboard as an image; the temp file is removed
  // once the clipboard has its own copy of the bytes.
  ipcMain.handle('cover:copyImage', async (_e, src: CoverSource) => {
    const settings = getSettings()
    const prepared = await prepareProcessedCover(src, {
      maxSize: settings.coverMaxSize,
      square: settings.coverSquare,
      upscale: settings.coverUpscale,
    })
    if (!prepared) return false
    try {
      const img = nativeImage.createFromPath(prepared.path)
      if (img.isEmpty()) return false
      await writeClipboardImage(img.toPNG())
      return true
    } finally {
      await prepared.cleanup()
    }
  })

  // Paste a clipboard image as a cover: write it to a temp PNG and hand back the path
  // (for the embed) plus a data URL (for the preview), mirroring a picked file. Null
  // when the clipboard holds no image, so the renderer leaves the artwork alone.
  ipcMain.handle('cover:pasteImage', async () => {
    const bytes = await readClipboardImage()
    if (!bytes) return null
    const img = nativeImage.createFromBuffer(bytes)
    if (img.isEmpty()) return null
    const dir = await mkdtemp(join(tmpdir(), 'surco-paste-'))
    const coverPath = join(dir, 'cover.png')
    await writeFile(coverPath, img.toPNG())
    return { coverPath, coverUrl: img.toDataURL() }
  })

  // Lets the cover well show its paste affordance only when there's an image to paste.
  ipcMain.handle('clipboard:hasImage', () => clipboardHasImage())

  ipcMain.handle('djApps:running', () => anyDjProgramRunning())
  // Music is asked once for a whole trash or clean-up selection: asked for each file it read
  // its whole library each time. A script past the trash's wait is ended rather than left to
  // hold the Music limiter for every question behind it.
  registerShellIpc(
    mediaAccess,
    holdsInAnyLibrary,
    djLibrariesHold,
    async (paths) => {
      if (process.platform !== 'darwin') return paths.map(() => false)
      return musicListsFiles(
        paths,
        async (path) => [(await readMeta(path)).tags.title].filter(Boolean),
        (script, options) =>
          appleMusicLimiter.run(() =>
            runOsascript(script, { ...options, timeout: MUSIC_ANSWER_MS }),
          ),
        musicPathKey,
      )
    },
    process.platform === 'darwin'
      ? {
          steps: async (sender) => {
            await libraryLooks.beforeLettingGo()
            return removalLibraryDeps(
              hostFor(BrowserWindow.fromWebContents(sender), sender),
              sessions,
              rootLibraries,
            )
          },
          checkMusic: async (persistentId, location) =>
            entryStillAt(
              await appleMusicLimiter.run(() => appleMusicEntry(persistentId)),
              location,
            ),
          deleteMusic: (persistentId, location) =>
            appleMusicLimiter.run(() => deleteFromAppleMusic(persistentId, null, location)),
          serial: serialLibraryFlush,
        }
      : undefined,
    (path) => {
      const landed = replacements.of(path)
      if (!landed) return
      const [job, result] = [{ inputPath: path }, { outputPath: landed }]
      followConversion(matchingStore, job, result, existsSync)
      if (followPrepared(prepareStore, job, result, existsSync)) broadcast('prepare:changed', null)
    },
  )
  const copiesPrograms: Record<DjProgram, CopiesProgram> = {
    rekordbox: {
      collectionPath: () => rekordboxCollectionPath() || null,
      untouched: () => libraryUntouched('rekordbox'),
      session: rekordboxSessionBackup,
      queue: rekordboxQueue,
      ensureClosed: (win) => ensureClosed('rekordbox', win, 'restore'),
      isRunning: DJ_PROCESSES.rekordbox.isRunning,
      pendingLog: rekordboxPendingLog,
      exclusive: (_path, task) => task(),
      onDiscarded: () => queueDiscarded('rekordbox'),
      onRestored: () => {
        void awaiting.settle()
        void settleOwnRekordboxAnalysed()
      },
    },
    traktor: {
      collectionPath: () => traktorWritePath() || null,
      untouched: () => libraryUntouched('traktor'),
      session: traktorSessionBackup,
      queue: traktorCueQueue,
      ensureClosed: (win) => ensureClosed('traktor', win, 'restore'),
      isRunning: DJ_PROCESSES.traktor.isRunning,
      pendingLog: () => false,
      exclusive: (_path, task) => task(),
      onDiscarded: () => queueDiscarded('traktor'),
    },
    engine: {
      collectionPath: () => {
        const dir = engineLibraryPath()
        return dir ? engineDatabasePath(dir) : null
      },
      untouched: () => libraryUntouched('engine'),
      session: engineSessionBackup,
      queue: engineCueQueue,
      ensureClosed: (win) => ensureClosed('engine', win, 'restore'),
      isRunning: DJ_PROCESSES.engine.isRunning,
      pendingLog: enginePendingLog,
      foldLog: foldLeftJournal,
      exclusive: withEngineDatabase,
      replacing: restoringEngineDatabase,
      onDiscarded: () => queueDiscarded('engine'),
    },
    serato: {
      collectionPath: () => seratoCopyKey(seratoRoots()) || null,
      untouched: () => libraryUntouched('serato'),
      session: seratoSessionBackup,
      queue: seratoCueQueue,
      ensureClosed: async () => !(await DJ_PROCESSES.serato.isRunning()),
      isRunning: DJ_PROCESSES.serato.isRunning,
      pendingLog: () => false,
      exclusive: (_path, task) => task(),
      onDiscarded: () => queueDiscarded('serato'),
      history: {
        list: () => listSeratoCopies(seratoCopies()),
        recover: () => recoverSeratoCopies(seratoCopies()),
        restore: (copyId, deps) =>
          restoreSeratoCopy(copyId, {
            ...seratoCopies(),
            ...deps,
            seratoOpen: DJ_PROCESSES.serato.isRunning,
          }),
      },
    },
    virtualdj: {
      collectionPath: () => virtualdjCopyKey(virtualdjRoots()) || null,
      untouched: () => libraryUntouched('virtualdj'),
      session: virtualdjSessionBackup,
      queue: virtualdjCueQueue,
      ensureClosed: (win) => ensureClosed('virtualdj', win, 'restore'),
      isRunning: DJ_PROCESSES.virtualdj.isRunning,
      pendingLog: () => false,
      exclusive: (_path, task) => task(),
      onDiscarded: () => queueDiscarded('virtualdj'),
      history: {
        list: () => listVirtualdjCopies(virtualdjCopies()),
        recover: () => recoverVirtualdjCopies(virtualdjCopies()),
        restore: (copyId, deps) => restoreVirtualdjCopy(copyId, { ...virtualdjCopies(), ...deps }),
      },
    },
  }
  registerCopiesIpc(copiesPrograms, broadcast, rekordboxBatchOpen)
  const tracksIn = onTraktorDisks(
    async (program: DjProgram, paths: string[]) =>
      libraryTracksIn(program, await libraryLocations(promptRootLibraries), paths, {
        realPath: (p: string) => realpathSync(p),
      }),
    traktorVolumeNames,
    bootVolumeName,
  )
  const reads = Object.fromEntries(
    DJ_PROGRAMS.map((program) => [program, djTable[program].read]),
  ) as Record<DjProgram, DjReadMain>
  registerLostFilesIpc(
    createLostFiles({
      // Serato's own read leaves out a database it cannot read, and every track in it would
      // pass for one with its file.
      collection: async (program) =>
        program === 'serato'
          ? readSerato(seratoRoots(), 'wholeCollection', undefined)
          : ((await reads[program].collection?.()) ?? []),
      taken: pendingLibraryTargets,
      canWrite: (program) => program !== 'traktor' || traktorWritePath() !== '',
      follow: (moves) => {
        let moved = false
        for (const { from, to } of moves) {
          const [job, result] = [{ inputPath: from }, { outputPath: to }]
          followConversion(matchingStore, job, result, existsSync)
          moved = followPrepared(prepareStore, job, result, existsSync) || moved
        }
        if (moved) broadcast('prepare:changed', null)
      },
      waiting: (program) =>
        new Set(
          program === 'traktor'
            ? heldTraktorPaths(
                programQueues.traktor.queue.queuedRepoints(),
                bootVolumeName(),
              ).keys()
            : programQueues[program].queue.queuedRepoints().map((r) => r.from),
        ),
      durationOf: (path) => probeDuration(path),
      tagsOf: (path) => readTags(path),
      // Through the program's own queue, which copies the library first, waits while the
      // program is open and checks what it wrote.
      repoint: async (program, moves) => {
        if (program === 'traktor')
          await holdInQueue(
            { ...programQueues.traktor.queue, applyQuietly: () => {} },
            bootVolumeName,
          ).hold(
            moves.map(({ from, to }) => {
              const output = toNmlLocation(to)
              return {
                ...toNmlLocation(from),
                relocates: true,
                outputVolume: output.volume,
                outputDir: output.dir,
                outputFile: output.file,
              }
            }),
            traktorWritePath(),
          )
        else programQueues[program].queue.enqueue([], moves)
        await programQueues[program].applyNow()
      },
    }),
    async (startAt) => {
      const { canceled, filePaths } = await dialog.showOpenDialog({
        title: createMenuT(menuLocale())('dialogLostFiles'),
        ...(startAt !== undefined && { defaultPath: startAt }),
        properties: ['openDirectory'],
      })
      return canceled ? null : (filePaths[0] ?? null)
    },
  )
  const transfer = registerTransferIpc({
    read: {
      read: reads,
      cues: cueSources,
      tracksIn,
      pathKey: pathKey({ realPath: (p: string) => realpathSync(p) }),
      leadOf: programLeadOfFile,
      stat: (path) => stat(path),
      addsOn: addsOnFor({
        platform: process.platform,
        volumes: '/Volumes',
        seratoRoots: async () => (await promptRootLibraries()).serato,
        volumeNames: traktorVolumeNames,
        bootVolume: bootVolumeName,
        traktorDisks: () => readTraktor(getSettings().traktorNmlPath, '', 'disks', undefined),
        engineLibraryDir: () => getSettings().engineLibraryDir,
        virtualdjRoots: async () => (await promptRootLibraries()).virtualdj,
      }),
      platform: process.platform,
      smartListIds: (program) => smartPlaylistIds(smartListStore.all(), program),
    },
    run: {
      queue: (program) => {
        const { queue, applyQuietly, hold } = programQueues[program]
        return {
          enqueue: (ops) => queue.enqueue(ops),
          queuedOps: () => queue.queuedOps(),
          dropMany: (ids) => queue.dropMany(ids),
          settled: () => queue.settled(),
          busy: () => queue.busy(),
          applyQuietly: () => applyQuietly(),
          hold,
        }
      },
      moments,
      isRunning: (program) => DJ_PROCESSES[program].isRunning(),
      tracksIn,
      cues: cueSources,
      read: reads,
      smartListIds: (program) => smartPlaylistIds(smartListStore.all(), program),
      meta: async (path) => rekordboxMetaFrom(await readTags(path)),
      facts: (path, meta) =>
        readContentFacts(path, meta, {
          properties: probeProperties,
          duration: (p) => probeDuration(p),
        }),
      copies: async (program) => {
        const own = copiesPrograms[program]
        const collectionPath = own.collectionPath()
        if (!collectionPath) return []
        return own.history ? own.history.list().copies : listCopies(collectionPath)
      },
      store: fileStore(join(app.getPath('userData'), 'transfer-pending.json')),
    },
    restore: (program, copyId, win) =>
      restoreProgramCopy(copiesPrograms[program], copyId, win, rekordboxBatchOpen, broadcast),
    broadcast,
  })
  transferRunner = transfer.runner
  forgetTransferReads = transfer.forget
  registerTrashIpc(surcoTrash, mediaAccess, {
    followEngineSize,
    followVirtualdjSize,
    tagsWritten: syncSmartListsWritten,
  })
  registerFeedbackIpc()

  // Restarts into the already-downloaded update. Paired with the update:downloaded
  // push below — without this handler the toast's "Restart" button rejects.
  // quitAndInstall mostly fails asynchronously through the autoUpdater 'error'
  // event (Squirrel.Mac rejecting a signature mismatch, etc.), but catch the rare
  // synchronous throw too and surface it instead of dying silently.
  ipcMain.handle('update:install', (e) => {
    try {
      electronUpdater.autoUpdater.quitAndInstall()
    } catch (err) {
      log.error('update:install failed', err)
      e.sender.send('update:error', summarizeUpdateError(err))
    }
  })

  // The Retry button on the failed-check toast re-runs the exact manual-check path
  // the menu item uses, dev dialog included.
  ipcMain.handle('update:check', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (win) checkForUpdates(win)
  })

  registerAudioIpc((path) => mediaAccess.allow(path), mediaAccess.isAllowed)
  registerSplitSideIpc({
    media: mediaAccess,
    conversions: activeConversions,
    tmpFiles: tmpManifest,
    keepAwake,
    trash: surcoTrash,
    usedByLibraries: async (paths) => {
      await libraryLooks.beforeLettingGo()
      return djLibrariesUse(paths, {
        traktorRead: traktorReadPath,
        rootLibraries: everyRootLibrary,
        pending: pendingLibraryTargets,
      })
    },
    noteWritten: fileSignatures.changed,
  })
}

app.setName('Surco')
// The default macOS About panel only shows the bundle name and version; spelling
// out the brand and author here gives it a finished look instead of a bare window.
// `website` is Linux-only, so on macOS the URL and contact email live in
// `credits`, and the empty `version` drops the redundant "(x.y.z)" build suffix.
app.setAboutPanelOptions({
  applicationName: 'Surco',
  applicationVersion: app.getVersion(),
  version: '',
  // The boot-time default; buildAppMenu refreshes the credits in the Settings
  // language (with the authorship and thanks) once the locale is known.
  credits:
    'Made with care by Vicent Gozalbes\nvigosan@gmail.com\n\nThanks to @djotas and everyone\nwho shares ideas and feedback.\n\ngetsurco.app',
  copyright: `© ${new Date().getFullYear()} Vicent Gozalbes`,
  website: 'https://getsurco.app',
})

app.whenReady().then(() => {
  if (!app.isPackaged && process.platform === 'darwin') {
    app.dock?.setIcon(nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png')))
  }
  registerIpc()
  removeOldSeratoSessionCopy(app.getPath('userData'))
  setInterval(() => crashState.watch.sample(), 30_000).unref()
  setTimeout(() => cueTaste.refresh(getSettings().cueLearnFromEdits), 10_000).unref()
  limitWebPermissions(session.defaultSession)
  // Lock scripts to same-origin in the packaged build. The meta CSP in index.html
  // keeps 'unsafe-inline' because the dev server's React Fast Refresh injects an
  // inline script; production has no inline scripts (the theme bootstrap is the
  // static theme.js), so this stricter header — which the browser intersects with
  // the meta policy — drops the inline allowance an injection would otherwise ride.
  // Skipped in dev so HMR keeps working.
  if (app.isPackaged) {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: surco: https://i.discogs.com https://img.discogs.com https://*.bcbits.com https://*.dzcdn.net https://geo-media.beatport.com https://coverartarchive.org https://archive.org https://*.archive.org https://*.mzstatic.com",
      "media-src 'self' blob: surco:",
      "connect-src 'self' surco:",
    ].join('; ')
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] },
      })
    })
  }
  // Bound the on-disk analysis cache at launch, before any new entries land, and again
  // every half hour: an "analyze all" over a big library writes gigabytes in one session.
  const pruneToSetting = () =>
    pruneAnalysisCache(
      cacheBytesOf(getSettings().analysisCacheGb),
      undefined,
      undefined,
      smallCacheBytesFor(fileSignatures.count()),
    )
  void pruneToSetting()
  // Storing a thumbnail waits for this, so no URL handed out can be pruned afterwards.
  void pruneCoverThumbs()
  setInterval(() => void pruneToSetting(), 30 * 60 * 1000)
  // Drops what the trash no longer keeps (older than the retention, past the size cap).
  void surcoTrash.sweep().catch((err) => log.warn('trash sweep failed', String(err)))
  protocol.handle(MEDIA_SCHEME, (req) =>
    serveMedia(req, {
      isAllowed: mediaAccess.isAllowed,
      traktorReadPath,
      resolvePlayable,
      resolveRecovered,
      trackMediaStream,
      mediaWriteSettled,
      deckPcm: deckPcmStream,
    }),
  )
  runMigrations(
    [
      migrateProviderDefaults,
      migrateBackupPolicy,
      migrateBackupLimits,
      migrateMixInBars,
      migrateImportFields,
      migrateOtherTagsLast,
      migrateFindReplaceKey,
    ],
    (message) => log.warn(message),
  )
  // Deletes any .tmp-* conversions left behind by a crash or force-quit in the previous
  // run. Once the window is up and in the background: those temps sit in the user's own
  // folders, and a stale NAS mount there used to hold the launch on a black screen.
  createWindow().once('show', () => {
    // After the first paint: reading every collection must not hold the window back. Only here
    // is every tag read again, for what changed on disk while Surco was closed; later passes
    // read the files Surco wrote and the ones the index has not seen.
    setTimeout(() => syncSmartLists(undefined, 'all'), 0)
    tmpManifest.sweepOrphans().catch((err) => log.warn('tmp manifest sweep failed', String(err)))
    // In turn with the writes, whose own temps it would take for ones left behind.
    // The first turn, before any write: a crate left under its temp name alone would be made
    // again by the write, and the sweep would then delete the DJ's. A disk slow to wake is
    // swept once it answers, without holding the writes meanwhile.
    recoverSeratoTemps(seratoLibraryRoots(app.getPath('home'), []))
    const sweep = async (roots: Promise<RootLibraries>) => recoverSeratoTemps((await roots).serato)
    serialLibraryFlush(() => sweep(promptRootLibraries()))
      .then(shownRootLibraries)
      .then((roots) => serialLibraryFlush(() => sweep(Promise.resolve(roots))))
      .catch((err) => log.warn(`Serato temps could not be swept: ${String(err)}`))
    transferRunner
      ?.resume()
      .catch((err) => log.warn(`transfer could not be resumed: ${String(err)}`))
  })

  // Downloads a newer version in the background, then tells the renderer so it can
  // show a "restart to update" toast (which calls quitAndInstall via update:install).
  // Only in packaged builds — there is no update feed in dev, and macOS requires
  // the build to be signed and notarized — and never in a Microsoft Store copy, which
  // the Store updates itself.
  if (currentUpdateMode() === 'updater') {
    const updater = electronUpdater.autoUpdater
    // Route the updater's own logs to a file (~/Library/Logs/Surco/main.log on
    // macOS) so a failed install — which Squirrel.Mac otherwise swallows — leaves
    // a trace we can read.
    updater.logger = log
    // Prereleases are published to the same repo as the stable builds (see
    // electron-builder.yml), and electron-updater skips them unless this is on — so a
    // machine that never opted in cannot be offered a beta by accident. Read once at
    // startup rather than per check: switching channels takes effect on the next launch,
    // which keeps a mid-session toggle from swapping the feed under a download in flight.
    updater.allowPrerelease = getSettings().betaUpdates
    // With automatic updates off, a version fetched through the menu's manual check only
    // goes in through the toast's restart button, never silently on quit.
    updater.autoInstallOnAppQuit = getSettings().autoUpdates
    // Never capture `win` here: on macOS ⌘W destroys the window while the app and
    // the updater keep running, so anything bound to the launch window would send
    // its events into a destroyed webContents after a Dock reopen.
    const liveWindow = (): BrowserWindow | undefined =>
      BrowserWindow.getAllWindows().find((w) => !w.isDestroyed())
    wireUpdateDelivery(updater, liveWindow, (cb) =>
      // Asked by the page once it listens: it draws after its language loads, which the end of
      // the load does not wait for, and a version sent before that was lost.
      ipcMain.on('update:listening', (e) => cb({ webContents: e.sender })),
    )
    const showUpToDate = (): void => {
      const target = liveWindow()
      const opts = { type: 'info' as const, message: createMenuT(menuLocale())('upToDate') }
      if (target) dialog.showMessageBox(target, opts)
      else dialog.showMessageBox(opts)
    }
    updater.on('update-not-available', () => {
      if (!manualUpdateCheck) return
      manualUpdateCheck = false
      showUpToDate()
    })
    // A manual check that finds an update never clears the flag on its own path; without
    // this it stays armed and misroutes the next background failure as manual.
    updater.on('update-available', () => {
      manualUpdateCheck = false
    })
    // One failure path for every source (check rejection, download/install 'error'
    // event): manual checks toast immediately with Retry, background transient
    // failures feed the silent backoff, and only fatal errors toast on their own.
    // The raw dump (HTML body, headers) never leaves main.log.
    const reportFailure = (err: unknown): void => {
      const { kind, status } = classifyUpdateError(err)
      if (manualUpdateCheck) {
        manualUpdateCheck = false
        if (isFeedStillUploading(err)) showUpToDate()
        else liveWindow()?.webContents.send('update:check-failed', status)
      } else if (kind === 'fatal') {
        liveWindow()?.webContents.send('update:error', summarizeUpdateError(err))
      } else {
        updateRetry.onFailure(kind, status)
      }
    }
    const updateRetry = createUpdateRetry(
      () => runUpdateCheck(),
      (status) => liveWindow()?.webContents.send('update:check-failed', status),
    )
    // The check owns its failures through the promise; the guard keeps the global
    // 'error' listener (which fires for the same rejection) from reporting twice.
    let checkInFlight = false
    const runUpdateCheck = (): void => {
      if (checkInFlight) return
      checkInFlight = true
      updater
        .checkForUpdates()
        .then(() => updateRetry.onSuccess())
        .catch((err) => {
          log.error('update check failed', err)
          reportFailure(err)
        })
        .finally(() => {
          checkInFlight = false
        })
    }
    requestUpdateCheck = runUpdateCheck
    // Errors outside a check (Squirrel install failures, background download drops)
    // still land here; without this the restart-to-update button would fail with no
    // sign it did anything.
    updater.on('error', (err) => {
      log.error('autoUpdater error', err)
      // A failed install must not turn the next quit into another try at it.
      updateQuitting = false
      if (checkInFlight) return
      reportFailure(err)
    })
    const backgroundUpdateCheck = onlyWhenAutoUpdates(
      () => getSettings().autoUpdates,
      runUpdateCheck,
    )
    backgroundUpdateCheck()
    // The launch probe alone missed every patch: they ship within the hour of their
    // minor, after users have already relaunched, and a running instance never asked
    // again. Re-checking on an interval keeps a long-lived session in the loop.
    armUpdateRecheck(backgroundUpdateCheck)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// What the window's close guard resumes after the user confirms: a prevented close cancels
// the quit that raised it. An update's quitAndInstall closes the windows before before-quit
// on macOS, so it announces itself through before-quit-for-update instead.
app.on('before-quit', () => quitIntent.started(() => app.quit()))
const restartForUpdate = restartIntoUpdate(process.platform, {
  quitAndInstall: () => electronUpdater.autoUpdater.quitAndInstall(),
  quit: () => app.quit(),
})
autoUpdater.on('before-quit-for-update', () => {
  updateQuitting = true
  quitIntent.started(restartForUpdate)
})

// A quit held in will-quit is started again once its write is done. For an update it has to
// go through restartForUpdate: a plain quit on macOS installs it without relaunching.
const quitAgain = (): void => {
  if (updateQuitting) restartForUpdate()
  else app.quit()
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on(
  'will-quit',
  holdQuitUntilFlushed({
    writes: [
      // Quitting between a comment's rename and carrying the track's analysis over would
      // analyse it again on the next launch. Only a real quit stops the batch: on macOS closing
      // the window leaves Surco running, and the writes carry on. The files not started are
      // left as they were, as with Cancel; the limit is long for a write on a slow share.
      {
        pending: () => commentsWriting(),
        flush: () => stopComments(),
        limitMs: 60_000,
      },
      // The same for a grouping filled from Music: only the write landing is waited for, and no
      // other starts.
      {
        pending: () => groupingFillPending(),
        flush: () => stopGroupingFill(),
        limitMs: 60_000,
      },
      // A side being split deletes its folder when it is stopped; left behind empty, the next
      // split of that side would go to a second one. Not worth a long wait on a dead share.
      {
        pending: () => splitsRunning(),
        flush: () => stopSplits(),
        limitMs: 10_000,
      },
    ],
    // Last, since a comment or a grouping that lands moves its track in both.
    after: [
      // The embedding index is written up to thirty seconds after the last vector, and the
      // process would exit first: the quit waits for it so hours of indexing are not lost.
      {
        pending: () => embeddingsPending(),
        flush: () => flushEmbeddings(),
        limitMs: 2000,
      },
      // The tag index is written a moment after its last refresh; quitting first would read
      // every tag of the collection again on the next launch.
      {
        pending: () => tagIndex.pending(),
        flush: () => tagIndex.flush(),
        limitMs: 2000,
      },
    ],
    quit: quitAgain,
  }),
)

// Previewing an AIFF (or a FLAC with broken art) leaves a transcoded copy in the
// tmpdir that playback keeps re-serving, so it can only be deleted once the app is
// done with it — sweep them on the way out rather than letting them pile up.
// Quitting must not leave ffmpeg children orphaned to keep writing a .tmp file after
// the app that owns them is gone. killAll's SIGTERM does reach convertAudio's catch,
// but this handler is synchronous and nothing awaits it: the `await unlink(tmp)` in
// there is queued on an event loop the process never returns to, so the temp survives
// the quit. That is what tmpManifest is for — the next launch sweeps it — and this
// comment used to claim the delete happened here, which made the manifest look like
// belt-and-braces rather than the only thing covering this path.
app.on('will-quit', () => {
  activeConversions.killAll()
  cleanupPlaybackTemps()
  cueTaste.flush()
})
