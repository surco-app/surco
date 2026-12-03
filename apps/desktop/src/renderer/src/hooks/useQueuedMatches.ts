import { useMemo, useState } from 'react'
import type { RekordboxQueueState } from '../../../shared/types'
import { type QueuedMatch, queuedMatchesOf } from '../lib/matchingPartners'

const NONE: QueuedMatch[] = []

const same = (x: QueuedMatch, y: QueuedMatch): boolean =>
  x.action === y.action && x.pair[0] === y.pair[0] && x.pair[1] === y.pair[1]

// The Matching steps waiting in rekordbox's queue. The queue tells it has written one before
// rekordbox's pairs are read again, so a step that leaves it stays until that read lands:
// otherwise a waiting partner would vanish and come back, and an unpaired one flash back in.
export function useQueuedMatches(state: RekordboxQueueState, readAt: number): QueuedMatch[] {
  const waiting = useMemo(() => queuedMatchesOf(state), [state])
  const [last, setLast] = useState(waiting)
  const [held, setHeld] = useState({ matches: NONE, readAt })
  if (last !== waiting) {
    setLast(waiting)
    const left = last.filter((m) => !waiting.some((w) => same(m, w)))
    if (left.length > 0)
      setHeld({ matches: [...(held.readAt === readAt ? held.matches : []), ...left], readAt })
  }
  const kept = held.readAt === readAt ? held.matches : NONE
  return useMemo(
    () =>
      kept.length === 0
        ? waiting
        : [...waiting, ...kept.filter((m) => !waiting.some((w) => same(m, w)))],
    [waiting, kept],
  )
}
