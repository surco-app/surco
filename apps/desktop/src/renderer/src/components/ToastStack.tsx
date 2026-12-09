import { Check, CircleAlert, CircleCheck, Copy, Crosshair, Flag, ListX, Tag, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useModalOpen } from '../lib/modalPresence'
import { coastDistance, releaseVelocity, type TrailPoint } from '../lib/momentum'
import { prefersReducedMotion } from '../lib/motion'
import type { Toast, ToastRow, ToastText } from '../lib/toastQueue'

// How long the copy button shows its "copied" check before reverting to the copy icon.
const COPIED_FEEDBACK_MS = 1500

// How long a dismissed card stays mounted for its leave animation — matches the CSS
// .animate-toast-leave duration, with the timer (not animationend) as the source of
// truth so a test environment that never fires animation events still drops the card.
const TOAST_LEAVE_MS = 200

const SWIPE_SETTLE_MS = 160
const SWIPE_CLOSE_SHARE = 0.4
const SWIPE_RESISTANCE = 0.2
const SWIPE_MIN_OPACITY = 0.4
const SWIPE_EXIT_GAP_PX = 24
const PILE_WIDTH_PX = 360
const PILE_MARGIN_PX = 12
const PILE_PEEK_PX = 7
const PILE_SHRINK = 0.05
const PILE_SHOWN = 3
const PILE_GAP_PX = 6
// Clicks fall through the gaps between spread cards, so the pointer leaves the pile on its way
// from one card to the next; the fold waits long enough for it to arrive.
const PILE_FOLD_DELAY_MS = 250
const PLAYER_CLEARANCE_PX = 8
const ROWS_SHOWN = 3

const ROW_ICONS = { list: ListX, cue: Flag, tag: Tag } satisfies Record<ToastRow['icon'], unknown>

type PileAnchor = { left: number; bottom: number; width: number; aligned?: 'start' }

// A section shrinking back into the editor no longer holds the pile: it goes home as the
// closing starts, the way it took its place as the opening started.
const MAXIMIZED = '[data-testid="section-maximized-overlay"]'
const MAXIMIZED_SECTION = `${MAXIMIZED}:not([data-leaving])`
export const LIFT_MOVED = 'surco:toast-lift-moved'

// A bar that comes and goes inside a section maximized over the window tells the pile, which
// does not watch everything drawn there: the cues arrive after the section has opened.
export function useLiftsToasts(): void {
  useEffect(() => {
    window.dispatchEvent(new Event(LIFT_MOVED))
    return () => {
      window.dispatchEvent(new Event(LIFT_MOVED))
    }
  }, [])
}

// The player slides in on a transform, so where it rests is read from the layout, not from
// where it is drawn mid-slide.
function restingOnPage(el: HTMLElement): { top: number; left: number; right: number } {
  const { left, right } = el.getBoundingClientRect()
  return { top: (el.offsetParent?.getBoundingClientRect().top ?? 0) + el.offsetTop, left, right }
}

// The maximized section grows out of its place in the editor on a transform, so where its bar
// rests is read from the layout, which the transform leaves alone. The section fills the
// window from its top left corner.
function restingIn(
  section: Element,
  el: HTMLElement,
): { top: number; left: number; right: number; bottom: number } {
  let top = 0
  let left = 0
  for (let at: Element | null = el; at && at !== section; at = (at as HTMLElement).offsetParent) {
    top += (at as HTMLElement).offsetTop
    left += (at as HTMLElement).offsetLeft
  }
  for (let up = el.parentElement; up && up !== section.parentElement; up = up.parentElement) {
    top -= up.scrollTop
    left -= up.scrollLeft
  }
  return { top, left, right: left + el.offsetWidth, bottom: top + el.offsetHeight }
}

// Where the pile stands: at the foot of the track list column, centred in it, so it never
// covers the playlists in the sidebar, and above the mini-player that opens at the foot of
// the same column. With no list column on screen it stands beside the source rail. A section
// maximized over the window hides that column, so there the pile starts at the section's own
// left margin with the capsule against the edge, and floats in the corner inside the section's
// own padding. In a tall window the bar at the section's foot ends well above that corner, so
// the pile climbs above the bar only when the bar reaches into the room the pile needs.
function usePileAnchor(
  watching: boolean,
  capsuleWidth: number,
  capsuleHeight: number,
): PileAnchor | undefined {
  const [anchor, setAnchor] = useState<PileAnchor>()
  useLayoutEffect(() => {
    if (!watching) return
    const rail = document.querySelector('[data-toast-anchor]')
    const resized =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => measure())
    let lifting: HTMLElement[] = []
    let scrolling: Element | null = null
    const measure = (): void => {
      const column = document.querySelector('[data-toast-lift-within]')?.getBoundingClientRect()
      // A maximized section covers the whole window, the player included, so only what is
      // drawn on it can stand under the pile.
      const section = document.querySelector(MAXIMIZED_SECTION)
      const lifts = [
        ...(section ?? document).querySelectorAll<HTMLElement>('[data-toast-lift]'),
      ].filter((el) => section || !el.closest(`${MAXIMIZED}[data-leaving]`))
      const inColumn = !section && column !== undefined && column.width > 0
      const width = inColumn
        ? Math.min(PILE_WIDTH_PX, Math.round(column.width) - 2 * PILE_MARGIN_PX)
        : PILE_WIDTH_PX
      const left = section
        ? Math.round(Number.parseFloat(getComputedStyle(section).paddingLeft)) || PILE_MARGIN_PX
        : inColumn
          ? Math.round(column.left + (column.width - width) / 2)
          : (rail ? Math.round(rail.getBoundingClientRect().right) : 0) + PILE_MARGIN_PX
      const aligned = section ? 'start' : undefined
      for (const el of lifting) if (!lifts.includes(el)) resized?.unobserve(el)
      for (const el of lifts) if (!lifting.includes(el)) resized?.observe(el)
      lifting = lifts
      // The section scrolls when its notes run past the window, and its bar with it.
      if (section !== scrolling) {
        scrolling?.removeEventListener('scroll', measure)
        section?.addEventListener('scroll', measure, { passive: true })
        scrolling = section
      }
      // A short capsule stands in the middle of the pile, so only the part it fills counts;
      // before it is measured the whole width does.
      const filled = capsuleWidth > 0 ? Math.min(capsuleWidth, width) : width
      const from = aligned ? left : left + (width - filled) / 2
      const foot = section
        ? Math.round(Number.parseFloat(getComputedStyle(section).paddingBottom)) || PILE_MARGIN_PX
        : PILE_MARGIN_PX
      // The room a pile needs in the corner: the notice in front with the edges of two tucked
      // behind it, reserved even with one notice so a second arriving does not throw the pile
      // from the corner to the bar. Spread under the pointer it may cover the bar for as long
      // as the pointer stays on it.
      const room = capsuleHeight + (PILE_SHOWN - 1) * PILE_PEEK_PX
      const roomTop = window.innerHeight - foot - room - PLAYER_CLEARANCE_PX
      let restsAt = Number.POSITIVE_INFINITY
      for (const lift of lifts) {
        const inSection = section ? restingIn(section, lift) : undefined
        const box = inSection ?? restingOnPage(lift)
        if (box.left >= from + filled || box.right <= from) continue
        // The player always lies along the foot of its column; a section's bar ends wherever
        // its content does, far above the corner in a tall window.
        if (inSection && inSection.bottom <= roomTop) continue
        restsAt = Math.min(restsAt, box.top)
      }
      // With nothing under it, or a bar scrolled out below the window, the pile stays down.
      const bottom = Math.max(foot, Math.round(window.innerHeight - restsAt) + PLAYER_CLEARANCE_PX)
      setAnchor((was) =>
        was?.left === left &&
        was.bottom === bottom &&
        was.width === width &&
        was.aligned === aligned
          ? was
          : { left, bottom, width, aligned },
      )
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener(LIFT_MOVED, measure)
    if (rail) resized?.observe(rail)
    // Changing source mounts the list column again, so the parent is watched too and the
    // watch moves to whichever column is there now, or a player opened in it goes unseen.
    let watched: Element | null | undefined
    let neighbours: Element[] = []
    const follow = (): void => {
      const now = document.querySelector('[data-toast-lift-within]')
      if (now === watched) return
      mounted.disconnect()
      for (const el of neighbours)
        if (el !== rail && !lifting.includes(el as HTMLElement)) resized?.unobserve(el)
      neighbours = []
      watched = now
      // With no column on screen the whole page is watched for it to arrive; the empty screen
      // changes little, and the narrow watch below takes over once the column is there.
      if (!now) {
        mounted.observe(document.body, { childList: true, subtree: true })
        return
      }
      mounted.observe(now, { childList: true })
      if (now.parentElement) mounted.observe(now.parentElement, { childList: true })
      // Resizing the sidebar moves the column without resizing it, so its neighbours are
      // watched as well as the column itself.
      neighbours = [...(now.parentElement?.children ?? [now])]
      for (const el of neighbours) resized?.observe(el)
    }
    // With no column the whole page is watched, and it changes many times a second during
    // analysis; the layout is read once a frame, not on every change. Inside a column the
    // changes are few and the pile must move at once, even in a window drawing no frames.
    let frame = 0
    const mounted = new MutationObserver(() => {
      follow()
      if (watched) return measure()
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    })
    follow()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', measure)
      window.removeEventListener(LIFT_MOVED, measure)
      scrolling?.removeEventListener('scroll', measure)
      resized?.disconnect()
      mounted.disconnect()
    }
  }, [watching, capsuleWidth, capsuleHeight])
  return anchor
}

// The single home for every transient notification: notices, failures, update prompts and
// new-track prompts. They pile up at the foot of the track list column, newest in front, so
// a status line and an action prompt coexist instead of fighting over a corner. Each card auto-dismisses if it
// carries a duration; prompts and failures stay until acted on.
export function ToastStack({
  toasts,
  onExpire,
  onClose,
}: {
  toasts: Toast[]
  // Bookkeeping removal for the auto-dismiss timer (no side effects).
  onExpire: (id: string) => void
  // The user clicked ✕ — remove the card and run the toast's own onDismiss.
  onClose: (id: string) => void
}): React.JSX.Element {
  const modalOpen = useModalOpen()
  // Dismissed cards linger briefly in a leaving state so the exit can animate — an
  // instant unmount reads as a rendering glitch now that toasts expire on their own.
  // A keyed re-push (the new-tracks count updating in place) swaps ids in the queue,
  // so a fresh card's key evicts its leaving twin at once and takes over the same
  // React key: the card stays mounted, only its text and countdown restart, so a
  // count update never flashes two cards nor replays the entrance.
  const [cards, setCards] = useState<{ toast: Toast; leaving: boolean }[]>([])
  useEffect(() => {
    setCards((prev) => {
      const live = new Map(toasts.map((t) => [t.id, t]))
      const liveKeys = new Set(toasts.map((t) => t.key).filter(Boolean))
      const kept = prev
        .filter((c) => live.has(c.toast.id) || !(c.toast.key && liveKeys.has(c.toast.key)))
        .map((c) => {
          const now = live.get(c.toast.id)
          return now ? { toast: now, leaving: false } : c.leaving ? c : { ...c, leaving: true }
        })
      const known = new Set(prev.map((c) => c.toast.id))
      const added = toasts
        .filter((t) => !known.has(t.id))
        .map((t) => ({ toast: t, leaving: false }))
      return [...kept, ...added]
    })
  }, [toasts])
  // One drop timer per leaving card; the map keeps a re-render from re-arming a timer
  // that is already counting, and unmount clears whatever is still pending.
  const dropTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    for (const c of cards) {
      if (!c.leaving || dropTimers.current.has(c.toast.id)) continue
      const id = c.toast.id
      dropTimers.current.set(
        id,
        setTimeout(() => {
          dropTimers.current.delete(id)
          setCards((prev) => prev.filter((x) => x.toast.id !== id))
        }, TOAST_LEAVE_MS),
      )
    }
  }, [cards])
  useEffect(() => {
    const timers = dropTimers.current
    return () => {
      for (const handle of timers.values()) clearTimeout(handle)
    }
  }, [])
  const swipeTailRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const swallowingSwipeTail = useRef(false)
  const waitOutSwipeTail = (): void => {
    swallowingSwipeTail.current = true
    clearTimeout(swipeTailRef.current)
    swipeTailRef.current = setTimeout(() => {
      swallowingSwipeTail.current = false
    }, SWIPE_SETTLE_MS)
  }
  useEffect(() => () => clearTimeout(swipeTailRef.current), [])
  // Hovering the pile or tabbing into it spreads it into a list, so every notice can be read
  // and reached; left alone it folds back to the newest one with the older ones peeking.
  const [spread, setSpread] = useState(false)
  const foldTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(foldTimer.current), [])
  const slots = useRef(new Map<string, HTMLDivElement>())
  const [heights, setHeights] = useState<Record<string, number>>({})
  const [widths, setWidths] = useState<Record<string, number>>({})
  useLayoutEffect(() => {
    for (const key of placed.current.keys()) if (!slots.current.has(key)) placed.current.delete(key)
    const next: Record<string, number> = {}
    const across: Record<string, number> = {}
    for (const [key, slot] of slots.current) {
      const card = slot.firstElementChild as HTMLElement | null
      next[key] = card?.offsetHeight ?? 0
      if (!slot.hasAttribute('data-behind')) across[key] = card?.offsetWidth ?? 0
    }
    const keep = (was: Record<string, number>, now: Record<string, number>) => {
      const keys = Object.keys(now)
      const same = keys.length === Object.keys(was).length && keys.every((k) => was[k] === now[k])
      return same ? was : now
    }
    setHeights((was) => keep(was, next))
    setWidths((was) => keep(was, across))
  })
  const placed = useRef(new Map<string, React.CSSProperties>())
  const shown = [...cards].reverse()
  const standing = shown.filter(({ toast, leaving }) => !leaving && !(modalOpen && !toast.action))
  const keyOf = (toast: Toast): string => toast.key ?? toast.id
  const frontHeight = standing[0] ? (heights[keyOf(standing[0].toast)] ?? 0) : 0
  const frontWidth = standing[0] ? (widths[keyOf(standing[0].toast)] ?? 0) : 0
  const anchor = usePileAnchor(toasts.length > 0, frontWidth, frontHeight)
  const listHeight = standing.reduce(
    (sum, { toast }, i) => sum + (heights[keyOf(toast)] ?? 0) + (i > 0 ? PILE_GAP_PX : 0),
    0,
  )
  const pileHeight = spread
    ? listHeight
    : frontHeight + Math.min(Math.max(standing.length - 1, 0), PILE_SHOWN - 1) * PILE_PEEK_PX
  let climbed = 0
  // The container renders even when empty: a live region must exist BEFORE content
  // arrives or screen readers miss the first toast. Empty it has zero height, so the
  // fixed corner div never intercepts a click.
  return (
    // data-above-modals keeps the pile live while a dialog makes the rest of the app
    // inert: a toast's action (Undo) has to stay pressable with a modal open.
    // biome-ignore lint/a11y/noStaticElementInteractions: the pile spreads for the pointer and for keyboard focus alike, and every control in it is a real button.
    <div
      aria-live="polite"
      data-above-modals
      data-testid="toast-pile"
      data-spread={spread || undefined}
      data-aligned={anchor?.aligned}
      style={{
        left: anchor?.left ?? PILE_MARGIN_PX,
        bottom: anchor?.bottom ?? PILE_MARGIN_PX,
        width: anchor?.width ?? PILE_WIDTH_PX,
        height: pileHeight,
        pointerEvents: 'none',
      }}
      className="group fixed z-50 transition-[bottom,height] duration-200 ease-standard motion-reduce:transition-none"
      onPointerEnter={() => {
        clearTimeout(foldTimer.current)
        setSpread(true)
      }}
      onPointerLeave={() => {
        clearTimeout(foldTimer.current)
        foldTimer.current = setTimeout(() => setSpread(false), PILE_FOLD_DELAY_MS)
      }}
      onFocus={() => {
        clearTimeout(foldTimer.current)
        setSpread(true)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSpread(false)
      }}
      onWheelCapture={(e) => {
        if (!swallowingSwipeTail.current || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
        e.stopPropagation()
        waitOutSwipeTail()
      }}
    >
      {shown.map(({ toast, leaving }) => {
        const key = keyOf(toast)
        const stepAside = modalOpen && !toast.action && !leaving
        const at = standing.findIndex((c) => keyOf(c.toast) === key)
        const behind = at > 0 && !spread
        let place = placed.current.get(key)
        if (at >= 0) {
          const depth = Math.min(at, PILE_SHOWN - 1)
          const rise = spread ? climbed : depth * PILE_PEEK_PX
          place = {
            transform: `translateY(${-rise}px) scale(${spread ? 1 : 1 - depth * PILE_SHRINK})`,
            opacity: spread || at < PILE_SHOWN ? undefined : 0,
            height: behind ? frontHeight : undefined,
            width: behind && frontWidth > 0 ? frontWidth : undefined,
            zIndex: shown.length - at,
          }
          placed.current.set(key, place)
          climbed += (heights[key] ?? 0) + PILE_GAP_PX
        }
        return (
          // Every card stands on the same spot and is moved by transform, so the older ones
          // tuck behind the newest instead of pushing the pile taller. One behind borrows the
          // front card's height and shows only its top edge.
          <div
            key={key}
            ref={(el) => {
              if (el) slots.current.set(key, el)
              else slots.current.delete(key)
            }}
            data-testid="toast-slot"
            data-behind={behind || undefined}
            data-leaving={leaving || undefined}
            aria-hidden={stepAside || undefined}
            inert={behind || undefined}
            style={{ ...place, ...(stepAside ? { visibility: 'hidden' } : null) }}
            className={`absolute inset-x-0 bottom-0 mx-auto w-full origin-bottom group-data-[aligned=start]:ml-0 rounded-[22px] transition-[transform,opacity,height,width] duration-200 ease-standard motion-reduce:transition-none ${
              behind ? 'overflow-hidden' : ''
            }`}
          >
            <ToastCard
              toast={toast}
              leaving={leaving}
              behind={behind}
              held={(modalOpen && !toast.action) || spread}
              onExpire={onExpire}
              onClose={onClose}
              onSwipeClose={waitOutSwipeTail}
            />
          </div>
        )
      })}
    </div>
  )
}

function ToastCard({
  toast,
  leaving,
  behind,
  held,
  onExpire,
  onClose,
  onSwipeClose,
}: {
  toast: Toast
  // The card has left the queue and is playing its exit — inert while it fades.
  leaving: boolean
  // Tucked behind the newest notice: only its top edge shows, so what it says is hidden.
  behind: boolean
  held: boolean
  onExpire: (id: string) => void
  onClose: (id: string) => void
  onSwipeClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const text = (value: ToastText): string =>
    typeof value === 'string' ? value : tr(value.key, value.values)
  const message = text(toast.message)
  const [copied, setCopied] = useState(false)
  const [unfolded, setUnfolded] = useState(false)
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(copiedTimer.current), [])

  const onCopy = () => {
    void window.api.copyText(toast.copyText ? text(toast.copyText) : message)
    setCopied(true)
    clearTimeout(copiedTimer.current)
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS)
  }

  // WCAG 2.2.1: the clock stops while the pointer rests on the card or the focus is inside
  // it, so a slow reader or a keyboard user heading for the action never loses the toast.
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const paused = hovered || focused || held
  const remaining = useRef(toast.duration ?? 0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a keyed re-push keeps this card mounted under a new id, and that new id is a fresh deadline, so the clock must restart on it.
  useEffect(() => {
    remaining.current = toast.duration ?? 0
  }, [toast.id, toast.duration])

  // A duration arms a one-shot timer for whatever time is left; re-running only when the id
  // or the pause changes keeps a re-render (e.g. a language switch) from restarting the
  // countdown of an already-aged toast. A leaving card is already dismissed, so it must not
  // re-arm and expire a second time.
  useEffect(() => {
    if (!toast.duration || leaving || paused) return
    const started = Date.now()
    const handle = setTimeout(() => onExpire(toast.id), remaining.current)
    return () => {
      clearTimeout(handle)
      remaining.current -= Date.now() - started
    }
  }, [toast.id, toast.duration, leaving, paused, onExpire])

  const cardRef = useRef<HTMLDivElement>(null)
  const [swipe, setSwipe] = useState({ x: 0, opacity: 1 })
  const [tracking, setTracking] = useState(false)
  const [exitTo, setExitTo] = useState<number>()
  const swipeRef = useRef(0)
  const trailRef = useRef<TrailPoint[]>([])
  const flingRef = useRef(0)
  const settleRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(settleRef.current), [])
  useEffect(() => {
    if (leaving) clearTimeout(settleRef.current)
  }, [leaving])
  const swipedId = useRef(toast.id)
  useEffect(() => {
    if (swipedId.current === toast.id) return
    swipedId.current = toast.id
    clearTimeout(settleRef.current)
    swipeRef.current = 0
    trailRef.current = []
    setSwipe({ x: 0, opacity: 1 })
    setTracking(false)
    setExitTo(undefined)
    setUnfolded(false)
  }, [toast.id])
  const moveSwipe = (px: number): void => {
    swipeRef.current = px
    const width = cardRef.current?.offsetWidth ?? 0
    setSwipe({
      x: px < 0 ? px * SWIPE_RESISTANCE : px,
      opacity: px > 0 && width > 0 ? 1 - (1 - SWIPE_MIN_OPACITY) * Math.min(px / width, 1) : 1,
    })
  }
  const closeBySwipe = (width: number): void => {
    setTracking(false)
    trailRef.current = []
    if (!prefersReducedMotion()) setExitTo(width + SWIPE_EXIT_GAP_PX)
    onSwipeClose()
    onClose(toast.id)
  }
  const onSwipeWheel = (e: React.WheelEvent): void => {
    if (leaving || exitTo !== undefined || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    setTracking(true)
    moveSwipe(swipeRef.current - e.deltaX)
    const now = performance.now()
    trailRef.current.push({ at: swipeRef.current, t: now })
    flingRef.current = releaseVelocity(trailRef.current, now)
    clearTimeout(settleRef.current)
    const width = cardRef.current?.offsetWidth ?? 0
    if (width > 0 && swipeRef.current >= width * SWIPE_CLOSE_SHARE) {
      closeBySwipe(width)
      return
    }
    settleRef.current = setTimeout(() => {
      if (swipeRef.current + coastDistance(flingRef.current) >= width * SWIPE_CLOSE_SHARE) {
        closeBySwipe(width)
        return
      }
      setTracking(false)
      trailRef.current = []
      moveSwipe(0)
    }, SWIPE_SETTLE_MS)
  }

  const danger = toast.tone === 'danger'
  // A notice that leaves on its own needs no ✕ when closing it would only do what waiting
  // does; the swipe still takes it away. The ✕ stays where it is an answer of its own, like
  // the session offer, whose ✕ declines for good while its timer only hides it.
  const closable = !toast.duration || toast.onDismiss !== toast.onExpire
  const closeButton = (
    <button
      type="button"
      data-testid={toast.testid ? `${toast.testid}-dismiss` : undefined}
      aria-label={tr('common.close')}
      onClick={() => onClose(toast.id)}
      className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-fg-muted after:absolute after:-inset-1 after:content-[''] hover:bg-[var(--color-hover)] hover:text-fg"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  )
  const rows = toast.rows ?? []
  // Single-line toasts read best vertically centred; only a long, scrollable error message
  // (no action, danger tone) pins to the top so its ✕ stays reachable as the body grows.
  const align = danger && !toast.action ? 'items-start' : 'items-center'
  return (
    // No status/alert role here: the stack container is the one live region, and a role on
    // the card nested a second one inside it, so every toast was read twice.
    <div
      ref={cardRef}
      aria-hidden={leaving || undefined}
      data-testid={toast.testid}
      onWheel={onSwipeWheel}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false)
      }}
      style={{
        transform:
          exitTo !== undefined
            ? `translateX(${exitTo}px)`
            : swipe.x !== 0
              ? `translateX(${swipe.x}px)`
              : undefined,
        opacity: exitTo !== undefined ? 0 : swipe.opacity < 1 ? swipe.opacity : undefined,
        pointerEvents: leaving ? 'none' : 'auto',
        transition: tracking
          ? 'none'
          : exitTo !== undefined
            ? 'transform var(--duration-state) var(--ease-standard), opacity var(--duration-state) var(--ease-standard)'
            : 'transform var(--duration-fast) var(--ease-standard), opacity var(--duration-fast) var(--ease-standard)',
      }}
      className={`${leaving ? (exitTo === undefined ? 'animate-toast-leave' : '') : 'animate-toast-in'} ${behind ? '[&>*]:opacity-0' : ''} toast-material relative flex overflow-hidden rounded-[22px] text-section ${rows.length > 0 ? 'w-full flex-col px-3.5 py-2' : `mx-auto w-fit max-w-full group-data-[aligned=start]:ml-0 ${align} min-h-11 gap-2.5 py-1.5 pl-3.5 pr-2`}`}
    >
      {rows.length > 0 ? (
        <>
          {message && (
            <div className="flex items-center gap-1.5">
              <CircleCheck className="h-3.5 w-3.5 shrink-0 text-good" aria-hidden="true" />
              <span
                data-testid={toast.testid ? `${toast.testid}-message` : undefined}
                className="min-w-0 flex-1 break-words py-0.5 font-medium text-fg"
              >
                {message}
              </span>
              {closable && closeButton}
            </div>
          )}
          <ul
            className={`flex flex-col gap-1 py-1 ${message ? 'mr-2 border-t border-[var(--color-line)]' : ''}`}
          >
            {rows.slice(0, unfolded ? rows.length : ROWS_SHOWN).map((row, i) => {
              const Icon = ROW_ICONS[row.icon]
              return (
                <li
                  key={`${row.title}-${row.sub}`}
                  data-testid={toast.testid ? `${toast.testid}-row` : undefined}
                  className="flex items-start gap-1.5"
                >
                  <Icon
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${row.tone === 'warn' ? 'text-warn' : 'text-fg-faint'}`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-xs text-fg">{row.title}</p>
                    <p className="line-clamp-2 break-words text-label text-fg-faint">{row.sub}</p>
                  </div>
                  {row.action && (
                    <button
                      type="button"
                      aria-label={text(row.action.label)}
                      onClick={row.action.onAction}
                      className="press relative flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-accent after:absolute after:-inset-1.5 after:content-[''] hover:bg-[var(--color-hover)]"
                    >
                      <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {!message && i === 0 && closable && closeButton}
                </li>
              )
            })}
          </ul>
          {!unfolded && rows.length > ROWS_SHOWN && (
            <button
              type="button"
              onClick={() => setUnfolded(true)}
              className="press mb-1 self-start rounded-md px-1.5 py-0.5 text-xs font-semibold text-accent hover:bg-[var(--color-hover)]"
            >
              {tr('common.more', { count: rows.length - ROWS_SHOWN })}
            </button>
          )}
        </>
      ) : (
        <>
          {danger && (
            <CircleAlert
              className={`${align === 'items-start' ? 'mt-0.5 ' : ''}h-4 w-4 shrink-0 text-danger`}
              aria-hidden="true"
            />
          )}
          {toast.done && (
            <Check
              data-testid="toast-done"
              className="h-4 w-4 shrink-0 text-good"
              strokeWidth={2.6}
              aria-hidden="true"
            />
          )}
          <span
            data-testid={toast.testid ? `${toast.testid}-message` : undefined}
            className="max-h-[40vh] min-w-0 flex-1 overflow-y-auto whitespace-pre-line break-words py-0.5 font-medium text-fg"
          >
            {message}
          </span>
          {toast.action && (
            <button
              type="button"
              data-testid={toast.testid ? `${toast.testid}-action` : undefined}
              onClick={toast.action.onAction}
              className="press h-8 shrink-0 rounded-full bg-accent px-3 font-semibold text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)]"
            >
              {text(toast.action.label)}
            </button>
          )}
          {danger && (
            <button
              type="button"
              data-testid={toast.testid ? `${toast.testid}-copy` : undefined}
              aria-label={tr('common.copy')}
              onClick={onCopy}
              className="press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-fg-muted after:absolute after:-inset-1 after:content-[''] hover:bg-[var(--color-hover)] hover:text-fg"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-good" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          {closable && closeButton}
        </>
      )}
    </div>
  )
}
