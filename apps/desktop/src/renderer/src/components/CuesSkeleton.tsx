import { Minimize2 } from 'lucide-react'
import type React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AUTO_BOX, FLOW_LINE, FLOW_PICKER_ROOM, flowPair, flowPickerWhole } from './flowPickerRoom'
import type { TrackInfo } from './TrackHeading'
import { WaveformSkeleton } from './WaveformSkeleton'

// The full editor holds a row for the phrases and one for how the grid sits under its
// overview, as tall as the bands drawn in them; the skeleton holds them too.
export const STRIP_ROW_HEIGHT = '20px'

function Pill({ className }: { className: string }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`shrink-0 skeleton-sweep rounded-md bg-[var(--color-panel-2)] ${className}`}
    />
  )
}

function Measuring(): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <p data-testid="cues-measuring" className="min-w-0 truncate text-xs text-fg-dim">
      {t('editor.cues.provisional.measuring')}
    </p>
  )
}

// Under a quick review the run's header and bar stand where the editor will have them, so
// arriving at a track not yet read moves nothing.
export interface SkeletonRun {
  header: React.ReactNode
  bar: React.ReactNode
  // The run's summary, where the wave would be: past the last track nothing is waited for.
  end?: React.ReactNode
}

function Maximized({
  track,
  label,
  measuring,
  onRestore,
  bar,
  actions,
  run,
}: {
  track?: TrackInfo
  label: string
  measuring: boolean
  onRestore: () => void
  bar?: React.ReactNode
  actions?: React.ReactNode
  run?: SkeletonRun
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      {run ? (
        run.header
      ) : (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--color-line)] pb-3">
          {track?.cover ? (
            <img src={track.cover} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
          ) : (
            <div
              aria-hidden="true"
              className="h-10 w-10 shrink-0 rounded-md bg-[var(--color-panel-2)]"
            />
          )}
          <div className="flex min-w-0 flex-col gap-0.5">
            <div
              data-testid="cues-skeleton-title"
              className="truncate text-base font-semibold text-fg"
            >
              {track?.title || label}
            </div>
            <div className="flex min-w-0 items-center gap-1.5 text-xs">
              {track?.artist && (
                <>
                  <span data-testid="cues-skeleton-artist" className="truncate text-fg-dim">
                    {track.artist}
                  </span>
                  <span aria-hidden="true" className="text-fg-faint">
                    ·
                  </span>
                </>
              )}
              <Pill className="h-2.5 w-8" />
            </div>
          </div>
          {bar}
          <div className="relative flex shrink-0 items-center justify-end">
            {actions}
            <span className="absolute right-0 flex items-center gap-3">
              <Pill className="h-6 w-6" />
              <Pill className="h-7 w-36" />
            </span>
          </div>
          <span
            aria-hidden="true"
            className="mx-1 h-5 w-px shrink-0 bg-[var(--color-line-strong)]"
          />
          <Pill className="h-8 w-8" />
          <button
            type="button"
            data-testid="section-maximize"
            aria-label={t('editor.sectionRestore')}
            onClick={onRestore}
            className="press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg"
          >
            <Minimize2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="flex h-8 shrink-0 items-center gap-2">
        <Pill className="h-7 w-28" />
        <Pill className="h-8 w-28" />
        <span className="flex-1" />
        <Pill className="h-4 w-14" />
        <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-[var(--color-line-strong)]" />
        <Pill className="h-6 w-24" />
        <Pill className="h-6 w-16" />
      </div>
      <div style={{ minHeight: '36px' }} className="flex shrink-0 flex-col justify-center gap-1">
        {measuring && <Measuring />}
      </div>
      <div className="flex shrink-0 flex-col gap-1">
        <div className="relative h-11 shrink-0 overflow-hidden rounded-md bg-[var(--color-panel-2)]">
          <WaveformSkeleton testid="cues-skeleton-strip" />
        </div>
        <div
          data-testid="cues-skeleton-phrases-row"
          style={{ height: STRIP_ROW_HEIGHT }}
          className="shrink-0"
        />
        <div
          data-testid="cues-skeleton-grid-row"
          style={{ height: STRIP_ROW_HEIGHT }}
          className="shrink-0"
        />
      </div>
      <div
        data-run-keep={run?.end ? true : undefined}
        className="relative flex min-h-0 flex-1 flex-col"
        style={{ maxHeight: '360px' }}
      >
        {run?.end ?? (
          <div className="relative flex-1" style={{ minHeight: '160px' }}>
            <WaveformSkeleton testid="cues-skeleton-detail" />
          </div>
        )}
      </div>
      {run?.bar}
      <div className="mt-3 flex shrink-0 items-center gap-x-2">
        <Pill className="h-6 w-6" />
        <Pill className="h-7 w-72" />
        <Pill className="h-7 w-28" />
        <Pill className="h-7 w-32" />
        <Pill className="h-7 w-80" />
      </div>
    </>
  )
}

// The row under the wave is laid out as the editor's, each control in its own width, so it
// breaks into two lines in a narrow panel where that one does.
function Folded({ measuring }: { measuring: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      <div className="overflow-hidden rounded-md bg-[var(--color-panel-2)]">
        <div className="border-b border-[var(--color-line)]">
          <div className="relative h-[44px]">
            <WaveformSkeleton testid="cues-skeleton-strip" />
          </div>
        </div>
        <div className="relative h-[96px]">
          <WaveformSkeleton testid="cues-skeleton-detail" />
        </div>
      </div>
      <div
        data-testid="cues-skeleton-row"
        className="mt-2 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs"
      >
        <Pill className="h-6 w-6" />
        <span className="flex h-7 w-[76px] shrink-0 items-center">
          <Pill className="h-6 w-full" />
        </span>
        {measuring ? (
          <span className="flex w-0 min-w-0 flex-1">
            <Measuring />
          </span>
        ) : (
          <>
            <span
              aria-hidden="true"
              className="shrink-0 skeleton-sweep rounded-md bg-[var(--color-panel-2)] font-semibold tabular-nums"
            >
              <span className="invisible">0:00.0</span>
            </span>
            <span className="min-w-0 flex-1" />
          </>
        )}
        <span
          data-testid="cues-skeleton-actions"
          aria-hidden="true"
          className="ml-auto flex shrink-0 items-center gap-0.5"
        >
          <Pill className="h-6 w-6" />
          <Pill className="mr-6.5 h-6 w-6" />
          <span className="flex h-6 shrink-0 items-center skeleton-sweep whitespace-nowrap rounded-md bg-[var(--color-panel-2)] pr-7 pl-2.5 font-semibold">
            <span className="invisible">{t('editor.cues.saveShort')}</span>
          </span>
        </span>
      </div>
    </>
  )
}

// The controls of the folded header in grey, each in the box it will have (flowPickerRoom), so
// the line wraps where theirs does and the wave under it stays put as they come in.
function FlowLine(): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const box =
    'flex h-6 shrink-0 items-center skeleton-sweep whitespace-nowrap rounded-md bg-[var(--color-panel-2)] px-2 text-xs font-semibold'
  return (
    <span
      data-testid="cues-skeleton-line"
      aria-hidden="true"
      className={`flex min-w-0 items-center gap-2 ${FLOW_LINE.folded}`}
    >
      <span className={`flex min-w-0 items-center gap-2 ${flowPair(i18n.language)}`}>
        <span
          style={{ '--flow-picker': `${flowPickerWhole(i18n.language)}px` } as React.CSSProperties}
          className={`flex h-8 items-center ${FLOW_PICKER_ROOM.folded}`}
        >
          <Pill className="h-6 w-full" />
        </span>
        <span style={{ minWidth: AUTO_BOX.folded }} className={box}>
          <span className="invisible ml-4.5">{t('editor.cues.auto.button')}</span>
        </span>
      </span>
      <span className={box}>
        <span className="invisible ml-5">{t('editor.cues.grid.fit')}</span>
      </span>
    </span>
  )
}

export function CuesSkeleton({
  maximized,
  measuring,
  track,
  label,
  headerSlot,
  onRestore,
  bar,
  actions,
  run,
}: {
  maximized: boolean
  measuring: boolean
  track?: TrackInfo
  label: string
  headerSlot: HTMLElement | null
  onRestore: () => void
  // What the full editor's heading holds of the toolbar it covers.
  bar?: React.ReactNode
  // The room the editor's actions will hold: the line of the last thing done ends beside it,
  // and would jump on every track stepped to.
  actions?: React.ReactNode
  run?: SkeletonRun
}): React.JSX.Element {
  return (
    <div
      data-testid="cues-skeleton"
      data-maximized={maximized ? 'true' : 'false'}
      // The summary looks the same reached before the last track is read: the blocks around it
      // keep their room out of sight, as the editor's do.
      data-run-end={maximized && run?.end ? 'true' : undefined}
      className={maximized ? 'flex min-h-0 flex-1 flex-col gap-3' : undefined}
    >
      {maximized ? (
        <Maximized
          track={track}
          label={label}
          measuring={measuring}
          onRestore={onRestore}
          bar={bar}
          actions={actions}
          run={run}
        />
      ) : (
        <Folded measuring={measuring} />
      )}
      {!maximized && headerSlot && createPortal(<FlowLine />, headerSlot)}
    </div>
  )
}
