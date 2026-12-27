import type React from 'react'
import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { SECTION_FOOT, SectionStripContext } from './SectionStrip'

// The open/close transition for an editor section's body. It wraps the `{open && …}` each
// section used to inline, and adds three things that snapping in and out never had:
//
//  • a measured height tween (max-height animated to the body's real scrollHeight), so the
//    panel grows and collapses smoothly instead of jumping the whole layout at once;
//  • a re-measure via ResizeObserver, because these bodies grow AFTER they mount — the
//    spectrum decodes, a waveform loads, a skeleton is swapped for content — and a height
//    measured once at open would clip the late growth. Once fully open the max-height is
//    released to `none`, so any further growth is unconstrained;
//  • deferred unmount: on close the children stay mounted through the collapse and drop on
//    transitionend, so the shrink is actually seen.
//
// The heavy work itself (spectrum/waveform decode) stays gated on `open` inside each
// section's own hooks — this only governs when the body is in the tree and how tall its
// box is, so a folded section still pays nothing.

const DURATION = 'var(--duration-panel)'
const EASE = 'var(--ease-standard)'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

interface Props {
  open: boolean
  children: React.ReactNode
  // Referenced by the header's aria-controls.
  id?: string
}

export function SectionBody({ open, children, id }: Props): React.JSX.Element | null {
  // Mounted spans the visible life of the body: true while open, and kept true through the
  // close transition so the collapse animates, then flipped off on transitionend.
  const [mounted, setMounted] = useState(open)
  // The animated ceiling. undefined means "no constraint" — used once fully open so async
  // growth isn't clipped, and as the reduced-motion path.
  const [maxHeight, setMaxHeight] = useState<number | undefined>(open ? undefined : 0)
  // Inside the measured box, so the section's foot opens and closes with the content.
  const foot = useContext(SectionStripContext) === 'around'
  const innerRef = useRef<HTMLDivElement>(null)
  // Folded or unfolded from the keyboard, it answers on the next frame like reduced motion.
  const keyed = useKeyedChange(open)
  const reduce = prefersReducedMotion() || keyed
  // Latest open/reduce for the callback ref below, so it can read them without being
  // recreated (which would detach and reattach the observer on every render).
  const stateRef = useRef({ open, reduce })
  stateRef.current = { open, reduce }

  // A body mounted already open (the editor remounts per track, sections keep their fold
  // state) has no opening transition to run: max-height would go from none straight to a
  // number, which the browser can't animate, so the transitionend that releases the ceiling
  // never fires — and content that grows later (suggestion chips landing async) gets clipped
  // by the pinned value. Such a mount must skip the measure and stay unbounded.
  const mountedOpen = useRef(open)

  // Opening: mount now, then measure and tween to the real height. Closing: tween down to 0
  // from the current height. useLayoutEffect so the from-height is committed before paint,
  // or the first frame would jump.
  useLayoutEffect(() => {
    if (open) {
      setMounted(true)
      if (reduce) {
        setMaxHeight(undefined)
        return
      }
      // Mounted already open: no transition to run, so keep the ceiling released.
      if (mountedOpen.current) return
      const el = innerRef.current
      // Not mounted yet on the very first open — the mount effect below re-runs the tween.
      if (!el) return
      setMaxHeight(el.scrollHeight)
    } else if (mounted && reduce) {
      // No transition to wait on, so transitionend would never fire — unmount straight away
      // rather than leaving the body in the tree forever.
      mountedOpen.current = false
      setMounted(false)
      setMaxHeight(0)
    } else if (mounted) {
      // Once closed, later opens are real transitions again and must measure.
      mountedOpen.current = false
      const el = innerRef.current
      // Pin the current height first so the transition has a from-value, then drop to 0 on
      // the next frame. Setting 0 directly from `none`/auto wouldn't animate.
      if (el) setMaxHeight(el.scrollHeight)
      requestAnimationFrame(() => setMaxHeight(0))
    } else {
      mountedOpen.current = false
      setMaxHeight(0)
    }
  }, [open, mounted, reduce])

  // A callback ref for the measured body: it fires exactly when the node mounts and
  // unmounts, which is what the tween needs — on the first open the body isn't in the DOM
  // during the layout effect above, so this is where it gets measured and where the
  // ResizeObserver (for late spectrum/waveform growth) is wired. Reading open/reduce
  // through stateRef keeps the callback stable so React doesn't detach it every render.
  const roRef = useRef<ResizeObserver | null>(null)
  const measureRef = useCallback((el: HTMLDivElement | null) => {
    innerRef.current = el
    roRef.current?.disconnect()
    roRef.current = null
    if (!el || !stateRef.current.open || stateRef.current.reduce) return
    if (!mountedOpen.current) setMaxHeight(el.scrollHeight)
    if (typeof ResizeObserver === 'undefined') return
    // Only widen the ceiling to fit; never fight a user-driven shrink mid-close. And once
    // the ceiling is released (undefined), leave it released — re-pinning it here would
    // reintroduce the stuck-ceiling clip this exists to avoid.
    const ro = new ResizeObserver(() => {
      setMaxHeight((h) => (h === undefined ? h : (innerRef.current?.scrollHeight ?? h)))
    })
    ro.observe(el)
    roRef.current = ro
  }, [])

  const onTransitionEnd = (e: React.TransitionEvent): void => {
    if (e.propertyName !== 'max-height') return
    if (open) {
      // Fully open: release the ceiling so later async growth isn't clipped.
      setMaxHeight(undefined)
    } else {
      // Fully closed: drop the body from the tree.
      setMounted(false)
    }
  }

  if (!mounted && !open) return null

  return (
    <div
      id={id}
      data-testid="section-body"
      data-open={open}
      data-bare={keyed}
      // Closing, the children outlive the fold by the length of the tween. `inert` keeps
      // the Tab key out of a body that is on its way to unmounting.
      inert={!open || undefined}
      onTransitionEnd={onTransitionEnd}
      style={{
        maxHeight: maxHeight === undefined ? undefined : `${maxHeight}px`,
        overflow: maxHeight === undefined ? undefined : 'hidden',
        transition: reduce ? undefined : `max-height ${DURATION} ${EASE}`,
      }}
    >
      {/* The inner element is what gets measured; the outer clips it during the tween. A
          faint fade+lift of the content itself softens the reveal beyond the height change. */}
      <div
        ref={measureRef}
        className={foot ? SECTION_FOOT : undefined}
        style={
          reduce
            ? undefined
            : {
                opacity: open ? 1 : 0,
                transform: open ? 'none' : 'translateY(-4px)',
                transition: `opacity ${DURATION} ${EASE}, transform ${DURATION} ${EASE}`,
              }
        }
      >
        <SectionStripContext value="off">{children}</SectionStripContext>
      </div>
    </div>
  )
}
