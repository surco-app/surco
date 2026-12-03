import { useEffect, useState } from 'react'
import type { SimilarStatus } from '../../../shared/similar'

export function useSimilarStatus(): SimilarStatus {
  const [status, setStatus] = useState<SimilarStatus>({ state: 'off' })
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
