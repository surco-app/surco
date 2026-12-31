import { useCallback, useEffect, useRef, useState } from 'react'
import { useActionLine } from '../lib/actionLine'

// What failed in a section or a window, for it to be drawn there until the next try. It is read
// aloud from here, since that place has no live region of its own. A place that has left the
// screen meanwhile can say nothing, so the bar's line does.
export function useFailureHere(): {
  failure: string | null
  say: (text: string) => void
  clear: () => void
} {
  const line = useActionLine()
  const [failure, setFailure] = useState<string | null>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const say = useCallback(
    (text: string): void => {
      if (!here.current) {
        line.arrive({ text, tone: 'warn', testid: 'app-notice' })
        return
      }
      setFailure(text)
      line.announce(text)
    },
    [line],
  )
  const clear = useCallback(() => setFailure(null), [])
  return { failure, say, clear }
}
