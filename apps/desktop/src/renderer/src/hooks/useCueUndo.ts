import { useLayoutEffect } from 'react'
import { type CueUndo, openCueUndo } from '../lib/cueUndo'

let opened: CueUndo | null = null
let unfolded = false
let shown = 0

// The section too mounts anew, on going full screen and back, in one commit. The track is still
// the one the DJ opened, so its undo is kept outside and let go once no section is left on it.
// Folded there is no editor, so unfolding it opens it again.
export function useCueUndo(contentId: string, open: boolean): CueUndo {
  if (opened?.contentId !== contentId || unfolded !== open) {
    opened = openCueUndo(contentId)
    unfolded = open
  }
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
