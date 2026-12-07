import { useEffect, useState } from 'react'
import type { AwaitingState } from '../../../shared/types'

const NOTHING: AwaitingState = { tracks: 0, withCues: 0, paths: [] }

export function useRekordboxAwaiting(): AwaitingState {
  const [state, setState] = useState<AwaitingState>(NOTHING)

  useEffect(() => {
    let live = true
    let pushed = false
    void window.api.dj
      .rekordboxAwaiting()
      .then((s) => {
        if (live && !pushed) setState(s)
      })
      .catch((e: unknown) => {
        window.api.logError(
          `rekordbox awaiting: first read failed (${e instanceof Error ? e.message : String(e)})`,
        )
      })
    const off = window.api.dj.onRekordboxAwaitingChanged((s) => {
      pushed = true
      setState(s)
    })
    return () => {
      live = false
      off()
    }
  }, [])

  return state
}
