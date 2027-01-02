// The single definition of the renderer-facing bridge. The implementation in
// index.ts is declared `const api: Api`, so a wrapper whose signature drifts from
// this contract fails the main-side build instead of surfacing as a runtime IPC
// mismatch — and the renderer (via index.d.ts) reads the very same shape.

import type { OtherAudioShift } from '../shared/analysisShift'
import type { CachedBatchHit, PeekableAnalyses } from '../shared/audioIpcContract'
import type { DropInput } from '../shared/autoCue'
import type { CueProfile, CueProfileRead, TasteTrack } from '../shared/cueProfile'
import type { WindowSnapshot } from '../shared/diagnostics'
import type { DjApi } from '../shared/djApi'
import type { CueProgram, LibraryProgram } from '../shared/djProgram'
import type { FeedbackForm, FeedbackOutcome } from '../shared/feedback'
import type { GridAudit, GridAuditPriority } from '../shared/gridAudit'
import type { GridFit, GridFitPriority } from '../shared/gridEdit'
import type { GridRef, GridReviewEntry, GridReviews } from '../shared/gridReview'
import type { LabelSize } from '../shared/labelPrinters'
import type { LostFilesApi } from '../shared/lostFiles'
import type { MenuTool } from '../shared/menuTools'
import type { PlacedTrack, PreparedLists, PreparedTrack } from '../shared/prepare'
import type { ProposalRefusal } from '../shared/proposalRefusals'
import type { QuitApi } from '../shared/quitApi'
import type { RecorderApi } from '../shared/recorder'
import type { SidePiece } from '../shared/sides'
import type { FitSounds, SimilarStatus } from '../shared/similar'
import type { SmartList, SmartListCounts, SmartListRules } from '../shared/smartList'
import type { ToReviewEntry } from '../shared/toReview'
import type { TransferApi } from '../shared/transferApi'
import type {
  ActivityEvent,
  AppleMusicAddJob,
  AppleMusicLookupCandidate,
  AppleMusicPlaylist,
  AppleMusicPlaylistTracks,
  AppleMusicTrackMeta,
  AppleMusicUpdateJob,
  BakedDials,
  BpmResult,
  CoverExportJob,
  CoverRead,
  DamageOutcome,
  DamageRepairItem,
  DamageScan,
  DeclickConfig,
  DjProgram,
  DockIconFrames,
  DuplicatePair,
  DuplicateReplaceOutcome,
  FineWave,
  KeyResult,
  LibraryCopyInfo,
  LibraryHold,
  LibraryStatus,
  LibraryTagSyncReport,
  LibraryTagUpdate,
  LibraryTracks,
  LifetimeStats,
  LimiterGlimpse,
  ListFixRequest,
  ListRemoval,
  LiveCues,
  LoudnessResult,
  MetaRead,
  MusicEntryRef,
  MusicFieldFix,
  MusicFileLookup,
  MusicFixOutcome,
  MusicFixProgress,
  MusicReviewEntry,
  PairProbe,
  ProcessJob,
  ProcessProgress,
  ProcessResult,
  ProgramCopies,
  QueuedCues,
  Release,
  RememberedAutoMatch,
  RemoveCopyResult,
  RestoreResult,
  ReviewOutcome,
  ReviewWriteField,
  RiseRequest,
  RowWaveRequest,
  SaveCommentRequest,
  SaveCuesRequest,
  SearchHints,
  SearchPriority,
  SearchProviderId,
  SearchResult,
  SessionData,
  SessionEdit,
  Settings,
  SpectrumResult,
  SplitPiece,
  SurcoGrid,
  TrackCues,
  TrackMetadata,
  TrackProperties,
  TrashEntry,
  TrashHold,
  TrashOutcome,
  UsbExportEvent,
  UsbExportRequest,
  UsbFolderPick,
  UsbPlanResult,
  UsbStartResult,
  UsbVolumeList,
  WaveformResult,
  WaveformScan,
} from '../shared/types'
import type { Verification } from '../shared/verification'
import type { TrackProfile } from '../shared/vinylCompare'

export interface CuesApi {
  trackCues: (contentId: string) => Promise<TrackCues | null>
  liveCues: (contentIds: string[]) => Promise<Record<string, LiveCues>>
  silentCues: (contentIds: string[]) => Promise<Record<string, number>>
  waveDetail: (contentId: string) => Promise<Uint16Array | null>
  waveFine: (contentId: string) => Promise<FineWave | null>
  analysisShift: (contentId: string) => Promise<OtherAudioShift | null>
  dropInput: (contentId: string) => Promise<DropInput | null>
  twins: (file: string) => Promise<LibraryTracks>
  auditionLead: (contentId: string) => Promise<number>
  deckLead: (contentId: string) => Promise<number>
  surcoGrid: (contentId: string) => Promise<SurcoGrid | null>
  gridFit: (contentId: string, priority?: GridFitPriority) => Promise<GridFit | null>
  gridAudit: (
    contentId: string,
    beats: number[],
    priority?: GridAuditPriority,
    asWritten?: boolean,
  ) => Promise<GridAudit | null>
  queued: (contentId: string) => Promise<QueuedCues | null>
  undo: (contentId: string) => Promise<void>
  // Kept by main only while the relocated save still waits in the queue (cuesIpc.ts).
  answerRelocated: (ref: GridRef, audio: string) => Promise<boolean>
  // restores: a grid put back or Auto's save undone, written even on another audio. The
  // tracks main told as analysed on another audio come back skipped, with nothing written.
  save: (reqs: SaveCuesRequest[], opts?: { restores?: boolean }) => Promise<CuesSaved>
  // Done once the program of this track is through applying what was saved so far. A save
  // resolves before that, so what it left is only worth reading after this.
  settle: (contentId: string) => Promise<void>
  // The hearings of a file the DJ moved past, still waiting their turn, are dropped.
  stopHearing: (file: string) => Promise<void>
  saveComments: (
    items: SaveCommentRequest[],
    toFile: boolean,
  ) => Promise<{ failed: string[]; unwritten: string[]; skipped?: string[] }>
  cancelComments: () => Promise<void>
  onCommentProgress: (cb: (p: { done: number; total: number }) => void) => () => void
}

export interface CuesSaved {
  skipped: string[]
}

export interface GridReviewsApi {
  list: () => Promise<GridReviews>
  // Each answers whether the change was written to the store.
  add: (entries: GridReviewEntry[]) => Promise<boolean>
  remove: (refs: GridRef[]) => Promise<boolean>
  accept: (ref: GridRef, gridFingerprint: string) => Promise<boolean>
  reviewAudio: (ref: GridRef, audio: string) => Promise<boolean>
  // Writes next, or takes the entry out, only while expected is still the entry held.
  replace: (expected: GridReviewEntry, next: GridReviewEntry | null) => Promise<boolean>
  onChanged: (cb: () => void) => () => void
}

export interface PrepareApi {
  list: () => Promise<PreparedLists>
  // null: the list could not be written
  add: (program: DjProgram, tracks: PreparedTrack[]) => Promise<PreparedTrack[] | null>
  remove: (program: DjProgram, tracks: PreparedTrack[]) => Promise<PlacedTrack[] | null>
  restore: (program: DjProgram, placed: PlacedTrack[]) => Promise<boolean>
  onChanged: (cb: () => void) => () => void
}

// A list as the editor sends it: the id only when it already exists, the links never.
export type SmartListDraft = Omit<SmartList, 'id' | 'links'> & { id?: string }

export interface SmartListsApi {
  list: () => Promise<SmartList[]>
  save: (list: SmartListDraft) => Promise<SmartList>
  remove: (id: string) => Promise<void>
  duplicate: (id: string) => Promise<SmartList>
  // Known matching tracks in each program written to, counted as the sync would add them; null
  // while the program's tracks are still being read.
  preview: (rules: SmartListRules) => Promise<SmartListCounts>
  // Whether a program that refuses a second playlist of a name in one folder has one of this
  // name where the list's playlist is or would go.
  nameTaken: (list: Pick<SmartListDraft, 'id' | 'name' | 'placeIn'>) => Promise<boolean>
  onChanged: (cb: () => void) => () => void
  // The tracks a pending count waited on are read.
  onIndexed: (cb: () => void) => () => void
}

export interface SimilarApi {
  status: () => Promise<SimilarStatus>
  onStatus: (cb: (status: SimilarStatus) => void) => () => void
  enable: () => Promise<SimilarStatus>
  disable: () => Promise<void>
  compute: (path: string) => Promise<boolean>
  missing: (paths: string[]) => Promise<string[]>
  heard: () => Promise<number>
  rank: (
    seedPath: string,
    paths: string[],
    limit: number,
  ) => Promise<{ path: string; score: number }[]>
  fit: (seedPath: string, paths: string[]) => Promise<FitSounds>
}

export interface Api {
  platform: NodeJS.Platform
  // True when this copy runs from its Microsoft Store package, which updates through the
  // Store rather than electron-updater.
  storeBuild: boolean
  version: string
  getPathForFile: (file: File) => string
  expandPaths: (paths: string[], reportNotAudio?: boolean) => Promise<string[]>
  // Whether the file changed or went away since Surco last saw its date (see fileSignatures).
  sourceChanged: (path: string) => Promise<boolean>
  // Files the background check found changed or gone since their rows were read.
  onFilesChanged: (cb: (files: { changed: string[]; gone: string[] }) => void) => () => void
  // Fires with each batch of audio files an in-flight expandPaths uncovers, so the list
  // fills during a slow (network) folder walk instead of only when it finishes. The
  // batches add up to the same set expandPaths resolves with — an early view, not extra.
  onExpandedBatch: (cb: (paths: string[]) => void) => () => void
  onNotAudioSkipped: (cb: (count: number) => void) => () => void
  takePendingFiles: () => Promise<string[]>
  onOpenFiles: (cb: (paths: string[]) => void) => () => void
  // A shared cue flow as package text, from a .surcoflow file or a surcoapp:// link. Empty
  // text means what arrived was not a flow.
  takePendingCueFlows: () => Promise<string[]>
  onCueFlow: (cb: (text: string) => void) => () => void
  openCueFlowFile: (path: string) => Promise<void>
  importCueFlow: () => Promise<void>
  onFoldersChanged: (cb: (root: string, files: string[]) => void) => () => void
  unwatchFolders: () => Promise<void>
  // The reopen-last-session pair: get returns the paths saved when the app last ran
  // (already filtered to files that still exist) plus each track's staged edits and the
  // list view; save records the current list, edits and view.
  getLastSession: () => Promise<SessionData>
  saveLastSession: (
    paths: string[],
    edits: Record<string, SessionEdit>,
    view?: unknown,
    baked?: SessionData['baked'],
    sides?: SessionData['sides'],
    recovered?: SessionData['recovered'],
  ) => Promise<void>
  // The same write, blocking until main has it on disk: for the page going away, when an
  // async message might never be handled.
  saveLastSessionSync: (
    paths: string[],
    edits: Record<string, SessionEdit>,
    view?: unknown,
    baked?: SessionData['baked'],
    sides?: SessionData['sides'],
    recovered?: SessionData['recovered'],
  ) => void
  loadPreviousSession: () => Promise<SessionData | null>
  getSettings: () => Promise<Settings>
  saveSettings: (patch: Partial<Settings>) => Promise<Settings>
  beatportConnect: (username: string, password: string) => Promise<Settings>
  beatportDisconnect: () => Promise<Settings>
  // Fire-and-forget bump of one lifetime tally (Stats tab); main validates and persists.
  recordStat: (key: keyof LifetimeStats, by?: number) => void
  getConfigDir: () => Promise<string | null>
  // The app-default settings location, shown in the field when no custom folder is set.
  defaultConfigDir: () => Promise<string>
  setConfigDir: (dir: string | null) => Promise<Settings>
  configDirHasSettings: (dir: string) => Promise<boolean>
  cacheStats: () => Promise<{ files: number; bytes: number }>
  clearCache: () => Promise<void>
  pickConfigDir: () => Promise<string | null>
  pickFiles: () => Promise<string[]>
  // How loud each beat of a track is, or null where there is no beat to hear.
  vinylProfile: (path: string) => Promise<TrackProfile | null>
  pickOutputDir: () => Promise<string | null>
  // Proposes a collection.nml to offer in Settings; the caller must have the user
  // confirm it before saving — see traktorNmlPath.ts.
  detectTraktorNmlPath: () => Promise<string | null>
  // The collection an installed Traktor uses when none uses this one, so a save there
  // would never reach Traktor; null when it is in use or nothing could be read.
  traktorCollectionInUse: (path: string) => Promise<string | null>
  // The rekordbox collection on this machine, or '' when there is none.
  rekordboxCollection: () => Promise<string>
  // Where a library copy's file lives, so a replacement can tell rekordbox which path it
  // supersedes. Empty off macOS or when Music holds no reachable file; null when a closed
  // Music never said where the entry lives.
  appleMusicEntryLocation: (persistentId: string) => Promise<string | null>
  // What Music holds for a file loaded on its own: grouping, year and the rest, plus its
  // artwork when the file carries none. Null off macOS or when no candidate entry is this
  // very file.
  appleMusicEntryMeta: (
    path: string,
    persistentIds: string[],
  ) => Promise<AppleMusicTrackMeta | null>
  search: (
    query: string,
    provider?: SearchProviderId,
    priority?: SearchPriority,
    hints?: SearchHints,
    retryOnLimit?: boolean,
  ) => Promise<SearchResult[]>
  getRelease: (
    ref: number | string,
    provider?: SearchProviderId,
    priority?: SearchPriority,
  ) => Promise<Release>
  // The whole Apple Music library as title/artist pairs, matched against the crate in
  // the renderer to flag already-owned tracks. Empty off macOS; null while Music is closed,
  // which is never opened to be read.
  loadAppleMusicLibrary: () => Promise<AppleMusicLookupCandidate[] | null>
  // The previous session's Apple Music snapshot read straight from disk — no
  // osascript — to seed the membership index while the fresh dump runs. Null when
  // no snapshot exists yet (first run, or the file was unreadable).
  loadAppleMusicLibraryCached: () => Promise<AppleMusicLookupCandidate[] | null>
  // Which loaded files Music holds. Not consulted off macOS, or when Music is closed and launch is false.
  appleMusicFileEntries: (
    candidates: { path: string; title: string }[],
    launch: boolean,
  ) => Promise<MusicFileLookup>
  // Drops the question above, waiting or running; it answers as not consulted.
  cancelMusicFileEntries: () => Promise<void>
  loadMusicReview: () => Promise<MusicReviewEntry[]>
  applyMusicFixes: (fixes: MusicFieldFix[]) => Promise<MusicFixOutcome[]>
  syncLibraryTags: (updates: LibraryTagUpdate[]) => Promise<LibraryTagSyncReport>
  tagSyncPrograms: (paths: string[]) => Promise<CueProgram[]>
  // After a review removed duplicate copies: the DJ libraries move to the kept copies, then
  // the removed files go to the Trash when nothing needs them. Empty off macOS.
  replaceDuplicatesInLibraries: (
    pairs: (DuplicatePair & { shared: boolean })[],
  ) => Promise<DuplicateReplaceOutcome[]>
  // Read only: what each DJ library with its sync on holds for each file.
  // Read only: per DJ library, whether its sync is on and its collection is on disk.
  libraryStatus: () => Promise<LibraryStatus>
  libraryCopyInfo: (paths: string[]) => Promise<Record<string, LibraryCopyInfo>>
  // Read only: what the v1.18 fixes left damaged among these files and their libraries.
  scanDamage: (paths: string[]) => Promise<DamageScan>
  // Each staged repair, guarded by what the scan read, with a backup in Copias first.
  repairDamage: (items: DamageRepairItem[]) => Promise<DamageOutcome[]>
  cancelMusicFixes: () => Promise<void>
  // With `location`, only while the entry still points at that file (a list undo).
  setMusicField: (
    persistentId: string,
    field: ReviewWriteField,
    from: string,
    to: string,
    location?: string,
  ) => Promise<'set' | 'held' | 'missing' | 'mismatch'>
  removeMusicDuplicate: (req: {
    removePid: string
    keepPid: string
    label: string
    keepLabel: string
  }) => Promise<RemoveCopyResult>
  onMusicFixProgress: (cb: (p: MusicFixProgress) => void) => () => void
  // The list review's spelling fixes: each file first, then its Music entry on macOS.
  applyListFixes: (req: ListFixRequest) => Promise<ReviewOutcome[]>
  cancelListFixes: () => Promise<void>
  onListFixProgress: (cb: (p: MusicFixProgress) => void) => () => void
  // Removes duplicate copies from the list: the DJ libraries, then Apple Music on macOS, then
  // a recoverable Trash. A file anything still holds stays on disk.
  removeListDuplicates: (removals: ListRemoval[]) => Promise<DuplicateReplaceOutcome[]>
  // A removal is reading every file Music holds (about 40 s on a NAS library).
  onListRemovalPhase: (cb: (phase: 'checking-music') => void) => () => void
  // The user's own Apple Music playlists, to pick one as a source of tracks. Empty off
  // macOS, where the renderer never offers the import.
  loadAppleMusicPlaylists: () => Promise<AppleMusicPlaylist[]>
  // The files one playlist references, plus how many of its tracks have none.
  loadAppleMusicPlaylistTracks: (
    persistentId: string,
    from?: number,
    to?: number,
  ) => Promise<AppleMusicPlaylistTracks>
  // The same for a tracklist copy: waits behind the list's reads without dropping them.
  loadAppleMusicPlaylistTracksInTurn: (
    persistentId: string,
    from?: number,
    to?: number,
  ) => Promise<AppleMusicPlaylistTracks>
  // The same, whole, from the library database; null when it cannot give the playlist.
  loadAppleMusicLibraryPlaylistTracks: (
    persistentId: string,
  ) => Promise<AppleMusicPlaylistTracks | null>
  // The playlist as last read whole; null when it never was.
  // The last list of playlists Music gave, shown while Music lists them again.
  loadAppleMusicPlaylistsCached: () => Promise<AppleMusicPlaylist[] | null>
  loadAppleMusicPlaylistCached: (persistentId: string) => Promise<AppleMusicPlaylistTracks | null>
  loadAppleMusicRecentCount: () => Promise<number>
  // The folder Music copies imports into; undefined when Music never set one.
  appleMusicMediaFolder: () => Promise<string | undefined>
  // The tracks found gone from disk, with the files the list had, that Music has at a new file.
  relocateAppleMusicTracks: (tracks: { persistentId: string; path: string }[]) => Promise<string[]>
  // The tracks Music now has at another file than the one Surco kept, from and to; null when
  // Music could not be asked.
  verifyAppleMusicLocations: (
    persistentIds: string[],
  ) => Promise<{ from: string; to: string }[] | null>
  // A conversion may open Music for the cover it embeds; the list never does, and is told
  // to ask again later when Music was closed. keptOnly hands back only the covers on disk.
  appleMusicArtwork: (
    persistentIds: string[],
    how?: { opensMusic?: boolean; keptOnly?: boolean },
  ) => Promise<{
    covers: Record<string, { coverPath: string; coverUrl: string }>
    askAgain: boolean
  }>
  dj: DjApi
  quit: QuitApi
  cues: CuesApi
  transfer: TransferApi
  lostFiles: LostFilesApi
  recorder: RecorderApi
  similar: SimilarApi
  djAppRunning: () => Promise<boolean>
  matchingPairs: () => Promise<[string, string][]>
  replacedTracks: () => Promise<ToReviewEntry[]>
  onReplacedChanged: (cb: () => void) => () => void
  reviewReplaced: (path: string, programs?: DjProgram[]) => Promise<ToReviewEntry | null>
  restoreReplaced: (entry: ToReviewEntry) => Promise<void>
  gridReviews: GridReviewsApi
  prepare: PrepareApi
  smartLists: SmartListsApi
  addMatchingPair: (a: string, b: string) => Promise<void>
  removeMatchingPair: (a: string, b: string) => Promise<void>
  removeMatchingPairs: (pairs: [string, string][]) => Promise<void>
  rowWaves: (requests: RowWaveRequest[]) => Promise<Record<string, number[]>>
  rises: (requests: RiseRequest[]) => Promise<Record<string, number>>
  rekordboxCountCompletable: () => Promise<number>
  cueProfile: () => Promise<CueProfileRead>
  learnCueProfile: () => Promise<CueProfile>
  recordCueEdit: (track: TasteTrack) => Promise<void>
  forgetCueEdit: (track: string) => Promise<void>
  cueRefusals: () => Promise<ProposalRefusal[]>
  refuseProposal: (r: ProposalRefusal) => Promise<void>
  forgetRefusals: (rs: ProposalRefusal[]) => Promise<void>
  onCueProfileChanged: (cb: () => void) => () => void
  traktorCanSave: () => Promise<boolean>
  // The USB export (macOS and Windows). Volumes come by stable identifier; the event feeds
  // the progress list and the toolbar pill, also with the modal closed.
  usbVolumes: () => Promise<UsbVolumeList>
  onUsbVolumesChanged: (cb: (list: UsbVolumeList) => void) => () => void
  usbPickFolder: (source?: Exclude<DjProgram, 'rekordbox'>) => Promise<UsbFolderPick | null>
  usbPlan: (req: UsbExportRequest) => Promise<UsbPlanResult>
  usbExport: (req: UsbExportRequest) => Promise<UsbStartResult>
  usbCancel: () => Promise<boolean>
  onUsbEvent: (cb: (e: UsbExportEvent) => void) => () => void
  // The Engine DJ library's rows in the same candidate shape, for the same membership
  // check when Engine DJ is the conversion destination. Empty when no library exists.
  loadEngineLibrary: () => Promise<AppleMusicLookupCandidate[]>
  // Both resolve with the persistent ID of the library copy they added or synced
  // (undefined off macOS), the handle the renderer stores to update or reveal that
  // exact copy later.
  addToAppleMusic: (job: AppleMusicAddJob) => Promise<string | undefined>
  updateAppleMusic: (job: AppleMusicUpdateJob) => Promise<string | undefined>
  revealAppleMusic: (persistentId: string) => Promise<void>
  // Removes a superseded library copy (entry + file to the OS Trash) after a replace.
  // 'missing' means the copy was already gone, which the caller treats as done; the
  // trashed file's path rides back so rows loaded from that same file can be marked.
  // The track label feeds the activity row. Undefined off macOS.
  deleteAppleMusic: (
    persistentId: string,
    track: string,
  ) => Promise<{ outcome: 'deleted' | 'missing'; location?: string } | undefined>
  processTrack: (job: ProcessJob) => Promise<ProcessResult>
  onVerifyUpdate: (cb: (trackId: string, v: Verification) => void) => () => void
  retryVerification: (trackId: string) => Promise<'rechecked' | 'rerun-job'>
  // The track was added to Music by hand: its check reads Music again for that entry.
  verifyMusicAdded: (trackId: string, persistentId: string) => Promise<void>
  // Closes the surco:// stream holding this file and resolves only once the OS
  // descriptor is gone. Must be awaited before an in-place export: on Windows the
  // rename fails while the handle lives, and Surco's own player is the holder.
  releasePlayingFile: (path: string) => Promise<void>
  // Resolves (and caches) the file the player would stream, so an AIFF's transcode runs
  // while the track is only selected. Fire-and-forget; main ignores a path it never handed out.
  prewarmPlayback: (path: string) => void
  checkZoom: () => void
  // Marks the start of a convert-all run so main forgets any "apply to the rest"
  // file-conflict choice the previous run left. Fire-and-forget; single converts skip it,
  // so their conflicts always prompt.
  beginConversionBatch: () => void
  conversionPrograms: (paths: string[]) => Promise<CueProgram[]>
  // Whether a DJ program or Music uses each file, read on disk whatever the sync settings say.
  // Music is asked only when askMusic, under the same rule a conversion asks it by. A file
  // main cannot answer for reads 'unverified'.
  libraryHolds: (paths: string[], askMusic: boolean) => Promise<LibraryHold[]>
  // A stamp of the libraries (and of Music's saved library when askMusic), to tell whether any
  // changed since libraryHolds answered. Null when it can't be told, read as a change.
  libraryStamp: (askMusic: boolean) => Promise<string | null>
  // Marks the end of a convert-all run so main flushes any Traktor collection.nml
  // patches the batch recorded. Must fire even when the run was cancelled or failed, or its
  // patches would leak into the next batch's flush. Settles once the libraries are written,
  // with false when this end was nested in a batch still open and so wrote nothing.
  endConversionBatch: () => Promise<boolean>
  // Reaches an encode already in flight for this job id; a no-op if it already
  // finished or never started. Fire-and-forget, mirroring dock:frames/track:drag.
  cancelJob: (jobId: string) => void
  reportUnsavedCues: (contentIds: string[]) => void
  exportCover: (job: CoverExportJob) => Promise<string | null>
  exportM3u: (m3u: string) => Promise<string | null>
  exportSettings: () => Promise<string | null>
  importSettings: () => Promise<
    { ok: true; settings: Settings } | { ok: false; error: string } | null
  >
  exportQualityReport: (dataUrl: string, baseName: string) => Promise<string | null>
  exportCueFlow: (text: string, baseName: string) => Promise<string | null>
  exportStatsImage: (dataUrl: string) => Promise<string | null>
  prepareCoverDrag: (src: {
    coverUrl?: string
    coverPath?: string
    coverFromFile?: string
  }) => Promise<string | null>
  copyCoverImage: (src: {
    coverUrl?: string
    coverPath?: string
    coverFromFile?: string
  }) => Promise<boolean>
  pasteCoverImage: () => Promise<{ coverUrl: string; coverPath: string } | null>
  // Resolves the candidate URLs of an image dragged from a browser to the first that is
  // a real image, as a data-URL preview (CSP-safe) plus, for downloaded ones, a local
  // path. Null when none resolve.
  resolveDraggedCover: (urls: string[]) => Promise<{ coverUrl: string; coverPath?: string } | null>
  hasClipboardImage: () => Promise<boolean>
  startCoverDrag: (path: string) => void
  startTrackDrag: (paths: string[], coverUrl?: string) => void
  // Every spelling of these files the OS may hand back on a drop (resolved, the home music
  // link swapped), so rows dragged out of the list are known when they come back.
  pathAliases: (paths: string[]) => Promise<string[]>
  reveal: (path: string) => Promise<void>
  openFile: (path: string) => Promise<string>
  // The whole selection in one call, so the libraries and Apple Music are asked once for all
  // of it; one outcome per file, in order. `permanentConfirmed`: the dialog said this file is
  // deleted for good and the user agreed. 'kept': a DJ program or Apple Music uses the file,
  // or a library could not be read, so it stayed.
  trashFiles: (
    files: { path: string; permanentConfirmed: boolean; music?: MusicEntryRef }[],
  ) => Promise<TrashOutcome[]>
  // What the trash would keep of these files and why, Apple Music asked once for all of them.
  trashHolds: (paths: string[]) => Promise<TrashHold[]>
  // Whether deleting this file can be described to the user as recoverable. Asked of the
  // volume rather than guessed from the path: a NAS often has no Trash, and macOS then
  // deletes outright — which a dialog promising recovery once turned into a lost file.
  keepsTrash: (path: string) => Promise<boolean>
  // Whether two paths are one file on disk, as a file opened through a symlinked folder and
  // the path a library indexed for it.
  sameFile: (a: string, b: string) => Promise<boolean>
  // What tells the file at a path from another put there later (see inplace.ts fileIdentity).
  fileIdentity: (path: string) => Promise<string | undefined>
  // The file a format change superseded, once its check came back ok: 'used' leaves it where
  // it is because a library still uses it, or one could not be read. `titles` are the names
  // an Apple Music entry on it may carry.
  retireSuperseded: (path: string, titles: string[]) => Promise<'retired' | 'used'>
  // Surco's own trash (main/surcoTrash.ts): the originals conversions replaced, kept
  // for a while. restore puts one back where it was and returns where it landed.
  trashList: () => Promise<TrashEntry[]>
  // 'undo' when a review's Undo brings back its own backup, for its Activity row.
  trashRestore: (id: string, from?: 'undo') => Promise<{ restoredTo: string }>
  // What each file of the list already carries, for its backups.
  reportBaked: (files: Record<string, BakedDials>) => void
  trashRemove: (id: string) => Promise<void>
  trashEmpty: () => Promise<void>
  trashReveal: () => Promise<void>
  copyText: (text: string) => Promise<void>
  // False when the print window of the system is closed without printing.
  printLabelPages: (images: string[], size: LabelSize) => Promise<boolean>
  // Fire-and-forget: renderer crashes land in main's log file, the only forensic
  // artifact in an app with no telemetry.
  logError: (message: string, stack?: string) => void
  logInfo: (message: string) => void
  reportSnapshot: (counts: Omit<WindowSnapshot, 'heapUsedMb' | 'heapLimitMb'>) => void
  // Shows the log file in the OS file manager so a user can attach it to a report.
  revealLog: () => Promise<void>
  revealBackups: () => Promise<string>
  copiesStatus: () => Promise<ProgramCopies[]>
  restoreCopy: (program: LibraryProgram, copyId: string) => Promise<RestoreResult>
  onCopiesChanged: (cb: () => void) => () => void
  // Opens a prefilled report in the OS mail client. Only the error text crosses the
  // bridge; main stamps version and OS and builds the address itself.
  openFeedback: (error?: string, stack?: string) => Promise<void>
  sendFeedback: (form: FeedbackForm) => Promise<FeedbackOutcome>
  feedbackReport: (error?: string, stack?: string) => Promise<string>
  spectrogram: (path: string, priority?: 'high' | 'low') => Promise<SpectrumResult>
  // The list's one-shot warm-up on load: for each path, whatever spectrogram, channel-scan
  // and loudness entries are already on disk, computing nothing on a miss — see audioIpc.ts's
  // audio:cached-batch for exactly which families and why only those.
  loadCachedAnalyses: (paths: string[]) => Promise<Record<string, CachedBatchHit>>
  peekAnalysis: <F extends keyof PeekableAnalyses>(
    family: F,
    path: string,
  ) => Promise<PeekableAnalyses[F] | null>
  // The auto-match verdicts kept for each file as it is now, by path; a file with none is
  // left out (see audio:rememberAutoMatch).
  recallAutoMatches: (paths: string[]) => Promise<Record<string, RememberedAutoMatch>>
  rememberAutoMatch: (path: string, verdict: RememberedAutoMatch) => Promise<null>
  loudness: (path: string, priority?: 'high' | 'low') => Promise<LoudnessResult | null>
  fingerprint: (path: string, priority?: 'high' | 'low') => Promise<string | null>
  comparePair: (a: string, b: string, version?: boolean) => Promise<PairProbe | null>
  sameAudio: (a: string, b: string) => Promise<boolean | null>
  limiterGlimpse: (
    worse: string,
    better: string,
    sampleRate: number,
  ) => Promise<LimiterGlimpse | null>
  properties: (path: string) => Promise<TrackProperties | null>
  fileExists: (path: string) => Promise<boolean>
  bpm: (path: string, priority?: 'high' | 'low') => Promise<BpmResult | null>
  key: (path: string, priority?: 'high' | 'low') => Promise<KeyResult | null>
  waveform: (path: string, priority?: 'urgent' | 'high' | 'low') => Promise<WaveformResult | null>
  // The native-rate clip/channel scan for the compare/player strip only (marks + split).
  waveformScan: (path: string, priority?: 'high' | 'low') => Promise<WaveformScan | null>
  // A slice of the track re-decoded at full waveform fidelity, for the strips'
  // deep zoom — DAW-style windowed detail past the global envelope's resolution.
  waveformWindow: (
    path: string,
    startSec: number,
    durSec: number,
    buckets: number,
  ) => Promise<{ peaks: number[]; rms: number[] } | null>
  // The level of a recorded side in dB, one value per SIDE_LEVEL_STEP_SEC, for
  // shared/sideCuts.ts. null when it could not be measured.
  sideLevels: (path: string) => Promise<number[] | null>
  // The peak of each piece of a recorded side in dBFS, null for a silent one. Rejects when one
  // cannot be measured, and as cancelled when a cancelAnalysis of the recording stopped it.
  sidePeaks: (path: string, pieces: SidePiece[]) => Promise<(number | null)[]>
  // Writes each piece of the recording as its own file in a new folder beside it and answers
  // their paths, in order. Rejects without leaving any when one fails or it is cancelled.
  splitSide: (path: string, pieces: SplitPiece[]) => Promise<string[]>
  // Writes again the pieces whose cuts moved, in the folder of the song `beside` (a new one
  // when null or gone), and moves the files of `retire` to Backups. `left` are the ones that
  // stay where they are: a library uses them, they do not fit in Backups, or they are not in
  // that folder. Rejects with the folder as it was, and while a job has any of the files.
  resplitSide: (
    path: string,
    pieces: SplitPiece[],
    retire: string[],
    beside: string | null,
  ) => Promise<{ paths: string[]; backups: string[]; left: string[]; undo: string }>
  // Takes back a resplitSide of this recording by its `undo`, once and until Surco quits. `keep`
  // are the new pieces known to be in Music, which main does not ask: they stay. Says
  // what is left: `notRemoved`, the new pieces still on disk, by where they are now (one can
  // have moved to " (2)" to let its old file in), and `notRestored`, which of its `backups`
  // did not come back.
  undoResplit: (
    path: string,
    undo: string,
    keep: string[],
  ) => Promise<{ notRemoved: string[]; notRestored: string[] }>
  // Stops a splitSide or a resplitSide of this recording.
  cancelSplitSide: (path: string) => Promise<void>
  // Renders the whole track through the given repair mode into a temp WAV playable
  // through surco://, for the A/B against the original. Whole track, not an excerpt:
  // the user judges the repair at the clicks they can see, wherever they sit. Slow
  // (tens of seconds on a long side), hence the progress events and the cancel.
  // null when the mode is off, the render failed, or it was cancelled.
  declickPreview: (path: string, mode: DeclickConfig) => Promise<{ path: string } | null>
  // Progress (0..1) for the running declickPreview render. Returns an unsubscribe.
  onDeclickPreviewProgress: (fn: (done: number) => void) => () => void
  // Abandons the running declickPreview render — a preset change invalidates it, and
  // the user must never wait on audio they no longer asked for.
  cancelDeclickPreview: () => Promise<void>
  // Aborts the path's in-flight selection-driven ('high') analyses — fired when the
  // user browses away from a track so its decodes stop holding limiter slots the newly
  // selected track then queues behind. Background ('low') analyses are untouched.
  cancelAnalysis: (path: string) => Promise<void>
  // The track's audible clicks (Surco's own event detector): how many, where each one
  // sits in seconds, and how far into the track the detector actually read — past
  // `scannedSec` nothing was analysed, so the wave must not imply a clean tail.
  // null when the analysis failed.
  clicks: (
    path: string,
    priority?: 'high' | 'low',
  ) => Promise<{ count: number; marks: number[]; scannedSec: number } | null>
  readTags: (path: string) => Promise<TrackMetadata>
  readDuration: (path: string) => Promise<number | null>
  // Tags, duration and cover from a single round-trip, for the import path.
  readMeta: (path: string) => Promise<MetaRead>
  readMetaLight: (path: string) => Promise<MetaRead & { partial: boolean }>
  readMetaCached: (
    rows: { path: string; light: boolean }[],
    onScreen?: boolean,
  ) => Promise<Record<string, MetaRead & { partial: boolean }>>
  readCover: (path: string) => Promise<CoverRead | null>
  // The file's embedded art at its original resolution, for the cover lightbox.
  readCoverFull: (path: string) => Promise<string | null>
  onMenuCommand: (cb: (id: string) => void) => () => void
  // Which of the Tools menu can be used right now.
  setMenuTools: (ids: MenuTool[]) => void
  onProcessProgress: (cb: (progress: ProcessProgress) => void) => () => void
  // Background-work feed for the activity panel: each Discogs/Bandcamp search,
  // cover download and conversion reports start/done/error as it happens.
  onActivity: (cb: (event: ActivityEvent) => void) => () => void
  installUpdate: () => Promise<void>
  onUpdateDownloaded: (cb: (version: string) => void) => () => void
  onUpdateError: (cb: (message: string) => void) => () => void
  checkForUpdates: () => Promise<void>
  onUpdateCheckFailed: (cb: (status: number | null) => void) => () => void
  onWindowFocus: (cb: (focused: boolean) => void) => () => void
  // The Dock playing animation (macOS only): the renderer rasterizes the icon
  // frames — main has no DOM to render the SVG — and reports play/pause.
  setDockFrames: (frames: DockIconFrames) => void
  setDockPlaying: (playing: boolean) => void
  // Whether the list's player or a deck is sounding, so quitting asks first.
  setPlaybackSounding: (sounding: boolean) => void
  // The files a deck or an audition holds: main fills nothing into them on its own.
  setHeldPaths: (paths: string[]) => void
}
