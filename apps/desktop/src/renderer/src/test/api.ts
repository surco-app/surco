import { vi } from 'vitest'
import type { Api, CuesApi } from '../../../preload/api'
import { BUNDLED_FLOWS } from '../../../shared/cueFlows'
import type { DjApi, DjExportPayload, ExportProgram, MatchingPairEdit } from '../../../shared/djApi'
import type { CueProgram, DjProgram } from '../../../shared/djProgram'
import { DEFAULT_EDITOR_SECTIONS } from '../../../shared/editorSections'
import { emptyMetadata } from '../../../shared/metadata'
import { RECORDER_DEFAULTS } from '../../../shared/recorder'
import { DEFAULT_SESSION_WIZARD } from '../../../shared/sessionSettings'
import type {
  CollectionTrack,
  LibraryHold,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxQueueApplied,
  RekordboxQueueState,
  RekordboxSyncIssue,
  Settings,
  SourceNode,
  SourcePlaylistEntry,
  TrashOutcome,
} from '../../../shared/types'

// A complete, valid Settings for tests that need one. Declared `: Settings` so a field
// added to the type fails here, once, instead of in every test that built its own literal.
export const testSettings: Settings = {
  theme: 'system',
  density: 'normal',
  language: 'system',
  discogsToken: '',
  beatportUsername: '',
  beatportPassword: '',
  discogsFormats: [],
  discogsMaxResults: 10,
  searchProviders: ['discogs'],
  searchIgnoreWords: [],
  searchByAlbumFirst: false,
  outputDir: '/out',
  outputFormat: 'aiff',
  keepMp3Sources: false,
  clearListAfterConvert: false,
  addToAppleMusic: false,
  keepOutputCopy: true,
  overwriteOriginal: false,
  convertBesideOriginal: false,
  removeSourceAfterOutput: false,
  backupPolicy: 'always',
  backupRetentionDays: 30,
  backupMaxGb: 10,
  analysisCacheGb: 10,
  addToEngineDj: false,
  addToRekordbox: false,
  addToTraktor: false,
  addToSerato: false,
  addToVirtualdj: false,
  engineLibraryDir: '/music/Engine Library',
  traktorNmlPath: '',
  virtualdjLibraryDir: '/Users/dj/Library/Application Support/VirtualDJ',
  rekordboxDbPath: '',
  syncTraktor: false,
  syncRekordbox: false,
  completeCuesOnClose: false,
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: 'mix-in',
  cueJumpBars: 16,
  cueSaveThen: 'stay',
  libraryCopyAction: 'update',
  cueQuantize: 'bar',
  cueGridTolerance: 10,
  cueLettersByTime: true,
  cueGridMagnet: true,
  cuePhrasesShown: true,
  cuePhrasesAuto: false,
  cueAutoMarkOnOpen: true,
  cueAutoMarkNew: false,
  toReviewShown: true,
  cueFlowToRekordbox: true,
  cueFlowToTraktor: true,
  cueFlowToEngine: true,
  cueFlowToSerato: true,
  cueFlowToVirtualdj: true,
  cueLearnFromEdits: true,
  hiddenSources: [],
  sessionWizard: { ...DEFAULT_SESSION_WIZARD },
  sessionsMade: [],
  matchingDismissed: [],
  commentsToFile: true,
  commentsReplace: false,
  rekordboxPlaylistsFieldOffered: false,
  traktorPlaylistsFieldOffered: false,
  enginePlaylistsFieldOffered: false,
  seratoPlaylistsFieldOffered: false,
  virtualdjPlaylistsFieldOffered: false,
  syncEngineDj: false,
  syncSerato: false,
  syncVirtualdj: false,
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  traktorCueOffsetMs: 0,
  filenameFormat: '',
  titleFormat: '',
  autoApplyFilename: false,
  groupingPresets: [],
  genrePresets: [],
  ignoredGenres: [],
  genreSeparator: ', ',
  groupingSeparator: ', ',
  trimWhitespace: true,
  zeroPadTrack: true,
  fullReleaseDate: false,
  asciiFileNames: false,
  visibleFields: [],
  requiredFields: [],
  coverMaxSize: 1200,
  coverSquare: false,
  coverUpscale: false,
  replaceLowResCover: false,
  flacFinderCovers: false,
  mp3Quality: '320',
  outputBitDepth: 'source',
  outputSampleRate: 'source',
  flacCompression: '5',
  showSpectrum: true,
  activityPanel: null,
  resultsWidth: null,
  autoAnalyze: false,
  showWaveform: true,
  showListWaves: true,
  playerColumnWidths: {},
  showListPositions: true,
  matchingSuggestionsOpen: true,
  showRailNames: true,
  showSidebar: true,
  showLoudness: true,
  showEditorHints: true,
  autoMatch: false,
  autoCleanSpacing: false,
  autoCleanCase: false,
  continuousPlayback: false,
  keyNotation: 'camelot',
  normalize: { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
  declick: { mode: 'off', noise: 'off' },
  shortcutOverrides: {},
  editorSections: DEFAULT_EDITOR_SECTIONS,
  commandUsage: {},
  musicReviewIgnored: [],
  listReviewIgnored: [],
  hasSeenOnboarding: false,
  deezerProviderMigrated: true,
  musicbrainzProviderMigrated: true,
  itunesProviderMigrated: true,
  backupPolicyMigrated: true,
  backupLimitsMigrated: true,
  trackImportFieldsMigrated: true,
  conversionCount: 0,
  stats: {
    imported: 0,
    listened: 0,
    analyzed: 0,
    discogsMatches: 0,
    bandcampMatches: 0,
    deezerMatches: 0,
    beatportMatches: 0,
    musicbrainzMatches: 0,
    itunesMatches: 0,
  },
  donateNudgeDismissed: false,
  donateNudgeLastShown: '',
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
  lastSeenChangelogVersion: '',
  similarSound: false,
  rekordboxOwnAnalysis: false,
}

export interface ProgramReads {
  available(): Promise<boolean>
  tree(): Promise<SourceNode[]>
  recentCount(): Promise<number>
  trackCount(): Promise<number>
  playlist(id: string): Promise<SourcePlaylistEntry[]>
  membership(paths: string[]): Promise<Record<string, string[]>>
  collection(): Promise<CollectionTrack[]>
  matching(): Promise<[string, string][]>
  playYears(): Promise<number[]>
  playedTogether(playlistIds: string[]): Promise<string[][]>
  editPlaylist(edit: RekordboxPlaylistEdit, label?: string): Promise<RekordboxEditResult>
  hasSeparator(): Promise<boolean>
  match(
    action: 'add' | 'remove',
    pair: [string, string],
    label: string,
  ): Promise<RekordboxEditResult>
  matchAll(action: 'add' | 'remove', pairs: MatchingPairEdit[]): Promise<RekordboxEditResult[]>
  cueQueue(): Promise<RekordboxQueueState>
  applyCueQueue(): Promise<RekordboxQueueApplied | null>
  discardCueQueue(): Promise<void>
  withdrawEdits(opIds: string[]): Promise<boolean>
  cueQueueReady(): Promise<void>
  onCueQueueChanged(cb: (state: RekordboxQueueState) => void): () => void
  onCueQueueApplied(cb: (applied: RekordboxQueueApplied) => void): () => void
  exportCollection(payload: DjExportPayload[ExportProgram]): Promise<string | null>
  pickLibraryPath(): Promise<string | null>
  running(): Promise<boolean>
  onSyncIssue(cb: (issue: RekordboxSyncIssue) => void): () => void
}

const EMPTY_READS: ProgramReads = {
  available: async () => false,
  tree: async () => [],
  recentCount: async () => 0,
  trackCount: async () => 0,
  playlist: async () => [],
  membership: async () => ({}),
  collection: async () => [],
  matching: async () => [],
  playYears: async () => [],
  playedTogether: async () => [],
  editPlaylist: async () => ({ applied: false, reason: 'unreadable' }),
  hasSeparator: async () => false,
  match: async () => ({ applied: false, reason: 'unreadable' }),
  matchAll: async (_action, pairs) => pairs.map(() => ({ applied: false, reason: 'unreadable' })),
  cueQueue: async () => ({ tracks: 0, changes: 0, items: [] }),
  applyCueQueue: async () => null,
  discardCueQueue: async () => {},
  withdrawEdits: async () => false,
  cueQueueReady: async () => {},
  onCueQueueChanged: () => () => {},
  onCueQueueApplied: () => () => {},
  exportCollection: async () => null,
  pickLibraryPath: async () => null,
  running: async () => false,
  onSyncIssue: () => () => {},
}

export type DjReads = Partial<Record<DjProgram, Partial<ProgramReads>>>

const layersOf = new WeakMap<DjApi, DjReads[]>()

export function djReads(...layers: (DjReads | DjApi | undefined)[]): DjApi {
  const flat = layers.flatMap((layer) => {
    if (!layer) return []
    return layersOf.get(layer as DjApi) ?? [layer as DjReads]
  })
  const of = (p: DjProgram): ProgramReads =>
    Object.assign({}, EMPTY_READS, ...flat.map((layer) => layer[p]))
  const api: DjApi = {
    available: vi.fn((p) => of(p).available()),
    tree: vi.fn((p) => of(p).tree()),
    recentCount: vi.fn((p) => of(p).recentCount()),
    trackCount: vi.fn((p) => of(p).trackCount()),
    playlist: vi.fn((p, id) => of(p).playlist(id)),
    membership: vi.fn((p, paths) => of(p).membership(paths)),
    collection: vi.fn((p) => of(p).collection()),
    matching: vi.fn((p) => of(p).matching()),
    playYears: vi.fn((p) => of(p).playYears()),
    playedTogether: vi.fn((p, ids) => of(p).playedTogether(ids)),
    editPlaylist: vi.fn((p, ...args: Parameters<ProgramReads['editPlaylist']>) =>
      of(p).editPlaylist(...args),
    ),
    hasSeparator: vi.fn((p) => of(p).hasSeparator()),
    match: vi.fn((p, ...args: Parameters<ProgramReads['match']>) => of(p).match(...args)),
    matchAll: vi.fn((p, ...args: Parameters<ProgramReads['matchAll']>) => of(p).matchAll(...args)),
    cueQueue: vi.fn((p) => of(p).cueQueue()),
    applyCueQueue: vi.fn((p) => of(p).applyCueQueue()),
    discardCueQueue: vi.fn((p) => of(p).discardCueQueue()),
    withdrawEdits: vi.fn((p, opIds) => of(p).withdrawEdits(opIds)),
    cueQueueReady: vi.fn((p) => of(p).cueQueueReady()),
    onCueQueueChanged: vi.fn((p, cb) => of(p).onCueQueueChanged(cb)),
    onCueQueueApplied: vi.fn((p, cb) => of(p).onCueQueueApplied(cb)),
    exportCollection: vi.fn((p, payload) => of(p).exportCollection(payload)),
    pickLibraryPath: vi.fn((p) => of(p).pickLibraryPath()),
    running: vi.fn((p) => of(p).running()),
    askToApply: vi.fn(async (programs: CueProgram[]) =>
      Object.fromEntries(programs.map((p) => [p, 'now' as const])),
    ),
    quitProgram: vi.fn(async () => true),
    openRekordbox: vi.fn(async () => true),
    onConfirmClose: vi.fn(() => () => {}),
    onConfirmCloseWithdrawn: vi.fn(() => () => {}),
    answerConfirmClose: vi.fn(),
    onSyncIssue: vi.fn((p, cb) => of(p).onSyncIssue(cb)),
    rekordboxAwaiting: vi.fn(async () => ({ tracks: 0, withCues: 0, paths: [] })),
    onRekordboxAwaitingChanged: vi.fn(() => () => {}),
  }
  layersOf.set(api, flat)
  return api
}

// A complete Api whose every method is an inert stub: no side effects, no invented data.
// Tests spread their own behaviour over it — stubApi({ readTags: vi.fn(...) }) — so a test
// states only what it actually exercises, and a method it never mentions cannot surprise
// it with a value it did not ask for.
//
// Typed `: Api`, which is the entire point of this file. Tests reach window.api through
// `as unknown as` casts, and those switch type checking off exactly where the
// main↔renderer contract needs it most: change a method's shape in api.ts and every
// cast-built mock still compiles with the old one, so the suite stays green while the real
// IPC has already diverged. Building the value here means tsc fails the day the contract
// moves — the guarantee api.ts's own comment claims, extended to the renderer's side.
//
// The two throwing stubs are deliberate. getRelease and processTrack have no honest
// "nothing happened" value (Release and ProcessResult are both required shapes), and
// inventing one would let a test that forgot to stub them quietly assert against fiction.
// Throwing names the missing stub instead.
// One file of a trash, as a test describes it: main answers each file of the selection apart,
// and a file whose trash fails comes back 'failed' while the rest go.
export type TrashOne = (path: string, permanentConfirmed: boolean) => Promise<TrashOutcome>

export function oneByOne(one: TrashOne): Api['trashFiles'] {
  return (files) =>
    Promise.all(
      files.map(({ path, permanentConfirmed }) =>
        one(path, permanentConfirmed).catch((): TrashOutcome => ({ where: 'failed' })),
      ),
    )
}

export type ApiOverrides = Omit<Partial<Api>, 'cues'> & { cues?: Partial<CuesApi> }

const NO_CUES: CuesApi = {
  trackCues: async () => null,
  liveCues: async () => ({}),
  silentCues: async () => ({}),
  waveDetail: async () => null,
  waveFine: async () => null,
  analysisShift: async () => null,
  dropInput: async () => null,
  twins: async () => ({}),
  auditionLead: async () => 0,
  deckLead: async () => 0,
  surcoGrid: async () => null,
  gridFit: async () => null,
  gridAudit: async () => null,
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

export function stubApi({ cues, ...over }: ApiOverrides = {}): Api {
  const noop = (): void => {}
  const unsubscribe = () => noop
  return {
    platform: 'darwin',
    dj: djReads(),
    cues: { ...NO_CUES, ...cues },
    quit: { onAsk: unsubscribe, onWithdrawn: unsubscribe, seen: noop, answer: noop },
    lostFiles: {
      list: async () => ({ tracks: [], away: 0 }),
      listIdle: () => new Promise(() => {}),
      searchBefore: async () => ({ matches: {} }),
      search: async () => null,
      choose: async () => null,
      repair: async () => ({}),
      remove: async () => [],
    },
    recorder: {
      state: async () => ({
        supported: false,
        phase: 'off',
        inputs: [],
        input: null,
        pair: 0,
        rate: 0,
        seconds: 0,
        clipped: false,
        recording: null,
        going: null,
        problem: null,
        notice: null,
        options: RECORDER_DEFAULTS,
        usualFolder: '',
      }),
      open: async () => {},
      close: async () => {},
      choose: async () => {},
      start: async () => {},
      pause: async () => {},
      resume: async () => {},
      stop: async () => {},
      clearClip: async () => {},
      setOptions: async () => {},
      pickFolder: async () => {},
      keep: async () => null,
      discard: async () => {},
      pending: async () => [],
      settle: async () => {},
      openPrivacy: async () => {},
      onState: unsubscribe,
      onLevels: unsubscribe,
      onNews: unsubscribe,
    },
    transfer: {
      plan: async () => ({ error: 'unavailable' }),
      start: async () => ({ ok: false, reason: 'unavailable' }),
      undo: async () => ({ ok: false, reason: 'not-found' }),
      forget: async () => {},
      onEvent: unsubscribe,
    },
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
    storeBuild: false,
    version: '0.0.0-test',
    getPathForFile: () => '',
    expandPaths: async () => [],
    sourceChanged: async () => false,
    onFilesChanged: () => () => {},
    onExpandedBatch: unsubscribe,
    onNotAudioSkipped: unsubscribe,
    takePendingFiles: async () => [],
    onOpenFiles: unsubscribe,
    takePendingCueFlows: async () => [],
    onCueFlow: unsubscribe,
    openCueFlowFile: async () => {},
    importCueFlow: async () => {},
    onFoldersChanged: unsubscribe,
    unwatchFolders: async () => {},
    getLastSession: async () => ({ paths: [], edits: {} }),
    saveLastSession: async () => {},
    saveLastSessionSync: () => {},
    loadPreviousSession: async () => null,
    getSettings: async () => testSettings,
    saveSettings: async () => testSettings,
    beatportConnect: async () => testSettings,
    beatportDisconnect: async () => testSettings,
    recordStat: noop,
    getConfigDir: async () => null,
    defaultConfigDir: async () => '',
    setConfigDir: async () => testSettings,
    configDirHasSettings: async () => false,
    cacheStats: async () => ({ files: 0, bytes: 0 }),
    clearCache: async () => {},
    pickConfigDir: async () => null,
    pickFiles: async () => [],
    vinylProfile: async () => null,
    pickOutputDir: async () => null,
    detectTraktorNmlPath: async () => null,
    traktorCollectionInUse: async () => null,
    rekordboxCollection: async () => '',
    appleMusicEntryLocation: async () => '',
    appleMusicEntryMeta: async () => null,
    appleMusicArtwork: async () => ({ covers: {}, askAgain: false }),
    search: async () => [],
    getRelease: async () => {
      throw new Error('stubApi: this test needs its own getRelease')
    },
    loadAppleMusicLibrary: async () => [],
    appleMusicFileEntries: async () => ({ consulted: false, entries: {} }),
    cancelMusicFileEntries: async () => {},
    loadMusicReview: async () => [],
    applyMusicFixes: async () => [],
    cancelMusicFixes: async () => {},
    syncLibraryTags: async () => {
      const nothing = { outcome: 'nothing' as const }
      return {
        rekordbox: nothing,
        engine: nothing,
        traktor: nothing,
        serato: nothing,
        virtualdj: nothing,
      }
    },
    tagSyncPrograms: async () => [],
    replaceDuplicatesInLibraries: async () => [],
    libraryStatus: async () => {
      const off = { enabled: false, found: false }
      return { rekordbox: off, engine: off, traktor: off, serato: off, virtualdj: off }
    },
    libraryCopyInfo: async () => ({}),
    scanDamage: async () => ({ findings: [], unread: [] }),
    repairDamage: async () => [],
    setMusicField: async () => 'missing',
    removeMusicDuplicate: async () => ({ outcome: 'missing', playlists: 0, fileTrashed: false }),
    onMusicFixProgress: unsubscribe,
    applyListFixes: async () => [],
    cancelListFixes: async () => {},
    onListFixProgress: unsubscribe,
    removeListDuplicates: async () => [],
    onListRemovalPhase: unsubscribe,
    loadAppleMusicLibraryCached: async () => null,
    loadAppleMusicPlaylists: async () => [],
    djAppRunning: async () => false,
    matchingPairs: async () => [],
    replacedTracks: async () => [],
    onReplacedChanged: () => () => {},
    reviewReplaced: async () => null,
    restoreReplaced: async () => {},
    gridReviews: {
      list: async () => ({ entries: [], accepted: {} }),
      add: async () => true,
      remove: async () => true,
      accept: async () => true,
      reviewAudio: async () => true,
      replace: async () => true,
      onChanged: () => () => {},
    },
    prepare: {
      list: async () => ({}),
      add: async (_program, tracks) => tracks,
      remove: async () => [],
      restore: async () => true,
      onChanged: () => () => {},
    },
    smartLists: {
      list: async () => [],
      save: async (list) => ({ ...list, id: list.id ?? 'smart-1', links: {} }),
      remove: async () => {},
      duplicate: async (id) => ({ id: `${id}-copy`, name: '', match: 'all', rules: [], links: {} }),
      preview: async () => ({}),
      nameTaken: async () => false,
      onChanged: () => () => {},
      onIndexed: () => () => {},
    },
    addMatchingPair: async () => {},
    removeMatchingPair: async () => {},
    removeMatchingPairs: async () => {},
    rowWaves: async () => ({}),
    rises: async () => ({}),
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
    traktorCanSave: async () => true,
    usbVolumes: async () => ({ volumes: [], lastKey: null }),
    onUsbVolumesChanged: unsubscribe,
    usbPickFolder: async () => null,
    usbPlan: async () => ({ ok: false, reason: 'nothing-selected' }),
    usbExport: async () => ({ ok: false, reason: 'nothing-selected' }),
    usbCancel: async () => false,
    onUsbEvent: unsubscribe,
    loadAppleMusicPlaylistTracks: async () => ({
      paths: [],
      persistentIds: {},
      meta: {},
      missing: 0,
    }),
    loadAppleMusicPlaylistTracksInTurn: async () => ({
      paths: [],
      persistentIds: {},
      meta: {},
      missing: 0,
    }),
    loadAppleMusicLibraryPlaylistTracks: async () => null,
    loadAppleMusicPlaylistsCached: async () => null,
    loadAppleMusicPlaylistCached: async () => null,
    loadAppleMusicRecentCount: async () => 0,
    appleMusicMediaFolder: async () => undefined,
    relocateAppleMusicTracks: async () => [],
    verifyAppleMusicLocations: async () => [],
    loadEngineLibrary: async () => [],
    addToAppleMusic: async () => undefined,
    updateAppleMusic: async () => undefined,
    revealAppleMusic: async () => {},
    deleteAppleMusic: async () => undefined,
    processTrack: async () => {
      throw new Error('stubApi: this test needs its own processTrack')
    },
    onVerifyUpdate: unsubscribe,
    retryVerification: async () => 'rechecked',
    verifyMusicAdded: async () => {},
    releasePlayingFile: async () => {},
    prewarmPlayback: noop,
    checkZoom: noop,
    conversionPrograms: vi.fn(async (_paths: string[]): Promise<CueProgram[]> => []),
    libraryHolds: vi.fn(
      async (paths: string[], _askMusic: boolean): Promise<LibraryHold[]> => paths.map(() => false),
    ),
    libraryStamp: vi.fn(async (_askMusic: boolean): Promise<string | null> => 'unchanged'),
    beginConversionBatch: noop,
    endConversionBatch: async () => true,
    cancelJob: noop,
    reportUnsavedCues: noop,
    exportCover: async () => null,
    exportM3u: async () => null,
    exportSettings: async () => null,
    importSettings: async () => null,
    exportQualityReport: async () => null,
    exportCueFlow: async () => null,
    exportStatsImage: async () => null,
    prepareCoverDrag: async () => null,
    copyCoverImage: async () => false,
    pasteCoverImage: async () => null,
    resolveDraggedCover: async () => null,
    hasClipboardImage: async () => false,
    startCoverDrag: noop,
    startTrackDrag: noop,
    pathAliases: async (paths) => paths,
    reveal: async () => {},
    openFile: async () => '',
    trashFiles: async (files) => files.map(() => ({ where: 'trash' as const })),
    trashHolds: async (paths: string[]) => paths.map(() => false as const),
    // Local by default in tests: the cautious "may be permanent" wording is the exception,
    // and a test that wants it says so.
    keepsTrash: async () => true,
    sameFile: async (a, b) => a === b,
    fileIdentity: async () => undefined,
    retireSuperseded: async () => 'retired',
    trashList: async () => [],
    trashRestore: async () => ({ restoredTo: '' }),
    trashRemove: async () => {},
    trashEmpty: async () => {},
    trashReveal: async () => {},
    copyText: async () => {},
    printLabelPages: async () => true,
    logError: noop,
    logInfo: noop,
    reportSnapshot: noop,
    revealLog: async () => {},
    revealBackups: async () => '',
    copiesStatus: async () => [],
    restoreCopy: async () => ({ ok: true }),
    onCopiesChanged: () => () => {},
    openFeedback: async () => {},
    sendFeedback: async () => 'sent',
    feedbackReport: async () => '',
    // No null to fall back on (SpectrumResult is a required shape), so the inert value is
    // an empty render: no image, and a null cutoff, which the UI already reads as "no
    // verdict" rather than a good or bad one.
    spectrogram: async () => ({
      image: '',
      cutoffHz: null,
      sampleRateHz: 44100,
      processed: false,
    }),
    loadCachedAnalyses: async () => ({}),
    peekAnalysis: async () => null,
    recallAutoMatches: async () => ({}),
    rememberAutoMatch: async () => null,
    loudness: async () => null,
    fingerprint: async () => null,
    comparePair: async () => null,
    sameAudio: async () => null,
    limiterGlimpse: async () => null,
    properties: async () => null,
    fileExists: async () => true,
    bpm: async () => null,
    key: async () => null,
    waveform: async () => null,
    waveformScan: async () => null,
    waveformWindow: async () => null,
    sideLevels: async () => null,
    sidePeaks: async (_path, pieces) => pieces.map(() => -1),
    splitSide: async () => [],
    resplitSide: async () => ({ paths: [], backups: [], left: [], undo: '' }),
    undoResplit: async () => ({ notRemoved: [], notRestored: [] }),
    cancelSplitSide: async () => {},
    declickPreview: async () => null,
    onDeclickPreviewProgress: unsubscribe,
    cancelDeclickPreview: async () => {},
    cancelAnalysis: async () => {},
    clicks: async () => null,
    readTags: async () => emptyMetadata(),
    readDuration: async () => null,
    readMeta: async () => ({
      tags: emptyMetadata(),
      duration: null,
      cover: null,
      foreignTags: [],
    }),
    readMetaCached: async () => ({}),
    readMetaLight: async () => ({
      tags: emptyMetadata(),
      duration: null,
      cover: null,
      foreignTags: [],
      partial: false,
    }),
    readCover: async () => null,
    readCoverFull: async () => null,
    onMenuCommand: unsubscribe,
    onProcessProgress: unsubscribe,
    onActivity: unsubscribe,
    installUpdate: async () => {},
    onUpdateDownloaded: unsubscribe,
    onUpdateError: unsubscribe,
    checkForUpdates: async () => {},
    onUpdateCheckFailed: unsubscribe,
    onWindowFocus: unsubscribe,
    setDockFrames: noop,
    setDockPlaying: noop,
    setPlaybackSounding: noop,
    setMenuTools: noop,
    setHeldPaths: noop,
    reportBaked: noop,
    ...over,
  }
}

// Puts a stub on window.api and hands it back. The assignment is unavoidably a cast —
// window.api is declared non-optional, so there is no honest way to replace it — but the
// VALUE comes from stubApi and is therefore fully checked: the cast only moves an
// already-typed object into place, which is the opposite of casting an untyped literal.
export function installApi(over: ApiOverrides = {}): Api {
  const api = stubApi(over)
  ;(globalThis.window as unknown as { api: Api }).api = api
  return api
}
