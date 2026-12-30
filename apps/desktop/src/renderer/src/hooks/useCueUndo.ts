import { useLayoutEffect } from 'react'
import { type CueUndo, openCueUndo } from '../lib/cueUndo'

let opened: CueUndo | null = null
let shown = 0

// The section too mounts anew, on going full screen and back, in one commit. The track is still
// the one the DJ opened, so its undo is kept outside and let go once no section is left on it.
export function useCueUndo(contentId: string): CueUndo {
  if (opened?.contentId !== contentId) opened = openCueUndo(contentId)
  useLayoutEffect(() => {
    shown++
    return () => {
      shown--
      queueMicrotask(() => {
        if (shown === 0) opened = null
      })
    }
  }, [])
  return opened
}
