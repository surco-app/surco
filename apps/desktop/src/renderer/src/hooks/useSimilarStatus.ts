import { useEffect, useState } from 'react'
import type { SimilarStatus } from '../../../shared/similar'

// Until the engine first answers, nothing tells off from a status still on its way: reading it
// as off would offer a download the DJ may already have said yes to.
export type SeenSimilarStatus = SimilarStatus | { state: 'unknown' }

export function useSimilarStatus(): SeenSimilarStatus {
  const [status, setStatus] = useState<SeenSimilarStatus>({ state: 'unknown' })
  useEffect(() => {
    let live = true
    void window.api.similar.status().then((s) => {
      if (live) setStatus(s)
    })
    const unsubscribe = window.api.similar.onStatus(setStatus)
    return () => {
      live = false
      unsubscribe()
    }
  }, [])
  return status
}
