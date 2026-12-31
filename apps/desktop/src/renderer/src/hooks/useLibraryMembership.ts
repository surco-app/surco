import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import type { AppleMusicLookupCandidate } from '../../../shared/types'
import { type AppleMusicIndex, buildLibraryIndex } from '../lib/appleMusicLibrary'
import type { LibrarySource } from '../lib/librarySource'
import { useWindowFocus } from './useWindowFocus'

// How long the session snapshot may stand before a refocus refreshes it. Long enough
// that flicking between apps doesn't dump the whole library each time, short enough that
// returning to Surco after adding songs elsewhere picks them up.
const REFRESH_AFTER_MS = 5 * 60_000

// The session snapshot of the destination library — Apple Music or the Engine DJ
// database, whichever the conversion destination points at — built once and matched
// against the whole crate locally so flagging "already owned" never spawns a process
// per track. `select` turns the raw candidates into the lookup index, memoized by React
// Query so its identity stays stable across renders (the App merge keys its view cache
// on it). Returns null with no source (destination is the folder / overwrite), before
// any track is loaded, or until the snapshot lands — those rows then carry an undefined
// library verdict and sit in neither filter bucket. For Apple Music, the previous
// session's disk snapshot seeds this as placeholder data so verdicts appear at once
// instead of after the seconds-long dump.
//
// The library changes outside Surco (songs added in Music, imports in Engine), so the
// snapshot can drift. A track Surco itself added is flagged from its own record
// regardless; to catch outside additions, the snapshot refreshes when the window
// regains focus — but only once it's older than REFRESH_AFTER_MS, so a quick alt-tab
// doesn't re-dump the library. Keying the query on the source keeps the two libraries'
// snapshots apart, so flipping the destination never shows one library's verdicts
// under the other's name.
//
// failed tells a dump that errored apart from one still loading: both leave the index
// null, and without the flag a Music that refused to answer looked exactly like a check
// still on its way. A refocus retries a failed dump the same way it refreshes a stale one.
export function useLibraryMembership(
  trackCount: number,
  source: LibrarySource,
): { index: AppleMusicIndex | null; failed: boolean; error?: string } {
  const queryClient = useQueryClient()
  const queryKey = ['library-membership', source]
  // The previous session's persisted dump, read from disk in one IPC — Apple Music
  // only, because the seconds-long osascript dump is what it exists to hide (the
  // Engine read is a local SQLite file, already instant). Null (no snapshot yet)
  // simply leaves the main query placeholder-less.
  const cachedQuery = {
    queryKey: ['library-membership-cached', source],
    queryFn: () => window.api.loadAppleMusicLibraryCached(),
    staleTime: Number.POSITIVE_INFINITY,
  }
  const { data: cachedSnapshot } = useQuery({
    ...cachedQuery,
    enabled: source === 'appleMusic' && trackCount > 0,
  })
  // A closed Music is not read, so it stays closed: the library last read stands in, or the
  // saved one, read from disk once, and every refocus asks again since the user may open
  // Music and add tracks at any moment.
  const fromSaved = useRef(false)
  const { data, error, errorUpdatedAt } = useQuery({
    queryKey,
    queryFn: async () => {
      fromSaved.current = false
      if (source === 'engineDj') return window.api.loadEngineLibrary()
      const library = await window.api.loadAppleMusicLibrary()
      if (library !== null) return library
      fromSaved.current = true
      const saved =
        queryClient.getQueryData<AppleMusicLookupCandidate[]>(queryKey) ??
        (await queryClient.fetchQuery(cachedQuery))
      if (!saved) throw new Error('Music is closed and no library was saved')
      return saved
    },
    enabled: source !== null && trackCount > 0,
    staleTime: Number.POSITIVE_INFINITY,
    select: buildLibraryIndex,
    // Stale-while-revalidate across sessions: the disk snapshot stands in until the
    // fresh dump resolves and replaces it — verdicts appear at once instead of after
    // seconds of blank filter buckets.
    placeholderData: cachedSnapshot ?? undefined,
  })
  useWindowFocus((focused) => {
    if (!focused || source === null) return
    const state = queryClient.getQueryState(queryKey)
    const stale = state?.data && Date.now() - state.dataUpdatedAt > REFRESH_AFTER_MS
    if (stale || state?.status === 'error' || fromSaved.current) {
      void queryClient.invalidateQueries({ queryKey })
    }
  })
  // Trying again is not having read it: React Query takes the error back while it does, and the
  // failure would leave and come on again each time.
  const { dataUpdatedAt = 0 } = queryClient.getQueryState(queryKey) ?? {}
  return {
    index: data ?? null,
    failed: errorUpdatedAt > dataUpdatedAt,
    error: error?.message,
  }
}
