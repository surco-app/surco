import {
  Activity,
  CircleQuestionMark,
  Gauge,
  Loader2,
  type LucideIcon,
  Settings as SettingsIcon,
  Snail,
  Sparkles,
  SpellCheck,
  SquareChevronRight,
} from 'lucide-react'
import type React from 'react'
import { memo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { PillHomeContext } from '../hooks/usePillMenu'
import { type SweepTask, sweepTasks } from '../lib/progress'
import { PlayerSwitch } from './PlayerSwitch'
import { SweepsPill, sweepText } from './SweepsPill'
import { Tooltip } from './Tooltip'

interface Props {
  // Formats a command's bound chord (e.g. "⌘⇧D") for the button tooltips, so a sweep's
  // shortcut is discoverable on hover. Passed in (rather than computed here) to keep the
  // binding table in App the single source of truth.
  hintFor: (id: string) => string
  trackCount: number
  importing: { done: number; total: number } | null
  batching: boolean
  batchProgress: { done: number; total: number }
  batchUpdating?: boolean
  // Progress of the analyze-quality sweep (null when idle) and whether every track is
  // already analyzed (which, when idle, disables the button).
  analysis: { done: number; total: number; stage?: 'quality' | 'details' } | null
  analysisSlowed: boolean
  allAnalyzed: boolean
  // Progress of the auto-match sweep (null when idle), whether its sources can run (see
  // autoMatchAvailable), and how many tracks are still matchable (zero disables the button).
  matching: { done: number; total: number } | null
  // The silence of a selection being looked for (null when idle).
  trimming: { done: number; total: number } | null
  similar: { done: number; total: number; stage?: 'download' } | null
  canAutoMatch: boolean
  // Auto-match is on in Settings but the provider it needs can't run (no Discogs token) —
  // so the sweep would silently do nothing. The button then reads as a live "add a token"
  // fix instead of a disabled control, and onFixToken opens Settings where it's set.
  needsToken: boolean
  tokenMissing: boolean
  autoMatchable: number
  // Which tracks each button takes ("3 tracks in “Prepare”"), said after its verb.
  bulkScope: string
  matchScope: string
  reviewScope: string
  onAnalyzeAll: () => void
  onCancelAnalyze: () => void
  onAutoMatch: () => void
  onCancelAutoMatch: () => void
  onStopTrim: () => void
  onCancelSimilar: () => void
  onFixToken: () => void
  onCancelImport: () => void
  onReview: () => void
  canReview: boolean
  onPalette: () => void
  // A review or another panel is over the list: the palette's commands would act on it unseen.
  paletteOff?: boolean
  onActivity: () => void
  // True while background work the sweeps pill does not count (a search, a cover download, a
  // conversion) is in flight, for the dot on the activity button.
  activityRunning: boolean
  onSettings: () => void
  onHelp: () => void
  primary?: React.ReactNode
  // The last thing done and what failed (ActionLine), which subscribes to its own store.
  line?: React.ReactNode
  // The USB export's pill (UsbExportPill), which subscribes to the export itself; the
  // toolbar only places it, so a byte tick never re-renders the toolbar.
  recorderPill?: React.ReactNode
  usbPill?: React.ReactNode
  updatePill?: React.ReactNode
  newTracksPill?: React.ReactNode
  awaitingPill?: React.ReactNode
  queuePill?: React.ReactNode
  player: boolean
  onPlayer: (on: boolean) => void
  // Why the open tab cannot show the player, which dims its side of the switch.
  playerOff?: string
}

// The window's title-bar toolbar: the auto-match and analyze-quality sweeps, the progress of whatever runs, and the always-present
// palette/stats/activity/originals/settings. App owns the state and hands every action down.
// Memoized for the same contract as the Editor: App hands it stable handlers, so a
// keystroke in a metadata field no longer re-renders the whole toolbar.
export const Toolbar = memo(function Toolbar({
  hintFor,
  trackCount,
  importing,
  batching,
  batchProgress,
  batchUpdating = false,
  analysis,
  analysisSlowed,
  allAnalyzed,
  matching,
  trimming,
  similar,
  canAutoMatch,
  needsToken,
  tokenMissing,
  autoMatchable,
  bulkScope,
  matchScope,
  reviewScope,
  onAnalyzeAll,
  onCancelAnalyze,
  onAutoMatch,
  onCancelAutoMatch,
  onStopTrim,
  onCancelSimilar,
  onFixToken,
  onCancelImport,
  onReview,
  canReview,
  onPalette,
  paletteOff = false,
  onActivity,
  activityRunning,
  onSettings,
  onHelp,
  primary,
  line,
  recorderPill,
  usbPill,
  updatePill,
  newTracksPill,
  awaitingPill,
  queuePill,
  player,
  onPlayer,
  playerOff,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const activityRef = useRef<HTMLButtonElement>(null)
  const tasks = sweepTasks({ importing, analysis, matching, trimming, similar })
  const spoken = (kind: SweepTask['kind']): string => {
    const task = tasks.find((t) => t.kind === kind)
    if (!task) return ''
    const { label, count } = sweepText(tr, i18n.language, task, analysisSlowed)
    return `${label} · ${count}`
  }
  const analysisLabel = spoken('analyze')
  const analyzeName = allAnalyzed
    ? tr('header.allAnalyzed')
    : `${tr('header.analyzeQuality')} · ${bulkScope}`
  const matchName =
    needsToken || tokenMissing
      ? tr('header.autoMatchNoToken')
      : `${tr('header.autoMatch')} · ${matchScope}`
  const reviewName = `${tr('header.menu.review')} · ${reviewScope}`
  return (
    <header
      className="@container flex h-12 shrink-0 items-center justify-between border-b border-[var(--color-line)] pr-3 pl-24"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div role="status" className="sr-only">
        <span>
          {batching
            ? tr(batchUpdating ? 'header.updatingCount' : 'header.convertingCount', {
                done: batchProgress.done,
                total: batchProgress.total,
              })
            : ''}
        </span>
        <span>{spoken('import')}</span>
        <span>{analysisLabel}</span>
        <span>{spoken('match')}</span>
        <span>{spoken('trim')}</span>
      </div>
      <div
        data-testid="toolbar-list-actions"
        className="flex items-center gap-2 @max-[77rem]:gap-1"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <PlayerSwitch
          on={player}
          onChange={onPlayer}
          disabled={playerOff !== undefined}
          disabledReason={playerOff}
        />
        {trackCount > 0 && (
          <>
            {/* Analyze, auto-match and review are the crate-wide sweeps, in the order the work
              happens. Add files
              and the per-list edit tools (select/fill/find/clear) now live in the list's own
              header, so the toolbar keeps only crate-wide sweeps and global actions. */}
            <button
              type="button"
              data-testid="analyze-quality"
              onClick={analysis ? onCancelAnalyze : onAnalyzeAll}
              disabled={!analysis && allAnalyzed}
              aria-label={analysis ? tr('header.cancelAnalyze') : analyzeName}
              className="press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium @max-[77rem]:px-2 hover:bg-[var(--color-hover)] text-fg-muted hover:text-fg disabled:opacity-40"
            >
              {analysisSlowed ? (
                <Snail data-testid="analyze-slowed" className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Gauge className="h-4 w-4" aria-hidden="true" />
              )}
              {/* Below 77rem the Lista and Reproductor switch and the line of what was done leave no
                  room for the words: the sweeps keep their icons, and the words stay in the
                  tooltip and the name. */}
              <span className="@max-[77rem]:sr-only">{tr('header.analyzeQualityLabel')}</span>
              <Tooltip
                label={analysisLabel || analyzeName}
                hint={analysis ? undefined : hintFor('analyze-quality')}
                align="end"
              />
            </button>
            <button
              type="button"
              data-testid="auto-match"
              onClick={
                matching ? onCancelAutoMatch : needsToken || tokenMissing ? onFixToken : onAutoMatch
              }
              // When auto-match is on but the token is missing, the button isn't a dead
              // disabled control — it's the fix, so it stays enabled and routes to Settings.
              disabled={
                !matching && !needsToken && !tokenMissing && (!canAutoMatch || autoMatchable === 0)
              }
              // Mid-run a press cancels, so the name has to say that and not offer the start.
              aria-label={matching ? tr('header.cancelAutoMatch') : matchName}
              className="press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium @max-[77rem]:px-2 hover:bg-[var(--color-hover)] text-fg-muted hover:text-fg disabled:opacity-40"
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {/* Auto-match on, token missing: name the gap inline so it reads without a
                hover — the tooltip alone was the invisible dead end this fixes. Folded, the
                dot says it: with every pill in the bar the words left the line no room. */}
              {!matching && needsToken && (
                <>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-warn @max-[77rem]:absolute @max-[77rem]:top-1 @max-[77rem]:right-1"
                  />
                  <span className="@max-[77rem]:sr-only">{tr('header.addToken')}</span>
                </>
              )}
              {(matching || !needsToken) && (
                <span className="@max-[77rem]:sr-only">{tr('header.autoMatchLabel')}</span>
              )}
              <Tooltip
                label={matching ? spoken('match') : matchName}
                hint={matching || needsToken || tokenMissing ? undefined : hintFor('auto-match')}
                align="end"
              />
            </button>
            <button
              type="button"
              data-testid="toolbar-review"
              onClick={onReview}
              disabled={!canReview}
              aria-label={reviewName}
              className="press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium @max-[77rem]:px-2 text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
            >
              <SpellCheck className="h-4 w-4" aria-hidden="true" />
              <span className="@max-[77rem]:sr-only">{tr('header.reviewLabel')}</span>
              <Tooltip label={reviewName} hint={hintFor('list-review')} align="end" />
            </button>
          </>
        )}
      </div>
      {/* Takes only what the two groups leave and tells the bar it is 0 wide, so a message, as
          long as it may be, cannot squeeze a button. Empty, it goes on moving the window. */}
      <div className="@container/line mx-2 @max-[77rem]:mx-1 flex min-w-0 flex-1 justify-end">
        <div className="flex min-w-0" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          {line}
        </div>
      </div>
      <div
        className="flex items-center gap-2 @max-[90rem]:gap-1"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {/* First in a group set against the window's edge: what appears here pushes nothing,
            and the sweeps pill comes and goes with every import, analysis or match. */}
        <PillHomeContext value={activityRef}>
          <SweepsPill
            tasks={tasks}
            slowed={analysisSlowed}
            onStop={{
              import: onCancelImport,
              analyze: onCancelAnalyze,
              match: onCancelAutoMatch,
              trim: onStopTrim,
              similar: onCancelSimilar,
            }}
          />
          {recorderPill}
          {newTracksPill}
          {updatePill}
          {usbPill}
          {awaitingPill}
          {queuePill}
        </PillHomeContext>
        {/* Below 90rem what the bar says twice gives way here and in the pills, whether or not
            there is a message, so the line has room for its longest one beside all of them. */}
        <div aria-hidden="true" className="w-2 @max-[90rem]:hidden" />
        <button
          type="button"
          data-testid="open-palette"
          onClick={onPalette}
          disabled={paletteOff}
          className="press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg pr-[7px] pl-[11px] text-xs font-medium text-fg-muted @max-[90rem]:w-8 @max-[90rem]:px-0 enabled:hover:bg-[var(--color-hover)] enabled:hover:text-fg disabled:opacity-40"
          aria-label={tr('header.palette')}
        >
          <SquareChevronRight
            data-testid="palette-icon"
            className="hidden h-4 w-4 @max-[90rem]:block"
            aria-hidden="true"
          />
          <span className="@max-[90rem]:hidden">{tr('header.paletteLabel')}</span>
          {hintFor('palette') && (
            <kbd className="rounded px-[5px] font-sans text-label text-fg-faint @max-[90rem]:hidden">
              {hintFor('palette')}
            </kbd>
          )}
          <Tooltip label={tr('header.palette')} hint={hintFor('palette')} align="end" />
        </button>
        {/* Split the command launcher from the app-level views (activity, settings, help)
            so the header reads as three groups (track actions, command, app) instead of one
            undifferentiated run of icons. Space does the grouping, as in a macOS toolbar;
            the one hairline left is the one before the main action. */}
        <div aria-hidden="true" className="w-2 @max-[77rem]:hidden" />
        <button
          ref={activityRef}
          type="button"
          data-testid="open-activity"
          onClick={onActivity}
          className="press group relative flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.activity')}
        >
          <Activity className="h-4 w-4" aria-hidden="true" />
          {activityRunning && (
            <span
              data-testid="activity-running"
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-good"
            />
          )}
          <Tooltip label={tr('header.activity')} align="end" />
        </button>
        <button
          type="button"
          data-testid="open-settings"
          // Call with no args so React's click event can't reach the opener as its tab.
          onClick={() => onSettings()}
          className="press group relative flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.settings')}
        >
          <SettingsIcon className="h-4 w-4" aria-hidden="true" />
          <Tooltip label={tr('header.settings')} hint={hintFor('settings')} align="end" />
        </button>
        <button
          type="button"
          data-testid="open-help"
          onClick={onHelp}
          className="press group relative flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.help')}
        >
          <CircleQuestionMark className="h-4 w-4" aria-hidden="true" />
          <Tooltip label={tr('header.help')} align="end" />
        </button>
        {primary}
      </div>
    </header>
  )
})

// The toolbar's trailing main action: labelled, tinted while it can run, and while it runs
// the same button shows the count and cancels.
export function PrimaryAction({
  testid,
  Icon,
  label,
  running,
  runningLabel,
  cancelLabel,
  ready,
  onRun,
  onCancel,
  sizers = [],
}: {
  testid: string
  Icon: LucideIcon
  label: string
  sizers?: string[]
  running: boolean
  runningLabel: React.ReactNode
  cancelLabel: string
  ready: boolean
  onRun: () => void
  onCancel?: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testid}
      onClick={running ? onCancel : onRun}
      disabled={running ? !onCancel : !ready}
      data-variant="primary"
      aria-label={running ? (onCancel ? cancelLabel : undefined) : label}
      className={`press group relative flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-40 ${
        running
          ? 'text-[var(--color-accent)] hover:bg-[var(--color-hover)]'
          : ready
            ? 'bg-[var(--color-accent-soft)] text-fg hover:bg-[var(--color-accent-soft-hover)] hover:text-[var(--color-on-row-selected)]'
            : 'text-fg-muted'
      }`}
    >
      {running ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : (
        <Icon className="h-4 w-4" aria-hidden="true" />
      )}
      <span className="grid justify-items-center tabular-nums">
        {sizers.map((sizer) => (
          <span
            key={sizer}
            data-testid={`${testid}-sizer`}
            aria-hidden="true"
            className="invisible [grid-area:1/1]"
          >
            {sizer}
          </span>
        ))}
        {/* While running, the step is spoken by the status regions at the top of the header,
          not here: the button's own name is the cancel action. */}
        <span data-testid={`${testid}-label`} className="[grid-area:1/1]">
          {running ? runningLabel : label}
        </span>
      </span>
      {(!running || onCancel) && <Tooltip label={running ? cancelLabel : label} />}
    </button>
  )
}
