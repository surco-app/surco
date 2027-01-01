import type { TFunction } from 'i18next'
import {
  AudioWaveform,
  FilePlus,
  Gauge,
  type LucideIcon,
  Scissors,
  Snail,
  Sparkles,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { useMenuEscape } from '../hooks/useMenuEscape'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { LAYER } from '../lib/layers'
import { downloadMegabytes, type SweepTask } from '../lib/progress'
import { formatCount } from '../lib/stats'

export function sweepText(
  tr: TFunction,
  language: string,
  task: SweepTask,
  slowed: boolean,
): { label: string; count: string } {
  const label =
    task.kind === 'import'
      ? tr('header.sweepImport')
      : task.kind === 'match'
        ? tr('header.sweepMatch')
        : task.kind === 'trim'
          ? tr('header.sweepTrim')
          : task.kind === 'similar'
            ? task.stage === 'download'
              ? tr('header.sweepSimilarDownload')
              : tr('header.sweepSimilar')
            : slowed
              ? tr('header.sweepAnalyzeSlowed')
              : task.stage === 'details'
                ? tr('header.sweepAnalyzeDetails')
                : tr('header.sweepAnalyze')
  const megabytes = downloadMegabytes(task)
  const count =
    task.kind === 'similar' && task.stage === 'download'
      ? tr('header.sweepMegabytes', {
          done: formatCount(megabytes.done, language),
          total: formatCount(megabytes.total, language),
        })
      : tr('header.sweepCount', {
          done: formatCount(task.done, language),
          total: formatCount(task.total, language),
        })
  return { label, count }
}

function iconFor(task: SweepTask, slowed: boolean): LucideIcon {
  if (task.kind === 'import') return FilePlus
  if (task.kind === 'match') return Sparkles
  if (task.kind === 'trim') return Scissors
  if (task.kind === 'similar') return AudioWaveform
  return slowed ? Snail : Gauge
}

export function SweepsPill({
  tasks,
  slowed,
  onStop,
}: {
  tasks: SweepTask[]
  slowed: boolean
  onStop: Record<SweepTask['kind'], () => void>
}): React.JSX.Element | null {
  const { t: tr, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const rootRef = useRef<HTMLDivElement>(null)

  useMenuEscape(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])
  // Out of sight with its last job, it would answer Escape and open by itself with the next one.
  const idle = tasks.length === 0
  useEffect(() => {
    if (idle) setOpen(false)
  }, [idle])

  const lead = tasks[0]
  if (!lead) return null
  const fraction = lead.done / lead.total
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="sweeps-pill"
        aria-expanded={open}
        aria-label={tr('header.sweeps')}
        onClick={() => setOpen((v) => !v)}
        className={`press flex h-8 items-center gap-2 rounded-lg px-2.5 text-xs font-medium hover:bg-[var(--color-hover)] ${
          open ? 'bg-[var(--color-hover)]' : ''
        }`}
      >
        <span className="mr-1 flex items-center gap-1.5">
          {tasks.map((task, i) => {
            const Icon = iconFor(task, slowed)
            return (
              <Icon
                key={task.kind}
                data-testid={`sweep-icon-${task.kind}`}
                aria-hidden="true"
                className={`h-4 w-4 ${i === 0 ? 'text-[var(--color-accent)]' : 'text-fg-faint @max-[90rem]:hidden'}`}
              />
            )
          })}
        </span>
        <span className="h-1 w-14 overflow-hidden rounded-full bg-[var(--color-line-strong)] @max-[85rem]:hidden">
          <span
            data-testid="sweeps-fill"
            className="block h-full origin-left bg-[var(--color-accent)] transition-transform duration-200 ease-standard motion-reduce:transition-none"
            style={{ transform: `scaleX(${fraction})` }}
          />
        </span>
        <span
          data-testid="sweeps-percent"
          className="min-w-[4.5ch] text-left text-fg-muted tabular-nums"
        >
          {new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(fraction)}
        </span>
      </button>
      {open && (
        <div
          data-testid="sweeps-menu"
          data-bare={keyed}
          style={{ zIndex: LAYER.overlay }}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 mt-1.5 grid w-80 origin-top-right gap-3.5 p-3.5 text-xs`}
        >
          {tasks.map((task) => {
            const { label, count } = sweepText(tr, i18n.language, task, slowed)
            const unread = task.kind === 'match' && task.total > task.done + task.waiting
            return (
              <div
                key={task.kind}
                data-testid={`sweep-${task.kind}`}
                className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5"
              >
                <span className="truncate font-medium text-fg">{label}</span>
                {task.kind === 'similar' && task.stage === 'download' ? (
                  // Stopping the download is the Settings switch; the blank keeps the bar as
                  // wide as when the listening's Stop takes this place.
                  <span
                    aria-hidden="true"
                    className={`${SECONDARY_BUTTON_SMALL} invisible row-span-3`}
                  >
                    {tr('header.sweepStop')}
                  </span>
                ) : (
                  <button
                    type="button"
                    data-testid={`sweep-${task.kind}-stop`}
                    onClick={onStop[task.kind]}
                    className={`${SECONDARY_BUTTON_SMALL} row-span-3`}
                  >
                    {tr('header.sweepStop')}
                  </button>
                )}
                <span className="relative h-1 overflow-hidden rounded-full bg-[var(--color-line-strong)]">
                  {task.kind === 'match' && (
                    <span
                      className="absolute inset-y-0 left-0 bg-[var(--color-accent)] opacity-30"
                      style={{ width: `${((task.done + task.waiting) / task.total) * 100}%` }}
                    />
                  )}
                  <span
                    className="absolute inset-y-0 left-0 bg-[var(--color-accent)]"
                    style={{ width: `${(task.done / task.total) * 100}%` }}
                  />
                </span>
                <span className="text-fg-muted tabular-nums">
                  {count}
                  {unread &&
                    ` · ${tr('header.sweepWaiting', {
                      count: task.waiting,
                      formatted: formatCount(task.waiting, i18n.language),
                    })}`}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
