// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { DEFAULT_IMPORT_FIELDS } from '../../../shared/defaults'
import type { MetaTextKey, SearchProviderId, TrackMetadata } from '../../../shared/types'
import { type AppleMusicIndex, buildLibraryIndex } from '../lib/appleMusicLibrary'
import { coverSourceOf } from '../lib/coverSource'
import type { TrackItem } from '../types'
import { useAutoMatch } from './useAutoMatch'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const release = {
  // Required, and it decides things: autoMatch branches on it and matchStatKey tallies
  // the match under Discogs, Bandcamp or Deezer by reading it.
  provider: 'discogs' as const,
  id: 1,
  title: 'Album',
  artists: [{ name: 'Artist' }],
  tracklist: [{ position: '1', title: 'My Song', duration: '3:00' }],
}

function setApi(over: Record<string, unknown> = {}): void {
  ;(window as unknown as { api: unknown }).api = {
    search: vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }]),
    getRelease: vi.fn<Api['getRelease']>().mockResolvedValue(release),
    recallAutoMatches: vi.fn<Api['recallAutoMatches']>().mockResolvedValue({}),
    rememberAutoMatch: vi.fn<Api['rememberAutoMatch']>().mockResolvedValue(null),
    ...over,
  }
}

function track(id: string): TrackItem {
  return {
    id,
    inputPath: `/m/${id}.wav`,
    fileName: `${id}.wav`,
    listLabel: id,
    query: 'artist my song',
    status: 'idle',
    duration: 180,
    meta: { title: 'My Song', artist: 'Artist' } as TrackMetadata,
  }
}

function setup(
  tracks: TrackItem[],
  libraryIndex: AppleMusicIndex | null = null,
  editingRef: { current: readonly string[] } = { current: [] },
  importFields: MetaTextKey[] = [...DEFAULT_IMPORT_FIELDS],
  genrePresets: string[] = [],
  fullReleaseDate = false,
  providers: SearchProviderId[] = ['discogs'],
  ignoredGenres: string[] = [],
): {
  result: { current: ReturnType<typeof useAutoMatch> }
  updateTrack: ReturnType<typeof vi.fn>
  tracksRef: { current: TrackItem[] }
  reportActivity: ReturnType<typeof vi.fn>
  recordUndo: ReturnType<typeof vi.fn>
} {
  const updateTrack = vi.fn()
  const reportActivity = vi.fn()
  const recordUndo = vi.fn()
  const tracksRef = { current: tracks }
  const libraryIndexRef = { current: libraryIndex }
  const searchProvidersRef: { current: SearchProviderId[] } = { current: providers }
  const importFieldsRef = { current: importFields }
  const genrePresetsRef = { current: genrePresets }
  const ignoredGenresRef = { current: ignoredGenres }
  const fullReleaseDateRef = { current: fullReleaseDate }
  const replaceLowResCoverRef = { current: false }
  const matchCleanupRef = { current: {} }
  const { result } = renderHook(() =>
    useAutoMatch({
      tracksRef,
      updateTrack,
      completeTrackMeta: vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined),
      libraryIndexRef,
      searchProvidersRef,
      importFieldsRef,
      genrePresetsRef,
      ignoredGenresRef,
      fullReleaseDateRef,
      replaceLowResCoverRef,
      matchCleanupRef,
      editingRef,
      reportActivity,
      recordUndo,
    }),
  )
  return { result, updateTrack, tracksRef, reportActivity, recordUndo }
}

describe('useAutoMatch', () => {
  // The toolbar sweep: everything enqueued probes immediately, confident matches are
  // applied and flagged, and the progress state returns to idle once drained.
  it('probes toolbar-enqueued tracks at once and applies confident matches', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(2))
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ autoMatched: true }))
    expect(updateTrack).toHaveBeenCalledWith('b', expect.objectContaining({ autoMatched: true }))
    await waitFor(() => expect(result.current.matching).toBeNull())
  })

  // The sweep writes hundreds of tracks with nobody watching: if it ignored the list, the
  // DJ would be back to deleting "Electronic" by hand, now on a whole crate at once.
  it('leaves out the genres the DJ ignores when it applies a confident match', async () => {
    setApi({
      getRelease: vi
        .fn<Api['getRelease']>()
        .mockResolvedValue({ ...release, genres: ['Electronic'], styles: ['House'] }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(
      tracks,
      null,
      { current: [] },
      undefined,
      [],
      false,
      ['discogs'],
      ['electronic'],
    )

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({
          autoMatched: true,
          meta: expect.objectContaining({ genre: 'House', style: 'House' }),
        }),
      ),
    )
  })

  // Measured 01/11 on a 2042-track Music library: every launch probed every track again,
  // 795 provider requests in six minutes for 49 tracks, though no file had changed.
  describe('remembering a verdict per file', () => {
    function diskMemory() {
      const stored = new Map<string, unknown>()
      return {
        stored,
        recallAutoMatches: vi.fn<Api['recallAutoMatches']>(async (paths) =>
          Object.fromEntries(
            paths.filter((p) => stored.has(p)).map((p) => [p, stored.get(p) as never]),
          ),
        ),
        rememberAutoMatch: vi.fn<Api['rememberAutoMatch']>(async (p, v) => {
          stored.set(p, v)
          return null
        }),
      }
    }

    it('replays the match an unchanged file got last time without asking any provider', async () => {
      const memory = diskMemory()
      setApi(memory)
      const first = setup([track('a')])
      act(() => first.result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(memory.rememberAutoMatch).toHaveBeenCalledOnce())
      cleanup()

      const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
      setApi({ ...memory, search })
      const again = setup([track('a')])
      act(() => again.result.current.enqueueAutoMatch([track('a')]))

      await waitFor(() =>
        expect(again.updateTrack).toHaveBeenCalledWith(
          'a',
          expect.objectContaining({
            autoMatched: true,
            meta: expect.objectContaining({ album: 'Album' }),
          }),
        ),
      )
      expect(search).not.toHaveBeenCalled()
    })

    it('remembers that nothing matched, so the next launch leaves the file alone', async () => {
      const memory = diskMemory()
      setApi({ ...memory, search: vi.fn().mockResolvedValue([]) })
      const first = setup([track('a')])
      act(() => first.result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(memory.rememberAutoMatch).toHaveBeenCalledOnce())
      cleanup()

      const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
      setApi({ ...memory, search })
      const again = setup([track('a')])
      act(() => again.result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(again.result.current.matching).toBeNull())

      expect(search).not.toHaveBeenCalled()
      expect(again.updateTrack).not.toHaveBeenCalled()
    })

    it('replays every remembered file from one recall, none of them waiting for a probe slot', async () => {
      const memory = diskMemory()
      const tracks = ['a', 'b', 'c', 'd', 'e'].map(track)
      setApi(memory)
      const first = setup(tracks)
      act(() => first.result.current.enqueueAutoMatch(tracks))
      await waitFor(() => expect(memory.rememberAutoMatch).toHaveBeenCalledTimes(5))
      cleanup()

      const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
      const recall = vi.fn<Api['recallAutoMatches']>((paths) => memory.recallAutoMatches(paths))
      setApi({ ...memory, recallAutoMatches: recall, search })
      const again = setup(tracks)
      act(() => again.result.current.enqueueAutoMatch(tracks))

      await waitFor(() => expect(again.updateTrack).toHaveBeenCalledTimes(5))
      expect(recall).toHaveBeenCalledOnce()
      expect(recall.mock.calls[0][0]).toEqual(tracks.map((t) => t.inputPath))
      expect(search).not.toHaveBeenCalled()
    })

    it('probes again a file that found nothing once another provider is switched on', async () => {
      const memory = diskMemory()
      setApi({ ...memory, search: vi.fn().mockResolvedValue([]) })
      const first = setup([track('a')])
      act(() => first.result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(memory.rememberAutoMatch).toHaveBeenCalledOnce())
      cleanup()

      const search = vi.fn().mockResolvedValue([])
      setApi({ ...memory, search })
      const again = setup([track('a')], null, { current: [] }, undefined, [], false, [
        'discogs',
        'bandcamp',
      ])
      act(() => again.result.current.enqueueAutoMatch([track('a')]))

      await waitFor(() => expect(search).toHaveBeenCalled())
    })

    it('does not probe a file that found nothing twice in one session', async () => {
      const search = vi.fn().mockResolvedValue([])
      setApi({ ...diskMemory(), search })
      const { result } = setup([track('a')])
      act(() => result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(result.current.matching).toBeNull())
      const probed = search.mock.calls.length

      act(() => result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(result.current.matching).toBeNull())

      expect(search).toHaveBeenCalledTimes(probed)
    })

    // Verdicts saved before the label-page reading existed hold the page as it was: the label
    // as artist and "Artist - " inside the title. Replaying them as stored would bring back the
    // reported bug (⌘Z, then «Auto-match all» writes the label into Artist) without a new
    // cache namespace, so the replay is read again the way a fresh probe reads it.
    const labelTrack = (): TrackItem => ({
      ...track('a'),
      query: 'da crew song',
      duration: 200,
      meta: { title: 'Song', artist: 'Da Crew' } as TrackMetadata,
    })
    const labelVerdict = (artist: string, title: string) => {
      const page = {
        provider: 'bandcamp' as const,
        id: 7,
        title,
        artists: [{ name: artist }],
        tracklist: [{ position: '1', title, duration: '3:20' }],
      }
      return {
        query: 'da crew song',
        title: 'Song',
        providers: ['bandcamp', 'discogs'],
        match: {
          release: page,
          track: page.tracklist[0],
          confidence: 1,
          tier: 'high',
          result: { provider: 'bandcamp', id: 7, title },
          signals: { durations: true, artistAgrees: false, catalogMatched: false },
        },
      }
    }

    it('reads a remembered label-page verdict again so the label never lands in Artist', async () => {
      const memory = diskMemory()
      memory.stored.set('/m/a.wav', labelVerdict('Label Traxx', 'Da Crew - Song'))
      const search = vi.fn().mockResolvedValue([])
      setApi({ ...memory, search })
      const { result, updateTrack } = setup(
        [labelTrack()],
        null,
        { current: [] },
        undefined,
        [],
        false,
        ['discogs', 'bandcamp'],
      )
      act(() => result.current.enqueueAutoMatch([labelTrack()]))

      await waitFor(() => expect(updateTrack).toHaveBeenCalled())
      expect(updateTrack).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({
          autoMatched: true,
          meta: expect.objectContaining({ artist: 'Da Crew', title: 'Song' }),
        }),
      )
      expect(search).not.toHaveBeenCalled()
    })

    it('probes again a remembered verdict whose artist now contradicts the file', async () => {
      const memory = diskMemory()
      memory.stored.set('/m/a.wav', labelVerdict('Someone Else', 'Song'))
      const search = vi.fn().mockResolvedValue([])
      setApi({ ...memory, search })
      const { result, updateTrack } = setup(
        [labelTrack()],
        null,
        { current: [] },
        undefined,
        [],
        false,
        ['discogs', 'bandcamp'],
      )
      act(() => result.current.enqueueAutoMatch([labelTrack()]))

      await waitFor(() => expect(search).toHaveBeenCalled())
      expect(updateTrack).not.toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ autoMatched: true }),
      )
    })

    it('probes again once the tags it was probed with changed', async () => {
      const memory = diskMemory()
      setApi({ ...memory, search: vi.fn().mockResolvedValue([]) })
      const first = setup([track('a')])
      act(() => first.result.current.enqueueAutoMatch([track('a')]))
      await waitFor(() => expect(memory.rememberAutoMatch).toHaveBeenCalledOnce())
      cleanup()

      const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
      setApi({ ...memory, search })
      const renamed = { ...track('a'), query: 'artist other song' }
      const again = setup([renamed])
      act(() => again.result.current.enqueueAutoMatch([renamed]))

      await waitFor(() => expect(search).toHaveBeenCalled())
    })
  })

  it('skips a track whose auto-match the user undid until they ask for it again, so revisiting the row does not redo what ⌘Z took back', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.declineTracks(['a']))
    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(result.current.matching).toBeNull())
    expect(updateTrack.mock.calls.map(([id]) => id)).toEqual(['b'])
    expect(result.current.isDeclined('a')).toBe(true)

    act(() => result.current.allowTracks(['a']))
    act(() => result.current.enqueueAutoMatch([tracks[0]]))
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ autoMatched: true })),
    )
    expect(result.current.isDeclined('a')).toBe(false)
  })

  // Its hold can outlast its reason when the disk never answers: the user is not refused.
  it('looks for a held file once the user asks for it, and counts it as declined until then', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.holdPaths([tracks[0].inputPath]))
    expect(result.current.isDeclined('a')).toBe(true)
    expect(result.current.isDeclined('b')).toBe(false)

    act(() => result.current.allowTracks(['a']))
    expect(result.current.isDeclined('a')).toBe(false)
    act(() => result.current.enqueueAutoMatch([tracks[0]]))
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ autoMatched: true })),
    )
  })

  it('records each applied track, cover included, under one step per sweep so ⌘Z takes back a whole sweep at once', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result, updateTrack, recordUndo, tracksRef } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(result.current.matching).toBeNull())

    expect(recordUndo).toHaveBeenCalledTimes(2)
    expect(recordUndo.mock.invocationCallOrder[0]).toBeLessThan(
      updateTrack.mock.invocationCallOrder[0],
    )
    const [first, second] = recordUndo.mock.calls
    expect([first[0], second[0]].flat().sort()).toEqual(['a', 'b'])
    expect(first[1]).toMatchObject({ cover: true })
    expect(second[1].group).toBe(first[1].group)

    const next = [track('c')]
    tracksRef.current = [...tracks, ...next]
    act(() => result.current.enqueueAutoMatch(next))
    await waitFor(() => expect(recordUndo).toHaveBeenCalledTimes(3))
    expect(recordUndo.mock.calls[2][1].group).not.toBe(first[1].group)
  })

  // The sweep applies matches in the background, so its snapshots must leave the user's
  // redo alone: a match landing after their ⌘Z would otherwise take back their ⌘⇧Z.
  it('records its matches without dropping the redo step the user may still take', async () => {
    setApi()
    const tracks = [track('a')]
    const { result, updateTrack, recordUndo } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(1))
    expect(recordUndo).toHaveBeenCalledWith(['a'], expect.objectContaining({ keepRedo: true }))
  })

  // The sweep is the one path that tags without anyone watching — a crate of 600 files
  // applies unattended — so it is where "don't fill this field" matters most. A field the
  // user switched off must survive the sweep untouched, and one left on must still be
  // written, or the preference would only hold in the editor.
  it('respects the import-field choice when applying unattended', async () => {
    setApi({
      getRelease: vi.fn<Api['getRelease']>().mockResolvedValue({ ...release, country: 'Europe' }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks, null, { current: [] }, ['album'])

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(1))
    const patch = updateTrack.mock.calls[0][1] as { meta: TrackMetadata }
    expect(patch.meta.album).toBe('Album')
    expect(patch.meta.country).toBe('')
  })

  // The sweep writes genres nobody reviews, so the user's preset spelling has to win there
  // too: a provider's "electronic" lands as their "Electronic".
  it('writes the genre in the casing of the matching preset when applying unattended', async () => {
    setApi({
      getRelease: vi
        .fn<Api['getRelease']>()
        .mockResolvedValue({ ...release, genres: ['electronic'] }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks, null, { current: [] }, undefined, ['Electronic'])

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(1))
    const patch = updateTrack.mock.calls[0][1] as { meta: TrackMetadata }
    expect(patch.meta.genre).toBe('Electronic')
  })

  // The sweep dates the tracks it fills exactly as a pick in the editor would.
  it('writes the whole release date when applying unattended with the full date on', async () => {
    setApi({
      getRelease: vi
        .fn<Api['getRelease']>()
        .mockResolvedValue({ ...release, year: 2001, released: '2001-03-12' }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks, null, { current: [] }, undefined, [], true)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(1))
    const patch = updateTrack.mock.calls[0][1] as { meta: TrackMetadata }
    expect(patch.meta.year).toBe('2001-03-12')
  })

  // The sweep is the path most likely to apply a wrong release first, so it has to leave
  // behind what it wrote for the DJ's later pick to take back.
  it('remembers what the applied release wrote over the file own tags', async () => {
    setApi()
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalledTimes(1))
    const patch = updateTrack.mock.calls[0][1] as Partial<TrackItem>
    expect(patch.appliedRelease?.wrote.album).toBe('Album')
    expect(patch.appliedRelease?.before.album).toBe('')
  })

  // A field buffers its text and only commits to the track array on pause/blur, so while
  // the user types the edit isn't in the live meta yet and the meta-identity guard can't
  // see it. If a match landed in that window it would overwrite the row being typed into.
  // The sweep therefore also leaves alone whichever track is under active edit (editingRef).
  it('never applies a match to the track whose field is being edited', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const editingRef = { current: ['a'] }
    const { result, updateTrack } = setup(tracks, null, editingRef)

    act(() => result.current.enqueueAutoMatch(tracks))

    // The untouched track still matches; the one being edited is left alone.
    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('b', expect.objectContaining({ autoMatched: true })),
    )
    await waitFor(() => expect(result.current.matching).toBeNull())
    expect(updateTrack).not.toHaveBeenCalledWith('a', expect.anything())
  })

  // A hand edit can land while the track's Discogs round trip is in flight: the release
  // that comes back must not overwrite the tags the DJ just took charge of.
  it('never applies a match to a track marked as edited by hand while it was probed', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((res) => {
      releaseGate = res
    })
    setApi({
      getRelease: vi.fn(async () => {
        await gate
        return release
      }),
    })
    const tracks = [track('a')]
    const { result, updateTrack, tracksRef } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(window.api.getRelease).toHaveBeenCalled())
    tracksRef.current = [{ ...tracks[0], handEdited: true }]
    releaseGate()

    await waitFor(() => expect(result.current.matching).toBeNull())
    expect(updateTrack).not.toHaveBeenCalled()
  })

  // A plausible-but-unconfirmed match (review tier) is flagged on the row for the user to
  // confirm in the editor — its metadata is NOT written, so the file keeps its own tags and
  // the sweep won't re-probe it.
  it('flags a review-tier match without applying its metadata', async () => {
    setApi({
      getRelease: vi.fn<Api['getRelease']>().mockResolvedValue({
        provider: 'discogs',
        id: 1,
        title: 'Album',
        artists: [{ name: 'Artist' }],
        // A title-only hit with no duration to corroborate it scores 'review', not 'high'.
        tracklist: [{ position: '1', title: 'My Song (Club Mix)' }],
      }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(updateTrack).toHaveBeenCalled())
    expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ matchReview: true }))
    const patch = updateTrack.mock.calls[0][1]
    expect(patch.meta).toBeUndefined()
    expect(patch.matched).toBeUndefined()
    expect(patch.matchConfidence).toBeGreaterThan(0)
  })

  // The import path: a dropped folder of a thousand files is left to run unattended, so
  // every row must be probed without waiting for the user to scroll it into view — a
  // sweep that stalled at the twenty rows on screen read as "auto-match stopped at 20".
  it('probes an import-enqueued track without waiting for its row to be visible', async () => {
    setApi()
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() =>
      expect(updateTrack).toHaveBeenCalledWith('a', expect.objectContaining({ autoMatched: true })),
    )
  })

  // Rows on screen still go first: the slice the user is looking at resolves before the
  // rest of the folder, and the visibility signal is what orders the queue.
  it('probes the rows on screen ahead of the rest of the queue', async () => {
    const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
    setApi({ search })
    const tracks = [track('a'), track('b'), { ...track('c'), query: 'the row on screen' }]
    const { result } = setup(tracks)

    act(() => result.current.onTrackVisible('c', true))
    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(search).toHaveBeenCalledTimes(3))
    expect(search.mock.calls[0][0]).toBe('the row on screen')
  })

  // A forgotten (removed/rebuilt) track must never probe, even if its row was queued
  // and later reports visible — the queue entry is gone.
  it('never probes a track that was forgotten while still waiting its turn', async () => {
    const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
    setApi({ search })
    const tracks = [track('a'), track('b'), { ...track('c'), query: 'forgotten' }]
    const { result } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    act(() => result.current.forgetTrack('c'))
    act(() => result.current.onTrackVisible('c', true))

    await waitFor(() => expect(result.current.matching).toBeNull())
    await new Promise((r) => setTimeout(r, 300))
    expect(search).toHaveBeenCalledTimes(2)
    expect(search).not.toHaveBeenCalledWith(
      'forgotten',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    )
  })

  // A track the probe found nothing for stays unmatched, so selecting it enqueues it again.
  // Counting that as a new track made a crate of 13 read 22/26: the pill has to count
  // tracks, not how many times each one was asked for.
  it('counts a re-enqueued track once in the sweep progress', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((res) => {
      releaseGate = res
    })
    setApi({
      search: vi.fn(async () => {
        await gate
        return []
      }),
    })
    const tracks = [track('a'), track('b')]
    const { result } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 2 }))
    act(() => result.current.enqueueAutoMatch([tracks[0]]))
    act(() => result.current.enqueueAutoMatch([tracks[0]]))

    expect(result.current.matching).toEqual({ done: 0, total: 2 })
    releaseGate()
    await waitFor(() => expect(result.current.matching).toBeNull())
  })

  // The pill is read against the list beside it: a track removed mid-sweep has to leave the
  // count with it, or the total promises tracks that are no longer there.
  it('drops a removed track from the sweep progress', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((res) => {
      releaseGate = res
    })
    setApi({
      search: vi.fn(async () => {
        await gate
        return []
      }),
    })
    const tracks = [track('a'), track('b'), track('c'), track('d'), track('e')]
    const { result } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 5 }))
    act(() => result.current.forgetTrack('e'))

    expect(result.current.matching).toEqual({ done: 0, total: 4 })
    releaseGate()
    await waitFor(() => expect(result.current.matching).toBeNull())
  })

  // Cancel mid-sweep: tracks whose probes haven't applied yet are left untouched, and
  // the progress state still settles back to idle.
  it('stops applying once cancelled and settles back to idle', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((res) => {
      releaseGate = res
    })
    setApi({
      getRelease: vi.fn(async () => {
        await gate
        return release
      }),
    })
    const tracks = [track('a')]
    const { result, updateTrack } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    await waitFor(() => expect(result.current.matching).not.toBeNull())

    act(() => result.current.cancelAutoMatch())
    releaseGate()

    await waitFor(() => expect(result.current.matching).toBeNull())
    expect(updateTrack).not.toHaveBeenCalled()
  })

  // Cancelling (what disabling auto-match in Settings calls) must empty the queue, not just
  // flag the current probes: onTrackVisible pumps unconditionally, so a row scrolled in
  // afterwards would otherwise quietly resume matching the supposedly-stopped sweep.
  it('drops queued matches on cancel so a row scrolled in later never probes', async () => {
    const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
    setApi({ search })
    const tracks = [track('a'), track('b'), { ...track('c'), query: 'still queued' }]
    const { result } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))
    act(() => result.current.cancelAutoMatch())
    act(() => result.current.onTrackVisible('c', true))

    await new Promise((r) => setTimeout(r, 300))
    // The cancel lands while the sweep still reads what it remembers, before any probe left.
    expect(search).not.toHaveBeenCalled()
    expect(search).not.toHaveBeenCalledWith(
      'still queued',
      expect.anything(),
      expect.anything(),
      expect.anything(),
    )
    expect(result.current.matching).toBeNull()
  })

  // A cancel followed by a fresh enqueue, both firing while the old pump's probe is
  // still in flight: enqueue's own pumpAutoMatch() call sees matchingRef still true
  // (the old pump hasn't reached its finally yet) and no-ops. When the old pump's
  // finally does run, it must notice the queue was repopulated after the cancel and
  // re-pump — not take the matchCancel-was-true branch and reset to idle, stranding
  // the re-enqueued track with no pump watching it until the next scroll/select event.
  it('re-pumps a track enqueued right after cancel instead of stranding it', async () => {
    let releaseGate: () => void = () => {}
    const gate = new Promise<void>((res) => {
      releaseGate = res
    })
    const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
    setApi({
      search,
      getRelease: vi.fn(async () => {
        await gate
        return release
      }),
    })
    const a = track('a')
    const b = track('b')
    const { result, tracksRef } = setup([a])

    act(() => result.current.enqueueAutoMatch([a]))
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1))

    // Cancel while 'a's getRelease is still gated, then immediately re-enqueue 'b' —
    // both before the old pump's finally has a chance to run.
    act(() => result.current.cancelAutoMatch())
    tracksRef.current = [a, b]
    act(() => result.current.enqueueAutoMatch([b]))

    releaseGate()

    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
  })

  // Whole-crate matching, visible-first: every imported track is enqueued (not gated), but
  // the rows on screen are probed before the rest so the part of the list in view resolves
  // first. Only 'b' is visible here, so it must be searched before 'a'.
  it('matches the whole queue but probes visible rows first', async () => {
    const calls: string[] = []
    const search = vi.fn(async (q: string) => {
      calls.push(q)
      return [{ id: 1, title: 'Artist - Album' }]
    })
    setApi({ search })
    const a = track('a')
    a.query = 'query a'
    const b = track('b')
    b.query = 'query b'
    const { result } = setup([a, b])

    act(() => result.current.onTrackVisible('b', true))
    act(() => result.current.enqueueAutoMatch([a, b]))

    await waitFor(() => expect(calls).toHaveLength(2))
    expect(calls[0]).toBe('query b')
  })

  // An import's read lands before its row is in the list, so a playlist can set the track
  // aside and the user go back before the row exists. Set aside is not dropped: the track
  // was never matched, so once its row lands it still has to be probed.
  it('still probes a track set aside before its row reached the list', async () => {
    const search = vi.fn().mockResolvedValue([])
    setApi({ search })
    const a = track('a')
    const late = { ...track('late'), query: 'the late row' }
    const { result, tracksRef } = setup([a])

    act(() => result.current.scopeTo((t) => t.id === 'a'))
    act(() => result.current.enqueueAutoMatch([late], true))
    act(() => result.current.scopeTo(null))
    tracksRef.current = [a, late]
    act(() => result.current.onTrackVisible('late', true))

    await waitFor(() =>
      expect(search).toHaveBeenCalledWith(
        'the late row',
        expect.anything(),
        expect.anything(),
        expect.anything(),
      ),
    )
  })

  describe('narrowing the sweep to the open playlist', () => {
    function gatedSearch() {
      let releaseGate: () => void = () => {}
      const gate = new Promise<void>((res) => {
        releaseGate = res
      })
      const queries = new Set<string>()
      const search = vi.fn(async (q: string) => {
        queries.add(q)
        await gate
        return []
      })
      return { search, queries, release: () => releaseGate() }
    }
    const crate = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...track(id), query: `q ${id}` }))

    // A DJ opening a playlist mid-sweep wants that playlist's rows matched now; the rest of
    // a thousand-track crate waiting ahead of them made the playlist look abandoned, and the
    // pill kept promising tracks that are not on screen.
    it('sets aside the queued tracks outside the playlist and counts only the playlist', async () => {
      const { search, queries, release } = gatedSearch()
      setApi({ search })
      const { result } = setup(crate)

      act(() => result.current.enqueueAutoMatch(crate))
      await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 5 }))
      act(() => result.current.scopeTo((t) => t.id === 'a' || t.id === 'c'))

      expect(result.current.matching).toEqual({ done: 0, total: 2 })
      release()
      await waitFor(() => expect(result.current.matching).toBeNull())
      expect([...queries].sort()).toEqual(['q a', 'q b', 'q c'])
    })

    // Set aside is not given up: those tracks were never matched, so going back to the whole
    // list has to pick them up again or they stay unmatched until the next import.
    it('queues the set aside tracks again when the DJ goes back to the whole list', async () => {
      const { search, queries, release } = gatedSearch()
      setApi({ search })
      const { result } = setup(crate)

      act(() => result.current.enqueueAutoMatch(crate))
      await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 5 }))
      act(() => result.current.scopeTo((t) => t.id === 'a'))
      act(() => result.current.scopeTo(null))

      expect(result.current.matching).toEqual({ done: 0, total: 4 })
      release()
      await waitFor(() => expect(queries.size).toBe(5))
      await waitFor(() => expect(result.current.matching).toBeNull())
    })

    // Hopping from one playlist to another brings back only what the new one holds; the rest
    // stays aside rather than flooding the new playlist's sweep.
    it('brings back only the set aside tracks the next playlist holds', async () => {
      const { search, queries, release } = gatedSearch()
      setApi({ search })
      const { result } = setup(crate)

      act(() => result.current.enqueueAutoMatch(crate))
      await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 5 }))
      act(() => result.current.scopeTo((t) => t.id === 'a'))
      act(() => result.current.scopeTo((t) => t.id === 'd'))

      expect(result.current.matching).toEqual({ done: 0, total: 1 })
      release()
      await waitFor(() => expect(result.current.matching).toBeNull())
      expect([...queries].sort()).toEqual(['q a', 'q b', 'q d'])
    })

    // A queued id whose row the list has not committed yet cannot be judged against the
    // playlist; dropping it would lose a track the import is about to show.
    it('keeps a queued track whose row is not in the list yet', async () => {
      const { search, release } = gatedSearch()
      setApi({ search })
      const { result, tracksRef } = setup(crate.slice(0, 2))

      act(() => result.current.enqueueAutoMatch(crate))
      await waitFor(() => expect(result.current.matching).toEqual({ done: 0, total: 5 }))
      act(() => result.current.scopeTo((t) => t.id === 'a'))

      expect(result.current.matching).toEqual({ done: 0, total: 4 })
      release()
      await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
      tracksRef.current = crate
      act(() => result.current.focusTrack('e'))
      await waitFor(() =>
        expect(search).toHaveBeenCalledWith(
          'q e',
          expect.anything(),
          expect.anything(),
          expect.anything(),
        ),
      )
    })
  })

  // The whole point of the sweep re-checking the library: a file whose own messy tags don't
  // match the library ('Unknown DJ') but whose confident Discogs match resolves to the
  // canonical artist the library knows ('Artist') must be pinned owned, so the list/filter
  // agree with the editor's badge without the user opening the row.
  it('pins inLibraryResolved when the canonical match proves the track is owned', async () => {
    setApi()
    const t = track('a')
    // Raw tags the library can't recognise; the Discogs match canonicalises the artist.
    t.meta = { title: 'My Song', artist: 'Unknown DJ' } as TrackMetadata
    const index = buildLibraryIndex([{ title: 'My Song', artist: 'Artist' }])
    const { result, updateTrack } = setup([t], index)

    act(() => result.current.enqueueAutoMatch([t]))

    await waitFor(() => expect(updateTrack).toHaveBeenCalled())
    expect(updateTrack).toHaveBeenCalledWith(
      'a',
      expect.objectContaining({ autoMatched: true, inLibraryResolved: true }),
    )
  })

  // The canonical title carries no length of its own, so the check borrows the file's: a
  // radio edit a minute shorter is another cut and must not be pinned as owned (10/12,
  // "Lookin' Good (Re-Rub)" against the original).
  it('does not pin inLibraryResolved when the library copy is another cut of a far length', async () => {
    setApi()
    const t = track('a')
    t.meta = { title: 'My Song', artist: 'Unknown DJ' } as TrackMetadata
    const index = buildLibraryIndex([
      { title: 'My Song (Radio Edit)', artist: 'Artist', durationSec: 120 },
    ])
    const { result, updateTrack } = setup([t], index)

    act(() => result.current.enqueueAutoMatch([t]))

    await waitFor(() => expect(updateTrack).toHaveBeenCalled())
    const patch = updateTrack.mock.calls[0][1]
    expect(patch.autoMatched).toBe(true)
    expect(patch.inLibraryResolved).toBeUndefined()
  })

  // The list already recomputes the not-owned verdict from the raw tags, so the sweep must
  // not pin a verdict when the canonical match isn't in the library — pinning false would be
  // redundant and would fight a snapshot that lands later.
  it('does not pin inLibraryResolved when the match is not in the library', async () => {
    setApi()
    const t = track('a')
    const index = buildLibraryIndex([{ title: 'Something Else', artist: 'Other' }])
    const { result, updateTrack } = setup([t], index)

    act(() => result.current.enqueueAutoMatch([t]))

    await waitFor(() => expect(updateTrack).toHaveBeenCalled())
    const patch = updateTrack.mock.calls[0][1]
    expect(patch.autoMatched).toBe(true)
    expect(patch.inLibraryResolved).toBeUndefined()
  })

  // The track the user is looking at must resolve now, not wait behind the rest of the
  // crate: its Discogs calls go through the limiter's high-priority queue (the same lane
  // as a manual search) while every other queued row stays low.
  it('probes the focused track at high priority and the rest low', async () => {
    const search = vi.fn().mockResolvedValue([{ id: 1, title: 'Artist - Album' }])
    setApi({ search })
    const a = track('a')
    a.query = 'query a'
    const b = track('b')
    b.query = 'query b'
    const { result } = setup([a, b])

    act(() => result.current.focusTrack('b'))
    act(() => result.current.enqueueAutoMatch([a, b]))

    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    const hints = { artist: 'Artist', title: 'My Song', catalogNumber: undefined }
    expect(search).toHaveBeenCalledWith('query b', 'discogs', 'high', hints)
    expect(search).toHaveBeenCalledWith('query a', 'discogs', 'low', hints)
  })

  // Every probe verdict lands in the activity feed so the user can read *why* a row was
  // matched, flagged for review or left alone — the debug trail behind the sparkle.
  it('reports an applied match to the activity feed with its reasoning', async () => {
    setApi()
    const tracks = [track('a')]
    const { result, reportActivity } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(reportActivity).toHaveBeenCalledTimes(1))
    expect(reportActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'match',
        labelKey: 'activity.autoMatchApplied',
        labelParams: { track: 'My Song' },
        detailKey: 'activity.autoMatchAppliedDetail',
      }),
    )
  })

  it('reports a no-match verdict to the activity feed', async () => {
    setApi({
      getRelease: vi.fn<Api['getRelease']>().mockResolvedValue({
        provider: 'discogs',
        id: 1,
        title: 'Album',
        artists: [],
        tracklist: [{ position: '1', title: 'Something Entirely Different' }],
      }),
    })
    const tracks = [track('a')]
    const { result, reportActivity } = setup(tracks)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(reportActivity).toHaveBeenCalledTimes(1))
    expect(reportActivity).toHaveBeenCalledWith(
      expect.objectContaining({ labelKey: 'activity.autoMatchNone' }),
    )
  })
})

describe('a row listed before its full read', () => {
  const releaseWithArt = {
    ...release,
    images: [{ type: 'primary', uri: 'https://discogs/cover.jpg', resource_url: '' }],
  }

  function partialTrack(id: string): TrackItem {
    return { ...track(id), metaPartial: true }
  }

  function renderSweep(
    tracks: TrackItem[],
    completeTrackMeta: (id: string) => Promise<void>,
    tracksRef: { current: TrackItem[] } = { current: tracks },
    replaceLowResCover = false,
  ): {
    result: { current: ReturnType<typeof useAutoMatch> }
    tracksRef: { current: TrackItem[] }
  } {
    const updateTrack = (id: string, patch: Partial<TrackItem>): void => {
      tracksRef.current = tracksRef.current.map((t) => (t.id === id ? { ...t, ...patch } : t))
    }
    const { result } = renderHook(() =>
      useAutoMatch({
        tracksRef,
        updateTrack,
        completeTrackMeta,
        libraryIndexRef: { current: null },
        searchProvidersRef: { current: ['discogs'] },
        importFieldsRef: { current: [...DEFAULT_IMPORT_FIELDS] },
        genrePresetsRef: { current: [] },
        ignoredGenresRef: { current: [] },
        fullReleaseDateRef: { current: false },
        replaceLowResCoverRef: { current: replaceLowResCover },
        matchCleanupRef: { current: {} },
        editingRef: { current: [] },
        reportActivity: vi.fn(),
        recordUndo: vi.fn(),
      }),
    )
    return { result, tracksRef }
  }

  it('keeps the file its own art, because the light read left the row looking coverless', async () => {
    setApi({ getRelease: vi.fn<Api['getRelease']>().mockResolvedValue(releaseWithArt) })
    const tracks = [partialTrack('a')]
    const tracksRef = { current: tracks }
    const completeTrackMeta = vi.fn<(id: string) => Promise<void>>(async (id) => {
      tracksRef.current = tracksRef.current.map((t) =>
        t.id === id
          ? { ...t, metaPartial: false, embeddedCover: 'file-thumb', coverUrl: 'file-thumb' }
          : t,
      )
    })
    const { result } = renderSweep(tracks, completeTrackMeta, tracksRef)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(tracksRef.current[0].autoMatched).toBe(true))
    expect(coverSourceOf(tracksRef.current[0])).toEqual({ coverFromFile: '/m/a.wav' })
  })

  describe('replacing a low resolution cover', () => {
    const lowResRow = (): TrackItem => ({
      ...track('a'),
      embeddedCover: 'file-thumb',
      coverUrl: 'file-thumb',
      embeddedCoverDims: { w: 300, h: 300 },
    })

    async function sweep(replaceLowResCover: boolean): Promise<TrackItem> {
      setApi({ getRelease: vi.fn<Api['getRelease']>().mockResolvedValue(releaseWithArt) })
      const tracks = [lowResRow()]
      const { result, tracksRef } = renderSweep(tracks, vi.fn(), undefined, replaceLowResCover)
      act(() => result.current.enqueueAutoMatch(tracks))
      await waitFor(() => expect(tracksRef.current[0].autoMatched).toBe(true))
      return tracksRef.current[0]
    }

    it('swaps a small embedded cover for the release image when the setting is on', async () => {
      expect(coverSourceOf(await sweep(true))).toEqual({
        coverUrl: 'https://discogs/cover.jpg',
        coverPath: undefined,
      })
    })

    it('keeps a small embedded cover when the setting is off', async () => {
      expect(coverSourceOf(await sweep(false))).toEqual({ coverFromFile: '/m/a.wav' })
    })
  })

  it('leaves a row whose full read fails unmatched, so its unread art is never replaced', async () => {
    setApi({ getRelease: vi.fn<Api['getRelease']>().mockResolvedValue(releaseWithArt) })
    const tracks = [partialTrack('a')]
    const completeTrackMeta = vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined)
    const { result, tracksRef } = renderSweep(tracks, completeTrackMeta)

    act(() => result.current.enqueueAutoMatch(tracks))

    await waitFor(() => expect(result.current.matching).toBeNull())
    expect(completeTrackMeta).toHaveBeenCalledWith('a')
    expect(tracksRef.current[0].coverUrl).toBeUndefined()
    expect(tracksRef.current[0].autoMatched).toBeUndefined()
  })
})

describe('holding the sweep while files are read', () => {
  it('waits for the reads to finish before searching, so Discogs never competes with the NAS', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result } = setup(tracks)
    act(() => result.current.holdForReads(true))
    act(() => result.current.enqueueAutoMatch(tracks, true))
    await new Promise((r) => setTimeout(r, 20))
    expect(window.api.search).not.toHaveBeenCalled()
    act(() => result.current.holdForReads(false))
    await waitFor(() => expect(window.api.search).toHaveBeenCalledTimes(2))
  })

  it('still matches the selected track at once', async () => {
    setApi()
    const tracks = [track('a'), track('b')]
    const { result } = setup(tracks)
    act(() => result.current.holdForReads(true))
    act(() => result.current.focusTrack('b'))
    act(() => result.current.enqueueAutoMatch(tracks, true))
    await waitFor(() => expect(window.api.search).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(window.api.search).toHaveBeenCalledTimes(1)
  })
})
