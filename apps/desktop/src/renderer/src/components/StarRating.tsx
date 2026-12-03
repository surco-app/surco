import { Star } from 'lucide-react'
import type React from 'react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

let arrowRuns = 0

// A 0–5 star picker. Clicking a star sets that many; clicking the highest filled
// star again clears the rating (back to none). Value is the "1"–"5"/"" string the
// rest of the app stores; the write path turns it into the Traktor POPM byte.
export function StarRating({
  value,
  onChange,
  labelledBy,
  mixed = false,
}: {
  value: string
  // A run of arrow presses carries one number, so the caller can record it as one undo step;
  // the run ends when the focus leaves the stars or a click rates. A click carries none.
  onChange: (v: string, run?: number) => void
  // The id of the caption the stars sit beside: the group's name, so the star counts
  // are read as a rating and not as five unrelated buttons.
  labelledBy?: string
  // The selected tracks rate differently and value is the highest of them. The stars show it
  // dimmed, and only a click or Space writes: an arrow just looks around, so it cannot
  // overwrite ratings the selection holds.
  mixed?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const stars = Number(value) || 0
  // While the pointer rests on a star, fill up to it as a live preview of what a click
  // would set; the committed rating drives aria-checked so assistive tech reads the
  // real value, not the hover.
  const [hovered, setHovered] = useState(0)
  const shown = hovered || stars
  // The star currently playing its click flourish. Cleared on animationend so a second
  // click on the same star re-runs it — a CSS animation only restarts when the class is
  // removed and re-added, so leaving it on would make the first rating the only animated one.
  const [punched, setPunched] = useState(0)
  const stop = stars || 1
  const mixedNoteId = useId()
  const run = useRef(0)
  const step = (e: React.KeyboardEvent<HTMLElement>, n: number): void => {
    const delta = ['ArrowRight', 'ArrowUp'].includes(e.key)
      ? 1
      : ['ArrowLeft', 'ArrowDown'].includes(e.key)
        ? -1
        : 0
    if (!delta) return
    e.preventDefault()
    if (mixed) {
      const target = Math.min(5, Math.max(1, n + delta))
      e.currentTarget.parentElement
        ?.querySelector<HTMLElement>(`[data-testid="star-${target}"]`)
        ?.focus()
      return
    }
    const next = stars === 0 && delta > 0 ? 1 : Math.min(5, Math.max(1, n + delta))
    if (stars === 0 ? delta < 0 : next === n) return
    if (!run.current) run.current = ++arrowRuns
    onChange(String(next), run.current)
    e.currentTarget.parentElement
      ?.querySelector<HTMLElement>(`[data-testid="star-${next}"]`)
      ?.focus()
  }
  return (
    // The leave handler only clears the visual hover preview; the stars are the
    // controls. Resetting per-button would misfire as the pointer crosses between them.
    <div
      data-testid="star-rating"
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={mixed ? mixedNoteId : undefined}
      data-mixed={mixed ? 'true' : undefined}
      className="flex items-center gap-0.5"
      onMouseLeave={() => setHovered(0)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) run.current = 0
      }}
    >
      {mixed && (
        <span id={mixedNoteId} className="sr-only">
          {tr('editor.multipleValues')}
        </span>
      )}
      {[1, 2, 3, 4, 5].map((n) => {
        const filled = n <= shown
        return (
          // biome-ignore lint/a11y/useSemanticElements: a star is a glyph button; a native radio input cannot draw it and the arrows and roving tab stop are handled here
          <button
            key={n}
            type="button"
            data-testid={`star-${n}`}
            role="radio"
            aria-checked={n === stars}
            tabIndex={n === stop ? 0 : -1}
            onKeyDown={(e) => step(e, n)}
            aria-label={tr('editor.ratingStars', { count: n })}
            onClick={(e) => {
              const cleared = !mixed && n === stars
              run.current = 0
              onChange(cleared ? '' : String(n))
              // Clearing a rating is an undo, not an achievement — it gets no flourish. Nor
              // does Space, whose click carries detail 0: a keystroke's answer is the next frame.
              setPunched(cleared || e.detail === 0 ? 0 : n)
            }}
            onMouseEnter={() => setHovered(n)}
            onAnimationEnd={() => setPunched(0)}
            data-punched={punched === n}
            className={`press relative after:absolute after:-inset-x-px after:-inset-y-1 after:content-[''] ${punched === n ? 'star-punch' : ''} ${
              filled ? 'text-warn' : 'text-fg-faint'
            }`}
          >
            <Star
              className={`h-4 w-4 ${mixed && filled ? 'opacity-50' : ''}`}
              fill={filled ? 'currentColor' : 'none'}
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </button>
        )
      })}
    </div>
  )
}
