import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { useSimilarStatus } from './useSimilarStatus'
import { useSweepGate } from './useSweepGate'

const REFRESH_EVERY = 10

interface SimilarIndex {
  progress: { done: number; total: number } | null
  stop: () => void
}

// Listens to the open collection one track at a time while the engine is ready, so the
// sound index fills in the background without competing with the sweeps for the decoder.
// Tracks the engine already embedded (or knows it cannot) come back from missing() and are
// skipped, so reopening a collection costs one cheap lookup.
export function useSimilarIndex(paths: readonly string[] | undefined): SimilarIndex {
  const ready = useSimilarStatus().state === 'ready'
  const [progress, setProgress] = useState<SimilarIndex['progress']>(null)
  const [stoppedFor, setStoppedFor] = useState<readonly string[] | undefined>(undefined)
  const { wait: waitForSweepOpen } = useSweepGate()
  const queryClient = useQueryClient()

  // Stop is remembered against the paths it was pressed on, not as a latch: a new open tab
  // brings new paths and is allowed to run again.
  const stop = useCallback(() => setStoppedFor(paths), [paths])

  useEffect(() => {
    if (!ready || !paths || paths.length === 0 || stoppedFor === paths) {
      setProgress(null)
      return
    }
    let cancelled = false
    void (async () => {
      const todo = await window.api.similar.missing([...paths])
      if (cancelled) return
      if (todo.length === 0) {
        setProgress(null)
        return
      }
      setProgress({ done: 0, total: todo.length })
      let computed = 0
      for (const [i, path] of todo.entries()) {
        await waitForSweepOpen()
        if (cancelled) return
        const done = await window.api.similar.compute(path).catch(() => false)
        if (cancelled) return
        setProgress({ done: i + 1, total: todo.length })
        if (done && ++computed % REFRESH_EVERY === 0) {
          // Only lists that came back empty are refetched mid-run: a list already on screen must not reshuffle under the pointer while the DJ works.
          void queryClient.invalidateQueries({
            queryKey: ['similar'],
            predicate: (q) => Array.isArray(q.state.data) && q.state.data.length === 0,
          })
        }
      }
      setProgress(null)
      void queryClient.invalidateQueries({ queryKey: ['similar'] })
    })()
    return () => {
      cancelled = true
    }
  }, [ready, paths, stoppedFor, waitForSweepOpen, queryClient])

  return { progress, stop }
}
