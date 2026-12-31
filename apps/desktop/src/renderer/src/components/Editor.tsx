import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Braces,
  ChevronLeft,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Eraser,
  ExternalLink,
  Folder,
  Globe,
  Link,
  PanelLeftOpen,
  RefreshCw,
  Scissors,
  Search,
  Tag,
  Undo2,
} from 'lucide-react'
import type React from 'react'
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { CueJumpBars } from '../../../shared/cueJump'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { effectiveMeta, fieldValue, isCustomTag } from '../../../shared/customFields'
import { SEARCH_PROVIDERS } from '../../../shared/defaults'
import { DJ_PROGRAMS, type DjProgram } from '../../../shared/djProgram'
import { formatMatchesInput, resolveJobFormat } from '../../../shared/format'
import type { GridCheck } from '../../../shared/gridAudit'
import { bpmText } from '../../../shared/metadata'
import type { CommentMode } from '../../../shared/phraseCount'
import { sameSeratoLibrary } from '../../../shared/serato'
import { isLibraryTrack } from '../../../shared/trackOrigin'
import type {
  CueSaveThen,
  DeclickConfig,
  FormatSetting,
  LibraryCopyAction,
  MetaTextKey,
  MusicReviewField,
  NormalizeConfig,
  OutputFormat,
  PlaylistLibrary,
  PlaylistSource,
  ReleaseTrack,
  SearchProviderId,
  Settings,
  TrackMetadata,
} from '../../../shared/types'
import { useAppleMusicFill } from '../hooks/useAppleMusicFill'
import { useGatedWave, withAudible } from '../hooks/useAudibleSpan'
import { useBpm } from '../hooks/useBpm'
import type { CleanupOffer } from '../hooks/useConfirmFlows'
import { useCopyDuration, withDuration } from '../hooks/useCopyDuration'
import { useCopyFacts, usePairFacts } from '../hooks/useCopyFacts'
import { useCopyReach } from '../hooks/useCopyReach'
import { useCopyVerdicts } from '../hooks/useCopyVerdicts'
import { useDiscogsBrowser } from '../hooks/useDiscogsBrowser'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import type { RememberedPick } from '../hooks/useEditorPicks'
import {
  type EditorSection,
  maximizedEditorGone,
  setMaximizedDrawn,
  useEditorSections,
  useMaximizedSection,
} from '../hooks/useEditorSections'
import { useKey } from '../hooks/useKey'
import { useLatest } from '../hooks/useLatest'
import { useLibraryReveals } from '../hooks/useLibraryReveals'
import { useLibraryVerdict } from '../hooks/useLibraryVerdict'
import { useMaximizeMotion } from '../hooks/useMaximizeMotion'
import { type ProgramCopy, useProgramCopies, useSelectionCopies } from '../hooks/useProgramCopies'
import { usePlaylistsSpec } from '../hooks/useRekordboxPlaylists'
import { useReplacedCopyFill } from '../hooks/useReplacedCopyFill'
import { useSameFile } from '../hooks/useSameFile'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { useSectionNavigation } from '../hooks/useSectionNavigation'
import { useSeratoLosesStars } from '../hooks/useSeratoLosesStars'
import { cachedSpectrumOf, spectrumVerdictKey, useCachedSpectrum } from '../hooks/useSpectrogram'
import { useStableCallback } from '../hooks/useStableCallback'
import { useTrackProperties } from '../hooks/useTrackProperties'
import { useVersionCopyPlaylists } from '../hooks/useVersionCopyPlaylists'
import type { LocalActivityReport } from '../lib/activityLog'
import type { AppleMusicIndex } from '../lib/appleMusicLibrary'
import { entryDurationSec, isAmbiguousCandidate } from '../lib/appleMusicLibrary'
import { activeCleanups, cleanReasons, undoCleanup } from '../lib/autoClean'
import {
  clearedTrackPatch,
  matchTargetOf,
  shouldAutoApplyMatch,
  suggestionOf,
} from '../lib/autoMatch'
import { baseName } from '../lib/baseName'
import {
  type BatchPick,
  batchFormats,
  batchKeepsFormats,
  batchSkips,
  batchUpdatesInPlace,
  batchWritePlace,
  batchWritesTagsOnly,
  convertGate,
  convertReadiness,
  holdsLooseTrack,
  leftOutNote,
  offersSourceFormat,
  runDestination,
} from '../lib/batch'
import {
  type CopyFacts,
  type CopyReason,
  type CopyVerdict,
  wantsAudibleSpans,
} from '../lib/bestCopy'
import { BULK_FIELDS, GENRE_TAGS, GROUPING_TAGS } from '../lib/bulkEdit'
import type { CueActions } from '../lib/commands'
import { configsDiffer } from '../lib/configsDiffer'
import { copySentence } from '../lib/copySentence'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import type { TagUndo } from '../lib/cueUndo'
import { deriveTagPatches } from '../lib/deriveTags'
import {
  copyOutOfLibrary,
  DESTINATIONS,
  type Destination,
  exportDestination,
  exportReadiness,
  fromDestination,
  isLibraryRow,
  LIBRARY_DESTINATIONS,
  landsOnlyInMusic,
  looseFacets,
  neverToMusic,
  offersDestination,
  toDestination,
} from '../lib/destination'
import { isDeclickStale, isNormalizeStale, isStale } from '../lib/dirty'
import { editorPlace } from '../lib/editorPlace'
import { exportButtonLabel } from '../lib/exportLabel'
import { buildFieldSpecs, type FieldRestore, type PlaylistsSpec } from '../lib/fieldSpecs'
import { FIELD_DEFS, labeledFields, PLAYLIST_FIELDS } from '../lib/fields'
import { focusHeld, releaseHeldFocus } from '../lib/focusHold'
import { genreChips as buildGenreChips } from '../lib/genre'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { MAXIMIZED_ENTRY, ownsKeystroke } from '../lib/keymap'
import { LAYER } from '../lib/layers'
import {
  comparedCopyOf,
  copyComparisonOf,
  copyPathIn,
  copyRefOf,
  fillCopyPath,
  isAnotherVersion,
  type LibraryCopyRef,
  libraryCopyOfferOf,
  libraryTargetOf,
  musicCopyOf,
  pickedCopyOf,
  remembersPick,
  replaceCopyPatch,
  type TrackPick,
  type TrackPicks,
  trackPickKey,
  versionCopyIn,
  versionCopyPath,
} from '../lib/libraryCopy'
import { type LibrarySource, libraryMembership, librarySourceOf } from '../lib/librarySource'
import { musicRowVerdict, rowVerdict, verdictState } from '../lib/libraryVerdict'
import { moreItems } from '../lib/metaMenu'
import { missingSummary } from '../lib/missingSummary'
import { prefersReducedMotion } from '../lib/motion'
import { onMusicMayBeBack } from '../lib/musicMayBeBack'
import { renderOutputName, titleFormatState } from '../lib/outputName'
import { pathKey } from '../lib/pathKey'
import { pathMoves } from '../lib/pathMoves'
import type { PhrasedComment, SavedCues } from '../lib/phraseCountBatch'
import { isMacOS, revealCommandKey } from '../lib/platform'
import { splitPosition } from '../lib/position'
import { libraryCopyFormat } from '../lib/properties'
import { isLowResCover, mp3QualityLabel } from '../lib/quality'
import { withQualityTag } from '../lib/qualityTag'
import { declickFor, jobAudio, normalizeFor } from '../lib/reapply'
import type { PlaylistsEdit } from '../lib/rekordboxPlaylists'
import { bestMatch, buildReleaseMeta, type ReleaseMetaPatch, titleWithMix } from '../lib/release'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { headerInView, keepRoomForStrips, returnFocusToStrip, sectionOf } from '../lib/sectionStrip'
import { selectionStatus } from '../lib/selectionStatus'
import { useAppSettings } from '../lib/settingsContext'
import { matchStatKey } from '../lib/stats'
import { supersededFile } from '../lib/supersededFile'
import { proposeAlbumClean } from '../lib/textClean'
import { type AutoMarkKind, needsAnalysis } from '../lib/triage'
import { fileHoldsTrack } from '../lib/upToDate'
import { discogsReleasePage, type WebSearchTarget, webSearchTargets } from '../lib/webSearch'
import type { FieldCleanup, TrackItem } from '../types'
import { ConvertFooter } from './ConvertFooter'
import { CopyComparison } from './CopyComparison'
import { CuesBatchSection } from './CuesBatchSection'
import { CuesSection } from './CuesSection'
import { DeclickSection } from './DeclickSection'
import { DiscogsPanel } from './DiscogsPanel'
import { BulkActionSection, OverwriteNotice } from './EditorBulkPanels'
import { FORMATS } from './ExportButton'
import type { InsertSource } from './FieldInsertMenu'
import { ForeignTagsInspector } from './ForeignTagsInspector'
import { type LibraryRow, LibrarySection } from './LibrarySection'
import { LimiterGlimpse } from './LimiterGlimpse'
import { MatchingSection } from './MatchingSection'
import { MaximizedTopContext } from './MaximizedBarSlot'
import { MetadataForm } from './MetadataForm'
import { MetaMoreMenu } from './MetaMoreMenu'
import { NormalizeSection } from './NormalizeSection'
import { OutputNameSection } from './OutputNameSection'
import { PhraseCountRow } from './PhraseCountRow'
import { PropertiesSection } from './PropertiesSection'
import { QualitySection } from './QualitySection'
import { SectionBody } from './SectionBody'
import { MAXIMIZED_TITLE_ID, SectionHeader } from './SectionHeader'
import { SectionPill } from './SectionPill'
import { EDITOR_SCROLL, SECTION_ROOT, SectionStripContext } from './SectionStrip'
import { SpectrumGlimpse } from './SpectrumGlimpse'
import { LIFT_MOVED } from './ToastStack'
import { Tooltip } from './Tooltip'
import { trackInfoOf } from './TrackHeading'
import { TrimSection } from './TrimSection'
import { wrapTab } from './useFocusTrap'

interface Props {
  item: TrackItem
  // The session snapshot of the Apple Music library (null until it lands / off macOS),
  // the same one the list and quality filter read, so the "already owned" section can never
  // disagree with them. App owns it; the editor only reads.
  libraryIndex: AppleMusicIndex | null
  // Whether App is still reading the Music library. It decides by the Settings destination,
  // not this track's: a library App never asked for would leave the index null for good.
  libraryLoading?: boolean
  // The destination library whose last read failed.
  libraryFailed?: LibrarySource
  searchInputRef: React.RefObject<HTMLInputElement | null>
  // The whole multi-selection, when more than one track is picked. Its presence flips the
  // Discogs column to album-match mode (map every file to a tracklist entry at once) and
  // the convert action to "convert all"; the right-hand editor still shows `item`, the
  // primary track. Undefined/length<=1 means the ordinary single-track editor.
  selectedTracks?: TrackItem[]
  // What converting the selection runs on, where it is not the selected rows themselves: a
  // vinyl side stands for its songs.
  convertTracks?: TrackItem[]
  // The open track is the recording of a side: converting it converts its songs, so no library
  // copy of the recording is written.
  standsForSongs?: boolean
  // The open track is a song cut from a vinyl side: which of its dials are its own, and the way
  // back to those of the side.
  sideDial?: {
    own: { normalize: boolean; declick: boolean }
    onFollow: (what: 'normalize' | 'declick') => void
  }
  onApplyMatches?: (
    patches: { id: string; patch: ReleaseMetaPatch }[],
    provider: SearchProviderId,
  ) => void
  onProcessAll?: (format: FormatSetting) => void
  onAddAllToAppleMusic?: () => void
  // Multi-select writes: a field edited in the shared form goes to every selected track,
  // and a dropped/picked cover is stamped onto all of them.
  onChangeAllMeta?: (patch: Partial<TrackMetadata>, opts?: { group?: string }) => void
  // Takes back the newest undo step when it is the given group's, leaving no redo; false
  // when the newest step is another's and nothing was taken back.
  onRevertMetaStep?: (group: string) => boolean
  // Stages a per-track setting (the volume) on every selected track, so a multi-select
  // pick reaches each of them and not only the anchor.
  onChangeSelection?: (patch: Partial<TrackItem>) => void
  onApplyCoverAll?: (coverUrl: string, coverPath?: string, opts?: { group?: string }) => void
  onRemoveCoverAll?: () => void
  // Fills each track's tags from its own file name; applies to the primary in single view
  // and to the whole selection in multi.
  onDeriveTags?: (patches: { id: string; meta: Partial<TrackMetadata> }[]) => void
  onChangeTracksMeta?: (
    patches: { id: string; meta: Partial<TrackMetadata> }[],
    opts?: { group?: string },
  ) => void
  // Numbers the selection 1..N in list order — App owns it so the button and the ⌘K
  // command share one order, one undo and one toast.
  onNumberTracks?: () => void
  onChangeTracksPlaylists?: (patches: ({ id: string } & PlaylistsEdit)[]) => void
  // Rewrites the selection's titles from the settings' title format — App owns it so
  // the pass shares the ⌘K command's undo channel and its "changed n / changed
  // nothing" notices; the editor's format button is just a second trigger for it.
  onApplyTitleFormat?: () => void
  // Snapshots the given tracks' tags into App's ⌘Z stack before the clear button, a
  // release pick, a cover change or a field typed into overwrites them (derive is already
  // recorded inside onDeriveTags).
  onRecordUndo?: (ids: string[], opts?: { cover?: boolean; group?: string }) => void
  // The cue editor has a ⌘Z of its own and goes by time over these too.
  tagUndo?: TagUndo
  onClearAll?: () => void
  autoMatchDeclined?: boolean
  // Reports which tracks a focused field writes to (every selected one in a multi-select,
  // since a bulk edit lands on all of them), so the background auto-match sweep can leave
  // the rows being typed into alone (see App's editingRef). Empty on blur.
  onFieldFocusChange?: (ids: readonly string[]) => void
  onChange: (patch: Partial<TrackItem>) => void
  // onStarted fires once the run commits (after any overwrite confirm), so ⌘⏎ advances only
  // past a track whose run actually started.
  // The destination is set only when the run must go under another than the menu's (see
  // runLibraryAction).
  onProcess: (format: OutputFormat, onStarted?: () => void, destination?: Destination) => void
  // What the body does to a library copy of this track: Update its tags or Replace it with
  // this file. The user picks it and App remembers it; the copy's verdict can't tell which.
  libraryCopyAction?: LibraryCopyAction
  onLibraryCopyAction?: (action: LibraryCopyAction) => void
  libraryCopyPicks?: TrackPicks
  onLibraryCopyPick?: (key: string, pick: TrackPick | undefined) => void
  onUpdateLibraryCopy?: (copy: LibraryCopyRef) => void
  // Hands App the body's library action so ⌘⏎ runs what the body says; null while the body
  // only converts.
  onLibraryRunChange?: (run: ((onStarted?: () => void) => void) | null) => void
  // Cancels an in-flight single-track conversion — the button becomes a cancel while it
  // runs, so a long convert has the escape a batch always had. Single-only.
  onCancel?: () => void
  onConvertSelection?: () => void
  convertHint?: string
  processHint?: string
  batchRun?: { done: number; total: number } | null
  // The running batch only updates its files: fixed by App when it started, so opening
  // another track mid-run keeps the verb.
  batchUpdating?: boolean
  onCancelBatch?: () => void
  // Reports the format chosen in the split-button menu so the keyboard convert
  // shortcuts (⌘⏎ / ⌘⇧⏎) and convert all export in it too, instead of the Settings
  // default. Null means nothing was picked by hand: a seeded format is resolved against
  // this track alone, so passing it on would force it onto every track of a batch.
  onFormatChange?: (format: FormatSetting | null) => void
  // Reports the destination the split-button says, so every single-track convert entry
  // point sends this track where the button says, not where Settings points. byHand marks
  // a menu pick: only that one speaks for a batch, since a seed is resolved against this
  // track alone.
  onDestinationChange?: (destination: Destination, byHand?: boolean) => void
  // The format and destination picked by hand for this track earlier in the session, so
  // a glance at another track does not send this one back to the Settings default.
  rememberedPick?: RememberedPick
  // Reports the per-track normalization override so the keyboard convert shortcuts
  // and "convert all" apply it too, mirroring onFormatChange.
  // `tuned` holds the values just set by hand, for the lasting default; absent when the dial
  // is only reported.
  onNormalizeChange?: (normalize: NormalizeConfig, tuned?: Partial<NormalizeConfig>) => void
  // Reports the per-track click-repair override, mirroring onNormalizeChange.
  onDeclickChange?: (declick: DeclickConfig) => void
  // Reports the convert button's label, so the palette names the same action.
  onConvertLabelChange?: (label: string) => void
  // Reports whether the selection's batch would only update its files.
  onBatchUpdatesChange?: (updates: boolean) => void
  onAddToAppleMusic: () => void
  // Offers the files a conversion left behind (the original, the files a replacement
  // superseded, the old Apple Music copy) for the Trash in one confirmed step. Confirmation
  // lives in App, so the link just signals intent with what it would clean up.
  onCleanUp?: (offer: CleanupOffer) => void
  resultsFolded: boolean
  onFoldResults: (folded: boolean) => void
  onSearchProviders: (on: SearchProviderId[]) => void
  onDiscogsFormats: (formats: string[]) => void
  onResultsResizeStart: (e: React.PointerEvent) => void
  onResultsFit: (deficit: number) => void
  // Opens the loudness-pills explainer. App owns the modal so it gates the global
  // shortcuts like every other dialog — a track-switch key pressed while it was
  // Editor-local used to remount the editor and silently destroy the open dialog.
  onShowLoudnessHelp: () => void
  rekordboxCue?: { contentId: string; path: string; label: string; programPath?: string }
  matching?: Omit<React.ComponentProps<typeof MatchingSection>, 'open' | 'onToggle'>
  onCueJumpBars?: (bars: CueJumpBars) => void
  cueSaveThen?: CueSaveThen
  onCueSaveThen?: (mode: CueSaveThen) => void
  onStepTrack?: () => void
  onCueQuantize?: (unit: CueQuantize) => void
  onCueGridMagnet?: (on: boolean) => void
  onCueFlow?: (id: string) => void
  onCuesSaved?: (saved: SavedCues[]) => void
  onCueAutoMarkAll?: (contentIds: string[]) => void
  onCuePhrasesAll?: (
    mode: CommentMode,
  ) => Promise<{ done: number; skipped: number; comments: PhrasedComment[] }>
  onCueRestoreComments?: (comments: PhrasedComment[]) => void
  onCueRecomposeComments?: (comments: PhrasedComment[], mode: CommentMode) => PhrasedComment[]
  onCueCommentsSaved?: (comments: PhrasedComment[], toFile: boolean) => void
  onCueSaveSettings?: (patch: Partial<Settings>) => void
  cueTargets?: AutoMarkTarget[]
  cueGridCheckOf?: (contentId: string) => GridCheck | null | undefined
  onShowBadGrid?: () => void
  onShowMarked?: (kind: AutoMarkKind) => void
  onShowGridReview?: () => void
  gridReviewComing?: boolean
  cuesInReview?: boolean
  onOpenCueTrack?: (contentId: string) => void
  // The selection a track was opened from, to go back to it with its batch as it was left.
  backToSelection?: { count: number; back: () => void }
  cueActionsRef?: { current: CueActions | null }
  // Switches "clear the list when a batch finishes"; absent where it does not apply.
  onToggleClearList?: () => void
  // Opens the output-name pattern builder for this track (App owns the modal so the
  // ⌘⇧R shortcut and the menu can open it too).
  onOpenRename: () => void
  onSplitSide?: () => void
  // The silence filter is on: what cuts the silence shows even where Settings hide it.
  showTrim?: boolean
  // Rebuilds this track's output name from the Settings naming pattern in one click.
  // App owns the format and writes the result, so the editor just signals intent.
  onRegenerateName: () => void
  // Detects and stages the silence trim over the selection (the multi face of the
  // trim section's scissors markers). App owns the sweep; the editor signals intent.
  onTrimDetectedAll: () => void
  // How the last bulk trim or rename ended, said under its button. Absent when it was for another selection.
  trimDone?: { text: string; onUndo?: () => void; empty?: boolean }
  renameDone?: { text: string; onUndo?: () => void; empty?: boolean }
  // Leaves a finished batch in the activity panel.
  onBatchDone?: (report: LocalActivityReport) => void
  // Copies the Settings-pattern file name to the clipboard so the user can paste the track
  // into a search box. App owns the pattern and clipboard, so the editor just signals intent.
  onCopyFilename: () => void
  onCopyPath: (track: TrackItem) => void
  // Opens a search for the same name on Google or one of the enabled sources, in the default
  // browser: the one-click twin of copy-then-paste. App owns the pattern and the hand-off, so
  // the editor just signals intent.
  onSearchWeb: (target: WebSearchTarget) => void
  // Opens the Discogs release the track was matched against.
  onOpenDiscogs: () => void
  onCopyMeta: () => void
  onPasteMeta: () => void
  // The title of the track whose tags sit in App's clipboard: null while nothing is copied.
  copiedMetaTitle: string | null
  // Opens the DJ-app collection export (rekordbox/Traktor/Serato/M3U8/Engine USB) — the
  // post-conversion step that used to live on the toolbar. App owns the modal.
  onExportCollection: () => void
  readFullTrack: (id: string) => Promise<TrackItem | undefined>
  filesOpen: boolean
  librarySources?: readonly PlaylistSource[]
  onRevealIn?: (source: PlaylistSource) => void
  // Re-checks a conversion whose re-read did not add up; App owns the job runner.
  onRetryVerification?: (trackId: string) => Promise<void>
  // Opens the copies panel at this track's kept original.
  onOpenBackup?: (track: TrackItem) => void
  // source; the trim section's own onKeyDown reads it to resolve its five commands.
}

const NO_PICKS: TrackPicks = {}
const NARROW_EDITOR_PX = 400

// The maximized overlay is itself an aria-modal dialog: Escape closes it unless another dialog
// (palette, Settings) sits on top or the key came from one.
const OTHER_DIALOG = '[aria-modal="true"]:not([data-testid="section-maximized-overlay"])'

// What a library copy lends on one opening of a track is one undo step, however many reads
// it took to land; counted across mounts so the next opening starts a step of its own.
let lendOpenings = 0

// Counted across every mount, not per editor: the editor remounts per track, and a count
// that started over could hand a field visited again the undo step of its last visit.
let fieldFocuses = 0
// An edit with no focus we saw opens a step of its own rather than a shared «0» step.
const fieldEdit = (focus: number, key: string) => ({
  group: `field-${focus || ++fieldFocuses}-${key}`,
})

// The name an export saves the track under when nobody typed one, the same rule the run
// follows, so one track and a selection read it alike.
const patternName = (
  track: TrackItem,
  meta: TrackMetadata,
  autoApplyFilename: boolean,
  filenameFormat: string,
): string => (autoApplyFilename && renderOutputName(filenameFormat, meta)) || track.fileName

// A library the DJ sends to keeps its row while it is searched and once it lacks the track,
// so the section never vanishes and pulls the editor up; that row holds no copy to weigh.
const rowWithoutCopy = (
  id: PlaylistSource,
  name: string,
  verdict: 'searching' | 'absent' | 'missing' | 'unread',
  detail?: string,
): LibraryRow => ({
  id,
  name,
  format: '',
  verdict,
  detail,
  comparable: false,
  comparisonOpen: false,
  onToggleComparison: () => {},
})

// What a release writes about where it came from rather than about the music.
const RELEASE_STAMPS: ReadonlySet<string> = new Set(['discogsReleaseId', 'discogsUrl'])

const SPECTRUM_REASONS: ReadonlySet<CopyReason> = new Set([
  'transcode',
  'cutoff',
  'processed',
  'upsampled',
])

// Built outside the component: the cache keeps a query's function for the session, and one
// made inside would keep this render, and App's behind it, in memory.
const askEntryLocation = (persistentId: string) => () =>
  window.api.appleMusicEntryLocation(persistentId)

// One string for the selection's codecs, so the batch plan is read again only when one lands.
const joinedCodecs = (results: { data?: unknown }[]): string =>
  results.map((r) => (r.data as { codec?: string } | undefined)?.codec ?? '').join('|')

// Memoized: App keeps every prop identity-stable (useStableCallback handlers, kept
// selectedTracks identity), so search keystrokes and progress ticks on other tracks
// skip this whole subtree.
export const Editor = memo(function Editor({
  item,
  libraryIndex,
  libraryLoading = false,
  libraryFailed = null,
  searchInputRef,
  selectedTracks,
  convertTracks = selectedTracks,
  standsForSongs = false,
  sideDial,
  onApplyMatches,
  onProcessAll,
  onAddAllToAppleMusic,
  onChangeAllMeta,
  onRevertMetaStep,
  onChangeSelection,
  onApplyCoverAll,
  onRemoveCoverAll,
  onDeriveTags,
  onChangeTracksMeta,
  onNumberTracks,
  onChangeTracksPlaylists,
  onApplyTitleFormat,
  onRecordUndo,
  tagUndo,
  onClearAll,
  autoMatchDeclined,
  onFieldFocusChange,
  onChange,
  onProcess,
  libraryCopyAction = 'update',
  onLibraryCopyAction,
  libraryCopyPicks = NO_PICKS,
  onLibraryCopyPick,
  onUpdateLibraryCopy,
  onLibraryRunChange,
  onCancel,
  onConvertSelection,
  convertHint,
  processHint,
  batchRun,
  batchUpdating,
  onCancelBatch,
  onFormatChange,
  onDestinationChange,
  rememberedPick,
  onNormalizeChange,
  onDeclickChange,
  onConvertLabelChange,
  onBatchUpdatesChange,
  onAddToAppleMusic,
  onCleanUp,
  resultsFolded,
  onFoldResults,
  onSearchProviders,
  onDiscogsFormats,
  onResultsResizeStart,
  onResultsFit,
  onShowLoudnessHelp,
  rekordboxCue,
  matching,
  onCueJumpBars,
  cueSaveThen,
  onCueSaveThen,
  onStepTrack,
  onCueQuantize,
  onCueGridMagnet,
  onCueFlow,
  onCuesSaved,
  onCueAutoMarkAll,
  onCuePhrasesAll,
  onCueRestoreComments,
  onCueRecomposeComments,
  onCueCommentsSaved,
  onCueSaveSettings,
  cueTargets,
  cueGridCheckOf,
  onShowBadGrid,
  onShowMarked,
  onShowGridReview,
  gridReviewComing,
  onOpenCueTrack,
  backToSelection,
  cuesInReview,
  cueActionsRef,
  onToggleClearList,
  onOpenRename,
  onSplitSide,
  showTrim = false,
  onRegenerateName,
  onTrimDetectedAll,
  trimDone,
  renameDone,
  onBatchDone,
  onCopyFilename,
  onCopyPath,
  onSearchWeb,
  onOpenDiscogs,
  onCopyMeta,
  onPasteMeta,
  copiedMetaTitle,
  onExportCollection,
  readFullTrack,
  filesOpen,
  librarySources = [],
  onRevealIn,
  onRetryVerification,
  onOpenBackup,
}: Props): React.JSX.Element {
  // Every Settings-derived value the editor reads comes from the shared context in one
  // pull — this used to be a 17-prop wall App re-plumbed for each field (see
  // ⌘] / ⌘[ jump header to header over the fields in between.
  useSectionNavigation()
  // settingsContext.tsx). Memoized upstream on the settings identity, so the memo()
  // above keeps the same "only re-render when settings actually change" contract.
  const appSettings = useAppSettings()
  const {
    discogsToken,
    beatportConnected,
    autoMatch,
    outputFormat,
    addToAppleMusic,
    addToEngineDj,
    keepMp3Sources,
    clearListAfterConvert,
    overwriteOriginal,
    backupPolicy,
    convertBesideOriginal,
    replaceLowResCover,
    autoApplyFilename,
    filenameFormat,
    asciiFileNames,
    titleFormat,
    groupingPresets,
    genrePresets,
    ignoredGenres,
    fullReleaseDate,
    genreSeparator,
    groupingSeparator,
    visibleFields,
    customFields,
    requiredFields,
    importFields,
    discogsFormats,
    discogsMaxResults,
    searchProviders,
    searchIgnoreWords,
    searchByAlbumFirst,
    showSpectrum,
    showLoudness,
    showEditorHints,
    keyNotation,
    normalize,
    declick,
    outputSampleRate,
    editorSections,
    outputDir,
    mp3Quality,
  } = appSettings
  const discogsTokenMissing = discogsToken === ''
  const isMulti = (selectedTracks?.length ?? 0) > 1
  const queryClient = useQueryClient()
  // A bulk field writes to every selected track, so all of them are under edit, not just
  // the anchor the form is keyed on.
  const editedIds = isMulti ? (selectedTracks ?? []).map((t) => t.id) : [item.id]
  // Leaving with a field focused removes it without a blur, so the guard is handed back on
  // unmount. A layout cleanup runs before the next editor's layout phase, so it can never
  // clear a field the new editor focuses as it mounts.
  const focusChange = useLatest(onFieldFocusChange)
  useLayoutEffect(() => () => focusChange.current?.([]), [focusChange])
  const revealIn = useLibraryReveals(item, isMulti ? [] : librarySources)
  const { ref: scrollRef, moreBelow } = useScrollAffordance()
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    // The observer first answers after the paint, and the editor mounts anew on each track: the
    // header drew its words for a frame before dropping them.
    const { paddingLeft, paddingRight } = getComputedStyle(el)
    const width =
      el.clientWidth -
      (Number.parseFloat(paddingLeft) || 0) -
      (Number.parseFloat(paddingRight) || 0)
    if (el.clientWidth > 0) setNarrow(width < NARROW_EDITOR_PX)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) =>
      setNarrow(entry.contentRect.width < NARROW_EDITOR_PX),
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [scrollRef])
  const { t: tr, i18n } = useTranslation()
  // A refined search is persisted on the track, so flipping away and back re-seeds
  // the box (and its cached results) instead of reverting to the filename guess.
  // Memoized so the browser's probe closures don't churn identity on unrelated renders.
  const matchCleanup = useMemo(
    () => ({ titleFormat, ignoreWords: searchIgnoreWords }),
    [titleFormat, searchIgnoreWords],
  )
  const browser = useDiscogsBrowser(
    item,
    tr,
    (query) => onChange({ query, queryTyped: true }),
    searchProviders,
    discogsMaxResults,
    matchCleanup,
    searchByAlbumFirst,
    discogsFormats,
    !resultsFolded,
  )
  const { release } = browser
  // The fold and unfold buttons each unmount their own column, and the focus they held would
  // fall to the body: it goes to the button that undoes the press, where the other column puts it.
  const foldButtonRef = useRef<HTMLButtonElement>(null)
  const unfoldButtonRef = useRef<HTMLButtonElement>(null)
  const foldPressed = useRef(false)
  const foldFromButton = (folded: boolean): void => {
    foldPressed.current = true
    onFoldResults(folded)
  }
  useEffect(() => {
    if (!foldPressed.current) return
    foldPressed.current = false
    ;(resultsFolded ? unfoldButtonRef : foldButtonRef).current?.focus()
  }, [resultsFolded])
  // Section fold state lives in a module-level store (not per-track useState), so folding
  // a section away persists as the user browses the crate instead of resetting on every
  // track switch — and the gated analyses below stay quiet until the section is reopened.
  const { open: sectionOpen, setOpen: setSectionOpen } = useEditorSections()
  // The one section blown up to the whole window (Settings-independent, module
  // store): its element renders into a portal overlay instead of the column,
  // and Esc restores it. Surviving the per-track remount is deliberate — a
  // maximized Trim plus arrow-key track switching is a full-screen review
  // flow over the whole track list. A dialog opened over it (palette, settings) owns
  // Escape, and the overlay sits under the z-50 modals so that dialog is the one on top.
  const { maximized, setMaximized } = useMaximizedSection()
  const maximizeMotion = useMaximizeMotion(maximized)
  // The place belongs to what the editor shows: one track, or the selection as a set.
  const placeId = isMulti
    ? (selectedTracks ?? [])
        .map((t) => t.id)
        .sort()
        .join('\n')
    : item.id
  const placedFor = useRef<string | null>(null)
  const showsCues = !!rekordboxCue && !isMulti
  useLayoutEffect(() => {
    const el = scrollRef.current
    // A run again on the same place (StrictMode, a section maximized) must not undo the glide.
    if (!el || placedFor.current === placeId) return
    placedFor.current = placeId
    // The same track remounted, a step the editor took itself (save a cue, then the next
    // track), a step pressed from a section that holds the focus (the cue editor) and a
    // maximized section reviewed track after track all keep the DJ's place.
    const stay =
      editorPlace.trackId === placeId ||
      editorPlace.steppedInPlace ||
      (focusHeld() && showsCues) ||
      maximized !== null
    // No cue editor will mount to take the held focus, so the hold ends here.
    if (!showsCues) releaseHeldFocus()
    editorPlace.steppedInPlace = false
    editorPlace.trackId = placeId
    if (stay) {
      el.scrollTop = editorPlace.scrollTop
      return
    }
    const from = editorPlace.scrollTop
    // Set here, not left to the scroll event: going to a top it is already at fires none.
    editorPlace.scrollTop = 0
    // A key gets the new track's top on the next frame; only the pointer sees the glide.
    if (from === 0 || prefersReducedMotion() || lastInputWasKeyboard()) {
      el.scrollTop = 0
      return
    }
    // From where the last track was left up to the top: the glide says the track changed.
    el.scrollTop = from
    el.scrollTo({ top: 0, behavior: 'smooth' })
  }, [scrollRef, placeId, maximized, showsCues])
  const stepTrackInPlace = useMemo(
    () =>
      onStepTrack &&
      ((): void => {
        editorPlace.steppedInPlace = true
        onStepTrack()
      }),
    [onStepTrack],
  )
  useEffect(() => {
    if (maximized === null) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing) return
      if (document.querySelector(OTHER_DIALOG)) return
      // The app's own listener runs first and closes the dialog, and React renders that before
      // this one runs, so the dialog is no longer in the page; the key still came from inside it.
      if (e.target instanceof Element && e.target.closest(OTHER_DIALOG)) return
      setMaximized(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [maximized, setMaximized])
  // A section only one track can show unmounts with focus inside it when the selection widens,
  // and the browser drops focus to the page. The headers around the focused section are kept
  // while focus sits there, so it can land on the nearest one that survives.
  const focusedSection = useRef<{ el: Element; around: string[] } | null>(null)
  useEffect(() => {
    const onFocusIn = (e: FocusEvent): void => {
      const el = e.target
      if (!(el instanceof Element)) return
      const headers = [
        ...document.querySelectorAll<HTMLElement>(
          '[data-shortcut-scope="editor"] [data-section-header]',
        ),
      ]
      const at = headers.findLastIndex((h) => sectionOf(h)?.contains(el))
      const ids = (list: HTMLElement[]): string[] => list.map((h) => h.dataset.sectionHeader ?? '')
      focusedSection.current =
        at < 0
          ? null
          : { el, around: [...ids(headers.slice(at + 1)), ...ids(headers.slice(0, at).reverse())] }
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])
  useLayoutEffect(() => {
    const held = focusedSection.current
    if (!isMulti || !held || held.el.isConnected) return
    focusedSection.current = null
    for (const id of held.around) {
      const header = document.querySelector<HTMLElement>(`[data-section-header="${id}"]`)
      if (header) return header.focus()
    }
  }, [isMulti])
  // Without the maximized section the column is shorter and the browser moves its scroll, so the
  // place is taken as the section leaves, before the scroll event tells the new one, and given
  // back as it lands. A section the track cannot show draws no overlay: the column is the DJ's
  // again and what they scroll there is the place, so the one kept is dropped. No list of
  // dependencies, since the overlay goes with neither of the two changing.
  const leftPlace = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (maximized !== null || maximizeMotion.leaving !== null) {
      const drawn = maximizeMotion.overlayRef.current !== null
      leftPlace.current = drawn ? (leftPlace.current ?? editorPlace.scrollTop) : null
      return
    }
    const el = scrollRef.current
    if (!el || leftPlace.current === null) return
    const place = leftPlace.current
    leftPlace.current = null
    el.scrollTop = place
    const landed = el.scrollTop
    // The cue header fills its controls in a second pass: until the next frame the column may be
    // too short for the place, and the browser would scroll by what the strip grows.
    el.style.overflowAnchor = 'none'
    requestAnimationFrame(() => {
      if (el.scrollTop === landed) el.scrollTop = place
      el.style.overflowAnchor = ''
    })
  })
  // The overlay is a modal dialog: opening it takes the focus inside (the section moved out of
  // the column, so its focused control is gone), and closing it hands the focus back to the
  // maximize button once the section has landed back in the column, after any exit motion.
  const maximizedReturn = useRef<EditorSection | null>(null)
  useEffect(() => {
    if (maximized !== null) {
      maximizedReturn.current = maximized
      const overlay = maximizeMotion.overlayRef.current
      if (overlay && !overlay.contains(document.activeElement)) {
        document.querySelector<HTMLElement>(MAXIMIZED_ENTRY)?.focus()
      }
      return
    }
    const back = maximizedReturn.current
    if (back === null || maximizeMotion.leaving !== null) return
    maximizedReturn.current = null
    const left = document.activeElement
    if (left && left !== document.body && left.isConnected) return
    const button = document.querySelector<HTMLElement>(`[data-maximize-for="${back}"]`)
    if (button) returnFocusToStrip(button)
    // The section may be gone with its button (Cues on a track that lost its rekordbox cues):
    // the header in view then takes the focus. One out of sight would take the next Space too,
    // and fold a section the DJ cannot see.
    else headerInView()?.focus({ preventScroll: true })
  }, [maximized, maximizeMotion.leaving, maximizeMotion.overlayRef])
  // The column goes inert only while the overlay is really drawn: a maximized section the
  // current track cannot show (Cues on a track with no rekordbox cues) draws none, and an
  // inert column with nothing over it would leave the editor dead. Closing lifts it in the
  // same render, so the focus handed back above lands on a live column.
  const [overlayUp, setOverlayUp] = useState(false)
  useLayoutEffect(() => {
    const up = maximized !== null && maximizeMotion.overlayRef.current !== null
    setOverlayUp(up)
    setMaximizedDrawn(up)
  })
  useLayoutEffect(() => maximizedEditorGone, [])
  const [topBar, setTopBar] = useState<HTMLDivElement | null>(null)
  // The toasts stand at the foot of the maximized section while it is up, and nothing else
  // tells them when it comes, gives way to another section, starts to go or leaves with the
  // editor itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the overlay coming up, changing section or starting to leave is the event itself.
  useEffect(() => {
    window.dispatchEvent(new Event(LIFT_MOVED))
    return () => {
      window.dispatchEvent(new Event(LIFT_MOVED))
    }
  }, [overlayUp, maximized])
  const formOpen = sectionOpen.form
  const [lendOpening] = useState(() => ++lendOpenings)
  const formBodyId = useId()
  const propertiesOpen = sectionOpen.properties
  const spectrumOpen = sectionOpen.quality
  const outputOpen = sectionOpen.output
  const trimOpen = sectionOpen.trim
  const declickOpen = sectionOpen.declick
  const normalizeOpen = sectionOpen.normalize
  // The chosen export format, seeded from the Settings default. The format menu
  // only updates this; conversion waits for a deliberate click on the main button.
  // The Editor remounts per track (key={track.id}), so each track starts from its own
  // earlier pick, or from the default, rather than inheriting the last track's pick. 'source' is resolved
  // against this track right away — everything downstream (onProcess, in-place
  // checks) works with a real OutputFormat, never the setting itself.
  const spectrumInHand = useCachedSpectrum(item.inputPath)
  const codec = spectrumInHand?.codec
  const [format, setFormat] = useState(
    () =>
      rememberedPick?.format ??
      resolveJobFormat(
        outputFormat,
        item.inputPath,
        'aiff',
        keepMp3Sources,
        isLibraryTrack(item),
        false,
        codec,
      ),
  )
  // The menu's raw pick, offered unresolved only in multi-select: 'source' means
  // nothing against the anchor track alone, so it must reach processAll as the
  // setting it is and get resolved per track there (useTrackProcessing.processOne).
  // Single-select never offers 'source' in the menu, so this always mirrors `format`
  // there — it exists purely to carry the multi-select pick past the anchor-only
  // `format` above.
  const [formatPick, setFormatPick] = useState<FormatSetting>(isMulti ? outputFormat : format)
  // The selection can widen from one track to several (shift-click extends past the
  // same anchor) without the editor remounting — key={item.id} only changes when the
  // anchor itself does. Without this, formatPick would keep the single-track seed
  // (already resolved against the anchor) instead of the raw setting multi-select
  // needs to offer 'source' and carry it unresolved to processAll.
  // Whether the batch format was picked by hand or is only the Settings default: the run
  // treats them differently (kept MP3s, tracks from an Apple Music playlist), so the footer
  // has to know which one it is showing.
  const [batchFormatPicked, setBatchFormatPicked] = useState(false)
  const wasMulti = useRef(isMulti)
  // Whether `format` is a hand pick rather than the Settings seed, so narrowing back to
  // one track reports what the button says: a null there converted in the Settings
  // format under a button still reading the picked one.
  const formatByHand = useRef(rememberedPick?.format !== undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts only to the single/multi transition — format/outputFormat/onFormatChange are read at that moment, not tracked continuously.
  useEffect(() => {
    if (wasMulti.current === isMulti) return
    wasMulti.current = isMulti
    setFormatPick(isMulti ? outputFormat : format)
    setBatchFormatPicked(false)
    onFormatChange?.(!isMulti && formatByHand.current ? format : null)
  }, [isMulti])
  // Main's answer on whether a library uses the file can land after the editor opened. A
  // library track defaults to its own format, so the seed follows the answer unless the DJ
  // already picked a format by hand. So does the analysis telling an ALAC m4a, which the keep
  // setting does not hold, from an AAC one.
  const libraryTrack = isLibraryTrack(item)
  const seededFrom = useRef({ libraryTrack, codec })
  // The chosen destination, same per-track contract as the format: seeded from this
  // track's earlier pick or the Settings booleans, updated only by the split-button menu,
  // never written back to Settings.
  // A remembered destination the menu no longer offers (Apple Music off macOS) is
  // dropped, or the track would still go where the user can't see or pick it any more.
  const rememberedDestination =
    rememberedPick?.destination !== undefined &&
    (rememberedPick.destination !== 'appleMusic' || isMacOS()) &&
    offersDestination(rememberedPick.destination, isLibraryRow(item))
      ? rememberedPick.destination
      : undefined
  // A library track starts from a copy next to the original, never from the Settings
  // destination: Settings say where loose files go, and Convert there retired the AIFF a
  // library used (23/12).
  const seedDestination = (libraryRow: boolean, flac: boolean): Destination =>
    libraryRow
      ? 'beside'
      : toDestination(addToAppleMusic && isMacOS(), flac, overwriteOriginal, convertBesideOriginal)
  const [destination, setDestination] = useState(
    () => rememberedDestination ?? seedDestination(isLibraryRow(item), format === 'flac'),
  )
  // Whether the destination was picked by hand. A batch only carries a hand pick: without one
  // a loose track goes where Settings say, which is not always where the open track does, and
  // a selection of library tracks is copied next to the originals (see runDestination).
  const [destinationPicked, setDestinationPicked] = useState(rememberedDestination !== undefined)
  // Waits for the track to be alone again: an answer landing while several are selected would
  // otherwise be taken as seen and never seed. The destination follows the format it was
  // seeded for (Apple Music takes no FLAC) unless the DJ picked one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts only to the answers changing — the Settings values are read at that moment.
  useEffect(() => {
    if (isMulti) return
    if (seededFrom.current.libraryTrack === libraryTrack && seededFrom.current.codec === codec)
      return
    const libraryChanged = seededFrom.current.libraryTrack !== libraryTrack
    seededFrom.current = { libraryTrack, codec }
    let seeded = format
    // A format picked by hand stays. When the button it sits on changed, the destination still
    // follows that button's own default unless the pick is one the button offers.
    if (formatByHand.current) {
      if (!libraryChanged) return
    } else {
      seeded = resolveJobFormat(
        outputFormat,
        item.inputPath,
        'aiff',
        keepMp3Sources,
        libraryTrack,
        false,
        codec,
      )
      setFormat(seeded)
      setFormatPick(seeded)
    }
    const libraryRow = isLibraryRow(item)
    if (destinationPicked && offersDestination(destination, libraryRow)) return
    const seededDestination = seedDestination(libraryRow, seeded === 'flac')
    setDestination(seededDestination)
    setDestinationPicked(false)
    onDestinationChange?.(seededDestination)
  }, [libraryTrack, codec, isMulti])
  // Changing the Default format (or the destination) in Settings while this same
  // track's editor is still open must reach it — otherwise `format` stays whatever
  // the track mounted with, and it's not just a stale label: it's what the convert
  // button actually sends, so a FLAC-seeded editor would keep rewriting a .flac
  // source in place instead of producing the format just chosen in Settings. The
  // user accepted the trade-off: any one-shot pick made in this track's own
  // split-button menu is lost the moment a Settings save reseeds it. Compared
  // against the raw Settings values (not the resolved `picked`/`format` state),
  // since those are this effect's own output and would always look "changed".
  const lastSettings = useRef({
    outputFormat,
    addToAppleMusic,
    overwriteOriginal,
    convertBesideOriginal,
    keepMp3Sources,
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts only to the Settings values changing — item/isMulti/format are read at that moment, not tracked continuously.
  useEffect(() => {
    const prev = lastSettings.current
    const formatSettingChanged =
      outputFormat !== prev.outputFormat || keepMp3Sources !== prev.keepMp3Sources
    const destinationSettingsChanged =
      addToAppleMusic !== prev.addToAppleMusic ||
      overwriteOriginal !== prev.overwriteOriginal ||
      convertBesideOriginal !== prev.convertBesideOriginal
    if (!formatSettingChanged && !destinationSettingsChanged) return
    lastSettings.current = {
      outputFormat,
      addToAppleMusic,
      overwriteOriginal,
      convertBesideOriginal,
      keepMp3Sources,
    }
    const seededFormat = formatSettingChanged
      ? resolveJobFormat(
          outputFormat,
          item.inputPath,
          'aiff',
          keepMp3Sources,
          isLibraryTrack(item),
          false,
          codec,
        )
      : format
    if (formatSettingChanged) {
      formatByHand.current = false
      setFormat(seededFormat)
      setFormatPick(isMulti ? outputFormat : seededFormat)
      setBatchFormatPicked(false)
      onFormatChange?.(null)
    }
    const seededDestination = seedDestination(isLibraryRow(item), seededFormat === 'flac')
    setDestination(seededDestination)
    setDestinationPicked(false)
    onDestinationChange?.(seededDestination)
  }, [outputFormat, addToAppleMusic, overwriteOriginal, convertBesideOriginal, keepMp3Sources])
  // The facets the picked destination means, replacing the raw Settings reads below
  // so the in-place warnings, the button label and the membership badge all describe
  // the conversion the button will actually run. A library track's picks stand for no facets:
  // its Replace reads Settings as main does, and where a copy goes is plannedWrite's to say
  // from the destination itself, so the badge and Music reads stay those of Settings.
  const settingsPicked = fromDestination(
    toDestination(
      addToAppleMusic && isMacOS(),
      format === 'flac',
      overwriteOriginal,
      convertBesideOriginal,
    ),
  )
  const picked =
    !isMulti && isLibraryRow(item) ? settingsPicked : (looseFacets(destination) ?? settingsPicked)
  // Overwrite is offered as a one-shot pick too: retagging one file in place shouldn't
  // need a Settings change, and the convert confirmations still ask before rewriting.
  const destinationChoices = DESTINATIONS.filter((d) => d !== 'appleMusic' || isMacOS())
  // Which library the membership badge reads — Engine DJ's whenever it's on, else the
  // conversion destination's. Null (folder/beside/overwrite without Engine, or Apple
  // Music off macOS) hides the badge entirely.
  const librarySource = librarySourceOf(
    { ...picked, addToEngineDj, outputFormat: format },
    isMacOS(),
  )
  // Per-track normalization, seeded from the track's own setting and falling back to
  // the Settings default for a track never touched. Editing it both updates the control
  // and reports the override up so convert uses it.
  const [normalizeCfg, setNormalizeCfg] = useState(item.normalize ?? normalize)
  // Per-track click repair, same contract as normalizeCfg.
  const [declickCfg, setDeclickCfg] = useState(item.declick ?? declick)
  // Report the seeded picks up once on mount: App mirrors them in refs for the
  // keyboard convert shortcuts, and since this editor remounts per track, the mount
  // report IS the per-track reseed (the format as null: nothing picked by hand yet) — one mechanism (the editor reporting) keeps the
  // mirror right by construction, with no selection-watching reset in App.
  // biome-ignore lint/correctness/useExhaustiveDependencies: deliberately mount-only — the change handlers report every later pick.
  useEffect(() => {
    onFormatChange?.(rememberedPick?.format ?? null)
    if (rememberedDestination !== undefined) onDestinationChange?.(destination, true)
    else onDestinationChange?.(destination)
    onNormalizeChange?.(normalizeCfg)
    onDeclickChange?.(declickCfg)
  }, [])
  // A reopened session restores each track's dials with its metadata read, and the row is
  // editable while that read runs: an editor opened on it first seeded from Settings and
  // kept that, showing a target the conversion (which reads the track) would not use. The
  // dials the track brings later are adopted and reported like a pick of the user's own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the track's own dial is the trigger; the report handlers are stable.
  useEffect(() => {
    if (!item.normalize) return
    setNormalizeCfg(item.normalize)
    onNormalizeChange?.(item.normalize)
  }, [item.normalize])
  // biome-ignore lint/correctness/useExhaustiveDependencies: same contract as the normalization above.
  useEffect(() => {
    if (!item.declick) return
    setDeclickCfg(item.declick)
    onDeclickChange?.(item.declick)
  }, [item.declick])
  // Natural pixel size of the shown artwork, read on load, so the user can tell
  // whether the Discogs cover is sharp enough or worth replacing. Null until loaded
  // and reset whenever the cover changes.
  const [coverDims, setCoverDims] = useState<{ w: number; h: number } | null>(null)
  // The shown embedded cover is a display thumbnail, so its measured size lies about
  // the art actually in the file — prefer the original dimensions probed at import.
  // Anything the user applied (Discogs URL, picked file) displays at native size, so
  // the measured dimensions are the truth there.
  const effectiveCoverDims =
    item.coverUrl === item.embeddedCover && item.embeddedCoverDims
      ? item.embeddedCoverDims
      : coverDims

  // Tempo detected from the audio, offered as a chip under the bpm field. Detection
  // can octave-fold (70 vs 140), so it stays a suggestion the user clicks to accept,
  // never a silent write. Disabled when the field is hidden and in multi-select,
  // where there is nowhere to suggest it.
  useDiskCacheSeed('bpm', item.inputPath, !isMulti && visibleFields.includes('bpm') && formOpen)
  useDiskCacheSeed('key', item.inputPath, !isMulti && visibleFields.includes('key') && formOpen)
  const { data: detectedBpm } = useBpm(
    item.inputPath,
    !isMulti && visibleFields.includes('bpm') && formOpen,
  )

  // Key detected from the audio, offered like the BPM above. It is the least
  // reliable analysis Surco runs (chroma profiles can pick a relative or
  // neighbouring key), which is exactly why it is a chip and never a write.
  const { data: detectedKey } = useKey(
    item.inputPath,
    !isMulti && visibleFields.includes('key') && formOpen,
  )

  // Which tracklist entry of the open release best matches the file. Shared by the
  // Discogs panel (which highlights it as the suggestion) and the Apple Music lookup
  // below. Fuzzy, so the filename's case and punctuation don't have to match Discogs
  // exactly. Memoized on its inputs so typing in unrelated fields doesn't re-run the
  // fuzzy match over the whole tracklist on every keystroke.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the exact fields matchTargetOf reads, not item's identity — a new item object with the same title/duration/trackNumber/artist must not re-run the whole-tracklist match.
  const match = useMemo(
    () => (release ? bestMatch(release.tracklist, matchTargetOf(item)) : undefined),
    [release, item.meta.title, item.duration, item.meta.trackNumber, item.meta.artist],
  )
  const { matchTier, matchedTrack, suggestedMeta } = suggestionOf({ match, release, item })

  // The tracklist entry the file's tags currently spell out — the row selectTrack applied
  // (or its session-restored equivalent). Derived from the meta rather than stored so it
  // survives remounts and clears the moment the user edits the title away. Deliberately
  // independent of the fuzzy suggestion above: an honest pick can score below the review
  // tier (a vinyl rip whose length misses Discogs' printed duration zeroes that signal),
  // and the user's own click must stay marked regardless.
  const appliedTrack = useMemo(
    () =>
      item.meta.title
        ? release?.tracklist.find(
            (t) =>
              titleWithMix(t) === item.meta.title &&
              splitPosition(t.position).track === item.meta.trackNumber,
          )
        : undefined,
    [release, item.meta.title, item.meta.trackNumber],
  )

  const libraryHidden = editorSections.some((s) => s.id === 'library' && s.hidden === true)
  const libraryShown = filesOpen && !isMulti && !libraryHidden
  // Whether the destination library already owns this track, and whether an older copy of it
  // is still sitting there. The Discogs-proven verdict is pinned onto the track inside, so
  // the list and its filter agree with this badge.
  const {
    inLibrary,
    staleMusicCopy,
    replaceTarget,
    replaceTargetPending,
    libraryCopyPath,
    libraryCopyPending,
    libraryCopyUnknown,
    tiedCopies,
  } = useLibraryVerdict({
    item,
    libraryIndex,
    librarySource,
    suggestedMeta,
    onChange,
    describesCopy: libraryShown,
  })
  // The format of the library copy the section shows (the one a replacement would supersede
  // when there is one), so the user can tell whether the file in hand is worth swapping in.
  const replacedCopyQuery = useTrackProperties(libraryCopyPath, libraryShown && !!libraryCopyPath)
  const replacedCopyProps = replacedCopyQuery.data
  const replacedCopyFormat = replacedCopyProps
    ? libraryCopyFormat(replacedCopyProps, libraryCopyPath, tr, i18n.language)
    : ''
  const replacedCopySpectrum = useCachedSpectrum(libraryCopyPath)
  // The measured comparison of the two copies, 'a' this file and 'b' the library's. Until
  // every fact is in, the format-and-cutoff check below still answers; a copy that could not
  // be measured gives no verdict and leaves that check as the only answer. A pair that could
  // not be lined up is not one master, so compareCopies skips the level criteria and the
  // format and spectrum still decide.
  const { comparedCopyPath, musicHoldsFile } = comparedCopyOf({
    libraryCopyPath,
    inputPath: item.inputPath,
    isMulti,
  })
  const [musicCopyReach] = useCopyReach(
    comparedCopyPath ? [{ path: comparedCopyPath, properties: replacedCopyQuery }] : [],
  )
  const hereMeasured = withDuration(
    useCopyFacts(item.inputPath, !!comparedCopyPath, 'high'),
    useCopyDuration(item.inputPath, !!comparedCopyPath),
  )
  const libraryMeasured = withDuration(
    useCopyFacts(comparedCopyPath, !!comparedCopyPath),
    useCopyDuration(comparedCopyPath, !!comparedCopyPath),
  )
  const copyPair = usePairFacts(item.inputPath, comparedCopyPath, !!comparedCopyPath)
  const spansWanted =
    !!hereMeasured &&
    !!libraryMeasured &&
    wantsAudibleSpans(hereMeasured, libraryMeasured, copyPair)
  const [hereFacts, libraryFacts] = withAudible(
    hereMeasured,
    libraryMeasured,
    useGatedWave(item.inputPath, spansWanted),
    useGatedWave(comparedCopyPath, spansWanted),
    spansWanted,
  )
  const [copyOpenFor, setCopyOpenFor] = useState('')
  const { musicCopyUnreached, copyVerdict, copyMeasuring, copyOpen, libraryCopyBetter } =
    copyComparisonOf({
      musicCopyReach,
      hereFacts,
      libraryFacts,
      copyPair,
      comparedCopyPath,
      copyOpenFor,
      inputPath: item.inputPath,
      libraryCopyPath,
      spectrumInHand,
      replacedCopySpectrum,
    })
  const {
    copies: programCopies,
    pending: programCollectionsPending,
    libraries: programLibraries,
  } = useProgramCopies({
    inputPath: item.inputPath,
    meta: item.meta,
    durationSec: item.duration,
    suggestedMeta,
    enabled: libraryShown,
  })
  const comparedProgramCopies = programCopies.filter((copy) => !copy.isThisFile)
  const { data: thisFileProps } = useTrackProperties(
    item.inputPath,
    programCopies.some((copy) => copy.isThisFile),
  )
  const thisFileFormat = thisFileProps
    ? libraryCopyFormat(thisFileProps, item.inputPath, tr, i18n.language)
    : ''
  const programVerdicts = useCopyVerdicts(
    item.inputPath,
    comparedProgramCopies.map((copy) => copy.path),
  )
  // Where each tied Music entry keeps its file, so every one of them is weighed like a copy.
  // Asked again each time the track is shown, as the single copy's location is: Music failing
  // once (-1728, -54) is passing, and a replacement repoints an entry at a new file, so neither
  // answer may stand for the whole session.
  const tiedLocations = useQueries({
    queries: tiedCopies.map(({ persistentId }) => ({
      queryKey: ['apple-music-entry-location', persistentId],
      queryFn: askEntryLocation(persistentId),
      staleTime: 0,
    })),
  })
  const tiedUnknown = useRef<(() => void)[]>([])
  tiedUnknown.current = tiedLocations.flatMap((q) =>
    q.data === null || (q.isError && q.data === undefined) ? [() => void q.refetch()] : [],
  )
  // A closed or busy Music could not say where these live; they are asked again once it may
  // answer.
  useEffect(
    () =>
      onMusicMayBeBack(() => {
        for (const refetch of tiedUnknown.current) refetch()
      }),
    [],
  )
  const tiedPaths = tiedLocations.map(({ data }) =>
    data && pathKey(data) !== pathKey(item.inputPath) ? data : '',
  )
  const tiedVerdicts = useCopyVerdicts(item.inputPath, tiedPaths)
  const copyRows = comparedProgramCopies.map((copy, i) => ({
    program: copy.program,
    path: copy.path,
    verdict: rowVerdict(programVerdicts[i]),
    // A collection may not store the length; the measured one then stands in for it.
    durationSec: copy.durationSec ?? programVerdicts[i]?.copy?.durationSec,
    sameMasterAcrossGap: programVerdicts[i]?.verdict?.sameMasterAcrossGap,
  }))
  // Keyed on each program's copy target after the verdict filter, not on the rows (new on
  // every render, so a new copyPathOf would read the membership again each time) nor on the
  // raw paths: a copy that turns out to be another version must stop being the target.
  const copyTargets = JSON.stringify(
    DJ_PROGRAMS.map((program) => copyPathIn(program, copyRows, item.duration)),
  )
  // A selection has no section rows, so its copies come from the collections by title, artist
  // and length. Only the playlists fields use them, so no collection is read without one.
  // Keyed like copyTargets: the selection is a new array on every progress tick.
  const selectionCopies = JSON.stringify(
    useSelectionCopies(
      selectedTracks ?? [],
      isMulti &&
        filesOpen &&
        !libraryHidden &&
        Object.values(PLAYLIST_FIELDS).some((field) => visibleFields.includes(field)),
    ),
  )
  const itemId = item.id
  const copyPathOf = useMemo(() => {
    if (isMulti) {
      const byProgram: Partial<Record<DjProgram, Record<string, string>>> =
        JSON.parse(selectionCopies)
      return Object.fromEntries(
        DJ_PROGRAMS.map((program) => {
          const copies = byProgram[program]
          return [program, copies ? (track: TrackItem) => copies[track.id] : undefined]
        }),
      ) as Record<DjProgram, ((track: TrackItem) => string | undefined) | undefined>
    }
    const paths: (string | null)[] = JSON.parse(copyTargets)
    return Object.fromEntries(
      DJ_PROGRAMS.map((program, i) => {
        const path = paths[i]
        return [
          program,
          path ? (track: TrackItem) => (track.id === itemId ? path : undefined) : undefined,
        ]
      }),
    ) as Record<DjProgram, ((track: TrackItem) => string | undefined) | undefined>
  }, [isMulti, selectionCopies, copyTargets, itemId])
  const [programOpenFor, setProgramOpenFor] = useState<ReadonlySet<string>>(new Set())
  const toggleOpen = (key: string, open: boolean) =>
    setProgramOpenFor((opened) => {
      const next = new Set(opened)
      if (open) next.delete(key)
      else next.add(key)
      return next
    })
  // What Music holds for this file when it is in the library: grouping and artwork, which
  // a WAV cannot carry. The entry to ask is the track's own copy or the one it matched. A
  // matched entry whose file is another one is the library copy, which the copy fill below
  // asks about by its own path: main answers only the entry whose file is the path asked. So
  // the ask waits for Music to say where that entry's file lives.
  useAppleMusicFill({
    item,
    candidates: item.musicPersistentId
      ? [item.musicPersistentId]
      : !replaceTarget
        ? []
        : isAmbiguousCandidate(replaceTarget)
          ? replaceTarget.ambiguous
          : replaceTargetPending ||
              (replaceTarget.path && pathKey(replaceTarget.path) !== pathKey(item.inputPath))
            ? []
            : [replaceTarget.persistentId],
    onChange,
  })
  // The editor remounts per track and App applies its patch to whichever row is selected,
  // so a full read that returns after the user moved on must apply nothing.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function selectTrack(track: ReleaseTrack, moveFocus = true, byHand = true): Promise<void> {
    if (!release) return
    const current = item.metaPartial ? await readFullTrack(item.id) : item
    if (!current || current.metaPartial || !mounted.current) return
    // The automatic apply was decided before the wait: whoever typed or edited meanwhile keeps it.
    const editing = !!document.activeElement?.getAttribute('data-testid')?.startsWith('field-')
    if (!byHand && (current.handEdited || editing)) return
    const focusTitle = byHand ? moveFocus : !ownsKeystroke(document.activeElement)
    // The cover flag protects only the file's ORIGINAL embedded art. While the shown
    // cover is still that original (coverUrl === embeddedCover), keep it — unless the user
    // opted into replacing low-res art and this original is small, in which case the
    // release's larger image wins. Once a previous release (or the absence of any embedded
    // art) means the shown cover isn't the original, there's nothing of the user's to
    // protect, so a pick always takes the release image.
    const coverIsOriginal = !!current.coverUrl && current.coverUrl === current.embeddedCover
    const shownDims =
      coverIsOriginal && current.embeddedCoverDims ? current.embeddedCoverDims : coverDims
    onRecordUndo?.([current.id], { cover: true })
    const applied = buildReleaseMeta(
      current.meta,
      release,
      track,
      {
        url: current.coverUrl,
        path: current.coverPath,
        keep:
          coverIsOriginal &&
          !(replaceLowResCover && shownDims && isLowResCover(shownDims.w, shownDims.h)),
      },
      importFields,
      genrePresets,
      fullReleaseDate,
      current.appliedRelease,
      ignoredGenres,
    )
    onChange({
      ...applied,
      // A cover that came with a release the DJ clicked is their choice, which a library
      // copy found later must leave alone; an automatic match's may still give way to it.
      ...(byHand && applied.coverUrl !== current.coverUrl ? { coverPicked: true } : {}),
      // Mark the track matched so the sweep leaves this deliberate pick alone, even when
      // the source (Bandcamp) writes no Discogs id to guard it.
      matched: true,
      matchProvider: release.provider,
    })
    window.api.recordStat(matchStatKey(release.provider))
    // Applying a release is the cue to verify the tags, so move focus to the first field:
    // the keyboard flow continues ⌘2 → pick → Enter → edit without a manual ⌘3. The field's
    // input node persists across the re-render (stable key), so focusing it now sticks.
    if (focusTitle) document.querySelector<HTMLElement>('[data-testid="field-title"]')?.focus()
  }

  // A confident match shouldn't cost a click the sweep would have spared: when the editor
  // opens on a 'high' match the sweep never reached (filter-hidden row, auto-match off, no
  // token but a manual search surfaced one), apply it without waiting for the user to click
  // the suggested row. Guarded so it never fights the user — shouldAutoApplyMatch holds off
  // on an already-matched or hand-edited track, mid-edit, or in multi-select, and the ref
  // makes it fire at most once per opened release so the write (which lands as matched: true
  // a tick later) can't loop. selectTrack moves focus to the title to verify, as a manual pick does,
  // unless the user is typing somewhere when the match lands.
  const autoAppliedRelease = useRef<number | undefined>(undefined)
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectTrack is recreated every render; the effect keys on the release/match signals that decide whether to apply, and the ref guards against re-firing.
  useEffect(() => {
    if (autoAppliedRelease.current === release?.id) return
    const editing = !!document.activeElement?.getAttribute('data-testid')?.startsWith('field-')
    if (
      release &&
      matchedTrack &&
      shouldAutoApplyMatch({
        autoMatchOn: autoMatch,
        tier: matchTier,
        hasMatchedTrack: true,
        alreadyMatched: !!item.matched || !!item.handEdited || !!autoMatchDeclined,
        editing,
        multi: isMulti,
      })
    ) {
      autoAppliedRelease.current = release.id
      // Nobody clicked: selectTrack decides the focus once the full read is back.
      void selectTrack(matchedTrack, true, false)
    }
  }, [
    autoMatch,
    release,
    matchedTrack,
    matchTier,
    item.matched,
    item.handEdited,
    autoMatchDeclined,
    isMulti,
  ])

  // Stable identity so the field specs below can memoize: the body still reads the
  // current item.meta on every call (useStableCallback mirrors the latest closure),
  // so a memoized Field keeps one onChange reference across keystrokes in other fields.
  const setField = useStableCallback((key: keyof TrackItem['meta'], value: string): void => {
    // Editing a field no longer cancels "clear all": metaCleared persists until the
    // user explicitly undoes it, so a convert after a partial re-fill still wipes the
    // foreign tags the clear was meant to drop.
    onChange({ meta: { ...item.meta, [key]: key === 'bpm' ? bpmText(value) : value } })
  })
  const setCustom = useStableCallback((key: string, value: string): void => {
    onChange({ meta: { ...item.meta, custom: { ...item.meta.custom, [key]: value } } })
  })

  const onCoverChange = useStableCallback(
    (patch: Partial<TrackItem>, opts?: { group?: string }): void => {
      onRecordUndo?.([item.id], { cover: true, ...opts })
      // Removing rides coverRemoved, which already keeps every fill off the artwork.
      onChange(patch.coverRemoved ? patch : { ...patch, coverPicked: true })
    },
  )

  // The open track's metadata with its custom fields resolved, once, for every reader below.
  const qualityAuto = importFields.includes('quality')
  const resolvedMeta = useMemo(
    () =>
      withQualityTag(
        effectiveMeta(item, customFields),
        { inputPath: item.inputPath, spectrum: spectrumInHand },
        qualityAuto,
      ),
    [item, customFields, spectrumInHand, qualityAuto],
  )

  // What the per-field insert menu can offer: every visible text field of THIS
  // track. Bulk edits hold no single per-field value to insert, and compilation
  // is a '1' flag rather than text, so both stay out. Memoized so an unrelated
  // keystroke (changing item.meta) doesn't rebuild the spec tree below from scratch.
  const insertSources: InsertSource[] = useMemo(
    () =>
      isMulti
        ? []
        : labeledFields(customFields, tr)
            .filter((f) => visibleFields.includes(f.key) && f.key !== 'compilation')
            .map((f) => ({ ...f, value: fieldValue(resolvedMeta, f.key) })),
    [isMulti, visibleFields, resolvedMeta, customFields, tr],
  )

  const albumCleanResult = proposeAlbumClean({ isMulti, meta: item.meta })

  const { titleFormatResult, titleFormatOff } = titleFormatState({
    isMulti,
    titleFormat,
    id: item.id,
    resolvedMeta,
  })
  const titleFormatAction = useMemo(
    () =>
      onApplyTitleFormat && titleFormat.trim() !== ''
        ? {
            onApply: onApplyTitleFormat,
            disabled: titleFormatOff,
            disabledReason: tr('editor.applyTitleFormatUnchanged'),
          }
        : undefined,
    [onApplyTitleFormat, titleFormat, titleFormatOff, tr],
  )

  // Fills tags from each file's own name (auto-detecting the common rip naming): the primary
  // track in single view, every selected track in multi. Merges, so only matched fields change.
  function deriveFromNames(): void {
    if (!onDeriveTags) return
    const targets = isMulti ? (selectedTracks ?? []) : [item]
    const patches = deriveTagPatches(targets)
    if (patches.length) onDeriveTags(patches)
  }

  // Empties every metadata field — the inverse of the fill controls (filename /
  // Discogs) — so a badly-labelled file can be retagged from scratch instead of
  // deleting fifteen values by hand. The blank comes from the metadata SSOT so a
  // newly-added field is cleared too, not silently left behind. "Clear" means the
  // whole tag: the artwork rides coverRemoved and the rating rides metaCleared, so
  // the file keeps none of the fields the app manages (Traktor cues aside).
  function clearAllMeta(): void {
    if (isMulti || onClearAll) {
      onClearAll?.()
      return
    }
    // The artwork is part of what this clears, so the snapshot has to carry it: the
    // patch below drops coverUrl.
    onRecordUndo?.([item.id], { cover: true })
    // Clearing the tags un-matches the track, so the sweep may fill it again. The ⌘K
    // palette's clear runs the same patch. The cover goes off the preview too, not just
    // off the next export: coverRemoved is a promise about the conversion, and leaving
    // the image on screen read as "clear didn't touch the artwork".
    onChange(clearedTrackPatch(item))
  }

  // Dialing a different normalization is an edit like any other: the file on disk
  // no longer matches the editor, so the convert button must return as "Update" —
  // Djotas's flow of re-applying another loudness without faking a tag edit.
  const stale =
    isStale(item) || isNormalizeStale(item, normalizeCfg) || isDeclickStale(item, declickCfg)
  // A stale track is done but edited since, so it shows the convert button again
  // (as "Update") rather than the done/reveal state.
  const done = item.status === 'done' && !stale
  const exportedExt = item.outputPath?.split('.').pop()?.toLowerCase()
  // ALAC's extension is its container (.m4a or .mp4), not its format name, so map it back.
  const exportedFormat =
    exportedExt === 'm4a' || exportedExt === 'mp4'
      ? 'alac'
      : (FORMATS.find((f) => f === exportedExt) ?? null)
  // The post-convert actions (reveal + Apple Music) are reused in multi-select, just fed
  // aggregate values from selectionStatus.
  const multiTracks = (isMulti ? convertTracks : selectedTracks) ?? []
  // Told, not counted: a side's recording picked with its only song comes down to one track.
  const footerStatus = selectionStatus(item, multiTracks, done, isMulti)
  // In multi-select this reads the raw pick (possibly 'source'), never the anchor's
  // resolved format: a mixed batch can't know in advance whether every track lands on
  // a Music-ineligible format. 'source' !== 'flac' lets the gate stay open, and any
  // FLAC tracks the batch actually produces skip the add silently on their own — the
  // same per-track skip shouldAddToAppleMusic already does for a plain FLAC pick.
  const musicExt = isMulti ? formatPick : exportedFormat
  // Required fields are flagged the moment they are empty, not only after a failed
  // convert: with the convert button disabled below, that click can't surface the
  // reason any more, so the field's amber dot and the button's own tooltip — which
  // names exactly what's missing — are what tell the user why. The tooltip reuses the
  // same phrasing the blocked-convert error would have shown.
  const multiGate = useMemo(
    () =>
      isMulti ? convertGate(convertTracks ?? [], requiredFields, customFields, libraryIndex) : null,
    [isMulti, convertTracks, requiredFields, customFields, libraryIndex],
  )
  const leftOut = multiGate ? leftOutNote(multiGate, tr, i18n.language) : null
  const againGate = useMemo(
    () =>
      isMulti
        ? convertGate(convertTracks ?? [], requiredFields, customFields, libraryIndex, true)
        : null,
    [isMulti, convertTracks, requiredFields, customFields, libraryIndex],
  )
  const againLeftOut = againGate ? leftOutNote(againGate, tr, i18n.language) : null
  const { firstMissing, incomplete, incompleteReason, otherSummary } = convertReadiness({
    isMulti,
    resolvedMeta,
    requiredFields,
    multiGate,
    againLeftOut,
    tr,
    language: i18n.language,
  })
  // The user's default genres come first so they're always one click away even when a
  // release isn't matched; the release's own genres/styles follow, deduped case-insensitively
  // so a shared name (the user's "Electronic" vs a provider's "electronic") shows a single
  // pill in the user's casing. A genre the DJ listed as unwanted gets no pill from the release.
  const genreChips = useMemo(
    () => buildGenreChips(genrePresets, release, ignoredGenres),
    [genrePresets, release, ignoredGenres],
  )
  const genreTags = useMemo(() => ({ ...GENRE_TAGS, separator: genreSeparator }), [genreSeparator])
  const groupingTags = useMemo(
    () => ({ ...GROUPING_TAGS, separator: groupingSeparator }),
    [groupingSeparator],
  )
  // Default to the file's own name so converting keeps it; the metadata-derived name is
  // opt-in via the Reset button below — unless auto-apply is on, where
  // it derives live from the pattern (falling back to the file name for sparse metadata).
  const defaultOutputName = patternName(item, resolvedMeta, autoApplyFilename, filenameFormat)
  // Where the export writes, worked out as main plans it (plannedWrite), so the in-place
  // rename warning shows before the click and only when the original is rewritten: a library
  // track always is, and a loose file only by Edit the original or when it already lives in
  // the output folder; elsewhere the folder gets a copy, even in the file's own format.
  // Overwrite never forces ALAC over another format's file (see editsInPlace), and
  // beside-original always writes a fresh "(n)" copy next to the source.
  const { willEditInPlace, inSourceFolder, lossyOverwrite, tagsOnlyExport, batchDestination } =
    exportDestination({
      item,
      isMulti,
      picked,
      format,
      normalizeCfg,
      declickCfg,
      normalize,
      declick,
      destinationPicked,
      destination,
      addToAppleMusic,
      formatPick,
      overwriteOriginal,
      convertBesideOriginal,
      macOS: isMacOS(),
      outputDir,
    })
  // One button for one track or for a whole selection: the library one only when every
  // track is a library one; with any loose track it is the loose one, and the library tracks
  // travel along in their own place and format.
  const looseInSelection = isMulti && holdsLooseTrack(multiTracks)
  const libraryButton = isMulti ? multiTracks.length > 0 && !looseInSelection : isLibraryRow(item)
  const noMusicOffer = neverToMusic(isMulti ? multiTracks : [item])
  // Where a selection's run goes, the one the menu marks (see runDestination).
  const selectionRun = isMulti
    ? runDestination(looseInSelection, destinationPicked ? destination : undefined)
    : undefined
  // The selection's m4a analyses, watched so the batch is read again as each one lands: an
  // m4a's codec decides whether the keep setting holds it, and no other file's does.
  const selectionCodecs = joinedCodecs(
    useQueries({
      queries: [
        ...new Set(
          (isMulti ? multiTracks : [])
            .map((t) => t.inputPath)
            .filter((path) => formatMatchesInput('alac', path)),
        ),
      ].map((path) => ({ queryKey: spectrumVerdictKey(path), queryFn: skipToken })),
    }),
  )
  // What a batch over the selection will really do, resolved per track the way the run
  // resolves it, so the destination shown, the count and the verb all describe the run.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectionCodecs is what codecOf reads, as it lands.
  const batchPick = useMemo<BatchPick>(
    () => ({
      format: formatPick,
      formatByHand: batchFormatPicked,
      ...(selectionRun && { destination: selectionRun }),
      looseInSelection,
      settings: {
        outputFormat,
        keepMp3Sources,
        overwriteOriginal,
        convertBesideOriginal,
        addToAppleMusic,
        outputDir,
      },
      macOS: isMacOS(),
      codecOf: (path: string) => cachedSpectrumOf(queryClient, path)?.codec,
    }),
    [
      formatPick,
      batchFormatPicked,
      selectionRun,
      looseInSelection,
      outputFormat,
      keepMp3Sources,
      overwriteOriginal,
      convertBesideOriginal,
      addToAppleMusic,
      outputDir,
      queryClient,
      selectionCodecs,
    ],
  )
  const batchReady = useMemo(
    () =>
      (multiGate?.ready ?? []).filter(
        (t) =>
          !batchSkips(t, batchPick, jobAudio(t, normalizeCfg, declickCfg, { normalize, declick })),
      ),
    [multiGate, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  const batchTagsOnly = useMemo(
    () =>
      batchWritesTagsOnly(batchReady, batchPick, (t) =>
        jobAudio(t, normalizeCfg, declickCfg, { normalize, declick }),
      ),
    [batchReady, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  const batchUpdates = useMemo(
    () =>
      batchUpdatesInPlace(batchReady, batchPick, (t) =>
        jobAudio(t, normalizeCfg, declickCfg, { normalize, declick }),
      ),
    [batchReady, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  useEffect(() => {
    onBatchUpdatesChange?.(isMulti && batchUpdates)
  }, [onBatchUpdatesChange, isMulti, batchUpdates])
  const batchWrites = useMemo(
    () =>
      batchFormats(batchReady, batchPick, (t) =>
        jobAudio(t, normalizeCfg, declickCfg, { normalize, declick }),
      ),
    [batchReady, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  const batchKeeps = useMemo(
    () =>
      batchKeepsFormats(batchReady, batchPick, (t) =>
        jobAudio(t, normalizeCfg, declickCfg, { normalize, declick }),
      ),
    [batchReady, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  // The files Replace in library would remove: each library track the run converts to another
  // format. A selection with none has nothing to copy out, so it offers no destination.
  const replacedSources = useMemo(
    () =>
      batchReady.flatMap((t) => {
        const [trackFormat] = batchFormats([t], batchPick, (track) =>
          jobAudio(track, normalizeCfg, declickCfg, { normalize, declick }),
        )
        return trackFormat && copyOutOfLibrary(t, trackFormat, 'beside') ? [t.inputPath] : []
      }),
    [batchReady, batchPick, normalizeCfg, declickCfg, normalize, declick],
  )
  // The library button has no destination in the track's own format, which updates it where it
  // is. Converted, one track or a selection of them offers the copy's places and Replace in
  // library.
  const offeredDestinations = !libraryButton
    ? destinationChoices
    : (isMulti ? replacedSources.length > 0 : !formatMatchesInput(format, item.inputPath))
      ? LIBRARY_DESTINATIONS
      : []
  const offerSource = useMemo(
    () => offersSourceFormat(multiTracks, formatPick),
    [multiTracks, formatPick],
  )
  // A selection adds to Music whenever the batch lands there and any of its tracks is
  // missing from the library. It reads each track as the open track's badge does except for
  // the Discogs-proven step, which needs that track's open release; a track only Discogs
  // would prove owned reads as an add, so the normal button stays rather than claiming
  // there is nothing to write.
  const batchAddsToMusic = useMemo(
    () =>
      isMulti &&
      (looseFacets(batchDestination)?.addToAppleMusic ?? (addToAppleMusic && isMacOS())) &&
      multiTracks.some(
        (t) => !t.fromAppleMusic && libraryMembership(t, 'appleMusic', libraryIndex) === 'no',
      ),
    [isMulti, batchDestination, multiTracks, libraryIndex, addToAppleMusic],
  )
  // A selection goes quiet on the rule one track does, asked of every track it holds: an
  // edit, a fill or a rename on any one of them is something the batch would write. Each
  // track's quality comes from the spectrum cache, where the open track and the run read
  // it. The cache does not rerender this memo, so a quality still unknown under a
  // {quality} pattern counts as a rename: once it lands the run may name the file anew.
  // A track the pattern does not name keeps its own file name, so the cache and the meta
  // are only read for one it does. This memo reruns on every track change, and a selection
  // of thousands during a background analysis paid for both on each one.
  const selectionHeld = useMemo(
    () =>
      isMulti &&
      multiTracks.every((t) => {
        if (!autoApplyFilename) return fileHoldsTrack(t, t.fileName, asciiFileNames)
        const spectrum = cachedSpectrumOf(queryClient, t.inputPath)
        if (qualityAuto && needsAnalysis({ spectrum }) && filenameFormat.includes('{quality}'))
          return false
        const meta = withQualityTag(
          effectiveMeta(t, customFields),
          { inputPath: t.inputPath, spectrum },
          qualityAuto,
        )
        return fileHoldsTrack(
          t,
          patternName(t, meta, autoApplyFilename, filenameFormat),
          asciiFileNames,
        )
      }),
    [
      isMulti,
      multiTracks,
      queryClient,
      customFields,
      qualityAuto,
      autoApplyFilename,
      filenameFormat,
      asciiFileNames,
    ],
  )
  const { addsToMusic, upToDate } = exportReadiness({
    item,
    isMulti,
    picked,
    format,
    inLibrary,
    willEditInPlace,
    tagsOnlyExport,
    defaultOutputName,
    incomplete,
    batchAddsToMusic,
    batchTagsOnly,
    selectionHeld,
    library: libraryButton,
    asciiFileNames,
  })

  // Everything typed into one field while it holds the focus is one ⌘Z step, the same step
  // whether the field writes one track or the whole selection: the Field commits on every
  // pause, and those commits join the step its focus opened.
  const fieldFocus = useRef(0)
  const typeField = useStableCallback((key: string, write: () => void): void => {
    onRecordUndo?.([item.id], fieldEdit(fieldFocus.current, key))
    write()
  })
  // One onChange per possible key, built once (setField/onChangeAllMeta never
  // change identity) and reused by every fieldSpecs rebuild below. Field.tsx is
  // memoized on this exact prop — closing over `key` inline inside
  // buildFieldSpecs would hand every field a fresh onChange on every keystroke
  // (fieldSpecs itself rebuilds every keystroke, since item.meta changed) and
  // defeat that memo, re-rendering every visible field instead of just the one
  // whose value moved.
  const singleOnChange = useMemo(
    () =>
      new Map(
        FIELD_DEFS.map((def) => [
          def.key,
          (v: string) => typeField(def.key, () => setField(def.key, v)),
        ]),
      ),
    [setField, typeField],
  )
  const customOnChange = useMemo(
    () =>
      new Map(
        customFields.map((f) => [
          f.key,
          (v: string) => typeField(`custom.${f.key}`, () => setCustom(f.key, v)),
        ]),
      ),
    [customFields, setCustom, typeField],
  )
  // Across a selection each track keeps its other custom values: the edit is merged into
  // that track's own set, not stamped as one shared set over all of them.
  const customBulkOnChange = useMemo(
    () =>
      new Map(
        customFields.map((f) => [
          f.key,
          (v: string) =>
            onChangeTracksMeta?.(
              (selectedTracks ?? []).map((t) => ({
                id: t.id,
                meta: { custom: { ...effectiveMeta(t, customFields).custom, [f.key]: v } },
              })),
              fieldEdit(fieldFocus.current, `custom.${f.key}`),
            ),
        ]),
      ),
    [customFields, selectedTracks, onChangeTracksMeta],
  )
  const customValueMap = useMemo(() => resolvedMeta.custom ?? {}, [resolvedMeta])
  const bulkOnChange = useMemo(
    () =>
      new Map(
        BULK_FIELDS.map((key) => [
          key,
          (v: string) => onChangeAllMeta?.({ [key]: v }, fieldEdit(fieldFocus.current, key)),
        ]),
      ),
    [onChangeAllMeta],
  )
  const bulkOnRevert = useMemo(
    () =>
      new Map(
        [...BULK_FIELDS, ...customFields.map((f) => `custom.${f.key}`)].map((key) => [
          key,
          () => onRevertMetaStep?.(fieldEdit(fieldFocus.current, key).group) ?? false,
        ]),
      ),
    [customFields, onRevertMetaStep],
  )

  // What the last applied release replaced and nobody has touched since: the fields that
  // still hold what it wrote and had another value before, empty included, so a field the
  // release filled goes back to empty. Offered as one action in More rather than as a line
  // under every field.
  // The release id and address it stamped go back with the tags, but alone they do not keep
  // the action offered: they stay once the DJ has put every tag back by hand.
  const restorableRelease = useMemo(() => {
    if (isMulti || !item.appliedRelease) return {}
    const { before, wrote } = item.appliedRelease
    const restorable = Object.fromEntries(
      (Object.entries(wrote) as [MetaTextKey, string][]).flatMap(([key, value]) => {
        const old = before[key] ?? ''
        return old !== value && (item.meta[key] ?? '') === value ? [[key, old]] : []
      }),
    ) as Partial<Record<MetaTextKey, string>>
    return Object.keys(restorable).some((key) => !RELEASE_STAMPS.has(key)) ? restorable : {}
  }, [isMulti, item.appliedRelease, item.meta])
  const restoreRelease = useStableCallback((): void => {
    onRecordUndo?.([item.id])
    onChange({ meta: { ...item.meta, ...restorableRelease } })
  })

  const restoreField = useStableCallback((key: MetaTextKey, old: string) => {
    onRecordUndo?.([item.id])
    setField(key, old)
  })
  const restoreCleanup = useStableCallback((field: MusicReviewField): void => {
    const patch = undoCleanup({ meta: item.meta, cleaned: item.cleaned }, field)
    if (!patch) return
    onRecordUndo?.([item.id])
    onChange(patch)
  })
  // Stricter than restorableRelease: a field the release filled from empty gets no arrow, or
  // every field a match filled would carry one. The id and address it stamped never do.
  // A field the release replaced gives back what the DJ had before the match, even over a
  // clean-up: the release already wrote over what the clean-up did.
  // item.meta moves on every keystroke in any field; each field's arrow is kept as long as
  // its value is, so the memoized fields without the keystroke are not repainted.
  const restoresKept = useRef(new Map<string, FieldRestore>())
  const restoreNotes = useMemo(() => {
    if (isMulti) return undefined
    const notes = new Map<string, FieldRestore>()
    const keep = (key: string, value: string, onRestore: () => void, reasons?: string) => {
      const kept = restoresKept.current.get(key)
      notes.set(
        key,
        kept?.value === value && kept.reasons === reasons ? kept : { value, onRestore, reasons },
      )
    }
    if (item.appliedRelease) {
      const { before, wrote } = item.appliedRelease
      for (const [key, value] of Object.entries(wrote) as [MetaTextKey, string][]) {
        const old = before[key] ?? ''
        if (!old || old === value || RELEASE_STAMPS.has(key) || (item.meta[key] ?? '') !== value)
          continue
        keep(key, old, () => restoreField(key, old))
      }
    }
    for (const field of activeCleanups({ meta: item.meta, cleaned: item.cleaned })) {
      const record = item.cleaned?.[field] as FieldCleanup
      if (notes.has(field) || record.before === record.to) continue
      const reasons = cleanReasons(record.raw, record.to)
        .map(({ reason, count }) => tr(`editor.cleaned.${reason}`, { count }))
        .join(', ')
      keep(field, record.before, () => restoreCleanup(field), reasons)
    }
    restoresKept.current = notes
    return Object.fromEntries(notes)
  }, [isMulti, item.appliedRelease, item.meta, item.cleaned, tr, restoreField, restoreCleanup])

  const playlistTracks = useMemo(
    () => (isMulti && selectedTracks ? selectedTracks : [item]),
    [isMulti, selectedTracks, item],
  )
  const playlistsOf = (library: PlaylistLibrary) => ({
    shown: visibleFields.includes(PLAYLIST_FIELDS[library]),
    item,
    tracks: playlistTracks,
    onChange,
    onChangeTracks: onChangeTracksPlaylists,
    copyPathOf: copyPathOf[library],
  })
  const rekordboxPlaylists = usePlaylistsSpec('rekordbox', playlistsOf('rekordbox'))
  const traktorPlaylists = usePlaylistsSpec('traktor', playlistsOf('traktor'))
  const enginePlaylists = usePlaylistsSpec('engine', playlistsOf('engine'))
  const seratoPlaylists = usePlaylistsSpec('serato', playlistsOf('serato'))
  const virtualdjPlaylists = usePlaylistsSpec('virtualdj', playlistsOf('virtualdj'))
  const playlistsSpec = useMemo(
    (): Record<PlaylistLibrary, PlaylistsSpec | undefined> => ({
      rekordbox: rekordboxPlaylists,
      traktor: traktorPlaylists,
      engine: enginePlaylists,
      serato: seratoPlaylists,
      virtualdj: virtualdjPlaylists,
    }),
    [rekordboxPlaylists, traktorPlaylists, enginePlaylists, seratoPlaylists, virtualdjPlaylists],
  )

  // Built once per real input change. setField and tr are identity-stable, so a
  // keystroke only rebuilds the specs because item.meta changed — and the form's
  // memoized fields re-render just for the keys whose value actually moved.
  // biome-ignore lint/correctness/useExhaustiveDependencies: item.meta is the read surface buildFieldSpecs uses, not item's identity; the rest are listed explicitly so an unrelated item field doesn't rebuild the tree.
  const fieldSpecs = useMemo(
    () =>
      buildFieldSpecs({
        isMulti,
        selectedTracks,
        visibleFields,
        requiredFields,
        heldBackFields: multiGate?.missing.fields,
        item,
        genreChips,
        groupingPresets,
        genreTags,
        groupingTags,
        detectedBpm,
        detectedKey,
        keyNotation,
        insertSources,
        albumCleanResult,
        titleFormatResult,
        titleFormatAction,
        tr,
        singleOnChange,
        bulkOnChange,
        bulkOnRevert,
        customFields,
        customValues: customValueMap,
        customOnChange,
        customBulkOnChange,
        fullReleaseDate,
        onChangeTracksMeta,
        numberTracks: onNumberTracks,
        restoreNotes,
        playlists: playlistsSpec,
        analyzedQuality: qualityAuto ? (resolvedMeta.quality ?? '') : undefined,
      }),
    [
      isMulti,
      selectedTracks,
      visibleFields,
      requiredFields,
      multiGate,
      item.meta,
      genreChips,
      groupingPresets,
      genreTags,
      groupingTags,
      detectedBpm,
      detectedKey,
      keyNotation,
      insertSources,
      albumCleanResult,
      titleFormatResult,
      titleFormatAction,
      tr,
      singleOnChange,
      bulkOnChange,
      bulkOnRevert,
      customFields,
      customValueMap,
      customOnChange,
      customBulkOnChange,
      onChangeTracksMeta,
      onNumberTracks,
      fullReleaseDate,
      restoreNotes,
      playlistsSpec,
      qualityAuto,
      resolvedMeta.quality,
    ],
  )

  // One-click "empty every tag", set apart from fill by a divider so a reach for fill
  // never lands on it. Named in the header so the eraser is never taken for a neighbour.
  const clearButton = (
    <button
      type="button"
      data-testid="clear-meta-btn"
      aria-label={tr('editor.clearMeta')}
      onClick={clearAllMeta}
      className={`press group relative flex h-7 items-center gap-1.5 rounded-md ${narrow ? 'px-1' : 'px-2'} text-xs text-fg-dim hover:bg-[var(--color-hover)] hover:text-danger`}
    >
      <Eraser className="h-3 w-3" aria-hidden="true" />
      {!narrow && tr('editor.clearMetaShort')}
      <Tooltip label={tr('editor.clearMetaHint')} align="end" />
    </button>
  )

  // One-click "fill tags from the file name", shown in the form header.
  const deriveButton = onDeriveTags ? (
    <button
      type="button"
      data-testid="derive-btn"
      aria-label={tr('editor.deriveFromName')}
      onClick={deriveFromNames}
      className={`press group relative flex h-7 items-center gap-1.5 rounded-md ${narrow ? 'px-1' : 'px-2'} text-xs text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg`}
    >
      <Tag className="h-3 w-3" aria-hidden="true" />
      {!narrow && tr('editor.deriveFromName')}
      <Tooltip label={tr('editor.deriveFromNameHint')} align="end" />
    </button>
  ) : null

  const moreItemsList = moreItems({
    isMulti,
    tr,
    revealKey: revealCommandKey(),
    icons: {
      Folder,
      Copy,
      Link,
      Globe,
      Search,
      ExternalLink,
      Braces,
      ClipboardCopy,
      ClipboardPaste,
      Undo2,
    },
    onReveal: () => window.api.reveal(item.inputPath),
    onCopyFilename,
    onCopyPath: () => onCopyPath(item),
    searchTargets: webSearchTargets(searchProviders, beatportConnected),
    onSearchWeb,
    onOpenDiscogs: discogsReleasePage(item.meta) ? onOpenDiscogs : undefined,
    onApplyTitleFormat,
    titleFormat,
    onCopyMeta,
    onPasteMeta,
    copiedMetaTitle,
    restorableRelease,
    restoreRelease,
  })

  const copyState = verdictState(copyVerdict, copyMeasuring)
  const renderComparison = ({
    verdict,
    here,
    library,
    copyPath,
    libraryName,
    libraryLabel,
  }: {
    verdict: CopyVerdict | null
    here: CopyFacts | null | undefined
    library: CopyFacts | null | undefined
    copyPath: string
    libraryName: string
    libraryLabel: string
  }): React.ReactNode => {
    // The same audio leaves nothing to weigh, so its row does not open.
    if (!verdict || verdict.winner === 'same' || !here || !library) return undefined
    const reason = 'reason' in verdict ? verdict.reason : undefined
    // Only a limiter verdict has waves to show; its copy's own rate keeps the pinned peaks intact.
    const limitedRate =
      reason === 'peakCount' ? (verdict.winner === 'a' ? library : here).sampleRateHz : undefined
    const spectrumDecided = reason !== undefined && SPECTRUM_REASONS.has(reason)
    return (
      <CopyComparison
        verdict={verdict}
        here={here}
        library={library}
        hereLabel={here.ext}
        libraryLabel={libraryLabel || library.ext}
        libraryName={libraryName}
        hereDurationSec={here.durationSec}
        libraryDurationSec={library.durationSec}
        glimpse={
          <>
            <SpectrumGlimpse
              herePath={item.inputPath}
              libraryPath={copyPath}
              hereLabel={`${tr('editor.copyThisFile')} · ${here.ext}`}
              libraryLabel={`${libraryName} · ${library.ext}`}
              loser={spectrumDecided ? (verdict.winner === 'a' ? 'library' : 'here') : null}
            />
            {limitedRate && (
              <LimiterGlimpse
                worsePath={verdict.winner === 'a' ? copyPath : item.inputPath}
                betterPath={verdict.winner === 'a' ? item.inputPath : copyPath}
                sampleRate={limitedRate}
                layers={[
                  {
                    side: verdict.winner === 'a' ? 'better' : 'worse',
                    label: `${tr('editor.copyThisFile')} · ${here.ext}`,
                  },
                  {
                    side: verdict.winner === 'a' ? 'worse' : 'better',
                    label: `${libraryName} · ${library.ext}`,
                  },
                ]}
              />
            )}
          </>
        }
      />
    )
  }
  const reasonFor = (
    verdict: CopyVerdict | null,
    here: CopyFacts | null | undefined,
    library: CopyFacts | null | undefined,
    libraryName: string,
  ): string | undefined =>
    verdict && 'reason' in verdict && here && library
      ? copySentence(verdict, here, library, libraryName, tr, i18n.language)
      : undefined
  const tiedRows = tiedCopies.map(({ persistentId: id, label }, i): LibraryRow => {
    const location = tiedLocations[i]
    const path = location.data ?? ''
    const state = tiedVerdicts[i]
    const isThisFile = !!path && !tiedPaths[i]
    const openKey = `appleMusic\n${item.inputPath}\n${id}`
    const comparison =
      !tiedPaths[i] || state.missing || state.unreadable
        ? undefined
        : renderComparison({
            verdict: state.verdict,
            here: state.here,
            library: state.copy,
            copyPath: path,
            libraryName: 'Apple Music',
            libraryLabel: state.format,
          })
    const comparisonOpen = !!comparison && programOpenFor.has(openKey)
    return {
      id: 'appleMusic',
      // Under the Music row the library goes without saying: a tied copy is told apart by its
      // format first, and by the folder it lives in. Until its file is read, or when it is
      // this file, its file name or Music's label names it so the row never goes blank.
      name: state.format || (path ? baseName(path) : label),
      format: path.split(/[/\\]/).at(-2) ?? '',
      verdict: location.isPending
        ? 'measuring'
        : location.data === null || (location.isError && location.data === undefined)
          ? 'unmeasurable'
          : !path
            ? 'missing'
            : isThisFile
              ? 'thisFile'
              : rowVerdict(state),
      comparable: !isThisFile,
      durationSec: state.copy?.durationSec,
      detail: reasonFor(state.verdict, state.here, state.copy, 'Apple Music'),
      comparison,
      comparisonOpen,
      onToggleComparison: () => toggleOpen(openKey, comparisonOpen),
    }
  })
  const tiedOpenKey = `tied\n${item.inputPath}`
  const musicRow: LibraryRow | null =
    librarySource === 'appleMusic' && inLibrary === 'yes'
      ? {
          id: 'appleMusic',
          name: 'Apple Music',
          format: replacedCopyFormat,
          comparable:
            !musicHoldsFile &&
            (libraryCopyPending || !!comparedCopyPath || tiedRows.some((row) => row.comparable)),
          copies: tiedRows.length ? tiedRows : undefined,
          copiesOpen: programOpenFor.has(tiedOpenKey),
          onToggleCopies: () => toggleOpen(tiedOpenKey, programOpenFor.has(tiedOpenKey)),
          verdict: musicRowVerdict({
            musicHoldsFile,
            tiedCopies: tiedCopies.length,
            libraryCopyPath,
            libraryCopyPending,
            libraryCopyUnknown,
            musicCopyReach,
            libraryCopyBetter,
            copyState,
          }),
          durationSec: libraryFacts?.durationSec,
          detail: reasonFor(copyVerdict, hereFacts, libraryFacts, 'Apple Music'),
          comparison: musicCopyUnreached
            ? undefined
            : renderComparison({
                verdict: copyVerdict,
                here: hereFacts,
                library: libraryFacts,
                copyPath: comparedCopyPath,
                libraryName: 'Apple Music',
                libraryLabel: replacedCopyFormat,
              }),
          comparisonOpen: copyOpen,
          onToggleComparison: () =>
            setCopyOpenFor(copyOpen ? '' : `${item.inputPath}\n${libraryCopyPath}`),
        }
      : null
  const programRowOf = (copy: ProgramCopy): LibraryRow => {
    const name = LIBRARY_NAME[copy.program]
    const state = copy.isThisFile ? undefined : programVerdicts[comparedProgramCopies.indexOf(copy)]
    if (!state) {
      return {
        id: copy.program,
        name,
        format: thisFileFormat,
        verdict: 'thisFile',
        comparable: false,
        comparisonOpen: false,
        onToggleComparison: () => {},
      }
    }
    const openKey = `${copy.program}\n${item.inputPath}\n${copy.path}`
    const comparison =
      state.missing || state.unreadable
        ? undefined
        : renderComparison({
            verdict: state.verdict,
            here: state.here,
            library: state.copy,
            copyPath: copy.path,
            libraryName: name,
            libraryLabel: state.format,
          })
    const comparisonOpen = !!comparison && programOpenFor.has(openKey)
    return {
      id: copy.program,
      name,
      format: state.format,
      verdict: rowVerdict(state),
      comparable: true,
      durationSec: state.copy?.durationSec,
      detail: reasonFor(state.verdict, state.here, state.copy, name),
      comparison,
      comparisonOpen,
      onToggleComparison: () => toggleOpen(openKey, comparisonOpen),
    }
  }
  // A confident Discogs suggestion can still find the track under its release's spelling, so
  // a library with no match yet is still searched while Discogs is: saying the DJ lacks it
  // then could be taken back a moment later.
  const discogsSettling = browser.busy || browser.searchPending || browser.discogsRetryAt !== null
  // A program holding the track only without a file (a streaming entry) has it: its copy is
  // not found, as Music says of an entry it cannot locate, never that the DJ lacks the track.
  // A library that could not be read says so in the place of its state, unless a copy of the
  // track is known from elsewhere: it never says that the DJ lacks what nobody could look for.
  const unreadRow = (id: PlaylistSource, name: string) =>
    rowWithoutCopy(id, name, 'unread', tr('editor.libraryCheckRetries'))
  const programRows = programLibraries.map(({ program, searching, fileless }) => {
    const copy = programCopies.find((found) => found.program === program)
    if (copy) return programRowOf(copy)
    if (program === 'engine' && libraryFailed === 'engineDj')
      return unreadRow(program, LIBRARY_NAME[program])
    return rowWithoutCopy(
      program,
      LIBRARY_NAME[program],
      searching || discogsSettling ? 'searching' : fileless ? 'missing' : 'absent',
    )
  })
  if (libraryFailed === 'engineDj' && !programRows.some((row) => row.id === 'engine'))
    programRows.push(unreadRow('engine', LIBRARY_NAME.engine))
  // Music is a library only while its snapshot is on its way or in, or failed: one that App
  // never asked for can say nothing about the track.
  const musicLibraryRow =
    musicRow ??
    (libraryFailed === 'appleMusic'
      ? unreadRow('appleMusic', 'Apple Music')
      : librarySource === 'appleMusic' && (inLibrary === 'no' || libraryLoading)
        ? rowWithoutCopy(
            'appleMusic',
            'Apple Music',
            inLibrary === 'idle' || discogsSettling ? 'searching' : 'absent',
          )
        : null)
  const libraryRows = [...(musicLibraryRow ? [musicLibraryRow] : []), ...programRows]
  const showLibrary = libraryShown && libraryRows.length > 0
  const musicEntryId =
    replaceTarget && !isAmbiguousCandidate(replaceTarget) ? replaceTarget.persistentId : ''
  // Music's own length for its copy, like a DJ collection's: while Music still says where the
  // file lives or its length is being read, the measured one is missing, and without a length
  // the Music copy would drop out and let a DJ copy act in its place.
  const musicEntryDurationSec = useMemo(
    () => entryDurationSec(libraryIndex, musicEntryId),
    [libraryIndex, musicEntryId],
  )
  const { musicCopy } = musicCopyOf({
    replaceTarget,
    musicRow,
    replacedCopyFormat,
    libraryCopyBetter,
    musicEntryDurationSec,
    copyVerdict,
  })
  // Only a copy of the same recording lends all its fields: another version of the track has
  // other tags, and lends only its grouping and cover when no such copy fills. In Music that is
  // the copy a replacement would supersede, judged by its row's verdict and length like a DJ
  // copy, and it goes first because the convert puts this file in its place, so a DJ copy waits
  // while the Music library is still loading; otherwise the first DJ copy whose length matches
  // this file's, once its comparison is done.
  const fillCopies = {
    musicCopy,
    musicCopyPending: replaceTargetPending || libraryLoading,
    programs: copyRows,
    programsPending: programCollectionsPending,
    fileDurationSec: item.duration,
  }
  const sameRecordingCopyPath = fillCopyPath(fillCopies)
  const fillPath = sameRecordingCopyPath || versionCopyPath(fillCopies)
  // A Music copy that is another file is asked about by its own path, together with its file.
  // The track's own Music entry, when it has one, is the open file's and filled through
  // useAppleMusicFill instead.
  const musicCopyEntry =
    musicCopy && !musicHoldsFile && !item.musicPersistentId && fillPath === musicCopy.path
      ? musicCopy.music.persistentId
      : undefined
  // A DJ copy of this recording fills, but the DJ may have filed the song in Music under
  // another version: that copy still lends its grouping, like any other version.
  const versionMusic =
    musicCopy &&
    !musicHoldsFile &&
    !item.musicPersistentId &&
    musicCopy.path &&
    fillPath !== musicCopy.path &&
    isAnotherVersion(musicCopy, item.duration)
      ? { path: musicCopy.path, entry: musicCopy.music.persistentId }
      : undefined
  const lendGroup = `library-lend-${lendOpening}`
  useReplacedCopyFill({
    item,
    copyPath: fillPath,
    anotherVersion: !sameRecordingCopyPath,
    musicEntry: musicCopyEntry,
    versionMusic,
    onChange,
    onRecordUndo: (ids, opts) => onRecordUndo?.(ids, { ...opts, group: lendGroup }),
  })
  // Another version lends its playlists program by program, each judged by its own copies.
  // Only into a field the DJ can see: with the metadata folded, or a section blown up over the
  // whole window, the picks wait until it is back in view.
  useVersionCopyPlaylists({
    item,
    copies:
      isMulti || !formOpen || maximized !== null
        ? {}
        : Object.fromEntries(
            DJ_PROGRAMS.filter((program) => visibleFields.includes(PLAYLIST_FIELDS[program])).map(
              (program) => [
                program,
                versionCopyIn(program, copyRows, item.duration, programCollectionsPending),
              ],
            ),
          ),
    onChange,
    onRecordUndo: (ids) => onRecordUndo?.(ids, { group: lendGroup }),
  })
  // The copy the body updates or replaces. Music goes first, as for the fill: replacing puts
  // this file in its place, so its copy is the one the user sees as the track.
  const { pickedCopy } = pickedCopyOf({
    isMulti,
    musicCopy,
    musicHoldsFile,
    comparedProgramCopies,
    programVerdicts,
    copyRows,
    fileDurationSec: item.duration,
  })
  // The copy may be the open file under another path, as through a symlinked folder: acting
  // on it would update or replace the very file. Until main answers, the press waits.
  const pickedIsThisFile = useSameFile(item.inputPath, pickedCopy?.path ?? '')
  const { libraryTarget, keptFormat } = libraryTargetOf({ pickedCopy, pickedIsThisFile })
  // The picks live above the editor, which is remounted on every track switch: another
  // version, or a file better than its copy, gets its default from the copy, so a pick against
  // it must still hold on coming back to the track.
  const pickKey = libraryTarget ? trackPickKey(item.id, libraryTarget) : ''
  const { copyAction, libraryCopy } = libraryCopyOfferOf({
    libraryTarget,
    keptFormat,
    libraryCopyAction,
    pick: libraryCopyPicks[pickKey],
  })
  // No action is the menu's Convert. The pick is
  // remembered for every other copy only once this one is known to follow the remembered
  // action: still compared, it may yet prove another version or the worse of the two, whose
  // pick is this track's alone.
  const pickLibraryCopyAction = (action: LibraryCopyAction | undefined) => {
    if (!libraryTarget) return
    const otherVersion = !!libraryTarget.otherVersion
    const remembered = !!action && remembersPick(libraryTarget, libraryCopy?.updatable !== false)
    // A remembered pick leaves none of this track's own, which would outrank the remembered
    // action here after a later pick on another track changed it.
    onLibraryCopyPick?.(pickKey, remembered ? undefined : { action, otherVersion })
    // A Replace that never finished left this copy stamped: the convert would still write over
    // the copy the DJ now keeps.
    if (!action && item.replacesPath && pathKey(item.replacesPath) === pathKey(libraryTarget.path))
      onChange({ replacesPath: undefined, replacesLabel: undefined, replaceDone: undefined })
    if (action && remembered) onLibraryCopyAction?.(action)
  }
  const runLibraryAction = (action: LibraryCopyAction, onStarted?: () => void) => {
    if (!libraryTarget || libraryTarget.held) return
    if (standsForSongs) {
      onProcess(format, onStarted)
      return
    }
    if (action === 'update') {
      onUpdateLibraryCopy?.(copyRefOf(libraryTarget))
      onStarted?.()
      return
    }
    // Stamped before the convert runs, so the convert writes over that copy instead of adding
    // a second one beside it. A library track's convert stays the library one it always was:
    // copied next to the original, the copy would leave the stamped copy where it was.
    onChange(replaceCopyPatch(libraryTarget, item.inputPath))
    onProcess(format, onStarted, isLibraryRow(item) ? 'library' : undefined)
  }
  // An in-place update or a re-export outranks the library action on the body, and ⌘⏎ must
  // do what the body says, so the run is handed over only when the body acts on the copy.
  const bodyActsOnCopy =
    !!libraryCopy &&
    !!exportButtonLabel({
      processing: false,
      inPlace: willEditInPlace,
      stale,
      done,
      tagsOnly: tagsOnlyExport,
      sameFormat: formatMatchesInput(format, item.inputPath),
      addsToMusic,
      libraryAction: copyAction,
    }).library
  const runLibraryRef = useRef(runLibraryAction)
  runLibraryRef.current = runLibraryAction
  useEffect(() => {
    if (!bodyActsOnCopy || !copyAction) {
      onLibraryRunChange?.(null)
      return
    }
    onLibraryRunChange?.((onStarted) => runLibraryRef.current(copyAction, onStarted))
    return () => onLibraryRunChange?.(null)
  }, [bodyActsOnCopy, copyAction, onLibraryRunChange])
  // While the body acts on that copy a library track's file goes nowhere the menu could pick:
  // Next to the original or Replace in library named a file the press never writes. Convert
  // in the copy's rows brings them back. Replace in library is then never on the body while
  // the body acts on the copy, so the body and ⌘⏎ always run the same thing.
  const shownDestinations = libraryButton && bodyActsOnCopy ? [] : offeredDestinations
  // The files a selection's tracks leave behind. Each conversion moves the library entry off
  // its file onto the new one, unless it replaces another file (that one moves instead): a
  // track written elsewhere always lands on another path, though Serato follows it only
  // inside its own library (the same drive), and one rewritten where it lives does when a
  // format or a name of its own other than the file's gives it one. A typed name wins over
  // the pattern, as the run reads it.
  // Sent only to Music a conversion lands in Music's media folder, not the output folder: that
  // is the drive whose Serato library it lands in. One track goes where the editor's pick sends
  // it; a selection where its batch does, by the pick or else by Settings.
  const { data: musicMediaFolder } = useQuery({
    queryKey: ['applemusic', 'mediaFolder'],
    queryFn: () => window.api.appleMusicMediaFolder(),
    enabled: isMacOS() && appSettings.syncSerato && (picked.addToAppleMusic || addToAppleMusic),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const facetsPicked = isMulti && !batchPick.destination ? null : picked
  // The destination the run sends: the open track's, or the selection's run.
  const sentDestination = isMulti ? batchPick.destination : destination
  const musicPicked = facetsPicked ? facetsPicked.addToAppleMusic : addToAppleMusic
  const { keepOutputCopy } = appSettings
  const copyPicked = facetsPicked ? facetsPicked.keepOutputCopy : keepOutputCopy
  const landingDir = useCallback(
    (track: TrackItem, trackFormat: OutputFormat, inPlace: boolean) =>
      musicMediaFolder &&
      landsOnlyInMusic({
        track,
        picked: { addToAppleMusic: musicPicked, keepOutputCopy: copyPicked },
        settings: { addToAppleMusic, keepOutputCopy, addToEngineDj },
        macOS: isMacOS(),
        format: trackFormat,
        inPlace,
        destination: sentDestination,
      })
        ? musicMediaFolder
        : outputDir,
    [
      musicMediaFolder,
      musicPicked,
      copyPicked,
      addToAppleMusic,
      keepOutputCopy,
      addToEngineDj,
      outputDir,
      sentDestination,
    ],
  )
  const selectionMoved = useMemo(
    () =>
      isMulti
        ? batchReady.flatMap((t) => {
            if (t.replacesPath) return []
            const audio = (track: TrackItem) =>
              jobAudio(track, normalizeCfg, declickCfg, { normalize, declick })
            const [trackFormat] = batchFormats([t], batchPick, audio)
            if (!trackFormat) return []
            // A copy out of the library moves no entry: main makes no program follow it.
            if (copyOutOfLibrary(t, trackFormat, batchPick.destination)) return []
            const place = batchWritePlace(t, batchPick, audio(t))
            if (!place) return []
            if (!place.inPlace)
              return place.inSourceFolder ||
                sameSeratoLibrary(t.inputPath, landingDir(t, trackFormat, false))
                ? [t.inputPath]
                : []
            const name =
              t.outputName?.trim() ||
              (autoApplyFilename
                ? patternName(
                    t,
                    withQualityTag(
                      effectiveMeta(t, customFields),
                      {
                        inputPath: t.inputPath,
                        spectrum: cachedSpectrumOf(queryClient, t.inputPath),
                      },
                      qualityAuto,
                    ),
                    autoApplyFilename,
                    filenameFormat,
                  )
                : t.fileName)
            return pathMoves(t.inputPath, name, trackFormat) ? [t.inputPath] : []
          })
        : [],
    [
      isMulti,
      batchReady,
      batchPick,
      normalizeCfg,
      declickCfg,
      normalize,
      declick,
      autoApplyFilename,
      customFields,
      queryClient,
      qualityAuto,
      filenameFormat,
      landingDir,
    ],
  )
  // The file each convert replaces: a selection's, what each track was stamped to replace by
  // an earlier convert; one track's, the library copy when the body replaces it, else the one
  // it already has. The file each moves: one track's when it replaces nothing and lands on
  // another path in the same Serato library, written elsewhere on its drive or rewritten
  // where it lives under another name or extension.
  const replacedFile =
    bodyActsOnCopy && libraryTarget && !libraryTarget.held && copyAction === 'replace'
      ? libraryTarget.path
      : (item.replacesPath ?? '')
  const seratoLosesStars = useSeratoLosesStars({
    replaced: isMulti
      ? (selectedTracks ?? []).flatMap((t) => (t.replacesPath ? [t.replacesPath] : []))
      : [replacedFile],
    moved: isMulti
      ? selectionMoved
      : !replacedFile &&
          !copyOutOfLibrary(item, format, destination) &&
          (willEditInPlace
            ? pathMoves(item.inputPath, item.outputName?.trim() || defaultOutputName, format)
            : inSourceFolder || sameSeratoLibrary(item.inputPath, landingDir(item, format, false)))
        ? [item.inputPath]
        : [],
  })

  return (
    <div className="flex h-full min-h-0">
      {resultsFolded ? (
        <div
          data-testid="results-strip"
          className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-[var(--color-line)] pt-2"
        >
          <button
            type="button"
            ref={unfoldButtonRef}
            data-testid="results-unfold"
            onClick={() => foldFromButton(false)}
            aria-label={tr('editor.resultsUnfold')}
            className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none transition-colors hover:bg-[var(--color-hover)] hover:text-fg"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            <Tooltip label={tr('editor.resultsUnfold')} />
          </button>
          <button
            type="button"
            data-testid="results-unfold-search"
            onClick={() => {
              onFoldResults(false)
              setTimeout(() => searchInputRef.current?.focus(), 0)
            }}
            aria-label={tr('editor.resultsUnfoldSearch')}
            className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none transition-colors hover:bg-[var(--color-hover)] hover:text-fg"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <Tooltip label={tr('editor.resultsUnfoldSearch')} />
          </button>
          <span
            aria-hidden="true"
            className="mt-2 rotate-180 text-xs text-fg-faint [writing-mode:vertical-rl]"
          >
            {tr('editor.resultsColumn')}
          </span>
        </div>
      ) : (
        <DiscogsPanel
          browser={browser}
          matchedTrack={matchedTrack}
          matchTier={matchTier}
          appliedTrack={appliedTrack}
          fileDurationSec={item.duration}
          discogsTokenMissing={discogsTokenMissing}
          isMulti={isMulti}
          selectedTracks={selectedTracks}
          onApplyMatches={onApplyMatches}
          selectTrack={selectTrack}
          searchInputRef={searchInputRef}
          formatFilter={discogsFormats}
          catalogsEnabled={searchProviders}
          catalogsOffered={
            beatportConnected ? SEARCH_PROVIDERS : SEARCH_PROVIDERS.filter((p) => p !== 'beatport')
          }
          onCatalogs={onSearchProviders}
          onFormatFilter={onDiscogsFormats}
          width="var(--results-width)"
          onResizeStart={onResultsResizeStart}
          onFit={onResultsFit}
          foldButtonRef={foldButtonRef}
          onFold={() => foldFromButton(true)}
        />
      )}

      <div
        data-shortcut-scope="editor"
        inert={(maximized !== null && overlayUp) || undefined}
        className="flex min-w-0 flex-1 flex-col"
      >
        {/* A track opened from a batch's list replaced the selection the DJ was working on,
            with no way back to it. Over the scroller, so it is at hand from the cues at the
            bottom too and the title strips stick under it. */}
        {!isMulti && backToSelection && (
          <div className="shrink-0 px-8 py-2">
            <button
              type="button"
              data-testid="editor-back-to-selection"
              onClick={backToSelection.back}
              className="press -ml-1.5 flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
              {tr('editor.backToSelection', { count: backToSelection.count })}
            </button>
          </div>
        )}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus move between the sections inside, to keep it clear of their strips */}
        <div
          ref={scrollRef}
          data-testid="editor-scroll"
          data-edge={moreBelow}
          onScroll={(e) => {
            editorPlace.scrollTop = e.currentTarget.scrollTop
          }}
          onFocus={(e) => keepRoomForStrips(e.currentTarget)}
          onBlur={(e) => keepRoomForStrips(e.currentTarget)}
          className={EDITOR_SCROLL}
        >
          <SectionStripContext value="around">
            {/* The editor opens straight on the library and metadata sections; the mapped
              sections below label "Audio" and "Output" as the group changes down the list. */}
            {showLibrary && (
              <LibrarySection
                open={sectionOpen.library}
                onToggle={() => setSectionOpen('library', !sectionOpen.library)}
                rows={libraryRows}
              />
            )}
            <div data-testid="metadata-block" className={SECTION_ROOT}>
              <SectionHeader
                title={
                  isMulti
                    ? tr('editor.editingMultiple', { count: selectedTracks?.length ?? 0 })
                    : tr('editor.sectionForm')
                }
                sectionId="form"
                open={formOpen}
                onToggle={() => setSectionOpen('form', !formOpen)}
                bodyId={formBodyId}
                // Folded, the header still says whose tags these are; multi-select's
                // title already counts the selection, so no digest is added there. A required
                // field still empty takes its place: it is what keeps the track from converting.
                summary={
                  !isMulti && !incomplete
                    ? [item.meta.artist, item.meta.title].filter(Boolean).join(' — ') || undefined
                    : undefined
                }
                summaryTestId="form-summary"
                state={
                  !isMulti && !formOpen && incomplete ? (
                    <SectionPill tone="warn" testid="form-missing">
                      {otherSummary}
                    </SectionPill>
                  ) : undefined
                }
                stateLabel={otherSummary}
                right={
                  // Fill and Clear stay in the header with their names; every other glyph that
                  // used to ride this line waits in the menu, which closes the row. Clear is set
                  // apart from Fill by a divider, so a reach for fill never lands on it.
                  formOpen && (
                    <div className="flex items-center gap-1">
                      {deriveButton}
                      <div
                        aria-hidden="true"
                        className="mx-1 h-4 w-px self-center bg-[var(--color-line)]"
                      />
                      {clearButton}
                      <MetaMoreMenu items={moreItemsList} />
                    </div>
                  )
                }
              />
              <SectionBody open={formOpen} id={formBodyId}>
                {/* Capture focus entering/leaving the field grid so the sweep knows which rows are
                under edit. Blur only clears when focus leaves the grid entirely (relatedTarget
                outside) — moving between two fields must not flash the guard off, which would
                reopen the very window it closes. onChange (a text commit) also confirms the rows
                are under active edit, in case focus arrived without a focus event we saw. */}
                <div
                  onFocusCapture={() => {
                    fieldFocus.current = ++fieldFocuses
                    onFieldFocusChange?.(editedIds)
                  }}
                  onChangeCapture={() => onFieldFocusChange?.(editedIds)}
                  onBlurCapture={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                      onFieldFocusChange?.([])
                  }}
                >
                  <MetadataForm
                    item={item}
                    isMulti={isMulti}
                    selectedTracks={selectedTracks}
                    release={release}
                    coverDims={effectiveCoverDims}
                    setCoverDims={setCoverDims}
                    onChange={onCoverChange}
                    onApplyCoverAll={onApplyCoverAll}
                    onRemoveCoverAll={onRemoveCoverAll}
                    // Over a selection the stars write every track, the way the bulk fields do.
                    onRate={(v, run) => {
                      const step = run ? [{ group: `rating-${item.id}-${run}` }] : []
                      if (isMulti) {
                        onChangeAllMeta?.({ rating: v }, ...step)
                        return
                      }
                      onRecordUndo?.([item.id], ...step)
                      setField('rating', v)
                    }}
                    fields={fieldSpecs}
                  />
                </div>
              </SectionBody>
            </div>

            {/* The sections below the metadata form render in the user's order
              (Settings → Editor); the form itself is the editor's fixed header. Each
              section keeps its own visibility conditions, so reordering never makes
              one appear where it wouldn't have. */}
            {(() => {
              let lifted: React.ReactElement | null = null
              const column = editorSections
                .filter(
                  (s) =>
                    s.id !== 'form' &&
                    s.id !== 'library' &&
                    (s.hidden !== true || (s.id === 'trim' && showTrim)),
                )
                .flatMap(({ id }) => {
                  // Typed as element-or-falsy (not the wider ReactNode) so the arrays
                  // returned below are Element lists flatMap accepts, and the `!element`
                  // guard narrows to a real element.
                  const element = ((): React.ReactElement | false | null => {
                    switch (id) {
                      case 'otherTags':
                        // Single-track only, and the inspector returns null when the track
                        // carries no foreign tags, so an enabled-but-empty section shows
                        // nothing. Its fold state rides the section store like the rest.
                        return (
                          !isMulti && (
                            <ForeignTagsInspector
                              key={id}
                              foreignTags={(item.foreignTags ?? []).filter(
                                (t) => !isCustomTag(t.name, customFields),
                              )}
                              foreignRemoved={item.foreignRemoved ?? []}
                              onToggleRemove={(name) => {
                                const current = item.foreignRemoved ?? []
                                onRecordUndo?.([item.id])
                                onChange({
                                  foreignRemoved: current.includes(name)
                                    ? current.filter((n) => n !== name)
                                    : [...current, name],
                                })
                              }}
                              open={sectionOpen.otherTags}
                              onToggle={() => setSectionOpen('otherTags', !sectionOpen.otherTags)}
                            />
                          )
                        )
                      case 'matching':
                        return (
                          matching !== undefined && (
                            <MatchingSection
                              key={id}
                              {...matching}
                              open={sectionOpen.matching}
                              onToggle={() => setSectionOpen('matching', !sectionOpen.matching)}
                            />
                          )
                        )
                      case 'cues':
                        if (!rekordboxCue) return false
                        if (isMulti && onCueAutoMarkAll && onCuePhrasesAll)
                          return (
                            <CuesBatchSection
                              key={id}
                              targets={cueTargets ?? []}
                              onMark={onCueAutoMarkAll}
                              onFlow={(flowId) => onCueFlow?.(flowId)}
                              gridCheckOf={(contentId) => cueGridCheckOf?.(contentId)}
                              onShowBadGrid={() => onShowBadGrid?.()}
                              onShowMarked={(kind) => onShowMarked?.(kind)}
                              onShowGridReview={onShowGridReview}
                              gridReviewComing={gridReviewComing}
                              onOpenGridTrack={onOpenCueTrack}
                              inReview={cuesInReview ?? false}
                              onPhrases={onCuePhrasesAll}
                              onRestoreComments={(comments) => onCueRestoreComments?.(comments)}
                              onRecomposeComments={(comments, mode) =>
                                onCueRecomposeComments?.(comments, mode) ?? comments
                              }
                              onCommentsSaved={(comments, toFile) =>
                                onCueCommentsSaved?.(comments, toFile)
                              }
                              onSaveSettings={(patch) => onCueSaveSettings?.(patch)}
                              onSaved={onCuesSaved}
                              onBatchDone={onBatchDone}
                            />
                          )
                        if (isMulti) return false
                        return (
                          <CuesSection
                            key={id}
                            cue={rekordboxCue}
                            open={sectionOpen.cues}
                            onToggle={() => setSectionOpen('cues', !sectionOpen.cues)}
                            track={trackInfoOf(item)}
                            onJumpBars={onCueJumpBars}
                            onQuantize={onCueQuantize}
                            onGridMagnet={onCueGridMagnet}
                            onFlow={onCueFlow}
                            actionsRef={cueActionsRef}
                            saveThen={cueSaveThen}
                            onSaveThen={onCueSaveThen}
                            onStepTrack={stepTrackInPlace}
                            onSaved={onCuesSaved}
                            tagUndo={tagUndo}
                            footer={
                              appSettings.cuePhrasesShown && (
                                <PhraseCountRow
                                  contentId={rekordboxCue.contentId}
                                  comment={item.meta.comment}
                                  onApply={(comment) => {
                                    onRecordUndo?.([item.id])
                                    setField('comment', comment)
                                  }}
                                />
                              )
                            }
                          />
                        )
                      case 'properties':
                        return (
                          !isMulti && (
                            <PropertiesSection
                              key={id}
                              item={item}
                              open={propertiesOpen}
                              onToggle={() => setSectionOpen('properties', !propertiesOpen)}
                            />
                          )
                        )
                      case 'quality':
                        return (
                          !isMulti &&
                          (showSpectrum || showLoudness) && (
                            <QualitySection
                              key={id}
                              item={item}
                              showSpectrum={showSpectrum}
                              showLoudness={showLoudness}
                              normalize={normalizeCfg}
                              onShowLoudnessHelp={onShowLoudnessHelp}
                              open={spectrumOpen}
                              onToggle={() => setSectionOpen('quality', !spectrumOpen)}
                              showHints={showEditorHints}
                              outputSampleRate={outputSampleRate}
                            />
                          )
                        )
                      case 'output': {
                        const notice =
                          !isMulti &&
                          !libraryButton &&
                          picked.overwriteOriginal &&
                          (lossyOverwrite || !willEditInPlace) ? (
                            <OverwriteNotice
                              title={tr('editor.overwriteTitle')}
                              lossy={lossyOverwrite}
                              hint={
                                lossyOverwrite
                                  ? tr(
                                      backupPolicy === 'never'
                                        ? 'editor.overwriteLossyHint'
                                        : 'editor.overwriteLossyHintBackup',
                                      { quality: mp3QualityLabel(mp3Quality) },
                                    )
                                  : tr('editor.overwriteAlacHint')
                              }
                            />
                          ) : null
                        // Multi-select has no single name to edit, but the bulk rename is
                        // exactly the flow a selection wants: retag a crate, then stamp
                        // every file name from the pattern at once (djotas's ask). One
                        // button in the section's slot instead of hiding it entirely.
                        if (isMulti) {
                          return (
                            <BulkActionSection
                              key={id}
                              testid="output-multi"
                              buttonTestid="regenerate-output-names-all"
                              title={tr('editor.outputName')}
                              label={tr('editor.regenerateCount', {
                                count: selectedTracks?.length ?? 0,
                              })}
                              verb={tr('editor.regenerateVerb')}
                              tip={tr('editor.regenerateAll')}
                              icon={RefreshCw}
                              onClick={onRegenerateName}
                              done={renameDone}
                            />
                          )
                        }
                        return (
                          <Fragment key={id}>
                            {notice}
                            <OutputNameSection
                              item={item}
                              format={format}
                              defaultOutputName={defaultOutputName}
                              autoApply={autoApplyFilename}
                              willEditInPlace={
                                willEditInPlace &&
                                (libraryButton
                                  ? formatMatchesInput(format, item.inputPath)
                                  : !picked.overwriteOriginal)
                              }
                              inSourceFolder={inSourceFolder}
                              open={outputOpen}
                              onToggle={() => setSectionOpen('output', !outputOpen)}
                              onChangeName={(outputName) => onChange({ outputName })}
                              onRegenerateName={onRegenerateName}
                              onOpenRename={onOpenRename}
                            />
                          </Fragment>
                        )
                      }
                      case 'trim':
                        // The per-track handles have no multi-select story (the anchor's
                        // wave would misrepresent the rest), but the detection does: one
                        // button runs it over the selection and stages each track's own
                        // suggestion — visible and resettable per track afterwards.
                        if (isMulti) {
                          return (
                            <BulkActionSection
                              key={id}
                              testid="trim-multi"
                              buttonTestid="trim-detect-all"
                              title={tr('trim.title')}
                              label={tr('trim.applyCount', { count: selectedTracks?.length ?? 0 })}
                              verb={tr('trim.applyVerb')}
                              tip={tr('trim.applyAll')}
                              icon={Scissors}
                              onClick={onTrimDetectedAll}
                              done={trimDone}
                            />
                          )
                        }
                        return (
                          <TrimSection
                            key={id}
                            value={item.trim}
                            open={trimOpen}
                            onToggle={() => setSectionOpen('trim', !trimOpen)}
                            onChange={(trim) => onChange({ trim })}
                            inputPath={item.inputPath}
                            item={item}
                            format={format}
                            durationSec={item.duration}
                            onSplitSide={onSplitSide}
                          />
                        )
                      case 'declick':
                        return (
                          <DeclickSection
                            key={id}
                            value={declickCfg}
                            mixed={
                              isMulti &&
                              configsDiffer(
                                (selectedTracks ?? []).map((t) =>
                                  declickFor(t, declickCfg, declick),
                                ),
                              )
                            }
                            open={declickOpen}
                            onToggle={() => setSectionOpen('declick', !declickOpen)}
                            onChange={(d) => {
                              setDeclickCfg(d)
                              onDeclickChange?.(d)
                              // Stage it on the track so coming back to it finds the level
                              // as it was left, the way normalize and the trim already do.
                              if (isMulti && onChangeSelection) onChangeSelection({ declick: d })
                              else onChange({ declick: d })
                            }}
                            inputPath={item.inputPath}
                            item={item}
                            selectedCount={selectedTracks?.length ?? 1}
                            format={format}
                            trim={item.trim}
                            ofSide={
                              sideDial && {
                                own: sideDial.own.declick,
                                onFollow: () => sideDial.onFollow('declick'),
                              }
                            }
                          />
                        )
                      case 'normalize':
                        return (
                          <NormalizeSection
                            key={id}
                            value={normalizeCfg}
                            mixed={
                              isMulti &&
                              configsDiffer(
                                (selectedTracks ?? []).map((t) => {
                                  const config = normalizeFor(t, normalizeCfg, normalize)
                                  // Off, the targets it keeps do nothing to the file.
                                  return config?.mode === 'none' ? { mode: config.mode } : config
                                }),
                              )
                            }
                            open={normalizeOpen}
                            onToggle={() => setSectionOpen('normalize', !normalizeOpen)}
                            onChange={(n, tuned) => {
                              setNormalizeCfg(n)
                              onNormalizeChange?.(n, tuned)
                              // Stage it on the track so coming back to it finds the dial
                              // as it was left, the way the silence trim already does. In
                              // multi-select the section speaks for every selected track.
                              if (isMulti && onChangeSelection) onChangeSelection({ normalize: n })
                              else onChange({ normalize: n })
                            }}
                            item={item}
                            selectedCount={selectedTracks?.length ?? 1}
                            format={format}
                            declick={declickCfg}
                            showHints={showEditorHints}
                            ofSide={
                              sideDial && {
                                own: sideDial.own.normalize,
                                onFollow: () => sideDial.onFollow('normalize'),
                              }
                            }
                          />
                        )
                      default:
                        return null
                    }
                  })()
                  // A maximized section leaves the column: it renders to a portal.
                  if (element && (id === maximized || id === maximizeMotion.leaving)) {
                    lifted = element
                    return []
                  }
                  return element ? [element] : []
                })
              if (!lifted) return column
              return [
                ...column,
                createPortal(
                  <div
                    ref={maximizeMotion.overlayRef}
                    data-testid="section-maximized-overlay"
                    data-leaving={maximized === null || undefined}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={MAXIMIZED_TITLE_ID}
                    data-shortcut-scope="editor"
                    onKeyDown={(e) => wrapTab(e.currentTarget, e)}
                    className="fixed inset-0 origin-top-left overflow-y-auto bg-[var(--color-panel)] px-8 pt-2 pb-8 has-[[data-section-header]]:pt-14 compact:has-[[data-section-header]]:pt-8"
                    style={{ zIndex: LAYER.maximizedSection }}
                  >
                    {/* In the room left over a section with no heading of its own, and it stays there
                    with the section passing under it: what went wrong must not scroll out of sight.
                    It sticks from inside the padding above it, so it goes back by as much. */}
                    <div
                      ref={setTopBar}
                      data-testid="maximized-top"
                      style={{ zIndex: LAYER.overlay }}
                      className="sticky -top-14 -mx-8 -mt-14 mb-2 flex h-12 items-center bg-[var(--color-panel)] pr-8 pl-24 empty:hidden compact:-top-8 compact:-mt-8 compact:mb-1 compact:h-7"
                    />
                    <SectionStripContext value="off">
                      <MaximizedTopContext value={topBar}>{lifted}</MaximizedTopContext>
                    </SectionStripContext>
                  </div>,
                  document.body,
                  maximized ?? maximizeMotion.leaving,
                ),
              ]
            })()}
          </SectionStripContext>
        </div>
        <div
          aria-hidden="true"
          data-testid="editor-scroll-fade"
          hidden={!moreBelow}
          className="pointer-events-none relative z-[26] -mt-10 h-10 shrink-0 bg-gradient-to-b from-transparent to-[var(--color-panel)]"
        />

        <ConvertFooter
          onLabelChange={onConvertLabelChange}
          narrow={narrow}
          item={item}
          spectrum={spectrumInHand}
          isMulti={isMulti}
          selectedCount={multiTracks.length}
          readyCount={isMulti ? batchReady.length : undefined}
          status={footerStatus}
          stale={stale}
          libraryCopy={libraryCopy}
          onLibraryAction={runLibraryAction}
          onLibraryActionChange={pickLibraryCopyAction}
          seratoLosesStars={seratoLosesStars}
          done={done}
          incomplete={incomplete}
          incompleteReason={incompleteReason}
          incompleteSummary={
            multiGate
              ? // Named on the face only when empty fields are why nothing is ready.
                !multiGate.mixed && multiGate.ready.length === 0 && multiGate.missing.fields.length
                ? missingSummary(
                    multiGate.missing.fields.map((key) => tr(`fields.${key}`)),
                    tr,
                    multiGate.missing.apart,
                  )
                : undefined
              : otherSummary
          }
          leftOut={leftOut ?? undefined}
          leftOutWraps={multiGate?.mixed}
          onBlockedPress={() => {
            if (!firstMissing) return
            const target = document.querySelector<HTMLElement>(
              `[data-testid="field-${firstMissing}"]`,
            )
            target?.focus()
          }}
          willEditInPlace={willEditInPlace}
          tagsOnly={tagsOnlyExport}
          batchUpdates={batchUpdates}
          batchFormats={batchWrites}
          batchKeepsFormats={batchKeeps}
          offerSource={offerSource}
          clearAfterBatch={clearListAfterConvert}
          onToggleClearAfterBatch={onToggleClearList}
          sameFormat={formatMatchesInput(format, item.inputPath)}
          addsToMusic={addsToMusic}
          upToDate={upToDate}
          destination={isMulti ? (selectionRun ?? batchDestination) : destination}
          destinations={shownDestinations}
          replacedSources={replacedSources}
          library={libraryButton}
          neverToMusic={noMusicOffer}
          format={isMulti ? formatPick : format}
          exportedFormat={exportedFormat}
          musicExt={musicExt}
          normalizeCfg={normalizeCfg}
          onOpenNormalize={() => setSectionOpen('normalize', true)}
          onSelectFormat={(f) => {
            setFormatPick(f)
            setBatchFormatPicked(true)
            // 'source' is only ever offered in the multi menu, so a real pick always
            // resolves for the single-track state everything else here still reads.
            if (f !== 'source') {
              setFormat(f)
              formatByHand.current = true
            }
            onFormatChange?.(f)
            // Music can't ingest FLAC: picking it while Apple Music is the destination
            // silently falls back to the output folder — the same pin Settings applies —
            // and the button label updates to say so.
            if (f === 'flac' && destination === 'appleMusic' && (!isMulti || destinationPicked)) {
              setDestination('folder')
              setDestinationPicked(true)
              onDestinationChange?.('folder', true)
            }
          }}
          onSelectDestination={(d) => {
            setDestination(d)
            setDestinationPicked(true)
            onDestinationChange?.(d, true)
          }}
          onExportCollection={onExportCollection}
          revealIn={revealIn}
          onRevealIn={onRevealIn}
          onRetryVerification={onRetryVerification}
          onOpenOriginals={onOpenBackup ? () => onOpenBackup(item) : undefined}
          // Single-select's menu never offers 'source' (format stays a real OutputFormat
          // there), so onProcess only ever sees one at runtime — the cast just satisfies
          // the shared FormatSetting signature ConvertFooter needs for the multi branch.
          onProcess={
            isMulti
              ? (f) => onProcessAll?.(f)
              : (f) => {
                  // Every replace of a library copy goes through the library action. A plain
                  // convert only names the Music entry when that entry IS the open file, so
                  // the convert retags it instead of importing a sibling; any other entry
                  // (another version, missing, still measuring) is left alone and this file
                  // is added.
                  if (
                    replaceTarget &&
                    !isAmbiguousCandidate(replaceTarget) &&
                    replaceTarget.path &&
                    (pathKey(replaceTarget.path) === pathKey(item.inputPath) ||
                      (pickedCopy?.program === 'appleMusic' && pickedIsThisFile === true))
                  )
                    onChange({ musicPersistentId: replaceTarget.persistentId })
                  onProcess(f as OutputFormat)
                }
          }
          // Single-only: passing it in multi would cancel just the primary track.
          onCancel={isMulti ? undefined : onCancel}
          onConvertSelection={onConvertSelection}
          convertHint={convertHint}
          processHint={processHint}
          batchRun={batchRun}
          batchUpdating={batchUpdating}
          onCancelBatch={onCancelBatch}
          onAddToAppleMusic={isMulti ? onAddAllToAppleMusic : onAddToAppleMusic}
          staleMusicCopy={staleMusicCopy}
          // The file this track's replacement retired: gone from Apple Music, and rekordbox
          // now follows the new one, so nothing references it any more.
          supersededPath={isMulti ? null : supersededFile(item)}
          onCleanUp={onCleanUp}
        />
      </div>
    </div>
  )
})
