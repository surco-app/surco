import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FitSounds } from '../../../shared/similar'
import { useSimilarStatus } from './useSimilarStatus'
import { useSweepGate } from './useSweepGate'

const REFRESH_EVERY = 10

interface SimilarIndex {
  progress: { done: number; total: number } | null
  stop: () => void
}

const sameMembers = (a: readonly string[], b: readonly string[]): boolean => {
  if (a.length !== b.length) return false
  const seen = new Set(a)
  return b.every((path) => seen.has(path))
}

// Every read of the collection makes a new array; only a different set of tracks is a new run.
function useSamePaths(paths: readonly string[] | undefined): readonly string[] | undefined {
  const kept = useRef(paths)
  // The last array compared, kept apart from the one returned: a same-members reread is
  // compared once, not on every render that follows it.
  const compared = useRef(paths)
  if (paths !== compared.current) {
    compared.current = paths
    const before = kept.current
    if (!(paths && before && sameMembers(paths, before))) kept.current = paths
  }
  return kept.current
}

// Listens to the open collection one track at a time while the engine is ready, so the
// sound index fills in the background without competing with the sweeps for the decoder.
// Tracks the engine already embedded (or knows it cannot) come back from missing() and are
// skipped, so reopening a collection costs one cheap lookup.
export function useSimilarIndex(
  scope: string | null,
  incoming: readonly string[] | undefined,
): SimilarIndex {
  const ready = useSimilarStatus().state === 'ready'
  const paths = useSamePaths(incoming)
  const [progress, setProgress] = useState<SimilarIndex['progress']>(null)
  const [stopped, setStopped] = useState<ReadonlySet<string>>(() => new Set())
  const { wait: waitForSweepOpen } = useSweepGate()
  const queryClient = useQueryClient()

  // Stop is remembered for the tab it was pressed in: rereading that tab's collection does not
  // undo it, and another tab is allowed to run.
  const stop = useCallback(() => {
    if (scope !== null) setStopped((before) => new Set(before).add(scope))
  }, [scope])
  const halted = scope === null || stopped.has(scope)

  useEffect(() => {
    if (!ready || halted || !paths || paths.length === 0) {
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
          void queryClient.invalidateQueries({
            queryKey: ['fit'],
            predicate: (q) => (q.state.data as FitSounds | undefined)?.rows.length === 0,
          })
        }
      }
      setProgress(null)
      void queryClient.invalidateQueries({ queryKey: ['similar'] })
      void queryClient.invalidateQueries({ queryKey: ['fit'] })
    })()
    return () => {
      cancelled = true
    }
  }, [ready, paths, halted, waitForSweepOpen, queryClient])

  return { progress, stop }
}
