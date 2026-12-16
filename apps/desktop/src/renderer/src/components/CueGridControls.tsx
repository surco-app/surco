import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  anchorNear,
  autoFitGrid,
  downbeatAt,
  type EditableGrid,
  editAt,
  GRID_BPM_MAX,
  GRID_BPM_MIN,
  type GridFit,
  retempoGrid,
  scaleGrid,
  shiftGrid,
  toggleAnchor,
  zoneAt,
} from '../../../shared/gridEdit'
import { useHoldRepeat } from '../hooks/useHoldRepeat'
import { FLOAT_SURFACE, MENU_SURFACE } from '../lib/floatSurface'
import { nextGridGesture } from '../lib/gridDrag'
import { formatFixed } from '../lib/numberFormat'
import { Tooltip } from './Tooltip'

function GridGroup({
  testid,
  label,
  children,
}: {
  testid: string
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <fieldset
      data-testid={testid}
      aria-label={label}
      className="flex shrink-0 items-center gap-0.5"
    >
      {children}
    </fieldset>
  )
}
export type AutoSaidState = { tone: 'on' | 'aside' | 'unmeasured'; label: string }

const SAID_MARK: Record<AutoSaidState['tone'], string> = {
  on: 'bg-good',
  aside: 'bg-warn',
  unmeasured: 'border border-[var(--color-fg-faint)]',
}

// Why the last Auto left the grid as it was, or left the split it laid unsaved, as the batch
// marks its rows: a dot in the button's corner, laid over it so the button never changes
// size, and the words for a screen reader and the tooltip. It sits 2 px off the edge: the word
// is centred, so the 6 px kept for the dot are now split around it and only half lie beside it.
export function AutoSaid({
  testid,
  said,
}: {
  testid: string
  said: AutoSaidState
}): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      data-tone={said.tone}
      className={`absolute top-1 right-0.5 h-1.5 w-1.5 rounded-full ${SAID_MARK[said.tone]}`}
    >
      <span className="sr-only">{said.label}</span>
    </span>
  )
}

// Auto at work, in the corner its reason dot takes once it has decided: the word stays, so the
// DJ still reads which button is busy, and nothing changes size. currentColor so it reads on the
// accent fill and on the bare word alike.
export function AutoWorking({ testid }: { testid: string }): React.JSX.Element {
  return (
    <span
      data-testid={testid}
      aria-hidden="true"
      className="auto-working absolute top-1 right-0.5 h-1.5 w-1.5 rounded-full bg-current"
    />
  )
}

const ICON =
  'press flex h-7 w-7 items-center justify-center rounded-md text-fg-dim transition-colors enabled:hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40'
const MENU_ITEM =
  'flex h-7 items-center rounded px-2 text-left text-xs text-fg hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent'
const STEP_BPM = 0.01
const STEP_MS = 5
const FINE_STEP_MS = 1

const hundredths = (n: number): number => Math.round(n * 100) / 100

function parseBpm(typed: string): number | null {
  const value = Number(typed.trim().replace(',', '.'))
  if (!typed.trim() || !Number.isFinite(value)) return null
  return value >= GRID_BPM_MIN && value <= GRID_BPM_MAX ? hundredths(value) : null
}

type Arrow = 'in' | 'out'

function Bars({ left, right }: { left?: Arrow; right?: Arrow }): React.JSX.Element {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true">
      <path d="M8 1v10M11 1v10M14 1v10" stroke="currentColor" strokeWidth="1.3" />
      {left === 'in' && <path d="M1 6l4-3.5v7z" fill="currentColor" />}
      {left === 'out' && <path d="M5.5 6L1.5 2.5v7z" fill="currentColor" />}
      {right === 'out' && <path d="M21 6l-4-3.5v7z" fill="currentColor" />}
      {right === 'in' && <path d="M16.5 6l4-3.5v7z" fill="currentColor" />}
    </svg>
  )
}

export function CueGridControls({
  grid,
  disabledReason,
  measuredBpm,
  fit,
  needsFix,
  said = null,
  playheadMs,
  livePlayheadMs,
  onChange,
  onFit,
  onDone,
  zones = true,
  kicks = [],
  bars = null,
  onPin,
  dragArmed,
  onDragArmed,
  magnet,
  onMagnet,
  magnetReason,
  measuring = false,
}: {
  grid: EditableGrid | null
  disabledReason: string | null
  // A tempo to show while there is no grid to adjust (Surco's own, measured from the audio).
  measuredBpm?: number
  fit: GridFit | null
  needsFix: boolean
  said?: AutoSaidState | null
  playheadMs: number
  // Where the playhead is at a press. Playing, the controls are drawn again only when what they
  // show changes, so `playheadMs` can be seconds of playing old by then.
  livePlayheadMs?: () => number
  onChange: (grid: EditableGrid, gesture?: number) => void
  onFit: (grid: EditableGrid) => void
  onDone?: () => void
  zones?: boolean
  kicks?: number[]
  bars?: EditableGrid | null
  onPin?: (exact: boolean) => void
  dragArmed: boolean
  onDragArmed: (armed: boolean) => void
  magnet: boolean
  onMagnet: (on: boolean) => void
  magnetReason: string | null
  measuring?: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const [menu, setMenu] = useState(false)
  const [typed, setTyped] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const menuRoot = useRef<HTMLDivElement>(null)
  const closeMenu = useRef(() => {})
  closeMenu.current = () => {
    setMenu(false)
    onDone?.()
  }
  useEffect(() => {
    if (!menu) return
    input.current?.select()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      closeMenu.current()
    }
    const onDown = (e: MouseEvent) => {
      if (!menuRoot.current?.contains(e.target as Node)) closeMenu.current()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown)
    }
  }, [menu])
  const [fineOpen, setFineOpen] = useState(false)
  const fineButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!fineOpen) return
    // An armed drag or another open popover takes Escape first. With the Fine button hidden
    // the window grew past the fold and no panel is on screen, so Escape goes on its way.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (dragArmed || document.querySelector('[aria-haspopup][aria-expanded="true"]')) return
      if (fineButton.current && getComputedStyle(fineButton.current).display === 'none') {
        setFineOpen(false)
        return
      }
      e.stopPropagation()
      setFineOpen(false)
      onDone?.()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [fineOpen, onDone, dragArmed])
  const off = disabledReason !== null || grid === null
  const bpm = grid ? zoneAt(grid, playheadMs).bpm : 0
  const pressedAt = (): number => livePlayheadMs?.() ?? playheadMs
  const inZone = (edit: (zone: EditableGrid) => EditableGrid | null): EditableGrid | null =>
    grid ? editAt(grid, pressedAt(), edit) : null
  const retempo = (next: number): EditableGrid | null =>
    inZone((zone) => retempoGrid(zone, next, pressedAt()))
  const scale = (factor: 2 | 0.5): EditableGrid | null => inZone((zone) => scaleGrid(zone, factor))
  const atAnchor = grid !== null && anchorNear(grid, playheadMs)
  const apply = (next: EditableGrid | null) => {
    if (next) onChange(next)
  }
  const gesture = useRef(0)
  const stepBy = (dir: 1 | -1) => (shiftKey: boolean) => {
    if (off) return
    const next = inZone((zone) => shiftGrid(zone, dir * (shiftKey ? FINE_STEP_MS : STEP_MS)))
    if (next) onChange(next, gesture.current)
  }
  const holdLeft = useHoldRepeat(stepBy(-1), off)
  const holdRight = useHoldRepeat(stepBy(1), off)
  const holding = (hold: ReturnType<typeof useHoldRepeat>) => ({
    ...hold,
    onMouseDown: (e: React.MouseEvent) => {
      gesture.current = nextGridGesture()
      hold.onMouseDown(e)
    },
    onClick: (e: React.MouseEvent) => {
      gesture.current = nextGridGesture()
      hold.onClick(e)
    },
  })
  const toggleMenu = () => {
    if (menu) return closeMenu.current()
    setTyped(formatFixed(bpm, 2, i18n.language))
    setMenu(true)
  }
  const fromMenu = (next: EditableGrid | null) => {
    closeMenu.current()
    apply(next)
  }

  return (
    <div data-testid="cues-grid" aria-disabled={off} className="flex shrink-0 items-center gap-x-3">
      {disabledReason && <Tooltip label={disabledReason} />}
      <GridGroup testid="cues-grid-tempo" label={tr('editor.cues.grid.groupTempo')}>
        <div ref={menuRoot} className="relative">
          <button
            type="button"
            data-testid="cues-grid-bpm"
            aria-label={tr('editor.cues.grid.bpm')}
            disabled={off}
            onClick={toggleMenu}
            className="press flex h-7 w-[62px] items-center justify-center rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] text-xs font-semibold tabular-nums text-fg disabled:opacity-40"
          >
            {grid
              ? formatFixed(bpm, 2, i18n.language)
              : measuredBpm !== undefined
                ? formatFixed(measuredBpm, 2, i18n.language)
                : '–'}
          </button>
          {menu && (
            <div
              data-testid="cues-grid-bpm-menu"
              className={`${MENU_SURFACE} animate-pop-flat absolute bottom-9 left-0 z-20 flex w-40 origin-bottom-left flex-col gap-0.5`}
            >
              <label className="flex flex-col gap-1 px-1 pb-1 text-xs text-fg-dim">
                {tr('editor.cues.grid.bpmHint')}
                <input
                  data-testid="cues-grid-bpm-input"
                  ref={input}
                  inputMode="decimal"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') return
                    e.stopPropagation()
                    if (e.key !== 'Enter') return
                    const value = parseBpm(typed)
                    fromMenu(value === null ? null : retempo(value))
                  }}
                  className="h-7 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2 text-xs tabular-nums text-fg"
                />
              </label>
              <button
                type="button"
                data-testid="cues-grid-double"
                disabled={bpm * 2 > GRID_BPM_MAX}
                onClick={() => fromMenu(scale(2))}
                className={MENU_ITEM}
              >
                {tr('editor.cues.grid.double')}
              </button>
              <button
                type="button"
                data-testid="cues-grid-half"
                disabled={bpm / 2 < GRID_BPM_MIN}
                onClick={() => fromMenu(scale(0.5))}
                className={MENU_ITEM}
              >
                {tr('editor.cues.grid.half')}
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          data-testid="cues-grid-auto"
          data-needs-fix={needsFix && !off ? 'true' : undefined}
          aria-busy={measuring || undefined}
          disabled={off || fit === null || measuring}
          onClick={() =>
            grid && fit && onFit(autoFitGrid(grid, fit, pressedAt(), kicks, zones, bars))
          }
          // A bare word at rest, as the mix decks draw their controls; the accent fill is a warning
          // to act on. One weight in both states, so Auto keeps its width when the warning lights.
          // The margin keeps that fill off the BPM field, which it otherwise all but touches.
          // The room kept after the label for the reason dot is 6 px on the right only, so the
          // padding leans the other way and the word sits in the middle, at the same width.
          // Busy, it takes no press and no hover but is not dimmed: dim says it cannot be used.
          className="press relative ml-1.5 flex h-7 items-center gap-1.5 rounded-md pl-[11px] pr-[5px] text-xs font-semibold text-fg-muted transition-colors enabled:hover:bg-[var(--color-hover)] [&:disabled:not([aria-busy=true])]:opacity-40 data-[needs-fix=true]:bg-[var(--color-accent)] data-[needs-fix=true]:enabled:hover:bg-[var(--color-accent)] data-[needs-fix=true]:text-[var(--color-on-accent)]"
        >
          {!disabledReason && <Tooltip label={said?.label ?? tr('editor.cues.grid.autoHint')} />}
          <span data-testid="cues-grid-auto-label">{tr('editor.cues.grid.auto')}</span>
          {/* The reason's dot sits in the corner over the gap this keeps after the label: laid
              over the label it covered its last glyph. Kept with no dot too, so Auto is as wide
              with a reason as without. */}
          <span
            data-testid="cues-grid-auto-said-room"
            aria-hidden="true"
            className="w-0 shrink-0"
          />
          {measuring ? (
            <AutoWorking testid="cues-grid-auto-working" />
          ) : (
            said && <AutoSaid testid="cues-grid-auto-said" said={said} />
          )}
        </button>
      </GridGroup>
      {/* The whole deck line needs 1,221 px, in Japanese, measured in the app; no part of it
          changes width with its state (the offsets keep the width of −888, Auto of its reason
          dot), so that is its widest. Narrower, the fine
          tools fold behind one button and the same buttons open as a panel over it, so the
          line never runs off the window at its smallest size. Read from the window, 73 px
          wider than the line in the full editor as measured in the app, and not from a container query,
          which made Chromium drop the whole line when a notice appeared above it. */}
      <div className="relative flex items-center">
        <button
          ref={fineButton}
          type="button"
          data-testid="cues-grid-fine"
          data-armed={dragArmed ? 'true' : 'false'}
          aria-label={tr('editor.cues.grid.fine')}
          aria-expanded={fineOpen}
          onClick={() => {
            setFineOpen((open) => !open)
            onDone?.()
          }}
          className={`${ICON} aria-expanded:text-[var(--color-accent)] data-[armed=true]:text-[var(--color-accent)] min-[1295px]:hidden`}
        >
          <Tooltip label={tr('editor.cues.grid.fine')} />
          <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true">
            <path
              d="M1 3h9M13 3h2M1 11h3M7 11h8"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <circle cx="11.5" cy="3" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <circle cx="5.5" cy="11" r="1.7" fill="none" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>
        <div
          data-testid="cues-grid-fine-panel"
          data-open={fineOpen ? 'true' : 'false'}
          className={`${FLOAT_SURFACE} ${fineOpen ? 'animate-pop-flat' : ''} absolute bottom-full left-1/2 z-20 mb-2 hidden origin-bottom -translate-x-1/2 items-center gap-x-3 p-1.5 data-[open=true]:flex min-[1295px]:static min-[1295px]:mb-0 min-[1295px]:flex min-[1295px]:translate-x-0 min-[1295px]:bg-transparent min-[1295px]:p-0 min-[1295px]:shadow-none`}
        >
          <GridGroup testid="cues-grid-move" label={tr('editor.cues.grid.groupMove')}>
            <button
              type="button"
              data-testid="cues-grid-left"
              aria-label={tr('editor.cues.grid.left')}
              disabled={off}
              {...holding(holdLeft)}
              className={ICON}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.left')} />}
              <Bars left="in" />
            </button>
            <button
              type="button"
              data-testid="cues-grid-right"
              aria-label={tr('editor.cues.grid.right')}
              disabled={off}
              {...holding(holdRight)}
              className={ICON}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.right')} />}
              <Bars right="out" />
            </button>
            <button
              type="button"
              data-testid="cues-grid-drag"
              aria-label={tr('editor.cues.grid.drag')}
              aria-pressed={dragArmed}
              disabled={off}
              onClick={() => onDragArmed(!dragArmed)}
              className={`${ICON} aria-pressed:text-[var(--color-accent)]`}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.drag')} />}
              <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
                <path d="M3 1v12M15 1v12" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="M5 7h8M7 4.5L4.5 7 7 9.5M11 4.5L13.5 7 11 9.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
              </svg>
            </button>
            {/* A disabled button gets no pointer events, so its reason sits on the span holding it.
            The magnet needs the measured kicks, so it waits for them with no reason to give. */}
            <span className="flex">
              {!disabledReason && magnetReason && <Tooltip label={magnetReason} />}
              <button
                type="button"
                data-testid="cues-grid-magnet"
                aria-label={tr('editor.cues.grid.magnet')}
                aria-pressed={magnet}
                disabled={off || fit === null}
                onClick={() => onMagnet(!magnet)}
                className={`${ICON} aria-pressed:text-[var(--color-accent)]`}
              >
                {!disabledReason && fit && <Tooltip label={tr('editor.cues.grid.magnet')} />}
                <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
                  <path
                    d="M3 13V6a6 6 0 0 1 12 0v7M3 10h4M11 10h4"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                </svg>
              </button>
            </span>
          </GridGroup>
          <GridGroup testid="cues-grid-width" label={tr('editor.cues.grid.groupWidth')}>
            <button
              type="button"
              data-testid="cues-grid-widen"
              aria-label={tr('editor.cues.grid.widen')}
              disabled={off}
              onClick={() => apply(retempo(bpm - STEP_BPM))}
              className={ICON}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.widen')} />}
              <Bars left="in" right="out" />
            </button>
            <button
              type="button"
              data-testid="cues-grid-narrow"
              aria-label={tr('editor.cues.grid.narrow')}
              disabled={off}
              onClick={() => apply(retempo(bpm + STEP_BPM))}
              className={ICON}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.narrow')} />}
              <Bars left="out" right="in" />
            </button>
          </GridGroup>
          <GridGroup testid="cues-grid-mark" label={tr('editor.cues.grid.groupMark')}>
            {onPin && (
              <button
                type="button"
                data-testid="cues-grid-pin"
                aria-label={tr('editor.cues.grid.pin')}
                disabled={off}
                onClick={(e) => onPin(e.shiftKey)}
                className={ICON}
              >
                {!disabledReason && <Tooltip label={tr('editor.cues.grid.pinHint')} />}
                <svg width="12" height="16" viewBox="0 0 14 18" aria-hidden="true">
                  <path d="M4 1h6v6l2 3H2l2-3z" fill="currentColor" />
                  <path d="M7 10v7" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </button>
            )}
            <button
              type="button"
              data-testid="cues-grid-downbeat"
              aria-label={tr('editor.cues.grid.downbeat')}
              disabled={off}
              onClick={() => apply(inZone((zone) => downbeatAt(zone, pressedAt())))}
              className={ICON}
            >
              {!disabledReason && <Tooltip label={tr('editor.cues.grid.downbeat')} />}
              <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
                <path d="M6.5 0h5L9 3z" fill="currentColor" />
                <path d="M3 5v9M15 5v9" stroke="currentColor" strokeWidth="1.4" />
                <path d="M9 5v9" stroke="var(--color-danger)" strokeWidth="1.8" />
              </svg>
            </button>
            <button
              type="button"
              data-testid="cues-grid-anchor"
              aria-label={tr(
                atAnchor ? 'editor.cues.grid.anchorRemove' : 'editor.cues.grid.anchorAdd',
              )}
              disabled={off || !zones}
              onClick={() => grid && onChange(toggleAnchor(grid, pressedAt()))}
              className={ICON}
            >
              {!disabledReason && (
                <Tooltip
                  label={tr(
                    atAnchor ? 'editor.cues.grid.anchorRemove' : 'editor.cues.grid.anchorAdd',
                  )}
                />
              )}
              <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
                <path d="M3 1v12M15 1v12" stroke="currentColor" strokeWidth="1.4" />
                <path
                  d="M9 13V2l5 2.5L9 7"
                  fill="none"
                  stroke="var(--color-accent)"
                  strokeWidth="1.6"
                />
              </svg>
            </button>
          </GridGroup>
        </div>
      </div>
    </div>
  )
}
