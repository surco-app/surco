import type { TFunction } from 'i18next'
import type React from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Side, SideVolume } from '../../../shared/sides'
import type { AppleMusicIndex } from '../lib/appleMusicLibrary'
import { type ConvertGate, leftOutNote } from '../lib/batch'
import { PRIMARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { normalizeSentence } from '../lib/normalizeSentence'
import { formatUpTo } from '../lib/numberFormat'
import { rowDisplay } from '../lib/rowDisplay'
import { selectionStatus } from '../lib/selectionStatus'
import { usesWholeSide } from '../lib/sides'
import { formatCount } from '../lib/stats'
import type { TrackItem } from '../types'
import { BatchRun } from './BatchRun'
import { DeclickControls, NoiseControls } from './DeclickControls'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { EDITOR_SCROLL, SECTION_ROOT, SectionStripContext } from './SectionStrip'
import { SectionSubhead } from './SectionSubhead'
import { SegmentedControl } from './SegmentedControl'
import { SideDone, type SideDoneActions } from './SideDone'
import { FOOTER_BAR } from './SplitButton'

const FOOT_FOCUS = {
  run: 'batch-run-cancel',
  done: 'done-more',
  convert: 'process-btn',
} as const

const VOLUMES: readonly SideVolume[] = ['none', 'each', 'whole']

interface Props extends SideDoneActions {
  side: Side
  recording: TrackItem
  songs: TrackItem[]
  // The songs its button runs over, since a search can leave some of them out, and which of
  // those it converts.
  asked: TrackItem[]
  gate: ConvertGate
  libraryIndex: AppleMusicIndex | null
  onChange: (patch: Partial<Side>) => void
  onRecut: () => void
  onFindRelease: () => void
  onConvert: () => void
  batchRun: { done: number; total: number } | null
  batchUpdating?: boolean
  onCancelBatch: () => void
  // How many dB the songs that go by the whole recording are raised, or that it is being read.
  wholeGain?: number | 'measuring'
}

// What picking the whole recording does to its songs, in one line: a tenth of a dB is the least
// that reads as a change.
function wholeLine(
  gain: number | 'measuring',
  count: number,
  tr: TFunction,
  language: string,
): string {
  if (gain === 'measuring') return tr('side.measuring')
  const db = formatUpTo(Math.abs(gain), 1, language)
  if (Math.abs(gain) < 0.05) return tr('side.wholeSame')
  return tr(gain > 0 ? 'side.wholeUp' : 'side.wholeDown', { count, db })
}

// What the editor shows for the recording of a vinyl side: only what its songs share. The
// sections of a track speak of one file, and this one is never converted.
export function SideEditor({
  side,
  recording,
  songs,
  asked,
  gate,
  libraryIndex,
  onChange,
  onRecut,
  onFindRelease,
  onConvert,
  batchRun,
  batchUpdating,
  onCancelBatch,
  wholeGain,
  ...doneActions
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const [open, setOpen] = useState(true)
  const { declick, volume, each, release } = side
  const leftOut = leftOutNote(gate, tr, i18n.language)
  const volumeLine =
    volume === 'each'
      ? normalizeSentence(each, tr, i18n.language)
      : volume === 'whole' && wholeGain !== undefined
        ? wholeLine(wholeGain, usesWholeSide(side).filter(Boolean).length, tr, i18n.language)
        : undefined
  const ready = gate.ready.length
  const status = selectionStatus(recording, asked, false, true)
  // A song asked for alone is tried again though its loudness could not be measured, so what is
  // left to convert has the last word.
  const foot = batchRun ? 'run' : ready === 0 && status.showDone ? 'done' : 'convert'
  // Each takes the place of the one the keyboard was on, which would drop the focus to the page.
  const footRef = useRef<HTMLDivElement>(null)
  const prevFoot = useRef(foot)
  const refocus = useRef(false)
  if (prevFoot.current !== foot) {
    prevFoot.current = foot
    refocus.current = !!footRef.current?.contains(document.activeElement)
  }
  useLayoutEffect(() => {
    if (!refocus.current) return
    refocus.current = false
    footRef.current
      ?.querySelector<HTMLButtonElement>(`[data-testid="${FOOT_FOCUS[foot]}"]`)
      ?.focus()
  })
  return (
    <div
      data-testid="side-editor"
      data-shortcut-scope="editor"
      className="flex h-full min-h-0 flex-col"
    >
      <div className={EDITOR_SCROLL}>
        <SectionStripContext value="around">
          <div className={SECTION_ROOT}>
            <SectionHeader
              title={tr('side.title')}
              open={open}
              onToggle={() => setOpen(!open)}
              summary={rowDisplay(recording).title}
            />
            <SectionBody open={open}>
              <div className="@container mt-4">
                {/* The grid of the vinyl repair, so its two ladders stand here as they do there. */}
                <div className="grid grid-cols-1 items-center gap-x-4 gap-y-2 @[18rem]:grid-cols-[max-content_minmax(0,1fr)]">
                  <SectionSubhead>{tr('side.cuts')}</SectionSubhead>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
                    <span data-testid="side-song-count" className="text-sm tabular-nums">
                      {tr('trackList.headCount', {
                        count: songs.length,
                        shown: formatCount(songs.length, i18n.language),
                      })}
                    </span>
                    <button
                      type="button"
                      data-testid="side-recut"
                      onClick={onRecut}
                      className={`-mr-3 ${SECONDARY_BUTTON_SMALL}`}
                    >
                      {tr('side.recut')}
                    </button>
                  </div>
                  <SectionSubhead>{tr('side.tags')}</SectionSubhead>
                  <div className="flex min-h-7 min-w-0 items-center">
                    {release ? (
                      <span data-testid="side-catalog" className="text-sm">
                        {tr(`settings.provider.${release.release.provider}`)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid="side-find-release"
                        onClick={onFindRelease}
                        className={`-ml-3 ${SECONDARY_BUTTON_SMALL}`}
                      >
                        {tr('splitSide.findRelease')}
                      </button>
                    )}
                  </div>
                  <DeclickControls
                    value={declick.mode}
                    onChange={(mode) => onChange({ declick: { ...declick, mode } })}
                    inline
                  />
                  <NoiseControls
                    value={declick.noise}
                    onChange={(noise) => onChange({ declick: { ...declick, noise } })}
                    inline
                  />
                  <SectionSubhead>{tr('side.volumeLabel')}</SectionSubhead>
                  <div className="min-w-0">
                    <SegmentedControl
                      options={VOLUMES}
                      value={volume}
                      onChange={(next) => onChange({ volume: next })}
                      testidPrefix="side-volume"
                      compact
                      label={tr('side.volumeLabel')}
                      labelFor={(id) => tr(`side.volume.${id}`)}
                    />
                  </div>
                  {/* Its line stays under the other two, so picking one changes no height. */}
                  <p
                    data-testid="side-volume-target"
                    data-shown={volumeLine !== undefined}
                    className={`text-xs text-fg-dim tabular-nums @[18rem]:col-start-2 ${volumeLine === undefined ? 'invisible' : ''}`}
                  >
                    {/* The other line holds the height while this one has nothing to say. */}
                    {volumeLine ?? normalizeSentence(each, tr, i18n.language)}
                  </p>
                </div>
              </div>
            </SectionBody>
          </div>
        </SectionStripContext>
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only drops the repeats of a held key. */}
      <div
        ref={footRef}
        className="contents"
        // Held on the button, Enter would press the Cancel that takes the focus from it.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.repeat) e.preventDefault()
        }}
      >
        {foot === 'done' ? (
          <SideDone songs={asked} status={status} libraryIndex={libraryIndex} {...doneActions} />
        ) : (
          <div className={FOOTER_BAR}>
            {batchRun ? (
              <BatchRun progress={batchRun} updating={batchUpdating} onCancel={onCancelBatch} />
            ) : (
              <>
                {leftOut && (
                  <p
                    data-testid="side-left-out"
                    className="mb-2 flex items-center gap-1.5 text-xs text-fg-dim"
                  >
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn"
                    />
                    <span
                      className={gate.mixed ? 'min-w-0' : 'min-w-0 truncate'}
                      title={gate.mixed ? undefined : leftOut}
                    >
                      {leftOut}
                    </span>
                  </p>
                )}
                {/* As tall as the run that takes its place. */}
                <button
                  type="button"
                  data-testid="process-btn"
                  disabled={ready === 0}
                  onClick={onConvert}
                  className={`${PRIMARY_BUTTON} h-10 w-full`}
                >
                  {tr('editor.convertTracks', { count: ready || songs.length })}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
