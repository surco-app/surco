import { useQueryClient } from '@tanstack/react-query'
import { type RefObject, useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ScanVerdict, SpectrumVerdict, WaveVerdict } from '../../../shared/types'
import type { AppleMusicIndex } from '../lib/appleMusicLibrary'
import { isInLibrary } from '../lib/appleMusicLibrary'
import { type AudioPair, duplicateIds } from '../lib/duplicates'
import type { LibrarySource } from '../lib/librarySource'
import type { TrackItem } from '../types'
import * as snapshot from './tracksSnapshot'
import { useLibraryMembership } from './useLibraryMembership'

// One cache entry per track: the inputs the merged view was built from (track object,
// cached spectrum/wave, library snapshot) plus the view itself, so an unchanged track
// keeps the same view reference across renders.
export interface ViewCacheEntry {
  track: TrackItem
  spectrum: SpectrumVerdict | undefined
  wave: WaveVerdict | undefined
  scan: ScanVerdict | undefined
  lufs: number | undefined
  index: AppleMusicIndex | null
  source: LibrarySource
  dup: boolean
  view: TrackItem
}

// How often a burst of analysis results may repaint the list. Each repaint reruns the whole
// list chain in App (playlist view, filter, sort, counts), linear in the crate: a sweep over
// 20,000 tracks landing results every frame kept the renderer busy half the time. The first
// result after a quiet spell still paints on the next frame.
export const LIST_REFRESH_MS = 500

// Merges each track's cached spectrum and destination-library "already owned" verdict
// onto it, preserving object identity so the memoized list rows only re-render when
// their own data lands. The identity cache is owned by App (so its track-removal
// callbacks can evict an entry) and threaded in.
export function useTracksView(
  tracks: TrackItem[],
  viewCache: RefObject<Map<string, ViewCacheEntry>>,
  librarySource: LibrarySource,
  audioPairs?: readonly AudioPair[],
): {
  tracksView: TrackItem[]
  libraryIndex: AppleMusicIndex | null
  libraryFailed: boolean
  libraryError?: string
} {
  // The probe results the list displays, READ from the shared query cache the hover
  // prefetch, the analyze sweep and the editor all fill — never fetched here; the list
  // shows what others decoded and spends no analysis of its own.
  //
  // Read through a single cache subscription rather than a per-track useQueries. Two
  // reasons, and the second is the load-bearing one:
  //   · One observer instead of 3N. The old form also rebuilt 3N options objects on every
  //     App render (every keystroke, every progress tick) just to observe.
  //   · React Query only starts a query's gcTime countdown once its LAST observer goes
  //     away. An observer per track per family therefore pinned every analysed track's
  //     payload for the whole session — and the two heavy families are ~0.5 MB a track
  //     (8192 peaks + flags; a 1000x320 PNG as a base64 string). Rendering the list was
  //     what kept the memory alive, so no gcTime could ever collect it. Reading without
  //     observing is what lets HEAVY_PROBE_GC_MS actually fire.
  const client = useQueryClient()
  // The snapshot plus what it was built from: the tracks array it aligns with (identity, so a
  // new array means the set changed and the snapshot must be rebuilt) and a path→index map so
  // a cache event can find the one slot to patch without walking all N. Events patch
  // `snapshot`; renders read `shown`, which catches up only when a paint is due. Returning the
  // patched one let any re-render of App (the sweep's progress count ticks per track) carry the
  // held results in and rerun the whole list chain between paints.
  const stateRef = useRef<{
    tracks: TrackItem[]
    snapshot: snapshot.CacheSnapshot
    shown: snapshot.CacheSnapshot
    indexByPath: Map<string, number>
  } | null>(null)
  // useSyncExternalStore calls this on every render and demands the SAME reference back when
  // nothing changed. The snapshot is rebuilt only when the track SET changes (import, remove,
  // reorder); a probe landing on an unchanged set is handled by the patch in subscribe, never
  // here, so an "analyze all" tick doesn't walk all N tracks per event. A new tracks array over
  // the same files in the same order (an edit, a progress tick) keeps the snapshot too: it is
  // keyed on paths alone.
  const getSnapshot = useCallback((): snapshot.CacheSnapshot => {
    const cur = stateRef.current
    if (cur && cur.tracks === tracks) return cur.shown
    if (
      cur &&
      cur.indexByPath.size === tracks.length &&
      tracks.every((t, i) => cur.indexByPath.get(t.inputPath) === i)
    ) {
      cur.tracks = tracks
      return cur.shown
    }
    const built = snapshot.buildCacheSnapshot(tracks, snapshot.cacheLookup(client))
    const indexByPath = new Map(tracks.map((t, i) => [t.inputPath, i]))
    stateRef.current = { tracks, snapshot: built, shown: built, indexByPath }
    return built
  }, [tracks, client])
  // A cache event carries the one query that changed. If it belongs to a family this list
  // reads and to a track it holds, patch that single slot and notify; anything else (a query
  // for a removed track, a non-analysis family, a no-op update) is ignored so it costs nothing
  // and triggers no render. The full O(N) rebuild lives in getSnapshot, gated on the set changing.
  const subscribe = useCallback(
    (onChange: () => void) => {
      let frame = 0
      let timer: ReturnType<typeof setTimeout> | undefined
      // performance.now, not Date.now: a wall clock set back (or stepped by NTP on wake) would
      // arm a wait as long as the step and freeze the list until it ran out.
      let lastPaint = Number.NEGATIVE_INFINITY
      const publish = (): void => {
        if (stateRef.current) stateRef.current.shown = stateRef.current.snapshot
      }
      const paint = (): void => {
        frame = requestAnimationFrame(() => {
          frame = 0
          lastPaint = performance.now()
          publish()
          onChange()
        })
      }
      // A slot that only started fetching waits for the next batch and leaves the immediate
      // paint alone: a hovered row marks itself analysing a moment before its result lands,
      // and spending the paint on the mark held the result for the rest of the window.
      const notify = (result: boolean): void => {
        if (frame) return
        const wait = result ? lastPaint + LIST_REFRESH_MS - performance.now() : LIST_REFRESH_MS
        if (timer) {
          if (!result || wait > 0) return
          clearTimeout(timer)
          timer = undefined
        }
        if (wait <= 0) {
          paint()
          return
        }
        timer = setTimeout(() => {
          timer = undefined
          paint()
        }, wait)
      }
      const unsubscribe = client.getQueryCache().subscribe((event) => {
        const state = stateRef.current
        if (!state) return onChange()
        const [name, path] = event.query.queryKey as [string, string]
        if (!(snapshot.SNAPSHOT_FAMILIES as readonly string[]).includes(name)) return
        const index = state.indexByPath.get(path)
        if (index === undefined) return
        const prev = state.snapshot
        const patched = snapshot.patchSnapshot(prev, index, path, snapshot.cacheLookup(client))
        if (patched === prev) return
        state.snapshot = patched
        notify(
          patched.spectra[index].data !== prev.spectra[index].data ||
            patched.waves !== prev.waves ||
            patched.scans !== prev.scans ||
            patched.lufs !== prev.lufs,
        )
      })
      // The snapshot was built during render, before this subscription existed: a result that
      // landed in between fired no event this list heard, and an unchanged set never rebuilds.
      const state = stateRef.current
      if (state) {
        state.snapshot = snapshot.buildCacheSnapshot(state.tracks, snapshot.cacheLookup(client))
        publish()
        onChange()
      }
      return () => {
        // A batch still waiting goes out with the next render rather than being dropped: a
        // new subscription would otherwise start from the old shown snapshot.
        if (frame || timer) publish()
        cancelAnimationFrame(frame)
        clearTimeout(timer)
        unsubscribe()
      }
    },
    [client],
  )
  const { spectra, waves, scans, lufs } = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  // The session snapshot of the destination's library (Apple Music or Engine DJ),
  // fetched once there are tracks to check, so each row's "already owned" verdict is a
  // local lookup rather than a process per track. Null until it lands or with no source.
  const {
    index: libraryIndex,
    failed: libraryFailed,
    error: libraryError,
  } = useLibraryMembership(tracks.length, librarySource)
  // Merge each cached spectrum and the Apple Music verdict onto its track for the quality
  // triage and the list, preserving object identity (via viewCache, now keyed on the
  // library snapshot too) so memoized rows don't all re-render. Memoized so a progress
  // tick during an analyze/convert/match sweep doesn't rebuild the whole list (and re-run
  // the quality/auto-match scans below) on every re-render. A row whose analysis is still
  // in flight gets a transient `analyzing` view so the list can show a placeholder where
  // the verdict dot will land; it is minted per recompute (not cached) because it only
  // exists for the duration of the fetch. A track Surco itself added (musicPersistentId
  // set) is owned by definition, so it reads in-library even before the snapshot loads.
  // The duplicate scan folds artist+title (an NFD normalize plus regex passes) for every
  // track, so it's the heaviest per-track work here. It only depends on those two tags
  // and the length, yet the tracks array gets a new identity on every progress tick (a wave/spectrum
  // landing) and every metadata edit — so key it on just the artist/title/length signature and
  // let an unrelated change (analysis finishing, a rating tweaked) reuse the last result.
  const dupKey = useMemo(
    () =>
      tracks
        .map(
          (t) =>
            `${t.id}\u0000${t.meta.artist ?? ''}\u0000${t.meta.title ?? ''}\u0000${t.duration ?? ''}`,
        )
        .join('\u0001'),
    [tracks],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on dupKey (the artist/title/length signature), not tracks' identity — that's the point, so a progress tick doesn't re-fold. tracks is read fresh in the same synchronous render.
  const dups = useMemo(() => duplicateIds(tracks, audioPairs), [dupKey, audioPairs])
  // biome-ignore lint/correctness/useExhaustiveDependencies: viewCache is a stable ref passed in; its .get/.set are deliberately out of the deps so the merge recomputes only on its real inputs (a useRef created here would be auto-excluded, a param ref is not); dups is derived above and listed. Every OTHER read still has to be listed by hand — this suppression covers the whole hook, and it is why a missing `scans` went unnoticed until the clipping fact stopped reaching the list.
  const tracksView = useMemo(() => {
    return tracks.map((t, i) => {
      const { data: spectrum, fetching } = spectra[i]
      const wave = waves[i]
      const scan = scans[i]
      const loudness = lufs[i]
      const dup = dups.has(t.id)
      // Checked before the library match below: the match folds artist and title, and a
      // view built from these same inputs already holds its result.
      const cached = viewCache.current.get(t.id)
      if (
        !(!spectrum && fetching) &&
        cached &&
        cached.track === t &&
        cached.spectrum === spectrum &&
        cached.wave === wave &&
        cached.scan === scan &&
        cached.lufs === loudness &&
        cached.index === libraryIndex &&
        cached.source === librarySource &&
        cached.dup === dup
      )
        return cached.view
      // inLibraryResolved is the verdict the editor/sweep already confirmed against
      // the canonical Discogs match — the raw tags can't reach it here, so OR it in so
      // the list and filter agree with the editor's badge instead of reading not-owned.
      // What "Surco itself added it" means depends on the source: an Apple Music
      // persistent ID only proves membership THERE, and an Engine add only there.
      const owned =
        librarySource === 'appleMusic'
          ? t.musicPersistentId || t.inLibraryResolved
          : t.engineDjAdded || t.inLibraryResolved
      const inLibrary = owned
        ? true
        : libraryIndex
          ? isInLibrary(libraryIndex, {
              title: t.meta.title,
              artist: t.meta.artist,
              durationSec: t.duration,
            })
          : undefined
      if (!spectrum && fetching) {
        const view: TrackItem = { ...t, analyzing: true }
        if (inLibrary !== undefined) view.inLibrary = inLibrary
        if (dup) view.duplicate = true
        return view
      }
      // `scan` counts alongside `wave`: it is the clipping fact's own source, and on a
      // hydrated library it is often the only one of the two present, so leaving it out
      // returned the untouched track and skipped the audioIssues below entirely.
      if (!spectrum && inLibrary === undefined && !dup && !wave && !scan && loudness === undefined)
        return t
      const view: TrackItem = { ...t }
      if (spectrum) view.spectrum = spectrum
      // The attention filters' facts: a staged trim clears the silence bucket — it's the
      // "already retouched" signal — while clipping follows the decoder's per-sample
      // truth, which since the split rides its own scan probe.
      //
      // Each fact is gated on the probe it actually reads, not on the pair. They arrive
      // separately: seedCachedAnalyses hydrates the scan and the spectrogram but never
      // the waveform, and the waveform's own gcTime can retire it while the scan lives
      // on. Requiring `wave` for both meant a library reopened with everything already
      // analysed reported no clipping at all — the filter came back empty until the user
      // touched each track — and a waveform aging out flipped a clipping row's fact from
      // true back to undefined, with nothing about the audio having changed.
      if (wave || scan) {
        view.audioIssues = {
          silence: wave ? !t.trim && wave.silence : false,
          clipping: scan?.clipping ?? false,
        }
        if (!t.trim && wave?.silentEnds) view.silentEnds = wave.silentEnds
      }
      if (loudness !== undefined) view.lufs = loudness
      if (inLibrary !== undefined) view.inLibrary = inLibrary
      if (dup) view.duplicate = true
      viewCache.current.set(t.id, {
        track: t,
        spectrum,
        wave,
        scan,
        lufs: loudness,
        index: libraryIndex,
        source: librarySource,
        dup,
        view,
      })
      return view
    })
  }, [tracks, spectra, waves, scans, lufs, dups, libraryIndex, librarySource])
  return { tracksView, libraryIndex, libraryFailed, libraryError }
}
