import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query'
import type React from 'react'
import {
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ALL_TRACKS_ID } from '../../shared/allTracks'
import { autoMatchAvailable, autoMatchProviders } from '../../shared/autoMatch'
import { trashLimits } from '../../shared/backupPolicy'
import { DEFAULT_SEPARATOR } from '../../shared/csv'
import { CUE_FLOW_EXT, type SharedFlow, unpackCueFlow } from '../../shared/cueFlowPackage'
import { DEFAULT_CUE_GRID_TOLERANCE } from '../../shared/cueGrid'
import type { CueJumpBars } from '../../shared/cueJump'
import type { CueQuantize } from '../../shared/cueQuantize'
import { effectiveMeta } from '../../shared/customFields'
import { DATED_PLAYS_PROGRAM } from '../../shared/datedPlays'
import {
  CUE_PROGRAMS,
  type CueProgram,
  type DjProgram,
  LIBRARY_PROGRAMS,
  type LibraryProgram,
  PROGRAM_CAN,
  programOf,
} from '../../shared/djProgram'
import { EMBEDDING_TOTAL_MB } from '../../shared/embeddingAssets'
import { errorWithKey } from '../../shared/errorKeys'
import { SAME_CLOCK_FILE } from '../../shared/gridEdit'
import type { GridReviewEntry } from '../../shared/gridReview'
import type { LostFiles, LostTrack } from '../../shared/lostFiles'
import { MATCHING_ID } from '../../shared/matching'
import { pairsOfBlocks } from '../../shared/matchingBlocks'
import { type PairSuggestion, pairKey } from '../../shared/matchingSuggestions'
import { isMenuTool, MENU_TOOLS } from '../../shared/menuTools'
import { emptyMetadata } from '../../shared/metadata'
import { type CommentMode, phrasedComment } from '../../shared/phraseCount'
import { PREPARE_ID, type PreparedTrack, samePrepared } from '../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../shared/recentlyAdded'
import { holdOf } from '../../shared/recovery'
import type { ReplaceShift } from '../../shared/replaceShift'
import { blockRefs } from '../../shared/separatorRefs'
import {
  childNames,
  nodeNameOf,
  parentIdOf,
  sessionDateLabel,
  uniqueName,
} from '../../shared/sessionName'
import {
  answersFromSettings,
  withSessionMade,
  wizardSettingsFrom,
} from '../../shared/sessionSettings'
import { resolveBindings, withoutCommand } from '../../shared/shortcutDefaults'
import type { Side, SideRelease } from '../../shared/sides'
import { TO_REVIEW_ID } from '../../shared/toReview'
import { travellingTree } from '../../shared/transferPlan'
import { TRASH_MAX_BYTES, TRASH_RETENTION_DAYS } from '../../shared/trash'
import type {
  BpmResult,
  CollectionTrack,
  CueSaveThen,
  DeclickConfig,
  FormatSetting,
  KeyResult,
  LibraryCopyAction,
  MetaTextKey,
  NormalizeConfig,
  OutputFormat,
  PlaylistSource,
  PlaylistTrackRef,
  QueuedCreate,
  RekordboxEditResult,
  RekordboxPlaylistEdit,
  RekordboxQueueUnfiled,
  RekordboxQueueWritten,
  ReleaseTrack,
  ReviewedFileUpdate,
  SearchHints,
  SearchProviderId,
  Settings,
  SourceNode,
  SourcePlaylistEntry,
  SplitPiece,
  ThemePref,
  TrackMetadata,
  TrashEntry,
  TrimRange,
  UsbProgram,
} from '../../shared/types'
import { WINDOW_MIN_SIZE } from '../../shared/windowSize'
import { ActionLine, ActionLineAnnouncer } from './components/ActionLine'
import { LiveActivityPanel } from './components/ActivityPanel'
import { BatchRun } from './components/BatchRun'
import { Confetti } from './components/Confetti'
import { DjCloseConfirm } from './components/DjCloseConfirm'
import { EmptyDisc } from './components/EmptyDisc'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FailureNote } from './components/FailureNote'
import { LostFilesList } from './components/LostFilesList'
import { MatchingCreate } from './components/MatchingCreate'
import {
  MatchingSuggestions,
  MatchingSuggestionsToggle,
  nameable,
} from './components/MatchingSuggestions'
import { type MaximizedBar, MaximizedBarContext } from './components/MaximizedBarSlot'
import { ModalExit } from './components/ModalShell'
import {
  MusicReviewColumn,
  MusicReviewDetailPane,
  MusicReviewProvider,
  MusicReviewToolbarAction,
  MusicReviewTopProgress,
} from './components/MusicReviewColumn'
import { NewTracksPill } from './components/NewTracksPill'
import { Overlays } from './components/Overlays'
import { LivePlayer } from './components/Player'
import { PlayerDecksPlaceholder } from './components/PlayerDecksFrame'
import { type ProgramQueue, QueuePill } from './components/QueuePill'
import { QuitConfirm } from './components/QuitConfirm'
import { RecorderPill } from './components/RecorderPill'
import { RekordboxAwaitingPill } from './components/RekordboxAwaitingPill'
import { ReopenSession } from './components/ReopenSession'
import { ResizeHandle } from './components/ResizeHandle'
import { ReviewRunStart } from './components/ReviewRun'
import { SessionBand } from './components/SessionBand'
import type { SessionDestination } from './components/SessionWizard'
import { SidebarPanel } from './components/SidebarPanel'
import type { PrepareNode } from './components/SourceTree'
import { flattenPlaylists } from './components/SourceTree'
import { FOOTER_BAR } from './components/SplitButton'
import type { Recut, SideResult } from './components/SplitSideModal'
import { ToastStack } from './components/ToastStack'
import { Toolbar } from './components/Toolbar'
import { TopProgressBar } from './components/TopProgressBar'
import { TrackContextMenu, type TrackPlaylistMenu } from './components/TrackContextMenu'
import { TEXT_OF, TrackList, type MenuState as TrackMenuState } from './components/TrackList'
import { TrackListHeader } from './components/TrackListHeader'
import { TrackListSkeleton } from './components/TrackListSkeleton'
import { UpdatePill } from './components/UpdatePill'
import { UsbExportPill } from './components/UsbExportPill'
import { UsbTopProgress } from './components/UsbTopProgress'
import { useActivityLog, useRunningOutsidePill } from './hooks/useActivityLog'
import { useAppleMusicArtwork } from './hooks/useAppleMusicArtwork'
import { useAutoMatch } from './hooks/useAutoMatch'
import { useBakedReport } from './hooks/useBakedReport'
import { useCheckedPlaylist } from './hooks/useCheckedPlaylist'
import { useColumnLayout } from './hooks/useColumnLayout'
import { type CleanupOffer, useConfirmFlows } from './hooks/useConfirmFlows'
import { useCopies } from './hooks/useCopies'
import { useDebouncedValue } from './hooks/useDebouncedValue'
import { useDockPlayingIndicator } from './hooks/useDockPlayingIndicator'
import { useDuplicateRanks } from './hooks/useDuplicateRanks'
import { LiveLabel, useEditorPicks } from './hooks/useEditorPicks'
import {
  clearMaximizedSection,
  editorSectionOpen,
  useMaximizedOpen,
  useMaximizedSection,
} from './hooks/useEditorSections'
import { useEjectedExport } from './hooks/useEjectedExport'
import { useExitPresence } from './hooks/useExitPresence'
import { useFinishedRecordings } from './hooks/useFinishedRecordings'
import { type RowFit, useFitScores } from './hooks/useFitScores'
import { gridFingerprintOf, useGridChecks } from './hooks/useGridChecks'
import { useGridReviews } from './hooks/useGridReviews'
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts'
import { useLatest } from './hooks/useLatest'
import { useLaunchModals } from './hooks/useLaunchModals'
import { useLibraryCheckFailure } from './hooks/useLibraryCheckFailure'
import { useLibraryCopyVerdicts } from './hooks/useLibraryCopyVerdicts'
import { useLibraryHeld } from './hooks/useLibraryHeld'
import { useListNavigation } from './hooks/useListNavigation'
import { useListReviewNotice } from './hooks/useListReviewNotice'
import { useLostFiles, useLostFilesIdle } from './hooks/useLostFiles'
import {
  type MatchingAction,
  type MatchingEdit,
  type MatchingStep,
  useMatchingEdit,
  useMatchingEdits,
  useMatchingSteps,
} from './hooks/useMatchingEdit'
import { useMatchingPathPairs, useMatchingPathPairsRead } from './hooks/useMatchingPathPairs'
import { useMatchingSuggestions } from './hooks/useMatchingSuggestions'
import { useMediaSession } from './hooks/useMediaSession'
import { useMetadataClipboard } from './hooks/useMetadataClipboard'
import {
  type FileStep,
  type FilesUndone,
  type OrderStep,
  type OrderUndone,
  type TagStep,
  useMetaUndo,
} from './hooks/useMetaUndo'
import { fitOverflow } from './hooks/useMiddleTruncatedTitle'
import { type DeckTrack, UNOPENED_WHY, useMixDecks } from './hooks/useMixDecks'
import { type SettingsTab, useOverlays } from './hooks/useOverlays'
import { usePlaybackSounding } from './hooks/usePlaybackSounding'
import { UNPLAYABLE_SAYS, usePlayer } from './hooks/usePlayer'
import { usePlayerColumns } from './hooks/usePlayerColumns'
import { usePlaylistReadPriority } from './hooks/usePlaylistReadPriority'
import { usePlayYears } from './hooks/usePlayYears'
import { usePreparedLists } from './hooks/usePreparedLists'
import { useProgramsAvailable } from './hooks/useProgramsAvailable'
import { usePruneSelection } from './hooks/usePruneSelection'
import { useQualityAnalysis } from './hooks/useQualityAnalysis'
import { useQueuedMatches } from './hooks/useQueuedMatches'
import { useRecovery } from './hooks/useRecovery'
import { useRefusals } from './hooks/useRefusals'
import { useRejudgedGridAsides } from './hooks/useRejudgedGridAsides'
import { useRekordboxAwaiting } from './hooks/useRekordboxAwaiting'
import { rereadPlaylists, useRekordboxEdits } from './hooks/useRekordboxEdits'
import { useRekordboxMatching } from './hooks/useRekordboxMatching'
import { useOfferPlaylistFields } from './hooks/useRekordboxPlaylists'
import {
  PROGRAM_QUEUES,
  type QueueHandle,
  type QueueLine,
  useRekordboxQueue,
} from './hooks/useRekordboxQueue'
import { useReplacedTracks } from './hooks/useReplacedTracks'
import { useRetireSuperseded } from './hooks/useRetireSuperseded'
import { useTrackAudioPairs } from './hooks/useSameAudioPairs'
import { useSessionPersistence } from './hooks/useSessionPersistence'
import { useSessionRows } from './hooks/useSessionRows'
import { type FillTarget, useSessionRun } from './hooks/useSessionRun'
import { useSessionWrite } from './hooks/useSessionWrite'
import { useSettings } from './hooks/useSettings'
import { useSidePeaks } from './hooks/useSidePeaks'
import { useSides } from './hooks/useSides'
import { useSilentCues } from './hooks/useSilentCues'
import { useSimilarIndex } from './hooks/useSimilarIndex'
import { useSimilarStatus } from './hooks/useSimilarStatus'
import { useSimilarTracks } from './hooks/useSimilarTracks'
import { useSkeletonHandoff } from './hooks/useSkeletonHandoff'
import { useSmartTree } from './hooks/useSmartTree'
import { readAllTracksOf, readPlaylistAfresh, useSourceBrowser } from './hooks/useSourceBrowser'
import { cachedSpectrumOf, spectrogramOptions } from './hooks/useSpectrogram'
import { useStableCallback } from './hooks/useStableCallback'
import { type LeftRow, useTrackLibrary } from './hooks/useTrackLibrary'
import { useTrackProcessing } from './hooks/useTrackProcessing'
import { useTracksView, type ViewCacheEntry } from './hooks/useTracksView'
import { useTriageFilters } from './hooks/useTriageFilters'
import { useUsbOffers } from './hooks/useUsbOffers'
import { useUsbVolumes } from './hooks/useUsbVolumes'
import { useVerificationUpdates } from './hooks/useVerificationUpdates'
import { waveformOptions } from './hooks/useWaveform'
import { useWindowSnapshot } from './hooks/useWindowSnapshot'
import { useZoomFit } from './hooks/useZoomFit'
import { nextLocale } from './i18n/locale'
import {
  ActionLineContext,
  type ActionLineStore,
  createActionLineStore,
  type FailureTold,
  type LineCount,
  type LineMessage,
} from './lib/actionLine'
import {
  type ActionStep,
  awaited,
  clearActionUndo,
  nextStepAt,
  pushActionUndo,
  queueUndo,
  takeActionUndo,
  topActionAt,
  undoPending,
} from './lib/actionUndo'
import { analysisKey, removeAnalysisQueries, seedCachedAnalyses } from './lib/analysisQueries'
import { withinAnswerLimit } from './lib/answerLimit'
import type { AppleMusicIndex } from './lib/appleMusicLibrary'
import { askToApply, onAppliesLater } from './lib/appliesLater'
import { type AppStore, createAppStore, useAppStore } from './lib/appStore'
import { askTraktorCanSave } from './lib/askTraktorCanSave'
import { routeAudio, setAudioOutput } from './lib/audioOutput'
import { cleanupPatcher, planAutoClean } from './lib/autoClean'
import {
  acceptReviewOf,
  acceptReviewPatch,
  clearedTrackPatch,
  holdsAutoMatch,
  isHandEdit,
  type MatchCleanup,
  searchHintsFor,
  tracksToAutoMatch,
} from './lib/autoMatch'
import { baseName } from './lib/baseName'
import {
  type BatchSummary,
  canProcessTrack,
  convertGate,
  type LeftOutcome,
  leavesListAfterBatch,
  stillCounted,
} from './lib/batch'
import { railWidth } from './lib/columnLayout'
import {
  buildCommands,
  type Command,
  type CueActions,
  canSplitSide,
  type NewPlaylist,
  type PaletteTree,
  runCommand,
} from './lib/commands'
import { countPlace } from './lib/countPlace'
import { revokeCoverUrlIfUnused, revokeDisplacedCovers } from './lib/coverUrl'
import { autoMarkTracks } from './lib/cueAutoMark'
import { forgetStaleDrafts } from './lib/cueDrafts'
import { cueNotes } from './lib/cueNote'
import {
  type AutoMark,
  focusCue,
  useAutoMarks,
  useCueSessionFor,
  useUnsavedCueTracks,
} from './lib/cueSession'
import type { TagUndo } from './lib/cueUndo'
import { deriveTagPatches } from './lib/deriveTags'
import { type Destination, looseFacets } from './lib/destination'
import { createDragDepth } from './lib/dragDepth'
import { tellEdit } from './lib/editRefused'
import { restoredBackupPatch } from './lib/export'
import { onFeedbackRequested } from './lib/feedback'
import { missingRequiredOf, requiredFieldsOf } from './lib/fields'
import { parseFileName } from './lib/filename'
import { fillMeasuredPatches } from './lib/fillMeasured'
import { fitMovedBesides } from './lib/fitMovedBesides'
import { type FitMode, referenceDeck } from './lib/fitReference'
import { FLOW_REFUSED, refusedInWindow } from './lib/flowImport'
import { focusWhenMounted } from './lib/focusWhenMounted'
import type { GridReviewsHere } from './lib/gridCollection'
import { gridNote } from './lib/gridNote'
import { acceptedGrid } from './lib/gridReviewActions'
import { setHeadphones } from './lib/headphones'
import { createImportLine } from './lib/importNotices'
import { cleanIpcError, mainErrorMessage, reasonOf } from './lib/ipcError'
import {
  columnOf,
  cycleRegion,
  EDITOR_ENTRY,
  FOCUSABLE,
  inMaximizedSection,
  nextColumn,
  ownsKeystroke,
} from './lib/keymap'
import { lazyChunk, preloadChunkWhenIdle, preloadLazyWhenIdle } from './lib/lazyChunk'
import {
  type LibraryCopyRef,
  type TrackPick,
  type TrackPicks,
  withTrackPick,
} from './lib/libraryCopy'
import { librarySourceOf } from './lib/librarySource'
import { placesWithout, placeWith } from './lib/listPlaces'
import { listReviewSource } from './lib/listReviewSource'
import { linksOfLost, lostInView } from './lib/lostFilesView'
import {
  type MatchingPartner,
  matchingSuggestionSourceOf,
  pairsAfterQueue,
  partnerSteps,
  partnersOf,
  sharedPartners,
} from './lib/matchingPartners'
import { pathPartners } from './lib/matchingPaths'
import { modalOpen } from './lib/modalPresence'
import { movedTrack } from './lib/movedTrack'
import { blocksMoved, type MoveList, type MoveSpot, moveListOf } from './lib/moveTo'
import { OpenSettingsProvider } from './lib/openSettingsContext'
import { orderKeyOf } from './lib/orderKey'
import { type Order, orderOnDecks } from './lib/orderOnDecks'
import {
  joinedChanges,
  linksBefore,
  type OrderChange,
  orderChange,
  reversedChange,
} from './lib/orderUndo'
import { outputNamePatches, renderOutputName, titleFormatSummary } from './lib/outputName'
import {
  type CopiesOpening,
  overlayOpenOf,
  type PasteTracklistOpening,
  type SessionWizardOpening,
  type SplitSideOpening,
  showListOf,
  type TransferOpening,
  type UsbOpening,
} from './lib/overlayLayers'
import { clampPanelGeometry, type PanelAnchor } from './lib/panelGeometry'
import { pathKey } from './lib/pathKey'
import { flushPendingEdits } from './lib/pendingEdits'
import {
  commentsAfterSave,
  type PhrasedComment,
  phraseCountsOf,
  type SavedCues,
} from './lib/phraseCountBatch'
import { isMacOS, isWindows } from './lib/platform'
import type { PlayerColumnId, PlayerColumns } from './lib/playerColumns'
import {
  alreadyIn,
  type EditTone,
  moveBefore,
  movedEntries,
  notIn,
  playlistIdsUnder,
  reopenedPlaylist,
  reorderedEntries,
  stepBefore,
} from './lib/playlistEdits'
import {
  blockGroupsOf,
  blocksWith,
  distinctById,
  hasUnshownTracks,
  listScopeFlags,
  openPlaylistEditsOf,
  orderKeysOf,
  ownPositions,
  type PlaylistScope,
  playlistMembership,
  playlistPositions,
  playlistView,
  renumberReason as renumberReasonOf,
  rowKeys,
  rowsRepeat,
  seratoCrateSpansDisks,
  toolbarScopeFlags,
  trackIdOfKey,
} from './lib/playlistView'
import { playsInYears } from './lib/playsYear'
import { needsDiscogsPrefetch } from './lib/prefetch'
import { heldIn } from './lib/prepare'
import { readingBeforeTotal, similarSweep, sweepTasks } from './lib/progress'
import { withCachedQualityTag } from './lib/qualityTag'
import {
  filesToRetire,
  inheritedEdit,
  isDelivery,
  movedNumber,
  ownDialsOf,
  piecesLeft,
  type RecutPiece,
  recutSongs,
  songPlaces,
  undoneSongs,
} from './lib/recut'
import {
  clearWrittenPlaylists,
  discardPlaylistEdits,
  filedPicks,
  handOverPicks,
  type PlaylistsEdit,
  restagePlaylists,
  withoutPlaylists,
} from './lib/rekordboxPlaylists'
import type { CueSpot } from './lib/rekordboxQueueText'
import type { ReleaseMetaPatch } from './lib/release'
import { followReleaseDate } from './lib/releaseDateSetting'
import { releasePatches } from './lib/releasePatches'
import {
  clearDraggedRows,
  draggedDeckTrack,
  draggedRows,
  isDraggedPath,
  isReorderDrag,
  isTreeNodeDrag,
  ownRowsDropped,
} from './lib/reorderDrag'
import { contentDeficit } from './lib/resize'
import { revealStep, revealTrackStep } from './lib/revealCue'
import { LIBRARY_NAME } from './lib/reviewLibraries'
import {
  endReviewRun,
  reviewQueueOf,
  runSelectStep,
  startReviewRun,
  useReviewRun,
} from './lib/reviewRun'
import { scopedMusicSource } from './lib/reviewSource'
import {
  bulkScopeLabel,
  duplicatesDetail,
  narrowedTarget,
  type ReviewOpening,
  reviewDetail,
  reviewOpening,
  reviewParamsOf,
  reviewTarget,
} from './lib/reviewTarget'
import { rowDisplay } from './lib/rowDisplay'
import { forgetRowWaves } from './lib/rowWaves'
import { sameTracks } from './lib/sameTracks'
import {
  type ClickMods,
  clickSelect,
  deselect,
  editScope,
  followRows,
  rowAfterRemoval,
  type Selection,
  shownKeyOf,
  tracksOfKeys,
  tracksRenamed,
} from './lib/selection'
import { hasStagedEdits } from './lib/sessionEdits'
import { libraryPhases, libraryRoles } from './lib/sessionTree'
import { filterSelectionOf } from './lib/sessionView'
import { SettingsProvider } from './lib/settingsContext'
import { formatShortcut } from './lib/shortcuts'
import { sideQuery } from './lib/sideQuery'
import { groupSides, matcherOverSides, withTheirSides } from './lib/sideRows'
import { restoredSides } from './lib/sideSession'
import {
  convertTargets,
  emptiedRecordings,
  newSide,
  ownDials,
  presentSides,
  presentSongs,
  recordingIds,
  removalTargets,
  restamp,
  sideDial,
  sideIds,
  sideOfRecording,
  sideOfSong,
  withoutRecordings,
  withRowRenamed,
} from './lib/sides'
import { silenceNotes } from './lib/silenceNote'
import {
  canEdit,
  openProgramOf,
  programEditsOf,
  SOURCE_PROGRAMS,
  SOURCE_READ,
  sourceCollectionOptions,
  takeTargetsOf,
} from './lib/sourcePrograms'
import { matchStatKey } from './lib/stats'
import { titleMarksOf } from './lib/titleMarks'
import { ToastProvider, type ToastReporter } from './lib/toastContext'
import { dismissToastByExpiry, dismissToastByUser } from './lib/toastQueue'
import { replacedEntryOf, reviewableByPath, shiftShownIn } from './lib/toReview'
import { tracklistText } from './lib/tracklistText'
import {
  type KeptFile,
  noted,
  outcomeWhat,
  outcomeWhy,
  stayedNote,
  type TrackOutcome,
  withStayed,
} from './lib/trackOutcomes'
import { closeTransfer, connectTransferFeed } from './lib/transferStore'
import { latestBackupByPath } from './lib/trashView'
import {
  AUTO_MARK_FILTERS,
  type AutoMarkKind,
  EMPTY_FILTER,
  type FilterFacts,
  type FilterSelection,
  facetCounts,
  filterNarrows,
  filterSessionKey,
  filterWithSticky,
  formatBuckets,
  holdOrder,
  initialSortDir,
  matchesFilter,
  needsAnalysis,
  outsideFilter,
  qualityCounts,
  searchMatcher,
  sortTracks,
  suspectTracks,
  type TrackSort,
} from './lib/triage'
import { detectTrim } from './lib/trim'
import { isRunning } from './lib/usbExport'
import { connectUsbExportFeed, usbExportStore, useUsbExportState } from './lib/usbExportStore'
import { DEFAULT_SEARCH_PROVIDERS, viewPrefsOf } from './lib/viewPrefs'
import {
  discogsReleasePage,
  type WebSearchTarget,
  webSearchTargets,
  webSearchUrl,
} from './lib/webSearch'
import type { CopiedTags, TrackItem } from './types'

// Hovering counts as intent only after the cursor rests briefly, so sweeping the
// pointer across the list while scrolling doesn't fire a prefetch for every row.
const NO_SELECTED_PATHS: ReadonlySet<string> = new Set()
const PREFETCH_HOVER_MS = 150
const PLAYER_LEAVE_MS = 200
const QUEUE_PILL_ORDER = CUE_PROGRAMS
// It follows the updater by itself, so App does not draw it anew.
const UPDATE_PILL = <UpdatePill />
const inFiles = (t: TrackItem): boolean => !!t.inFiles
const isCueFlowFile = (path: string): boolean => path.toLowerCase().endsWith(CUE_FLOW_EXT)
// Settings replaces whatever modal is open, and these would lose the DJ's work or choice with
// it: the wizard, a pending confirm, typed text, export options.
const KEEPS_FLOW_WAITING = new Set<string>([
  'onboarding',
  'confirm',
  'recovery',
  'findReplace',
  'stripNumbering',
  'rename',
  'feedback',
  'export',
])
const putsPhrasesAfterSave = (s: Settings | null | undefined): boolean =>
  !!s?.cuePhrasesShown && !!s.cuePhrasesAuto

// The memoised readers below are built outside App on purpose. A function made inside App
// keeps that whole render's scope, and that scope holds the memos an earlier render made,
// each keeping its own render's scope in turn. Rebuilt on different renders, the deck reader,
// the filter facts, the auto-match scope, the sweep scope and the grid notes chained every
// render a big playlist went through, its half-megabyte list keys and row arrays included,
// and the window grew by tens of megabytes with every track picked or search typed.
const deckTrackReader =
  (
    program: DjProgram | null | undefined,
    scope: PlaylistScope | null,
    collectionById: ReadonlyMap<string, CollectionTrack>,
    programById: ReadonlyMap<string, CollectionTrack>,
  ) =>
  (row: TrackItem): DeckTrack | undefined => {
    if (!program) return undefined
    const entryId = scope?.contentOf.get(row.id)
    // The list names a track by its file and the program by its own entry: a deck under the
    // other name read as another track.
    const shown = rowDisplay(row)
    const named = shown.waiting ? {} : { title: shown.title, artist: shown.artist }
    if (program === 'rekordbox') {
      const known = collectionById.get(entryId ?? '')
      return known?.path ? { ...known, ...named, program } : undefined
    }
    const path = scope?.rowPathOf.get(row.id) ?? row.inputPath
    const known = programById.get(path.normalize('NFC'))
    return known && entryId ? { ...known, ...named, contentId: entryId, program } : undefined
  }

const filterFactsOf = (i: {
  requiredFields: Parameters<typeof missingRequiredOf>[1]
  customFields: Parameters<typeof missingRequiredOf>[2]
  gridTolerance: number
  contentOf: ReadonlyMap<string, string> | undefined
  unsavedCues: ReadonlySet<string>
  gridCheckOf: (contentId: string) => ReturnType<FilterFacts['gridCheck']>
  cueSilenceOf: (contentId: string) => number | undefined
  gridReviews: GridReviewsHere
  libraryCopy: FilterFacts['libraryCopy']
  playedPaths: ReadonlySet<string>
  selection: ReadonlySet<string> | null
  markIds: ReadonlySet<string> | undefined
  batchMarks: ReadonlyMap<string, { kind: AutoMarkKind }> | null
  awaitingKeys: ReadonlySet<string>
}): FilterFacts => ({
  incomplete: (t) => missingRequiredOf(t, i.requiredFields, i.customFields).length > 0,
  unsaved: (t) => {
    const contentId = i.contentOf?.get(t.id)
    return hasStagedEdits(t) || (contentId !== undefined && i.unsavedCues.has(contentId))
  },
  gridTolerance: i.gridTolerance,
  gridCheck: (t) => {
    const contentId = i.contentOf?.get(t.id)
    return contentId === undefined ? undefined : i.gridCheckOf(contentId)
  },
  gridAccepted: (t) => {
    const contentId = i.contentOf?.get(t.id)
    const fingerprint = contentId === undefined ? undefined : gridFingerprintOf(contentId)
    return (
      contentId !== undefined &&
      fingerprint !== undefined &&
      acceptedGrid(i.gridReviews, contentId, fingerprint)
    )
  },
  cueSilence: (t) => {
    const contentId = i.contentOf?.get(t.id)
    return contentId === undefined ? undefined : i.cueSilenceOf(contentId)
  },
  libraryCopy: i.libraryCopy,
  played: (t) => i.playedPaths.has(t.inputPath),
  selected: (t) => i.selection?.has(t.id) ?? false,
  autoMark: (t) => {
    const contentId = i.contentOf?.get(t.id)
    return contentId !== undefined && i.markIds?.has(contentId)
      ? i.batchMarks?.get(contentId)?.kind
      : undefined
  },
  awaiting: (t) => i.awaitingKeys.has(pathKey(t.inputPath)),
})

const autoMatchScopeOf = (
  sweepScope: (t: TrackItem) => boolean,
  search: string,
  filter: FilterSelection,
  facts: { readonly current: FilterFacts },
): ((t: TrackItem) => boolean) => {
  const searched = searchMatcher(search)
  return (t) => sweepScope(t) && searched(t) && matchesFilter(t, filter, facts.current)
}

const seenScopeOf =
  (seen: ReadonlySet<string>, inPlaylist: (t: TrackItem) => boolean) =>
  (t: TrackItem): boolean =>
    seen.has(t.id) && inPlaylist(t)

const gridNoteReader =
  (
    contentOf: ReadonlyMap<string, string> | undefined,
    gridCheckOf: (contentId: string) => ReturnType<FilterFacts['gridCheck']>,
    toleranceMs: number,
    tr: Parameters<typeof gridNote>[2],
    language: string,
  ) =>
  (t: TrackItem) => {
    const contentId = contentOf?.get(t.id)
    if (contentId === undefined) return undefined
    const check = gridCheckOf(contentId)
    return check
      ? gridNote(check, toleranceMs, tr, language, LIBRARY_NAME[programOf(contentId)])
      : undefined
  }

// The query functions App hands React Query are built out here: the cache keeps a query's
// function for the whole session, and one made inside App would keep that render with it.
const readTreeOf = (source: keyof typeof SOURCE_READ) => () => SOURCE_READ[source].tree()
const askProgramRunning = (program: DjProgram | null) => async () =>
  program !== null && window.api.dj.running(program)
const readMatchingPlaylist = () => SOURCE_READ.rekordbox.playlist(MATCHING_ID)

const SEEN_SETTLE_MS = 250
const SEEN_DWELL_MS = 300
const SIMILAR_VIEW_LIMIT = 100
const NO_SIDES: Side[] = []
const NONE_RECOVERED: ReadonlySet<string> = new Set()
const SOUNDS_SETTLE_MS = 150

// The editor (DiscogsPanel, metadata form, every section) is dead weight on first
// paint, which shows the empty pane — split it into its own chunk, loaded the first
// time a track is selected. The .then unwraps the named export React.lazy needs as a
// default, same convention as the on-demand overlays in Overlays.tsx.
const Editor = lazyChunk(() => import('./components/Editor').then((m) => ({ default: m.Editor })))
const SideEditor = lazyChunk(() =>
  import('./components/SideEditor').then((m) => ({ default: m.SideEditor })),
)
const CopiesScreen = lazyChunk(() =>
  import('./components/CopiesScreen').then((m) => ({ default: m.CopiesScreen })),
)
const UsbExportModal = lazyChunk(() =>
  import('./components/UsbExportModal').then((m) => ({ default: m.UsbExportModal })),
)
const TransferModal = lazyChunk(() =>
  import('./components/TransferModal').then((m) => ({ default: m.TransferModal })),
)
const LostFilesModal = lazyChunk(() =>
  import('./components/LostFilesModal').then((m) => ({ default: m.LostFilesModal })),
)
const PasteTracklistModal = lazyChunk(() =>
  import('./components/PasteTracklistModal').then((m) => ({ default: m.PasteTracklistModal })),
)
const SmartListModal = lazyChunk(() =>
  import('./components/SmartListModal').then((m) => ({ default: m.SmartListModal })),
)
const SplitSideModal = lazyChunk(() =>
  import('./components/SplitSideModal').then((m) => ({ default: m.SplitSideModal })),
)
const SessionWizard = lazyChunk(() =>
  import('./components/SessionWizard').then((m) => ({ default: m.SessionWizard })),
)
// Only the player shows the decks, so they load when it opens.
const PlayerDecks = lazyChunk(() =>
  import('./components/MixDecks').then((m) => ({ default: m.PlayerDecks })),
)

// Warms the main-process Discogs caches for a hovered track: the search the editor
// runs on open, plus the top release behind it. Both are cached by the main
// process, so opening the track (and clicking that release) then hits no network.
async function warmSearch(query: string, hints: SearchHints): Promise<void> {
  // Background warming yields to the editor's own search, so it acquires at low priority.
  // Same hints as the editor's search (searchHintsFor), or it warms a search nobody reads.
  const results = await window.api.search(query, undefined, 'low', hints)
  if (results[0]) await window.api.getRelease(results[0].id, undefined, 'low')
}

// Settings arrive null for the first frames; the fallback object must keep one
// identity or it defeats the editor's memo (a fresh object per render is a changed prop).
const _DEFAULT_NORMALIZE: NormalizeConfig = {
  mode: 'none',
  targetLufs: -14,
  truePeakDb: -1,
  peakDb: -1,
}

// Stable empty default for the Discogs format filter, so a settings-less first frame
// doesn't hand the memoized Editor a fresh [] each render.
const _EMPTY_FORMATS: string[] = []

const MENU_OVER_PANELS = new Set([
  'music-review',
  'music-duplicates',
  'list-review',
  'toggle-language',
])

// A move or a removal of playlist rows, as pressed: the rows on screen then (see shownRows),
// the selection before it and the one it left, the tracks whose rows it renamed, the row
// that had the focus at a removal, and whether the program took it.
type OrderEdit = Extract<RekordboxPlaylistEdit, { kind: 'move' | 'reorder' }>

interface OrderMade {
  change: OrderChange
  nudge: boolean
  playlistId: string
  step: OrderStep
  written: Promise<unknown>
  writes: number
  // Those of its writes that wait for the program to close.
  waiting: string[]
}

interface RowGesture {
  rows: string
  before: Selection
  left: Selection
  renamed: string[]
  focused?: string
  applied: boolean
}

interface RowFlight {
  playlistId: string | undefined
  gestures: RowGesture[]
  pending: number
}

// A step of ⌘Z with its notice, for the actions that gather a run into one Undo.
interface OfferedUndo {
  // Until when the next one of its run still gathers with it.
  until: number
  // Whether the line still says it.
  standing: () => boolean
  // None for a step ⌘Z leaves alone.
  at: number | undefined
  // Takes the step off the pile for the one that carries on its run, letting go of nothing.
  join: () => void
  // Takes it off with its notice, when there is nothing left to undo.
  drop: () => void
}

interface ListRemoval {
  offered?: OfferedUndo
  targets: TrackItem[]
  covers: (string | undefined)[]
  batches: TakenRows[]
}

// Rows that left the list and can come back: each place counts the rows that left with it, and
// none of those that left before. seq is the order they left in.
interface TakenRows {
  rows: TrackItem[]
  positions: number[]
  seq: number
}

// How long a run of the same action goes on gathering into one Undo.
const RUN_GATHERS_MS = 6_000

// The list's own actions are a loose word in the accent, as the secondary actions of Settings.
const LIST_ACTION =
  'press rounded-md px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)]'

// How long a search left on in Tracks waits for the tags of the files just added before it is
// judged on their names alone (decided with Vicent on 08/12).
const ARRIVAL_SEARCH_WAIT_MS = 1_000
// The same for a filter left on, longer: stars or a BPM are never in a name, and the reads of
// an import land a second at a time (decided with Vicent on 09/12).
const ARRIVAL_FILTER_WAIT_MS = 5_000

// The section of the editor that acts on a whole selection. It may not be there: the action also
// runs from ⌘K, in views with no editor.
const bulkSectionShown = (testid: 'trim-multi' | 'output-multi'): boolean =>
  document.querySelector(`[data-testid="${testid}"]`) !== null

// The two ways a component deep in the tree has to say how something went.
function Reporters({
  toasts,
  line,
  maximizedBar,
  children,
}: {
  toasts: ToastReporter
  line: ActionLineStore
  maximizedBar: MaximizedBar
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <ToastProvider value={toasts}>
      <ActionLineContext.Provider value={line}>
        <MaximizedBarContext value={maximizedBar}>{children}</MaximizedBarContext>
      </ActionLineContext.Provider>
    </ToastProvider>
  )
}

const UNDO_LABEL = { key: 'notices.undo' }

// The counts of a run, in the order the line gives them, and the rows each leads to.
const LEFT_OUTCOMES = ['skipped', 'warned', 'failed'] as const satisfies readonly LeftOutcome[]
const COUNT_TEXT = {
  skipped: 'header.batchSkipped',
  warned: 'header.batchWarned',
  failed: 'header.batchFailed',
} as const
const COUNT_FILTER: Record<LeftOutcome, Partial<FilterSelection>> = {
  skipped: { conversion: 'skipped' },
  warned: { attention: 'outcomes' },
  failed: { conversion: 'failed' },
}

// What a run left to look at, for its row in Activity: the counts and each track with its reason.
function leftOutReport({ leftOut, noted = [], ...summary }: BatchSummary) {
  const counts = LEFT_OUTCOMES.map((outcome) => ({
    key: COUNT_TEXT[outcome],
    params: { count: summary[outcome] },
  })).filter(({ params }) => params.count > 0)
  const notes = noted.map(({ name, reason }) => ({
    label: name,
    detail: reason,
    status: 'done' as const,
  }))
  if (counts.length === 0) return { leftOut: notes }
  const gradeOf = { failed: 'error', warned: 'warn', skipped: 'warn' } as const
  return {
    labelMore: counts,
    status: summary.failed > 0 ? gradeOf.failed : gradeOf.skipped,
    leftOut: [
      ...LEFT_OUTCOMES.toReversed().flatMap((outcome) =>
        leftOut
          .filter((left) => left.outcome === outcome)
          .map(({ name, reason }) => ({ label: name, detail: reason, status: gradeOf[outcome] })),
      ),
      ...notes,
    ],
  }
}

export default function App(): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  // Screen readers pick their voice from the document language, and index.html can only
  // bake in one; it has to follow whichever locale the interface is showing.
  useEffect(() => {
    document.documentElement.lang = i18n.language
  }, [i18n.language])
  useZoomFit()
  const [selection, setSelectionState] = useState<Selection>({ ids: [], anchor: null })
  // Text still in a field's typing pause is committed before the selection moves, while
  // the editor still points at the track it was typed into.
  const setSelection = useCallback((next: React.SetStateAction<Selection>): void => {
    flushPendingEdits()
    setSelectionState(next)
  }, [])
  // The selection names rows by their key: a playlist can hold a track twice, and each copy
  // is picked, highlighted and dragged on its own.
  const selectionRef = useRef(selection)
  selectionRef.current = selection
  const selectedKey = selection.anchor
  const selectedKeys = selection.ids
  // A Set for the list's per-row membership test, so the parent's "is this row selected?"
  // pass is O(1) per row instead of Array.includes scanning the whole selection for each
  // of N rows (O(N·selection) on a large multi-selection).
  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys])
  // The tracks behind those rows, each once: what the editor, the player and every action on
  // the selection read. Two copies of a track are one track to them, so moving between its
  // copies changes none of these and nothing keyed on them reloads or restarts.
  const selectedId = selectedKey && trackIdOfKey(selectedKey)
  const selectedIds = useMemo(() => tracksOfKeys(selectedKeys), [selectedKeys])
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  // The single-overlay state machine (which modal is open) and its typed openers/closers.
  const overlays = useOverlays()
  const activeModal = overlays.activeModal
  useEffect(() => onFeedbackRequested(overlays.openFeedback), [overlays.openFeedback])
  // UI-orchestration state (search, sort, filter, notices, drag, copied tags…) lives in a
  // small per-mount external store so stable callbacks read the latest value via getState()
  // instead of a ref-mirror; the field comments live in appStore. Lazily created so the
  // factory runs once, not once per render.
  const storeRef = useRef<AppStore | null>(null)
  if (storeRef.current === null) storeRef.current = createAppStore()
  const store = storeRef.current
  // The activity log: always-accumulating feed of background work, shown in a
  // movable floating panel the user toggles.
  const { store: activityStore, clear: clearActivity, report: reportActivity } = useActivityLog()
  // Every failure ends here, wherever it is told, and only what the line draws goes away.
  const keepFailure = useStableCallback(({ text, why, detail, whole }: FailureTold): void => {
    reportActivity({
      kind: 'batch',
      status: 'error',
      ...(typeof text === 'string'
        ? { label: text }
        : { labelKey: text.key, labelParams: text.values }),
      detail: [why && (typeof why === 'string' ? why : tr(why.key, why.values)), detail, whole]
        .filter(Boolean)
        .join('\n'),
    })
  })
  const [lineStore] = useState(() => createActionLineStore(keepFailure))
  // A section at full window covers the bar and draws the line in its own heading.
  const maximizedOpen = useMaximizedOpen()
  const line = useMemo(
    () => (maximizedOpen ? undefined : <ActionLine store={lineStore} />),
    [lineStore, maximizedOpen],
  )
  const toasts = useAppStore(store, (s) => s.toasts)
  const expireToast = useCallback((id: string) => dismissToastByExpiry(store, id), [store])
  const closeToast = useCallback((id: string) => dismissToastByUser(store, id), [store])
  // How something went, with nothing to undo.
  const sayResult = useCallback(
    (text: string, tone: LineMessage['tone'] = 'plain', testid = 'app-notice') =>
      lineStore.say({ text, tone, testid }),
    [lineStore],
  )
  const [importLine] = useState(() => createImportLine(lineStore))
  // Something to tell of a track outside a conversion. Its row keeps it, and one the DJ took off
  // the list meanwhile has none, so the line does.
  const noteOutcome = useStableCallback((id: string, outcome: TrackOutcome): void => {
    const row = tracksRef.current.find((t) => t.id === id)
    const name = (row ?? heldTrack(id))?.listLabel ?? ''
    updateTrack(id, { outcomes: noted((row ?? heldTrack(id))?.outcomes, outcome) })
    const what = outcomeWhat(outcome, tr)
    const text = name ? `${what} · ${name}` : what
    if (row) lineStore.announce(text)
    else lineStore.arrive({ text, tone: 'warn', testid: 'app-notice' })
    reportActivity({
      kind: 'batch',
      labelKey: `outcomes.${outcome.key}.what`,
      status: 'warn',
      leftOut: [{ label: name, detail: outcomeWhy(outcome, tr), status: 'warn' }],
    })
  })
  const reportTrimDropped = useStableCallback((id: string) =>
    noteOutcome(id, { key: 'trimDropped', tone: 'warn' }),
  )
  const reportTrimReplaced = useStableCallback((id: string) =>
    noteOutcome(id, { key: 'trimReplaced', tone: 'warn' }),
  )
  const reportTrashKept = useStableCallback((kept: KeptFile[], line: string): void => {
    for (const file of kept) {
      const row = tracksRef.current.find((t) => t.id === file.id)
      if (row) updateTrack(file.id, { outcomes: withStayed(row.outcomes, file) })
    }
    reportActivity({
      kind: 'batch',
      labelKey: 'outcomes.trashKeptListed.what',
      status: 'warn',
      leftOut: kept.map((file) => ({
        label: file.name,
        detail: outcomeWhy(stayedNote(file), tr),
        status: 'warn',
      })),
    })
    if (line) sayResult(line, 'warn')
  })
  const sayUnexpected = useStableCallback((error: unknown): void => {
    const said = error instanceof Error ? error.message : String(error)
    lineStore.fail({
      key: `unexpected:${said}`,
      text: { key: 'errors.unexpected' },
      detail: cleanIpcError(said),
      testid: 'app-error',
    })
  })
  const reportTrashFailure = useStableCallback(
    (path: string, name: string, missing?: boolean): void =>
      lineStore.fail({
        key: `trash:${path}`,
        text: { key: 'errors.trash', values: { name } },
        detail: path,
        ...(missing && { why: { key: 'queueNotice.why.fileGone' } }),
        testid: 'app-error',
      }),
  )
  const onFileGone = useStableCallback((path: string) => lineStore.settle(`trash:${path}`))
  const raiseUndo = useCallback(
    (
      text: string,
      onUndo: () => void,
      { testid = 'app-notice', ...over }: Partial<LineMessage> = {},
    ): (() => void) =>
      lineStore.say({
        text,
        tone: 'done',
        ...over,
        testid,
        action: { label: UNDO_LABEL, icon: 'undo', run: onUndo },
      }),
    [lineStore],
  )
  // What came back may be far from where the DJ is looking. Something done meanwhile keeps its
  // Undo in the line, and a warning stays until it is closed, so this is only read aloud.
  const sayBack = useCallback(
    (text: string, testid?: string) => {
      const { message } = lineStore.getState()
      if (message?.action?.label === UNDO_LABEL || message?.tone === 'warn')
        lineStore.announce(text)
      else sayResult(text, 'plain', testid)
    },
    [lineStore, sayResult],
  )
  const sayUndone = useCallback(
    (what: string) => sayBack(tr('notices.undone', { what }), 'undone-notice'),
    [sayBack, tr],
  )
  const offerStep = useCallback(
    (
      message: string,
      step: ActionStep,
      { undone = message, ...over }: Partial<LineMessage> & { undone?: string } = {},
    ): OfferedUndo => {
      let joined = false
      let used = false
      let standing = true
      const pushed = pushActionUndo({
        ...step,
        undo: () => {
          takeBack()
          const back = step.undo()
          if (!(back instanceof Promise)) {
            sayUndone(undone)
            return
          }
          return back.then((went) => {
            if (went !== false) sayUndone(undone)
          })
        },
        onSettle: () => {
          if (joined) return
          takeBack()
          step.onSettle?.()
        },
      })
      const takeBack = raiseUndo(
        message,
        () => {
          used = true
          pushed.run()
        },
        {
          ...over,
          onlyWayBack: step.shortcut === false,
          onGone: () => {
            standing = false
            // The line is the only way to a step ⌘Z skips: without it the step would hold its
            // rows and covers for nothing.
            if (step.shortcut === false && !used) pushed.drop()
          },
        },
      )
      return {
        until: Date.now() + RUN_GATHERS_MS,
        standing: () => standing,
        at: step.shortcut === false ? undefined : topActionAt(),
        join: () => {
          joined = true
          pushed.drop()
        },
        drop: pushed.drop,
      }
    },
    [raiseUndo, sayUndone],
  )
  useEffect(() => clearActionUndo, [])
  useRefusals(lineStore)
  // Memoized: an unstable value here would draw every consumer again.
  const toastReporter = useMemo<ToastReporter>(
    () => ({
      reportNotice: (message, tone) => sayResult(message, tone, 'rekordbox-edit-notice'),
      reportUndo: (message, undo, { testid, ...opts } = {}) =>
        offerStep(message, { ...opts, undo }, { testid }).drop,
    }),
    [offerStep, sayResult],
  )
  const [activityOpen, setActivityOpen] = useState(false)
  const [visitedActivity, setVisitedActivity] = useState<{ id: string; count: number } | null>(null)
  const closeActivity = useCallback(() => {
    setActivityOpen(false)
    setVisitedActivity(null)
  }, [])
  const [activityAnchor, setActivityAnchor] = useState<PanelAnchor | undefined>()
  // Surco's own trash (main/surcoTrash.ts): the list is read when Copias opens and
  // after every run that could have added to it.
  const [sidebarPeek, setSidebarPeek] = useState(false)
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [copiesOpen, setCopiesOpen] = useState<CopiesOpening | null>(null)
  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([])
  const libraryCopies = useCopies()
  // The old songs of the cuts that can still be undone. Put back one by one, they would sit under
  // the new ones, and that undo would miss them. Taken into account when the list is read.
  const recutBackups = useRef(new Set<string>())
  const backupAtByPath = useMemo(
    () => latestBackupByPath(trashEntries.filter(({ id }) => !recutBackups.current.has(id))),
    [trashEntries],
  )
  const refreshTrash = useStableCallback(async (): Promise<TrashEntry[] | null> => {
    try {
      const entries = await window.api.trashList()
      setTrashEntries(entries)
      dealtWithBackups(new Set(entries.map(({ id }) => id)))
      return entries
    } catch {
      // A missing preload method (an older main during an update) leaves the badge at
      // zero rather than failing the render.
      return null
    }
  })
  useEffect(() => {
    void refreshTrash()
  }, [refreshTrash])
  // Persisted settings (initial load, modal-open refresh, theme application,
  // optimistic save) live in the hook; App only decides the launch modal.
  const settingsOpen = activeModal?.type === 'settings'
  const [review, setReview] = useState<ReviewOpening | null>(null)
  const reviewApplying = useRef(false)
  // Picking a playlist or a tab is asking for its tracks, so the review over the list gives
  // way, as Copias does. Not while it writes: closing then would hide the result.
  const closeReviewForPick = useStableCallback(() => {
    if (!reviewApplying.current) setReview(null)
  })
  const openListReview = useStableCallback(() => setReview({ source: 'list', filter: 'all' }))
  const listReviewIgnored = useStableCallback(() => settingsRef.current?.listReviewIgnored ?? [])
  const reviewGenreSeparator = useStableCallback(() => settingsRef.current?.genreSeparator)
  const { settings, setSettings, saveSettings, setThemePreview } = useSettings({
    settingsOpen,
    // Fired async after the first read lands, so closing over the hook defined right
    // below is safe — the launch decision itself lives in useLaunchModals.
    onFirstLoad: (s) => decideOnLoad(s),
    onLoadError: (error) =>
      lineStore.fail({
        key: 'settings-load',
        text: { key: 'errors.settingsLoad' },
        why: { key: 'errors.settingsLoadWhy' },
        detail: reasonOf(error, tr).detail,
        testid: 'app-error',
      }),
    onSaveError: (error) =>
      lineStore.fail({
        key: 'settings-save',
        text: { key: 'errors.settingsSave' },
        why: { key: 'errors.settingsSaveWhy' },
        ...reasonOf(error, tr),
        testid: 'app-error',
      }),
    onSaved: () => lineStore.settle('settings-save'),
  })
  useEffect(() => setAudioOutput(settings?.audioOutput?.id ?? ''), [settings?.audioOutput?.id])
  useEffect(() => setHeadphones(settings?.headphones ?? null), [settings?.headphones])
  const playerColumns = usePlayerColumns(
    settings?.playerColumns,
    settings?.playerColumnWidths,
    settings?.showListWaves ?? true,
  )
  const programsAvailable = useProgramsAvailable()
  const playlistLibrariesFound = Object.fromEntries(
    LIBRARY_PROGRAMS.map((l) => [l, (programsAvailable[l] ?? false) && PROGRAM_CAN[l].reach]),
  ) as Record<LibraryProgram, boolean>
  const playlistLibraries = LIBRARY_PROGRAMS.filter((l) => playlistLibrariesFound[l])
  const saveSettingsStable = useStableCallback(saveSettings)
  useOfferPlaylistFields(
    settings?.hasSeenOnboarding && !settingsOpen ? settings : null,
    playlistLibrariesFound,
    saveSettingsStable,
  )
  const { decideOnLoad, maybeShowDonateNudge, finishOnboarding } = useLaunchModals({
    overlays,
    saveSettings,
    setSettings,
  })
  // Quality triage filter, free-text search and display order — read from the store with a
  // stable setter each (field comments live in appStore).
  const {
    filterSelection,
    formatFilter,
    setFilterSelection: storeFilterSelection,
    setFormatFilter,
  } = useTriageFilters(store)
  const [autoMarkBatch, setAutoMarkBatch] = useState<{ list: string; ids: Set<string> } | null>(
    null,
  )
  const setFilterSelection = useCallback(
    (next: FilterSelection): void => {
      flushPendingEdits()
      storeFilterSelection(next)
      if (!Object.values(AUTO_MARK_FILTERS).some((a) => a === next.attention))
        setAutoMarkBatch(null)
    },
    [storeFilterSelection],
  )
  const search = useAppStore(store, (s) => s.search)
  const playedPaths = useAppStore(store, (s) => s.playedPaths)
  const markListened = useStableCallback((path: string) => {
    const played = store.getState().playedPaths
    if (!played.has(path)) store.setState({ playedPaths: new Set(played).add(path) })
  })
  // A search the DJ empties was there to find a row, and the row picked in it now sits
  // somewhere in the full list: it is scrolled to once the list is drawn without the search.
  // Any other change of the search before that (typing again, a tab switch, an add) gives it
  // up, so it never moves the list later, under other work.
  const revealOnSearchEmptied = useRef(false)
  const setSearch = useCallback(
    (v: string) => {
      revealOnSearchEmptied.current = false
      flushPendingEdits()
      if (focusSeedId.current && pendingRestoredReveal.current === focusSeedId.current)
        pendingRestoredReveal.current = null
      focusSeedId.current = null
      store.setState({ search: v })
    },
    [store],
  )
  const setSearchFromField = useStableCallback((v: string) => {
    const emptied = v === '' && store.getState().search !== ''
    setSearch(v)
    revealOnSearchEmptied.current = emptied
  })
  // The text box stays driven by `search` (instant keystrokes); the expensive filter/sort
  // pass below keys off the deferred value so typing in a large crate never blocks paint.
  const deferredSearch = useDeferredValue(search)
  const pickedSort = useAppStore(store, (s) => s.sortBy)
  const pickedPlaysYears = useAppStore(store, (s) => s.playsYears)
  // Picking a sort key resets the direction to that field's natural one, so a freshly-chosen
  // column shows what you look for first rather than inheriting the previous column's.
  const setSortBy = useCallback(
    (v: TrackSort) => {
      sortSetByDecks.current = ''
      // An order picked by hand ends the wait for the switch's first scores, or a later first
      // scoring would be let through under the pointer.
      awaitingFitScores.current = false
      store.setState({
        sortBy: v,
        sortDir: initialSortDir(v),
        sortPicks: store.getState().sortPicks + 1,
      })
    },
    [store],
  )
  const setPlaysYears = useCallback(
    (playsYears: readonly number[]) => {
      sortSetByDecks.current = ''
      awaitingFitScores.current = false
      store.setState({ playsYears, sortPicks: store.getState().sortPicks + 1 })
    },
    [store],
  )
  const sortDir = useAppStore(store, (s) => s.sortDir)
  const sortPicks = useAppStore(store, (s) => s.sortPicks)
  const toggleSortDir = useCallback(() => {
    sortSetByDecks.current = ''
    awaitingFitScores.current = false
    store.setState({ sortDir: store.getState().sortDir === 'asc' ? 'desc' : 'asc' })
  }, [store])
  const [similarTo, setSimilarTo] = useState<{
    seedId: string
    seedPath: string
    title: string
    key?: string
  } | null>(null)
  // The view lists by ranking, which is its own order; the sort the DJ had picked for the
  // playlist comes back with the playlist.
  const sortBeforeSimilar = useRef<{ sortBy: TrackSort; sortDir: 'asc' | 'desc' } | null>(null)
  // The seed whose row takes the focus as the view opens, and only then: cleared by anything
  // else that reveals a row, by closing the view, and by a search change, so a seed the search
  // hid never pulls the focus or the scroll when the search is cleared later.
  const focusSeedId = useRef<string | null>(null)
  const stopWatchingSeedFocus = useRef<(() => void) | null>(null)
  // A seed that shows late would pull the focus out from under a DJ already working elsewhere,
  // and scroll the list under them: their first press of a key or the pointer gives up both.
  // Capture listeners, added during the press that opened the view, never see that one.
  const armSeedFocus = useCallback((id: string) => {
    stopWatchingSeedFocus.current?.()
    focusSeedId.current = id
    const disarm = () => {
      if (focusSeedId.current === id) focusSeedId.current = null
      if (pendingRestoredReveal.current === id) pendingRestoredReveal.current = null
      stopWatching()
    }
    const stopWatching = () => {
      window.removeEventListener('pointerdown', disarm, true)
      window.removeEventListener('keydown', disarm, true)
      if (stopWatchingSeedFocus.current === stopWatching) stopWatchingSeedFocus.current = null
    }
    window.addEventListener('pointerdown', disarm, true)
    window.addEventListener('keydown', disarm, true)
    stopWatchingSeedFocus.current = stopWatching
  }, [])
  useEffect(() => () => stopWatchingSeedFocus.current?.(), [])
  const closeSimilar = useCallback(() => {
    focusSeedId.current = null
    stopWatchingSeedFocus.current?.()
    setSimilarTo(null)
    const before = sortBeforeSimilar.current
    sortBeforeSimilar.current = null
    if (before) store.setState(before)
  }, [store])
  const dragging = useAppStore(store, (s) => s.dragging)
  const setDragging = useCallback((d: boolean) => store.setState({ dragging: d }), [store])
  // Counts drag enters so crossing onto a child doesn't read as leaving the window. In a
  // ref, not state: the depth changes on every element boundary the pointer crosses, and
  // only its inside/outside answer is worth a render.
  const dragDepth = useRef(createDragDepth())
  const copiedMeta = useAppStore(store, (s) => s.copiedMeta)
  const setCopiedMeta = useCallback(
    (m: CopiedTags | null) => store.setState({ copiedMeta: m }),
    [store],
  )
  const searchInputRef = useRef<HTMLInputElement>(null)
  // The sidebar's track-filter field, focused by the `/` shortcut. Separate from
  // searchInputRef (the editor's Discogs box) so `/` filters the list rather than
  // jumping focus into the editor.
  const trackSearchRef = useRef<HTMLInputElement>(null)
  const cueActionsRef = useRef<CueActions | null>(null)
  const newPlaylistRef = useRef<NewPlaylist | null>(null)
  // The scrolling track-list pane, handed to the rows as their IntersectionObserver root so
  // "on screen" means within this pane, not the whole window.
  const listScrollRef = useRef<HTMLDivElement>(null)
  // Row buttons by track id, registered by the list. Keyboard navigation and the
  // sidebar auto-fit look rows up here instead of querying test ids out of the DOM —
  // a runtime dependency on DOM order that would break silently under virtualization.
  const rowEls = useRef(new Map<string, HTMLButtonElement>())
  const revealRowRef = useRef<((id: string) => void) | null>(null)
  // The list's sticky filter header, measured when paging the scroll position.
  const qualityFilterRef = useRef<HTMLDivElement>(null)
  const {
    showSpectrum,
    showWaveform,
    hasToken,
    searchProviders,
    importFields,
    genrePresets,
    ignoredGenres,
    fullReleaseDate,
    replaceLowResCover,
    hiddenSources,
    showSidebar,
    showRailNames,
    showListPositions,
    continuousPlayback,
    filenameFormat,
    customFields,
    sessionsMade,
    matchingDismissed,
    suggestionsOpen,
    showListWaves,
    showStackedWaves,
    toReviewShown,
  } = viewPrefsOf(settings)
  // Hidden from the rail, Music still counts while conversions land in it.
  const musicInSetup = !!settings?.addToAppleMusic || !hiddenSources.includes('appleMusic')
  // Refs so the prefetch callback can stay stable (memoized rows depend on it)
  // while still reading the latest spectrum/token settings on each hover.
  const showSpectrumRef = useRef(true)
  showSpectrumRef.current = showSpectrum
  const showWaveformRef = useRef(true)
  showWaveformRef.current = showWaveform
  const hasTokenRef = useRef(false)
  hasTokenRef.current = hasToken
  // Live providers for the background sweep, read at probe time (Settings → Sources).
  const searchProvidersRef = useRef<SearchProviderId[]>(DEFAULT_SEARCH_PROVIDERS)
  searchProvidersRef.current = searchProviders
  // Which fields a release may fill (Settings → Sources). A ref for the same reason as the
  // providers above: the sweep applies matches in the background, so it must read the
  // current choice at apply time rather than one captured when the sweep started.
  const importFieldsRef = useRef<MetaTextKey[]>(importFields)
  importFieldsRef.current = importFields
  const genrePresetsRef = useRef<string[]>(genrePresets)
  genrePresetsRef.current = genrePresets
  const ignoredGenresRef = useRef<string[]>(ignoredGenres)
  ignoredGenresRef.current = ignoredGenres
  const fullReleaseDateRef = useRef(fullReleaseDate)
  fullReleaseDateRef.current = fullReleaseDate
  const replaceLowResCoverRef = useRef(replaceLowResCover)
  replaceLowResCoverRef.current = replaceLowResCover
  // Live title-cleanup settings for the sweep's scorer (the Naming pattern and the
  // user's junk phrases), read at probe time like the providers above.
  const matchCleanupRef = useRef<MatchCleanup>({})
  matchCleanupRef.current = {
    titleFormat: settings?.titleFormat,
    ignoreWords: settings?.searchIgnoreWords,
  }
  // Live view of the Apple Music library snapshot for the sweep, kept current below once
  // useTracksView has computed it (the sweep reads it at apply time, not at render).
  const libraryIndexRef = useRef<AppleMusicIndex | null>(null)
  // The tracks whose editor field currently holds focus, set by the Editor on focus/blur.
  // The sweep reads it so a match can't overwrite a row while the user is typing into it —
  // the field's buffered edit isn't in the live meta yet, so the meta guard alone can't
  // see it (see useAutoMatch's editingRef).
  const editingRef = useRef<readonly string[]>([])
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const prefetchedPath = useRef<string | null>(null)
  const queryClient = useQueryClient()
  // The latest spectrum-merged view of the tracks, so the hover-prefetch and analyze
  // callbacks (which read refs to stay stable) can see each track's cached spectrum
  // without re-subscribing.
  const tracksViewRef = useRef<TrackItem[]>([])
  const settingsRef = useRef<Settings | null>(null)
  // The tracks on screen (filtered/sorted/searched), each once, for the stable callbacks
  // that act on what is shown.
  const visibleTracksRef = useRef<TrackItem[]>([])
  // The current visible order by row key, so the stable select callback resolves a Shift
  // range over what's on screen rather than the full import order.
  const visibleKeysRef = useRef<string[]>([])
  // Ref twin of the bulk-action scope (declared early: the analysis sweep reads it
  // before the memo below exists); assigned right after bulkTracks is computed.
  const bulkTracksRef = useRef<TrackItem[]>([])
  const convertTracksRef = useRef<TrackItem[]>([])
  // The player's file release, reached through a ref because usePlayer is declared
  // below the conversion hook that has to call it — a conversion rewriting the file
  // the player streams must drop that handle first (see usePlayer's releaseFile).
  const releaseFileRef = useRef<(path: string) => Promise<void>>(async () => {})
  const reclaimFileRef = useRef<(path: string) => void>(() => {})
  // The mix decks, declared below the player that has to stop them when it starts.
  const stopDecksRef = useRef<() => void>(() => {})
  // In the player picking a row is choosing the next B, so the small player does not follow it
  // and stop the decks.
  const inPlayerRef = useRef(false)
  // inPlayerRef is set in the render body, so the follow for the pick Editar makes already reads
  // false: that pick is the DJ stepping out of the player to the editor, not asking to hear it.
  const leavingPick = useRef(false)
  // The same for the session, declared above the player: it saves where the playing track
  // is and hands a reopened spot back.
  const playbackPositionRef = useRef<() => { path: string; time: number } | null>(() => null)
  const resumeAtRef = useRef<(path: string, time: number) => void>(() => {})
  // The rows pinned into the current filter view, so a verdict that flips while the user
  // works the list (an accepted suggestion, a finished analysis, a background auto-match)
  // can't drop a row out from under them (see filterWithSticky). Tied to the filter it was built for: switching filter (or
  // re-clicking the same chip) resets it, which is the deliberate "refresh" that
  // recomputes membership from the live verdicts.
  const stickyFilter = useRef<string>('')
  const stickyIds = useRef<Set<string>>(new Set())
  // Merging a cached spectrum onto a track mints a new object; caching it by id keeps
  // the reference stable across renders so memoized rows only re-render when their own
  // spectrum lands. Owned here (not in useTracksView) so the track-removal callbacks
  // below can evict an entry as its row leaves.
  const viewCache = useRef(new Map<string, ViewCacheEntry>())
  // Marks tracks whose Discogs caches are warmed (or warming) so a second hover
  // never re-runs the search; cleared on failure so a transient error can retry.
  const discogsPrefetched = useRef<Set<string>>(new Set())
  const autoAnalyzeHeld = useRef<TrackItem[]>([])
  // The tracks Analyze was pressed on this session: their grids and their copies in the library
  // are measured along with the quality, and nobody else's.
  const [analyzeAsked, setAnalyzeAsked] = useState<ReadonlySet<string>>(() => new Set())
  const [autoAnalyzeHeldCount, setAutoAnalyzeHeldCount] = useState(0)
  // The format picked in the editor's split-button menu, so the keyboard convert
  // shortcuts export in it too. The editor reports every pick and resets it to null on
  // mount (it remounts per track), so null means nothing picked by hand: each track then
  // resolves the Settings default on its own.
  const {
    formatRef: editorFormatRef,
    destinationRef: editorDestinationRef,
    destinationPickRef: editorDestinationPickRef,
    normalizeRef: editorNormalizeRef,
    declickRef: editorDeclickRef,
    convertLabelRef: editorConvertLabelRef,
    batchUpdatesRef: editorBatchUpdatesRef,
    onFormatChange,
    onDestinationChange,
    onNormalizeChange,
    onDeclickChange,
    onConvertLabelChange,
    onBatchUpdatesChange,
    subscribeConvertLabel,
    rememberedPick,
    reset: resetEditorPicks,
  } = useEditorPicks(settings, saveSettings, selectedIds.length === 1 ? selectedId : null)

  // Prewarms the editor chunk right after first paint, so the first real selection
  // doesn't pay its network/parse cost — most sessions select a track within seconds.
  // Best-effort: a chunk-load failure here must not surface the global error toast —
  // the real selection's own lazy load will retry and surface any genuine problem.
  useEffect(() => {
    void import('./components/Editor').catch(() => {})
    preloadChunkWhenIdle(SideEditor)
  }, [])
  // The player can open before Files has a row, when the full preload has not run yet: its
  // decks' chunk comes in alone at the first idle moment so they are there on the first open.
  useEffect(() => {
    preloadChunkWhenIdle(PlayerDecks)
  }, [])

  // IPC promises rejected outside any catch (shell calls, fire-and-forget writes)
  // would otherwise vanish into the devtools console — a failure indistinguishable
  // from success. Surface them.
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent): void => sayUnexpected(e.reason)
    window.addEventListener('unhandledrejection', onRejection)
    return () => window.removeEventListener('unhandledrejection', onRejection)
  }, [sayUnexpected])

  // The native menu triggers actions by command id, the same registry the
  // palette and keyboard shortcuts use, so the three surfaces never drift apart.
  // Opening the palette is the one exception: it's a UI affordance, not a track
  // command, so it never lists itself.
  // With a panel or review open the menu waits for it like the keyboard does: Convert all
  // from the menu bar used to run a batch under a review that was writing the same files.
  // Opening a review still switches the one on screen, and the language still toggles.
  const overlayOpenRef = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribe-once listener; getCommands and overlays.openPalette have stable identities (getCommands is declared below, so it can't go in the deps), and getCommands is called at fire time for the current registry.
  useEffect(
    () =>
      window.api.onMenuCommand((id) => {
        if ((overlayOpenRef.current || modalOpen()) && !MENU_OVER_PANELS.has(id)) return
        if (id === 'palette') overlays.openPalette()
        else runCommand(getCommands(), id)
      }),
    [],
  )

  // Which DJ library and playlist the list is narrowed to. The playlist's files join the
  // collection as they arrive, outside Files, so its rows exist to be shown; a refocus
  // re-read lands here again and only loads what is new. Stable so that re-read, not every
  // render, runs it.
  const matchingPathPairs = useMatchingPathPairs()
  const matchingPathPairsRead = useMatchingPathPairsRead()
  const listUndoCovers = useRef<(string | undefined)[][]>([])
  // Every removal that can still be undone, and the one of the DJ's that the next goes on.
  const removals = useRef<ListRemoval[]>([])
  const listRemoval = useRef<ListRemoval | null>(null)
  // The clear after a batch keeps its own removal: the DJ did not make it, so neither their ⌘Z
  // nor their notice takes it in, and its own notice keeps an Undo that works.
  const listCleared = useRef<ListRemoval | null>(null)
  const removalSeq = useRef(0)
  // The songs new cuts took out of the list, while the cuts can be undone.
  const recutTaken = useRef<TakenRows[]>([])
  const closePlacesLeft = useRef((_left: LeftRow[]): void => {})
  const heldCovers = () => [...metaUndo.heldCovers(), ...listUndoCovers.current.flat()]
  const replacedEntries = useReplacedTracks()
  const preparedLists = usePreparedLists()
  const gridReviews = useGridReviews(settings ?? undefined)
  useRejudgedGridAsides(gridReviews, settings?.cueGridTolerance ?? DEFAULT_CUE_GRID_TOLERANCE)
  const [selectedPaths, setSelectedPaths] = useState<ReadonlySet<string>>(NO_SELECTED_PATHS)
  // Declared before the source browser, which leaves To review out of the player.
  const [playerMode, setPlayerMode] = useState(false)
  const decksShown = playerMode && review === null && !copiesOpen
  const browser = useSourceBrowser({
    matchingPathPairs,
    replacedEntries,
    preparedLists,
    gridReviews: gridReviews.entries,
    selectedPaths,
    hiddenSources,
    toReviewShown,
    player: decksShown,
    libraryFolders: settings && [
      settings.rekordboxDbPath,
      settings.engineLibraryDir,
      settings.virtualdjLibraryDir,
      settings.traktorNmlPath,
    ],
    onPlaylistGone: (name, source) => {
      if (goneUnderCount()) return
      lineStore.arrive({
        text: tr(`sources.gone.${source}`, { name }),
        tone: 'plain',
        testid: 'app-notice',
      })
    },
  })

  // With no tracks the DJ is looking at the screen that asks for them, so it is said there, until
  // the next try or until that screen goes.
  const [emptyFailure, setEmptyFailure] = useState<
    'notices.noAudioFound' | 'lastSession.missing' | null
  >(null)
  const emptyScreenRef = useRef<HTMLButtonElement | null>(null)
  const onEmptyScreen = useCallback((screen: HTMLButtonElement | null) => {
    emptyScreenRef.current = screen
    if (!screen) setEmptyFailure(null)
  }, [])
  const reportNothingLoaded = (why: NonNullable<typeof emptyFailure>): void => {
    const text = tr(why)
    if (emptyScreenRef.current) {
      setEmptyFailure(why)
      importLine.noAudio()
      lineStore.announce(text)
    } else importLine.noAudio(text)
  }
  // The track collection (import pipeline, write paths, removal) lives in the hook;
  // App supplies the per-track registry cleanup and the auto-match opt-in, which is
  // gated on a token and only fires once a file's own metadata is read so the search
  // has a query. Queued visible-only, so a big folder probes the rows in view as they
  // scroll past rather than firing every file at the rate limit.
  // The Music playlist read again after Music moved files it lacked: that read gives the count.
  const relocatingPlaylist = useRef<string | null>(null)
  // How many tracks of each opened playlist have no file on disk, keyed `source:id`. The tree
  // marks them beside the playlist's count: a floating notice covered the sidebar it named.
  const [missingFiles, setMissingFiles] = useState<Record<string, number>>({})
  // The search each track of a split side is waiting for its file to be read to take, by path.
  const splitSearches = useRef(new Map<string, { query: string; artist: string }>())
  // The songs whose files new cuts are writing or an undo is putting back, with their recording.
  const recutting = useRef<ReadonlySet<string>>(new Set())
  // The files in Music whose row left the list: an undo of the cuts that wrote one must not
  // delete it, and main does not ask Music.
  const leftInMusic = useRef(new Set<string>())
  // The finished files of rows that started over, which no longer say so: new cuts must not set
  // one aside.
  const finishedFiles = useRef(new Set<string>())
  // The new id of each row that started over, for an undo that knows the old one.
  const startedOver = useRef<[from: string, to: string][]>([])
  const {
    tracks,
    pendingNew,
    loadPending,
    dismissPending,
    importProgress,
    cancelImport,
    setTracks,
    tracksRef,
    addPaths,
    addQuietly,
    followFile,
    seedRestoredEdits,
    dropRestoredEdits,
    seedRestoredBaked,
    holdTracks,
    heldTrack,
    dropHeldTracks,
    restoreTracks,
    prioritizeReads,
    readNext,
    openSourcePlaylist,
    updateTrack,
    stageTrack,
    mapTracks,
    updateTracksMeta,
    patchTracks,
    clearExtrasTracks,
    deriveTracks,
    startOverTrack,
    rereadTrackMeta,
    refreshChangedTrack,
    completeTrackMeta,
    completeTracksMeta,
    readCoversOnScreen,
    readCoversInBackground,
    refreshTrackFromDisk,
    refreshLengthFromDisk,
    patchReviewedFields,
    removeTracks,
    clearTracks,
  } = useTrackLibrary({
    setSelection,
    onForget: (id, rebuiltAs) => {
      renameSideRow(id, rebuiltAs)
      if (sides.length > 0) {
        startedOver.current.push([id, rebuiltAs])
        const old = tracksRef.current.find((t) => t.id === id)
        if (old && isDelivery(old)) finishedFiles.current.add(old.inputPath)
      }
      discogsPrefetched.current.delete(id)
      viewCache.current.delete(id)
      forgetAutoMatch(id)
      // Deliberately NOT forgetAnalysisTracks here: forget means the row is being rebuilt
      // in place (start over), so the track is still in the list and must stay analyzable.
      // Free the rebuilt row's old blob only if no other track still shows it.
      revokeCoverUrlIfUnused(tracksRef.current.find((t) => t.id === id)?.coverUrl, [
        ...tracksRef.current.filter((t) => t.id !== id).map((t) => t.coverUrl),
        ...heldCovers(),
      ])
    },
    onLeave: (left) => closePlacesLeft.current(left),
    // A row leaving the list also evicts its probe results from the session-long
    // query cache, where the spectrogram image would otherwise be retained until quit.
    onRemove: (removed) => {
      const gone = new Set(removed.map((t) => t.id))
      for (const track of removed) {
        discogsPrefetched.current.delete(track.id)
        viewCache.current.delete(track.id)
        forgetAutoMatch(track.id)
        splitSearches.current.delete(track.inputPath)
        if (track.musicPersistentId) leftInMusic.current.add(track.inputPath)
      }
      // Added again, they are files like any other.
      releaseAutoMatchPaths(removed.map((t) => t.inputPath))
      forgetProcessedTracks(removed.map((t) => t.id))
      removeAnalysisQueries(
        queryClient,
        removed.map((t) => t.inputPath),
      )
      forgetRowWaves(removed.map((t) => t.inputPath))
      // Also take them out of the quality sweep's queue: nothing else retires a queued
      // track short of measuring it, so without this the sweep keeps counting (and
      // decoding) rows that are no longer in the list.
      forgetAnalysisTracks(removed.map((t) => t.id))
      // A picked cover's blob URL would otherwise pin the image file until quit — but a
      // cover applied across a selection is shared, so keep it while another row uses it.
      // Weighed against the survivors of the whole batch: judging each row against a list
      // that still holds its doomed siblings would keep a selection-wide cover alive after
      // the entire selection is gone.
      revokeDisplacedCovers(
        removed.map((t) => t.coverUrl),
        [
          ...tracksRef.current.filter((t) => !gone.has(t.id)).map((t) => t.coverUrl),
          ...heldCovers(),
        ],
      )
    },
    onClear: (cleared) => {
      for (const t of cleared) if (t.musicPersistentId) leftInMusic.current.add(t.inputPath)
      discogsPrefetched.current.clear()
      viewCache.current.clear()
      resetAutoMatch()
      forgetAnalysisTracks(cleared.map((t) => t.id))
      forgetProcessedTracks(cleared.map((t) => t.id))
      removeAnalysisQueries(
        queryClient,
        cleared.map((t) => t.inputPath),
      )
      forgetRowWaves(cleared.map((t) => t.inputPath))
      revokeDisplacedCovers(
        cleared.map((t) => t.coverUrl),
        listUndoCovers.current.flat(),
      )
    },
    onMetaLoaded: (t) => {
      // A row already on screen when its light read lands never comes into view again.
      if (t.metaPartial && rowsOnScreen.current.has(t.id)) readCoversOnScreen([t.id], lookedAt())
      // With auto-match on, every imported track is probed whether or not its row is on
      // screen; already-matched ones are never re-probed.
      if (browser.source === null && settings?.autoMatch && autoMatchAvailable(settings))
        enqueueAutoMatch([t], true)
      // Auto-analyze runs the full background sweep so a reopened crate has every heavy
      // analysis already on disk — the sweep reads bulkTracksRef (the visible rows) and
      // skips any already measured, so this stays a cheap re-trigger per import. Passing t
      // explicitly covers the track this call is for even before bulkTracksRef's render has
      // caught up with it (see analyzeAllQuality). Ignores the quality-section fold: this is
      // an explicit "always analyze my imports" setting.
      if (!settings?.autoAnalyze) return
      autoAnalyzeHeld.current.push(t)
      setAutoAnalyzeHeldCount(autoAnalyzeHeld.current.length)
    },
    onDuplicatesSkipped: (count) =>
      importLine.say('duplicates-skipped', tr('notices.duplicatesSkipped', { count })),
    onNoAudioFound: () => reportNothingLoaded('notices.noAudioFound'),
    // Each row carries its own mark, so the line stays free and only a screen reader is told.
    onMetaReadFailed: (rows) => {
      const tell = (names: string[], replaces?: string): string => {
        lineStore.announce(tr('notices.metaReadFailed', { count: names.length }))
        return reportActivity({
          kind: 'batch',
          labelKey: 'notices.metaReadFailed',
          labelParams: { count: names.length },
          status: 'warn',
          leftOut: names.map((label) => ({ label, status: 'warn' })),
          replaces,
        })
      }
      const namesOf = (some: TrackItem[]): string[] => some.map((t) => t.fileName)
      const imported = rows.filter(inFiles)
      const ofPlaylist = rows.filter((t) => !inFiles(t))
      if (imported.length > 0) importLine.unread(namesOf(imported), tell)
      if (ofPlaylist.length > 0) tell(namesOf(ofPlaylist))
    },
    // Music may have moved them, in a folder a read took as unmoved from one file: the open
    // playlist is then read again at their new files, and that read says what is still missing.
    // The snapshot painted while Music is read is left alone, so Music is not asked twice.
    onMusicFilesGone: async (tracks) => {
      const id = browser.playlist?.id
      if (!id || browser.entriesFetching) return []
      const relocated = await window.api.relocateAppleMusicTracks(tracks)
      if (relocated.length > 0) {
        relocatingPlaylist.current = `appleMusic:${id}`
        void queryClient.invalidateQueries({
          queryKey: ['source-playlist', 'appleMusic', id],
          exact: true,
        })
      }
      return relocated
    },
    // Added to the files missing when the playlist opened: the background check found these
    // gone later, since the files Surco knows are taken as there at the opening.
    onTrimReplaced: reportTrimReplaced,
    onSourceFilesGone: (count) => {
      const key =
        browser.source && browser.playlist ? `${browser.source}:${browser.playlist.id}` : null
      if (!key) return
      setMissingFiles((m) => ({ ...m, [key]: (m[key] ?? 0) + count }))
    },
    // One disk-cache round trip for the whole freshly-dropped batch, so the list's quality
    // dot and clipping flag can appear before any per-track probe runs. Fire-and-forget:
    // a hydration failure just leaves the normal lazy probes to fill the verdicts in, same
    // as a cold cache.
    onPathsAdded: (paths) => {
      void seedCachedAnalyses(queryClient, paths)
      noticeOnPathsAdded(paths)
    },
    filesOpen: browser.source === null,
    replaceLowResCover,
  })
  const quitTrackOf = useStableCallback((path: string) => {
    const track = tracksRef.current.find((t) => t.inputPath === path)
    return track && rowDisplay(track)
  })
  useWindowSnapshot(() => ({
    listTracks: tracksRef.current.length,
    source: browser.source,
    sourceTracks: browser.source === null ? null : (browser.entries?.length ?? null),
  }))
  const libraryHasRows = tracks.length > 0
  useEffect(() => {
    if (libraryHasRows) preloadLazyWhenIdle()
  }, [libraryHasRows])
  // Whether a library uses each loose row's file, so the row wears the library button.
  // Music is asked under the word the next job carries: the picked destination, or Settings.
  const { reask: reaskLibraryHolds } = useLibraryHeld({
    tracks,
    askMusic:
      looseFacets(editorDestinationPickRef.current ?? undefined)?.addToAppleMusic ??
      !!settings?.addToAppleMusic,
    first: tracks.find((t) => t.id === selectedId)?.inputPath,
    onHolds: (holds) => {
      if (
        !tracksRef.current.some((t) => holds.has(t.inputPath) && holds.get(t.inputPath) !== t.held)
      )
        return
      mapTracks((t) => {
        const held = holds.get(t.inputPath)
        return held === undefined || held === t.held ? t : { ...t, held }
      })
    },
  })
  // The rows read before the full release date setting changed follow it (followReleaseDate).
  const settingsLoaded = !!settings
  const appliedReleaseDate = useRef<boolean | null>(null)
  useEffect(() => {
    if (!settingsLoaded) return
    const was = appliedReleaseDate.current
    appliedReleaseDate.current = fullReleaseDate
    if (was !== null && was !== fullReleaseDate)
      setTracks((prev) => followReleaseDate(prev, fullReleaseDate))
  }, [settingsLoaded, fullReleaseDate, setTracks])
  useEffect(
    () =>
      window.api.onNotAudioSkipped((count) =>
        importLine.say('not-audio-skipped', tr('notices.notAudioSkipped', { count })),
      ),
    [importLine, tr],
  )

  const [revealing, setRevealing] = useState<CueSpot | null>(null)
  // What the last edit of a playlist did, to take it off the line when a copy put back undoes it.
  const takeEditBack = useRef<(() => void) | undefined>(undefined)
  const notifyEdit = useCallback(
    (text: string, tone: EditTone) => {
      takeEditBack.current = lineStore.say({ text, tone, testid: 'rekordbox-edit-notice' })
    },
    [lineStore],
  )
  const queueLine = useMemo((): QueueLine => {
    const told =
      (tell: QueueLine['say']): QueueLine['say'] =>
      (message) => {
        const back = tell(message)
        takeEditBack.current = back
        return back
      }
    return {
      say: told(lineStore.say),
      arrive: told(lineStore.arrive),
      announce: lineStore.announce,
      record: lineStore.record,
      getState: lineStore.getState,
    }
  }, [lineStore])
  const {
    sourceProgram,
    resultsTab,
    resultsFolded,
    sourceEdit,
    traktorNmlPath,
    checksTraktorCollection,
  } = openProgramOf({ browser, settings })
  const smartTree = useSmartTree(sourceProgram, settings)
  const datedPlays = sourceProgram === DATED_PLAYS_PROGRAM
  const playYears = usePlayYears(datedPlays)
  // The column's menu leaves auto-match on the list it had, frozen here the first time the
  // two part (see Settings.autoMatchProviders).
  const saveSearchProviders = useStableCallback((on: SearchProviderId[]): void =>
    saveSettings({
      searchProviders: on,
      ...(settings ? { autoMatchProviders: autoMatchProviders(settings) } : {}),
    }),
  )
  const saveDiscogsFormats = useStableCallback((formats: string[]): void =>
    saveSettings({ discogsFormats: formats }),
  )
  const foldResults = useStableCallback((folded: boolean): void =>
    saveSettings({ foldedResults: { ...settings?.foldedResults, [resultsTab]: folded } }),
  )
  const traktorCanSave =
    useQuery({
      queryKey: ['traktor-can-save', traktorNmlPath],
      queryFn: askTraktorCanSave,
      enabled: checksTraktorCollection,
    }).data === true
  const {
    editableSource,
    editProgram,
    usbAvailable,
    treeUsbProgram,
    runningNote,
    idJoin,
    fixedNode,
    canRename,
    canMoveNode,
    canSortNodes,
    noFolders,
    readsCollection,
  } = programEditsOf({
    sourceProgram,
    sourceEdit,
    traktorCanSave,
    browser,
    platform: window.api.platform,
  })
  const askToApplyEdit = useStableCallback(() => askToApply([editableSource ?? 'rekordbox']))
  const editRekordboxRaw = useRekordboxEdits(notifyEdit, editProgram)
  const editRekordboxAsking = useRekordboxEdits(notifyEdit, editProgram, askToApplyEdit)
  const dropDiscardedPlaylists = useStableCallback((paths: string[]) =>
    setTracks((prev) => discardPlaylistEdits(prev, paths)),
  )
  const dropWrittenPlaylists = useStableCallback((written: RekordboxQueueWritten[]) =>
    setTracks((prev) => clearWrittenPlaylists(prev, written)),
  )
  const restageUnfiled = useStableCallback((unfiled: RekordboxQueueUnfiled[]) =>
    setTracks((prev) => restagePlaylists(prev, unfiled)),
  )
  const noteSessionCreated = useStableCallback((created: QueuedCreate[]) =>
    sessionRun.noteCreated(created),
  )
  const rekordboxQueue = useRekordboxQueue(
    queueLine,
    dropDiscardedPlaylists,
    dropWrittenPlaylists,
    PROGRAM_QUEUES.rekordbox.source,
    noteSessionCreated,
    restageUnfiled,
  )
  const rekordboxFiled = rekordboxQueue.state.filed
  const filedActed = useRef(new Map<string, string>())
  // A filed pick is in the queue's replay, which the field reads through the membership. The
  // pick leaves the track only once that read is back, so the field never shows the track out
  // of the playlist in between.
  useEffect(() => {
    const { picks, acted } = filedPicks(tracksRef.current, rekordboxFiled ?? [], filedActed.current)
    filedActed.current = acted
    if (picks.size === 0) return
    void queryClient
      .invalidateQueries({ queryKey: [SOURCE_PROGRAMS.rekordbox.membershipKey] })
      .then(() => setTracks((prev) => handOverPicks(prev, picks)))
  }, [rekordboxFiled, queryClient, setTracks, tracksRef])
  const dropDiscardedEngine = useStableCallback((paths: string[]) =>
    setTracks((prev) => discardPlaylistEdits(prev, paths, 'engine')),
  )
  const dropWrittenEngine = useStableCallback((written: RekordboxQueueWritten[]) =>
    setTracks((prev) => clearWrittenPlaylists(prev, written, 'engine')),
  )
  const engineCueQueue = useRekordboxQueue(
    queueLine,
    dropDiscardedEngine,
    dropWrittenEngine,
    PROGRAM_QUEUES.engine.source,
    noteSessionCreated,
  )
  const dropDiscardedTraktor = useStableCallback((paths: string[]) =>
    setTracks((prev) => discardPlaylistEdits(prev, paths, 'traktor')),
  )
  const dropWrittenTraktor = useStableCallback((written: RekordboxQueueWritten[]) =>
    setTracks((prev) => clearWrittenPlaylists(prev, written, 'traktor')),
  )
  const traktorCueQueue = useRekordboxQueue(
    queueLine,
    dropDiscardedTraktor,
    dropWrittenTraktor,
    PROGRAM_QUEUES.traktor.source,
    noteSessionCreated,
  )
  const dropDiscardedSerato = useStableCallback((paths: string[]) =>
    setTracks((prev) => discardPlaylistEdits(prev, paths, 'serato')),
  )
  const dropWrittenSerato = useStableCallback((written: RekordboxQueueWritten[]) =>
    setTracks((prev) => clearWrittenPlaylists(prev, written, 'serato')),
  )
  const seratoCueQueue = useRekordboxQueue(
    queueLine,
    dropDiscardedSerato,
    dropWrittenSerato,
    PROGRAM_QUEUES.serato.source,
    noteSessionCreated,
  )
  const dropDiscardedVirtualdj = useStableCallback((paths: string[]) =>
    setTracks((prev) => discardPlaylistEdits(prev, paths, 'virtualdj')),
  )
  const dropWrittenVirtualdj = useStableCallback((written: RekordboxQueueWritten[]) =>
    setTracks((prev) => clearWrittenPlaylists(prev, written, 'virtualdj')),
  )
  const virtualdjCueQueue = useRekordboxQueue(
    queueLine,
    dropDiscardedVirtualdj,
    dropWrittenVirtualdj,
    PROGRAM_QUEUES.virtualdj.source,
    noteSessionCreated,
  )
  const held = useMemo(() => {
    return {
      rekordbox: holdOf(rekordboxQueue.state),
      engine: holdOf(engineCueQueue.state),
      traktor: holdOf(traktorCueQueue.state),
      serato: holdOf(seratoCueQueue.state),
      virtualdj: holdOf(virtualdjCueQueue.state),
    }
  }, [
    rekordboxQueue.state,
    engineCueQueue.state,
    traktorCueQueue.state,
    seratoCueQueue.state,
    virtualdjCueQueue.state,
  ])
  const seeSteps = useRecovery(lineStore, overlays.openRecovery, held)
  const maximizedBar = useMemo((): MaximizedBar => {
    const queues: Record<CueProgram, QueueHandle> = {
      rekordbox: rekordboxQueue,
      engine: engineCueQueue,
      traktor: traktorCueQueue,
      serato: seratoCueQueue,
      virtualdj: virtualdjCueQueue,
    }
    const queueOf = (program: CueProgram): ProgramQueue[] => {
      const queue = queues[program]
      const pill = PROGRAM_QUEUES[program]
      if (!pill) return []
      return [
        {
          testid: pill.testid,
          words: pill.source.words,
          state: queue.state,
          notices: queue.notices,
          onCloseNotice: queue.closeNotice,
          onGoToCue: (spot) => {
            focusCue(spot)
            setRevealing(spot)
          },
          busy: queue.busy,
          stillOpen: queue.stillOpen,
          stillWaits: queue.stillWaits,
          isOpen: queue.isOpen,
          onApplyNow: queue.applyNow,
          onCloseProgram: queue.closeProgram,
          onDiscard: () => void queue.discard(),
          onSteps: () => seeSteps(program),
        },
      ]
    }
    return {
      queuePill: (program, place) => (
        <QueuePill queues={(program ? [program] : QUEUE_PILL_ORDER).flatMap(queueOf)} {...place} />
      ),
    }
  }, [rekordboxQueue, engineCueQueue, traktorCueQueue, seratoCueQueue, virtualdjCueQueue, seeSteps])
  const queuePill = useMemo(() => maximizedBar.queuePill(), [maximizedBar])
  // Its state lives in usbExportStore, outside React; App reads only whether there is one, so a
  // byte tick never re-renders the app.
  useEffect(() => connectUsbExportFeed(), [])
  // Kept outside React like the USB export's, so En segundo plano can close the modal while
  // main goes on reporting.
  useEffect(() => connectTransferFeed(), [])
  const [transferModal, setTransferModal] = useState<TransferOpening | null>(null)
  const [splitSide, setSplitSide] = useState<SplitSideOpening | null>(null)
  const splitSideOpenings = useRef(0)
  const openSplitSide = (track: TrackItem | null, side?: Side): void => {
    if (track) setSplitSide({ track, side, key: ++splitSideOpenings.current })
  }
  const [usbModal, setUsbModal] = useState<UsbOpening | null>(null)
  // Also until the result of an export is seen, which goes with its stick.
  const usbTold = useUsbExportState((s) => s.phase !== 'idle')
  const { list: usbVolumes } = useUsbVolumes(
    usbAvailable || usbTold || (usbModal !== null && usbModal.source !== 'rekordbox'),
  )
  // The export it offers is for rekordbox, so without it there is nothing to offer.
  const { offers: usbOffers, dismiss: dismissUsbOffer } = useUsbOffers(
    usbAvailable ? usbVolumes : null,
    usbModal !== null && !usbTold,
  )
  const usbTargetRef = useRef<string | null>(null)
  useEjectedExport(usbVolumes, usbTargetRef, usbModal !== null)
  // Asked for a new export after one that ended unseen, it starts again at the chooser.
  const openUsbExport = useCallback(
    (preselect: string | null = null, source: UsbProgram = 'rekordbox') => {
      if (!isRunning(usbExportStore.getState()) && usbExportStore.getState().phase !== 'idle')
        usbExportStore.dispatch({ type: 'reset' })
      setUsbModal({ preselect, source })
    },
    [],
  )
  const closeUsbExport = useCallback(() => {
    setUsbModal(null)
    if (!isRunning(usbExportStore.getState())) usbExportStore.dispatch({ type: 'reset' })
  }, [])
  // The window of the export that runs or has just ended, with the program it came from.
  const usbSourceRef = useRef<UsbProgram>('rekordbox')
  const openUsbResult = useCallback(
    () => setUsbModal({ preselect: null, source: usbSourceRef.current }),
    [],
  )
  // Built only when what it is given changes, so the memoized toolbar it goes into is not
  // re-rendered by every App render.
  const usbPill = useMemo(
    () => (
      <UsbExportPill
        hidden={usbModal !== null}
        offers={usbOffers}
        onOpen={openUsbResult}
        onExport={openUsbExport}
        onDismissOffer={dismissUsbOffer}
      />
    ),
    [usbModal, usbOffers, openUsbExport, openUsbResult, dismissUsbOffer],
  )
  const recorderWindow = activeModal?.type === 'recorder' || activeModal?.type === 'vinylLabel'
  const recorderPill = useMemo(
    () => <RecorderPill hidden={recorderWindow} onOpen={overlays.openRecorder} />,
    [recorderWindow, overlays.openRecorder],
  )
  // The same query key the source browser uses for rekordbox's tree, so an open tree is
  // reused and a tree read here is there when the user opens rekordbox in the rail.
  const usbSource = usbModal?.source ?? 'rekordbox'
  const usbTree = useQuery({
    queryKey: ['source-tree', usbSource],
    queryFn: readTreeOf(usbSource),
    enabled: usbModal !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
  // The queue's pill shows it waiting. Whoever does not see the pill hears it.
  useEffect(
    () =>
      onAppliesLater((program) =>
        lineStore.announce({
          key: 'notices.appliesLater',
          values: { program: LIBRARY_NAME[program] },
        }),
      ),
    [lineStore],
  )
  // Each source is its own list with its own selection: the row picked in Tracks is not in
  // Music, and leaving it selected there kept its editor open beside a list without it.
  // What is kept was picked before leaving, so rows removed meanwhile are left out.
  const selectionBySource = useRef(new Map<PlaylistSource | null, Selection>())
  // The search too: one typed in rekordbox hid rows in Tracks that were never searched for.
  const searchBySource = useRef(new Map<PlaylistSource | null, string>())
  // Each drop into Tracks still to be judged: its files, the search and the filter (by its
  // key) it was made under, and when its wait for tags ends. A drop is judged on its own: one
  // judgment over every file kept the first drops of a stream out of sight, and put a search
  // typed after a drop on files the user had just chosen to hide.
  const [arrivals, setArrivals] = useState<
    readonly {
      ids: ReadonlySet<string>
      search: string | null
      filter: string | null
      at: number
    }[]
  >([])
  // The deadline the last wait woke at, which counts as reached: a timer can fire a
  // millisecond before the clock says it is due.
  const [arrivalsWoke, setArrivalsWoke] = useState(0)
  // The filter too: the dubious tracks filtered in rekordbox hid in Tracks the file dropped
  // afterwards. An Auto mark filter is not kept, its batch belongs to the list left.
  const filterBySource = useRef(new Map<PlaylistSource | null, FilterSelection>())
  // The source the list's search, filter and selection belong to right now. A ref and not
  // the browser's source, which a file walk that ends after a switch would read as it was
  // when the walk began.
  const viewOwner = useRef<PlaylistSource | null>(null)
  // Another playlist of the same source hides the rows of the one left, which stay in the
  // collection: a selection kept across the switch let the editor, the row menu (a
  // rekordbox write among its items) and the bulk actions act on rows no longer on screen.
  // It is set aside while the new rows load and comes back narrowed to them once they land.
  const heldSelection = useRef<Selection | null>(null)
  // Counts the playlists the user opens, so a tree edit that reopens the edited
  // playlist once its write lands can tell the user went elsewhere while it was written. The
  // open playlist alone cannot: the edit's own redraw of the tree already closes it.
  const playlistPicks = useRef(0)
  const [pendingPartner, setPendingPartner] = useState<MatchingPartner | null>(null)
  // Opening another playlist is going to see what it holds, so a search typed in the one
  // left goes too: kept, it made the new playlist look short or empty.
  const selectPlaylist = useStableCallback((node: SourceNode, folders: string[]) => {
    playlistPicks.current++
    closeSimilar()
    setPendingPartner(null)
    if (node.id !== browser.playlist?.id) {
      heldSelection.current ??= selection
      setSelection({ ids: [], anchor: null })
      setSearch('')
    }
    browser.selectPlaylist(node, folders)
  })
  const sessionProgram = editableSource
  const sessionRows = useSessionRows(sessionProgram ?? 'rekordbox')
  const sessionWriter = useSessionWrite(editRekordboxRaw, sessionProgram ?? 'rekordbox')
  const sessionRun = useSessionRun({
    rows: sessionRows,
    writer: sessionWriter,
    namesIn: (parentId) => childNames(browser.tree, parentId),
    nameFor: () => tr('sessions.playlistName', { date: sessionDateLabel(new Date()) }),
    openPlaylist: (node) => selectPlaylist(node, []),
    saveAnswers: (answers) => {
      if (settings) saveSettings({ sessionWizard: wizardSettingsFrom(answers) })
    },
    newSeed: () => Date.now() % 2_147_483_647,
    library: () => libraryRoles(browser.tree ?? []),
    made: () => new Set(settings?.sessionsMade ?? []),
    phases: () => libraryPhases(browser.tree ?? []),
    matching: async () => matchingPathPairs,
    noteMade: (playlistId) => {
      if (settings)
        saveSettings({ sessionsMade: withSessionMade(settings.sessionsMade, playlistId) })
    },
  })
  const editRekordboxAfterAsking = useStableCallback(
    async (edit: Parameters<typeof editRekordboxRaw>[0], name: string) => {
      const result = await editRekordboxRaw(edit, name)
      if (result.applied && 'playlistId' in edit) sessionRun.noteEdit(edit.playlistId)
      return result
    },
  )
  const editRekordbox = useStableCallback(
    async (...[edit, name, opts]: Parameters<typeof editRekordboxRaw>) => {
      const result = await editRekordboxAsking(edit, name, opts)
      if (result.applied && 'playlistId' in edit) sessionRun.noteEdit(edit.playlistId)
      return result
    },
  )
  const [sessionWizard, setSessionWizard] = useState<SessionWizardOpening | null>(null)
  const readLibraryRoles = useStableCallback(() => {
    const tree = browser.tree ?? []
    void sessionRows.load([
      ...new Set([...Object.keys(libraryRoles(tree)), ...Object.keys(libraryPhases(tree))]),
    ])
  })
  // Surco's own lists are in no program, so a session drawing on one would read it empty.
  const sessionTree = useMemo(
    () => browser.tree && withoutPlaylists(browser.tree, new Set([PREPARE_ID, TO_REVIEW_ID])),
    [browser.tree],
  )
  const openSessionAt = useStableCallback((parentId: string) => {
    sessionRows.reset()
    readLibraryRoles()
    setSessionWizard({ parentId, adjust: false })
  })
  const openSessionFromTrack = useStableCallback((track: TrackItem) => {
    const playlistId = browser.playlist?.id
    if (!playlistId) return
    sessionRows.reset()
    readLibraryRoles()
    const parentId = parentIdOf(browser.tree, playlistId) ?? 'root'
    setSessionWizard({ parentId, adjust: false, start: { path: track.inputPath, playlistId } })
  })
  const openSessionFill = useStableCallback((node: SourceNode) => {
    sessionRows.reset()
    readLibraryRoles()
    const parentId = parentIdOf(browser.tree, node.id) ?? 'root'
    setSessionWizard({ parentId, adjust: false, fill: { id: node.id, name: node.name, parentId } })
  })
  const sessionDestination = (
    wizard: { parentId: string; adjust: boolean; fill?: FillTarget },
    tree: SourceNode[],
  ): SessionDestination => {
    if (wizard.adjust && sessionRun.recent)
      return {
        kind: 'replace',
        name: nodeNameOf(tree, sessionRun.recent.playlistId) ?? sessionRun.recent.name,
        where: null,
      }
    if (wizard.fill) return { kind: 'fill', name: wizard.fill.name, where: null }
    return {
      kind: 'new',
      name: uniqueName(
        tr('sessions.playlistName', { date: sessionDateLabel(new Date()) }),
        childNames(tree, wizard.parentId),
      ),
      where: nodeNameOf(tree, wizard.parentId),
    }
  }
  const openSessionAdjust = useStableCallback(() => {
    sessionRows.reset()
    readLibraryRoles()
    setSessionWizard({ parentId: sessionRun.recent?.parentId ?? 'root', adjust: true })
  })
  const selectSource = useStableCallback((next: PlaylistSource | null): Selection => {
    setPendingPartner(null)
    const left = viewOwner.current
    if (next === left) return selection
    viewOwner.current = next
    closeSimilar()
    heldSelection.current = null
    selectionBySource.current.set(left, selection)
    searchBySource.current.set(left, store.getState().search)
    setSearch(searchBySource.current.get(next) ?? '')
    const kept = selectionBySource.current.get(next)
    const alive = new Set(tracks.filter((t) => next || t.inFiles).map((t) => t.id))
    const ids = kept?.ids.filter((id) => alive.has(trackIdOfKey(id))) ?? []
    const restored = {
      ids,
      anchor:
        kept?.anchor && alive.has(trackIdOfKey(kept.anchor))
          ? kept.anchor
          : (ids[ids.length - 1] ?? null),
    }
    pendingRestoredReveal.current = restored.anchor
    focusSeedId.current = null
    setSelection(restored)
    const leftFilter = filterSelectionOf(store.getState())
    const autoMarkFilter = Object.values(AUTO_MARK_FILTERS).some((a) => a === leftFilter.attention)
    filterBySource.current.set(
      left,
      autoMarkFilter ? { ...leftFilter, attention: null } : leftFilter,
    )
    setFilterSelection(filterBySource.current.get(next) ?? EMPTY_FILTER)
    browser.selectSource(next)
    closePlayer()
    return restored
  })
  // Settings hides a program without a switch of tab, and the list falls back to Tracks: its
  // view comes back as on any switch, and the program's is kept for when it is shown again.
  useEffect(() => {
    if (viewOwner.current !== browser.source) selectSource(browser.source)
  }, [browser.source, selectSource])
  // What the session keeps is the view of Tracks, whose files it holds: saved from a program
  // tab, it took that tab's search and filter into Tracks on the next launch.
  // A search or filter still waiting to be judged against files just added is saved as
  // cleared: the files may be what it hides, and a relaunch does not judge them again.
  const tracksListView = useStableCallback(() => {
    if (viewOwner.current === null) return null
    const kept = selectionBySource.current.get(null)
    const pathOf = new Map(tracksRef.current.map((t) => [t.id, t.inputPath]))
    const picked = (kept?.ids ?? []).flatMap((id) => pathOf.get(id) ?? [])
    return {
      search: arrivals.some((d) => d.search !== null)
        ? ''
        : (searchBySource.current.get(null) ?? ''),
      filters: arrivals.some((d) => d.filter !== null)
        ? EMPTY_FILTER
        : (filterBySource.current.get(null) ?? EMPTY_FILTER),
      selectedPath: (kept?.anchor && pathOf.get(kept.anchor)) || null,
      selectedPaths: picked.length > 1 ? picked : [],
    }
  })
  const goToPlaylist = useStableCallback(
    (source: PlaylistSource, node: SourceNode, folders: string[]) => {
      playlistPicks.current++
      closeSimilar()
      const restored = selectSource(source)
      if (node.id !== browser.playlist?.id || source !== browser.source) {
        heldSelection.current ??= restored
        setSelection({ ids: [], anchor: null })
        setSearch('')
      }
      browser.openPlaylist(source, node, folders)
    },
  )
  const [paletteTrees, setPaletteTrees] = useState<PaletteTree[]>([])
  const paletteOpen = activeModal?.type === 'palette'
  const loadPaletteTrees = useStableCallback(() => browser.loadTrees())
  useEffect(() => {
    if (!paletteOpen) return
    let live = true
    void loadPaletteTrees().then((trees) => {
      if (live) setPaletteTrees(trees.map((t) => ({ ...t, name: tr(`sources.${t.source}`) })))
    })
    return () => {
      live = false
    }
  }, [paletteOpen, loadPaletteTrees, tr])
  // Files the user adds go to the working list, which a source does not show, so Tracks
  // comes forward with them on screen; a cancelled picker added nothing and stays. A drop on
  // a tree playlist never reaches here. Picked and dropped paths expand alike: a folder
  // walks to its audio files, and ._ AppleDouble and hidden entries are filtered out.
  const addToWorkingList = useStableCallback(async (paths: string[], cutFrom?: string) => {
    if (paths.length > 0) setEmptyFailure(null)
    const selectedBefore = paths.length > 0 ? selectSource(null) : selection
    // The search and filter the drop was made under: one typed while a slow folder is walked
    // is the user's choice about the rows streamed in meanwhile, and is not judged.
    const dropSearch = store.getState().search
    const dropFilter = filterSelectionOf(store.getState())
    // Counted on the rows of Tracks alone: a file whose row a program playlist had already
    // opened joins Tracks without being a new row, and arrived all the same.
    const inTracks = (): TrackItem[] => tracksRef.current.filter((t) => t.inFiles)
    const before = new Set(inTracks().map((t) => t.id))
    const expanded = await window.api.expandPaths(paths, true)
    if (paths.length > 0 && expanded.length === 0) reportNothingLoaded('notices.noAudioFound')
    await addPaths(expanded)
    const added = inTracks()
      .filter((t) => !before.has(t.id))
      .map((t) => t.id)
    const fresh = new Set(added)
    if (added.length > 0 && (dropSearch || filterNarrows(dropFilter)))
      setArrivals((prev) => [
        ...prev,
        {
          ids: fresh,
          search: dropSearch || null,
          filter: filterNarrows(dropFilter) ? filterSessionKey(dropFilter) : null,
          at: Date.now(),
        },
      ])
    // The first file that arrived becomes the selection, as a click on it would: the whole
    // drop selected put the editor on a batch of hundreds nobody asked for, and ⌘A gets it.
    // The songs of a split side leave their recording selected, which holds them. One that is not
    // in Tracks holds none, and they are selected all together: they are one record.
    // Not when that would pull the editor away from something: a field being typed in or a
    // selection the user made while a slow folder was still being walked. The first row
    // addPaths opens on an empty list is the add's own doing and does not count as one. On
    // another tab the user went to meanwhile, the list does not hold the file: the row
    // addPaths opened there goes, and the file waits as the selection of Tracks.
    const typingInEditor =
      ownsKeystroke(document.activeElement) && columnOf(document.activeElement) !== 'list'
    if (added.length === 0 || typingInEditor) return
    const parent = inTracks().find((t) => t.id === cutFrom)
    const arrived = parent
      ? { ids: [parent.id], anchor: parent.id }
      : { ids: cutFrom ? added : [added[0]], anchor: added[0] }
    if (viewOwner.current !== null) {
      const shown = new Set(visibleTracksRef.current.map((t) => t.id))
      setSelection((current) =>
        current.ids.length > 0 &&
        current.ids.every((key) => fresh.has(trackIdOfKey(key)) && !shown.has(trackIdOfKey(key)))
          ? { ids: [], anchor: null }
          : current,
      )
      const kept = selectionBySource.current.get(null)
      if (
        (kept?.anchor ?? null) === selectedBefore.anchor &&
        (kept?.ids.length ?? 0) === selectedBefore.ids.length
      )
        selectionBySource.current.set(null, arrived)
      return
    }
    setSelection((current) => {
      const untouched =
        current.anchor === selectedBefore.anchor && current.ids.length === selectedBefore.ids.length
      const openedByTheAdd =
        selectedBefore.anchor === null && current.ids.every((id) => fresh.has(id))
      return untouched || openedByTheAdd ? arrived : current
    })
  })
  const loadPendingIntoTracks = useStableCallback(() => {
    startImport()
    loadPending(addToWorkingList)
  })
  const pickFiles = useStableCallback(
    async (): Promise<void> => addToWorkingList(await window.api.pickFiles()),
  )
  const openSourcePlaylistStable = useStableCallback(openSourcePlaylist)
  // Told once per opened playlist, so the gap between the source's count and the rows here
  // has a reason; a refocus re-read of the same playlist is not a new opening. Missing
  // counts both rows the source has no file for and files it names that the disk lacks.
  const noticedPlaylist = useRef<string | null>(null)
  // Music's own answer for where each track is, asked once per playlist and session after it
  // shows: Consolidate copies the files and leaves the originals, which every disk check passes.
  const verifiedMusic = useRef(new Set<string>())
  // The gaps of rows already loaded are filled from the playlist once per opening, the
  // same moment fresh rows get theirs; an edit's re-read is not an opening.
  const filledPlaylist = useRef<string | null>(null)
  // The playlist on screen already read once since it was opened: a refetch of it is a
  // re-read, and leaves out the files its opening found missing instead of checking again.
  const rereadable = useRef<string | null>(null)
  const {
    entries: sourceEntries,
    source: sourceKind,
    playlist: sourcePlaylist,
    entriesFetching,
  } = browser
  const showingPlaylist = sourceKind && sourcePlaylist ? `${sourceKind}:${sourcePlaylist.id}` : null
  // The opening whose disk check has come back: until then an empty playlist is rows still
  // arriving, not files that are missing. Dropped as the render switches playlists (or comes
  // back to one), so what an earlier visit found never shows for a frame before the new
  // check answers.
  const [checkedPlaylist, setCheckedPlaylist] = useState<string | null>(null)
  useCheckedPlaylist(showingPlaylist, setCheckedPlaylist)
  // A pass resolving after the DJ moved to another playlist speaks for one no longer on
  // screen: it must neither mark the new one checked nor spend a notice. Not a cleanup
  // flag, since the entriesFetching re-runs would cancel the very pass that has to notify.
  const showingOpening = useRef<string | null>(null)
  useEffect(() => {
    showingOpening.current = showingPlaylist
    if (rereadable.current !== showingPlaylist) rereadable.current = null
    if (!sourceEntries || !sourceKind) return
    const opening = sourcePlaylist ? `${sourceKind}:${sourcePlaylist.id}` : null
    const fillLoaded = opening !== null && filledPlaylist.current !== opening
    if (fillLoaded) filledPlaylist.current = opening
    const reread = opening !== null && rereadable.current === opening
    rereadable.current = opening
    const read = { fillLoaded, reread }
    void openSourcePlaylistStable(sourceEntries, sourceKind, read).then((notOnDisk) => {
      if (!sourcePlaylist || entriesFetching) return
      const opened = `${sourceKind}:${sourcePlaylist.id}`
      if (opened !== showingOpening.current) return
      setCheckedPlaylist(opened)
      const id = sourcePlaylist.id
      // To review and Matching are built from All tracks, which is asked about on its own.
      const ownList = id !== TO_REVIEW_ID && id !== MATCHING_ID
      if (sourceKind === 'appleMusic' && ownList && !verifiedMusic.current.has(opened)) {
        verifiedMusic.current.add(opened)
        const ids = sourceEntries.flatMap((e) => (e.musicPersistentId ? [e.musicPersistentId] : []))
        const unasked = () => verifiedMusic.current.delete(opened)
        // A row follows its track to the file Music now uses before the playlist is read again,
        // so what the DJ edited in it meanwhile stays with it.
        const verify = () =>
          void window.api
            .verifyAppleMusicLocations(ids)
            .then((moved) => {
              if (moved === null) return unasked()
              if (moved.length === 0) return
              const to = new Map(moved.map((m) => [m.from.normalize('NFC'), m.to]))
              mapTracks((t) => {
                const next = to.get(t.inputPath.normalize('NFC'))
                return next ? movedTrack(t, next) : t
              })
              void queryClient.invalidateQueries({
                queryKey: ['source-playlist', 'appleMusic', id],
                exact: true,
              })
            })
            .catch(unasked)
        if (typeof requestIdleCallback === 'function') requestIdleCallback(verify)
        else setTimeout(verify, 0)
      }
      if (relocatingPlaylist.current === opened) {
        relocatingPlaylist.current = null
        return
      }
      if (noticedPlaylist.current === opened) return
      noticedPlaylist.current = opened
      const noFile = sourceEntries.filter((e) => !e.separator && e.path === null).length
      const missing = noFile + notOnDisk
      setMissingFiles((m) => {
        if (missing > 0) return { ...m, [opened]: missing }
        if (!(opened in m)) return m
        const { [opened]: _, ...rest } = m
        return rest
      })
    })
  }, [
    showingPlaylist,
    sourceEntries,
    sourceKind,
    sourcePlaylist,
    entriesFetching,
    openSourcePlaylistStable,
    mapTracks,
    queryClient,
  ])

  useEffect(() => window.api.onProcessProgress(stageTrack), [stageTrack])

  const selectedSourcePath = useMemo(
    () => tracks.find((t) => t.id === selectedId)?.inputPath ?? null,
    [tracks, selectedId],
  )
  // The reopened selection, and the one a source gives back on return, is scrolled to once
  // its row shows: under a library filter that waits for the row's verdict to come in.
  const pendingRestoredReveal = useRef<string | null>(null)
  const selectedSourcePaths = useMemo(
    () =>
      (selectedIds.length > 1 ? tracks.filter((t) => selectedIdSet.has(t.id)) : []).map(
        (t) => t.inputPath,
      ),
    [tracks, selectedIds, selectedIdSet],
  )
  const selectRestored = useStableCallback((path: string | null, selectedPaths: string[]) => {
    const files = tracksRef.current.filter((t) => t.inFiles)
    const open = files.find((t) => t.inputPath === path)
    const wanted = new Set(selectedPaths)
    const ids = files.filter((t) => wanted.has(t.inputPath)).map((t) => t.id)
    const anchor = open?.id ?? ids[0]
    if (!anchor) return
    pendingRestoredReveal.current = anchor
    focusSeedId.current = null
    setSelection({ ids: ids.includes(anchor) ? ids : [anchor, ...ids], anchor })
  })
  const {
    sides,
    add: addSide,
    change: changeSide,
    restore: restoreSides,
    renameRow: renameSideRow,
    bakeTrim: bakeSideTrim,
  } = useSides({ tracks, updateTrack })
  const sidesNow = useLatest(sides)
  const { settleDial, gainOf } = useSidePeaks({ sides, tracks, updateTrack })
  // Sides exist only among the DJ's own files.
  const listedSides = browser.source === null ? sides : NO_SIDES
  // The recordings that songs stand for in the list: no sweep takes them in.
  const recordingsRef = useRef<ReadonlySet<string>>(new Set())
  const [recovered, setRecovered] = useState<ReadonlySet<string>>(NONE_RECOVERED)
  // The last session: offered back at launch, written out as it changes. Self-contained —
  // it hands back only what the empty list offers and the reopen it shares with the command.
  const lastSession = useSessionPersistence({
    tracks,
    tracksRef,
    recovered,
    addPaths,
    reportNothingReopened: () => reportNothingLoaded('lastSession.missing'),
    seedRestoredEdits,
    seedRestoredBaked,
    store,
    selectedPath: selectedSourcePath,
    selectedPaths: selectedSourcePaths,
    selectRestored,
    tracksListView,
    showTracks: () => {
      startImport()
      setEmptyFailure(null)
      selectSource(null)
    },
    playbackPosition: () => playbackPositionRef.current(),
    resumePlayback: (path, time) => resumeAtRef.current(path, time),
    sides,
    restoreSides: (saved) =>
      restoreSides(
        restoredSides(
          saved,
          tracksRef.current.filter((t) => t.inFiles),
        ),
      ),
  })

  const newTracksPill = useMemo(
    () => (
      <NewTracksPill
        offers={pendingNew}
        onLoad={loadPendingIntoTracks}
        onDecline={dismissPending}
      />
    ),
    [pendingNew, loadPendingIntoTracks, dismissPending],
  )

  const onSelectTrack = useCallback(
    (id: string, mods: ClickMods): void => {
      const order = visibleKeysRef.current
      setSelection((s) => clickSelect(s, order, id, mods))
    },
    [setSelection],
  )

  async function onDrop(e: React.DragEvent): Promise<void> {
    e.preventDefault()
    // Rows dragged from the list and let go here (anywhere the list or the tree did not
    // take them) come back as their own files: that is not an import, wherever it lands.
    const own = ownRowsDropped(e, (id) => tracksRef.current.find((t) => t.id === id)?.inputPath)
    // A drop the tree did not take ends a drag-out from the list: its record goes with it.
    // Bubble phase on purpose, after the tree's own drop has read the record.
    clearDraggedRows()
    // A separator let go outside the list carries no files; it is not an import either.
    if (own || isReorderDrag(e) || isTreeNodeDrag(e)) return
    const dropped = Array.from(e.dataTransfer.files).map((f) => window.api.getPathForFile(f))
    const flowFiles = dropped.filter(isCueFlowFile)
    for (const path of flowFiles) void window.api.openCueFlowFile(path)
    const audio = dropped.filter((path) => !isCueFlowFile(path))
    if (flowFiles.length === 0 || audio.length > 0) await watchLoad(() => addToWorkingList(audio))
  }

  // Warms a hovered track's spectrum and waveform so opening it is instant. Debounced
  // (the row only counts as intent once the cursor rests). prefetchQuery skips a track
  // already in the cache and dedups concurrent hovers, so it needs no in-flight guard.
  const handlePrefetch = useCallback(
    (id: string): void => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current)
      hoverTimer.current = setTimeout(() => {
        const track = tracksRef.current.find((t) => t.id === id)
        if (!track) return
        const previous = prefetchedPath.current
        if (previous && previous !== track.inputPath) {
          const inUse = queryClient
            .getQueryCache()
            .findAll({ predicate: (q) => q.queryKey[1] === previous })
            .some((q) => q.getObserversCount() > 0)
          if (!inUse) {
            void queryClient.cancelQueries({ queryKey: ['waveform', previous], exact: true })
            void queryClient.cancelQueries({ queryKey: ['spectrogram', previous], exact: true })
          }
        }
        prefetchedPath.current = track.inputPath
        // The player shows the waveform the moment playback opens it, and it is the heaviest
        // decode (whole file), so warm it for every rested hover — unless the user collapsed
        // the strip, in which case the player won't show it and warming would waste the very
        // decode the toggle exists to avoid.
        if (showWaveformRef.current) {
          void queryClient.prefetchQuery(waveformOptions(track.inputPath, 'high'))
        }
        // Skip the spectrogram when the quality section is folded away: warming it would
        // run the heavy ffmpeg decode the user folded the section to avoid, and the
        // editor wouldn't show it anyway. Reopening the section runs the analysis then.
        if (showSpectrumRef.current && editorSectionOpen('quality')) {
          void queryClient.prefetchQuery(spectrogramOptions(track.inputPath, 'high'))
        }
        if (
          needsDiscogsPrefetch(track, hasTokenRef.current) &&
          !discogsPrefetched.current.has(id)
        ) {
          discogsPrefetched.current.add(id)
          warmSearch(track.query, searchHintsFor(track, matchCleanupRef.current)).catch(() =>
            discogsPrefetched.current.delete(id),
          )
        }
      }, PREFETCH_HOVER_MS)
    },
    [queryClient, tracksRef],
  )

  // Batch quality triage (progress, cancel, focus gating) lives in the hook; App only
  // wires the start/cancel actions into the toolbar and commands.
  const {
    analysis,
    slowed: analysisSlowed,
    analyzeAllQuality,
    cancelAnalysis,
    forgetTracks: forgetAnalysisTracks,
    unforgetTracks: unforgetAnalysisTracks,
    scopeTo: scopeAnalysis,
  } = useQualityAnalysis({
    // The bulk scope: a deliberate multi-selection when there is one, else the visible
    // (filtered) rows. Already-measured tracks are skipped, so widening the scope never
    // re-analyses what a narrower one already did.
    targetsRef: bulkTracksRef,
    // The rows themselves carry the flag, so the user finds them without hunting through the
    // crate. Activity names them, for a row that is filtered out or in another playlist.
    onErrors: (failedIds) => {
      patchTracks(failedIds, { analyzeFailed: true })
      const failed = new Set(failedIds)
      lineStore.announce(tr('notices.qualityErrors', { count: failedIds.length }))
      reportActivity({
        kind: 'batch',
        labelKey: 'notices.qualityErrors',
        labelParams: { count: failedIds.length },
        status: 'warn',
        leftOut: tracksRef.current
          .filter((t) => failed.has(t.id))
          .map((t) => ({ label: t.fileName, status: 'warn' })),
      })
    },
    // Cleared on the way back up: onErrors only fires when something failed, so a
    // later clean pass would otherwise leave the mark on a track that now measures
    // fine. measuredRef is emptied when a sweep ends, so failed tracks are retried.
    onMeasured: (id) => updateTrack(id, { analyzeFailed: undefined }),
  })

  const metaUndo = useMetaUndo(tracksRef, setTracks, {
    onMatchUndone: (ids) => declineAutoMatch(ids),
    onMatchRedone: (ids) => allowAutoMatch(ids),
    coversElsewhere: () => listUndoCovers.current.flat(),
  })
  const { dropFiles: dropFileSteps, fileSides } = metaUndo
  // Without its side in the list, the undo of new cuts would bring back songs of no recording.
  // It does not come back with the side either: its old files are in Backups.
  useEffect(() => {
    for (const path of fileSides()) {
      const recording = tracks.find((t) => t.inFiles && t.inputPath === path)
      const side = recording && sideOfRecording(sides, recording.id)
      if (!side || !presentSongs(side, tracks).some((t) => t.inFiles)) dropFileSteps(path)
    }
  }, [tracks, sides, fileSides, dropFileSteps])
  // Snapshots the given rows' tags so ⌘Z can roll the batch operation back. Reads
  // through tracksRef so the stable callbacks capturing it never see a stale list.
  const recordTagSnapshot = useStableCallback(
    (
      ids: string[],
      opts?: { cover?: boolean; group?: string; keepRedo?: boolean; files?: FileStep },
    ) => {
      const set = new Set(ids)
      return metaUndo.record(
        tracksRef.current.filter((t) => set.has(t.id)),
        opts,
      )
    },
  )
  // The notice of a tag edit is of that edit alone, and goes with its step.
  const raiseTagUndo = useStableCallback((message: string, step: TagStep | undefined): void => {
    if (!step) return
    step.onGone(raiseUndo(message, () => queueUndo(() => sayRestored(step.undo()))))
  })
  // Says how many rows came back: silence would leave the DJ unsure whether anything did.
  const sayRestored = (count: number): void => {
    if (count > 0) sayBack(tr('notices.undoneMeta', { count }))
  }
  // A run gathers into one Undo while it is recent and the DJ has done nothing else: past
  // that, ⌘Z would take back what lies in between out of its turn. Nor does it while a press
  // waits that may be for it.
  const goesOn = (offered: OfferedUndo | undefined): boolean =>
    offered !== undefined &&
    Date.now() < offered.until &&
    (offered.at === undefined
      ? offered.standing()
      : topActionAt() === offered.at &&
        (metaUndo.topAt() ?? 0) < offered.at &&
        !awaited(offered.at))

  const lastOrder = useRef<OrderMade | null>(null)
  // A move, dropped, typed or stepped, and a renumber are steps of ⌘Z like a tag edit. Recorded
  // as they are asked for, since a ⌘Z pressed during the write means this and nothing older.
  const editOrder = useStableCallback(
    (edit: OrderEdit, name: string, nudge?: boolean): Promise<RekordboxEditResult> => {
      const before = queryClient.getQueryData<SourcePlaylistEntry[]>([
        'source-playlist',
        editProgram,
        edit.playlistId,
      ])
      const change = before
        ? orderChange(
            before,
            edit.kind === 'move'
              ? movedEntries(before, edit.linkIds, edit.beforeLinkId)
              : reorderedEntries(before, edit.linkIds),
          )
        : null
      const written = editRekordbox(edit, name)
      if (!change) return written
      const last = lastOrder.current
      // A held ⌥⌘↑ is one gesture: step by step it would take as many ⌘Z to come back, and
      // push every older edit out of the history.
      const goesOn =
        nudge === true &&
        last?.nudge === true &&
        last.playlistId === edit.playlistId &&
        metaUndo.isLastOrder(last.step)
      const soFar = goesOn ? last.change : null
      const joined = soFar && joinedChanges(soFar, change)
      let made: OrderMade
      if (goesOn && joined) {
        made = last
        made.change = joined
        made.writes++
      } else {
        const step: OrderStep = {
          playlistId: edit.playlistId,
          undo: () => bringOrderBack(made, made.change, name, 'orderBack'),
          redo: () => bringOrderBack(made, reversedChange(made.change), name, 'orderRedone'),
        }
        made = {
          change,
          nudge: nudge === true,
          playlistId: edit.playlistId,
          step,
          written,
          writes: 1,
          waiting: [],
        }
        metaUndo.recordOrder(step)
      }
      lastOrder.current = made
      const refused = (): void => {
        // The steps of a held key before this one were written, and ⌘Z still takes them back.
        if (joined) made.change = soFar
        else metaUndo.dropOrder(made.step)
      }
      made.written = written.then((result) => {
        if ('queued' in result) made.waiting.push(result.opId)
        else if (!result.applied) {
          made.writes--
          refused()
        }
      }, refused)
      return written
    },
  )
  // An undo writes only in the program on screen.
  const { dropOrders } = metaUndo
  // biome-ignore lint/correctness/useExhaustiveDependencies: the program is what it follows
  useEffect(() => dropOrders, [sourceProgram, dropOrders])

  // The Discogs auto-match sweep: queue, visibility gating, pump and progress live in
  // the hook; App only wires enqueue/cancel into the import flow, toolbar and commands.
  const {
    matching,
    enqueueAutoMatch,
    onTrackVisible,
    cancelAutoMatch,
    forgetTrack: forgetAutoMatch,
    reset: resetAutoMatch,
    focusTrack: focusAutoMatch,
    scopeTo: scopeAutoMatch,
    holdForReads: holdAutoMatch,
    declineTracks: declineAutoMatch,
    allowTracks: allowAutoMatch,
    isDeclined: autoMatchDeclined,
    holdPaths: holdAutoMatchPaths,
    releasePaths: releaseAutoMatchPaths,
  } = useAutoMatch({
    tracksRef,
    updateTrack,
    completeTrackMeta,
    libraryIndexRef,
    searchProvidersRef,
    importFieldsRef,
    genrePresetsRef,
    ignoredGenresRef,
    fullReleaseDateRef,
    replaceLowResCoverRef,
    matchCleanupRef,
    editingRef,
    reportActivity,
    recordUndo: recordTagSnapshot,
  })

  const readingSourcePlaylist = useMemo(() => holdsAutoMatch(tracks), [tracks])
  useEffect(() => {
    holdAutoMatch(readingSourcePlaylist)
  }, [readingSourcePlaylist, holdAutoMatch])

  // Whatever row is selected jumps to the front of the auto-match sweep (and onto Discogs'
  // high-priority lane), so the track you're looking at resolves now instead of waiting its
  // turn behind a freshly dropped crate.
  useEffect(() => {
    focusAutoMatch(selectedId)
  }, [selectedId, focusAutoMatch])

  useEffect(() => {
    if (selectedId) prioritizeReads([selectedId])
  }, [selectedId, prioritizeReads])

  // With auto-match on, the track you're viewing shouldn't need the toolbar button: once
  // the selection rests on a row, enqueue it just like an import would. Already-matched
  // tracks are filtered out downstream, so revisiting one never re-probes. Debounced so
  // arrowing through a crate doesn't fire a Discogs probe per row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the exact settings fields autoMatchAvailable reads (autoMatch/discogsToken/auto-match's providers), not settings' identity — depending on the whole object would re-run the debounce on unrelated settings changes; tracksRef is read fresh.
  useEffect(() => {
    if (
      browser.source !== null ||
      !selectedId ||
      !settings?.autoMatch ||
      !autoMatchAvailable(settings)
    )
      return
    const id = setTimeout(() => {
      const track = tracksRef.current.find((t) => t.id === selectedId)
      if (track && !recordingsRef.current.has(track.id)) enqueueAutoMatch([track])
    }, 500)
    return () => clearTimeout(id)
  }, [
    browser.source,
    selectedId,
    settings?.autoMatch,
    settings?.discogsToken,
    settings?.autoMatchProviders,
    settings?.searchProviders,
    enqueueAutoMatch,
    tracksRef,
  ])

  // Turning auto-match off in Settings must stop the running sweep outright — cancel the
  // in-flight probes and empty the queue, or a later scroll would quietly resume matching
  // the rows that were still pending.
  useEffect(() => {
    if (!settings?.autoMatch) cancelAutoMatch()
  }, [settings?.autoMatch, cancelAutoMatch])

  // The right-click menu keeps a multi-selection intact (TrackList only re-selects an
  // unselected row), so its list actions — remove, trash — act on the whole selection
  // when the clicked row is part of it, matching what's highlighted, and fall back to the
  // single clicked row otherwise.
  // useStableCallback (not useCallback) on purpose: this depends on tracks/selectedIds,
  // which change on every keystroke and every progress tick, so a plain useCallback
  // gives removeFromList a fresh identity that often — breaking TrackRow's memo (it
  // relies on a stable onRemove) and re-rendering every row on every edit.
  // A selected track the search hides is out of sight, so no action from the row or its menu
  // takes it along: remove, trash, the playlist's own remove and the rest act on what is shown.
  // The songs of a side folded by hand have no row either, yet they are what its row stands for.
  const shownOnly = (targets: TrackItem[]): TrackItem[] => {
    const shown = new Set(visibleTracksRef.current.map((t) => t.id))
    return targets.filter(
      (t) => shown.has(t.id) || (!searchingRows && sideOfSong(listedSides, t.id)?.collapsed),
    )
  }
  // A menu left open while the search hides the whole selection still has the row it was
  // opened on, so its action takes that row rather than nothing.
  const menuTargets = useStableCallback((id: string): TrackItem[] => {
    const own = tracks.filter((t) => t.id === id)
    if (!selectedIds.includes(id) || selectedIds.length <= 1) return own
    const shown = shownOnly(tracks.filter((t) => selectedIdSet.has(t.id)))
    return shown.length > 0 ? shown : own
  })
  const shownSelectedRows = (): string[] => {
    const shown = new Set(visibleKeysRef.current)
    return selectedKeys.filter((key) => shown.has(key))
  }
  // The same rule by row, for what goes row by row (a removal from a DJ program's playlist):
  // two selected copies of a track are two rows, and a copy that is not selected is not
  // taken along with the one that is.
  const menuRows = (key: string): string[] => {
    if (!selectedKeySet.has(key) || selectedKeys.length <= 1) return [key]
    const shown = shownSelectedRows()
    return shown.length > 0 ? shown : [key]
  }

  // In the Music tab a row is its Music entry, so ⌫ and the swipe are the one Delete its menu
  // offers: taking the row off Surco's list alone would leave the entry and the file behind.
  const removeFromList = useStableCallback((rowKey: string, onRemoved?: () => void): void => {
    const targets = menuTargets(trackIdOfKey(rowKey))
    if (browser.source === 'appleMusic') askTrash(targets, { musicTab: true, onRemoved })
    else removeTargets(targets, menuRows(rowKey), onRemoved)
  })

  const removeOne = useStableCallback((id: string): void => {
    const targets = tracks.filter((t) => t.id === id)
    if (browser.source === 'appleMusic') askTrash(targets, { musicTab: true })
    else removeTargets(targets, [id])
  })

  const onTrashRow = useStableCallback((track: TrackItem): void => {
    askTrash(menuTargets(track.id), { musicTab: browser.source === 'appleMusic' })
  })

  function selectAll(): void {
    // Acts on the visible (filtered) rows, not the whole crate: a DJ who filters to MP3 and
    // hits Select All expects only those — sweeping in the hidden FLAC/WAV rows would then
    // convert tracks they never saw. Read through the ref so this stays the latest filtered
    // set without threading visibleTracks (declared below) into the function's closure.
    const whole = narrowedTo === null ? null : new Set(wholeRows().map((t) => t.id))
    const visible = whole
      ? visibleKeysRef.current.filter((key) => whole.has(trackIdOfKey(key)))
      : visibleKeysRef.current
    if (visible.length === 0) return
    // Adding to the selection keeps the anchor, as a Cmd-click does: the track open in the
    // editor holds a Discogs search that jumping to the first row would throw away.
    const keepsAnchor = selection.anchor !== null && visible.includes(selection.anchor)
    setSelection({
      ids: visible,
      anchor: keepsAnchor ? selection.anchor : visible[0],
    })
  }

  // A mismatch means the script refused to delete: the live Music track no longer
  // matched the confirmed label, so the snapshot that named it is stale/misaligned —
  // refresh it so the footer link recomputes from reality.
  const reportOldCopyRemoveFailure = (id: string, mismatch: boolean): void => {
    if (mismatch) void queryClient.invalidateQueries({ queryKey: ['library-membership'] })
    noteOutcome(id, {
      key: mismatch ? 'removeOldCopyMismatch' : 'removeOldCopyError',
      tone: 'warn',
    })
  }

  useBakedReport(tracks)
  useVerificationUpdates({ tracksRef, updateTrack, heldTrack })
  useRetireSuperseded({
    tracks,
    updateTrack,
    removeTracks,
    reportTrashFailure,
    onFileGone,
    onTrimDropped: reportTrimDropped,
    onTrimBaked: bakeSideTrim,
    refreshLength: refreshLengthFromDisk,
  })

  const {
    processOne,
    processAll,
    retryVerification,
    addTrackToAppleMusic,
    addAllToAppleMusic,
    batching,
    isConverting,
    batchProgress,
    batchSummary,
    cancelBatch,
    cancelOne,
    updateLibraryCopy,
    forgetTracks: forgetProcessedTracks,
  } = useTrackProcessing({
    tracks,
    tracksRef,
    settings,
    updateTrack,
    patchTracks,
    refreshTrackFromDisk,
    removeTracks,
    settleDial,
    onTrimBaked: bakeSideTrim,
    isHeld: (id) => recutting.current.has(id),
    isRecording: (id) => sides.length > 0 && recordingIds(sides, filesView).has(id),
    rememberedPick,
    releaseFile: (path) => releaseFileRef.current(path),
    reclaimFile: (path) => reclaimFileRef.current(path),
    onConversion: () => {
      maybeShowDonateNudge()
      void refreshTrash()
    },
    openList: () =>
      browser.source && browser.playlist
        ? { source: browser.source, playlist: browser.playlist }
        : null,
    onBatchConverted: (ids) => {
      // The setting is about the working list. In a library tab the rows are the
      // playlist the DJ opened, and taking them off the screen would read as removing them.
      if (!settings?.clearListAfterConvert || browser.source !== null) return
      for (const id of ids) clearWhenChecked.current.add(id)
    },
    onFormatSkipped: (name) => sayResult(tr('notices.formatSkipped', { name })),
    onKeptAsIs: (name) => sayResult(tr('notices.keptAsIs', { name })),
    onOneLeftOut: (summary) => {
      reportRun(summary)
      const [left] = summary.leftOut
      if (!left) return
      // With no row to lead to, the line gives the reason itself.
      if (left.gone) {
        const text = [left.reason, left.name].filter(Boolean).join(' · ')
        lineStore.arrive({ text, tone: 'warn', testid: 'app-notice' })
        return
      }
      // Tried again with the same end, it is still in the count of its run, which would take
      // the others with it if it went.
      const counted = lastRun.current?.leftOut.some(
        (t) => t.id === left?.id && t.outcome === left.outcome,
      )
      const { counts } = lineStore.getState().message ?? {}
      if (counted && counts?.some((c) => c.testid === `batch-${left.outcome}-count`)) return
      sayBatch(summary)
    },
    rereadTrackMeta,
    refreshChangedTrack,
    completeTrackMeta,
  })

  const partialSelected = useMemo(
    () => tracks.filter((t) => t.metaPartial && selectedIdSet.has(t.id)).map((t) => t.id),
    [tracks, selectedIdSet],
  )
  useEffect(() => {
    completeTracksMeta(partialSelected)
  }, [partialSelected, completeTracksMeta])
  const readFullTrack = useStableCallback(async (id: string) => {
    await completeTrackMeta(id)
    return tracksRef.current.find((t) => t.id === id)
  })

  const takenNewestFirst = () =>
    [...removals.current.flatMap(({ batches }) => batches), ...recutTaken.current].toSorted(
      (a, b) => b.seq - a.seq,
    )
  // Puts rows back in their place though others that left after them are still out: those counted
  // their places without these rows, and no longer stand above them.
  const putBack = (rows: TrackItem[], { positions, seq }: Omit<TakenRows, 'rows'>): void => {
    let places = positions
    for (const later of takenNewestFirst().toReversed()) {
      if (later.seq <= seq) continue
      const before = later.positions
      later.positions = before.map((at) => placeWith(places, at))
      places = placesWithout(places, before)
    }
    restoreTracks(rows, places)
  }
  const removeWithUndo = useStableCallback(
    (targets: TrackItem[], remove: () => void, automatic: boolean = false) => {
      if (targets.length === 0) return
      const slot = automatic ? listCleared : listRemoval
      const last = slot.current
      const joins = last && goesOn(last.offered)
      const pending = joins ? last : { targets: [], covers: [], batches: [] }
      if (joins) last.offered?.join()
      else {
        slot.current = pending
        removals.current.push(pending)
        listUndoCovers.current.push(pending.covers)
      }
      const standing = tracksRef.current
      pending.batches.push({
        rows: targets,
        positions: targets.map((t) => {
          const at = standing.findIndex((s) => s.id === t.id)
          return at === -1 ? Number.MAX_SAFE_INTEGER : at
        }),
        seq: ++removalSeq.current,
      })
      pending.targets.push(...targets)
      pending.covers.push(...targets.map((t) => t.coverUrl))
      holdTracks(targets)
      remove()
      const release = () => {
        if (slot.current === pending) slot.current = null
        removals.current = removals.current.filter((held) => held !== pending)
        dropHeldTracks(pending.targets.map((t) => t.id))
        listUndoCovers.current = listUndoCovers.current.filter((held) => held !== pending.covers)
        revokeDisplacedCovers(pending.covers, [
          ...tracksRef.current.map((t) => t.coverUrl),
          ...heldCovers(),
        ])
      }
      const undo = () => {
        unforgetAnalysisTracks(pending.targets.map((t) => t.id))
        // Each removal went back to its place in the list as it stood after the earlier ones, so
        // they come back newest first.
        removals.current = removals.current.filter((held) => held !== pending)
        for (const batch of pending.batches.toReversed()) putBack(batch.rows, batch)
        void seedCachedAnalyses(
          queryClient,
          pending.targets.map((t) => t.inputPath),
        )
      }
      const listed = withoutRecordings(pending.targets, sides)
      // The run that took them off is what the DJ knows about, and the line has one sentence.
      // Another run may have ended since, and its counts are not of the tracks that leave.
      const said = lineStore.getState().message
      const written = new Set(lastRun.current?.written)
      const ofBatch =
        automatic &&
        lastRun.current &&
        said?.testid === 'batch-summary' &&
        listed.every((t) => written.has(t.id))
          ? { ...batchMessageOf(lastRun.current), counts: said.counts }
          : undefined
      // ⌘Z leaves a clear the DJ did not ask for alone and goes to their own last step.
      const removed = tr('notices.removedFromList', {
        count: listed.length,
      })
      pending.offered = offerStep(
        ofBatch ? (ofBatch.text as string) : removed,
        { undo, onSettle: release, shortcut: !automatic },
        { ...ofBatch, undone: removed },
      )
    },
  )
  // Emptying every row starts over — clearTracks also drops the folder watcher. Emptying just
  // the filtered-visible subset removes those rows and keeps watching, so the hidden FLAC/WAV
  // tracks survive the click.
  const emptyTracks = useStableCallback((targets: TrackItem[]) =>
    removeWithUndo(targets, () => {
      if (targets.length === tracksRef.current.length) clearTracks()
      else removeTracks(targets.map((t) => t.id))
    }),
  )
  const dropFromList = useStableCallback((picked: TrackItem[], onRemoved?: () => void) => {
    const targets = removalTargets(picked, listedSides, filesView)
    removeWithUndo(targets, () => removeTracks(targets.map((t) => t.id)))
    onRemoved?.()
  })
  // The tracks a batch converted, waiting to leave the list. Only the ones whose check came
  // back good go: a mismatch, or a library write still queued, is exactly what the DJ has to
  // see, so those rows stay. They all leave together once no check is still running, so
  // the notice offers one Undo for the lot.
  const clearWhenChecked = useRef(new Set<string>())
  const clearChecked = useStableCallback(() => {
    const waiting = clearWhenChecked.current
    if (waiting.size === 0) return
    const converted = tracksRef.current.filter((t) => waiting.has(t.id))
    if (converted.some((t) => t.verification?.status === 'checking')) return
    waiting.clear()
    // The DJ did not ask for this removal, so ⌘Z stays on their last edit; the notice's Undo
    // still brings the tracks back.
    const done = converted.filter(leavesListAfterBatch)
    const leaving = [...done, ...emptiedRecordings(done, sides, filesView)]
    removeWithUndo(leaving, () => removeTracks(leaving.map((t) => t.id)), true)
  })
  const batchMessageOf = (summary: BatchSummary): LineMessage => {
    const { converted, cancelled, updatedOnly } = summary
    const left = LEFT_OUTCOMES.map(
      (outcome): LineCount => ({
        count: summary[outcome],
        text: tr(COUNT_TEXT[outcome], { count: summary[outcome] }),
        grade: outcome === 'failed' ? 'bad' : 'warn',
        run: () => void showLeftOut(outcome, summary),
        testid: `batch-${outcome}-count`,
      }),
    ).filter(({ count }) => count > 0)
    const done = tr(updatedOnly ? 'header.batchUpdated' : 'header.batchConverted', {
      count: converted,
    })
    return {
      // Leads the text so a cancelled run cannot be mistaken for one that finished on its own
      // and skipped tracks for some other reason.
      text: cancelled ? `${tr('header.batchCancelled')} · ${done}` : done,
      tone: converted === 0 || cancelled ? 'plain' : 'done',
      counts: left.length > 0 ? left : undefined,
      testid: 'batch-summary',
    }
  }
  const batchSaid = useRef<(() => void) | undefined>(undefined)
  // The one the line tells of: a run under way has none yet, and that message may stand.
  const lastRun = useRef<BatchSummary | null>(null)
  const sayBatch = useStableCallback((summary: BatchSummary | null) => {
    // Another run is on its way and would stand beside the count of the last one.
    batchSaid.current?.()
    if (summary) lastRun.current = summary
    batchSaid.current = summary ? lineStore.say(batchMessageOf(summary)) : undefined
  })
  // A row converted again on its own no longer counts. One whose list is not open still does.
  const recountRun = useStableCallback(() => {
    const summary = lastRun.current
    if (!summary) return
    for (const outcome of LEFT_OUTCOMES) {
      const count = stillCounted(summary, outcome, tracks)
      lineStore.recount(`batch-${outcome}-count`, count, tr(COUNT_TEXT[outcome], { count }))
    }
  })
  const runRows = useRef(new WeakMap<BatchSummary, string>())
  const reportRun = useCallback(
    (summary: BatchSummary): string => {
      const id = reportActivity({
        kind: 'batch',
        labelKey: summary.updatedOnly ? 'header.batchUpdated' : 'header.batchConverted',
        labelParams: { count: summary.converted },
        ...leftOutReport(summary),
      })
      runRows.current.set(summary, id)
      return id
    },
    [reportActivity],
  )
  // The line's message goes with the next one; the row in Activity is what keeps this run.
  useEffect(() => {
    sayBatch(batchSummary)
    if (!batchSummary) return
    // Only now, so what the run takes off the list is said together with it.
    clearChecked()
    recountRun()
    reportRun(batchSummary)
  }, [batchSummary, reportRun, sayBatch, clearChecked, recountRun])
  useEffect(() => {
    if (tracks.length > 0) clearChecked()
    recountRun()
  }, [tracks, clearChecked, recountRun])
  // A place gone for good from the list these removals were taken from: each one, back from the
  // newest, counted its own with that row still standing.
  const closePlace = (newestFirst: { positions: number[] }[], place: number): void => {
    let at = place
    for (const batch of newestFirst) {
      at = placeWith(batch.positions, at)
      batch.positions = batch.positions.map((other) => (other > at ? other - 1 : other))
    }
  }
  // A row that left and will not come back, as if it had never been in the list.
  const forgetPlace = (taken: TakenRows, row: number): void => {
    const gone = taken.positions[row]
    taken.positions = taken.positions
      .toSpliced(row, 1)
      .map((place) => (place > gone ? place - 1 : place))
    closePlace(
      takenNewestFirst().filter(({ seq }) => seq < taken.seq),
      gone,
    )
  }
  // A row a removal gives back stood in every list the older ones counted, so it closes a place
  // only in the ones made since. From the bottom up, so that a place closed moves none of those
  // still to close.
  closePlacesLeft.current = (left) => {
    const newestFirst = takenNewestFirst()
    for (const { id, at } of left.toReversed()) {
      const holder = newestFirst.findIndex(({ rows }) => rows.some((row) => row.id === id))
      closePlace(holder === -1 ? newestFirst : newestFirst.slice(0, holder), at)
    }
  }
  // Takes rows whose files are gone out of the removals that could still be undone, as if they
  // had never been in the list: every place counted with one of them standing moves up by one,
  // in its own gesture and in the older ones, which were taken with it still there.
  const pruneRemovals = (isGone: (t: TrackItem) => boolean): void => {
    for (const batch of removals.current.flatMap(({ batches }) => batches)) {
      for (let row = batch.rows.findIndex(isGone); row !== -1; row = batch.rows.findIndex(isGone)) {
        batch.rows = batch.rows.toSpliced(row, 1)
        forgetPlace(batch, row)
      }
    }
    for (const pending of removals.current) {
      dropHeldTracks(pending.targets.filter(isGone).map((t) => t.id))
      pending.targets = pending.targets.filter((t) => !isGone(t))
      if (pending.targets.length === 0) pending.offered?.drop()
    }
  }
  const removeTrashed = useStableCallback((ids: string[], everywhere?: boolean) => {
    const gone = new Set(
      tracksRef.current.filter((t) => ids.includes(t.id)).map((t) => t.inputPath),
    )
    // Out of the list first. A row taken out of Files and kept for its playlist is in a removal
    // too: with that one pruned before, its place would close twice in the older ones.
    removeTracks(ids, everywhere)
    pruneRemovals((t) => gone.has(t.inputPath))
  })
  const trashKept = useRef<{
    kept: { track: TrackItem; backupId: string }[]
    covers: (string | undefined)[]
    offered?: OfferedUndo
  } | null>(null)
  const failureOf = (e: unknown): string => mainErrorMessage(e, tr, tr('errors.unexpected'))
  // What an undo could not bring back stays in Copies, so it is said until each file is dealt with
  // there. One failure per undo: ten files of an unplugged disk are one thing to tell.
  const notPutBack = useRef(new Map<string, { backupId: string; name: string; reason: string }[]>())
  const sayNotPutBack = useStableCallback(
    (key: string, files: { backupId: string; name: string; reason: string }[], told?: true) => {
      if (files.length === 0) {
        notPutBack.current.delete(key)
        lineStore.settle(key)
        return
      }
      notPutBack.current.set(key, files)
      const [{ name, reason }] = files
      lineStore.fail({
        key,
        text:
          files.length === 1
            ? { key: 'trash.notPutBack', values: { name } }
            : { key: 'trash.notPutBackMany', values: { name, count: files.length - 1 } },
        why: reason,
        ...(told && { told }),
        testid: 'trash-undo-failed',
        onClose: () => notPutBack.current.delete(key),
      })
    },
  )
  // Told by the list, as a copy also leaves by itself once its days are over.
  const dealtWithBackups = useStableCallback((listed: Set<string>) => {
    for (const [key, files] of [...notPutBack.current]) {
      const left = files.filter(({ backupId }) => listed.has(backupId))
      if (left.length < files.length) sayNotPutBack(key, left, true)
    }
  })
  const offerTrashUndo = useStableCallback((kept: { track: TrackItem; backupId: string }[]) => {
    const last = trashKept.current
    const joins = last && goesOn(last.offered)
    const pending: NonNullable<typeof last> = joins ? last : { kept: [], covers: [] }
    if (joins) last.offered?.join()
    else {
      trashKept.current = pending
      listUndoCovers.current.push(pending.covers)
    }
    pending.kept.push(...kept)
    pending.covers.push(...kept.map(({ track }) => track.coverUrl))
    holdTracks(kept.map(({ track }) => track))
    const release = () => {
      if (trashKept.current === pending) trashKept.current = null
      dropHeldTracks(pending.kept.map(({ track }) => track.id))
      listUndoCovers.current = listUndoCovers.current.filter((held) => held !== pending.covers)
      revokeDisplacedCovers(pending.covers, [
        ...tracksRef.current.map((t) => t.coverUrl),
        ...heldCovers(),
      ])
    }
    const undo = () => {
      trashKept.current = null
      return Promise.all(
        pending.kept.map(({ track, backupId }) =>
          window.api.trashRestore(backupId, 'undo').then(
            () => ({ track, backupId }),
            (error: unknown) => ({ track, backupId, error }),
          ),
        ),
      ).then(async (settled) => {
        const refused = settled.filter((s) => 'error' in s)
        const listed = refused.length > 0 ? await refreshTrash() : null
        const failed: typeof refused = []
        const lost: string[] = []
        const there = new Set<string>()
        for (const s of refused) {
          if (!listed || listed.some(({ id }) => id === s.backupId)) failed.push(s)
          // Its copy left Copies: put back from there, the file only owes its row.
          else if (await window.api.fileExists(s.track.inputPath).catch(() => false))
            there.add(s.backupId)
          else lost.push(s.track.fileName)
        }
        const back = settled
          .filter((s) => !('error' in s) || there.has(s.backupId))
          .map(({ track }) => track)
        // Nothing in Copies would ever end a standing failure of these, so they are told once.
        if (lost.length > 0)
          lineStore.arrive({
            text: tr('notices.notUndone', { what: lost.join(', ') }),
            tone: 'warn',
            testid: 'app-notice',
          })
        if (failed.length > 0)
          sayNotPutBack(
            `trash-undo:${failed[0].backupId}`,
            failed.map(({ track, backupId, error }) => ({
              backupId,
              name: track.fileName,
              reason: failureOf(error),
            })),
          )
        unforgetAnalysisTracks(back.map((t) => t.id))
        restoreTracks(back)
        void seedCachedAnalyses(
          queryClient,
          back.map((t) => t.inputPath),
        )
        return failed.length + lost.length === 0
      })
    }
    pending.offered = offerStep(tr('notices.movedToBackups', { count: pending.kept.length }), {
      undo,
      onSettle: release,
    })
  })

  // Every tag change the user makes passes here before it lands, so no auto-match overwrites
  // what they typed (isHandEdit decides, against the tags the change replaces). Only the
  // user's own write paths call it: the sweep, the load cleanup, a release applied and
  // ⌘Z all write tags too, and none of those is the user retagging the track.
  const markHandEdited = useStableCallback(
    (patches: { id: string; meta: Partial<TrackMetadata> }[]) => {
      const byId = new Map(patches.map((p) => [p.id, p.meta]))
      const ids = tracksRef.current
        .filter((t) => {
          const meta = byId.get(t.id)
          return !!meta && !t.handEdited && isHandEdit(t, meta)
        })
        .map((t) => t.id)
      if (ids.length > 0) patchTracks(ids, { handEdited: true })
    },
  )
  // Every deriveTracks consumer is a discrete batch overwrite (fill-all, find & replace,
  // the Tag buttons), so recording the undo snapshot at this seam covers them all. The
  // per-field bulk edit records its own in onChangeAllMeta, one step per field focus.
  const deriveTracksUndoable = useStableCallback(
    (
      patches: { id: string; meta: Partial<TrackMetadata> }[],
      message: string = tr('notices.updatedMeta', { count: patches.length }),
    ) => {
      const step = recordTagSnapshot(patches.map((p) => p.id))
      markHandEdited(patches)
      deriveTracks(patches)
      raiseTagUndo(message, step)
    },
  )
  // The editor's own per-track writes (a field typed over the selection, one step per
  // focus, and a chip on one row) take ⌘Z without a notice: a mixed field emptied again
  // takes its step back, and an Undo left on screen would then reach the step below.
  const changeTracksMeta = useStableCallback(
    (patches: { id: string; meta: Partial<TrackMetadata> }[], opts?: { group?: string }) => {
      recordTagSnapshot(
        patches.map((p) => p.id),
        opts,
      )
      markHandEdited(patches)
      deriveTracks(patches)
    },
  )

  // The actions that can confirm before firing (trash, clean up previous files,
  // in-place convert-all): each builds its dialog and wires onConfirm into the data layer.
  const {
    askTrash,
    askCleanUp,
    askFillAll,
    askConvertAll: askConvertTracks,
    askConvertOne,
  } = useConfirmFlows({
    settings,
    removeTracks: removeTrashed,
    updateTrack,
    deriveTracks: deriveTracksUndoable,
    onTrashKept: reportTrashKept,
    sayResult,
    onTrimDropped: reportTrimDropped,
    onTrimBaked: bakeSideTrim,
    refreshLength: refreshLengthFromDisk,
    saveSettings,
    processAll,
    openConfirm: overlays.openConfirm,
    reportTrashFailure,
    onFileGone,
    offerTrashUndo,
    // The old entry left the snapshot's library, so refresh it — that recompute is
    // also what retires the footer's "remove the old copy" link. The line confirms
    // the outcome meanwhile, since the refetch can take a moment on a big library.
    onOldMusicCopyRemoved: () => {
      void queryClient.invalidateQueries({ queryKey: ['library-membership'] })
      sayResult(tr('editor.oldCopyRemoved'), 'done', 'old-copy-removed')
    },
    // The Music tab's tree counts and open playlist, and the DJ tabs a removal wrote, were
    // read before it; the renderer is not told which DJ libraries wrote, so every one a
    // removal can write is read again, as after any other library write.
    onMusicEntriesRemoved: () => {
      void queryClient.invalidateQueries({ queryKey: ['library-membership'] })
      void queryClient.invalidateQueries({ queryKey: ['source-tree'] })
      void queryClient.invalidateQueries({ queryKey: ['source-playlist'] })
      for (const program of LIBRARY_PROGRAMS)
        void queryClient.invalidateQueries({
          queryKey: [SOURCE_PROGRAMS[program].membershipKey],
        })
    },
    reportOldCopyRemoveFailure,
    tracksRef,
  })

  // Every conversion of more than one track comes through here.
  const askConvertAll = useStableCallback(
    (...[picked, ...picks]: Parameters<typeof askConvertTracks>): void => {
      const songs = songsFor(picked)
      if (songs.length > 0) askConvertTracks(songs, ...picks)
    },
  )

  const openSettings = (tab: SettingsTab = 'general', program?: DjProgram): void =>
    overlays.openSettings(tab, program)

  function closeSettings(): void {
    overlays.close()
    setThemePreview(null)
  }

  const columns = useColumnLayout({
    railWidth: showSidebar ? railWidth({ names: showRailNames }) : 0,
    hasTree: showSidebar && !!browser.source,
    saved: settings?.columnShares,
    onCommit: (columnShares) => saveSettings({ columnShares }),
  })
  // Double-clicking the divider fits the list to its tracks: measure how far each title and
  // artist is clipped (or has to spare) and resize by the widest, so long names stop
  // truncating without the user dragging — and an over-wide column tightens back up.
  const autoFitSidebar = useCallback((): void => {
    const rows = []
    for (const el of rowEls.current.values()) {
      const span = el.querySelector<HTMLElement>('[data-fit]')
      if (span) rows.push(fitOverflow(span))
    }
    columns.fit('list', contentDeficit(rows))
  }, [columns.fit])

  // Memoized so the O(n) lookup runs only when the list or the selection changes, not on
  // every App render (a progress tick, a drag-over, a hover prefetch) — on a large crate
  // that scan was paid on each of those frequent renders.
  const selected = useMemo(
    () => tracks.find((t) => t.id === selectedId) ?? null,
    [tracks, selectedId],
  )
  // With nothing selected there is no editor reporting picks; the convert-all
  // shortcut then falls back to the Settings defaults.
  if (!selected) resetEditorPicks()
  // Filtering mints a new array per tracks change even when none of the SELECTED
  // tracks changed (a progress tick on another row). Keeping the previous identity in
  // that case is what lets the memoized Editor skip those renders entirely.
  const prevSelectedTracks = useRef<TrackItem[]>([])
  const selectedTracks = useMemo(() => {
    const next = tracks.filter((t) => selectedIdSet.has(t.id))
    if (!sameTracks(prevSelectedTracks.current, next)) prevSelectedTracks.current = next
    return prevSelectedTracks.current
  }, [tracks, selectedIdSet])
  // Every file a selected track goes by, so a row it has in To review stays while it is
  // selected, whichever of them the program's row names.
  useEffect(() => {
    setSelectedPaths(
      selectedTracks.length === 0
        ? NO_SELECTED_PATHS
        : new Set(
            selectedTracks.flatMap((t) =>
              [t.inputPath, t.outputPath ?? [], t.movedFrom ?? []]
                .flat()
                .map((p) => p.normalize('NFC')),
            ),
          ),
    )
  }, [selectedTracks])
  // The floating player (audio element, visibility, follow-selection playback)
  // lives in the hook; App renders the <audio> element and the card.
  const {
    audioRef,
    playerVisible,
    playerTrack,
    unplayable,
    togglePlay,
    playPause,
    replay,
    scrub,
    seek,
    toggleTrack,
    closePlayer,
    releaseFile,
    reclaimFile,
    resumeAt,
    playbackPosition,
  } = usePlayer({
    tracks,
    selected,
    selectedId,
    onListened: markListened,
    onStart: () => stopDecksRef.current(),
    onFailed: (path, how) => {
      const says = UNPLAYABLE_SAYS[how]
      const track = tracksRef.current.find((t) => t.inputPath === path)
      if (track)
        lineStore.announce(
          `${tr(says.title, { title: track.meta.title || track.listLabel })}. ${tr(says.why)}`,
        )
    },
    follows: () => !inPlayerRef.current && !leavingPick.current,
  })
  useEffect(() => {
    const audio = audioRef.current
    return audio ? routeAudio(audio) : undefined
  }, [audioRef])
  releaseFileRef.current = releaseFile
  reclaimFileRef.current = reclaimFile
  playbackPositionRef.current = playbackPosition
  resumeAtRef.current = resumeAt
  const player = useExitPresence(playerVisible && !!playerTrack, PLAYER_LEAVE_MS)
  const shownPlayerTrack = useRef(playerTrack)
  if (playerTrack) shownPlayerTrack.current = playerTrack
  const livePlayerTrack = playerTrack ?? shownPlayerTrack.current
  // While audio plays, the Dock icon's engraved wave animates (macOS only).
  useDockPlayingIndicator(audioRef)

  const requiredFields = useMemo(
    () =>
      requiredFieldsOf({
        requiredFields: settings?.requiredFields,
        importFields: settings?.importFields,
      }),
    [settings?.requiredFields, settings?.importFields],
  )
  // Which library the membership check reads — the conversion destination's (Apple
  // Music or the Engine DJ database), or none for folder/overwrite conversions.
  const librarySource = useMemo(() => librarySourceOf(settings, isMacOS()), [settings])
  // Merges each track's cached spectrum and library verdict onto it (identity-stable
  // via viewCache), driving the quality triage, the list and the editor's library badge.
  const audioPairs = useTrackAudioPairs(tracks)
  const { tracksView, libraryIndex, libraryFailed, libraryError } = useTracksView(
    tracks,
    viewCache,
    librarySource,
    audioPairs,
  )
  // A Music that refused the dump also leaves the index null; only a dump still on its way
  // is worth the editor's wait.
  const libraryLoading = librarySource === 'appleMusic' && !libraryIndex && !libraryFailed
  // Ranked over the whole list, not the filtered view, so hiding a copy behind a filter
  // never turns the one left on screen into the best.
  const { ranks: duplicateRankById, onRowVisible: onDuplicateRowVisible } = useDuplicateRanks(
    tracks,
    audioPairs,
  )
  // One visibility report feeds both: auto-match runs the rows on screen first, and the
  // duplicate ranks only measure groups whose rows have all been shown.
  const seenInAllRef = useRef(new Set<string>())
  const seenSettle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [seenInAll, setSeenInAll] = useState<ReadonlySet<string>>(() => new Set())
  // The rows in view of each track. A playlist that holds a track twice has two rows for it,
  // and the track is on screen while either of them is.
  const rowsOnScreen = useRef(new Map<string, Set<string>>())
  const lookedAt = (): string[] => [
    ...(selectedId ? [selectedId] : []),
    ...rowsOnScreen.current.keys(),
  ]
  const cameIntoView = useRef<string[]>([])
  const seenDwell = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const markSeenInAll = useStableCallback((id: string): void => {
    seenDwell.current.delete(id)
    if (browser.playlist?.id !== ALL_TRACKS_ID || seenInAllRef.current.has(id)) return
    seenInAllRef.current.add(id)
    seenSettle.current ??= setTimeout(() => {
      seenSettle.current = null
      setSeenInAll(new Set(seenInAllRef.current))
    }, SEEN_SETTLE_MS)
  })
  const onListRowVisible = useStableCallback((rowKey: string, visible: boolean): void => {
    const id = trackIdOfKey(rowKey)
    const rows = rowsOnScreen.current.get(id) ?? new Set<string>()
    if (visible) rows.add(rowKey)
    else rows.delete(rowKey)
    if (rows.size > 0) rowsOnScreen.current.set(id, rows)
    else rowsOnScreen.current.delete(id)
    if (!visible && rows.size > 0) return
    if (!visible) {
      clearTimeout(seenDwell.current.get(id))
      seenDwell.current.delete(id)
    }
    onTrackVisible(id, visible)
    onDuplicateRowVisible(id, visible)
    if (visible && cameIntoView.current.push(id) === 1)
      queueMicrotask(() => {
        const came = cameIntoView.current.splice(0)
        prioritizeReads(came)
        readCoversOnScreen(came, lookedAt())
      })
    if (
      visible &&
      browser.playlist?.id === ALL_TRACKS_ID &&
      !seenInAllRef.current.has(id) &&
      !seenDwell.current.has(id)
    )
      seenDwell.current.set(
        id,
        setTimeout(() => markSeenInAll(id), SEEN_DWELL_MS),
      )
  })
  useLibraryCheckFailure(lineStore, libraryFailed, libraryError, librarySource)
  // Similar to lists the starting track and, under it, the tab's collection by sound, in
  // place of the open playlist's entries: the same rows, sort, search and filters apply.
  const { data: similarAll } = useQuery({
    queryKey: ['source-playlist', browser.source, ALL_TRACKS_ID],
    queryFn: readAllTracksOf(browser.source as PlaylistSource),
    enabled: similarTo !== null && browser.source !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const similarCollection = useMemo(
    () =>
      similarTo && similarAll
        ? similarAll.flatMap((e) =>
            e.path && !e.separator
              ? [{ contentId: e.path, path: e.path, title: e.preview?.title ?? '', artist: '' }]
              : [],
          )
        : undefined,
    [similarTo, similarAll],
  )
  const similarStatus = useSimilarStatus()
  const similarRanked = useSimilarTracks(similarTo?.seedPath, similarCollection, SIMILAR_VIEW_LIMIT)
  const similarEntries = useMemo(() => {
    if (!similarTo) return undefined
    const byPath = new Map(
      (similarAll ?? []).flatMap((e) =>
        e.path && !e.separator ? [[e.path.normalize('NFC'), e] as const] : [],
      ),
    )
    const seed = byPath.get(similarTo.seedPath.normalize('NFC')) ?? {
      path: similarTo.seedPath,
      separator: false,
      meta: {},
    }
    return [
      seed,
      ...(similarRanked ?? []).flatMap((t) => byPath.get((t.path ?? '').normalize('NFC')) ?? []),
    ]
  }, [similarTo, similarAll, similarRanked])
  useEffect(() => {
    if (similarEntries && browser.source)
      void openSourcePlaylistStable(similarEntries, browser.source)
  }, [similarEntries, browser.source, openSourcePlaylistStable])
  const listEntries = similarEntries ?? browser.entries
  // The playlist the view stood on went (deleted in the program): the list goes back to the
  // tree, and the view with it.
  useEffect(() => {
    if (!browser.playlist) closeSimilar()
  }, [browser.playlist, closeSimilar])
  // The list narrowed to the open playlist, in its order. Only what the list shows and
  // counts reads it: the Files rows are what is persisted.
  const prevPlaylistScope = useRef<PlaylistScope | null>(null)
  const openSmart = useMemo(
    () =>
      flattenPlaylists(browser.tree ?? []).some(
        (h) => h.node.smart && h.node.id === browser.playlist?.id,
      ),
    [browser.tree, browser.playlist?.id],
  )
  const openFolderRows = useMemo(
    () =>
      flattenPlaylists(browser.tree ?? []).some(
        (h) => h.node.folderRows && h.node.id === browser.playlist?.id,
      ),
    [browser.tree, browser.playlist?.id],
  )
  // An Engine smart list with a Stems rule reads empty: only Engine knows which tracks have
  // stems, so the empty list says that rather than look like a list that lost its tracks.
  const openNeedsStems = useMemo(
    () =>
      flattenPlaylists(browser.tree ?? []).some(
        (h) => h.node.unsupported && h.node.id === browser.playlist?.id,
      ),
    [browser.tree, browser.playlist?.id],
  )
  const repeatsShown = rowsRepeat(
    sourceProgram,
    browser.playlist?.id,
    openSmart || similarTo !== null,
  )
  const playlistScope = useMemo(() => {
    prevPlaylistScope.current =
      browser.playlist && listEntries
        ? playlistView(tracksView, listEntries, prevPlaylistScope.current, {
            repeats: repeatsShown,
          })
        : null
    return prevPlaylistScope.current
  }, [browser.playlist, listEntries, tracksView, repeatsShown])
  const playlistIds = playlistScope?.ids
  const playlistPathOf = playlistScope?.pathOf
  const playlistContentOf = playlistScope?.contentOf
  usePlaylistReadPriority(browser.playlist?.id ?? null, playlistScope?.tracks ?? [], readNext)
  const filesView = useMemo(() => tracksView.filter(inFiles), [tracksView])
  // A source with no playlist applied yet (none picked, or its entries still loading) shows
  // nothing: the working list's rows there read as tracks of that library.
  const scopeRows = useMemo(
    () => playlistScope?.tracks ?? (browser.source ? [] : filesView),
    [playlistScope, browser.source, filesView],
  )
  const scopeTracks = useMemo(() => distinctById(scopeRows), [scopeRows])
  // What the list counts: a side is its songs, never its recording.
  const countedRows = useMemo(
    () => withoutRecordings(scopeRows, listedSides),
    [scopeRows, listedSides],
  )
  const countedTracks = useMemo(
    () => (countedRows === scopeRows ? scopeTracks : distinctById(countedRows)),
    [countedRows, scopeRows, scopeTracks],
  )
  // Keyed by its ids, so a change to any row does not start the sweeps over.
  const recordingKey = useMemo(
    () => [...recordingIds(listedSides, filesView)].join('\n'),
    [listedSides, filesView],
  )
  const recordings = useMemo<ReadonlySet<string>>(
    () => new Set(recordingKey === '' ? [] : recordingKey.split('\n')),
    [recordingKey],
  )
  recordingsRef.current = recordings
  // A recording queued before it was split leaves the queue, and may come back once its songs
  // are gone and it is a track again.
  const sweptAside = useRef(recordings)
  useEffect(() => {
    const before = sweptAside.current
    sweptAside.current = recordings
    forgetAnalysisTracks([...recordings].filter((id) => !before.has(id)))
    unforgetAnalysisTracks(
      tracksRef.current.filter((t) => before.has(t.id) && !recordings.has(t.id)).map((t) => t.id),
    )
  }, [recordings, forgetAnalysisTracks, unforgetAnalysisTracks, tracksRef])
  const pausePlayer = useCallback(() => audioRef.current?.pause(), [audioRef])
  const mix = useMixDecks(pausePlayer, ({ title, why }) =>
    lineStore.announce(`${tr('player.cannotOpen', { title })}. ${tr(UNOPENED_WHY[why])}`),
  )
  const stopDecks = useStableCallback(() => {
    mix.a.pause()
    mix.b.pause()
  })
  stopDecksRef.current = stopDecks
  const loadedA = mix.a.track !== null
  const loadedB = mix.b.track !== null
  const loadedDecks = loadedA || loadedB
  // One mode for the whole app, never saved: Surco opens on the list. A loose file has no
  // library to read its wave and grid from, so the player opens on a DJ program and Files and
  // Music show the list whatever it says. A review and Copias take the window as in Lista:
  // the review's detail lives where the editor does, which the player hides. The player comes
  // back when they close.
  const inPlayer = decksShown && sourceProgram !== null
  const filterActive = filterNarrows(filterSelection)
  // Off whenever the player is entered: loading a track must not reorder a playlist the DJ
  // numbered by hand, so Encaje is something they turn on.
  const [fitOn, setFitOn] = useState(false)
  const [fitMode, setFitMode] = useState<FitMode>('auto')
  const referenceWhich = referenceDeck(fitMode, mix.master, { a: loadedA, b: loadedB })
  const referenceTrack = referenceWhich ? mix[referenceWhich].track : null
  const referencePath = referenceTrack?.path ?? undefined
  const referenceBpm = referenceTrack?.bpm
  const referenceKey = referenceTrack?.key
  const fitReference = useMemo(
    () =>
      referencePath === undefined
        ? null
        : { path: referencePath, bpm: referenceBpm, key: referenceKey },
    [referencePath, referenceBpm, referenceKey],
  )
  const {
    hasAddedDates,
    hasPlays,
    sortBy,
    playsYears: countedYears,
    listedCount,
    filesAway,
    openPlaylistId,
    numberedTracks,
    ownOrderTracks,
    measuringGrid,
    comparesLibraryCopy,
    measuringLibrary,
    cuesOpen,
    batchCuesShown,
  } = listScopeFlags({
    playlistScope,
    pickedSort,
    pickedPlaysYears,
    playYears,
    browser,
    checkedPlaylist,
    scopeRows,
    filesView,
    tracks,
    showListPositions,
    autoAnalyze: settings?.autoAnalyze,
    filterSelection,
    librarySource,
    sourceProgram,
    selectedTracks,
    // Still true on the commit that leaves the player, since the decks empty in an effect after it:
    // read as empty there, Lista never paints one frame ranked by an order it does not offer. Files
    // or Music reached from Copias drop the program a commit before playerMode follows.
    decksLoaded: loadedDecks && playerMode && sourceProgram !== null,
    inPlayer,
  })
  // With Encaje on, the list answers the decks as they fill: fit takes over once, the order the
  // DJ had comes back when both empty or the switch goes off, and an order picked in between stays. A Similar to view lists a
  // ranking of its own, which an order switched under it would scramble.
  const fitActive = fitOn && loadedDecks
  const orderBeforeFit = useRef<Order | null>(null)
  const wasFitActive = useRef(false)
  const takeOverAfterSimilar = useRef(false)
  // The sort the decks last set by themselves. Under the pointer only that one is held back: an order the
  // DJ picks in the header, which sits inside the list pane, must re-sort at once.
  const sortSetByDecks = useRef('')
  // Turning Encaje on is the DJ's own pick, like a column: it sorts at once even though the
  // switch sits inside the list pane, under the pointer. Set only when a deck is there to
  // take the order, so a later first load still counts as the decks'. It lives until the order
  // is applied, which waits for a Similar to view to end.
  const fitSwitchedOn = useRef(false)
  // The first scores to land after that switch are the order the DJ asked for, not a re-sort
  // under the pointer; a deck loaded later brings scores that are held as usual.
  const awaitingFitScores = useRef(false)
  // The order as a name's first click found it, every part of it, so the double-click that
  // click turns out to be leaves the order, and what the decks and the switch hold of it, as it
  // was. The decks' mark goes back only once the order is drawn: under the pointer it would hold
  // the list in the first click's order while the names say the decks' one.
  const sortBeforeNameClick = useRef<{
    sortBy: TrackSort
    sortDir: 'asc' | 'desc'
    setByDecks: string
    awaitingScores: boolean
  } | null>(null)
  const holdSort = useCallback(() => {
    const { sortBy: held, sortDir: heldDir } = store.getState()
    sortBeforeNameClick.current = {
      sortBy: held,
      sortDir: heldDir,
      setByDecks: sortSetByDecks.current,
      awaitingScores: awaitingFitScores.current,
    }
  }, [store])
  const restoreHeldSort = useCallback(() => {
    const held = sortBeforeNameClick.current
    sortBeforeNameClick.current = null
    if (!held) return
    awaitingFitScores.current = held.awaitingScores
    flushSync(() => store.setState({ sortBy: held.sortBy, sortDir: held.sortDir }))
    sortSetByDecks.current = held.setByDecks
  }, [store])
  // The switch as the last click left it, ahead of the render: two clicks in one batch are an on and
  // an off, and only the on has a marker to set.
  const fitOnNow = useRef(false)
  fitOnNow.current = fitOn
  useEffect(() => {
    const { sortBy: current, sortDir: currentDir } = store.getState()
    const { apply, before } = orderOnDecks(
      wasFitActive.current,
      fitActive,
      { sortBy: current, sortDir: currentDir },
      orderBeforeFit.current,
    )
    // The decks emptying under a Similar to view: the order it saved was fit, which the playlist
    // must not get back when the view ends, but the DJ's own from before the decks.
    const saved = sortBeforeSimilar.current
    if (similarTo !== null && saved) {
      const back = orderOnDecks(wasFitActive.current, fitActive, saved, orderBeforeFit.current)
      if (back.apply) sortBeforeSimilar.current = back.apply
    }
    wasFitActive.current = fitActive
    // Under a Similar to view the order seen is the one the view forced; the one the playlist
    // gets back when it ends is what fit must be compared against and give back.
    orderBeforeFit.current =
      apply && similarTo !== null ? (sortBeforeSimilar.current ?? before) : before
    if (apply && similarTo === null) {
      if (!fitSwitchedOn.current) sortSetByDecks.current = `${apply.sortBy}|${apply.sortDir}`
      store.setState(apply)
    }
    // The takeover the decks asked for under a Similar to view waits for it to end, unless the DJ
    // picked another order meanwhile.
    if (apply && similarTo !== null) takeOverAfterSimilar.current = true
    if (!fitActive) {
      takeOverAfterSimilar.current = false
      sortSetByDecks.current = ''
      awaitingFitScores.current = false
    }
    if (takeOverAfterSimilar.current && similarTo === null) {
      takeOverAfterSimilar.current = false
      const held = orderBeforeFit.current
      const untouched = held && held.sortBy === current && held.sortDir === currentDir
      if (untouched) {
        const taken = orderOnDecks(false, true, held, null).apply ?? held
        if (!fitSwitchedOn.current) sortSetByDecks.current = `${taken.sortBy}|${taken.sortDir}`
        store.setState(taken)
      }
    }
    if (!takeOverAfterSimilar.current) fitSwitchedOn.current = false
  }, [fitActive, similarTo, store])
  // Whenever the open playlist's rows change (its arrival after a switch, a row removed
  // from it, a re-read after rekordbox changed it), the selection keeps only rows it shows:
  // the others stay in the collection, and selected they would reach the row menu and
  // the bulk actions unseen.
  useEffect(() => {
    if (!playlistIds) return
    const held = heldSelection.current
    heldSelection.current = null
    const shown = new Set(rowKeys(playlistIds.map((id) => ({ id }))))
    setSelection((current) => {
      const from = held ?? current
      // A copy this list does not hold (the playlist left had the track twice) stands for
      // the track's row here.
      const ids = [...new Set(from.ids.flatMap((id) => shownKeyOf(shown, id) ?? []))]
      const anchor = (from.anchor && shownKeyOf(shown, from.anchor)) ?? ids[ids.length - 1] ?? null
      return !held &&
        ids.length === current.ids.length &&
        ids.every((id, i) => id === current.ids[i]) &&
        anchor === current.anchor
        ? current
        : { ids, anchor }
    })
  }, [playlistIds, setSelection])
  // The playlist's order, so a reorder (or a re-read bringing another order) is a new view:
  // the order held for the selected row would otherwise keep the old one on screen.
  // The order goes into the list's view keys as a hash: a big playlist's ids joined are half a
  // megabyte, and every render a cached query still holds would otherwise keep its own copy.
  const playlistOrder = useMemo(() => (playlistIds ? orderKeyOf(playlistIds) : ''), [playlistIds])
  // The background sweeps work on the open playlist only: the collection keeps every
  // playlist passed through, and sweeping all of it spent Discogs and ffmpeg on sets the
  // user had left. Narrowed from the moment a playlist is picked, before its entries land
  // (nothing is its work yet), so the one left behind does not start more in the meantime.
  // A source with no playlist open shows no rows, so it has no work either.
  const sweepScope = useMemo(() => {
    if (!browser.source)
      return recordings.size === 0 ? inFiles : (t: TrackItem) => inFiles(t) && !recordings.has(t.id)
    const inPlaylist = playlistMembership(browser.playlist ? (listEntries ?? []) : [])
    if (similarEntries || browser.playlist?.id !== ALL_TRACKS_ID) return inPlaylist
    return seenScopeOf(seenInAll, inPlaylist)
  }, [browser.source, browser.playlist, listEntries, similarEntries, seenInAll, recordings])
  useEffect(() => {
    scopeAnalysis(sweepScope)
  }, [sweepScope, scopeAnalysis])
  // What "Revisar metadatos" would read with the rail as it is: the rows shown, which are
  // the open playlist's once they are applied, reviewed in Apple Music for a Music playlist
  // and through the files otherwise.
  const playlistName = browser.playlist?.name ?? null
  const target = useMemo(
    () =>
      reviewTarget({
        source: browser.source,
        playlistName,
        entries: browser.entries,
        playlistTracks: playlistScope ? scopeTracks : null,
        workingCount: countedTracks.length,
      }),
    [browser.source, playlistName, browser.entries, playlistScope, scopeTracks, countedTracks],
  )
  // One rule for the list menu and the palette: something to review in the open target,
  // no conversion writing the same files, and no Similar to view hiding the playlist it reads.
  const canReviewList = target.count > 0 && !batching && similarTo === null
  const openTargetReview = useStableCallback((filter: 'duplicates' | 'incomplete') => {
    const next = reviewOpening(target, filter)
    if (next) setReview(next)
  })
  tracksViewRef.current = tracksView
  settingsRef.current = settings
  // At once in the ref too: undos that waited their turn run one after another with no render in
  // between, and each has to start from what the one before saved.
  const editSettings = useStableCallback((change: (now: Settings) => Partial<Settings>): void => {
    if (!settingsRef.current) return
    const patch = change(settingsRef.current)
    settingsRef.current = { ...settingsRef.current, ...patch }
    saveSettings(patch)
  })
  // Feed the snapshot to the background sweep so it can re-check ownership against each
  // match's canonical metadata (the sweep reads .current at apply time, not at render).
  libraryIndexRef.current = libraryIndex
  useAppleMusicArtwork({
    tracks,
    inScope: sweepScope,
    onScreen: (id) => rowsOnScreen.current.has(id),
    updateTrack,
  })

  const unsavedCues = useUnsavedCueTracks()
  const gridEntries = useMemo(() => {
    return [...(playlistContentOf ?? new Map<string, string>())].filter(
      ([trackId, contentId]) =>
        programOf(contentId) === 'rekordbox' ||
        SAME_CLOCK_FILE.test(playlistPathOf?.get(trackId) ?? '') ||
        (programOf(contentId) === 'traktor' && /\.mp3$/i.test(playlistPathOf?.get(trackId) ?? '')),
    )
  }, [playlistContentOf, playlistPathOf])
  const gridsAsked = useMemo(() => {
    if (measuringGrid) return true
    return batchCuesShown ? new Set([...analyzeAsked, ...selectedIdSet]) : analyzeAsked
  }, [measuringGrid, batchCuesShown, analyzeAsked, selectedIdSet])
  const gridChecks = useGridChecks(gridEntries, gridsAsked)
  const gridCheckOf = gridChecks.checkOfContent
  const libraryCopyVerdicts = useLibraryCopyVerdicts(
    scopeTracks,
    comparesLibraryCopy ? libraryIndex : null,
    measuringLibrary || analyzeAsked,
  )
  const silentEntries = useMemo(
    () => [...(playlistContentOf?.values() ?? [])].filter((id) => programOf(id) === 'rekordbox'),
    [playlistContentOf],
  )
  const cueSilenceOf = useSilentCues(silentEntries, settings?.rekordboxDbPath)
  const gridNoteOf = useMemo(() => {
    if (filterSelection.attention === 'silence')
      return (t: TrackItem) => silenceNotes(t.silentEnds, tr, i18n.language)
    const tolerance = settings?.cueGridTolerance ?? DEFAULT_CUE_GRID_TOLERANCE
    if (filterSelection.attention === 'offGrid')
      return (t: TrackItem) => {
        const contentId = playlistContentOf?.get(t.id)
        return cueNotes(
          t.sourcePreview,
          contentId === undefined ? undefined : cueSilenceOf(contentId),
          tolerance,
          tr,
          i18n.language,
        )
      }
    if (filterSelection.attention !== 'badGrid') return undefined
    return gridNoteReader(
      playlistContentOf,
      gridCheckOf,
      settings?.cueGridTolerance ?? DEFAULT_CUE_GRID_TOLERANCE,
      tr,
      i18n.language,
    )
  }, [
    filterSelection.attention,
    gridCheckOf,
    cueSilenceOf,
    playlistContentOf,
    settings?.cueGridTolerance,
    tr,
    i18n.language,
  ])
  // Told from the checks already held, as the filters are: a row never reads its track for it.
  const otherAudioRowOf = useMemo(
    () => (t: TrackItem) => {
      const contentId = playlistContentOf?.get(t.id)
      return contentId !== undefined && gridCheckOf(contentId)?.kind === 'otherAudio'
    },
    [playlistContentOf, gridCheckOf],
  )
  // The selection reaches the filter only while it filters by it: every click or arrow
  // moves the selection, and rebuilding the facts recounts every filter over the whole list.
  // A picked side is in it by its songs, since its recording is never judged by a filter.
  const filteredSelection = useMemo(() => {
    if (!filterSelection.selection) return null
    const songs = convertTargets(selectedTracks, listedSides, filesView)
    return songs === selectedTracks ? selectedIdSet : new Set(songs.map((t) => t.id))
  }, [filterSelection.selection, selectedTracks, selectedIdSet, listedSides, filesView])
  const awaitingRekordbox = useRekordboxAwaiting()
  // Matched the way the program copies are: by pathKey, so case and Unicode form never hide a row.
  const awaitingKeys = useMemo(
    () => new Set(awaitingRekordbox.paths.map(pathKey)),
    [awaitingRekordbox.paths],
  )
  // Unknown until the menu is first opened, and read as "not running" meanwhile so the
  // open button never flashes dimmed.
  const [rekordboxRunning, setRekordboxRunning] = useState(false)
  const refreshRekordboxRunning = useStableCallback(() => {
    void window.api.dj
      .running('rekordbox')
      .then(setRekordboxRunning)
      .catch(() => setRekordboxRunning(false))
  })
  // The pill counts every unanalysed track Surco added, however long ago, and only All tracks
  // has no age window. Its tree row appears once the track count is read, so the node is made
  // here: the playlist is read by id either way.
  const showAwaitingTracks = useStableCallback(() => {
    goToPlaylist(
      'rekordbox',
      { id: ALL_TRACKS_ID, name: tr('sources.allTracks'), kind: 'playlist', count: 0 },
      [],
    )
    setFilterSelection({ ...EMPTY_FILTER, attention: 'awaitingRekordbox' })
    setSearch('')
  })
  // The player draws the waiting filter as a chip with its ✕, so the tracks open there too and
  // the decks keep playing.
  const canShowAwaiting = browser.sources.includes('rekordbox')
  const openRekordbox = useStableCallback(() => {
    void window.api.dj.openRekordbox()
  })
  const awaitingPill = useMemo(
    () => (
      <RekordboxAwaitingPill
        state={awaitingRekordbox}
        running={rekordboxRunning}
        canOpen={!isWindows()}
        canShow={canShowAwaiting}
        onShow={showAwaitingTracks}
        onOpen={openRekordbox}
        onMenuOpen={refreshRekordboxRunning}
      />
    ),
    [
      awaitingRekordbox,
      rekordboxRunning,
      canShowAwaiting,
      showAwaitingTracks,
      openRekordbox,
      refreshRekordboxRunning,
    ],
  )
  const autoMarks = useAutoMarks()
  const deferredAutoMarks = useDeferredValue(autoMarks)
  const openList = `${browser.source ?? ''}\t${browser.playlist?.id ?? ''}`
  const markBatch = autoMarkBatch?.list === openList ? autoMarkBatch : null
  const batchMarks = markBatch ? deferredAutoMarks : null
  const dropMarkFilter = useStableCallback(() =>
    setFilterSelection({ ...filterSelection, attention: null }),
  )
  useEffect(() => {
    if (autoMarkBatch && autoMarkBatch.list !== openList) dropMarkFilter()
  }, [autoMarkBatch, openList, dropMarkFilter])
  // What the filter asks about a row that the row does not carry: the fields Settings
  // require (the same rule that keeps Convert all off it) and the open playlist's cue drafts.
  const filterFacts = useMemo(
    () =>
      filterFactsOf({
        requiredFields,
        customFields: settings?.customFields ?? [],
        gridTolerance: settings?.cueGridTolerance ?? DEFAULT_CUE_GRID_TOLERANCE,
        contentOf: playlistContentOf,
        unsavedCues,
        gridCheckOf,
        cueSilenceOf,
        gridReviews,
        libraryCopy: libraryCopyVerdicts.verdictOf,
        playedPaths,
        selection: filteredSelection,
        markIds: markBatch?.ids,
        batchMarks,
        awaitingKeys,
      }),
    [
      awaitingKeys,
      gridCheckOf,
      cueSilenceOf,
      gridReviews,
      libraryCopyVerdicts,
      requiredFields,
      settings?.customFields,
      settings?.cueGridTolerance,
      playlistContentOf,
      unsavedCues,
      playedPaths,
      filteredSelection,
      markBatch,
      batchMarks,
    ],
  )
  const filterFactsRef = useRef(filterFacts)
  filterFactsRef.current = filterFacts
  const autoMatchScope = useMemo(
    () => autoMatchScopeOf(sweepScope, deferredSearch, filterSelection, filterFactsRef),
    [sweepScope, deferredSearch, filterSelection],
  )
  useEffect(() => {
    scopeAutoMatch(autoMatchScope)
  }, [autoMatchScope, scopeAutoMatch])
  // A row whose art is not read yet is not known to have none, so the filter leaves it out
  // until it is: picking it reads the art of every row of the list in the background.
  useEffect(() => {
    if (filterSelection.tags === 'noCover') readCoversInBackground(countedTracks.map((t) => t.id))
  }, [filterSelection.tags, countedTracks, readCoversInBackground])
  const qualityTally = useMemo(
    () => qualityCounts(countedTracks, filterFacts),
    [countedTracks, filterFacts],
  )
  const formatTally = useMemo(() => formatBuckets(countedTracks), [countedTracks])
  const filterFacets = useMemo(
    () => facetCounts(countedTracks, filterSelection, filterFacts, qualityTally),
    [countedTracks, filterSelection, filterFacts, qualityTally],
  )
  // The format filter is tied to the crate's contents (unlike the deliberately-sticky
  // Apple Music buckets): once its format is no longer present — the last MP3 removed, or
  // the crate gone single-format — fall back to every format so the user is never stranded
  // on an empty, no-longer-offered refinement. Judged on the whole working list, not the
  // open playlist: a playlist without that format, or one whose rows are still loading,
  // is not the crate losing it, and must not throw the choice away for Tracks too.
  const crateFormats = useMemo(
    () => formatBuckets(withoutRecordings(tracksView, listedSides)),
    [tracksView, listedSides],
  )
  useEffect(() => {
    if (formatFilter && !crateFormats.some((f) => f.format === formatFilter)) {
      setFormatFilter(null)
    }
  }, [crateFormats, formatFilter, setFormatFilter])
  // Same identity guard as selectedTracks above, for the same reason: filtering and
  // sorting mint a new array on every tracks change, so an edit to one row handed the
  // list a fresh reference even when the visible rows were untouched — breaking the memo
  // on TrackList (whose comment claims to survive exactly that) for a render with nothing
  // to show. The rows themselves stay memoized either way; this drops the reconciliation.
  const prevVisibleTracks = useRef<TrackItem[]>([])
  const heldOrder = useRef<{
    view: string
    content: string
    selected: string | null
    fit: ReadonlyMap<string, RowFit> | undefined
    sort: string
  }>({ view: '', content: '', selected: null, fit: undefined, sort: '' })
  // A ref, not state: entering or leaving the list must not re-render App. Leaving only
  // renders when a pick made under the pointer is still waiting for the order to catch up.
  const listHovered = useRef(false)
  const [heldRelease, setHeldRelease] = useState(0)
  const filterKey = filterSessionKey(filterSelection)
  // The reference track's saved and played pairs arrive from reads made further down, so they
  // come back up in state. None of them is waited for: a row gains its score as they arrive, and
  // the order catches up once the pointer is off the list.
  const [readPairs, setReadPairs] = useState<
    { for: string; saved: string[]; played: string[] } | undefined
  >(undefined)
  // The state is set in an effect, one commit after the reference changes: pairs read for the
  // previous reference must not score the new one's rows meanwhile.
  const pairsOfReference = readPairs?.for === referencePath ? readPairs : undefined
  // The rows are walked on the settled scope: a playlist reading row by row must not pay for a
  // pass over every row per batch.
  const settledScope = useDebouncedValue(playlistScope, SOUNDS_SETTLE_MS)
  const fitScores = useFitScores(fitReference, settledScope ?? undefined, pairsOfReference, fitOn)
  const searchedSides = deferredSearch.trim() === '' ? NO_SIDES : listedSides
  const rowMatches = useMemo(
    () => matcherOverSides(searchMatcher(deferredSearch), searchedSides, scopeRows),
    [deferredSearch, searchedSides, scopeRows],
  )
  // Read off its own text, so the list is the same one from render to render while the years are:
  // the plays, and the sort with them, are worked out again only when a year comes or goes.
  const yearsKey = countedYears.join()
  const playsYears = useMemo(() => (yearsKey ? yearsKey.split(',').map(Number) : []), [yearsKey])
  // The plays the list shows and sorts by: all of them, or those of the years picked.
  const shownPlays = useMemo(
    () =>
      playlistScope && playsYears.length > 0
        ? playsInYears(playlistScope.tracks, playlistScope.playsByYearOf, playsYears)
        : playlistScope?.playsOf,
    [playlistScope, playsYears],
  )
  // Filtering and sorting the crate depend on neither the selection nor the pointer, so
  // they run apart from the hold below: picking a row must not pay for sorting every row.
  const {
    rows: sortedTracks,
    separatorBefore: shownSeparators,
    hidesNone,
    filteredCount,
  } = useMemo(() => {
    // Reset the pinned set the moment any filter axis changes, so each filter session
    // starts from the live verdicts; within a session filterWithSticky keeps already-shown
    // rows put even after their verdict flips under the user.
    if (stickyFilter.current !== filterKey) {
      stickyFilter.current = filterKey
      stickyIds.current = new Set()
    }
    // A side is shown for the songs that pass, never for its recording: that one is not converted
    // nor tagged, and would stay among what is left to do for good.
    const judged = filterActive ? countedRows : scopeRows
    const passed = filterWithSticky(judged, filterSelection, stickyIds.current, filterFacts)
    const filtered = filterActive ? withTheirSides(passed, listedSides, scopeRows) : passed
    const shown = new Set(filtered)
    // A Similar to view opened in Matching lists a ranking, not Matching's blocks.
    const inBlocks =
      sourceProgram !== null && browser.playlist?.id === MATCHING_ID && similarTo === null
    const found = inBlocks
      ? blocksWith(scopeRows, playlistScope?.separatorBefore, searchMatcher(deferredSearch), (t) =>
          shown.has(t),
        )
      : {
          rows: filtered.filter(rowMatches),
          separatorBefore: playlistScope?.separatorBefore,
        }
    return {
      // A track shared by two Matching blocks is two rows only where the blocks are drawn. A
      // playlist that holds a track twice lists both copies under any sort, as its program
      // does: the sort is stable, so the copies stay in the order the playlist holds them and
      // the nth row of a track on screen is its nth row in the playlist.
      rows: sortTracks(
        inBlocks && sortBy !== 'import' ? distinctById(found.rows) : found.rows,
        sortBy,
        sortDir,
        playlistScope?.addedOf,
        fitScores,
        shownPlays,
      ),
      separatorBefore: found.separatorBefore,
      hidesNone: passed.length === judged.length,
      // Only the player's head reads it, so Lista pays for no extra pass.
      filteredCount: !inPlayer
        ? undefined
        : inBlocks
          ? distinctById(filtered).length
          : filtered.length,
    }
  }, [
    inPlayer,
    scopeRows,
    countedRows,
    listedSides,
    filterActive,
    filterSelection,
    filterKey,
    filterFacts,
    deferredSearch,
    rowMatches,
    sortBy,
    sortDir,
    sourceProgram,
    browser.playlist?.id,
    similarTo,
    playlistScope?.separatorBefore,
    playlistScope?.addedOf,
    shownPlays,
    fitScores,
  ])
  // Fit is a new question whenever the reference deck holds another track, so the order held for
  // the picked row is let go then too.
  const againstReference =
    sortBy === 'fit' ? `${referencePath}|${referenceBpm}|${referenceKey}` : ''
  const contentKey = `${filterKey}|${deferredSearch}|${openPlaylistId}|${playlistOrder}|${similarTo?.seedId ?? ''}`
  const viewKey = `${contentKey}|${sortBy}|${sortDir}|${yearsKey}|${againstReference}`
  // biome-ignore lint/correctness/useExhaustiveDependencies: heldRelease is the re-run trigger for the pointer leaving the list; the hover itself is read from its ref.
  const heldRows = useMemo(() => {
    // While the same track stays selected under the same view, edits re-sort nothing: the
    // row the user is correcting (or one a background match rewrites) keeps its place, and
    // the list catches up when the user picks another track or changes the sort.
    // Picking another track releases the hold, but not while the pointer is still over the
    // list: a re-sort there slides rows under the cursor, and the second click of a
    // double-click lands on whatever slid into place. The order catches up when it leaves.
    // The open playlist is part of the view: another playlist with the same tracks in its
    // own order must show that order, or its separators land between the wrong rows.
    // Scores landing for fit re-sort even for a row that stays picked, but never under the
    // pointer: the order catches up as it leaves the list.
    const scoresMoved =
      sortBy === 'fit' && fitMovedBesides(heldOrder.current.fit, fitScores, selectedId)
    // A new reference (or its late facts, or the switch to fit it brings) changes the sort but
    // leaves the pointer where the click that loaded it left it: the row under it stays put.
    // Only the Order menu, which has the pointer in the header, re-sorts at once.
    const sortKey = `${sortBy}|${sortDir}`
    // The years are part of the order on screen, though the decks never set one.
    const order = `${sortKey}|${yearsKey}`
    const hold = listHovered.current
      ? heldOrder.current.content === contentKey &&
        (heldOrder.current.sort === order || sortSetByDecks.current === sortKey)
      : heldOrder.current.view === viewKey &&
        heldOrder.current.selected === selectedId &&
        !scoresMoved
    const next = hold ? holdOrder(prevVisibleTracks.current, sortedTracks) : sortedTracks
    if (!hold)
      heldOrder.current = {
        view: viewKey,
        content: contentKey,
        selected: selectedId,
        fit: fitScores,
        // Right after the DJ's own switch, a fit order drawn before any score exists has not been
        // seen yet: the first scores to land are the order they asked for, not a re-sort under the
        // pointer.
        sort: awaitingFitScores.current && sortBy === 'fit' && !fitScores ? '' : order,
      }
    if (!hold && fitScores && sortBy === 'fit') awaitingFitScores.current = false
    if (!sameTracks(prevVisibleTracks.current, next)) prevVisibleTracks.current = next
    return prevVisibleTracks.current
  }, [
    sortedTracks,
    viewKey,
    contentKey,
    selectedId,
    heldRelease,
    sortBy,
    sortDir,
    yearsKey,
    fitScores,
  ])
  // A song picked while a search or a filter held its side open would lose its row as they clear,
  // so the side stays open over it: drawn so in this very render, before the prune below looks for
  // the picked row, and kept so by the effect.
  const pickedSide = selectedId === null ? undefined : sideOfSong(listedSides, selectedId)
  const pickedInFolded = pickedSide?.collapsed ? selectedId : null
  const searchingRows = filterActive || deferredSearch.trim() !== ''
  // After the hold, which compares flat rows, so folding a side never re-sorts the list.
  const {
    rows: visibleRows,
    info: sideInfo,
    dimmed: dimmedSides,
  } = useMemo(
    () =>
      groupSides(heldRows, scopeRows, listedSides, {
        searching: searchingRows,
        picked: pickedInFolded,
      }),
    [heldRows, scopeRows, listedSides, searchingRows, pickedInFolded],
  )
  const foldSide = useStableCallback((recordingId: string, collapsed: boolean): void =>
    changeSide(recordingId, { collapsed }),
  )
  const openedOver =
    searchingRows || pickedInFolded === null ? undefined : sideInfo.get(pickedInFolded)?.within
  useEffect(() => {
    if (openedOver !== undefined) foldSide(openedOver, false)
  }, [openedOver, foldSide])
  const visibleTracks = useMemo(() => distinctById(visibleRows), [visibleRows])
  visibleTracksRef.current = visibleTracks
  // Under a search or a filter an action stops at the rows on screen; a side folded by hand is
  // taken whole, though its songs have no row.
  const narrowedTo = sideInfo.size > 0 && searchingRows ? visibleTracks : null
  // What picked rows come to: a side is its songs, and its recording is never converted, nor
  // from the tab of a program that holds it too.
  const songsFor = useCallback(
    (picked: TrackItem[]): TrackItem[] => {
      const songs = convertTargets(picked, sides, filesView)
      if (songs === picked || narrowedTo === null) return songs
      const asked = new Set([...picked, ...narrowedTo].map((t) => t.id))
      return songs.filter((t) => asked.has(t.id))
    },
    [sides, filesView, narrowedTo],
  )
  const listedTracks = useMemo(
    () => (sideInfo.size === 0 ? visibleTracks : songsFor(visibleTracks)),
    [sideInfo, visibleTracks, songsFor],
  )
  const listedTracksRef = useRef(listedTracks)
  listedTracksRef.current = listedTracks
  // The rows select all and clear all take. A side that a search shows for one of its songs, or
  // with some of them left out, stays behind: it would take along rows that are out of sight.
  const wholeRows = (): TrackItem[] => {
    if (narrowedTo === null) return visibleTracks
    const found = new Set(visibleTracks.filter((t) => !dimmedSides.has(t.id)).map((t) => t.id))
    return visibleTracks.filter(
      (t) =>
        found.has(t.id) &&
        (!sideInfo.get(t.id)?.side ||
          removalTargets([t], listedSides, filesView).every((row) => found.has(row.id))),
    )
  }
  const visibleKeys = useMemo(() => rowKeys(visibleRows), [visibleRows])
  // The display order a Shift-click ranges over, read by the (ref-stable) select callback
  // so a range spans the rows the user actually sees — not the import order, which would
  // sweep in tracks hidden by the active filter, sort or search.
  visibleKeysRef.current = visibleKeys
  // The count is spoken when what the user searches or filters changes, with the number at
  // that moment: loads and analysis moving it afterwards must not interrupt the reader.
  // The open playlist's rows land after its entries; announced before them, the count would
  // stay at the empty list's. Re-reads of a playlist already shown keep it checked.
  const rowsLoaded = showingPlaylist === null || checkedPlaylist === showingPlaylist
  const searchedKey = `${browser.source}|${openPlaylistId}|${rowsLoaded}|${filterKey}|${deferredSearch.trim()}`
  const resultsNow = useRef({ count: 0, narrowed: false })
  resultsNow.current = {
    count: sideInfo.size === 0 ? visibleRows.length : listedTracks.length,
    narrowed: deferredSearch.trim() !== '' || filterActive,
  }
  const [announcedResults, setAnnouncedResults] = useState<{
    count: number
    narrowed: boolean
    key: string
  } | null>(null)
  // The count is read from the ref on purpose: only a new key announces.
  useEffect(() => {
    setAnnouncedResults({ ...resultsNow.current, key: searchedKey })
  }, [searchedKey])
  const outsideFilterIds = useMemo(() => {
    const outside = outsideFilter(visibleTracks, filterSelection, filterFacts)
    const sidesOut = filterActive ? recordings : dimmedSides
    return sidesOut.size === 0 ? outside : new Set([...outside, ...sidesOut])
  }, [visibleTracks, filterSelection, filterFacts, filterActive, recordings, dimmedSides])
  const selectedSongs = useMemo(() => songsFor(selectedTracks), [songsFor, selectedTracks])
  // What an edit or a match of the selection acts on. The tab of a program lists the recording
  // as one more track, with no songs of its own.
  const editedSelection = browser.source === null ? selectedSongs : selectedTracks
  // What a tag typed over several rows is written to and read back from. A side folded among
  // them has no rows for its songs, and its recording is never the one a tag is meant for.
  const editedTracks =
    selectedTracks.length > 1 && editedSelection.length > 1 ? editedSelection : selectedTracks
  const editedIds = useMemo(
    () => (editedTracks === selectedTracks ? selectedIds : editedTracks.map((t) => t.id)),
    [editedTracks, selectedTracks, selectedIds],
  )
  // Find & Replace overwrites text tags across many rows, so it obeys the same rule as the
  // other bulk actions: a deliberate multi-selection when there is one, else the visible
  // (filtered) rows — never the tracks the active filter is hiding. Reactive because the
  // open Find & Replace modal re-previews live as the set changes; the ref twin below
  // feeds the sweeps and stable callbacks that read at call time.
  const bulkTracks = useMemo(
    () => (selectedTracks.length > 1 ? editedSelection : listedTracks),
    [selectedTracks, editedSelection, listedTracks],
  )
  bulkTracksRef.current = bulkTracks
  // The review takes the rows Analyze takes; its two other doors, duplicates and incomplete,
  // name what they look for and keep to the whole playlist.
  const reviewScope = useMemo(
    () =>
      narrowedTarget(
        target,
        target.kind === 'list' ? withoutRecordings(bulkTracks, sides) : bulkTracks,
        target.kind === 'list' ? countedTracks : scopeTracks,
        browser.entries,
      ),
    [target, bulkTracks, sides, countedTracks, scopeTracks, browser.entries],
  )
  const canReviewBulk = canReviewList && reviewScope.count > 0
  const onReviewAll = useStableCallback(() => {
    const next = reviewOpening(reviewScope, 'all')
    if (next) setReview(next)
  })
  // What convert-all runs on. In Tracks the bulk scope; in a library only the picked rows,
  // since a collection is not a list dropped to be converted and a count over the whole
  // playlist read as a warning that it was missing something (06/11).
  const convertTracks = useMemo(
    () => (browser.source === null ? bulkTracks : selectedSongs),
    [browser.source, bulkTracks, selectedSongs],
  )
  convertTracksRef.current = convertTracks
  // Gated over the same scope convert-all runs on: over every loaded track it read "81"
  // behind a filter showing 79. The editor footer reads this same gate for a multi-selection.
  const gate = useMemo(
    () => convertGate(convertTracks, requiredFields, settings?.customFields, libraryIndex),
    [convertTracks, requiredFields, settings?.customFields, libraryIndex],
  )
  const eligibleCount = gate.ready.length
  // The songs the open track stands for, null while it is a track like any other.
  const openSideSongs = useMemo(() => {
    if (!selected) return null
    const picked = [selected]
    const songs = songsFor(picked)
    return songs === picked ? null : songs
  }, [selected, songsFor])
  const openSideGate = useMemo(
    () =>
      openSideSongs &&
      convertGate(openSideSongs, requiredFields, settings?.customFields, libraryIndex),
    [openSideSongs, requiredFields, settings?.customFields, libraryIndex],
  )
  // Drawn as a side only among the DJ's own files: in the tab of a program the recording is one
  // more track, with its cues and its tags to edit.
  const openSide =
    openSideGate && selectedTracks.length === 1 && selectedId !== null
      ? sideOfRecording(listedSides, selectedId)
      : undefined
  // The side has no menu to pick a format or a destination in, and no editor to take back what
  // was picked on the track open before.
  if (openSide) resetEditorPicks()
  const openSideShown = useMemo(
    () => (openSide ? presentSides(listedSides, filesView) : []).find((s) => s.side === openSide),
    [openSide, listedSides, filesView],
  )
  const songSide =
    pickedSide && selected && selectedTracks.length === 1 && sideInfo.get(selected.id)?.within
      ? pickedSide
      : undefined
  const followSide = useStableCallback((what: 'normalize' | 'declick') => {
    if (songSide) onEditorChange({ [what]: sideDial(songSide)[what] })
  })
  const songSideDial = useMemo(
    () =>
      songSide && selected
        ? { own: ownDials(songSide, selected), onFollow: followSide }
        : undefined,
    [songSide, selected, followSide],
  )
  // On the next tick, once the editor for the new selection has mounted and bound the ref.
  const openSearch = (): void => {
    if (resultsFolded) foldResults(false)
    setTimeout(() => searchInputRef.current?.focus(), 0)
  }
  // A side has no results of its own: its record is looked for with its songs picked.
  const searchSongs = (songs: TrackItem[]): void => {
    if (songs.length === 0) return
    setSelection({ ids: songs.map((t) => t.id), anchor: songs[0].id })
    openSearch()
  }
  const findSideRelease = (): void => searchSongs(openSideSongs ?? [])
  const onSearchTrack = useStableCallback((id: string): void => {
    const picked = tracks.filter((t) => t.id === id)
    const songs = browser.source === null ? songsFor(picked) : picked
    if (songs !== picked) {
      searchSongs(songs)
      return
    }
    onSelectTrack(id, {})
    openSearch()
  })
  const canProcessSelected = openSideGate
    ? !batching && openSideGate.ready.length > 0
    : !!selected && canProcessTrack(selected, requiredFields, settings?.customFields)
  // Keyboard / continuous-playback navigation over the visible list (move + scroll paging).
  const {
    moveSelection,
    jumpSelection,
    pageSelection,
    revealSelection,
    scrollToSelected,
    revealSelectedNow,
    onTrackEnded,
  } = useListNavigation({
    visibleKeys,
    selectedId: selectedKey,
    selectedIds: selectedKeySet,
    selectsByTrack: useStableCallback(() => removablePlaylist === null),
    setSelection,
    continuousPlayback,
    closePlayer,
    replay,
    rowEls,
    listScrollRef,
    qualityFilterRef,
    revealRowRef,
  })
  useEffect(() => {
    if (deferredSearch !== '' || !revealOnSearchEmptied.current) return
    revealOnSearchEmptied.current = false
    revealSelectedNow()
  }, [deferredSearch, revealSelectedNow])
  useMediaSession({
    audioRef,
    track: playerVisible ? playerTrack : null,
    moveSelection,
    playPause,
  })
  useEffect(() => {
    const id = pendingRestoredReveal.current
    if (!id) return
    if (selectedKey !== id) {
      pendingRestoredReveal.current = null
      focusSeedId.current = null
      return
    }
    if (!visibleKeys.includes(id)) return
    const focus = focusSeedId.current === id
    focusSeedId.current = null
    pendingRestoredReveal.current = null
    revealSelectedNow()
    if (focus) focusWhenMounted(rowEls.current, id)
  }, [visibleKeys, selectedKey, revealSelectedNow])
  // A search or a filter left from earlier work that hides any of what arrived goes, or the
  // add looks like it did nothing. One every new row matches stays: another version of the
  // tune being searched for lands right beside it. Judged on Tracks, where the files are: on
  // another tab the facts at hand are that tab's. A search can be matched by tags not read
  // yet (a genre), so a file waits for them, but for a second at most: a read off a NAS, or
  // one that stalls, kept the files out of sight, so past that it is judged on what is known
  // of it (its name, and its tags if read). The filter asks about more than a name, so it is
  // judged once every file is read, or after five seconds on what is known (one just dropped
  // is not analysed by then, so a quality filter left on goes; a row still being read misses
  // one on tags or stars). A search or filter the user changes after the drop is a choice
  // made with its files in view, and stays. With no search typed and no filter on there is
  // nothing to judge. The row the add picked was hidden while it was judged (a filter on tags
  // or stars hides a row being read), and nothing scrolled to it: it is once it shows, within
  // the first second. Not later, when the user has moved on in the list, nor when their own
  // change settles it, nor when it showed all along: the list does not move under them.
  useEffect(() => {
    if (arrivals.length === 0 || browser.source !== null || viewOwner.current !== null) return
    const now = Math.max(Date.now(), arrivalsWoke)
    const matches = searchMatcher(search)
    const filterKey = filterSessionKey(filterSelection)
    // Whether a file is in the library is known once the library index has an answer for it,
    // which at launch or off a slow NAS comes after its tags.
    const asksLibrary =
      filterSelection.library === 'inLibrary' || filterSelection.library === 'notInLibrary'
    const unread = (t: TrackItem): boolean =>
      t.loadingMeta || (asksLibrary && t.inLibrary === undefined)
    let searchGoes = false
    let filterGoes = false
    let pickHidden = false
    let pickKept = false
    const judged = new Map<(typeof arrivals)[number], (typeof arrivals)[number] | null>()
    for (const drop of arrivals) {
      const arrived = tracksView.filter((t) => drop.ids.has(t.id))
      const searchKnown = now >= drop.at + ARRIVAL_SEARCH_WAIT_MS
      const filterKnown = now >= drop.at + ARRIVAL_FILTER_WAIT_MS
      const known = arrived.filter((t) => !t.loadingMeta || searchKnown)
      const picked = selectedId !== null && drop.ids.has(selectedId)
      const firstSecond = Date.now() < drop.at + ARRIVAL_SEARCH_WAIT_MS
      let pending = drop.search
      if (pending !== null) {
        if (search !== pending) pending = null
        else if (!known.every(matches)) {
          searchGoes = true
          pickHidden ||= picked
          pending = null
        } else if (known.length === arrived.length) {
          pickKept ||= picked
          pending = null
        }
      }
      let filterPending = drop.filter
      if (filterPending !== null) {
        if (filterKey !== filterPending) filterPending = null
        else if (filterKnown || !arrived.some(unread)) {
          if (!arrived.every((t) => matchesFilter(t, filterSelection, filterFacts))) {
            filterGoes = true
            pickHidden ||= picked && firstSecond
          } else if (
            firstSecond &&
            arrived.some(
              (t) =>
                t.id === selectedId &&
                !matchesFilter({ ...t, loadingMeta: true }, filterSelection, filterFacts),
            )
          )
            pickKept = true
          filterPending = null
        }
      }
      if (pending !== drop.search || filterPending !== drop.filter)
        judged.set(
          drop,
          pending !== null || filterPending !== null
            ? { ...drop, search: pending, filter: filterPending }
            : null,
        )
    }
    if (searchGoes) setSearch('')
    if (filterGoes) setFilterSelection(EMPTY_FILTER)
    if (pickHidden) pendingRestoredReveal.current = selectedKey
    else if (pickKept && selectedKey !== null && visibleKeys.includes(selectedKey))
      revealSelectedNow()
    // By identity on the latest list: a drop recorded since this render is kept as it is.
    if (judged.size > 0)
      setArrivals((prev) =>
        prev.flatMap((drop) => {
          const after = judged.get(drop)
          return after === undefined ? [drop] : after === null ? [] : [after]
        }),
      )
  }, [
    arrivals,
    arrivalsWoke,
    selectedId,
    selectedKey,
    browser.source,
    tracksView,
    visibleKeys,
    search,
    filterSelection,
    filterFacts,
    setSearch,
    setFilterSelection,
    revealSelectedNow,
  ])
  useEffect(() => {
    const now = Math.max(Date.now(), arrivalsWoke)
    let next = Number.POSITIVE_INFINITY
    for (const drop of arrivals) {
      const ends = [
        drop.search !== null ? drop.at + ARRIVAL_SEARCH_WAIT_MS : 0,
        drop.filter !== null ? drop.at + ARRIVAL_FILTER_WAIT_MS : 0,
      ]
      for (const end of ends) if (end > now) next = Math.min(next, end)
    }
    if (next === Number.POSITIVE_INFINITY) return
    const wake = setTimeout(() => setArrivalsWoke(next), next - Date.now())
    return () => clearTimeout(wake)
  }, [arrivals, arrivalsWoke])
  // 1-based position of the selected row within the current view, for the "54/200" pill —
  // so a DJ auditioning a crate one by one sees how far along they are. Null when nothing
  // is selected (or the selection was filtered out of view).
  const selectedPosition = useMemo(() => {
    if (!selectedKey) return null
    const i =
      sideInfo.size === 0
        ? visibleKeys.indexOf(selectedKey)
        : listedTracks.findIndex((t) => t.id === selectedKey)
    return i < 0 ? null : i + 1
  }, [visibleKeys, selectedKey, sideInfo, listedTracks])
  usePruneSelection({
    filterSelection,
    deferredSearch,
    searchSettled: deferredSearch === search,
    source: browser.source,
    playlistIds,
    visibleKeys,
    selection,
    selectedId: selectedKey,
    setSelectionState,
  })
  // One picked row counts as one, a side too; over several, each side counts its songs.
  const countedSelection = useMemo(
    () =>
      sideInfo.size === 0 || selectedKeys.length < 2
        ? selectedKeys
        : selectedSongs.map((t) => t.id),
    [sideInfo, selectedKeys, selectedSongs],
  )
  const wholeCollection =
    similarTo === null &&
    (browser.playlist?.id === ALL_TRACKS_ID ||
      (browser.tree?.some((n) => n.library && n.id === browser.playlist?.id) ?? false))
  // Drives the toolbar auto-match button: how many of its tracks are still worth a probe, so
  // it disables once every one is matched, and changing the filter to reveal unmatched rows
  // re-enables it. The same tracks the press sends.
  const { autoMatchButtonTracks, needsToken, tokenMissing, canProcessAll } = toolbarScopeFlags({
    wholeCollection,
    bulkTracks,
    selectedTracks: editedSelection,
    scopeTracks,
    settings,
    eligibleCount,
    batching,
  })
  const autoMatchable = useMemo(
    () => tracksToAutoMatch(autoMatchButtonTracks).length,
    [autoMatchButtonTracks],
  )
  // The rows of Similar to come from anywhere in the program, not from the playlist left open.
  const scopeName = similarTo === null ? playlistName : null
  const scopeLabelOf = (count: number, selected: boolean): string =>
    bulkScopeLabel(tr, { count, name: scopeName, selected })
  const bulkSelected = bulkTracks !== listedTracks
  // A track twice in the playlist is two rows and one file to work on.
  const bulkCount = useMemo(() => distinctById(bulkTracks).length, [bulkTracks])
  const bulkScope = scopeLabelOf(bulkCount, bulkSelected)
  const matchScope = !wholeCollection
    ? bulkScope
    : autoMatchButtonTracks.length > 0
      ? scopeLabelOf(distinctById(autoMatchButtonTracks).length, true)
      : tr('header.selectToMatch')
  const reviewScopeLabel = scopeLabelOf(reviewScope.count, bulkSelected)
  const batchStripRef = useRef<HTMLDivElement>(null)
  const batchStripRegion = useRef<HTMLElement | null>(null)
  const prevBatching = useRef(batching)
  if (prevBatching.current !== batching) {
    prevBatching.current = batching
    const strip = batchStripRef.current
    batchStripRegion.current = strip?.contains(document.activeElement) ? strip.parentElement : null
  }
  useLayoutEffect(() => {
    const region = batchStripRegion.current
    if (!region) return
    batchStripRegion.current = null
    const target =
      region.querySelector<HTMLElement>(FOCUSABLE.join(', ')) ??
      document.querySelector<HTMLElement>(
        '[data-testid="source-tree"] [data-testid^="source-node-"]',
      ) ??
      document.querySelector<HTMLElement>('[data-testid="track-row"][tabindex="0"]')
    target?.focus()
  })
  // The verb the batch started with, fixed for the whole run: tracks leave the plan as they
  // finish, and the DJ may open another track, either of which would turn an update into
  // "Converting…" halfway through.
  // Read on the render the run starts, not on every idle one: the editor reports its verb in
  // an effect after it renders, so an idle render can still hold the last selection's.
  const batchUpdating = useRef(false)
  const wasBatching = useRef(false)
  if (batching && !wasBatching.current) batchUpdating.current = editorBatchUpdatesRef.current
  wasBatching.current = batching
  const batchStrip = (
    <div ref={batchStripRef} className={FOOTER_BAR}>
      <BatchRun progress={batchProgress} updating={batchUpdating.current} onCancel={cancelBatch} />
    </div>
  )

  // Effective key bindings (defaults + the user's overrides): the single source the
  // palette hints below and the keydown listener (via a ref, since it subscribes once)
  // both read, so a rebind in Settings updates everywhere at once.
  const bindings = useMemo(
    () => resolveBindings(settings?.shortcutOverrides, isMacOS()),
    [settings?.shortcutOverrides],
  )
  const hintFor = useCallback(
    (id: string): string =>
      formatShortcut(id === 'palette' ? ['mod', 'k'] : (bindings.get(id) ?? []), isMacOS()),
    [bindings],
  )

  // Every handler handed to the memoized Toolbar/Editor goes through
  // useStableCallback: one identity for the child's memo, the latest closure for the
  // call — so an inline-style body can still read current state.
  const onAdd = useStableCallback(() => void watchLoad(pickFiles))
  const onSelectAllTracks = useStableCallback(selectAll)
  // The toolbar bulk actions (fill, empty) act on the visible (filtered) rows — never the
  // whole list behind an active filter, and never scoped to the selection: the toolbar mirrors
  // what's on screen, so a click can't touch rows the user filtered out of view. Removing only
  // a few rows is the right-click menu's "Remove from Surco".
  const onFillAll = useStableCallback(() => askFillAll(bulkTracksRef.current))
  const onFindReplace = useStableCallback(overlays.openFindReplace)
  const onAnalyzeAll = useStableCallback(() => {
    setAnalyzeAsked((asked) => new Set([...asked, ...bulkTracksRef.current.map((t) => t.id)]))
    analyzeAllQuality()
  })
  const autoMatchTracks = useStableCallback((targets: TrackItem[]) => {
    allowAutoMatch(targets.map((t) => t.id))
    enqueueAutoMatch(targets)
  })
  const onAutoMatchAll = useStableCallback(() => autoMatchTracks(autoMatchButtonTracks))
  const onOpenExport = useStableCallback(overlays.openExport)
  const onClearAll = useStableCallback(() =>
    emptyTracks(removalTargets(wholeRows(), listedSides, filesView)),
  )
  // The one-click "trash the fakes": collect the flagged rips out of the visible rows and route
  // them through the same trash flow as the right-click menu, so a filter narrows what
  // it deletes and a failure per file is still surfaced. A sweep never takes Music or DJ entries
  // with it, even in the Music tab: it trashes files, and each one keeps its Trash or Undo.
  const onTrashSuspects = useStableCallback(() =>
    askTrash(suspectTracks(listedTracksRef.current), { alwaysAsk: true }),
  )
  // The toolbar/palette "Move the selection to Trash": the same flow as the
  // context menu, over the multi-selection or the single selected row.
  const onTrashSelected = useStableCallback(() =>
    askTrash(shownOnly(editScope(selectedTracks, selected)), {
      musicTab: browser.source === 'appleMusic',
    }),
  )
  const onRemoveSelected = useStableCallback(() =>
    removeTargets(shownOnly(editScope(selectedTracks, selected)), shownSelectedRows()),
  )
  const onOpenPalette = useStableCallback(overlays.openPalette)
  const onOpenSettings = useStableCallback(openSettings)
  // The toolbar's "add a token" fix (shown when auto-match is on but no token is set) opens
  // Settings straight to Search, where the Discogs token lives.
  const onFixToken = useStableCallback(() => openSettings('search'))
  // Toolbar is memoized so a keystroke in a metadata field doesn't re-render it;
  // an inline arrow here would give onActivity a fresh identity every render and
  // defeat that memo just like the other Toolbar handlers above.
  const measureActivityAnchor = useStableCallback(() => {
    const r = document.querySelector('[data-testid="open-activity"]')?.getBoundingClientRect()
    setActivityAnchor(r && { right: r.right, bottom: r.bottom })
  })
  const onToggleActivity = useStableCallback(() => {
    measureActivityAnchor()
    if (activityOpen) closeActivity()
    else setActivityOpen(true)
  })
  const openCopies = (openMusic: boolean, query: string): void => {
    void refreshTrash()
    setCopiesOpen((open) => ({ openMusic, query, key: (open?.key ?? 0) + 1 }))
  }
  // The panel floats over the list, and it covered the message of the view that replaces it.
  const listCovered = review !== null || copiesOpen !== null
  useEffect(() => {
    if (listCovered) setActivityOpen(false)
  }, [listCovered])
  const onOpenTrash = useStableCallback(() => openCopies(true, ''))
  // A track's backup mark (and its menu entry) opens the music files searched to that file.
  const onOpenBackup = useStableCallback((track: TrackItem) =>
    openCopies(true, baseName(track.inputPath)),
  )
  // These three answer why they failed, for Copies to say it where it was pressed.
  const onRestoreFromTrash = useStableCallback(async (entry: TrashEntry) => {
    let failed: string | null = null
    try {
      // Taken before the restore: the folder watcher can read the new length first, and the old
      // one is what tells a trim placed on other audio.
      const row = tracksRef.current.find((tr) => tr.inputPath === entry.originalPath)
      const { restoredTo } = await window.api.trashRestore(entry.id)
      // A row that still points at the restored path describes the file again.
      if (row) {
        await refreshTrackFromDisk(row.id, restoredTo)
        const now = tracksRef.current.find((tr) => tr.id === row.id)
        const patch = restoredBackupPatch(row, now?.duration, entry, now?.durationWithTags)
        if ('trim' in patch) reportTrimReplaced(row.id)
        updateTrack(row.id, patch)
      }
      sayResult(tr('trash.restored', { name: entry.name }), 'done')
    } catch (e) {
      failed = failureOf(e)
    }
    await refreshTrash()
    return failed
  })
  // Rows the review rewrote on disk take the fixed values straight from the outcome, so a
  // later Update does not write the old spelling back over the fix. Rows it did not touch
  // are left alone; the disk read only refreshes the label and the art.
  const onReviewFilesChanged = useStableCallback(
    async (updates: ReviewedFileUpdate[]): Promise<void> => {
      for (const { path, fields } of updates) {
        patchReviewedFields(path, fields)
        for (const row of tracksRef.current.filter((r) => r.inputPath === path))
          await refreshTrackFromDisk(row.id, path)
      }
    },
  )
  const onRemoveFromTrash = useStableCallback(async (entry: TrashEntry) => {
    let failed: string | null = null
    try {
      await window.api.trashRemove(entry.id)
    } catch (e) {
      failed = failureOf(e)
    }
    await refreshTrash()
    return failed
  })
  const onEmptyTrash = useStableCallback(async () => {
    let failed: string | null = null
    try {
      await window.api.trashEmpty()
    } catch (e) {
      failed = failureOf(e)
    }
    // Read after a failure too: one that failed half way did delete some.
    await refreshTrash()
    return failed
  })
  // Applying a release rewrites title/artist/track number across every matched row at
  // once — the widest tag overwrite in the app — so it snapshots first, like the other
  // batch overwrites do. A wrong release (a reissue with a different tracklist, a
  // same-named LP) is otherwise unrecoverable: the file's own tags are already gone.
  const applyMatches = useStableCallback(
    (patches: { id: string; patch: ReleaseMetaPatch }[], provider: SearchProviderId) => {
      for (const p of patches)
        updateTrack(p.id, { ...p.patch, matched: true, matchProvider: provider })
    },
  )
  const onApplyMatches = useStableCallback(
    (patches: { id: string; patch: ReleaseMetaPatch }[], provider: SearchProviderId) => {
      recordTagSnapshot(
        patches.map((p) => p.id),
        { cover: true },
      )
      applyMatches(patches, provider)
    },
  )
  const applySideRelease = useStableCallback(
    (
      files: (TrackItem | undefined)[],
      { release, entries }: Pick<SideRelease, 'release' | 'entries'>,
      apply: typeof applyMatches,
    ): void => {
      const patches = releasePatches(
        files.map((file, i) => ({ file, track: entries[i] ?? undefined })),
        release,
        {
          importFields: importFieldsRef.current,
          genrePresets: genrePresetsRef.current,
          ignoredGenres: ignoredGenresRef.current,
          fullReleaseDate: fullReleaseDateRef.current,
          replaceLowResCover: replaceLowResCoverRef.current,
        },
      )
      if (patches.length === 0) return
      apply(patches, release.provider)
      window.api.recordStat(matchStatKey(release.provider), patches.length)
    },
  )
  // Releases chosen while splitting a side, waiting for the new files to be read: a read that
  // lands later would put the tags of the file back.
  const [splitMatches, setSplitMatches] = useState<
    // The undo of new cuts takes these songs away whole, so their tags are no step of their own.
    { paths: string[]; match: SideRelease; ofRecut?: boolean }[]
  >([])
  // Sides just cut, for the render that has the rows of their songs.
  const [cutSides, setCutSides] = useState<{ recordingId: string; result: SideResult }[]>([])
  const namedBy = (recording: TrackItem): { query: string; artist: string } => ({
    query: sideQuery(recording),
    artist: recording.meta.artist,
  })
  const addSplitTracks = async (recording: TrackItem, result: SideResult): Promise<void> => {
    const { paths, release: match } = result
    // Until they have their release or their search, or they would go out looking for "A1".
    holdAutoMatchPaths(paths)
    if (!match) for (const path of paths) splitSearches.current.set(path, namedBy(recording))
    try {
      await addToWorkingList(paths, recording.id)
    } catch (e) {
      releaseAutoMatchPaths(paths)
      lineStore.fail({
        key: 'cuts-added',
        text: { key: 'notices.cutsNotAdded' },
        ...reasonOf(e, tr),
        testid: 'app-error',
      })
      return
    }
    setCutSides((prev) => [...prev, { recordingId: recording.id, result }])
    if (!match) return
    // The user has said which release these are, and which of them are not on it.
    declineAutoMatch(tracksRef.current.filter((t) => paths.includes(t.inputPath)).map((t) => t.id))
    releaseAutoMatchPaths(paths)
    setSplitMatches((prev) => [...prev, { paths, match }])
  }
  useEffect(() => {
    if (cutSides.length === 0 || !settings) return
    setCutSides((prev) => prev.filter((waiting) => !cutSides.includes(waiting)))
    for (const { recordingId, result } of cutSides) {
      const recording = tracks.find((t) => t.id === recordingId && t.inFiles)
      if (!recording) continue
      const songs = result.paths.map((path, i) => ({
        ...result.ranges[i],
        trackId: tracks.find((t) => t.inputPath === path)?.id ?? '',
      }))
      addSide(newSide(recording, songs, result.cuts, result.release, settings))
      // Split from the start again, the undo of older cuts would bring other songs under it.
      dropFileSteps(recording.inputPath)
    }
  }, [cutSides, tracks, settings, addSide, dropFileSteps])
  // The rows a side counts as its songs: one gone from Files can still show in a playlist.
  const filesNow = (): TrackItem[] => tracksRef.current.filter((t) => t.inFiles)
  const rowNow = (id: string): TrackItem | undefined => tracksRef.current.find((t) => t.id === id)
  // Nothing converts these songs meanwhile, nor starts while one of them is being converted.
  const holdingSongs = async <T,>(ids: string[], work: () => Promise<T>): Promise<T> => {
    if (ids.some((id) => recutting.current.has(id) || isConverting(id)))
      throw errorWithKey('writtenByAnotherJob')
    const mine = new Set(ids)
    recutting.current = new Set([...recutting.current, ...mine])
    try {
      return await work()
    } finally {
      recutting.current = new Set([...recutting.current].filter((id) => !mine.has(id)))
    }
  }
  const isFinished = (song: TrackItem): boolean =>
    isDelivery(song) || finishedFiles.current.has(song.inputPath)
  const writeRecut = useStableCallback(
    (track: TrackItem, side: Side, pieces: SplitPiece[], plan: RecutPiece[]) =>
      holdingSongs(sideIds([side]), async () => {
        const rows = filesNow()
        const songs = presentSongs(side, rows)
        const retire = filesToRetire(plan, side, sides, rows, isFinished)
        if (pieces.length === 0 && retire.length === 0)
          return { paths: [], backups: [], left: [], undo: '' }
        const beside = songs.find((song) => !isFinished(song))?.inputPath ?? null
        try {
          for (const path of retire) await releaseFileRef.current(path)
          return await window.api.resplitSide(track.inputPath, pieces, retire, beside)
        } finally {
          // For the ones still there. One that left is not playing any more.
          for (const path of retire) reclaimFileRef.current(path)
        }
      }),
  )
  type RecutDone = {
    track: TrackItem
    before: Side
    after: Side
    recut: Recut
    // The rows that left the list for it, and where each one was.
    taken: TakenRows
    letGo: () => void
    // Says the undo moved nothing, with a way to try it again.
    offerAgain: (reason: Pick<FailureTold, 'why' | 'detail'>) => void
  }
  const undoFilesOf = (files: FileStep): void =>
    queueUndo(() => {
      metaUndo.undoFiles(files)
      return metaUndo.filesMoving()
    })
  const applyRecut = useStableCallback((track: TrackItem, before: Side, recut: Recut): void => {
    const { result, plan, left, releaseChanged } = recut
    const { ranges, paths, cuts, release } = result
    const recordings = new Set(sides.map(({ recordingId }) => recordingId))
    const keptIds = new Set(plan.flatMap((p) => (p.kind === 'keep' ? [p.trackId] : [])))
    const songs = presentSongs(before, filesNow())
    const kept = songs.filter((song) => keptIds.has(song.id))
    // A song whose file stays where it was is a finished file of the DJ's: it goes on in the
    // list, out of the side.
    const leaving = songs.filter(
      (song) =>
        !keptIds.has(song.id) &&
        !isFinished(song) &&
        !recordings.has(song.id) &&
        !left.includes(song.inputPath),
    )
    const standing = tracksRef.current
    const taken: TakenRows = {
      rows: leaving,
      positions: leaving.map((song) => standing.indexOf(song)),
      seq: ++removalSeq.current,
    }
    recutTaken.current.push(taken)
    const covers = leaving.map((song) => song.coverUrl)
    for (const id of recut.backups) recutBackups.current.add(id)
    const letGo = (): void => {
      for (const id of recut.backups) recutBackups.current.delete(id)
      while (taken.positions.length > 0) forgetPlace(taken, 0)
      recutTaken.current = recutTaken.current.filter((other) => other !== taken)
      dropHeldTracks(leaving.map((song) => song.id))
      listUndoCovers.current = listUndoCovers.current.filter((held) => held !== covers)
      revokeDisplacedCovers(covers, [...tracksRef.current.map((t) => t.coverUrl), ...heldCovers()])
    }
    // One per cut: another side's would take its place, and it is the only way back to these songs.
    const key = `cuts-undo:${taken.seq}`
    let takeBack = (): void => {}
    const dismiss = (): void => {
      takeBack()
      lineStore.settle(key)
    }
    let forgotten = false
    const files: FileStep = {
      side: track.inputPath,
      undo: () => {
        dismiss()
        return undoRecut({ track, before, after, recut, taken, letGo, offerAgain })
      },
      forget: () => {
        forgotten = true
        dismiss()
        letGo()
        void refreshTrash()
      },
    }
    const offerAgain: RecutDone['offerAgain'] = (reason) =>
      lineStore.fail({
        key,
        text: {
          key: 'notices.cutsNotUndone',
          values: { name: track.meta.title || track.listLabel },
        },
        ...reason,
        testid: 'app-error',
        // With its side off the list while it ran, there is nothing to try again on.
        ...(!forgotten && {
          // The undo takes this down once it starts, and it does not while another one runs.
          action: { label: UNDO_LABEL, icon: 'undo', run: () => undoFilesOf(files) },
          onClose: () => dropFileSteps(files.side),
        }),
      })
    listUndoCovers.current.push(covers)
    holdTracks(leaving)
    recordTagSnapshot(
      kept.map((song) => song.id),
      { cover: true, files },
    )

    const was = songPlaces(before.songs.length, before.release)
    const now = songPlaces(ranges.length, release)
    // A record taken off, or another one, moves no song.
    const placed = (song: TrackItem, at: number) => {
      const old = before.songs.findIndex((s) => s.trackId === song.id)
      return release && old !== at ? movedNumber(song, was[old], now[at]) : null
    }
    // By range: the row of a new piece is only made below.
    const entryFor = (song: TrackItem | undefined, at: number): ReleaseTrack | null =>
      (!song || (releaseChanged && !song.handEdited)) && release ? release.entries[at] : null
    const written = plan.flatMap((piece, at) =>
      piece.kind === 'write' ? [{ at, from: songs.find((song) => song.id === piece.from) }] : [],
    )

    removeTracks(
      leaving.map((song) => song.id),
      true,
    )
    // Until they have their release or their search, or they would go out looking for "A1".
    holdAutoMatchPaths(paths)
    const edits = written.flatMap(({ at, from }, i) =>
      from ? [[paths[i], inheritedEdit({ ...from, ...placed(from, at) })] as const] : [],
    )
    seedRestoredEdits(Object.fromEntries(edits))
    if (paths.length > 0) void addPaths(paths)
    const idOfPath = new Map(tracksRef.current.map((t) => [t.inputPath, t.id]))
    const idAt = new Map(written.map(({ at }, i) => [at, idOfPath.get(paths[i]) ?? '']))
    for (const { at, from } of written)
      if (from) updateTrack(idAt.get(at) as string, ownDialsOf(before, from))
    const after: Side = {
      ...before,
      cuts,
      release,
      songs: recutSongs(before, plan, ranges, songs, (at) => idAt.get(at) as string),
    }
    addSide(after, tracksRef.current)

    plan.forEach((piece, at) => {
      const song = piece.kind === 'keep' && kept.find((t) => t.id === piece.trackId)
      if (!song) return
      const entry = entryFor(song, at)
      if (release && entry)
        applySideRelease([song], { release: release.release, entries: [entry] }, applyMatches)
      else {
        const number = placed(song, at)
        if (number) updateTrack(song.id, number)
      }
    })
    if (release) {
      declineAutoMatch([...idAt.values()])
      releaseAutoMatchPaths(paths)
      const entries = written.map(({ at, from }) => entryFor(from, at))
      setSplitMatches((prev) => [...prev, { paths, match: { ...release, entries }, ofRecut: true }])
    } else
      written.forEach(({ from }, i) => {
        // A song cut again keeps its own artist, even one the DJ left empty.
        splitSearches.current.set(
          paths[i],
          from ? { query: from.query, artist: '' } : namedBy(track),
        )
      })
    void refreshTrash()
    const count = plan.filter((piece) => piece.kind !== 'gone').length
    takeBack = raiseUndo(tr('header.batchUpdated', { count }), () => undoFilesOf(files))
  })
  const recutOf = ({ track, side: opened }: SplitSideOpening) => {
    if (!opened) return undefined
    const side = sideOfRecording(sides, opened.recordingId) ?? opened
    return {
      side,
      tracks: presentSongs(side, filesView),
      isFinished,
      write: (pieces: SplitPiece[], plan: RecutPiece[]) => writeRecut(track, side, pieces, plan),
      onRecut: (recut: Recut) => {
        setSplitSide(null)
        // Where the new songs are, as after a split from the start.
        selectSource(null)
        applyRecut(track, side, recut)
      },
    }
  }
  const undoRecut = useStableCallback(
    async ({
      track,
      recut,
      taken,
      letGo,
      offerAgain,
      ...sidesThen
    }: RecutDone): Promise<FilesUndone> => {
      const renamed = (side: Side): Side =>
        startedOver.current.reduce((s, [from, to]) => withRowRenamed([s], from, to)[0], side)
      const before = renamed(sidesThen.before)
      const after = renamed(sidesThen.after)
      const { plan, backups, undo } = recut
      const { paths } = recut.result
      const leaving = taken.rows
      const newIds = after.songs.flatMap((s, at) => (plan[at].kind === 'write' ? [s.trackId] : []))
      const pieceNow = (i: number): TrackItem | undefined => rowNow(newIds[i])
      const isDelivered = (i: number): boolean => {
        // Split in turn, it is a recording, and none is ever deleted.
        if (sideOfRecording(sidesNow.current, newIds[i])) return true
        const row = pieceNow(i)
        if (row) return isFinished(row)
        return leftInMusic.current.has(paths[i]) || finishedFiles.current.has(paths[i])
      }
      try {
        return await holdingSongs([...new Set([...sideIds([before]), ...newIds])], async () => {
          // What Backups holds says which song each copy is. Read first: a copy put back leaves it.
          const pathOf = new Map(
            (backups.length > 0 ? await withinAnswerLimit(window.api.trashList()) : []).map(
              (entry) => [entry.id, entry.originalPath],
            ),
          )
          for (const path of paths) await withinAnswerLimit(releaseFileRef.current(path))
          const keep = paths.filter((_, i) => isDelivered(i))
          const { notRemoved, notRestored } = undo
            ? await window.api.undoResplit(track.inputPath, undo, keep)
            : { notRemoved: [], notRestored: [] }
          const failed = Math.max(notRemoved.length, notRestored.length)
          const failure = { key: 'musicReview.done.undoFailed', values: { count: failed } }
          const at = piecesLeft(paths, notRemoved)
          const nothingMoved =
            failed > 0 &&
            notRestored.length === backups.length &&
            at.size === paths.length &&
            [...at].every(([from, to]) => from === to)
          // With only finished songs and no file to put back, the side alone goes back.
          if (nothingMoved && (backups.length > 0 || keep.length < paths.length)) {
            offerAgain({ why: failure })
            return 'none'
          }
          if (failed > 0)
            lineStore.fail({ key: `cuts-left:${taken.seq}`, text: failure, testid: 'app-error' })

          const gone = paths.flatMap((path, i) => {
            const row = pieceNow(i)
            const now = at.get(path)
            if (!row || isDelivered(i)) return []
            if (now === undefined) return [row.id]
            if (now !== path)
              updateTrack(row.id, { inputPath: now, fileName: parseFileName(now).fileName })
            return []
          })
          removeTracks(gone, true)
          const deleted = new Set(newIds.filter((_, i) => !at.has(paths[i]) && !isDelivered(i)))
          pruneRemovals((t) => deleted.has(t.id))
          // What waited for the new songs to be read would land on the old ones at their paths.
          const isOurs = (path: string): boolean => paths.includes(path)
          setSplitMatches((prev) => prev.filter((m) => !(m.ofRecut && m.paths.some(isOurs))))
          for (const path of paths) splitSearches.current.delete(path)
          dropRestoredEdits(paths)
          // A song with no copy had no file to set aside, and is as it was.
          const missing = new Set(notRestored.map((id) => pathOf.get(id)))
          const unknown = backups.some((id) => !pathOf.has(id))
          const aside = new Set(backups.map((id) => pathOf.get(id)))
          const back = leaving.filter(
            ({ inputPath }) =>
              notRestored.length === 0 ||
              (!missing.has(inputPath) && (aside.has(inputPath) || !unknown)),
          )
          const backIds = new Set(back.map((song) => song.id))
          const replaced = new Set(leaving.map((song) => song.id))

          // The dials the side was given since stay, and reach the songs that come back to it.
          const live = sideOfRecording(sidesNow.current, before.recordingId) ?? after
          const { declick, volume, each, collapsed } = live
          const dials = { ...before, declick, volume, each, collapsed }
          const returning = [
            ...back.map((song) => heldTrack(song.id) ?? song),
            ...tracksRef.current.filter((t) => !live.songs.some((s) => s.trackId === t.id)),
          ]
          for (const { id, patch } of restamp(before, dials, returning)) updateTrack(id, patch)
          unforgetAnalysisTracks([...backIds])
          for (const [i, song] of [...leaving.entries()].reverse())
            if (!backIds.has(song.id)) forgetPlace(taken, i)
          putBack(back, taken)
          taken.positions = []
          void seedCachedAnalyses(
            queryClient,
            back.map((song) => song.inputPath),
          )
          const isBack = (id: string): boolean => !replaced.has(id) || backIds.has(id)
          addSide({ ...dials, songs: undoneSongs(before, live, plan, isBack) }, tracksRef.current)
          letGo()
          void refreshTrash()
          return failed > 0 ? 'some' : 'all'
        })
      } catch (e) {
        offerAgain(reasonOf(e, tr))
        return 'none'
      } finally {
        for (const path of paths) reclaimFileRef.current(path)
      }
    },
  )
  // The search the results column opens on: the record the recording names, and none when it
  // names none. Given to each track as soon as it is read, before it looks for its own name,
  // with the artist of the recording: a song with none cannot be converted.
  const seedSplitSearch = useStableCallback((read: TrackItem[]): void => {
    for (const { id, inputPath, queryTyped, meta } of read) {
      const named = splitSearches.current.get(inputPath)
      splitSearches.current.delete(inputPath)
      if (!named) continue
      if (!queryTyped) updateTrack(id, { query: named.query })
      if (named.artist && !meta.artist) updateTrack(id, { meta: { ...meta, artist: named.artist } })
    }
    releaseAutoMatchPaths(read.map((t) => t.inputPath))
    if (browser.source === null && settings?.autoMatch && autoMatchAvailable(settings)) {
      const ids = new Set(read.map((t) => t.id))
      enqueueAutoMatch(
        tracksRef.current.filter((t) => ids.has(t.id)),
        true,
      )
    }
  })
  useEffect(() => {
    if (splitSearches.current.size === 0) return
    const read = tracks.filter((t) => !t.loadingMeta && splitSearches.current.has(t.inputPath))
    if (read.length > 0) seedSplitSearch(read)
  }, [tracks, seedSplitSearch])
  useEffect(() => {
    const read = splitMatches.filter(
      ({ paths }) => !tracks.some((t) => t.loadingMeta && paths.includes(t.inputPath)),
    )
    if (read.length === 0) return
    setSplitMatches((prev) => prev.filter((waiting) => !read.includes(waiting)))
    for (const { paths, match, ofRecut } of read) {
      const files = paths.map((path) => tracks.find((t) => t.inputPath === path))
      applySideRelease(files, match, ofRecut ? applyMatches : onApplyMatches)
    }
  }, [tracks, splitMatches, applySideRelease, applyMatches, onApplyMatches])
  // The editor's done menu over a selection: a deliberate "convert again", so done tracks
  // are in — the plain batch gate skipped them and the menu converted nothing (06/11).
  const onProcessAllSelected = useStableCallback(() =>
    askConvertAll(
      selectedTracks,
      editorFormatRef.current ?? undefined,
      editorNormalizeRef.current ?? undefined,
      editorDestinationPickRef.current ?? undefined,
      editorDeclickRef.current ?? undefined,
      true,
    ),
  )
  const onProcessSideAgain = useStableCallback(
    (format?: FormatSetting, destination?: Destination) =>
      askConvertAll(selectedTracks, format, undefined, destination, undefined, true),
  )
  const onAddAllSelectedToAppleMusic = useStableCallback(
    () => void addAllToAppleMusic(selectedSongs.map((t) => t.id)),
  )
  // The user's one-patch-for-many tag write (the multi-select form, paste).
  const editTracksMeta = useStableCallback((ids: string[], patch: Partial<TrackMetadata>) => {
    markHandEdited(ids.map((id) => ({ id, meta: patch })))
    updateTracksMeta(ids, patch)
  })
  const onChangeAllMeta = useStableCallback(
    (patch: Partial<TrackMetadata>, opts?: { group?: string }) => {
      recordTagSnapshot(editedIds, opts)
      editTracksMeta(editedIds, patch)
    },
  )
  const onChangeSelection = useStableCallback((patch: Partial<TrackItem>) =>
    patchTracks(editedIds, patch),
  )
  // The multi-select "clear everything" flag pass: mark each cleared track so a
  // convert wipes its cover and rating, not just the text fields — and its own
  // foreign tags, which differ per track so a flat patchTracks patch can't carry them.
  const onClearExtras = useStableCallback((ids: string[]) => clearExtrasTracks(ids))
  const {
    onCopyMeta,
    onPasteMeta,
    onPasteMetaAll,
    onCopyPath,
    onApplyCoverAll,
    onRemoveCoverAll,
    onCopyFilename,
  } = useMetadataClipboard({
    copiedMeta,
    setCopiedMeta,
    tracksRef,
    selectedIds: editedIds,
    selected,
    filenameFormat,
    customFields,
    recordMetaUndo: recordTagSnapshot,
    updateTracksMeta: editTracksMeta,
    patchTracks,
    offerUndo: raiseTagUndo,
  })
  const onCopySelectedMeta = useStableCallback(() => {
    if (selected) onCopyMeta(selected)
  })
  const onPasteSelectedMeta = useStableCallback(() => {
    // The editor stays on the selection when the search hides all of it, so the paste then
    // goes to every row the editor shows and counts.
    const scope = editScope(editedTracks, selected)
    const shown = shownOnly(scope)
    const targets = shown.length > 0 ? shown : scope
    if (targets.length > 1) onPasteMetaAll(targets.map((t) => t.id))
    else if (targets.length === 1) onPasteMeta(targets[0])
  })
  const onPasteMetaMenu = useStableCallback((track: TrackItem) => {
    const picked = menuTargets(track.id)
    const targets = picked.length > 1 && browser.source === null ? songsFor(picked) : picked
    if (targets.length > 1) onPasteMetaAll(targets.map((t) => t.id))
    else onPasteMeta(track)
  })
  // Stable like the other editor props: an inline arrow is a new identity per render,
  // which would re-render the memoized Editor per keystroke.
  const onResultsResizeStart = useStableCallback((e: React.PointerEvent) =>
    columns.startResize('results', e),
  )
  const onResultsFit = useStableCallback((deficit: number) => columns.fit('results', deficit))

  // The footer's convert of a selection: the same bulk scope and editor settings the palette
  // command uses, so pressing the button and running the command cannot diverge.
  const onConvertAllTracks = useStableCallback(() =>
    askConvertAll(
      convertTracksRef.current,
      editorFormatRef.current ?? undefined,
      editorNormalizeRef.current ?? undefined,
      editorDestinationPickRef.current ?? undefined,
      editorDeclickRef.current ?? undefined,
    ),
  )

  // The run summary's failure count, made into a way into the rows it counts. Starts from
  // EMPTY_FILTER rather than the live selection so the failures can't come back empty
  // behind a quality or format filter the user left on from earlier work — the click has
  // to show what it promises. Search is cleared for the same reason.
  const countPresses = useRef(0)
  // The list a press led to while its program is still being read again: Music's is opened as
  // it was last read, and by the end of that read it may hold none of the rows.
  const countLanding = useRef<{
    summary: BatchSummary
    outcome: LeftOutcome
    ids: ReadonlySet<string>
    at: [PlaylistSource | null, number]
    // Activity was opened for it, or the DJ has gone on to something else.
    over: boolean
  } | null>(null)
  useEffect(() => {
    const goOn = (): void => {
      if (countLanding.current) countLanding.current.over = true
    }
    const signs = ['pointerdown', 'click', 'keydown'] as const
    for (const sign of signs) window.addEventListener(sign, goOn, true)
    return () => {
      for (const sign of signs) window.removeEventListener(sign, goOn, true)
    }
  }, [])
  const landedHere = useStableCallback((): boolean => {
    const at = countLanding.current?.at
    return at?.[0] === viewOwner.current && at?.[1] === playlistPicks.current
  })
  const showRunInActivity = useStableCallback((summary: BatchSummary) => {
    const kept = runRows.current.get(summary)
    const id =
      kept && activityStore.getRows().some((r) => r.id === kept) ? kept : reportRun(summary)
    measureActivityAnchor()
    clearMaximizedSection()
    setActivityOpen(true)
    setVisitedActivity((was) => ({ id, count: (was?.count ?? 0) + 1 }))
  })
  // Seconds may have gone by since the press. Unless the DJ is still there waiting for it, nothing
  // opens, not even later: the count stays in the line to be pressed again.
  const leaveLandingForActivity = useStableCallback(() => {
    const landing = countLanding.current
    if (!landing || landing.over) return
    landing.over = true
    if (
      filterSessionKey(filterSelection) !==
        filterSessionKey({ ...EMPTY_FILTER, ...COUNT_FILTER[landing.outcome] }) ||
      overlayOpen ||
      maximized !== null ||
      ownsKeystroke(document.activeElement)
    )
      return
    setFilterSelection(EMPTY_FILTER)
    showRunInActivity(landing.summary)
  })
  // Said in the line, it would take the place of the count the DJ is there for.
  const goneUnderCount = useStableCallback((): boolean => {
    if (!landedHere()) return false
    leaveLandingForActivity()
    countLanding.current = null
    return true
  })
  const showLeftOut = useStableCallback(async (outcome: LeftOutcome, summary: BatchSummary) => {
    const { list, leftOut } = summary
    const filter = { ...EMPTY_FILTER, ...COUNT_FILTER[outcome] }
    const ids = new Set(leftOut.flatMap((t) => (t.outcome === outcome ? [t.id] : [])))
    const press = ++countPresses.current
    const at = [viewOwner.current, playlistPicks.current]
    const place = await countPlace({
      left: (t: TrackItem) => ids.has(t.id) && matchesFilter(t, filter),
      // A recording that was split has no row under a filter: its songs do.
      here: countedTracks,
      began: async () => {
        if (!list) return withoutRecordings(tracksRef.current.filter(inFiles), sides)
        const reading = browser.readList(list.source, list.playlist.id)
        return playlistView(tracksRef.current, await withinAnswerLimit(reading)).tracks
      },
    })
    // The DJ went elsewhere or pressed again while a library answered.
    const now = [viewOwner.current, playlistPicks.current]
    if (press !== countPresses.current || at.some((was, i) => was !== now[i])) return
    // One still waiting for its library would take the DJ away from here once it is read.
    setRevealing(null)
    setRevealingTrack(null)
    countLanding.current = null
    // The result a review is writing stays in front, and Activity opens over it.
    if (place === 'activity' || (review !== null && reviewApplying.current)) {
      showRunInActivity(summary)
      return
    }
    // Before its section closes, or it would give back the list it began over in place of this.
    endReviewRun()
    setCopiesOpen(null)
    closeReviewForPick()
    clearMaximizedSection()
    if (place === 'began') {
      if (list) {
        const { id, name, folders } = list.playlist
        goToPlaylist(list.source, { id, name, kind: 'playlist', count: 0 }, folders)
      } else selectSource(null)
    }
    setFilterSelection(filter)
    setSearch('')
    // Asked for after the files were added, it stays though it hides them. In a library it hides
    // none, and they still wait for the search that Tracks was left with.
    if (viewOwner.current === null) setArrivals([])
    if (place === 'began' || browser.entriesFetching || browser.treeFetching)
      countLanding.current = {
        summary,
        outcome,
        ids,
        at: [viewOwner.current, playlistPicks.current],
        over: false,
      }
  })

  // Stable like the other editor props so a search keystroke doesn't re-render the
  // memoized Editor: records which tracks' field has focus for the sweep's edit guard.
  const onFieldFocusChange = useStableCallback((ids: readonly string[]) => {
    editingRef.current = ids
  })

  const onChangeTracksPlaylists = useStableCallback(
    (patches: ({ id: string } & PlaylistsEdit)[]) => {
      for (const { id, ...edit } of patches) patchTracks([id], edit)
    },
  )

  const onEditorChange = useStableCallback((patch: Partial<TrackItem>) => {
    if (!selected) return
    if (patch.matched) allowAutoMatch([selected.id])
    // A patch that sets the match flags is a release applied or a clear, never a retag.
    const automatic = 'matched' in patch || patch.copyFilled || patch.appleMusicFilled
    if (patch.meta && !automatic) markHandEdited([{ id: selected.id, meta: patch.meta }])
    updateTrack(selected.id, patch)
  })
  // Converting a single track is the donate nudge's moment of value, so every entry
  // point to it must run through here — the Editor's convert button and the
  // process-current command/shortcut alike — or the same action nudges from one and
  // stays silent from the other. It is also the single funnel that confirms an in-place
  // overwrite, so a single convert asks the same question a batch does regardless of the
  // entry point (button or ⌘⏎), and never fires straight into an irreversible write.
  const convertSelected = useStableCallback(
    (
      id: string,
      format?: FormatSetting,
      normalize?: NormalizeConfig,
      // Only what the run must do whatever the editor's menu says; without it, that menu's.
      asked?: Destination,
      declick?: DeclickConfig,
      // Runs the moment the conversion actually starts — immediately when it fires straight
      // through, or on confirm when an in-place overwrite asks first. process-current uses it
      // to advance the selection only once the run commits, so a cancelled confirm doesn't
      // step past the track and the advance never lands behind the open dialog.
      onStarted?: () => void,
    ) => {
      const picked = tracksRef.current.filter((t) => t.id === id)
      if (songsFor(picked) !== picked) {
        // The menu starts from where the recording's own file goes, which says nothing of its
        // songs, so only a pick by hand counts, as in a batch.
        askConvertAll(
          picked,
          format,
          normalize,
          asked ?? editorDestinationPickRef.current ?? undefined,
          declick,
          false,
          onStarted,
        )
        return
      }
      const destination = asked ?? editorDestinationRef.current ?? undefined
      askConvertOne(
        (lossyReplaceConfirmed) => {
          onStarted?.()
          void processOne(
            id,
            format,
            normalize,
            undefined,
            destination,
            declick,
            undefined,
            lossyReplaceConfirmed,
          ).then((outcome) => {
            if (outcome === 'converted') void maybeShowDonateNudge()
          })
        },
        {
          destination,
          track: picked[0],
          format,
          normalize,
          declick,
        },
      )
    },
  )
  const onCancelSelected = useStableCallback(() => {
    if (selected) cancelOne(selected.id)
  })
  const onProcessSelected = useStableCallback(
    (_format?: OutputFormat, onStarted?: () => void, destination?: Destination) => {
      if (selected)
        void convertSelected(
          selected.id,
          editorFormatRef.current ?? undefined,
          editorNormalizeRef.current ?? undefined,
          destination,
          editorDeclickRef.current ?? undefined,
          onStarted,
        )
    },
  )
  const onAddSelectedToAppleMusic = useStableCallback(() => {
    if (selected) void addTrackToAppleMusic(selected.id)
  })
  const onCleanUp = useStableCallback((offer: CleanupOffer) => {
    if (selected) void askCleanUp(selected, offer)
  })
  const onShowLoudnessHelp = useStableCallback(overlays.openLoudnessHelp)
  const onToggleClearList = useStableCallback(() =>
    saveSettings({ clearListAfterConvert: !(settings?.clearListAfterConvert ?? false) }),
  )
  const onCueJumpBars = useStableCallback((cueJumpBars: CueJumpBars) =>
    saveSettings({ cueJumpBars }),
  )
  const onCueSaveThen = useStableCallback((cueSaveThen: CueSaveThen) =>
    saveSettings({ cueSaveThen }),
  )
  const onLibraryCopyAction = useStableCallback((libraryCopyAction: LibraryCopyAction) =>
    saveSettings({ libraryCopyAction }),
  )
  // Here and not in the editor, which is remounted on every track switch and would forget
  // that a copy was only to be retagged.
  const [libraryCopyPicks, setLibraryCopyPicks] = useState<TrackPicks>({})
  const onLibraryCopyPick = useStableCallback((key: string, pick: TrackPick | undefined) =>
    setLibraryCopyPicks((picks) => withTrackPick(picks, key, pick)),
  )
  const onUpdateLibraryCopy = useStableCallback((copy: LibraryCopyRef) => {
    if (selected) void updateLibraryCopy(selected.id, copy)
  })
  // ⌘⏎ reads the editor's library action at run time, like the split-button picks.
  const editorLibraryRunRef = useRef<((onStarted?: () => void) => void) | null>(null)
  const onLibraryRunChange = useStableCallback((run: ((onStarted?: () => void) => void) | null) => {
    editorLibraryRunRef.current = run
  })
  // The row menu's convert is the editor's button for the rows the menu acts on, without the
  // step to the next track that ⌘⏎ takes. A right-click outside the selection opens that row
  // in the editor, so one target is always the editor's track and its library action holds.
  const convertFromMenu = useStableCallback((track: TrackItem) => {
    const targets = menuTargets(track.id)
    if (targets.length > 1) {
      askConvertAll(
        targets,
        editorFormatRef.current ?? undefined,
        editorNormalizeRef.current ?? undefined,
        editorDestinationPickRef.current ?? undefined,
        editorDeclickRef.current ?? undefined,
      )
      return
    }
    if (editorLibraryRunRef.current) {
      editorLibraryRunRef.current()
      return
    }
    convertSelected(
      track.id,
      editorFormatRef.current ?? undefined,
      editorNormalizeRef.current ?? undefined,
      undefined,
      editorDeclickRef.current ?? undefined,
    )
  })
  const onCueStepTrack = useStableCallback(() => moveSelection(1))
  const onCueQuantize = useStableCallback((cueQuantize: CueQuantize) =>
    saveSettings({ cueQuantize }),
  )
  const onCueGridMagnet = useStableCallback((cueGridMagnet: boolean) =>
    saveSettings({ cueGridMagnet }),
  )
  const onCueFlow = useStableCallback((activeCueFlow: string) => saveSettings({ activeCueFlow }))
  const autoMarkCues = useStableCallback(
    (contentIds: string[]) => void autoMarkTracks(queryClient, contentIds),
  )
  const onOpenRename = useStableCallback(overlays.openRename)
  // A side opens on the cuts it has. One whose songs have all left is a track again, and is cut
  // from the start. In the tab of a program too, though its list draws no sides.
  const splitOrRecut = (track: TrackItem | null): void => {
    const side = track?.inFiles ? sideOfRecording(sides, track.id) : undefined
    openSplitSide(track, side && presentSongs(side, filesView).length > 0 ? side : undefined)
  }
  const onSplitSide = useStableCallback(() => splitOrRecut(selected))
  const onRecutSide = useStableCallback(() => openSplitSide(selected, openSide))
  // How the last trim or rename over a selection ended, said under its button.
  type BulkDone = {
    forIds: string
    text: string
    undo?: () => void
    // What the batch set on each track: Deshacer only clears a trim that is still this one.
    trims?: Map<string, TrimRange>
    // When its step was taken.
    at?: number
    // Takes its step off ⌘Z, for the one that carries on from it.
    drop?: () => void
    empty?: boolean
  }
  // One for each section: renaming the selection must not take the trim's Deshacer away.
  const [bulkDone, setBulkDone] = useState<{ trim?: BulkDone; output?: BulkDone }>({})
  const bulkDoneNow = useRef(bulkDone)
  bulkDoneNow.current = bulkDone
  const trimIntact = (id: string, trim: TrimRange, list: TrackItem[]): boolean => {
    const now = list.find((t) => t.id === id)?.trim
    return now?.startSec === trim.startSec && now?.endSec === trim.endSec
  }
  const trimsIntact = (trims: Map<string, TrimRange> | undefined, list = tracks): boolean =>
    [...(trims ?? [])].every(([id, trim]) => trimIntact(id, trim, list))
  const shownBulk = (done: BulkDone | undefined) =>
    done && done.forIds === selectedIds.join('\n') && trimsIntact(done.trims)
      ? { text: done.text, onUndo: done.undo, empty: done.empty }
      : undefined
  // One of the two says it: back on the selection the bar trimmed, its section has the line.
  const trimSaid = useRef<(() => void) | undefined>(undefined)
  const trimDone = shownBulk(bulkDone.trim)
  const trimDoneText = trimDone?.text
  useEffect(() => {
    if (!trimDoneText || !bulkSectionShown('trim-multi')) return
    trimSaid.current?.()
    trimSaid.current = undefined
  }, [trimDoneText])
  const selectionNow = useRef('')
  selectionNow.current = selectedIds.join('\n')
  // Rebuilds file names from the Settings pattern over the whole selection when there
  // is one (djotas's flow: retag a crate, then stamp every name at once), else the
  // selected track alone. Over several tracks the File name section that shows a single
  // rename is hidden, so a line under the button says how many were renamed.
  const onRegenerateName = useStableCallback(() => {
    const targets = editScope(editedTracks, selected)
    const patches = outputNamePatches(
      settings?.filenameFormat ?? '{artist} - {title}',
      targets.map((t) => ({
        ...t,
        meta: withCachedQualityTag(
          effectiveMeta(t, settings?.customFields ?? []),
          t,
          queryClient,
          settings?.importFields,
        ),
      })),
    )
    for (const p of patches) updateTrack(p.id, { outputName: p.outputName })
    const text = tr('notices.regeneratedNames', { count: patches.length })
    // One track shows its new name; with nothing to change, the press would seem dead.
    if (targets.length === 1 && patches.length === 0) sayResult(text)
    if (targets.length > 1) {
      if (!bulkSectionShown('output-multi')) sayResult(text, patches.length > 0 ? 'done' : 'plain')
      const output = { forIds: selectedIds.join('\n'), text }
      setBulkDone((done) => ({ ...done, output }))
      reportActivity({
        kind: 'batch',
        labelKey: 'notices.regeneratedNames',
        labelParams: { count: patches.length },
      })
    }
  })
  const [trimming, setTrimming] = useState<{ done: number; total: number } | null>(null)
  // Counts the presses of Stop: a detection goes on only while it is the count it began with.
  const trimStops = useRef(0)
  // The detections under way. They share one pill and its Stop, so one that ends first goes on
  // counting until the others do and the progress never goes back.
  const trimRuns = useRef<{ done: number; total: number }[]>([])
  const countTrims = (): void => {
    const runs = trimRuns.current
    if (runs.every(({ done, total }) => done === total)) trimRuns.current = []
    const sum = (of: 'done' | 'total') => trimRuns.current.reduce((all, run) => all + run[of], 0)
    setTrimming(trimRuns.current.length > 0 ? { done: sum('done'), total: sum('total') } : null)
  }
  const stopTrim = useStableCallback(() => {
    trimStops.current += 1
    trimRuns.current = []
    countTrims()
  })
  // Runs the trim section's silence detection over the whole selection and stages
  // each track's suggestion in one press — the same "detect, then the user
  // confirmed seconds are what converts" contract, just confirmed in bulk. Tracks
  // with a trim already staged are left alone: a hand-adjusted cut must never be
  // clobbered by a re-detection. Waveforms decode through the same query cache the
  // strips use (and main's analysis limiter paces), sequentially so a big selection
  // doesn't starve the analyses the visible editor is waiting on.
  const onTrimDetected = useStableCallback(async () => {
    const scope = editScope(editedTracks, selected)
    const targets = scope.filter((t) => !t.trim)
    if (targets.length === 0) return
    const forIds = selectedIds.join('\n')
    const stopsBefore = trimStops.current
    const stopped = () => trimStops.current !== stopsBefore
    const run = { done: 0, total: targets.length }
    if (targets.length > 1) {
      trimRuns.current.push(run)
      countTrims()
    }
    // The ids this sweep actually cut, so its summary can offer one way back: detection
    // only suggests, and on a crate of vinyl rips (long surface-noise intros are exactly
    // what the -60 dB threshold exists for) a wrong batch would otherwise mean opening
    // every bad row to reset it by hand. Targets all started with no trim, so undoing is
    // clearing it — no snapshot needed.
    const cut: string[] = []
    const set = new Map<string, TrimRange>()
    for (const [at, t] of targets.entries()) {
      try {
        const wave = await queryClient.fetchQuery(waveformOptions(t.inputPath))
        if (stopped()) break
        const suggestion = wave ? detectTrim(wave) : undefined
        if (suggestion) {
          updateTrack(t.id, { trim: suggestion })
          cut.push(t.id)
          set.set(t.id, suggestion)
        }
      } catch {
        // A failed decode counts as "nothing to trim" for this track; the summary
        // notice below still reports honestly how many were actually cut.
      }
      if (stopped()) break
      run.done = at + 1
      if (targets.length > 1) countTrims()
    }
    // Stopped with nothing cut, the rest was not looked at, so there is nothing to say.
    if (stopped() && cut.length === 0) return
    // What an earlier press cut on this selection stays on the line with its Deshacer.
    // Asked now, not at the press: the DJ may have undone it while the waves were read.
    const last = bulkDoneNow.current.trim
    const earlier = last?.forIds === forIds ? last.trims : undefined
    const kept = trimsIntact(earlier, tracksRef.current) ? earlier : undefined
    // While a press waits that may be for that cut, this one is a step of its own.
    const joined = awaited(last?.at ?? 0) ? undefined : kept
    if (scope.length > 1 && cut.length === 0) {
      const trim = { forIds, text: tr('notices.trimApplied', { count: 0 }), empty: true }
      if (!kept) setBulkDone((done) => ({ ...done, trim }))
      if (selectionNow.current === forIds && bulkSectionShown('trim-multi')) return
    }
    if (cut.length === 0) {
      trimSaid.current = sayResult(tr('notices.trimApplied', { count: 0 }))
      return
    }
    const trims = new Map([...(joined ?? []), ...set])
    if (joined) last?.drop?.()
    let takeBack: (() => void) | undefined
    const step = pushActionUndo({
      undo: () => {
        takeBack?.()
        // A cut the DJ has set by hand since then is theirs, and stays.
        const ours = [...trims].filter(([id, trim]) => trimIntact(id, trim, tracksRef.current))
        patchTracks(
          ours.map(([id]) => id),
          { trim: undefined },
        )
        setBulkDone((now) => (now.trim?.trims === trims ? { ...now, trim: undefined } : now))
        if (selectionNow.current !== forIds || !bulkSectionShown('trim-multi'))
          sayUndone(tr('notices.trimApplied', { count: trims.size }))
      },
      // Gone without being undone, the count still stands but there is nothing to press.
      onSettle: () => {
        takeBack?.()
        setBulkDone((now) =>
          now.trim?.trims === trims
            ? { ...now, trim: { ...now.trim, undo: undefined, drop: undefined } }
            : now,
        )
      },
    })
    if (scope.length > 1) {
      reportActivity({
        kind: 'batch',
        labelKey: 'notices.trimApplied',
        labelParams: { count: cut.length },
      })
      setBulkDone((done) => ({
        ...done,
        trim: {
          forIds,
          text: tr('notices.trimApplied', { count: trims.size }),
          trims,
          at: step.at,
          undo: step.run,
          drop: step.drop,
        },
      }))
      // The section says it only with its selection: the DJ who moved on meanwhile reads it in
      // the bar.
      if (selectionNow.current === forIds && bulkSectionShown('trim-multi')) return
    }
    takeBack = raiseUndo(tr('notices.trimApplied', { count: trims.size }), step.run)
    trimSaid.current = takeBack
  })
  // The fire-and-forget face of the sweep above, identity-stable like every other
  // Editor/command prop so the memoized editor never re-renders for it.
  const onTrimDetectedAll = useStableCallback(() => {
    void onTrimDetected()
  })
  // The copy button's one-click twin: opens a search for the same name on Google or one of
  // the enabled sources in the default browser. window.open routes through the main process's
  // window-open handler (shell.openExternal), the same path every external link takes. The
  // editor button acts on the current selection; the track context menu passes the
  // right-clicked track.
  const searchTrackWeb = useStableCallback((track: TrackItem, target: WebSearchTarget) => {
    const name = renderOutputName(
      settings?.filenameFormat ?? '{artist} - {title}',
      effectiveMeta(track, settings?.customFields ?? []),
    )
    if (name) {
      const query = name.split('/').pop() ?? name
      window.open(webSearchUrl(target, query))
    }
  })
  const onSearchWeb = useStableCallback((target: WebSearchTarget) => {
    if (selected) searchTrackWeb(selected, target)
  })
  const openDiscogsPage = useStableCallback((track: TrackItem) => {
    const page = discogsReleasePage(track.meta)
    if (page) window.open(page)
  })
  const onOpenDiscogs = useStableCallback(() => {
    if (selected) openDiscogsPage(selected)
  })
  const { data: programRunning = false } = useQuery({
    queryKey: [`${sourceProgram}-running`],
    queryFn: askProgramRunning(sourceProgram),
    enabled: runningNote !== null,
    staleTime: 0,
  })
  const pendingCuePaths = useMemo(
    () =>
      new Set(
        [
          ...rekordboxQueue.state.items,
          ...engineCueQueue.state.items,
          ...traktorCueQueue.state.items,
          ...seratoCueQueue.state.items,
        ]
          .filter((i) => i.parts.some((p) => p.kind === 'cues'))
          .map((i) => i.key.slice('track:'.length)),
      ),
    [rekordboxQueue.state, engineCueQueue.state, traktorCueQueue.state, seratoCueQueue.state],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-checks the kept drafts each time either cue queue changes; forgetStaleDrafts reads the queues fresh from main.
  useEffect(() => {
    void forgetStaleDrafts(queryClient)
  }, [
    rekordboxQueue.state,
    engineCueQueue.state,
    traktorCueQueue.state,
    seratoCueQueue.state,
    queryClient,
  ])
  useCueSessionFor(settings?.rekordboxDbPath)
  useCueSessionFor(settings?.engineLibraryDir)
  useCueSessionFor(settings?.traktorNmlPath)
  useEffect(() => window.api.reportUnsavedCues([...unsavedCues]), [unsavedCues])
  const unsavedCueIds = useMemo(() => {
    const ids = new Set<string>()
    if (!cuesOpen) return ids
    for (const [id, contentId] of playlistContentOf ?? [])
      if (unsavedCues.has(contentId)) ids.add(id)
    return ids
  }, [cuesOpen, playlistContentOf, unsavedCues])
  const autoMarkById = useMemo(() => {
    const byId = new Map<string, AutoMark>()
    if (!cuesOpen) return byId
    for (const [id, contentId] of playlistContentOf ?? []) {
      const mark = autoMarks.get(contentId)
      if (mark) byId.set(id, mark)
    }
    return byId
  }, [cuesOpen, playlistContentOf, autoMarks])
  const cueTargets = useMemo(
    () =>
      selectedTracks.flatMap((t) => {
        const contentId = playlistScope?.contentOf.get(t.id)
        return contentId ? [{ contentId, path: t.inputPath, label: t.listLabel }] : []
      }),
    [selectedTracks, playlistScope],
  )
  const gridContentIds = useMemo(
    () => new Set(gridEntries.map(([, contentId]) => contentId)),
    [gridEntries],
  )
  const cueGridCheckOf = useCallback(
    (contentId: string) => (gridContentIds.has(contentId) ? gridCheckOf(contentId) : null),
    [gridContentIds, gridCheckOf],
  )
  const showBadGrid = useStableCallback(() =>
    setFilterSelection({ ...filterSelection, attention: 'badGrid' }),
  )
  const showMarked = useStableCallback((kind: AutoMarkKind) => {
    setFilterSelection({ ...filterSelection, attention: AUTO_MARK_FILTERS[kind] })
    setAutoMarkBatch({ list: openList, ids: new Set(cueTargets.map((t) => t.contentId)) })
  })
  // Opening a track set aside by a batch replaces the selection the batch ran on. It is kept
  // while that one track stays selected, so the DJ goes back to the batch as they left it.
  const [openedFrom, setOpenedFrom] = useState<{ selection: typeof selection; id: string } | null>(
    null,
  )
  const openCueTrack = useStableCallback((contentId: string) => {
    const track = selectedTracks.find((t) => playlistScope?.contentOf.get(t.id) === contentId)
    if (!track) return
    setOpenedFrom({ selection, id: track.id })
    onSelectTrack(track.id, {})
  })
  const onOpened =
    openedFrom !== null && selection.ids.length === 1 && selection.ids[0] === openedFrom.id
  // Any selection the DJ makes after that is their own: coming back to the same track by a
  // click must not offer a batch they had already left.
  if (openedFrom && !onOpened) setOpenedFrom(null)
  // Rows that left the list while the one track was open (a re-read of the playlist, a filter)
  // are not selected again: selected unseen, they would reach the bulk actions.
  const stillShown = (): typeof selection => {
    const shown = new Set(visibleKeys)
    const ids = (openedFrom?.selection.ids ?? []).filter((id) => shown.has(id))
    const anchor = openedFrom?.selection.anchor ?? null
    return { ids, anchor: anchor !== null && shown.has(anchor) ? anchor : (ids.at(-1) ?? null) }
  }
  const backToSelection =
    openedFrom && onOpened
      ? {
          count: stillShown().ids.length,
          back: () => {
            setSelection(stillShown())
            setOpenedFrom(null)
          },
        }
      : undefined
  // The node is in the tree only while To review is shown in Settings and this program has
  // something in it: the grid block offers no way to a list that is not there.
  // The row stands in the tree before its tracks are read, with no count until then.
  const toReviewNode = browser.tree?.find((n) => n.id === TO_REVIEW_ID && n.count !== undefined)
  const inToReview = browser.playlist?.id === TO_REVIEW_ID
  const showGridReview = useStableCallback(() => {
    if (toReviewNode) selectPlaylist(toReviewNode, [])
  })
  // In the order of the rows the DJ sees, as the list stands.
  const reviewQueueHere = useMemo(
    () =>
      inToReview && !inPlayer && playlistScope
        ? reviewQueueOf(
            gridReviews.entries,
            visibleTracks.flatMap((t) => playlistScope.contentOf.get(t.id) ?? []),
          )
        : [],
    [inToReview, inPlayer, playlistScope, gridReviews.entries, visibleTracks],
  )
  const startRunHere = useStableCallback(() => startReviewRun(reviewQueueHere))
  const autoMarkSelected = useStableCallback(() => {
    const ids = selectedTracks.flatMap((t) => {
      const contentId = playlistScope?.contentOf.get(t.id)
      return contentId ? [contentId] : []
    })
    void autoMarkTracks(queryClient, ids)
  })
  const putPhrasesInSelected = useStableCallback(async (mode: CommentMode) => {
    const targets = selectedTracks.flatMap((t) => {
      const contentId = playlistScope?.contentOf.get(t.id)
      return contentId
        ? [{ id: t.id, contentId, path: t.inputPath, label: t.listLabel, before: t.meta.comment }]
        : []
    })
    const counts = await phraseCountsOf(queryClient, targets)
    if (counts.size > 0) {
      recordTagSnapshot([...counts.keys()])
      mapTracks((t) => {
        const count = counts.get(t.id)
        return count
          ? { ...t, meta: { ...t.meta, comment: phrasedComment(t.meta.comment, count, mode) } }
          : t
      })
    }
    const comments = targets.flatMap((t) => {
      const count = counts.get(t.id)
      return count ? [{ ...t, count, after: phrasedComment(t.before, count, mode) }] : []
    })
    return { done: counts.size, skipped: targets.length - counts.size, comments }
  })
  // By track id and on the comment as it is now: the save may land after the DJ moved to
  // another row, or after a search filled the comment while the program was being asked.
  // The setting is read here too, not only where the editor gets this callback: a save
  // still reading grids hands over after the DJ may have turned the phrases off.
  const putPhrasesAfterSave = useStableCallback((saved: SavedCues[]) => {
    if (!putsPhrasesAfterSave(settings)) return
    const comments = commentsAfterSave(
      saved,
      tracksRef.current.flatMap((t) => {
        const contentId = playlistScope?.contentOf.get(t.id)
        return contentId ? [{ id: t.id, contentId, comment: t.meta.comment }] : []
      }),
    )
    if (comments.size === 0) return
    recordTagSnapshot([...comments.keys()])
    mapTracks((t) => {
      const comment = comments.get(t.id)
      return comment === undefined ? t : { ...t, meta: { ...t.meta, comment } }
    })
  })
  const restorePhrasedComments = useStableCallback((comments: PhrasedComment[]) => {
    const byId = new Map(comments.map((c) => [c.id, c]))
    const untouched = new Set(
      tracksRef.current.filter((t) => byId.get(t.id)?.after === t.meta.comment).map((t) => t.id),
    )
    if (untouched.size === 0) return
    recordTagSnapshot([...untouched])
    mapTracks((t) => {
      const phrased = byId.get(t.id)
      return phrased && untouched.has(t.id)
        ? { ...t, meta: { ...t.meta, comment: phrased.before } }
        : t
    })
  })
  const recomposePhrasedComments = useStableCallback(
    (comments: PhrasedComment[], mode: CommentMode): PhrasedComment[] => {
      const byId = new Map(comments.map((c) => [c.id, c]))
      const untouched = new Set(
        tracksRef.current.filter((t) => byId.get(t.id)?.after === t.meta.comment).map((t) => t.id),
      )
      const recomposed = comments.map((c) => ({
        ...c,
        after: phrasedComment(c.before, c.count, mode),
      }))
      if (untouched.size === 0) return recomposed
      const afterOf = new Map(recomposed.map((c) => [c.id, c.after]))
      recordTagSnapshot([...untouched])
      mapTracks((t) => {
        const after = afterOf.get(t.id)
        return after !== undefined && untouched.has(t.id)
          ? { ...t, meta: { ...t.meta, comment: after } }
          : t
      })
      return recomposed
    },
  )
  const phrasedCommentsSaved = useStableCallback((comments: PhrasedComment[], toFile: boolean) => {
    if (!toFile) {
      restorePhrasedComments(comments)
      return
    }
    for (const c of comments) void refreshChangedTrack(c.id)
  })
  const selectedContentId =
    cuesOpen && selected ? playlistScope?.contentOf.get(selected.id) : undefined
  const selectedPath = selected?.inputPath
  const selectedProgramPath = selected ? playlistScope?.rowPathOf.get(selected.id) : undefined
  const selectedLabel = selected?.listLabel
  const selectedCueId = selected ? playlistScope?.contentOf.get(selected.id) : undefined
  const {
    editableOpen,
    playlistOpen,
    cuesMarkable,
    crateOpen,
    inRekordbox,
    otherOpen,
    readsRekordboxCollection,
    removablePlaylist,
    reorderEnabled,
  } = openPlaylistEditsOf({
    editableSource,
    sourceProgram,
    sourceEdit,
    browser,
    playlistScope,
    cuesOpen,
    // Its rows are a ranking of the whole collection, so a drop, reorder or removal there
    // would edit the playlist underneath with rows it never held.
    openSmart: openSmart || similarTo !== null,
    surcoSmart: !!browser.playlist && smartTree.smart?.idsHere.has(browser.playlist.id) === true,
    folderRows: openFolderRows,
    selectedContentId,
    sortBy,
    search,
    filterActive,
  })
  // A playlist of the program numbers its rows by their place in it, under any sort; while it
  // loads the column waits empty rather than count rows that are about to take other numbers.
  // Any other list in the player (recent, all tracks, a smart list, a ranking) numbers its rows
  // by their place in its own order the same way: there is nothing to renumber, but the DJ
  // still reads how far down a track sits.
  const listPositions = useMemo(() => {
    if (inPlayer) {
      if (!playlistOpen) return ownPositions(scopeRows, visibleRows)
      return ownOrderTracks ? ownPositions(ownOrderTracks, visibleRows) : undefined
    }
    if (!numberedTracks) return undefined
    // Counted with every side open, since a song cut again joins the end of the list. The
    // recording is no track: numbered, its songs 1, 2 and 3 would read 2, 3 and 4.
    const { rows, info } = groupSides(numberedTracks, numberedTracks, listedSides, {
      searching: true,
      picked: null,
    })
    return playlistPositions(
      rows.filter((t) => !info.get(t.id)?.side),
      visibleRows,
    )
  }, [inPlayer, playlistOpen, ownOrderTracks, scopeRows, numberedTracks, visibleRows, listedSides])
  const { data: writtenPairs, dataUpdatedAt: writtenPairsAt } = useRekordboxMatching(inRekordbox)
  const queuedMatches = useQueuedMatches(rekordboxQueue.state, writtenPairsAt)
  const afterQueue = useMemo(
    () => writtenPairs && pairsAfterQueue(writtenPairs, queuedMatches),
    [writtenPairs, queuedMatches],
  )
  const matchingPairs = useMemo(
    () => afterQueue && [...afterQueue.pairs, ...afterQueue.waiting],
    [afterQueue],
  )
  const { data: matchingEntries } = useQuery({
    queryKey: ['source-playlist', 'rekordbox', MATCHING_ID],
    queryFn: readMatchingPlaylist,
    enabled: inRekordbox && (writtenPairs?.length ?? 0) > 0,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const { data: rekordboxCollectionRaw } = useQuery({
    ...sourceCollectionOptions('rekordbox'),
    enabled: readsRekordboxCollection,
  })
  const rekordboxCollection = useMemo(
    () =>
      rekordboxCollectionRaw?.map((t) =>
        t.title || !t.path ? t : { ...t, title: t.path.split(/[\\/]/).pop() ?? t.path },
      ),
    [rekordboxCollectionRaw],
  )
  const collectionById = useMemo(
    () => new Map((rekordboxCollection ?? []).map((t) => [t.contentId, t])),
    [rekordboxCollection],
  )
  const matchingPartners = useMemo(
    () =>
      inRekordbox && selectedContentId && afterQueue && (matchingEntries || !writtenPairs?.length)
        ? partnersOf(afterQueue.pairs, selectedContentId, matchingEntries ?? [], {
            collection: collectionById,
            waiting: afterQueue.waiting,
          })
        : [],
    [inRekordbox, selectedContentId, afterQueue, writtenPairs, matchingEntries, collectionById],
  )
  // The whole collection serves the matching partners of a non-rekordbox program tab; the
  // read is large, so without that consumer nothing watches it.
  const similarOn = settings?.similarSound === true
  const { data: allEntries } = useQuery({
    queryKey: ['source-playlist', browser.source, ALL_TRACKS_ID],
    queryFn: readAllTracksOf(browser.source as PlaylistSource),
    enabled: otherOpen,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const programAll = otherOpen ? allEntries : undefined
  // The sound index (any tab, Music included) takes the collection's paths without watching
  // the read: a watched read is reread with previews on every window focus, which the tab
  // avoids. It reads them when the tab opens and takes them again whenever something else
  // reads the collection.
  const [similarPaths, setSimilarPaths] = useState<string[] | undefined>(undefined)
  useEffect(() => {
    const source = browser.source
    setSimilarPaths(undefined)
    if (source === null || !similarOn) return
    const queryKey = ['source-playlist', source, ALL_TRACKS_ID]
    const queryHash = hashKey(queryKey)
    const take = (entries: SourcePlaylistEntry[] | undefined) => {
      if (entries) setSimilarPaths(entries.flatMap((e) => (e.path && !e.separator ? [e.path] : [])))
    }
    let live = true
    queryClient
      .fetchQuery({
        queryKey,
        queryFn: readAllTracksOf(source),
        staleTime: Number.POSITIVE_INFINITY,
      })
      .then(
        (entries) => {
          if (live) take(entries)
        },
        () => {},
      )
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type === 'updated' &&
        event.action.type === 'success' &&
        event.query.queryHash === queryHash
      )
        take(event.query.state.data as SourcePlaylistEntry[] | undefined)
    })
    return () => {
      live = false
      unsubscribe()
    }
  }, [browser.source, similarOn, queryClient])
  const { progress: similarProgress, stop: stopSimilar } = useSimilarIndex(
    browser.source,
    similarPaths,
  )
  const matchingSelfPath = selected ? selected.inputPath.normalize('NFC') : null
  const pathPartnersOf = useMemo(
    () => (programAll ? pathPartners(matchingPathPairs, programAll) : null),
    [programAll, matchingPathPairs],
  )
  const otherPartners = useMemo(
    () => (otherOpen && matchingSelfPath && pathPartnersOf ? pathPartnersOf(matchingSelfPath) : []),
    [otherOpen, matchingSelfPath, pathPartnersOf],
  )
  const programCollection = useMemo(
    () =>
      (programAll ?? []).flatMap((e) =>
        e.path && !e.separator
          ? [
              {
                contentId: e.path.normalize('NFC'),
                path: e.path,
                title: e.preview?.title || (e.path.split(/[\\/]/).pop() ?? e.path),
                artist: e.preview?.artist ?? '',
                ...(Number(e.meta?.bpm) > 0 ? { bpm: Number(e.meta?.bpm) } : {}),
                ...(e.meta?.key ? { key: e.meta.key } : {}),
              },
            ]
          : [],
      ),
    [programAll],
  )
  const matchingIds = useMemo(() => {
    if (!inRekordbox) {
      const partners = new Set(otherPartners.map((p) => p.path))
      return new Set(
        scopeTracks.flatMap((t) => (partners.has(t.inputPath.normalize('NFC')) ? [t.id] : [])),
      )
    }
    const partners = new Set(matchingPartners.map((p) => p.contentId))
    return new Set(
      scopeTracks.flatMap((t) =>
        partners.has(playlistScope?.contentOf.get(t.id) ?? '') ? [t.id] : [],
      ),
    )
  }, [inRekordbox, otherPartners, matchingPartners, scopeTracks, playlistScope])
  const replacedShifts = useMemo(() => {
    const shifts = new Map<string, ReplaceShift>()
    if (browser.playlist?.id !== TO_REVIEW_ID || sourceProgram === null) return shifts
    for (const t of scopeTracks) {
      const path = playlistScope?.rowPathOf.get(t.id) ?? t.inputPath
      const entry = replacedEntryOf(replacedEntries, path, sourceProgram)
      const shift = entry && shiftShownIn(entry, sourceProgram)
      if (shift) shifts.set(t.id, shift)
    }
    return shifts
  }, [browser.playlist?.id, sourceProgram, scopeTracks, replacedEntries, playlistScope])
  const gridReviewStates = useMemo(() => {
    const states = new Map<string, GridReviewEntry['state']>()
    if (browser.playlist?.id !== TO_REVIEW_ID || sourceProgram === null) return states
    const stateOf = new Map(gridReviews.entries.map((e) => [e.contentId, e.state]))
    for (const t of scopeTracks) {
      const state = stateOf.get(playlistScope?.contentOf.get(t.id) ?? '')
      if (state) states.set(t.id, state)
    }
    return states
  }, [browser.playlist?.id, sourceProgram, scopeTracks, gridReviews.entries, playlistScope])
  const editMatching = useMatchingEdit()
  const runMatchingEdits = useMatchingSteps()
  const editMatchings = useMatchingEdits()
  const focusedRowKey = (): string | undefined =>
    [...rowEls.current].find(([, row]) => row === document.activeElement)?.[0]
  const preparedOf = (t: TrackItem): PreparedTrack => ({
    contentId: playlistScope?.contentOf.get(t.id),
    path: playlistScope?.rowPathOf.get(t.id) ?? t.inputPath,
  })
  // The rows a press or a menu takes: the focused one with its selection, or the selection
  // itself when no row holds the focus, in the order on screen.
  const prepareTargets = (rowKey: string | null): TrackItem[] => {
    const targets =
      rowKey === null
        ? shownOnly(editScope(selectedTracks, selected))
        : menuTargets(trackIdOfKey(rowKey))
    const at = new Map(visibleTracks.map((t, i) => [t.id, i]))
    return [...targets].sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0))
  }
  // One notice and one Undo for a run of sends, or of removals, while it stays on screen, as
  // the list's own removal does.
  const prepareRun = useRef<{
    kind: 'sent' | 'removed'
    steps: { count: number; takeBack: () => Promise<boolean> }[]
    offered?: OfferedUndo
  } | null>(null)
  const offerPrepareUndo = useStableCallback(
    (
      kind: 'sent' | 'removed',
      count: number,
      title: () => string,
      takeBack: () => Promise<boolean>,
    ) => {
      const last = prepareRun.current
      const joins = last?.kind === kind && goesOn(last.offered)
      const run: NonNullable<typeof last> = joins ? last : { kind, steps: [] }
      if (joins) last.offered?.join()
      prepareRun.current = run
      run.steps.push({ count, takeBack })
      lineStore.settle(`prepare:${kind}`)
      const total = run.steps.reduce((sum, step) => sum + step.count, 0)
      const one = kind === 'sent' ? 'notices.prepared' : 'notices.unprepared'
      const many = kind === 'sent' ? 'notices.preparedMany' : 'notices.unpreparedMany'
      run.offered = offerStep(
        total === 1 ? tr(one, { title: title() }) : tr(many, { count: total }),
        {
          undo: async () => {
            let went = true
            // Newest first: a removed track's place was counted with the earlier ones gone.
            for (const step of run.steps.toReversed()) if (!(await step.takeBack())) went = false
            sayPrepareUndone(went)
            return went
          },
        },
      )
    },
  )
  // One each, as a track that goes in says nothing of another that could not be taken out.
  const sayNotPrepared = useStableCallback((what: 'sent' | 'removed' | 'undone'): void =>
    lineStore.fail({
      key: `prepare:${what}`,
      text: { key: 'notices.prepareFailed' },
      testid: 'app-error',
    }),
  )
  const sayPrepareUndone = useStableCallback((went: boolean): void => {
    if (went) lineStore.settle('prepare:undone')
    else sayNotPrepared('undone')
  })
  const sendToPrepare = useStableCallback(
    async (
      program: DjProgram,
      tracks: PreparedTrack[],
      titleOf: (t: PreparedTrack) => string,
    ): Promise<void> => {
      const added = await window.api.prepare.add(program, tracks)
      if (added === null) {
        sayNotPrepared('sent')
        return
      }
      if (added.length === 0) {
        sayResult(tr('notices.alreadyPrepared'))
        return
      }
      offerPrepareUndo(
        'sent',
        added.length,
        () => titleOf(added[0]),
        async () => (await window.api.prepare.remove(program, added)) !== null,
      )
    },
  )
  const noticeTitle = (track: TrackItem): string => track.meta.title || track.listLabel
  const removeFromPrepare = useStableCallback(
    async (targets: TrackItem[], onRemoved?: () => void): Promise<void> => {
      if (!sourceProgram) return
      const program = sourceProgram
      const sent = targets.map(preparedOf)
      const removal = window.api.prepare.remove(program, sent)
      // Before the list lands without them, while the neighbouring row is still where it was.
      onRemoved?.()
      const removed = await removal
      if (removed === null) {
        sayNotPrepared('removed')
        return
      }
      if (removed.length === 0) return
      offerPrepareUndo(
        'removed',
        removed.length,
        () => noticeTitle(targets[sent.findIndex((t) => samePrepared(t, removed[0]))]),
        () => window.api.prepare.restore(program, removed),
      )
    },
  )
  // Takes out what was listed when the DJ asked, so a track sent since then stays.
  const emptyPrepare = useStableCallback(
    async (program: DjProgram, held: PreparedTrack[], savedIn?: string): Promise<void> => {
      const removed = await window.api.prepare.remove(program, held)
      if (removed === null) {
        sayNotPrepared('removed')
        return
      }
      if (removed.length === 0) return
      lineStore.settle('prepare:removed')
      prepareRun.current = null
      // It says where the tracks went: «Prepare emptied» after saving read as the picks thrown
      // away.
      offerStep(
        savedIn === undefined
          ? tr('notices.prepareEmptied')
          : tr('notices.prepareSaved', { name: savedIn }),
        {
          undo: async () => {
            const went = await window.api.prepare.restore(program, removed)
            sayPrepareUndone(went)
            return went
          },
        },
      )
    },
  )
  const addToPrepare = useStableCallback((rowKey: string | null) => {
    if (!sourceProgram) return
    const targets = prepareTargets(rowKey)
    if (targets.length === 0) return
    const sent = targets.map(preparedOf)
    void sendToPrepare(sourceProgram, sent, (added) =>
      noticeTitle(targets[sent.findIndex((t) => t.path === added.path)]),
    )
  })
  const removeMatchingPartner = useStableCallback((partner: MatchingPartner) => {
    if (!selected) return
    const label = `${selected.listLabel} · ${partner.title}`
    const paths: [string, string] = [selected.inputPath, partner.path]
    const pair =
      inRekordbox && selectedContentId
        ? ([selectedContentId, partner.contentId] as [string, string])
        : rekordboxPairOf(paths)
    void editMatching('remove', pair, label, paths, true).then((result) => {
      if (result.applied || 'queued' in result)
        toastReporter.reportUndo(tr('notices.matchingRemoved', { name: partner.title }), () => {
          return editMatching('add', pair, label, paths).then(({ applied }) => applied)
        })
    })
  })
  const pairOfTracks = (
    first: TrackItem,
    second: TrackItem,
  ): { pair: [string, string] | null; label: string; paths: [string, string] } | null => {
    const label = `${first.listLabel} · ${second.listLabel}`
    const paths: [string, string] = [first.inputPath, second.inputPath]
    if (!inRekordbox) {
      if (paths[0] === paths[1]) return null
      return { pair: rekordboxPairOf(paths), label, paths }
    }
    const a = playlistScope?.contentOf.get(first.id)
    const b = playlistScope?.contentOf.get(second.id)
    if (!a || !b || a === b) return null
    return { pair: [a, b], label, paths }
  }
  const matchPairIn = (targets: TrackItem[]) =>
    cuesOpen && targets.length === 2 ? pairOfTracks(targets[0], targets[1]) : null
  const matchPairOf = (track: TrackItem) => matchPairIn(menuTargets(track.id))
  const unmatchPairOf = (menu: TrackMenuState) => {
    // The chosen row is named by its key, and a pair is of tracks.
    const chosenId = menu.chosenId && trackIdOfKey(menu.chosenId)
    const chosen = tracks.find((t) => t.id === chosenId)
    if (!chosen || !(inRekordbox || otherOpen)) return null
    const others = menuTargets(menu.track.id).filter((t) => t.id !== chosen.id)
    if (others.length !== 1) return null
    const found = pairOfTracks(chosen, others[0])
    if (!found) return null
    const [a, b] = inRekordbox
      ? (found.pair ?? [])
      : found.paths.map((path) => path.normalize('NFC'))
    const pairs = (inRekordbox ? matchingPairs : matchingPathPairs) ?? []
    const paired = pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
    return paired ? found : null
  }
  const planMatching = (steps: [MatchingAction, TrackItem, TrackItem][]) => {
    const found = steps.flatMap(([action, a, b]) => {
      const pair = pairOfTracks(a, b)
      return pair ? [{ action, ...pair }] : []
    })
    return found.length === steps.length ? found : null
  }
  const matchBlockIn = (targets: TrackItem[]) => {
    if (!cuesOpen || targets.length < 3) return null
    const shown = new Map(visibleTracksRef.current.map((t, i) => [t.id, i]))
    const [head, ...followers] = [...targets].sort(
      (a, b) => (shown.get(a.id) ?? 0) - (shown.get(b.id) ?? 0),
    )
    return planMatching(
      followers.map((t): [MatchingAction, TrackItem, TrackItem] => ['add', head, t]),
    )
  }
  const matchBlockOf = (track: TrackItem) => matchBlockIn(menuTargets(track.id))
  const editsBlocks = () =>
    sourceProgram !== null &&
    browser.playlist?.id === MATCHING_ID &&
    similarTo === null &&
    sortBy === 'import' &&
    hidesNone
  const matchingBlockEdits = (menu: TrackMenuState, targets: TrackItem[]) => {
    if (!editsBlocks() || targets.length > 1) return null
    const keys = rowKeys(visibleRows)
    const at = keys.indexOf(menu.rowKey)
    if (at < 0) return null
    let start = at
    while (start > 0 && !shownSeparators?.get(keys[start])) start--
    let end = at + 1
    while (end < visibleRows.length && !shownSeparators?.get(keys[end])) end++
    const [head, ...followers] = visibleRows.slice(start, end)
    if (followers.length === 0) return null
    const x = at > start ? visibleRows[at] : followers.length === 1 ? followers[0] : null
    const [first, ...rest] = followers
    return {
      reverse: x
        ? planMatching([
            ['remove', head, x],
            ['add', x, head],
          ])
        : null,
      leave: x
        ? planMatching([['remove', head, x]])
        : planMatching([
            ...followers.map((s): [MatchingAction, TrackItem, TrackItem] => ['remove', head, s]),
            ...rest.map((s): [MatchingAction, TrackItem, TrackItem] => ['add', first, s]),
          ]),
    }
  }
  const matchingMergeEdits = (targets: TrackItem[]) => {
    if (!editsBlocks() || targets.length < 2) return null
    const chosen = new Set(targets.map((t) => t.id))
    const keys = rowKeys(visibleRows)
    const blocks: TrackItem[][] = []
    visibleRows.forEach((row, i) => {
      if (i === 0 || shownSeparators?.get(keys[i])) blocks.push([])
      blocks[blocks.length - 1].push(row)
    })
    const touched = blocks.filter((block) => block.some((t) => chosen.has(t.id)))
    if (touched.length < 2) return null
    const [[head, ...followers], ...others] = touched
    const joined = new Set([head.id, ...followers.map((t) => t.id)])
    const removes = others.flatMap(([h, ...rest]) =>
      rest.map((s): [MatchingAction, TrackItem, TrackItem] => ['remove', h, s]),
    )
    const adds = others.flat().flatMap((t): [MatchingAction, TrackItem, TrackItem][] => {
      if (joined.has(t.id)) return []
      joined.add(t.id)
      return [['add', head, t]]
    })
    return planMatching([...removes, ...adds])
  }
  // A Similar to list opened in Matching lists a ranking, not its blocks: removing a row
  // there must not empty a block of pairs.
  const matchingOpen = browser.playlist?.id === MATCHING_ID && similarTo === null
  const inPrepare = browser.playlist?.id === PREPARE_ID && similarTo === null
  const confirmRemoveFromMatching = (
    edits: MatchingEdit[],
    count: number,
    onRemoved?: () => void,
  ): void => {
    if (edits.length === 0) return
    overlays.openConfirm({
      title: tr('confirm.removeFromPlaylistTitle', { count, name: browser.playlist?.name }),
      message: tr('confirm.removeFromMatchingMessage'),
      confirmLabel: tr('confirm.removeFromPlaylistConfirm'),
      destructive: true,
      onConfirm: () => {
        void editMatchings('remove', edits)
        onRemoved?.()
      },
    })
  }
  const removeFromMatching = (targets: TrackItem[], onRemoved?: () => void): void => {
    if (inRekordbox) {
      const entryOf = new Map(
        (matchingEntries ?? []).flatMap((e) => (e.contentId ? [[e.contentId, e] as const] : [])),
      )
      // A pair still waiting for rekordbox is seldom in its Matching playlist yet: the
      // collection names and places that side, as it does for the editor's partners.
      const sideOf = (id: string) => {
        const e = entryOf.get(id)
        const track = collectionById.get(id)
        return e
          ? { title: e.preview?.title ?? '', path: e.path }
          : { title: track?.title ?? '', path: track?.path }
      }
      const chosen = targets.flatMap((t) => playlistScope?.contentOf.get(t.id) ?? [])
      const pairs = pairsOfBlocks(matchingPairs ?? [], chosen)
      confirmRemoveFromMatching(
        pairs.map((pair) => {
          const [a, b] = pair.map(sideOf)
          return {
            pair,
            label: `${a.title} · ${b.title}`,
            paths: a.path && b.path ? [a.path, b.path] : null,
          }
        }),
        new Set(pairs.flat()).size,
        onRemoved,
      )
      return
    }
    const labelOf = (path: string): string =>
      tracks.find((t) => t.inputPath.normalize('NFC') === path)?.listLabel ??
      path.split(/[\\/]/).pop() ??
      path
    const pairs = pairsOfBlocks(
      matchingPathPairs,
      targets.map((t) => t.inputPath.normalize('NFC')),
    )
    confirmRemoveFromMatching(
      pairs.map((paths) => ({
        pair: rekordboxPairOf(paths),
        label: paths.map(labelOf).join(' · '),
        paths,
      })),
      new Set(pairs.flat()).size,
      onRemoved,
    )
  }
  const pickMatchingPartner = useStableCallback((partner: MatchingPartner) => {
    const track = inRekordbox
      ? scopeTracks.find((t) => playlistScope?.contentOf.get(t.id) === partner.contentId)
      : scopeTracks.find((t) => t.inputPath.normalize('NFC') === partner.path)
    if (track) {
      setSelection({ ids: [track.id], anchor: track.id })
      return
    }
    const allTracks = browser.tree?.find((n) => n.id === ALL_TRACKS_ID)
    const inCollection = inRekordbox
      ? collectionById.has(partner.contentId)
      : programCollection.some((t) => t.contentId === partner.path.normalize('NFC'))
    if (!allTracks || !sourceProgram || !inCollection) return
    goToPlaylist(sourceProgram, allTracks, [])
    heldSelection.current = null
    // Already in All tracks the view does not reopen and keeps its selection, which the wait
    // below would take for the DJ choosing another row.
    setSelection({ ids: [], anchor: null })
    setPendingPartner(partner)
  })
  // All tracks fills in as the collection's rows are read, so the partner may land after the view opens: the pick waits for its row instead of giving up on the first render. The view opens with nothing selected, so a selection made meanwhile is the DJ's and wins.
  useEffect(() => {
    if (!pendingPartner || browser.playlist?.id !== ALL_TRACKS_ID || browser.entriesLoading) return
    if (selectedIds.length > 0) {
      setPendingPartner(null)
      return
    }
    const track = inRekordbox
      ? scopeTracks.find((t) => playlistScope?.contentOf.get(t.id) === pendingPartner.contentId)
      : scopeTracks.find((t) => t.inputPath.normalize('NFC') === pendingPartner.path)
    if (!track) return
    setSelection({ ids: [track.id], anchor: track.id })
    revealRowRef.current?.(track.id)
    setPendingPartner(null)
  }, [pendingPartner, browser, inRekordbox, scopeTracks, playlistScope, selectedIds, setSelection])
  const rekordboxIdOfPath = useMemo(
    () =>
      new Map(
        (rekordboxCollection ?? []).flatMap((t) =>
          t.path ? [[t.path.normalize('NFC'), t.contentId] as const] : [],
        ),
      ),
    [rekordboxCollection],
  )
  const rekordboxPairOf = (paths: [string, string]): [string, string] | null => {
    const a = rekordboxIdOfPath.get(paths[0].normalize('NFC'))
    const b = rekordboxIdOfPath.get(paths[1].normalize('NFC'))
    return a && b && a !== b ? [a, b] : null
  }
  const programById = useMemo(
    () => new Map(programCollection.map((t) => [t.contentId, t])),
    [programCollection],
  )
  const { suggestionTracks, suggestionSelf, matchedPairs, inMatching } = matchingSuggestionSourceOf(
    {
      inRekordbox,
      collectionById,
      programById,
      selectedContentId,
      matchingSelfPath,
      matchingPairs,
      matchingPathPairs,
      sourceProgram,
      browser,
    },
  )
  // The block sits above the rows only unfolded and with no search typed; otherwise it takes
  // no room, and the rows have nothing to wait for. A Similar to view lists no pairs to suggest
  // beside.
  const suggestionsAboveRows =
    sourceProgram !== null &&
    browser.playlist?.id === MATCHING_ID &&
    similarTo === null &&
    deferredSearch.trim() === ''
  const { suggestions: matchingSuggestions, waiting: suggestionsWaiting } = useMatchingSuggestions({
    program: sourceProgram,
    tree: browser.tree,
    made: sessionsMade,
    matched: matchedPairs,
    dismissed: matchingDismissed,
    holding: suggestionsAboveRows && suggestionsOpen && !browser.entriesLoading,
  })
  // In Matching the suggestions sit above the rows, so the rows wait for them in their
  // skeleton: arriving later, the block pushed every row down under the DJ's pointer.
  const listLoading =
    browser.entriesLoading ||
    browser.playlistPending ||
    (suggestionsAboveRows && suggestionsOpen && suggestionsWaiting)
  const listHandoff = useSkeletonHandoff(
    listLoading,
    review === null &&
      !listLoading &&
      !(browser.entriesFailed && browser.source) &&
      !(!(browser.source && browser.playlist) && listedCount === 0),
  )
  const suggestedForSelected = useMemo(
    () =>
      suggestionSelf
        ? matchingSuggestions.flatMap(({ pair, times }) => {
            const [a, b] = pair
            const other = a === suggestionSelf ? b : b === suggestionSelf ? a : null
            const track = other ? suggestionTracks.get(other) : undefined
            return track ? [{ track, times, pair }] : []
          })
        : [],
    [matchingSuggestions, suggestionSelf, suggestionTracks],
  )
  const matchSuggestion = useStableCallback((s: PairSuggestion) => {
    const label = s.pair.map((id) => suggestionTracks.get(id)?.title ?? id).join(' · ')
    if (!inRekordbox) {
      void editMatching('add', rekordboxPairOf(s.pair), label, s.pair)
      return
    }
    const [a, b] = s.pair.map((id) => collectionById.get(id)?.path)
    void editMatching('add', s.pair, label, a && b ? [a, b] : null)
  })
  const dismissSuggestion = useStableCallback((s: PairSuggestion) => {
    const key = pairKey(...s.pair)
    saveSettings({ matchingDismissed: [...(settings?.matchingDismissed ?? []), key] })
    // Takes back only this pair, so undoing an older dismissal leaves a newer one in place.
    toastReporter.reportUndo(tr('notices.suggestionDismissed'), () =>
      editSettings((now) => ({
        matchingDismissed: (now.matchingDismissed ?? []).filter((k) => k !== key),
      })),
    )
  })
  const addMatchingPartner = useStableCallback((track: CollectionTrack) => {
    if (!selected) return
    if (!inRekordbox) {
      if (!track.path) return
      const paths: [string, string] = [selected.inputPath, track.path]
      void editMatching(
        'add',
        rekordboxPairOf(paths),
        `${selected.listLabel} · ${track.title}`,
        paths,
      )
      return
    }
    if (!selectedContentId) return
    void editMatching(
      'add',
      [selectedContentId, track.contentId],
      `${selected.listLabel} · ${track.title}`,
      track.path ? [selected.inputPath, track.path] : null,
    )
  })
  // Only a change away from ready closes the view: right after the download the status may
  // still read off for a moment while the view is already opening.
  const wasReady = useRef(false)
  useEffect(() => {
    if (wasReady.current && similarStatus.state !== 'ready') closeSimilar()
    wasReady.current = similarStatus.state === 'ready'
  }, [similarStatus.state, closeSimilar])
  const matchingSeed = inRekordbox
    ? collectionById.get(selectedContentId ?? '')
    : matchingSelfPath
      ? programById.get(matchingSelfPath)
      : undefined
  // One rule for the row menu and the player's rail. A download under way or a status not
  // yet known asks nothing, as a second yes would start a second download. A failure only
  // exists after the DJ said yes, and the switch on with the engine off means its files are
  // missing: both fetch again at once, with the call the retry in Settings makes, which keeps
  // the vectors.
  // Only a DJ who never said yes sees the size. The download takes minutes and the DJ is
  // elsewhere by its end, so it opens nothing: asked again, the view opens at once.
  const enableSimilar = useStableCallback(() => {
    const state = similarStatus.state
    if (state === 'ready' || state === 'downloading' || state === 'unknown') return
    if (settings?.similarSound === true || state === 'failed') {
      void window.api.similar.enable().catch(() => undefined)
      return
    }
    overlays.openConfirm({
      title: tr('confirm.similarTitle'),
      message: tr('confirm.similarMessage', { mb: EMBEDDING_TOTAL_MB }),
      confirmLabel: tr('confirm.similarConfirm'),
      cancelLabel: tr('confirm.similarCancel'),
      onConfirm: () => {
        void window.api.similar.enable().then(
          () => {
            void window.api
              .getSettings()
              .then((fresh) =>
                setSettings((current) =>
                  current ? { ...current, similarSound: fresh.similarSound } : current,
                ),
              )
          },
          () => {},
        )
      },
    })
  })
  const showSimilar = useStableCallback((track: TrackItem) => {
    sortBeforeSimilar.current ??= { sortBy: pickedSort, sortDir }
    setSortBy('import')
    // The search that found the starting track would hide everything that sounds like it. One
    // that does not find it was typed for the view's own rows, and stays.
    if (searchMatcher(store.getState().search)(track)) setSearch('')
    setSimilarTo({
      seedId: track.id,
      seedPath: playlistScope?.rowPathOf.get(track.id) ?? track.inputPath,
      title: track.meta.title || track.listLabel,
      key: track.meta.key,
    })
    pendingRestoredReveal.current = track.id
    // The view is entered from the row menu; with the focus on the seed's row, as the list
    // takes it when a row is picked, one Esc leaves it. The row is the one the reveal mounts:
    // the view can draw it anew.
    armSeedFocus(track.id)
    setSelection({ ids: [track.id], anchor: track.id })
  })
  // Only the engine's own status opens the view: the switch is on before its files are all
  // there, and a view without them would list only the starting track.
  const findSimilar = useStableCallback((track: TrackItem) => {
    if (similarStatus.state === 'ready') showSimilar(track)
    else enableSimilar()
  })
  // A row goes on a deck as its library's track. Main reads a deck's cues by the program
  // its id names and takes a bare path for rekordbox's, so outside rekordbox the deck gets
  // the playlist entry's own id (traktor:, engine:, serato:, virtualdj:), the one the cue
  // editor reads, and not the path the pairs are kept by. An entry with no id of its own
  // takes no deck.
  const deckTrackOf = useMemo(
    () => deckTrackReader(sourceProgram, playlistScope, collectionById, programById),
    [sourceProgram, playlistScope, collectionById, programById],
  )
  // Matching reads the open tab's library, so its tracks belong to that program.
  const mixSeed = useMemo(
    (): DeckTrack | undefined =>
      matchingSeed?.path && selected ? deckTrackOf(selected) : undefined,
    [matchingSeed, selected, deckTrackOf],
  )
  // Matching knows a pair outside rekordbox by its file, and a deck reads its cues by the
  // program's own id, the one a row's deck track carries.
  const programEntryIds = useMemo(
    () =>
      new Map(
        (programAll ?? []).flatMap((e) =>
          e.path && e.contentId ? [[e.path.normalize('NFC'), e.contentId] as const] : [],
        ),
      ),
    [programAll],
  )
  const djSources = browser.sources.filter((s): s is DjProgram => s !== 'appleMusic')
  const playerOff = djSources.length === 0 ? tr('player.needsLibrary') : undefined
  // Only for the session: entering the player from Files or Music opens the program the DJ
  // was last in, and Lista gives back the tab they left.
  const lastProgram = useRef<DjProgram | null>(null)
  useEffect(() => {
    if (sourceProgram !== null) lastProgram.current = sourceProgram
  }, [sourceProgram])
  const playerLeftFrom = useRef<{ source: PlaylistSource | null } | null>(null)
  const enterPlayer = useStableCallback(() => {
    if (sourceProgram === null) {
      playerLeftFrom.current = { source: browser.source }
      const last = lastProgram.current
      selectSource(last !== null && djSources.includes(last) ? last : djSources[0])
    }
    setPlayerMode(true)
  })
  const leavePlayer = useStableCallback(() => {
    setPlayerMode(false)
    const from = playerLeftFrom.current
    playerLeftFrom.current = null
    if (from) selectSource(from.source)
  })
  // Files or Music reached any other way, from Copias or by hiding the program on show, is
  // leaving the player: the decks would come back unasked on the next program, and Lista would
  // send the DJ to the tab they had left long ago.
  useEffect(() => {
    if (sourceProgram !== null) return
    playerLeftFrom.current = null
    setPlayerMode(false)
  }, [sourceProgram])
  // The decks draw no To review row, so the program they show, however it was reached (the
  // switch, Files, the rail, a review closing), opens where its tracks all are. All tracks may
  // not be counted yet, so the node is made here: the playlist is read by id either way.
  // A layout effect, so the review the hook keeps for this never paints under the decks. It is
  // a pick like selectPlaylist's, but the picked row stays: the player loads it on deck A.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the program shown or the decks coming back move it.
  useLayoutEffect(() => {
    if (!inPlayer || browser.playlist?.id !== TO_REVIEW_ID) return
    playlistPicks.current++
    closeSimilar()
    setPendingPartner(null)
    setSearch('')
    browser.selectPlaylist(
      { id: ALL_TRACKS_ID, name: tr('sources.allTracks'), kind: 'playlist', count: 0 },
      [],
    )
  }, [inPlayer, browser.playlist?.id])
  inPlayerRef.current = inPlayer
  // Lista has no decks: whatever way the DJ leaves the player (the switch, ⌘⇧P, Editar on a deck,
  // Escape with both decks empty, Files or Music reached another way), a deck left loaded would go
  // on sounding with nothing on screen to stop it, and the next visit would find the mixer as the
  // last one left it, with the fit reference still pinned to a deck that is no longer there.
  const wasPlayerMode = useRef(false)
  useEffect(() => {
    if (wasPlayerMode.current && !playerMode) {
      mix.eject()
      setFitMode('auto')
      setFitOn(false)
    }
    wasPlayerMode.current = playerMode
  }, [playerMode, mix.eject])
  // A review or Copias opened from the player hides the decks but the DJ has not left it: the
  // tracks stay on their decks, stopped, since nothing may sound from a deck that is not shown.
  // A start still waiting on its file (Probar) lands after the decks were hidden, so whatever
  // turns playing while hidden is stopped as it does.
  const decksHidden = playerMode && !inPlayer
  const decksSounding = mix.a.playing || mix.b.playing
  usePlaybackSounding(audioRef, decksSounding)
  const quitNowPlaying = useStableCallback((): string[] => {
    const list =
      playerTrack && audioRef.current?.paused === false ? [rowDisplay(playerTrack).title] : []
    const decks = [mix.a, mix.b].flatMap((deck) =>
      deck.playing && deck.track ? [deck.track.title] : [],
    )
    return [...list, ...decks]
  })
  useEffect(() => {
    if (decksHidden && decksSounding) stopDecksRef.current()
  }, [decksHidden, decksSounding])
  // Under the decks the list has room for about five rows, and the decks already draw A's and
  // B's waves: the rows leave theirs out there, whatever the DJ keeps for Lista.
  const listWaves = showListWaves && !inPlayer
  // Coming into the player, from the switch or back from a tab that cannot show it, the
  // picked track goes on an empty A; picking rows while in it loads nothing. The row picked on
  // arrival waits for the program's collection when it has not been read yet, or A stayed empty.
  const arrivedOn = useRef<string | null>(null)
  const revealAfterRestore = useRef(false)
  // The rows change height with the mode and the player leaves the list about five of them,
  // so the picked row is brought back into view both ways. Leaving on the fit order, the DJ's
  // earlier order only comes back once the decks have emptied, two commits on: the row is brought
  // into view again then, or it stayed where the order shown on the way had put it.
  // The small player closes on the way in, whatever it holds: its card stayed under the decks
  // otherwise, across the whole list, sounding apart from them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only arriving in the player arms the load; the row is read as it is then.
  useEffect(() => {
    arrivedOn.current = inPlayer ? selectedId : null
    if (inPlayer) closePlayer()
    if (!inPlayer && pickedSort === 'fit') {
      pendingRestoredReveal.current = selectedKey
      revealAfterRestore.current = true
    }
    revealSelectedNow()
  }, [inPlayer])
  // The reveal armed above is spent with the order's return, whether that moved rows or not: left
  // armed, a later change of rows with the same row picked would scroll the list under the DJ.
  // While the row is not in the rows yet the reveal stays: it is the one that brings the row into
  // view when it arrives, as selectSource arms it too.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the order's return spends it; the rows are read as they are then.
  useEffect(() => {
    if (!revealAfterRestore.current || pickedSort === 'fit') return
    revealAfterRestore.current = false
    const id = pendingRestoredReveal.current
    if (id !== null && !visibleKeys.includes(id)) return
    pendingRestoredReveal.current = null
  }, [pickedSort])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the decks are read as they are when the picked row's track resolves.
  useEffect(() => {
    if (!inPlayer || arrivedOn.current === null) return
    if (mix.a.track || arrivedOn.current !== selectedId) {
      arrivedOn.current = null
      return
    }
    if (!mixSeed) return
    arrivedOn.current = null
    mix.loadA(mixSeed)
  }, [inPlayer, mixSeed, selectedId])
  const togglePlayer = useStableCallback(() => (inPlayer ? leavePlayer() : enterPlayer()))
  const onPlayer = useStableCallback((on: boolean) => (on ? enterPlayer() : leavePlayer()))
  // The editor lives in Lista: a row or a deck goes there picked, and leaving the player ejects
  // the decks. The row belongs to the program on show, so the tab the DJ came from is not given
  // back.
  const editTrack = useStableCallback((id: string) => {
    playerLeftFrom.current = null
    leavingPick.current = id !== selectedId
    setPlayerMode(false)
    onSelectTrack(id, {})
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: the pick landing (or the player opening again) ends the leave, in whichever commit it arrives.
  useEffect(() => {
    leavingPick.current = false
  }, [selectedId, inPlayer])
  // «Probar» in Matching hears the pair where the decks are: the editor's track on A, the pair
  // on B, both from the library the section reads. A pair the program lists under no id of its
  // own is not loaded, in any library: outside rekordbox main would read its bare path as a
  // rekordbox id.
  const tryPair = useStableCallback((partner: CollectionTrack) => {
    if (!mixSeed || !partner.path) return
    const contentId = inRekordbox
      ? partner.contentId
      : programEntryIds.get(partner.path.normalize('NFC'))
    if (!contentId) return
    mix.tryMix(mixSeed, { ...partner, contentId, program: mixSeed.program })
    setPlayerMode(true)
  })
  // A suggested pair in the player goes on the decks as the DJ reads it: its first track on A,
  // its second on B, each under the program's own id as «Probar» takes them. A pair with a
  // track the decks cannot take is not offered.
  const pairDecksOf = useStableCallback((s: PairSuggestion): [DeckTrack, DeckTrack] | null => {
    if (sourceProgram === null) return null
    const [a, b] = s.pair.map((id): DeckTrack | undefined => {
      const track = suggestionTracks.get(id)
      if (!track?.path) return undefined
      const contentId = inRekordbox
        ? track.contentId
        : programEntryIds.get(track.path.normalize('NFC'))
      return contentId ? { ...track, contentId, program: sourceProgram } : undefined
    })
    return a && b ? [a, b] : null
  })
  const pairTakesDecks = useStableCallback((s: PairSuggestion) => pairDecksOf(s) !== null)
  // Only loaded: the DJ starts them, nothing sounds by surprise. B goes first: a load hands the
  // master to the other deck when that one is heard, and loading A first gave it to the B
  // about to be swapped, leaving the new B leading A.
  const loadPairSuggestion = useStableCallback((s: PairSuggestion) => {
    const decks = pairDecksOf(s)
    if (!decks) return
    mix.loadB(decks[1])
    mix.loadA(decks[0])
  })
  const rowDeckTrack = (id: string): DeckTrack | undefined => {
    const row = visibleRows.find((t) => t.id === id)
    return row && deckTrackOf(row)
  }
  // The rows the decks take, dropped, by key or from the menu: one whose file is missing or that
  // has no deck id stays off.
  const rowTakesDeck = useStableCallback((id: string): boolean => {
    const row = visibleRows.find((t) => t.id === id)
    return !!row && !row.metaFileMissing && !!deckTrackOf(row)?.path
  })
  const loadRowA = useStableCallback((id: string) => {
    const track = rowDeckTrack(id)
    if (track) mix.loadA(track)
  })
  const loadRowB = useStableCallback((id: string) => {
    const track = rowDeckTrack(id)
    if (track) mix.loadB(track)
  })
  const deckA = mix.a.track
  const deckB = mix.b.track
  // A deck track's pairs, read as the Matching section reads the editor track's: by its id in
  // rekordbox and by its file elsewhere, and only in the library the open tab shows.
  const selfOf = useCallback(
    (track: DeckTrack | null | undefined): string | undefined =>
      track && track.program === sourceProgram
        ? inRekordbox
          ? track.contentId
          : track.path?.normalize('NFC')
        : undefined,
    [sourceProgram, inRekordbox],
  )
  // Undefined while the pairs are still being read.
  const savedPairsOf = useCallback(
    (self: string): MatchingPartner[] | undefined =>
      inRekordbox
        ? afterQueue && (matchingEntries || !writtenPairs?.length)
          ? partnersOf(afterQueue.pairs, self, matchingEntries ?? [], {
              collection: collectionById,
              waiting: afterQueue.waiting,
            })
          : undefined
        : pathPartnersOf?.(self),
    [inRekordbox, afterQueue, matchingEntries, writtenPairs, collectionById, pathPartnersOf],
  )
  const selfReference = selfOf(referenceTrack)
  // The reference track's saved pairs, as the DJ chose them, and the ones the history suggests:
  // read here, below the reads they come from, and handed back up to the order that ranks the
  // rows by them.
  const savedWithReference = useMemo(
    () => (selfReference ? savedPairsOf(selfReference)?.map((p) => p.path) : undefined),
    [selfReference, savedPairsOf],
  )
  const playedWithReference = useMemo(
    () =>
      selfReference
        ? matchingSuggestions.flatMap(({ pair: [a, b] }) => {
            const other = a === selfReference ? b : b === selfReference ? a : null
            return (other && suggestionTracks.get(other)?.path) || []
          })
        : undefined,
    [selfReference, matchingSuggestions, suggestionTracks],
  )
  useEffect(
    () =>
      setReadPairs(
        referencePath !== undefined && (savedWithReference || playedWithReference)
          ? {
              for: referencePath,
              saved: savedWithReference ?? [],
              played: playedWithReference ?? [],
            }
          : undefined,
      ),
    [referencePath, savedWithReference, playedWithReference],
  )
  const [onDeckA, onDeckB] = useMemo(() => {
    const rowOf = (track: DeckTrack | null): string | undefined => {
      if (!inPlayer || !track || track.program !== sourceProgram) return undefined
      for (const [id, contentId] of playlistScope?.contentOf ?? [])
        if (contentId === track.contentId) return id
      return undefined
    }
    return [rowOf(deckA), rowOf(deckB)]
  }, [inPlayer, deckA, deckB, sourceProgram, playlistScope])
  // Kept across renders so the memoized decks skip the renders that leave them as they are.
  const deckEdit = useMemo(
    () => ({
      a: onDeckA ? () => editTrack(onDeckA) : undefined,
      b: onDeckB ? () => editTrack(onDeckB) : undefined,
    }),
    [onDeckA, onDeckB, editTrack],
  )
  // The art each deck's row shows, read again on every change of the row: Music's copy fills a
  // WAV's tile after the read, and an export can change it while the track stays on the deck.
  const deckCovers = useMemo(() => {
    const coverOf = (id: string | undefined): string | undefined => {
      const row = id === undefined ? undefined : tracks.find((t) => t.id === id)
      return row && rowDisplay(row).cover
    }
    return { a: coverOf(onDeckA), b: coverOf(onDeckB) }
  }, [tracks, onDeckA, onDeckB])
  const deckRows = useMemo(
    () => ({ takes: rowTakesDeck, a: loadRowA, b: loadRowB }),
    [rowTakesDeck, loadRowA, loadRowB],
  )
  const deckLoadKeys = useMemo(
    () => ({ a: hintFor('player-load-a'), b: hintFor('player-load-b') }),
    [hintFor],
  )
  const deckKeys = useMemo(
    () =>
      Object.fromEntries(
        ['a', 'b'].flatMap((letter) =>
          ['play', 'cue', 'sync', 'pad-a', 'pad-b', 'pad-c', 'pad-d'].map((name) => {
            const id = `player-${letter}-${name}`
            return [id, hintFor(id)]
          }),
        ),
      ),
    [hintFor],
  )
  const offDeck = useMemo(
    () =>
      inPlayer
        ? new Set(visibleRows.flatMap((row) => (deckTrackOf(row)?.path ? [] : [row.id])))
        : undefined,
    [inPlayer, visibleRows, deckTrackOf],
  )
  // The pair is kept in A's library, the way the Matching section keeps the editor track's.
  const savePlayerPair = useStableCallback((partner: CollectionTrack) => {
    const seed = mix.a.track
    if (!seed?.path || !partner.path) return
    const label = `${seed.title} · ${partner.title}`
    const paths: [string, string] = [seed.path, partner.path]
    const pair: [string, string] | null =
      seed.program === 'rekordbox' ? [seed.contentId, partner.contentId] : rekordboxPairOf(paths)
    void editMatching('add', pair, label, paths)
  })
  const pairsRead = inRekordbox
    ? afterQueue !== undefined && (matchingEntries !== undefined || !writtenPairs?.length)
    : programAll !== undefined && matchingPathPairsRead
  const trackMatchingProps = useMemo(
    () => ({
      pairsRead,
      onLeave: similarTo ? closeSimilar : undefined,
      onTry: mixSeed ? tryPair : undefined,
    }),
    [pairsRead, similarTo, closeSimilar, mixSeed, tryPair],
  )
  // With several tracks selected the section speaks for all of them: the partners they all
  // share, and a pick or a removal reaches every one.
  // The tracks the row menu would act on: the selected ones the search leaves in sight.
  const matchingTargets = useMemo(() => {
    const shown = new Set(visibleTracks.map((t) => t.id))
    return selectedTracks.filter((t) => shown.has(t.id))
  }, [selectedTracks, visibleTracks])
  const matchingSelves = useMemo(() => {
    if (matchingTargets.length < 2) return null
    const selves = matchingTargets.flatMap((track) => {
      const id = inRekordbox
        ? cuesOpen
          ? playlistScope?.contentOf.get(track.id)
          : undefined
        : otherOpen
          ? track.inputPath.normalize('NFC')
          : undefined
      return id ? [{ track, id }] : []
    })
    return selves.length === matchingTargets.length ? selves : null
  }, [matchingTargets, inRekordbox, cuesOpen, playlistScope, otherOpen])
  const sharedMatchingPartners = useMemo(() => {
    if (!matchingSelves) return []
    if (!inRekordbox)
      return pathPartnersOf
        ? sharedPartners(matchingSelves.map(({ id }) => pathPartnersOf(id)))
        : []
    if (!afterQueue || (!matchingEntries && writtenPairs?.length)) return []
    return sharedPartners(
      matchingSelves.map(({ id }) =>
        partnersOf(afterQueue.pairs, id, matchingEntries ?? [], {
          collection: collectionById,
          waiting: afterQueue.waiting,
        }),
      ),
    )
  }, [
    matchingSelves,
    inRekordbox,
    pathPartnersOf,
    afterQueue,
    matchingEntries,
    writtenPairs,
    collectionById,
  ])
  // matchingPairs holds rekordbox's pairs as they will be once its queue is written, so a pair
  // still waiting counts as made and one waiting to go as gone.
  const isPaired = ({ pair, paths }: MatchingStep): boolean => {
    const [a, b] = inRekordbox ? (pair ?? []) : (paths ?? []).map((path) => path.normalize('NFC'))
    const pairs = (inRekordbox ? matchingPairs : matchingPathPairs) ?? []
    return pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a))
  }
  const stepsWithPartner = (
    action: MatchingAction,
    partner: { contentId: string; path: string | null; title: string },
  ): MatchingStep[] =>
    partnerSteps(action, matchingSelves ?? [], partner, inRekordbox ? null : rekordboxPairOf)
  const removeSharedPartner = useStableCallback((partner: MatchingPartner) => {
    const removed: MatchingStep[] = []
    void runMatchingEdits(stepsWithPartner('remove', partner), true, (step) =>
      removed.push(step),
    ).then(() => {
      if (removed.length > 0)
        toastReporter.reportUndo(tr('notices.matchingRemoved', { name: partner.title }), () => {
          return runMatchingEdits(removed.map((step) => ({ ...step, action: 'add' }))).then(
            ({ applied }) => applied,
          )
        })
    })
  })
  const addSharedPartner = useStableCallback((track: CollectionTrack) => {
    const steps = stepsWithPartner('add', track).filter((step) => !isPaired(step))
    if (steps.length > 0) void runMatchingEdits(steps)
  })
  // The row menu's first offer for the same tracks: merging the blocks they span in the
  // Matching playlist, otherwise a pair for two or a block led by the first on screen for more.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the plan helpers are recreated each render and read only the values listed.
  const selectionPlan = useMemo(() => {
    if (!matchingSelves) return null
    const targets = matchingSelves.map(({ track }) => track)
    const merge = matchingMergeEdits(targets)
    if (merge) return merge
    const block = matchBlockIn(targets)
    if (block) return block
    const pair = matchPairIn(targets)
    return pair ? [{ action: 'add' as const, ...pair }] : null
  }, [
    matchingSelves,
    cuesOpen,
    inRekordbox,
    playlistScope,
    rekordboxIdOfPath,
    visibleTracks,
    visibleRows,
    shownSeparators,
    sortBy,
    hidesNone,
    sourceProgram,
    browser.playlist?.id,
  ])
  const pairSelection = useStableCallback(() => {
    if (selectionPlan) void runMatchingEdits(selectionPlan)
  })
  const changes = (step: MatchingStep) => isPaired(step) === (step.action === 'remove')
  const selectionPairable = selectionPlan?.some(changes) ?? false
  const selectionPaired = selectionPlan !== null && !selectionPairable
  const editorMatching = useMemo(
    () =>
      matchingSelves
        ? {
            pairsRead,
            partners: sharedMatchingPartners,
            program: sourceProgram ? LIBRARY_NAME[sourceProgram] : '',
            selfIds: matchingSelves.map(({ id }) => id),
            collection: inRekordbox ? rekordboxCollection : programCollection,
            onPick: pickMatchingPartner,
            onRemove: removeSharedPartner,
            onAdd: addSharedPartner,
            onDismiss: dismissSuggestion,
            pairSelection: {
              count: matchingSelves.length,
              onPair: selectionPairable ? pairSelection : null,
              paired: selectionPaired,
            },
          }
        : selectedTracks.length > 1
          ? undefined
          : inRekordbox && selectedContentId
            ? {
                ...trackMatchingProps,
                partners: matchingPartners,
                program: LIBRARY_NAME.rekordbox,
                selfIds: [selectedContentId],
                collection: rekordboxCollection,
                suggested: suggestedForSelected,
                onPick: pickMatchingPartner,
                onRemove: removeMatchingPartner,
                onAdd: addMatchingPartner,
                onDismiss: dismissSuggestion,
              }
            : otherOpen && matchingSelfPath
              ? {
                  ...trackMatchingProps,
                  partners: otherPartners,
                  program: sourceProgram ? LIBRARY_NAME[sourceProgram] : '',
                  selfIds: [matchingSelfPath],
                  collection: programCollection,
                  suggested: suggestedForSelected,
                  onPick: pickMatchingPartner,
                  onRemove: removeMatchingPartner,
                  onAdd: addMatchingPartner,
                  onDismiss: dismissSuggestion,
                }
              : undefined,
    [
      pairsRead,
      matchingSelves,
      sharedMatchingPartners,
      removeSharedPartner,
      addSharedPartner,
      selectionPairable,
      selectionPaired,
      pairSelection,
      selectedTracks,
      inRekordbox,
      selectedContentId,
      matchingPartners,
      rekordboxCollection,
      suggestedForSelected,
      pickMatchingPartner,
      removeMatchingPartner,
      addMatchingPartner,
      dismissSuggestion,
      otherOpen,
      sourceProgram,
      matchingSelfPath,
      otherPartners,
      programCollection,
      trackMatchingProps,
    ],
  )
  const cueTrack = useMemo(
    () =>
      selectedCueId && selectedLabel !== undefined
        ? { contentId: selectedCueId, label: selectedLabel }
        : undefined,
    [selectedCueId, selectedLabel],
  )
  const rekordboxCue = useMemo(
    () =>
      selectedContentId && selectedPath !== undefined && selectedLabel !== undefined
        ? {
            contentId: selectedContentId,
            path: selectedPath,
            label: selectedLabel,
            programPath: selectedProgramPath,
          }
        : undefined,
    [selectedContentId, selectedPath, selectedLabel, selectedProgramPath],
  )
  // A row read from an open rekordbox playlist names its collection entry; any other track
  // is looked up by its file, and by its converted file when a conversion moved the entry.
  const trackRef = (t: TrackItem): PlaylistTrackRef => ({
    contentId: editableOpen ? playlistScope?.contentOf.get(t.id) : undefined,
    paths:
      t.outputPath && t.outputPath !== t.inputPath ? [t.inputPath, t.outputPath] : [t.inputPath],
  })
  // Adding by hand asks for repeats: the DJ who drops a track on a playlist that holds it, or
  // pastes a set that plays it twice, means another row, as the program itself would add.
  // Not where a playlist holds a track once: the writer would skip the repeat without a word.
  const askRepeats = SOURCE_PROGRAMS[editProgram].repeats && { repeats: true as const }
  // rekordbox asks before it adds a track the playlist already holds, so Surco does too: a
  // drop by reflex must not leave a second copy. Only what the playlist had counts, and a
  // playlist that cannot be read is added to as before rather than holding the gesture up.
  // Skipping sends the rest still with repeats: a writer told not to repeat would also drop
  // the second play of a pasted set that repeats a track on purpose.
  const addByHand = useStableCallback(
    async (
      node: SourceNode,
      tracks: PlaylistTrackRef[],
      send: (tracks: PlaylistTrackRef[], repeats: typeof askRepeats) => Promise<unknown>,
    ) => {
      if (!askRepeats) return send(tracks, false)
      const entries = await window.api.dj.playlist(editProgram, node.id).catch(() => [])
      const held = alreadyIn(entries, tracks)
      if (held === 0) return send(tracks, askRepeats)
      const fresh = notIn(entries, tracks)
      overlays.openConfirm({
        title: tr('confirm.repeatsTitle', { count: held, name: node.name }),
        message: tr('confirm.repeatsMessage', { count: held }),
        confirmLabel: tr('confirm.repeatsSkip'),
        cancelLabel: tr('confirm.repeatsAddAnyway'),
        onConfirm: () => {
          if (fresh.length > 0) void send(fresh, askRepeats)
        },
        onCancel: () => void send(tracks, askRepeats),
      })
    },
  )
  const addToRekordbox = useStableCallback(
    (node: SourceNode, targets: TrackItem[], beforeLinkId?: string) => {
      if (beforeLinkId !== undefined && rowsRenamed(node.id)) return
      const tracks = targets.map(trackRef)
      void addByHand(node, tracks, (sent, repeats) =>
        editRekordbox(
          {
            kind: 'add',
            playlistId: node.id,
            tracks: sent,
            ...repeats,
            ...(beforeLinkId !== undefined && { beforeLinkId }),
          },
          node.name,
        ),
      )
    },
  )
  const askWhereToAdd = useStableCallback(async (node: SourceNode, targets: TrackItem[]) => {
    const entries = await window.api.dj.playlist(editProgram, node.id).catch(() => null)
    if (!entries) {
      tellEdit(editProgram, { applied: false, reason: 'unreadable' })
      return
    }
    const byPath = new Map(tracksRef.current.map((t) => [t.inputPath.normalize('NFC'), t.meta]))
    const list = moveListOf(entries, (path) => {
      const meta = byPath.get(path)
      return meta?.title ? { title: meta.title, artist: meta.artist ?? '' } : undefined
    })
    // An empty playlist has one place, and nothing to ask.
    if (list.rows.length === 0) {
      addToRekordbox(node, targets)
      return
    }
    const [first] = targets
    overlays.openAddAt({
      list,
      adding: {
        count: targets.length,
        name: first.meta.title || first.listLabel || first.fileName,
        playlist: node.name,
      },
      onPick: (spot) => addToRekordbox(node, targets, spot.before ?? undefined),
    })
  })
  // Tracks dropped on a playlist in the tree: the rows a drag out of the list recorded
  // (lib/reorderDrag), which carry their rekordbox entry, or files from Finder. The record
  // is used whenever the drop brought no files or only those rows' files, so it does not
  // matter whether the OS drag delivers files back to this window; a Finder drop that finds
  // a stale record goes by its own files.
  const droppedRefs = (playlistId: string, files: File[]): PlaylistTrackRef[] => {
    const paths = files.map((f) => window.api.getPathForFile(f).normalize('NFC'))
    const byId = new Map(tracksRef.current.map((t) => [t.id, t]))
    const held = (draggedRows() ?? []).flatMap((key) => {
      const t = byId.get(trackIdOfKey(key))
      return t ? [t] : []
    })
    const heldPaths = new Set(held.map((t) => t.inputPath.normalize('NFC')))
    const fromList = held.length > 0 && paths.every((p) => heldPaths.has(p) || isDraggedPath(p))
    // A deck's title brings its file whether or not the list shows the track.
    const deck = draggedDeckTrack()
    const fromDeck = deck !== null && paths.every(isDraggedPath)
    clearDraggedRows()
    // The open playlist's own rows let go on its name (a drag to reorder that strayed over
    // the tree) are already in it: the DJ asked for no second copy, and rekordbox adds none.
    if (fromList && similarTo === null && playlistId === browser.playlist?.id) return []
    const byPath = new Map(tracksRef.current.map((t) => [t.inputPath.normalize('NFC'), t]))
    // The same for the deck's track let go on the open playlist that holds it.
    if (
      fromDeck &&
      similarTo === null &&
      playlistId === browser.playlist?.id &&
      listEntries?.some((e) => !e.separator && e.path?.normalize('NFC') === deck.path)
    )
      return []
    const deckTrack = fromDeck ? byPath.get(deck.path) : undefined
    return fromDeck
      ? [
          {
            ...(deckTrack ? trackRef(deckTrack) : { paths: [deck.path] }),
            ...(deck.program === editProgram && { contentId: deck.contentId }),
          },
        ]
      : fromList
        ? held.map(trackRef)
        : paths.map((p) => {
            const t = byPath.get(p)
            return t ? trackRef(t) : { paths: [p] }
          })
  }
  const dropOnRekordbox = useStableCallback((node: SourceNode, files: File[]) => {
    const tracks = droppedRefs(node.id, files)
    if (tracks.length > 0)
      void addByHand(node, tracks, (sent, repeats) =>
        editRekordbox({ kind: 'add', playlistId: node.id, tracks: sent, ...repeats }, node.name),
      )
  })
  // A drop on Prepare takes what P takes: each row as its program names it, and only tracks of
  // that program's collection.
  const dropOnPrepare = useStableCallback(async (files: File[]): Promise<void> => {
    if (!sourceProgram) return
    const program = sourceProgram
    const refs = droppedRefs(PREPARE_ID, files)
    if (refs.length === 0) return
    // A program Surco cannot write leaves the writes to rekordbox, so an id that came with the
    // drop (a deck playing from rekordbox) would name another track here.
    const idOf = (ref: PlaylistTrackRef) => (editProgram === program ? ref.contentId : undefined)
    const rowPaths = new Map(
      [...(playlistScope?.contentOf ?? [])].map(([id, contentId]) => [
        contentId,
        playlistScope?.rowPathOf.get(id),
      ]),
    )
    const loaded = new Map(tracksRef.current.map((t) => [t.inputPath.normalize('NFC'), t]))
    let collection = new Map<string, SourcePlaylistEntry>()
    if (refs.some((ref) => !idOf(ref))) {
      try {
        // Not ensureQueryData: it hands back a read the program has made out of date.
        const entries = await queryClient.fetchQuery({
          queryKey: ['source-playlist', program, ALL_TRACKS_ID],
          queryFn: readAllTracksOf(program),
          staleTime: Number.POSITIVE_INFINITY,
        })
        collection = reviewableByPath(entries)
      } catch {
        sayNotPrepared('sent')
        return
      }
    }
    const tracks: PreparedTrack[] = []
    const titles = new Map<string, string>()
    let missing = 0
    for (const ref of refs) {
      const contentId = idOf(ref)
      const held = ref.paths
        .map((path) => collection.get(path.normalize('NFC')))
        .find((entry) => entry !== undefined)
      const path = contentId ? (rowPaths.get(contentId) ?? ref.paths[0]) : held?.path
      if (!path) {
        missing++
        continue
      }
      tracks.push({ contentId: contentId ?? held?.contentId, path })
      const track = loaded.get(ref.paths[0].normalize('NFC'))
      titles.set(path, track ? noticeTitle(track) : baseName(path))
    }
    if (tracks.length > 0)
      await sendToPrepare(program, tracks, (added) => titles.get(added.path) as string)
    // Last, so of one drop the line keeps what was left out: what went in is seen in the list.
    if (missing > 0) {
      const prefix = SOURCE_PROGRAMS[program].edit?.messagePrefix ?? 'sources.edit.'
      toastReporter.reportNotice(tr(`${prefix}notInCollection`, { count: missing }), 'warn')
    }
  })
  const savePrepare = useStableCallback(async (program: DjProgram, name: string) => {
    // A pick the collection no longer has goes into no playlist, so it stays: taking it out
    // with the rest would lose it without a word.
    const held = heldIn(browser.prepared, preparedLists[program] ?? [])
    const tracks = browser.prepared.map((entry) => ({
      contentId: entry.contentId,
      paths: [entry.path as string],
    }))
    if (tracks.length === 0) return
    const leftOpen = showingOpening.current
    const result = await editRekordbox(
      { kind: 'create', parentId: 'root', name, folder: false, tracks },
      name,
    )
    const report = result.applied ? result.report : undefined
    // The report counts the tracks left out without naming them, so every pick stays.
    if (report && (report.notInCollection > 0 || report.ambiguous > 0)) return
    // Ordering it is what comes next. Before Prepare empties, or All tracks would show in
    // between, and not over another list the DJ opened while it was being written.
    if (result.applied && result.createdId && showingOpening.current === leftOpen)
      selectTreePlaylist({ id: result.createdId, name, kind: 'playlist', count: tracks.length }, [])
    if (result.applied) await emptyPrepare(program, held, name)
    else if ('queued' in result) await emptyPrepare(program, held)
  })
  const prepareNode = useMemo<PrepareNode | undefined>(
    () =>
      sourceProgram === null
        ? undefined
        : {
            onDropTracks: dropOnPrepare,
            ...(editableSource && {
              onSave: (name: string) => void savePrepare(sourceProgram, name),
            }),
            onEmpty: () => void emptyPrepare(sourceProgram, preparedLists[sourceProgram] ?? []),
          },
    [sourceProgram, editableSource, preparedLists, dropOnPrepare, savePrepare, emptyPrepare],
  )
  const createInRekordbox = useStableCallback((parentId: string, name: string, folder: boolean) => {
    void editRekordbox({ kind: 'create', parentId, name, folder }, name)
  })
  const reopenAt = (
    open: typeof browser.playlist,
    node: SourceNode,
    to: { id: string; name: string; folders: string[] },
  ) => {
    const reopened = idJoin ? reopenedPlaylist(open, node, to, idJoin) : null
    if (reopened) setPendingPartner(null)
    if (reopened) browser.selectPlaylist(reopened.node, reopened.folders)
  }
  const renameInRekordbox = useStableCallback(async (node: SourceNode, name: string) => {
    const open = browser.playlist
    const picks = playlistPicks.current
    const result = await editRekordbox({ kind: 'rename', playlistId: node.id, name }, node.name)
    if (!result.applied || !idJoin || !open || playlistPicks.current !== picks) return
    const above = node.id.split(idJoin).slice(0, -1)
    reopenAt(open, node, {
      id: [...above, name].join(idJoin),
      name,
      folders: open.folders.slice(0, above.length),
    })
  })
  const deleteInRekordbox = useStableCallback((node: SourceNode) => {
    void editRekordbox({ kind: 'delete', playlistId: node.id }, node.name)
  })
  const treeTop = useMemo(() => new Set((browser.tree ?? []).map((n) => n.id)), [browser.tree])
  const fixed = useMemo(
    () => (fixedNode ? (node: SourceNode) => fixedNode(node, treeTop.has(node.id)) : undefined),
    [fixedNode, treeTop],
  )
  const [lostFiles, setLostFiles] = useState<{
    program: DjProgram
    ids?: ReadonlySet<string>
  } | null>(null)
  const openLostFiles = useStableCallback(() => {
    if (sourceProgram) setLostFiles({ program: sourceProgram })
  })
  const repairLost = useStableCallback((picked: LostTrack[]) => {
    if (sourceProgram)
      setLostFiles({ program: sourceProgram, ids: new Set(picked.map((t) => t.contentId)) })
  })
  const showsLost = sourceProgram !== null && filterSelection.attention === 'lostFiles'
  const lostRead = useLostFiles(sourceProgram, showsLost)
  const lostIdle = useLostFilesIdle(sourceProgram)
  // A streaming track has no path: a playlist of only those misses no file.
  const filesUnplugged =
    filesAway && (browser.entries?.some((e) => !e.separator && e.path) ?? false)
  const lostHere = (read: LostFiles | undefined): LostTrack[] | undefined => {
    // The entries of a playlist on its way are not known yet, and all the library is not them.
    if (!read || (browser.playlist && !browser.entries)) return undefined
    return lostInView(read.tracks, browser.playlist ? (browser.entries ?? null) : null, search)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: lostHere reads only the rest
  const lostTracks = useMemo(
    () => lostHere(lostRead.data),
    [lostRead.data, browser.playlist, browser.entries, search],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: lostHere reads only the rest
  const lostCount = useMemo(
    () => (lostTracks ?? lostHere(lostIdle))?.length,
    [lostTracks, lostIdle, browser.playlist, browser.entries, search],
  )
  const [pasteTracklist, setPasteTracklist] = useState<PasteTracklistOpening | null>(null)
  const openPasteTracklist = useStableCallback((node: SourceNode, create: boolean) =>
    setPasteTracklist({ node, create }),
  )
  const addPastedTracklist = useStableCallback(
    async (tracks: PlaylistTrackRef[], newName: string | null) => {
      if (!pasteTracklist) return
      const { node, create } = pasteTracklist
      if (create && newName) {
        await askToApplyEdit()
        await editRekordboxAfterAsking(
          {
            kind: 'create',
            parentId: node.id,
            name: newName,
            folder: false,
            tracks,
            ...askRepeats,
          },
          newName,
        )
        return
      }
      // The question about repeats comes before the one about closing the program, as on a
      // drop: a DJ who backs out of the add is not asked to close rekordbox for nothing.
      await addByHand(node, tracks, async (sent, repeats) => {
        await askToApplyEdit()
        return editRekordboxAfterAsking(
          { kind: 'add', playlistId: node.id, tracks: sent, ...repeats },
          node.name,
        )
      })
    },
  )
  const moveInTree = useStableCallback(
    async (node: SourceNode, parentId: string, beforeId: string | null, folders: string[]) => {
      const open = browser.playlist
      const picks = playlistPicks.current
      const result = await editRekordbox(
        { kind: 'moveNode', playlistId: node.id, parentId, beforeId },
        node.name,
      )
      if (result.applied && idJoin && playlistPicks.current === picks)
        reopenAt(open, node, {
          id: parentId === 'root' ? node.name : `${parentId}${idJoin}${node.name}`,
          name: node.name,
          folders,
        })
    },
  )
  const sortInTree = useStableCallback(async (node: SourceNode, ids: string[]) => {
    const was = (node.children ?? []).map((n) => n.id)
    // The Undo outlives the tab: it writes to the program sorted, whichever is open by then.
    const program = editProgram
    const save = editRekordboxRaw
    const result = await editRekordbox({ kind: 'sortNodes', parentId: node.id, ids }, node.name)
    if (!result.applied && !('queued' in result)) return
    toastReporter.reportUndo(tr('notices.folderSorted', { name: node.name }), () => {
      return askToApply([program])
        .then(() =>
          save({ kind: 'sortNodes', parentId: node.id, ids: was }, node.name, {
            waitsForReread: false,
          }),
        )
        .then(({ applied }) => applied)
    })
  })
  const treeEdit = useMemo(
    () => ({
      onCreate: createInRekordbox,
      onDropTracks: dropOnRekordbox,
      ...(canRename && { onRename: renameInRekordbox }),
      onDelete: deleteInRekordbox,
      ...(readsCollection && { onPasteTracklist: openPasteTracklist }),
      onSession: (node: SourceNode) => openSessionAt(node.id),
      onFill: openSessionFill,
      ...(canMoveNode && { onMove: moveInTree }),
      ...(canSortNodes && { onSort: sortInTree }),
      ...(sourceProgram && SOURCE_PROGRAMS[sourceProgram].crates && { crates: true as const }),
      ...(noFolders && { folders: false as const }),
    }),
    [
      createInRekordbox,
      dropOnRekordbox,
      renameInRekordbox,
      deleteInRekordbox,
      openPasteTracklist,
      openSessionAt,
      openSessionFill,
      moveInTree,
      sortInTree,
      sourceProgram,
      canRename,
      canMoveNode,
      canSortNodes,
      noFolders,
      readsCollection,
    ],
  )
  const selectTreePlaylist = useStableCallback((node: SourceNode, folders: string[]) => {
    setSidebarPeek(false)
    closeReviewForPick()
    selectPlaylist(node, folders)
  })
  const exportTreeToUsb = useStableCallback(() => {
    if (treeUsbProgram) openUsbExport(null, treeUsbProgram)
  })
  // Read at drop time, so a re-read landing mid-drag still names the dragged rows. Each shown
  // row is one row of the playlist, so a repeated track moves one copy at a time; a
  // separator key is its own link.
  const linkFor = (key: string): string => playlistScope?.rowLinkOf.get(key) ?? key
  // Plain ⌫, ⇧↑/↓ and the menu key act on the focused row, so the focus goes with a selection
  // renamed or put back on another row. Only from a row of the list: focus held anywhere else
  // stays.
  const focusedRow = (): HTMLElement | undefined =>
    [...rowEls.current.values()].find((row) => row === document.activeElement)
  const focusRowFromList = (key: string | null): void => {
    if (key === null || !focusedRow()) return
    const mounted = rowEls.current.get(key)
    if (mounted) {
      mounted.focus({ preventScroll: true })
      return
    }
    revealRowRef.current?.(key)
    focusWhenMounted(rowEls.current, key)
  }
  const shownLinks = (): string[] => visibleKeys.map(linkFor)
  // The rows on screen, each as its key and the playlist row behind it: two lists that read
  // the same here give every key the same row.
  const shownRows = useStableCallback((): string =>
    visibleKeys.map((key) => `${key}\n${linkFor(key)}`).join('\n'),
  )
  // An edit refused, or queued for when the program closes, reads back with the rows where
  // they were. The selection goes back to the one saved at the first such edit only when it
  // is certain that its keys name the same rows: every edit after it was left out too, each
  // pressed from the selection the one before left, the selection is still the last one's,
  // and the list reads row by row as it did at that press. Anything else (an edit written
  // after one that was not, a search typed meanwhile, another row picked) and the keys may
  // count other copies: the rows of the tracks renamed leave the selection, since no
  // highlight is better than one on the wrong copy, which the next ⌫ would take.
  const settleFlight = useStableCallback((flight: RowFlight): void => {
    if (flight.playlistId !== browser.playlist?.id) return
    const from = flight.gestures.slice(flight.gestures.findIndex((g) => !g.applied))
    const back = from[0]
    const certain =
      from.every((g, i) => !g.applied && (i === 0 || g.before === from[i - 1].left)) &&
      selection === from[from.length - 1].left &&
      back.rows === shownRows()
    if (certain) {
      if (back.before === selection) return
      setSelection(back.before)
      focusRowFromList(back.focused ?? back.before.anchor)
      return
    }
    const renamed = new Set(flight.gestures.flatMap((g) => g.renamed))
    if (selection.ids.some((key) => renamed.has(trackIdOfKey(key))))
      setSelection([...renamed].reduce(deselect, selection))
  })
  // A move or a removal renames the selection at the press, for the list as the program
  // will hold it once it takes the edit. Each is answered on its own and each was pressed
  // over the ones before it, so those still unanswered in a playlist are one flight, settled
  // when the last of them answers, which is when the playlist is read again.
  const rowsInFlight = useRef<RowFlight | null>(null)
  const [, drawAgain] = useState(0)
  const flyRowGesture = useStableCallback(
    (gesture: RowGesture, sent: Promise<{ applied: boolean }>): void => {
      const playlistId = browser.playlist?.id
      const open = rowsInFlight.current
      const flight =
        open && open.playlistId === playlistId ? open : { playlistId, gestures: [], pending: 0 }
      rowsInFlight.current = flight
      flight.gestures.push(gesture)
      flight.pending += 1
      // An edit that fails instead of answering was not taken, as far as Surco can tell, and
      // still closes the flight: left open, every later edit would wait on it.
      const taken = sent.then(
        (result) => result.applied,
        () => false,
      )
      void taken.then((applied) => {
        gesture.applied = applied
        flight.pending -= 1
        if (flight.pending > 0) return
        if (rowsInFlight.current === flight) rowsInFlight.current = null
        if (flight.gestures.every((g) => g.applied)) return
        // The playlist was read again before this answer, but the list may not be drawn with
        // it yet: it is drawn now, and the flight settled over it before any other key or
        // click can act on a selection not yet put right.
        flushSync(() => drawAgain((n) => n + 1))
        flushSync(() => settleFlight(flight))
      })
    },
  )
  const shownOrder = (): string[] =>
    orderKeysOf(visibleKeys, shownSeparators, playlistScope?.trailingSeparators)
  // `moved` is every line of the playlist as the edit leaves it, by key.
  const sendNewOrder = (
    moved: string[] | null,
    send: () => Promise<RekordboxEditResult>,
  ): Promise<RekordboxEditResult> | undefined => {
    if (!browser.playlist) return
    // Row keys count the copies on screen: a copy moved past the other takes its key, so the
    // selection is renamed with the rows, as the list is reordered before the write lands.
    const rows = new Set(visibleKeys)
    const left = moved ? moved.filter((key) => rows.has(key)) : visibleKeys
    const followed = followRows(selection, visibleKeys, left)
    if (followed) {
      setSelection(followed)
      focusRowFromList(followed.anchor)
    }
    const sent = send()
    flyRowGesture(
      {
        rows: shownRows(),
        before: selection,
        left: followed ?? selection,
        renamed: tracksRenamed(visibleKeys, left),
        applied: false,
      },
      sent,
    )
    return sent
  }
  // A new order is worked out over the lines drawn, which an undo or a redo under way is about to
  // change, so it is not made and the DJ is told. Nothing was done, so an Undo that has no other
  // way back stays on the line and this waits for it. A key held down says it once.
  const takeHeldBack = useRef<(() => void) | undefined>(undefined)
  const tellHeldBack = (text: string): void => {
    takeHeldBack.current?.()
    takeHeldBack.current = lineStore.arrive({ text, tone: 'warn', testid: 'rekordbox-edit-notice' })
  }
  const orderHeld = (): boolean => {
    if (!undoPending()) {
      takeHeldBack.current?.()
      return false
    }
    tellHeldBack(tr('notices.orderNotMade', { name: browser.playlist?.name ?? '' }))
    return true
  }
  const moveRows = (keys: string[], beforeKey: string | null, nudge: boolean): void => {
    if (!browser.playlist || orderHeld()) return
    const { id, name } = browser.playlist
    const edit: OrderEdit = {
      kind: 'move',
      playlistId: id,
      linkIds: keys.map(linkFor),
      beforeLinkId: beforeKey === null ? null : linkFor(beforeKey),
    }
    void sendNewOrder(
      moveBefore(shownOrder(), (key) => key, new Set(keys), beforeKey),
      () => editOrder(edit, name, nudge),
    )
  }
  const moveInRekordbox = useStableCallback((keys: string[], beforeKey: string | null) =>
    moveRows(keys, beforeKey, false),
  )
  // Armed by a new order: the list goes to the row that moved once it is drawn. `row` is the one
  // that had the focus when an undo began, null when it was anywhere else.
  const revealMoved = useRef<{ undoing: boolean; row: Element | null } | null>(null)
  // A row put back under another sort, or behind something that covers the list, moves unseen.
  const seesOrder = useStableCallback(
    (playlistId: string): boolean =>
      browser.playlist?.id === playlistId && reorderEnabled && !listCovered && maximized === null,
  )
  // The playlist whose order is being undone or redone, until its rows are the ones there.
  const orderComingBack = useRef<string | null>(null)
  // Takes a playlist back to how it read before `change`, whichever one is open.
  const putOrder = useStableCallback(
    async (
      made: OrderMade,
      change: OrderChange,
      name: string,
      said: 'orderBack' | 'orderRedone',
    ): Promise<OrderUndone> => {
      const focused = focusedRow() ?? null
      await made.written.catch(() => {})
      const { playlistId } = made
      const open = browser.playlist?.id === playlistId
      const waiting = made.waiting
      // Still waiting for the program to close, so it is taken out of the queue. Most programs
      // show the playlist without what waits, and nothing would be there to put back.
      if (
        waiting.length > 0 &&
        waiting.length === made.writes &&
        (await window.api.dj.withdrawEdits(editProgram, waiting).catch(() => false))
      ) {
        made.writes = 0
        made.waiting = []
        await rereadPlaylists(queryClient, hashKey(['source-playlist', editProgram, playlistId]))
          .own
        if (!seesOrder(playlistId)) sayBack(tr(`notices.${said}`, { name }))
        return 'done'
      }
      const now = await window.api.dj.playlist(editProgram, playlistId).catch(() => null)
      if (!now) {
        tellEdit(editProgram, { applied: false, reason: 'unreadable' })
        return 'kept'
      }
      const linkIds = linksBefore(change, now)
      if (!linkIds) {
        tellEdit(editProgram, { applied: false, reason: 'stale' }, playlistId, name)
        return 'gone'
      }
      const edit: OrderEdit = { kind: 'reorder', playlistId, linkIds }
      const order = shownOrder()
      const keyOf = new Map(order.map((key) => [linkFor(key), key]))
      const moved = linkIds.flatMap((link) => keyOf.get(link) ?? [])
      const drawn = open && reorderEnabled && moved.length === order.length
      // The list follows the selection only when what moved is what is selected.
      revealMoved.current =
        drawn && selectedKey !== null && moved.indexOf(selectedKey) !== order.indexOf(selectedKey)
          ? { undoing: true, row: focused }
          : null
      const write = (): Promise<RekordboxEditResult> =>
        editRekordbox(edit, name, { waitsForReread: false })
      const result = await (drawn ? sendNewOrder(moved, write) : write())
      if (!result) return 'kept'
      if ('reason' in result) return result.reason === 'stale' ? 'gone' : 'kept'
      made.writes = 1
      made.waiting = 'queued' in result ? [result.opId] : []
      if (!seesOrder(playlistId)) sayBack(tr(`notices.${said}`, { name }))
      return 'done'
    },
  )
  const bringOrderBack = useStableCallback(
    async (...args: Parameters<typeof putOrder>): Promise<OrderUndone> => {
      orderComingBack.current = args[0].playlistId
      try {
        return await putOrder(...args)
      } finally {
        orderComingBack.current = null
      }
    },
  )
  const moveToSpot = useStableCallback(
    (picked: string[], spot: MoveSpot, wholeBlocks: boolean): void => {
      if (!browser.playlist || !reorderEnabled || orderHeld()) return
      const { id, name } = browser.playlist
      const order = shownOrder()
      const keys = order.filter((key) => picked.includes(key))
      if (!wholeBlocks) {
        const moved = moveBefore(order, (key) => key, new Set(keys), spot.before)
        if (!moved || moved.every((key, i) => key === order[i])) return
        revealMoved.current = { undoing: false, row: null }
        moveInRekordbox(keys, spot.before)
        return
      }
      // Worked out over every entry of the playlist and not only the rows on screen: one with
      // no file is not drawn, and a row the order does not name is sent to the end.
      const entries = browser.entries ?? []
      const breaks = new Set(entries.flatMap((e) => (e.separator && e.linkId ? [e.linkId] : [])))
      const links = entries.flatMap((e) => e.linkId ?? [])
      const linkIds = blocksMoved(
        links,
        (link) => breaks.has(link),
        new Set(keys.map(linkFor)),
        spot.after === null ? null : linkFor(spot.after),
      )
      if (linkIds.every((link, i) => link === links[i])) return
      revealMoved.current = { undoing: false, row: null }
      const keyOf = new Map(order.map((key) => [linkFor(key), key]))
      void sendNewOrder(
        linkIds.flatMap((link) => keyOf.get(link) ?? []),
        () => editOrder({ kind: 'reorder', playlistId: id, linkIds }, name),
      )
    },
  )
  const readMoveList = useStableCallback(
    (): MoveList => ({
      rows: visibleRows.map((track, i) => ({
        key: visibleKeys[i],
        title: track.meta.title || track.listLabel || track.fileName,
        artist: track.meta.artist ?? '',
      })),
      order: shownOrder(),
    }),
  )
  // The row can land far from where it was, so the list follows it once it is drawn there.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the new order is what it waits for
  useEffect(() => {
    const moved = revealMoved.current
    if (!moved) return
    revealMoved.current = null
    revealSelectedNow()
    // From the cue editor or a field the focus would land behind it, and the next ⌫ would take
    // the row out of the playlist. Drawn far away, the row that had it is mounted again.
    const lost =
      moved.row !== null && !moved.row.isConnected && document.activeElement === document.body
    const follows = lost || (focusedRow() && (!moved.undoing || moved.row))
    if (selectedKey && follows) focusWhenMounted(rowEls.current, selectedKey)
  }, [visibleKeys, revealSelectedNow])
  const renumberReason = renumberReasonOf({
    canReorder:
      crateOpen &&
      canEdit(sourceEdit, 'move') &&
      !(sourceProgram === 'serato' && seratoCrateSpansDisks(browser.entries ?? [])),
    search,
    deferredSearch,
    sortBy,
    unshown: hasUnshownTracks(browser.entries ?? [], new Set(shownLinks())),
  })
  // The write can wait on the close-the-program dialog, so what is on screen when it lands is
  // read from here, not from the render the press came from.
  const onScreen = useRef({ playlistId: browser.playlist?.id, sortBy, inPlayer })
  onScreen.current = { playlistId: browser.playlist?.id, sortBy, inPlayer }
  const renumberInRekordbox = useStableCallback(async () => {
    if (!browser.playlist || orderHeld()) return
    const launched = { playlistId: browser.playlist.id, sortBy, inPlayer }
    const result = await editOrder(
      {
        kind: 'reorder',
        playlistId: browser.playlist.id,
        linkIds: shownLinks(),
      },
      browser.playlist.name,
    )
    const now = onScreen.current
    if (
      result.applied &&
      now.inPlayer === launched.inPlayer &&
      now.playlistId === launched.playlistId &&
      now.sortBy === launched.sortBy
    )
      setSortBy('import')
  })
  // The Player offers it in the # menu on any tab; Lista at the foot of its sort menu, and only
  // over a playlist, the one place it can mean anything there.
  const renumber = useMemo(
    () =>
      inPlayer || crateOpen ? { reason: renumberReason, onRun: renumberInRekordbox } : undefined,
    [inPlayer, crateOpen, renumberReason, renumberInRekordbox],
  )
  // Rows asked out of a playlist and not answered yet, each as its playlist and link. The
  // answer comes once the playlist is read again; until then such a row is still on screen,
  // and the landing of its removal names it by the key the copy under it will take. Asking
  // again would have the program refuse a link it no longer has, so those rows are left
  // out; which other copy a second press meant is not known, so none is sent in its place.
  const removing = useRef(new Set<string>())
  const askedOut = (linkId: string): boolean =>
    removing.current.has(`${browser.playlist?.id}\n${linkId}`)
  // Where a row is named by its place, an undo or a redo of the order under way leaves its name to
  // another row, which may be the same track, until the playlist is read again.
  const rowsRenamed = (playlistId: string): boolean => {
    if (!SOURCE_PROGRAMS[editProgram].linksByPlace || orderComingBack.current !== playlistId)
      return false
    tellHeldBack(
      [
        tr('queueNotice.listNotChanged', { playlist: browser.playlist?.name ?? '' }),
        tr('queueNotice.why.listChanged', { program: LIBRARY_NAME[editProgram] }),
      ].join(' · '),
    )
    return true
  }
  const removeFromRekordbox = useStableCallback((linkIds: string[]) => {
    const playlist = browser.playlist
    if (!playlist || rowsRenamed(playlist.id)) return undefined
    const asked = (linkId: string): string => `${playlist.id}\n${linkId}`
    const fresh = linkIds.filter((linkId) => !askedOut(linkId))
    if (fresh.length === 0) return undefined
    for (const linkId of fresh) removing.current.add(asked(linkId))
    return editRekordbox(
      { kind: 'remove', playlistId: playlist.id, linkIds: fresh },
      playlist.name,
    ).finally(() => {
      for (const linkId of fresh) removing.current.delete(asked(linkId))
    })
  })
  const removeSeparator = useStableCallback((key: string) => {
    void removeFromRekordbox([key])
  })
  const removeLabel = inPrepare
    ? tr('sources.menu.removeFromPrepare')
    : matchingOpen && browser.playlist
      ? tr('sources.menu.removeFrom', { name: browser.playlist.name })
      : removablePlaylist
        ? tr('sources.menu.removeFrom', { name: removablePlaylist.name })
        : undefined
  // The playlist rows behind rows on screen. Each copy of a repeated track is a row of its
  // own under any sort, so one goes and the other stays.
  const linksOfRows = (rows: readonly string[]): string[] =>
    rows.flatMap((key) => playlistScope?.rowLinkOf.get(key) ?? [])
  // The DJ's playlist has no undo in Surco: one row goes in one click, as the list's own
  // remove does, and several ask first, naming the playlist they leave.
  const removeFromPlaylist = (picked: readonly string[], onRemoved?: () => void): void => {
    const playlist = removablePlaylist
    if (!playlist || !sourceProgram) return
    // Only the rows that will be sent: the confirm counts them, and a press on rows that are
    // all on their way out asks nothing.
    const rows = picked.filter((key) => linksOfRows([key]).some((linkId) => !askedOut(linkId)))
    if (rows.length === 0) return
    const remove = () => {
      const sent = removeFromRekordbox(linksOfRows(rows))
      if (!sent) return
      // Before the landing, which names its row by the key it will have: a selected row that
      // goes leaves the selection, or the copy that takes its key would be selected for it.
      const doomed = new Set(rows)
      const keys = visibleKeysRef.current
      const left = keys.filter((key) => !doomed.has(key))
      // The selection before the press and the one it leaves, landing included, read where
      // each takes effect: the confirm can be answered renders after it was opened.
      const gesture: RowGesture = {
        rows: shownRows(),
        before: selectionRef.current,
        left: selectionRef.current,
        renamed: tracksRenamed(keys, left),
        // ⌫ acts on the focused row, selected or not: that is the row to go back to.
        focused: focusedRowKey(),
        applied: false,
      }
      setSelection((now) => {
        gesture.before = now
        return followRows(now, keys, left) ?? now
      })
      onRemoved?.()
      setSelection((now) => {
        gesture.left = now
        return now
      })
      flyRowGesture(gesture, sent)
    }
    if (rows.length === 1) {
      remove()
      return
    }
    overlays.openConfirm({
      title: tr('confirm.removeFromPlaylistTitle', { count: rows.length, name: playlist.name }),
      message: tr('confirm.removeFromPlaylistMessage', { program: LIBRARY_NAME[sourceProgram] }),
      confirmLabel: tr('confirm.removeFromPlaylistConfirm'),
      destructive: true,
      onConfirm: remove,
    })
  }
  const removeLost = useStableCallback((picked: LostTrack[]) => {
    const playlist = removablePlaylist
    if (!playlist || !sourceProgram) return
    const links = linksOfLost(picked, browser.entries ?? [])
    const remove = (): void => void removeFromRekordbox(links)
    if (links.length < 2) return remove()
    overlays.openConfirm({
      title: tr('confirm.removeFromPlaylistTitle', { count: links.length, name: playlist.name }),
      message: tr('confirm.removeFromPlaylistMessage', { program: LIBRARY_NAME[sourceProgram] }),
      confirmLabel: tr('confirm.removeFromPlaylistConfirm'),
      destructive: true,
      onConfirm: remove,
    })
  })
  const deleteLost = useStableCallback((picked: LostTrack[]) => {
    const program = sourceProgram
    if (!program) return
    const count = picked.length
    overlays.openConfirm({
      title: tr('lostFiles.deleteTitle', { count, program: LIBRARY_NAME[program] }),
      message: tr('lostFiles.deleteMessage'),
      confirmLabel: tr('lostFiles.deleteConfirm'),
      destructive: true,
      onConfirm: async () => {
        const left = await window.api.lostFiles
          .remove(
            program,
            picked.map((t) => t.contentId),
          )
          .catch(() => [])
        for (const read of ['lost-files', 'source-playlist', 'source-collection'])
          void queryClient.invalidateQueries({ queryKey: [read, program] })
        void queryClient.invalidateQueries({ queryKey: ['source-tree'] })
        if (left.length < count)
          lineStore.fail({
            key: `lost-files:${program}`,
            text: { key: 'lostFiles.notDeleted', values: { count: count - left.length } },
            testid: 'app-error',
          })
        else lineStore.settle(`lost-files:${program}`)
      },
    })
  })
  // Inside a playlist the program can edit, taking a track out means out of that playlist,
  // whichever way it is asked; the list in Surco is only a view of it. There the removal goes
  // by row, as in the program; everywhere else a row is its track.
  const removeTargets = useStableCallback(
    (targets: TrackItem[], rows: readonly string[], onRemoved?: () => void): void =>
      inPrepare
        ? void removeFromPrepare(targets, onRemoved)
        : matchingOpen
          ? removeFromMatching(targets, onRemoved)
          : removablePlaylist
            ? removeFromPlaylist(rows, onRemoved)
            : dropFromList(targets, onRemoved),
  )
  const insertSeparatorAt = useStableCallback((key: string) => {
    const beforeLinkId = playlistScope?.rowLinkOf.get(key)
    if (!browser.playlist || !beforeLinkId || rowsRenamed(browser.playlist.id)) return
    void editRekordbox(
      { kind: 'insertSeparator', playlistId: browser.playlist.id, beforeLinkId },
      browser.playlist.name,
    )
  })
  const insertsSeparator = browser.canInsertSeparator && canEdit(sourceEdit, 'insertSeparator')
  const reorder = useMemo(
    () =>
      reorderEnabled
        ? {
            onMove: moveInRekordbox,
            onRemoveSeparator: removeSeparator,
            ...(insertsSeparator && { onInsertSeparator: insertSeparatorAt }),
          }
        : undefined,
    [reorderEnabled, moveInRekordbox, removeSeparator, insertsSeparator, insertSeparatorAt],
  )
  // The keyboard twin of a drag: the same lines the list counts, the same keys it moves and
  // the same write, so ⌥⌘↑/↓ lands where dropping the rows one line over would.
  const moveSelectedRows = useStableCallback((dir: -1 | 1): void => {
    const order = orderKeysOf(
      rowKeys(visibleRows),
      shownSeparators,
      playlistScope?.trailingSeparators,
    )
    const moving = order.filter((k) => selectedKeySet.has(k))
    const before = stepBefore(order, new Set(moving), dir)
    if (before !== undefined) moveRows(moving, before, true)
  })
  const tellReorderBlocked = useStableCallback((): void => {
    sayResult(tr('sources.reorder.hint'), 'plain', 'reorder-hint')
  })
  // Llevar a offers the other programs the rail draws. Held by its names, since the rail's
  // list is a new array whenever Settings change and the tree is memoized.
  const takeKey = sourceProgram
    ? takeTargetsOf(sourceProgram, browser.sources, window.api.platform).join(' ')
    : ''
  const takeTargets = useMemo(
    () => (takeKey === '' ? [] : (takeKey.split(' ') as DjProgram[])),
    [takeKey],
  )
  // The modal ticks what was right-clicked in a tree without Surco's own views or anything
  // that cannot travel. A folder is ticked as the playlists under it, as the modal's tree
  // holds only playlist ids; the collection is ALL_TRACKS_ID, which main reads as everything.
  const takeFromTree = useStableCallback((node: SourceNode, to: DjProgram): void => {
    if (!sourceProgram) return
    const nodes = travellingTree(
      sourceProgram,
      (browser.tree ?? []).filter(
        (n) =>
          n.id !== RECENTLY_ADDED_ID &&
          n.id !== TO_REVIEW_ID &&
          n.id !== PREPARE_ID &&
          n.id !== MATCHING_ID,
      ),
      true,
      smartTree.smart?.idsHere,
    )
    const travelling = (of: SourceNode[]): SourceNode | undefined =>
      of.find((n) => n.id === node.id) ??
      of.map((n) => travelling(n.children ?? [])).find((n) => n !== undefined)
    const folder = node.kind === 'folder' ? travelling(nodes) : undefined
    const playlistIds = folder ? playlistIdsUnder(folder) : [node.id]
    setTransferModal({ request: { from: sourceProgram, to, playlistIds }, nodes })
  })
  // The right-clicked row acts with the selection it belongs to through App's existing
  // menuTargets (the one remove and trash use). Added tracks therefore go in working-list
  // order, which is the order they were loaded in.
  const trackMenuPlaylist = (track: TrackItem, rowKey: string): TrackPlaylistMenu | undefined => {
    if (!editableSource || !browser.tree) return undefined
    const playlist = browser.playlist
    return {
      targets: flattenPlaylists(browser.tree).filter(
        (h) =>
          h.node.id !== playlist?.id &&
          h.node.id !== RECENTLY_ADDED_ID &&
          h.node.id !== ALL_TRACKS_ID &&
          h.node.id !== MATCHING_ID &&
          h.node.id !== TO_REVIEW_ID &&
          h.node.id !== PREPARE_ID &&
          !h.node.smart &&
          !smartTree.smart?.idsHere.has(h.node.id) &&
          fixed?.(h.node) !== 'locked',
      ),
      openName: crateOpen && playlist && canEdit(sourceEdit, 'remove') ? playlist.name : null,
      canInsertSeparator: insertsSeparator,
      ...(crateOpen &&
        canEdit(sourceEdit, 'move') && {
          move: {
            onPick: () => overlays.openMoveTo(menuRows(rowKey)),
            blocked: reorderEnabled ? undefined : tr('sources.reorder.hint'),
          },
        }),
      onAddTo: (node) => addToRekordbox(node, menuTargets(track.id)),
      ...(canEdit(sourceEdit, 'move') && {
        onAddAt: (node) => void askWhereToAdd(node, menuTargets(track.id)),
      }),
      ...(canEdit(sourceEdit, 'insertSeparator') && {
        onInsertSeparator: () => insertSeparatorAt(rowKey),
      }),
      // Only where separators are drawn (the playlist's own order): under another sort the
      // one "above" is neither on screen nor above the row as shown.
      onRemoveSeparatorAbove:
        sortBy === 'import' &&
        canEdit(sourceEdit, 'remove') &&
        playlistScope?.separatorBefore.get(rowKey)?.length
          ? () => {
              const above = playlistScope.separatorBefore.get(rowKey)
              if (above?.length) removeSeparator(above[above.length - 1])
            }
          : undefined,
      ...(removablePlaylist && { onRemove: () => removeFromPlaylist(menuRows(rowKey)) }),
    }
  }
  const loadedInPlayer = (track: TrackItem): boolean =>
    playerVisible && playerTrack?.id === track.id
  // On the loaded track the menu says Play or Pause, so it resumes or pauses it; the double
  // click's toggle would close the player instead.
  const playFromMenu = useStableCallback((track: TrackItem) => {
    if (loadedInPlayer(track)) playPause()
    else toggleTrack(track)
  })
  // Return never stops a track: on the loaded one it resumes a pause and leaves a sounding
  // one alone, since the player already follows the selection; any other row starts.
  const playFromKey = useStableCallback((track: TrackItem) => {
    if (!loadedInPlayer(track)) toggleTrack(track)
    else if (audioRef.current?.paused) playPause()
  })
  // What the right-click menu offers is App's decision (its actions route through the
  // confirm dialog, the toasts and the clipboard state up here); when and where it opens
  // stays TrackList's. Stable so the memoized list never re-renders for a handler change.
  const readConvertLabel = useStableCallback(
    () => editorConvertLabelRef.current || tr('commands.processCurrent'),
  )
  const renderTrackMenu = useStableCallback(
    (menu: TrackMenuState, close: () => void): React.ReactNode => {
      const unmatch = unmatchPairOf(menu)
      const targets = menuTargets(menu.track.id)
      const block = matchingBlockEdits(menu, targets)
      const reverse = block?.reverse
      const leave = unmatch ? null : block?.leave
      const merge = matchingMergeEdits(targets)
      const matchBlock = merge ? null : matchBlockOf(menu.track)
      return (
        <TrackContextMenu
          track={menu.track}
          x={menu.x}
          y={menu.y}
          onClose={close}
          onPlay={playFromMenu}
          playing={loadedInPlayer(menu.track) && audioRef.current?.paused === false}
          convertLabel={<LiveLabel subscribe={subscribeConvertLabel} read={readConvertLabel} />}
          canConvert={targets.length > 1 ? canProcessAll : canProcessSelected}
          onConvert={() => convertFromMenu(menu.track)}
          // The new tracks open in Lista, and leaving the player ejects both decks.
          onSplitSide={inPlayer ? undefined : () => splitOrRecut(menu.track)}
          onSearch={onSearchTrack}
          searchTargets={webSearchTargets(
            settings?.searchProviders ?? DEFAULT_SEARCH_PROVIDERS,
            !!settings?.beatportUsername,
          )}
          onSearchWeb={searchTrackWeb}
          onOpenDiscogs={discogsReleasePage(menu.track.meta) ? openDiscogsPage : undefined}
          onStartOver={startOverTrack}
          onStartSession={
            // Prepare is Surco's own list: a session started from its id would read it empty.
            sessionProgram && browser.playlist && browser.playlist.id !== PREPARE_ID
              ? openSessionFromTrack
              : undefined
          }
          onMatch={
            matchBlock
              ? () => void runMatchingEdits(matchBlock)
              : ((m) =>
                  m && !unmatch
                    ? () => void editMatching('add', m.pair, m.label, m.paths)
                    : undefined)(matchPairOf(menu.track))
          }
          onFindSimilar={browser.source === null ? undefined : () => findSimilar(menu.track)}
          findSimilarDisabled={
            similarStatus.state === 'downloading' || similarStatus.state === 'unknown'
          }
          matchesBlock={matchBlock !== null}
          onUnmatch={
            unmatch
              ? () => void editMatching('remove', unmatch.pair, unmatch.label, unmatch.paths)
              : undefined
          }
          onReverseMatch={reverse ? () => void runMatchingEdits(reverse) : undefined}
          onLeaveMatch={leave ? () => void runMatchingEdits(leave) : undefined}
          onMergeMatch={merge ? () => void runMatchingEdits(merge) : undefined}
          onCopyMeta={onCopyMeta}
          onCopyPath={onCopyPath}
          onPasteMeta={onPasteMetaMenu}
          canPasteMeta={copiedMeta !== null}
          onRemove={() => removeFromList(menu.rowKey)}
          removeLabel={removeLabel}
          multi={menuTargets(menu.track.id).length > 1}
          onTrash={onTrashRow}
          musicTab={browser.source === 'appleMusic'}
          onInfo={overlays.openInfo}
          hasBackup={backupAtByPath.has(menu.track.inputPath)}
          onOpenBackup={onOpenBackup}
          playlist={trackMenuPlaylist(menu.track, menu.rowKey)}
          prepare={
            sourceProgram
              ? {
                  inside: inPrepare,
                  shortcut: hintFor('add-to-prepare'),
                  onPick: () =>
                    inPrepare ? removeFromList(menu.rowKey) : addToPrepare(menu.rowKey),
                }
              : undefined
          }
          takeTo={
            sourceProgram && !inPlayer
              ? {
                  targets: takeTargets,
                  onTake: (to) =>
                    setTransferModal({
                      request: {
                        from: sourceProgram,
                        to,
                        paths: targets.map((t) => t.inputPath),
                      },
                      nodes: [],
                    }),
                }
              : undefined
          }
          decks={
            inPlayer
              ? {
                  onLoad: (deck) => (deck === 'a' ? loadRowA : loadRowB)(menu.track.id),
                  onEdit: () => editTrack(menu.track.id),
                  off: menu.track.metaFileMissing
                    ? tr('player.offMissing')
                    : rowTakesDeck(menu.track.id)
                      ? undefined
                      : tr('player.offLibrary'),
                  keys: {
                    a: hintFor('player-load-a'),
                    b: hintFor('player-load-b'),
                    edit: hintFor('player-edit'),
                  },
                }
              : undefined
          }
        />
      )
    },
  )
  // ⌘K twins of the Editor's Eraser / Tag buttons, acting on the current selection so they
  // work without the editor focused. clearMeta mirrors clearAllMeta (single-track clear also
  // un-matches and re-probes); deriveTags mirrors deriveFromNames over the selection.
  const clearMeta = useStableCallback(() => {
    if (!selected) return
    const step = recordTagSnapshot(selectedTracks.length > 1 ? editedIds : [selected.id], {
      cover: true,
    })
    if (selectedTracks.length > 1) {
      updateTracksMeta(editedIds, emptyMetadata())
      onClearExtras(editedIds)
    } else updateTrack(selected.id, clearedTrackPatch(selected))
    raiseTagUndo(tr('notices.clearedMeta', { count: Math.max(editedTracks.length, 1) }), step)
    if (selectedTracks.length > 1)
      reportActivity({
        kind: 'batch',
        labelKey: 'notices.clearedMeta',
        labelParams: { count: editedTracks.length },
      })
  })
  const deriveTags = useStableCallback(() => {
    const targets = editScope(editedTracks, selected)
    const patches = deriveTagPatches(targets)
    if (patches.length) deriveTracksUndoable(patches)
  })
  const fillMeasured = useStableCallback(() => {
    const patches = fillMeasuredPatches(
      editScope(editedTracks, selected),
      {
        bpm: (path) => queryClient.getQueryData<BpmResult | null>(analysisKey('bpm', path)),
        key: (path) => queryClient.getQueryData<KeyResult | null>(analysisKey('key', path)),
      },
      settings?.keyNotation ?? 'camelot',
    )
    if (!patches.length) return
    const step = recordTagSnapshot(patches.map((p) => p.id))
    deriveTracks(patches)
    raiseTagUndo(tr('notices.filledMeasured', { count: patches.length }), step)
  })
  // Stamps 1..N (list order) onto the bulk scope's track numbers — the album fix for
  // rips with no Discogs release to take positions from. Plain digits on purpose: the
  // zero-pad hygiene pass formats them at write time like every other track number.
  // A selection follows the library's order, not the list's, so each track takes its row
  // position on screen, unlisted ones last. The ⌘K command and the editor button share it.
  const numberTracks = useStableCallback(() => {
    const rows = listedTracksRef.current
    const rowOf = (id: string): number => {
      const i = rows.findIndex((r) => r.id === id)
      return i < 0 ? rows.length : i
    }
    const targets = [...bulkTracksRef.current].sort((a, b) => rowOf(a.id) - rowOf(b.id))
    if (targets.length < 2) return
    deriveTracksUndoable(
      targets.map((t, i) => ({ id: t.id, meta: { trackNumber: String(i + 1) } })),
      tr('notices.numberedTracks', { count: targets.length }),
    )
  })
  // Rewrites each selected title from the settings' title format — the same one-shot
  // rebuild the title field's ⋯ menu offers, over the whole selection. Tracks whose
  // rendered title is empty, unchanged or already wearing the pattern are skipped
  // (titleFormatPatches), so a double press never stacks the prefix.
  const applyTitleFormat = useStableCallback(() => {
    const format = settings?.titleFormat ?? ''
    if (!format.trim()) return
    const targets = editScope(editedTracks, selected).map((t) => ({
      ...t,
      meta: effectiveMeta(t, settings?.customFields ?? []),
    }))
    const { patches, skipped, missingFields } = titleFormatSummary(format, targets)
    // A silent no-op reads as a broken button — say WHY nothing changed: name the
    // pattern field that is empty on these tracks when that's the cause (worded by
    // track count, "this track" vs "these tracks"), else the titles already wear
    // the format. And a partial pass must not celebrate as a full one: report how
    // many tracks were left untouched.
    if (patches.length === 0) {
      sayResult(
        missingFields.length > 0
          ? tr('notices.titleFormatMissing', {
              fields: missingFields.map((key) => tr(`fields.${key}`)).join(', '),
              count: targets.length,
            })
          : tr('notices.titleFormatApplied', { count: targets.length }),
        missingFields.length > 0 ? 'warn' : 'plain',
      )
      return
    }
    deriveTracksUndoable(
      patches,
      skipped > 0
        ? tr('notices.titleFormattedPartial', { count: patches.length, skipped })
        : tr('notices.titleFormatted', { count: patches.length }),
    )
  })
  // Both say whether they took the press: a tag step that changes nothing is passed over, but only
  // as far as the floor, the last step of another kind, which is newer than the tags below.
  const undoTags = useStableCallback((floor: number, pressedAt: number) => {
    // Of the press before: this one has its own answer to give.
    lineStore.settle('undo-unanswered')
    if ((metaUndo.topAt(pressedAt) ?? -1) <= floor) return false
    const count = metaUndo.undo(floor, pressedAt)
    if (count === undefined) return true
    sayRestored(count)
    return metaUndo.filesMoving() ?? count > 0
  })
  const redoTags = useStableCallback((at: number, floor: number) => {
    if ((metaUndo.undoneAt() ?? -1) <= floor) return false
    const count = metaUndo.redo(at, floor)
    if (count > 0) sayBack(tr('notices.redoneMeta', { count }))
    return metaUndo.filesMoving() ?? count > 0
  })
  const tagUndo = useMemo<TagUndo>(
    () => ({
      undo: undoTags,
      redo: redoTags,
      unanswered: () =>
        lineStore.fail({
          key: 'undo-unanswered',
          text: { key: 'notices.undoUnanswered' },
          testid: 'undo-unanswered',
        }),
    }),
    [undoTags, redoTags, lineStore],
  )
  // ⌘Z takes back the DJ's last step, whichever pile holds it.
  const undoMeta = useStableCallback(() => {
    const pressedAt = nextStepAt()
    queueUndo(() => {
      const spent = undoTags(topActionAt(0, pressedAt) ?? -1, pressedAt)
      if (spent) return spent === true ? undefined : spent
      return takeActionUndo(0, pressedAt)?.()
    })
  })
  const redoMeta = useStableCallback(() => {
    const pressedAt = nextStepAt()
    queueUndo(() => {
      const taken = redoTags(pressedAt, -1)
      if (typeof taken !== 'boolean') return taken
    })
  })
  // Accepts the selected track's pending 'review' suggestion straight from the list, applying
  // the stored release exactly like clicking it in the editor. A no-op when there's nothing to
  // accept, so the command's enabled gate and this stay in agreement.
  const acceptReview = useStableCallback(() => {
    if (selected) void acceptReviewRow(selected.id)
  })
  // The row spark's click: same acceptance as the command above, but for the row that
  // was clicked rather than the selection — reviewing 40 amber sparks must not require
  // selecting each one first.
  const acceptReviewRow = useStableCallback(async (id: string) => {
    const accepted = await acceptReviewOf(
      id,
      readFullTrack,
      importFields,
      genrePresets,
      fullReleaseDate,
      replaceLowResCover,
      ignoredGenres,
    )
    if (!accepted) return
    recordTagSnapshot([id], { cover: true })
    updateTrack(id, accepted.patch)
    window.api.recordStat(matchStatKey(accepted.provider))
  })
  // Rotates system → light → dark and persists it, the palette twin of the Settings control.
  const toggleTheme = useStableCallback(() => {
    const order: ThemePref[] = ['system', 'light', 'dark']
    const current = settings?.theme ?? 'system'
    saveSettings({ theme: order[(order.indexOf(current) + 1) % order.length] })
  })
  const toggleListWaves = useStableCallback(() => saveSettings({ showListWaves: !showListWaves }))
  const toggleStackedWaves = useStableCallback(() =>
    saveSettings({ showStackedWaves: !showStackedWaves }),
  )
  const toggleListPositions = useStableCallback(() =>
    saveSettings({ showListPositions: !showListPositions }),
  )
  const changePlayerColumns = useStableCallback((next: PlayerColumns) =>
    saveSettings({ playerColumns: next.shown, playerColumnWidths: next.widths }),
  )
  // What each row draws in a column (TrackList's cells), so a fitted column holds its words.
  const playerColumnTexts = useCallback(
    (id: PlayerColumnId): string[] =>
      scopeTracks.map((t) => {
        if (id === 'artist') return rowDisplay(t).artist || tr('trackList.noArtist')
        return id in TEXT_OF ? (TEXT_OF[id as keyof typeof TEXT_OF](t) ?? '') : ''
      }),
    [scopeTracks, tr],
  )
  // The facts each row draws its title marks from, read as the TrackList below hands them over.
  const playerTitleRows = useStableCallback(() =>
    scopeTracks.map((t) => ({
      text: rowDisplay(t).title,
      marks: titleMarksOf(t, {
        played: playedPaths?.has(t.inputPath) ?? false,
        backupAt: backupAtByPath?.get(t.inputPath),
        duplicate: duplicateRankById?.get(t.id),
        matched: matchingIds?.has(t.id) ?? false,
        replaced: replacedShifts?.get(t.id),
        cuesUnsaved: unsavedCueIds?.has(t.id) ?? false,
        autoMark: autoMarkById?.get(t.id),
        note: gridNoteOf?.(t),
      }),
    })),
  )
  const toggleRailNames = useStableCallback(() => saveSettings({ showRailNames: !showRailNames }))
  const toggleSidebar = useStableCallback(() => saveSettings({ showSidebar: !showSidebar }))
  // Read from the library rather than from the list on screen, so any playlist of the tree
  // copies without being opened. The collection names the tracks as the program shows them;
  // a track it does not know (and every Music track) is named by its tags. The copy chosen
  // last wins: a long set still being read neither holds up the next copy nor lands on the
  // clipboard after it.
  const lastTracklistCopy = useRef(0)
  const takeCopyWarningBack = useRef<(() => void) | undefined>(undefined)
  const tracklistCopyReads = useRef<AbortController | null>(null)
  const copyTracklist = useStableCallback(async (node: SourceNode) => {
    const source = browser.source
    if (!source) return
    const copy = ++lastTracklistCopy.current
    // A whole copy says nothing, so this would go on standing over it.
    takeCopyWarningBack.current?.()
    tracklistCopyReads.current?.abort()
    const reads = new AbortController()
    tracklistCopyReads.current = reads
    try {
      const [entries, collection] = await Promise.all([
        readPlaylistAfresh(source, node.id, reads.signal),
        source === 'appleMusic'
          ? undefined
          : queryClient.fetchQuery(sourceCollectionOptions(source)).catch(() => undefined),
      ])
      const { text, skipped } = await tracklistText(
        entries,
        collection,
        window.api.readTags,
        reads.signal,
      )
      if (copy !== lastTracklistCopy.current) return
      if (!text) {
        takeCopyWarningBack.current = sayResult(tr('notices.tracklistNotOnDisk'), 'warn')
        return
      }
      await window.api.copyText(text)
      if (skipped)
        takeCopyWarningBack.current = sayResult(
          tr('notices.copiedTracklistWithout', { count: skipped }),
          'warn',
        )
      lineStore.settle('tracklist')
    } catch (error) {
      if (copy !== lastTracklistCopy.current) return
      lineStore.fail({
        key: 'tracklist',
        text: { key: 'notices.tracklistNotCopied', values: { name: node.name } },
        why: { key: 'notices.programUnread', values: { program: tr(`sources.${source}`) } },
        detail: reasonOf(error, tr).detail,
        testid: 'app-error',
      })
    }
  })
  const hideToReview = useStableCallback(() => {
    saveSettings({ toReviewShown: false })
    toastReporter.reportUndo(tr('notices.toReviewHidden'), () =>
      saveSettings({ toReviewShown: true }),
    )
  })
  // A remount-keyed confetti burst: bumping the key mounts a fresh <Confetti>, so the ⌘K
  // command can fire it again and again. The burst tears itself down once it settles.
  const [confettiBurst, setConfettiBurst] = useState(0)
  const fireConfetti = useStableCallback(() => setConfettiBurst((n) => n + 1))
  // Gates the Analyze button: the sweep works on the bulk rows, so it's "done" (disabled)
  // once every one is measured — not the hidden ones. Change the filter to reveal
  // unanalysed tracks and the button re-enables. O(N), memoised over the visible set.
  // Selected rows come without their verdicts, which only the rows of tracksView carry.
  const bulkVerdicts = useMemo(() => {
    if (bulkTracks === listedTracks) return listedTracks
    const ids = new Set(bulkTracks.map((t) => t.id))
    return tracksView.filter((t) => ids.has(t.id))
  }, [bulkTracks, listedTracks, tracksView])
  const allAnalyzed = useMemo(
    () =>
      !bulkVerdicts.some(
        (t) =>
          needsAnalysis(t) || gridChecks.unmeasured(t.id) || libraryCopyVerdicts.unmeasured(t.id),
      ),
    [bulkVerdicts, gridChecks, libraryCopyVerdicts],
  )

  // Move keyboard focus between the three columns. The targets are found by their stable
  // data-testid (the same approach the Discogs panel already uses for autofit) rather than
  // threading a ref down through Editor → DiscogsPanel/MetadataForm: list = the roving tab
  // stop, matches = the first Discogs result (or its search box), editor = the title field.
  const focusList = (): void => {
    if (inMaximizedSection(document.activeElement)) return
    document.querySelector<HTMLElement>('[data-testid="track-row"][tabindex="0"]')?.focus()
  }
  // ↓ or Return from the search land on the selection while the search still shows it, even
  // scrolled out of a long list's mounted window. When the search hid it they land on the tab
  // stop, and that row takes the selection too, so ⌫ and ⌘⌫ never act on two different
  // tracks: the focused one and the hidden one.
  const focusListFromSearch = (): void => {
    if (inMaximizedSection(document.activeElement)) return
    const anchor = selectedKey
    if (anchor && visibleKeysRef.current.includes(anchor)) {
      const mounted = rowEls.current.get(anchor)
      if (mounted) {
        mounted.focus()
        return
      }
      revealRowRef.current?.(anchor)
      focusWhenMounted(rowEls.current, anchor)
      return
    }
    const row = document.querySelector<HTMLButtonElement>('[data-testid="track-row"][tabindex="0"]')
    if (!row) return
    const key = [...rowEls.current].find(([, el]) => el === row)?.[0]
    if (key) onSelectTrack(key, {})
    row.focus()
  }
  const focusMatches = (): void => {
    if (inMaximizedSection(document.activeElement)) return
    if (openSide) {
      findSideRelease()
      return
    }
    if (resultsFolded) {
      openSearch()
      return
    }
    ;(
      document.querySelector<HTMLElement>('[data-testid="discogs-result"]') ??
      document.querySelector<HTMLElement>('[data-testid="discogs-query"]')
    )?.focus()
  }
  const focusEditor = (): void => document.querySelector<HTMLElement>(EDITOR_ENTRY)?.focus()
  const stepTrackInField = (delta: 1 | -1): void => {
    const field = document.activeElement?.getAttribute('data-testid')
    moveSelection(delta)
    if (!field?.startsWith('field-')) return
    setTimeout(() => document.querySelector<HTMLElement>(`[data-testid="${field}"]`)?.focus(), 0)
  }
  const focusRegion = (delta: 1 | -1): void => cycleRegion(document.activeElement, delta)
  // El salto relativo se apoya en los tres saltos absolutos de arriba: resuelve a qué
  // columna toca ir mirando dónde está el foco ahora, y llama al que corresponda.
  const focusColumn = (delta: 1 | -1): void => {
    if (inMaximizedSection(document.activeElement)) return
    const next = nextColumn(columnOf(document.activeElement), delta)
    const to = openSide && next === 'matches' ? nextColumn(next, delta) : next
    if (to === 'list') focusList()
    else if (to === 'matches') focusMatches()
    else focusEditor()
  }
  const removeAndStep = (id: string): void => {
    const targets = shownOnly(
      selectedIds.includes(id)
        ? editScope(selectedTracks, selected)
        : tracks.filter((t) => t.id === id),
    )
    const rows = selectedIds.includes(id) ? shownSelectedRows() : [id]
    // A DJ program's playlist loses the rows named; everywhere else every row of the tracks
    // removed goes, so none of them is a row to land on.
    const doomedTracks = new Set(removalTargets(targets, listedSides, filesView).map((t) => t.id))
    const doomed = removablePlaylist
      ? new Set(rows)
      : new Set(visibleKeys.filter((key) => doomedTracks.has(trackIdOfKey(key))))
    const at = visibleKeys.flatMap((key, i) => (doomed.has(key) ? [i] : []))
    const neighbor = rowAfterRemoval(visibleKeys, doomed, at[0] ?? 0, at[at.length - 1] ?? -1)
    removeTargets(targets, rows, () => {
      if (neighbor === null) return
      onSelectTrack(neighbor, {})
      // A removal the program did not take can answer within the frame and put the selection
      // back: the focus lands only where the selection still is.
      requestAnimationFrame(() => {
        if (selectionRef.current.anchor === neighbor) rowEls.current.get(neighbor)?.focus()
      })
    })
  }

  // The command registry is data, rebuilt from the current state each time it's read.
  // Built lazily through a stable getter (rather than every render) because its only
  // readers are rare: a fired menu/keyboard command, and the palette while it's open.
  // useStableCallback keeps one identity while reading the latest closure, so the 27
  // i18n + shortcut lookups buildCommands does no longer run on every keystroke, drag
  // and progress tick.
  const getCommands = useStableCallback((): Command[] =>
    buildCommands({
      tr,
      hintFor,
      platform: window.api.platform,
      codecOf: (path: string) => cachedSpectrumOf(queryClient, path)?.codec,
      tracks: scopeTracks,
      visibleTracks: listedTracks,
      selected,
      selectedTracksCount: selectedTracks.length,
      selectionHidden: shownOnly(editScope(selectedTracks, selected)).length === 0,
      listHidden: maximizedOpen,
      settings,
      analysis,
      matching,
      autoMatchable,
      canProcessSelected,
      canProcessAll,
      batching,
      cancelBatch,
      canReviewList: canReviewBulk,
      editorFormatRef,
      editorDestinationPickRef,
      editorNormalizeRef,
      editorDeclickRef,
      editorConvertLabelRef,
      editorLibraryRunRef,
      trackSearchRef,
      pickFiles: () => void watchLoad(pickFiles),
      openApplePlaylist:
        isMacOS() && !hiddenSources.includes('appleMusic')
          ? () => selectSource('appleMusic')
          : undefined,
      // Music hidden from the rail still counts while conversions land in it.
      openMusicReview:
        isMacOS() && musicInSetup ? (filter) => setReview({ source: 'music', filter }) : undefined,
      openListReview: onReviewAll,
      openLostFiles: sourceProgram ? openLostFiles : undefined,
      openUsbExport: usbAvailable ? () => openUsbExport() : undefined,
      openSessionWizard: sessionProgram ? () => openSessionAt('root') : undefined,
      selectAll,
      // Withheld when it would send nothing. The open palette holds the focus, so there it goes
      // by the selection, which a search can hide whole.
      prepareSelected:
        sourceProgram &&
        prepareTargets(activeModal?.type === 'palette' ? null : (focusedRowKey() ?? null)).length >
          0
          ? () => addToPrepare(focusedRowKey() ?? null)
          : null,
      moveRows: reorder ? moveSelectedRows : null,
      openMoveTo: reorder ? () => overlays.openMoveTo(shownSelectedRows()) : null,
      askFillAll: onFillAll,
      moveSelection,
      stepTrackInField,
      jumpSelection,
      pageSelection,
      focusList,
      focusMatches,
      focusEditor,
      focusColumn,
      focusRegion,
      togglePlay,
      playerVisible,
      seek,
      processOne: convertSelected,
      askConvertAll,
      cancelAnalysis,
      analyzeAllQuality: onAnalyzeAll,
      allAnalyzed,
      cancelAutoMatch,
      enqueueAutoMatch: autoMatchTracks,
      addTrackToAppleMusic,
      removeTrack: removeAndStep,
      removeLabel,
      musicTab: browser.source === 'appleMusic',
      reveal: window.api.reveal,
      askClearAll: onClearAll,
      bulkTracks,
      convertTracks,
      askTrashSuspects: onTrashSuspects,
      askTrashSelected: onTrashSelected,
      openSettings,
      openFindReplace: overlays.openFindReplace,
      openStripNumbering: overlays.openStripNumbering,
      openExport: overlays.openExport,
      openRename: overlays.openRename,
      openSplitSide: inPlayer ? undefined : onSplitSide,
      openInfo: overlays.openInfo,
      openActivity: () => {
        measureActivityAnchor()
        setActivityOpen(true)
      },
      openBackups: onOpenTrash,
      hasBackup: (track) => backupAtByPath.has(track.inputPath),
      openTrackBackup: onOpenBackup,
      openHelp: overlays.openHelp,
      openOnboarding: overlays.openOnboarding,
      toggleLanguage: () => void i18n.changeLanguage(nextLocale(i18n.language)),
      toggleTheme,
      toggleListWaves,
      toggleStackedWaves,
      toggleListPositions,
      toggleRailNames,
      toggleSidebar,
      togglePlayer: playerOff === undefined ? togglePlayer : null,
      playerPick:
        inPlayer && selected
          ? {
              takes: rowTakesDeck(selected.id),
              load: (deck) => (deck === 'a' ? loadRowA : loadRowB)(selected.id),
              edit: () => editTrack(selected.id),
            }
          : null,
      clearMeta,
      deriveTags,
      fillMeasured,
      numberTracks,
      applyTitleFormat,
      regenerateNames: onRegenerateName,
      trimDetected: onTrimDetectedAll,
      titleFormatSet: !!settings?.titleFormat?.trim(),
      undoMeta,
      // While one is still writing, what the next press will find is not known yet.
      canUndoMeta: () => undoPending() || topActionAt() !== undefined || metaUndo.canUndo(),
      redoMeta,
      canRedoMeta: () => undoPending() || metaUndo.canRedo(),
      canReopenLastSession: lastSession.canReopen,
      reopenLastSession: lastSession.reopen,
      openRecorder: overlays.openRecorder,
      openVinylLabel: overlays.openVinylLabel,
      acceptReview,
      fireConfetti,
      sources: browser.sources,
      selectSource,
      autoMarkSelected:
        rekordboxCue &&
        selectedTracks.length > 1 &&
        cuesMarkable &&
        !settings?.editorSections.some((s) => s.id === 'cues' && s.hidden)
          ? autoMarkSelected
          : undefined,
      openCuesFull:
        rekordboxCue &&
        selectedTracks.length === 1 &&
        !settings?.editorSections.some((s) => s.id === 'cues' && s.hidden)
          ? () => setMaximized(maximized === 'cues' ? null : 'cues')
          : undefined,
      cueActionsRef,
      newPlaylistRef,
    }),
  )

  const menuTools = MENU_TOOLS.filter(
    (id) =>
      ({
        'split-side': !inPlayer && canSplitSide(selected, selectedTracks.length),
        'new-session': !!sessionProgram,
        'export-usb': usbAvailable,
        'music-duplicates': isMacOS() && musicInSetup,
      })[id],
  ).join()
  useEffect(() => {
    window.api.setMenuTools(menuTools.split(',').filter(isMenuTool))
  }, [menuTools])

  // Escape closes the topmost overlay if one is open; otherwise it clears the selection so
  // a stray highlight (and its editor pane) can be dismissed with the same key. Onboarding
  // is deliberately omitted from the close: it forces a deliberate choice, not an Escape
  // dismissal. Deselect is skipped while a field is focused so Escape stays a field action
  // (cancel an edit, close a field's own popover) instead of yanking the editor away.
  const { maximized, setMaximized } = useMaximizedSection()
  useEffect(() => {
    const landing = countLanding.current
    if (!landing) return
    if (!landedHere() || similarTo !== null) {
      countLanding.current = null
      return
    }
    if (browser.entriesLoading || browser.entriesFetching) return
    const rows = browser.entriesFailed ? [] : countedTracks
    if (!rows.some((t) => landing.ids.has(t.id))) leaveLandingForActivity()
    if (!browser.treeFetching) countLanding.current = null
  }, [browser, countedTracks, similarTo, landedHere, leaveLandingForActivity])
  // The program comes back with the search and the filter it was left with, and either can
  // hide the very row being revealed.
  const showRevealed = useStableCallback((id: string) => {
    if (visibleTracks.some((t) => t.id === id)) return
    setFilterSelection(EMPTY_FILTER)
    setSearch('')
  })
  useEffect(() => {
    if (!revealing) return
    const step = revealStep(revealing.contentId, {
      source: browser.source,
      playlistId: browser.playlist?.id ?? null,
      loading: browser.entriesLoading,
      listed: browser.entries?.map((e) => e.contentId),
      contentOf: playlistScope?.contentOf,
    })
    if (step.do === 'source') selectSource('rekordbox')
    else if (step.do === 'playlist') {
      const recent = browser.tree?.find((n) => n.id === RECENTLY_ADDED_ID)
      if (recent) selectPlaylist(recent, [])
    } else if (step.do === 'select') {
      showRevealed(step.id)
      setSelection({ ids: [step.id], anchor: step.id })
      setMaximized('cues')
      setRevealing(null)
    } else if (step.do === 'give-up') setRevealing(null)
  }, [
    revealing,
    browser,
    playlistScope,
    selectSource,
    selectPlaylist,
    setMaximized,
    setSelection,
    showRevealed,
  ])
  const [revealingTrack, setRevealingTrack] = useState<{
    source: PlaylistSource
    trackId: string
  } | null>(null)
  useEffect(() => {
    if (!revealingTrack) return
    const step = revealTrackStep(revealingTrack.source, revealingTrack.trackId, {
      source: browser.source,
      playlistId: browser.playlist?.id ?? null,
      loading: browser.entriesLoading,
      shown: playlistScope?.tracks.map((t) => t.id),
    })
    if (step.do === 'source') selectSource(revealingTrack.source)
    else if (step.do === 'playlist') {
      const recent = browser.tree?.find((n) => n.id === RECENTLY_ADDED_ID)
      if (recent) selectPlaylist(recent, [])
    } else if (step.do === 'select') {
      showRevealed(step.id)
      setSelection({ ids: [step.id], anchor: step.id })
      setMaximized('cues')
      setRevealingTrack(null)
    } else if (step.do === 'give-up') setRevealingTrack(null)
  }, [
    revealingTrack,
    browser,
    playlistScope,
    selectSource,
    selectPlaylist,
    setMaximized,
    setSelection,
    showRevealed,
  ])
  const run = useReviewRun()
  const runShown = useRef<{
    id: number
    at: number
    opened: boolean
    back: { selection: Selection; filter: FilterSelection; search: string }
  } | null>(null)
  const leaveRun = useStableCallback(() => {
    const back = runShown.current?.back
    runShown.current = null
    endReviewRun()
    if (!back) return
    if (back.filter !== filterSelection) setFilterSelection(back.filter)
    if (back.search !== search) setSearch(back.search)
    setSelection(back.selection)
  })
  useEffect(() => {
    if (!run) {
      runShown.current = null
      return
    }
    let shown = runShown.current
    if (shown?.id !== run.id) {
      shown = runShown.current = {
        id: run.id,
        at: -1,
        opened: false,
        back: { selection, filter: filterSelection, search },
      }
    }
    if (shown.opened && maximized === null) {
      leaveRun()
      return
    }
    const item = run.queue[run.at]
    if (!item) return
    if (shown.at === run.at) {
      // The DJ picked another row under the run: the editor is no longer on its queue.
      if (selectedId && playlistScope?.contentOf.get(selectedId) !== item.contentId) leaveRun()
      return
    }
    const step = runSelectStep(item.contentId, {
      contentOf: playlistScope?.contentOf,
      visible: visibleTracks.map((t) => t.id),
    })
    if (step.do === 'give-up') {
      leaveRun()
      return
    }
    if (step.do === 'show') {
      setFilterSelection(EMPTY_FILTER)
      setSearch('')
      return
    }
    shown.at = run.at
    setSelection({ ids: [step.id], anchor: step.id })
    if (!shown.opened) {
      shown.opened = true
      setMaximized('cues')
    }
  }, [
    run,
    maximized,
    selection,
    selectedId,
    filterSelection,
    search,
    playlistScope,
    visibleTracks,
    leaveRun,
    setFilterSelection,
    setSearch,
    setSelection,
    setMaximized,
  ])
  const onRevealIn = useStableCallback((source: PlaylistSource) => {
    if (selected) setRevealingTrack({ source, trackId: selected.id })
  })
  function onEscape(): void {
    if (sidebarPeek) {
      setSidebarPeek(false)
      return
    }
    if (activeModal) {
      if (activeModal.type === 'onboarding') return
      if (activeModal.type === 'settings') setThemePreview(null)
      overlays.close()
      return
    }
    if (copiesOpen) {
      setCopiesOpen(null)
      return
    }
    if (usbModal) {
      closeUsbExport()
      return
    }
    if (transferModal) {
      if (closeTransfer()) setTransferModal(null)
      return
    }
    // These windows answer their own Esc: they know whether they are writing.
    if (splitSide || lostFiles) return
    if (pasteTracklist) {
      setPasteTracklist(null)
      return
    }
    if (smartTree.modal) {
      if (!smartTree.saving) smartTree.modal.onClose()
      return
    }
    if (sessionWizard) {
      if (!sessionRun.busy) setSessionWizard(null)
      return
    }
    if (review !== null) return
    // The player hides the editor, so its Esc is one step back to the list and keeps the row.
    // A view over the list is left first, as in Lista, and the player with the next Esc, but only
    // with both decks empty: leaving ejects them, and one Esc by habit must not cut a mix.
    if (inPlayer) {
      if (ownsKeystroke(document.activeElement)) return
      if (similarTo) closeSimilar()
      else if (!loadedDecks) leavePlayer()
      return
    }
    // A maximized editor section is an overlay layer too: its own listener
    // restores it, and Escape must stop there — falling through would ALSO
    // clear the selection, unmounting the editor mid-review.
    if (maximized !== null) return
    // An Esc in the editor belongs to what is open there (a cue menu, a hint, a field); the
    // Similar to view is left from the editor through the Matching search instead.
    if (columnOf(document.activeElement) === 'editor') return
    if (ownsKeystroke(document.activeElement)) return
    if (similarTo) {
      closeSimilar()
      return
    }
    if (selection.ids.length > 0) setSelection({ ids: [], anchor: null })
  }

  const { overlayOpen } = overlayOpenOf({
    activeModal,
    copiesOpen,
    review,
    usbModal,
    pasteTracklist,
    sessionWizard,
    transferModal,
    smartList: smartTree.modal,
    splitSide,
    lostFiles,
  })
  overlayOpenRef.current = overlayOpen

  // Without a program the key is unbound, so that P on a row still reaches the trim.
  const liveBindings = useMemo(
    () => (sourceProgram === null ? withoutCommand(bindings, 'add-to-prepare') : bindings),
    [sourceProgram, bindings],
  )

  useKeyboardShortcuts({
    isMac: isMacOS(),
    overlayOpen,
    paletteOpen: activeModal?.type === 'palette',
    bindings: liveBindings,
    getCommands,
    onTogglePalette: overlays.togglePalette,
    onEscape,
    onStepTrack: moveSelection,
    player: inPlayer,
  })

  // Memoized so the O(n) "any row still reading its tags?" scan runs only when the list
  // changes, not on every App render — the same frequent-render concern as `selected` above.
  const anyLoadingMeta = useMemo(() => tracks.some((t) => t.loadingMeta), [tracks])
  useEffect(() => {
    if (importProgress !== null || anyLoadingMeta || autoAnalyzeHeldCount === 0) return
    const held = autoAnalyzeHeld.current
    autoAnalyzeHeld.current = []
    setAutoAnalyzeHeldCount(0)
    if (settings?.autoAnalyze) analyzeAllQuality(held, true)
  }, [
    importProgress,
    anyLoadingMeta,
    autoAnalyzeHeldCount,
    settings?.autoAnalyze,
    analyzeAllQuality,
  ])
  // Staged like an auto-match result. The cleaned rows go back to auto-match because it drops
  // a probe whose track changed while it searched.
  const cleanLoad = useStableCallback((paths: ReadonlySet<string>) => {
    const s = settingsRef.current
    if (!s?.autoCleanSpacing && !s?.autoCleanCase) return
    const fixes = planAutoClean(tracksRef.current, {
      targets: paths,
      spacing: !!s.autoCleanSpacing,
      unifyCase: !!s.autoCleanCase,
      genreSeparator: s.genreSeparator ?? DEFAULT_SEPARATOR,
      ignored: s.listReviewIgnored ?? [],
      editing: editingRef.current,
    })
    if (fixes.length === 0) return
    mapTracks(cleanupPatcher(tracksRef.current, fixes))
    const cleaned = new Set(fixes.map((f) => f.id))
    if (browser.source === null && s.autoMatch && autoMatchAvailable(s))
      enqueueAutoMatch(
        tracksRef.current.filter((t) => cleaned.has(t.id)),
        true,
      )
  })
  const {
    startImport,
    watchLoad,
    onPathsAdded: noticeOnPathsAdded,
  } = useListReviewNotice({
    importLine,
    tr,
    tracksRef,
    settled: importProgress === null && !anyLoadingMeta,
    reviewOpen: review !== null,
    ignored: listReviewIgnored,
    genreSeparator: reviewGenreSeparator,
    openListReview,
    onSettled: cleanLoad,
  })
  const openFromOs = useStableCallback(async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return
    startImport()
    await addToWorkingList(paths)
  })
  const sessionOffered = lastSession.offered > 0
  const reopenSession = useStableCallback(lastSession.reopen)
  const sessionAction = useMemo(
    () =>
      sessionOffered
        ? { label: { key: 'recorder.reopenSession' }, run: () => void reopenSession() }
        : null,
    [sessionOffered, reopenSession],
  )
  const { finishRecording, nameRecording } = useFinishedRecordings({
    shown: activeModal?.type === 'recorder',
    saved: lastSession.saved,
    recallEdits: lastSession.seedRecovered,
    reopen: sessionAction,
    reopening: lastSession.reopening,
    tracks,
    rowsOf: (paths) => {
      const asked = new Set(paths.map((path) => path.normalize('NFC')))
      return tracksRef.current.filter((t) => t.inFiles && asked.has(t.inputPath.normalize('NFC')))
    },
    rowById: (id) => tracksRef.current.find((t) => t.inFiles && t.id === id),
    addToTracks: (paths, quietly) => (quietly ? addQuietly(paths) : openFromOs(paths)),
    followFile: (from, to) => {
      followFile(from, to)
      setSplitSide((open) =>
        open?.track.inputPath.normalize('NFC') === from.normalize('NFC')
          ? { ...open, track: movedTrack(open.track, to) }
          : open,
      )
    },
    onRecovered: (paths) => setRecovered(new Set(paths.map((path) => path.normalize('NFC')))),
    onSplit: openSplitSide,
    line: lineStore,
  })
  const onFinishRecording = useStableCallback((name: string, then: 'split' | 'add'): void => {
    void finishRecording(name, then)
    overlays.close()
  })
  useEffect(() => {
    void window.api.takePendingFiles().then(openFromOs)
    return window.api.onOpenFiles(openFromOs)
  }, [openFromOs])
  // Flows queue here in the order they came and reach Settings › Cues together once nothing
  // holds them back: the settings not loaded yet, or a modal they must not replace (at launch
  // the wizard may still open over them). Handing each one over on its own would keep only the
  // last, as every opening of Settings replaces the one before it.
  const [arrivedCueFlows, setArrivedCueFlows] = useState<SharedFlow[]>([])
  const flowMustWait = (): boolean =>
    settings === null || KEEPS_FLOW_WAITING.has(overlays.activeModal?.type ?? '')
  const openCueFlow = useStableCallback((text: string) => {
    const unpacked = unpackCueFlow(text)
    if (unpacked.ok) {
      lineStore.settle('cue-flow')
      setArrivedCueFlows((arrived) => [...arrived, unpacked.flow])
      return
    }
    if (refusedInWindow(unpacked.reason)) return
    lineStore.fail({
      key: 'cue-flow',
      text: { key: 'settings.cueFlows.notOpened' },
      why: { key: FLOW_REFUSED[unpacked.reason] },
      testid: 'app-error',
    })
  })
  // Listening first, then taking what arrived before: a flow pushed in between is not lost.
  useEffect(() => {
    const stop = window.api.onCueFlow(openCueFlow)
    void window.api.takePendingCueFlows().then((texts) => {
      for (const text of texts) openCueFlow(text)
    })
    return stop
  }, [openCueFlow])
  // biome-ignore lint/correctness/useExhaustiveDependencies: flowMustWait reads these two, which are what can let the waiting flows through.
  useEffect(() => {
    if (arrivedCueFlows.length === 0 || flowMustWait()) return
    // Only what is handed over leaves the queue: a flow pushed after this render committed
    // is already queued behind it and goes in the next hand-over.
    setArrivedCueFlows((now) => now.slice(arrivedCueFlows.length))
    overlays.openSettings('cues', undefined, arrivedCueFlows)
  }, [arrivedCueFlows, settings, overlays.activeModal])
  // One source per opening: it remembers what it wrote and trashed until the review closes,
  // and it keeps to the rows it opened on: what the menu said it would touch is what it
  // touches. Picking another playlist closes it instead of moving it.
  const { reviewKind, reviewPaths, reviewIds, reviewMode } = reviewParamsOf(review)
  // The review writes its fixes to the files, and a recording is never written.
  const listReviewRows = useStableCallback(() =>
    withoutRecordings(tracksViewRef.current.filter(inFiles), sides),
  )
  const reviewSource = useMemo(() => {
    const incomplete = {
      required: () => requiredFieldsOf(settingsRef.current),
      customFields: () => settingsRef.current?.customFields ?? [],
      suggest: (row: TrackItem) =>
        acceptReviewPatch(
          row,
          importFieldsRef.current,
          genrePresetsRef.current,
          fullReleaseDateRef.current,
          replaceLowResCoverRef.current,
          ignoredGenresRef.current,
        )?.meta,
    }
    if (reviewKind === 'music')
      return reviewIds && reviewMode
        ? scopedMusicSource(reviewIds, reviewMode, {
            ...incomplete,
            rows: () => tracksViewRef.current,
          })
        : undefined
    if (reviewKind !== 'list') return undefined
    return listReviewSource({
      incomplete,
      rows: reviewPaths
        ? () => tracksViewRef.current.filter((t) => reviewPaths.has(t.inputPath))
        : listReviewRows,
      // A Music hidden from the rail that conversions do not land in is not read to open a
      // review, even while it runs. Sending a copy to the trash still asks it on its own.
      mac: isMacOS() && musicInSetup,
      genreSeparator: reviewGenreSeparator,
      launchMusic: () =>
        !!settingsRef.current?.addToAppleMusic ||
        tracksRef.current.some((t) => t.fromAppleMusic || t.musicPersistentId),
      onRowsRemoved: (paths) => {
        for (const path of paths) onFileGone(path)
        removeTrashed(tracksRef.current.filter((t) => paths.includes(t.inputPath)).map((t) => t.id))
      },
    })
  }, [
    reviewKind,
    reviewPaths,
    reviewIds,
    reviewMode,
    removeTrashed,
    onFileGone,
    tracksRef,
    reviewGenreSeparator,
    listReviewRows,
    musicInSetup,
  ])
  // A conversion writes the same files and library databases the review would, so the
  // review holds its writes until it ends.
  const reviewBusy = batching || tracks.some((t) => t.status === 'processing')
  const reviewIsBusy = useStableCallback(() => reviewBusy)
  const reviewAction = useMemo(
    () =>
      review !== null && !batching ? <MusicReviewToolbarAction busy={reviewBusy} /> : undefined,
    [review, batching, reviewBusy],
  )
  const { showList } = showListOf({
    copiesOpen,
    browser,
    filesView,
    review,
    playerMounted: player.mounted,
  })
  const similarSweepProgress = similarSweep(similarStatus, similarProgress)
  const pillTasks = sweepTasks({
    importing: importProgress,
    analysis,
    matching,
    trimming,
    similar: similarSweepProgress,
  })
  const activityRunning = useRunningOutsidePill(activityStore, pillTasks)
  // The slim top line is only for work no other indicator shows: a fresh drop reading its
  // tags before any total is known. Sweeps live in the toolbar pill and a batch in the main
  // button, so the line would repeat them.
  const readingFiles = readingBeforeTotal({
    loadingMeta: anyLoadingMeta,
    tasks: pillTasks,
    batch: batchProgress,
  })

  return (
    <SettingsProvider settings={settings}>
      <OpenSettingsProvider open={onOpenSettings}>
        <Reporters toasts={toastReporter} line={lineStore} maximizedBar={maximizedBar}>
          {/* Drag-and-drop is a pointer-only convenience; the "Add files" button is the
          keyboard-accessible path to the same action. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: drop target, not a control */}
          <div
            data-testid="app-root"
            className="relative flex h-full flex-col overflow-clip"
            style={{ minWidth: WINDOW_MIN_SIZE.width }}
            onDragEnterCapture={(e) => {
              // A reorder inside the list is not files arriving, and rows dragged out of the
              // list (toward a playlist in the tree) are already in it: no import overlay.
              if (!isReorderDrag(e) && !isTreeNodeDrag(e) && draggedRows() === null)
                setDragging(dragDepth.current.enter())
            }}
            onDragOver={(e) => {
              // Only to keep the drop allowed; the hint is driven by enter/leave counting.
              e.preventDefault()
            }}
            onDragLeaveCapture={(e) => {
              if (!isReorderDrag(e) && !isTreeNodeDrag(e) && draggedRows() === null)
                setDragging(dragDepth.current.leave())
            }}
            onDropCapture={() => setDragging(dragDepth.current.reset())}
            onDrop={onDrop}
          >
            {/* Music preview playback — there is no speech to caption. The clock
          (currentTime/duration/paused) is read by LivePlayer, which subscribes to
          this element directly so playback re-renders only the card. */}
            {/* biome-ignore lint/a11y/useMediaCaption: audio is a music preview, captions don't apply */}
            <audio ref={audioRef} hidden onEnded={onTrackEnded} />
            {/* Names the window for screen readers; visually redundant with the title bar. */}
            <h1 className="sr-only">Surco</h1>
            {/* The Toolbar's own bottom border doubles as the progress track: the bar sits on
          that divider so a long sweep lights up the line between the toolbar and the list. */}
            <MusicReviewProvider
              open={review !== null}
              applyingRef={reviewApplying}
              filter={review?.filter ?? 'all'}
              source={reviewSource}
              ignored={
                (review?.source === 'list'
                  ? settings?.listReviewIgnored
                  : settings?.musicReviewIgnored) ?? []
              }
              saveIgnored={(change) =>
                editSettings((now) =>
                  review?.source === 'list'
                    ? { listReviewIgnored: change(now.listReviewIgnored) }
                    : { musicReviewIgnored: change(now.musicReviewIgnored) },
                )
              }
              onFilesChanged={onReviewFilesChanged}
              genreSeparator={settings?.genreSeparator}
              isBusy={reviewIsBusy}
            >
              <div className="relative">
                <MusicReviewTopProgress
                  fallback={readingFiles ? <TopProgressBar fraction={null} /> : <UsbTopProgress />}
                />
                <Toolbar
                  hintFor={hintFor}
                  trackCount={listedCount}
                  importing={importProgress}
                  batching={batching}
                  batchProgress={batchProgress}
                  batchUpdating={batchUpdating.current}
                  analysis={analysis}
                  analysisSlowed={analysisSlowed}
                  allAnalyzed={allAnalyzed}
                  matching={matching}
                  trimming={trimming}
                  similar={similarSweepProgress}
                  canAutoMatch={!!settings && autoMatchAvailable(settings)}
                  needsToken={needsToken}
                  tokenMissing={tokenMissing}
                  autoMatchable={autoMatchable}
                  onAnalyzeAll={onAnalyzeAll}
                  onCancelAnalyze={cancelAnalysis}
                  onAutoMatch={onAutoMatchAll}
                  onCancelAutoMatch={cancelAutoMatch}
                  onStopTrim={stopTrim}
                  onCancelSimilar={stopSimilar}
                  onFixToken={onFixToken}
                  onCancelImport={cancelImport}
                  bulkScope={bulkScope}
                  matchScope={matchScope}
                  reviewScope={reviewScopeLabel}
                  onReview={onReviewAll}
                  canReview={canReviewBulk}
                  onPalette={onOpenPalette}
                  paletteOff={overlayOpen && activeModal === null}
                  onActivity={onToggleActivity}
                  activityRunning={activityRunning}
                  onSettings={onOpenSettings}
                  onHelp={overlays.openHelp}
                  primary={reviewAction}
                  line={line}
                  recorderPill={recorderPill}
                  usbPill={usbPill}
                  awaitingPill={awaitingPill}
                  updatePill={UPDATE_PILL}
                  newTracksPill={newTracksPill}
                  queuePill={queuePill}
                  player={inPlayer}
                  onPlayer={onPlayer}
                  playerOff={playerOff}
                />
              </div>
              {inPlayer && (
                <Suspense fallback={<PlayerDecksPlaceholder stacked={showStackedWaves} />}>
                  <PlayerDecks
                    mix={mix}
                    onSave={savePlayerPair}
                    edit={deckEdit}
                    covers={deckCovers}
                    rows={deckRows}
                    loadKeys={deckLoadKeys}
                    deckKeys={deckKeys}
                    overlayOpen={overlayOpen}
                    stacked={showStackedWaves}
                    onToggleStacked={toggleStackedWaves}
                  />
                </Suspense>
              )}

              <div className="relative flex min-h-0 flex-1">
                <SidebarPanel
                  showSidebar={showSidebar}
                  sidebarPeek={sidebarPeek}
                  setSidebarPeek={setSidebarPeek}
                  peekTimer={peekTimer}
                  dragging={dragging}
                  browser={browser}
                  toggleSidebar={toggleSidebar}
                  showRailNames={showRailNames}
                  toggleRailNames={toggleRailNames}
                  setCopiesOpen={setCopiesOpen}
                  closeReview={closeReviewForPick}
                  selectSource={selectSource}
                  saveSettings={saveSettings}
                  hiddenSources={hiddenSources}
                  copiesOpen={copiesOpen}
                  libraryCopies={libraryCopies}
                  openCopies={openCopies}
                  columns={columns}
                  tr={tr}
                  runningNote={runningNote}
                  programRunning={programRunning}
                  selectTreePlaylist={selectTreePlaylist}
                  editableSource={editableSource}
                  treeEdit={treeEdit}
                  prepare={prepareNode}
                  smart={smartTree.smart}
                  fixed={fixed}
                  treeUsbProgram={treeUsbProgram}
                  exportTreeToUsb={exportTreeToUsb}
                  newPlaylistRef={newPlaylistRef}
                  missingFiles={missingFiles}
                  hideToReview={hideToReview}
                  copyTracklist={copyTracklist}
                  takeTo={takeFromTree}
                  onLostFiles={sourceProgram ? openLostFiles : undefined}
                  takeTargets={takeTargets}
                  player={
                    inPlayer
                      ? {
                          programs: djSources,
                        }
                      : undefined
                  }
                />
                {copiesOpen && (
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="min-h-0 flex-1">
                      <Suspense fallback={null}>
                        <CopiesScreen
                          key={copiesOpen.key}
                          programs={libraryCopies.programs}
                          trash={{
                            entries: trashEntries,
                            ...(settings
                              ? trashLimits(settings)
                              : { retentionDays: TRASH_RETENTION_DAYS, maxBytes: TRASH_MAX_BYTES }),
                            onRestore: onRestoreFromTrash,
                            onRemove: onRemoveFromTrash,
                            onEmpty: onEmptyTrash,
                            onReveal: () => void window.api.trashReveal(),
                            initialQuery: copiesOpen.query,
                          }}
                          openMusic={copiesOpen.openMusic}
                          onRestore={(program, id) => window.api.restoreCopy(program, id)}
                          onReveal={() => void window.api.revealBackups()}
                        />
                      </Suspense>
                    </div>
                    {batching && batchStrip}
                  </div>
                )}
                {/* Until there are rows the window is one screen: an empty column beside the
                  empty-screen card read as a second, broken pane. A picked playlist and an
                  open review have rows (or are about to), so they bring the column back. */}
                {showList && (
                  <aside
                    data-testid="sidebar"
                    data-toast-lift-within
                    aria-label={tr('common.trackList')}
                    // The drag answers here because this is the column the tracks land in. The
                    // styling hangs off a data attribute rather than a class so the drop state
                    // is readable in the DOM (and in tests) as state, not as styling.
                    data-drop-over={(dragging && !browser.source) || undefined}
                    data-density={inPlayer ? 'compact' : undefined}
                    style={inPlayer ? undefined : { width: columns.widths.list }}
                    // Clips its own children: the player enters on translateY(100%), so without
                    // this it is briefly drawn a card's height below the column and the page
                    // grows a scrollbar that flashes and disappears.
                    className={`drop-column relative flex min-h-0 flex-col overflow-hidden bg-[var(--color-ink)] ${inPlayer ? 'min-w-0 flex-1' : 'shrink-0'}`}
                  >
                    <div
                      ref={listScrollRef}
                      data-testid="track-list-scroll"
                      onPointerEnter={() => {
                        listHovered.current = true
                      }}
                      onPointerLeave={() => {
                        listHovered.current = false
                        if (
                          heldOrder.current.view !== viewKey ||
                          heldOrder.current.selected !== selectedId ||
                          (sortBy === 'fit' &&
                            fitMovedBesides(heldOrder.current.fit, fitScores, selectedId))
                        )
                          setHeldRelease((n) => n + 1)
                      }}
                      // Keeps the rows' own layers (the separator gap rides z-10 over its row)
                      // inside the list: the small player floats over the list's foot without a
                      // layer of its own, and a row under it drew its gap over the waveform.
                      // The reserve also clears the 1.5rem fade the player paints above its card:
                      // a row stepped to with the arrows stopped at the card's edge, half under
                      // the fade with its selection outline cut. The -1.5rem fallback keeps the
                      // reserve at zero while there is no player.
                      style={{ isolation: 'isolate' }}
                      className={`min-h-0 flex-1 pb-[calc(var(--player-space,-1.5rem)+1.5rem)] scroll-pb-[calc(var(--player-space,-1.5rem)+1.5rem)] ${review !== null ? 'flex flex-col overflow-hidden' : 'overflow-y-auto'}`}
                    >
                      {review !== null ? (
                        <MusicReviewColumn
                          onClose={() => setReview(null)}
                          busy={reviewBusy}
                          scopeName={review?.source === 'list' ? review.name : undefined}
                        />
                      ) : listLoading ? (
                        // A playlist still being read is not an empty result: "No tracks
                        // match" here read as the playlist having nothing in it.
                        <TrackListSkeleton
                          testid="source-playlist-loading"
                          label={tr('sources.loadingPlaylist')}
                          showWaves={listWaves}
                          showLocation={!showSidebar}
                          columns={inPlayer}
                          playerColumns={playerColumns}
                        />
                      ) : browser.entriesFailed && browser.source ? (
                        // A failed read is not an empty playlist either. The tree's own failure
                        // line says why, and it holds for one playlist as for the library.
                        <p
                          data-testid="source-playlist-failed"
                          role="alert"
                          className="p-4 text-xs text-fg-faint"
                        >
                          {tr(`sources.failed.${browser.source}`)}
                        </p>
                      ) : !(browser.source && browser.playlist) &&
                        listedCount ===
                          0 ? // Deliberately empty. The way in lives in the centre panel now: a button here
                      // as well meant two doors on one screen, and the smaller of the two sat in the
                      // column that has nothing in it yet. A picked playlist keeps its column even
                      // with no rows, so its search and header stay where the DJ expects them.
                      null : (
                        <div data-testid="track-list-content" {...listHandoff}>
                          <TrackListHeader
                            viewAction={
                              inMatching && similarTo === null ? (
                                <MatchingSuggestionsToggle
                                  pending={
                                    nameable(matchingSuggestions, suggestionTracks).length === 0
                                  }
                                  open={suggestionsOpen}
                                  disabled={deferredSearch.trim() !== ''}
                                  onToggle={() =>
                                    saveSettings({ matchingSuggestionsOpen: !suggestionsOpen })
                                  }
                                />
                              ) : undefined
                            }
                            listAction={
                              reviewQueueHere.length > 0 ? (
                                <ReviewRunStart onStart={startRunHere} />
                              ) : matchingOpen && editableSource !== null ? (
                                <MatchingCreate
                                  tracks={scopeTracks.length}
                                  selected={scopeTracks.some((t) => selectedIdSet.has(t.id))}
                                  onCreate={() => {
                                    const tracks = blockRefs(
                                      blockGroupsOf(
                                        scopeRows,
                                        playlistScope?.separatorBefore,
                                        selectedIdSet,
                                        SOURCE_PROGRAMS[editProgram].repeats,
                                      ).map((group) => group.map(trackRef)),
                                    )
                                    const create = (name: string): void =>
                                      void editRekordbox(
                                        {
                                          kind: 'create',
                                          parentId: 'root',
                                          name,
                                          folder: false,
                                          tracks,
                                          ...askRepeats,
                                        },
                                        name,
                                      )
                                    const field = newPlaylistRef.current
                                    // With no tree to name it in, a click that did nothing
                                    // would read as a broken button.
                                    if (!field) return create(tr('sources.matching'))
                                    if (!showSidebar) setSidebarPeek(true)
                                    field.run({ name: tr('sources.matching'), onName: create })
                                  }}
                                />
                              ) : undefined
                            }
                            showWaves={listWaves}
                            onToggleWaves={inPlayer ? undefined : toggleListWaves}
                            showPositions={showListPositions}
                            renumber={renumber}
                            onTogglePositions={toggleListPositions}
                            showSidebar={showSidebar}
                            onToggleSidebar={toggleSidebar}
                            onOpenLocation={() => setSidebarPeek(true)}
                            onFocusList={focusListFromSearch}
                            location={
                              showSidebar
                                ? undefined
                                : browser.source
                                  ? `${tr(`sources.${browser.source}`)} › ${browser.playlist?.name ?? ''}`
                                  : tr('sources.workingList')
                            }
                            tr={tr}
                            hintFor={hintFor}
                            search={search}
                            setSearch={setSearchFromField}
                            trackSearchRef={trackSearchRef}
                            qualityFilterRef={qualityFilterRef}
                            scrollRootRef={listScrollRef}
                            filterSelection={filterSelection}
                            setFilterSelection={setFilterSelection}
                            deckALoaded={loadedDecks}
                            player={inPlayer}
                            playerColumns={playerColumns}
                            onColumnsChange={changePlayerColumns}
                            columnTexts={playerColumnTexts}
                            titleRows={playerTitleRows}
                            fit={{
                              on: fitOn,
                              onSwitch: (on) => {
                                if (on === fitOnNow.current) return
                                fitOnNow.current = on
                                fitSwitchedOn.current = on && loadedDecks
                                awaitingFitScores.current = on && loadedDecks
                                setFitOn(on)
                              },
                              mode: fitMode,
                              onMode: setFitMode,
                              following: referenceWhich,
                            }}
                            name={
                              browser.playlist?.name ??
                              (browser.source ? tr(`sources.${browser.source}`) : undefined)
                            }
                            librarySource={librarySource}
                            similar={
                              similarTo
                                ? {
                                    title: similarTo.title,
                                    onClose: closeSimilar,
                                  }
                                : undefined
                            }
                            tab={browser.source}
                            qualityTally={qualityTally}
                            gridMeasure={{
                              offered: gridEntries.length > 0,
                              measuring: gridChecks.measuring,
                              done: gridChecks.done,
                              total: gridEntries.length,
                            }}
                            libraryMeasure={
                              comparesLibraryCopy
                                ? {
                                    offered: libraryCopyVerdicts.total > 0,
                                    measuring: libraryCopyVerdicts.measuring,
                                    done: libraryCopyVerdicts.done,
                                    total: libraryCopyVerdicts.total,
                                  }
                                : undefined
                            }
                            lostCount={lostCount}
                            formatTally={formatTally}
                            filterFacets={filterFacets}
                            sortBy={sortBy}
                            setSortBy={setSortBy}
                            hasAddedDates={hasAddedDates}
                            hasPlays={hasPlays}
                            playYears={playYears ?? []}
                            playsYears={playsYears}
                            setPlaysYears={setPlaysYears}
                            datedPlays={datedPlays}
                            sortDir={sortDir}
                            toggleSortDir={toggleSortDir}
                            holdSort={holdSort}
                            restoreHeldSort={restoreHeldSort}
                            // The head counts rows, as the program counts a playlist that
                            // holds a track twice; Matching repeats a track per block and
                            // goes on counting its tracks.
                            tracks={matchingOpen ? scopeTracks : countedRows}
                            // The player's head counts the playlist the filter leaves: a search
                            // only looks for a row in it, so it does not shrink the count.
                            headCount={filteredCount}
                            visibleRows={sideInfo.size === 0 ? visibleRows : listedTracks}
                            selectedId={selectedId}
                            selectedIds={countedSelection}
                            selectedPosition={selectedPosition}
                            onAdd={onAdd}
                            onSelectAllTracks={onSelectAllTracks}
                            scrollToSelected={scrollToSelected}
                            onFillAll={onFillAll}
                            onFindReplace={onFindReplace}
                            onReviewList={onReviewAll}
                            listCommands={getCommands}
                            canReviewList={canReviewBulk}
                            reviewDetail={reviewDetail(tr, reviewScope, reviewScopeLabel)}
                            duplicates={
                              target.kind === 'music'
                                ? {
                                    detail: duplicatesDetail(tr, target.name),
                                    onShow: () => openTargetReview('duplicates'),
                                  }
                                : undefined
                            }
                            onClearAll={onClearAll}
                            onRemoveSelected={onRemoveSelected}
                            removeLabel={removeLabel}
                            onTrashSelected={onTrashSelected}
                            onTrashSuspects={onTrashSuspects}
                            onReviewIncomplete={
                              canReviewList ? () => openTargetReview('incomplete') : undefined
                            }
                          />
                          {sessionRun.recent &&
                            browser.playlist?.id === sessionRun.recent.playlistId && (
                              <SessionBand
                                plan={sessionRun.recent.plan}
                                busy={sessionRun.busy}
                                playMinutes={sessionRun.recent.answers.playMinutes}
                                preferCombos={sessionRun.recent.answers.preferCombos}
                                onRedo={() => void sessionRun.redo()}
                                onAdjust={openSessionAdjust}
                                onKeep={sessionRun.keep}
                              />
                            )}
                          {suggestionsAboveRows && (
                            <MatchingSuggestions
                              suggestions={matchingSuggestions}
                              tracks={suggestionTracks}
                              open={suggestionsOpen}
                              onMatch={matchSuggestion}
                              onDismiss={dismissSuggestion}
                              onFocusList={focusList}
                              onTry={inPlayer ? loadPairSuggestion : undefined}
                              canTry={pairTakesDecks}
                            />
                          )}
                          <p data-testid="list-result-count" aria-live="polite" className="sr-only">
                            {/* The region stays and its words are a new node per answer: a
                                screen reader speaks a live region only when it changes, and
                                another search with the same count is still a new answer. */}
                            {showsLost
                              ? lostTracks && (
                                  <span key={`lost|${searchedKey}`}>
                                    {tr('pasteTracklist.count', { count: lostTracks.length })}
                                  </span>
                                )
                              : announcedResults?.narrowed && (
                                  <span key={announcedResults.key}>
                                    {tr('pasteTracklist.count', { count: announcedResults.count })}
                                  </span>
                                )}
                          </p>
                          {showsLost ? (
                            <LostFilesList
                              key={openList}
                              tracks={lostTracks}
                              failed={lostRead.isError}
                              unplugged={filesUnplugged && search === ''}
                              // Counted over the whole library, not over the open playlist.
                              away={
                                !browser.playlist || browser.playlist.id === ALL_TRACKS_ID
                                  ? (lostRead.data?.away ?? 0)
                                  : 0
                              }
                              onRepair={repairLost}
                              onDelete={lostRead.data?.removable ? deleteLost : undefined}
                              remove={
                                removablePlaylist
                                  ? {
                                      label: tr('sources.menu.removeFrom', {
                                        name: removablePlaylist.name,
                                      }),
                                      onRemove: removeLost,
                                    }
                                  : undefined
                              }
                            />
                          ) : visibleTracks.length === 0 ? (
                            filesAway ? (
                              // Every track of the playlist is gone, as when its NAS or drive
                              // is unplugged: there is no search or filter to clear here.
                              <div className="flex flex-col items-center gap-3 p-6 text-center">
                                <p
                                  data-testid="source-playlist-away"
                                  className="text-xs text-fg-faint"
                                >
                                  {tr('sidebar.search.away')}
                                </p>
                                {sourceProgram && filesUnplugged && (
                                  <button
                                    type="button"
                                    data-testid="source-playlist-away-list"
                                    onClick={() =>
                                      setFilterSelection({
                                        ...EMPTY_FILTER,
                                        attention: 'lostFiles',
                                      })
                                    }
                                    className={LIST_ACTION}
                                  >
                                    {tr('sidebar.search.awayList')}
                                  </button>
                                )}
                              </div>
                            ) : search || filterActive ? (
                              // Only a search or filter hiding every row is "no match": an
                              // empty playlist, or one whose rows are still arriving, is not.
                              <div className="flex flex-col items-center gap-3 p-6 text-center">
                                <p className="text-xs text-fg-faint">
                                  {tr('sidebar.search.empty')}
                                </p>
                                <button
                                  type="button"
                                  data-testid="reset-view"
                                  onClick={() => {
                                    setSearch('')
                                    setFilterSelection(EMPTY_FILTER)
                                  }}
                                  className={LIST_ACTION}
                                >
                                  {tr('sidebar.search.reset')}
                                </button>
                              </div>
                            ) : inPlayer && browser.entries?.length === 0 ? (
                              // Lista says it beside the list, in the editor's pane, which the
                              // player does not have: here it would be a blank under the columns.
                              <p
                                data-testid={
                                  openNeedsStems ? 'player-engine-stems' : 'player-empty-playlist'
                                }
                                className="p-6 text-center text-xs text-fg-faint"
                              >
                                {tr(
                                  openNeedsStems ? 'sources.engineStems' : 'sources.emptyPlaylist',
                                )}
                              </p>
                            ) : null
                          ) : (
                            <>
                              <TrackList
                                showWaves={listWaves}
                                columns={inPlayer}
                                playerColumns={playerColumns}
                                addedOf={playlistScope?.addedOf}
                                playsOf={shownPlays}
                                tracks={visibleRows}
                                selectedId={selectedKey}
                                selectedIds={selectedKeySet}
                                outputFormat={
                                  settings?.outputFormat === 'source'
                                    ? 'aiff'
                                    : (settings?.outputFormat ?? 'aiff')
                                }
                                bindings={bindings}
                                onSelect={onSelectTrack}
                                onActivate={toggleTrack}
                                onPlayKey={playFromKey}
                                onRemove={removeFromList}
                                removesRows={removablePlaylist !== null}
                                onSwipeRemove={sourceProgram === null ? removeOne : undefined}
                                musicTab={browser.source === 'appleMusic'}
                                fitsKey={similarTo?.key}
                                onAcceptReview={acceptReviewRow}
                                onPrefetch={handlePrefetch}
                                renderMenu={renderTrackMenu}
                                scrollRootRef={listScrollRef}
                                stickyHeaderRef={qualityFilterRef}
                                separatorBefore={
                                  playlistScope && sortBy === 'import' ? shownSeparators : undefined
                                }
                                trailingSeparators={
                                  playlistScope && sortBy === 'import'
                                    ? playlistScope.trailingSeparators
                                    : undefined
                                }
                                positions={listPositions}
                                reorder={reorder}
                                onReorderBlocked={
                                  crateOpen && canEdit(sourceEdit, 'move') && !reorderEnabled
                                    ? tellReorderBlocked
                                    : undefined
                                }
                                outsideFilter={outsideFilterIds}
                                noteOf={gridNoteOf}
                                otherAudioOf={otherAudioRowOf}
                                onVisible={onListRowVisible}
                                rowRegistry={rowEls}
                                revealRowRef={revealRowRef}
                                backupAtByPath={backupAtByPath}
                                pendingCuePaths={pendingCuePaths}
                                matchingIds={matchingIds}
                                replacedShifts={replacedShifts}
                                gridReviews={gridReviewStates}
                                reviewProgram={
                                  sourceProgram === null ? undefined : LIBRARY_NAME[sourceProgram]
                                }
                                unsavedCueIds={unsavedCueIds}
                                playedPaths={playedPaths}
                                autoMarkById={autoMarkById}
                                onOpenBackup={onOpenBackup}
                                duplicateRankById={duplicateRankById}
                                onLoadA={inPlayer ? loadRowA : undefined}
                                onLoadB={inPlayer ? loadRowB : undefined}
                                onDeckA={onDeckA}
                                onDeckB={onDeckB}
                                offDeck={offDeck}
                                reference={fitReference ?? undefined}
                                fitOf={inPlayer ? fitScores : undefined}
                                sortBy={sortBy}
                                sortDir={sortDir}
                                sortPicks={sortPicks}
                                sideInfo={sideInfo}
                                onFoldSide={searchingRows ? undefined : foldSide}
                              />
                              {filterActive && !inPlayer && (
                                // Under the last row, where a short list ends and the eye
                                // asks where the rest went. The search clears from its field.
                                // The player names each filter with a chip and its ✕ in the
                                // toolbar, so a second way to clear them there is noise.
                                <button
                                  type="button"
                                  data-testid="clear-filters"
                                  onClick={() => {
                                    setFilterSelection(EMPTY_FILTER)
                                    // The button leaves with the filter and would take the
                                    // focus with it, and the row's keys with the focus.
                                    focusList()
                                  }}
                                  className={`${LIST_ACTION} mx-auto my-2 block`}
                                >
                                  {tr('sidebar.filter.clear')}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    {player.mounted && livePlayerTrack && (
                      <LivePlayer
                        track={livePlayerTrack}
                        audioRef={audioRef}
                        onPlayPause={playPause}
                        onScrub={scrub}
                        continuous={continuousPlayback}
                        onToggleContinuous={() =>
                          saveSettings({
                            continuousPlayback: !(settings?.continuousPlayback ?? false),
                          })
                        }
                        showWaveform={showWaveform}
                        onToggleWaveform={() =>
                          saveSettings({ showWaveform: !(settings?.showWaveform ?? true) })
                        }
                        onReveal={() => revealSelection(livePlayerTrack.id)}
                        onClose={closePlayer}
                        unplayable={unplayable}
                        leaving={player.leaving}
                      />
                    )}
                  </aside>
                )}

                {showList && !inPlayer && (
                  <ResizeHandle
                    onPointerDown={(e) => columns.startResize('list', e)}
                    // Fitting to content only means something once there are track names to
                    // measure; on an empty list the gesture is a no-op, so drop it and its hint.
                    onDoubleClick={listedCount > 0 ? autoFitSidebar : undefined}
                    title={listedCount > 0 ? tr('sidebar.fitHint') : undefined}
                  />
                )}

                {!copiesOpen && !inPlayer && (
                  <main
                    className="flex min-w-0 flex-1 flex-col bg-[var(--color-panel)]"
                    style={
                      {
                        '--results-width': `${columns.widths.results}px`,
                      } as React.CSSProperties
                    }
                  >
                    <div className="min-h-0 flex-1">
                      {review !== null ? (
                        <MusicReviewDetailPane
                          sync={{
                            rekordbox: settings?.syncRekordbox ?? false,
                            engine: settings?.syncEngineDj ?? false,
                            traktor: settings?.syncTraktor ?? false,
                            serato: settings?.syncSerato ?? false,
                            virtualdj: settings?.syncVirtualdj ?? false,
                          }}
                          onClose={() => setReview(null)}
                          onOpenTrack={(rowId) => {
                            setReview(null)
                            onSelectTrack(rowId, {})
                          }}
                        />
                      ) : selected ? (
                        // Its own boundary so a render bug in the editor degrades to "this panel
                        // crashed" — the imported crate and the list stay alive. Keyed by track,
                        // which both remounts the editor per track (its state-seeding contract)
                        // and clears a tripped fallback on the next track switch.
                        <ErrorBoundary
                          key={selected.id}
                          className="flex h-full flex-col gap-4 overflow-auto p-8 text-sm"
                          footer={batching ? batchStrip : null}
                        >
                          {/* fallback={null}: the empty-state pane lives in the sibling branch below,
                      not here, so there's no "today's visual" to hold onto while the chunk loads
                      the first time — a blank beat, not a spinner flash, and only once. */}
                          <Suspense fallback={null}>
                            {openSide && openSideGate && openSideSongs ? (
                              <SideEditor
                                side={openSide}
                                recording={selected}
                                songs={openSideShown?.songs ?? []}
                                asked={openSideSongs}
                                gate={openSideGate}
                                libraryIndex={libraryIndex}
                                onChange={(patch) => changeSide(openSide.recordingId, patch)}
                                onRecut={onRecutSide}
                                onFindRelease={findSideRelease}
                                onConvert={() => onProcessSelected()}
                                onConvertAgain={onProcessSideAgain}
                                onAddToAppleMusic={onAddAllSelectedToAppleMusic}
                                onCleanUp={onCleanUp}
                                onExportCollection={onOpenExport}
                                batchRun={batching ? batchProgress : null}
                                batchUpdating={batchUpdating.current}
                                onCancelBatch={cancelBatch}
                                wholeGain={gainOf(openSide)}
                              />
                            ) : (
                              <Editor
                                item={selected}
                                rekordboxCue={rekordboxCue}
                                matching={editorMatching}
                                onCueJumpBars={onCueJumpBars}
                                cueSaveThen={settings?.cueSaveThen}
                                onCueSaveThen={onCueSaveThen}
                                libraryCopyAction={settings?.libraryCopyAction}
                                onLibraryCopyAction={onLibraryCopyAction}
                                libraryCopyPicks={libraryCopyPicks}
                                onLibraryCopyPick={onLibraryCopyPick}
                                onUpdateLibraryCopy={onUpdateLibraryCopy}
                                onLibraryRunChange={onLibraryRunChange}
                                onStepTrack={onCueStepTrack}
                                onCueQuantize={onCueQuantize}
                                onCueGridMagnet={onCueGridMagnet}
                                onCueFlow={onCueFlow}
                                onCuesSaved={
                                  putsPhrasesAfterSave(settings) ? putPhrasesAfterSave : undefined
                                }
                                onCueAutoMarkAll={cuesMarkable ? autoMarkCues : undefined}
                                onCuePhrasesAll={cuesMarkable ? putPhrasesInSelected : undefined}
                                onCueRestoreComments={restorePhrasedComments}
                                onCueRecomposeComments={recomposePhrasedComments}
                                onCueCommentsSaved={phrasedCommentsSaved}
                                onCueSaveSettings={saveSettingsStable}
                                cueTargets={cueTargets}
                                cueGridCheckOf={cueGridCheckOf}
                                onShowBadGrid={showBadGrid}
                                onShowMarked={showMarked}
                                onShowGridReview={
                                  toReviewNode && !inToReview ? showGridReview : undefined
                                }
                                gridReviewComing={
                                  !toReviewNode && !inToReview && browser.toReviewReading
                                }
                                cuesInReview={inToReview}
                                onOpenCueTrack={openCueTrack}
                                backToSelection={backToSelection}
                                cueActionsRef={cueActionsRef}
                                libraryIndex={libraryIndex}
                                libraryLoading={libraryLoading}
                                libraryFailed={libraryFailed ? librarySource : null}
                                searchInputRef={searchInputRef}
                                selectedTracks={editedTracks}
                                convertTracks={selectedSongs}
                                standsForSongs={openSideSongs !== null}
                                sideDial={songSideDial}
                                onApplyMatches={onApplyMatches}
                                onProcessAll={onProcessAllSelected}
                                onAddAllToAppleMusic={onAddAllSelectedToAppleMusic}
                                onChangeAllMeta={onChangeAllMeta}
                                onRevertMetaStep={metaUndo.revert}
                                onChangeSelection={onChangeSelection}
                                onApplyCoverAll={onApplyCoverAll}
                                onRemoveCoverAll={onRemoveCoverAll}
                                onDeriveTags={deriveTracksUndoable}
                                onChangeTracksMeta={changeTracksMeta}
                                onNumberTracks={numberTracks}
                                onApplyTitleFormat={applyTitleFormat}
                                onRecordUndo={recordTagSnapshot}
                                tagUndo={tagUndo}
                                onClearAll={clearMeta}
                                autoMatchDeclined={autoMatchDeclined(selected.id)}
                                onFieldFocusChange={onFieldFocusChange}
                                onChange={onEditorChange}
                                onChangeTracksPlaylists={onChangeTracksPlaylists}
                                onProcess={onProcessSelected}
                                onCancel={onCancelSelected}
                                onConvertSelection={onConvertAllTracks}
                                convertHint={hintFor('process-all')}
                                processHint={hintFor('process-current')}
                                batchRun={batching ? batchProgress : null}
                                batchUpdating={batchUpdating.current}
                                onCancelBatch={cancelBatch}
                                onFormatChange={onFormatChange}
                                onDestinationChange={onDestinationChange}
                                rememberedPick={
                                  selectedTracks.length > 1
                                    ? undefined
                                    : rememberedPick(selected.id)
                                }
                                onNormalizeChange={onNormalizeChange}
                                onDeclickChange={onDeclickChange}
                                onConvertLabelChange={onConvertLabelChange}
                                onBatchUpdatesChange={onBatchUpdatesChange}
                                onAddToAppleMusic={onAddSelectedToAppleMusic}
                                onCleanUp={onCleanUp}
                                resultsFolded={resultsFolded}
                                onFoldResults={foldResults}
                                onSearchProviders={saveSearchProviders}
                                onDiscogsFormats={saveDiscogsFormats}
                                onResultsResizeStart={onResultsResizeStart}
                                onResultsFit={onResultsFit}
                                onShowLoudnessHelp={onShowLoudnessHelp}
                                onToggleClearList={
                                  browser.source === null ? onToggleClearList : undefined
                                }
                                onOpenRename={onOpenRename}
                                onSplitSide={onSplitSide}
                                showTrim={filterSelection.attention === 'silence'}
                                onRegenerateName={onRegenerateName}
                                onTrimDetectedAll={onTrimDetectedAll}
                                onBatchDone={reportActivity}
                                trimDone={trimDone}
                                renameDone={shownBulk(bulkDone.output)}
                                onCopyFilename={onCopyFilename}
                                onCopyPath={onCopyPath}
                                onSearchWeb={onSearchWeb}
                                onOpenDiscogs={onOpenDiscogs}
                                onCopyMeta={onCopySelectedMeta}
                                onPasteMeta={onPasteSelectedMeta}
                                copiedMetaTitle={copiedMeta ? (copiedMeta.meta.title ?? '') : null}
                                onExportCollection={onOpenExport}
                                readFullTrack={readFullTrack}
                                filesOpen={browser.source === null}
                                librarySources={browser.sources}
                                onRevealIn={onRevealIn}
                                onRetryVerification={retryVerification}
                                onOpenBackup={onOpenBackup}
                              />
                            )}
                          </Suspense>
                        </ErrorBoundary>
                      ) : browser.source ? (
                        <div className="flex h-full items-center justify-center p-8 text-center">
                          {/* A drop over a DJ library is taken like anywhere else, but it lands
                          in Tracks, so the drag answers on the Tracks button of the rail and
                          this panel stays as it is. */}
                          <div
                            data-testid="empty-dropzone"
                            className="empty-dropzone w-full max-w-[460px] rounded-2xl px-4 py-8"
                          >
                            <div className="mb-4 flex justify-center">
                              <EmptyDisc />
                            </div>
                            {/* A source with nothing picked has no rows and no editor; the one
                            thing to do there is pick a playlist, so that is all it says, and
                            a click there opens no file dialog. */}
                            <p
                              data-testid={
                                !browser.playlist
                                  ? 'source-pick-playlist'
                                  : browser.entries?.length === 0
                                    ? openNeedsStems
                                      ? 'source-engine-stems'
                                      : 'source-empty-playlist'
                                    : 'source-pick-track'
                              }
                              className="empty-copy-in text-sm text-pretty text-fg-dim"
                              style={{ animationDelay: '0.10s' }}
                            >
                              {tr(
                                !browser.playlist
                                  ? 'sources.pickPlaylist'
                                  : browser.entries?.length === 0
                                    ? openNeedsStems
                                      ? 'sources.engineStems'
                                      : 'sources.emptyPlaylist'
                                    : 'sources.pickTrack',
                              )}
                            </p>
                          </div>
                        </div>
                      ) : filesView.length > 0 ? (
                        <div className="flex h-full items-center justify-center p-8 text-center">
                          <div
                            data-testid="empty-dropzone"
                            data-drop-over={dragging || undefined}
                            className="empty-dropzone w-full max-w-[460px] rounded-2xl px-4 py-8"
                          >
                            <div className="mb-4 flex justify-center">
                              <EmptyDisc />
                            </div>
                            <p
                              data-testid="source-pick-track"
                              className="empty-copy-in text-sm text-pretty text-fg-dim"
                              style={{ animationDelay: '0.10s' }}
                            >
                              {tr('sources.pickTrack')}
                            </p>
                          </div>
                        </div>
                      ) : (
                        // The whole panel is one native button, so a click anywhere on it and
                        // Enter or Space from the keyboard all open the same dialog as ⌘O. Its
                        // name is the action because the visible line only says where to drop.
                        <div className="relative h-full">
                          <button
                            ref={onEmptyScreen}
                            type="button"
                            data-testid="add-files"
                            aria-label={tr('empty.addTracks')}
                            onClick={onAdd}
                            className="flex h-full w-full items-center justify-center p-8 text-center"
                          >
                            <span
                              data-testid="empty-dropzone"
                              data-drop-over={dragging || undefined}
                              className="empty-dropzone block w-full max-w-[460px] rounded-2xl px-4 py-12 [anchor-name:--empty-dropzone]"
                            >
                              <span className="mb-4 flex justify-center">
                                <EmptyDisc />
                              </span>
                              <span
                                className="empty-copy-in block text-base font-semibold tracking-[-0.01em] text-balance text-fg"
                                style={{ animationDelay: '0.10s' }}
                              >
                                {tr('empty.title')}
                              </span>
                              <span
                                className="empty-copy-in mt-1 flex justify-center text-xs text-fg-dim"
                                style={{ animationDelay: '0.16s' }}
                              >
                                {emptyFailure ? (
                                  <FailureNote testid="empty-failure" text={tr(emptyFailure)} />
                                ) : (
                                  <span data-testid="empty-pick-hint">
                                    {tr('empty.pickHint', { shortcut: hintFor('add') })}
                                  </span>
                                )}
                              </span>
                            </span>
                          </button>
                          <ReopenSession
                            count={lastSession.offered}
                            onReopen={lastSession.reopen}
                          />
                        </div>
                      )}
                    </div>
                    {batching && (review !== null || !selected) && batchStrip}
                  </main>
                )}
              </div>
            </MusicReviewProvider>

            {/* The lazy overlays load their chunk on first open; fallback={null} because an
          overlay arriving a frame late is invisible (it fades in anyway). */}
            <Overlays
              activeModal={activeModal}
              settings={settings}
              selected={selected}
              bulkTracks={bulkTracks}
              bulkScope={bulkTracks === listedTracks ? 'visible' : 'selected'}
              onExported={reaskLibraryHolds}
              visibleTracks={visibleTracks}
              getCommands={getCommands}
              editorFormatRef={editorFormatRef}
              close={overlays.close}
              closeIfPalette={overlays.closeIfPalette}
              onFinishRecording={onFinishRecording}
              onNameRecording={nameRecording}
              closeSettings={closeSettings}
              saveSettings={saveSettings}
              setSettings={setSettings}
              setThemePreview={setThemePreview}
              finishOnboarding={finishOnboarding}
              deriveTracksUndoable={deriveTracksUndoable}
              updateTrack={updateTrack}
              revealSelection={revealSelection}
              getMoveList={readMoveList}
              onMoveTo={moveToSpot}
              paletteTrees={paletteTrees}
              goToPlaylist={goToPlaylist}
              playlistLibraries={playlistLibraries}
              cueTrack={cueTrack}
              cueProgram={sourceProgram ?? undefined}
              similarListening={similarProgress}
            />

            <ToastStack toasts={toasts} onExpire={expireToast} onClose={closeToast} />
            <ActionLineAnnouncer store={lineStore} />
            {activityOpen && (
              <LiveActivityPanel
                store={activityStore}
                onClear={clearActivity}
                onClose={closeActivity}
                visited={visitedActivity}
                onCopy={(text) => void window.api.copyText(text)}
                geometry={clampPanelGeometry(
                  settings?.activityPanel,
                  {
                    width: window.innerWidth,
                    height: window.innerHeight,
                  },
                  activityAnchor,
                )}
                onGeometryChange={(g) =>
                  saveSettings({
                    activityPanel: {
                      x: g.pos.x,
                      y: g.pos.y,
                      width: g.size.width,
                      height: g.size.height,
                    },
                  })
                }
              />
            )}
            <Suspense fallback={null}>
              <ModalExit>
                {usbModal && (
                  <UsbExportModal
                    nodes={usbTree.data}
                    volumes={usbVolumes}
                    preselect={usbModal.preselect}
                    program={usbModal.source}
                    onStart={(req) => {
                      usbSourceRef.current = usbModal.source
                      usbTargetRef.current = req.target.kind === 'volume' ? req.target.uuid : null
                      return window.api.usbExport(req)
                    }}
                    onCancelExport={() => void window.api.usbCancel()}
                    onClose={closeUsbExport}
                  />
                )}
              </ModalExit>
              <ModalExit>
                {/* Keyed so a modal opened while the last one leaves starts on its own ticks. */}
                {transferModal && (
                  <TransferModal
                    key={JSON.stringify(transferModal.request)}
                    request={transferModal.request}
                    nodes={transferModal.nodes}
                    onClose={() => setTransferModal(null)}
                    onUndone={() => {
                      takeEditBack.current?.()
                      // The copy put back is announced by no queue apply, and the window keeps
                      // its focus, so the tabs would still offer what the transfer wrote.
                      void queryClient.invalidateQueries({ queryKey: ['source-tree'] })
                      void queryClient.invalidateQueries({ queryKey: ['source-playlist'] })
                      for (const program of LIBRARY_PROGRAMS)
                        void queryClient.invalidateQueries({
                          queryKey: [SOURCE_PROGRAMS[program].membershipKey],
                        })
                    }}
                  />
                )}
              </ModalExit>
              <ModalExit>
                {/* Keyed so a window opened while the last one leaves starts on its own cuts. */}
                {splitSide && (
                  <SplitSideModal
                    key={splitSide.key}
                    track={splitSide.track}
                    recut={recutOf(splitSide)}
                    onClose={() => setSplitSide(null)}
                    onSplit={(result) => {
                      setSplitSide(null)
                      void addSplitTracks(splitSide.track, result)
                    }}
                  />
                )}
              </ModalExit>
              <ModalExit>{smartTree.modal && <SmartListModal {...smartTree.modal} />}</ModalExit>
              <ModalExit>
                {lostFiles && <LostFilesModal {...lostFiles} onClose={() => setLostFiles(null)} />}
              </ModalExit>
              <ModalExit>
                {pasteTracklist && editableSource && (
                  <PasteTracklistModal
                    program={editableSource}
                    node={pasteTracklist.node}
                    create={pasteTracklist.create}
                    onAdd={(tracks, newName) => void addPastedTracklist(tracks, newName)}
                    onClose={() => setPasteTracklist(null)}
                  />
                )}
              </ModalExit>
              <ModalExit>
                {sessionWizard && sessionProgram && settings && browser.tree && (
                  <SessionWizard
                    tree={sessionTree ?? []}
                    roles={
                      sessionWizard.adjust
                        ? sessionRun.recent?.roles
                        : sessionWizard.start
                          ? { [sessionWizard.start.playlistId]: 'any' }
                          : undefined
                    }
                    initial={
                      sessionWizard.adjust && sessionRun.recent
                        ? sessionRun.recent.answers
                        : {
                            ...answersFromSettings(settings.sessionWizard),
                            ...(sessionWizard.start && {
                              sources: [sessionWizard.start.playlistId],
                            }),
                          }
                    }
                    rows={sessionRows}
                    destination={sessionDestination(sessionWizard, browser.tree)}
                    onClose={() => setSessionWizard(null)}
                    onBuild={async (answers, roles) => {
                      const result = sessionWizard.adjust
                        ? await sessionRun.adjust(answers, roles)
                        : sessionWizard.fill
                          ? await sessionRun.fill(sessionWizard.fill, answers, roles)
                          : await sessionRun.build(
                              sessionWizard.parentId,
                              answers,
                              roles,
                              sessionWizard.start?.path,
                            )
                      if (result === 'built' || result === 'queued') setSessionWizard(null)
                      return result
                    }}
                  />
                )}
              </ModalExit>
            </Suspense>
            <QuitConfirm trackOf={quitTrackOf} nowPlaying={quitNowPlaying} />
            {/* After every other dialog, so a close question raised by one of them sits on top. */}
            <DjCloseConfirm />
            {confettiBurst > 0 && <Confetti key={confettiBurst} />}
          </div>
        </Reporters>
      </OpenSettingsProvider>
    </SettingsProvider>
  )
}
