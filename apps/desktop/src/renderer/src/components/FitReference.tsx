import type React from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { FitMode } from '../lib/fitReference'

export interface FitReferenceProps {
  on: boolean
  onToggle: () => void
  mode: FitMode
  onMode: (mode: FitMode) => void
  // The deck Auto is following right now, drawn as a line under its letter.
  following: 'a' | 'b' | null
  loaded: { a: boolean; b: boolean }
}

const MODES: FitMode[] = ['auto', 'a', 'b']

// The checked segment takes the deck's own colour, as the decks do; Auto has no deck, so it is
// neutral.
const CHECKED = {
  auto: 'bg-[var(--color-hover)] text-fg',
  a: 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]',
  b: 'bg-[var(--color-warn)]/15 text-[var(--color-warn-label)]',
} as const

const LINE = { a: 'bg-[var(--color-accent)]', b: 'bg-[var(--color-warn)]' } as const

// The switch that turns Encaje on, and which deck the column and the shifts are measured against.
// With no deck loaded it keeps its place, dimmed but working, so nothing in the bar changes size
// when the first track lands and the DJ can pick B before loading it. Off, the segments keep
// their place too, dimmed and inert, so switching never moves the bar. Only the segments dim, and
// once: the switch is the one control that works with no deck, and a dim over a dim makes the
// segments vanish.
export function FitReference({
  on,
  onToggle,
  mode,
  onMode,
  following,
  loaded,
}: FitReferenceProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const idle = !loaded.a && !loaded.b
  return (
    <div data-testid="fit-reference" className="flex shrink-0 items-center gap-2">
      <button
        type="button"
        data-testid="fit-toggle"
        aria-pressed={on}
        onClick={onToggle}
        className="press relative flex h-6 shrink-0 items-center rounded-md bg-[var(--color-panel-2)] px-2 text-xs font-semibold text-fg-muted outline-none hover:bg-[var(--color-hover)] hover:text-fg focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--color-accent)] aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]"
      >
        {tr('player.fitWith')}
      </button>
      <div
        role="radiogroup"
        data-testid="fit-segments"
        aria-label={tr('player.fitDeck')}
        aria-disabled={!on || undefined}
        data-idle={(on && idle) || undefined}
        className="flex gap-0.5 rounded-md bg-[var(--color-panel)] p-0.5 data-[idle]:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40"
      >
        {MODES.map((id, at) => (
          // biome-ignore lint/a11y/useSemanticElements: a segmented control, which a native radio cannot be drawn as
          <button
            key={id}
            ref={(el) => {
              buttons.current[at] = el
            }}
            type="button"
            role="radio"
            data-testid={`fit-reference-${id}`}
            aria-checked={mode === id}
            aria-disabled={!on || undefined}
            data-following={
              on && id !== 'auto' && mode === 'auto' && following === id ? 'true' : undefined
            }
            tabIndex={mode === id ? 0 : -1}
            onClick={on ? () => onMode(id) : undefined}
            onKeyDown={(e) => {
              if (!on) return
              const last = MODES.length - 1
              const target =
                e.key === 'ArrowRight' || e.key === 'ArrowDown'
                  ? (at + 1) % MODES.length
                  : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                    ? (at + last) % MODES.length
                    : e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? last
                        : null
              if (target === null) return
              e.preventDefault()
              const next = MODES[target]
              onMode(next)
              buttons.current[MODES.indexOf(next)]?.focus()
            }}
            className={`press relative h-6 min-w-8 rounded px-2 text-xs font-medium outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--color-accent)] ${
              mode === id ? CHECKED[id] : 'text-fg-faint hover:text-fg'
            }`}
          >
            {id === 'auto' ? tr('player.fitAuto') : id.toUpperCase()}
            {on && id !== 'auto' && mode === 'auto' && following === id && (
              <span
                aria-hidden="true"
                className={`absolute inset-x-2 bottom-0.5 h-0.5 rounded-full ${LINE[id]}`}
              />
            )}
          </button>
        ))}
      </div>
    </div>
  )
}
