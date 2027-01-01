import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RecorderLevels, RecorderState } from '../../../shared/recorder'
import { useLatest } from './useLatest'

// Until main answers.
const UNKNOWN: RecorderState = {
  supported: false,
  phase: 'off',
  inputs: [],
  input: null,
  pair: 0,
  rate: 0,
  seconds: 0,
  clipped: false,
  recording: null,
  problem: null,
}

// The recorder lives in the main process, and this is what it says. The levels come 20 times a
// second, so they stay out of the state: what draws them takes them with useLevels.
export function useRecorder(): {
  state: RecorderState
  levels: RefObject<RecorderLevels | null>
} {
  const [state, setState] = useState(UNKNOWN)
  const levels = useRef<RecorderLevels | null>(null)
  useEffect(() => {
    let told = false
    const offState = window.api.recorder.onState((next) => {
      told = true
      setState(next)
    })
    const offLevels = window.api.recorder.onLevels((next) => {
      levels.current = next
    })
    void window.api.recorder.state().then((now) => {
      if (!told) setState(now)
    })
    return () => {
      told = true
      offState()
      offLevels()
    }
  }, [])
  return { state, levels }
}

// Draws the last levels and then each one that comes, straight to the page and without a render.
export function useLevels(
  levels: RefObject<RecorderLevels | null>,
  draw: (levels: RecorderLevels) => void,
): void {
  const latest = useLatest(draw)
  useLayoutEffect(() => {
    if (levels.current) latest.current(levels.current)
    return window.api.recorder.onLevels((next) => latest.current(next))
  }, [levels, latest])
}
