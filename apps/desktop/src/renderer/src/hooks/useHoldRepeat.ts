import type React from 'react'
import { useEffect, useRef } from 'react'
import { repeatDelayMs } from '../lib/gridDrag'

export function useHoldRepeat(
  step: (shiftKey: boolean) => void,
  disabled = false,
): {
  onMouseDown: (e: React.MouseEvent) => void
  onMouseUp: () => void
  onMouseLeave: () => void
  onClick: (e: React.MouseEvent) => void
} {
  const latest = useRef(step)
  latest.current = step
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stop = useRef(() => {})
  stop.current = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    window.removeEventListener('mouseup', onWindowStop)
    window.removeEventListener('blur', onWindowStop)
  }
  const onWindowStop = useRef(() => stop.current()).current

  useEffect(() => () => stop.current(), [])
  // A button disabled under the pointer may never get its mouseup.
  useEffect(() => {
    if (disabled) stop.current()
  }, [disabled])

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return
    stop.current()
    const shiftKey = e.shiftKey
    latest.current(shiftKey)
    // A mouse release outside the button never reaches it, and a lost window never sends one.
    window.addEventListener('mouseup', onWindowStop)
    window.addEventListener('blur', onWindowStop)
    const schedule = (heldMs: number) => {
      const delay = repeatDelayMs(heldMs)
      timer.current = setTimeout(() => {
        latest.current(shiftKey)
        schedule(heldMs + delay)
      }, delay)
    }
    schedule(0)
  }

  return {
    onMouseDown,
    onMouseUp: () => stop.current(),
    onMouseLeave: () => stop.current(),
    // The press already stepped on mousedown; only a keyboard activation arrives with no click count.
    onClick: (e) => {
      if (e.detail === 0) latest.current(e.shiftKey)
    },
  }
}
