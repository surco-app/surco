import { useEffect, useMemo, useRef } from 'react'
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
// Each path is asked once, in batches when the renderer is idle, the open row first; until
// its answer lands the row is loose, and main still checks at conversion. Back in the window
// the rows are asked again only when main's stamp of the libraries moved since the last
// answers (the DJ added a file to a program meanwhile): asking a whole crate on every focus
// read every library for nothing. Music joining or leaving the question asks again too. A
// read that fails leaves its rows unanswered until the next focus.
export function useLibraryHeld({
  tracks,
  askMusic,
  first,
  onHolds,
}: {
  tracks: readonly TrackItem[]
  // The word the next job carries on Music: the destination picked by hand, or Settings.
  askMusic: boolean
  // The open row's path, asked ahead of the list's order.
  first?: string
  onHolds: (holds: Map<string, LibraryHold>) => void
}): { reask: (paths: readonly string[]) => void } {
  // Keyed on the loose paths alone: a conversion ticks its row's stage many times a second,
  // and none of those ticks is a row to ask about.
  const signature = useMemo(
    () =>
      [
        ...new Set(
          tracks
            .filter((t) => !keepsOwnFormat(t) && hasFormatEquivalent(t.inputPath))
            .map((t) => t.inputPath),
        ),
      ].join('\n'),
    [tracks],
  )
  const asked = useRef(new Set<string>())
  const running = useRef(false)
  const lastStamp = useRef<string | null | undefined>(undefined)
  // The stamp taken before a sweep's first batch, and whether any batch of it failed. It
  // becomes lastStamp only once the sweep ends: a stamp taken later would cover rows answered
  // before a program changed, and a failed batch must leave the next focus asking again.
  const sweep = useRef<{ stamp: string | null; failed: boolean } | null>(null)
  const askMusicRef = useRef(askMusic)
  askMusicRef.current = askMusic
  const firstRef = useRef(first)
  firstRef.current = first
  const pathsRef = useRef<string[]>([])
  pathsRef.current = signature ? signature.split('\n') : []

  const pump = useStableCallback((): void => {
    if (running.current) return
    // A row removed is forgotten: dropped in again, it may have joined a program meanwhile.
    const present = new Set(pathsRef.current)
    for (const path of asked.current) if (!present.has(path)) asked.current.delete(path)
    const pending = pathsRef.current.filter((p) => !asked.current.has(p))
    const head = firstRef.current
    const ordered =
      head && pending.includes(head) ? [head, ...pending.filter((p) => p !== head)] : pending
    const paths = ordered.slice(0, BATCH)
    if (paths.length === 0) {
      if (sweep.current) lastStamp.current = sweep.current.failed ? undefined : sweep.current.stamp
      sweep.current = null
      return
    }
    running.current = true
    for (const path of paths) asked.current.add(path)
    whenIdle(() => {
      const music = askMusicRef.current
      void (async () => {
        try {
          if (!sweep.current) {
            const stamp = await window.api.libraryStamp(music).catch(() => null)
            sweep.current = { stamp, failed: false }
            // The libraries moved since the rows were answered: this sweep becomes the
            // answer for every row, so it asks them all, not only the ones that started it.
            if (stamp !== lastStamp.current) {
              asked.current.clear()
              for (const path of paths) asked.current.add(path)
            }
          }
          const holds = await window.api.libraryHolds(paths, music)
          onHolds(new Map(paths.map((path, i) => [path, holds[i]])))
        } catch {
          if (sweep.current) sweep.current.failed = true
          // Left asked, so no loop retries a read that fails: the rows stay loose, main still
          // checks at conversion, and the next focus asks again.
        } finally {
          running.current = false
          pump()
        }
      })()
    })
  })

  const askAll = useStableCallback((): void => {
    asked.current.clear()
    pump()
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature and the open row are the triggers; pump reads both through refs.
  useEffect(() => {
    pump()
  }, [signature, first, pump])

  const askedMusic = useRef(askMusic)
  useEffect(() => {
    if (askedMusic.current === askMusic) return
    askedMusic.current = askMusic
    askAll()
  }, [askMusic, askAll])

  useWindowFocus((focused) => {
    if (!focused) return
    window.api
      .libraryStamp(askMusicRef.current)
      .catch(() => null)
      .then((stamp) => {
        if (stamp !== null && stamp === lastStamp.current) return
        askAll()
      })
  })

  const reask = useStableCallback((paths: readonly string[]): void => {
    for (const path of paths) asked.current.delete(path)
    pump()
  })
  return { reask }
}
