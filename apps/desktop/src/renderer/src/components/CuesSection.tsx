import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleX,
  Keyboard,
  Loader2,
  Minimize2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import type React from 'react'
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { DropInput, DropProposal } from '../../../shared/autoCue'
import { dropsOnGrid, withoutCallInBar } from '../../../shared/autoMarkAccept'
import { withBars } from '../../../shared/barPhase'
import { quantizePoints, withCutFirstBeat } from '../../../shared/cueBeats'
import {
  beatsOfDraft,
  type CueDraft,
  carriedMs,
  type DraftAction,
  type DraftContext,
  type DraftCue,
  type DraftGhost,
  draftGridEdited,
  draftPoints,
  dropFits,
  ghostOf,
  gridRequestOf,
  reduceDraft,
  startDraft,
  wantedOfDraft,
} from '../../../shared/cueDraft'
import { activeCueFlow, DEFAULT_CUE_FLOW_ID, MANUAL_CUE_FLOW } from '../../../shared/cueFlows'
import { offGridCues } from '../../../shared/cueGrid'
import type { CueJumpBars } from '../../../shared/cueJump'
import { type CueQuantize, quantizeOf } from '../../../shared/cueQuantize'
import { BEATS_PER_BAR, callsFull, nearestBeat, SAME_POSITION_MS } from '../../../shared/cueRules'
import { type DjProgram, programOf } from '../../../shared/djProgram'
import { auditNear, checkOfAudit, needsGridFix } from '../../../shared/gridAudit'
import {
  anchorNear,
  autoFitGrid,
  detectedBeatNear,
  type EditableGrid,
  editAt,
  editableGridOf,
  type GridFit,
  gridBeats,
  gridLayingOf,
  pinGrid,
  queuedGridOf,
  readsOnOwnLines,
  sameGrid,
  shiftGrid,
  zoneAt,
} from '../../../shared/gridEdit'
import { gridEngine } from '../../../shared/gridEngine'
import { engineSays } from '../../../shared/gridEngine/engine'
import {
  audioReviewedIn,
  type GridLeft,
  type GridReviewEntry,
  OTHER_AUDIO_ASIDE,
  readsAsLeft,
} from '../../../shared/gridReview'
import { analysedOtherAudio, audioUnproven, shiftedAudio } from '../../../shared/otherAudio'
import { refusedMsOf, withoutRefused } from '../../../shared/proposalRefusals'
import { hotCueColor } from '../../../shared/rekordboxCueColors'
import type { ToReviewEntry } from '../../../shared/toReview'
import type {
  CueSaveThen,
  QueuedCues,
  SaveCuesRequest,
  SurcoGrid,
  TrackCues,
} from '../../../shared/types'
import { useAnalysisArrival } from '../hooks/useAnalysisArrival'
import { type CueAudition, PLAY_SPINNER_DELAY_MS, useCueAudition } from '../hooks/useCueAudition'
import { useCueUndo } from '../hooks/useCueUndo'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useFailureHere } from '../hooks/useFailureHere'
import { gridReviewsQuery, useGridReviews } from '../hooks/useGridReviews'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { useLatest } from '../hooks/useLatest'
import { useReplacedTracks, useReviewReplaced } from '../hooks/useReplacedTracks'
import { useSettled } from '../hooks/useSettled'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useStableCallback } from '../hooks/useStableCallback'
import {
  cueDropInputQuery,
  cueWaveFineQuery,
  gridAuditQuery,
  gridFitQuery,
  queuedCuesQuery,
  trackCuesQuery,
  useAuditionLead,
  useCueProfile,
  useCueWaveDetail,
  useCueWaveFine,
  useGridAudit,
  useGridFit,
  useQueuedCues,
  useSurcoGrid,
  useTrackCues,
} from '../hooks/useTrackCues'
import { waveformOptions } from '../hooks/useWaveform'
import { useActionLine } from '../lib/actionLine'
import { nextStepAt, queueUndo } from '../lib/actionUndo'
import { askToApply } from '../lib/appliesLater'
import { askTraktorCanSave } from '../lib/askTraktorCanSave'
import {
  forgetUndoneAutoSavedGrid,
  keepAutoSavedGrid,
  redoAutoSavedGrid,
  savingOverAutoSavedGrid,
  undoAutoSavedGrid,
  useAutoSavedGrid,
} from '../lib/autoSavedGrid'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import type { CueActions } from '../lib/commands'
import { mapWithConcurrency } from '../lib/concurrency'
import { type DetailSource, detailSourceOf } from '../lib/cueDetail'
import { forgetStaleDrafts } from '../lib/cueDrafts'
import { type CueKey, cueKeyAction } from '../lib/cueKeys'
import {
  adjacentCall,
  barsToNextCall,
  callAt,
  cueClock,
  DEFAULT_ZOOM_BARS,
  detailWindow,
  jumpBeats,
  type Playhead,
  playheadStore,
  wholeBars,
  zoomStep,
} from '../lib/cuePlayhead'
import { CUE_PROGRAMS, cueProgramOf, programsOfSave, storedBy } from '../lib/cuePrograms'
import { expectCueSave, forgetCueSave, onCueSaveEchoed } from '../lib/cueSaveEcho'
import {
  autoMarkAnswered,
  autoMarkOf,
  autoToldOn,
  cueDraftKey,
  cueSessionGeneration,
  draftsToSave,
  forgetAutoMark,
  forgetDraft,
  forgetDrafts,
  type GridBefore,
  type GridReplaced,
  keepAutoGridPressed,
  keepAutoMark,
  keepAutoMarkAnswered,
  keepAutoSaveTried,
  keepAutoTold,
  keepCueSaveRefused,
  keepDraft,
  keepPlayhead,
  keepQueueRefused,
  keepSavingAll,
  keptAutoGridPressed,
  keptDraftKey,
  keptDraftOn,
  keptDrafts,
  keptOnSurcoGrid,
  keptPlayhead,
  keptRelocated,
  savingAllNow,
  settleCueFocus,
  unsavedCueTracks,
  useCueFocus,
  useCueSaveRefused,
  useQueueRefused,
  useSavingAll,
  useUnsavedCueTracks,
} from '../lib/cueSession'
import { markNewSteps, markOfStep, markStep } from '../lib/cueStepMarks'
import { recordCueEdits } from '../lib/cueTasteEdits'
import { planTwins, type TwinPlan, twinPlansOf, twinSettingsOf } from '../lib/cueTwins'
import {
  autoSaveIsLast,
  autoSaveIsNext,
  type CueUndo,
  redoLastStep,
  showDraftSteps,
  type TagUndo,
  undoLastStep,
} from '../lib/cueUndo'
import { signedWhole } from '../lib/duration'
import { FLOAT_SURFACE, MENU_SURFACE } from '../lib/floatSurface'
import {
  focusPending,
  giveFocusBack,
  holdFocus,
  releaseHeldFocus,
  subscribeFocusHold,
  takeHeldFocus,
} from '../lib/focusHold'
import { forgetGridReviews } from '../lib/forgetGridReviews'
import {
  editorFitOf,
  type GridAdjustResult,
  judgeAuto,
  leftForTempo,
  READ_BACK_MS,
  splitsOneTempo,
  storesTheSame,
  worstMsOf,
} from '../lib/gridAdjust'
import { auditCheckOf } from '../lib/gridAuditCheck'
import { gridBeforeShown } from '../lib/gridBeforeShown'
import { gridRefIn } from '../lib/gridCollection'
import { nextGridGesture, pendingShiftMs, springStep } from '../lib/gridDrag'
import { gridGate } from '../lib/gridGate'
import { gridMoveMs, gridResultView } from '../lib/gridResultView'
import {
  isAdjusted,
  leftAnew,
  putGridBack,
  rejudgeAside,
  retireIfChanged,
  reviewGrid,
  surcoSavesGrid,
} from '../lib/gridReviewActions'
import { markHandGrids } from '../lib/handGrid'
import { hearQueueAnswer, type QueueAnswer } from '../lib/hearQueueAnswer'
import { barKeyOf, barMenuOpen, ownsKeystroke } from '../lib/keymap'
import { ignoreDisabledClick, menuItems, menuStep } from '../lib/menuStep'
import { fastDurationMs, prefersReducedMotion, standardEasing } from '../lib/motion'
import { formatFixed } from '../lib/numberFormat'
import { handOverSavedCues, type SavedCues } from '../lib/phraseCountBatch'
import { isMacOS } from '../lib/platform'
import { cueRefusalsQuery, forgetCoveredRefusals, refuseProposal } from '../lib/proposalRefusals'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { nextToPrefetch, prefetchWhenIdle } from '../lib/reviewPrefetch'
import {
  dispatchRun,
  judgingPointMs,
  keepRunSaving,
  keepRunZoom,
  proposalToJudge,
  type ReviewStep,
  type RunKey,
  reviewRunNow,
  runKeyOf,
  runSavingNow,
  runSummary,
  runZoomOf,
  useReviewRun,
  useRunSaving,
} from '../lib/reviewRun'
import { undoLastDecision } from '../lib/reviewRunActions'
import { cueLetter } from '../lib/rowCues'
import { readsOtherAudio, surcoLeavesAlone } from '../lib/saveCueDrafts'
import { saveEntered } from '../lib/saveEntered'
import { queuedAsLeft, saveTaken } from '../lib/saveTaken'
import { useAppSettings } from '../lib/settingsContext'
import { answerRelocated, reviewShiftedAudio } from '../lib/shiftedAudioHeld'
import { formatShortcut } from '../lib/shortcuts'
import { claimKeys } from '../lib/spaceClaim'
import { replacedEntryOf, savedReviews, shiftShownIn } from '../lib/toReview'
import { keepUnanswered, unansweredSave } from '../lib/unansweredSaves'
import { AnalysisShiftNotice, type AnalysisShiftState } from './AnalysisShiftNotice'
import { CueDeck, CueMoves, CuePlayButton, DeckDivider } from './CueDeck'
import { CueGridControls } from './CueGridControls'
import { CueGridStrip } from './CueGridStrip'
import { CueOffGridBar } from './CueOffGridBar'
import { CuePalette } from './CuePalette'
import { CuePhraseBand } from './CuePhraseBand'
import { CuesSkeleton, STRIP_ROW_HEIGHT } from './CuesSkeleton'
import { CueWave } from './CueWave'
import { CueWaveDetail, CueZoom } from './CueWaveDetail'
import { flowOption } from './FlowRow'
import { AUTO_BOX, FLOW_LINE, FLOW_PICKER_ROOM, flowPair, flowPickerWhole } from './flowPickerRoom'
import { GridFitControl } from './GridFitControl'
import { GridReviewBadge } from './GridReviewBadge'
import { GridReviewNotice, type GridReviewProps } from './GridReviewNotice'
import { MaximizedBarSlot } from './MaximizedBarSlot'
import { ReplacedNotice, ReplacedPill, ReplacedReason } from './ReplacedPill'
import { ReviewedButton } from './ReplacedReview'
import {
  ReviewRunBar,
  ReviewRunEnd,
  ReviewRunHeader,
  runProgress,
  useRunAdvance,
} from './ReviewRun'
import { SectionBody } from './SectionBody'
import { MAXIMIZED_TITLE_ID, SectionHeader } from './SectionHeader'
import { SECTION_ROOT, SectionStrip } from './SectionStrip'
import { Select } from './Select'
import { SPLIT_ITEM, SPLIT_MENU, SPLIT_MENU_DOWN, useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'
import { TrackHeading, type TrackInfo } from './TrackHeading'

const SAVE_MODES: CueSaveThen[] = ['stay', 'next']

// programPath is the file the program's row names: a Tracks item that converted into it
// still has its own path, and To review only knows the program's file.
interface CueTarget {
  contentId: string
  path: string
  label: string
  programPath?: string
}

const ignore = () => {}

// Built here and not inline in the component: the query cache keeps a query's function for
// the whole session (the running one is keyed by track), and a function made inside the
// component would keep that whole render, the editor's and App's behind it, in memory.
const askCollectionInUse = (nmlPath: string) => () => window.api.traktorCollectionInUse(nmlPath)
const askRunning = (program: DjProgram) => () => window.api.dj.running(program)

const REKORDBOX_COPY = {
  save: 'editor.cues.save',
  unanalysed: 'editor.cues.unanalysed',
  unreadable: 'editor.cues.unreadable',
  queuedStale: 'editor.cues.queuedStale',
  saveFailed: 'editor.cues.saveFailed',
  autoUnanalysed: 'editor.cues.auto.unanalysed',
}

const ENGINE_COPY: typeof REKORDBOX_COPY = {
  save: 'editor.cues.engine.save',
  unanalysed: 'editor.cues.engine.unanalysed',
  unreadable: 'editor.cues.engine.unreadable',
  queuedStale: 'editor.cues.engine.queuedStale',
  saveFailed: 'editor.cues.engine.saveFailed',
  autoUnanalysed: 'editor.cues.engine.autoUnreadable',
}

function ProvisionalMark({
  bpm,
  place = false,
}: {
  bpm?: number
  // Unseen while Surco measures, so the chip lands in a place the header already gave it.
  place?: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  return (
    <span
      data-testid={place ? 'cues-provisional-place' : 'cues-provisional'}
      aria-hidden={place || undefined}
      className={`shrink-0 whitespace-nowrap rounded-full border border-[var(--color-line-strong)] px-2 text-label text-fg-dim ${place ? 'invisible' : ''}`}
    >
      {bpm === undefined
        ? tr('editor.cues.provisional.tag')
        : tr('editor.cues.provisional.chip', { bpm: formatFixed(bpm, 2, i18n.language) })}
    </span>
  )
}

const TRAKTOR_COPY: typeof REKORDBOX_COPY = {
  save: 'editor.cues.traktor.save',
  unanalysed: 'editor.cues.traktor.unanalysed',
  unreadable: 'editor.cues.traktor.unreadable',
  queuedStale: 'editor.cues.traktor.queuedStale',
  saveFailed: 'editor.cues.traktor.saveFailed',
  autoUnanalysed: 'editor.cues.traktor.autoUnreadable',
}

const SERATO_COPY: typeof REKORDBOX_COPY = {
  save: 'editor.cues.serato.save',
  unanalysed: 'editor.cues.serato.unanalysed',
  unreadable: 'editor.cues.serato.unreadable',
  queuedStale: 'editor.cues.serato.queuedStale',
  saveFailed: 'editor.cues.serato.saveFailed',
  autoUnanalysed: 'editor.cues.serato.autoUnreadable',
}

const VIRTUALDJ_COPY: typeof REKORDBOX_COPY = {
  save: 'editor.cues.virtualdj.save',
  unanalysed: 'editor.cues.virtualdj.unanalysed',
  unreadable: 'editor.cues.virtualdj.unreadable',
  queuedStale: 'editor.cues.virtualdj.queuedStale',
  saveFailed: 'editor.cues.virtualdj.saveFailed',
  autoUnanalysed: 'editor.cues.virtualdj.autoUnreadable',
}

const COPY: Record<DjProgram, typeof REKORDBOX_COPY> = {
  rekordbox: REKORDBOX_COPY,
  traktor: TRAKTOR_COPY,
  engine: ENGINE_COPY,
  serato: SERATO_COPY,
  virtualdj: VIRTUALDJ_COPY,
}

const copyOf = (contentId: string) => COPY[programOf(contentId)]

export function saveAllKey(unsaved: ReadonlySet<string>): string {
  const programs = new Set([...unsaved].map(programOf))
  if (programs.size === 0) return CUE_PROGRAMS.rekordbox.saveAllKey
  if (programs.size === 1) return CUE_PROGRAMS[[...programs][0]].saveAllKey
  const rekordboxAndEngine =
    programs.size === 2 && programs.has('rekordbox') && programs.has('engine')
  return rekordboxAndEngine ? 'editor.cues.saveAllBoth' : 'editor.cues.saveAllMixed'
}

const HIDDEN_SECTION_KEYS: Parameters<typeof claimKeys>[0] = {
  'trim-start-back': ignore,
  'trim-start-forward': ignore,
  'trim-start-audition': ignore,
  'trim-start-clear': ignore,
  'trim-end-back': ignore,
  'trim-end-forward': ignore,
  'trim-end-audition': ignore,
  'trim-end-clear': ignore,
  'trim-apply': ignore,
  'trim-start-zoom-in': ignore,
  'trim-start-zoom-out': ignore,
  'trim-end-zoom-in': ignore,
  'trim-end-zoom-out': ignore,
  'section-next': ignore,
  'section-prev': ignore,
  remove: ignore,
  'process-current': ignore,
  'clear-meta': ignore,
  'process-all': ignore,
  'derive-tags': ignore,
}

// At full window the actions hold the room of their widest state, also while the track is still
// being read: a cue marked, or the grid Accept lays as a draft while it saves, moves nothing
// beside them. There unsaved work is the folded header's dot and Discard its icon, each a box of
// one size in every language, so Save is the only word the room holds: in German their words held
// 487 px, and at 1080 px cut a review's reason to 154 px and a title to 47.
function ActionsRoom({
  contentId,
  children,
}: {
  contentId: string
  children: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div className="grid shrink-0 justify-items-end">
      <div
        data-testid="cues-actions-sizer"
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 flex items-center gap-1 whitespace-nowrap text-xs"
      >
        <span className="h-1.5 w-1.5 shrink-0" />
        <span className="h-8 w-8 shrink-0" />
        <span className="h-8 w-8 shrink-0" />
        <span className="ml-1 flex items-center font-semibold">
          <span className="px-3">{tr(copyOf(contentId).save)}</span>
          <span className="flex pr-2 pl-1.5">
            <span className="h-3 w-3" />
          </span>
        </span>
      </div>
      <div className="col-start-1 row-start-1">{children}</div>
    </div>
  )
}

// The folded header's Saved and Unsaved as the list marks a track with unsaved cues and Auto
// its reason: a dot, over the title's corner. In the row, before the flow and Auto, their words
// pushed those buttons along and wrapped them under the pointer that had just pressed one;
// after them they dropped onto a line of their own and the header grew.
function HeaderSaveMark({
  unsaved,
  saved,
}: {
  unsaved: boolean
  saved: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <span data-testid="cues-save-mark" role="status" className="flex">
      {unsaved ? (
        <span
          data-testid="cues-unsaved"
          className="h-1.5 w-1.5 rounded-full bg-[var(--color-warn)]"
        >
          <span className="sr-only">{tr('editor.cues.unsaved')}</span>
          <Tooltip label={tr('editor.cues.unsaved')} align="end" scope="dot" />
        </span>
      ) : (
        saved && (
          <span data-testid="cues-saved" className="h-1.5 w-1.5 rounded-full bg-good">
            <span className="sr-only">{tr('editor.cues.saved')}</span>
          </span>
        )
      )}
    </span>
  )
}

const SAVED_FEEDBACK_MS = 2000
// A DJ stepping through tracks in full screen passes most of them in a moment; in a program
// that reads audio, proposing on its own at once would queue a decode for every track passed.
const AUTO_MARK_SETTLE_MS = 400
// The full-screen slot over the overview holds its height whatever bar shows in it, so a bar
// arriving or leaving never moves the waves; its bars share one line no taller than this.
const NOTICES_HEIGHT = '36px'
const GRID_SETTLE_MS = 250
// Said on Auto when it lays a split and does not save it, so the DJ knows why it waits.
const SPLIT: GridAdjustResult = { kind: 'review', reason: { kind: 'split' } }
// Below this a line is on its kick for any ear, and the jump has nothing to move or to undo.
const JUMP_MIN_MS = 0.05
// A frame that lasted longer (tab in the background, a stall) is stepped as 50 ms so the line
// does not leap across the distance in one frame.
const MAX_JUMP_FRAME_S = 0.05
// A save waits for the hand-over of the one before it, whichever editor started it: the editor
// mounted anew on folding or opening full screen knows nothing of a Save all still handing
// over, and its own save handed over first, so the older counts landed after it.
let handingOver: Promise<void> = Promise.resolve()
const CHECKS_AT_ONCE = 4
// What a track of a quick review was judged to, by run and track. A save through the program's
// queue mounts the editor anew, and judged again there, the grid already laid would be judged:
// a save the queue could not write would turn into a verdict on the proposal itself.
type ReviewJudged = {
  key: string
  was: EditableGrid | null
  cues: CueDraft['cues']
  beats: GridReplaced['beats']
  proposal: { grid: EditableGrid; verdict: GridAdjustResult & { kind: 'adjusted' } } | null
}
const reviewJudgedKept = new Map<string, ReviewJudged>()
// The tracks of a run whose wave was already opened where it can be judged: one the DJ comes
// back to opens where they left it.
const reviewPlaced = new Set<string>()
const ofRun = (key: string) => key.split('|')[0]
function keepReviewJudged(judged: ReviewJudged): void {
  for (const key of reviewJudgedKept.keys())
    if (ofRun(key) !== ofRun(judged.key)) reviewJudgedKept.delete(key)
  reviewJudgedKept.set(judged.key, judged)
}
// A hearing the run dropped as it moved past a track is no answer about that track: its reads
// go back to never asked, so the track is heard and judged again when the DJ comes back, and a
// judgement under way when it was dropped is not kept.
const hearingsDropped = new Map<string, number>()
function dropHearings(client: QueryClient, contentId: string, path: string): void {
  hearingsDropped.set(contentId, (hearingsDropped.get(contentId) ?? 0) + 1)
  void client.cancelQueries({ queryKey: gridFitQuery(contentId).queryKey })
  void client.cancelQueries({ queryKey: ['grid-audit', contentId] })
  void window.api.cues.stopHearing(path)
}
// The track of a run last on screen. The app mounts the whole editor anew for each track, so
// the one arriving learns here where it comes from; a mount on the same track (the full screen
// opened again) is no arrival.
let runShown: { run: number; contentId: string } | null = null
function placeReviewed(key: string): boolean {
  if (reviewPlaced.has(key)) return false
  for (const was of reviewPlaced) if (ofRun(was) !== ofRun(key)) reviewPlaced.delete(was)
  reviewPlaced.add(key)
  return true
}

// A grid of the quick review that went back and could not be listed again. In the bar: the mark
// beside Undo tells of what did not go back.
function useSayNotBackInReview(): (name: string) => void {
  const { t: tr } = useTranslation()
  const line = useActionLine()
  return (name) =>
    void line.arrive({
      text: tr('notices.notBackInReview', { name }),
      tone: 'warn',
      testid: 'app-notice',
    })
}

function useCueSaveEcho(cue: { contentId: string; path: string }): {
  saved: boolean
  expectSave: (reqs: { contentId: string; path: string }[]) => void
  forgetSaves: () => void
} {
  const program = programOf(cue.contentId)
  const [savedPath, setSavedPath] = useState<string | null>(null)
  const sent = useRef<{ program: DjProgram; path: string }[]>([])
  const forgetSaves = useCallback(() => {
    for (const { program: sentTo, path } of sent.current) forgetCueSave(sentTo, [path])
    sent.current = []
  }, [])
  const expectSave = useCallback((reqs: { contentId: string; path: string }[]) => {
    for (const req of reqs) {
      const sentTo = programOf(req.contentId)
      expectCueSave(sentTo, [req.path])
      sent.current.push({ program: sentTo, path: req.path })
    }
  }, [])
  // biome-ignore lint/correctness/useExhaustiveDependencies: leaving a track is what ends the editor's answer for the saves it sent from it.
  useEffect(() => forgetSaves, [cue.contentId, forgetSaves])
  useEffect(
    () =>
      onCueSaveEchoed((landedIn, paths) => {
        if (landedIn === program && paths.includes(cue.path)) setSavedPath(cue.path)
      }),
    [program, cue.path],
  )
  useEffect(() => {
    if (savedPath === null) return
    const timer = setTimeout(() => setSavedPath(null), SAVED_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [savedPath])
  return { saved: savedPath === cue.path, expectSave, forgetSaves }
}

const MENU_ITEM =
  'block w-full whitespace-nowrap rounded px-3 py-1 text-left hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent'

function CueKeys({
  jumpBars,
  onClose,
}: {
  jumpBars: number
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
      onClose()
    }
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open, onClose])
  const mac = isMacOS()
  const shift = formatShortcut(['shift'], mac)
  const alt = formatShortcut(['alt'], mac)
  const keys: [string, string][] = [
    [tr('editor.cues.keys.space'), tr('editor.cues.keys.play')],
    ['← →', tr('editor.cues.keys.jump', { count: jumpBars })],
    [`${shift}← ${shift}→`, tr('editor.cues.keys.beat')],
    ['C', tr('editor.cues.keys.centre')],
    ['M', tr('editor.cues.keys.memory')],
    ['1…8', tr('editor.cues.keys.hot')],
    [formatShortcut(['enter'], mac), tr('editor.cues.keys.enter')],
    [formatShortcut(['backspace'], mac), tr('editor.cues.keys.remove')],
    [formatShortcut(['mod', 'z'], mac), tr('editor.cues.keys.undo')],
    [formatShortcut(['mod', 'shift', 'z'], mac), tr('editor.cues.keys.redo')],
    [formatShortcut(['mod', 's'], mac), tr('editor.cues.keys.save')],
    [`${alt}← ${alt}→`, tr('editor.cues.keys.grid')],
    [`G ${shift}G`, tr('editor.cues.keys.pin')],
    ['+ −', tr('editor.cues.keys.zoom')],
    ['Esc', tr('editor.cues.keys.esc')],
  ]
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        data-testid="cues-keys"
        aria-label={tr('editor.cues.keys.button')}
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          if (open) onClose()
          setOpen(!open)
        }}
        className="press flex h-8 w-8 items-center justify-center rounded-lg text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
      >
        <Keyboard className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
        <ul
          data-testid="cues-legend"
          data-bare={keyed}
          aria-label={tr('editor.cues.keys.label')}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 z-30 mt-1 grid w-max origin-top-right grid-cols-2 gap-x-5 gap-y-1.5 p-3 text-xs text-fg-dim`}
        >
          {keys.map(([chord, what]) => (
            <li key={chord} className="flex items-center gap-1.5">
              <kbd className="rounded border border-b-2 border-[var(--color-line-strong)] px-1.5 font-mono text-label text-fg">
                {chord}
              </kbd>
              {what}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Where saving also places the flow: one line per other program holding the same file,
// with what it gets there, and the programs where the DJ left work unsaved, kept as it is.
function TwinRows({
  plans,
  onOverwrite,
  bare = false,
}: {
  plans: TwinPlan[]
  onOverwrite: (contentId: string) => void
  bare?: boolean
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  if (plans.length === 0) return null
  return (
    <section
      data-testid="cues-twins"
      aria-label={tr('editor.cues.twins.title')}
      className={`text-xs ${bare ? 'px-3 py-2.5' : 'mt-3 shrink-0 rounded-lg border border-[var(--color-line)] px-3 py-2.5'}`}
    >
      <p className="text-fg-dim">{tr('editor.cues.twins.title')}</p>
      <ul className="mt-2 grid gap-1.5">
        {plans.map((plan) => {
          const name = LIBRARY_NAME[plan.library]
          if (plan.status === 'unsaved')
            return (
              <li
                key={plan.contentId}
                data-testid={`cues-twin-${plan.library}-unsaved`}
                className="flex items-start gap-2"
              >
                <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-warn" aria-hidden="true" />
                <span className="w-20 shrink-0 text-fg">{name}</span>
                <span className="grid gap-1 text-fg-muted">
                  <span>{tr('editor.cues.twins.unsaved', { program: name })}</span>
                  <button
                    type="button"
                    data-testid={`cues-twin-${plan.library}-overwrite`}
                    onClick={() => onOverwrite(plan.contentId)}
                    className="press justify-self-start text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
                  >
                    {tr('editor.cues.twins.overwrite')}
                  </button>
                </span>
              </li>
            )
          if (plan.status === 'full')
            return (
              <li
                key={plan.contentId}
                data-testid={`cues-twin-${plan.library}-full`}
                className="flex items-start gap-2"
              >
                <CircleAlert className="mt-px h-3.5 w-3.5 shrink-0 text-warn" aria-hidden="true" />
                <span className="w-20 shrink-0 text-fg">{name}</span>
                <span className="text-fg-muted">
                  {tr('editor.cues.twins.full', { count: plan.left })}
                </span>
              </li>
            )
          const hot = tr('editor.cues.twins.hot', { count: plan.hot })
          return (
            <li
              key={plan.contentId}
              data-testid={`cues-twin-${plan.library}`}
              className="flex items-center gap-2"
            >
              <Check
                className="h-3.5 w-3.5 shrink-0 text-good"
                strokeWidth={3}
                aria-hidden="true"
              />
              <span className="w-20 shrink-0 text-fg">{name}</span>
              <span className="text-fg-dim">
                {plan.calls > 0
                  ? tr('editor.cues.twins.both', {
                      hot,
                      calls: tr('editor.cues.twins.calls', { count: plan.calls }),
                    })
                  : hot}
                {plan.left > 0 && (
                  <span data-testid={`cues-twin-${plan.library}-left`} className="text-warn">
                    {' · '}
                    {tr('editor.cues.twins.left', { count: plan.left })}
                  </span>
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// Full screen the twins sit in the fixed line of notices as a chip naming the programs, and
// their detail opens under it on demand: under the wave they took its height after the first
// change, and over it they hid its foot and its clicks.
function TwinChip({
  plans,
  onOverwrite,
}: {
  plans: TwinPlan[]
  onOverwrite: (contentId: string) => void
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    // The maximized section closes on Escape from a window listener, so the key is kept
    // from it while the detail is open.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setOpen(false)
    }
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])
  if (plans.length === 0) return null
  const warn = plans.some((p) => p.status !== 'planned' || p.left > 0)
  return (
    <div ref={ref} className="relative order-last shrink-0">
      <button
        type="button"
        data-testid="cues-twins-chip"
        aria-label={tr('editor.cues.twins.title')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="press flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md bg-[var(--color-line)] px-2.5 text-xs text-fg-dim hover:text-fg aria-expanded:text-fg"
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${warn ? 'bg-warn' : 'bg-good'}`}
        />
        {[...new Set(plans.map((p) => LIBRARY_NAME[p.library]))].join(' · ')}
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <div
          data-testid="cues-twins-menu"
          data-bare={keyed}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 z-30 mt-1 w-80 origin-top-right`}
        >
          <TwinRows plans={plans} onOverwrite={onOverwrite} bare />
        </div>
      )}
    </div>
  )
}

export function AtHead<T>({
  head,
  of,
  children,
}: {
  head: Playhead
  of: (ms: number) => T
  children: (at: T) => React.ReactNode
}): React.JSX.Element {
  const at = useSyncExternalStore(head.subscribe, () => of(head.get()))
  return <>{children(at)}</>
}

// The written beats before the first held one are the fit's first line before 0:00, which
// neither Traktor nor Engine keeps.
const READ_BACK_TAIL_BEATS = 2
function holdsTheBeats(held: number[], beats: number[]): boolean {
  if (held.length === 0) return false
  const laid = beats.filter((ms) => ms > held[0] - READ_BACK_MS)
  return (
    Math.abs(held.length - laid.length) <= READ_BACK_TAIL_BEATS &&
    held.every((ms, i) => i >= laid.length || Math.abs(laid[i] - ms) <= READ_BACK_MS)
  )
}

function Editing({
  read,
  programMs,
  queued,
  cue,
  draftKey,
  maximized,
  track,
  head,
  onPlayhead,
  audition,
  onJumpBars,
  onQuantize,
  onGridMagnet,
  onFlow,
  onDiscard,
  onRestore,
  headerSlot,
  asideSlot,
  saveEcho,
  provisional,
  ownWords,
  replaced,
  gridReview,
  notReviewed,
  onNotReviewed,
  conversionKept,
  onConversionKept,
  onReviewTried,
  otherAudioBack,
  lengthPending = false,
  actionsRef,
  saveThen,
  onSaveThen,
  onStepTrack,
  onSaved,
  handoff,
  saveRefused,
  onSaveRefused,
  onSaveTried,
  onRunHeard,
  beforeShown,
  cueUndo,
  tagUndo,
}: {
  read: TrackCues
  queued: QueuedCues | null
  cue: CueTarget
  draftKey: string
  maximized: boolean
  track?: TrackInfo
  head: Playhead
  onPlayhead: (ms: number) => void
  audition: CueAudition
  onJumpBars?: (bars: CueJumpBars) => void
  onQuantize?: (unit: CueQuantize) => void
  onGridMagnet?: (on: boolean) => void
  onFlow?: (id: string) => void
  onDiscard: () => void
  onRestore: () => void
  headerSlot: HTMLElement | null
  // Beside the folded header's title: where the folded editor tells what To review holds.
  asideSlot: HTMLElement | null
  saveEcho: ReturnType<typeof useCueSaveEcho>
  // The length the program read, which names the track for a ✕ wherever one is looked up: the
  // editor may show the file's own length instead.
  programMs: number
  provisional?: SurcoGrid
  // Surco's own overview of the file, for a track whose program analysed another audio.
  ownWords?: Uint16Array | null
  replaced?: ToReviewEntry
  gridReview?: GridReviewEntry
  // The Reviewed or the Leave of this track did not go through.
  notReviewed: string | null
  onNotReviewed: () => void
  conversionKept: string | null
  onConversionKept: () => void
  onReviewTried: () => void
  // A grid Surco saved inside the analysis of another audio, which can still be put back.
  otherAudioBack?: GridReviewEntry
  // Surco is reading the file the program analysed, whose length tells whether that analysis
  // is of this audio: Auto, Accept and Save wait for it as they wait on any reading.
  lengthPending?: boolean
  actionsRef?: { current: CueActions | null }
  saveThen: CueSaveThen
  onSaveThen?: (mode: CueSaveThen) => void
  onStepTrack?: () => void
  // The track of a quick review on screen, once nothing of it is being heard any more.
  onRunHeard?: (contentId: string | null) => void
  onSaved?: (saved: SavedCues[]) => void
  handoff: ReturnType<typeof useSkeletonHandoff>
  saveRefused: boolean
  onSaveRefused: (contentId: string) => void
  onSaveTried: () => void
  beforeShown: ReturnType<typeof gridBeforeShown>
  cueUndo: CueUndo
  tagUndo?: TagUndo
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const line = useActionLine()
  const sayNotBackInReview = useSayNotBackInReview()
  const settings = useAppSettings()
  const flows = settings.cueFlows
  const active = activeCueFlow(settings)
  const quantize: CueQuantize = provisional ? 'beat' : quantizeOf(read, settings.cueQuantize)
  // The program analysed another audio: its wave is not of this file.
  const coarse = analysedOtherAudio(read)
  const programBeats = useMemo(() => read.grid.map((b) => b.ms), [read.grid])
  const programGrid = useMemo(
    () => (provisional ? null : editableGridOf(read.grid)),
    [read, provisional],
  )
  const ctxRef = useRef<DraftContext | null>(null)
  const inRekordbox = useMemo(
    () => read.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
    [read],
  )
  const fresh = queued !== null && queued.fingerprint === read.fingerprint
  const baseline = fresh ? queued.wanted : inRekordbox
  const [state, stepDraft] = useReducer(
    (s: CueDraft, a: DraftAction) => reduceDraft(s, a, ctxRef.current as DraftContext),
    undefined,
    () =>
      keptDraftOn(cue.contentId, read, queued) ?? {
        ...startDraft(
          baseline,
          active.id,
          read.cues.filter((c) => c.loop).map((c) => c.id),
          (fresh && queuedGridOf(queued)) || programGrid,
          fresh && queued.grid
            ? (queued.gridFingerprint ?? read.gridFingerprint)
            : read.gridFingerprint,
          programGrid,
        ),
        ...(fresh && queued.relocated ? { relocated: queued.relocated } : {}),
      },
  )
  // Cues found or saved here would sit on the grid and phrases of another audio, unless the
  // draft was relocated onto today's: then they are on the file that plays.
  const otherAudio = coarse && state.relocated === undefined
  const gridJump = useRef<{ frame: number; stopped: boolean; target: DraftAction } | null>(null)
  const [jumpTarget, setJumpTarget] = useState<DraftAction | null>(null)
  const stopGridJump = useCallback(() => {
    if (!gridJump.current) return
    gridJump.current.stopped = true
    cancelAnimationFrame(gridJump.current.frame)
    gridJump.current = null
    setJumpTarget(null)
  }, [])
  useLayoutEffect(() => {
    markNewSteps(state.past)
    markNewSteps(state.future)
    showDraftSteps(cueUndo, state.past, state.future)
  }, [cueUndo, state.past, state.future])
  const jumping = useRef(false)
  // Anything the DJ does besides the jump itself (a button, a key, undo, a cue) leaves the
  // grid where it is, so the animation never drags it back to the kick over their action.
  const dispatch = useCallback(
    (action: DraftAction) => {
      // The program's cues are of another audio: no step may move, add or pick one here, but
      // the one that moves them all onto today's.
      if (otherAudio && action.type !== 'relocate') return
      if (!jumping.current) stopGridJump()
      stepDraft(action)
    },
    [stopGridJump, otherAudio],
  )
  // Leaving the editor mid jump lands it on the kick the DJ asked for, as a save does, so the
  // kept draft never holds a grid part way that a later Save all would write.
  const landGridJump = useRef<() => CueDraft | undefined>(() => undefined)
  const leavingBeforeVerdict = useRef<(left: CueDraft) => void>(() => {})
  useEffect(
    () => () => {
      const left = landGridJump.current()
      if (left) leavingBeforeVerdict.current(left)
    },
    [],
  )
  const grid = useMemo(() => beatsOfDraft(state, read), [state, read])
  const ctx = useMemo(
    () => ({
      beats: grid.map((b) => b.ms),
      snapTo: quantizePoints(grid, quantize),
      strong: read.strong,
      phrases: read.phrases,
      soundFromMs: read.soundFromMs,
      soundToMs: read.soundToMs,
      flows,
      lettersByTime: settings.cueLettersByTime,
      slots: cueProgramOf(cue.contentId).slots,
    }),
    [grid, read, flows, quantize, settings.cueLettersByTime, cue.contentId],
  )
  ctxRef.current = ctx
  // A draft set on Surco's grid stays on it when rekordbox analyses the track meanwhile, so
  // its save still asks main to move the cues onto rekordbox's beats.
  const [onSurcoGrid] = useState(
    () =>
      provisional !== undefined ||
      (keptDraftOn(cue.contentId, read, queued) !== undefined && keptOnSurcoGrid(cue.contentId)),
  )
  const rekordboxGrid = programOf(cue.contentId) === 'rekordbox'
  const reviewRun = useReviewRun()
  const runAt = reviewRun?.queue[reviewRun.at]
  const reviewing = maximized && runAt?.contentId === cue.contentId ? runAt : null
  const reviewKey = reviewing && reviewRun ? `${reviewRun.id}|${reviewing.contentId}` : null
  const reviewDecided = reviewing ? reviewRun?.decided[reviewing.contentId] : undefined
  const runSaving = useRunSaving(reviewKey)
  // While a run lasts the full editor is its screen, also on its way from one track to the next.
  const runOn = maximized && reviewRun !== null
  const runEnd = runOn && reviewRun !== null && reviewRun.at >= reviewRun.queue.length
  const replacedShift = replaced ? shiftShownIn(replaced, programOf(cue.contentId)) : null
  const gate = gridGate({
    contentId: cue.contentId,
    read: {
      analysed: provisional === undefined,
      clockLeadMs: read.clockLeadMs,
      analysisMs: read.analysisMs,
      fileMs: read.fileMs,
      severalGridMarkers: read.severalGridMarkers,
    },
    grid: state.grid,
    onSurcoGrid,
    relocated: state.relocated !== undefined,
  })
  const gridOff =
    gate === null ? null : tr(gate, { program: LIBRARY_NAME[programOf(cue.contentId)] })
  const fitRead = useQuery({ ...gridFitQuery(cue.contentId), enabled: false })
  const fitting = fitRead.isFetching
  const noKicks = fitRead.status !== 'pending' && !fitting && !fitRead.data
  const live = useMemo(() => ({ beats: ctx.beats, grid: state.grid }), [ctx.beats, state.grid])
  const settledGrid = useSettled(live, GRID_SETTLE_MS)
  const settledBeats = settledGrid.beats
  const auditing = useQuery({
    ...gridAuditQuery(cue.contentId, settledBeats),
    enabled: false,
  }).isFetching
  const measuring = gridOff === null
  const { audit, stale: auditStale } = useGridAudit(
    cue.contentId,
    settledBeats,
    measuring && state.grid !== null,
  )
  // The audit is nearly always cached by the list's grid check and the fine wave rarely is, so
  // the audit goes first and the offsets show at once; the fine wave waits for its answer, so a
  // file neither has seen is still read off the NAS once at a time.
  const fine = useCueWaveFine(
    cue.contentId,
    maximized && !fitting && !auditing && audit !== undefined,
    maximized,
  )
  const fineReading = useQuery({ ...cueWaveFineQuery(cue.contentId), enabled: false }).isFetching
  // The audit on screen stays the previous one until the new fetch lands, so the shift is
  // measured from the grid that audit was taken on, not from the settled one.
  const [auditGrid, setAuditGrid] = useState(settledGrid.grid)
  if (audit && !auditStale && auditGrid !== settledGrid.grid) setAuditGrid(settledGrid.grid)
  const shiftMs = pendingShiftMs(auditGrid, state.grid)
  const fitAsked = measuring && (state.grid === null || audit !== undefined)
  // Once the program's queue writes, every reading of the track is read again: the fit waits
  // for the fine wave read anew, and meanwhile the one in hand still holds, or the slot said
  // «measuring» between a save and what came of it.
  const gridFit = useGridFit(
    cue.contentId,
    fitAsked && (!maximized || (fine !== undefined && !fineReading)),
    fitAsked && fine !== undefined,
  )
  const fitPending = gridOff === null && (fitting || (auditing && gridFit === null))
  const measuringFit = gridOff === null && gridFit === null && !noKicks
  // The readings settle each half of the beat on the program's lines, except on a grid the grid
  // engine laid across them: read on the program's lines it sits half a beat off, so it is read
  // on its own, as the decision that laid it did.
  const judgedBeats = readsOnOwnLines(state.grid) ? ctx.beats : programBeats
  const gridCheck = useMemo(
    () => (audit ? checkOfAudit(audit, judgedBeats, shiftMs) : null),
    [audit, judgedBeats, shiftMs],
  )
  const offsetsAt = (ms: number) => {
    const here = audit && auditNear(audit, judgedBeats, ms)
    const end = audit && auditNear(audit, judgedBeats, read.durationMs)
    return here && end ? { hereMs: here.gridMs + shiftMs, endMs: end.gridMs + shiftMs } : null
  }
  const tolerance = settings.cueGridTolerance
  // Playing, the strip marks no window as the one under the playhead, which only a seek lands on
  // exactly, and the grid controls show the window, the tempo zone and the anchor under it: each
  // is drawn again when those change, not on every frame.
  const stripAt = (ms: number) => (audition.playing ? -1 : ms)
  const gridControlsAt = (ms: number) => {
    if (!audition.playing || !state.grid) return ms
    const offsets = offsetsAt(ms)
    const zone = zoneAt(state.grid, ms)
    return `${offsets?.hereMs}|${offsets?.endMs}|${zone.bpm}|${zone.anchorMs}|${anchorNear(state.grid, ms)}`
  }
  const needsFix = gridCheck !== null && needsGridFix(gridCheck, tolerance)
  // Pressed, Accept fits the grid before placing the suggestions. A grid the DJ moved by hand is
  // their call, so any hand move unpresses it and Accept no longer fits over their work.
  const [gridPressed, setGridPressed] = useState(
    () => keptAutoGridPressed(cue.contentId, draftKey) ?? true,
  )
  const setGrid = (next: EditableGrid, gesture?: number) => {
    setGridPressed(false)
    dispatch({ type: 'set-grid', grid: next, gesture })
  }
  const keyGesture = useRef<number | null>(null)
  const [dragArmed, setDragArmed] = useState(false)
  const gridDragStart = useRef<{
    grid: EditableGrid
    gesture: number
    depth: number
    pressed: boolean
  } | null>(null)
  const gridDragOn = maximized && gridOff === null && state.grid !== null
  // A drag that goes with no end of its own is cancelled as an Escape cancels it: an Accept
  // waiting for it lets go and its suggestions stay on the bar.
  useEffect(() => {
    if (gridDragOn) return
    landGridJump.current()
    gridDragStart.current = null
    if (acceptAfterDrag.current) {
      acceptAfterDrag.current = null
      acceptingRef.current = false
      setAccepting(false)
    }
    setDragArmed(false)
  }, [gridDragOn])
  const gridDragOf = (grid: EditableGrid) => ({
    armed: dragArmed,
    kickNear:
      gridFit && settings.cueGridMagnet
        ? (ms: number) => detectedBeatNear(gridFit, ms, judgedBeats)
        : undefined,
    // The jump goes to the kicks that were heard, with the magnet on or off.
    kickAt: gridFit ? (ms: number) => detectedBeatNear(gridFit, ms, judgedBeats) : undefined,
    onPress: stopGridJump,
    onJump: (lineMs: number, deltaMs: number) => {
      stopGridJump()
      if (Math.abs(deltaMs) < JUMP_MIN_MS) return
      setGridPressed(false)
      const gesture = nextGridGesture()
      const movedBy = (moved: number): DraftAction => ({
        type: 'set-grid',
        grid: editAt(grid, lineMs, (zone) => shiftGrid(zone, moved)) ?? grid,
        gesture,
      })
      const apply = (moved: number) => {
        jumping.current = true
        try {
          dispatch(movedBy(moved))
        } finally {
          jumping.current = false
        }
      }
      if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        apply(deltaMs)
        return
      }
      const run = { frame: 0, stopped: false, target: movedBy(deltaMs) }
      gridJump.current = run
      setJumpTarget(run.target)
      let spring = { x: 0, v: 0 }
      let last: number | null = null
      const tick = (at: number) => {
        if (run.stopped) return
        const dtS = last === null ? 1 / 60 : Math.min((at - last) / 1000, MAX_JUMP_FRAME_S)
        last = at
        spring = springStep(spring, deltaMs, dtS)
        const arrived = Math.abs(deltaMs - spring.x) < JUMP_MIN_MS && Math.abs(spring.v) < 1
        apply(arrived ? deltaMs : spring.x)
        if (arrived) stopGridJump()
        else run.frame = requestAnimationFrame(tick)
      }
      run.frame = requestAnimationFrame(tick)
    },
    // Every move is applied to the grid as it was when the drag began, so the line follows the
    // mouse exactly and the rounding of one step never piles onto the next.
    onMove: (lineMs: number, deltaMs: number) => {
      const start = gridDragStart.current ?? {
        grid,
        gesture: nextGridGesture(),
        depth: state.past.length,
        pressed: gridPressed,
      }
      gridDragStart.current = start
      setGrid(
        editAt(start.grid, lineMs, (zone) => shiftGrid(zone, deltaMs)) ?? start.grid,
        start.gesture,
      )
    },
    onEnd: (cancelled: boolean) => {
      const start = gridDragStart.current
      gridDragStart.current = null
      const waiting = acceptAfterDrag.current
      acceptAfterDrag.current = null
      if (waiting && cancelled) settleAccept()
      else if (waiting) placeAccepted.current(waiting)
      if (!cancelled || !start) return
      dispatch({ type: 'cancel-grid-gesture', depth: start.depth })
      setGridPressed(start.pressed)
    },
  })
  const [pinned, setPinned] = useState<{ grid: EditableGrid; pins: number[] } | null>(null)
  const pins = pinned && sameGrid(pinned.grid, state.grid) ? pinned.pins : []
  const pin = (exact: boolean) => {
    if (!state.grid || gridOff !== null) return
    const playheadMs = head.get()
    const detected = gridFit ? detectedBeatNear(gridFit, playheadMs, judgedBeats) : playheadMs
    const period = gridFit ? 60000 / gridFit.bpm : 0
    const at = !exact && Math.abs(detected - playheadMs) <= period / 4 ? detected : playheadMs
    if (pins.some((p) => Math.abs(p - at) < 1)) return
    const next = pinGrid(state.grid, pins, at, rekordboxGrid)
    if (!next) return
    setGrid(next)
    setPinned({ grid: next, pins: [...pins, at].sort((a, b) => a - b) })
  }
  const fitGridTo = (next: EditableGrid) => {
    dispatch({
      type: 'fit-grid',
      grid: next,
      beats: gridBeats(next, read.durationMs).map((b) => b.ms),
    })
  }
  // Cuadrar asks to be pressed only where the check taken on opening says what is wrong with the
  // grid, and its slot says it: how many ms off the beats, or another tempo, which it hears with
  // no figure. A grid the check could not measure lit it with nothing beside it, and the press
  // answered there were no beats to measure; one on another tempo has real work for a press.
  const off = needsFix ? (gridCheck?.kind === 'tempo' ? 'tempo' : worstMsOf(gridCheck)) : null
  const asksForAuto = off !== null
  const [menu, setMenu] = useState<{ ms: number; x: number; y: number } | null>(null)
  const [markMenu, setMarkMenu] = useState<{
    key: string
    x: number
    y: number
    palette: boolean
  } | null>(null)
  const settled = settings.activeCueFlow === MANUAL_CUE_FLOW ? MANUAL_CUE_FLOW : active.id
  const [chosen, setChosen] = useState(settled === MANUAL_CUE_FLOW ? MANUAL_CUE_FLOW : state.flowId)
  const manual = chosen === MANUAL_CUE_FLOW
  const shownFlow = flows.some((f) => f.id === chosen) ? chosen : DEFAULT_CUE_FLOW_ID
  const placing = !manual
  const pickMode = (id: string) => {
    setChosen(id)
    if (id !== MANUAL_CUE_FLOW) dispatch({ type: 'use-flow', flowId: id })
    onFlow?.(id)
  }
  const pickOption = (id: string) => {
    pickMode(id)
  }
  const removeOf = (key: string): DraftAction =>
    manual ? { type: 'remove', key } : { type: 'remove-point', key }
  const moveOf = (key: string, ms: number): DraftAction =>
    manual ? { type: 'move', key, ms } : { type: 'move-point', key, ms }
  const [hoverMs, setHoverMs] = useState<number | null>(null)
  useEffect(() => {
    if (!placing) setHoverMs(null)
  }, [placing])
  useEffect(() => {
    if (menu === null) setHoverMs(null)
  }, [menu])
  const { data: rekordboxWords } = useCueWaveDetail(cue.contentId, !provisional && !coarse)
  const words = provisional ? provisional.words : coarse ? ownWords : rekordboxWords
  const { readsAudio, fixedColour, collectionGate, callsNote, runningNote } = cueProgramOf(
    cue.contentId,
  )
  const unsavedSet = useUnsavedCueTracks()
  const unsavedIds = useMemo(() => [...unsavedSet].sort(), [unsavedSet])
  const { data: canSave = true } = useQuery({
    queryKey: ['traktor-can-save', settings.traktorNmlPath],
    queryFn: askTraktorCanSave,
    enabled:
      collectionGate !== null ||
      [...unsavedSet].some((id) => cueProgramOf(id).collectionGate !== null),
  })
  const savable = (contentId: string) =>
    (canSave || cueProgramOf(contentId).collectionGate === null) &&
    !(otherAudio && contentId === cue.contentId)
  const blocked = collectionGate === 'traktor' && !canSave
  const saveOff = blocked || otherAudio
  const saveHeld = saveOff || lengthPending
  const { data: otherCollection = null } = useQuery({
    queryKey: ['traktor-collection-in-use', settings.traktorNmlPath],
    queryFn: askCollectionInUse(settings.traktorNmlPath),
    enabled: collectionGate === 'traktor' && settings.traktorNmlPath !== '',
  })
  const { data: programOpen = false } = useQuery({
    queryKey: [`${programOf(cue.contentId)}-running`, cue.contentId],
    queryFn: askRunning(programOf(cue.contentId)),
    enabled: runningNote !== null,
    staleTime: 0,
    refetchInterval: 5000,
  })
  const [readingAudio, setReadingAudio] = useState(false)
  const [proposed, setProposed] = useState<DropProposal[] | null>(() => {
    const kept = autoMarkOf(cue.contentId)
    return kept?.kind === 'proposed' ? kept.proposals : null
  })
  const [proposedOn, setProposedOn] = useState<EditableGrid | null>(() => {
    const kept = autoMarkOf(cue.contentId)
    return kept?.kind === 'proposed' && kept.grid !== undefined ? kept.grid : state.grid
  })
  const profileRead = useCueProfile()
  const taste = profileRead?.profile?.taste ?? null
  const { data: refusals } = useQuery(cueRefusalsQuery)
  const refused = useMemo(
    () => refusedMsOf(refusals ?? [], cue.contentId, programMs),
    [refusals, cue.contentId, programMs],
  )
  // A ✕ is kept where its suggestion sits on the program's grid, where the batch finds it and a
  // save forgets it: kept on a grid moved by hand, it would be off by the move once that draft
  // is thrown away.
  const onProgramGrid = (from: EditableGrid | null, ms: number) =>
    from && programGrid ? carriedMs(from, programGrid, ms) : ms
  const programBars = useMemo(
    () => (programGrid ? withCutFirstBeat(read.grid) : null),
    [programGrid, read.grid],
  )
  // A track marked because the DJ accepted its suggestions needs no note: they just placed them.
  const [autoNote, setAutoNote] = useState<'none' | 'marked' | 'unanalysed' | null>(() => {
    const kept = autoMarkOf(cue.contentId)
    if (kept?.kind === 'unanalysed' && readsAudio) return 'unanalysed'
    if (kept?.kind === 'marked') return autoMarkAnswered(cue.contentId) ? null : 'marked'
    return kept?.kind === 'none' ? 'none' : null
  })
  const barGrid = useMemo(
    () => (provisional ? withBars(grid, words ?? null) : grid),
    [provisional, grid, words],
  )
  // The suggestions follow a grid moved by hand the way its cues do, so their chips and lines
  // sit where the ghost shows the cues landing and Accept places them there. Worked out from the
  // grid they were found on on each render, an undo or an Escape brings them back with the grid
  // and a drag costs no update of its own.
  const onDraftGrid = useCallback(
    (p: DropProposal): DropProposal => {
      const to = state.grid
      if (!proposedOn || !to || sameGrid(proposedOn, to)) return p
      return { ...p, ms: carriedMs(proposedOn, to, p.ms) }
    },
    [proposedOn, state.grid],
  )
  const carriedProposals = useMemo(() => (proposed ?? []).map(onDraftGrid), [proposed, onDraftGrid])
  // The accepts given here, each with the cues it left. One stands while those cues are on
  // screen or behind it in the history: moving or deleting a placed CALL does not ask again, and
  // undoing the accept itself does.
  const [accepts, setAccepts] = useState<{ given: DropProposal[]; left: DraftCue[] }[]>([])
  const answeredHere = useMemo(() => {
    const standing = accepts.filter(
      ({ left }) => state.cues === left || state.past.some((s) => s.cues === left),
    )
    return new Set(standing.flatMap((a) => a.given))
  }, [accepts, state.cues, state.past])
  const proposals = useMemo(
    () =>
      withoutCallInBar(
        carriedProposals.filter((_, i) => !proposed || !answeredHere.has(proposed[i])),
        state.cues,
        barGrid,
      ),
    [carriedProposals, proposed, answeredHere, state.cues, barGrid],
  )
  // While suggestions wait for an answer they are what the waves show: reviewing them moves the
  // pointer over the zoomed wave, and the preview of placing by hand there used to replace them.
  const hoverGhost = useMemo<DraftGhost | null>(
    () =>
      placing && hoverMs !== null && proposals.length === 0
        ? ghostOf(state, { type: 'mark-drop', ms: hoverMs, byHand: true }, ctx)
        : null,
    [placing, hoverMs, proposals.length, state, ctx],
  )
  // Suggestions that came on their own stay out of the session while they are as they came:
  // kept, every row a DJ steps past in full screen showed them and the batch's Accept placed
  // them unseen. Changing them makes them the DJ's, kept like the ones the button asked for.
  // They are kept as found, with the grid they were found on: kept as carried, every frame of a
  // drag would tell the whole app. A grid moved under them changes them too: the track is no
  // longer untouched, so opened again it would get no new ones on its own.
  const cameOnTheirOwn = useRef<DropProposal[] | null>(null)
  useEffect(() => {
    const asTheyCame =
      proposed === cameOnTheirOwn.current &&
      proposals.length === proposed?.length &&
      sameGrid(proposedOn, state.grid)
    if (proposed && proposals.length > 0 && !asTheyCame)
      keepAutoMark(cue.contentId, {
        kind: 'proposed',
        proposals: proposed.filter((_, i) => proposals.includes(carriedProposals[i])),
        grid: proposedOn,
      })
    else if (autoMarkOf(cue.contentId)?.kind === 'proposed') forgetAutoMark(cue.contentId)
  }, [cue.contentId, proposed, proposals, carriedProposals, proposedOn, state.grid])
  const batchOf = useCallback(
    (list: number[], joinLast?: true): DraftAction => ({
      type: 'batch',
      actions: list.map((ms) => (manual ? { type: 'add-call', ms } : { type: 'mark-drop', ms })),
      ...(joinLast && { joinLast }),
    }),
    [manual],
  )
  const acceptAll = useMemo(() => batchOf(proposals.map((p) => p.ms)), [proposals, batchOf])
  const proposalsNow = useRef({ proposals, carriedProposals, proposed })
  proposalsNow.current = { proposals, carriedProposals, proposed }
  const proposalGhost = useMemo<DraftGhost | null>(
    () => (proposals.length > 0 ? ghostOf(state, acceptAll, ctx) : null),
    [proposals, acceptAll, state, ctx],
  )
  // What the DJ removed with its ✕ on this track stays away. When that is all there is, nothing
  // is said: «marked» speaks of CALLs, and the DJ knows what they removed.
  const proposeFrom = (input: DropInput, silent: boolean) => {
    const all = dropsOnGrid(input, barGrid, taste, read.soundFromMs)
    const onProgram = all.map((p) => ({ ...p, ms: onProgramGrid(state.grid, p.ms) }))
    const left = withoutRefused(onProgram, refused, programBars ?? barGrid)
    const found = all.filter((_, i) => left.includes(onProgram[i]))
    if (silent && found.length === 0) return
    const note =
      all.length === 0
        ? 'none'
        : found.length > 0 && withoutCallInBar(found, state.cues, barGrid).length === 0
          ? 'marked'
          : null
    if (note) keepAutoMark(cue.contentId, { kind: note })
    setAutoNote(note)
    if (!silent) pressFound.current = note ? null : found
    if (silent) cameOnTheirOwn.current = found
    setProposed(found)
    setProposedOn(state.grid)
  }
  // The audio lands several renders after the read began: what it finds is snapped to the grid
  // the track has then, where Accept places it, never to the one the read began on.
  const proposeNow = useLatest(proposeFrom)
  // Pressing Auto mark is already asking for the marks, so what it finds is placed the way
  // Accept places it. Only suggestions that come on their own, on opening or left by a batch,
  // wait for the DJ's answer. Held as the very list the press found, so nothing else that
  // changes the bar while the audio is read (a ✓ on a batch's, a grid move) is placed in its stead.
  const pressFound = useRef<DropProposal[] | null>(null)
  const autoMark = (silent = false) => {
    // The press answers the track: a run on its own still waiting would read it a second time
    // and land its suggestions over what the press found.
    if (!silent && autoTimer.current !== undefined) {
      clearTimeout(autoTimer.current)
      autoTimer.current = undefined
    }
    if (!readsAudio || provisional) {
      if (words) proposeFrom({ grid: barGrid, phrases: read.phrases, words }, silent)
      return
    }
    setReadingAudio(true)
    void queryClient
      .fetchQuery(cueDropInputQuery(cue.contentId))
      .catch(() => null)
      .then((input) => {
        setReadingAudio(false)
        if (input) {
          if (silent && !untouched()) return
          proposeNow.current(input, silent)
          return
        }
        if (silent) return
        keepAutoMark(cue.contentId, { kind: 'unanalysed' })
        setAutoNote('unanalysed')
      })
  }
  // Not before the ✕ given on this track are read: a press then would place what the DJ removed.
  const autoMarkEnabled =
    !saveOff && !lengthPending && refusals !== undefined && (readsAudio ? !readingAudio : !!words)
  const autoReading = readingAudio || lengthPending
  // The audio is read after the DJ may have started: what lands then is only proposed while
  // the draft is still as it opened and nothing has answered the track, or their next Return
  // would accept it instead of marking, and suggestions they removed would come back. A draft
  // marked and undone is empty again, yet the DJ has started on it: the undo left its step
  // in the history, on the redo side.
  const draftUntouched = useRef(true)
  draftUntouched.current =
    !manual &&
    state.cues.length === 0 &&
    state.past.length + state.future.length === 0 &&
    proposals.length === 0
  const suggestOnOpen = useRef(settings.cueAutoMarkOnOpen)
  suggestOnOpen.current = settings.cueAutoMarkOnOpen
  const untouched = () =>
    draftUntouched.current && suggestOnOpen.current && !autoMarkAnswered(cue.contentId)
  const autoRan = useRef(new Set<string>())
  const autoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // A wait cancelled by an unmount leaves the track undecided: a dev build mounts the effects
  // twice on the same editor, and the second mount must start the wait again.
  useEffect(
    () => () => {
      if (autoTimer.current === undefined) return
      clearTimeout(autoTimer.current)
      autoTimer.current = undefined
      autoRan.current.delete(cue.contentId)
    },
    [cue.contentId],
  )
  // Turning it off while the wait is pending cancels the run. The track stays decided, so
  // turning it on again does not make an opened track propose.
  useEffect(() => {
    if (settings.cueAutoMarkOnOpen || autoTimer.current === undefined) return
    clearTimeout(autoTimer.current)
    autoTimer.current = undefined
  }, [settings.cueAutoMarkOnOpen])
  // Decided once per opening, as soon as what the suggestions depend on is known (the profile
  // they learn from, the ✕ given on this track, the wave to detect on), and recorded whether it
  // runs or not: a track that opened with cues or with kept suggestions is not untouched after
  // an accept and an undo.
  useEffect(() => {
    if (
      !maximized ||
      runOn ||
      profileRead === undefined ||
      !autoMarkEnabled ||
      autoRan.current.has(cue.contentId)
    )
      return
    autoRan.current.add(cue.contentId)
    if (
      !settings.cueAutoMarkOnOpen ||
      manual ||
      state.cues.length > 0 ||
      read.cues.length > 0 ||
      autoMarkOf(cue.contentId) !== undefined ||
      autoMarkAnswered(cue.contentId)
    )
      return
    if (!readsAudio || provisional) autoMark(true)
    else
      autoTimer.current = setTimeout(() => {
        autoTimer.current = undefined
        if (untouched()) autoMark(true)
      }, AUTO_MARK_SETTLE_MS)
  })
  const gridOffered =
    proposals.length > 0 && needsFix && state.grid !== null && gridFit !== null && gridOff === null
  // Accepted suggestions stay in `proposed`, hidden by the CALLs they placed, so an undo of
  // the accept brings them back as the batch's Deshacer does. The track is «Ya marcada» only
  // once those CALLs are saved; Descartar gives the suggestions back for the editor it opens.
  const acceptedHere = useRef(false)
  // What a press of Auto mark found is never on offer: its undo goes back to before the press,
  // so the bar lets go of it once placed. Kept aside, the save still tells the track is marked.
  const pressPlaced = useRef<DropProposal[] | null>(null)
  const justGiven = useRef<{ given: DropProposal[]; before: DraftCue[] } | null>(null)
  const placedHere = (ms?: number[]) => {
    // One accepted by its own ✓ leaves the rest to answer, found by a press or not.
    if (!ms && proposed !== null && proposed === pressPlaced.current) {
      setProposed(null)
      return
    }
    acceptedHere.current = true
    justGiven.current = {
      given: (proposed ?? []).filter((_, i) => {
        const p = carriedProposals[i]
        return proposals.includes(p) && (!ms || ms.includes(p.ms))
      }),
      before: state.cues,
    }
  }
  // Read off the draft once it holds the placed cues: those are what the history keeps. One the
  // draft had no room for was not answered.
  useEffect(() => {
    const told = justGiven.current
    if (!told || told.before === state.cues) return
    justGiven.current = null
    const waiting = withoutCallInBar(told.given.map(onDraftGrid), state.cues, barGrid)
    const given = told.given.filter((p) => !waiting.some((w) => w.ms === onDraftGrid(p).ms))
    setAccepts((all) => [...all, { given, left: state.cues }])
  }, [state.cues, onDraftGrid, barGrid])
  const [fitThenAccept, setFitThenAccept] = useState<{
    from: EditableGrid
    to: EditableGrid
    ms: number[]
    fit: boolean
  } | null>(null)
  // mark-drop reads the beats of the grid the draft had when the render began, so the cues can
  // only be placed once the fitted grid, or the one a jump landed on, is what the draft holds.
  // The suggestions are carried onto it the way the draft carries its cues, so none comes back
  // that the DJ removed: off the old beats only a fit snaps them, a jump leaves them where they are.
  useEffect(() => {
    if (!fitThenAccept || !sameGrid(state.grid, fitThenAccept.to)) return
    const { from, to, ms, fit } = fitThenAccept
    const beats = fit ? gridBeats(to, read.durationMs).map((b) => b.ms) : undefined
    setFitThenAccept(null)
    keepAutoMarkAnswered(cue.contentId)
    // Placed on a fitted grid, the cues join the fit's own step, as one undo takes both back.
    if (acceptTold.current && autoSaid?.result === acceptTold.current)
      setAutoSaid({ ...autoSaid, placedAt: state.past.length + (fit ? 0 : 1) })
    acceptTold.current = null
    dispatch(
      batchOf(
        ms.map((at) => carriedMs(from, to, at, beats)),
        fit || undefined,
      ),
    )
    placedHere()
    settleAccept()
  })
  // Accept that waits for the judgement stays taken until what it places is drawn: a Return
  // in between runs the Accept of the last render, which knew of no judgement under way.
  const acceptingRef = useRef(false)
  const [accepting, setAccepting] = useState(false)
  // What the judgement of the press told, until the cues it placed are in the draft.
  const acceptTold = useRef<GridAdjustResult | null>(null)
  const settleAccept = () => {
    if (!acceptingRef.current) return
    acceptingRef.current = false
    setAccepting(false)
  }
  // Accepting is an answer too: undone, the track is empty again, yet the DJ has seen them.
  // It is told where the suggestions are placed, not at the press: an Accept that places
  // nothing leaves them waiting, and blocking them on reopening would lose them.
  // Mid drag it waits: Escape puts back the draft from before the drag, cues and all.
  const acceptProposals = () => {
    if (
      otherAudio ||
      lengthPending ||
      fitThenAccept ||
      acceptingRef.current ||
      gridDragStart.current ||
      judgingRef.current
    )
      return
    if (reduceDraft(state, acceptAll, ctx).cues === state.cues) return
    // Any step stops a jump where it is, so one in flight lands on its kick first, as a save
    // does, and the suggestions go onto the grid the DJ asked for.
    const landed = finishGridJump().grid
    const ms = proposals.map((p) => p.ms)
    if (gridOffered && gridPressed && state.grid && landed === state.grid && gridFit) {
      // Laid as the batch lays it, never across the program's lines on the grid engine's word:
      // the DJ asked for marks, and only Cuadrar is pressed for the grid.
      const fitted = autoFitGrid(
        landed,
        gridFit,
        head.get(),
        programBeats,
        rekordboxGrid,
        programGrid,
      )
      // A fit that lands on the grid already there tries nothing, so nothing is judged. Only a
      // tempo heard that has nothing to do with the grid's is told: it is why the toggle did nothing.
      if (!sameGrid(fitted, landed)) {
        const pressed = proposals.flatMap((p) => proposed?.[carriedProposals.indexOf(p)] ?? [])
        void acceptOnFit(landed, fitted, gridFit.bpm, new Set(pressed))
        return
      }
      const left = leftForTempo(landed, fitted, gridFit.bpm)
      if (left)
        setAutoSaid({
          contentId: cue.contentId,
          grid: landed,
          result: left,
          placedAt: state.past.length + 1,
        })
    }
    // A jump in flight unpresses the toggle as it starts, so the toggle is pressed here only if
    // the DJ pressed it again mid jump: the suggestions go onto the grid the jump lands on, with
    // no fit, as judging a grid that has not landed yet would judge the wrong beats.
    if (state.grid && landed && landed !== state.grid) {
      setFitThenAccept({ from: state.grid, to: landed, ms, fit: false })
      return
    }
    keepAutoMarkAnswered(cue.contentId)
    dispatch(acceptAll)
    placedHere()
  }
  // Accept reads the suggestions of the render that shows them, so what a press found is placed
  // once it is on the bar. Where Accept cannot place it (other audio, a drag, no CALL free) it
  // stays there to answer, and nothing tries again behind the DJ's back.
  const acceptNow = useLatest(acceptProposals)
  useEffect(() => {
    if (proposed === null || proposed !== pressFound.current || proposals.length === 0) return
    pressFound.current = null
    pressPlaced.current = proposed
    acceptNow.current()
  }, [proposed, proposals.length, acceptNow])
  // The fit Accept lays first goes through Auto's own judgement: the suggestions land on the
  // fitted grid only when it is an adjustment. Otherwise Accept still accepts, on the grid on
  // screen, and the Auto button says why the grid stayed.
  // What is placed is what was on the bar at the press and still is once the verdict is in: a
  // suggestion removed, a Discard or a save while Surco measured are answers given after the
  // press, and suggestions found after it were never pressed.
  // Told by what each was found as: a grid moved since carries it to another ms.
  const stillOnBar = (pressed: Set<DropProposal>) => {
    const now = proposalsNow.current
    return now.proposals
      .filter((p) => {
        const found = now.proposed?.[now.carriedProposals.indexOf(p)]
        return found !== undefined && pressed.has(found)
      })
      .map((p) => p.ms)
  }
  // The suggestions an Accept pressed while its verdict is still out. The editor can go before
  // the verdict (another track, full screen left or closed), and what the DJ accepted is not
  // lost with it: the track's draft holds them on the grid as it is, as Accept placed them
  // before it judged the fit.
  const [judgedAccept, setJudgedAccept] = useState<Set<DropProposal> | null>(null)
  const acceptedAsItIs = (draft: CueDraft): CueDraft => {
    if (!judgedAccept) return draft
    const placed = reduceDraft(draft, batchOf(stillOnBar(judgedAccept)), ctx)
    return placed.cues === draft.cues ? draft : placed
  }
  leavingBeforeVerdict.current = (left) => {
    const accepted = acceptedAsItIs(left)
    if (accepted === left) return
    keepDraft(cue.contentId, draftKey, accepted, ownTarget, ownBase)
    keepAutoMarkAnswered(cue.contentId)
    if (autoMarkOf(cue.contentId)?.kind === 'proposed') forgetAutoMark(cue.contentId)
  }
  const acceptOnFit = async (
    was: EditableGrid,
    fitted: EditableGrid,
    heardBpm: number,
    pressed: Set<DropProposal>,
  ) => {
    const fittedOn = cue.contentId
    acceptingRef.current = true
    setAccepting(true)
    setJudgedAccept(pressed)
    const verdict = await judgeOnScreen(was, fitted, heardBpm)
    acceptTold.current = verdict
    setJudgedAccept(null)
    // Left to throw, placing would leave Accept busy for good.
    try {
      if (shownTrack.current !== fittedOn) {
        settleAccept()
        return
      }
      // A grid the DJ is moving voids the fit, as any touch does.
      const moving = gridDragStart.current !== null || gridJump.current !== null
      // A split of a grid the program had at one tempo is never laid by Accept: his routine Save
      // would write it as his own reviewed grid. The suggestions go on the grid as it is, as for
      // any fit that is not an adjustment, and only Auto puts the split on screen for him.
      if (verdict?.kind === 'adjusted' && !moving && splitsOneTempo(was, fitted)) {
        setAutoSaid({ contentId: fittedOn, grid: was, result: SPLIT })
        placeAccepted.current(pressed)
        return
      }
      if (verdict?.kind === 'adjusted' && !moving) {
        const now = latest.current.grid
        const ms = stillOnBar(pressed)
        if (!now || ms.length === 0) {
          settleAccept()
          return
        }
        // Squared as a press of Cuadrar squares it, and told beside Cuadrar the same way. Nothing
        // is drawn under it: the DJ asked for marks, not for the grid.
        setAutoSaid({ contentId: fittedOn, grid: fitted, result: verdict })
        fitGridTo(fitted)
        setFitThenAccept({ from: now, to: fitted, ms, fit: true })
        return
      }
      placeAccepted.current(pressed)
    } catch (error) {
      window.api.logError(String(error))
      settleAccept()
    }
  }
  // On the grid on screen once the DJ lets it be: a drag places when it ends on the grid it
  // left, or not at all when Escape cancels it, and a jump lands on its kick first.
  const acceptAfterDrag = useRef<Set<DropProposal> | null>(null)
  const placeAccepted = useRef((_pressed: Set<DropProposal>) => {})
  placeAccepted.current = (pressed) => {
    if (gridDragStart.current) {
      acceptAfterDrag.current = pressed
      return
    }
    const from = latest.current.grid
    const to = landGridJump.current()?.grid
    const ms = stillOnBar(pressed)
    if (!from || !to || ms.length === 0) {
      settleAccept()
      return
    }
    setFitThenAccept({ from, to, ms, fit: false })
  }
  const dropProposal = (ms: number) => {
    setProposed((all) => (all ?? []).filter((p) => onDraftGrid(p).ms !== ms))
    focusEditor()
  }
  // Taking the last one away with its ✕ answers them all, as Remove does.
  const removeProposal = (ms: number) => {
    if (proposals.every((p) => p.ms === ms)) keepAutoMarkAnswered(cue.contentId)
    const p = (proposed ?? []).find((q) => onDraftGrid(q).ms === ms)
    refuseProposal(queryClient, cue.contentId, programMs, onProgramGrid(proposedOn, p?.ms ?? ms))
    dropProposal(ms)
  }
  // A suggestion the draft refuses (no room for its CALL) stays waiting for an answer.
  const acceptProposal = (ms: number) => {
    const action: DraftAction = manual ? { type: 'add-call', ms } : { type: 'mark-drop', ms }
    if (reduceDraft(state, action, ctx).cues === state.cues) {
      focusEditor()
      return
    }
    keepAutoMarkAnswered(cue.contentId)
    dispatch(action)
    placedHere([ms])
    focusEditor()
  }
  const [pointDrag, setPointDrag] = useState(false)
  const anyGhost = pointDrag ? undefined : (hoverGhost ?? proposalGhost ?? undefined)
  // A proposal is drawn as it would land: in Traktor that is the plain cue's blue, whatever
  // colour the flow's rule names.
  const ghost =
    fixedColour !== null && anyGhost
      ? {
          ...anyGhost,
          added: anyGhost.added.map((c) => (c.kind !== 0 ? { ...c, color: fixedColour } : c)),
        }
      : anyGhost
  const place = (ms: number) => dispatch({ type: 'mark-drop', ms, byHand: true })
  const markHere = () => {
    const playheadMs = head.get()
    if (manual) dispatch({ type: 'add-call', ms: playheadMs })
    else if (placing) place(playheadMs)
  }
  const openedWith = useRef(settled)
  useEffect(() => {
    if (openedWith.current === settled) return
    openedWith.current = settled
    setChosen(settled)
    if (settled !== MANUAL_CUE_FLOW) dispatch({ type: 'use-flow', flowId: settled })
  }, [settled, dispatch])
  const menuRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLFieldSetElement>(null)
  const keysId = useId()
  // Whatever hands it over was pressed in view, so the panel stays where it is.
  const focusEditor = useCallback(() => editorRef.current?.focus({ preventScroll: true }), [])
  const flowNameRef = useRef<HTMLSpanElement>(null)
  // A button the focus was on gets it back once a save of the track mounts the editor anew;
  // the wave or a cue gets the editor, as on a step to another track.
  // Folded, Auto mark and Cuadrar sit in the section's header, outside the editor's node. A
  // control that turns disabled under the focus loses it with no blur told, and Chromium leaves
  // the focus with the page: the control last focused, and not left since, still had it.
  const focusedRef = useRef<HTMLElement | null>(null)
  const placed = useLatest(() => ({ contentId: cue.contentId, header: headerSlot }))
  const ownControl = useCallback(
    (testid: string) =>
      editorRef.current?.querySelector<HTMLElement>(`[data-testid="${testid}"]`) ??
      placed.current().header?.querySelector<HTMLElement>(`[data-testid="${testid}"]`) ??
      null,
    [placed],
  )
  // The editor column is rebuilt for every track, so an editor that leaves with the focus hands
  // it to the one mounted next: Space keeps playing the cue preview, not the mini-player.
  // Leaving is read before the node is gone. Taking waits for the column to place its scroll,
  // which keeps the DJ's place only while the focus is still held.
  useLayoutEffect(() => {
    const editor = editorRef.current
    return () => {
      const { contentId, header } = placed.current()
      const active = document.activeElement
      const lost = active === null || active === document.body
      const on = lost ? focusedRef.current : active
      if (!(on instanceof HTMLElement) || !(editor?.contains(on) || header?.contains(on))) return
      const testid = on instanceof HTMLButtonElement ? on.dataset.testid : undefined
      holdFocus(testid ? { contentId, testid } : undefined)
    }
  }, [placed])
  useEffect(() => {
    if (editorRef.current) takeHeldFocus(editorRef.current, placed.current().contentId, ownControl)
  }, [placed, ownControl])
  useEffect(() => giveFocusBack(ownControl))
  const wanted = wantedOfDraft(state.cues)
  const clearable = state.cues.some((c) => !state.locked.includes(c.key))
  const sameCues = useMemo(
    () => JSON.stringify(wantedOfDraft(state.cues)) === JSON.stringify(baseline),
    [state.cues, baseline],
  )
  const unchanged = sameCues && !draftGridEdited(state)
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set())
  const own = { contentId: cue.contentId, path: cue.path, label: cue.label, draft: state }
  const flowMarked = !provisional && !unchanged && Object.keys(state.origin).length > 0
  const twinSettings = twinSettingsOf(settings)
  const { data: twinData = [] } = useQuery({
    queryKey: [
      'cue-twin-plans',
      cue.contentId,
      cue.path,
      wanted,
      state.origin,
      unsavedIds,
      [...overwrite],
      twinSettings,
    ],
    queryFn: planTwins(queryClient, [own], twinSettings, overwrite),
    enabled: flowMarked,
  })
  const twins = flowMarked ? twinData : []
  const overwriteTwin = (contentId: string) => setOverwrite(new Set([...overwrite, contentId]))
  const twinRequests = async (drafts: Parameters<typeof twinPlansOf>[1]) =>
    (await twinPlansOf(queryClient, drafts, settings, overwrite)).flatMap((p) =>
      p.status === 'planned' && savable(p.contentId) && !surcoLeavesAlone(queryClient, p.contentId)
        ? [p.request]
        : [],
    )
  const ownTarget = useMemo(
    () => ({
      path: cue.path,
      label: cue.label,
      fingerprint: read.fingerprint,
      ...(onSurcoGrid ? { provisional: true as const } : {}),
    }),
    [cue.path, cue.label, read.fingerprint, onSurcoGrid],
  )
  const ownBase = fresh ? queued : null
  // A save mid jump would write the grid halfway to the kick, and the jump landing after it
  // would mark the track unsaved again, so the jump lands at once and is kept before saving.
  const finishGridJump = (): CueDraft => {
    const run = gridJump.current
    if (!run) return state
    stopGridJump()
    dispatch(run.target)
    const landed = reduceDraft(state, run.target, ctx)
    keepDraft(cue.contentId, draftKey, landed, ownTarget, ownBase)
    return landed
  }
  landGridJump.current = finishGridJump
  // While a jump runs the kept draft is the one it lands on, so the editor mounted anew on
  // minimising or maximising starts from the kick and not from a grid part way.
  // So too while an Accept waits for its verdict: the editor mounted anew reads the kept draft
  // before this one is gone, so it already holds what the DJ accepted.
  // Worked out again only when what it rests on changes, so the effect below keeps it once.
  // biome-ignore lint/correctness/useExhaustiveDependencies: stillOnBar reads the suggestions from a ref, which proposals stands for
  const keptAsAccepted = useMemo(
    () => acceptedAsItIs(state),
    [judgedAccept, state, ctx, batchOf, proposals],
  )
  useEffect(() => {
    if (jumpTarget)
      keepDraft(
        cue.contentId,
        draftKey,
        reduceDraft(keptAsAccepted, jumpTarget, ctx),
        ownTarget,
        ownBase,
      )
    else if (unchanged && keptAsAccepted === state) forgetDraft(cue.contentId)
    else keepDraft(cue.contentId, draftKey, keptAsAccepted, ownTarget, ownBase)
    if (jumpTarget || !unchanged) keepAutoGridPressed(cue.contentId, draftKey, gridPressed)
  }, [
    cue.contentId,
    draftKey,
    state,
    keptAsAccepted,
    unchanged,
    ownTarget,
    ownBase,
    jumpTarget,
    ctx,
    gridPressed,
  ])
  // Back as opened, the draft is forgotten and with it Align the grid too as the DJ left it, so the
  // editor mounted anew starts pressed: pressed again here, folding it does not change Return.
  useEffect(() => {
    if (unchanged) setGridPressed(true)
  }, [unchanged])
  const pending = (c: DraftCue): boolean =>
    !inRekordbox.some(
      (r) => r.id === c.id && r.ms === c.ms && r.kind === c.kind && r.color === c.color,
    )
  const selected = state.cues.find((c) => c.key === state.selected)
  const refreshQueued = () => queryClient.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] })
  const menuOpen = menu !== null || markMenu !== null
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (maximized || markMenu !== null) e.stopPropagation()
      setMenu(null)
      if (markMenu !== null) {
        setMarkMenu(null)
        focusEditor()
      }
    }
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setMenu(null)
      setMarkMenu(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [menuOpen, markMenu, maximized, focusEditor])
  // Both menus open over the wave, from a right-click or the context-menu key on a mark:
  // the focus moves into them so the keyboard can reach their entries, and goes back to
  // where they were opened when they close with nothing else taking it.
  const menuOpener = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!menuOpen) return
    menuOpener.current = document.activeElement as HTMLElement | null
    return () => {
      const at = document.activeElement
      if (!at || at === document.body) menuOpener.current?.focus()
    }
  }, [menuOpen])
  const menuFace = menu !== null ? 'add' : markMenu && `${markMenu.key}:${markMenu.palette}`
  useEffect(() => {
    if (menuFace) menuItems(menuRef.current, 'button')[0]?.focus()
  }, [menuFace])
  // The letters and the palette are buttons without a menu role, so every button is a stop.
  // Tab closes like Escape instead of walking on behind a menu laid over the wave.
  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      setMenu(null)
      setMarkMenu(null)
      return
    }
    const items = menuItems(menuRef.current, 'button')
    const next = menuStep(e.key, items.indexOf(document.activeElement as HTMLElement), items.length)
    if (next === null || items.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    items[next].focus()
  }
  const fromMenu = (action: DraftAction) => {
    dispatch(action)
    setMenu(null)
  }
  const openMarkMenu = ({
    key,
    clientX,
    clientY,
  }: {
    key: string
    clientX: number
    clientY: number
  }) => {
    if (state.locked.includes(key)) return
    const rect = editorRef.current?.getBoundingClientRect()
    setMenu(null)
    dispatch({ type: 'select', key })
    setMarkMenu({
      key,
      x: clientX - (rect?.left ?? 0),
      y: clientY - (rect?.top ?? 0),
      palette: false,
    })
  }
  const openMenuAt = ({
    ms,
    clientX,
    clientY,
  }: {
    ms: number
    clientX: number
    clientY: number
  }) => {
    if (otherAudio) return
    const rect = editorRef.current?.getBoundingClientRect()
    setMarkMenu(null)
    setMenu({ ms, x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) })
    if (placing) setHoverMs(ms)
  }
  const manualMenuMs = menu !== null && !placing ? menu.ms : undefined
  const fromMarkMenu = (action: DraftAction) => {
    dispatch(action)
    setMarkMenu(null)
    focusEditor()
  }
  const markTarget = markMenu !== null ? state.cues.find((c) => c.key === markMenu.key) : undefined
  const callUnder =
    markTarget && markTarget.kind !== 0
      ? state.cues.find(
          (c) =>
            c.kind === 0 &&
            Math.abs(c.ms - markTarget.ms) <= SAME_POSITION_MS &&
            !state.locked.includes(c.key),
        )
      : undefined
  const paired =
    markTarget !== undefined &&
    state.cues.some(
      (c) =>
        c.key !== markTarget.key &&
        (c.kind === 0) !== (markTarget.kind === 0) &&
        Math.abs(c.ms - markTarget.ms) <= SAME_POSITION_MS,
    )
  const lettersFull = state.cues.filter((c) => c.kind !== 0).length >= ctx.slots.kinds.length
  const noCallFits = callsFull(state.cues, ctx.slots)
  const acceptFits = !otherAudio && (manual ? !noCallFits : dropFits(state, ctx))
  const cannotConvert =
    paired || (markTarget !== undefined && (markTarget.kind === 0 ? lettersFull : noCallFits))
  const convertOf = (cue: DraftCue): DraftAction => ({
    type: 'batch',
    whole: true,
    actions: [
      { type: 'remove', key: cue.key },
      { type: cue.kind === 0 ? 'add-hot' : 'add-call', ms: cue.ms },
    ],
  })
  const [ownZoom, setOwnZoom] = useState<number>(DEFAULT_ZOOM_BARS)
  const runZoomed = runOn && reviewRun ? reviewRun.id : null
  const [, rezoom] = useState(0)
  const zoom = runZoomed === null ? ownZoom : runZoomOf(runZoomed)
  const setZoom = (next: number | ((bars: number) => number)) => {
    if (runZoomed === null) return setOwnZoom(next)
    keepRunZoom(runZoomed, typeof next === 'number' ? next : next(runZoomOf(runZoomed)))
    rezoom((n) => n + 1)
  }
  const source: DetailSource | null = detailSourceOf({
    fine,
    words,
    wave: read.wave,
    durationMs: read.durationMs,
  })
  const seekTo = (ms: number) => onPlayhead(Math.min(Math.max(ms, 0), read.durationMs))
  const pad = (kind: number) => {
    if (otherAudio) return
    const existing = state.cues.find((c) => c.kind === kind)
    if (!existing) {
      dispatch({ type: 'add-hot', ms: head.get(), kind })
      return
    }
    dispatch({ type: 'select', key: existing.key })
    seekTo(existing.ms)
  }
  const snappedAt = (ms: number) => ctx.snapTo[nearestBeat(ctx.snapTo, ms)]
  const landsAs = useMemo(() => {
    const landings = new Map<string, number | null>()
    return (kind: number): number | null => {
      const ms = head.get()
      const at = `${ctx.snapTo[nearestBeat(ctx.snapTo, ms)]}|${kind}`
      if (landings.has(at)) return landings.get(at) ?? null
      const next = reduceDraft(state, { type: 'add-hot', ms, kind }, ctx)
      const lands = next.cues.find((c) => !state.cues.some((o) => o.key === c.key))?.kind ?? null
      landings.set(at, lands)
      return lands
    }
  }, [state, ctx, head])
  const memoryStep = (dir: 1 | -1) => {
    if (otherAudio) return
    const to = adjacentCall(state.cues, head.get(), dir)
    if (to === null) return
    seekTo(to)
    const call = callAt(state.cues, to)
    if (call) dispatch({ type: 'select', key: call.key })
  }
  const removableCallAt = (ms: number) =>
    selected && selected.kind === 0
      ? selected
      : (callAt(state.cues, ms) ?? callAt(state.cues, ctx.snapTo[nearestBeat(ctx.snapTo, ms)]))
  const deckAt = (ms: number) => `${removableCallAt(ms)?.key ?? ''}|${snappedAt(ms)}`
  const memoryRemove = () => {
    const removableCall = removableCallAt(head.get())
    if (!removableCall || state.locked.includes(removableCall.key)) return
    dispatch(removeOf(removableCall.key))
    focusEditor()
  }
  // The program's beats are of another audio: the keys step by none, as on a track with no
  // beats, rather than land on times that mean nothing in this file.
  const keyBeats = otherAudio ? [] : ctx.beats
  const run = (key: CueKey) => {
    const playheadMs = head.get()
    if (key.type === 'play') audition.toggle(playheadMs)
    else if (key.type === 'jump')
      seekTo(jumpBeats(keyBeats, playheadMs, key.dir * settings.cueJumpBars * BEATS_PER_BAR))
    else if (key.type === 'beat') seekTo(jumpBeats(keyBeats, playheadMs, key.dir))
    else if (key.type === 'centre' && !otherAudio)
      seekTo(ctx.snapTo[nearestBeat(ctx.snapTo, playheadMs)])
    else if (key.type === 'memory') dispatch({ type: 'add-call', ms: playheadMs })
    else if (key.type === 'mark' && proposals.length > 0) acceptProposals()
    else if (key.type === 'mark' && !manual) markHere()
    else if (key.type === 'hot') pad(key.kind)
    else if (key.type === 'remove' && selected) dispatch(removeOf(selected.key))
    else if (key.type === 'undo') {
      const pressedAt = nextStepAt()
      queueUndo(() =>
        undoLastStep(cueUndo, pressedAt, tagUndo, runOn ? undoRunDecision : undefined),
      )
    } else if (key.type === 'redo') {
      const pressedAt = nextStepAt()
      queueUndo(() => redoLastStep(cueUndo, pressedAt, tagUndo))
    } else if (key.type === 'save') {
      // A drag still under the mouse is not a grid the DJ has chosen yet.
      if (!nothingToSave && !saveHeld && !saving && !gridDragStart.current) void saveWith(saveThen)
    } else if (key.type === 'zoom') setZoom((z) => zoomStep(z, key.dir))
    else if (key.type === 'pin') pin(key.exact)
    else if (key.type === 'grid-shift' && state.grid && gridOff === null) {
      // The key's own repeats continue the press that started them, so a held ⌥← or ⌥→ is one
      // undo step however long, and two taps however quick are two.
      const gesture =
        key.held && keyGesture.current !== null ? keyGesture.current : nextGridGesture()
      keyGesture.current = gesture
      setGrid(
        editAt(state.grid, playheadMs, (zone) => shiftGrid(zone, key.ms)) ?? state.grid,
        gesture,
      )
    }
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (maximized) {
      const target = e.target as HTMLElement
      const typing =
        ownsKeystroke(target, e) ||
        target.closest('[aria-haspopup="listbox"]') !== null ||
        target.closest('[role="menu"]') !== null
      const barKey = barKeyOf(target, e, { menuOpen: barMenuOpen(e.currentTarget), typing })
      if (barKey === 'swallow') e.preventDefault()
      if (barKey) return
      if (runOn && reviewRun) {
        const runKey = runKeyOf(e, {
          typing,
          advancing: reviewRun.advancing,
        })
        if (runKey) {
          e.preventDefault()
          onRunKey(runKey)
          return
        }
        // Behind the summary nothing of the editor answers: its track is out of sight, and
        // Space there would sound it.
        if (runEnd && !typing && !e.metaKey && !e.ctrlKey && e.key !== 'Escape') {
          // Tab is the way in: from the editor, where the focus stays through the run, to the
          // first button of the summary, and from one button to the next as anywhere.
          const fromEditor = e.target === e.currentTarget && !e.shiftKey
          if (e.key === 'Tab' && !fromEditor) return
          e.preventDefault()
          if (e.key === 'Tab')
            e.currentTarget
              .querySelector<HTMLElement>('[data-testid="review-run-end"] button')
              ?.focus()
          return
        }
      }
      if (typing) return
      const key = cueKeyAction(e)
      if (!key) return
      e.preventDefault()
      run(key)
      return
    }
    const pressed = e.target as HTMLElement
    if (e.key === 'Enter' && !ownsKeystroke(pressed, e) && !pressed.closest('button')) {
      e.preventDefault()
      if (proposals.length > 0) acceptProposals()
      else markHere()
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && selected) {
      e.preventDefault()
      dispatch(removeOf(selected.key))
    } else if (e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      run({ type: e.shiftKey ? 'redo' : 'undo' })
    } else if (!ownsKeystroke(pressed, e)) {
      const chord = cueKeyAction(e)
      if (chord?.type === 'save') {
        e.preventDefault()
        run(chord)
      }
    }
  }
  const [colourFor, setColourFor] = useState<string | null>(null)
  const colourOpen = colourFor !== null && colourFor === state.selected
  const colourKeyed = useKeyedChange(colourOpen)
  const colourRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!colourOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setColourFor(null)
      focusEditor()
    }
    const onDown = (e: MouseEvent) => {
      if (!colourRef.current?.contains(e.target as Node)) setColourFor(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [colourOpen, focusEditor])
  // Capture on body runs before the bubble listeners of the open menus, so it looks for an open
  // popover itself and leaves that Escape to it. Only a trigger that says it is expanded counts:
  // a list that is always on the page (the track list is a listbox) must never hold Escape back.
  useEffect(() => {
    if (!dragArmed || menuOpen || colourOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('[aria-haspopup][aria-expanded="true"]') || barMenuOpen(document))
        return
      e.stopPropagation()
      setDragArmed(false)
    }
    document.body.addEventListener('keydown', onKey, true)
    return () => document.body.removeEventListener('keydown', onKey, true)
  }, [dragArmed, menuOpen, colourOpen])
  // Not over a control of its own the focus was just given back to, once a save mounted it anew.
  useEffect(() => {
    const editor = editorRef.current
    if (maximized && !editor?.contains(document.activeElement)) editor?.focus()
  }, [maximized])
  const pointMs = draftPoints(state, ctx)
  const points = state.cues
    .filter(
      (c) =>
        c.kind === 0 &&
        !state.locked.includes(c.key) &&
        pointMs.some((p) => Math.abs(p - c.ms) <= SAME_POSITION_MS),
    )
    .map((c) => c.key)
  const shownCues =
    fixedColour !== null
      ? state.cues.map((c) =>
          c.kind !== 0 && !state.locked.includes(c.key) ? { ...c, color: fixedColour } : c,
        )
      : state.cues
  const waveCues = (otherAudio ? [] : shownCues).map((c) => ({
    ...c,
    pending: pending(c),
    locked: state.locked.includes(c.key),
  }))
  const [saveFailed, setSaveFailed] = useState(false)
  // A save the program turned down for this track, Save all's included, told whenever the
  // track is opened until its draft is saved or discarded.
  const refusedKept = useCueSaveRefused(cue.contentId)
  // The library queue keeps a save it could not write (the collection read-only, its backup
  // failed) and tells the window, while the track reads as saved since its save waits there.
  // Not saved for as long as that save still waits; a new save starts over.
  const queueRefused = useQueueRefused(cue.contentId)
  // The queue tells every window, whatever tracks it held: only a track with a save waiting
  // there had it turned down. Read off the cache, which the save refreshed before the queue ran.
  useEffect(() => {
    const waits = () =>
      (queryClient.getQueryData<QueuedCues | null>(queuedCuesQuery(cue.contentId).queryKey) ??
        null) !== null
    return window.api.dj.onCueQueueApplied(programOf(cue.contentId), (applied) => {
      if ('refused' in applied) {
        if (waits()) keepQueueRefused(cue.contentId, true, cue.path)
      } else if (applied.cues?.includes(cue.path)) keepQueueRefused(cue.contentId, false)
      else if (applied.rest && waits()) keepQueueRefused(cue.contentId, true, cue.path)
    })
  }, [cue.contentId, cue.path, queryClient])
  const queueRefusedHere = queueRefused && queued !== null
  const { review } = useReviewReplaced()
  // A save mid jump lands it first, so what follows the save takes the landed draft and not
  // the one this render still holds.
  const send = async (
    asked: SaveCuesRequest[],
    draft: CueDraft,
    answered = true,
    waiting: ReadonlySet<string> = new Set(),
    forgetsEntries = true,
  ): Promise<boolean> => {
    await handingOver
    onSaveTried()
    keepQueueRefused(cue.contentId, false)
    keepAutoSaveTried(asked)
    const tried = autoToldOn(cue.contentId)
    if (tried && asked.some((r) => r.contentId === cue.contentId))
      keepSaid({ contentId: cue.contentId, ...tried })
    // A grid the DJ moved, on a track he answers with this save, is his review of it. Not a
    // grid Auto saved by itself, nor a twin's, whose grid nobody looked at.
    const keptNow = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
    const sent = answered
      ? markHandGrids(asked, settings, (id) => (id === cue.contentId ? draft : keptNow.get(id)))
      : asked
    saveEcho.expectSave(sent)
    const hear = answered ? hearQueueAnswer(cue.contentId, cue.path) : null
    let wroteOver = (_written: string[]) => {}
    const result = await askToApply(programsOfSave(sent))
      .then(() => {
        wroteOver = savingOverAutoSavedGrid(sent.map((r) => r.contentId))
        return window.api.cues.save(sent)
      })
      .catch(() => null)
    wroteOver(
      result === null
        ? []
        : sent.map((r) => r.contentId).filter((id) => !result.skipped.includes(id)),
    )
    setSaveFailed(result === null)
    if (result === null) {
      saveEcho.forgetSaves()
      hear?.()
      return false
    }
    // Main wrote nothing for a track it told as analysed on another audio: nothing of it is
    // answered or saved, and read again, the track shows the notice that says why.
    const refused = new Set(result.skipped)
    for (const r of sent)
      if (refused.has(r.contentId)) forgetCueSave(programOf(r.contentId), [r.path])
    for (const id of refused)
      void queryClient.invalidateQueries({ queryKey: trackCuesQuery(id).queryKey })
    const reqs = asked.filter((r) => !refused.has(r.contentId))
    setOverwrite(new Set())
    const kept = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
    const written = reqs.flatMap(({ contentId }) => {
      const saved = contentId === cue.contentId ? draft : kept.get(contentId)
      return saved ? [{ contentId, draft: saved }] : []
    })
    void recordCueEdits(
      queryClient,
      written.filter(({ contentId }) => !waiting.has(contentId)),
    )
    void forgetCoveredRefusals(queryClient, written)
    forgetDrafts(reqs.map((r) => r.contentId))
    // The editor opens again on what was saved, with no undo left to take Auto mark's press
    // back, so what that press said stays for as long as the grid saved is the one it squared.
    const told = autoToldOn(cue.contentId)
    if (told?.placedAt !== undefined && reqs.some((r) => r.contentId === cue.contentId))
      keepAutoTold(cue.contentId, { ...told, placedAt: undefined })
    // A saved track is the DJ's answer for it, even emptied: the save opens the editor again on
    // a track with no cues, and suggestions arriving then would undo what they just decided.
    // Not so a grid Auto saved by itself: the DJ decided nothing about the cues there.
    if (answered) {
      for (const r of reqs) keepAutoMarkAnswered(r.contentId)
      const mine = reqs.find((r) => r.contentId === cue.contentId)
      // Marked only once the program applied the save and kept it: a refusal comes later, with
      // only a notice. Not awaited, so the save is not held up by the program's queue, and so
      // not if the DJ edited the track meanwhile: their new cues are not saved yet.
      const found = proposed ?? pressPlaced.current ?? []
      const open = found.filter((p) => !answeredHere.has(p)).map(onDraftGrid)
      if (
        mine &&
        hear &&
        found.length > 0 &&
        withoutCallInBar(open, draft.cues, barGrid).length === 0
      )
        void saveEntered(queryClient, mine, hear).then((entered) => {
          if (entered && !unsavedCueTracks().has(mine.contentId))
            keepAutoMark(mine.contentId, { kind: 'marked' })
        })
      else hear?.()
    }
    // A track the DJ just fixed in a program stops being asked about there. Not awaited and
    // not surfaced: the cues are already saved, so a failure here must not read as a failed save.
    const reviewed = reqs.map((r) =>
      r.contentId === cue.contentId && cue.programPath ? { ...r, path: cue.programPath } : r,
    )
    // Not for a grid Auto saved by itself, which is nobody's look at the track's cues.
    if (answered)
      for (const [path, programs] of savedReviews(reviewed)) {
        review(path, programs).catch((error) => window.api.logError(String(error)))
      }
    // The DJ's own save is their look at these tracks, grid included: what Surco adjusted or
    // set aside there is answered. A grid Auto saved by itself is not their look: the entry
    // of a grid Surco adjusted before stays, with the way back to the one the DJ had.
    // Only the tracks the DJ had changes on: a twin the flow was carried to in another
    // program is written here with nobody having looked at its grid.
    if (forgetsEntries)
      forgetGridReviews(
        queryClient,
        settings,
        reqs.map((r) => r.contentId).filter((id) => id === cue.contentId || kept.has(id)),
        answered ? {} : { keepAdjusted: cue.contentId },
      ).catch((error) => window.api.logError(String(error)))
    // The open track on the grid its cues were placed on, which a grid moved here has not
    // reached the cache yet; the rest of a lot on the grid last read for each, or read for one
    // never opened. The save stays busy through those reads, so a second save cannot be
    // overtaken by counts of these older cues. Only the open track's library: a twin's comment
    // belongs to no row of the open list. Cues saved on Surco's own grid are left out:
    // rekordbox moves them onto its beats once it analyses.
    handingOver = (async () => {
      await refreshQueued()
      if (onSaved) {
        const draftOf = (contentId: string) =>
          contentId === cue.contentId ? draft : kept.get(contentId)
        await handOverSavedCues(
          reqs.filter((r) => !r.provisional && programOf(r.contentId) === programOf(cue.contentId)),
          draftOf,
          (contentId) =>
            contentId === cue.contentId
              ? read
              : queryClient.getQueryData<TrackCues | null>(trackCuesQuery(contentId).queryKey),
          onSaved,
          () => true,
        ).catch((error) => window.api.logError(String(error)))
      }
    })()
    await handingOver
    return !refused.has(cue.contentId)
  }
  const saveDraft = async (draft: CueDraft, answered = true, forgetsEntries = true) => {
    const saved = await send(
      [
        {
          contentId: cue.contentId,
          path: cue.path,
          label: cue.label,
          wanted: wantedOfDraft(draft.cues),
          fingerprint: read.fingerprint,
          ...(onSurcoGrid ? { provisional: true as const } : {}),
          ...gridRequestOf(draft),
        },
        ...(flowMarked ? await twinRequests([{ ...own, draft }]) : []),
      ],
      draft,
      answered,
      undefined,
      forgetsEntries,
    )
    if (saved) setProposed(null)
    return saved
  }
  // Null once this editor is gone, so a save that lands after the DJ moved on knows it.
  const shownTrack = useRef<string | null>(cue.contentId)
  useEffect(() => {
    shownTrack.current = cue.contentId
    return () => {
      shownTrack.current = null
    }
  }, [cue.contentId])
  // A save the program refused was forgotten as written. It was not, so the draft is still
  // waiting to be saved, here and in the list.
  const keepRefused = (
    savedOn: string,
    shown: CueDraft,
    { path, label, provisional }: { path: string; label: string; provisional?: true } = ownTarget,
  ) => {
    const now = queryClient.getQueryData<TrackCues | null>(trackCuesQuery(savedOn).queryKey)
    const waiting = queryClient.getQueryData<QueuedCues | null>(queuedCuesQuery(savedOn).queryKey)
    const fingerprint = now?.fingerprint ?? read.fingerprint
    const key = cueDraftKey(savedOn, fingerprint, waiting ?? null)
    if (shownTrack.current === savedOn && key === draftKey) {
      setSaveFailed(true)
      // A save pressed mid jump wrote the draft the jump landed on, which the editor holds as
      // another object: only an edit made after the save keeps it from coming back.
      const current = latest.current
      if (
        sameGrid(current.grid, shown.grid) &&
        JSON.stringify(wantedOfDraft(current.cues)) === JSON.stringify(wantedOfDraft(shown.cues))
      )
        keepDraft(savedOn, draftKey, shown, ownTarget, ownBase)
      keepCueSaveRefused(savedOn)
      return
    }
    // The track changed under the editor, by a save that went through the program's queue or
    // one the program wrote only part of, and the editor is mounted anew on it: the draft goes
    // back under the key the track has now and the section is told, for the editor that is
    // there to show both. One the DJ edited on meanwhile was kept under the key the track had,
    // which the editor mounted anew no longer reads, so that one is moved over instead. It rests
    // on what waits in the queue now, which is part of the key: once that save lands, the draft
    // moves onto what it wrote instead of being dropped.
    const kept = keptDrafts().find((d) => d.contentId === savedOn)
    if (!kept || keptDraftKey(savedOn) !== key)
      keepDraft(
        savedOn,
        key,
        kept?.draft ?? shown,
        // Where the draft goes and nothing of the request it went out in: a grid or cues of
        // that send would ride along on the next save after the draft moved on.
        { path, label, fingerprint, ...(provisional ? { provisional } : {}) },
        waiting ?? null,
      )
    keepCueSaveRefused(savedOn)
    if (savedOn === cue.contentId) onSaveRefused(savedOn)
  }
  // A failed save keeps the track in view, so its unsaved cues and the warning stay with it.
  // A save that lands after the DJ already moved to another track must not step again, or
  // the list would skip a track they never saw.
  // In "next" a second save of the same track would also step a second time.
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  // A save pressed while an Accept waits for its verdict is the DJ saving what he accepted, so
  // it waits for the cues to be placed and writes them with the rest.
  const saveAfterAccept = useRef<CueSaveThen | 'all' | null>(null)
  const nothingToSave = unchanged && !accepting
  const saveWith = async (mode: CueSaveThen) => {
    if (acceptingRef.current) {
      saveAfterAccept.current = mode
      return
    }
    if (savingRef.current || savingAllNow() || runSavingNow(reviewKey)) return
    savingRef.current = true
    setSaving(true)
    const pressedAt = nextStepAt()
    const savedOn = cue.contentId
    const draft = finishGridJump()
    const left = {
      grid: gridRequestOf(draft).grid ?? null,
      cues: draft.cues.map(({ ms, kind }) => ({ ms, kind })),
    }
    const underReview = reviewing && reviewDecided === undefined ? reviewing : null
    const hear = hearQueueAnswer(cue.contentId, cue.path)
    const saved = await saveDraft(draft)
    // rekordbox refuses some saves with a notice and no error, so the DJ's save counts only
    // once the track reads as saved, or the save waits. Unread, it counts unless the program turned
    // it down. One on Surco's own grid is not read, as rekordbox moves its cues onto its beats once
    // it analyses the track.
    if (saved && onSurcoGrid) await window.api.cues.settle(savedOn).catch(() => {})
    const seen =
      saved && !onSurcoGrid
        ? await saveTaken(queryClient, savedOn, left, storedBy(cueProgramOf(savedOn)))
        : null
    const answer = hear()
    const taken = saved && (seen ?? answer !== 'turnedDown')
    savingRef.current = false
    setSaving(false)
    if (saved && !taken) keepRefused(savedOn, draft)
    // Saved by hand under a quick review, the track is answered as its Leave or Accept would
    // answer it: To review lets go of it with this save. Squared when a grid went with it.
    if (answer !== 'refused' && taken && underReview) {
      const { grid: was } = state
      const step: ReviewStep =
        left.grid && was
          ? {
              at: pressedAt,
              contentId: savedOn,
              kind: 'accepted',
              before: {
                contentId: savedOn,
                path: cue.path,
                label: cue.label,
                flowId: state.flowId,
                grid: programGrid ?? was,
                cues: read.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
                left: { grid: left.grid, cues: left.cues },
              },
            }
          : { at: pressedAt, contentId: savedOn, kind: 'left' }
      dispatchRun({ type: 'decided', step, stay: true })
    }
    if (taken)
      answerRelocated(
        queryClient,
        settings,
        { contentId: savedOn, relocated: draft.relocated },
        read,
      ).catch((error) => window.api.logError(String(error)))
    // A quick review has no list step: stepping the list would end it.
    if (!taken || mode !== 'next' || runOn || shownTrack.current !== savedOn) return
    onStepTrack?.()
    // Stepping focuses the list row, which on the last row stays put behind the full editor,
    // so the keys would act on a list the DJ cannot see.
    if (maximized) requestAnimationFrame(() => focusEditor())
  }
  // A fit put on screen before it was judged stayed there unsaved whenever it fell short, and
  // the DJ saved it believing it good: a 140 BPM grid already right came out with two zones and
  // a 30 ms step. So Auto judges first, with the batch's own judgement, and the grid on screen
  // changes only for a fit the batch would have adjusted. Anything else leaves the grid and the
  // cues as they were, and the button says why.
  // Auto and then Save was two presses on every track, so an adjusted fit is also saved at once
  // when nothing else waits to be saved on the track and its old grid was measured on the kicks.
  const latest = useRef(state)
  latest.current = state
  const [openedOn] = useState(() =>
    keptDraftOn(cue.contentId, read, queued) === undefined ? state.grid : null,
  )
  const [autoSaid, keepSaid] = useState(() => {
    const told = autoToldOn(cue.contentId)
    return told ? { contentId: cue.contentId, ...told } : null
  })
  const setAutoSaid = (told: {
    contentId: string
    grid: EditableGrid
    result: GridAdjustResult
    before?: GridReplaced
    placedAt?: number
    cuesMs?: number[]
    tried?: boolean
  }) => {
    keepAutoTold(told.contentId, {
      grid: told.grid,
      result: told.result,
      before: told.before,
      placedAt: told.placedAt,
      cuesMs: told.cuesMs,
      tried: told.tried,
    })
    keepSaid(told)
  }
  // Said of the grid it judged: once the track or the grid changes it is about nothing on screen.
  // Told by value of the grid the editor opens on, as after a save that is the grid read back,
  // unless it opens on a draft kept from before, which holds the very grid it judged. rekordbox
  // keeps each beat as a whole millisecond, so what it read back is the grid judged when it
  // stores the very beats that grid rounds to, as the judgement weighs a save. Traktor and Engine
  // keep the beats from the first one in the track and read the grid from the first downbeat
  // they hold, which is another anchor whenever the fit's lies before 0:00 or past the first bar.
  const readBackOf = (told: EditableGrid) => {
    if (!sameGrid(state.grid, programGrid)) return false
    const beats = gridBeats(told, read.durationMs).map((b) => b.ms)
    return rekordboxGrid ? storesTheSame(programBeats, beats) : holdsTheBeats(programBeats, beats)
  }
  // Within the editor what it said holds of the very grid it judged or laid, as undo and redo
  // put back: the DJ's move by hand back onto the same lines is his grid, not Cuadrar's again.
  const said =
    autoSaid?.contentId === cue.contentId &&
    (state.grid === autoSaid.grid ||
      (state.grid === openedOn &&
        (sameGrid(autoSaid.grid, state.grid) || readBackOf(autoSaid.grid)))) &&
    !(autoSaid.placedAt !== undefined && state.past.length < autoSaid.placedAt) &&
    (autoSaid.cuesMs ?? []).every((ms) => state.cues.some((c) => c.ms === ms))
      ? autoSaid.result
      : null
  // A press on this very grid already said a press does nothing here, so the light that asks for
  // one would promise what the next press cannot keep. Another grid is another question. A split
  // is not one of these: Accept tells it of the grid as it was, and a press of Cuadrar lays it.
  const pressedForNothing =
    said?.kind === 'fine' ||
    said?.kind === 'unmeasured' ||
    (said?.kind === 'review' && said.reason.kind !== 'split')
  const litForAuto = asksForAuto && !pressedForNothing
  const saveFailedSays =
    saveFailed || saveRefused || refusedKept || queueRefusedHere
      ? tr(copyOf(cue.contentId).saveFailed)
      : null
  // Only a save of the squared grid that did not go through: a failed save of the cues before
  // the press is about a grid nobody tried to save, which stays squared on screen.
  const unsavedSays = autoSaid?.tried ? saveFailedSays : null
  // A grid on the beats that is not the program's is one a save did not write: the tick would
  // read as the grid being in the program.
  const fineUnsavedSays =
    said?.kind === 'fine' && !sameGrid(state.grid, programGrid) ? saveFailedSays : null
  // The program answers the save after the press was told as adjusted, so the slot turning to
  // «not saved» is news of its own for the live region. Opened already so, it is not.
  const unsavedShown = said?.kind === 'adjusted' && unsavedSays !== null
  // The save of the grid a press adjusted is part of the press: until it comes back the button
  // is at work as its slot is, and a second press would judge the grid it has just laid.
  const fitSaving = (saving && said?.kind === 'adjusted') || runSaving
  const unsavedBefore = useRef(unsavedShown)
  useEffect(() => {
    if (unsavedShown && !unsavedBefore.current) setPressesAnswered((n) => n + 1)
    unsavedBefore.current = unsavedShown
  }, [unsavedShown])
  // What Cuadrar says beside it. How far off the beats the grid reads is the check already
  // taken on opening the track, so it is told before any press without measuring anything more.
  // Only a press hands over the grid it replaced: Accept leaves the split for Cuadrar to lay.
  const splitLaid =
    autoSaid?.before === undefined ? undefined : draftGridEdited(state) ? 'draft' : 'saved'
  const gridViewWhile = (measuringNow: boolean) =>
    gridResultView(tr, i18n.language, cue.contentId, {
      result: said,
      // The tick says the grid is in the program, so it waits for the save to come back taken.
      measuring: measuringNow || fitSaving,
      otherAudio,
      gate,
      noKicks,
      off,
      // The slot speaks of the grid that went unsaved, not of the cues the editor's notice tells.
      saveFailed:
        (unsavedSays ?? fineUnsavedSays) &&
        tr('editor.cues.gridBatch.unsaved', { program: LIBRARY_NAME[programOf(cue.contentId)] }),
      decided: reviewDecided,
      splitLaid,
    })
  // The judgement waits for a fresh reading of the grid, so the button shows it is working and
  // a second press meanwhile starts no second judgement. The verdict comes back only while the
  // grid and cues on screen are still the ones judged: what the DJ did while Surco measured is
  // newer, and a grid they changed is not the one taken as good either.
  const judgingRef = useRef(false)
  const [judging, setJudging] = useState(false)
  // A judgement off readings already heard lands in a frame or two, and a spinner shown at once
  // flashed over the label on every press. It shows after the wait Play's spinner takes; the
  // ref above still turns a second press away at once.
  const [judgingShown, setJudgingShown] = useState(false)
  // The presses of Cuadrar that came back with a verdict, for its live region to say each once.
  // Counted beside what it says, in the same render, so the region reads the press's verdict.
  const [pressesAnswered, setPressesAnswered] = useState(0)
  useEffect(() => {
    if (!judging) {
      setJudgingShown(false)
      return
    }
    const timer = setTimeout(() => setJudgingShown(true), PLAY_SPINNER_DELAY_MS)
    return () => clearTimeout(timer)
  }, [judging])
  const judgeOnScreen = async (
    was: EditableGrid,
    next: EditableGrid,
    heardBpm: number,
    pressed = false,
  ): Promise<GridAdjustResult | null> => {
    const pressedOn = state
    const fittedOn = cue.contentId
    judgingRef.current = true
    setJudging(true)
    try {
      const verdict = await judgeAuto({
        draft: { ...state, grid: was },
        ctx,
        was: ctx.beats,
        stored: sameGrid(was, programGrid) ? programBeats : undefined,
        // A fit an older detector left, handed back when the file cannot be heard now, is shown
        // and never saved on.
        fitted: async () => (gridFit?.stale ? null : { grid: next, heardBpm }),
        durationMs: read.durationMs,
        toleranceMs: tolerance,
        wholeMs: rekordboxGrid,
        checkOf: (beats, kicks = programBeats, asWritten = false) =>
          auditCheckOf(fittedOn, beats, 'high', kicks, asWritten),
      })
      const now = latest.current
      if (
        shownTrack.current !== fittedOn ||
        now.grid !== was ||
        JSON.stringify(wantedOfDraft(now.cues)) !== JSON.stringify(wantedOfDraft(pressedOn.cues))
      )
        return null
      if (verdict.kind === 'adjusted') return verdict
      setAutoSaid({
        contentId: fittedOn,
        grid: was,
        result: verdict,
        ...(verdict.kind === 'review' && verdict.reason.kind === 'cueJump'
          ? { cuesMs: pressedOn.cues.map((c) => c.ms) }
          : {}),
      })
      if (pressed) setPressesAnswered((n) => n + 1)
      return verdict
    } catch (error) {
      window.api.logError(String(error))
      return null
    } finally {
      judgingRef.current = false
      setJudging(false)
    }
  }
  // Suggestions still on screen are waiting for the grid: a save here would count as the DJ's
  // answer for the track and take them away. A save of the DJ's still in the program's queue
  // would become one with this one, and undoing the grid would take their cues with it.
  const aloneNow = useLatest(
    () => unchanged && queued === null && proposals.length === 0 && !saveOff && !savingRef.current,
  )
  // When the fit just laid on screen was, as the step it is in the draft.
  const laidAt = (): number => {
    const laid = latest.current.past.at(-1)
    return laid ? markOfStep(laid) : nextStepAt()
  }
  const autoFit = async (next: EditableGrid) => {
    const was = state.grid
    if (!was || !gridFit || judgingRef.current || savingRef.current) return
    const aloneAtPress = aloneNow.current()
    const fittedOn = cue.contentId
    const adjustedBefore = gridReview && isAdjusted(gridReview) ? gridReview : null
    // As the editor draws it at the press, so a save's read back changes none of its lines.
    const drawnAtPress = grid
    const verdict = await judgeOnScreen(was, next, gridFit.bpm, true)
    if (verdict?.kind !== 'adjusted') return
    const before = {
      grid: was,
      beats: drawnAtPress,
      moveMs: gridMoveMs(was, next, read.durationMs),
    }
    // Suggestions or a save that came while Surco measured are work in hand by now as much.
    const alone = aloneAtPress && aloneNow.current()
    const split = splitsOneTempo(was, next)
    // Drawn at once, so the save below writes the draft on screen and not one a render behind.
    // Told in the same commit as the grid, so the new lines move into place from the old ones
    // before a frame shows them already there.
    flushSync(() => {
      setGridPressed(false)
      fitGridTo(next)
      setAutoSaid({ contentId: fittedOn, grid: next, result: split ? SPLIT : verdict, before })
    })
    setPressesAnswered((n) => n + 1)
    // The DJ sees the split over the wave and saves it himself, or not.
    if (split) return
    if (!alone || verdict.beforeMs === null) return
    const at = laidAt()
    const save = async () => {
      const saved = await saveFitted(next, verdict, latest.current)
      if (saved) keepAutoSavedGrid({ ...saved.before, review: adjustedBefore ?? undefined }, at)
    }
    await keepUnanswered(fittedOn, at, save())
  }
  // The save of a fit judged adjusted, laid on screen by the caller: the grid and cues it
  // replaced come back for undo once the program took it, and null when it did not. One the
  // library queue keeps but could not write (the collection read-only) reads as taken, since it
  // waits there, and is told refused: it is not in the program. One that only waits for the
  // program to close is not refused, as the queue tells no refusal for that.
  // accepted is the review's Accept, with the grid and cues it was judged on: its entry in To
  // review stays until the grid is in the program, or waits there only for it to close, since a
  // save not written leaves its question open.
  const withdrawRefused = async (left: GridLeft): Promise<boolean> => {
    const asked = { ...queuedCuesQuery(cue.contentId), staleTime: 0 }
    const waiting = await queryClient.fetchQuery(asked).catch(() => null)
    if (!waiting || !queuedAsLeft(waiting, left)) return false
    // Not taken out, it still waits refused, and is told so.
    const out = await window.api.cues.undo(cue.contentId).then(
      () => true,
      (error) => {
        window.api.logError(String(error))
        return false
      },
    )
    if (!out) return false
    keepQueueRefused(cue.contentId, false)
    await queryClient.fetchQuery(asked).catch(() => null)
    return true
  }
  const saveFitted = async (
    next: EditableGrid,
    verdict: GridAdjustResult & { kind: 'adjusted' },
    shown: CueDraft,
    accepted?: { grid: EditableGrid; cues: CueDraft['cues'] },
  ): Promise<{ before: GridBefore; refused: boolean } | null> => {
    const from = accepted ?? state
    const was = from.grid
    const fittedOn = cue.contentId
    const adjustedBefore = gridReview && isAdjusted(gridReview) ? gridReview : null
    // Only the draft that was judged is saved unasked, cues and all.
    if (
      !was ||
      !sameGrid(shown.grid, next) ||
      JSON.stringify(wantedOfDraft(shown.cues)) !==
        JSON.stringify(wantedOfDraft(verdict.draft.cues)) ||
      savingRef.current
    )
      return null
    const left = { grid: next, cues: shown.cues.map(({ ms, kind }) => ({ ms, kind })) }
    savingRef.current = true
    setSaving(true)
    // rekordbox refuses some saves with a notice and no error, so a save that resolved is
    // checked on the track itself before it is told as saved and offered to undo.
    // Until its entry in To review tells the grid saved here, the track does not read as that
    // entry says, and it must not be retired for it.
    const entryTold = surcoSavesGrid(fittedOn)
    const hear = hearQueueAnswer(cue.contentId, cue.path)
    // What follows the write can fail too, and is then a save that failed: left to throw,
    // the editor stayed saving for good, with no Save and no undo.
    const saved = await saveDraft(shown, false, !accepted).catch((error) => {
      window.api.logError(String(error))
      setSaveFailed(true)
      return false
    })
    // Only a track seen without the grid is a refused save, or one not read whose save the program
    // turned down. One that could not be read otherwise may well hold it, and its way back is kept,
    // as the batch keeps its entry.
    const seen = saved
      ? await saveTaken(queryClient, fittedOn, left, storedBy(cueProgramOf(fittedOn)))
      : null
    const answer = hear()
    const taken = saved && (seen ?? answer !== 'turnedDown')
    const refused = answer === 'refused'
    // The DJ under a quick review saw the Accept refused and goes on: left in the queue it would
    // be written unseen once the collection can be written. Only the save it sent goes, as the
    // way back of a grid Surco saved takes one still waiting out; it is then a save not taken.
    const withdrawn = accepted !== undefined && taken && refused && (await withdrawRefused(left))
    if (taken && refused && !withdrawn) keepQueueRefused(fittedOn, true, cue.path)
    if (accepted && taken && !refused)
      forgetGridReviews(queryClient, settings, [fittedOn], { keepAdjusted: fittedOn }).catch(
        (error) => window.api.logError(String(error)),
      )
    if (taken && adjustedBefore)
      await leftAnew(queryClient, adjustedBefore, left, verdict.afterMs).catch((error) =>
        window.api.logError(String(error)),
      )
    entryTold()
    savingRef.current = false
    setSaving(false)
    if (saved && (!taken || withdrawn)) keepRefused(fittedOn, shown)
    return taken
      ? {
          before: {
            contentId: fittedOn,
            path: cue.path,
            label: cue.label,
            flowId: state.flowId,
            grid: was,
            cues: from.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
            left,
          },
          refused,
        }
      : null
  }
  const squareAt = (grid: EditableGrid, fit: GridFit, atMs: number) =>
    editorFitOf(grid, fit, atMs, programBeats, rekordboxGrid, programGrid)
  // A track measured before the grid engine had its say has a fit without the engine's data.
  // Where the engine asks for it, Cuadrar hears that one track again first, as working as a
  // judgement: only on this press, where the DJ asked for the grid and sees it land, never in a
  // batch, an Accept or the background. Heard once per track; with no data it squares as before.
  // Where the engine asks nothing the press goes to autoFit before anything else, as it always
  // did. atMs: the playhead at the press, which runs on while the track is heard again.
  const pressCuadrar = async (next: EditableGrid, atMs: number) => {
    const was = state.grid
    if (
      !was ||
      !gridFit ||
      gridFit.stale ||
      !gridEngine.lays ||
      !engineSays(() =>
        gridEngine.wantsMeasure(gridLayingOf(was, gridFit, atMs, programBeats, rekordboxGrid)),
      )
    ) {
      void autoFit(next)
      return
    }
    if (judgingRef.current || savingRef.current) return
    const fittedOn = cue.contentId
    judgingRef.current = true
    setJudging(true)
    const heard = await window.api.cues.gridFit(fittedOn, 'engine').catch(() => null)
    judgingRef.current = false
    setJudging(false)
    // Kept for the track even when the press is dropped below, so the next press needs no
    // hearing. What the DJ did meanwhile (another track, a grid moved, full screen opened, which
    // mounts the editor anew) is newer than the press, which then lays nothing.
    if (heard?.engineData !== undefined)
      queryClient.setQueryData(gridFitQuery(fittedOn).queryKey, heard)
    if (shownTrack.current !== fittedOn || latest.current.grid !== was) return
    void autoFit(heard?.engineData === undefined ? next : squareAt(was, heard, atMs))
  }
  // A track of a quick review arrives with what Cuadrar would lay already judged by Cuadrar's own
  // judgement, and drawn without touching the draft: leaving it undecided leaves nothing
  // unsaved. Judged once per run and track, the verdict holds while the grid it was judged on is
  // the one on screen.
  const [reviewJudged, setJudgedHere] = useState<ReviewJudged | null>(
    () => (reviewKey && reviewJudgedKept.get(reviewKey)) || null,
  )
  const setReviewJudged = (judged: ReviewJudged) => {
    keepReviewJudged(judged)
    setJudgedHere(judged)
  }
  const reviewAsked = useRef<string | null>(null)
  // A save by hand of cues alone leaves the grid judged on screen under cues the judgement never
  // saw: once ⌘Z takes back that save's decision (not its cues), the track is judged again on
  // what the program holds now. Not while an Accept saves, whose own cues are the proposal's.
  const cuesOnScreen = JSON.stringify(wantedOfDraft(state.cues))
  const judgedOnOtherCues =
    reviewJudged !== null &&
    reviewJudged.key === reviewKey &&
    reviewJudged.was !== null &&
    unchanged &&
    queued === null &&
    !runSaving &&
    sameGrid(reviewJudged.was, state.grid) &&
    cuesOnScreen !== JSON.stringify(wantedOfDraft(reviewJudged.cues))
  const reviewAskKey = `${reviewKey}|${cuesOnScreen}`
  const reviewAsk = reviewing
    ? proposalToJudge(reviewing, {
        gridFingerprint: read.gridFingerprint,
        onProgramGrid: unchanged && sameGrid(state.grid, programGrid),
      })
    : null
  // As a press of Cuadrar at 0:00 lays it, hearing the track again first where the engine asks.
  const reviewFitOf = async (was: EditableGrid, fit: GridFit) => {
    if (
      !fit.stale &&
      gridEngine.lays &&
      engineSays(() =>
        gridEngine.wantsMeasure(gridLayingOf(was, fit, 0, programBeats, rekordboxGrid)),
      )
    ) {
      const heard = await window.api.cues.gridFit(cue.contentId, 'engine').catch(() => null)
      if (heard?.engineData !== undefined) {
        queryClient.setQueryData(gridFitQuery(cue.contentId).queryKey, heard)
        return { grid: squareAt(was, heard, 0), heardBpm: fit.bpm }
      }
    }
    return { grid: squareAt(was, fit, 0), heardBpm: fit.bpm }
  }
  useEffect(() => {
    if (
      !reviewKey ||
      reviewAsk === null ||
      reviewDecided !== undefined ||
      reviewAsked.current === reviewAskKey ||
      (reviewJudged?.key === reviewKey && !judgedOnOtherCues)
    )
      return
    const was = state.grid
    const blocked = !was || gridOff !== null || (reviewAsk === 'compute' && noKicks)
    if (!blocked && reviewAsk === 'compute' && !gridFit) return
    reviewAsked.current = reviewAskKey
    const judgedOn = { key: reviewKey, was, cues: state.cues, beats: grid }
    if (blocked || !was) {
      setReviewJudged({ ...judgedOn, proposal: null })
      return
    }
    const dropped = hearingsDropped.get(cue.contentId)
    void (async () => {
      const proposed =
        reviewAsk === 'compute' && gridFit ? await reviewFitOf(was, gridFit) : reviewAsk
      if (proposed === 'compute') return
      const verdict = await judgeOnScreen(was, proposed.grid, proposed.heardBpm)
      if (hearingsDropped.get(cue.contentId) !== dropped) return
      setReviewJudged({
        ...judgedOn,
        proposal: verdict?.kind === 'adjusted' ? { grid: proposed.grid, verdict } : null,
      })
    })()
  })
  const reviewMeasuring =
    reviewKey !== null &&
    reviewAsk !== null &&
    reviewDecided === undefined &&
    (reviewJudged?.key !== reviewKey || judgedOnOtherCues)
  const runHeard =
    reviewing !== null &&
    !reviewMeasuring &&
    !judging &&
    (gridOff !== null ||
      (!fitting &&
        !auditing &&
        !fineReading &&
        audit !== undefined &&
        (gridFit !== null || noKicks)))
  useEffect(() => {
    onRunHeard?.(runHeard ? cue.contentId : null)
  }, [onRunHeard, runHeard, cue.contentId])
  const reviewHere =
    reviewJudged !== null && reviewJudged.key === reviewKey && reviewDecided === undefined
      ? reviewJudged
      : null
  // An Accept the program did not write leaves the proposal laid, the track's only change, kept
  // unsaved or waiting refused in the library queue: Accept sends it again.
  const reviewLaidUnsaved =
    reviewHere?.proposal != null &&
    (queueRefusedHere || refusedKept) &&
    sameGrid(reviewHere.proposal.grid, state.grid) &&
    JSON.stringify(wantedOfDraft(state.cues)) ===
      JSON.stringify(wantedOfDraft(reviewHere.proposal.verdict.draft.cues))
  // The grid it was judged on, written back by ⌘Z, reads as another tempo in its last decimals:
  // the program rounds each beat to the millisecond. Holding those very beats, it is that grid.
  // The proposal moves the cues it was judged with: drawn over cues the DJ added, moved or took
  // out since, those would not show.
  const reviewCuesJudged =
    reviewHere !== null &&
    JSON.stringify(wantedOfDraft(state.cues)) === JSON.stringify(wantedOfDraft(reviewHere.cues))
  const reviewProposal =
    reviewHere &&
    ((reviewCuesJudged &&
      (sameGrid(reviewHere.was, state.grid) ||
        (reviewHere.was !== null && readBackOf(reviewHere.was)))) ||
      reviewLaidUnsaved)
      ? reviewHere.proposal
      : null
  const reviewAcceptable =
    reviewProposal !== null &&
    !saving &&
    (aloneNow.current() ||
      (reviewLaidUnsaved &&
        (queueRefusedHere ? unchanged : queued === null) &&
        proposals.length === 0 &&
        !saveOff))
  const hadProposal = reviewJudged?.key === reviewKey && reviewJudged?.proposal != null
  const proposedGrid = reviewProposal ? gridBeats(reviewProposal.grid, read.durationMs) : null
  // Placed once judged, where the proposal moves the program's grid the most.
  useEffect(() => {
    if (!reviewKey || !audit || auditStale || reviewMeasuring || !placeReviewed(reviewKey)) return
    const ms = judgingPointMs(audit.windows, grid, proposedGrid ?? undefined)
    if (ms === null) return
    // The detail is centred on the playhead: a bar less than half a window from 0:00 opens with
    // the wave from 0:00 rather than half of it empty.
    const view = detailWindow(ctx.beats, ms, zoom)
    onPlayhead(Math.max(ms, (view.toMs - view.fromMs) / 2))
  })
  const proposedCues = reviewProposal?.verdict.draft.cues.map((c) => ({
    ...c,
    pending: pending(c),
    locked: state.locked.includes(c.key),
  }))
  // An Accept still saving is the track's decision already, and so is a Leave still being written,
  // though the DJ went to another track and back and the editor is a new one.
  const acceptReviewed = async () => {
    if (!reviewAcceptable || !reviewProposal || !reviewing || !reviewHere?.was) return
    const { grid: next, verdict } = reviewProposal
    const { was, cues: wasCues, beats } = reviewHere
    const contentId = reviewing.contentId
    if (unansweredSave(contentId)) return
    const before = { grid: was, beats, moveMs: gridMoveMs(was, next, read.durationMs) }
    const savingKey = reviewKey as string
    keepRunSaving(savingKey, true)
    try {
      finishGridJump()
      const laysIt = !sameGrid(state.grid, next)
      if (laysIt) flushSync(() => fitGridTo(next))
      const at = laysIt ? laidAt() : nextStepAt()
      setAutoSaid({ contentId, grid: next, result: verdict, before })
      const save = async () => {
        const saved = await saveFitted(next, verdict, latest.current, { grid: was, cues: wasCues })
        // From here and not from the editor's state: a save through the program's queue mounts
        // the editor anew before it answers.
        if (saved && !saved.refused)
          dispatchRun({
            type: 'decided',
            step: { at, contentId, kind: 'accepted', before: saved.before },
          })
      }
      await keepUnanswered(contentId, at, save())
    } finally {
      keepRunSaving(savingKey, false)
    }
  }
  const leaveReviewed = async () => {
    if (!reviewing || reviewDecided !== undefined || savingRef.current || runSavingNow(reviewKey))
      return
    const { contentId, entry } = reviewing
    if (unansweredSave(contentId)) return
    onReviewTried()
    const at = nextStepAt()
    const leave = async () => {
      try {
        if (!(await reviewGrid(queryClient, entry, read.gridFingerprint))) {
          window.api.logError(`grid of ${contentId} left to review`)
          onNotReviewed()
          return
        }
      } catch (error) {
        window.api.logError(String(error))
        onNotReviewed()
        return
      }
      dispatchRun({ type: 'decided', step: { at, contentId, kind: 'left' } })
    }
    await keepUnanswered(contentId, at, leave())
  }
  // A save leaves the draft no step to go back: the editor opens again on what the program
  // holds. Undo right after Auto saved puts the grid and cues back as they were and saves them.
  // Steps of the draft are newer than that save, so they are undone first, and the save only
  // once none is left.
  const autoSaved = useAutoSavedGrid(cue.contentId) && state.past.length === 0
  // Redo of that undo writes the save again. An edit of the draft is newer than it, so it is
  // forgotten then, as any redo is.
  const draftEdited = state.past.length > 0
  useEffect(() => {
    if (draftEdited) forgetUndoneAutoSavedGrid(cue.contentId)
  }, [draftEdited, cue.contentId])
  // Putting back or undoing what Surco wrote restores what the program held, so the other
  // audio's gate on saving does not hold it.
  const puttable = (contentId: string) => canSave || cueProgramOf(contentId).collectionGate === null
  // The run's last decision, taken back from whichever track is on screen. A grid the program no
  // longer holds as Surco saved it is not given back, and the decision stays.
  const undoRunDecision = async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    await undoLastDecision(queryClient, twinSettings, puttable, sayNotBackInReview)
    savingRef.current = false
    setSaving(false)
  }
  const onRunKey = (key: Exclude<RunKey, null>) => {
    if (key === 'accept') void acceptReviewed()
    else if (key === 'leave') void leaveReviewed()
    else if (key === 'next' || key === 'prev')
      dispatchRun({ type: 'step', dir: key === 'next' ? 1 : -1 })
    else if (key === 'advance') dispatchRun({ type: 'advance' })
    else if (key === 'undo') run({ type: 'undo' })
  }
  const { pause: pauseAudition } = audition
  useEffect(() => {
    if (runEnd) pauseAudition()
  }, [runEnd, pauseAudition])
  const [autoNotBack, setAutoNotBack] = useState(false)
  // In the bar: with its grid back, the track has no notice here.
  const sayOfReview = (what: 'notListed' | 'stillListed') =>
    line.arrive({
      text: tr(`editor.cues.gridBatch.${what}`, { count: 1 }),
      tone: 'warn',
      testid: 'app-notice',
    })
  const undoAutoSave = async () => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    const put = await undoAutoSavedGrid(queryClient, twinSettings, puttable).catch(() => null)
    savingRef.current = false
    setSaving(false)
    setSaveFailed(put === null || put.failed)
    setAutoNotBack(put !== null && put.skipped.length > 0)
    if (put?.notListed) sayOfReview('notListed')
  }
  const redoAutoSave = async (at: number) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    const put = await redoAutoSavedGrid(queryClient, twinSettings, puttable, at).catch(() => null)
    savingRef.current = false
    setSaving(false)
    setSaveFailed(put === null || put.failed)
    setAutoNotBack(put !== null && put.skipped.length > 0)
    if (put?.notListed) sayOfReview('notListed')
  }
  // Presses that waited run one after another, and each reads what the one before left: the draft
  // has to be on screen before the next one looks. Gone with the editor, so that a press still
  // waiting writes nothing on a track the DJ left.
  useLayoutEffect(() => {
    cueUndo.back = () => flushSync(() => dispatch({ type: 'undo' }))
    cueUndo.unsave = undoAutoSave
    cueUndo.forward = (at) => {
      if (autoSaveIsNext(cueUndo)) return redoAutoSave(at)
      const steps = cueUndo.past.length
      flushSync(() => dispatch({ type: 'redo' }))
      const back = cueUndo.past.at(-1)
      if (back && cueUndo.past.length > steps) markStep(back, at)
    }
    return () => {
      cueUndo.back = undefined
      cueUndo.unsave = undefined
      cueUndo.forward = undefined
    }
  })
  const [gridNotBack, setGridNotBack] = useState(false)
  const putReviewedGridBack = async () => {
    const entry = gridReview ?? otherAudioBack
    if (savingRef.current || !entry) return
    savingRef.current = true
    setSaving(true)
    const put = await putGridBack(queryClient, twinSettings, puttable, [entry]).catch(() => null)
    savingRef.current = false
    setSaving(false)
    setSaveFailed(put === null || put.failed)
    setGridNotBack(put !== null && put.skipped.length > 0)
    if (put?.stillListed) sayOfReview('stillListed')
  }
  // The analysis is of this recording but sits a few frames off the file, edited since. The DJ
  // keeps editing and saving by ear; the notice says by how much and offers to relocate. The
  // measure decodes the file, so it is asked only of such a track, once per file and analysis.
  const { data: reviews } = useQuery(gridReviewsQuery)
  const shiftedHere =
    read.format !== undefined &&
    shiftedAudio({ analysisMs: read.analysisMs, fileMs: read.fileMs, format: read.format }) &&
    reviews !== undefined &&
    !audioReviewedIn(reviews, cue.contentId, read)
  // A track analysed on another audio altogether may be the same music moved piece by piece,
  // and a sure measure relocates it the same way. Not over a grid Surco saved there: fitted on
  // today's audio, not stored on the old one, relocating it would move it off.
  const coarseMeasured = coarse && otherAudioBack === undefined
  const shiftMeasure = useQuery({
    queryKey: ['analysis-shift', cue.contentId, read.analysisMs, read.fileMs],
    // A measure that failed is not taken again by every editor mounted on the track, so it is
    // logged once; the track reads as not sure until its file or analysis change.
    queryFn: () =>
      window.api.cues.analysisShift(cue.contentId).catch((error: unknown) => {
        window.api.logError(String(error))
        throw error
      }),
    enabled: (shiftedHere || coarseMeasured) && !state.relocated,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    retryOnMount: false,
  })
  // Without a stored grid to start from, Relocate would move nothing. Short of a sure measure
  // a track of another audio keeps the notice it had, with nothing to review. A file whose wave
  // main cannot draw would have the relocation's save refused, so it counts as not sure.
  const relocatable = !!shiftMeasure.data?.sure && shiftMeasure.data.relocatable !== false
  const shiftState: AnalysisShiftState | null = coarse
    ? state.relocated
      ? 'relocated'
      : coarseMeasured && relocatable && programGrid
        ? 'measured'
        : null
    : !shiftedHere
      ? null
      : state.relocated
        ? 'relocated'
        : shiftMeasure.data === undefined && !shiftMeasure.isError
          ? 'measuring'
          : relocatable && programGrid
            ? 'measured'
            : 'unsure'
  const toldIfNot = async (reviewed: Promise<boolean>): Promise<boolean> => {
    onReviewTried()
    const taken = await reviewed.catch((error) => {
      window.api.logError(String(error))
      return false
    })
    if (!taken) onNotReviewed()
    return taken
  }
  const pressNotice = () => {
    focusEditor()
    onReviewTried()
  }
  const shiftNotice = shiftState && (
    <AnalysisShiftNotice
      state={shiftState}
      pieces={shiftMeasure.data?.pieces ?? []}
      contentId={cue.contentId}
      compact={!maximized}
      busy={saving}
      failed={notReviewed}
      onRelocate={() => {
        pressNotice()
        // The pieces are on the timeline of the analysis rekordbox holds, the one its grid was
        // stored on: the draft's grid may have moved already.
        if (shiftMeasure.data && programGrid)
          dispatch({ type: 'relocate', pieces: shiftMeasure.data.pieces, grid: programGrid })
      }}
      onReviewed={() => {
        focusEditor()
        void toldIfNot(reviewShiftedAudio(queryClient, gridRefIn(settings, cue.contentId), read))
      }}
    />
  )
  // The notice goes with its entry, so the editor takes the focus back while it still can.
  const reviewNotice: GridReviewProps | null = shiftNotice
    ? null
    : coarse
      ? {
          entry: { contentId: cue.contentId, at: 0, state: OTHER_AUDIO_ASIDE },
          busy: saving,
          notBack: gridNotBack,
          canGoBack: otherAudioBack !== undefined,
          onBack: () => {
            focusEditor()
            void putReviewedGridBack()
          },
          onDone: () => {},
        }
      : gridReview
        ? {
            entry: gridReview,
            busy: saving,
            notBack: gridNotBack,
            notReviewed: notReviewed !== null,
            onBack: () => {
              focusEditor()
              onReviewTried()
              void putReviewedGridBack()
            },
            onDone: () => {
              focusEditor()
              const taken = toldIfNot(reviewGrid(queryClient, gridReview, read.gridFingerprint))
              // The DJ has looked at the track, so what Surco had to say of its conversion is
              // answered with it, as the Reviewed of that notice answers this one.
              if (replaced)
                review(replaced.newPath).catch(async (error) => {
                  window.api.logError(String(error))
                  if (await taken) onConversionKept()
                })
            },
          }
        : null
  // Under a quick review, Leave is the track's Reviewed.
  const gridNotice = reviewing
    ? null
    : shiftNotice || (reviewNotice && <GridReviewNotice {...reviewNotice} />)
  const copy = copyOf(cue.contentId)
  const savesInAll = (contentId: string) =>
    savable(contentId) &&
    !readsOtherAudio(queryClient, contentId) &&
    !(lengthPending && contentId === cue.contentId)
  const unsavedTracks = [...unsavedSet].filter(savesInAll).length
  const savingAll = useSavingAll()
  const saveAll = async () => {
    if (acceptingRef.current) {
      saveAfterAccept.current = 'all'
      return
    }
    if (savingAllNow()) return
    const draft = finishGridJump()
    // A track of the lot that still holds suggestions nobody answered is half done: learning
    // from it would teach a «no» where the DJ said nothing. Told now, as a wait could answer
    // them meanwhile. Not the open track: the DJ is looking at it, and its save is his answer.
    const waiting = new Set(
      [...unsavedCueTracks()].filter(
        (id) => id !== cue.contentId && autoMarkOf(id)?.kind === 'proposed',
      ),
    )
    // A session reset meanwhile, for another collection, gets none of this Save all's refused
    // drafts nor its end, which would free a Save all of the new session.
    const session = cueSessionGeneration()
    const answers = new Map<string, () => QueueAnswer | null>()
    keepSavingAll(true)
    try {
      await forgetStaleDrafts(queryClient)
      const mine = draftsToSave().filter((r) => savesInAll(r.contentId))
      const kept = new Map(keptDrafts().map((d) => [d.contentId, d.draft]))
      const readBefore = new Map(
        mine.map((r) => [
          r.contentId,
          queryClient.getQueryData<TrackCues>(trackCuesQuery(r.contentId).queryKey),
        ]),
      )
      const twins = await twinRequests(keptDrafts().filter((d) => savesInAll(d.contentId)))
      for (const r of mine) answers.set(r.contentId, hearQueueAnswer(r.contentId, r.path))
      await send([...mine, ...twins], draft, true, waiting)
      // The program refuses some saves with a notice and no error, as it does the DJ's own save
      // of one track, so each track of the lot counts only once it reads as saved, or unread, unless
      // the program turned it down. One on Surco's own grid is not read, as rekordbox moves its cues
      // onto its beats once it analyses, and one the save left unsaved anyway is not asked about.
      const unsaved = unsavedCueTracks()
      const sent = mine.filter((r) => !unsaved.has(r.contentId))
      // Each check waits for its own track's writes only, so a track turned down is kept and
      // told at once and not after the slowest of the lot. Told on that track alone: the open
      // one, taken, would read as not saved. Four at a time: each reads the whole track in the
      // main process. One that fails is logged and leaves the rest to finish their own.
      await mapWithConcurrency(sent, CHECKS_AT_ONCE, async (r) => {
        try {
          const left = {
            grid: r.grid ?? null,
            cues: r.wanted.map(({ ms, kind }) => ({ ms, kind })),
          }
          if (r.provisional) await window.api.cues.settle(r.contentId).catch(() => {})
          const seen = r.provisional
            ? null
            : await saveTaken(
                queryClient,
                r.contentId,
                left,
                storedBy(cueProgramOf(r.contentId)),
              ).catch(() => null)
          const answer = answers.get(r.contentId)?.()
          const taken = seen ?? answer !== 'turnedDown'
          if (taken && !r.provisional)
            await answerRelocated(queryClient, settings, r, readBefore.get(r.contentId))
          if (taken || cueSessionGeneration() !== session) return
          const shown = r.contentId === cue.contentId ? draft : kept.get(r.contentId)
          if (shown) keepRefused(r.contentId, shown, r)
        } catch (error) {
          window.api.logError(String(error))
        }
      })
    } finally {
      for (const stopHearing of answers.values()) stopHearing()
      if (cueSessionGeneration() === session) keepSavingAll(false)
    }
  }
  useEffect(() => {
    // A Save all still running holds it too: no save starts meanwhile, and clearing it then
    // would lose the DJ's save.
    const then = saveAfterAccept.current
    if (accepting || savingAll || then === null) return
    saveAfterAccept.current = null
    if (then === 'all') void saveAll()
    else if (!unchanged && !saveHeld) void saveWith(then)
  })
  const savableUnsaved = new Set([...unsavedSet].filter(savesInAll))
  const saveAllLabel = tr(saveAllKey(savableUnsaved), { count: unsavedTracks })
  // The body names only this track's program, so the menu line may drop the program only
  // when every pending track lands there too.
  const saveAllMenuLabel = [...savableUnsaved].every(
    (id) => programOf(id) === programOf(cue.contentId),
  )
    ? tr('editor.cues.saveAllShort', { count: unsavedTracks })
    : saveAllLabel
  const clearAll = () => {
    dispatch({ type: 'clear' })
    focusEditor()
  }
  useEffect(() => {
    if (!actionsRef) return
    actionsRef.current = {
      ...(unsavedTracks > 1
        ? { saveAll: { label: saveAllLabel, saving: savingAll, run: () => void saveAll() } }
        : {}),
      ...(maximized ? { clearAll: { enabled: clearable, run: clearAll } } : {}),
    }
    return () => {
      actionsRef.current = null
    }
  })
  const saveMenu = useSplitMenu()
  const discardable = !unchanged || queued !== null
  const severalUnsaved = unsavedTracks > 1
  const flowOptions = useMemo(
    () => [
      ...flows.map((f) => flowOption(f, tr, 'cues-flow', ctx.slots)),
      { value: MANUAL_CUE_FLOW, label: tr('editor.cues.manualMode'), divided: true },
    ],
    [flows, tr, ctx.slots],
  )
  const discard = () => {
    if (acceptedHere.current && proposed && proposed.length > 0)
      keepAutoMark(cue.contentId, { kind: 'proposed', proposals: proposed, grid: proposedOn })
    onDiscard()
  }
  const discardButton = discardable && (
    <button
      type="button"
      data-testid={maximized ? 'cues-undo' : 'cues-discard'}
      aria-label={tr('editor.cues.discard')}
      onClick={discard}
      className={`press flex shrink-0 items-center justify-center text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg ${
        maximized ? 'h-8 w-8 rounded-lg' : 'h-6 w-6 rounded-md'
      }`}
    >
      <Tooltip label={tr('editor.cues.discard')} />
      <CircleX className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
  const saveLabel =
    saveThen === 'next' ? tr('editor.cues.saveAndNext', { save: tr(copy.save) }) : tr(copy.save)
  const saveSplit = (
    <div ref={saveMenu.ref} className={`relative flex shrink-0 ${maximized ? 'ml-1' : ''}`}>
      <button
        type="button"
        data-testid="cues-save"
        disabled={nothingToSave || saveHeld || saving || savingAll}
        data-filled={!nothingToSave}
        aria-label={saveLabel}
        onClick={() => void saveWith(saveThen)}
        // Full screen draws it as a bare word, as the mix decks draw Cue: faint with nothing to
        // save, the accent once there is. The folded row keeps its fill to stand out in the text.
        // With no box, a faint Save beside its live arrow read as one enabled word, so full
        // screen dims it as any disabled control.
        className={`press grid shrink-0 whitespace-nowrap text-xs font-semibold ${
          maximized ? 'h-8 rounded-l-lg px-3' : 'h-6 rounded-l-md px-2.5'
        } ${
          nothingToSave
            ? maximized
              ? 'text-fg-dim opacity-40'
              : 'text-fg-dim'
            : maximized
              ? 'text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40'
              : 'border-transparent bg-[var(--color-accent-soft)] text-[var(--color-accent)] hover:bg-[var(--color-accent)]/25 disabled:opacity-40 disabled:hover:bg-[var(--color-accent-soft)]'
        }`}
      >
        {/* The full-screen body already says where it saves, so its tooltip says only how. */}
        <Tooltip
          label={
            otherAudio && gridOff
              ? gridOff
              : maximized
                ? tr(saveThen === 'next' ? 'editor.cues.saveNextShort' : 'editor.cues.saveShort')
                : saveLabel
          }
          hint={formatShortcut(['mod', 's'], isMacOS())}
        />
        {/* The same words in both ways, so switching the way never resizes the body; the menu's
            check and the body's name say which. The folded row has no room for the program. */}
        <span data-testid="cues-save-label" className="self-center">
          {maximized ? tr(copy.save) : tr('editor.cues.saveShort')}
        </span>
      </button>
      <button
        type="button"
        data-testid="cues-save-more"
        ref={saveMenu.toggleRef}
        // On another audio the menu still writes the other tracks pending with Save all; with
        // none it would only pick how a save this track cannot make goes.
        disabled={savingAll || (otherAudio && !severalUnsaved)}
        aria-label={tr('editor.cues.saveMore')}
        aria-haspopup="menu"
        aria-expanded={saveMenu.open}
        onClick={() => saveMenu.setOpen((v) => !v)}
        className={`press flex shrink-0 items-center text-xs font-semibold tabular-nums disabled:pointer-events-none disabled:opacity-40 ${
          maximized
            ? `h-8 gap-0.5 rounded-r-lg pr-2 pl-1.5 hover:bg-[var(--color-hover)] ${
                nothingToSave ? 'text-fg-dim hover:text-fg' : 'text-[var(--color-accent)]'
              }`
            : `h-6 w-[18px] justify-center rounded-r-md border-l ${
                nothingToSave
                  ? 'border-[var(--color-line-strong)] text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg'
                  : 'border-[var(--color-accent)]/25 bg-[var(--color-accent-soft)] text-[var(--color-accent)] hover:bg-[var(--color-accent)]/25'
              }`
        }`}
      >
        <ChevronDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {saveMenu.open && (
        <div
          ref={saveMenu.menuRef}
          data-bare={saveMenu.keyed}
          role="menu"
          aria-label={tr('editor.cues.saveMore')}
          onKeyDown={saveMenu.onMenuKeyDown}
          onClickCapture={ignoreDisabledClick}
          className={`${maximized ? SPLIT_MENU_DOWN : SPLIT_MENU} w-auto min-w-56`}
        >
          {SAVE_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              data-testid={`cues-save-mode-${mode}`}
              role="menuitemradio"
              aria-checked={mode === saveThen}
              onClick={() => {
                saveMenu.setOpen(false)
                // Under a quick review every save stays, and the DJ's choice is kept for after it.
                if (!runOn) onSaveThen?.(mode)
                if (!nothingToSave && !saveHeld && !saving && !savingAll) void saveWith(mode)
              }}
              className={`${SPLIT_ITEM} gap-3 whitespace-nowrap ${
                mode === saveThen ? 'font-medium text-[var(--color-accent)]' : ''
              }`}
            >
              {mode === 'next' ? tr('editor.cues.saveNextShort') : tr('editor.cues.saveShort')}
              <Check
                data-testid={`cues-save-mode-${mode}-check`}
                className="h-3.5 w-3.5"
                strokeWidth={2.5}
                aria-hidden="true"
                style={mode === saveThen ? undefined : { visibility: 'hidden' }}
              />
            </button>
          ))}
          {severalUnsaved && (
            <>
              <hr className="my-1 border-0 border-t border-[var(--color-line)]" />
              <button
                type="button"
                data-testid="cues-save-all"
                role="menuitem"
                aria-disabled={savingAll || undefined}
                onClick={() => {
                  saveMenu.setOpen(false)
                  void saveAll()
                }}
                className={`${SPLIT_ITEM} whitespace-nowrap aria-disabled:opacity-40`}
              >
                {saveAllMenuLabel}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
  const undoButton = (
    <button
      type="button"
      data-testid="cues-step-back"
      aria-label={tr('editor.cues.undo')}
      disabled={state.past.length === 0 && !autoSaved}
      onClick={() => {
        if (autoSaved)
          queueUndo(() => {
            if (autoSaveIsLast(cueUndo)) return cueUndo.unsave?.()
          })
        else dispatch({ type: 'undo' })
        if (maximized) focusEditor()
      }}
      className={`press flex shrink-0 items-center justify-center text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg disabled:pointer-events-none disabled:opacity-40 ${
        maximized ? 'h-8 w-8 rounded-lg' : 'h-6 w-6 rounded-md'
      }`}
    >
      <Tooltip label={tr('editor.cues.undo')} hint={formatShortcut(['mod', 'z'], isMacOS())} />
      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
  const autoHeight = maximized ? 'h-8 rounded-lg px-3' : 'h-6 rounded-md px-2'
  const acceptLabel = tr('editor.cues.auto.accept', { count: proposals.length })
  const gridLabel = tr('editor.cues.auto.grid')
  const discardLabel = tr('editor.cues.auto.discard', { count: proposals.length })
  const sureCount = proposals.filter((p) => p.sure).length
  const offGrid = provisional
    ? []
    : offGridCues(state.cues, ctx.beats, settings.cueGridTolerance).map(({ cue, driftMs }) => ({
        key: cue.key,
        kind: cue.kind,
        ms: cue.ms,
        driftMs,
      }))
  const offGridKeys = offGrid.map((o) => o.key)
  const offGridBar = (
    <CueOffGridBar
      off={offGrid}
      spaced={!maximized}
      onShiftGrid={
        maximized && gridOff === null && state.grid && !state.grid.zones
          ? (ms) => {
              if (state.grid) setGrid(shiftGrid(state.grid, ms))
              focusEditor()
            }
          : undefined
      }
      onGo={(ms) => {
        seekTo(ms)
        focusEditor()
      }}
      onSnap={() => {
        dispatch({ type: 'snap-to-beat', keys: offGrid.map((o) => o.key) })
        focusEditor()
      }}
    />
  )
  const confidence =
    sureCount > 0 && sureCount < proposals.length
      ? tr('editor.cues.batch.confidence', {
          sure: tr('editor.cues.batch.sure', { count: sureCount }),
          doubtful: tr('editor.cues.batch.doubtful', { count: proposals.length - sureCount }),
        })
      : null
  const autoGridToggle = gridOffered && (
    <button
      type="button"
      data-testid="cues-auto-grid"
      aria-pressed={gridPressed}
      aria-label={gridLabel}
      onClick={() => {
        setGridPressed((on) => !on)
        focusEditor()
      }}
      className={`press flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--color-hover)] ${
        gridPressed ? 'text-[var(--color-warn)]' : 'text-fg-dim hover:text-fg'
      }`}
    >
      <Tooltip label={gridLabel} />
      <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden="true">
        <path
          d="M3 2v12M6.3 5v6M9.7 5v6M13 2v12"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    </button>
  )
  // Accept and remove-all share Auto mark's box with the count. Accept can be undone with ⌘Z
  // and remove-all cannot, so accept comes first and is the larger target, keeping its fill as
  // the answer Return gives; remove-all follows, smaller and dim. Removing one at a time is the
  // larger ✕ on each suggestion's own label on the wave.
  const autoAccept = (
    <button
      type="button"
      data-testid="cues-auto-accept"
      aria-label={acceptLabel}
      aria-disabled={!acceptFits || undefined}
      aria-busy={accepting || lengthPending || undefined}
      onClick={() => {
        acceptProposals()
        focusEditor()
      }}
      className={`press relative flex shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-accent)] ${
        maximized ? 'h-8 w-8' : 'h-6 w-6'
      }`}
    >
      <Tooltip
        label={otherAudio && gridOff ? gridOff : acceptLabel}
        hint={formatShortcut(['enter'], isMacOS())}
      />
      {(accepting || lengthPending) && (
        <Loader2
          data-testid="cues-auto-accept-spinner"
          className="absolute inset-0 m-auto h-3 w-3 animate-spin"
          aria-hidden="true"
        />
      )}
      <span
        data-testid="cues-auto-accept-label"
        style={accepting || lengthPending ? { visibility: 'hidden' } : undefined}
        className="flex"
      >
        <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
      </span>
    </button>
  )
  const discardProposals = () => {
    keepAutoMarkAnswered(cue.contentId)
    setProposed(null)
    focusEditor()
  }
  const autoDiscard = (
    <button
      type="button"
      data-testid="cues-auto-discard"
      aria-label={discardLabel}
      onClick={discardProposals}
      className={`press flex shrink-0 items-center justify-center text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg ${
        maximized ? 'h-7 w-7 rounded-lg' : 'h-5 w-5 rounded-md'
      }`}
    >
      <Tooltip label={discardLabel} />
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
  const spark = (working: boolean) => (
    <svg
      data-testid="cues-auto-glyph"
      data-working={working || undefined}
      viewBox="0 0 16 16"
      className={`h-3 w-3 shrink-0 text-[var(--color-accent)] ${working ? 'auto-working' : ''}`}
      aria-hidden="true"
    >
      <path d="M8 1 9.6 6.4 15 8 9.6 9.6 8 15 6.4 9.6 1 8 6.4 6.4Z" fill="currentColor" />
    </svg>
  )
  const reviewInline = proposals.length > 0 && (
    <div
      data-testid="cues-auto-review"
      // Drawn as Auto mark is in full screen, with no fill and its count in the accent, so the
      // header stays flat; the count is a figure, and its words are read out and in its tooltip.
      className={`flex items-center gap-1 whitespace-nowrap text-xs ${maximized ? 'h-8 pl-3' : 'h-6 pl-2'}`}
    >
      <span
        data-testid="cues-auto-count"
        className="relative flex items-center gap-1.5 font-semibold text-[var(--color-accent)]"
      >
        <Tooltip label={confidence ?? tr('editor.cues.auto.count', { count: proposals.length })} />
        {spark(false)}
        <span
          data-testid="cues-auto-count-n"
          aria-hidden="true"
          className="min-w-[2ch] tabular-nums"
        >
          {proposals.length}
        </span>
        <span className="sr-only">{tr('editor.cues.auto.count', { count: proposals.length })}</span>
      </span>
      {confidence && (
        <span data-testid="cues-auto-confidence" className="sr-only">
          {confidence}
        </span>
      )}
      <span className="flex items-center gap-1">
        {autoAccept}
        {autoDiscard}
      </span>
      {autoGridToggle}
    </div>
  )
  const autoControl = (
    <button
      type="button"
      data-testid="cues-auto-mark"
      aria-busy={autoReading || undefined}
      disabled={!autoMarkEnabled}
      // Clicked, it would keep the focus and Return would press it again instead of accepting
      // the suggestions, as the grid toggle beside Accept hands it back too.
      onClick={() => {
        autoMark()
        focusEditor()
      }}
      // Full screen draws it as a word in the accent with its icon, no fill, as the mix decks
      // draw their controls; the folded row keeps the fill. Reading, it takes no press and keeps
      // its word and its weight, its spark breathing as Cuadrar's bars do: dim says it cannot
      // be used.
      className={`press relative flex w-full items-center justify-center gap-1.5 whitespace-nowrap text-xs font-semibold [&:disabled:not([aria-busy=true])]:opacity-40 ${
        maximized
          ? 'text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:hover:bg-transparent'
          : 'bg-[var(--color-accent-soft)] text-fg hover:bg-[var(--color-accent-soft-hover)] hover:text-[var(--color-on-row-selected)] disabled:hover:bg-[var(--color-accent-soft)] disabled:hover:text-fg'
      } ${autoHeight}`}
    >
      {otherAudio && gridOff ? (
        <Tooltip label={gridOff} />
      ) : autoReading ? (
        <Tooltip label={tr('editor.cues.engine.autoReading')} />
      ) : (
        !(readsAudio || words) && <Tooltip label={tr(copy.autoUnanalysed)} />
      )}
      {spark(autoReading)}
      <span data-testid="cues-auto-mark-label">{tr('editor.cues.auto.button')}</span>
    </button>
  )
  // One box for Auto mark's three states, as wide as the widest from the first paint: the
  // word (the invisible sizer, as long as each language makes it) or the suggestions, whose
  // least width is AUTO_BOX. Neither the suggestions coming nor their answer moves Cuadrar
  // beside it, and folded no bar over the waves comes and goes with them. Idle or reading, Auto
  // mark fills the box, so no empty strip is left before Cuadrar.
  const autoBox = (
    <span
      data-testid="cues-auto-box"
      style={{ minWidth: maximized ? AUTO_BOX.full : AUTO_BOX.folded }}
      className="grid shrink-0"
    >
      <span
        data-testid="cues-auto-sizer"
        aria-hidden="true"
        className={`invisible col-start-1 row-start-1 flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold ${autoHeight}`}
      >
        <span className="h-3 w-3" />
        {tr('editor.cues.auto.button')}
      </span>
      <span className="col-start-1 row-start-1 flex min-w-0">{reviewInline || autoControl}</span>
    </span>
  )
  // A fit not read yet is work under way, not a button that cannot be used: the editor a save
  // mounts anew waits a frame for its audit before it asks for the fit, and dimmed for that
  // frame it faded back in under the DJ's pointer.
  const fitBusy = fitPending || measuringFit || judgingShown || fitSaving
  const foldedView = gridViewWhile(fitBusy)
  const fitGridControl = (
    <GridFitControl
      testid="cues-fit-grid"
      view={foldedView}
      folded
      lit={litForAuto}
      busy={fitBusy}
      disabled={
        gridOff !== null || !state.grid || !gridFit || (reviewing !== null && !reviewAcceptable)
      }
      label={gridOff ?? foldedView.sentence}
      answered={pressesAnswered}
      onPoint={beforeShown.point}
      onPress={() => {
        if (reviewing) return void acceptReviewed()
        const atMs = head.get()
        if (state.grid && gridFit) void pressCuadrar(squareAt(state.grid, gridFit, atMs), atMs)
      }}
    />
  )
  const actions = (
    <ActionsRoom contentId={cue.contentId}>
      <div data-testid="cues-actions" className="flex shrink-0 items-center gap-1">
        <HeaderSaveMark unsaved={!unchanged} saved={saveEcho.saved} />
        {undoButton}
        {/* Held while there is nothing to discard, or Undo would jump at the first mark. */}
        {discardButton || <span aria-hidden="true" className="h-8 w-8 shrink-0" />}
        {saveSplit}
      </div>
    </ActionsRoom>
  )
  const stripGhostIn = (stripView: { fromMs: number; toMs: number }) => {
    const offView = (ms: number) => ms < stripView.fromMs || ms > stripView.toMs
    return hoverGhost && ghost
      ? {
          added: ghost.added.filter((c) => offView(c.ms)),
          gone: ghost.gone.filter((key) => {
            const cue = state.cues.find((c) => c.key === key)
            return cue !== undefined && offView(cue.ms)
          }),
          rejected: ghost.rejected?.filter((r) => offView(r.ms)),
        }
      : ghost
  }
  const stripViewAt = (ms: number) => detailWindow(ctx.beats, ms, zoom)
  const stripGhostAt = (ms: number) =>
    hoverGhost && ghost ? JSON.stringify(stripGhostIn(stripViewAt(ms))) : ''
  const strip = (
    <AtHead head={head} of={stripGhostAt}>
      {() => {
        const stripView = stripViewAt(head.get())
        return (
          <CueWave
            program={programOf(cue.contentId)}
            offGrid={offGridKeys}
            wave={read.wave}
            grid={proposedGrid ?? grid}
            foreignGrid={otherAudio}
            quantize={quantize}
            durationMs={read.durationMs}
            cues={proposedCues ?? waveCues}
            selected={state.selected}
            trimmed={state.trimmed}
            proposals={proposals}
            onDropProposal={removeProposal}
            ghost={stripGhostIn(stripView)}
            cursorMs={hoverGhost && ghost ? (hoverMs ?? undefined) : manualMenuMs}
            onSelect={(key) => dispatch({ type: 'select', key })}
            onMenu={maximized ? setMenu : undefined}
            onMarkMenu={openMarkMenu}
            head={head}
            onSeek={seekTo}
            viewOf={stripViewAt}
            slim={!maximized}
            detail={words}
          />
        )
      }}
    </AtHead>
  )
  // The grid Cuadrar replaced when it put one on screen itself, adjusted or split, there to show
  // under the new one while what it said is still about the grid on screen: from the very verdict the
  // slot reads, so undo, redo, a hand edit, Discard and another track take it away and bring it
  // back with the slot. Accept lays its fits without it, and nothing is drawn for them.
  const fitReplaced = said !== null && !otherAudio ? autoSaid?.before : undefined
  const replacedShown =
    fitReplaced && state.grid && !sameGrid(fitReplaced.grid, state.grid) ? fitReplaced : undefined
  // Shown a moment each time an action lays it: a press, a redo, an undo that brings the press
  // back. The editor mounted anew on it, on coming back to the track or by the press's own save,
  // laid nothing.
  const replacedBefore = useRef(replacedShown)
  useLayoutEffect(() => {
    if (replacedShown && replacedShown !== replacedBefore.current) beforeShown.flash()
    replacedBefore.current = replacedShown
  }, [replacedShown, beforeShown])
  // An Accept the program did not write leaves the proposal laid on screen: the program's grid
  // is then the one it was judged on, not the one the draft holds.
  // A quick review shows the program's grid for good: judging the proposal against it is what
  // the review is for.
  const gridBefore =
    reviewProposal && reviewHere && state.grid
      ? {
          beats: reviewLaidUnsaved ? reviewHere.beats : grid,
          moveMs: gridMoveMs(
            (reviewLaidUnsaved && reviewHere.was) || state.grid,
            reviewProposal.grid,
            read.durationMs,
          ),
          program: true as const,
        }
      : replacedShown
  // Slid by the playhead outside React, as the decks' waves are: drawn again on every frame of
  // playing, the maximized editor spent five times the decks' script time.
  const detail = (
    <CueWaveDetail
      offGrid={offGridKeys}
      source={source}
      grid={otherAudio ? [] : (proposedGrid ?? grid)}
      cues={proposedCues ?? waveCues}
      selected={state.selected}
      head={head}
      exactWhenPaused
      playing={audition.playing}
      bars={zoom}
      quantize={quantize}
      onScrub={seekTo}
      onZoom={(dir) => setZoom((z) => zoomStep(z, dir))}
      ghost={ghost}
      onMarkMenu={openMarkMenu}
      onMenu={maximized ? openMenuAt : undefined}
      cursorMs={manualMenuMs}
      movable={[
        ...points,
        ...state.cues
          .filter((c) => c.kind !== 0 && !state.locked.includes(c.key))
          .map((c) => c.key),
      ]}
      onMoveMark={(key, ms) => dispatch(moveOf(key, ms))}
      onMarkDrag={setPointDrag}
      compact={!maximized}
      onPlace={placing ? place : undefined}
      onHover={placing && menu === null ? setHoverMs : undefined}
      proposals={proposals}
      onAcceptProposal={acceptProposal}
      canAcceptProposals={acceptFits}
      onDropProposal={removeProposal}
      gridDrag={maximized && gridOff === null && state.grid ? gridDragOf(state.grid) : undefined}
      gridBefore={gridBefore}
      gridBeforeShown={gridBefore === replacedShown ? beforeShown : undefined}
    />
  )
  // Bars of the program's grid to cues placed on another audio say nothing of the file that
  // plays: none are told, as on a track with no analysis.
  const callPoints = otherAudio ? [] : pointMs
  const toCallAt = (ms: number) => barsToNextCall(ctx.beats, callPoints, ms)
  // Keyed on the text they show, tenths and whole bars: drawn on every frame of playing, the
  // clocks changed six times out of seven for nothing.
  const clockAt = (ms: number) => {
    const toCall = toCallAt(ms)
    return `${cueClock(ms)}|${toCall === null ? '' : wholeBars(toCall)}`
  }
  // One width whatever the flow is called, set by the language and the panel (FLOW_PICKER_ROOM):
  // as wide as its name, picking another wrapped Auto mark or Cuadrar onto another line and
  // moved the wave 40 px.
  // Its tooltip says the name only where the button cuts it.
  const pickedFlow = flowOptions.find((o) => o.value === (manual ? MANUAL_CUE_FLOW : shownFlow))
  const flowPicker = (room: string, full: boolean) => (
    <span
      data-testid="cues-flow-box"
      style={
        full
          ? undefined
          : ({ '--flow-picker': `${flowPickerWhole(i18n.language)}px` } as React.CSSProperties)
      }
      className={`relative flex ${room}`}
    >
      {pickedFlow && (
        <Tooltip
          label={pickedFlow.label}
          showIf={() => {
            const name = flowNameRef.current
            return !!name && name.scrollWidth > name.clientWidth
          }}
        />
      )}
      <Select
        testid="cues-flow"
        fullWidth
        bare
        lead={full ? tr('editor.cues.flow') : undefined}
        label={tr('editor.cues.flow')}
        value={manual ? MANUAL_CUE_FLOW : shownFlow}
        onChange={pickOption}
        onClosed={full ? focusEditor : undefined}
        options={flowOptions}
        labelRef={flowNameRef}
      />
    </span>
  )
  // In the folded header the flow, Auto mark and Cuadrar hold one line from the header where
  // they fit at all (FLOW_LINE), the picker giving way; under it the flow and Auto mark keep a
  // row together (FLOW_PAIR) and Cuadrar takes the next, and only where even that does not fit,
  // as at the window's minimum width, do they wrap further rather than run past the panel.
  // Neither depends on the state. Cuadrar comes last and keeps one box whatever it says.
  const flowControl = (
    <span
      data-testid="cues-flow-menu"
      data-wrap={!maximized || undefined}
      className={`flex min-w-0 items-center gap-2 ${maximized ? '' : FLOW_LINE.folded}`}
    >
      <span
        data-testid="cues-flow-pair"
        className={`flex min-w-0 items-center gap-2 ${flowPair(i18n.language)}`}
      >
        {flowPicker(FLOW_PICKER_ROOM.folded, false)}
        {autoBox}
      </span>
      {fitGridControl}
    </span>
  )
  const addCallButton = manual && (
    <button
      type="button"
      data-testid="cues-add-call"
      aria-disabled={noCallFits || otherAudio || undefined}
      onClick={markHere}
      className="press h-6 shrink-0 whitespace-nowrap rounded-full bg-[var(--color-accent)] px-3 text-xs font-semibold text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-accent)]"
    >
      {tr('editor.cues.addCallShort')}
    </button>
  )
  const foldedRow = (
    <div
      data-testid="cues-folded-row"
      data-wrap="true"
      className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 whitespace-nowrap text-xs"
    >
      <CuePlayButton
        playing={audition.playing}
        loading={audition.loading}
        onClick={() => audition.toggle(head.get())}
        className="h-6 w-6 text-fg hover:bg-[var(--color-hover)]"
      />
      <CueZoom
        row
        bars={zoom}
        onZoom={(dir) => setZoom((z) => zoomStep(z, dir))}
        onReset={() => setZoom(DEFAULT_ZOOM_BARS)}
      />
      <AtHead head={head} of={clockAt}>
        {(shown) => {
          const [clock, toCall] = shown.split('|')
          return (
            <>
              <span
                data-testid="cues-position"
                className="shrink-0 font-semibold tabular-nums text-fg"
              >
                {clock}
              </span>
              {/* It takes only the room left on the line, and keeps it once the head passes the
                  last CALL: with a width of its own the row broke and closed up as it played, and
                  without its room the button after it jumped across the row. Where it does not fit
                  whole it wraps below the empty box and out of sight, never cut to "2 bi…". */}
              <span
                data-testid="cue-detail-to-call-room"
                className="flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden before:h-full before:w-0 before:content-['']"
              >
                {toCall !== '' && (
                  <span data-testid="cue-detail-to-call" className="text-fg-dim">
                    {tr('editor.cues.toCallShort', { count: Number(toCall) })}
                  </span>
                )}
              </span>
            </>
          )
        }}
      </AtHead>
      {/* Beside the bars to the CALL it speaks of: in the actions it pushed Save off the
          panel at the narrowest window. */}
      {addCallButton}
      <div
        data-testid="cues-folded-actions"
        data-wrap="true"
        className="ml-auto flex shrink-0 items-center gap-0.5"
      >
        <button
          type="button"
          data-testid="cues-clear-all"
          aria-label={tr('editor.cues.clearAll')}
          disabled={!clearable || otherAudio}
          onClick={clearAll}
          className="press flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg disabled:pointer-events-none disabled:opacity-40"
        >
          <Tooltip label={tr('editor.cues.clearAll')} />
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
        {undoButton}
        {/* Its room is held while there is nothing to discard: the first mark would break the
            row in two under the pointer. */}
        {discardButton}
        <div
          data-testid="cues-folded-save"
          data-discard-room={!discardButton}
          className="shrink-0 data-[discard-room=true]:pl-6.5"
        >
          {saveSplit}
        </div>
      </div>
    </div>
  )
  const header = (
    <div data-testid="cues-header" className="flex shrink-0 items-center gap-3 pb-1">
      <TrackHeading
        testid="cues"
        track={track}
        fallbackTitle={cue.label}
        durationSec={read.durationMs / 1000}
        bpm={provisional ? formatFixed(provisional.bpm, 2, i18n.language) : track?.bpm}
        mark={provisional && <ProvisionalMark />}
      />
      <MaximizedBarSlot program={programOf(cue.contentId)} home={editorRef} />
      {actions}
      <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-[var(--color-line-strong)]" />
      <CueKeys jumpBars={settings.cueJumpBars} onClose={focusEditor} />
      <button
        type="button"
        data-testid="section-maximize"
        aria-label={tr('editor.sectionRestore')}
        onClick={onRestore}
        className="press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
      >
        <Minimize2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
  const toolbar = (
    <div data-testid="cues-toolbar" className="flex shrink-0 items-center gap-2">
      {flowPicker(FLOW_PICKER_ROOM.full, true)}
      {autoBox}
      <span className="flex-1" />
      <AtHead head={head} of={clockAt}>
        {(shown) => {
          const [clock, toCall] = shown.split('|')
          return (
            <>
              <span
                data-testid="cues-position"
                style={{ display: 'inline-block', minWidth: '6ch', textAlign: 'right' }}
                className="shrink-0 text-base font-semibold tabular-nums text-fg"
              >
                {clock}
              </span>
              {callPoints.length > 0 && (
                <span
                  data-testid="cue-to-call-slot"
                  style={{ textAlign: 'left', fontVariantNumeric: 'tabular-nums' }}
                  className="grid shrink-0 whitespace-nowrap text-xs text-fg-dim"
                >
                  <span
                    data-testid="cue-to-call-sizer"
                    aria-hidden="true"
                    className="invisible col-start-1 row-start-1"
                  >
                    {tr('editor.cues.toCallShort', { count: 888 })}
                  </span>
                  {toCall !== '' && (
                    <span data-testid="cue-detail-to-call" className="col-start-1 row-start-1">
                      {tr('editor.cues.toCallShort', { count: Number(toCall) })}
                    </span>
                  )}
                </span>
              )}
            </>
          )
        }}
      </AtHead>
      <CueMoves
        jumpBars={settings.cueJumpBars}
        quantize={quantize}
        barQuantize={!provisional && !read.ownAnalysed}
        onJumpBars={(bars) => onJumpBars?.(bars)}
        onQuantize={(unit) => onQuantize?.(unit)}
        onDone={focusEditor}
      />
    </div>
  )
  return (
    <fieldset
      ref={editorRef}
      data-testid="cues-editor"
      data-holds-focus
      data-maximized={maximized ? 'true' : 'false'}
      data-run-end={runEnd || undefined}
      tabIndex={-1}
      aria-label={tr('editor.cues.title')}
      aria-describedby={keysId}
      className={`relative m-0 min-w-0 border-0 p-0 outline-none focus-visible:shadow-none ${maximized ? 'flex min-h-0 flex-1 flex-col gap-3' : ''}`}
      onKeyDown={onKey}
      onFocus={(e) => {
        focusedRef.current = e.target
      }}
      onBlur={() => {
        focusedRef.current = null
      }}
    >
      <p id={keysId} className="sr-only">
        {tr('editor.cues.keys.description')}
      </p>
      {maximized &&
        (runOn && reviewRun ? (
          <ReviewRunHeader
            at={reviewRun.at}
            total={reviewRun.queue.length}
            label={runAt?.label ?? null}
            entry={runAt?.entry ?? null}
            progress={runProgress(reviewRun)}
            onExit={onRestore}
            actions={actions}
          />
        ) : (
          header
        ))}
      {maximized ? (
        <>
          {toolbar}
          <div
            data-testid="cues-notices"
            style={{ height: NOTICES_HEIGHT }}
            className="flex shrink-0 items-center gap-2"
          >
            {/* The full editor has no section header, so a replaced track's state and its
            Reviewed live here. The notices keep their height when it goes: the wave stays.
            A replaced track's notice and the off-grid bar share the one line, so the slot
            never grows taller when both show; the bar the DJ acts on keeps its width and the
            notice gives way first, each clipped to its own box rather than run into the other. */}
            {gridNotice && <div className="min-w-0 flex-1 overflow-hidden">{gridNotice}</div>}
            {replaced &&
              (replacedShift === null ? (
                <div className="order-last ml-auto flex h-7 shrink-0 items-center pr-1">
                  <ReviewedButton
                    path={replaced.newPath}
                    name={track?.title || cue.label}
                    onPress={pressNotice}
                    inNotice
                    grid={gridReview}
                    onGridKept={onNotReviewed}
                    failed={conversionKept}
                    onFailed={onConversionKept}
                  />
                </div>
              ) : (
                <div className="min-w-0 flex-1 overflow-hidden">
                  <ReplacedNotice shift={replacedShift}>
                    <ReviewedButton
                      path={replaced.newPath}
                      name={track?.title || cue.label}
                      onPress={pressNotice}
                      inNotice
                      grid={gridReview}
                      onGridKept={onNotReviewed}
                      failed={conversionKept}
                      onFailed={onConversionKept}
                    />
                  </ReplacedNotice>
                </div>
              ))}
            <div className="min-w-0 flex-auto overflow-hidden empty:hidden">{offGridBar}</div>
            <TwinChip plans={twins} onOverwrite={overwriteTwin} />
          </div>
          <div className="flex shrink-0 flex-col gap-1">
            {strip}
            {/* Phrases and grid figures arrive late or never, so both rows are always held
                and the wave below stands at the same height on every track. */}
            <div
              data-testid="cue-phrases-row"
              style={{ height: STRIP_ROW_HEIGHT }}
              className="shrink-0"
            >
              <CuePhraseBand sections={read.sections ?? []} durationMs={read.durationMs} />
            </div>
            <div
              data-testid="cues-grid-row"
              style={{ height: STRIP_ROW_HEIGHT }}
              className="shrink-0"
            >
              {audit && state.grid && gridOff === null && (
                <AtHead head={head} of={stripAt}>
                  {(stripMs) => (
                    <CueGridStrip
                      audit={audit}
                      kicks={judgedBeats}
                      durationMs={read.durationMs}
                      tolerance={tolerance}
                      playheadMs={stripMs}
                      pins={pins}
                      shiftMs={shiftMs}
                      onSeek={seekTo}
                    />
                  )}
                </AtHead>
              )}
            </div>
          </div>
          {runEnd && reviewRun ? (
            <ReviewRunEnd summary={runSummary(reviewRun)} onExit={onRestore} />
          ) : (
            detail
          )}
          {runOn && reviewRun && (
            <ReviewRunBar
              canPrev={reviewRun.at > 0}
              canNext={reviewRun.at < reviewRun.queue.length}
              // While the run waits to move on, both keep the look they had when pressed; a
              // second press does nothing, as the track is already decided.
              canLeave={
                reviewing !== null &&
                (reviewDecided === undefined ? !saving && !runSaving : reviewRun.advancing)
              }
              accept={
                reviewing === null
                  ? 'off'
                  : reviewDecided !== undefined
                    ? reviewRun.advancing && (reviewDecided === 'accepted' || hadProposal)
                      ? 'on'
                      : 'off'
                    : reviewMeasuring || saving || runSaving
                      ? 'busy'
                      : reviewAcceptable
                        ? 'on'
                        : 'off'
              }
              undoable={reviewRun.history.length > 0}
              notBack={reviewRun.notBack}
              leaveFailed={notReviewed}
              onPrev={() => dispatchRun({ type: 'step', dir: -1 })}
              onNext={() => dispatchRun({ type: 'step', dir: 1 })}
              onLeave={() => void leaveReviewed()}
              onAccept={() => void acceptReviewed()}
              onUndo={() => run({ type: 'undo' })}
              bar={<MaximizedBarSlot program={programOf(cue.contentId)} up home={editorRef} />}
            />
          )}
        </>
      ) : (
        <>
          <div data-testid="cues-bars-layer" {...handoff}>
            {shiftNotice && <div className="mb-2">{shiftNotice}</div>}
            {offGridBar}
          </div>
          {/* The skeleton already draws this surface and its divider, so on arrival they stay
              and only what is drawn inside them fades in. */}
          <div
            data-testid="cues-surface"
            className="overflow-hidden rounded-md bg-[var(--color-panel-2)]"
          >
            <div className="border-b border-[var(--color-line)]">
              <div data-testid="cues-strip-layer" {...handoff}>
                {strip}
              </div>
            </div>
            <div data-testid="cues-detail-layer" {...handoff}>
              {detail}
            </div>
          </div>
          <div data-testid="cues-controls-layer" {...handoff}>
            {foldedRow}
            <TwinRows plans={twins} onOverwrite={overwriteTwin} />
          </div>
        </>
      )}
      {!maximized && headerSlot && createPortal(flowControl, headerSlot)}
      {!maximized &&
        asideSlot &&
        reviewNotice &&
        createPortal(
          <GridReviewBadge key={cue.contentId} {...reviewNotice} onGone={focusEditor} />,
          asideSlot,
        )}
      {menu !== null && (
        <div
          ref={menuRef}
          data-testid="cues-menu"
          role="menu"
          onKeyDown={onMenuKeyDown}
          onClickCapture={ignoreDisabledClick}
          style={{ left: menu.x, top: menu.y }}
          className={`${MENU_SURFACE} absolute z-30 text-xs`}
        >
          <button
            type="button"
            role="menuitem"
            data-testid="cues-menu-add-hot"
            aria-disabled={
              state.cues.filter((c) => c.kind !== 0).length >= ctx.slots.kinds.length || undefined
            }
            onClick={() => fromMenu({ type: 'add-hot', ms: menu.ms })}
            className={MENU_ITEM}
          >
            {tr('editor.cues.menuAddHot')}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="cues-menu-add-call"
            aria-disabled={noCallFits || undefined}
            onClick={() => fromMenu({ type: 'add-call', ms: menu.ms })}
            className={MENU_ITEM}
          >
            {tr('editor.cues.menuAddCall')}
          </button>
          {placing && (
            <button
              type="button"
              role="menuitem"
              data-testid="cues-menu-mark-drop"
              aria-disabled={!dropFits(state, ctx) || undefined}
              onClick={() => fromMenu({ type: 'mark-drop', ms: menu.ms, byHand: true })}
              className={MENU_ITEM}
            >
              {tr('editor.cues.menuMarkDrop')}
            </button>
          )}
        </div>
      )}
      {markMenu !== null && markTarget && (
        <div
          ref={menuRef}
          data-testid="cues-menu"
          role="menu"
          onKeyDown={onMenuKeyDown}
          onClickCapture={ignoreDisabledClick}
          style={{ left: markMenu.x, top: markMenu.y }}
          className={`${MENU_SURFACE} absolute z-30 text-xs`}
        >
          {markMenu.palette ? (
            <div className="p-1">
              <CuePalette
                value={markTarget.color}
                onPick={(color) => fromMarkMenu({ type: 'recolour', key: markTarget.key, color })}
                label={(index) => tr('editor.cues.colour', { index })}
              />
            </div>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                data-testid="cues-menu-delete"
                onClick={() => fromMarkMenu(removeOf(markTarget.key))}
                className={MENU_ITEM}
              >
                {tr('editor.cues.delete')}
              </button>
              {markTarget.kind !== 0 && fixedColour === null && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cues-menu-colour"
                  onClick={() => setMarkMenu({ ...markMenu, palette: true })}
                  className={MENU_ITEM}
                >
                  {tr('editor.cues.menuColour')}
                </button>
              )}
              {callUnder && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cues-menu-delete-call"
                  onClick={() => fromMarkMenu({ type: 'remove', key: callUnder.key })}
                  className={MENU_ITEM}
                >
                  {tr('editor.cues.menuDeleteCall')}
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                data-testid={markTarget.kind === 0 ? 'cues-menu-to-hot' : 'cues-menu-to-call'}
                aria-disabled={cannotConvert || undefined}
                onClick={() => {
                  if (!cannotConvert) fromMarkMenu(convertOf(markTarget))
                }}
                className={MENU_ITEM}
              >
                {tr(markTarget.kind === 0 ? 'editor.cues.menuToHot' : 'editor.cues.menuToCall')}
              </button>
              {markTarget.kind !== 0 && !settings.cueLettersByTime && (
                <div className="flex items-center gap-1 px-3 py-1">
                  <span className="mr-1 text-fg-dim">{tr('editor.cues.menuLetter')}</span>
                  {ctx.slots.kinds.map((kind) => {
                    const holder = state.cues.find((c) => c.kind === kind)
                    return (
                      <button
                        key={kind}
                        type="button"
                        data-testid={`cues-menu-letter-${cueLetter(kind)}`}
                        aria-pressed={kind === markTarget.kind}
                        aria-disabled={
                          (holder !== undefined && state.locked.includes(holder.key)) || undefined
                        }
                        onClick={() =>
                          fromMarkMenu({ type: 'reletter', key: markTarget.key, kind })
                        }
                        className={`${
                          holder !== undefined && state.locked.includes(holder.key) ? '' : 'press '
                        }h-5 w-5 rounded-[3px] text-center font-semibold hover:bg-[var(--color-hover)] aria-disabled:opacity-40 ${
                          kind === markTarget.kind
                            ? 'bg-[var(--color-fg)] text-[var(--color-panel)] hover:bg-[var(--color-fg)]'
                            : ''
                        }`}
                      >
                        {cueLetter(kind)}
                      </button>
                    )
                  })}
                </div>
              )}
              {offGridKeys.includes(markTarget.key) && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="cues-menu-snap"
                  onClick={() => fromMarkMenu({ type: 'snap-to-beat', keys: [markTarget.key] })}
                  className={MENU_ITEM}
                >
                  {tr('editor.cues.menuSnap')}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {selected && !maximized && (
        <div
          data-testid="cues-selection"
          className="mt-2 flex flex-wrap items-center gap-3 text-xs"
        >
          <span className="font-medium">
            {selected.kind === 0
              ? tr('editor.cues.selectedCall')
              : tr('editor.cues.selectedHot', { letter: cueLetter(selected.kind) })}
          </span>
          {state.locked.includes(selected.key) && (
            <span data-testid="cues-loop" className="text-fg-dim">
              {tr('editor.cues.loop')}
            </span>
          )}
          {selected.kind !== 0 && !state.locked.includes(selected.key) && fixedColour === null && (
            <div ref={colourRef} className="relative">
              <button
                type="button"
                data-testid="cues-colour"
                aria-label={tr('editor.cues.colourPicker')}
                aria-haspopup="true"
                aria-expanded={colourOpen}
                onClick={() => setColourFor(colourOpen ? null : selected.key)}
                style={{ backgroundColor: hotCueColor(selected.color) }}
                className="press block h-6 w-6 rounded-[3px] border border-[var(--color-line-strong)]"
              />
              {colourOpen && (
                <div
                  data-testid="cues-colour-popover"
                  data-bare={colourKeyed}
                  className={`${FLOAT_SURFACE} animate-pop-flat absolute z-30 mt-1 origin-top-left p-2`}
                >
                  <CuePalette
                    value={selected.color}
                    onPick={(color) => {
                      dispatch({ type: 'recolour', key: selected.key, color })
                      setColourFor(null)
                      focusEditor()
                    }}
                    label={(index) => tr('editor.cues.colour', { index })}
                  />
                </div>
              )}
            </div>
          )}
          {!state.locked.includes(selected.key) && (
            <button
              type="button"
              data-testid="cues-delete"
              onClick={() => dispatch(removeOf(selected.key))}
              className={`${SECONDARY_BUTTON_SMALL} whitespace-nowrap`}
            >
              {tr('editor.cues.delete')}
            </button>
          )}
        </div>
      )}
      {queued !== null && !fresh && (
        <p data-testid="cues-queued-stale" className="mt-2 text-xs text-warn">
          {tr(copy.queuedStale)}
        </p>
      )}
      {(saveFailed || saveRefused || refusedKept || queueRefusedHere) && (
        <p data-testid="cues-save-failed" className="mt-2 text-xs text-warn">
          {tr(copy.saveFailed)}
        </p>
      )}
      {autoNotBack && (
        <p data-testid="cues-not-back" className="mt-2 text-xs text-warn">
          {tr('editor.cues.gridBatch.notBack', { count: 1 })}
        </p>
      )}
      {blocked && (
        <p data-testid="cues-traktor-no-collection" className="mt-2 text-xs text-warn">
          {tr('editor.cues.traktor.noCollection')}
        </p>
      )}
      {runningNote && programOpen && (!unchanged || queued !== null) && (
        <p data-testid={runningNote.testId} className="mt-2 text-xs text-warn">
          {tr(runningNote.key)}
        </p>
      )}
      {otherCollection && (
        <p data-testid="cues-traktor-other-collection" className="mt-2 text-xs text-warn">
          {tr('editor.cues.traktor.otherCollection', { path: otherCollection })}
        </p>
      )}
      {callsNote && state.cues.some((c) => c.kind === 0) && (
        <p data-testid={callsNote.testId} className="mt-2 text-xs text-fg-dim">
          {tr(callsNote.key)}
        </p>
      )}
      {autoNote === 'none' && (
        <p data-testid="cues-auto-none" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.auto.none')}
        </p>
      )}
      {autoNote === 'unanalysed' && (
        <p data-testid="cues-auto-unreadable" className="mt-2 text-xs text-fg-dim">
          {tr(copy.autoUnanalysed)}
        </p>
      )}
      {autoNote === 'marked' && (
        <p data-testid="cues-auto-marked" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.auto.marked')}
        </p>
      )}
      {state.notice === 'too-many' && (
        <p data-testid="cues-too-many" className="mt-2 text-xs text-warn">
          {tr('editor.cues.tooMany')}
        </p>
      )}
      {state.trimmed.length > 0 && (
        <p data-testid="cues-trimmed" className="mt-2 text-xs text-fg-dim">
          {tr('editor.cues.trimmed', { count: state.trimmed.length })}
        </p>
      )}
      {maximized && (
        <AtHead head={head} of={deckAt}>
          {() => {
            const removableCall = removableCallAt(head.get())
            return (
              <CueDeck
                cues={shownCues}
                kinds={ctx.slots.kinds}
                selected={state.selected}
                locked={state.locked}
                playing={audition.playing}
                loading={audition.loading}
                onPlay={() => audition.toggle(head.get())}
                onPad={pad}
                padsOff={otherAudio ? (gridOff ?? undefined) : undefined}
                onRecolour={
                  fixedColour !== null || otherAudio
                    ? undefined
                    : (key, color) => dispatch({ type: 'recolour', key, color })
                }
                onDelete={otherAudio ? undefined : (key) => dispatch(removeOf(key))}
                onMemory={() => dispatch({ type: 'add-call', ms: head.get() })}
                canAddMemory={!noCallFits && !otherAudio}
                onMemoryStep={memoryStep}
                onMemoryRemove={memoryRemove}
                canRemoveMemory={
                  !otherAudio &&
                  removableCall !== undefined &&
                  !state.locked.includes(removableCall.key)
                }
                onClearAll={clearAll}
                canClearAll={clearable && !otherAudio}
                landsAs={settings.cueLettersByTime ? landsAs : undefined}
                onDone={focusEditor}
                gridControls={
                  <>
                    <AtHead head={head} of={gridControlsAt}>
                      {() => {
                        const playheadMs = head.get()
                        const offsets = offsetsAt(playheadMs)
                        return (
                          <>
                            {offsets && (
                              <span
                                data-testid="cues-grid-offsets"
                                // A loose group set off by space, as the mix decks draw their
                                // readouts; its padding is the reserve's, so nothing moves.
                                className="flex h-7 shrink-0 items-center gap-2.5 whitespace-nowrap px-2.5 text-xs text-fg-dim"
                              >
                                <span data-testid="cues-grid-offsets-label" aria-hidden="true">
                                  {tr('editor.cues.grid.label')}
                                </span>
                                <GridOffset
                                  testid="cues-grid-here"
                                  label={tr('editor.cues.grid.here')}
                                  ms={offsets.hereMs}
                                  tolerance={tolerance}
                                />
                                <GridOffset
                                  testid="cues-grid-end"
                                  label={tr('editor.cues.grid.end')}
                                  ms={offsets.endMs}
                                  tolerance={tolerance}
                                />
                                <span
                                  data-testid="cues-grid-offsets-unit"
                                  aria-hidden="true"
                                  className="-ml-1.5"
                                >
                                  ms
                                </span>
                              </span>
                            )}
                            {!offsets && (
                              <span
                                data-testid="cues-grid-offsets-reserve"
                                aria-hidden="true"
                                className="invisible flex h-7 shrink-0 items-center gap-2.5 whitespace-nowrap px-2.5 text-xs"
                              >
                                <span>{tr('editor.cues.grid.label')}</span>
                                {[0, 1].map((n) => (
                                  <span
                                    key={n}
                                    className="flex items-center gap-1.5 font-semibold tabular-nums"
                                  >
                                    <span className="h-1.5 w-1.5" />
                                    −888
                                  </span>
                                ))}
                                <span className="-ml-1.5">ms</span>
                              </span>
                            )}
                            <CueGridControls
                              grid={otherAudio ? null : state.grid}
                              disabledReason={gridOff}
                              measuredBpm={provisional?.bpm}
                              fit={gridFit}
                              measuring={measuringFit || judgingShown || fitSaving}
                              // In a quick review Accept is the one filled button: lit beside
                              // it, Cuadrar asked for the same press a second time.
                              needsFix={litForAuto && reviewing === null}
                              view={gridViewWhile(measuringFit || judgingShown)}
                              answered={pressesAnswered}
                              playheadMs={playheadMs}
                              livePlayheadMs={head.get}
                              onChange={setGrid}
                              fitOff={reviewing !== null && !reviewAcceptable}
                              onFitPoint={beforeShown.point}
                              onFit={(next) =>
                                void (reviewing ? acceptReviewed() : pressCuadrar(next, head.get()))
                              }
                              onDone={focusEditor}
                              zones={rekordboxGrid}
                              kicks={programBeats}
                              bars={programGrid}
                              onPin={pin}
                              dragArmed={dragArmed}
                              onDragArmed={setDragArmed}
                              magnet={settings.cueGridMagnet}
                              onMagnet={(on) => onGridMagnet?.(on)}
                              magnetReason={noKicks ? tr('editor.cues.gridBatch.unmeasured') : null}
                            />
                          </>
                        )
                      }}
                    </AtHead>
                    <DeckDivider />
                    <CueZoom
                      row
                      bars={zoom}
                      onZoom={(dir) => setZoom((z) => zoomStep(z, dir))}
                      onReset={() => setZoom(DEFAULT_ZOOM_BARS)}
                    />
                  </>
                }
              />
            )
          }}
        </AtHead>
      )}
    </fieldset>
  )
}

function GridOffset({
  testid,
  label,
  ms,
  tolerance,
}: {
  testid: string
  label: string
  ms: number
  tolerance: number
}): React.JSX.Element {
  const value = signedWhole(ms)
  return (
    <span
      data-testid={`${testid}-slot`}
      className="grid justify-items-end font-semibold tabular-nums"
    >
      <span
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 flex items-center gap-1.5"
      >
        <span className="h-1.5 w-1.5" />
        <span data-testid={`${testid}-sizer`}>−888</span>
      </span>
      <span
        data-testid={testid}
        aria-hidden="true"
        className="relative col-start-1 row-start-1 flex items-center gap-1.5 text-fg"
      >
        <Tooltip label={label} />
        <span
          data-testid={`${testid}-dot`}
          className={`h-1.5 w-1.5 rounded-full ${Math.abs(ms) > tolerance ? 'bg-warn' : 'bg-good'}`}
        />
        {value}
      </span>
      <span className="sr-only">{`${label} ${value} ms`}</span>
    </span>
  )
}

export function CuesSection({
  cue,
  open,
  onToggle,
  track,
  onJumpBars,
  onQuantize,
  onGridMagnet,
  onFlow,
  actionsRef,
  footer,
  tagUndo,
  saveThen = 'stay',
  onSaveThen,
  onStepTrack,
  onSaved,
}: {
  cue: CueTarget
  open: boolean
  onToggle: () => void
  track?: TrackInfo
  onJumpBars?: (bars: CueJumpBars) => void
  onQuantize?: (unit: CueQuantize) => void
  onGridMagnet?: (on: boolean) => void
  onFlow?: (id: string) => void
  actionsRef?: { current: CueActions | null }
  footer?: React.ReactNode
  tagUndo?: TagUndo
  saveThen?: CueSaveThen
  onSaveThen?: (mode: CueSaveThen) => void
  onStepTrack?: () => void
  onSaved?: (saved: SavedCues[]) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const queryClient = useQueryClient()
  const { data: read, isError } = useTrackCues(cue.contentId)
  // Read beside the track and not once the editor shows it: Auto mark waits for the ✕.
  useQuery(cueRefusalsQuery)
  const { data: queuedNow } = useQueuedCues(cue.contentId)
  const readingAgain = useQuery({
    ...trackCuesQuery(cue.contentId),
    enabled: false,
  }).isFetching
  // Once the queue writes a save, the window reads the queue and the track again, and the queue
  // answers first: the track as read before the save, with no save waiting, mounted the editor
  // on the grid the save replaced for a frame or two between the save and its read back. The
  // save that waited stands for the track until that read lands.
  const [waited, setWaited] = useState<{ read: TrackCues; queued: QueuedCues }>()
  if (
    read &&
    queuedNow &&
    queuedNow.fingerprint === read.fingerprint &&
    (waited?.read !== read || waited.queued !== queuedNow)
  )
    setWaited({ read, queued: queuedNow })
  const queued =
    queuedNow === null && readingAgain && read && waited?.read === read ? waited.queued : queuedNow
  const wantsSurcoGrid = !!read && !read.analysed && cueProgramOf(cue.contentId).surcoGrid
  const { colourHelp, provisionalHelp } = cueProgramOf(cue.contentId)
  const otherAudio = !!read && analysedOtherAudio(read)
  const { data: surco } = useSurcoGrid(cue.contentId, wantsSurcoGrid || otherAudio)
  const provisional = wantsSurcoGrid && surco ? surco : undefined
  const replaced = replacedEntryOf(
    useReplacedTracks(),
    cue.programPath ?? cue.path,
    programOf(cue.contentId),
  )
  const replacedShift = replaced ? shiftShownIn(replaced, programOf(cue.contentId)) : null
  // The program's wave and phrases are of another audio: the editor draws the file that plays,
  // on its own length, as Surco reads it.
  // Kept as one object while the read stands: a new one each render is a new reading to the
  // editor, which then forgot a way back drafted for it as soon as it was kept.
  const shown = useMemo(
    () =>
      read && provisional
        ? { ...read, analysed: true, grid: provisional.grid }
        : read && otherAudio && read.fileMs
          ? { ...read, durationMs: read.fileMs, wave: null, sections: [] }
          : read,
    [read, provisional, otherAudio],
  )
  const { maximized: whole, setMaximized } = useMaximizedSection()
  const maximized = open && whole === 'cues'
  const run = useReviewRun()
  useRunAdvance(run)
  const runOn = maximized && run !== null
  const runEnd = runOn && run !== null && run.at >= run.queue.length
  // The run moved to a track the list has not put on screen yet: what this editor would show is
  // the track left, as it stood when the run moved on. The next one is arriving.
  const arriving = runOn && run !== null && !runEnd && run.queue[run.at].contentId !== cue.contentId
  // Spoken of the track on screen: at the run's summary, or while the next one arrives, there is none.
  const notReviewed = useFailureHere(arriving || runEnd ? null : cue.contentId)
  // Apart, as each is said on its own notice and the other may be gone by then.
  const conversionKept = useFailureHere(arriving || runEnd ? null : cue.contentId)
  const sayNotReviewed = (where: typeof notReviewed) => {
    const short = tr('editor.cues.gridReview.notReviewed')
    where.say(`${short} · ${track?.title || cue.label}`, { short })
  }
  const onNotReviewed = () => sayNotReviewed(notReviewed)
  const onConversionKept = () => sayNotReviewed(conversionKept)
  const onReviewTried = () => {
    notReviewed.clear()
    conversionKept.clear()
  }
  // Read ahead once the track under review is the one on screen and heard, so «next» opens at
  // once and its reading never takes a turn the track on screen waits for. A read ahead of a
  // track that is no longer next, nor on screen, gives up what still waits its turn.
  const [runHeardOn, setRunHeardOn] = useState<string | null>(null)
  const nextUp =
    runOn && run && run.queue[run.at]?.contentId === cue.contentId && runHeardOn === cue.contentId
      ? nextToPrefetch(run)
      : null
  useEffect(() => {
    if (!nextUp) return
    const path = reviewRunNow()?.queue.find((i) => i.contentId === nextUp)?.path
    const stop = prefetchWhenIdle(queryClient, nextUp)
    return () => {
      const now = reviewRunNow()
      // An Accept mounts the editor anew, heard again a moment later: the track still next is
      // the one the DJ is about to land on.
      if (now?.queue[now.at + 1]?.contentId === nextUp) return
      stop()
      if (path && now?.queue[now.at]?.contentId !== nextUp) dropHearings(queryClient, nextUp, path)
    }
  }, [nextUp, queryClient])
  const unsaved = useUnsavedCueTracks().has(cue.contentId)
  useAnalysisArrival(cue.contentId, wantsSurcoGrid && !unsaved)
  const gridEntry = useGridReviews(useAppSettings()).entries.find(
    (e) => e.contentId === cue.contentId,
  )
  // An adjusted grid that no longer reads as Surco left it, with nothing of the DJ's unsaved
  // and no save waiting, was changed since or never reached the program: its entry is no
  // longer true, and its way back would write an old grid over that change.
  const changedSince =
    gridEntry !== undefined &&
    isAdjusted(gridEntry) &&
    !!read &&
    queued === null &&
    !unsaved &&
    !readsAsLeft(read, gridEntry.state.left)
  useEffect(() => {
    if (!changedSince || !gridEntry || !isAdjusted(gridEntry)) return
    retireIfChanged(queryClient, gridEntry).catch((error) => window.api.logError(String(error)))
  }, [changedSince, gridEntry, queryClient])
  // The editor holds the read that tells the track apart, so the stored entry says it from now
  // on, for the list and To review as much as for this notice.
  const analysisMs = read?.analysisMs
  const fileMs = read?.fileMs
  // The read is kept for the session, taken while Surco had no length of the file: the wave
  // Surco draws of it gives one, and the track is read again to be told apart or not.
  const { data: ownWave, isFetching: waveReading } = useQuery({
    ...waveformOptions(cue.path, 'urgent'),
    enabled: false,
  })
  const waitsForLength = audioUnproven({ analysisMs, fileMs })
  // Held only while a reading that brings the length is under way: a wave Surco is not
  // drawing, or one that failed, leaves the editor working as it always did.
  const lengthPending = waitsForLength && (waveReading || readingAgain)
  useEffect(() => {
    if (!waitsForLength || !ownWave) return
    void queryClient.invalidateQueries({ queryKey: trackCuesQuery(cue.contentId).queryKey })
  }, [waitsForLength, ownWave, queryClient, cue.contentId])
  const format = read?.format
  useEffect(() => {
    if (!gridEntry || !analysisMs || !fileMs) return
    rejudgeAside(gridEntry, otherAudio ? { kind: 'otherAudio' } : null, 0, {
      analysisMs,
      fileMs,
      ...(format ? { format } : {}),
    }).catch((error) => window.api.logError(String(error)))
  }, [otherAudio, analysisMs, fileMs, format, gridEntry])
  // What the editor says of a track analysed on another audio follows the track as it is now,
  // whatever an older entry says; and no Reviewed elsewhere may take that entry away.
  const gridReview = changedSince || otherAudio ? undefined : gridEntry
  const otherAudioBack =
    otherAudio && !changedSince && gridEntry && isAdjusted(gridEntry) ? gridEntry : undefined
  const saveEcho = useCueSaveEcho(cue)
  const [round, setRound] = useState(0)
  // A draft made before the track was told apart sits on the timeline of another audio, and
  // nothing of it was written: it goes once the track is told, as a discard does, saying
  // nothing, as the notice already says what is wrong with the track. Told once: the draft a
  // grid put back makes afterwards is the way back, and stays.
  const unsavedNow = useLatest(unsaved)
  useEffect(() => {
    // A draft relocated onto today's audio is not of the other audio: it stays to be saved.
    if (!otherAudio || !unsavedNow.current || keptRelocated(cue.contentId)) return
    forgetDraft(cue.contentId)
    setRound((n) => n + 1)
  }, [otherAudio, cue.contentId, unsavedNow])
  // Kept here and not in the editor: a save Auto made by itself passes through the program's
  // queue, which mounts the editor anew, and the one that made the save is gone when the
  // program's answer is known. Each refusal mounts it once more, on the draft put back.
  const [refusal, setRefusal] = useState<{ contentId: string; n: number; standing: boolean }>()
  const refusedHere = refusal?.contentId === cue.contentId ? refusal : undefined
  const draftKey = cueDraftKey(cue.contentId, read?.fingerprint ?? '', queued)
  const [heads, setHeads] = useState(() => ({
    contentId: cue.contentId,
    head: playheadStore(keptPlayhead(cue.contentId)),
  }))
  if (heads.contentId !== cue.contentId)
    setHeads({ contentId: cue.contentId, head: playheadStore(0) })
  const { head } = heads
  // Kept here and not in the editor: the press's own save mounts the editor anew a moment into
  // the press, and the moment goes on there.
  const [shownOf, setShownOf] = useState(() => ({
    contentId: cue.contentId,
    shown: gridBeforeShown(),
  }))
  if (shownOf.contentId !== cue.contentId)
    setShownOf({ contentId: cue.contentId, shown: gridBeforeShown() })
  const follow = (ms: number) => {
    head.set(ms)
    keepPlayhead(cue.contentId, ms)
  }
  // A cue drafted or waiting for the program is not in what was read of it.
  const noCues =
    !isError &&
    !unsaved &&
    queued === null &&
    read?.cues.length === 0 &&
    !read.loops?.length &&
    !read.marksLeftOut
  const cueUndo = useCueUndo(cue.contentId, open)
  const leadMs = useAuditionLead(cue.contentId)
  const audition = useCueAudition(cue.path, open, follow, leadMs)
  const pauseSound = audition.pause
  const shownMaximized = useRef(maximized)
  useEffect(() => {
    if (shownMaximized.current === maximized) return
    shownMaximized.current = maximized
    pauseSound()
  }, [maximized, pauseSound])
  const [headerSlot, setHeaderSlot] = useState<HTMLSpanElement | null>(null)
  const [asideSlot, setAsideSlot] = useState<HTMLSpanElement | null>(null)
  const moveHead = (ms: number) => {
    follow(ms)
    audition.seek(ms)
  }
  const focus = useCueFocus()
  const moveHeadRef = useRef(moveHead)
  moveHeadRef.current = moveHead
  useEffect(() => {
    if (focus?.contentId !== cue.contentId) return
    settleCueFocus()
    moveHeadRef.current(focus.ms)
  }, [focus, cue.contentId])
  const toggle = useRef(() => {})
  // Behind the summary at the end of a run the track is out of sight, and nothing of it sounds.
  toggle.current = () => {
    if (!runEnd) audition.toggle(head.get())
  }
  useEffect(() => {
    if (!maximized) return
    return claimKeys({ ...HIDDEN_SECTION_KEYS, play: () => toggle.current() }, { over: true })
  }, [maximized])
  const [working, setWorking] = useState(false)
  const sectionRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = sectionRef.current
    if (!el) return
    const enter = () => setWorking(true)
    const leave = (e: FocusEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setWorking(false)
    }
    el.addEventListener('focusin', enter)
    el.addEventListener('focusout', leave)
    return () => {
      el.removeEventListener('focusin', enter)
      el.removeEventListener('focusout', leave)
    }
  }, [])
  // The next track of a run comes in from the side it lies on, the header and bar staying put.
  // Told by the track and not by the editor, which mounts anew when a save goes through the
  // program's queue: that is no arrival.
  const runNow = useLatest(runOn ? run : null)
  const runId = runOn ? run?.id : undefined
  useLayoutEffect(() => {
    const now = runNow.current
    if (!now || runId === undefined) return
    const was = runShown?.run === runId ? runShown.contentId : null
    runShown = { run: runId, contentId: cue.contentId }
    const queue = now.queue
    if (was === null || was === cue.contentId) return
    const from = queue.findIndex((i) => i.contentId === was)
    const to = queue.findIndex((i) => i.contentId === cue.contentId)
    if (from === -1 || to === -1) return
    // What still waits its turn for the track left goes, unless it is the one read ahead now.
    if (queue[to + 1]?.contentId !== was) dropHearings(queryClient, was, queue[from].path)
    const frames = prefersReducedMotion()
      ? [{ opacity: 0.4 }, { opacity: 1 }]
      : [
          { opacity: 0, transform: `translateX(${to > from ? 16 : -16}px)` },
          { opacity: 1, transform: 'none' },
        ]
    const body = sectionRef.current?.querySelectorAll(
      '[data-maximized="true"] > :not([data-run-keep])',
    )
    for (const el of body ?? [])
      el.animate?.(frames, { duration: fastDurationMs(), easing: standardEasing() })
  }, [cue.contentId, runId, runNow, queryClient])
  const editable =
    !isError &&
    shown !== undefined &&
    shown !== null &&
    queued !== undefined &&
    shown.analysed &&
    shown.grid.length > 0
  const measuring = wantsSurcoGrid && surco === undefined
  const loading =
    !isError && shown !== null && (shown === undefined || queued === undefined || measuring)
  // Arriving, the run's skeleton draws the heading even over a track that has no editor.
  const arrivingDrawn = arriving && !isError && shown !== null
  const full = maximized && (editable || loading || arrivingDrawn)
  // While a track of a quick review arrives or is read there is no editor to take the run's
  // keys, and the focus waits for it on the page: ← → and ⌘Z still answer, and the list's keys,
  // A and D are kept from the list, which would move the selection off the queue and end the run.
  const runKeysHere = runOn && (arriving || !editable || measuring)
  const appSettings = useAppSettings()
  const sayNotBackInReview = useSayNotBackInReview()
  const undoArriving = useStableCallback(() => {
    // Known only once an editor of a Traktor track asked: unknown, nothing is written there.
    const canSave =
      queryClient.getQueryData<boolean>(['traktor-can-save', appSettings.traktorNmlPath]) === true
    const pressedAt = nextStepAt()
    queueUndo(() =>
      undoLastStep(null, pressedAt, tagUndo, () =>
        undoLastDecision(
          queryClient,
          twinSettingsOf(appSettings),
          (id) => canSave || cueProgramOf(id).collectionGate === null,
          sayNotBackInReview,
        ),
      ),
    )
  })
  useEffect(() => {
    if (!runKeysHere) return
    const onKey = (e: KeyboardEvent) => {
      const now = reviewRunNow()
      if (!now || e.defaultPrevented) return
      const typing = ownsKeystroke(document.activeElement, e)
      const barKey = barKeyOf(document.activeElement, e, {
        menuOpen: barMenuOpen(document),
        typing,
      })
      if (barKey === 'swallow') {
        e.preventDefault()
        e.stopPropagation()
      }
      if (barKey) return
      const key = runKeyOf(e, { typing, advancing: now.advancing })
      if (!key) return
      e.preventDefault()
      e.stopPropagation()
      if (key === 'next' || key === 'prev')
        dispatchRun({ type: 'step', dir: key === 'next' ? 1 : -1 })
      else if (key === 'advance') dispatchRun({ type: 'advance' })
      else if (key === 'undo') undoArriving()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [runKeysHere, undoArriving])
  // A step pressed from the editor leaves the focus waiting for the next one. While that one
  // loads Space is still the preview's; a track with no editor has nobody to hand it to.
  const pending = useSyncExternalStore(subscribeFocusHold, focusPending)
  useEffect(() => {
    if (pending && !loading && !editable) releaseHeldFocus()
  }, [pending, loading, editable])
  const worksHere = working || (pending && loading)
  useEffect(() => {
    if (maximized || !(audition.playing || (open && worksHere))) return
    return claimKeys({ play: () => toggle.current() })
  }, [maximized, audition.playing, open, worksHere])
  // Gated on being on screen: the cues are read while the section is folded, and opening it
  // after that shows no skeleton for the editor to fade in from. Not when maximized: there the
  // skeleton already draws the header and the strip's box, so the editor cuts in instead.
  const handoff = useSkeletonHandoff(open && !full && loading, open && !full && editable)
  const body =
    isError || shown === null ? (
      <p data-testid="cues-unreadable" className="text-xs text-fg-dim">
        {tr(copyOf(cue.contentId).unreadable)}
      </p>
    ) : arriving || shown === undefined || queued === undefined || measuring ? (
      <CuesSkeleton
        maximized={maximized}
        measuring={measuring}
        track={track}
        label={cue.label}
        headerSlot={headerSlot}
        onRestore={() => setMaximized(null)}
        bar={<MaximizedBarSlot program={programOf(cue.contentId)} />}
        actions={<ActionsRoom contentId={cue.contentId}>{null}</ActionsRoom>}
        run={
          runOn && run
            ? {
                header: (
                  <ReviewRunHeader
                    at={run.at}
                    total={run.queue.length}
                    label={run.queue[run.at]?.label ?? null}
                    entry={run.queue[run.at]?.entry ?? null}
                    progress={runProgress(run)}
                    onExit={() => setMaximized(null)}
                    actions={<ActionsRoom contentId={cue.contentId}>{null}</ActionsRoom>}
                  />
                ),
                end: runEnd ? (
                  <ReviewRunEnd summary={runSummary(run)} onExit={() => setMaximized(null)} />
                ) : undefined,
                bar: (
                  <ReviewRunBar
                    canPrev={run.at > 0}
                    canNext={run.at < run.queue.length}
                    canLeave={false}
                    accept={runEnd ? 'off' : 'busy'}
                    undoable={run.history.length > 0}
                    notBack={run.notBack}
                    leaveFailed={null}
                    onPrev={() => dispatchRun({ type: 'step', dir: -1 })}
                    onNext={() => dispatchRun({ type: 'step', dir: 1 })}
                    onLeave={() => {}}
                    onAccept={() => {}}
                    onUndo={undoArriving}
                    bar={<MaximizedBarSlot program={programOf(cue.contentId)} up />}
                  />
                ),
              }
            : undefined
        }
      />
    ) : !shown.analysed || shown.grid.length === 0 ? (
      <p data-testid="cues-unanalysed" className="text-xs text-fg-dim">
        {tr(copyOf(cue.contentId).unanalysed)}
      </p>
    ) : (
      <Editing
        key={`${draftKey}|${round}|${refusedHere?.n ?? 0}`}
        read={shown}
        programMs={(read ?? shown).durationMs}
        provisional={provisional}
        ownWords={otherAudio ? (surco?.words ?? null) : undefined}
        replaced={replaced}
        gridReview={gridReview}
        notReviewed={notReviewed.failure}
        onNotReviewed={onNotReviewed}
        conversionKept={conversionKept.failure}
        onConversionKept={onConversionKept}
        onReviewTried={onReviewTried}
        otherAudioBack={otherAudioBack}
        lengthPending={lengthPending}
        queued={queued}
        cue={cue}
        draftKey={draftKey}
        maximized={maximized}
        track={track}
        head={head}
        onPlayhead={moveHead}
        audition={audition}
        onJumpBars={onJumpBars}
        onQuantize={onQuantize}
        onGridMagnet={onGridMagnet}
        onFlow={onFlow}
        actionsRef={actionsRef}
        // Saving and stepping would leave the run's queue for the next row of the list.
        saveThen={runOn ? 'stay' : saveThen}
        onSaveThen={onSaveThen}
        onRunHeard={setRunHeardOn}
        onStepTrack={onStepTrack}
        onSaved={onSaved}
        onRestore={() => setMaximized(null)}
        headerSlot={headerSlot}
        asideSlot={asideSlot}
        saveEcho={saveEcho}
        handoff={handoff}
        saveRefused={refusedHere?.standing ?? false}
        onSaveRefused={(contentId) =>
          setRefusal((was) => ({ contentId, n: (was?.n ?? 0) + 1, standing: true }))
        }
        onSaveTried={() => setRefusal((was) => (was?.standing ? { ...was, standing: false } : was))}
        beforeShown={shownOf.shown}
        cueUndo={cueUndo}
        tagUndo={tagUndo}
        onDiscard={() => {
          forgetDraft(cue.contentId)
          setRound((n) => n + 1)
          if (queued !== null)
            void window.api.cues
              .undo(cue.contentId)
              .then(() => queryClient.invalidateQueries({ queryKey: ['rekordbox-queued-cues'] }))
        }}
      />
    )
  return (
    <div
      data-testid="cues-section"
      className={full ? 'flex h-full flex-col' : SECTION_ROOT}
      ref={sectionRef}
    >
      {/* The header's own width decides where the flow picker and Auto marcar share a row
          (flowPickerRoom): the folded editor is as wide as the panel the DJ left it. A box of
          its own, so the section's menus and bars stay out of the query's containment. The strip
          goes around it: inside, it would have only that box to stick along. */}
      {!full && (
        <SectionStrip>
          <div data-testid="cues-header-room" className="@container">
            <SectionHeader
              sectionId="cues"
              maximizable
              barProgram={programOf(cue.contentId)}
              title={tr('editor.cues.title')}
              open={open}
              onToggle={onToggle}
              help={[
                tr('editor.cues.help'),
                ...(provisional && provisionalHelp ? [tr(provisionalHelp)] : []),
                ...(colourHelp ? [tr(colourHelp)] : []),
              ].join(' ')}
              status={
                provisional || measuring || replacedShift ? (
                  <>
                    {provisional && <ProvisionalMark bpm={provisional.bpm} />}
                    {/* A tempo of three digits, as wide as most measured ones. */}
                    {measuring && <ProvisionalMark bpm={128} place />}
                    {replacedShift && <ReplacedPill shift={replacedShift} />}
                  </>
                ) : undefined
              }
              // Only their absence: how many there are would be one more counter.
              summary={noCues ? tr('sidebar.filter.noCues') : undefined}
              summaryTestId="cues-summary"
              summaryTone="muted"
              titleMark={<HeaderSaveMark unsaved={unsaved} saved={saveEcho.saved} />}
              titleMarkLabel={
                unsaved
                  ? tr('editor.cues.unsaved')
                  : saveEcho.saved
                    ? tr('editor.cues.saved')
                    : undefined
              }
              statusAction={<span ref={setHeaderSlot} className="flex min-w-0 items-center" />}
              titleAside={<span ref={setAsideSlot} className="flex min-w-0 flex-1 items-center" />}
            />
          </div>
        </SectionStrip>
      )}
      {/* Full screen draws its own header in place of SectionHeader, so the overlay dialog's
      name comes from here. */}
      {full && (
        <span id={MAXIMIZED_TITLE_ID} className="sr-only">
          {tr('editor.cues.title')}
        </span>
      )}
      {full && isMacOS() && (
        <div
          data-testid="cues-titlebar-inset"
          aria-hidden="true"
          className="h-10 shrink-0"
          style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
        />
      )}
      {full ? (
        <div className="flex min-h-0 flex-1 flex-col">{body}</div>
      ) : (
        <SectionBody open={open}>
          <div className="mt-3">
            {body}
            {/* Reviewed unmounts with its row: the focus goes back to the cue editor, not to
            the page, so the keyboard keeps its place and ⌘Z there takes Reviewed back. */}
            {replaced && (
              <div className="mt-2 flex flex-col items-start gap-2">
                {replacedShift && <ReplacedReason shift={replacedShift} />}
                <ReviewedButton
                  path={replaced.newPath}
                  name={track?.title || cue.label}
                  onPress={() => {
                    sectionRef.current
                      ?.querySelector<HTMLElement>('fieldset')
                      ?.focus({ preventScroll: true })
                    onReviewTried()
                  }}
                  grid={gridReview}
                  onGridKept={onNotReviewed}
                  failed={conversionKept.failure}
                  onFailed={onConversionKept}
                />
              </div>
            )}
            {footer}
          </div>
        </SectionBody>
      )}
    </div>
  )
}
