// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../../../shared/metadata'
import type { TrackMetadata } from '../../../shared/types'
import { HEAVY_PROBE_GC_MS } from '../lib/analysisQueries'
import * as appleMusicLibrary from '../lib/appleMusicLibrary'
import * as duplicates from '../lib/duplicates'
import { createQueryClient } from '../lib/queryClient'
import { needsAnalysis, trackQuality } from '../lib/triage'
import type { TrackItem } from '../types'
import * as snapshot from './tracksSnapshot'
import { spectrogramOptions } from './useSpectrogram'
import { LIST_REFRESH_MS, useTracksView, type ViewCacheEntry } from './useTracksView'
import { waveformOptions, waveformScanOptions } from './useWaveform'

function setApi(): void {
  ;(window as unknown as { api: unknown }).api = {
    // Off macOS the Apple Music snapshot never loads, keeping the library axis out of
    // these tests; the resolved/persistent-id merges are still exercised below.
    platform: 'win32',
    onWindowFocus: () => () => {},
  }
}

function track(
  id: string,
  meta: Partial<TrackMetadata> = {},
  extra: Partial<TrackItem> = {},
): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: '',
    status: 'idle',
    meta: { ...emptyMetadata(), ...meta },
    ...extra,
  }
}

const spectrum = { image: 'data:image/png;base64,', cutoffHz: 16000, sampleRateHz: 44100 }

function setup(
  initialTracks: TrackItem[],
  client = new QueryClient(),
  source: 'appleMusic' | 'engineDj' | null = 'appleMusic',
) {
  setApi()
  const wrapper = ({ children }: { children: React.ReactNode }): React.JSX.Element => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const rendered = renderHook(
    ({ tracks }: { tracks: TrackItem[] }) => {
      const viewCache = useRef(new Map<string, ViewCacheEntry>())
      return useTracksView(tracks, viewCache, source)
    },
    { wrapper, initialProps: { tracks: initialTracks } },
  )
  return { ...rendered, client }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useTracksView', () => {
  // The list's verdict dots read from the same query cache the hover prefetch, the
  // sweep and the editor fill — the merge is what turns a cached analysis into a
  // visible verdict without re-running ffmpeg.
  it('merges a cached spectrum onto its track', () => {
    const client = new QueryClient()
    client.setQueryData(['spectrogram', '/music/a.wav'], spectrum)
    const { result } = setup([track('a'), track('b')], client)
    expect(result.current.tracksView[0].spectrum).toEqual(spectrum)
    expect(result.current.tracksView[1].spectrum).toBeUndefined()
  })

  // The memoized rows only skip re-rendering if an unchanged track keeps the same view
  // object across renders — this identity contract is what keeps a progress tick on one
  // row from repainting five hundred.
  it('keeps the same view identity for an unchanged track across re-renders', () => {
    const client = new QueryClient()
    client.setQueryData(['spectrogram', '/music/a.wav'], spectrum)
    const a = track('a')
    const b = track('b')
    const { result, rerender } = setup([a, b], client)
    const firstViewA = result.current.tracksView[0]

    // A new array with the same track objects — the shape every progress tick produces.
    rerender({ tracks: [a, b] })
    expect(result.current.tracksView[0]).toBe(firstViewA)
  })

  // A track Surco itself added to Apple Music (musicPersistentId) is owned by
  // definition — it must read in-library even before any snapshot loads.
  it('treats a track it added to Apple Music as owned without a snapshot', () => {
    const { result } = setup([track('a', {}, { musicPersistentId: 'X1' })])
    expect(result.current.tracksView[0].inLibrary).toBe(true)
  })

  // Ownership is per-library: an Apple Music persistent ID says nothing about the
  // Engine database, and vice versa — mixing them would flag tracks the destination
  // library has never seen.
  it('scopes the owned-by-definition flags to the active library source', () => {
    const { result } = setup(
      [track('a', {}, { musicPersistentId: 'X1' }), track('b', {}, { engineDjAdded: true })],
      new QueryClient(),
      'engineDj',
    )
    expect(result.current.tracksView[0].inLibrary).toBeUndefined()
    expect(result.current.tracksView[1].inLibrary).toBe(true)
  })

  // Two files carrying the same folded artist+title are the same song twice; the
  // merged flag is what the duplicates filter bucket reads.
  it('flags both halves of a duplicated song', () => {
    const { result } = setup([
      track('a', { title: 'Strobe', artist: 'deadmau5' }),
      track('b', { title: 'Strobe', artist: 'deadmau5' }),
      track('c', { title: 'Ghosts', artist: 'deadmau5' }),
    ])
    expect(result.current.tracksView.map((t) => t.duplicate ?? false)).toEqual([true, true, false])
  })

  // The duplicate scan folds artist+title (NFD normalize + regex) per track — the heaviest
  // per-track work here. A background analysis landing re-mints the tracks array without
  // touching any tag, so re-folding on that tick would burn CPU that competes with typing.
  // It must re-fold only when an artist or title actually changes.
  it('does not re-scan duplicates when a tick changes nothing about artist or title', () => {
    const dupSpy = vi.spyOn(duplicates, 'duplicateIds')
    const a = track('a', { title: 'Strobe', artist: 'deadmau5' })
    const b = track('b', { title: 'Ghosts', artist: 'deadmau5' })
    const { rerender } = setup([a, b])
    const afterFirst = dupSpy.mock.calls.length

    // A progress tick hands back fresh track objects (new identity) with the same tags.
    rerender({ tracks: [{ ...a }, { ...b }] })
    expect(dupSpy.mock.calls.length).toBe(afterFirst)

    // An actual title edit must re-scan.
    rerender({ tracks: [{ ...a, meta: { ...a.meta, title: 'Ghosts' } }, { ...b }] })
    expect(dupSpy.mock.calls.length).toBeGreaterThan(afterFirst)
  })

  // The scan now reads the length too, so a refresh that changes only the duration must
  // not leave the previous flags in place.
  it('re-scans duplicates when only a duration changes', () => {
    const a = track('a', { title: 'Move', artist: 'ADC' }, { duration: 300 })
    const b = track('b', { title: 'Move', artist: 'ADC' }, { duration: 300 })
    const { result, rerender } = setup([a, b])
    expect(result.current.tracksView.map((t) => t.duplicate)).toEqual([true, true])

    rerender({ tracks: [a, { ...b, duration: 400 }] })
    expect(result.current.tracksView.map((t) => t.duplicate)).toEqual([undefined, undefined])
  })

  // The attention filters' facts, derived from whatever wave any consumer decoded:
  // silence flags a suggested cut the track hasn't staged (a staged trim clears it —
  // that's the "already retouched" signal), clipping follows the decoder's flags.
  it('derives silence and clipping facts from a cached waveform', () => {
    const client = createQueryClient()
    // 100 s: 10 s of surface noise, music with a clipped stretch, clean tail cut.
    const peaks = Array.from({ length: 200 }, (_, i) => (i >= 20 ? 0.5 : 0.0005))
    const clipped = peaks.map((_, i) => i === 100)
    // Silence rides the peaks probe; clipping rides the heavier scan probe (its own
    // cache entry since the split), and the list reads both to keep both facts.
    client.setQueryData(['waveform', '/music/a.wav'], { peaks, durationSec: 100 })
    client.setQueryData(['waveform', '/music/b.wav'], { peaks, durationSec: 100 })
    client.setQueryData(['waveformScan', '/music/a.wav'], { clipped })
    client.setQueryData(['waveformScan', '/music/b.wav'], { clipped })
    const { result } = setup([track('a'), track('b', {}, { trim: { startSec: 9.9 } })], client)
    expect(result.current.tracksView[0].audioIssues).toEqual({ silence: true, clipping: true })
    // Same wave, but the trim is staged: nothing left to retouch on the silence axis.
    expect(result.current.tracksView[1].audioIssues).toEqual({ silence: false, clipping: true })
  })

  it('hands the row how long the silence is, until its cut is staged', () => {
    const client = createQueryClient()
    const peaks = Array.from({ length: 200 }, (_, i) => (i >= 20 ? 0.5 : 0.0005))
    client.setQueryData(['waveform', '/music/a.wav'], { peaks, durationSec: 100 })
    client.setQueryData(['waveform', '/music/b.wav'], { peaks, durationSec: 100 })
    const { result } = setup([track('a'), track('b', {}, { trim: { startSec: 9.9 } })], client)
    expect(result.current.tracksView[0].silentEnds).toEqual({ start: 9.9 })
    expect(result.current.tracksView[1].silentEnds).toBeUndefined()
  })

  // The test above seeds both probes before the first render, where one memo pass sees
  // everything and the deps never matter. The sweep does not work that way: analyze-all
  // awaits the waveform and THEN the scan, so clipping lands on its own tick. The
  // snapshot deliberately reuses each unchanged family's array by reference, so that
  // tick hands back a new `scans` identity with `waves` untouched — and with scans
  // missing from the memo's deps, the fold never re-ran and the fact never reached the
  // list. The user analyzed a crate and the clipping filter stayed empty.
  it('picks up clipping when the scan probe lands after the wave', async () => {
    const client = createQueryClient()
    const peaks = Array.from({ length: 200 }, () => 0.5)
    const clipped = peaks.map((_, i) => i === 100)
    // Only the wave so far, which is the state right after fetchQuery(waveformOptions).
    client.setQueryData(['waveform', '/music/a.wav'], { peaks, durationSec: 100 })
    const tracks = [track('a')]
    const { result } = setup(tracks, client)
    expect(result.current.tracksView[0].audioIssues).toEqual({ silence: false, clipping: false })

    // The scan resolves one await later and the list paints it on the next frame.
    await act(async () => {
      client.setQueryData(['waveformScan', '/music/a.wav'], { clipped })
      await new Promise(requestAnimationFrame)
    })

    expect(result.current.tracksView[0].audioIssues).toEqual({ silence: false, clipping: true })
  })

  // The list reads the cache without subscribing to it per track. This is what lets the
  // heavy families (a waveform's peaks and a spectrogram's PNG — ~0.5 MB a track) ever be
  // collected: React Query only starts a query's gcTime countdown once it has no observers
  // left, so an observer per track per family would pin every analysed track's payload for
  // the whole session no matter what gcTime says. Rendering the list must not be what keeps
  // the memory alive.
  it('observes the cache without mounting an observer per track', () => {
    const client = new QueryClient()
    const tracks = ['a', 'b', 'c'].map((id) => track(id))
    for (const t of tracks) {
      client.setQueryData(['waveform', t.inputPath], {
        peaks: [0.5],
        durationSec: 1,
        clipped: [false],
      })
      client.setQueryData(['spectrogram', t.inputPath], spectrum)
    }

    const { result } = setup(tracks, client)

    // The merge still sees everything the cache holds…
    expect(result.current.tracksView.map((t) => t.spectrum)).toEqual([spectrum, spectrum, spectrum])
    // …yet not one per-track probe is left observed, so nothing here pins those payloads.
    // (The session's single library-membership snapshot stays observed on purpose: it is
    // one query for the whole list, not one per track, and holds no audio payload.)
    const observed = client
      .getQueryCache()
      .getAll()
      .filter((q) => q.getObserversCount() > 0)
      .map((q) => q.queryKey[0])
    expect(observed).not.toContain('waveform')
    expect(observed).not.toContain('spectrogram')
  })

  // The payoff of reading without observing, end to end: with the list rendered, a heavy
  // payload still becomes collectable, because nothing observes it. This is the assertion
  // that makes HEAVY_PROBE_GC_MS real rather than decorative — before the cache-subscription
  // read, the list's own observer kept the countdown from ever starting, so a crate analysed
  // end to end held every peak array and every spectrogram PNG until quit.
  it('lets an analysed waveform be collected while the list is still on screen', async () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    const tracks = [track('a')]
    // Fetched through the real options, so it carries the family's gcTime — not setQueryData,
    // which would mint an entry with the client's defaults instead.
    ;(window as unknown as { api: { waveform: () => Promise<unknown> } }).api = {
      ...(window as unknown as { api: object }).api,
      waveform: async () => ({ peaks: [0.5], durationSec: 1, clipped: [false] }),
    }
    await client.fetchQuery(waveformOptions('/music/a.wav'))
    expect(client.getQueryData(['waveform', '/music/a.wav'])).toBeDefined()

    setup(tracks, client)

    // The list is up and reading that wave — and it is still unobserved, so the clock runs.
    vi.advanceTimersByTime(HEAVY_PROBE_GC_MS + 1_000)
    expect(client.getQueryData(['waveform', '/music/a.wav'])).toBeUndefined()
    vi.useRealTimers()
  })

  // The flip side of letting the image go: the row's quality dot must not go with it. A
  // track analysed in this session lost its verdict five minutes later, because the only
  // copy of the verdict lived inside the collectable spectrogram entry.
  it('keeps a quality verdict on the list after its spectrogram image is collected', async () => {
    vi.useFakeTimers()
    const client = createQueryClient()
    const { result } = setup([track('a')], client)
    ;(window as unknown as { api: { spectrogram: () => Promise<unknown> } }).api = {
      ...(window as unknown as { api: object }).api,
      spectrogram: async () => spectrum,
    }
    await act(async () => {
      await client.fetchQuery(spectrogramOptions('/music/a.wav'))
    })

    act(() => {
      vi.advanceTimersByTime(HEAVY_PROBE_GC_MS + 1_000)
    })

    expect(client.getQueryData(['spectrogram', '/music/a.wav'])).toBeUndefined()
    expect(result.current.tracksView[0].spectrum?.cutoffHz).toBe(spectrum.cutoffHz)
    vi.useRealTimers()
  })

  it('does not hold the spectrogram image while the list shows its verdict', async () => {
    const client = createQueryClient()
    const { result } = setup([track('a')], client)
    ;(window as unknown as { api: { spectrogram: () => Promise<unknown> } }).api = {
      ...(window as unknown as { api: object }).api,
      spectrogram: async () => spectrum,
    }
    await act(async () => {
      await client.fetchQuery(spectrogramOptions('/music/a.wav'))
      await new Promise(requestAnimationFrame)
    })

    expect(result.current.tracksView[0].spectrum?.cutoffHz).toBe(spectrum.cutoffHz)
    expect(result.current.tracksView[0].spectrum).not.toHaveProperty('image')
  })

  it('keeps a clipping flag on the list after its channel scan is collected', async () => {
    vi.useFakeTimers()
    const client = createQueryClient()
    const { result } = setup([track('a')], client)
    ;(window as unknown as { api: { waveformScan: () => Promise<unknown> } }).api = {
      ...(window as unknown as { api: object }).api,
      waveformScan: async () => ({ clipped: [false, true] }),
    }
    await act(async () => {
      await client.fetchQuery(waveformScanOptions('/music/a.wav'))
    })

    act(() => {
      vi.advanceTimersByTime(HEAVY_PROBE_GC_MS + 1_000)
    })

    expect(client.getQueryData(['waveformScan', '/music/a.wav'])).toBeUndefined()
    expect(result.current.tracksView[0].audioIssues?.clipping).toBe(true)
    vi.useRealTimers()
  })

  it('keeps a silence flag on the list after its waveform is collected', async () => {
    vi.useFakeTimers()
    const client = createQueryClient()
    const { result } = setup([track('a')], client)
    const peaks = Array.from({ length: 200 }, (_, i) => (i >= 20 ? 0.5 : 0.0005))
    ;(window as unknown as { api: { waveform: () => Promise<unknown> } }).api = {
      ...(window as unknown as { api: object }).api,
      waveform: async () => ({ peaks, durationSec: 100 }),
    }
    await act(async () => {
      await client.fetchQuery(waveformOptions('/music/a.wav'))
    })

    act(() => {
      vi.advanceTimersByTime(HEAVY_PROBE_GC_MS + 1_000)
    })

    expect(client.getQueryData(['waveform', '/music/a.wav'])).toBeUndefined()
    expect(result.current.tracksView[0].audioIssues?.silence).toBe(true)
    vi.useRealTimers()
  })

  it('shows a hydrated clipping verdict that carries no channel lanes', () => {
    const client = new QueryClient()
    client.setQueryData(['scanVerdict', '/music/a.wav'], { clipping: true })

    const { result } = setup([track('a')], client)

    expect(result.current.tracksView[0].audioIssues?.clipping).toBe(true)
  })

  it('puts a reopened track’s stored loudness on its row as one number, so the list sorts by it before anything is measured', () => {
    const client = new QueryClient()
    client.setQueryData(['loudnessVerdict', '/music/a.wav'], -9.5)

    const { result } = setup([track('a'), track('b')], client)

    expect(result.current.tracksView[0].lufs).toBe(-9.5)
    expect(result.current.tracksView[1].lufs).toBeUndefined()
  })

  it('puts the loudness measured this session on the row, and only its integrated number', async () => {
    const client = new QueryClient()
    const tracks = [track('a')]
    const { result } = setup(tracks, client)
    expect(result.current.tracksView[0].lufs).toBeUndefined()

    await act(async () => {
      client.setQueryData(['loudness', '/music/a.wav'], {
        integratedLufs: -7.2,
        truePeakDb: -0.1,
        lra: 4,
      })
      await new Promise(requestAnimationFrame)
    })

    expect(result.current.tracksView[0].lufs).toBe(-7.2)
    expect(result.current.tracksView[0]).not.toHaveProperty('loudness')
  })

  it('holds the verdict of a blank spectrum until a loudness says there is music', async () => {
    const client = new QueryClient()
    const blank = { cutoffHz: 22050, sampleRateHz: 44100, processed: false, hasKnee: false }
    const landed = async (key: string, data: unknown) => {
      await act(async () => {
        client.setQueryData([key, '/music/a.wav'], data)
        await new Promise((r) => setTimeout(r, LIST_REFRESH_MS + 50))
      })
    }
    client.setQueryData(['spectrumVerdict', '/music/a.wav'], { ...blank, fineStepDb: 0 })
    const { result } = setup([track('a')], client)
    const quality = () => trackQuality(result.current.tracksView[0])
    expect(quality()).toBe('unanalyzed')
    expect(needsAnalysis(result.current.tracksView[0])).toBe(true)
    await landed('loudness', null)
    expect(quality()).toBe('unanalyzed')
    expect(needsAnalysis(result.current.tracksView[0])).toBe(false)
    // A reopened session has only the number, which is enough above the gate.
    await landed('loudnessVerdict', -10.3)
    expect(quality()).toBe('good')
  })

  it('tells the row of a track the loudness found no signal in, and keeps its view stable', async () => {
    const client = new QueryClient()
    const verdict = { cutoffHz: 22050, sampleRateHz: 44100, processed: false, hasKnee: false }
    client.setQueryData(['spectrumVerdict', '/music/a.wav'], verdict)
    const { result, rerender } = setup([track('a')], client)
    expect(trackQuality(result.current.tracksView[0])).toBe('good')

    await act(async () => {
      client.setQueryData(['loudness', '/music/a.wav'], { integratedLufs: -70, truePeakDb: null })
      await new Promise(requestAnimationFrame)
    })

    const [view] = result.current.tracksView
    expect(trackQuality(view)).toBe('silent')
    rerender({ tracks: [track('a')] })
    expect(result.current.tracksView[0].spectrum).toBe(view.spectrum)
  })

  // A reopened library hydrates verdicts only, never the images, so a verdict on its own
  // has to be enough for the dot.
  it('shows a hydrated verdict that carries no image', () => {
    const client = new QueryClient()
    const { image: _image, ...verdict } = spectrum
    client.setQueryData(['spectrumVerdict', '/music/a.wav'], verdict)

    const { result } = setup([track('a')], client)

    expect(result.current.tracksView[0].spectrum).toEqual(verdict)
  })

  // The merge's identity stability is what keeps a progress tick from re-running the whole
  // triage pipeline: the snapshot the list reads must only change identity when a probe
  // result actually changes, never merely because App re-rendered.
  it('keeps the same view identity across a re-render that changed nothing', () => {
    const client = new QueryClient()
    client.setQueryData(['spectrogram', '/music/a.wav'], spectrum)
    const tracks = [track('a')]
    const { result, rerender } = setup(tracks, client)
    const first = result.current.tracksView

    rerender({ tracks })

    expect(result.current.tracksView).toBe(first)
  })

  // The load-bearing perf contract: during an "analyze all" sweep every probe completion
  // fires a cache event, and rebuilding the whole positional snapshot (a slot read for every
  // one of N tracks) on each one is the O(N)-per-event cost that makes a big crate's list
  // tick. A probe landing for one track must read only that track's slot, never all N — so a
  // probe event costs exactly one slot read, whatever the crate size.
  it('patches one slot on a probe event instead of rebuilding the whole snapshot', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    const client = new QueryClient()
    const tracks = ['a', 'b', 'c'].map((id) => track(id))
    const { result } = setup(tracks, client)
    // Spy AFTER mount so the initial full build isn't counted — we're measuring the per-event
    // cost, which is what a sweep pays hundreds of times.
    const buildSpy = vi.spyOn(snapshot, 'buildCacheSnapshot')
    const patchSpy = vi.spyOn(snapshot, 'patchSnapshot')

    // A single probe finishes for track b — the shape every sweep tick produces.
    act(() => {
      client.setQueryData(['spectrogram', '/music/b.wav'], spectrum)
    })
    act(() => vi.advanceTimersToNextFrame())

    // The new verdict is visible…
    expect(result.current.tracksView[1].spectrum).toEqual(spectrum)
    // …reached by patching track b's slot (index 1) directly — setQueryData fires more than
    // one cache event, but each is the same O(1) targeted patch, never a full rebuild over N.
    expect(patchSpy).toHaveBeenCalledWith(
      expect.anything(),
      1,
      '/music/b.wav',
      expect.any(Function),
    )
    expect(buildSpy).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('repaints once per frame however many probes land in it, so a sweep does not rerun the whole list chain per probe', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    setApi()
    const client = new QueryClient()
    const tracks = ['a', 'b', 'c'].map((id) => track(id))
    let renders = 0
    const { result } = renderHook(
      () => {
        renders += 1
        const viewCache = useRef(new Map<string, ViewCacheEntry>())
        return useTracksView(tracks, viewCache, 'appleMusic')
      },
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    )
    const before = renders

    for (const t of tracks) act(() => client.setQueryData(['spectrogram', t.inputPath], spectrum))
    act(() => vi.advanceTimersToNextFrame())

    expect(renders - before).toBe(1)
    expect(result.current.tracksView.map((t) => t.spectrum)).toEqual([spectrum, spectrum, spectrum])
    vi.useRealTimers()
  })

  // Each repaint reruns the whole list chain (playlist view, filters, sort, counts), and a
  // sweep over 20,000 tracks landing a probe nearly every frame kept the renderer busy half
  // the time. The first verdict still shows on the next frame, so a row hovered on its own
  // answers at once; the ones that follow within LIST_REFRESH_MS wait and paint together.
  // Hovering a row starts its fetch and lands the cached result a moment later. Marking the
  // row as analysing is no reason to spend the immediate paint: it would hold the result
  // that follows for the rest of the window, and the dot would trail the hover by 500 ms.
  it('shows a hovered row’s result on the next frame, not held behind its own analysing mark', async () => {
    vi.useFakeTimers({
      toFake: [
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'setTimeout',
        'clearTimeout',
        'performance',
      ],
    })
    const client = new QueryClient()
    const { result } = setup([track('a')], client)

    await act(async () => {
      void client.fetchQuery({
        queryKey: ['spectrogram', '/music/a.wav'],
        queryFn: () => new Promise((resolve) => setTimeout(() => resolve(spectrum), 150)),
      })
      vi.advanceTimersToNextFrame()
      await vi.advanceTimersByTimeAsync(150)
      vi.advanceTimersToNextFrame()
    })

    expect(result.current.tracksView[0].spectrum).toEqual(spectrum)
  })

  it('paints a lone verdict at once but gathers the ones right after it into one repaint', () => {
    vi.useFakeTimers({
      toFake: [
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'setTimeout',
        'clearTimeout',
        'Date',
      ],
    })
    setApi()
    const client = new QueryClient()
    const tracks = ['a', 'b', 'c'].map((id) => track(id))
    let renders = 0
    const { result, rerender } = renderHook(
      () => {
        renders += 1
        const viewCache = useRef(new Map<string, ViewCacheEntry>())
        return useTracksView(tracks, viewCache, 'appleMusic')
      },
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    )
    const before = renders

    act(() => client.setQueryData(['spectrogram', '/music/a.wav'], spectrum))
    act(() => vi.advanceTimersToNextFrame())
    expect(renders - before).toBe(1)
    expect(result.current.tracksView[0].spectrum).toEqual(spectrum)

    act(() => client.setQueryData(['spectrogram', '/music/b.wav'], spectrum))
    act(() => vi.advanceTimersToNextFrame())
    act(() => client.setQueryData(['spectrogram', '/music/c.wav'], spectrum))
    act(() => vi.advanceTimersToNextFrame())
    expect(renders - before).toBe(1)
    expect(result.current.tracksView[1].spectrum).toBeUndefined()
    // App re-renders for its own reasons all through a sweep (the progress count ticks per
    // track); one of those must not carry the held verdicts in and rerun the chain early.
    rerender()
    expect(result.current.tracksView[1].spectrum).toBeUndefined()
    const afterRerender = renders

    act(() => vi.advanceTimersByTime(LIST_REFRESH_MS))
    act(() => vi.advanceTimersToNextFrame())
    expect(renders - afterRerender).toBe(1)
    expect(result.current.tracksView.map((t) => t.spectrum)).toEqual([spectrum, spectrum, spectrum])
    vi.useRealTimers()
  })

  // The patch reads one slot, but finding that slot must not cost a pass over the whole
  // cache either: a big crate holds tens of thousands of queries and a sweep fires tens of
  // thousands of events, so indexing the cache per event is quadratic over the sweep.
  it('patches a probe event without walking the whole query cache', () => {
    const client = new QueryClient()
    const tracks = ['a', 'b', 'c'].map((id) => track(id))
    setup(tracks, client)
    const getAllSpy = vi.spyOn(client.getQueryCache(), 'getAll')

    act(() => {
      client.setQueryData(['spectrogram', '/music/b.wav'], spectrum)
    })

    expect(getAllSpy).not.toHaveBeenCalled()
  })

  // Every keystroke in the editor and every progress tick mints a new tracks array over the
  // same files. The snapshot only depends on which file sits at which position, so rebuilding
  // it (a cache lookup per track per family) on those ticks is O(N) spent on nothing.
  it('keeps the snapshot when an edit changes a track but not the set of files', () => {
    const client = new QueryClient()
    const a = track('a')
    const b = track('b')
    const { rerender } = setup([a, b], client)
    const buildSpy = vi.spyOn(snapshot, 'buildCacheSnapshot')

    rerender({ tracks: [{ ...a, meta: { ...a.meta, title: 'Edited' } }, b] })

    expect(buildSpy).not.toHaveBeenCalled()
  })

  // The "already in your library" match folds artist and title for every track it checks, so
  // a tick that changed one row must not re-match the other N-1: their cached views stand.
  it('matches only the changed track against the library on a re-render', async () => {
    const client = new QueryClient()
    client.setQueryData(
      ['library-membership', 'engineDj'],
      [{ title: 'Strobe', artist: 'deadmau5', durationSec: 600, persistentId: 'P1' }],
    )
    const a = track('a', { title: 'Strobe', artist: 'deadmau5' })
    const b = track('b', { title: 'Ghosts', artist: 'deadmau5' })
    const { result, rerender } = setup([a, b], client, 'engineDj')
    await vi.waitFor(() => expect(result.current.libraryIndex).not.toBeNull())
    expect(result.current.tracksView[0].inLibrary).toBe(true)
    const matchSpy = vi.spyOn(appleMusicLibrary, 'isInLibrary')

    rerender({ tracks: [a, { ...b, meta: { ...b.meta, comment: 'edited' } }] })

    expect(matchSpy).toHaveBeenCalledTimes(1)
    expect(result.current.tracksView[0].inLibrary).toBe(true)
  })

  // The counterpart: a real change to the track set (an import, a removal, a reorder) does
  // need a fresh positional snapshot, so the full rebuild must run for that. Only a probe
  // event on an unchanged set is spared it.
  it('rebuilds the snapshot when the track set itself changes', () => {
    const client = new QueryClient()
    const a = track('a')
    const { rerender } = setup([a], client)
    const buildSpy = vi.spyOn(snapshot, 'buildCacheSnapshot')

    rerender({ tracks: [a, track('b')] })
    expect(buildSpy).toHaveBeenCalledTimes(1)
  })
})
