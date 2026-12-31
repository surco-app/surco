// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type {
  DeclickConfig,
  NormalizeConfig,
  ProcessResult,
  TrackMetadata,
} from '../../../shared/types'
import type { TrackOutcome } from '../lib/trackOutcomes'
import type { TrackItem } from '../types'
import '../i18n'
import { useTrackProcessing } from './useTrackProcessing'

function meta(over: Partial<TrackMetadata> = {}): TrackMetadata {
  return {
    title: 'Title',
    artist: 'Artist',
    album: '',
    albumArtist: '',
    year: '',
    genre: '',
    grouping: '',
    comment: '',
    trackNumber: '',
    discNumber: '',
    bpm: '',
    key: '',
    publisher: '',
    catalogNumber: '',
    remixArtist: '',
    ...over,
  }
}

function track(
  over: Partial<Omit<TrackItem, 'meta'>> & { id: string; meta?: TrackMetadata },
): TrackItem {
  return {
    inputPath: `/m/${over.id}.wav`,
    fileName: `${over.id}.wav`,
    listLabel: `${over.id}.wav`,
    query: '',
    status: 'idle',
    ...over,
    meta: over.meta ?? meta(),
  }
}

function setApi(over: Record<string, unknown>): void {
  ;(window as unknown as { api: unknown }).api = {
    conversionPrograms: vi.fn<Api['conversionPrograms']>().mockResolvedValue([]),
    beginConversionBatch: vi.fn(),
    endConversionBatch: vi.fn(async () => true),
    ...over,
  }
}

function withClient(
  client = new QueryClient(),
): (props: { children: React.ReactNode }) => React.JSX.Element {
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

const QUIET: NormalizeConfig = { mode: 'loudness', targetLufs: -18, truePeakDb: -1, peakDb: -1 }
const LOUD: NormalizeConfig = { mode: 'loudness', targetLufs: -7, truePeakDb: -1, peakDb: -1 }

afterEach(() => vi.restoreAllMocks())

// TrackItem.normalize is documented as "The normalization dialled for THIS track", the
// editor stages it there on every change (Editor.tsx onChange({ normalize: n })) and
// re-seeds the dial from it on remount — so a DJ who walks a crate setting a different
// loudness per track has those picks persisted on the rows. The batch convert, however,
// carries ONE normalize override (the last-opened editor's, via editorNormalizeRef) and
// runOne never consults track.normalize, so every track in the run is converted at the
// dial of whichever track happened to be open last.
describe('batch convert honours each track’s own dials', () => {
  it('converts each track at its own staged normalize, not one value for the whole run', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false })
    setApi({ processTrack })
    const tracks = [
      track({ id: 'quiet', normalize: QUIET }),
      track({ id: 'loud', normalize: LOUD }),
    ]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    // The batch carries the dial of the editor that was open last ("loud"), exactly as
    // App.onProcessAllSelected passes editorNormalizeRef.current for the whole selection.
    await act(async () => {
      await result.current.processAll(tracks, undefined, LOUD)
    })

    const byId = new Map(
      processTrack.mock.calls.map(([job]) => [
        job.id,
        job.normalize as NormalizeConfig | undefined,
      ]),
    )
    expect(byId.get('loud')).toEqual(LOUD)
    // The quiet track was dialled to -18 LUFS and staged on the row; converting it at
    // -7 LUFS silently overrides the user's own per-track pick.
    expect(byId.get('quiet')).toEqual(QUIET)
  })

  it('converts each track at its own staged declick level', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false })
    setApi({ processTrack })
    const dusty: DeclickConfig = { mode: 'strong', noise: 'off' }
    const clean: DeclickConfig = { mode: 'off', noise: 'off' }
    const tracks = [track({ id: 'dusty', declick: dusty }), track({ id: 'clean', declick: clean })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks, undefined, undefined, undefined, clean)
    })

    const byId = new Map(
      processTrack.mock.calls.map(([job]) => [job.id, job.declick as DeclickConfig | undefined]),
    )
    expect(byId.get('clean')).toEqual(clean)
    // The dusty rip was dialled to 'strong' on its own row; the batch repairs nothing.
    expect(byId.get('dusty')).toEqual(dusty)
  })

  // The other half of sending the right filter: recording the one that was actually
  // sent. exportedPatch stores it as processedNormalize, and reapply's stale checks
  // compare the user's current dial against exactly that — so a record of the batch
  // pick, when the track converted at its own dial, describes a conversion that never
  // happened. The track would then read as already-normalized at a level it does not
  // carry, and the next Update would skip the filter it still needs (normalizeForJob
  // returns mode:'none' for a track that reads its own export).
  //
  // Worth its own test because nothing else covers it: reverting this record alone
  // leaves the entire suite green.
  it('records the dial it actually converted with, not the batch pick', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false })
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const tracks = [track({ id: 'quiet', normalize: QUIET })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack }),
      { wrapper: withClient() },
    )

    await act(async () => {
      await result.current.processAll(tracks, undefined, LOUD)
    })

    const recorded = updateTrack.mock.calls
      .map(([, patch]) => (patch as { processedNormalize?: NormalizeConfig }).processedNormalize)
      .filter(Boolean)
    expect(recorded.at(-1)).toEqual(QUIET)
  })
})

describe('a song raised with its whole side', () => {
  const STAND_IN: NormalizeConfig = {
    mode: 'peak',
    targetLufs: -9,
    truePeakDb: -1,
    peakDb: -1,
    wholeSide: true,
  }
  const TARGET: NormalizeConfig = { ...STAND_IN, peakDb: -13 }

  function convertSong(
    settleDial: (track: TrackItem, run: number) => Promise<NormalizeConfig | undefined>,
    over: Partial<Omit<TrackItem, 'meta'>> = {},
    answer: Partial<ProcessResult> = {},
  ) {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/song.aiff', inPlace: false, ...answer })
    const cancelJob = vi.fn()
    setApi({
      processTrack,
      cancelJob,
      sourceChanged: vi.fn<Api['sourceChanged']>().mockResolvedValue(false),
    })
    const updateTrack = vi.fn()
    const onTrimBaked = vi.fn()
    const tracks = [track({ id: 'song', normalize: STAND_IN, ...over })]
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack,
          settleDial,
          onTrimBaked,
        }),
      { wrapper: withClient() },
    )
    const levelMissed = (): boolean =>
      updateTrack.mock.calls.some(([, patch]) =>
        patch.outcomes?.some((o: TrackOutcome) => o.key === 'normalizeSkipped'),
      )
    return { result, tracks, processTrack, updateTrack, levelMissed, onTrimBaked }
  }

  // Sent with the stand-in, the song would peak at −1 dBFS however quiet it is on the record.
  it('measures before a conversion that came first', async () => {
    let answer: (dial: NormalizeConfig) => void = () => {}
    const { result, tracks, processTrack, updateTrack, levelMissed } = convertSong(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    let run: Promise<unknown> = Promise.resolve()
    await act(async () => {
      run = result.current.processAll(tracks)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'song',
      expect.objectContaining({ status: 'processing' }),
    )
    expect(processTrack).not.toHaveBeenCalled()
    await act(async () => {
      answer(TARGET)
      await run
    })
    expect(processTrack.mock.calls[0][0].normalize).toEqual(TARGET)
    expect(updateTrack).toHaveBeenCalledWith(
      'song',
      expect.objectContaining({ status: 'done', processedNormalize: TARGET }),
    )
    expect(levelMissed()).toBe(false)
  })

  it('converts it with no gain and says so when its side could not be measured', async () => {
    const { result, processTrack, updateTrack, levelMissed } = convertSong(async () => undefined)
    await act(async () => {
      await result.current.processOne('song')
    })
    expect(processTrack.mock.calls[0][0].normalize?.mode).toBe('none')
    expect(levelMissed()).toBe(true)
    // Still owed, but not tried again on its own.
    expect(updateTrack).toHaveBeenCalledWith(
      'song',
      expect.objectContaining({
        processedNormalize: expect.objectContaining({ mode: 'none' }),
        normalizeUnmeasured: { ...STAND_IN, sideUnmeasured: true },
      }),
    )
  })

  it('says nothing of a silent song, which has no gain to miss', async () => {
    const { result, levelMissed } = convertSong(async () => ({ ...STAND_IN, mode: 'none' }))
    await act(async () => {
      await result.current.processOne('song')
    })
    expect(levelMissed()).toBe(false)
  })

  it('sends no gain for a file that already carries its target', async () => {
    const { result, processTrack } = convertSong(async () => TARGET, {
      inputBaked: { normalize: { value: TARGET, at: 1 } },
    })
    await act(async () => {
      await result.current.processOne('song')
    })
    expect(processTrack.mock.calls[0][0].normalize?.mode).toBe('none')
  })

  // Main has no job to stop yet, so cancelling would do nothing until the measure ends.
  it.each(['cancelBatch', 'cancelOne'] as const)('%s stops the wait', async (cancel) => {
    const { result, tracks, processTrack, updateTrack } = convertSong(() => new Promise(() => {}))
    let run: Promise<unknown> = Promise.resolve()
    await act(async () => {
      run = result.current.processAll(tracks)
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await act(async () => {
      result.current[cancel]('song')
      await run
    })
    expect(processTrack).not.toHaveBeenCalled()
    expect(updateTrack).toHaveBeenLastCalledWith(
      'song',
      expect.objectContaining({ status: 'idle' }),
    )
  })

  // From then on its trim counts from the cut, not from the start of its piece.
  it.each([
    ['the file the row follows', true, 1],
    ['a copy elsewhere', false, 0],
  ])('tells of a trim cut into %s', async (_, inPlace, told) => {
    const trim = { startSec: 3 }
    const { result, onTrimBaked } = convertSong(async () => TARGET, { trim }, { inPlace })
    await act(async () => {
      await result.current.processOne('song')
    })
    expect(onTrimBaked.mock.calls).toEqual(told ? [['song', trim]] : [])
  })

  it('names the run to the measure, one for all the songs of a batch', async () => {
    const settleDial = vi.fn(async (_track: TrackItem, _run: number) => TARGET)
    const { result, tracks } = convertSong(settleDial)
    await act(async () => {
      await result.current.processOne('song')
      await result.current.processAll([...tracks, ...tracks])
      await result.current.processAll(tracks)
    })
    const [alone, first, second, later] = settleDial.mock.calls.map(([, run]) => run)
    expect(second).toBe(first)
    expect(new Set([alone, first, later]).size).toBe(3)
  })

  it('asks nothing for a track with a volume of its own', async () => {
    const settleDial = vi.fn()
    const { result, processTrack } = convertSong(settleDial, { normalize: QUIET })
    await act(async () => {
      await result.current.processOne('song')
    })
    expect(settleDial).not.toHaveBeenCalled()
    expect(processTrack.mock.calls[0][0].normalize).toEqual(QUIET)
  })
})
