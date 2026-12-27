// @vitest-environment jsdom
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  analysisOptions,
  cancellableAnalysisOptions,
  HEAVY_PROBE_GC_MS,
  removeAnalysisQueries,
  seedCachedAnalyses,
} from './analysisQueries'
import { createQueryClient } from './queryClient'

function setApi(over: Record<string, unknown>): void {
  ;(window as unknown as { api: unknown }).api = over
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('analysisOptions', () => {
  // The probe and its eviction must agree on the exact key tuple. Pinning the shape to
  // [name, path] here is what lets removeAnalysisQueries clear what the hooks cached: if
  // the factory ever built a different shape, eviction would silently miss the entry.
  it('keys every probe by [name, path] and runs the probe lazily', async () => {
    const probe = vi.fn().mockResolvedValue({ ok: true })
    const options = analysisOptions('bpm', '/m/a.wav', probe)
    expect(options.queryKey).toEqual(['bpm', '/m/a.wav'])
    // Building the options must not have run the probe — it runs only when fetched.
    expect(probe).not.toHaveBeenCalled()
    const run = options.queryFn as () => Promise<unknown>
    expect(await run()).toEqual({ ok: true })
  })

  // A waveform's peaks, a spectrogram's image and the clip/channel scan's per-bucket
  // flags are two orders of magnitude larger than the other probes' handful of numbers,
  // and the session-long default would retain every one of them until quit — a 300-track
  // crate analysed end to end never gives the heap back. These evict once nothing renders
  // them; the probe is cheap to repeat because the main process still holds the result on
  // disk. The small families keep the default.
  it('lets the heavy families evict but keeps the cheap facts for the session', () => {
    expect(HEAVY_PROBE_GC_MS).toBeGreaterThan(0)
    expect(HEAVY_PROBE_GC_MS).toBeLessThan(Number.POSITIVE_INFINITY)
    for (const name of ['waveform', 'spectrogram', 'waveformScan']) {
      expect(analysisOptions(name, '/m/a.wav', vi.fn()).gcTime).toBe(HEAVY_PROBE_GC_MS)
    }
    for (const name of ['properties', 'loudness', 'bpm', 'key', 'clicks']) {
      expect(analysisOptions(name, '/m/a.wav', vi.fn()).gcTime).toBeUndefined()
    }
  })
})

// Cancelling a path stops every read of it, and main answers them all with the null it gives
// for a file it cannot measure. Filed as one, the track read as unmeasurable until quit.
describe('an aborted read', () => {
  function abortable(client: QueryClient, results: unknown[]) {
    setApi({ cancelAnalysis: vi.fn().mockResolvedValue(undefined) })
    let settle: (value: unknown) => void = () => {}
    const probe = vi.fn(
      () =>
        new Promise((resolve) => {
          settle = resolve
          if (probe.mock.calls.length > 1) resolve(results.shift())
        }),
    )
    const wave = new QueryObserver(
      client,
      cancellableAnalysisOptions('waveform', '/m/a.wav', () => new Promise(() => {})),
    )
    const abort = (): void => {
      wave.subscribe(() => {})()
      settle(null)
    }
    return { probe, abort }
  }

  it('is read again at once while something still wants it', async () => {
    const client = createQueryClient()
    const { probe, abort } = abortable(client, [{ integratedLufs: -9 }])
    const loudness = new QueryObserver(client, analysisOptions('loudness', '/m/a.wav', probe))
    const stop = loudness.subscribe(() => {})
    abort()
    await vi.waitFor(() => expect(loudness.getCurrentResult().data).toEqual({ integratedLufs: -9 }))
    expect(probe).toHaveBeenCalledTimes(2)
    stop()
  })

  it('leaves nothing filed once nothing wants it', async () => {
    const client = createQueryClient()
    const { probe, abort } = abortable(client, [])
    const read = client.fetchQuery(analysisOptions('loudness', '/m/a.wav', probe))
    abort()
    await expect(read).rejects.toThrow()
    expect(client.getQueryData(['loudness', '/m/a.wav'])).toBeUndefined()
    expect(probe).toHaveBeenCalledOnce()
  })

  // Nobody cancelled this one: main tried and could not, and trying again would not help.
  it('is not confused with a file that cannot be measured', async () => {
    const client = createQueryClient()
    const probe = vi.fn().mockResolvedValue(null)
    await client.fetchQuery(analysisOptions('loudness', '/m/b.wav', probe))
    expect(await client.fetchQuery(analysisOptions('loudness', '/m/b.wav', probe))).toBeNull()
    expect(probe).toHaveBeenCalledOnce()
  })
})

describe('seedCachedAnalyses', () => {
  // The whole point: a fresh import's rows show their quality dot and clipping flag the
  // instant the batch IPC resolves, with no per-track probe IPC ever firing for a warm hit.
  // The spectrum lands as a verdict only: the hydration carries no image, and filing an
  // image-less entry under the editor's spectrogram key would show it a blank panel.
  it('seeds the spectrum and channel scan verdicts for a cache hit', async () => {
    const client = new QueryClient()
    setApi({
      loadCachedAnalyses: vi.fn().mockResolvedValue({
        '/m/a.wav': { spectrogram: { cutoffHz: 20000, sampleRateHz: 44100 } },
        '/m/b.wav': { scanVerdict: { clipping: true } },
      }),
    })

    await seedCachedAnalyses(client, ['/m/a.wav', '/m/b.wav'])

    expect(client.getQueryData(['spectrumVerdict', '/m/a.wav'])).toEqual({
      cutoffHz: 20000,
      sampleRateHz: 44100,
    })
    expect(client.getQueryData(['spectrogram', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['scanVerdict', '/m/b.wav'])).toEqual({ clipping: true })
    expect(client.getQueryData(['waveformScan', '/m/b.wav'])).toBeUndefined()
  })

  it('seeds the stored loudness as its number alone, never under the editor’s full loudness key', async () => {
    const client = new QueryClient()
    setApi({
      loadCachedAnalyses: vi.fn().mockResolvedValue({ '/m/a.wav': { lufs: -10.3 } }),
    })

    await seedCachedAnalyses(client, ['/m/a.wav'])

    expect(client.getQueryData(['loudnessVerdict', '/m/a.wav'])).toBe(-10.3)
    expect(client.getQueryData(['loudness', '/m/a.wav'])).toBeUndefined()
  })

  // The number alone reads the same for silence and for a track under the gate, and the row
  // must not call good quality a file with nothing in it.
  it('reads the whole stored loudness of a track at the gate, and of no other', async () => {
    const client = new QueryClient()
    const whole = { integratedLufs: -70, truePeakDb: null }
    const loudness = vi.fn().mockResolvedValue(whole)
    setApi({
      loadCachedAnalyses: vi
        .fn()
        .mockResolvedValue({ '/m/a.wav': { lufs: -10.3 }, '/m/s.wav': { lufs: -70 } }),
      loudness,
    })

    await seedCachedAnalyses(client, ['/m/a.wav', '/m/s.wav'])

    await vi.waitFor(() => expect(client.getQueryData(['loudness', '/m/s.wav'])).toEqual(whole))
    expect(loudness).toHaveBeenCalledExactlyOnceWith('/m/s.wav', 'low')
  })

  // A path with no cached entry either family must be left untouched — no placeholder,
  // no empty object — so the normal lazy probe still runs for it exactly like today.
  it('leaves a cache miss unset so the normal lazy probe still runs', async () => {
    const client = new QueryClient()
    setApi({ loadCachedAnalyses: vi.fn().mockResolvedValue({}) })

    await seedCachedAnalyses(client, ['/m/a.wav'])

    expect(client.getQueryData(['spectrumVerdict', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['scanVerdict', '/m/a.wav'])).toBeUndefined()
  })

  // A track already probed this session (e.g. an instant re-drop, or a hover prefetch
  // that beat the batch) must keep its fresher in-session result — the disk cache can be
  // older than what just landed, and clobbering it would flash a stale verdict back in.
  it('does not overwrite a query key that already has data', async () => {
    const client = new QueryClient()
    client.setQueryData(['spectrumVerdict', '/m/a.wav'], { cutoffHz: 1, sampleRateHz: 1 })
    setApi({
      loadCachedAnalyses: vi.fn().mockResolvedValue({
        '/m/a.wav': { spectrogram: { cutoffHz: 2, sampleRateHz: 2 } },
      }),
    })

    await seedCachedAnalyses(client, ['/m/a.wav'])

    expect(client.getQueryData(['spectrumVerdict', '/m/a.wav'])).toEqual({
      cutoffHz: 1,
      sampleRateHz: 1,
    })
  })

  // An empty batch (nothing new to hydrate) must not call the IPC at all — the whole
  // point is one round trip per load, not one for a no-op.
  it('skips the IPC call for an empty path list', async () => {
    const client = new QueryClient()
    const loadCachedAnalyses = vi.fn()
    setApi({ loadCachedAnalyses })

    await seedCachedAnalyses(client, [])

    expect(loadCachedAnalyses).not.toHaveBeenCalled()
  })

  // A many-hundred-track reopen must not structured-clone one giant IPC message: paths
  // are sliced into chunks of 200, one invoke per chunk, sequentially.
  it('chunks a large batch into slices of 200 paths per IPC call', async () => {
    const client = new QueryClient()
    const loadCachedAnalyses = vi.fn().mockResolvedValue({})
    setApi({ loadCachedAnalyses })
    const paths = Array.from({ length: 250 }, (_, i) => `/m/${i}.wav`)

    await seedCachedAnalyses(client, paths)

    expect(loadCachedAnalyses).toHaveBeenCalledTimes(2)
    expect(loadCachedAnalyses).toHaveBeenNthCalledWith(1, paths.slice(0, 200))
    expect(loadCachedAnalyses).toHaveBeenNthCalledWith(2, paths.slice(200))
  })

  // Hydration is opportunistic: a rejected IPC call (main process error, dropped
  // channel) must not reject the returned promise — the caller fires this without a
  // catch, so a rejection here would surface as an unhandled rejection toast.
  it('does not propagate a rejected IPC call', async () => {
    const client = new QueryClient()
    setApi({ loadCachedAnalyses: vi.fn().mockRejectedValue(new Error('ipc down')) })

    await expect(seedCachedAnalyses(client, ['/m/a.wav'])).resolves.toBeUndefined()
  })
})

describe('removeAnalysisQueries', () => {
  // The renderer caches every per-path probe for the whole session on the premise that
  // a file's facts never change. An in-place rewrite or a removed track breaks the
  // premise for one path — eviction must clear that path's facts and only that path's.
  it('drops every probe family for the path and leaves other paths alone', () => {
    const client = new QueryClient()
    const keys = [
      'properties',
      'loudness',
      'spectrogram',
      'spectrumVerdict',
      'bpm',
      'key',
      'waveform',
      'waveVerdict',
      'waveformScan',
      'scanVerdict',
      'loudnessVerdict',
    ]
    for (const key of keys) {
      client.setQueryData([key, '/m/a.wav'], { fact: key })
      client.setQueryData([key, '/m/b.wav'], { fact: key })
    }

    removeAnalysisQueries(client, ['/m/a.wav'])

    for (const key of keys) {
      expect(client.getQueryData([key, '/m/a.wav'])).toBeUndefined()
      expect(client.getQueryData([key, '/m/b.wav'])).toEqual({ fact: key })
    }
  })

  it('drops the full-size cover so the lightbox shows the artwork an update just wrote', () => {
    const client = new QueryClient()
    client.setQueryData(['coverFull', '/m/a.wav'], 'data:image/jpeg;base64,OLD')
    client.setQueryData(['coverFull', '/m/b.wav'], 'data:image/jpeg;base64,OTHER')

    removeAnalysisQueries(client, ['/m/a.wav'])

    expect(client.getQueryData(['coverFull', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['coverFull', '/m/b.wav'])).toBe('data:image/jpeg;base64,OTHER')
  })
  // A deck reads its cover once for the session: a cover changed in Editar left the deck on
  // the old artwork when the DJ came back to the player.
  it('drops the deck cover so the player shows the artwork an update just wrote', () => {
    const client = new QueryClient()
    client.setQueryData(['mix-cover', '/m/a.wav'], { thumbUrl: 'old' })
    client.setQueryData(['mix-cover', '/m/b.wav'], { thumbUrl: 'other' })

    removeAnalysisQueries(client, ['/m/a.wav'])

    expect(client.getQueryData(['mix-cover', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['mix-cover', '/m/b.wav'])).toEqual({ thumbUrl: 'other' })
  })
  // A copy's length tells another version apart; a rewritten file must not keep the old one.
  it('drops the length read for a copy comparison', () => {
    const client = new QueryClient()
    client.setQueryData(['duration', '/m/a.wav'], 447.9)
    client.setQueryData(['duration', '/m/b.wav'], 483.2)

    removeAnalysisQueries(client, ['/m/a.wav'])

    expect(client.getQueryData(['duration', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['duration', '/m/b.wav'])).toBe(483.2)
  })

  // A pair compares two files; rewriting or removing either one leaves the comparison
  // describing audio that is no longer there, whichever side of the key the path sits on.
  it('drops every copy comparison that involves an evicted path', () => {
    const client = new QueryClient()
    client.setQueryData(['pair', '/m/a.wav', '/m/b.wav'], { residualDb: -20 })
    client.setQueryData(['pair', '/m/0.wav', '/m/a.wav'], { residualDb: -20 })
    client.setQueryData(['pair', '/m/b.wav', '/m/c.wav'], { residualDb: -20 })
    const findAllSpy = vi.spyOn(client.getQueryCache(), 'findAll')

    removeAnalysisQueries(client, ['/m/a.wav'])

    expect(findAllSpy).toHaveBeenCalledTimes(1)
    expect(client.getQueryData(['pair', '/m/a.wav', '/m/b.wav'])).toBeUndefined()
    expect(client.getQueryData(['pair', '/m/0.wav', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['pair', '/m/b.wav', '/m/c.wav'])).toEqual({ residualDb: -20 })
  })

  // Clearing a big list evicts thousands of paths at once. Each removeQueries call scans
  // the whole cache, so evicting family by family and path by path is quadratic and
  // freezes the window; the whole removal must cost a single pass.
  it('evicts many paths in a single pass over the cache', () => {
    const client = new QueryClient()
    const paths = ['/m/a.wav', '/m/b.wav', '/m/c.wav']
    for (const path of paths) client.setQueryData(['spectrogram', path], { fact: path })
    client.setQueryData(['spectrogram', '/m/kept.wav'], { fact: 'kept' })
    const findAllSpy = vi.spyOn(client.getQueryCache(), 'findAll')

    removeAnalysisQueries(client, paths)

    expect(findAllSpy).toHaveBeenCalledTimes(1)
    for (const path of paths) expect(client.getQueryData(['spectrogram', path])).toBeUndefined()
    expect(client.getQueryData(['spectrogram', '/m/kept.wav'])).toEqual({ fact: 'kept' })
  })
})
