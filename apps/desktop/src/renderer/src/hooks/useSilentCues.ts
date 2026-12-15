import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { queuedCuesQuery, trackCuesQuery } from './useTrackCues'

// Tracks per cues:silentCues call: main opens two files a track, and a collection of
// thousands answers in pieces instead of one call holding main for half a second.
const BATCH = 200

const whenIdle = (run: () => void): void => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run)
  else setTimeout(run, 0)
}

// How long before its music each asked track holds a cue: 0 for a track that holds none.
const gaps = new Map<string, number>()
const waiting = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
let running = false
let collectionSeen: string | undefined

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function drain(): void {
  if (running || waiting.size === 0) return
  running = true
  whenIdle(async () => {
    const batch = [...waiting].slice(0, BATCH)
    for (const id of batch) waiting.delete(id)
    const read = await window.api.cues.silentCues(batch).catch(() => null)
    // A read that failed leaves its tracks unasked: they are asked again when next shown.
    for (const id of batch) {
      if (read) gaps.set(id, read[id] ?? 0)
      else gaps.delete(id)
    }
    running = false
    // The list recounts every filter over its rows on each answer, so it hears once the
    // whole sweep is in rather than once a batch.
    if (waiting.size === 0) {
      version += 1
      for (const listener of listeners) listener()
    }
    drain()
  })
}

function ask(ids: readonly string[]): void {
  for (const id of ids) if (!gaps.has(id)) waiting.add(id)
  drain()
}

export function resetSilentCues(): void {
  gaps.clear()
  waiting.clear()
  version += 1
}

// Which of the tracks shown hold a cue before their music starts, the reading the list's
// Cues mal filter and its row note take. Reading it with the list would open every track's
// waveform file before the first row is painted, so it is asked apart, when idle.
export function useSilentCues(
  contentIds: readonly string[],
  collection: string | undefined,
): (contentId: string) => number | undefined {
  const client = useQueryClient()
  const seen = useSyncExternalStore(subscribe, () => version)
  useEffect(() => {
    // Another collection's ids name other tracks.
    if (collectionSeen !== undefined && collectionSeen !== collection) resetSilentCues()
    collectionSeen = collection
    if (contentIds.length > 0) ask(contentIds)
  }, [contentIds, collection])
  useEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        const [kind, contentId] = event.query.queryKey
        if (event.type !== 'updated' || event.action.type !== 'invalidate') return
        // A save queued while the program is open changes the cues the track will have as
        // much as one already written.
        const watched = [trackCuesQuery('').queryKey[0], queuedCuesQuery('').queryKey[0]]
        if (!watched.includes(String(kind)) || typeof contentId !== 'string') return
        if (!gaps.has(contentId)) return
        gaps.delete(contentId)
        ask([contentId])
      }),
    [client],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: seen is the store's version
  return useMemo(() => (contentId: string) => gaps.get(contentId) || undefined, [seen])
}
