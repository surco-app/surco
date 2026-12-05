import {
  Activity,
  ChartColumn,
  CircleQuestionMark,
  Gauge,
  Loader2,
  type LucideIcon,
  MessageSquare,
  Play,
  Settings as SettingsIcon,
  Snail,
  Sparkles,
  SpellCheck,
  Square,
} from 'lucide-react'
import type React from 'react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import type { BatchSummary } from '../lib/batch'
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
  batchSummary: BatchSummary | null
  // Filters the list down to the rows whose conversion failed, so the summary's failure
  // count is a way into them instead of a number the user has to act on by eye.
  onShowFailed: () => void
  onShowSkipped: () => void
  batching: boolean
  batchProgress: { done: number; total: number }
  // Progress of the analyze-quality sweep (null when idle) and whether every track is
  // already analyzed (which, when idle, disables the button).
  analysis: { done: number; total: number; stage?: 'quality' | 'details' } | null
  analysisSlowed: boolean
  allAnalyzed: boolean
  // Progress of the auto-match sweep (null when idle), whether its sources can run (see
  // autoMatchAvailable), and how many tracks are still matchable (zero disables the button).
  matching: { done: number; total: number } | null
  similar: { done: number; total: number; stage?: 'download' } | null
  canAutoMatch: boolean
  // Auto-match is on in Settings but the provider it needs can't run (no Discogs token) —
  // so the sweep would silently do nothing. The button then reads as a live "add a token"
  // fix instead of a disabled control, and onFixToken opens Settings where it's set.
  needsToken: boolean
  tokenMissing: boolean
  autoMatchable: number
  onAnalyzeAll: () => void
  onCancelAnalyze: () => void
  onAutoMatch: () => void
  onCancelAutoMatch: () => void
  onCancelSimilar: () => void
  onFixToken: () => void
  onCancelImport: () => void
  onReview: () => void
  canReview: boolean
  onPalette: () => void
  onStats: () => void
  onActivity: () => void
  // True while any background work (search, cover download, conversion) is in flight,
  // for the dot on the activity button — the same signal the panel's rows show.
  activityRunning: boolean
  onSettings: () => void
  onHelp: () => void
  onFeedback: () => void
  primary?: React.ReactNode
  // The USB export's pill (UsbExportPill), which subscribes to the export itself; the
  // toolbar only places it, so a byte tick never re-renders the toolbar.
  usbPill?: React.ReactNode
  queuePill?: React.ReactNode
  player: boolean
  onPlayer: (on: boolean) => void
  // Why the open tab cannot show the player, which dims its side of the switch.
  playerOff?: string
  // Either mix deck sounding, which in Lista shows the pill back to them.
  decksPlaying: boolean
  onStopDecks: () => void
}

// The window's title-bar toolbar: the auto-match and analyze-quality sweeps, the progress of whatever runs, and the always-present
// palette/stats/activity/originals/settings. App owns the state and hands every action down.
// Memoized for the same contract as the Editor: App hands it stable handlers, so a
// keystroke in a metadata field no longer re-renders the whole toolbar.
export const Toolbar = memo(function Toolbar({
  hintFor,
  trackCount,
  importing,
  batchSummary,
  onShowFailed,
  onShowSkipped,
  batching,
  batchProgress,
  analysis,
  analysisSlowed,
  allAnalyzed,
  matching,
  similar,
  canAutoMatch,
  needsToken,
  tokenMissing,
  autoMatchable,
  onAnalyzeAll,
  onCancelAnalyze,
  onAutoMatch,
  onCancelAutoMatch,
  onCancelSimilar,
  onFixToken,
  onCancelImport,
  onReview,
  canReview,
  onPalette,
  onStats,
  onActivity,
  activityRunning,
  onSettings,
  onHelp,
  onFeedback,
  primary,
  usbPill,
  queuePill,
  player,
  onPlayer,
  playerOff,
  decksPlaying,
  onStopDecks,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const tasks = sweepTasks({ importing, analysis, matching, similar })
  const spoken = (kind: SweepTask['kind']): string => {
    const task = tasks.find((t) => t.kind === kind)
    if (!task) return ''
    const { label, count } = sweepText(tr, i18n.language, task, analysisSlowed)
    return `${label} · ${count}`
  }
  const analysisLabel = spoken('analyze')
  return (
    <header
      className="@container flex h-12 shrink-0 items-center justify-between border-b border-[var(--color-line)] pr-3 pl-24"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
    >
      <div role="status" className="sr-only">
        <span>
          {batching
            ? tr('header.convertingCount', { done: batchProgress.done, total: batchProgress.total })
            : ''}
        </span>
        <span>{spoken('import')}</span>
        <span>{analysisLabel}</span>
        <span>{spoken('match')}</span>
      </div>
      <div
        data-testid="toolbar-list-actions"
        className="flex items-center gap-2"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <PlayerSwitch
          on={player}
          onChange={onPlayer}
          disabled={playerOff !== undefined}
          disabledReason={playerOff}
        />
        {/* Room kept for the pill whether it shows or not, so the sweeps beside it never move
            when the decks start or stop. Its text is the same in every language. */}
        <span data-testid="player-pill-slot" className="flex w-[84px] shrink-0">
          {decksPlaying && !player && (
            <span className="flex h-8 w-full items-center rounded-lg bg-[var(--color-panel-2)] text-xs font-semibold">
              <button
                type="button"
                data-testid="player-pill"
                aria-label={tr('player.back')}
                aria-disabled={playerOff !== undefined || undefined}
                onClick={playerOff === undefined ? () => onPlayer(true) : undefined}
                className="press flex h-full flex-1 items-center justify-center gap-1.5 rounded-l-lg pl-1 hover:bg-[var(--color-hover)] aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
              >
                <Play className="h-3 w-3" fill="currentColor" strokeWidth={0} aria-hidden="true" />
                <span aria-hidden="true">
                  <span className="text-[var(--color-accent)]">A</span>
                  {' · '}
                  <span className="text-[var(--color-warn-label)]">B</span>
                </span>
                <Tooltip
                  label={playerOff ?? tr('player.back')}
                  hint={playerOff ? undefined : hintFor('toggle-player')}
                />
              </button>
              <button
                type="button"
                data-testid="player-pill-stop"
                aria-label={tr('player.stopDecks')}
                onClick={onStopDecks}
                className="press flex h-full w-7 shrink-0 items-center justify-center rounded-r-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
              >
                <Square
                  className="h-2.5 w-2.5"
                  fill="currentColor"
                  strokeWidth={0}
                  aria-hidden="true"
                />
                <Tooltip label={tr('player.stopDecks')} />
              </button>
            </span>
          )}
        </span>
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
              aria-label={
                analysis
                  ? tr('header.cancelAnalyze')
                  : allAnalyzed
                    ? tr('header.allAnalyzed')
                    : tr('header.analyzeQuality')
              }
              className={`press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-[var(--color-hover)] disabled:opacity-40 ${
                analysis
                  ? 'min-w-[3.25rem] text-[var(--color-accent)]'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              {analysisSlowed ? (
                <Snail data-testid="analyze-slowed" className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Gauge
                  className={`h-4 w-4 ${analysis ? 'animate-pulse' : ''}`}
                  aria-hidden="true"
                />
              )}
              {/* Below 70rem the Lista and Reproductor switch leaves no room for the words: the
                  sweeps keep their icons, and the words stay in the tooltip and the name. */}
              <span className="@max-[70rem]:sr-only">{tr('header.analyzeQualityLabel')}</span>
              <Tooltip
                label={
                  analysisLabel ||
                  (allAnalyzed ? tr('header.allAnalyzed') : tr('header.analyzeQuality'))
                }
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
              aria-label={
                matching
                  ? tr('header.cancelAutoMatch')
                  : needsToken || tokenMissing
                    ? tr('header.autoMatchNoToken')
                    : tr('header.autoMatch')
              }
              className={`press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-[var(--color-hover)] disabled:opacity-40 ${
                matching
                  ? 'min-w-[3.25rem] text-[var(--color-accent)]'
                  : 'text-fg-muted hover:text-fg'
              }`}
            >
              <Sparkles
                className={`h-4 w-4 ${matching ? 'animate-pulse' : ''}`}
                aria-hidden="true"
              />
              {/* Auto-match on, token missing: name the gap inline so it reads without a
                hover — the tooltip alone was the invisible dead end this fixes. */}
              {!matching && needsToken && (
                <>
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-warn" />
                  <span>{tr('header.addToken')}</span>
                </>
              )}
              {(matching || !needsToken) && (
                <span className="@max-[70rem]:sr-only">{tr('header.autoMatchLabel')}</span>
              )}
              <Tooltip
                label={
                  matching
                    ? spoken('match')
                    : needsToken || tokenMissing
                      ? tr('header.autoMatchNoToken')
                      : tr('header.autoMatch')
                }
                hint={matching || needsToken || tokenMissing ? undefined : hintFor('auto-match')}
                align="end"
              />
            </button>
            <button
              type="button"
              data-testid="toolbar-review"
              onClick={onReview}
              disabled={!canReview}
              aria-label={tr('header.menu.review')}
              className="press group relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
            >
              <SpellCheck className="h-4 w-4" aria-hidden="true" />
              <span className="@max-[70rem]:sr-only">{tr('header.reviewLabel')}</span>
              <Tooltip label={tr('header.menu.review')} hint={hintFor('list-review')} align="end" />
            </button>
          </>
        )}
      </div>
      <div
        className="flex items-center gap-2"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        {batchSummary && !batching && (
          <span data-testid="batch-summary" role="status" className="text-sm text-fg-muted">
            {[
              // Leads the row so a cancelled run cannot be mistaken for one that finished
              // on its own and skipped tracks for some other reason.
              batchSummary.cancelled === true && tr('header.batchCancelled'),
              tr(batchSummary.updatedOnly ? 'header.batchUpdated' : 'header.batchConverted', {
                count: batchSummary.converted,
              }),
            ]
              .filter(Boolean)
              .join(' · ')}
            {/* The skip and failure counts are the segments worth acting on, so they're
                buttons rather than text: each filters the list down to the rows it counts.
                The counts used to point nowhere, leaving the user to find them by eye. */}
            {batchSummary.skipped > 0 && (
              <>
                {' · '}
                <button
                  type="button"
                  data-testid="batch-skipped-count"
                  onClick={onShowSkipped}
                  className="press underline-offset-2 hover:underline"
                >
                  {tr('header.batchSkipped', { count: batchSummary.skipped })}
                </button>
              </>
            )}
            {batchSummary.failed > 0 && (
              <>
                {' · '}
                <button
                  type="button"
                  data-testid="batch-failed-count"
                  onClick={onShowFailed}
                  className="press text-danger underline-offset-2 hover:underline"
                >
                  {tr('header.batchFailed', { count: batchSummary.failed })}
                </button>
              </>
            )}
          </span>
        )}
        {usbPill}
        {queuePill}
        <SweepsPill
          tasks={tasks}
          slowed={analysisSlowed}
          onStop={{
            import: onCancelImport,
            analyze: onCancelAnalyze,
            match: onCancelAutoMatch,
            similar: onCancelSimilar,
          }}
        />
        <div aria-hidden="true" className="w-2" />
        <button
          type="button"
          data-testid="open-palette"
          onClick={onPalette}
          className="press group relative flex h-8 items-center gap-1.5 rounded-lg border border-[var(--color-line-strong)] pr-1.5 pl-2.5 text-xs font-medium text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.palette')}
        >
          <span>{tr('header.paletteLabel')}</span>
          {hintFor('palette') && (
            <kbd className="rounded border border-[var(--color-line-strong)] px-1 font-sans text-label text-fg-faint">
              {hintFor('palette')}
            </kbd>
          )}
          <Tooltip label={tr('header.palette')} align="end" />
        </button>
        {/* Split the command launcher from the app-level views (stats, activity, settings)
            so the header reads as three groups (track actions, command, app) instead of one
            undifferentiated run of icons. Space does the grouping, as in a macOS toolbar;
            the one hairline left is the one before the main action. */}
        <div aria-hidden="true" className="w-2" />
        <button
          type="button"
          data-testid="open-stats"
          onClick={onStats}
          className="press group relative flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.stats')}
        >
          <ChartColumn className="h-4 w-4" aria-hidden="true" />
          <Tooltip label={tr('header.stats')} hint={hintFor('stats')} align="end" />
        </button>
        <button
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
        <button
          type="button"
          data-testid="open-feedback"
          onClick={() => onFeedback()}
          className="press group relative flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          aria-label={tr('header.feedback')}
        >
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
          <Tooltip label={tr('header.feedback')} align="end" />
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
            ? 'bg-[var(--color-accent-soft)] text-fg hover:bg-[var(--color-row-selected)] hover:text-[var(--color-on-row-selected)]'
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
