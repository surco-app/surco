import { AudioLines, Check, Loader2, TriangleAlert, X } from 'lucide-react'
import type React from 'react'
import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { TrackProfile, VinylVerdict } from '../../../shared/vinylCompare'
import { blockLabel, type VinylBlock } from '../../../shared/vinylCount'
import { MENU_SURFACE } from '../lib/floatSurface'
import { LAYER } from '../lib/layers'
import { menuItems, menuStep } from '../lib/menuStep'
import { pathKey } from '../lib/pathKey'
import { isCut } from './ActionLine'
import { type MenuPlacement, placeMenu } from './menuPlacement'
import { Tooltip } from './Tooltip'
import { BAR_BUTTON, ICON_BUTTON, VINYL_FIELD } from './vinylLabelStyles'

export interface ComparedTrack {
  path: string
  name: string
}

const OFFERED = 7

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const ITEM =
  'block w-full truncate rounded px-2.5 py-1.5 text-left text-xs text-fg hover:bg-[var(--color-hover)] focus:bg-[var(--color-hover)]'

// Picks the track the record is in digital: one of the list, found by its name, or a file.
export function CompareButton({
  tracks,
  library,
  disabled,
  onPick,
}: {
  // The selected one first.
  tracks: ComparedTrack[]
  // The tracks of each of the DJ's libraries, read when the menu opens: they are many, and Music
  // takes its time, so each is offered as it comes.
  library?: () => Promise<ComparedTrack[]>[]
  disabled: boolean
  onPick: (track: ComparedTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<MenuPlacement | null>(null)
  const [query, setQuery] = useState('')
  const [inLibrary, setInLibrary] = useState<ComparedTrack[]>([])
  const [reading, setReading] = useState(0)
  const opened = useRef(0)
  // The names as they are searched, once and not on every letter typed.
  const known = useMemo(() => {
    // Each once: a track is in the list and in more than one library.
    const seen = new Set<string>()
    return [...tracks, ...inLibrary].flatMap((track) => {
      const key = pathKey(track.path)
      if (seen.has(key)) return []
      seen.add(key)
      return [{ track, name: plain(track.name) }]
    })
  }, [tracks, inLibrary])
  const words = plain(query).split(/\s+/).filter(Boolean)
  const offered: ComparedTrack[] = []
  for (const { track, name } of known) {
    if (offered.length === OFFERED) break
    if (words.every((word) => name.includes(word))) offered.push(track)
  }

  const open = (): void => {
    const r = trigger.current?.getBoundingClientRect()
    if (!r) return
    setQuery('')
    setAt(placeMenu(r))
    const reads = library?.() ?? []
    opened.current += 1
    const mine = opened.current
    setInLibrary([])
    setReading(reads.length)
    for (const read of reads)
      read
        .then(
          (found) => mine === opened.current && setInLibrary((known) => [...known, ...found]),
          (error) => console.error('[vinylLabel] library not read', error),
        )
        .finally(() => mine === opened.current && setReading((left) => left - 1))
  }
  const close = (): void => {
    setAt(null)
    trigger.current?.focus()
  }
  const pick = (track: ComparedTrack): void => {
    close()
    onPick(track)
  }
  const pickFile = async (): Promise<void> => {
    close()
    const [path] = await window.api.pickFiles()
    if (path) onPick({ path, name: path.split(/[\\/]/).pop() ?? path })
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-testid="vinyl-compare"
        aria-haspopup="dialog"
        aria-expanded={at !== null}
        disabled={disabled}
        onClick={open}
        className={BAR_BUTTON}
      >
        <AudioLines className="h-4 w-4" aria-hidden="true" />
        {tr('vinylLabel.compare.pick')}
      </button>
      {at &&
        createPortal(
          <>
            <button
              type="button"
              data-testid="vinyl-compare-backdrop"
              aria-label={tr('common.close')}
              tabIndex={-1}
              onClick={close}
              className="fixed inset-0 cursor-default"
              style={{ zIndex: LAYER.overlay }}
            />
            {/* The keys stop here: outside, a letter typed to find a track is a stroke. */}
            <div
              ref={menu}
              // A click between the items must not leave the keys to the count behind.
              tabIndex={-1}
              role="dialog"
              aria-label={tr('vinylLabel.compare.pick')}
              data-testid="vinyl-compare-menu"
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') return close()
                const items = menuItems(menu.current, 'input, [role="menuitem"]')
                if (e.key === 'Tab') {
                  e.preventDefault()
                  return close()
                }
                if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
                  if (offered[0]) pick(offered[0])
                  return
                }
                if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
                const next = menuStep(
                  e.key,
                  items.indexOf(document.activeElement as HTMLElement),
                  items.length,
                )
                if (next === null) return
                e.preventDefault()
                items[next].focus()
              }}
              className={`${MENU_SURFACE} animate-pop-flat fixed w-80 overflow-y-auto ${at.bottom !== undefined ? 'origin-bottom-left' : 'origin-top-left'}`}
              style={{
                top: at.top,
                bottom: at.bottom,
                left: at.left,
                maxHeight: at.maxHeight,
                zIndex: LAYER.overlay,
              }}
            >
              {reading > 0 && (
                <Loader2
                  data-testid="vinyl-compare-reading"
                  aria-hidden="true"
                  className="absolute top-3.5 right-3.5 h-3.5 w-3.5 animate-spin text-fg-faint motion-reduce:animate-none"
                />
              )}
              <input
                // biome-ignore lint/a11y/noAutofocus: it opens to be typed in
                autoFocus
                data-testid="vinyl-compare-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr('vinylLabel.compare.search')}
                aria-label={tr('vinylLabel.compare.search')}
                className={`${VINYL_FIELD} mb-1 w-full`}
              />
              <div role="menu" aria-label={tr('vinylLabel.compare.pick')}>
                {offered.map((track) => (
                  <button
                    key={track.path}
                    type="button"
                    role="menuitem"
                    data-testid="vinyl-compare-track"
                    onClick={() => pick(track)}
                    className={ITEM}
                  >
                    {track.name}
                  </button>
                ))}
                {offered.length > 0 && <hr className="my-1 border-t border-[var(--color-line)]" />}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="vinyl-compare-file"
                  onClick={() => void pickFile()}
                  className={ITEM}
                >
                  {tr('vinylLabel.compare.file')}
                </button>
              </div>
            </div>
          </>,
          document.body,
        )}
    </>
  )
}

const WAVE_H = 40
const BAR = 4

// Each bar of the track by how loud it is, the lows above all, as they are what comes and goes.
function barHeights(profile: TrackProfile, phase: number): number[] {
  const [low, mid, high] = profile.bands.map((band) => {
    const bars = Array.from({ length: Math.floor((band.length - phase) / BAR) }, (_, b) => {
      const from = phase + b * BAR
      return band.slice(from, from + BAR).reduce((sum, v) => sum + v, 0)
    })
    const top = [...bars].sort((a, b) => a - b)[Math.floor(bars.length * 0.9)] || 1
    return bars.map((v) => Math.min(1, Math.max(0, 1 + Math.log10(v / top + 1e-12) / 3)))
  })
  return low.map((v, b) => 0.08 + 0.62 * v * v + 0.15 * mid[b] + 0.15 * high[b])
}

// What the track says of the count, over its own music cut where the lines end.
export function CompareStrip({
  track,
  profile,
  verdict,
  rows,
  block,
  lit,
  onLit,
  onClose,
}: {
  track: ComparedTrack
  // Null while it is being heard.
  profile: TrackProfile | null
  verdict: VinylVerdict | null
  rows: number[]
  block: VinylBlock
  lit: number | null
  onLit: (row: number | null) => void
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const laid = verdict && 'beats' in verdict ? verdict : null
  const lead = (laid?.lead ?? 0) / BAR
  const off = laid ? laid.beats.filter((beats, i) => beats !== rows[i]).length : 0
  const phase = (laid?.start ?? 0) % BAR
  const heights = profile ? barHeights(profile, phase) : []
  const total = heights.length || 1
  let edge = laid ? (laid.start - phase) / BAR : 0
  const lines = (laid?.beats ?? []).map((beats) => {
    const from = edge
    edge += beats / BAR
    return { from, bars: beats / BAR, beats }
  })
  const first = lines[0]?.from ?? 0
  const skipped = (bar: number): boolean => bar >= first - lead && bar < first
  const lineOf = (bar: number): number =>
    lines.findIndex((line) => bar >= line.from && bar < line.from + line.bars)

  const words = (): [string, string] => {
    if (!verdict) return [tr('vinylLabel.compare.busy'), 'text-fg-muted']
    switch (verdict.kind) {
      case 'match':
        return [tr('vinylLabel.compare.match'), 'text-good']
      case 'differs':
        return [
          lead && !off
            ? tr('vinylLabel.compare.missing')
            : tr('vinylLabel.compare.differs', { count: off + (lead ? 1 : 0) }),
          'text-warn',
        ]
      case 'other':
        return [tr('vinylLabel.compare.other'), 'text-warn']
      case 'unknown':
        return [tr('vinylLabel.compare.unknown'), 'text-fg-muted']
    }
  }
  const [text, tone] = words()

  const name = useRef<HTMLSpanElement>(null)
  return (
    <div
      data-testid="vinyl-compared"
      className="shrink-0 border-t border-[var(--color-line)] pt-2"
      onPointerLeave={() => onLit(null)}
    >
      <div className="flex h-7 items-center gap-3 text-xs">
        <span className="relative flex min-w-0 flex-1 text-fg-muted">
          <span ref={name} className="truncate">
            {track.name}
          </span>
          <Tooltip label={track.name} showIf={() => isCut(name.current)} />
        </span>
        <span
          role="status"
          data-testid="vinyl-verdict"
          className={`flex shrink-0 items-center gap-1.5 font-semibold ${tone}`}
        >
          {!verdict && (
            <Loader2
              aria-hidden="true"
              className="h-3 w-3 animate-spin motion-reduce:animate-none"
            />
          )}
          {verdict?.kind === 'match' && <Check aria-hidden="true" className="h-3 w-3" />}
          {tone === 'text-warn' && <TriangleAlert aria-hidden="true" className="h-3 w-3" />}
          {text}
        </span>
        <button
          type="button"
          data-testid="vinyl-compare-close"
          aria-label={tr('vinylLabel.compare.close')}
          onClick={onClose}
          className={`${ICON_BUTTON} -mr-1.5`}
        >
          <X aria-hidden="true" className="h-3 w-3" />
        </button>
      </div>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${total} ${WAVE_H}`}
        preserveAspectRatio="none"
        className="mt-1 block h-10 w-full"
      >
        {heights.map((height, bar) => {
          const line = lineOf(bar)
          const wrong = skipped(bar) || (line >= 0 && laid?.beats[line] !== rows[line])
          const faint = !skipped(bar) && (line < 0 || (lit !== null && lit !== line))
          return (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: a bar is its place in the track
              key={bar}
              x={bar + 0.12}
              y={WAVE_H * (1 - height)}
              width={0.76}
              height={WAVE_H * height}
              fill={wrong ? 'var(--color-warn)' : 'var(--color-accent)'}
              opacity={faint ? 0.35 : 1}
            />
          )
        })}
      </svg>
      <div className="relative h-5 text-label text-fg-dim tabular-nums">
        {lead > 0 && (
          <span
            data-testid="vinyl-segment-lead"
            style={{
              left: `${(100 * (first - lead)) / total}%`,
              width: `${(100 * lead) / total}%`,
            }}
            className="absolute bottom-0 flex justify-center font-semibold text-warn"
          >
            {blockLabel(lead * BAR, block)}
          </span>
        )}
        {lines.map((line, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a line is its place in the count
            key={i}
            data-testid={`vinyl-segment-${i}`}
            onPointerEnter={() => onLit(i)}
            style={{
              left: `${(100 * line.from) / total}%`,
              width: `${(100 * line.bars) / total}%`,
            }}
            className={`absolute -top-10 bottom-0 flex items-end justify-center border-l border-[var(--color-panel)] ${line.beats !== rows[i] ? 'font-semibold text-warn' : ''}`}
          >
            {blockLabel(line.beats, block)}
          </span>
        ))}
      </div>
    </div>
  )
}
