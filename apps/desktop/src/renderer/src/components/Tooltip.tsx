import type React from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isReturningFocus } from './useFocusTrap'

// Themed hover tooltip, dropped in as a child of the trigger element. It follows the cursor
// (like a native title, but styled) and renders into a body-level portal so it never gets
// clipped by a scrolling panel and never looks detached from where the pointer actually is.
// Colours come from theme tokens on :root, which the portal inherits, so it tracks the
// light/dark theme automatically. `align`/`scope` are accepted for call-site compatibility
// but no longer affect placement now that the tooltip is cursor-anchored.
const WIDTH = 240
const OFFSET = 14
// A short pause before a hover tooltip appears, so it never flickers up while the
// pointer is just passing over a control — the same restraint as a native macOS help
// tag. Keyboard focus still surfaces it at once, where the wait would only get in the way.
const HOVER_DELAY = 400
const WARM_MS = 300
const FALLBACK_HEIGHT = 56
let warmUntil = 0

export function Tooltip({
  label,
  hint,
  hoverOnly = false,
  showIf,
  shown,
}: {
  label: string
  // An optional keyboard chord (e.g. "⌘O"), shown dimmed after the label so a control's
  // shortcut is discoverable on hover without a second visual style at every call site.
  hint?: string
  align?: 'center' | 'start' | 'end'
  scope?: 'default' | 'cover' | 'dot'
  // For an editable trigger (a metadata input): the focus reveal would pop the value
  // tooltip over the text the user is about to type, so opt out of it and stay a pure
  // hover hint. Hover (and Escape-to-dismiss) still work as usual.
  hoverOnly?: boolean
  // Asked when the pointer or focus arrives, never while rendering, so a trigger can measure
  // its own layout (is the text cut?) without every row paying for it up front.
  showIf?: () => boolean
  // Raised with no pointer or focus on the trigger, to confirm an action that just ended (a
  // link copied from its menu). It hangs under the trigger with its right edge on the
  // trigger's, so a button at the right edge of a dialog keeps it inside the dialog. The
  // trigger takes it down by emptying the label.
  shown?: boolean
}): React.JSX.Element {
  const markerRef = useRef<HTMLSpanElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number; flipX: boolean } | null>(null)
  const [height, setHeight] = useState(FALLBACK_HEIGHT)
  const [instant, setInstant] = useState(false)
  const id = useId()
  // The mount effect's own hide, so the document-level Escape below resets the same
  // closure state the trigger's listeners do instead of only clearing the position.
  const hideRef = useRef<() => void>(() => setPos(null))
  const revealRef = useRef<() => void>(() => {})
  const revealAtEndRef = useRef<() => void>(() => {})
  const focusHeldRef = useRef(false)
  const showIfRef = useRef(showIf)
  showIfRef.current = showIf
  const visible = pos !== null && label !== ''

  useEffect(() => {
    const trigger = markerRef.current?.parentElement
    if (!trigger) return
    // Hug the given point on whichever side has room: near the right/bottom edges the
    // tooltip flips via a transform so it stays next to the anchor instead of clamping.
    const showAt = (x: number, y: number): void => {
      const flipX = x + OFFSET + WIDTH > window.innerWidth
      setPos({ x, y, flipX })
    }
    // Once the tooltip is up it tracks the cursor live; before that, the first moves
    // only arm a timer, so a quick pass-through never flashes it. last holds the latest
    // point for the timer to read, so the tooltip opens where the cursor actually is.
    let shown = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let tracking = false
    const last = { x: 0, y: 0 }
    const clearTimer = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }
    // A pointer event can reach us with no coordinates (a synthesized enter, a pointer
    // type that reports none). Reading them blind put NaN into the style, which the
    // browser drops — stranding the tooltip at the viewport origin — so fall back to
    // the trigger's own box, the same anchor the keyboard path uses.
    const anchor = (): { x: number; y: number } => {
      const r = trigger.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.bottom }
    }
    const onMove = (e: PointerEvent): void => {
      const point =
        Number.isFinite(e.clientX) && Number.isFinite(e.clientY)
          ? { x: e.clientX, y: e.clientY }
          : anchor()
      last.x = point.x
      last.y = point.y
      if (shown) {
        showAt(point.x, point.y)
        return
      }
      if (Date.now() < warmUntil) {
        clearTimer()
        shown = true
        setInstant(true)
        showAt(point.x, point.y)
        return
      }
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null
          shown = true
          setInstant(false)
          showAt(last.x, last.y)
        }, HOVER_DELAY)
      }
    }
    // The cursor-tracking listeners cost what they cost times every tooltip on screen, and
    // the track list carries seven per row. Bound up front they were ~42 idle listeners a
    // row — ~21,000 across a 500-track crate — to serve a pointer that is only ever over one
    // row at a time. So the resting cost is this single pointerenter, and the tracking is
    // bound on the row the cursor actually reaches, then unbound when it leaves.
    const stopTracking = (): void => {
      if (!tracking) return
      tracking = false
      trigger.removeEventListener('pointermove', onMove)
      trigger.removeEventListener('pointerleave', onPointerLeave)
      trigger.removeEventListener('pointerdown', onLeave)
    }
    const onEnter = (e: PointerEvent): void => {
      if (showIfRef.current && !showIfRef.current()) return
      if (!tracking) {
        tracking = true
        trigger.addEventListener('pointermove', onMove)
        trigger.addEventListener('pointerleave', onPointerLeave)
        trigger.addEventListener('pointerdown', onLeave)
      }
      // Arm the delay from the entry point: a pointer that enters and holds perfectly still
      // fires no pointermove, and would otherwise never raise the tooltip at all.
      onMove(e)
    }
    const onLeave = (): void => {
      focusHeldRef.current = false
      clearTimer()
      shown = false
      stopTracking()
      setPos(null)
    }
    const onPointerLeave = (): void => {
      if (shown) warmUntil = Date.now() + WARM_MS
      onLeave()
    }
    // A click focuses the button it hit, which fires focusin just like a Tab would — but
    // the click's pointerdown already ran onLeave, so a plain focus reveal would re-open
    // the tooltip the click meant to dismiss and strand it over the control (djotas's
    // stuck "Regenerate filename" block). pointerdown lands right before that focusin, so
    // it flags the focus as mouse-originated; onFocus then skips the reveal, leaving it to
    // the hover path. A keyboard focus arrives with no preceding pointerdown, so it still
    // reveals. The flag self-clears on the next tick in case a pointerdown never focuses.
    let pointerFocus = false
    const onPointerDownFocus = (): void => {
      pointerFocus = true
      setTimeout(() => {
        pointerFocus = false
      }, 0)
    }
    // Keyboard users get the same hint: with no cursor to follow, anchor it to the
    // trigger's box, and let Escape dismiss it without moving focus (WCAG 1.4.13). Focus
    // skips the hover delay — the wait only earns its keep against an idle pointer.
    const reveal = (): void => {
      clearTimer()
      shown = true
      setInstant(true)
      const { x, y } = anchor()
      showAt(x, y)
    }
    const onFocus = (): void => {
      if (pointerFocus || isReturningFocus()) return
      // Kept down only by what the text measures now: the text may change while the focus
      // stays, and the reveal is owed once it does (below).
      if (showIfRef.current && !showIfRef.current()) {
        focusHeldRef.current = true
        return
      }
      reveal()
    }
    hideRef.current = onLeave
    revealRef.current = reveal
    revealAtEndRef.current = () => {
      clearTimer()
      shown = true
      setInstant(true)
      const r = trigger.getBoundingClientRect()
      setPos({ x: r.right + OFFSET, y: r.bottom, flipX: true })
    }
    trigger.addEventListener('pointerenter', onEnter)
    // An editable trigger opts out of the focus reveal (it would cover the text being
    // typed); the pointer listeners above still give it a normal hover hint.
    if (!hoverOnly) {
      trigger.addEventListener('pointerdown', onPointerDownFocus)
      trigger.addEventListener('focusin', onFocus)
      trigger.addEventListener('focusout', onLeave)
    }
    return () => {
      trigger.removeEventListener('pointerenter', onEnter)
      trigger.removeEventListener('pointerdown', onPointerDownFocus)
      trigger.removeEventListener('focusin', onFocus)
      trigger.removeEventListener('focusout', onLeave)
      stopTracking()
      clearTimer()
      // Close on the way out. The listeners are the only thing that ever HID the
      // tooltip, so a trigger that vanishes while it is up (its section folds, the
      // view switches, the button is swapped) left the portal stranded on screen —
      // a "Move the cut forward" hanging over the spectrogram, belonging to a
      // button that no longer exists.
      setPos(null)
    }
  }, [hoverOnly])

  useEffect(() => {
    if (shown) revealAtEndRef.current()
  }, [shown])

  // A trigger's text can change while it holds the focus (a select hands the focus back before
  // it draws the option just picked), and the focus asked about the text before the change.
  // Asked again once the new text is laid out, a hint that no longer applies goes down, and one
  // the focus held back for a whole text comes up for a cut one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: label is not read inside, but a new label is the trigger's new text, which is what has to be measured again.
  useLayoutEffect(() => {
    const showIf = showIfRef.current
    if (!showIf) return
    if (visible && !showIf()) {
      hideRef.current()
      focusHeldRef.current = !!markerRef.current?.parentElement?.contains(document.activeElement)
    } else if (!visible && focusHeldRef.current && showIf()) {
      focusHeldRef.current = false
      revealRef.current()
    }
  }, [visible, label])

  // While it shows, the hint is the description of the control it belongs to: a portal
  // tooltip is otherwise unreachable to a screen reader. It goes on the nearest interactive
  // element (the trigger itself or the button it sits in), and is skipped when that
  // control's name already says the same words, which VoiceOver would read twice.
  useEffect(() => {
    const trigger = markerRef.current?.parentElement
    if (!visible || !trigger) return
    const target =
      trigger.closest<HTMLElement>(
        'button, a[href], input, select, textarea, [role="button"], [role="option"], [role="menuitem"], [role="tab"]',
      ) ?? trigger
    if ((target.getAttribute('aria-label') ?? target.textContent?.trim()) === label) return
    const before = target.getAttribute('aria-describedby')
    target.setAttribute('aria-describedby', before ? `${before} ${id}` : id)
    // Only its own id goes: the control may have changed the rest while the hint was up.
    return () => {
      const rest = (target.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .filter((part) => part && part !== id)
        .join(' ')
      if (rest) target.setAttribute('aria-describedby', rest)
      else target.removeAttribute('aria-describedby')
    }
  }, [visible, id, label])

  // WCAG 1.4.13: Escape dismisses a showing hint wherever the focus is; a hovering user's
  // focus is rarely on the trigger. Bound only while visible, since the track list mounts
  // thousands of tooltips and only one is ever up.
  useEffect(() => {
    if (!visible) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') hideRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [visible])

  const flipY = pos !== null && pos.y + OFFSET + height > window.innerHeight

  return (
    <span ref={markerRef} className="hidden" aria-hidden="true">
      {visible &&
        pos &&
        createPortal(
          <TooltipBubble
            id={id}
            x={pos.x}
            y={pos.y}
            flipX={pos.flipX}
            flipY={flipY}
            instant={instant}
            hint={hint}
            onHeight={setHeight}
          >
            {label}
          </TooltipBubble>,
          document.body,
        )}
    </span>
  )
}

function TooltipBubble({
  id,
  x,
  y,
  flipX,
  flipY,
  instant,
  hint,
  onHeight,
  children,
}: {
  id: string
  x: number
  y: number
  flipX: boolean
  flipY: boolean
  instant: boolean
  hint?: string
  onHeight: (height: number) => void
  children: string
}): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null)
  const content = hint ? `${children} ${hint}` : children
  useLayoutEffect(() => {
    if (ref.current && content) onHeight(ref.current.offsetHeight)
  }, [onHeight, content])
  return (
    <span
      ref={ref}
      id={id}
      role="tooltip"
      data-instant={instant}
      style={{
        left: flipX ? x - OFFSET : x + OFFSET,
        top: flipY ? y - OFFSET : y + OFFSET,
        transform: `translate(${flipX ? '-100%' : '0'}, ${flipY ? '-100%' : '0'})`,
        maxWidth: WIDTH,
      }}
      className={`${instant ? '' : 'animate-overlay '}pointer-events-none fixed z-50 w-max rounded-md [overflow-wrap:anywhere] bg-[var(--color-panel-2)] px-2 py-1 text-left text-xs font-normal text-fg shadow-[var(--shadow-float)] ring-1 ring-[var(--color-line-strong)]`}
    >
      {children}
      {hint && <span className="ml-2 text-fg-dim">{hint}</span>}
    </span>
  )
}
