import { useRef } from 'react'

// The handle's length along its track for each fader, as index.css draws it (the thumb rules of
// .mix-range); a test holds the two together.
export const THUMB_PX = { tempo: 10, channel: 12, cross: 10 }

// A finger or a worn mouse lands a little off the handle and still means to take it.
const GRAB_SLOP_PX = 6

// A native range jumps to wherever its track is pressed, and a drag recentres the handle under
// the pointer: on a mixer that is a volume or tempo jump mid-mix. Here the handle is taken only
// where it is, and then follows how far the pointer travels from where it was taken. Keys,
// double-click and the input's own value stay the input's.
export function useGrabbedRange({
  min,
  max,
  step = 1,
  thumbPx,
  axis,
  flip = false,
  onValue,
}: {
  min: number
  max: number
  step?: number
  thumbPx: number
  axis: 'x' | 'y'
  // The value grows toward the top (or left) of the track instead of away from it.
  flip?: boolean
  onValue: (value: number) => void
}) {
  const held = useRef<{ id: number; offset: number; sent: number | null } | null>(null)
  const coord = (e: React.PointerEvent<HTMLInputElement>) => (axis === 'x' ? e.clientX : e.clientY)
  const span = (el: HTMLInputElement) => {
    const rect = el.getBoundingClientRect()
    return axis === 'x'
      ? { start: rect.left, length: rect.width }
      : { start: rect.top, length: rect.height }
  }
  const centreOf = (el: HTMLInputElement) => {
    const { start, length } = span(el)
    const share = (Number(el.value) - min) / (max - min)
    return start + thumbPx / 2 + (flip ? 1 - share : share) * (length - thumbPx)
  }
  return {
    onPointerDown: (e: React.PointerEvent<HTMLInputElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      const el = e.currentTarget
      el.focus({ preventScroll: true })
      const offset = coord(e) - centreOf(el)
      if (Math.abs(offset) > thumbPx / 2 + GRAB_SLOP_PX) return
      el.setPointerCapture(e.pointerId)
      held.current = { id: e.pointerId, offset, sent: null }
    },
    onPointerMove: (e: React.PointerEvent<HTMLInputElement>) => {
      const grab = held.current
      if (!grab || grab.id !== e.pointerId) return
      // The button went up where this input could not hear it: the handle is let go.
      if (e.buttons === 0) {
        held.current = null
        return
      }
      const { start, length } = span(e.currentTarget)
      const travel = Math.max(length - thumbPx, 1)
      const share = Math.min(
        Math.max((coord(e) - grab.offset - start - thumbPx / 2) / travel, 0),
        1,
      )
      const raw = min + (flip ? 1 - share : share) * (max - min)
      const value = Math.min(Math.max(min + Math.round((raw - min) / step) * step, min), max)
      if (value === grab.sent) return
      grab.sent = value
      onValue(value)
    },
    onPointerUp: (e: React.PointerEvent<HTMLInputElement>) => {
      if (held.current?.id !== e.pointerId) return
      held.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
    },
    onPointerCancel: (e: React.PointerEvent<HTMLInputElement>) => {
      if (held.current?.id === e.pointerId) held.current = null
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLInputElement>) => {
      if (held.current?.id === e.pointerId) held.current = null
    },
  }
}
