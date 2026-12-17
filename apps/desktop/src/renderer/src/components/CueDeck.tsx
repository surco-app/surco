import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CUE_JUMP_BARS, type CueJumpBars } from '../../../shared/cueJump'
import { CUE_QUANTIZE, type CueQuantize } from '../../../shared/cueQuantize'
import { HOT_KINDS } from '../../../shared/cueRules'
import { hotCueColor, padLetterColor } from '../../../shared/rekordboxCueColors'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { cueLetter } from '../lib/rowCues'
import { CueDeleteBadge } from './CueDeleteBadge'
import { CuePalette } from './CuePalette'
import { SegmentedControl } from './SegmentedControl'
import { Select } from './Select'
import { useLiftsToasts } from './ToastStack'
import { Tooltip } from './Tooltip'

export interface DeckCue {
  key: string
  kind: number
  color: number | null
}

const STEP =
  'press flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-faint transition-colors hover:bg-[var(--color-line-strong)] hover:text-fg aria-disabled:cursor-default aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-fg-faint'

// The cue editor's Play/Pause, folded and maximized alike. While loading (a wait for sound
// that useCueAudition judged long enough to show) it shows a spinner where the icon was, the
// icon kept in layout (hidden) so the button never changes size. A press still toggles: it
// cancels the wait.
export function CuePlayButton({
  playing,
  loading,
  onClick,
  className,
  disabled,
}: {
  playing: boolean
  loading: boolean
  onClick: () => void
  className: string
  // A mix deck with no track loaded keeps its button in place, off.
  disabled?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid="cues-play"
      aria-label={playing ? tr('editor.cues.pause') : tr('editor.cues.play')}
      aria-busy={loading || undefined}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className={`press relative flex shrink-0 items-center justify-center rounded-md aria-disabled:opacity-40 ${className}`}
    >
      {loading && (
        <Loader2
          data-testid="cues-play-spinner"
          className="absolute inset-0 m-auto h-3.5 w-3.5 animate-spin text-fg-faint"
          aria-hidden="true"
        />
      )}
      <span
        data-testid="cues-play-icon"
        style={loading ? { visibility: 'hidden' } : undefined}
        className="flex"
      >
        {playing ? (
          <Pause className="h-3.5 w-3.5" fill="currentColor" strokeWidth={0} aria-hidden="true" />
        ) : (
          <Play
            className="h-3.5 w-3.5 translate-x-px"
            fill="currentColor"
            strokeWidth={0}
            aria-hidden="true"
          />
        )}
      </span>
    </button>
  )
}

export function CueDeck({
  cues,
  kinds = HOT_KINDS,
  selected,
  locked,
  playing,
  loading,
  onPlay,
  onPad,
  padsOff,
  onRecolour,
  onDelete,
  onMemory,
  onMemoryStep,
  onMemoryRemove,
  canAddMemory = true,
  canRemoveMemory,
  onClearAll,
  canClearAll = false,
  landsAs,
  onDone,
  gridControls,
}: {
  cues: DeckCue[]
  kinds?: number[]
  selected: string | null
  locked: string[]
  playing: boolean
  loading: boolean
  onPlay: () => void
  onPad: (kind: number) => void
  // Why the pads are still, when their cues are not positions on the audio that plays.
  padsOff?: string
  // Absent where the library keeps no colour of its own (Traktor), so no palette opens.
  onRecolour?: (key: string, color: number) => void
  onDelete?: (key: string) => void
  onMemory: () => void
  onMemoryStep: (dir: 1 | -1) => void
  onMemoryRemove: () => void
  canAddMemory?: boolean
  canRemoveMemory: boolean
  onClearAll?: () => void
  canClearAll?: boolean
  landsAs?: (kind: number) => number | null
  onDone?: () => void
  gridControls?: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  useLiftsToasts()
  const [colouring, setColouring] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (colouring === null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      setColouring(null)
      onDone?.()
    }
    const onDown = (e: MouseEvent) => {
      if (!popoverRef.current?.contains(e.target as Node)) setColouring(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [colouring, onDone])
  return (
    <div
      data-testid="cues-deck"
      data-toast-lift
      // No container query on this line: Chromium stops drawing every control in it when a
      // notice is inserted above, and the DJ is left without Play, the pads and the grid tools.
      className="mt-3 flex shrink-0 items-center gap-x-1"
    >
      <CuePlayButton
        playing={playing}
        loading={loading}
        onClick={onPlay}
        // Outlined in the accent, as a mix deck's Play is in its deck's colour: the editor has no
        // deck. An inset ring so the outline adds no width and keeps the focus ring.
        className="h-7 w-12 text-[var(--color-accent)] shadow-[inset_0_0_0_1.5px_var(--color-accent)] transition-colors hover:bg-[var(--color-hover)] focus-visible:shadow-[inset_0_0_0_1.5px_var(--color-accent),var(--ring)] active:bg-[var(--color-accent-soft)]"
      />
      <DeckDivider />
      <div className="flex shrink-0 items-center gap-1">
        {kinds.map((kind) => {
          const cue = cues.find((c) => c.kind === kind)
          const letter = cueLetter(kind)
          const isSelected = cue !== undefined && cue.key === selected
          const lands = !cue && landsAs ? landsAs(kind) : null
          return (
            <span key={kind} className="relative">
              <button
                type="button"
                data-testid={`cues-pad-${letter}`}
                data-set={cue ? 'true' : 'false'}
                aria-label={tr('editor.cues.selectedHot', { letter })}
                aria-pressed={isSelected}
                aria-disabled={padsOff !== undefined || undefined}
                onClick={() => onPad(kind)}
                onMouseEnter={() => setHovered(cue?.key ?? null)}
                onMouseLeave={() => setHovered(null)}
                onKeyDown={(e) => {
                  if (!cue || locked.includes(cue.key)) return
                  if (e.key !== 'Backspace' && e.key !== 'Delete') return
                  e.preventDefault()
                  e.stopPropagation()
                  onDelete?.(cue.key)
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  if (cue && onRecolour && !locked.includes(cue.key)) setColouring(cue.key)
                }}
                // As a mix deck's pads: a quiet tile with the letter on a chip of the cue's colour,
                // and an empty slot only a faint outline. The hover takes line-strong: in the dark
                // theme --color-hover is the tile's own colour and would change nothing.
                className={`press flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-xs font-semibold aria-disabled:cursor-default aria-disabled:opacity-40 ${
                  cue
                    ? 'bg-[var(--color-panel-2)] hover:bg-[var(--color-line-strong)] aria-disabled:hover:bg-[var(--color-panel-2)]'
                    : 'text-fg-faint shadow-[inset_0_0_0_1px_var(--color-line)]'
                } ${isSelected ? 'outline outline-2 outline-offset-2 outline-[var(--color-fg)]' : ''}`}
              >
                {padsOff !== undefined ? (
                  <Tooltip label={padsOff} />
                ) : (
                  lands !== null && (
                    <Tooltip label={tr('editor.cues.padLands', { letter: cueLetter(lands) })} />
                  )
                )}
                {cue ? (
                  <span
                    data-testid={`cues-pad-${letter}-chip`}
                    style={{
                      backgroundColor: hotCueColor(cue.color),
                      color: padLetterColor(hotCueColor(cue.color)),
                    }}
                    className="flex h-[18px] w-[18px] items-center justify-center rounded-[5px] text-label font-semibold"
                  >
                    {letter}
                  </span>
                ) : (
                  letter
                )}
              </button>
              {cue && onDelete && hovered === cue.key && !locked.includes(cue.key) && (
                <CueDeleteBadge
                  testId={`cues-pad-${letter}-delete`}
                  label={tr('editor.cues.deleteHot', { letter })}
                  onDelete={() => onDelete(cue.key)}
                  onMouseEnter={() => setHovered(cue.key)}
                  onMouseLeave={() => setHovered(null)}
                  className="-top-1 -right-1"
                />
              )}
              {cue && colouring === cue.key && (
                <div
                  ref={popoverRef}
                  data-testid="cues-pad-colours"
                  className={`${FLOAT_SURFACE} absolute bottom-full left-1/2 z-20 mb-2 -translate-x-1/2 p-2.5`}
                >
                  <CuePalette
                    value={cue.color}
                    onPick={(color) => {
                      onRecolour?.(cue.key, color)
                      setColouring(null)
                      onDone?.()
                    }}
                    label={(index) => tr('editor.cues.colour', { index })}
                  />
                </div>
              )}
            </span>
          )
        })}
      </div>
      <DeckDivider />
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          data-testid="cues-memory-prev"
          aria-label={tr('editor.cues.memoryPrev')}
          aria-disabled={padsOff !== undefined || undefined}
          onClick={() => onMemoryStep(-1)}
          className={STEP}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-testid="cues-memory"
          aria-label={tr('editor.cues.addCall')}
          aria-disabled={!canAddMemory || undefined}
          onClick={() => {
            if (canAddMemory) onMemory()
          }}
          // A bare word between its arrows, as the mix decks draw their controls; the deck sits
          // on the panel, where the hover fill shows in both themes.
          className="press flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-fg-muted transition-colors hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-fg-muted"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          {tr('editor.cues.selectedCall')}
        </button>
        <button
          type="button"
          data-testid="cues-memory-next"
          aria-label={tr('editor.cues.memoryNext')}
          aria-disabled={padsOff !== undefined || undefined}
          onClick={() => onMemoryStep(1)}
          className={STEP}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          data-testid="cues-memory-remove"
          aria-label={tr('editor.cues.deleteCall')}
          aria-disabled={!canRemoveMemory}
          onClick={() => {
            if (canRemoveMemory) onMemoryRemove()
          }}
          className={STEP}
        >
          <Tooltip label={tr('editor.cues.deleteCall')} />
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {gridControls && (
        <div data-testid="cues-deck-grid" className="flex shrink-0 items-center gap-1.5">
          <DeckDivider />
          {gridControls}
        </div>
      )}
      {onClearAll && (
        <button
          type="button"
          data-testid="cues-clear-all"
          aria-label={tr('editor.cues.clearAll')}
          disabled={!canClearAll}
          onClick={onClearAll}
          className="press ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-danger)]/70 transition-colors hover:bg-[var(--color-line-strong)] hover:text-[var(--color-danger)] disabled:pointer-events-none disabled:opacity-40"
        >
          <Tooltip label={tr('editor.cues.clearAll')} />
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
}

export function DeckDivider(): React.JSX.Element {
  return (
    <span
      data-testid="cues-deck-divider"
      aria-hidden="true"
      className="h-5 w-px shrink-0 bg-[var(--color-line)]"
    />
  )
}

export function CueMoves({
  jumpBars,
  quantize,
  barQuantize = true,
  onJumpBars,
  onQuantize,
  onDone,
}: {
  jumpBars: CueJumpBars
  quantize: CueQuantize
  barQuantize?: boolean
  onJumpBars: (bars: CueJumpBars) => void
  onQuantize: (unit: CueQuantize) => void
  onDone?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div data-testid="cues-moves" className="ml-4 flex h-8 shrink-0 items-center gap-2">
      <div className="flex items-center gap-0.5 text-xs">
        <span aria-hidden="true" className="relative flex text-fg-dim">
          <Tooltip label={tr('editor.cues.jump')} />
          <ArrowLeftRight className="h-3 w-3" />
        </span>
        <Select
          testid="cues-jump"
          bare
          compact
          portal
          onClosed={onDone}
          label={tr('editor.cues.jump')}
          value={String(jumpBars)}
          onChange={(value) => {
            const bars = CUE_JUMP_BARS.find((b) => String(b) === value)
            if (bars) onJumpBars(bars)
          }}
          options={CUE_JUMP_BARS.map((b) => ({
            value: String(b),
            label: tr('editor.cues.jumpBars', { count: b }),
          }))}
        />
      </div>
      <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[var(--color-line-strong)]" />
      <span aria-hidden="true" className="relative flex text-fg-dim">
        <Tooltip label={tr('editor.cues.quantize')} />
        <svg
          data-testid="cues-quantize-icon"
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="M2 2v12M8 2v12M14 2v12" />
          <circle cx="8" cy="8" r="2.2" fill="currentColor" />
        </svg>
      </span>
      <SegmentedControl
        testidPrefix="cues-quantize"
        dense
        label={tr('editor.cues.quantize')}
        options={CUE_QUANTIZE}
        value={quantize}
        onChange={(unit) => {
          if (unit !== quantize) onQuantize(unit)
          onDone?.()
        }}
        labelFor={(u) =>
          u === 'bar' ? tr('editor.cues.quantizeBar') : tr('editor.cues.quantizeBeat')
        }
        disabled={(u) => u === 'bar' && !barQuantize}
      />
    </div>
  )
}
