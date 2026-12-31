// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { errorWithKey, NAME_LEFT_MARKED } from '../../../shared/errorKeys'
import type { ProcessResult, Settings, TrackMetadata } from '../../../shared/types'
import type { PlaceCheck, Verification } from '../../../shared/verification'
import i18n from '../i18n'
import { trackSignature } from '../lib/dirty'
import { onMusicMayBeBack } from '../lib/musicMayBeBack'
import { replacePatch } from '../lib/replaceBeforeConvert'
import type { TrackItem } from '../types'
import { spectrumVerdictKey } from './useSpectrogram'
import { useTrackProcessing } from './useTrackProcessing'
import { useVerificationUpdates } from './useVerificationUpdates'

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
  // beginConversionBatch fires at the top of every processAll run (it resets main's
  // conflict-decision memory) and endConversionBatch at the end of every run (it flushes
  // main's recorded Traktor patches), so stub both by default; a test that cares can
  // still override.
  ;(window as unknown as { api: unknown }).api = {
    conversionPrograms: vi.fn<Api['conversionPrograms']>().mockResolvedValue([]),
    beginConversionBatch: vi.fn(),
    endConversionBatch: vi.fn(async () => true),
    sourceChanged: vi.fn<Api['sourceChanged']>().mockResolvedValue(false),
    ...over,
  }
}

// The hook evicts probe caches on in-place exports, so every render needs a
// QueryClient in scope.
function withClient(
  client = new QueryClient(),
): (props: { children: React.ReactNode }) => React.JSX.Element {
  return ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

afterEach(() => vi.restoreAllMocks())

describe('useTrackProcessing', () => {
  // The happy path: a track with its required tags converts, the row is marked
  // processing then written back from the result, and the outcome counts as converted.
  it('converts a valid track and reports it converted', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('converted')
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ status: 'processing' }))
  })

  // A conversion may open Music (the cover it embeds, the copy it replaces, the add to Music)
  // with Surco still in front, so no focus tells the list Music is back; the conversion does.
  // One that never touches Music says nothing, or every loose file converted would send the
  // list asking a closed Music again.
  it.each([
    ['a Music entry', { musicPersistentId: 'P1' }, true],
    ['a loose file', {}, false],
  ] as const)(
    'tells the rest of Surco whether Music may be open once %s is converted',
    async (_, over, told) => {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
        appleMusicArtwork: vi
          .fn<Api['appleMusicArtwork']>()
          .mockResolvedValue({ covers: {}, askAgain: false }),
      })
      const back = vi.fn()
      const off = onMusicMayBeBack(back)
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', ...over })],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      off()
      expect(back).toHaveBeenCalledTimes(told ? 1 : 0)
    },
  )

  // With no destination picked, main adds the file to Music on the setting alone, opening it
  // with Surco in front; that conversion has to say Music may be back too.
  it('tells the rest of Surco that Music may be open after a conversion adds to Music on the setting', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const back = vi.fn()
    const off = onMusicMayBeBack(back)
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: { addToAppleMusic: true } as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    off()
    expect(back).toHaveBeenCalledTimes(1)
  })

  // Main only re-exports over the previous output without asking while that file is still
  // the one this track wrote, which it can tell only from the identity the row hands back.
  it('sends the identity of its previous output with the job', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputPath: '/out/a.aiff', outputIdentity: 'dev:7' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        previousOutputPath: '/out/a.aiff',
        previousOutputIdentity: 'dev:7',
      }),
    )
  })

  // Engine DJ keeps the stars only in its row: main tells which stars the DJ changed from
  // the ones the editor loaded, which for a file with none came from Engine itself.
  it('sends the stars the editor loaded with the job, so main can tell the DJ changed them', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const loaded = { ...meta(), rating: '4' }
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [
            track({
              id: 'a',
              meta: { ...loaded, rating: '' },
              diskSignature: trackSignature({ meta: loaded }),
            }),
            track({ id: 'b' }),
          ],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
      await result.current.processOne('b')
    })
    expect(processTrack.mock.calls[0][0].ratingLoaded).toBe('4')
    expect(processTrack.mock.calls[0][0].meta.rating).toBe('')
    expect(processTrack.mock.calls[1][0]).not.toHaveProperty('ratingLoaded')
  })

  // Engine DJ is the last step, after the file was rewritten in place. Its failure has to
  // show as an error, yet the row must follow the file: left on the retired source with
  // the trim still staged, a retry failed on a missing file or cut the already cut track.
  it('fails the row on an Engine DJ error but moves it onto the file that was written', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.aiff',
        inPlace: true,
        engineDjError: 'biblioteca abierta',
      }),
    })
    const updateTrack = vi.fn()
    const onProcessError = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', trim: { startSec: 2 } })],
          settings: null,
          updateTrack,
          onProcessError,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })

    expect(outcome).toBe('failed')
    const patch = Object.assign({}, ...updateTrack.mock.calls.map((c) => c[1]))
    expect(patch).toMatchObject({
      inputPath: '/m/Artist - Title.aiff',
      outputPath: '/m/Artist - Title.aiff',
      trim: undefined,
      status: 'error',
      error: 'biblioteca abierta',
    })
    expect(onProcessError).toHaveBeenCalledWith('biblioteca abierta', 'a.wav', 'biblioteca abierta')
  })

  it('asks to close the open programs before converting, once for the whole batch', async () => {
    const calls: string[] = []
    const conversionPrograms = vi
      .fn<Api['conversionPrograms']>()
      .mockResolvedValue(['traktor', 'rekordbox'])
    const askToApply = vi.fn().mockImplementation(async () => {
      calls.push('askToApply')
      return {}
    })
    const processTrack = vi.fn().mockImplementation(async () => {
      calls.push('processTrack')
      return { outputPath: '/m/a.aiff' }
    })
    setApi({ processTrack, conversionPrograms, dj: { askToApply } })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(conversionPrograms).toHaveBeenCalledWith(['/m/a.wav', '/m/b.wav'])
    expect(askToApply).toHaveBeenCalledOnce()
    expect(askToApply).toHaveBeenCalledWith(['traktor', 'rekordbox'])
    expect(calls).toEqual(['askToApply', 'processTrack', 'processTrack'])
  })

  it('asks the programs that hold the replaced file too, so Serato saves its cues into it before they are copied', async () => {
    // Serato 5 writes cues into the file only when it quits: asked about the download alone
    // (which Serato never saw), the carry would copy the cues from before the session.
    const conversionPrograms = vi.fn<Api['conversionPrograms']>().mockResolvedValue(['serato'])
    setApi({
      processTrack: vi.fn().mockResolvedValue({ outputPath: '/m/new.aiff' }),
      conversionPrograms,
      dj: { askToApply: vi.fn().mockResolvedValue({}) },
    })
    const tracks = [track({ id: 'a', inputPath: '/dl/new.flac', replacesPath: '/m/old.mp3' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(conversionPrograms).toHaveBeenCalledWith(['/dl/new.flac', '/m/old.mp3'])
  })

  // Every format change is reviewed (26/11, «siempre es siempre»): Minute 8 converted to a
  // 5:12 AIFF beside its 4:47 MP3 in rekordbox never reached To review, so the job names the
  // copy a followed program already held, whatever its length.
  it('names the copy a followed program already holds, so the conversion is reviewed', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({ processTrack })
    const client = new QueryClient()
    client.setQueryData(
      ['source-collection', 'rekordbox'],
      [{ contentId: '1', path: '/r/old.mp3', title: 'Title', artist: 'Artist', durationSec: 287 }],
    )
    const tracks = [track({ id: 'a', duration: 312 })]
    const followed = { syncRekordbox: true } as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: followed, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ reviewAgainst: '/r/old.mp3' }),
    )
  })

  // To review keeps one old file and one shift for every program the track is pending in. With
  // rekordbox holding another copy by title, the first program's copy is the one named, so main
  // measures nothing and rekordbox's row is not handed a shift taken against Traktor's file.
  it("names the first followed program's copy even when a later one holds the file itself", async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({ processTrack })
    const client = new QueryClient()
    client.setQueryData(
      ['source-collection', 'rekordbox'],
      [{ contentId: '1', path: '/r/old.mp3', title: 'Title', artist: 'Artist', durationSec: 287 }],
    )
    client.setQueryData(
      ['source-collection', 'traktor'],
      [{ contentId: '2', path: '/m/a.wav', title: 'Title', artist: 'Artist', durationSec: 312 }],
    )
    const tracks = [track({ id: 'a', duration: 312 })]
    const followed = { syncRekordbox: true, syncTraktor: true } as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: followed, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack.mock.calls[0][0].reviewAgainst).toBe('/r/old.mp3')
  })

  // To review keeps one shift for every program the track is pending in, and main measures only
  // when the copy named is the converted file itself: that shift has to be true for each one.
  describe('with two programs following the track', () => {
    const named = async (rekordbox: string, traktor: string) => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
      setApi({ processTrack })
      const client = new QueryClient()
      const row = (contentId: string, path: string) => [
        { contentId, path, title: 'Title', artist: 'Artist', durationSec: 312 },
      ]
      client.setQueryData(['source-collection', 'rekordbox'], row('1', rekordbox))
      client.setQueryData(['source-collection', 'traktor'], row('2', traktor))
      const tracks = [track({ id: 'a', duration: 312 })]
      const followed = { syncRekordbox: true, syncTraktor: true } as Settings
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: followed, updateTrack: vi.fn() }),
        { wrapper: withClient(client) },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      return processTrack.mock.calls[0][0].reviewAgainst
    }

    it('names the other copy when only the first program holds the file itself', async () => {
      expect(await named('/m/a.wav', '/t/old.mp3')).toBe('/t/old.mp3')
    })

    it('names the other copy when only a later program holds the file itself', async () => {
      expect(await named('/t/old.mp3', '/m/a.wav')).toBe('/t/old.mp3')
    })

    it('names the file itself when every program holds it', async () => {
      expect(await named('/m/a.wav', '/m/a.wav')).toBe('/m/a.wav')
    })
  })

  it('names no copy for a program Surco does not follow', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({ processTrack })
    const client = new QueryClient()
    client.setQueryData(
      ['source-collection', 'rekordbox'],
      [{ contentId: '1', path: '/r/old.mp3', title: 'Title', artist: 'Artist' }],
    )
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack.mock.calls[0][0].reviewAgainst).toBeUndefined()
  })

  it('converts the same whatever the DJ answers, because the library write itself waits or applies', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({
      processTrack,
      conversionPrograms: vi.fn().mockResolvedValue(['traktor']),
      dj: { askToApply: vi.fn().mockResolvedValue({ traktor: 'later' }) },
    })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack).toHaveBeenCalledTimes(2)
  })

  it('does not show the batch as converting while the close-program prompt is open', async () => {
    let answer: (value: Record<string, never>) => void = () => {}
    const askToApply = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const beginConversionBatch = vi.fn()
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({
      processTrack,
      beginConversionBatch,
      conversionPrograms: vi.fn().mockResolvedValue(['traktor']),
      dj: { askToApply },
    })
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    await act(async () => {
      run = result.current.processAll(tracks)
      await vi.waitFor(() => expect(askToApply).toHaveBeenCalled())
    })
    expect(beginConversionBatch).not.toHaveBeenCalled()
    expect(result.current.batching).toBe(false)
    expect(result.current.batchProgress.total).toBe(0)
    await act(async () => {
      answer({})
      await run
    })
    expect(beginConversionBatch).toHaveBeenCalledOnce()
    expect(processTrack).toHaveBeenCalledOnce()
  })

  it('still converts the batch when the close-program prompt fails, since the quiet path queues the change for an open program', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    const endConversionBatch = vi.fn(async () => true)
    const beginConversionBatch = vi.fn()
    setApi({
      processTrack,
      beginConversionBatch,
      endConversionBatch,
      conversionPrograms: vi.fn().mockResolvedValue(['traktor']),
      dj: { askToApply: vi.fn().mockRejectedValue(new Error('ipc failed')) },
    })
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack).toHaveBeenCalledOnce()
    expect(beginConversionBatch).toHaveBeenCalledOnce()
    expect(endConversionBatch).toHaveBeenCalledOnce()
  })

  it('still converts one track when the libraries cannot be read for the prompt', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' })
    setApi({
      processTrack,
      conversionPrograms: vi.fn().mockRejectedValue(new Error('master.db unreadable')),
      dj: { askToApply: vi.fn() },
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledOnce()
  })

  it('does not ask when no program is reached', async () => {
    const askToApply = vi.fn()
    setApi({
      processTrack: vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' }),
      dj: { askToApply },
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(askToApply).not.toHaveBeenCalled()
  })

  it('asks before a single conversion too, with that track only', async () => {
    const askToApply = vi.fn().mockResolvedValue({})
    const conversionPrograms = vi.fn().mockResolvedValue(['engine'])
    setApi({
      processTrack: vi.fn().mockResolvedValue({ outputPath: '/m/a.aiff' }),
      conversionPrograms,
      dj: { askToApply },
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(conversionPrograms).toHaveBeenCalledWith(['/m/a.wav'])
    expect(askToApply).toHaveBeenCalledWith(['engine'])
  })

  // Windows refuses to rename over a file another handle holds open, and the player's
  // surco:// stream is such a handle on the file an in-place export rewrites — Surco
  // blocking its own conversion, then reporting "another program is using this file".
  // The release has to happen BEFORE the job starts: releasing after the write is what
  // the rewrite watcher already did, and it is exactly what left the rename to fail. So
  // the ordering, not merely the call, is the contract under test.
  it('releases the played file before the conversion writes it', async () => {
    const calls: string[] = []
    const processTrack = vi.fn().mockImplementation(async () => {
      calls.push('processTrack')
      return { outputPath: '/m/a.wav', inPlace: true }
    })
    setApi({ processTrack })
    const releaseFile = vi.fn().mockImplementation(() => calls.push('releaseFile'))
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          releaseFile,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(releaseFile).toHaveBeenCalledWith('/m/a.wav')
    expect(calls).toEqual(['releaseFile', 'processTrack'])
  })

  // v0.83.4 shipped the ordering above and the bug survived it: users saw the file
  // update "on the third or fourth try". Calling the release first is not enough when
  // the release is fire-and-forget — tearing down the <audio> element only asks
  // Chromium to cancel, and the descriptor dies in main some time later. The
  // conversion has to WAIT for that confirmation, so a release that resolves late
  // must still hold processTrack back.
  it('waits for the file to be released before the conversion starts', async () => {
    const calls: string[] = []
    const processTrack = vi.fn().mockImplementation(async () => {
      calls.push('processTrack')
      return { outputPath: '/m/a.wav', inPlace: true }
    })
    setApi({ processTrack })
    let confirmRelease = (): void => {}
    const releaseFile = vi.fn().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirmRelease = () => {
            calls.push('released')
            resolve()
          }
        }),
    )
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          releaseFile,
        }),
      { wrapper: withClient() },
    )
    let done: Promise<unknown> | undefined
    await act(async () => {
      done = result.current.processOne('a')
      await Promise.resolve()
    })
    // The descriptor has not closed yet, so the rename must not have been attempted.
    expect(calls).toEqual([])
    await act(async () => {
      confirmRelease()
      await done
    })
    expect(calls).toEqual(['released', 'processTrack'])
  })

  // The release silences the player whether or not the job ends up rewriting the file.
  // Only an in-place export that moved it gets a new path for the player to follow; every
  // other outcome leaves the file where it was, and without handing it back the player
  // stayed mute with no source.
  describe('handing the file back to the player', () => {
    async function run(
      processTrack: Api['processTrack'],
    ): Promise<ReturnType<typeof vi.fn<(path: string) => void>>> {
      setApi({ processTrack: vi.fn<Api['processTrack']>(processTrack) })
      const reclaimFile = vi.fn<(path: string) => void>()
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk: async () => {},
            releaseFile: async () => {},
            reclaimFile,
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      return reclaimFile
    }

    it('hands it back after converting to another folder', async () => {
      const reclaimFile = await run(async () => ({ outputPath: '/out/a.aiff', inPlace: false }))
      expect(reclaimFile).toHaveBeenCalledWith('/m/a.wav')
    })

    it('hands it back after an in-place update under the same name', async () => {
      const reclaimFile = await run(async () => ({ outputPath: '/m/a.wav', inPlace: true }))
      expect(reclaimFile).toHaveBeenCalledWith('/m/a.wav')
    })

    it('hands it back when the overwrite was declined', async () => {
      const reclaimFile = await run(async () => ({
        outputPath: '',
        inPlace: false,
        skipped: true,
      }))
      expect(reclaimFile).toHaveBeenCalledWith('/m/a.wav')
    })

    it('hands it back when the conversion failed', async () => {
      const reclaimFile = await run(async () => {
        throw new Error('boom')
      })
      expect(reclaimFile).toHaveBeenCalledWith('/m/a.wav')
    })

    // The old path no longer exists; the player follows the row to the new one itself.
    it('does not hand back a path an in-place export moved away from', async () => {
      const reclaimFile = await run(async () => ({ outputPath: '/m/a.aiff', inPlace: true }))
      expect(reclaimFile).not.toHaveBeenCalled()
    })

    it('does not hand back a source whose Music entry moved to the copy Music landed', async () => {
      const reclaimFile = await run(async () => ({
        outputPath: '',
        inPlace: false,
        addedToMusicOnly: true,
        supersededPath: '/m/a.wav',
        musicLandedPath: '/Music/Media/a.aiff',
      }))
      expect(reclaimFile).not.toHaveBeenCalled()
    })
  })

  describe('when the source was removed after the output was checked', () => {
    async function run(
      result: Awaited<ReturnType<Api['processTrack']>>,
      rows = [track({ id: 'a' })],
    ): Promise<{
      updateTrack: ReturnType<typeof vi.fn>
      reclaimFile: ReturnType<typeof vi.fn>
      removeTracks: ReturnType<typeof vi.fn>
    }> {
      setApi({ processTrack: vi.fn<Api['processTrack']>(async () => result) })
      const updateTrack = vi.fn()
      const reclaimFile = vi.fn()
      const removeTracks = vi.fn()
      const hook = renderHook(
        () =>
          useTrackProcessing({
            tracks: rows,
            settings: null,
            updateTrack,
            refreshTrackFromDisk: async () => {},
            releaseFile: async () => {},
            reclaimFile,
            removeTracks,
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await hook.result.current.processOne('a')
      })
      return { updateTrack, reclaimFile, removeTracks }
    }

    // The row's inputPath is what a later edit, playback or re-export reads: left on the
    // path Originals now holds, every one of them would read a file that is gone.
    it('points the row at the output file and does not hand back the old path', async () => {
      const { updateTrack, reclaimFile } = await run({
        outputPath: '/out/a.aiff',
        inPlace: false,
        sourceRetired: true,
      })
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ inputPath: '/out/a.aiff', movedFrom: ['/m/a.wav'] }),
      )
      expect(reclaimFile).not.toHaveBeenCalledWith('/m/a.wav')
    })

    it('removes the other rows that loaded the same source', async () => {
      const { removeTracks } = await run(
        { outputPath: '/out/a.aiff', inPlace: false, sourceRetired: true },
        [track({ id: 'a' }), track({ id: 'b', inputPath: '/m/a.wav' }), track({ id: 'c' })],
      )
      expect(removeTracks).toHaveBeenCalledWith(['b'], true)
    })

    // A twin being converted settles with its own result, as in useRetireSuperseded.
    it('leaves a twin that is converting to settle with its own result', async () => {
      const { removeTracks } = await run(
        { outputPath: '/out/a.aiff', inPlace: false, sourceRetired: true },
        [
          track({ id: 'a' }),
          track({ id: 'b', inputPath: '/m/a.wav', status: 'processing' }),
          track({ id: 'c', inputPath: '/m/a.wav' }),
        ],
      )
      expect(removeTracks).toHaveBeenCalledWith(['c'], true)
    })

    it('removes a twin by its output path and across Unicode spellings of the name', async () => {
      const { removeTracks } = await run(
        { outputPath: '/out/é.aiff', inPlace: false, sourceRetired: true },
        [
          track({ id: 'a', inputPath: '/m/e\u0301.wav' }),
          track({ id: 'b', inputPath: '/x/b.wav', outputPath: '/m/\u00e9.wav' }),
        ],
      )
      expect(removeTracks).toHaveBeenCalledWith(['b'], true)
    })

    it('keeps the row on its source when the source stayed', async () => {
      const { updateTrack, reclaimFile, removeTracks } = await run(
        { outputPath: '/out/a.aiff', inPlace: false, originalKept: true },
        [track({ id: 'a' }), track({ id: 'b', inputPath: '/m/a.wav' })],
      )
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.not.objectContaining({ inputPath: expect.anything() }),
      )
      expect(reclaimFile).toHaveBeenCalledWith('/m/a.wav')
      expect(removeTracks).not.toHaveBeenCalled()
    })
  })

  // The hook is wired through App, where the player may not exist yet on the first
  // render — an optional dep must not turn a conversion into a crash.
  it('converts normally when no player is wired up', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('converted')
  })

  // The trim rides the track (persisted, per-track), not a convert-time override:
  // every entry point — single convert, ⌘⏎, convert all — must send the staged
  // range without knowing it exists.
  it('sends the track’s staged silence trim with the job', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', trim: { startSec: 3.2, endSec: 200 } })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ trim: { startSec: 3.2, endSec: 200 } }),
    )
  })

  // Normalization was requested but its measurement failed, so the file converted at its
  // original level. The user must be told, named by the track, rather than the skip
  // passing silently and the file landing un-normalized without warning.
  it('reports the track name when normalization was skipped', async () => {
    setApi({
      processTrack: vi
        .fn()
        .mockResolvedValue({ outputPath: '/out/a.aiff', normalizeSkipped: true }),
    })
    const onNormalizeSkipped = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onNormalizeSkipped,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onNormalizeSkipped).toHaveBeenCalledWith('a.wav')
  })

  // The conversion succeeded and Music now holds two copies of the song. Without a word
  // the user only finds the duplicate later, browsing the library.
  it('tells the user when the replaced copy stayed in Apple Music', async () => {
    setApi({
      processTrack: vi
        .fn()
        .mockResolvedValue({ outputPath: '/out/a.aiff', oldMusicCopyKept: 'mismatch' }),
    })
    const onOldMusicCopyKept = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onOldMusicCopyKept,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onOldMusicCopyKept).toHaveBeenCalledWith('mismatch')
  })

  // The convert gate must hold here too: a track missing a required tag never reaches
  // ffmpeg — it's flagged in error instead, so the shortcut can't start a doomed run.
  it('refuses a track missing a required field without converting', async () => {
    const processTrack = vi.fn()
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', meta: meta({ artist: '' }) })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('failed')
    expect(processTrack).not.toHaveBeenCalled()
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ status: 'error' }))
  })

  // A row can be read under a file date remembered from last launch, and the file can have
  // changed outside Surco since. Converting the row as it stands would write the old tags
  // back over the new ones, so the file is asked first and a changed one read again.
  describe('a track whose file changed since its row was read', () => {
    it('is read again and converts from the fresh read', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
      setApi({ processTrack, sourceChanged: vi.fn<Api['sourceChanged']>().mockResolvedValue(true) })
      const row = track({ id: 'a' })
      const refreshChangedTrack = vi.fn(async () => {
        row.meta = { ...row.meta, title: 'New' }
        return true
      })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [row],
            settings: null,
            updateTrack: vi.fn(),
            refreshChangedTrack,
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(refreshChangedTrack).toHaveBeenCalledWith('a')
      expect(processTrack.mock.calls[0][0].meta.title).toBe('New')
    })

    it('fails without converting when the file is gone', async () => {
      const processTrack = vi.fn()
      setApi({ processTrack, sourceChanged: vi.fn<Api['sourceChanged']>().mockResolvedValue(true) })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshChangedTrack: vi.fn(async () => false),
          }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('failed')
      expect(processTrack).not.toHaveBeenCalled()
    })
  })

  // The import marks a row whose tags could not be read (metaReadFailed) and leaves it
  // with a name-parsed title and artist. Converting that row as it stands writes every
  // other managed field empty over the file. So a flagged row is read again first, and
  // converts only from a read that succeeded.
  describe('a track whose tags could not be read at import', () => {
    it('is read again and converts from the fresh read', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
      setApi({ processTrack })
      const flagged = track({ id: 'a', metaReadFailed: true })
      // The library patches the row in place; the mock does the same.
      const rereadTrackMeta = vi.fn(async () => {
        flagged.metaReadFailed = false
        return true
      })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [flagged],
            settings: null,
            updateTrack: vi.fn(),
            rereadTrackMeta,
          }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(rereadTrackMeta).toHaveBeenCalledWith('a')
      expect(outcome).toBe('converted')
      expect(processTrack).toHaveBeenCalledTimes(1)
      expect(processTrack.mock.calls[0][0].metaUnread).toBeFalsy()
    })

    it('fails without converting when the file still cannot be read', async () => {
      const processTrack = vi.fn()
      setApi({ processTrack })
      const updateTrack = vi.fn()
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', metaReadFailed: true })],
            settings: null,
            updateTrack,
            rereadTrackMeta: vi.fn(async () => false),
          }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('failed')
      expect(processTrack).not.toHaveBeenCalled()
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ status: 'error', error: expect.stringMatching(/./) }),
      )
    })

    // The row that reaches Convert may be fine and its file gone since: the re-read finds out,
    // and the error has to send the DJ to look for it, not to replace a damaged file.
    it.each([
      [{ metaFileMissing: true }, 'errors.fileMissing'],
      [{ metaDenied: true }, 'errors.fileDenied'],
      [{}, 'errors.sourceTagsUnread'],
    ] as const)('names why the file could not be read: %o', async (why, key) => {
      const processTrack = vi.fn()
      setApi({ processTrack, sourceChanged: vi.fn(async () => true) })
      const updateTrack = vi.fn()
      const tracksRef = { current: [track({ id: 'a' })] }
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: tracksRef.current,
            tracksRef,
            settings: null,
            updateTrack,
            refreshChangedTrack: vi.fn(async () => {
              tracksRef.current = [track({ id: 'a', metaReadFailed: true, ...why })]
              return true
            }),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(processTrack).not.toHaveBeenCalled()
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ status: 'error', error: i18n.t(key) }),
      )
    })

    // With no re-read wired up (another caller of the hook), the job still tells main the
    // metadata never came from the file, and main refuses it.
    it('marks the job so main refuses it when no re-read is available', async () => {
      const processTrack = vi.fn<Api['processTrack']>().mockRejectedValue(new Error('refused'))
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', metaReadFailed: true })],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(processTrack).toHaveBeenCalledTimes(1)
      expect(processTrack.mock.calls[0][0].metaUnread).toBe(true)
    })
  })

  describe('a track listed from a light read', () => {
    it('completes the read before converting, so the foreign tags the write keeps are known', async () => {
      const order: string[] = []
      const processTrack = vi.fn<Api['processTrack']>().mockImplementation(async () => {
        order.push('processTrack')
        return { outputPath: '/out/a.aiff', inPlace: false }
      })
      setApi({ processTrack })
      const tracksRef = { current: [track({ id: 'a', metaPartial: true })] }
      const completeTrackMeta = vi.fn(async (id: string) => {
        order.push(`complete:${id}`)
        tracksRef.current = tracksRef.current.map((t) =>
          t.id === id ? { ...t, metaPartial: false } : t,
        )
      })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: tracksRef.current,
            tracksRef,
            settings: null,
            updateTrack: vi.fn(),
            completeTrackMeta,
          }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('converted')
      expect(order).toEqual(['complete:a', 'processTrack'])
    })

    it('refuses the conversion when the read stays partial, so a partial read never becomes a write', async () => {
      const processTrack = vi.fn()
      setApi({ processTrack })
      const updateTrack = vi.fn()
      const tracksRef = { current: [track({ id: 'a', metaPartial: true })] }
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: tracksRef.current,
            tracksRef,
            settings: null,
            updateTrack,
            completeTrackMeta: vi.fn(async () => {}),
          }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('failed')
      expect(processTrack).not.toHaveBeenCalled()
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ status: 'error', error: i18n.t('errors.sourceTagsUnread') }),
      )
    })
  })

  // A track already mid-conversion must never convert twice at once: the user can
  // hand-convert (or ⌘⏎) a still-idle track while a running batch has it queued, and
  // when the batch later reaches it both jobs would write the same output path.
  // Whoever started first owns the conversion; the second call counts as skipped.
  it('skips a track that is already converting instead of starting a second job', async () => {
    const processTrack = vi.fn()
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', status: 'processing' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('skipped')
    expect(processTrack).not.toHaveBeenCalled()
    expect(updateTrack).not.toHaveBeenCalled()
  })

  it('converts a track opened from Serato, since Serato follows the new file and the cues ride in it', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', programs: ['serato'] })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('converted')
    expect(processTrack).toHaveBeenCalled()
  })

  // A main-process failure surfaces on the row rather than throwing, so one bad file
  // never takes the app down mid-convert.
  it('surfaces a conversion error on the track', async () => {
    setApi({ processTrack: vi.fn().mockRejectedValue(new Error('disk full')) })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('failed')
    expect(updateTrack).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ status: 'error', error: 'disk full' }),
    )
  })

  // Electron wraps a main-process throw in "Error invoking remote method '…': Error: …".
  // That plumbing prefix means nothing to the user and eats the row's visible width, so
  // the stored error is the clean message — and the error callback (the toast) gets it too.
  it('strips the IPC wrapper from the error and raises the error callback', async () => {
    setApi({
      processTrack: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'process:track': Error: Cierra Engine DJ antes de convertir: tiene la biblioteca abierta.",
          ),
        ),
    })
    const updateTrack = vi.fn()
    const onProcessError = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
          onProcessError,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const clean = 'Cierra Engine DJ antes de convertir: tiene la biblioteca abierta.'
    expect(updateTrack).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ status: 'error', error: clean }),
    )
    expect(onProcessError).toHaveBeenCalledWith(clean, 'a.wav', clean)
  })

  // The failure toast is keyed, so a batch where thirty tracks fail raises one card
  // rather than thirty — which is why the message alone left the user with "one of
  // them broke" and no way to tell which. The label rides along so the toast can name
  // the track, exactly as the normalize/declick notices beside it already do.
  it('returns a cancelled conversion to idle without a failure toast', async () => {
    setApi({
      processTrack: vi
        .fn()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'process:track': Error: SURCO_ERR:conversionCancelled",
          ),
        ),
    })
    const updateTrack = vi.fn()
    const onProcessError = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
          onProcessError,
        }),
      { wrapper: withClient() },
    )
    let outcome: unknown
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(updateTrack).toHaveBeenLastCalledWith('a', {
      status: 'idle',
      stage: undefined,
      skipReason: 'Skipped: the conversion was cancelled',
    })
    expect(onProcessError).not.toHaveBeenCalled()
    expect(outcome).toBe('skipped')
  })

  it('shows a full disk in the user language but keeps the raw text for the copy and the bug report', async () => {
    const raw = "ENOSPC: no space left on device, write '/Volumes/USB/a.aiff'"
    setApi({
      processTrack: vi
        .fn()
        .mockRejectedValue(
          new Error(`Error invoking remote method 'process:track': Error: ${raw}`),
        ),
    })
    const updateTrack = vi.fn()
    const onProcessError = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
          onProcessError,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const shown = i18n.t('errors.diskFull')
    expect(updateTrack).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ status: 'error', error: shown, errorDetail: raw }),
    )
    expect(onProcessError).toHaveBeenCalledWith(shown, 'a.wav', raw)
  })

  it('passes the failing track label to the error callback', async () => {
    setApi({ processTrack: vi.fn().mockRejectedValue(new Error('disk full')) })
    const onProcessError = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', listLabel: 'Pray (W.I.P. In The Church Mix)' })],
          settings: null,
          updateTrack: vi.fn(),
          onProcessError,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onProcessError).toHaveBeenCalledWith(
      'disk full',
      'Pray (W.I.P. In The Church Mix)',
      'disk full',
    )
  })

  // A double press of convert-all (or the shortcut and the button together) lands twice
  // before React re-renders. Read from render state, both calls saw no batch running and
  // each started one: every track converted twice, into the same files at once.
  it('starts one batch when convert-all is asked for twice in the same tick', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false })
    setApi({ processTrack })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await Promise.all([result.current.processAll(tracks), result.current.processAll(tracks)])
    })
    expect(processTrack).toHaveBeenCalledTimes(2)
  })

  it('starts one Apple Music sweep when it is asked for twice in the same tick', async () => {
    const addToAppleMusic = vi.fn<Api['addToAppleMusic']>().mockResolvedValue('p')
    setApi({ addToAppleMusic })
    const tracks = [track({ id: 'a', outputPath: '/out/a.aiff', status: 'done' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await Promise.all([
        result.current.addAllToAppleMusic(['a']),
        result.current.addAllToAppleMusic(['a']),
      ])
    })
    expect(addToAppleMusic).toHaveBeenCalledTimes(1)
  })

  // Convert-all runs every eligible track and reports the run's tally, which is what
  // the toolbar's "3 converted" summary reads from.
  it('converts every eligible track and summarizes the run', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false }),
    })
    const updateTrack = vi.fn()
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    await waitFor(() =>
      expect(result.current.batchSummary).toEqual({
        converted: 2,
        skipped: 0,
        failed: 0,
        cancelled: false,
      }),
    )
  })

  // The whole point of the bulk run: several conversions must be in flight at once,
  // not one-at-a-time. A convert that never resolves on its own lets us observe how many
  // processTrack calls overlap — a sequential loop would only ever reach 1.
  it('runs conversions concurrently, not strictly one after another', async () => {
    let inFlight = 0
    let peak = 0
    const releases: Array<() => void> = []
    const processTrack = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          inFlight++
          peak = Math.max(peak, inFlight)
          releases.push(() => {
            inFlight--
            resolve({ outputPath: '/out/x.aiff' })
          })
        }),
    )
    setApi({ processTrack })
    const tracks = [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' }), track({ id: 'd' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn(), concurrency: 4 }),
      { wrapper: withClient() },
    )
    let done: Promise<void>
    await act(async () => {
      done = result.current.processAll(tracks)
      // Let the pool spin up its workers before anything resolves.
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(peak).toBeGreaterThan(1)
    await act(async () => {
      for (const release of releases) release()
      // Draining the queue may enqueue more once slots free; release those too.
      await new Promise((r) => setTimeout(r, 0))
      for (const release of releases) release()
      await done
    })
  })

  // The donate nudge rides the moment of value, and a convert-all is one moment no
  // matter how many tracks it spans — firing per track would ask for support thirty
  // times in a thirty-track run, the exact nagware the nudge is built to avoid.
  it('fires onConversion once per run, not once per converted track', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false }),
    })
    const onConversion = vi.fn()
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn(), onConversion }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(onConversion).toHaveBeenCalledTimes(1)
  })

  // Clearing the list after a run must leave behind what did not convert: a failed track
  // that vanished with the rest could never be found again.
  it('reports which tracks of a run converted, leaving out the ones that failed', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValueOnce({ outputPath: '/out/a.aiff', inPlace: false })
        .mockRejectedValueOnce(new Error('disk full')),
    })
    const onBatchConverted = vi.fn()
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack: vi.fn(),
          onBatchConverted,
          concurrency: 1,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(onBatchConverted).toHaveBeenCalledExactlyOnceWith(['a'])
  })

  // A run that wrote nothing (every track skipped or failed) is no moment of value:
  // asking for a donation right after it produced no result reads as nagware, so the
  // nudge must stay silent unless at least one track actually converted.
  it('does not fire onConversion when a run converted nothing', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '', inPlace: false, skipped: true }),
    })
    const onConversion = vi.fn()
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn(), onConversion }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(onConversion).not.toHaveBeenCalled()
  })

  // A custom field is written like any field Surco knows: its value rides the job even
  // when the user never touched it, since a conversion into another container would
  // otherwise leave it behind. A copy of the tag under other casing goes, or the file
  // would carry the field twice.
  it('sends each custom field value and drops the tag spelled another way', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a.aiff' })
    setApi({ processTrack })
    const tagged = track({
      id: 'a',
      foreignTags: [
        { name: 'VinylCondition', value: 'NM' },
        { name: 'PURCHASEDFROM', value: 'Shop' },
      ],
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [tagged],
          settings: {
            customFields: [{ key: 'vinylCondition', label: 'Estado del vinilo' }],
          } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const job = processTrack.mock.lastCall?.[0]
    expect(job.meta.custom).toEqual({ vinylCondition: 'NM' })
    expect(job.foreignRemoved).toEqual(['VinylCondition'])
  })

  // The conversion is where "hidden means cleared" has to hold: the previous owner's
  // copyright goes out empty unless the user has chosen to show the field.
  it('sends the copyright empty while the field is hidden and as edited once shown', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a.aiff' })
    setApi({ processTrack })
    const owned = track({ id: 'a', meta: meta({ copyright: '(P) Label' }) })
    const run = async (visibleFields: string[]) => {
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [owned],
            settings: { visibleFields } as unknown as Settings,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      return processTrack.mock.lastCall?.[0].meta.copyright
    }
    expect(await run(['title'])).toBe('')
    expect(await run(['title', 'copyright'])).toBe('(P) Label')
  })

  // The feedback asked for the verdict in the file and, later, in the file name: both come
  // from the analysis the list already shows, and only for a user who turned its Auto on.
  it('writes the analyzed verdict into the tag and the file name once its Auto is on', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a.aiff' })
    setApi({ processTrack })
    const client = new QueryClient()
    client.setQueryData(['spectrumVerdict', '/m/a.wav'], {
      cutoffHz: 16000,
      sampleRateHz: 44100,
      processed: false,
      hasKnee: true,
    })
    const run = async (importFields: string[]) => {
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', meta: meta({ quality: '' }) })],
            settings: {
              importFields,
              autoApplyFilename: true,
              filenameFormat: '{title} [{quality}]',
            } as unknown as Settings,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient(client) },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      const job = processTrack.mock.lastCall?.[0]
      return [job.meta.quality, job.outputName]
    }
    expect(await run(['quality'])).toEqual(['Lossy', 'Title [Lossy]'])
    expect(await run([])).toEqual(['', 'Title'])
  })

  it('converts a track whose required Quality is filled by Surco through its Auto', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a.aiff' })
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', meta: meta({ quality: '' }) })],
          settings: {
            importFields: ['quality'],
            requiredFields: ['quality'],
          } as unknown as Settings,
          updateTrack,
        }),
      { wrapper: withClient(new QueryClient()) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledTimes(1)
    expect(updateTrack).not.toHaveBeenCalledWith('a', expect.objectContaining({ status: 'error' }))
  })

  // A per-track custom name (set via rename/regenerate) is normally honored, so the
  // export lands under the user's chosen file name rather than the source's.
  it('honors a custom output name when not overwriting', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/custom name.aiff' })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'custom name' })],
          settings: { overwriteOriginal: false } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'custom name' }),
    )
  })

  it('renames the original in overwrite mode when the DJ typed a new name, since rewriting the file is the moment to fix it', async () => {
    const processTrack = vi
      .fn()
      .mockResolvedValue({ outputPath: '/m/custom name.wav', inPlace: true })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'custom name' })],
          settings: { overwriteOriginal: true } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'custom name' }),
    )
  })

  it('renames the original from the name pattern in overwrite mode when the pattern is applied automatically, since that is the name the editor shows', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: {
            overwriteOriginal: true,
            autoApplyFilename: true,
            filenameFormat: '{artist} - {title}',
          } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'Artist - Title' }),
    )
  })

  // The split-button's one-shot destination pick must reach main as the job's own
  // facets: main falls back to Settings for any facet the job omits, so a pick that
  // sent only the changed flag would still convert half to the old destination.
  it('expands a destination override into the full facet set on the job', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: { addToAppleMusic: true, keepOutputCopy: false } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', undefined, undefined, undefined, 'folder')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        addToAppleMusic: false,
        keepOutputCopy: true,
        convertBesideOriginal: false,
        overwriteOriginal: false,
      }),
    )
  })

  // Every Mac starts on "Apple Music + keep a copy in the output folder". The editor
  // reads that back as Apple Music, and a convert from it must keep the copy the batch keeps,
  // or the same track loses its folder copy (and what rekordbox and Engine follow) only
  // because it was converted from the editor.
  it('keeps the default Mac output-folder copy when the editor converts to Apple Music', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: { addToAppleMusic: true, keepOutputCopy: true } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', undefined, undefined, undefined, 'appleMusic')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ addToAppleMusic: true, keepOutputCopy: true }),
    )
  })

  // A folder setting stores keepOutputCopy true too, so the flag alone is not the Mac
  // default, and picking Apple Music by hand there still means Music only.
  it('drops the output-folder copy when Apple Music is picked over a folder setting', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: { addToAppleMusic: false, keepOutputCopy: true } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', undefined, undefined, undefined, 'appleMusic')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ addToAppleMusic: true, keepOutputCopy: false }),
    )
  })

  it('leaves Engine DJ to Settings when the DJ picks another destination for one track', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: { addToEngineDj: true } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', undefined, undefined, undefined, 'beside')
    })
    expect(processTrack.mock.calls[0][0]).not.toHaveProperty('addToEngineDj')
  })

  it('renames the original with the typed name when the destination override is overwrite, like the setting', async () => {
    const processTrack = vi
      .fn()
      .mockResolvedValue({ outputPath: '/m/custom name.wav', inPlace: true })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'custom name' })],
          settings: { overwriteOriginal: false } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', undefined, undefined, undefined, 'overwrite')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'custom name', overwriteOriginal: true }),
    )
  })

  // A batch run with a destination override pins it for every queued track — including
  // overriding AWAY from configured overwrite: the pick said "new files this time", so
  // no track in the run may rewrite its source.
  it('pins the destination override across a batch over the overwrite setting', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x.aiff', inPlace: false })
    setApi({ processTrack })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: { overwriteOriginal: true } as unknown as Settings,
          updateTrack: vi.fn(),
          concurrency: 1,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks, undefined, undefined, 'folder')
    })
    expect(processTrack).toHaveBeenCalledTimes(2)
    for (const call of processTrack.mock.calls) {
      expect(call[0]).toMatchObject({ overwriteOriginal: false, convertBesideOriginal: false })
    }
  })

  // With auto-apply on, a track the user never renamed must still export under the pattern,
  // not the source file name — that's the whole point of the setting (no button press needed).
  it('derives the export name from the pattern when auto-apply is on and no manual name was set', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/Artist - Title.aiff' })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: {
            overwriteOriginal: false,
            autoApplyFilename: true,
            filenameFormat: '{artist} - {title}',
          } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'Artist - Title' }),
    )
  })

  // The converted file landed but the old-format original could not be retired, so the
  // folder holds both. Counted converted, since it is, and the user is told about the
  // leftover rather than finding a second copy of the track later.
  it('counts it converted and tells the user when the original stayed in its folder', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.aiff',
        inPlace: true,
        originalKept: true,
      }),
    })
    const onOriginalKept = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onOriginalKept,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('converted')
    expect(onOriginalKept).toHaveBeenCalledWith('a.wav')
  })

  it('tells the DJ which program kept the original, so a second copy in the folder is not a mystery', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.wav',
        inPlace: true,
        originalHeldBy: ['rekordbox', 'traktor'],
      }),
    })
    const onOriginalHeld = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onOriginalHeld,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onOriginalHeld).toHaveBeenCalledWith('a.wav', ['rekordbox', 'traktor'], false)
  })

  // An Update that only renamed the file converted nothing: the notice says the file has its
  // new name, not that it was converted.
  it('tells the notice the original was kept by a rename that converted nothing', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.wav',
        inPlace: true,
        tagsOnly: true,
        originalHeldBy: ['serato'],
      }),
    })
    const onOriginalHeld = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onOriginalHeld,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onOriginalHeld).toHaveBeenCalledWith('a.wav', ['serato'], true)
  })

  // A program that cannot follow a rename keeps the file under its own name. The row remembers
  // the name it asked for, so it stops offering the same rename on every press, and the DJ is
  // told which program held it.
  it('tells the DJ which program kept the name and remembers the name it asked for', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/a.wav',
        inPlace: true,
        nameHeldBy: ['serato'],
      }),
    })
    const onNameHeld = vi.fn()
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'Artist - Title' })],
          settings: null,
          updateTrack,
          onNameHeld,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onNameHeld).toHaveBeenCalledWith('a.wav', ['serato'])
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ nameHeld: 'Artist - Title' }),
    )
  })

  it('forgets a held name once an export lands under the name it asked for', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.wav',
        inPlace: true,
      }),
    })
    const onNameHeld = vi.fn()
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'Artist - Title', nameHeld: 'Artist - Title' })],
          settings: null,
          updateTrack,
          onNameHeld,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onNameHeld).not.toHaveBeenCalled()
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ nameHeld: undefined }))
  })

  // The old Music entry kept " [surco-replacing]" in its name: only the DJ can take it off.
  it('tells the user when an old Music entry kept the replacing mark in its name', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.aiff',
        inPlace: false,
        musicNameLeftMarked: true,
      }),
    })
    const onMusicNameLeftMarked = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
          onMusicNameLeftMarked,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onMusicNameLeftMarked).toHaveBeenCalledWith('a.wav')
  })

  // A failed "Apple Music only" job carries the leftover mark in its error: the DJ reads the
  // real cause on the row and is told about the name as well.
  it('tells the user about a marked name a failed job left, showing the real cause', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockRejectedValue(new Error(`Music got an error: -2753${NAME_LEFT_MARKED}`)),
    })
    const onMusicNameLeftMarked = vi.fn()
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack,
          onMusicNameLeftMarked,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(onMusicNameLeftMarked).toHaveBeenCalledWith('a.wav')
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ status: 'error', error: 'Music got an error: -2753' }),
    )
  })

  it('follows a renamed file and counts it converted when only the Apple Music step failed', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/Artist - Title.wav',
        inPlace: true,
        appleMusicFailed: true,
      }),
    })
    const updateTrack = vi.fn()
    const onAppleMusicFailed = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', musicPersistentId: 'PID1' })],
          settings: null,
          updateTrack,
          onAppleMusicFailed,
        }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a')
    })
    expect(outcome).toBe('converted')
    const patch = Object.assign({}, ...updateTrack.mock.calls.map((c) => c[1]))
    expect(patch).toMatchObject({
      status: 'done',
      inputPath: '/m/Artist - Title.wav',
      musicStatus: 'error',
      musicError: i18n.t('editor.appleMusicError'),
    })
    expect(patch.musicPersistentId).toBeUndefined()
    expect(onAppleMusicFailed).toHaveBeenCalledWith('a.wav')
  })

  it('says why the Apple Music step was refused when the conversion names it', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/out/Artist - Title.aiff',
        inPlace: false,
        appleMusicFailed: true,
        appleMusicErrorKey: 'noRoomBeforeMusicRewrite',
      }),
    })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', musicPersistentId: 'PID1' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const patch = Object.assign({}, ...updateTrack.mock.calls.map((c) => c[1]))
    expect(patch.musicError).toBe(i18n.t('errors.noRoomBeforeMusicRewrite'))
  })

  // Auto-apply only fills the gap when the user hasn't chosen a name: a manual outputName
  // (rename/edit) must still win, or the setting would silently overwrite deliberate names.
  it('keeps a manual output name over the pattern when auto-apply is on', async () => {
    const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/custom name.aiff' })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputName: 'custom name' })],
          settings: {
            overwriteOriginal: false,
            autoApplyFilename: true,
            filenameFormat: '{artist} - {title}',
          } as unknown as Settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ outputName: 'custom name' }),
    )
  })

  // The list stays editable while a batch runs, so each track must be read at the
  // moment it converts — not from the snapshot taken when the batch started. An edit
  // made while an earlier track converts has to land in the file that gets written.
  it('converts each track from live state, not the snapshot from the batch start', async () => {
    let releaseFirst: (v: { outputPath: string }) => void = () => {}
    const processTrack = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirst = resolve
          }),
      )
      .mockResolvedValue({ outputPath: '/out/b.aiff' })
    setApi({ processTrack })
    const initial = [track({ id: 'a' }), track({ id: 'b' })]
    // concurrency: 1 so 'b' is still queued (not yet started) while 'a' converts — the
    // live-state guarantee is about a track picked up from current state when its turn
    // comes, which is exactly the not-yet-started case a concurrent run still honors.
    const { result, rerender } = renderHook(
      (props: { tracks: TrackItem[] }) =>
        useTrackProcessing({
          tracks: props.tracks,
          settings: null,
          updateTrack: vi.fn(),
          concurrency: 1,
        }),
      { initialProps: { tracks: initial }, wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(initial)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))
    rerender({ tracks: [initial[0], track({ id: 'b', meta: meta({ title: 'Edited' }) })] })
    releaseFirst({ outputPath: '/out/a.aiff' })
    await act(async () => {
      await run
    })
    expect(processTrack).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'b', meta: expect.objectContaining({ title: 'Edited' }) }),
    )
  })

  // Each patch rewrites the whole crate: marked one by one, cancelling 20,000 tracks froze the
  // window for seconds, and so did clearing those marks as the next run started.
  it('marks the tracks a cancel left out, and clears them on the next run, in one write each', async () => {
    let release: (v: { outputPath: string }) => void = () => {}
    const processTrack = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    setApi({ processTrack, cancelJob: vi.fn() })
    const rows = Array.from({ length: 6 }, (_, i) => track({ id: `t${i}` }))
    rows[5] = track({ id: 't5', status: 'done' })
    const patchTracks = vi.fn()
    const { result, rerender } = renderHook(
      ({ tracks }) =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack: vi.fn(),
          patchTracks,
          concurrency: 1,
        }),
      { wrapper: withClient(), initialProps: { tracks: rows } },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(rows)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))
    act(() => result.current.cancelBatch())
    release({ outputPath: '/out/t0.aiff' })
    await act(async () => {
      await run
    })
    const skipReason = i18n.t('trackList.skipReason.cancelled')
    expect(patchTracks.mock.calls).toEqual([[['t1', 't2', 't3', 't4'], { skipReason }]])

    patchTracks.mockClear()
    const marked = rows.map((t, i) => (i > 0 && i < 5 ? { ...t, skipReason } : t))
    rerender({ tracks: marked })
    processTrack.mockResolvedValue({ outputPath: '/out/x.aiff' })
    await act(() => result.current.processAll(marked.slice(1, 3)))
    expect(patchTracks.mock.calls).toEqual([[['t1', 't2'], { skipReason: undefined }]])
  })

  // cancelBatchRef alone only stops tracks not yet started — a stalled network
  // mount would leave an already-running conversion (and the whole batch) stuck
  // forever. cancelBatch must also ask main to kill it by job id.
  it('asks main to cancel every job in the run when cancelBatch fires mid-batch', async () => {
    let releaseFirst: (v: { outputPath: string }) => void = () => {}
    const processTrack = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve
        }),
    )
    const cancelJob = vi.fn()
    setApi({ processTrack, cancelJob })
    // concurrency: 1 so 'b' is still queued (not yet started, no processTrack call
    // for it) while 'a' is the one in flight — cancelBatch must still ask main to
    // cancel both, since it can't tell from the renderer side which has started.
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn(), concurrency: 1 }),
      { wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(tracks)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))

    act(() => result.current.cancelBatch())
    expect(cancelJob).toHaveBeenCalledWith('a')
    expect(cancelJob).toHaveBeenCalledWith('b')

    releaseFirst({ outputPath: '/out/a.aiff' })
    await act(async () => {
      await run
    })
    // The summary names the cancellation: without the flag, "1 converted · 1 skipped"
    // read exactly like a run that finished on its own.
    expect(result.current.batchSummary).toEqual({
      converted: 1,
      skipped: 1,
      failed: 0,
      cancelled: true,
    })
  })

  // A track removed while the batch runs was a user decision, not a conversion
  // failure: reporting "1 failed" sends the user hunting for an error row that
  // doesn't exist.
  it('counts a track removed mid-batch as skipped, not failed', async () => {
    let releaseFirst: (v: { outputPath: string }) => void = () => {}
    const processTrack = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve
        }),
    )
    setApi({ processTrack })
    const initial = [track({ id: 'a' }), track({ id: 'b' })]
    // concurrency: 1 so 'b' hasn't started when it's removed — the removal must turn it
    // into a skip rather than a conversion of a track the user has taken off the list.
    const { result, rerender } = renderHook(
      (props: { tracks: TrackItem[] }) =>
        useTrackProcessing({
          tracks: props.tracks,
          settings: null,
          updateTrack: vi.fn(),
          concurrency: 1,
        }),
      { initialProps: { tracks: initial }, wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(initial)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))
    rerender({ tracks: [initial[0]] })
    releaseFirst({ outputPath: '/out/a.aiff' })
    await act(async () => {
      await run
    })
    expect(result.current.batchSummary).toEqual({
      converted: 1,
      skipped: 1,
      failed: 0,
      cancelled: false,
    })
  })

  // The multi-select Apple Music sweep used to be an uninterruptible serial loop with
  // no progress: a large selection of slow AppleScript adds had no escape hatch. It
  // now runs through the batch state, so the same cancel that stops a convert stops it.
  it('cancels the Apple Music sweep between tracks', async () => {
    let releaseFirst: () => void = () => {}
    const addToAppleMusic = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((res) => {
            releaseFirst = res
          }),
      )
      .mockResolvedValue(undefined)
    setApi({ addToAppleMusic, cancelJob: vi.fn() })
    const tracks = [
      track({ id: 'a', outputPath: '/out/a.aiff' }),
      track({ id: 'b', outputPath: '/out/b.aiff' }),
    ]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.addAllToAppleMusic(['a', 'b'])
    })
    await waitFor(() => expect(addToAppleMusic).toHaveBeenCalledTimes(1))

    act(() => result.current.cancelBatch())
    releaseFirst()
    await act(async () => {
      await run
    })
    expect(addToAppleMusic).toHaveBeenCalledTimes(1)
  })

  // The convert summary banner auto-dismisses after a few seconds; starting an Apple
  // Music sweep before it does must clear it, or the stale "N converted" banner overlaps
  // the sweep's own progress UI.
  it('clears a lingering convert summary when the Apple Music sweep starts', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      addToAppleMusic: vi.fn().mockResolvedValue(undefined),
    })
    const tracks = [track({ id: 'a', outputPath: '/out/a.aiff' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    await waitFor(() => expect(result.current.batchSummary).not.toBeNull())
    await act(async () => {
      await result.current.addAllToAppleMusic(['a'])
    })
    expect(result.current.batchSummary).toBeNull()
  })

  // A clean run's "N converted" banner is a transient confirmation, so it auto-dismisses a
  // few seconds later rather than lingering over the next bit of work.
  it('auto-dismisses a summary with no failures after a few seconds', async () => {
    vi.useFakeTimers()
    try {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      })
      const tracks = [track({ id: 'a' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(result.current.batchSummary).toEqual({
        converted: 1,
        skipped: 0,
        failed: 0,
        cancelled: false,
      })
      await act(async () => {
        vi.advanceTimersByTime(6000)
      })
      expect(result.current.batchSummary).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  // Failures are the one outcome worth reading after the fact: the failed rows stay flagged
  // in the list, but the aggregate "N failed" count must not vanish on the auto-dismiss timer
  // before the user has had a chance to take it in. A run with any failure keeps its summary.
  it('keeps a summary that reports failures past the auto-dismiss delay', async () => {
    vi.useFakeTimers()
    try {
      setApi({ processTrack: vi.fn().mockRejectedValue(new Error('boom')) })
      const tracks = [track({ id: 'a' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(result.current.batchSummary).toEqual({
        converted: 0,
        skipped: 0,
        failed: 1,
        cancelled: false,
      })
      await act(async () => {
        vi.advanceTimersByTime(6000)
      })
      expect(result.current.batchSummary).toEqual({
        converted: 0,
        skipped: 0,
        failed: 1,
        cancelled: false,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a summary that reports skips past the auto-dismiss delay so its count can still lead to the skipped rows', async () => {
    vi.useFakeTimers()
    try {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '', inPlace: false, skipped: true }),
      })
      const tracks = [track({ id: 'a' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      await act(async () => {
        vi.advanceTimersByTime(6000)
      })
      expect(result.current.batchSummary).toEqual({
        converted: 0,
        skipped: 1,
        failed: 0,
        cancelled: false,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('records why a track was skipped and clears it once the track converts again', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValueOnce({ outputPath: '', inPlace: false, skipped: true })
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ skipReason: expect.stringMatching(/.+/) }),
    )
    updateTrack.mockClear()
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ status: 'processing', skipReason: undefined }),
    )
  })

  it('drops an earlier skip reason when the track now fails, so the row reads as an error and leaves the skipped bucket', async () => {
    setApi({ processTrack: vi.fn() })
    const updateTrack = vi.fn()
    const tracks = [
      track({ id: 'a', skipReason: 'kept existing', meta: meta({ title: '', artist: '' }) }),
    ]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ status: 'error', skipReason: undefined }),
    )
  })

  it('gives a cancel-before-its-turn skip reason only to an idle track, so a failed or edited row keeps its own state', async () => {
    let releaseFirst: (v: { outputPath: string; inPlace: boolean }) => void = () => {}
    const processTrack = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve
        }),
    )
    setApi({ processTrack, cancelJob: vi.fn() })
    const updateTrack = vi.fn()
    const tracks = [
      track({ id: 'a' }),
      track({ id: 'b', status: 'error', error: 'boom' }),
      track({ id: 'c' }),
    ]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack, concurrency: 1 }),
      { wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(tracks)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))
    act(() => result.current.cancelBatch())
    releaseFirst({ outputPath: '/out/a.aiff', inPlace: false })
    await act(async () => {
      await run
    })
    expect(updateTrack).toHaveBeenCalledWith('c', {
      skipReason: i18n.t('trackList.skipReason.cancelled'),
    })
    expect(updateTrack).not.toHaveBeenCalledWith(
      'b',
      expect.objectContaining({ skipReason: expect.anything() }),
    )
  })

  it('clears the skip reasons a new batch takes in before it starts, so its skipped count and bucket describe only this run', async () => {
    const processTrack = vi.fn(() => new Promise(() => {}))
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const tracks = [
      track({ id: 'a', skipReason: 'kept existing' }),
      track({ id: 'b', skipReason: 'kept existing' }),
      track({ id: 'c' }),
    ]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack, concurrency: 1 }),
      { wrapper: withClient() },
    )
    act(() => {
      void result.current.processAll(tracks)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))
    expect(updateTrack).toHaveBeenCalledWith('a', { skipReason: undefined })
    expect(updateTrack).toHaveBeenCalledWith('b', { skipReason: undefined })
    expect(updateTrack).not.toHaveBeenCalledWith('c', { skipReason: undefined })
  })

  // Each queued job re-read Settings when its turn came, so enabling "overwrite
  // original" (or switching the format) mid-run changed what the REST of the batch did
  // — in-place source rewrites the user never confirmed. The run must convert every
  // track with the settings it was started under.
  it('pins the overwrite and format settings at batch start, ignoring a mid-run change', async () => {
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const settingsA = { outputFormat: 'aiff', overwriteOriginal: false } as Settings
    const settingsB = { outputFormat: 'mp3', overwriteOriginal: true } as Settings
    const processTrack = vi.fn().mockImplementation(async () => {
      rerenderWith(settingsB)
      return { outputPath: '/out/x.aiff' }
    })
    setApi({ processTrack })
    const { result, rerender } = renderHook(
      ({ settings }: { settings: Settings }) =>
        useTrackProcessing({ tracks, settings, updateTrack: vi.fn(), concurrency: 1 }),
      { wrapper: withClient(), initialProps: { settings: settingsA } },
    )
    const rerenderWith = (s: Settings): void => rerender({ settings: s })
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(processTrack).toHaveBeenCalledTimes(2)
    expect(processTrack).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'b', format: 'aiff', overwriteOriginal: false }),
    )
  })

  // The batch's done/total pools into the top progress bar with the other sweeps; left
  // at {N,N} after the run it kept the bar pinned at 100% forever and skewed every later
  // sweep's pooled fraction. It must return to zero the moment the run ends.
  it('resets the batch progress once a convert-all run finishes', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(result.current.batchProgress).toEqual({ done: 0, total: 0 })
  })

  // The volume of the NML sync goes at the end of the batch, not per track: a
  // collection.nml can weigh tens of megabytes, so one write per run, not one per track.
  it('closes the conversion batch so the collection is written once', async () => {
    const endConversionBatch = vi.fn(async () => true)
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      endConversionBatch,
    })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(endConversionBatch).toHaveBeenCalledTimes(1)
  })

  // A cancelled or failed batch must still close: skipping it here would leave the
  // patches recorded so far in main's batch state, and the NEXT run's flush would
  // apply them — the wrong tracks, at the wrong time.
  it('closes the conversion batch even when it was cancelled mid-run', async () => {
    let releaseFirst: (v: { outputPath: string }) => void = () => {}
    const processTrack = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve
        }),
    )
    const endConversionBatch = vi.fn(async () => true)
    setApi({ processTrack, cancelJob: vi.fn(), endConversionBatch })
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn(), concurrency: 1 }),
      { wrapper: withClient() },
    )
    let run: Promise<void> = Promise.resolve()
    act(() => {
      run = result.current.processAll(tracks)
    })
    await waitFor(() => expect(processTrack).toHaveBeenCalledTimes(1))

    act(() => result.current.cancelBatch())
    releaseFirst({ outputPath: '/out/a.aiff' })
    await act(async () => {
      await run
    })

    expect(endConversionBatch).toHaveBeenCalledTimes(1)
  })

  // A lone convert (the Editor's convert button, or ⌘⏎) never goes through processAll,
  // so nothing else brackets it — without its own begin/end the patch ffmpeg.ts records
  // for it sits in main's batch state until some later run's flush either swallows it
  // (counted as if that batch produced it) or resetNmlPatches discards it outright.
  it('closes its own batch for a lone processOne call outside processAll', async () => {
    const beginConversionBatch = vi.fn()
    const endConversionBatch = vi.fn(async () => true)
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      beginConversionBatch,
      endConversionBatch,
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.processOne('a'))
    expect(beginConversionBatch).toHaveBeenCalledTimes(1)
    expect(endConversionBatch).toHaveBeenCalledTimes(1)
  })

  // The other half of the same guarantee: processAll's internal per-track calls must
  // NOT each open and close their own batch, or a 300-track run would flush the
  // collection 300 times instead of the one write batching exists to produce.
  it('does not bracket processAll’s internal per-track conversions with their own batch', async () => {
    const beginConversionBatch = vi.fn()
    const endConversionBatch = vi.fn(async () => true)
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      beginConversionBatch,
      endConversionBatch,
    })
    const tracks = [track({ id: 'a' }), track({ id: 'b' }), track({ id: 'c' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    expect(beginConversionBatch).toHaveBeenCalledTimes(1)
    expect(endConversionBatch).toHaveBeenCalledTimes(1)
  })

  // Pins the actual reason endConversionBatch must live in the finally, not just after
  // it: a batch that CANCELS resolves normally (mapWithConcurrency returns 'skipped'),
  // so code placed right after a try without a finally would still run. A batch that
  // THROWS is the case that only a real finally catches — without it, a rejected
  // processOne would skip the flush and leak this batch's patches into the next run.
  it('closes the conversion batch even when a track conversion throws', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const endConversionBatch = vi.fn(async () => true)
    ;(window as unknown as { api: { endConversionBatch: () => void } }).api.endConversionBatch =
      endConversionBatch
    // updateTrack runs synchronously inside processOne, outside its own try/catch — an
    // updateTrack that throws is what actually rejects processAll's try block, unlike a
    // rejected processTrack (processOne catches that itself and returns 'failed').
    const updateTrack = vi.fn(() => {
      throw new Error('boom')
    })
    const tracks = [track({ id: 'a' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack, concurrency: 1 }),
      { wrapper: withClient() },
    )
    await expect(
      act(async () => {
        await result.current.processAll(tracks)
      }),
    ).rejects.toThrow('boom')
    expect(endConversionBatch).toHaveBeenCalledTimes(1)
  })

  // Same contract for the other sweep that rides the shared batch state.
  it('resets the batch progress once an add-all sweep finishes', async () => {
    setApi({ addToAppleMusic: vi.fn().mockResolvedValue('PID1234ABCD') })
    const tracks = [track({ id: 'a', status: 'done', outputPath: '/out/a.aiff' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.addAllToAppleMusic(['a'])
    })
    expect(result.current.batchProgress).toEqual({ done: 0, total: 0 })
  })

  it('hands the stored persistent ID to the conversion, so the automatic Apple Music step syncs the existing library copy instead of importing a duplicate', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', musicPersistentId: 'ABCD1234' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.processOne('a'))
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ musicPersistentId: 'ABCD1234' }),
    )
  })

  it('stores the persistent ID a manual add returns, the handle every later sync and reveal needs to find this exact library copy', async () => {
    setApi({ addToAppleMusic: vi.fn().mockResolvedValue('ABCD1234') })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputPath: '/out/a.aiff' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(updateTrack).toHaveBeenLastCalledWith('a', {
      musicStatus: 'added',
      musicOp: 'added',
      musicPersistentId: 'ABCD1234',
    })
  })

  // The check said the track was not in Music; added by hand, main reads Music again for the
  // new entry so the amber line answers what is there now. A track with no Music check
  // has nothing to re-read.
  it('a manual add asks main to re-read Music only for a track whose check went there', async () => {
    const verifyMusicAdded = vi.fn<Api['verifyMusicAdded']>(async () => {})
    setApi({
      addToAppleMusic: vi.fn<Api['addToAppleMusic']>().mockResolvedValue('NEWPID'),
      verifyMusicAdded,
    })
    const checked = track({
      id: 'a',
      outputPath: '/out/a.aiff',
      verification: {
        status: 'mismatch',
        checks: [{ place: 'appleMusic', state: 'mismatch', detail: { key: 'musicMissing' } }],
      },
    })
    const plain = track({ id: 'b', outputPath: '/out/b.aiff' })
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [checked, plain], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    await act(() => result.current.addTrackToAppleMusic('b'))
    expect(verifyMusicAdded.mock.calls).toEqual([['a', 'NEWPID']])
  })

  it('syncs through updateAppleMusic when the track already has a library copy, passing the output file as the re-add fallback for a copy the user deleted', async () => {
    const updateAppleMusic = vi.fn().mockResolvedValue('ABCD1234')
    const addToAppleMusic = vi.fn()
    setApi({ updateAppleMusic, addToAppleMusic })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputPath: '/out/a.aiff', musicPersistentId: 'ABCD1234' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(updateAppleMusic).toHaveBeenCalledWith(
      expect.objectContaining({ persistentId: 'ABCD1234', outputPath: '/out/a.aiff' }),
    )
    expect(addToAppleMusic).not.toHaveBeenCalled()
  })

  // The done line reads what the button did: an update of the library copy is not an add.
  it('records whether the button updated the library copy or added one', async () => {
    const updateTrack = vi.fn()
    const run = async (updated: string | undefined): Promise<void> => {
      setApi({
        updateAppleMusic: vi.fn().mockResolvedValue(updated),
        addToAppleMusic: vi.fn().mockResolvedValue('NEW5678'),
      })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', outputPath: '/out/a.aiff', musicPersistentId: 'ABCD1234' })],
            settings: null,
            updateTrack,
          }),
        { wrapper: withClient() },
      )
      await act(() => result.current.addTrackToAppleMusic('a'))
    }
    await run('ABCD1234')
    expect(updateTrack).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ musicOp: 'updated' }),
    )
    await run(undefined)
    expect(updateTrack).toHaveBeenLastCalledWith('a', expect.objectContaining({ musicOp: 'added' }))
  })

  // The refusal crosses IPC as a stamped key wrapped in Electron's own prefix; painted as
  // is, the user read "Error invoking remote method…" and a path.
  it('says in the user’s language why Music was not asked to retag the file', async () => {
    const updateAppleMusic = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'applemusic:update': Error: SURCO_ERR:noRoomBeforeMusicRewrite: /m/a.aiff",
        ),
      )
    setApi({ updateAppleMusic })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputPath: '/out/a.aiff', musicPersistentId: 'ABCD1234' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(updateTrack).toHaveBeenLastCalledWith('a', {
      musicStatus: 'error',
      musicError: i18n.t('errors.noRoomBeforeMusicRewrite'),
    })
  })

  // The user deleted the library copy in Music: updateAppleMusic finds nothing (resolves
  // undefined), so the track must be re-added from its output file rather than falsely
  // reported as synced. Without the fallback it would read "added" while gone from Music.
  it('re-adds through addToAppleMusic when the update finds the library copy gone', async () => {
    const updateAppleMusic = vi.fn().mockResolvedValue(undefined)
    const addToAppleMusic = vi.fn().mockResolvedValue('NEW5678')
    setApi({ updateAppleMusic, addToAppleMusic })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', outputPath: '/out/a.aiff', musicPersistentId: 'ABCD1234' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(addToAppleMusic).toHaveBeenCalledWith(
      expect.objectContaining({ outputPath: '/out/a.aiff' }),
    )
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ musicStatus: 'added', musicPersistentId: 'NEW5678' }),
    )
  })

  it('syncs a track that kept no output file ("Apple Music only" mode) — the update needs no file, only the persistent ID', async () => {
    const updateAppleMusic = vi.fn().mockResolvedValue('ABCD1234')
    setApi({ updateAppleMusic })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', musicPersistentId: 'ABCD1234' })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(() => result.current.addTrackToAppleMusic('a'))
    expect(updateAppleMusic).toHaveBeenCalledWith(
      expect.objectContaining({ persistentId: 'ABCD1234' }),
    )
  })

  // The renderer's copy of a file's embedded art is a display thumbnail; the convert
  // job must name the source file so main embeds the original at full resolution
  // instead of permanently downscaling the user's artwork.
  it('takes the file’s own art from the source, never the renderer thumbnail', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const thumb = 'data:image/jpeg;base64,thumb'
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', coverUrl: thumb, embeddedCover: thumb })],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const job = processTrack.mock.calls[0][0]
    expect(job.coverFromFile).toBe('/m/a.wav')
    expect(job.coverUrl).toBeUndefined()
    expect(job.coverPath).toBeUndefined()
  })

  // An in-place export rewrites the source file — re-encoded, normalized, re-tagged —
  // so the session-long probe caches for that path now describe a file that no longer
  // exists. Without eviction the loudness/properties/spectrum readouts keep showing the
  // pre-rewrite facts, in exactly the mode where the user just changed the file.
  it('evicts the rewritten path’s cached probes after an in-place export', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true }),
    })
    const client = new QueryClient()
    client.setQueryData(['loudness', '/m/a.wav'], { integrated: -9 })
    client.setQueryData(['spectrogram', '/m/a.wav'], { image: 'x' })
    client.setQueryData(['loudness', '/m/b.wav'], { integrated: -12 })
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(client.getQueryData(['loudness', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['spectrogram', '/m/a.wav'])).toBeUndefined()
    expect(client.getQueryData(['loudness', '/m/b.wav'])).toBeDefined()
  })

  // A re-export replaces the file at the output path, so probes cached for it (the
  // before/after comparison's waveform and loudness of the previous export) describe
  // bytes that no longer exist. Without eviction, converting again with a new
  // normalization shows the OLD output's wave and figures as "after" — or a blank
  // strip pinned forever if the old query had errored.
  it('evicts the output path’s cached probes after a regular conversion', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const client = new QueryClient()
    client.setQueryData(['waveform', '/out/a.aiff'], { peaks: [1], durationSec: 1 })
    client.setQueryData(['loudness', '/out/a.aiff'], { integrated: -9 })
    client.setQueryData(['waveform', '/m/a.wav'], { peaks: [0.5], durationSec: 1 })
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(client.getQueryData(['waveform', '/out/a.aiff'])).toBeUndefined()
    expect(client.getQueryData(['loudness', '/out/a.aiff'])).toBeUndefined()
    // The source file was not touched by a regular conversion — its probes stay.
    expect(client.getQueryData(['waveform', '/m/a.wav'])).toBeDefined()
  })

  describe('Same as source', () => {
    // The whole point of the feature: one batch, one setting, and every file keeps its
    // own format — which is exactly what a single global format could never express.
    it('sends each track its own format when the setting is source', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x' })
      setApi({ processTrack })
      const settings = { outputFormat: 'source', overwriteOriginal: false } as Settings
      const tracks = [
        track({ id: 'a', inputPath: '/music/a.flac' }),
        track({ id: 'b', inputPath: '/music/b.mp3' }),
      ]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      const formats = processTrack.mock.calls.map(([job]) => job.format)
      expect(formats).toEqual(['flac', 'mp3'])
    })

    // 'source' is not a format ffmpeg knows: its format chain ends in an implicit else
    // that assumes AIFF, so a leaked value would silently rewrite the file as AIFF —
    // which is exactly the transcode the skip below now prevents from ever being sent.
    it('never lets source reach the job', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a' })
      setApi({ processTrack })
      const settings = { outputFormat: 'source', overwriteOriginal: false } as Settings
      const tracks = [track({ id: 'a', inputPath: '/music/a.wav' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(processTrack.mock.calls[0][0].format).toBe('wav')
    })

    // Surco imports .opus but no OutputFormat can hold it, so 'source' has nothing to
    // keep it as — the old fallback silently transcoded to AIFF, and with overwrite on
    // that AIFF then replaced the source, deleting the user's only copy of the original.
    // The user asked to keep every file in its own format; a file that can't be kept
    // must be left alone, not converted anyway and reported as a success.
    it('skips a file whose format has no output equivalent instead of transcoding it', async () => {
      const processTrack = vi.fn()
      setApi({ processTrack })
      const settings = { outputFormat: 'source', overwriteOriginal: true } as Settings
      const track1 = track({ id: 'a', inputPath: '/music/a.opus' })
      const updateTrack = vi.fn()
      const { result } = renderHook(
        () => useTrackProcessing({ tracks: [track1], settings, updateTrack }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('skipped')
      expect(processTrack).not.toHaveBeenCalled()
      expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ status: 'idle' }))
    })

    // A batch run surfaces this same skip through batchSummary's "N skipped" count, but a
    // single-track convert (the editor button, ⌘⏎) never goes through that summary — with
    // nothing else on screen, the row just falls back to idle and the click reads as if it
    // did nothing. The single-convert caller must get an explicit callback to tell the user.
    it('reports the track name when skipped for having no format equivalent', async () => {
      setApi({ processTrack: vi.fn() })
      const settings = { outputFormat: 'source', overwriteOriginal: false } as Settings
      const track1 = track({ id: 'a', inputPath: '/music/a.opus' })
      const onFormatSkipped = vi.fn()
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track1],
            settings,
            updateTrack: vi.fn(),
            onFormatSkipped,
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(onFormatSkipped).toHaveBeenCalledWith(track1.listLabel)
    })

    // The same skip applies to every extension Surco imports but can't export: .ogg,
    // .oga and .aac all fall back the same way .opus does.
    it.each(['ogg', 'oga', 'aac'])(
      'skips a .%s file under source for the same reason',
      async (ext) => {
        const processTrack = vi.fn()
        setApi({ processTrack })
        const settings = { outputFormat: 'source', overwriteOriginal: false } as Settings
        const track1 = track({ id: 'a', inputPath: `/music/a.${ext}` })
        const { result } = renderHook(
          () => useTrackProcessing({ tracks: [track1], settings, updateTrack: vi.fn() }),
          { wrapper: withClient() },
        )
        let outcome: string | undefined
        await act(async () => {
          outcome = await result.current.processOne('a')
        })
        expect(outcome).toBe('skipped')
        expect(processTrack).not.toHaveBeenCalled()
      },
    )

    // A concrete format pick is a deliberate override of "keep the source format" — an
    // .opus converting to AIFF is exactly what the user asked for, so it must proceed.
    it('still converts a file with no equivalent format when a concrete format is chosen', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
      setApi({ processTrack })
      const settings = { outputFormat: 'aiff', overwriteOriginal: true } as Settings
      const track1 = track({ id: 'a', inputPath: '/music/a.opus' })
      const { result } = renderHook(
        () => useTrackProcessing({ tracks: [track1], settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })
      expect(outcome).toBe('converted')
      expect(processTrack).toHaveBeenCalledWith(expect.objectContaining({ format: 'aiff' }))
    })

    // The formats 'source' CAN keep (wav/flac/mp3/aiff) must never be caught by the
    // same-format equivalence check — only the truly unsupported extensions skip.
    it.each(['wav', 'flac', 'mp3', 'aiff'])(
      'does not skip a .%s file under source, which has a real equivalent',
      async (ext) => {
        const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/a' })
        setApi({ processTrack })
        const settings = { outputFormat: 'source', overwriteOriginal: false } as Settings
        const track1 = track({ id: 'a', inputPath: `/music/a.${ext}` })
        const { result } = renderHook(
          () => useTrackProcessing({ tracks: [track1], settings, updateTrack: vi.fn() }),
          { wrapper: withClient() },
        )
        let outcome: string | undefined
        await act(async () => {
          outcome = await result.current.processOne('a')
        })
        expect(outcome).toBe('converted')
        expect(processTrack).toHaveBeenCalled()
      },
    )
  })

  describe('Keep MP3', () => {
    // The selective conversion 'source' cannot express: lossless tracks go to the
    // chosen format while mp3s stay as they are, without bloating the library.
    it('keeps mp3 tracks while converting the rest of the batch', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
      } as Settings
      const tracks = [
        track({ id: 'a', inputPath: '/music/a.flac' }),
        track({ id: 'b', inputPath: '/music/b.mp3' }),
      ]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      const formats = processTrack.mock.calls.map(([job]) => job.format)
      expect(formats).toEqual(['aiff', 'mp3'])
    })

    // The rule spares lossy audio a pointless upconversion. An m4a whose analysis found ALAC
    // is lossless already: held as ALAC, a DJ asking for FLAC saw nothing happen (djotas,
    // 11/12). One whose stream is still unknown is held, as an m4a is AAC far more often.
    it('converts an m4a measured as ALAC to the setting and holds one measured as AAC', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'flac',
        keepMp3Sources: true,
        overwriteOriginal: false,
      } as Settings
      const tracks = [
        track({ id: 'a', inputPath: '/music/alac.m4a' }),
        track({ id: 'b', inputPath: '/music/aac.m4a' }),
        track({ id: 'c', inputPath: '/music/unknown.m4a' }),
      ]
      const client = new QueryClient()
      client.setQueryData(spectrumVerdictKey('/music/alac.m4a'), { codec: 'alac' })
      client.setQueryData(spectrumVerdictKey('/music/aac.m4a'), { codec: 'aac' })
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient(client) },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(processTrack.mock.calls.map(([job]) => job.format)).toEqual(['flac', 'alac', 'alac'])
    })

    // A menu pick different from the setting is an explicit order for the whole
    // batch: the rule steps aside and the mp3 converts too.
    it('converts mp3 tracks when the batch pins an explicit different format', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
      } as Settings
      const tracks = [track({ id: 'b', inputPath: '/music/b.mp3' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks, 'wav')
      })
      expect(processTrack.mock.calls[0][0].format).toBe('wav')
    })

    // Beside the original, a kept mp3 had nowhere to go but a "(2)" copy next to itself:
    // a second identical file where the recipe promises the mp3 stays as it is.
    it('leaves a kept mp3 alone when converting beside the original', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/music/a.aiff' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
        convertBesideOriginal: true,
      } as Settings
      const tracks = [
        track({ id: 'a', inputPath: '/music/a.flac' }),
        track({ id: 'b', inputPath: '/music/b.mp3' }),
      ]
      const updateTrack = vi.fn()
      const { result } = renderHook(() => useTrackProcessing({ tracks, settings, updateTrack }), {
        wrapper: withClient(),
      })
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(processTrack.mock.calls.map(([job]) => job.inputPath)).toEqual(['/music/a.flac'])
      expect(updateTrack).toHaveBeenCalledWith('b', expect.objectContaining({ status: 'idle' }))
      expect(result.current.batchSummary).toMatchObject({ skipped: 1 })
    })

    // A trim, a declick or a normalize re-encodes the audio, so the copy beside the
    // original is new sound the user asked for, not a duplicate.
    it('still writes a kept mp3 beside the original when a filter re-encodes it', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/music/b (2).mp3' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
        convertBesideOriginal: true,
      } as Settings
      const tracks = [
        track({ id: 'b', inputPath: '/music/b.mp3', trim: { startSec: 1, endSec: 3 } }),
      ]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks)
      })
      expect(processTrack.mock.calls[0][0]).toMatchObject({ format: 'mp3' })
    })

    // The single-select already seeded the rule into the format it sends; an explicit
    // format in processOne must travel untouched or the editor's pick would lie.
    it('honors an explicit processOne format over the rule', async () => {
      const processTrack = vi.fn().mockResolvedValue({ outputPath: '/out/x' })
      setApi({ processTrack })
      const settings = {
        outputFormat: 'aiff',
        keepMp3Sources: true,
        overwriteOriginal: false,
      } as Settings
      const tracks = [track({ id: 'b', inputPath: '/music/b.mp3' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('b', 'aiff')
      })
      expect(processTrack.mock.calls[0][0].format).toBe('aiff')
    })
  })

  describe('row refresh', () => {
    // An in-place export rewrote the original file, which is the one the row describes,
    // so the row has to be re-read or it keeps the title and cover from before the
    // conversion.
    it('refreshes the row after an in-place export', async () => {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true }),
      })
      const refreshTrackFromDisk = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk,
          }),
        { wrapper: withClient() },
      )

      await act(async () => {
        await result.current.processOne('a')
      })

      expect(refreshTrackFromDisk).toHaveBeenCalledWith('a', '/m/a.wav')
    })

    // "Apple Music only" from the Music tab: the row moves to the copy Music landed, a file
    // with other tags and art than the one it described.
    it('refreshes the row from the copy Music landed when it moved there', async () => {
      setApi({
        processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
          outputPath: '',
          inPlace: false,
          addedToMusicOnly: true,
          supersededPath: '/m/a.wav',
          musicLandedPath: '/Music/Media/a.aiff',
        }),
      })
      const refreshTrackFromDisk = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk,
          }),
        { wrapper: withClient() },
      )

      await act(async () => {
        await result.current.processOne('a')
      })

      expect(refreshTrackFromDisk).toHaveBeenCalledWith('a', '/Music/Media/a.aiff')
    })

    // Exporting elsewhere leaves the original untouched, so refreshing its row would make
    // it show metadata that file does not carry. The row must keep describing the file it
    // actually points at.
    it('leaves the row alone when the export went somewhere else', async () => {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      })
      const refreshTrackFromDisk = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk,
          }),
        { wrapper: withClient() },
      )

      await act(async () => {
        await result.current.processOne('a')
      })

      expect(refreshTrackFromDisk).not.toHaveBeenCalled()
    })

    // An in-place export also renames, so the input path can point at a file that no
    // longer exists: reading it would fail or return the pre-conversion file.
    it('reads the file at its post-rename path', async () => {
      setApi({
        processTrack: vi
          .fn()
          .mockResolvedValue({ outputPath: '/m/Mike Absolom - Heaven.wav', inPlace: true }),
      })
      const refreshTrackFromDisk = vi.fn().mockResolvedValue(undefined)
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', inputPath: '/m/old-name.wav' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk,
          }),
        { wrapper: withClient() },
      )

      await act(async () => {
        await result.current.processOne('a')
      })

      expect(refreshTrackFromDisk).toHaveBeenCalledWith('a', '/m/Mike Absolom - Heaven.wav')
    })

    // The file was written: a repaint that fails afterwards must not turn a successful
    // conversion into a failed one in the user's eyes.
    it('still reports the track converted when the refresh throws', async () => {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true }),
      })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a' })],
            settings: null,
            updateTrack: vi.fn(),
            refreshTrackFromDisk: vi.fn().mockRejectedValue(new Error('EBUSY')),
          }),
        { wrapper: withClient() },
      )

      let outcome: string | undefined
      await act(async () => {
        outcome = await result.current.processOne('a')
      })

      expect(outcome).toBe('converted')
    })
  })

  describe('a library track', () => {
    const rekordboxFlac = (over: Partial<TrackItem> = {}) =>
      track({
        id: 'a',
        inputPath: '/m/a.flac',
        fileName: 'a.flac',
        programs: ['rekordbox'],
        ...over,
      })

    // Replace in library has no destination: main updates the track where it is, or converts
    // it in its own folder, and Music never gets it as a new entry from here.
    it('sends the format with the library mark and none of the destination facets', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.aiff', inPlace: true })
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [rekordboxFlac()],
            settings: { addToAppleMusic: true, overwriteOriginal: false } as unknown as Settings,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a', 'aiff', undefined, undefined, 'library')
      })
      const job = processTrack.mock.calls[0][0]
      expect(job).toMatchObject({ library: true, format: 'aiff', addToAppleMusic: false })
      expect(job.overwriteOriginal).toBeUndefined()
      expect(job.convertBesideOriginal).toBeUndefined()
      expect(job.keepOutputCopy).toBeUndefined()
    })

    // The DJ wanted an MP3 copy to send and Convert retired the AIFF rekordbox uses (23/12).
    // A copy is written as a loose track with that destination would be, and carries none of
    // what main acts on for the library: no library mark, no Music entry, no playlists.
    describe('copied out of the library', () => {
      const rekordboxAiff = () =>
        rekordboxFlac({
          inputPath: '/m/a.aiff',
          fileName: 'a.aiff',
          musicPersistentId: 'P1',
          playlists: { rekordbox: { base: ['Set'] } },
        })
      const copyJob = async (destination?: 'beside' | 'folder' | 'library') => {
        const processTrack = vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: false })
        setApi({ processTrack })
        const { result } = renderHook(
          () =>
            useTrackProcessing({
              tracks: [rekordboxAiff()],
              settings: { addToAppleMusic: true } as unknown as Settings,
              updateTrack: vi.fn(),
            }),
          { wrapper: withClient() },
        )
        await act(async () => {
          await result.current.processOne('a', 'mp3', undefined, undefined, destination)
        })
        return processTrack.mock.calls[0][0]
      }

      it('sends a copy next to the original as a loose job marked as a copy', async () => {
        const job = await copyJob('beside')
        expect(job).toMatchObject({
          copyOutOfLibrary: true,
          format: 'mp3',
          convertBesideOriginal: true,
          addToAppleMusic: false,
          overwriteOriginal: false,
        })
        expect(job.library).toBeUndefined()
        expect(job.musicPersistentId).toBeUndefined()
        expect(job.playlists).toBeUndefined()
      })

      it('sends a copy to the output folder with the folder pin', async () => {
        const job = await copyJob('folder')
        expect(job).toMatchObject({
          copyOutOfLibrary: true,
          convertBesideOriginal: false,
          keepOutputCopy: true,
          addToAppleMusic: false,
        })
        expect(job.library).toBeUndefined()
      })

      // A batch sends a destination only when one was picked by hand, and offers a library
      // track none yet: with no pick its job stays the library one.
      it('keeps the library job when no destination is sent', async () => {
        const job = await copyJob(undefined)
        expect(job).toMatchObject({ library: true, format: 'mp3' })
        expect(job.copyOutOfLibrary).toBeUndefined()
      })

      // A copy writes nothing a program reads, so "applies when rekordbox closes" was false.
      describe('before the run', () => {
        const asked = async (
          run: (r: ReturnType<typeof useTrackProcessing>) => Promise<unknown>,
        ) => {
          const conversionPrograms = vi
            .fn<Api['conversionPrograms']>()
            .mockResolvedValue(['rekordbox'])
          const askToApply = vi.fn().mockResolvedValue({})
          setApi({
            processTrack: vi.fn().mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: false }),
            conversionPrograms,
            dj: { askToApply },
          })
          const tracks = [rekordboxAiff()]
          const { result } = renderHook(
            () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
            { wrapper: withClient() },
          )
          await act(async () => {
            await run(result.current)
          })
          return { conversionPrograms, askToApply }
        }

        it('asks no program to close for one track copied next to the original', async () => {
          const { conversionPrograms, askToApply } = await asked((r) =>
            r.processOne('a', 'mp3', undefined, undefined, 'beside'),
          )
          expect(conversionPrograms).not.toHaveBeenCalled()
          expect(askToApply).not.toHaveBeenCalled()
        })

        it('still asks for one track replaced in the library', async () => {
          const { conversionPrograms, askToApply } = await asked((r) =>
            r.processOne('a', 'mp3', undefined, undefined, 'library'),
          )
          expect(conversionPrograms).toHaveBeenCalledWith(['/m/a.aiff'])
          expect(askToApply).toHaveBeenCalledWith(['rekordbox'])
        })

        it('asks no program to close for a selection of library tracks copied', async () => {
          const { conversionPrograms } = await asked((r) => r.processAll([rekordboxAiff()], 'mp3'))
          expect(conversionPrograms).not.toHaveBeenCalled()
        })

        it('still asks for a selection of library tracks replaced', async () => {
          const { conversionPrograms } = await asked((r) =>
            r.processAll([rekordboxAiff()], 'mp3', undefined, 'library'),
          )
          expect(conversionPrograms).toHaveBeenCalledWith(['/m/a.aiff'])
        })
      })

      it('sends Replace in library as the library job it always was', async () => {
        const job = await copyJob('library')
        expect(job).toMatchObject({ library: true, format: 'mp3', musicPersistentId: 'P1' })
        expect(job.copyOutOfLibrary).toBeUndefined()
        expect(job.convertBesideOriginal).toBeUndefined()
      })
    })

    // An entry Music already has keeps being updated: main does it through the entry's id.
    it('leaves Music to the Settings when the track already has an entry there', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.flac', inPlace: true })
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [rekordboxFlac({ musicPersistentId: 'P1' })],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(processTrack.mock.calls[0][0].addToAppleMusic).toBeUndefined()
      expect(processTrack.mock.calls[0][0].library).toBe(true)
    })

    // What the DJ picks in Settings applies to every track: the pattern names a library track
    // too, and main renames it in its own folder when its programs can follow. A Music row is a
    // library track too.
    it('names a library track from the pattern, also a Music row', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true })
      setApi({ processTrack })
      const settings = {
        autoApplyFilename: true,
        filenameFormat: '{artist} - {title}',
      } as unknown as Settings
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [
              track({ id: 'a', fromAppleMusic: true }),
              track({ id: 'b', programs: ['traktor'], outputName: 'Typed' }),
            ],
            settings,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
        await result.current.processOne('b')
      })
      expect(processTrack.mock.calls[0][0]).toMatchObject({
        outputName: 'Artist - Title',
        library: true,
      })
      expect(processTrack.mock.calls[1][0]).toMatchObject({ outputName: 'Typed' })
    })

    // A row main answered for is a library track like one a program listed.
    it('marks a loose row main found a library using', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true })
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', held: 'listed' })],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(processTrack.mock.calls[0][0]).toMatchObject({ library: true, format: 'wav' })
    })

    // Marked library, main converted a download in its own folder and retired it on a doubt
    // (a closed Music with a track of that name). Unmarked, main decides by its own rule.
    it('sends a row whose library could not be checked as a loose one', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', held: 'unverified' })],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a')
      })
      expect(processTrack.mock.calls[0][0].library).toBeUndefined()
    })

    // Main refuses an MP3 over a lossless library track under "Never" unless the DJ said yes.
    it('carries the yes to replacing the original with an MP3', async () => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: true })
      setApi({ processTrack })
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [rekordboxFlac()],
            settings: null,
            updateTrack: vi.fn(),
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne(
          'a',
          'mp3',
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          true,
        )
      })
      expect(processTrack.mock.calls[0][0].lossyReplaceConfirmed).toBe(true)
    })

    // Review Focus 5: one pass, the loose track to the destination in the format picked, the
    // library one in its own place and its own format.
    it('sends a mixed selection in one pass, the library track marked and in its own format', async () => {
      const processTrack = vi.fn<Api['processTrack']>(async (job) => ({
        outputPath: job.inputPath,
        inPlace: false,
      }))
      setApi({ processTrack })
      const tracks = [rekordboxFlac(), track({ id: 'b' })]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks, 'aiff', undefined, 'folder')
      })
      const jobs = Object.fromEntries(processTrack.mock.calls.map(([job]) => [job.id, job]))
      expect(jobs.a).toMatchObject({ library: true, format: 'flac' })
      expect(jobs.a.keepOutputCopy).toBeUndefined()
      expect(jobs.b).toMatchObject({ format: 'aiff', keepOutputCopy: true, addToAppleMusic: false })
      expect(jobs.b.library).toBeUndefined()
    })

    // With only library tracks the format menu is theirs.
    it('converts a selection of library tracks to the format picked', async () => {
      const processTrack = vi.fn<Api['processTrack']>(async (job) => ({
        outputPath: job.inputPath,
        inPlace: true,
      }))
      setApi({ processTrack })
      const tracks = [rekordboxFlac()]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks, 'aiff', undefined, 'library')
      })
      expect(processTrack.mock.calls[0][0]).toMatchObject({ library: true, format: 'aiff' })
    })

    // The menu of a library selection starts from Next to the original, as one track's does:
    // a batch with no pick replaced every FLAC a crate used.
    it('copies a selection of library tracks next to the originals when no destination was picked', async () => {
      const processTrack = vi.fn<Api['processTrack']>(async (job) => ({
        outputPath: job.inputPath,
        inPlace: false,
      }))
      setApi({ processTrack })
      const tracks = [rekordboxFlac()]
      const { result } = renderHook(
        () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processAll(tracks, 'aiff')
      })
      const job = processTrack.mock.calls[0][0]
      expect(job).toMatchObject({ copyOutOfLibrary: true, convertBesideOriginal: true })
      expect(job.library).toBeUndefined()
    })
  })

  // Review Focus 2: pressed before main's answer reached the row, the job went as a loose one
  // and main kept it in place. The row says so in its own state; it converted, nothing skipped.
  it('shows on the row that main kept a loose track in place, without counting it skipped', async () => {
    const processTrack = vi.fn<Api['processTrack']>().mockResolvedValue({
      outputPath: '/m/a.wav',
      inPlace: true,
      tagsOnly: true,
      keptInPlace: 'unverified',
    })
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.processOne('a', 'wav')
    })
    expect(outcome).toBe('converted')
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ keptInPlace: 'unverified', held: 'unverified' }),
    )
    for (const [, patch] of updateTrack.mock.calls) expect(patch.skipReason).toBeUndefined()
  })

  // Main copied a file it found a library lists: the next press must show the library button,
  // not the loose menu again.
  it('marks the row a library one when main copied a file a library lists', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.mp3', inPlace: false, libraryHeld: 'listed' }),
    })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', 'mp3')
    })
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ held: 'listed' }))
    for (const [, patch] of updateTrack.mock.calls) expect(patch.keptInPlace).toBeUndefined()
  })

  // Asked to replace another file, or to list the track, the copy did neither: a finished row
  // alone reads as if it had.
  it.each([
    [{ replacesPath: '/music/old.mp3' }, 1],
    [{ playlists: { rekordbox: { base: [], targets: ['Set'] } } }, 1],
    [{ playlists: { rekordbox: { base: ['Set'] } } }, 0],
    [{}, 0],
  ] as [Partial<TrackItem>, number][])(
    'says when main copied a file instead of doing what %o asked',
    async (over, times) => {
      setApi({
        processTrack: vi
          .fn<Api['processTrack']>()
          .mockResolvedValue({ outputPath: '/out/a.mp3', inPlace: false, libraryHeld: 'listed' }),
      })
      const onLibraryCopied = vi.fn()
      const { result } = renderHook(
        () =>
          useTrackProcessing({
            tracks: [track({ id: 'a', ...over })],
            settings: null,
            updateTrack: vi.fn(),
            onLibraryCopied,
          }),
        { wrapper: withClient() },
      )
      await act(async () => {
        await result.current.processOne('a', 'mp3')
      })
      expect(onLibraryCopied).toHaveBeenCalledTimes(times)
    },
  )

  // Main refused an MP3 over a lossless file a library uses, pressed before the row's own
  // answer arrived: that refusal proves the library, so the next press asks the DJ first.
  it('marks the row a library one when main refuses an MP3 over it unconfirmed', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockRejectedValue(errorWithKey('lossyReplaceUnconfirmed', '/m/a.wav')),
    })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a', 'mp3')
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ status: 'error', held: 'listed' }),
    )
  })

  // The state speaks of the last conversion only.
  it('clears the kept state when the next conversion starts', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
    })
    const updateTrack = vi.fn()
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', keptInPlace: 'listed' })],
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ status: 'processing', keptInPlace: undefined }),
    )
  })
})

describe('useTrackProcessing reading a track patched in the same tick', () => {
  // The replacement flow stamps the copy to supersede onto the track and converts
  // immediately, with no render in between. Deriving the hook's own ref from the tracks
  // prop makes it a render-time snapshot, so the job was built from the track as it stood
  // before the stamp: Apple Music imported a second entry instead of updating the copy the
  // button had offered to replace, and rekordbox kept pointing at the old MP3. Measured
  // 14/09 in the running app — the patch landed 0.3 ms BEFORE the job was built and still
  // did not reach it. Reading the caller's live crate is what makes the stamp arrive.
  it('sends the fields a caller stamped just before starting the job', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const live = { current: [track({ id: 'a' })] }
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: live.current,
          tracksRef: live,
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )

    await act(async () => {
      live.current = live.current.map((t) =>
        t.id === 'a' ? { ...t, musicPersistentId: 'PID1', replacesPath: '/m/old.mp3' } : t,
      )
      await result.current.processOne('a')
    })

    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ musicPersistentId: 'PID1', replacesPath: '/m/old.mp3' }),
    )
  })

  // Reported 24/11: a replacement, then a cover picked and saved again. The second job sent
  // the first one's replacesPath, a file already retired that rekordbox no longer indexed,
  // so Music took a third copy and rekordbox stayed on the second, without its cover. Once
  // the replacement is done the track's own library copy is what the next save updates.
  it('does not send a replacement already carried out with the next job', async () => {
    const processTrack = vi.fn<Api['processTrack']>().mockResolvedValue({
      outputPath: '',
      inPlace: false,
      addedToMusicOnly: true,
      musicPersistentId: 'PID2',
    })
    setApi({ processTrack })
    const live = {
      current: [track({ id: 'a', musicPersistentId: 'PID1', replacesPath: '/m/old.aiff' })],
    }
    const updateTrack = (id: string, patch: Partial<TrackItem>) => {
      live.current = live.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
    }
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: live.current, tracksRef: live, settings: null, updateTrack }),
      { wrapper: withClient() },
    )

    await act(() => result.current.processOne('a'))
    await act(() => result.current.processOne('a'))

    expect(processTrack.mock.calls[0][0]).toMatchObject({
      musicPersistentId: 'PID1',
      replacesPath: '/m/old.aiff',
    })
    expect(processTrack.mock.calls[1][0]).toMatchObject({ musicPersistentId: 'PID2' })
    expect(processTrack.mock.calls[1][0].replacesPath).toBeUndefined()
  })

  // A track that finished one replacement can still be offered another copy to replace:
  // the editor's new stamp is a fresh replacement and goes with the job.
  it('sends a replacement stamped after an earlier one was carried out', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const live = {
      current: [track({ id: 'a', replacesPath: '/m/old.aiff', replaceDone: true })],
    }
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: live.current,
          tracksRef: live,
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )

    await act(async () => {
      const stamp = replacePatch({ persistentId: 'PID3', label: 'X', path: '/m/other.aiff' })
      live.current = live.current.map((t) => (t.id === 'a' ? { ...t, ...stamp } : t))
      await result.current.processOne('a')
    })

    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ musicPersistentId: 'PID3', replacesPath: '/m/other.aiff' }),
    )
  })

  it('sends the wanted rekordbox playlists with the job', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({ processTrack })
    const live = {
      current: [
        track({
          id: 'a',
          playlists: {
            rekordbox: { targets: [{ name: 'Cierre' }], base: ['3000'] },
            traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
            engine: { targets: [], base: ['7'] },
          },
        }),
      ],
    }
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: live.current,
          tracksRef: live,
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        playlists: {
          rekordbox: { targets: [{ name: 'Cierre' }], base: ['3000'] },
          traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
          engine: { targets: [], base: ['7'] },
        },
      }),
    )
  })

  // The libraries are written in the flush the batch's end starts: an open playlist read
  // before it lands still lists the old file, and with an infinite staleTime it stays so
  // until the window regains focus.
  it('re-reads the open playlists and the reached programs’ membership only once the flush has written the libraries', async () => {
    let flush = () => {}
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false }),
      endConversionBatch: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            flush = () => resolve(true)
          }),
      ),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { syncRekordbox: true } as unknown as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const keys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    // The review list is re-read at once: a moved file may be one a replacement just recorded.
    expect(keys()).toEqual([['replaced-tracks']])
    await act(async () => {
      flush()
    })
    expect(keys()).toContainEqual(['source-playlist'])
    expect(keys()).toContainEqual(['rekordbox-membership'])
  })

  // Two conversions overlap: the first to finish closes a batch nested in the other, and main
  // writes nothing then. Re-read at that close, the playlists still listed the old file, and the
  // other run, declined at its conflict dialog, moved nothing and so asked nothing again.
  it('re-reads the playlists of an overlapping conversion only at the close that writes the libraries', async () => {
    const encodes = new Map<string, (r: Awaited<ReturnType<Api['processTrack']>>) => void>()
    const closes: ((wrote: boolean) => void)[] = []
    setApi({
      processTrack: vi.fn<Api['processTrack']>(
        (job) => new Promise((resolve) => encodes.set(job.id, resolve)),
      ),
      endConversionBatch: vi.fn(() => new Promise<boolean>((resolve) => closes.push(resolve))),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { syncRekordbox: true } as unknown as Settings
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a' }), track({ id: 'b' })],
          settings,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient(client) },
    )
    const keys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    let first: Promise<unknown> = Promise.resolve()
    let second: Promise<unknown> = Promise.resolve()
    await act(async () => {
      first = result.current.processOne('a')
      second = result.current.processOne('b')
    })
    await waitFor(() => expect(encodes.size).toBe(2))
    await act(async () => {
      encodes.get('a')?.({ outputPath: '/m/a.aiff', inPlace: false })
      await first
    })
    await act(async () => {
      closes[0](false)
    })
    expect(keys()).not.toContainEqual(['source-playlist'])
    expect(keys()).not.toContainEqual(['rekordbox-membership'])
    await act(async () => {
      encodes.get('b')?.({ outputPath: '', skipped: true, inPlace: false })
      await second
    })
    await act(async () => {
      closes[1](true)
    })
    expect(keys()).toContainEqual(['source-playlist'])
    expect(keys()).toContainEqual(['rekordbox-membership'])
  })

  it('re-reads the collection of every DJ program a conversion reaches, so the editor finds the new copy there without waiting a minute', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { addToTraktor: true, syncRekordbox: true } as unknown as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys).toContainEqual(['source-collection', 'rekordbox'])
    expect(keys).toContainEqual(['source-collection', 'traktor'])
    expect(keys).not.toContainEqual(['source-collection', 'engine'])
  })

  // A direct repoint keeps the content id but moves the row onto the new file and empties its
  // analysis: the open cue editor must drop what it read from the old file, or the DJ places
  // cues against a waveform and a grid that are not the file they will play.
  it('re-reads what the cue editor draws from the track’s file and analysis once a conversion reaches a DJ program', async () => {
    setApi({
      processTrack: vi.fn<Api['processTrack']>().mockResolvedValue({
        outputPath: '/m/new.flac',
        inPlace: false,
        replaceShift: { moved: 120 },
      }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { syncEngineDj: true } as unknown as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    for (const key of [
      'rekordbox-track-cues',
      'rekordbox-cue-wave-detail',
      'rekordbox-cue-wave-fine',
      'rekordbox-audition-lead',
      'rekordbox-surco-grid',
      'rekordbox-grid-fit',
      'grid-audit',
      'rekordbox-cue-drop-input',
      'cue-preview-drop-input',
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
  })

  // Every program keeps pointing at the same path, but a normalize, trim or declick moved the
  // audio under it: the waveform and grids read before belong to sound that no longer exists.
  it('re-reads what the cue editor draws from the track’s file once a run rewrites a file in place, with no DJ program reached', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    for (const key of [
      'rekordbox-track-cues',
      'rekordbox-cue-wave-detail',
      'rekordbox-cue-wave-fine',
      'rekordbox-audition-lead',
      'rekordbox-surco-grid',
      'rekordbox-grid-fit',
      'grid-audit',
      'rekordbox-cue-drop-input',
      'cue-preview-drop-input',
    ])
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] })
  })

  // Each re-read decodes the open track again, so a batch of in-place rewrites must cost one.
  it('re-reads the cue editor’s file queries once per run, not once per rewritten track', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockImplementation(async (job) => ({ outputPath: job.inputPath, inPlace: true })),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const tracks = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderHook(
      () => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processAll(tracks)
    })
    const fine = invalidate.mock.calls.filter(
      ([filters]) => filters?.queryKey?.[0] === 'rekordbox-cue-wave-fine',
    )
    expect(fine).toHaveLength(1)
  })

  // Only the tags changed, so the audio the editor drew is still the audio on disk.
  it('leaves the cue editor’s file queries alone when an in-place run only rewrote tags', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true, tagsOnly: true }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['rekordbox-cue-wave-fine'] })
  })

  // The 23/11 test in the real Engine DJ: the libraries are written by the flush main runs
  // after the batch ends, and the collections were re-read while it was still running, so the
  // editor's In your library kept the Engine DJ row on the old MP3 though it was on the AIFF.
  it('re-reads the collections the run reached once main has written them, not before', async () => {
    let flushed = () => {}
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/m/a.aiff', inPlace: false }),
      endConversionBatch: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            flushed = () => resolve(true)
          }),
      ),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { syncEngineDj: true } as unknown as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    const keys = () => invalidate.mock.calls.map(([filters]) => filters?.queryKey)
    expect(keys()).not.toContainEqual(['source-collection', 'engine'])

    await act(async () => flushed())

    expect(keys()).toContainEqual(['source-collection', 'engine'])
  })

  it('leaves the DJ collections alone when the conversion wrote nothing', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '', inPlace: false, skipped: true }),
    })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const settings = { addToTraktor: true } as unknown as Settings
    const { result } = renderHook(
      () => useTrackProcessing({ tracks: [track({ id: 'a' })], settings, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await result.current.processOne('a')
    })
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).not.toContainEqual([
      'source-collection',
      'traktor',
    ])
  })
})

describe('useTrackProcessing review list', () => {
  async function run(result: Awaited<ReturnType<Api['processTrack']>>) {
    setApi({ processTrack: vi.fn<Api['processTrack']>().mockResolvedValue(result) })
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { result: hook } = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient(client) },
    )
    await act(async () => {
      await hook.current.processOne('a')
    })
    return invalidate
  }

  it('rereads the review list when a replacement lands, so the new track shows up without a restart', async () => {
    const invalidate = await run({
      outputPath: '/m/new.flac',
      inPlace: false,
      replaceShift: { moved: 120 },
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['replaced-tracks'] })
  })

  it('rereads the review list when a conversion moves a file, so the store and the list agree', async () => {
    const invalidate = await run({ outputPath: '/m/other.flac', inPlace: false })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['replaced-tracks'] })
  })
})

describe('useTrackProcessing retryVerification', () => {
  function retryHook(answer: 'rechecked' | 'rerun-job', over: Partial<TrackItem> = {}) {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    const retryVerification = vi.fn<Api['retryVerification']>().mockResolvedValue(answer)
    setApi({ processTrack, retryVerification })
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', ...over })],
          settings: null,
          updateTrack: vi.fn(),
          rememberedPick: () => ({ destination: 'overwrite' }),
        }),
      { wrapper: withClient() },
    )
    return { processTrack, retryVerification, hook }
  }

  // Main only answers rerun-job when nothing it holds can redo the check, so the
  // conversion is the only way left to get a verified result.
  it('retry that answers rerun-job converts the track again', async () => {
    const { processTrack, retryVerification, hook } = retryHook('rerun-job')
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(retryVerification).toHaveBeenCalledWith('a')
    expect(processTrack).toHaveBeenCalledTimes(1)
  })

  // The retry has no pick, so a file that carries a loudness is sent none: recorded with the
  // default Settings holds by now, it read as brought to a level nobody applied.
  it('records the loudness the file carries, not a default changed since', async () => {
    const loud = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -1 }
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/m/a.wav', inPlace: true })
    setApi({
      processTrack,
      retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
    })
    const inputBaked = { normalize: { value: loud, at: 1 } }
    const updateTrack = vi.fn()
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks: [track({ id: 'a', status: 'done', inputBaked })],
          settings: { normalize: { ...loud, targetLufs: -14 } } as Settings,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack.mock.calls[0][0].normalize?.mode).toBe('none')
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ inputBaked, processedNormalize: loud }),
    )
  })

  // A library track copied next to the original by the editor's default pick has no pick
  // remembered: its retry writes the copy again, never the Replace that retires the master.
  it('converts a library track copied out again as a copy when no pick is remembered', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: false })
    setApi({
      processTrack,
      retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
    })
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks: [
            track({
              id: 'a',
              inputPath: '/m/a.aiff',
              fileName: 'a.aiff',
              programs: ['rekordbox'],
              format: 'mp3',
            }),
          ],
          settings: null,
          updateTrack: vi.fn(),
          rememberedPick: () => undefined,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack.mock.calls[0][0]).toMatchObject({
      copyOutOfLibrary: true,
      format: 'mp3',
      convertBesideOriginal: true,
    })
  })

  // The run named no destination and main found a library uses the file, so it wrote a copy. The
  // row is a library one by the retry, where no destination means Replace: it retired the master.
  it.each([
    ['/out/a.mp3', false],
    ['/m/a.mp3', true],
  ])(
    'retries the copy main made on its own as the same copy, at %s',
    async (outputPath, beside) => {
      const processTrack = vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath, inPlace: false, libraryHeld: 'listed' })
      setApi({
        processTrack,
        retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
      })
      const loose = track({ id: 'a', inputPath: '/m/a.aiff', fileName: 'a.aiff', format: 'mp3' })
      const hook = renderHook(
        ({ tracks }) => useTrackProcessing({ tracks, settings: null, updateTrack: vi.fn() }),
        { wrapper: withClient(), initialProps: { tracks: [loose] } },
      )
      await act(async () => {
        await hook.result.current.processOne('a', 'mp3')
      })
      hook.rerender({ tracks: [{ ...loose, held: 'listed' }] })
      await act(async () => {
        await hook.result.current.retryVerification('a')
      })
      const retried = processTrack.mock.calls[1][0]
      expect(retried.library).toBeUndefined()
      expect(retried).toMatchObject({ copyOutOfLibrary: true, convertBesideOriginal: beside })
    },
  )

  // The retry runs the job again as the run sent it: a Replace in library picked for the run
  // that failed came back as a copy next to the original, the master never replaced.
  it('runs a library track replaced by the run again as a Replace, not as a copy', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: false })
    setApi({
      processTrack,
      retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
    })
    const tracks = [
      track({
        id: 'a',
        inputPath: '/m/a.aiff',
        fileName: 'a.aiff',
        programs: ['rekordbox'],
        format: 'mp3',
      }),
    ]
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack: vi.fn(),
          rememberedPick: () => undefined,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.processAll(tracks, 'mp3', undefined, 'library')
    })
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack).toHaveBeenCalledTimes(2)
    const retried = processTrack.mock.calls[1][0]
    expect(retried).toMatchObject({ library: true, format: 'mp3' })
    expect(retried.copyOutOfLibrary).toBeUndefined()
  })

  // A row removed and dropped again is a new row: the run it had before is not its own.
  it('forgets the run of a track removed from the list', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/m/a.mp3', inPlace: false })
    setApi({
      processTrack,
      retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
    })
    const tracks = [
      track({
        id: 'a',
        inputPath: '/m/a.aiff',
        fileName: 'a.aiff',
        programs: ['rekordbox'],
        format: 'mp3',
      }),
    ]
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks,
          settings: null,
          updateTrack: vi.fn(),
          rememberedPick: () => undefined,
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.processAll(tracks, 'mp3', undefined, 'library')
    })
    act(() => hook.result.current.forgetTracks(['a']))
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack.mock.calls[1][0]).toMatchObject({ copyOutOfLibrary: true })
  })

  it('asks to close the programs a retry writes to before main hands them the repoint again', async () => {
    const calls: string[] = []
    const askToApply = vi.fn().mockImplementation(async () => {
      calls.push('ask')
      return {}
    })
    const retryVerification = vi.fn<Api['retryVerification']>().mockImplementation(async () => {
      calls.push('retry')
      return 'rechecked'
    })
    setApi({ retryVerification, dj: { askToApply } })
    const place = (p: PlaceCheck['place'], state: PlaceCheck['state']): PlaceCheck => ({
      place: p,
      state,
      detail: { key: 'pending' },
    })
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks: [
            track({
              id: 'a',
              verification: {
                status: 'pending',
                checks: [
                  place('file', 'ok'),
                  place('rekordbox', 'ok'),
                  place('traktor', 'pending'),
                  place('engine', 'mismatch'),
                ],
              },
            }),
          ],
          settings: null,
          updateTrack: vi.fn(),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(askToApply).toHaveBeenCalledOnce()
    expect(askToApply).toHaveBeenCalledWith(['traktor', 'engine'])
    expect(calls).toEqual(['ask', 'retry'])
  })

  it('asks only once for a Retry that converts the track again', async () => {
    const askToApply = vi.fn().mockResolvedValue({})
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({
      processTrack,
      retryVerification: vi.fn<Api['retryVerification']>().mockResolvedValue('rerun-job'),
      conversionPrograms: vi.fn().mockResolvedValue(['traktor']),
      dj: { askToApply },
    })
    const place = (p: PlaceCheck['place'], state: PlaceCheck['state']): PlaceCheck => ({
      place: p,
      state,
      detail: { key: 'pending' },
    })
    const hook = renderHook(
      () =>
        useTrackProcessing({
          tracks: [
            track({
              id: 'a',
              verification: {
                status: 'mismatch',
                checks: [place('file', 'mismatch'), place('traktor', 'pending')],
              },
            }),
          ],
          settings: null,
          updateTrack: vi.fn(),
          rememberedPick: () => ({ destination: 'overwrite' }),
        }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack).toHaveBeenCalledTimes(1)
    expect(askToApply).toHaveBeenCalledOnce()
  })

  it('does not ask on a retry that reaches no DJ program', async () => {
    const askToApply = vi.fn().mockResolvedValue({})
    setApi({ retryVerification: vi.fn().mockResolvedValue('rechecked'), dj: { askToApply } })
    const hook = renderHook(
      () =>
        useTrackProcessing({ tracks: [track({ id: 'a' })], settings: null, updateTrack: vi.fn() }),
      { wrapper: withClient() },
    )
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(askToApply).not.toHaveBeenCalled()
  })

  // A recheck only re-reads; converting again would rewrite a file that is fine.
  it('retry that answers rechecked never converts', async () => {
    const { processTrack, hook } = retryHook('rechecked')
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack).not.toHaveBeenCalled()
  })

  // The Settings default may differ from what the user picked for this track, and an
  // in-place export would rewrite the file in the wrong format.
  it('retry that reruns the job keeps the track format and remembered destination', async () => {
    const { processTrack, hook } = retryHook('rerun-job', { format: 'flac' })
    await act(async () => {
      await hook.result.current.retryVerification('a')
    })
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'flac', overwriteOriginal: true }),
    )
  })

  // End to end: the check of the new conversion can report while the encode is still
  // being written back, and that report must survive the result landing.
  it('an update of the new job that arrived before the result survives it', async () => {
    let push: (id: string, v: Verification) => void = () => {}
    let release: (r: ProcessResult) => void = () => {}
    setApi({
      onVerifyUpdate: vi.fn<Api['onVerifyUpdate']>((cb) => {
        push = cb
        return () => {}
      }),
      processTrack: vi.fn<Api['processTrack']>(
        () => new Promise<ProcessResult>((resolve) => (release = resolve)),
      ),
    })
    const rows = {
      current: [track({ id: 'a', verification: { status: 'ok', checks: [], job: 'j1', seq: 3 } })],
    }
    const updateTrack = vi.fn((id: string, patch: Partial<TrackItem>) => {
      rows.current = rows.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
    })
    const { result } = renderHook(
      () => {
        useVerificationUpdates({ tracksRef: rows, updateTrack })
        return useTrackProcessing({
          tracks: rows.current,
          tracksRef: rows,
          settings: null,
          updateTrack,
        })
      },
      { wrapper: withClient() },
    )
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.processOne('a')
    })
    await waitFor(() => expect(release).not.toBe(undefined))
    const late: Verification = { status: 'ok', checks: [], job: 'j2', seq: 1 }
    push('a', late)
    push('a', { status: 'ok', checks: [], job: 'j0', seq: 9 })
    await act(async () => {
      release({
        outputPath: '/out/a.aiff',
        inPlace: false,
        verification: { status: 'checking', checks: [], job: 'j2', seq: 0 },
      })
      await done
    })
    expect(rows.current[0].verification).toEqual(late)
  })

  // A first conversion has no verification yet, so the update lands on the row directly.
  it('an update applied to a row without verification survives the result', async () => {
    let push: (id: string, v: Verification) => void = () => {}
    let release: (r: ProcessResult) => void = () => {}
    setApi({
      onVerifyUpdate: vi.fn<Api['onVerifyUpdate']>((cb) => {
        push = cb
        return () => {}
      }),
      processTrack: vi.fn<Api['processTrack']>(
        () => new Promise<ProcessResult>((resolve) => (release = resolve)),
      ),
    })
    const rows = {
      current: [track({ id: 'a' })],
    }
    const updateTrack = vi.fn((id: string, patch: Partial<TrackItem>) => {
      rows.current = rows.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
    })
    const { result } = renderHook(
      () => {
        useVerificationUpdates({ tracksRef: rows, updateTrack })
        return useTrackProcessing({
          tracks: rows.current,
          tracksRef: rows,
          settings: null,
          updateTrack,
        })
      },
      { wrapper: withClient() },
    )
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.processOne('a')
    })
    await waitFor(() => expect(release).not.toBe(undefined))
    const late: Verification = { status: 'ok', checks: [], job: 'j2', seq: 1 }
    push('a', late)
    push('a', { status: 'ok', checks: [], job: 'j0', seq: 9 })
    await act(async () => {
      release({
        outputPath: '/out/a.aiff',
        inPlace: false,
        verification: { status: 'checking', checks: [], job: 'j2', seq: 0 },
      })
      await done
    })
    expect(rows.current[0].verification).toEqual(late)
  })
})

describe('useTrackProcessing updateLibraryCopy', () => {
  const copy = { path: '/r/Song.aif', program: 'rekordbox' as const }

  function renderUpdate(
    rows: TrackItem[],
    over: Partial<Parameters<typeof useTrackProcessing>[0]> = {},
  ) {
    return renderHook(
      () =>
        useTrackProcessing({
          tracks: rows,
          settings: null,
          updateTrack: vi.fn(),
          ...over,
        }),
      { wrapper: withClient() },
    )
  }

  // Split while a run had it queued, or reached through a copy in a library.
  it('never hands over the recording of a side', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/b.aiff', inPlace: false })
    setApi({ processTrack })
    const rows = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderUpdate(rows, { isRecording: (id) => id === 'a' })
    await act(async () => {
      await result.current.processAll(rows)
      expect(await result.current.processOne('a')).toBe('skipped')
      expect(await result.current.updateLibraryCopy('a', copy)).toBe('skipped')
    })
    expect(processTrack.mock.calls.map(([job]) => job.id)).toEqual(['b'])
  })

  // Its file is being rewritten, or put back, by new cuts of the side it is in.
  it('never converts a song held by new cuts, alone, in a batch or as an update', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/b.aiff', inPlace: false })
    setApi({ processTrack })
    const rows = [track({ id: 'a' }), track({ id: 'b' })]
    const { result } = renderUpdate(rows, { isHeld: (id) => id === 'a' })
    await act(async () => {
      await result.current.processAll(rows)
      expect(await result.current.processOne('a')).toBe('skipped')
      expect(await result.current.updateLibraryCopy('a', copy)).toBe('skipped')
    })
    expect(processTrack.mock.calls.map(([job]) => job.id)).toEqual(['b'])
  })

  it('counts as converting the rows a batch still has to reach', async () => {
    let finish: (value: { outputPath: string; inPlace: boolean }) => void = () => {}
    const processTrack = vi.fn<Api['processTrack']>(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    setApi({ processTrack })
    const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => track({ id }))
    const { result } = renderUpdate(rows, {})
    expect(result.current.isConverting('f')).toBe(false)
    act(() => void result.current.processAll(rows.slice(1)))
    await act(async () => {})
    expect(result.current.isConverting('f')).toBe(true)
    expect(result.current.isConverting('a')).toBe(false)
    finish({ outputPath: '/out/x.aiff', inPlace: false })
  })

  // DJ programs and Apple Music hold the copy by its path and play its audio, so Update may
  // only rewrite its tags there: a renamed or re-encoded copy would lose its cues and plays.
  it('retags the library copy where it is, in its own format, and never the open file', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/r/Song.aif', inPlace: true, tagsOnly: true })
    setApi({ processTrack })
    const { result } = renderUpdate([track({ id: 'a', meta: meta({ genre: 'House' }) })])
    await act(async () => {
      await result.current.updateLibraryCopy('a', copy)
    })
    expect(processTrack).toHaveBeenCalledTimes(1)
    expect(processTrack).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'a',
        inputPath: '/r/Song.aif',
        format: 'aiff',
        tagsInPlace: true,
        outputName: 'Song',
        meta: expect.objectContaining({ title: 'Title', artist: 'Artist', genre: 'House' }),
      }),
    )
  })

  // The trim, the stripped tags and the playlists are edits of the open file; carried onto
  // the copy they would cut its audio or file it into playlists it was never placed in.
  it('sends the copy nothing that belongs to the open file or changes audio', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/r/Song.aif', inPlace: true, tagsOnly: true })
    setApi({ processTrack })
    const { result } = renderUpdate(
      [
        track({
          id: 'a',
          foreignRemoved: ['TXXX:Old'],
          metaCleared: true,
          metaReadFailed: true,
          replacesPath: '/old/a.mp3',
          outputPath: '/out/a.aiff',
          trim: { startSec: 1 },
          playlists: { traktor: { targets: [], base: ['Set'] } },
          programs: ['traktor'],
        }),
      ],
      {
        settings: {
          normalize: { mode: 'lufs', targetLufs: -9, truePeakDb: -1, peakDb: -1 },
          declick: { mode: 'auto', noise: 'auto' },
        } as unknown as Settings,
      },
    )
    await act(async () => {
      await result.current.updateLibraryCopy('a', copy)
    })
    const job = processTrack.mock.lastCall?.[0]
    expect(job).toBeDefined()
    for (const key of [
      'trim',
      'foreignRemoved',
      'clearExtras',
      'metaUnread',
      'replacesPath',
      'previousOutputPath',
      'playlists',
      'programs',
    ])
      expect(job).not.toHaveProperty(key)
    expect(job?.normalize?.mode).toBe('none')
    expect(job?.declick).toEqual({ mode: 'off', noise: 'off' })
  })

  // Music keeps its own copy of the tags: the entry that plays this file is updated along with
  // it, and a copy Music does not play must never be added to Music by an update.
  it('retags the Apple Music entry when the copy is the one Music plays', async () => {
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/r/Song.aif', inPlace: true, tagsOnly: true })
    setApi({ processTrack })
    const { result } = renderUpdate([track({ id: 'a' })])
    await act(async () => {
      await result.current.updateLibraryCopy('a', { ...copy, musicPersistentId: 'P1' })
    })
    expect(processTrack).toHaveBeenLastCalledWith(
      expect.objectContaining({ addToAppleMusic: true, musicPersistentId: 'P1' }),
    )
    await act(async () => {
      await result.current.updateLibraryCopy('a', copy)
    })
    expect(processTrack).toHaveBeenLastCalledWith(
      expect.objectContaining({ addToAppleMusic: false }),
    )
  })

  // The row describes the file open in the editor, which Update never touched: following the
  // copy or showing it done would make the open file look converted when it is not.
  it('leaves the open row on its own file and state after updating the copy', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '/r/Song.aif', inPlace: true, tagsOnly: true }),
    })
    const updateTrack = vi.fn()
    const refreshTrackFromDisk = vi.fn(async () => {})
    const onLibraryCopyUpdated = vi.fn()
    const { result } = renderUpdate([track({ id: 'a', outputPath: '/out/a.aiff' })], {
      updateTrack,
      refreshTrackFromDisk,
      onLibraryCopyUpdated,
    })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('converted')
    expect(updateTrack).toHaveBeenLastCalledWith('a', { status: 'idle', stage: undefined })
    for (const [, patch] of updateTrack.mock.calls) {
      expect(patch).not.toHaveProperty('outputPath')
      expect(patch).not.toHaveProperty('inputPath')
    }
    expect(refreshTrackFromDisk).not.toHaveBeenCalled()
    expect(onLibraryCopyUpdated).toHaveBeenCalledWith('a.wav')
  })

  it('puts the state back on the row that ran it even when another track is open by then', async () => {
    let release: (r: ProcessResult) => void = () => {}
    setApi({
      processTrack: vi.fn<Api['processTrack']>(
        () =>
          new Promise<ProcessResult>((resolve) => {
            release = resolve
          }),
      ),
    })
    const updateTrack = vi.fn()
    let rows = [track({ id: 'a', status: 'done' }), track({ id: 'b' })]
    const { result, rerender } = renderHook(
      () => useTrackProcessing({ tracks: rows, settings: null, updateTrack }),
      { wrapper: withClient() },
    )
    let done: Promise<unknown> = Promise.resolve()
    act(() => {
      done = result.current.updateLibraryCopy('a', copy)
    })
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ status: 'processing' }),
      ),
    )
    rows = [rows[1], rows[0]]
    rerender()
    await act(async () => {
      release({ outputPath: '/r/Song.aif', inPlace: true, tagsOnly: true })
      await done
    })
    expect(updateTrack).toHaveBeenLastCalledWith('a', { status: 'done', stage: undefined })
    expect(updateTrack.mock.calls.some(([id]) => id === 'b')).toBe(false)
  })

  // main refuses a copy whose audio a retag would change; that has to reach the DJ like any
  // failed conversion, and the open row, whose file was never in play, keeps its state.
  it('says a failed copy update like a failed conversion and leaves the row as it was', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'process:track': Error: SURCO_ERR:libraryCopyAudioWouldChange: /r/Song.aif",
          ),
        ),
    })
    const updateTrack = vi.fn()
    const onProcessError = vi.fn()
    const { result } = renderUpdate([track({ id: 'a' })], { updateTrack, onProcessError })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('failed')
    expect(onProcessError).toHaveBeenCalledWith(
      i18n.t('errors.libraryCopyAudioWouldChange'),
      'a.wav',
      'SURCO_ERR:libraryCopyAudioWouldChange: /r/Song.aif',
    )
    expect(updateTrack).toHaveBeenLastCalledWith('a', { status: 'idle', stage: undefined })
  })

  // A sibling job of the run converting onto the copy makes main leave it untouched. Saying
  // its tags were updated would have the DJ trust a file that still carries the old ones.
  it('never says the tags were updated when main left the copy untouched', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockRejectedValue(
          new Error(
            "Error invoking remote method 'process:track': Error: SURCO_ERR:writtenByAnotherJob: /r/Song.aif",
          ),
        ),
    })
    const onProcessError = vi.fn()
    const onLibraryCopyUpdated = vi.fn()
    const { result } = renderUpdate([track({ id: 'a' })], { onProcessError, onLibraryCopyUpdated })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('failed')
    expect(onProcessError).toHaveBeenCalledWith(
      i18n.t('errors.writtenByAnotherJob'),
      'a.wav',
      'SURCO_ERR:writtenByAnotherJob: /r/Song.aif',
    )
    expect(onLibraryCopyUpdated).not.toHaveBeenCalled()
  })

  // A result main returns as skipped wrote nothing, so it is no update to announce either.
  it('never says the tags were updated when main skipped the copy', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockResolvedValue({ outputPath: '', inPlace: true, skipped: true }),
    })
    const updateTrack = vi.fn()
    const onLibraryCopyUpdated = vi.fn()
    const { result } = renderUpdate([track({ id: 'a', status: 'done' })], {
      updateTrack,
      onLibraryCopyUpdated,
    })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('skipped')
    expect(onLibraryCopyUpdated).not.toHaveBeenCalled()
    expect(updateTrack).toHaveBeenLastCalledWith('a', { status: 'done', stage: undefined })
  })

  // Closing a DJ program can wait on the DJ for as long as they like, and the row stays
  // convertible meanwhile: a conversion run then must not have its result painted over by
  // the state the update read before the dialog.
  it('leaves a conversion run during the close dialog with its own result', async () => {
    let closed: () => void = () => {}
    const processTrack = vi
      .fn<Api['processTrack']>()
      .mockResolvedValue({ outputPath: '/out/a.aiff', inPlace: false })
    setApi({
      processTrack,
      conversionPrograms: vi.fn<Api['conversionPrograms']>(async (paths) =>
        paths.includes('/r/Song.aif') ? ['traktor'] : [],
      ),
      dj: {
        askToApply: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              closed = resolve
            }),
        ),
      },
    })
    const rows = { current: [track({ id: 'a' })] }
    const updateTrack = vi.fn((id: string, patch: Partial<TrackItem>) => {
      rows.current = rows.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
    })
    const { result } = renderHook(
      () =>
        useTrackProcessing({
          tracks: rows.current,
          tracksRef: rows,
          settings: null,
          updateTrack,
        }),
      { wrapper: withClient() },
    )
    let update: Promise<unknown> = Promise.resolve()
    act(() => {
      update = result.current.updateLibraryCopy('a', copy)
    })
    await act(async () => {
      await result.current.processOne('a')
    })
    const converted = rows.current[0].status
    expect(converted).not.toBe('idle')
    await act(async () => {
      closed()
      await update
    })
    expect(rows.current[0].status).toBe(converted)
  })

  // The replaced Music entry's marker rides the end of any failure; a cancel carrying it is
  // still a cancel, not an error to toast.
  it('takes a cancelled copy update for a skip even with the name marker on it', async () => {
    setApi({
      processTrack: vi
        .fn<Api['processTrack']>()
        .mockRejectedValue(
          new Error(
            `Error invoking remote method 'process:track': Error: SURCO_ERR:conversionCancelled${NAME_LEFT_MARKED}`,
          ),
        ),
    })
    const onProcessError = vi.fn()
    const onMusicNameLeftMarked = vi.fn()
    const { result } = renderUpdate([track({ id: 'a' })], { onProcessError, onMusicNameLeftMarked })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('skipped')
    expect(onProcessError).not.toHaveBeenCalled()
    expect(onMusicNameLeftMarked).toHaveBeenCalledWith('a.wav')
  })

  it('refuses a copy update with required fields empty, as a conversion would', async () => {
    const processTrack = vi.fn<Api['processTrack']>()
    setApi({ processTrack })
    const updateTrack = vi.fn()
    const { result } = renderUpdate([track({ id: 'a', meta: meta({ genre: '' }) })], {
      updateTrack,
      settings: { requiredFields: ['genre'] } as unknown as Settings,
    })
    let outcome: string | undefined
    await act(async () => {
      outcome = await result.current.updateLibraryCopy('a', copy)
    })
    expect(outcome).toBe('failed')
    expect(processTrack).not.toHaveBeenCalled()
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({
        status: 'error',
        error: i18n.t('editor.missingRequired', { fields: i18n.t('fields.genre') }),
      }),
    )
  })
})
