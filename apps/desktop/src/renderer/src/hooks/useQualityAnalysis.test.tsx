// @vitest-environment jsdom
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SpectrumResult } from '../../../shared/types'
import { removeAnalysisQueries } from '../lib/analysisQueries'
import { createQueryClient } from '../lib/queryClient'
import type { TrackItem } from '../types'
import { useQualityAnalysis } from './useQualityAnalysis'
import { spectrumVerdictKey } from './useSpectrogram'
import { scanVerdictKey, waveformOptions, waveVerdictKey } from './useWaveform'

const spectrum = { cutoffKHz: 20 } as unknown as SpectrumResult

function track(id: string, over: Partial<TrackItem> = {}): TrackItem {
  return {
    id,
    inputPath: `/music/${id}.wav`,
    fileName: `${id}.wav`,
    query: '',
    status: 'idle',
    listLabel: id,
    meta: {} as TrackItem['meta'],
    ...over,
  }
}

function wrapper(): ({ children }: { children: React.ReactNode }) => React.JSX.Element {
  const client = createQueryClient()
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function setApi(over: Record<string, unknown>): void {
  ;(window as unknown as { api: unknown }).api = {
    spectrogram: vi.fn().mockResolvedValue(spectrum),
    waveform: vi.fn().mockResolvedValue(null),
    waveformScan: vi.fn().mockResolvedValue(null),
    loudness: vi.fn().mockResolvedValue(null),
    clicks: vi.fn().mockResolvedValue(null),
    bpm: vi.fn().mockResolvedValue(null),
    key: vi.fn().mockResolvedValue(null),
    properties: vi.fn().mockResolvedValue(null),
    onWindowFocus: () => () => {},
    djAppRunning: vi.fn().mockResolvedValue(false),
    ...over,
  }
}

afterEach(() => vi.restoreAllMocks())

describe('useQualityAnalysis', () => {
  // The sweep is the bulk "check the whole folder for fake-lossless rips" action: it must
  // measure every not-yet-analyzed track exactly once and leave already-measured ones
  // (those with a spectrum) alone, then return to idle.
  it('analyzes only the not-yet-measured tracks and ends idle', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    setApi({ spectrogram })
    const targetsRef = {
      current: [
        track('a'),
        track('b', { spectrum }), // already measured — skipped
        track('c'),
      ],
    }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    const measured = spectrogram.mock.calls.map((c) => c[0]).sort()
    expect(measured).toEqual(['/music/a.wav', '/music/c.wav'])
  })

  // Its row has no verdict until the loudness is in, and the hover that read the spectrum
  // never asks for it.
  it('measures the loudness of a track whose blank spectrum was read on its own', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    const loudness = vi.fn().mockResolvedValue(null)
    setApi({ spectrogram, loudness })
    const blank = {
      cutoffHz: 22050,
      sampleRateHz: 44100,
      hasKnee: false,
      processed: false,
      fineStepDb: 0,
    }
    const targetsRef = {
      current: [
        track('a', { spectrum: blank as SpectrumResult }),
        track('b', { spectrum: { ...blank, fineStepDb: 0.2 } as SpectrumResult }),
      ],
    }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })
    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())
    expect(loudness.mock.calls.map((c) => c[0])).toEqual(['/music/a.wav'])
    expect(spectrogram).not.toHaveBeenCalled()
  })

  // Opening a playlist hands the sweep every track in it. One whose verdict the list already
  // holds still needs its wave and scan for the silence and clipping filters, but redoing its
  // spectrum cost 2.4 s a track and re-measured an 8000-track library the night had covered.
  it('lets go of each swept wave, scan and spectrum once its verdict is filed, so a big library never holds them all at once', async () => {
    setApi({
      waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 0.9], rms: [0.2, 0.4], durationSec: 2 }),
      waveformScan: vi.fn().mockResolvedValue({ clipped: [false, true] }),
    })
    const client = createQueryClient()
    const targetsRef = { current: [track('a'), track('b')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    for (const path of ['/music/a.wav', '/music/b.wav']) {
      await waitFor(() => {
        expect(client.getQueryData(['waveform', path])).toBeUndefined()
        expect(client.getQueryData(['waveformScan', path])).toBeUndefined()
        expect(client.getQueryData(['spectrogram', path])).toBeUndefined()
      })
      expect(client.getQueryData(waveVerdictKey(path))).toEqual({ silence: expect.any(Boolean) })
      expect(client.getQueryData(scanVerdictKey(path))).toEqual({ clipping: true })
      expect(client.getQueryData(spectrumVerdictKey(path))).toEqual(spectrum)
    }
  })

  it('keeps the wave of the track the editor is showing while the sweep passes over it', async () => {
    setApi({
      waveform: vi.fn().mockResolvedValue({ peaks: [0.5, 0.9], rms: [0.2, 0.4], durationSec: 2 }),
    })
    const client = createQueryClient()
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(
      () => ({
        sweep: useQualityAnalysis({ targetsRef }),
        shown: useQuery(waveformOptions('/music/a.wav')),
      }),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      },
    )

    act(() => result.current.sweep.analyzeAllQuality())
    await waitFor(() => expect(result.current.sweep.analysis).toBeNull())
    await new Promise((r) => setTimeout(r, 20))

    expect(client.getQueryData(['waveform', '/music/a.wav'])).toEqual({
      peaks: [0.5, 0.9],
      rms: [0.2, 0.4],
      durationSec: 2,
    })
  })

  it('leaves the spectrum of a handed-in track that already has its verdict', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    const waveform = vi.fn().mockResolvedValue(null)
    setApi({ spectrogram, waveform })
    const known = track('b', { spectrum })
    const targetsRef = { current: [known] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality([known]))
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(waveform.mock.calls.map((c) => c[0])).toEqual(['/music/b.wav'])
    expect(spectrogram).not.toHaveBeenCalled()
  })

  // Clipping is the second attention-filter fact, and since the clip/channel scan
  // split into its own probe it no longer rides the peaks wave. The sweep must decode
  // that scan too, or one "analyze all" would fill the silence bucket collection-wide
  // but leave the clipping bucket empty for every track the user never opened.
  it('decodes the clip scan for each not-yet-measured track', async () => {
    const waveformScan = vi.fn().mockResolvedValue(null)
    setApi({ waveformScan })
    const targetsRef = { current: [track('a'), track('b', { spectrum }), track('c')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    const scanned = waveformScan.mock.calls.map((c) => c[0]).sort()
    expect(scanned).toEqual(['/music/a.wav', '/music/c.wav'])
  })

  it('asks for the clip scan alongside the wave, so both ride one decode instead of two', async () => {
    let release: (v: null) => void = () => {}
    const waveform = vi.fn().mockReturnValue(
      new Promise<null>((r) => {
        release = r
      }),
    )
    const waveformScan = vi.fn().mockResolvedValue(null)
    setApi({ waveform, waveformScan })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(waveformScan).toHaveBeenCalled())
    await act(async () => release(null))
    await waitFor(() => expect(result.current.analysis).toBeNull())
  })

  it('asks for the clip scan in the background lane, so it never queues ahead of the track on screen', async () => {
    const waveformScan = vi.fn().mockResolvedValue(null)
    setApi({ waveformScan })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(waveformScan).toHaveBeenCalledWith('/music/a.wav', 'low')
  })

  it('gives every track its quality verdict before measuring any detail, so the list fills first', async () => {
    const order: string[] = []
    const spectrogram = vi.fn(async (path: string) => {
      order.push(`spectrum ${path}`)
      return spectrum
    })
    const loudness = vi.fn(async (path: string) => {
      order.push(`loudness ${path}`)
      return null
    })
    setApi({ spectrogram, loudness })
    const ids = ['a', 'b', 'c', 'd', 'e']
    const targetsRef = { current: ids.map((id) => track(id)) }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    const lastSpectrum = order.findLastIndex((s) => s.startsWith('spectrum'))
    const firstLoudness = order.findIndex((s) => s.startsWith('loudness'))
    expect(loudness).toHaveBeenCalledTimes(ids.length)
    expect(firstLoudness).toBeGreaterThan(lastSpectrum)
  })

  it('counts the details pass on its own once every verdict is in', async () => {
    let release: (v: null) => void = () => {}
    const loudness = vi.fn().mockReturnValue(
      new Promise<null>((r) => {
        release = r
      }),
    )
    setApi({ loudness })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() =>
      expect(result.current.analysis).toEqual({ done: 0, total: 1, stage: 'details' }),
    )
    await act(async () => release(null))
    await waitFor(() => expect(result.current.analysis).toBeNull())
  })

  // A second trigger while a sweep is already running must not start a competing pass.
  it('ignores a re-trigger while a sweep is in flight', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn().mockReturnValue(gate)
    setApi({ spectrogram })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    act(() => result.current.analyzeAllQuality()) // re-trigger mid-sweep

    await act(async () => {
      release(spectrum)
      await gate
    })
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(spectrogram).toHaveBeenCalledTimes(1)
  })

  // A file ffmpeg can't read is swallowed so it doesn't abort the sweep, but the user must
  // still learn it went unmeasured rather than have it pass as a silently-skipped track that
  // looks the same as one never measured. The run reports how many files failed, once at the
  // end — never per file, which would bury the list under toasts on a bad folder.
  it('reports how many files failed to analyze, once when the sweep ends', async () => {
    const spectrogram = vi.fn(async (path: string) => {
      if (path === '/music/b.wav') throw new Error('unreadable')
      return spectrum
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c')] }
    const onErrors = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onErrors }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(onErrors).toHaveBeenCalledTimes(1)
    expect(onErrors).toHaveBeenCalledWith(['b'])
  })

  // Dropping a folder and converting it in place right away is the in-place recipe: the
  // export evicts the track's analyses while the import sweep is still measuring it. That
  // cancellation was reported as "could not analyze" and flagged the row, an error the
  // user never caused, about a file that is perfectly readable.
  it('re-measures a track whose analysis an in-place export evicted, without reporting it failed', async () => {
    let release: () => void = () => {}
    const spectrogram = vi
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(spectrum))))
      .mockResolvedValue(spectrum)
    setApi({ spectrogram })
    const client = createQueryClient()
    const targetsRef = { current: [track('a')] }
    const onErrors = vi.fn()
    const onMeasured = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onErrors, onMeasured }), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(1))
    act(() => removeAnalysisQueries(client, ['/music/a.wav']))
    release()
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(onErrors).not.toHaveBeenCalled()
    expect(spectrogram).toHaveBeenCalledTimes(2)
    expect(onMeasured).toHaveBeenCalledWith('a')
  })

  // Removing duplicates from a folder review while the import sweep still runs is the
  // review-a-folder recipe: the removed copy was already in the running pass, so the sweep
  // went on to measure a file that no longer exists and reported it "could not analyze".
  it('skips a track removed from the list while the sweep was still running', async () => {
    const waiting: (() => void)[] = []
    const spectrogram = vi.fn(
      (path: string) =>
        new Promise((resolve) =>
          path === '/music/d.wav' ? resolve(spectrum) : waiting.push(() => resolve(spectrum)),
        ),
    )
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c'), track('d')] }
    const onErrors = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onErrors }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(waiting).toHaveLength(3))
    act(() => {
      targetsRef.current = targetsRef.current.filter((t) => t.id !== 'd')
      result.current.forgetTracks(['d'])
    })
    for (const release of waiting) release()
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(spectrogram.mock.calls.map(([path]) => path)).not.toContain('/music/d.wav')
    expect(onErrors).not.toHaveBeenCalled()
  })

  // A count alone is a dead end: "12 files could not be analyzed" for four seconds, and
  // no way to tell WHICH twelve out of six hundred, let alone retry them. The import
  // already flags its own failed rows (metaReadFailed) so they can be found and dealt
  // with; the sweep threw that identity away in its catch.
  it('names the tracks that failed so their rows can be flagged', async () => {
    const spectrogram = vi.fn(async (path: string) => {
      if (path === '/music/a.wav' || path === '/music/c.wav') throw new Error('unreadable')
      return spectrum
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c')] }
    const onErrors = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onErrors }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(onErrors).toHaveBeenCalledWith(expect.arrayContaining(['a', 'c']))
    expect((onErrors.mock.calls.at(-1) as [string[]])[0]).toHaveLength(2)
  })

  // The other half of the flag: onErrors only fires when something failed, so nothing
  // would ever clear a mark left by an earlier run. A track that measures cleanly says
  // so, and the row drops its warning.
  it('reports each track that measured cleanly, so a stale failure mark can clear', async () => {
    const spectrogram = vi.fn(async (path: string) => {
      if (path === '/music/b.wav') throw new Error('unreadable')
      return spectrum
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b')] }
    const onMeasured = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onMeasured }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(onMeasured).toHaveBeenCalledWith('a')
    expect(onMeasured).not.toHaveBeenCalledWith('b')
  })

  // A clean sweep (every file measured) leaves the user undisturbed — the error report fires
  // only when something actually failed, so a good folder shows no "0 failed" noise.
  it('does not report errors when every file analyzes cleanly', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b')] }
    const onErrors = vi.fn()
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef, onErrors }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(onErrors).not.toHaveBeenCalled()
  })

  it('runs the full analysis set for each not-yet-measured track', async () => {
    const loudness = vi.fn().mockResolvedValue(null)
    const clicks = vi.fn().mockResolvedValue(null)
    const bpm = vi.fn().mockResolvedValue(null)
    const key = vi.fn().mockResolvedValue(null)
    const properties = vi.fn().mockResolvedValue(null)
    setApi({ loudness, clicks, bpm, key, properties })
    const targetsRef = { current: [track('a'), track('b', { spectrum }), track('c')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    for (const probe of [loudness, clicks, bpm, key, properties]) {
      const paths = probe.mock.calls.map((c) => c[0]).sort()
      expect(paths).toEqual(['/music/a.wav', '/music/c.wav'])
    }
  })

  it('picks up tracks appended to targets while a sweep is running', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    let first = true
    const spectrogram = vi.fn((_path: string): Promise<SpectrumResult> => {
      if (first) {
        first = false
        return gate
      }
      return Promise.resolve(spectrum)
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    act(() => result.current.analyzeAllQuality())
    // A new import lands while 'a' is still decoding.
    targetsRef.current = [track('a', { spectrum }), track('b')]
    await act(async () => {
      release(spectrum)
      await gate
    })
    await waitFor(() => expect(result.current.analysis).toBeNull())

    const measured = spectrogram.mock.calls.map((c) => c[0]).sort()
    expect(measured).toEqual(['/music/a.wav', '/music/b.wav'])
  })

  // cancelAnalysis must leave no trace of the run it stopped: an import queued via
  // pendingRef (Task 3's explicit-candidates path) but not yet swept must not resurrect
  // itself the next time analyzeAllQuality runs, the same way cancelAutoMatch clears its
  // own queue on cancel.
  it('drops a queued-but-unswept import when the sweep is cancelled', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((path: string): Promise<SpectrumResult> => {
      if (path === '/music/a.wav') return gate
      return Promise.resolve(spectrum)
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    act(() => result.current.analyzeAllQuality())
    // An import lands mid-sweep, queued via pendingRef since targetsRef hasn't caught up yet.
    act(() => result.current.analyzeAllQuality([track('z')]))
    act(() => result.current.cancelAnalysis())
    await act(async () => {
      release(spectrum)
      await gate
    })
    await waitFor(() => expect(result.current.analysis).toBeNull())

    spectrogram.mockClear()
    targetsRef.current = []
    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(spectrogram).not.toHaveBeenCalledWith('/music/z.wav')
  })

  // The Task-3 mechanism: an import's onMetaLoaded can call analyzeAllQuality with an
  // explicit track before targetsRef's render has caught up with it. That track must
  // survive the runningRef guard (via pendingRef) and be drained by the finally's relaunch
  // once the in-flight sweep finishes, not be dropped on the floor.
  it('drains a track handed to analyzeAllQuality explicitly while a sweep is running', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((path: string): Promise<SpectrumResult> => {
      if (path === '/music/a.wav') return gate
      return Promise.resolve(spectrum)
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    act(() => result.current.analyzeAllQuality())
    // 'b' isn't in targetsRef yet — mirrors onMetaLoaded firing ahead of the render.
    act(() => result.current.analyzeAllQuality([track('b')]))
    await act(async () => {
      release(spectrum)
      await gate
    })
    await waitFor(() => expect(result.current.analysis).toBeNull())

    const measured = spectrogram.mock.calls.map((c) => c[0]).sort()
    expect(measured).toEqual(['/music/a.wav', '/music/b.wav'])
  })
})

describe('useQualityAnalysis with a big library', () => {
  it('looks each queued track up without rescanning the whole library, so a sweep of thousands stays linear', async () => {
    setApi({})
    const size = 200
    let reads = 0
    const listed = Array.from({ length: size }, (_, i) => track(`listed${i}`, { spectrum }))
    const counted = new Proxy(listed, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
        return Reflect.get(target, key, receiver)
      },
    })
    const targetsRef = { current: counted }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })
    const queued = Array.from({ length: size }, (_, i) => track(`queued${i}`))

    act(() => result.current.analyzeAllQuality(queued))
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(reads).toBeLessThan(size * 10)
  })
})

describe('useQualityAnalysis removed tracks', () => {
  // Reported as "13 tracks loaded but the sweep says 87/621": pendingRef holds every track an
  // import enqueued, and until now nothing ever took a removed one back out — only measuring it
  // did. So emptying a 621-track crate down to 13 left 608 ghosts in the queue, and the sweep
  // kept spawning ffmpeg over files (on a network share) the user had already taken out of the
  // list. The count the user sees must reflect the crate, and the ffmpeg work must stop.
  it('drops removed tracks from the pending queue instead of sweeping them', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    setApi({ spectrogram })
    // The crate is empty by the time the sweep runs: every candidate below reaches it only
    // through pendingRef, exactly like a track enqueued by an import that was then removed.
    const targetsRef = { current: [] as TrackItem[] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    const ghosts = [track('gone-1'), track('gone-2')]
    act(() => result.current.forgetTracks(ghosts.map((t) => t.id)))
    act(() => result.current.analyzeAllQuality(ghosts))

    await waitFor(() => expect(result.current.analysis).toBeNull())
    expect(spectrogram).not.toHaveBeenCalled()
  })

  // The queue exists to cover the render lag between an import's onMetaLoaded and the row
  // reaching targetsRef, so forgetting must be surgical: a track that was never removed has
  // to stay queued and still get measured.
  it('keeps queued tracks that were not removed', async () => {
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    setApi({ spectrogram })
    const targetsRef = { current: [] as TrackItem[] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    const keep = track('keep')
    act(() => result.current.forgetTracks(['unrelated']))
    act(() => result.current.analyzeAllQuality([keep]))

    await waitFor(() => expect(result.current.analysis).toBeNull())
    expect(spectrogram).toHaveBeenCalledWith('/music/keep.wav', expect.anything())
  })
})

describe('useQualityAnalysis renamed tracks', () => {
  // A user's log listed dozens of files as missing mid-session, in pairs like
  // "[MD Records] 2002.mp3" then "[Hot Pizza Records] 2001.mp3": an in-place conversion
  // renames the file to its new match while the sweep still holds the row it queued.
  // Probed at the old path, the track reads as gone although it sits right beside it.
  it('measures a track at the path it has when its turn comes, not the one it was queued with', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((path: string): Promise<SpectrumResult> => {
      if (path.startsWith('/music/d')) return Promise.resolve(spectrum)
      return gate
    })
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c'), track('d')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), { wrapper: wrapper() })

    act(() => result.current.analyzeAllQuality())
    targetsRef.current = [
      track('a'),
      track('b'),
      track('c'),
      track('d', { inputPath: '/music/d-renamed.wav', fileName: 'd-renamed.wav' }),
    ]
    await act(async () => {
      release(spectrum)
      await gate
    })
    await waitFor(() => expect(result.current.analysis).toBeNull())

    expect(spectrogram).not.toHaveBeenCalledWith('/music/d.wav', expect.anything())
    expect(spectrogram).toHaveBeenCalledWith('/music/d-renamed.wav', expect.anything())
  })
})

describe('useQualityAnalysis after unmount', () => {
  // The sweep outlives nothing: once the view that owns it is gone, a probe resolving late
  // must neither start the next track's ffmpeg pass nor touch React state. Touching state
  // after the window is torn down is what threw "window is not defined" out of the suite.
  it('stops starting tracks once the owner unmounts', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((): Promise<SpectrumResult> => gate)
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c'), track('d')] }
    const { result, unmount } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(3))
    unmount()
    release(spectrum)
    await gate
    await new Promise((r) => setTimeout(r, 20))

    expect(spectrogram).not.toHaveBeenCalledWith('/music/d.wav', expect.anything())
  })

  it('leaves React state alone when a probe lands after the owner unmounted', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((): Promise<SpectrumResult> => gate)
    setApi({ spectrogram })
    const targetsRef = { current: [track('a')] }
    const onMeasured = vi.fn()
    const { result, unmount } = renderHook(() => useQualityAnalysis({ targetsRef, onMeasured }), {
      wrapper: wrapper(),
    })
    const rejections: unknown[] = []
    const onRejection = (err: unknown): void => {
      rejections.push(err)
    }
    process.on('unhandledRejection', onRejection)

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(spectrogram).toHaveBeenCalled())
    unmount()
    const event = vi.spyOn(window, 'event', 'get').mockImplementation(() => {
      throw new ReferenceError('window is not defined')
    })
    release(spectrum)
    await vi.waitFor(() => expect(onMeasured).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    event.mockRestore()
    process.off('unhandledRejection', onRejection)

    expect(rejections).toEqual([])
  })

  // A DJ starts the sweep, browses other folders and leaves it running expecting the whole
  // library done. The folder in front of them goes first, but leaving one must never stop
  // the rest: setting it aside left most of a big library unanalysed for good.
  it('measures the open playlist first and still finishes the ones left behind', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const order: string[] = []
    const spectrogram = vi.fn((path: string): Promise<SpectrumResult> => {
      order.push(path)
      return order.length <= 3 ? gate : Promise.resolve(spectrum)
    })
    setApi({ spectrogram })
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    const targetsRef = { current: ids.map((id) => track(id)) }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(3))
    targetsRef.current = [track('e'), track('f')]
    act(() => result.current.scopeTo((t) => t.id === 'e' || t.id === 'f'))

    expect(result.current.analysis).toEqual({ done: 0, total: 6, stage: 'quality' })
    release(spectrum)
    await waitFor(() => expect(result.current.analysis).toBeNull())
    expect(order.slice(3)).toEqual(['/music/e.wav', '/music/f.wav', '/music/d.wav'])
  })

  // A row removed from the list is out of every playlist for good: setting it aside on a
  // switch would bring it back into a later sweep, counted as work over a file that is gone.
  it('never sets aside a removed row for a later sweep', async () => {
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    const spectrogram = vi.fn((): Promise<SpectrumResult> => gate)
    setApi({ spectrogram })
    const targetsRef = { current: [track('a'), track('b'), track('c'), track('d')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(3))
    act(() => result.current.forgetTracks(['d']))
    targetsRef.current = [track('a'), track('b'), track('c')]
    act(() => result.current.scopeTo((t) => t.id === 'a'))
    release(spectrum)
    await waitFor(() => expect(result.current.analysis).toBeNull())
    targetsRef.current = []

    act(() => result.current.scopeTo(null))

    expect(result.current.analysis).toBeNull()
  })
})

describe('useQualityAnalysis in the background', () => {
  // A DJ who drops 500 tracks and switches to the browser came back to a sweep that had
  // not started, because it waited for the window. It only has a reason to wait when a
  // DJ program is open, where ffmpeg could cost the set.
  it('keeps sweeping behind another window when no DJ program is open', async () => {
    let setFocused: (focused: boolean) => void = () => {}
    const spectrogram = vi.fn().mockResolvedValue(spectrum)
    setApi({
      spectrogram,
      djAppRunning: vi.fn().mockResolvedValue(false),
      onWindowFocus: (cb: (focused: boolean) => void) => {
        setFocused = cb
        return () => {}
      },
    })
    const targetsRef = { current: [track('a'), track('b')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => setFocused(false))
    act(() => result.current.analyzeAllQuality())

    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(2))
    expect(result.current.slowed).toBe(false)
  })

  it('slows to one track at a time behind another window while a DJ program is open, instead of stopping', async () => {
    let setFocused: (focused: boolean) => void = () => {}
    let inFlight = 0
    let most = 0
    const spectrogram = vi.fn(async () => {
      inFlight += 1
      most = Math.max(most, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight -= 1
      return spectrum
    })
    setApi({
      spectrogram,
      djAppRunning: vi.fn().mockResolvedValue(true),
      onWindowFocus: (cb: (focused: boolean) => void) => {
        setFocused = cb
        return () => {}
      },
    })
    const targetsRef = { current: [track('a'), track('b'), track('c'), track('d')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => setFocused(false))
    await waitFor(() => expect(window.api.djAppRunning).toHaveBeenCalled())
    await act(async () => {
      await window.api.djAppRunning()
    })
    act(() => result.current.analyzeAllQuality())

    await waitFor(() => expect(result.current.slowed).toBe(true))
    await waitFor(() => expect(spectrogram).toHaveBeenCalledTimes(4))
    expect(most).toBe(1)
  })

  it('goes back to full speed when Surco comes forward again', async () => {
    let setFocused: (focused: boolean) => void = () => {}
    setApi({
      djAppRunning: vi.fn().mockResolvedValue(true),
      onWindowFocus: (cb: (focused: boolean) => void) => {
        setFocused = cb
        return () => {}
      },
    })
    let release: (v: SpectrumResult) => void = () => {}
    const gate = new Promise<SpectrumResult>((r) => {
      release = r
    })
    ;(window.api as unknown as { spectrogram: unknown }).spectrogram = vi.fn().mockReturnValue(gate)
    const targetsRef = { current: [track('a'), track('b')] }
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef }), {
      wrapper: wrapper(),
    })

    act(() => setFocused(false))
    await waitFor(() => expect(window.api.djAppRunning).toHaveBeenCalled())
    await act(async () => {
      await window.api.djAppRunning()
    })
    act(() => result.current.analyzeAllQuality())
    await waitFor(() => expect(result.current.slowed).toBe(true))

    act(() => setFocused(true))

    expect(result.current.slowed).toBe(false)
    await waitFor(() => expect(window.api.spectrogram).toHaveBeenCalledTimes(2))
    await act(async () => release(spectrum))
    await waitFor(() => expect(result.current.analysis).toBeNull())
  })

  it('is not slowed while idle, since an unfocused window with nothing to sweep holds nothing back', () => {
    let setFocused: (focused: boolean) => void = () => {}
    setApi({
      onWindowFocus: (cb: (focused: boolean) => void) => {
        setFocused = cb
        return () => {}
      },
    })
    const { result } = renderHook(() => useQualityAnalysis({ targetsRef: { current: [] } }), {
      wrapper: wrapper(),
    })

    act(() => setFocused(false))

    expect(result.current.slowed).toBe(false)
  })
})
