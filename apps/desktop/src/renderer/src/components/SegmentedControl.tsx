import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

interface Props<T extends string> {
  options: readonly T[]
  value: T
  onChange: (value: T) => void
  // Each option's data-testid is `${testidPrefix}-${option}`.
  testidPrefix: string
  labelFor: (option: T) => string
  // Extra container classes (margins) — the pill styling itself is fixed.
  className?: string
  // What the row chooses (usually the visible label above it), so a screen reader names
  // the group before reading its options.
  label?: string
  // Tighter segments, for two rows that must share one line in a narrow panel.
  compact?: boolean
  // Stretch across the panel, sharing the spare width out among the segments.
  fill?: boolean
  // Hold one row in a narrow panel by giving up padding, then a step of type, before breaking
  // into a grid.
  snug?: boolean
  // Small type and padding, for a toolbar row of 32 px controls (the cue editor's).
  dense?: boolean
  // Options kept in view but off: aria-disabled, dimmed, and a click does nothing.
  disabled?: (option: T) => boolean
}

const GAP_PX = 2
// Between a label and the edge of its segment in the grid, where the segments are as wide as
// their column and the padding of the row would only take room from the label.
const GRID_PAD_PX = 8

// The two steps a snug row goes through: how much padding each side keeps, and its type
// against the 14 px the labels are measured in.
const SNUG_STEPS = [
  { pad: 8, scale: 1, x: 'px-2', type: 'py-1.5 text-sm' },
  { pad: 6, scale: 12 / 14, x: 'px-1.5', type: 'py-2 text-xs' },
] as const
type SnugStep = (typeof SNUG_STEPS)[number]

// How many columns hold the widest label, from the two rows the options are meant to take down
// to two columns. `tight` when not even those do, and the type gives way instead.
function gridFor(count: number, widest: number, room: number): { columns: number; tight: boolean } {
  const fits = (columns: number): boolean =>
    (room - GAP_PX * (columns - 1)) / columns >= widest + 2 * GRID_PAD_PX
  const most = Math.ceil(count / 2)
  const least = Math.min(most, 2)
  for (let columns = most; columns >= least; columns--)
    if (fits(columns)) return { columns, tight: false }
  return { columns: least, tight: true }
}

// The option row used for normalization mode, theme, output format and key notation
// (here and in onboarding). The raised active segment alone marks the row as one
// setting with N values rather than tabs or loose buttons; the row paints no box or
// border or outer padding of its own (flat, like djay), so the first segment's edge lines
// up with the heading above it while each segment keeps its size and click area. The
// toolbar's focus presets stay without a raised segment on purpose, since none of them may
// be active. One definition so the instances can't drift in styling or in the aria-pressed
// wiring.
//
// The raised segment is not painted on the buttons: it is an aria-hidden copy of the
// whole row, clipped to the active option, so switching SLIDES the relief along the
// row instead of teleporting it — the visual claim that this is one value moving
// between positions. Clipping (not a measured thumb) keeps the active label's color
// inside the moving highlight, so text and background can never fall out of sync.
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  testidPrefix,
  labelFor,
  className,
  label,
  compact = false,
  fill = false,
  snug = false,
  dense = false,
  disabled,
}: Props<T>): React.JSX.Element {
  const rowX = compact || dense ? 'px-2.5' : 'px-4'
  // The same padding in px, to take it off the measured copies.
  const rowPad = compact || dense ? 10 : 16
  const rowType = dense ? 'py-1 text-xs' : 'py-1.5 text-sm'
  const overlayRef = useRef<HTMLDivElement>(null)
  // null = no real measurement yet. A control can mount before it has geometry (a
  // hidden wizard step, a modal mid-entrance): zeros read as clip inset(0 0 0 0) —
  // the WHOLE track raised — and the first real measurement then slid the highlight
  // from both edges onto the active segment. Until geometry lands, no highlight.
  const [clip, setClip] = useState<{
    top: number
    right: number
    bottom: number
    left: number
  } | null>(null)
  // The slide is for changing VALUE, never for arriving on screen: the transition
  // class is withheld until one real clip has painted, so the first measurement
  // (and the first after being re-hidden) lands instantly.
  const [settled, setSettled] = useState(false)
  // A row too wide for its panel used to wrap and leave its last option alone on a second
  // line. It becomes an even grid instead, of two rows or as many as its longest label needs,
  // measured against a hidden copy of the row at its natural width, and goes back to one row
  // once the panel can hold it. The chosen option takes no part, so picking never resizes it.
  const measureRef = useRef<HTMLDivElement>(null)
  const [grid, setGrid] = useState<{ columns: number; tight: boolean } | null>(null)
  const [step, setStep] = useState<SnugStep | null>(null)
  useLayoutEffect(() => {
    const measure = measureRef.current
    const room = measure?.closest('[role="group"]')?.parentElement
    if (!measure || !room) return
    const check = (): void => {
      const width = room.clientWidth
      if (width === 0 || measure.offsetWidth <= width) {
        setGrid(null)
        setStep(null)
        return
      }
      const copies = [...measure.children] as HTMLElement[]
      const labels = copies.map((el) => el.offsetWidth - 2 * rowPad)
      const words = labels.reduce((sum, w) => sum + w, 0)
      const held = snug
        ? SNUG_STEPS.find(
            ({ pad, scale }) =>
              words * scale + labels.length * 2 * pad + GAP_PX * (labels.length - 1) <= width,
          )
        : undefined
      setStep(held ?? null)
      if (held) {
        setGrid(null)
        return
      }
      const widest = Math.max(...labels)
      const next = gridFor(copies.length, widest, width)
      setGrid((now) => (now?.columns === next.columns && now.tight === next.tight ? now : next))
    }
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(room)
    ro.observe(measure)
    return () => ro.disconnect()
  }, [rowPad, snug])
  const stretch = step ? 'flex-auto whitespace-nowrap' : fill ? 'flex-auto' : ''
  const segmentX = step ? step.x : grid ? (grid.tight ? 'px-1' : 'px-2') : rowX
  const segmentType = step ? step.type : grid?.tight && !dense ? 'py-1.5 text-xs' : rowType
  const columns = grid
    ? { gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))` }
    : undefined
  // Measured before paint, so the highlight lands on the mounted value without a
  // slide from the far left. The ResizeObserver re-measures when the labels change
  // width under it (language switch, late font) — the value itself is a dep, so a
  // pick re-measures directly and the clip transition does the travelling. So is the grid: it
  // can be as wide and as tall as the row it replaces, which the observer never hears about.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the grid moves the options without this effect reading it.
  useLayoutEffect(() => {
    const overlay = overlayRef.current
    const track = overlay?.parentElement
    const measure = (): void => {
      const active = track?.querySelector<HTMLButtonElement>(
        `[data-testid="${testidPrefix}-${value}"]`,
      )
      if (!overlay || !active) return
      // Fractional rect deltas rescaled into local space by the layout width. Rects
      // alone skewed the clip whenever an ancestor was mid-transform (the settings
      // modal pops in at scale 0.98; clip-path applies unscaled — a sliver of the
      // neighbouring copy stayed visible, since ResizeObserver ignores transforms and
      // never corrected it). Integer offset metrics alone rounded away the layout's
      // fractions and cut the raised segment's ring flat. And the layout width must
      // come from computed style, not offsetWidth: offsetWidth rounds (527.65 → 528),
      // which biased the factor by 0.07% and shaved ~0.2px off the ring even with no
      // transform anywhere. Computed width is fractional and transform-free, so the
      // factor is exactly 1 at rest and exactly the inverse scale mid-entrance.
      const width = Number.parseFloat(getComputedStyle(overlay).width)
      const o = overlay.getBoundingClientRect()
      if (!width || o.width === 0) {
        setClip(null)
        setSettled(false)
        return
      }
      const factor = width / o.width
      const b = active.getBoundingClientRect()
      setClip({
        top: (b.top - o.top) * factor,
        right: (o.right - b.right) * factor,
        bottom: (o.bottom - b.bottom) * factor,
        left: (b.left - o.left) * factor,
      })
    }
    measure()
    if (!track || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(track)
    return () => ro.disconnect()
  }, [value, testidPrefix, grid, step])
  useEffect(() => {
    if (clip) setSettled(true)
  }, [clip])
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset brings its own min-width and legend layout to an inline pill row; the ARIA group role names it without either
    <div
      role="group"
      aria-label={label}
      data-layout={step ? 'snug' : grid ? 'grid' : fill ? 'fill' : 'row'}
      data-wrap={!grid && !step}
      style={columns}
      // self-start: several callers stack settings in a flex column, whose default
      // stretch would pull the row to the panel's full width. A dense row sits in a toolbar
      // line instead, where the top would leave it higher than the controls beside it.
      className={`relative ${step ? 'flex w-full' : grid ? 'grid w-full' : fill ? 'flex w-full flex-wrap' : 'inline-flex max-w-full flex-wrap'} gap-0.5 ${dense ? 'self-center' : 'self-start'} ${className ?? ''}`}
    >
      {options.map((id) => {
        const off = disabled?.(id) === true
        return (
          <button
            key={id}
            type="button"
            data-testid={`${testidPrefix}-${id}`}
            aria-pressed={value === id}
            aria-disabled={off || undefined}
            tabIndex={off ? -1 : undefined}
            onClick={() => {
              if (!off) onChange(id)
            }}
            // The buttons themselves all stay quiet — the overlay below paints the
            // raised state — so a segment the highlight is leaving fades back to muted
            // exactly as the clip uncovers it. Hover previews the fill without relief.
            className={`rounded-md ${segmentX} ${stretch} ${segmentType} text-fg-muted transition-colors hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:pointer-events-none aria-disabled:opacity-40`}
          >
            {labelFor(id)}
          </button>
        )
      })}
      <div
        ref={overlayRef}
        data-testid={`${testidPrefix}-highlight`}
        aria-hidden="true"
        data-wrap={!grid && !step}
        data-settled={settled}
        // Mirrors the row's exact layout (same gap and type, no padding on either layer), every
        // copy painted raised, then clips down to the active option's box. clip-path is
        // composited and a transition retargets from the current clip, so rapid
        // clicks redirect the slide mid-flight instead of restarting it. Both layers wrap
        // alike when the options outgrow a narrow panel, so the clip takes the active
        // segment's row too.
        className={`absolute inset-0 ${step ? 'flex' : grid ? 'grid' : 'flex flex-wrap'} gap-0.5 motion-reduce:transition-none ${
          settled ? 'transition-[clip-path] duration-200 ease-standard' : ''
        }`}
        style={
          clip
            ? {
                ...columns,
                pointerEvents: 'none',
                clipPath: `inset(${clip.top}px ${clip.right}px ${clip.bottom}px ${clip.left}px round 6px)`,
              }
            : { ...columns, pointerEvents: 'none', visibility: 'hidden' }
        }
      >
        {options.map((id) => (
          <span
            key={id}
            className={`rounded-md bg-[var(--color-panel-2)] ${segmentX} ${stretch} ${segmentType} flex items-center justify-center text-center text-fg shadow-[inset_0_0_0_1px_var(--color-line-strong)]`}
          >
            {labelFor(id)}
          </span>
        ))}
      </div>
      {/* Clipped to nothing, so the row's natural width is measured without widening the
          panel it sits in (an overflowing copy gave the editor a sideways scrollbar). */}
      <div
        aria-hidden="true"
        className="pointer-events-none invisible absolute h-0 w-0 overflow-hidden"
      >
        <div
          ref={measureRef}
          data-testid={`${testidPrefix}-measure`}
          className="flex w-max gap-0.5"
        >
          {options.map((id) => (
            <span key={id} className={`whitespace-nowrap ${rowX} ${rowType}`}>
              {labelFor(id)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
