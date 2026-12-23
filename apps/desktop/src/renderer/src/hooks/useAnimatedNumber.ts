import { useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '../lib/motion'

// A number that eases to each new target instead of jumping. It restarts from the value on
// screen, never from the target it was heading to, so quick changes do not make it leap.
export function useAnimatedNumber(target: number, ms: number): number {
  const [shown, setShown] = useState(target)
  const shownRef = useRef(target)
  // Before paint, so when it jumps the old value never gets a frame of its own.
  useLayoutEffect(() => {
    const from = shownRef.current
    if (from === target) return
    const show = (value: number): void => {
      shownRef.current = value
      setShown(value)
    }
    if (ms === 0 || prefersReducedMotion()) {
      show(target)
      return
    }
    let start: number | null = null
    const step = (now: number): void => {
      start ??= now
      const t = Math.min(1, (now - start) / ms)
      show(t === 1 ? target : from + (target - from) * (1 - (1 - t) ** 3))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    let frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [target, ms])
  return shown
}
