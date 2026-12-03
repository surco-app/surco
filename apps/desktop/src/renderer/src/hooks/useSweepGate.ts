import { useCallback, useEffect, useRef, useState } from 'react'
import { createFocusGate } from '../lib/focusGate'
import { useWindowFocus } from './useWindowFocus'

const DJ_APP_POLL_MS = 10_000

// Background sweeps pause while the window is hidden AND a DJ program is running, so the
// CPU-heavy work never competes with a set in progress; a hidden window with no DJ app
// open keeps sweeping. The poll only runs while unfocused.
export function useSweepGate(): { wait: () => Promise<void>; sweepOpen: boolean } {
  const gate = useRef(createFocusGate()).current
  const [focused, setFocused] = useState(true)
  const [djAppOpen, setDjAppOpen] = useState(false)
  useWindowFocus(setFocused)
  useEffect(() => {
    if (focused) {
      setDjAppOpen(false)
      return
    }
    let cancelled = false
    const ask = (): void => {
      void window.api.djAppRunning().then((open) => {
        if (!cancelled) setDjAppOpen(open)
      })
    }
    ask()
    const timer = setInterval(ask, DJ_APP_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [focused])
  const wait = useCallback(() => gate.wait(), [gate])
  const sweepOpen = focused || !djAppOpen
  useEffect(() => {
    gate.set(sweepOpen)
  }, [gate, sweepOpen])
  return { wait, sweepOpen }
}
