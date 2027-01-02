import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  RECORDER_DEFAULTS,
  type RecorderLevels,
  type RecorderState,
} from '../../../shared/recorder'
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
  going: null,
  problem: null,
  notice: null,
  options: RECORDER_DEFAULTS,
  usualFolder: '',
}

type Draw = (levels: RecorderLevels) => void

// Everything that draws the levels shares one listener: each listener of its own is another
// crossing between processes for the same numbers, and a mixer has a meter for every pair.
const drawing = new Set<Draw>()
let unsubscribe: (() => void) | null = null
function onLevels(draw: Draw): () => void {
  drawing.add(draw)
  unsubscribe ??= window.api.recorder.onLevels((next) => {
    for (const each of drawing) each(next)
  })
  return () => {
    drawing.delete(draw)
    if (drawing.size > 0) return
    unsubscribe?.()
    unsubscribe = null
  }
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
      // Nothing sounds any more, and who draws them next would begin with the last thing that did.
      if (next.phase === 'off') levels.current = null
      setState(next)
    })
    const offLevels = onLevels((next) => {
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
export function useLevels(levels: RefObject<RecorderLevels | null>, draw: Draw): void {
  const latest = useLatest(draw)
  useLayoutEffect(() => {
    if (levels.current) latest.current(levels.current)
    return onLevels((next) => latest.current(next))
  }, [levels, latest])
}
