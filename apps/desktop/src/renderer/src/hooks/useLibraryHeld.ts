import { useEffect, useRef } from 'react'
import { hasFormatEquivalent } from '../../../shared/format'
import { keepsOwnFormat } from '../../../shared/trackOrigin'
import type { LibraryHold } from '../../../shared/types'
import type { TrackItem } from '../types'
import { useStableCallback } from './useStableCallback'
import { useWindowFocus } from './useWindowFocus'

// Paths per library:holds call: main reads each library once for a burst, and a crate of
// thousands still answers in pieces instead of one call holding the rows back.
const BATCH = 200

const whenIdle = (run: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run)
  else setTimeout(run, 0)
}

// Asks main whether a DJ program or Music uses each loose row's file, so the row can wear
// the library button before the DJ presses it. Rows a program or Music listed already say
// so, and a file with no format of its own converts as a loose one whatever the answer.
// Each path is asked once, in batches when the renderer is idle; until its answer lands the
// row is loose, and main still checks at conversion. Back in the window every row is asked
// again, since the DJ may have added a file to a program meanwhile. A read that fails leaves
// its rows unanswered until then.
export function useLibraryHeld({
  tracks,
  askMusic,
  onHolds,
}: {
  tracks: readonly TrackItem[]
  // Read when each batch is sent: Music is asked under the same word the job would carry.
  askMusic: () => boolean
  onHolds: (holds: Map<string, LibraryHold>) => void
}): void {
  const asked = useRef(new Set<string>())
  const running = useRef(false)
  const tracksRef = useRef(tracks)
  tracksRef.current = tracks

  const pump = useStableCallback((): void => {
    if (running.current) return
    const paths = [
      ...new Set(
        tracksRef.current
          .filter(
            (t) =>
              !keepsOwnFormat(t) &&
              hasFormatEquivalent(t.inputPath) &&
              !asked.current.has(t.inputPath),
          )
          .map((t) => t.inputPath),
      ),
    ].slice(0, BATCH)
    if (paths.length === 0) return
    running.current = true
    for (const path of paths) asked.current.add(path)
    whenIdle(() => {
      window.api
        .libraryHolds(paths, askMusic())
        .then(
          (holds) => onHolds(new Map(paths.map((path, i) => [path, holds[i]]))),
          () => {},
        )
        .finally(() => {
          running.current = false
          pump()
        })
    })
  })

  useEffect(() => {
    if (tracks.length > 0) pump()
  }, [tracks, pump])

  useWindowFocus((focused) => {
    if (!focused) return
    asked.current.clear()
    pump()
  })
}
