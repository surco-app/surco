import type React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DropProposal } from '../../../shared/autoCue'
import { quantizePoints } from '../../../shared/cueBeats'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { nearestBeat, SAME_POSITION_MS } from '../../../shared/cueRules'
import type { DjProgram } from '../../../shared/djProgram'
import { MEMORY_CUE_COLOR } from '../../../shared/rekordboxCueColors'
import type { CueWaveColumn } from '../../../shared/types'
import { useThemeRgb } from '../hooks/useThemeRgb'
import { paintWave, waveColumns } from '../lib/cueDetail'
import {
  type CueDiff,
  type CueGhost,
  DIFF_REST_OPACITY,
  DIFF_RING,
  DIFF_STRIKE,
  DROPPED_OPACITY,
  droppedStyle,
  GONE_EDGE_SHARE,
  GONE_OPACITY,
  GONE_ROW_TOP_PX,
  HOT_MARK_PX,
  markStyle,
  placeCues,
  visibleGhost,
} from '../lib/cueMarks'
import { type Playhead, snapToBeat } from '../lib/cuePlayhead'
import { barLines, peakBars } from '../lib/cueWave'
import { formatTime } from '../lib/duration'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { CueDeleteBadge } from './CueDeleteBadge'
import { GhostCall } from './GhostCall'
import { Tooltip } from './Tooltip'
import { WaveBars } from './WaveBars'

export interface WaveCue {
  key: string
  ms: number
  kind: number
  color: number | null
  pending: boolean
  locked?: boolean
}

const PHRASE_BARS = 8
const PHRASES_PER_STRONG_TICK = 4
const OVERVIEW_BARS = 300
const ROW_BAR_PITCH_PX = 3
const WAVE_HEIGHT = '90%'
const SLIM_WAVE_HEIGHT = `calc(100% - ${HOT_MARK_PX.row + 2}px)`

const pctOf = (ms: number, durationMs: number): string => `${(ms / Math.max(durationMs, 1)) * 100}%`
const viewPctOf = (ms: number, durationMs: number): string =>
  `${Math.round((ms / Math.max(durationMs, 1)) * 1e6) / 1e4}%`
const shownOf = (view: { fromMs: number; toMs: number }, durationMs: number) => ({
  from: Math.max(view.fromMs, 0),
  to: Math.min(view.toMs, durationMs),
})

export function CueWave({
  wave,
  grid,
  foreignGrid = false,
  quantize = 'beat',
  durationMs,
  cues,
  selected,
  proposals,
  onDropProposal,
  trimmed,
  readOnly,
  offGrid,
  onSelect,
  onMenu,
  onMarkMenu,
  playheadMs,
  head,
  onSeek,
  slim,
  strip,
  view,
  viewOf,
  ghost: rawGhost,
  cursorMs,
  detail,
  droppedLabel,
  diff,
  autoMarks,
  program,
}: {
  wave: CueWaveColumn[] | null
  grid: { ms: number; beat: number }[]
  // Set where the grid is not of the audio drawn: its phrase ticks and its beats would sit at
  // the wrong times, so none is drawn nor snapped to.
  foreignGrid?: boolean
  quantize?: CueQuantize
  durationMs: number
  cues: WaveCue[]
  selected?: string | null
  proposals?: DropProposal[]
  onDropProposal?: (ms: number) => void
  trimmed?: number[]
  readOnly?: boolean
  offGrid?: string[]
  onSelect?: (key: string | null) => void
  onMenu?: (at: { ms: number; x: number; y: number }) => void
  onMarkMenu?: (at: { key: string; clientX: number; clientY: number }) => void
  playheadMs?: number
  head?: Playhead
  onSeek?: (ms: number) => void
  slim?: boolean
  // djay's thin overview: no box of its own, filling its parent; its cues are drawn as the
  // list row's are.
  strip?: boolean
  view?: { fromMs: number; toMs: number }
  viewOf?: (ms: number) => { fromMs: number; toMs: number }
  ghost?: CueGhost
  cursorMs?: number
  detail?: Uint16Array | null
  droppedLabel?: (ms: number) => string
  diff?: CueDiff
  autoMarks?: { at: number[]; label: string }
  program: DjProgram
}): React.JSX.Element {
  const { t } = useTranslation()
  const [hoverProposal, setHoverProposal] = useState<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const [seeking, setSeeking] = useState(false)
  const sought = useRef<number | null>(null)
  const [stripPx, setStripPx] = useState(0)
  const analysed = grid.length > 0
  const snapMs = useMemo(() => quantizePoints(grid, quantize), [grid, quantize])
  const latest = useRef({ durationMs, onSeek })
  latest.current = { durationMs, onSeek }
  useLayoutEffect(() => {
    const root = rootRef.current
    if (!analysed || !root) return
    const measure = () => setStripPx(root.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    return () => observer.disconnect()
  }, [analysed])
  const overviewBars =
    stripPx > 0 ? Math.max(1, Math.round(stripPx / ROW_BAR_PITCH_PX)) : OVERVIEW_BARS
  const msAtX = useCallback((clientX: number): number => {
    const rect = rootRef.current?.getBoundingClientRect()
    if (!rect) return 0
    const x = Math.min(Math.max(clientX - rect.left, 0), rect.width)
    return (x / Math.max(rect.width, 1)) * latest.current.durationMs
  }, [])
  const beatsMs = useMemo(() => (foreignGrid ? [] : grid.map((b) => b.ms)), [foreignGrid, grid])
  const seekAt = useCallback(
    (clientX: number): number => snapToBeat(beatsMs, msAtX(clientX)),
    [beatsMs, msAtX],
  )
  useEffect(() => {
    if (!seeking) return
    const move = (e: MouseEvent) => {
      const ms = seekAt(e.clientX)
      if (ms === sought.current) return
      sought.current = ms
      latest.current.onSeek?.(ms)
    }
    const up = () => setSeeking(false)
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('blur', up)
    return () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('blur', up)
    }
  }, [seeking, seekAt])
  const playheadRef = useRef<HTMLSpanElement>(null)
  const viewRef = useRef<HTMLSpanElement>(null)
  const follow = useRef(() => {})
  follow.current = () => {
    if (!head) return
    const ms = head.get()
    const playhead = playheadRef.current
    if (playhead) playhead.style.transform = `translateX(${pctOf(ms, durationMs)})`
    const rect = viewRef.current
    if (!rect || !viewOf) return
    const shown = shownOf(viewOf(ms), durationMs)
    const width = viewPctOf(shown.to - shown.from, durationMs)
    if (rect.style.width !== width) rect.style.width = width
    // Slid by transform, whose percentage is of the rectangle's own width, so the strip moving
    // with every frame of playing costs the compositor a move and no layout or paint.
    rect.style.transform = `translateX(${((shown.to - shown.from > 0 ? shown.from / (shown.to - shown.from) : 0) * 100).toFixed(4)}%)`
  }
  useLayoutEffect(() => follow.current())
  useLayoutEffect(() => head?.subscribe(() => follow.current()), [head])
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const waveHeight = slim ? SLIM_WAVE_HEIGHT : WAVE_HEIGHT
  // The canvas reads its colours as it paints, so a theme switch has to repaint it.
  const accent = useThemeRgb('--color-accent')
  const faint = useThemeRgb('--color-fg-faint')
  // biome-ignore lint/correctness/useExhaustiveDependencies: `accent` and `faint` are the theme trigger; the paint reads the same tokens off the canvas.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g || !detail || stripPx <= 0) return
    canvas.style.height = waveHeight
    const dpr = window.devicePixelRatio || 1
    const columns = Math.round(stripPx * dpr)
    const height = Math.max(1, Math.round(canvas.getBoundingClientRect().height * dpr))
    if (canvas.width !== columns) canvas.width = columns
    if (canvas.height !== height) canvas.height = height
    g.clearRect(0, 0, columns, height)
    const style = getComputedStyle(canvas)
    paintWave(g, waveColumns({ words: detail }, 0, durationMs, columns), height, {
      peak: style.getPropertyValue('--color-fg-faint').trim(),
      body: style.getPropertyValue('--color-accent').trim(),
    })
  }, [detail, stripPx, durationMs, waveHeight, accent, faint])
  const waveSvg = useMemo(
    () =>
      detail ? (
        <canvas
          ref={canvasRef}
          data-testid="cue-wave-canvas"
          className="absolute inset-x-0 bottom-0 w-full"
        />
      ) : (
        wave && (
          <WaveBars
            bars={peakBars(
              wave.map((c) => c.h),
              overviewBars,
            )}
            testId="cue-wave-bars"
            className="absolute inset-x-0 bottom-0 w-full"
            style={{ height: slim ? SLIM_WAVE_HEIGHT : WAVE_HEIGHT }}
          />
        )
      ),
    [wave, overviewBars, slim, detail],
  )
  const tickMarks = useMemo(
    () =>
      (foreignGrid ? [] : barLines(grid))
        .filter((_, i) => i % PHRASE_BARS === 0)
        .map((b, i) => (
          <span
            key={b.ms}
            data-testid="cue-wave-tick"
            data-strong={i % PHRASES_PER_STRONG_TICK === 0 ? 'true' : 'false'}
            aria-hidden="true"
            style={{ left: `${(b.ms / Math.max(durationMs, 1)) * 100}%` }}
            className={`absolute bottom-0 w-px ${
              i % PHRASES_PER_STRONG_TICK === 0
                ? 'h-[5px] bg-[var(--color-fg-dim)]'
                : 'h-[3px] bg-[var(--color-fg-faint)]'
            }`}
          />
        )),
    [foreignGrid, grid, durationMs],
  )
  if (grid.length === 0) {
    return (
      <div
        data-testid="cue-wave-not-analysed"
        className="flex h-16 w-full items-center justify-center rounded-md bg-[var(--color-panel-2)] px-4 text-center text-xs text-[var(--color-fg-faint)]"
      >
        {t('cueWave.notAnalysed', { program: LIBRARY_NAME[program] })}
      </div>
    )
  }
  const { hot, calls } = placeCues(cues, durationMs)
  const pendingOf = new Map(cues.map((c) => [c.key, c.pending]))
  const ghost = visibleGhost(rawGhost, cues)
  const pct = (ms: number): string => pctOf(ms, durationMs)
  const viewPct = (ms: number): string => viewPctOf(ms, durationMs)
  const gone = new Set(ghost?.gone ?? [])
  const ghostMarks = ghost ? placeCues(ghost.added, durationMs) : null
  const shown = view && shownOf(view, durationMs)
  const fade = diff ? ' transition-opacity duration-120 motion-reduce:transition-none' : ''
  const rest = diff?.focused ? { opacity: DIFF_REST_OPACITY } : {}
  const fresh = new Set(diff?.fresh ?? [])
  const goneMarks = diff
    ? placeCues(diff.gone, durationMs).hot.filter(
        (h, i, all) => all.findIndex((o) => Math.abs(o.ms - h.ms) <= SAME_POSITION_MS) === i,
      )
    : []
  const selectMark = (key: string, e: React.MouseEvent) => {
    e.stopPropagation()
    onSelect?.(key)
  }
  // On the player's strip a mark is taken on the press, before the strip seeks to the pixel
  // pressed, and over 24 px and the strip's height: its 12 px square was missed by a few pixels
  // and the deck jumped to where the press fell instead. The click is left to the keyboard.
  const pick = (key: string) =>
    strip
      ? {
          onMouseDown: (e: React.MouseEvent) => {
            if (e.button === 0 && !e.ctrlKey) selectMark(key, e)
          },
          onClick: (e: React.MouseEvent) => {
            if (e.detail === 0) selectMark(key, e)
          },
        }
      : { onClick: (e: React.MouseEvent) => selectMark(key, e) }
  const markMenu = (key: string, e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onMarkMenu?.({ key, clientX: e.clientX, clientY: e.clientY })
  }
  return (
    <div
      ref={rootRef}
      data-testid="cue-wave"
      data-slim={slim ? 'true' : 'false'}
      data-strip={strip || undefined}
      role="application"
      aria-label={t('cueWave.label')}
      tabIndex={-1}
      onMouseDown={(e) => {
        if (readOnly || !onSeek || e.button !== 0 || e.ctrlKey) return
        sought.current = seekAt(e.clientX)
        onSeek(sought.current)
        setSeeking(true)
      }}
      onContextMenu={(e) => {
        if (readOnly) return
        e.preventDefault()
        const rect = e.currentTarget.getBoundingClientRect()
        onMenu?.({
          ms: snapMs[nearestBeat(snapMs, msAtX(e.clientX))],
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        })
      }}
      {...(diff ? { 'data-focus-diff': diff.focused ? 'true' : 'false' } : {})}
      className={`relative w-full ${diff ? '' : 'overflow-hidden '}outline-none focus-visible:shadow-none ${
        strip ? 'h-full' : slim ? 'h-[44px]' : 'h-11 rounded-md bg-[var(--color-panel-2)]'
      } ${readOnly ? 'cursor-default' : 'cursor-pointer'}`}
    >
      <div
        data-testid="cue-wave-area"
        aria-hidden="true"
        style={{ top: '0px', bottom: '0px' }}
        className={`pointer-events-none absolute inset-x-0${diff ? ' overflow-hidden rounded-[inherit]' : ''}`}
      >
        {(shown || (head && viewOf)) && (
          <span
            ref={viewRef}
            data-testid="cue-wave-view"
            style={
              shown
                ? { left: viewPct(shown.from), width: viewPct(shown.to - shown.from) }
                : { left: 0, willChange: 'transform' }
            }
            className="absolute top-0 bottom-0 bg-[var(--color-fg)]/10"
          />
        )}
        {waveSvg}
        {tickMarks}
        {cursorMs !== undefined && (
          <span
            data-testid="cue-wave-cursor"
            style={{ left: pct(cursorMs) }}
            className="absolute top-0 bottom-0 w-px bg-[var(--color-fg)]/40"
          />
        )}
        {head ? (
          <span
            ref={playheadRef}
            data-testid="cue-wave-playhead"
            style={{ left: 0 }}
            className="absolute inset-y-0 w-full"
          >
            <span className="absolute top-0 bottom-0 left-0 w-px bg-[var(--color-fg)]" />
          </span>
        ) : (
          playheadMs !== undefined && (
            <span
              data-testid="cue-wave-playhead"
              style={{ left: pct(playheadMs) }}
              className="absolute top-0 bottom-0 w-px bg-[var(--color-fg)]"
            />
          )
        )}
      </div>
      {(trimmed ?? []).map((ms) => (
        <span
          key={`t${ms}`}
          data-testid={`cue-wave-trimmed-${ms}`}
          aria-hidden="true"
          style={{ ...markStyle((ms / Math.max(durationMs, 1)) * 100), ...rest }}
          className={`absolute h-3 w-3 rounded-[3px] border border-dashed border-[var(--color-fg-faint)]${fade}`}
        />
      ))}
      {!readOnly &&
        (proposals ?? []).map(({ ms, sure }) => (
          <span
            key={`p${ms}`}
            data-testid={`cue-wave-proposal-${ms}`}
            data-sure={sure ? 'true' : 'false'}
            aria-hidden="true"
            style={{ left: pct(ms) }}
            className={`pointer-events-none absolute top-0 bottom-0 border-l border-[var(--color-accent)] ${
              sure ? '' : 'border-dashed'
            }`}
          />
        ))}
      {!readOnly &&
        onDropProposal &&
        (proposals ?? []).map(({ ms }) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only reveal of the ✕ over a thin line; the same suggestion is accepted or removed by keyboard from its pill on the zoomed wave
          <span
            key={`ph${ms}`}
            data-testid={`cue-wave-suggestion-hit-${ms}`}
            style={{ left: pct(ms) }}
            onMouseEnter={() => setHoverProposal(ms)}
            onMouseLeave={() => setHoverProposal(null)}
            className="absolute top-0 bottom-0 z-[5] w-3 -translate-x-1/2"
          >
            {hoverProposal === ms && (
              <CueDeleteBadge
                testId={`cue-wave-suggestion-drop-${ms}`}
                label={t('editor.cues.auto.drop')}
                onDelete={() => {
                  setHoverProposal(null)
                  onDropProposal(ms)
                }}
                className={
                  ms / Math.max(durationMs, 1) > 0.95 ? 'top-0 right-full' : 'top-0 left-full'
                }
              />
            )}
          </span>
        ))}
      {calls.map((c) => {
        if (autoMarks?.at.includes(c.ms))
          return (
            <span
              key={`c${c.key}`}
              role="img"
              aria-label={autoMarks.label}
              data-testid={`cue-wave-call-${c.ms}`}
              data-auto="true"
              style={{ ...markStyle(c.at), borderColor: MEMORY_CUE_COLOR, ...rest }}
              className={`absolute z-10 h-2 w-2 rounded-full border-[1.5px]${fade}`}
            >
              <Tooltip label={autoMarks.label} />
            </span>
          )
        const pending = pendingOf.get(c.key) ?? false
        const isSelected = selected === c.key
        const common = {
          'data-testid': `cue-wave-call-${c.ms}`,
          'data-off-grid': offGrid?.includes(c.key) ? 'true' : 'false',
          'data-gone': gone.has(c.key) ? 'true' : 'false',
          'data-paired': c.paired ? 'true' : 'false',
          'data-pending': pending ? 'true' : 'false',
          'data-selected': isSelected ? 'true' : 'false',
          style: {
            ...markStyle(c.at),
            borderTopColor: offGrid?.includes(c.key) ? 'var(--color-warn)' : MEMORY_CUE_COLOR,
            ...(gone.has(c.key) ? { opacity: GONE_OPACITY } : {}),
            ...rest,
          },
          className: `absolute z-10 h-0 w-0 border-x-4 border-x-transparent after:absolute after:content-[''] ${
            strip ? 'after:-left-3 after:h-7 after:w-6' : 'after:-left-1 after:h-6 after:w-2'
          } ${
            isSelected ? 'border-t-[9px] after:-top-[9px]' : 'border-t-[6px] after:-top-[6px]'
          }${fade}`,
        }
        return readOnly ? (
          <span key={`c${c.key}`} aria-hidden="true" {...common} />
        ) : (
          <button
            key={`c${c.key}`}
            type="button"
            aria-label={t('cueWave.call', { time: formatTime(c.ms / 1000) })}
            {...pick(c.key)}
            onContextMenu={(e) => markMenu(c.key, e)}
            {...common}
          />
        )
      })}
      {hot.map((h) => {
        const pending = pendingOf.get(h.key) ?? false
        const isSelected = selected === h.key
        const isFresh = fresh.has(h.key)
        const common = {
          'data-testid': `cue-wave-hot-${h.letter}`,
          'data-off-grid': offGrid?.includes(h.key) ? 'true' : 'false',
          'data-gone': gone.has(h.key) ? 'true' : 'false',
          'data-pending': pending ? 'true' : 'false',
          'data-selected': isSelected ? 'true' : 'false',
          style: {
            ...markStyle(h.at),
            backgroundColor: h.colour,
            color: '#000',
            ...(gone.has(h.key) ? { opacity: GONE_OPACITY } : {}),
            ...(isFresh ? { boxShadow: DIFF_RING } : rest),
          },
          className: `absolute z-10 h-3 w-3 rounded-[3px] text-center text-label font-semibold leading-3 after:absolute after:top-0 after:content-[''] ${
            strip ? 'after:-left-1.5 after:h-7 after:w-6' : 'after:left-0 after:h-6 after:w-full'
          } ${
            isSelected
              ? 'ring-2 ring-[var(--color-fg)]'
              : offGrid?.includes(h.key)
                ? 'ring-2 ring-[var(--color-warn)]'
                : ''
          }${fade}`,
        }
        return diff && isFresh ? (
          <span
            key={`h${h.key}`}
            role="img"
            aria-label={diff.freshLabel}
            data-diff="new"
            {...common}
          >
            {h.letter}
            <Tooltip label={diff.freshLabel} />
          </span>
        ) : readOnly ? (
          <span key={`h${h.key}`} aria-hidden="true" {...common}>
            {h.letter}
          </span>
        ) : (
          <button
            key={`h${h.key}`}
            type="button"
            aria-label={t('cueWave.hotCue', { letter: h.letter })}
            {...pick(h.key)}
            onContextMenu={(e) => markMenu(h.key, e)}
            {...common}
          >
            {h.letter}
          </button>
        )
      })}
      {goneMarks.map((h) => (
        <span
          key={`gg${h.key}`}
          data-testid={`cue-wave-ghost-gone-${h.ms}`}
          data-diff="gone"
          role="img"
          aria-label={diff?.goneLabel(h.letter)}
          style={
            {
              ...markStyle(h.at),
              top: `${GONE_ROW_TOP_PX}px`,
              backgroundColor: 'var(--color-panel-2)',
              borderColor: `color-mix(in srgb, var(--cue) ${GONE_EDGE_SHARE}%, var(--color-fg))`,
              '--cue': h.colour,
            } as React.CSSProperties
          }
          className="absolute z-10 h-3 w-3 rounded-[3px] border-2"
        >
          <span
            data-testid={`cue-wave-strike-${h.ms}`}
            aria-hidden="true"
            style={{ background: DIFF_STRIKE }}
            className="pointer-events-none absolute inset-0"
          />
          <Tooltip label={diff?.goneLabel(h.letter) ?? ''} />
        </span>
      ))}
      {ghostMarks?.calls.map((c) => (
        <span
          key={`gc${c.key}`}
          data-testid={`cue-wave-ghost-call-${c.ms}`}
          data-outline="true"
          aria-hidden="true"
          style={markStyle(c.at)}
          className="pointer-events-none absolute z-10 flex h-[6px] w-2"
        >
          <GhostCall width={8} height={6} />
        </span>
      ))}
      {ghostMarks?.hot.map((h) => (
        <span
          key={`gh${h.key}`}
          data-testid={`cue-wave-ghost-hot-${h.letter}`}
          aria-hidden="true"
          style={{
            ...markStyle(h.at),
            backgroundColor: 'var(--color-panel-2)',
            borderColor: h.colour,
            borderStyle: 'solid',
            borderWidth: '1.5px',
          }}
          className="pointer-events-none absolute z-10 h-3 w-3 rounded-[3px] text-center text-[10px] font-semibold leading-[9px] text-[var(--color-fg)]"
        >
          {h.letter}
        </span>
      ))}
      {(ghost?.rejected ?? [])
        .filter(
          (r, i, all) =>
            r.ms >= 0 && r.ms <= durationMs && all.findIndex((o) => o.ms === r.ms) === i,
        )
        .map((r) => (
          <span
            key={`gd${r.ms}`}
            data-testid={`cue-wave-ghost-dropped-${r.ms}`}
            {...(droppedLabel
              ? { role: 'img', 'aria-label': droppedLabel(r.ms) }
              : { 'aria-hidden': true })}
            style={{
              ...droppedStyle((r.ms / Math.max(durationMs, 1)) * 100, r),
              ...(diff?.focused ? { opacity: DROPPED_OPACITY * DIFF_REST_OPACITY } : {}),
            }}
            className={`${droppedLabel ? '' : 'pointer-events-none '}absolute z-10 h-3 w-3 rounded-[3px] border${fade}`}
          >
            {droppedLabel && <Tooltip label={droppedLabel(r.ms)} />}
          </span>
        ))}
    </div>
  )
}
