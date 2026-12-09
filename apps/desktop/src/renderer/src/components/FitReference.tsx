import type React from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { FitMode } from '../lib/fitReference'

export interface FitReferenceProps {
  on: boolean
  onSwitch: (on: boolean) => void
  mode: FitMode
  onMode: (mode: FitMode) => void
  // The deck Auto is following right now, drawn as a line under its letter.
  following: 'a' | 'b' | null
}

type Segment = 'off' | FitMode

const SEGMENTS: Segment[] = ['off', 'auto', 'a', 'b']

// The checked segment takes the deck's own colour, as the decks do; Off and Auto have no deck,
// so they are neutral.
const CHECKED = {
  off: 'bg-[var(--color-hover)] text-fg',
  auto: 'bg-[var(--color-hover)] text-fg',
  a: 'bg-[var(--color-accent-soft)] text-[var(--color-accent)]',
  b: 'bg-[var(--color-warn)]/15 text-[var(--color-warn-label)]',
} as const

const LINE = { a: 'bg-[var(--color-accent)]', b: 'bg-[var(--color-warn)]' } as const

// One choice turns Encaje on and says which deck the column and the shifts are measured against:
// a separate switch beside dimmed segments read as a label, and DJs did not find the way in. It
// keeps its place and takes picks with no deck loaded, so nothing in the bar changes size when
// the first track lands and the DJ can pick B before loading it.
export function FitReference({
  on,
  onSwitch,
  mode,
  onMode,
  following,
}: FitReferenceProps): React.JSX.Element {
  const { t: tr } = useTranslation()
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const checked: Segment = on ? mode : 'off'
  // A deck picked while off is the switch on with that deck, which is what sorts the list.
  const pick = (id: Segment) => {
    if (id === 'off') return onSwitch(false)
    onMode(id)
    onSwitch(true)
  }
  return (
    <div data-testid="fit-reference" className="flex shrink-0 items-center gap-2">
      <span className="shrink-0 text-xs font-semibold text-fg-muted">{tr('player.fitWith')}</span>
      <div
        role="radiogroup"
        data-testid="fit-segments"
        aria-label={tr('player.fitDeck')}
        className="flex gap-0.5 rounded-md bg-[var(--color-panel)] p-0.5"
      >
        {SEGMENTS.map((id, at) => {
          const line =
            on && mode === 'auto' && (id === 'a' || id === 'b') && following === id
              ? LINE[id]
              : null
          return (
            // biome-ignore lint/a11y/useSemanticElements: a segmented control, which a native radio cannot be drawn as
            <button
              key={id}
              ref={(el) => {
                buttons.current[at] = el
              }}
              type="button"
              role="radio"
              data-testid={`fit-reference-${id}`}
              aria-checked={checked === id}
              data-following={line ? 'true' : undefined}
              tabIndex={checked === id ? 0 : -1}
              onClick={() => pick(id)}
              onKeyDown={(e) => {
                const last = SEGMENTS.length - 1
                const target =
                  e.key === 'ArrowRight' || e.key === 'ArrowDown'
                    ? (at + 1) % SEGMENTS.length
                    : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                      ? (at + last) % SEGMENTS.length
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? last
                          : null
                if (target === null) return
                e.preventDefault()
                pick(SEGMENTS[target])
                buttons.current[target]?.focus()
              }}
              className={`press relative h-6 min-w-8 rounded px-2 text-xs font-medium outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--color-accent)] ${
                checked === id ? CHECKED[id] : 'text-fg-faint hover:text-fg'
              }`}
            >
              {id === 'off'
                ? tr('player.fitOff')
                : id === 'auto'
                  ? tr('player.fitAuto')
                  : id.toUpperCase()}
              {line && (
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-2 bottom-0.5 h-0.5 rounded-full ${line}`}
                />
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
