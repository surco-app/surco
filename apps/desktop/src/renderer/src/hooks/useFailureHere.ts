import { useCallback, useEffect, useRef, useState } from 'react'
import { useActionLine } from '../lib/actionLine'

interface Failure {
  text: string
  // The words where it is drawn, when the place says part of the text already.
  short: string
}

const HERE = ''

// What failed in a section or a window, for it to be drawn there until the next try. It is read
// aloud from here, since that place has no live region of its own. A place that has left the
// screen meanwhile can say nothing, so the bar's line does. `of` is the track it speaks of, where one
// place shows a track after another: what failed on one goes with it, and arriving once another is
// there it goes to the line too.
export function useFailureHere(of?: string | null): {
  failure: string | null
  // Those of its rows, by their id.
  failures: Readonly<Record<string, Failure>>
  say: (text: string, row?: { id?: string; short: string }) => void
  clear: (rowId?: string) => void
} {
  const line = useActionLine()
  const [failures, setFailures] = useState<Record<string, Failure>>({})
  const here = useRef(true)
  const ofNow = useRef(of)
  ofNow.current = of
  // As it renders and not after: the next track never shows it, not even for a frame.
  const [shownOf, setShownOf] = useState(of)
  if (shownOf !== of) {
    setShownOf(of)
    setFailures({})
  }
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const say = useCallback(
    (
      text: string,
      { id = HERE, short }: { id?: string; short: string } = { short: text },
    ): void => {
      line.record({ text })
      if (!here.current || of !== ofNow.current) {
        line.arrive({ text, tone: 'warn', testid: 'app-notice' })
        return
      }
      setFailures((all) => ({ ...all, [id]: { text, short } }))
      line.announce(text)
    },
    [line, of],
  )
  const clear = useCallback(
    (id = HERE) =>
      setFailures((all) => {
        if (!(id in all)) return all
        const { [id]: _, ...rest } = all
        return rest
      }),
    [],
  )
  return { failure: failures[HERE]?.short ?? null, failures, say, clear }
}
