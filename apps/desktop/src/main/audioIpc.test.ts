import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// audio:cached-batch reads through the real analysisCache (peekAnalysis) against a
// throwaway temp dir, exactly like analysisCache.test.ts, so the test proves the real
// key derivation lines up between a live probe's cachedAnalysis write and the batch's
// peekAnalysis read — a mocked cache could hide a namespace/key drift the real IPC
// would ship with.
vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-audio-ipc-cache-'))
  return { app: { getPath: () => dir }, ipcMain: { handle: vi.fn() } }
})
vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
// Every ffmpeg export the module imports, stubbed to a value the live handlers never
// exercise here — the batch handler under test never calls any of them (peek-only).
vi.mock('./ffmpeg', () => ({
  buildSpectrum: vi.fn(),
  cacheableSpectrum: vi.fn(),
  detectTrackClicks: vi.fn(),
  extractCover: vi.fn(),
  extractCoverDataUrl: vi.fn(),
  generateSpectrogram: vi.fn(),
  measureBpm: vi.fn(),
  measureChannelScan: vi.fn(),
  measureKey: vi.fn(),
  measureLoudness: vi.fn(),
  measureSideLevels: vi.fn(),
  measureWaveform: vi.fn(),
  measureWaveformWindow: vi.fn(),
  peekMeta: vi.fn(),
  probeAudio: vi.fn(),
  probeDuration: vi.fn(),
  probeProperties: vi.fn(),
  readMeta: vi.fn(),
  readTags: vi.fn(),
  renderDeclickRepaired: vi.fn(),
  sameAudioThroughout: vi.fn(),
  tagsFromProbe: vi.fn(),
  analyzeCutoff: vi.fn(),
  analyzeShelf: vi.fn(),
}))
vi.mock('./splitSide', () => ({
  splitSide: vi.fn(),
  resplitSide: vi.fn(),
  undoResplit: vi.fn(),
  recutFiles: vi.fn(),
}))
vi.mock('./sidePeaks', () => ({ sidePeaks: vi.fn() }))
vi.mock('./playback', () => ({ previewTempPath: vi.fn(), discardPreviewTemp: vi.fn() }))
vi.mock('./settings', () => ({ recordStat: vi.fn(), getSettings: vi.fn(() => ({})) }))
vi.mock('./activity', () => ({
  activity: { track: (_kind: string, _label: string, fn: () => unknown) => fn() },
}))
vi.mock('./analysisCancel', async (original) => ({
  createAnalysisCancelRegistry: (await original<typeof import('./analysisCancel')>())
    .createAnalysisCancelRegistry,
  analysisCancels: {
    run: (_path: string, job: (s: AbortSignal) => unknown) => job(new AbortController().signal),
  },
  isAbortError: (err: unknown) => (err as Error)?.name === 'AbortError',
}))
vi.mock('./analysisLimiter', () => ({
  analysisLimiter: { run: vi.fn((fn: () => unknown) => fn()) },
}))

import { mkdtempSync, rmSync } from 'node:fs'
import { utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, ipcMain } from 'electron'
import { createActiveConversions } from './activeConversions'
import { cachedAnalysis, pruneAnalysisCache } from './analysisCache'
import { analysisLimiter } from './analysisLimiter'
import { registerAudioIpc, registerSplitSideIpc, splitsRunning, stopSplits } from './audioIpc'
import {
  buildSpectrum,
  cacheableSpectrum,
  detectTrackClicks,
  extractCover,
  measureBpm,
  measureChannelScan,
  measureKey,
  measureLoudness,
  measureSideLevels,
  measureWaveform,
  peekMeta,
  probeProperties,
  readMeta,
  readTags,
  renderDeclickRepaired,
  sameAudioThroughout,
} from './ffmpeg'
import { discardPreviewTemp } from './playback'
import { getSettings } from './settings'
import { sidePeaks } from './sidePeaks'
import { recutFiles, resplitSide, splitSide, undoResplit } from './splitSide'

function handlerFor(channel: string): (e: unknown, ...args: unknown[]) => unknown {
  const call = (ipcMain.handle as ReturnType<typeof vi.fn>).mock.calls.find(
    ([ch]) => ch === channel,
  )
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1]
}

const work = mkdtempSync(join(tmpdir(), 'surco-audio-ipc-src-'))
afterAll(() => {
  rmSync(app.getPath('userData'), { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
})

let counter = 0
async function makeFile(ext = 'aiff'): Promise<string> {
  const path = join(work, `track-${counter++}.${ext}`)
  await writeFile(path, 'audio')
  return path
}

beforeEach(() => {
  vi.clearAllMocks()
  rmSync(join(app.getPath('userData'), 'analysis-cache'), { recursive: true, force: true })
  registerAudioIpc(
    () => {},
    (path) => path.startsWith('/') && !path.startsWith('/secret/'),
  )
})

// The other barrier surco:// has: a window running somebody else's code must not read a
// private file through the analyses. A library's rows are read before the app hands them out.
describe('which files the analyses read', () => {
  it('refuses a file that is neither audio nor one the app handed out', () => {
    expect(() => handlerFor('audio:tags')({}, '/secret/id_rsa')).toThrow('pathNotAllowed')
    expect(() => handlerFor('audio:sameAudio')({}, '/m/a.wav', '/secret/id_rsa')).toThrow(
      'pathNotAllowed',
    )
  })

  it('refuses a path relative to the app and an address only ffmpeg would open', () => {
    expect(() => handlerFor('audio:meta')({}, '/secret/../secret/config')).toThrow('pathNotAllowed')
    expect(() => handlerFor('audio:duration')({}, 'secret.wav')).toThrow('pathNotAllowed')
    expect(() => handlerFor('audio:duration')({}, 'http://host/a.wav')).toThrow('pathNotAllowed')
  })

  it('reads an audio file nobody handed out yet', () => {
    expect(() => handlerFor('audio:fileExists')({}, '/secret/a.wav')).not.toThrow()
  })
})

describe('audio:sameAudio', () => {
  const ask = (a: string, b: string) => handlerFor('audio:sameAudio')({}, a, b)

  // The list asks again every time the tracks are loaded; the answer costs two decodes.
  it('keeps the answer for the pair, whichever comes first', async () => {
    const [a, b] = [await makeFile(), await makeFile()]
    vi.mocked(sameAudioThroughout).mockResolvedValue(false)
    expect(await ask(a, b)).toBe(false)
    expect(await ask(b, a)).toBe(false)
    expect(sameAudioThroughout).toHaveBeenCalledTimes(1)
  })

  // A file replaced under the same name is another recording: the old answer would offer it
  // for removal.
  it.each([0, 1])('measures again when either file changes', async (changed) => {
    const pair = [await makeFile(), await makeFile()]
    vi.mocked(sameAudioThroughout).mockResolvedValue(true)
    await ask(pair[0], pair[1])
    await utimes(pair[changed], new Date(), new Date(Date.now() + 60_000))
    await ask(pair[0], pair[1])
    expect(sameAudioThroughout).toHaveBeenCalledTimes(2)
  })

  // A disk that was away must not settle the pair for good.
  it('asks again after a pair it could not measure', async () => {
    const [a, b] = [await makeFile(), await makeFile()]
    vi.mocked(sameAudioThroughout).mockResolvedValue(null)
    await ask(a, b)
    await ask(a, b)
    expect(sameAudioThroughout).toHaveBeenCalledTimes(2)
  })
})

describe('audio:cached-batch', () => {
  // The hydration's whole point: a warm spectrogram entry surfaces without invoking
  // any compute (ffmpeg is fully mocked above — a call would throw as "not a function"
  // wired for use, proving this path never falls through to a live probe).
  // A field-by-field projection at the IPC boundary strands every field added
  // after it: the measured evidence and the bits verdict reached the renderer
  // only through the cached-batch warm path, so their lines appeared late or
  // only after clearing and re-adding files (user-reported lag). The fresh
  // handler must return the analysis whole, with only the cache's own
  // bookkeeping flag held back.
  // One datum, two routes, one shape: the cached-batch warm path must serve everything
  // the fresh handler does except the image. When their shapes diverged, fields existed
  // only on the warm route and their UI lines appeared late or only after re-adding
  // files — a bug class that reads as intermittent "lag". The image is the one exception:
  // the list the batch feeds never draws it, and at ~300 KB a track it made reopening a
  // big library clone gigabytes across IPC.
  it('serves the fresh analysis minus the image on the warm route', async () => {
    const file = await makeFile()
    vi.mocked(buildSpectrum).mockResolvedValue({
      image: 'data:image/png;base64,BBBB',
      cutoffHz: 18000,
      sampleRateHz: 44100,
      imageTopHz: 24000,
      processed: false,
      hasKnee: true,
      upsampled: false,
      resolution: 'native',
      fineStepDb: 30.1,
      bitsUsage: 'full',
      bitsLowPct: 99.5,
    } as Awaited<ReturnType<typeof buildSpectrum>>)
    vi.mocked(cacheableSpectrum).mockImplementation(
      (b) => ({ ...b, cutoffFailed: false }) as ReturnType<typeof cacheableSpectrum>,
    )

    const fresh = await handlerFor('audio:spectrogram')({}, file)
    const batch = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { spectrogram?: unknown }
    >

    const { image: _image, ...verdict } = fresh as Record<string, unknown>
    expect(batch[file].spectrogram).toEqual(verdict)
  })

  // Every cachedAnalysis-backed handler ships the cached object whole. The
  // marker field stands in for whatever the analysis learns to measure next:
  // if a handler starts projecting fields, the future field vanishes and this
  // trips before a user has to report the missing line.
  it.each([
    ['audio:loudness', measureLoudness],
    ['audio:clicks', detectTrackClicks],
    ['audio:properties', probeProperties],
    ['audio:bpm', measureBpm],
    ['audio:key', measureKey],
    ['audio:waveform', measureWaveform],
    ['audio:waveform-scan', measureChannelScan],
  ] as const)('%s ships future fields through untouched', async (channel, producer) => {
    const file = await makeFile()
    vi.mocked(producer).mockResolvedValue({ futureField: 'still-here' } as never)

    const res = (await handlerFor(channel)({}, file)) as Record<string, unknown> | null

    expect(res?.futureField).toBe('still-here')
  })

  it('returns the full fresh analysis, not a projection that strands new fields', async () => {
    const file = await makeFile()
    vi.mocked(buildSpectrum).mockResolvedValue({
      image: 'data:image/png;base64,AAAA',
      cutoffHz: 16000,
      sampleRateHz: 44100,
      imageTopHz: 24000,
      processed: false,
      hasKnee: true,
      upsampled: false,
      resolution: 'native',
      fineStepDb: 43.2,
      teethCount: 3,
      bitsUsage: 'padded16',
      bitsLowPct: 0,
    } as Awaited<ReturnType<typeof buildSpectrum>>)
    vi.mocked(cacheableSpectrum).mockImplementation(
      (b) => ({ ...b, cutoffFailed: false }) as ReturnType<typeof cacheableSpectrum>,
    )

    const res = (await handlerFor('audio:spectrogram')({}, file)) as Record<string, unknown>

    expect(res.fineStepDb).toBe(43.2)
    expect(res.teethCount).toBe(3)
    expect(res.bitsUsage).toBe('padded16')
    expect(res.bitsLowPct).toBe(0)
    expect('cutoffFailed' in res).toBe(false)
  })

  it('returns the cached spectrogram for a warm entry, keyed by path', async () => {
    const file = await makeFile()
    await cachedAnalysis('spectrogram-mono-v31', file, async () => ({
      image: 'data:image/png;base64,x',
      cutoffHz: 20000,
      sampleRateHz: 44100,
      processed: false,
    }))

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { spectrogram?: unknown; waveformScan?: unknown }
    >

    expect(result[file].spectrogram).toEqual({
      cutoffHz: 20000,
      sampleRateHz: 44100,
      processed: false,
    })
  })

  // The channel scan feeds the attention filter's clipping bucket — the second (and
  // only other) family the list reads — and the list needs one boolean of it. The scan
  // itself carries per-channel lanes, ~400 KB a track, that only the compare strip draws.
  it('returns the cached channel scan as its clipping fact alone', async () => {
    const file = await makeFile()
    await cachedAnalysis('channelscan-v1', file, async () => ({
      clipped: [false, true],
      channels: [{ peaks: [0.5, 1], clipped: [false, true] }],
    }))

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { spectrogram?: unknown; scanVerdict?: unknown }
    >

    expect(result[file]).toEqual({ scanVerdict: { clipping: true } })
  })

  it('returns a measured track’s integrated loudness as one number, so a reopened list sorts by loudness without carrying the whole reading', async () => {
    const file = await makeFile()
    vi.mocked(measureLoudness).mockResolvedValue({
      integratedLufs: -8.4,
      truePeakDb: -0.3,
      lra: 5.1,
      channelBalanceDb: 0.2,
      dcOffset: null,
      crestDb: 9,
      noiseFloorDb: -70,
    } as Awaited<ReturnType<typeof measureLoudness>>)
    await handlerFor('audio:loudness')({}, file)

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<string, unknown>

    expect(result[file]).toEqual({ lufs: -8.4 })
  })

  it('serves the loudness a library already measured before the silent channel field existed, so updating never makes it measure again', async () => {
    const file = await makeFile()
    await cachedAnalysis('loudness-v2', file, async () => ({
      integratedLufs: -9.1,
      channelBalanceDb: 0.4,
    }))

    const reading = await handlerFor('audio:loudness')({}, file)
    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<string, unknown>

    expect(measureLoudness).not.toHaveBeenCalled()
    expect(reading).toEqual({ integratedLufs: -9.1, channelBalanceDb: 0.4 })
    expect(result[file]).toEqual({ lufs: -9.1 })
  })

  it('leaves the loudness out when the stored reading has no finite integrated loudness', async () => {
    const file = await makeFile()
    await cachedAnalysis('loudness-v2', file, async () => ({ integratedLufs: null }))

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<string, unknown>

    expect(result[file]).toBeUndefined()
  })

  // A cold path (never analyzed) is simply absent from the response — never an entry
  // with undefined/null fields the renderer would have to special-case.
  it('omits a path with no cached entry for either family', async () => {
    const file = await makeFile()

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<string, unknown>

    expect(result[file]).toBeUndefined()
  })

  // The batch must never fall through to a live compute — no ffmpeg mock is wired to
  // resolve, so a heavy waveform-v5/bpm/key/properties/clicks entry (deliberately
  // NOT hydrated — see the handler's comment) must never even be looked up here.
  it('does not hydrate the heavy waveform peaks family', async () => {
    const file = await makeFile()
    await cachedAnalysis('waveform-v5', file, async () => ({
      peaks: [0.1],
      rms: [0.1],
      durationSec: 1,
    }))

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { waveform?: unknown }
    >

    expect(result[file]?.waveform).toBeUndefined()
  })

  // A long sweep over a library bigger than the cache evicts what it measured first before
  // the list ever reopens. The verdict has to exist from the moment the track is measured,
  // or those tracks read as unanalysed again and the sweep never finishes.
  it('still serves both verdicts of a just-measured track after its entries are pruned', async () => {
    const file = await makeFile()
    vi.mocked(buildSpectrum).mockResolvedValue({
      image: 'data:image/png;base64,CCCC',
      cutoffHz: 19000,
      sampleRateHz: 44100,
      processed: false,
    } as Awaited<ReturnType<typeof buildSpectrum>>)
    vi.mocked(cacheableSpectrum).mockImplementation(
      (b) => ({ ...b, cutoffFailed: false }) as ReturnType<typeof cacheableSpectrum>,
    )
    vi.mocked(measureChannelScan).mockResolvedValue({
      clipped: [true],
      channels: [],
    } as unknown as Awaited<ReturnType<typeof measureChannelScan>>)
    await handlerFor('audio:spectrogram')({}, file)
    await handlerFor('audio:waveform-scan')({}, file)

    await pruneAnalysisCache(0)

    const result = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { spectrogram?: { cutoffHz?: number }; scanVerdict?: unknown }
    >
    expect(result[file]?.spectrogram?.cutoffHz).toBe(19000)
    expect(result[file]?.scanVerdict).toEqual({ clipping: true })
  })

  // One IPC round trip serves many paths at once — the whole point versus a probe
  // per track — and each track's hit/miss is independent.
  it('serves multiple paths in one call, each independently', async () => {
    const warm = await makeFile()
    const cold = await makeFile()
    await cachedAnalysis('spectrogram-mono-v31', warm, async () => ({
      image: 'x',
      cutoffHz: 1,
      sampleRateHz: 44100,
      processed: false,
    }))

    const result = (await handlerFor('audio:cached-batch')({}, [warm, cold])) as Record<
      string,
      unknown
    >

    expect(result[warm]).toBeDefined()
    expect(result[cold]).toBeUndefined()
  })
})

describe('audio:peek hands the editor what the disk already knows, before the selection settles', () => {
  it.each([
    ['loudness', 'audio:loudness', measureLoudness],
    ['clicks', 'audio:clicks', detectTrackClicks],
    ['bpm', 'audio:bpm', measureBpm],
    ['key', 'audio:key', measureKey],
    ['waveform', 'audio:waveform', measureWaveform],
  ] as const)(
    'serves a warm %s exactly as its live probe does, computing nothing',
    async (family, channel, producer) => {
      const file = await makeFile()
      vi.mocked(producer).mockResolvedValue({ measured: family } as never)
      const live = await handlerFor(channel)({}, file)
      vi.mocked(producer).mockClear()

      const peeked = await handlerFor('audio:peek')({}, family, file)

      expect(peeked).toEqual(live)
      expect(producer).not.toHaveBeenCalled()
    },
  )

  it('serves a warm spectrogram in the live shape, without the cache bookkeeping flag', async () => {
    const file = await makeFile()
    vi.mocked(buildSpectrum).mockResolvedValue({
      image: 'data:image/png;base64,CCCC',
      cutoffHz: 19000,
      sampleRateHz: 44100,
      imageTopHz: 24000,
      processed: false,
      hasKnee: false,
      upsampled: false,
      resolution: 'native',
    } as Awaited<ReturnType<typeof buildSpectrum>>)
    vi.mocked(cacheableSpectrum).mockImplementation(
      (b) => ({ ...b, cutoffFailed: false }) as ReturnType<typeof cacheableSpectrum>,
    )
    const live = await handlerFor('audio:spectrogram')({}, file)
    vi.mocked(buildSpectrum).mockClear()

    const peeked = await handlerFor('audio:peek')({}, 'spectrogram', file)

    expect(peeked).toEqual(live)
    expect(buildSpectrum).not.toHaveBeenCalled()
  })

  it('answers a cold track with null and starts no analysis', async () => {
    const file = await makeFile()

    const peeked = await handlerFor('audio:peek')({}, 'loudness', file)

    expect(peeked).toBeNull()
    expect(measureLoudness).not.toHaveBeenCalled()
  })
})

// The auto-match verdict is reached in the renderer and kept on disk per file, so a
// launch that finds the file unchanged replays it instead of asking the providers again.
describe('audio:rememberAutoMatch / audio:recallAutoMatches', () => {
  it('hands back, by path, the verdicts kept for the unchanged files and leaves out the rest', async () => {
    const kept = await makeFile()
    const never = await makeFile()
    const verdict = { query: 'a b', title: 'B', providers: ['discogs'], match: null }

    await handlerFor('audio:rememberAutoMatch')({}, kept, verdict)

    expect(await handlerFor('audio:recallAutoMatches')({}, [kept, never])).toEqual({
      [kept]: verdict,
    })
  })
})

// The import reads every track's embedded cover, and the thumbnail used to cross IPC and
// sit in the renderer's state as a base64 data URL (~30 KB each). It now crosses as a
// short URL to the copy on disk, which the list and the editor load like any image.
describe('cover thumbnails over IPC', () => {
  const thumb = `data:image/jpeg;base64,${Buffer.alloc(3000, 9).toString('base64')}`

  it('hands the import a short URL for the embedded cover, not its bytes', async () => {
    vi.mocked(readMeta).mockResolvedValue({
      tags: {},
      duration: 10,
      cover: { thumbUrl: thumb, width: 600, height: 600 },
      foreignTags: [],
    } as unknown as Awaited<ReturnType<typeof readMeta>>)

    const meta = (await handlerFor('audio:meta')({}, '/m/a.flac')) as {
      cover: { thumbUrl: string; width: number }
    }

    expect(meta.cover.thumbUrl).toMatch(/^surco:\/\/cover\/[0-9a-f]{40}\.jpg$/)
    expect(meta.cover.width).toBe(600)
  })

  it('does the same for a cover read on its own', async () => {
    vi.mocked(extractCover).mockResolvedValue({
      thumbUrl: thumb,
      width: 600,
      height: 600,
    } as Awaited<ReturnType<typeof extractCover>>)

    const cover = (await handlerFor('audio:cover')({}, '/m/a.flac')) as { thumbUrl: string }

    expect(cover.thumbUrl).toMatch(/^surco:\/\/cover\//)
  })
})

// A reopened library lands every file it already read in one round trip instead of one
// queued read each, which kept a big Traktor collection "reading" for minutes per launch.
describe('audio:metaCached', () => {
  const thumb = `data:image/jpeg;base64,${Buffer.alloc(3000, 7).toString('base64')}`

  it('hands back, by path, the cached reads with their cover as a short URL, and leaves out the misses', async () => {
    vi.mocked(peekMeta).mockImplementation(async (path) =>
      path === '/m/known.flac'
        ? ({
            tags: { title: 'Known' },
            duration: 10,
            cover: { thumbUrl: thumb, width: 600, height: 600 },
            foreignTags: [],
            partial: false,
          } as unknown as Awaited<ReturnType<typeof peekMeta>>)
        : null,
    )

    const hits = (await handlerFor('audio:metaCached')({}, [
      { path: '/m/known.flac', light: false },
      { path: '/m/new.flac', light: false },
    ])) as Record<string, { tags: { title: string }; cover: { thumbUrl: string } }>

    expect(Object.keys(hits)).toEqual(['/m/known.flac'])
    expect(hits['/m/known.flac'].tags.title).toBe('Known')
    expect(hits['/m/known.flac'].cover.thumbUrl).toMatch(/^surco:\/\/cover\//)
  })

  it('asks for the light read only for the rows that need no cover', async () => {
    vi.mocked(peekMeta).mockResolvedValue(null)

    await handlerFor('audio:metaCached')({}, [
      { path: '/m/a.flac', light: true },
      { path: '/m/b.flac', light: false },
    ])

    expect(vi.mocked(peekMeta).mock.calls).toEqual([
      ['/m/a.flac', true],
      ['/m/b.flac', false],
    ])
  })

  it('asks for the rows on screen ahead of the background work on the same disk', async () => {
    vi.mocked(peekMeta).mockResolvedValue(null)

    await handlerFor('audio:metaCached')({}, [{ path: '/m/a.flac', light: true }], true)

    expect(vi.mocked(peekMeta)).toHaveBeenCalledExactlyOnceWith('/m/a.flac', true, {
      urgent: true,
    })
  })

  // Each cached read is a file read whole into memory, ~470 KB for a track carrying
  // Traktor's TRAKTOR4 blob. Started all at once for a DJ's 8,272-row "Todas las pistas",
  // their buffers came to ~3.9 GB and the main process died (15/11/2026).
  it('reads a few cached entries at a time, however many rows the list has', async () => {
    let inFlight = 0
    let peak = 0
    vi.mocked(peekMeta).mockImplementation(async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 1))
      inFlight--
      return null
    })
    const rows = Array.from({ length: 200 }, (_, i) => ({ path: `/m/${i}.flac`, light: true }))

    await handlerFor('audio:metaCached')({}, rows)

    expect(vi.mocked(peekMeta)).toHaveBeenCalledTimes(200)
    expect(peak).toBeLessThanOrEqual(16)
  })
})

// A file can date its release to the day ("2020-12-01"). Only a user who turned on the
// full release date sees it in the Year box; everyone else keeps the plain year they had,
// the same year a save writes back.
describe('release date over IPC', () => {
  const dated = { year: '2020-12-01' } as Awaited<ReturnType<typeof readTags>>
  const withFullDate = (on: boolean) =>
    vi
      .mocked(getSettings)
      .mockReturnValue({ fullReleaseDate: on } as ReturnType<typeof getSettings>)

  it('hands over only the year while the full release date is off', async () => {
    withFullDate(false)
    vi.mocked(readTags).mockResolvedValue({ ...dated })
    vi.mocked(readMeta).mockResolvedValue({
      tags: { ...dated },
      duration: 10,
      cover: null,
      foreignTags: [],
    } as unknown as Awaited<ReturnType<typeof readMeta>>)

    const tags = (await handlerFor('audio:tags')({}, '/m/a.flac')) as { year: string }
    const meta = (await handlerFor('audio:meta')({}, '/m/a.flac')) as { tags: { year: string } }

    expect([tags.year, meta.tags.year]).toEqual(['2020', '2020'])
  })

  it('hands over the whole date once the full release date is on', async () => {
    withFullDate(true)
    vi.mocked(readTags).mockResolvedValue({ ...dated })
    vi.mocked(readMeta).mockResolvedValue({
      tags: { ...dated },
      duration: 10,
      cover: null,
      foreignTags: [],
    } as unknown as Awaited<ReturnType<typeof readMeta>>)

    const tags = (await handlerFor('audio:tags')({}, '/m/a.flac')) as { year: string }
    const meta = (await handlerFor('audio:meta')({}, '/m/a.flac')) as { tags: { year: string } }

    expect([tags.year, meta.tags.year]).toEqual(['2020-12-01', '2020-12-01'])
  })

  // The setting can change after a row was read. Without the file's whole date beside the
  // year it shows, a row read with the setting off kept "2020" and saved it over a file
  // dated to the day once the user turned the setting on.
  it('hands over the whole date the file carries beside the year it shows', async () => {
    withFullDate(false)
    const read = { tags: { ...dated }, duration: 10, cover: null, foreignTags: [] }
    vi.mocked(readMeta).mockResolvedValue(read as unknown as Awaited<ReturnType<typeof readMeta>>)
    vi.mocked(peekMeta).mockResolvedValue({ ...read, partial: false } as unknown as Awaited<
      ReturnType<typeof peekMeta>
    >)

    const meta = (await handlerFor('audio:meta')({}, '/m/a.flac')) as { fileDate?: string }
    const cached = (await handlerFor('audio:metaCached')({}, [
      { path: '/m/a.flac', light: false },
    ])) as Record<string, { fileDate?: string }>

    expect([meta.fileDate, cached['/m/a.flac'].fileDate]).toEqual(['2020-12-01', '2020-12-01'])
  })
})

// An .m4a is graded by the codec the analysis now keeps, which entries cached before it
// lack: read as they were, a healthy AAC stayed "Bad quality" until the cache was
// cleared. Only .m4a entries are measured again; every other file keeps its analysis.
describe('the spectrogram cache of an .m4a', () => {
  const built = {
    image: 'data:image/png;base64,DDDD',
    cutoffHz: 16000,
    sampleRateHz: 44100,
    imageTopHz: 22050,
    processed: false,
    hasKnee: true,
    upsampled: false,
    resolution: 'native',
    codec: 'aac',
  } as Awaited<ReturnType<typeof buildSpectrum>>

  beforeEach(() => {
    vi.mocked(buildSpectrum).mockResolvedValue(built)
    vi.mocked(cacheableSpectrum).mockImplementation(
      (b) => ({ ...b, cutoffFailed: false }) as ReturnType<typeof cacheableSpectrum>,
    )
  })

  async function cachedWithoutCodec(file: string): Promise<void> {
    await cachedAnalysis('spectrogram-mono-v31', file, async () => ({
      image: 'data:image/png;base64,x',
      cutoffHz: 16000,
      sampleRateHz: 44100,
      processed: false,
    }))
  }

  it('measures an .m4a again when its cached analysis has no codec', async () => {
    const file = await makeFile('m4a')
    await cachedWithoutCodec(file)
    expect(await handlerFor('audio:peek')({}, 'spectrogram', file)).toBeNull()
    const batch = (await handlerFor('audio:cached-batch')({}, [file])) as Record<string, unknown>
    expect(batch[file]).toBeUndefined()
    const live = (await handlerFor('audio:spectrogram')({}, file)) as { codec?: string }
    expect(live.codec).toBe('aac')
    expect(buildSpectrum).toHaveBeenCalledTimes(1)
  })

  it('serves the new .m4a analysis warm on every route', async () => {
    const file = await makeFile('m4a')
    await handlerFor('audio:spectrogram')({}, file)
    const peeked = (await handlerFor('audio:peek')({}, 'spectrogram', file)) as { codec?: string }
    expect(peeked.codec).toBe('aac')
    const batch = (await handlerFor('audio:cached-batch')({}, [file])) as Record<
      string,
      { spectrogram?: { codec?: string } }
    >
    expect(batch[file].spectrogram?.codec).toBe('aac')
  })

  it('keeps every other file on its cached analysis', async () => {
    const file = await makeFile('flac')
    await cachedWithoutCodec(file)
    await handlerFor('audio:spectrogram')({}, file)
    expect(buildSpectrum).not.toHaveBeenCalled()
  })
})

describe('audio:declickPreview', () => {
  // A new render kills the one it supersedes, and that killed render winds down after the
  // new one has started. Its cleanup used to clear the shared handle, so the running render
  // could no longer be cancelled: a preset change or Cancel left it encoding to the end.
  it('can still cancel the running render after the superseded one winds down', async () => {
    const killed: number[] = []
    const settle: ((out: { path: string } | null) => void)[] = []
    vi.mocked(renderDeclickRepaired).mockImplementation(
      (_input, _output, _mode, _onProgress, onChild) =>
        new Promise((resolve) => {
          const n = settle.length
          onChild?.({ kill: () => killed.push(n) })
          settle.push(resolve)
        }),
    )
    const preview = handlerFor('audio:declickPreview')
    const e = { sender: { isDestroyed: () => false, send: vi.fn() } }
    const first = preview(e, '/in/a.wav', { mode: 'standard', noise: 'off' })
    const second = preview(e, '/in/a.wav', { mode: 'strong', noise: 'off' })
    settle[0](null)
    await first
    killed.length = 0

    await handlerFor('audio:cancelDeclickPreview')(e)

    expect(killed).toEqual([1])
    settle[1](null)
    await second
  })
})

// Every change of setting renders the whole track again, ~50 MB for five minutes: kept until
// quit, trying the four strengths on a crate filled the disk.
describe('audio:declickPreview files', () => {
  it('keeps the last render only', async () => {
    vi.mocked(renderDeclickRepaired).mockResolvedValueOnce({ path: '/tmp/one.wav' })
    vi.mocked(renderDeclickRepaired).mockResolvedValueOnce({ path: '/tmp/two.wav' })
    const preview = handlerFor('audio:declickPreview')
    const e = { sender: { isDestroyed: () => false, send: vi.fn() } }
    await preview(e, '/in/a.wav', { mode: 'soft', noise: 'off' })
    expect(discardPreviewTemp).not.toHaveBeenCalledWith('/tmp/one.wav')
    await preview(e, '/in/a.wav', { mode: 'strong', noise: 'off' })
    expect(discardPreviewTemp).toHaveBeenCalledWith('/tmp/one.wav')
    expect(discardPreviewTemp).not.toHaveBeenCalledWith('/tmp/two.wav')
  })
})

describe('audio:waveform-scan priority', () => {
  it('queues a background sweep scan in the low lane, behind the track on screen', async () => {
    const file = await makeFile()
    vi.mocked(measureChannelScan).mockResolvedValue(null)

    await handlerFor('audio:waveform-scan')({}, file, 'low')

    expect(vi.mocked(analysisLimiter.run).mock.calls[0]?.[1]).toBe('low')
  })

  it('keeps the player strip scan in the high lane when no lane is given', async () => {
    const file = await makeFile()
    vi.mocked(measureChannelScan).mockResolvedValue(null)

    await handlerFor('audio:waveform-scan')({}, file)

    expect(vi.mocked(analysisLimiter.run).mock.calls[0]?.[1]).toBe('high')
  })
})

describe('audio:fileExists', () => {
  // A library copy whose probe failed is either gone (deleted, drive not mounted) or there
  // but unreadable; the row may only say «Not found» when the file really is not there.
  it('answers true for a file that is there', async () => {
    const file = await makeFile()

    await expect(handlerFor('audio:fileExists')({}, file)).resolves.toBe(true)
  })

  it('answers false, without throwing, for a file on a volume that is not mounted', async () => {
    await expect(
      handlerFor('audio:fileExists')({}, join(work, 'Unmounted', 'gone.wav')),
    ).resolves.toBe(false)
  })
})

describe('audio:sideLevels', () => {
  it('answers the measured levels', async () => {
    vi.mocked(measureSideLevels).mockResolvedValue([-60, -12])
    expect(await handlerFor('audio:sideLevels')({}, '/side.wav')).toEqual([-60, -12])
  })

  // The window opens on whatever answer comes: a recording that cannot be read must not
  // leave it waiting on a rejected call.
  it('answers null when the recording cannot be measured', async () => {
    vi.mocked(measureSideLevels).mockRejectedValue(new Error('unreadable'))
    expect(await handlerFor('audio:sideLevels')({}, '/side.wav')).toBeNull()
  })
})

describe('audio:sidePeaks', () => {
  const side = '/music/side.wav'
  const pieces = [{ startSec: 0, endSec: 60, declick: { mode: 'off', noise: 'off' } }]
  beforeEach(() =>
    registerSplitSideIpc({
      media: { isAllowed: (path: string) => path === side, allowAll: vi.fn() },
      conversions: createActiveConversions(),
      tmpFiles: { track: vi.fn(), untrack: vi.fn() },
      keepAwake: { hold: (work) => work(() => {}) },
      trash: { stash: vi.fn(), restore: vi.fn(), list: vi.fn() },
      usedByLibraries: async () => [],
      noteWritten: vi.fn(),
    }),
  )

  it('answers the peak of each piece, one side at a time in the queue of the analyses', async () => {
    vi.mocked(sidePeaks).mockResolvedValue([-8.5])
    expect(await handlerFor('audio:sidePeaks')({}, side, pieces)).toEqual([-8.5])
    expect(sidePeaks).toHaveBeenCalledWith(side, pieces, expect.any(AbortSignal))
    expect(analysisLimiter.run).toHaveBeenCalledOnce()
  })

  it('refuses a path the app never handed out', async () => {
    await expect(handlerFor('audio:sidePeaks')({}, '/etc/other.wav', pieces)).rejects.toThrow(
      'pathNotAllowed',
    )
    expect(sidePeaks).not.toHaveBeenCalled()
  })

  // The window asks again for one stopped, and tells the DJ of one that failed.
  it('tells a measure that was stopped from one that failed', async () => {
    vi.mocked(sidePeaks).mockRejectedValue(
      Object.assign(new Error('stopped'), { name: 'AbortError' }),
    )
    await expect(handlerFor('audio:sidePeaks')({}, side, pieces)).rejects.toThrow(
      'SURCO_ERR:conversionCancelled',
    )
    vi.mocked(sidePeaks).mockRejectedValue(new Error('unreadable'))
    await expect(handlerFor('audio:sidePeaks')({}, side, pieces)).rejects.toThrow('unreadable')
  })
})

describe('audio:splitSide', () => {
  const side = '/music/side.wav'
  const pieces = [
    { name: 'A1', startSec: 0, endSec: 60 },
    { name: 'A2', startSec: 60, endSec: 120 },
  ]
  const setup = () => {
    const conversions = createActiveConversions()
    const media = { isAllowed: (path: string) => path === side, allowAll: vi.fn() }
    const noteWritten = vi.fn(async () => {})
    registerSplitSideIpc({
      media,
      conversions,
      tmpFiles: { track: vi.fn(), untrack: vi.fn() },
      keepAwake: { hold: (work) => work(() => {}) },
      trash: { stash: vi.fn(), restore: vi.fn(), list: vi.fn() },
      usedByLibraries: async () => [],
      noteWritten,
    })
    return { conversions, media, noteWritten }
  }
  // Runs until its signal fires, like the real one.
  const untilCancelled = (): void => {
    vi.mocked(splitSide).mockImplementation(
      (_input, _pieces, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason))
        }),
    )
  }

  // Without the grant the new tracks would sit in the list and refuse to play.
  it('lets the player read the tracks it wrote', async () => {
    const { media } = setup()
    vi.mocked(splitSide).mockResolvedValue(['/music/side/A1.wav', '/music/side/A2.wav'])
    const written = await handlerFor('audio:splitSide')({}, side, pieces)
    expect(written).toEqual(['/music/side/A1.wav', '/music/side/A2.wav'])
    expect(media.allowAll).toHaveBeenCalledWith(written)
    expect(vi.mocked(splitSide).mock.calls[0].slice(0, 2)).toEqual([side, pieces])
  })

  // Every analysis is kept by path and remembered date: a side split again after its folder was
  // deleted would show the length and the wave of the songs that were there before.
  it('asks the date of the tracks it wrote again', async () => {
    const { noteWritten } = setup()
    vi.mocked(splitSide).mockResolvedValue(['/music/side/A1.wav', '/music/side/A2.wav'])
    await handlerFor('audio:splitSide')({}, side, pieces)
    expect(noteWritten.mock.calls).toEqual([['/music/side/A1.wav'], ['/music/side/A2.wav']])
  })

  it('refuses a path the app never handed out', async () => {
    setup()
    await expect(handlerFor('audio:splitSide')({}, '/etc/other.wav', pieces)).rejects.toThrow(
      'pathNotAllowed',
    )
    expect(splitSide).not.toHaveBeenCalled()
  })

  it('stops when the window cancels, and says it was cancelled', async () => {
    setup()
    untilCancelled()
    const split = handlerFor('audio:splitSide')({}, side, pieces)
    handlerFor('audio:cancelSplitSide')({}, '/music/another.wav')
    handlerFor('audio:cancelSplitSide')({}, side)
    await expect(split).rejects.toThrow('SURCO_ERR:conversionCancelled')
    expect(vi.mocked(splitSide).mock.calls[0][2]?.aborted).toBe(true)
  })

  // Quitting asks first while a job counts, and then has to stop it: ffmpeg would go on
  // writing after the app is gone.
  it('counts as work in progress that quitting stops', async () => {
    const { conversions } = setup()
    untilCancelled()
    const split = handlerFor('audio:splitSide')({}, side, pieces)
    expect(conversions.count()).toBe(1)
    expect(conversions.isConverting(side)).toBe(true)
    conversions.killAll()
    await expect(split).rejects.toThrow('conversionCancelled')
    expect(conversions.count()).toBe(0)
  })

  // Gone before its cleanup ended, the app left an empty folder behind, and the next split of
  // the side went to a second one.
  it('lets a quit wait until a stopped split has cleaned up after itself', async () => {
    setup()
    let cleaned: () => void = () => {}
    vi.mocked(splitSide).mockImplementation(async (_input, _pieces, signal) => {
      await new Promise((resolve) => signal?.addEventListener('abort', resolve))
      await new Promise<void>((resolve) => {
        cleaned = resolve
      })
      throw signal?.reason
    })
    expect(splitsRunning()).toBe(false)
    const split = handlerFor('audio:splitSide')({}, side, pieces)
    expect(splitsRunning()).toBe(true)
    const stopped = vi.fn()
    const stopping = stopSplits().then(stopped)
    await new Promise((resolve) => setImmediate(resolve))
    expect(stopped).not.toHaveBeenCalled()
    cleaned()
    await stopping
    expect(splitsRunning()).toBe(false)
    await expect(split).rejects.toThrow('conversionCancelled')
  })

  it('passes on why it failed', async () => {
    const { conversions } = setup()
    vi.mocked(splitSide).mockRejectedValue(new Error('No space left on device'))
    await expect(handlerFor('audio:splitSide')({}, side, pieces)).rejects.toThrow('No space left')
    expect(conversions.count()).toBe(0)
  })
})

describe('audio:resplitSide', () => {
  const side = '/music/side.wav'
  const song = '/music/side/A1.wav'
  const pieces = [{ name: 'A1', startSec: 0, endSec: 60 }]
  const setup = () => {
    const conversions = createActiveConversions()
    const media = {
      isAllowed: (path: string) => path === side || path === song,
      allowAll: vi.fn(),
    }
    const trash = { stash: vi.fn(), restore: vi.fn(), list: vi.fn() }
    const usedByLibraries = vi.fn(async () => [])
    const noteWritten = vi.fn(async () => {})
    vi.mocked(recutFiles).mockImplementation((undo) => (undo === 'token' ? [song] : []))
    registerSplitSideIpc({
      media,
      conversions,
      tmpFiles: { track: vi.fn(), untrack: vi.fn() },
      keepAwake: { hold: (work) => work(() => {}) },
      trash,
      usedByLibraries,
      noteWritten,
    })
    return { conversions, media, trash, usedByLibraries, noteWritten }
  }

  it('writes beside the song it is given and lets the player read the result', async () => {
    const { media, trash, usedByLibraries } = setup()
    const answer = { paths: ['/music/side/A1 (2).wav'], backups: ['id'], left: [], undo: 'token' }
    vi.mocked(resplitSide).mockResolvedValue(answer)
    expect(await handlerFor('audio:resplitSide')({}, side, pieces, [song], song)).toEqual(answer)
    expect(vi.mocked(resplitSide).mock.calls[0].slice(0, 4)).toEqual([
      side,
      pieces,
      [song],
      '/music/side',
    ])
    expect(vi.mocked(resplitSide).mock.calls[0][4]).toMatchObject({ trash, usedByLibraries })
    expect(media.allowAll).toHaveBeenCalledWith(answer.paths)
    await handlerFor('audio:resplitSide')({}, side, pieces, [], null)
    expect(vi.mocked(resplitSide).mock.calls[1][3]).toBeNull()
  })

  it.each([
    ['recording', ['/etc/other.wav', pieces, [], null]],
    ['file to retire', [side, pieces, [song, '/etc/other.wav'], null]],
    ['song to write beside', [side, pieces, [], '/etc/other.wav']],
  ])('refuses a %s the app never handed out', async (_what, args) => {
    setup()
    await expect(handlerFor('audio:resplitSide')({}, ...args)).rejects.toThrow('pathNotAllowed')
    expect(resplitSide).not.toHaveBeenCalled()
  })

  it('holds its files while it runs, and stops when the window cancels', async () => {
    const { conversions } = setup()
    vi.mocked(resplitSide).mockImplementation(
      (_input, _pieces, _retire, _folder, _deps, signal) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason))
        }),
    )
    const run = handlerFor('audio:resplitSide')({}, side, pieces, [song], song)
    expect(conversions.isConverting(side)).toBe(true)
    expect(conversions.isConverting(song)).toBe(true)
    expect(splitsRunning()).toBe(true)
    handlerFor('audio:cancelSplitSide')({}, side)
    await expect(run).rejects.toThrow('SURCO_ERR:conversionCancelled')
    expect(conversions.count()).toBe(0)
  })

  // A new piece takes the path of the one it replaces, whose length, wave and quality are kept by
  // path and remembered date, and the undo puts the old file back there.
  it('asks the date of every file it moved again, both ways, and before it answers', async () => {
    const { noteWritten } = setup()
    vi.mocked(resplitSide).mockResolvedValue({ paths: [song], backups: ['id'], left: [], undo: '' })
    let noted = false
    noteWritten.mockImplementation(async () => {
      await Promise.resolve()
      noted = true
    })
    await handlerFor('audio:resplitSide')({}, side, pieces, [song], song)
    expect(noted).toBe(true)
    expect(noteWritten).toHaveBeenCalledWith(song)
    noteWritten.mockClear()
    vi.mocked(undoResplit).mockResolvedValue({ notRemoved: [], notRestored: [] })
    await handlerFor('audio:undoResplit')({}, side, 'token', [])
    expect(noteWritten).toHaveBeenCalledWith(song)
  })

  it('undoes under the same guards, and says what it could not do', async () => {
    const { conversions, media, trash, usedByLibraries } = setup()
    const renamed = '/music/side/A1 (2).wav'
    const answer = { notRemoved: [renamed], notRestored: [] }
    vi.mocked(undoResplit).mockImplementation(async () => {
      expect(conversions.isConverting(song)).toBe(true)
      return answer
    })
    expect(await handlerFor('audio:undoResplit')({}, side, 'token', [song])).toEqual(answer)
    expect(undoResplit).toHaveBeenCalledWith(side, 'token', [song], { trash, usedByLibraries })
    // Or the player, and the next recut, would refuse the name it has now.
    expect(media.allowAll).toHaveBeenCalledWith([renamed])
    await expect(
      handlerFor('audio:undoResplit')({}, '/etc/other.wav', 'token', []),
    ).rejects.toThrow('pathNotAllowed')
    expect(undoResplit).toHaveBeenCalledOnce()
  })

  // A second recut, or an undo, over files being written would take them from under the first.
  it.each([
    ['the recording', side],
    ['a song', song],
  ])('refuses to start while a job has %s', async (_what, busy) => {
    const { conversions } = setup()
    conversions.beginJob('running', [busy])
    await expect(handlerFor('audio:resplitSide')({}, side, pieces, [song], null)).rejects.toThrow(
      'SURCO_ERR:writtenByAnotherJob',
    )
    await expect(handlerFor('audio:undoResplit')({}, side, 'token', [song])).rejects.toThrow(
      'SURCO_ERR:writtenByAnotherJob',
    )
    expect(resplitSide).not.toHaveBeenCalled()
    expect(undoResplit).not.toHaveBeenCalled()
    expect(conversions.count()).toBe(1)
  })

  // The kept song only says which folder it is.
  it('goes ahead while the song it writes beside is converting', async () => {
    const { conversions } = setup()
    vi.mocked(resplitSide).mockResolvedValue({ paths: [], backups: [], left: [], undo: 'token' })
    conversions.beginJob('running', [song])
    await handlerFor('audio:resplitSide')({}, side, pieces, [], song)
    expect(resplitSide).toHaveBeenCalledOnce()
  })
})
