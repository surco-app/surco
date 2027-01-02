// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import type { Side } from '../../../shared/sides'
import type { SessionData } from '../../../shared/types'
import { createAppStore } from '../lib/appStore'
import { sessionViewOf } from '../lib/sessionView'
import { savedSides } from '../lib/sideSession'
import { EMPTY_FILTER } from '../lib/triage'
import type { TrackItem } from '../types'
import { useSessionPersistence } from './useSessionPersistence'

afterEach(() => vi.restoreAllMocks())

async function offer(session: SessionData) {
  const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
  ;(window as unknown as { api: Partial<Api> }).api = {
    getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue(session),
    saveLastSession,
    loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
    expandPaths: vi.fn(async (paths: string[]) => paths),
  }
  const store = createAppStore()
  const showTracks = vi.fn()
  const seedRestoredEdits = vi.fn()
  const seedRestoredBaked = vi.fn()
  const reportNothingReopened = vi.fn()
  const tracksRef: { current: TrackItem[] } = { current: [] }
  const { result } = renderHook(() =>
    useSessionPersistence({
      tracks: [],
      tracksRef,
      addPaths: vi.fn().mockResolvedValue(undefined),
      reportNothingReopened,
      seedRestoredEdits,
      seedRestoredBaked,
      store,
      selectedPath: null,
      selectedPaths: [],
      selectRestored: vi.fn(),
      recovered: NONE,
      tracksListView: () => null,
      showTracks,
      playbackPosition: () => null,
      resumePlayback: vi.fn(),
      sides: [],
      restoreSides: vi.fn(),
    }),
  )
  await waitFor(() => expect(result.current.offered).toBe(session.paths.length))
  return {
    store,
    result,
    tracksRef,
    reportNothingReopened,
    saveLastSession,
    showTracks,
    seedRestoredEdits,
    seedRestoredBaked,
  }
}

const NONE: ReadonlySet<string> = new Set()

const withEdits: SessionData = {
  paths: ['/music/a.wav'],
  edits: { '/music/a.wav': { meta: { title: 'Staged' } } as never },
}

describe('useSessionPersistence', () => {
  // What a file carries travels beside the edits: it is seeded before the rows exist, like
  // them, and a session with nothing else to say is offered and dropped as before.
  it('hands what the files carry to the rows it reopens', async () => {
    const baked = { '/music/a.wav': { dials: { noise: { value: 'medium', at: 1 } }, duration: 9 } }
    const { result, seedRestoredBaked, seedRestoredEdits } = await offer({
      paths: ['/music/a.wav'],
      edits: {},
      baked: baked as never,
    })
    await act(async () => result.current.reopen())
    await waitFor(() => expect(seedRestoredBaked).toHaveBeenCalledExactlyOnceWith(baked))
    expect(seedRestoredEdits).toHaveBeenCalledWith({})
  })

  it('shows the picked cover on every track that shares it, sent once beside the edits', async () => {
    const meta = emptyMetadata()
    const { result, seedRestoredEdits } = await offer({
      paths: ['/m/a.wav', '/m/b.wav', '/m/c.wav'],
      edits: {
        '/m/a.wav': { meta, coverPath: '/art/x.png' },
        '/m/b.wav': { meta, coverPath: '/art/x.png' },
        '/m/c.wav': { meta, coverPath: '/art/x.png', coverUrl: 'https://art/release.jpg' },
      },
      coverPreviews: { '/art/x.png': 'data:image/png;base64,X' },
    })
    await act(async () => result.current.reopen())
    await waitFor(() => expect(seedRestoredEdits).toHaveBeenCalled())
    const edits = seedRestoredEdits.mock.lastCall?.[0]
    expect(edits['/m/a.wav'].coverUrl).toBe('data:image/png;base64,X')
    expect(edits['/m/b.wav'].coverUrl).toBe('data:image/png;base64,X')
    expect(edits['/m/c.wav'].coverUrl).toBe('https://art/release.jpg')
  })

  it('saves what an unedited file carries beside the edits', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const inputBaked = { noise: { value: 'medium' as const, at: 1 } }
    const row = { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() }
    const tracks = [{ ...row, duration: 200, inputBaked } as TrackItem]
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession.mock.lastCall?.[1]).toEqual({})
    expect(saveLastSession.mock.lastCall?.[3]).toEqual({
      '/music/a.wav': { dials: inputBaked, duration: 200 },
    })
  })

  // The window can paint late and the DJ may look away: an offer nobody answered is still there,
  // and nothing of the saved session is touched meanwhile.
  it('keeps offering the last session for as long as Tracks is empty', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { result, saveLastSession } = await offer(withEdits)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600_000)
      })
      expect(result.current.offered).toBe(1)
      expect(saveLastSession).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // Everything deleted between the launch and the click: with the offer gone for good and no
  // word, the click looked like it had thrown the session away.
  it('offers the session again and says so when none of its files could be opened', async () => {
    const { result, reportNothingReopened } = await offer(withEdits)
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue([])
    await act(async () => result.current.reopen())
    expect(reportNothingReopened).toHaveBeenCalledTimes(1)
    expect(result.current.offered).toBe(1)
    expect(result.current.canReopen()).toBe(true)
  })

  // The list is still empty, and what the DJ drops next is theirs: under last night's filter and
  // search it would come in hidden or sorted for no reason they can see. What they typed while
  // the disk was answering is not the old session's, and stays.
  it('leaves no view of the old session behind when none of its files could be opened', async () => {
    const { store, result } = await offer({ ...withEdits, view: savedView })
    let expand: (paths: string[]) => void = () => {}
    window.api.expandPaths = vi.fn<Api['expandPaths']>(
      () =>
        new Promise<string[]>((resolve) => {
          expand = resolve
        }),
    )
    store.setState({ sortBy: 'artist' })
    await act(async () => void result.current.reopen())
    expect(store.getState().libraryFilter).toBe('notInLibrary')
    act(() => store.setState({ search: 'typed meanwhile' }))
    await act(async () => expand([]))
    expect(sessionViewOf(store.getState(), null, null, [])).toEqual({
      ...sessionViewOf(createAppStore().getState(), null, null, []),
      sortBy: 'artist',
      search: 'typed meanwhile',
    })
  })

  // On a slow disk the DJ gives up and drops something else: «those files are no longer there»
  // over files that have just come in would be said of them.
  it('says nothing of the old session once other files are in Tracks', async () => {
    const { result, reportNothingReopened, tracksRef } = await offer(withEdits)
    window.api.expandPaths = vi.fn<Api['expandPaths']>(async () => {
      tracksRef.current = [{ id: 'n', inputPath: '/music/n.wav', inFiles: true } as TrackItem]
      return []
    })
    await act(async () => result.current.reopen())
    expect(reportNothingReopened).not.toHaveBeenCalled()
  })

  it('says so and offers the session again when the files cannot even be asked for', async () => {
    const { result, reportNothingReopened } = await offer(withEdits)
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockRejectedValue(new Error('EIO'))
    await act(async () => result.current.reopen())
    expect(reportNothingReopened).toHaveBeenCalledTimes(1)
    expect(result.current.offered).toBe(1)
  })

  it('takes the offer away while it is being reopened, so it cannot be pressed twice', async () => {
    const { result, reportNothingReopened } = await offer(withEdits)
    let expand: (paths: string[]) => void = () => {}
    window.api.expandPaths = vi.fn<Api['expandPaths']>(
      () =>
        new Promise<string[]>((resolve) => {
          expand = resolve
        }),
    )
    await act(async () => void result.current.reopen())
    expect(result.current.offered).toBe(0)
    await act(async () => expand(withEdits.paths))
    expect(result.current.offered).toBe(0)
    expect(reportNothingReopened).not.toHaveBeenCalled()
  })

  // A session on a slow share takes seconds to read: its answer may come after the DJ loaded
  // something and took it out again, and by then it is no longer where they left off.
  it('offers nothing once a track has been loaded, not even when the list is empty again', async () => {
    let answer: (session: SessionData) => void = () => {}
    ;(window as unknown as { api: Partial<Api> }).api = {
      getLastSession: vi.fn<Api['getLastSession']>(
        () =>
          new Promise<SessionData>((resolve) => {
            answer = resolve
          }),
      ),
      saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
    }
    const row = { id: 'n', inputPath: '/music/n.wav', inFiles: true, meta: emptyMetadata() }
    const tracksRef = { current: [] as TrackItem[] }
    const store = createAppStore()
    const { result, rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths: vi.fn(),
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      { initialProps: { tracks: [] as TrackItem[] } },
    )
    rerender({ tracks: [row as TrackItem] })
    rerender({ tracks: [] })
    await act(async () => answer(withEdits))
    expect(result.current.offered).toBe(0)
  })

  it('saves only the Files rows, so a playlist-only row is gone after quitting', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const row = (inputPath: string, inFiles: boolean): TrackItem =>
      ({ id: inputPath, inputPath, inFiles, meta: emptyMetadata() }) as TrackItem
    const tracks = [row('/music/files.wav', true), row('/music/playlist.wav', false)]
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession).toHaveBeenCalledWith(
      ['/music/files.wav'],
      {},
      sessionViewOf(createAppStore().getState(), null, null, []),
      {},
      undefined,
    )
  })

  // Quitting inside the one-second debounce used to drop the last edits on the floor: the
  // timer died with the window and nothing wrote them. The page going away flushes the
  // pending save, through a call that finishes before the renderer is gone.
  it('writes the pending session when the window goes away inside the debounce', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
      saveLastSessionSync,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )

    window.dispatchEvent(new Event('pagehide'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()

    expect(saveLastSessionSync).toHaveBeenCalledWith(
      ['/music/a.wav'],
      {},
      sessionViewOf(createAppStore().getState(), null, null, []),
      {},
      undefined,
    )
    expect(saveLastSession).not.toHaveBeenCalled()
  })

  it('keeps offering Files back while only a source playlist has rows', async () => {
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi
        .fn<Api['getLastSession']>()
        .mockResolvedValue({ paths: ['/music/a.wav'], edits: {} }),
      saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
    }
    const playlistRow = {
      id: 'p',
      inputPath: '/music/p.wav',
      meta: emptyMetadata(),
    } as TrackItem
    const store = createAppStore()
    const tracksRef = { current: [playlistRow] }
    const { result, rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths: vi.fn(),
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      { initialProps: { tracks: [playlistRow] } },
    )
    await waitFor(() => expect(result.current.offered).toBe(1))
    rerender({ tracks: [{ ...playlistRow }] })
    expect(result.current.offered).toBe(1)
  })

  const savedView = {
    search: 'dub',
    sortBy: 'bpm',
    sortDir: 'desc',
    filters: { library: 'notInLibrary' },
    played: ['/music/a.wav'],
  }

  // Working through 700 tracks over two evenings: the reopen brings back the list the way it
  // was being read, not unfiltered and in the drop order.
  it('applies the saved list view when the reopen is accepted', async () => {
    const { store, result } = await offer({ ...withEdits, view: savedView })
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue(withEdits.paths)
    await act(async () => result.current.reopen())
    expect(store.getState()).toMatchObject({
      search: 'dub',
      sortBy: 'bpm',
      sortDir: 'desc',
      libraryFilter: 'notInLibrary',
      playedPaths: new Set(['/music/a.wav']),
    })
  })

  // The files and their view go to Tracks. Reopened with a program on screen, the view was
  // laid over that program's list and Tracks stayed behind it.
  it('brings Tracks forward before laying the saved view over the list', async () => {
    const { store, result, showTracks } = await offer({ ...withEdits, view: savedView })
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue(withEdits.paths)
    showTracks.mockImplementation(() => store.setState({ search: 'kept for Tracks' }))
    await act(async () => result.current.reopen())
    expect(showTracks).toHaveBeenCalledTimes(1)
    expect(store.getState().search).toBe('dub')
  })

  // The view belongs to the list it was saved with. Without the reopen the user is starting
  // something else, and a filter left over from yesterday would hide part of today's drop.
  it('leaves the list view untouched when the reopen is not taken', async () => {
    const { store } = await offer({ ...withEdits, view: savedView })
    expect(sessionViewOf(store.getState(), null, null, [])).toEqual(
      sessionViewOf(createAppStore().getState(), null, null, []),
    )
  })

  it('saves the list view when only a filter changes', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    const store = createAppStore()
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    act(() => store.setState({ libraryFilter: 'notInLibrary' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession).toHaveBeenLastCalledWith(
      ['/music/a.wav'],
      {},
      sessionViewOf(store.getState(), null, null, []),
      {},
      undefined,
    )
    expect(saveLastSession.mock.lastCall?.[2]).toMatchObject({
      filters: { library: 'notInLibrary' },
    })
  })

  it('saves the session when a track is heard, so quitting right after keeps it', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    const store = createAppStore()
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    act(() => store.setState({ playedPaths: new Set(['/music/a.wav']) }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession).toHaveBeenLastCalledWith(
      ['/music/a.wav'],
      {},
      sessionViewOf(store.getState(), null, null, []),
      {},
      undefined,
    )
    expect(saveLastSession.mock.lastCall?.[2]).toMatchObject({ played: ['/music/a.wav'] })
  })

  // The session holds the files of Tracks. Saved while a program was on screen, it took that
  // program's search and filter, and the next launch opened Tracks under them.
  it('saves the search, filter and selection kept for Tracks while another source is on screen', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    const store = createAppStore()
    store.setState({ search: 'typed in rekordbox', qualityFilter: 'suspect' })
    const kept = {
      search: 'dub',
      filters: { ...EMPTY_FILTER, format: 'MP3' },
      selectedPath: '/music/a.wav',
      selectedPaths: [],
    }
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => kept,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession.mock.lastCall?.[2]).toMatchObject(kept)
  })

  it('remembers which tracks were selected and the one open, for the reopen to land on', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
      { id: 'b', inputPath: '/music/b.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    const store = createAppStore()
    const { rerender } = renderHook(
      ({ selectedPath, selectedPaths }) =>
        useSessionPersistence({
          tracks,
          tracksRef: { current: tracks },
          addPaths: vi.fn(),
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath,
          selectedPaths,
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      {
        initialProps: {
          selectedPath: '/music/a.wav' as string | null,
          selectedPaths: ['/music/a.wav'],
        },
      },
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    rerender({ selectedPath: '/music/b.wav', selectedPaths: ['/music/a.wav', '/music/b.wav'] })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession.mock.lastCall?.[2]).toMatchObject({
      selectedPath: '/music/b.wav',
      selectedPaths: ['/music/a.wav', '/music/b.wav'],
    })
  })

  it('saves when only the selection grows, the open track staying the same', async () => {
    vi.useFakeTimers()
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
      { id: 'b', inputPath: '/music/b.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    const store = createAppStore()
    const { rerender } = renderHook(
      ({ selectedPath, selectedPaths }) =>
        useSessionPersistence({
          tracks,
          tracksRef: { current: tracks },
          addPaths: vi.fn(),
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath,
          selectedPaths,
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      {
        initialProps: {
          selectedPath: '/music/a.wav' as string | null,
          selectedPaths: ['/music/a.wav'],
        },
      },
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    rerender({ selectedPath: '/music/a.wav', selectedPaths: ['/music/a.wav', '/music/b.wav'] })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession.mock.lastCall?.[2]).toMatchObject({
      selectedPath: '/music/a.wav',
      selectedPaths: ['/music/a.wav', '/music/b.wav'],
    })
  })

  // The spot in the track moves every second without touching the list, so no change
  // schedules its save: it is taken as the window goes away, the one moment it is final.
  it('writes where the playing track was as the window goes away', async () => {
    vi.useFakeTimers()
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
      saveLastSessionSync,
    }
    const tracks = [
      { id: 'a', inputPath: '/music/a.wav', inFiles: true, meta: emptyMetadata() } as TrackItem,
    ]
    let time = 12
    renderHook(() =>
      useSessionPersistence({
        tracks,
        tracksRef: { current: tracks },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        selectedPath: '/music/a.wav',
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => ({ path: '/music/a.wav', time }),
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    time = 199
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSessionSync.mock.lastCall?.[2]).toMatchObject({
      playback: { path: '/music/a.wav', time: 199 },
    })
  })

  // Launching, not taking the reopen and quitting again must leave yesterday's session for
  // the launch after: the empty list was never saved this run, so leaving writes nothing.
  it('writes nothing as the window goes away when nothing was saved this run', async () => {
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
      saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
      saveLastSessionSync,
    }
    renderHook(() =>
      useSessionPersistence({
        tracks: [],
        tracksRef: { current: [] },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback: vi.fn(),
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSessionSync).not.toHaveBeenCalled()
  })

  it('hands the saved spot in the track to the player when the reopen is accepted', async () => {
    const resumePlayback = vi.fn()
    ;(window as unknown as { api: Partial<Api> }).api = {
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({
        ...withEdits,
        view: { playback: { path: '/music/a.wav', time: 199 } },
      }),
      saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
      expandPaths: vi.fn<Api['expandPaths']>().mockResolvedValue(withEdits.paths),
    }
    const store = createAppStore()
    const { result } = renderHook(() =>
      useSessionPersistence({
        tracks: [],
        tracksRef: { current: [] },
        addPaths: vi.fn(),
        reportNothingReopened: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        recovered: NONE,
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback,
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await waitFor(() => expect(result.current.offered).toBe(1))
    await act(async () => result.current.reopen())
    expect(resumePlayback).toHaveBeenCalledWith('/music/a.wav', 199)
  })

  // The rows are there before their sides are, for as long as a slow disk is still being walked.
  it('writes nothing while the session is being reopened, and once it is, all of it', async () => {
    const side: Side = {
      recordingId: 'rec',
      collapsed: false,
      cuts: [],
      declick: { mode: 'off', noise: 'off' },
      volume: 'none',
      each: { mode: 'peak', targetLufs: -9, truePeakDb: -1, peakDb: -1 },
      songs: [{ trackId: 'one', startSec: 0, endSec: 9, declick: { mode: 'off', noise: 'off' } }],
    }
    const rows = [
      { id: 'rec', inputPath: '/m/Side A.wav', inFiles: true, meta: emptyMetadata() },
      { id: 'one', inputPath: '/m/A1.wav', inFiles: true, meta: emptyMetadata() },
    ] as TrackItem[]
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({
        paths: rows.map((t) => t.inputPath),
        edits: {},
        sides: savedSides([side], rows),
      }),
      saveLastSession,
      saveLastSessionSync,
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      expandPaths: vi.fn<Api['expandPaths']>((paths) => Promise.resolve(paths)),
    }
    let walked = (): void => {}
    const addPaths = (): Promise<void> =>
      new Promise((resolve) => {
        walked = resolve
      })
    const store = createAppStore()
    const tracksRef: { current: TrackItem[] } = { current: [] }
    let sides: Side[] = []
    const { result, rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths,
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides,
          restoreSides: () => {
            sides = [side]
          },
        }),
      { initialProps: { tracks: [] as TrackItem[] } },
    )
    await waitFor(() => expect(result.current.offered).toBe(2))
    vi.useFakeTimers()
    await act(async () => void result.current.reopen())
    tracksRef.current = rows
    rerender({ tracks: rows })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000)
    })
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSession).not.toHaveBeenCalled()
    expect(saveLastSessionSync).not.toHaveBeenCalled()
    await act(async () => walked())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    vi.useRealTimers()
    expect(saveLastSession).toHaveBeenCalledTimes(1)
    expect(saveLastSession.mock.lastCall?.[0]).toEqual(rows.map((t) => t.inputPath))
    expect(saveLastSession.mock.lastCall?.[4]).toEqual(savedSides([side], rows))
  })

  // On a network drive that does not answer the read never ends, and what the DJ does meanwhile
  // on other files would be lost at quit.
  it('saves while a session without sides is being reopened, however long that takes', async () => {
    const row = (inputPath: string): TrackItem =>
      ({ id: inputPath, inputPath, inFiles: true, meta: emptyMetadata() }) as TrackItem
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      getLastSession: vi
        .fn<Api['getLastSession']>()
        .mockResolvedValue({ paths: ['/nas/old.wav'], edits: {}, sides: [] }),
      saveLastSession,
      saveLastSessionSync,
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      expandPaths: vi.fn<Api['expandPaths']>(() => new Promise(() => {})),
    }
    const store = createAppStore()
    const tracksRef: { current: TrackItem[] } = { current: [] }
    const { result, rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths: vi.fn(),
          reportNothingReopened: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      { initialProps: { tracks: [] as TrackItem[] } },
    )
    await waitFor(() => expect(result.current.offered).toBe(1))
    vi.useFakeTimers()
    await act(async () => void result.current.reopen())
    tracksRef.current = [row('/music/a.wav')]
    rerender({ tracks: tracksRef.current })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    tracksRef.current = [row('/music/a.wav'), row('/music/b.wav')]
    rerender({ tracks: tracksRef.current })
    window.dispatchEvent(new Event('pagehide'))
    vi.useRealTimers()
    expect(saveLastSession).toHaveBeenCalledTimes(1)
    expect(saveLastSession.mock.lastCall?.[0]).toEqual(['/music/a.wav'])
    expect(saveLastSessionSync.mock.lastCall?.[0]).toEqual(['/music/a.wav', '/music/b.wav'])
  })

  describe('reopen command', () => {
    const files = (path: string): TrackItem =>
      ({ id: path, inputPath: path, inFiles: true, meta: emptyMetadata() }) as TrackItem

    async function mount(
      session: SessionData,
      previous: SessionData | null,
      tracks: TrackItem[] = [],
    ) {
      const addPaths = vi.fn<(paths: string[]) => Promise<void>>().mockResolvedValue(undefined)
      const reportNothingReopened = vi.fn()
      ;(window as unknown as { api: Partial<Api> }).api = {
        getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue(session),
        saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
        loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(previous),
        expandPaths: vi.fn<Api['expandPaths']>((paths) => Promise.resolve(paths)),
      }
      const store = createAppStore()
      const { result } = renderHook(() =>
        useSessionPersistence({
          tracks,
          tracksRef: { current: tracks },
          addPaths,
          reportNothingReopened,
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          recovered: NONE,
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      )
      await waitFor(() => expect(window.api.loadPreviousSession).toHaveBeenCalled())
      await act(async () => {})
      return { result, addPaths, reportNothingReopened }
    }

    it('reopens the session the launch offers, while Files is empty', async () => {
      const { result, addPaths } = await mount(withEdits, null)
      expect(result.current.canReopen()).toBe(true)
      await act(async () => result.current.reopen())
      expect(addPaths).toHaveBeenCalledWith(withEdits.paths, withEdits.edits)
    })

    it('falls back to the session a new list replaced, since that list is what was lost', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { result, addPaths } = await mount({ paths: [], edits: {} }, previous)
      expect(result.current.canReopen()).toBe(true)
      await act(async () => result.current.reopen())
      expect(addPaths).toHaveBeenCalledWith(previous.paths, previous.edits)
    })

    it('is unavailable while Files has a row, so two sessions never mix', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { result } = await mount(withEdits, previous, [files('/music/new.wav')])
      expect(result.current.canReopen()).toBe(false)
    })

    it('loads once when run twice in a row, so a double press never imports every track twice', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { result, addPaths } = await mount(withEdits, previous)
      await act(async () => {
        result.current.reopen()
        result.current.reopen()
      })
      expect(addPaths).toHaveBeenCalledTimes(1)
    })

    it('loads once when the offer is accepted and the command runs before the import lands', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { result, addPaths } = await mount(withEdits, previous)
      let expand: (paths: string[]) => void = () => {}
      window.api.expandPaths = vi.fn<Api['expandPaths']>(
        () =>
          new Promise<string[]>((resolve) => {
            expand = resolve
          }),
      )
      await act(async () => {
        void result.current.reopen()
        await result.current.reopen()
      })
      await act(async () => expand(withEdits.paths))
      expect(addPaths).toHaveBeenCalledTimes(1)
      expect(addPaths).toHaveBeenCalledWith(withEdits.paths, withEdits.edits)
    })

    it('reopens the previous session as it is on disk when run, not as it was at launch', async () => {
      const atLaunch: SessionData = { paths: ['/music/launch.wav'], edits: {} }
      const now: SessionData = { paths: ['/music/now.wav'], edits: {} }
      const { result, addPaths } = await mount({ paths: [], edits: {} }, atLaunch)
      vi.mocked(window.api.loadPreviousSession).mockResolvedValue(now)
      await act(async () => result.current.reopen())
      expect(addPaths).toHaveBeenCalledWith(now.paths, now.edits)
    })

    // The command is on with what the disk held at launch: run after the files went, it did
    // nothing at all.
    it('says so when the previous session has no files left by the time it is run', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { result, addPaths, reportNothingReopened } = await mount(
        { paths: [], edits: {} },
        previous,
      )
      vi.mocked(window.api.loadPreviousSession).mockResolvedValue(null)
      await act(async () => result.current.reopen())
      expect(reportNothingReopened).toHaveBeenCalledTimes(1)
      expect(addPaths).not.toHaveBeenCalled()
    })

    it('offers the list just cleared once its empty save lands, not what the slot held at launch', async () => {
      vi.useFakeTimers()
      const cleared: SessionData = { paths: ['/music/cleared.wav'], edits: {} }
      const loadPreviousSession = vi
        .fn<Api['loadPreviousSession']>()
        .mockResolvedValueOnce(null)
        .mockResolvedValue(cleared)
      const addPaths = vi.fn<(paths: string[]) => Promise<void>>().mockResolvedValue(undefined)
      ;(window as unknown as { api: Partial<Api> }).api = {
        getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue({ paths: [], edits: {} }),
        saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
        loadPreviousSession,
        expandPaths: vi.fn<Api['expandPaths']>((paths) => Promise.resolve(paths)),
      }
      const tracksRef = { current: [files('/music/cleared.wav')] }
      const { result, rerender } = renderHook(
        ({ tracks }) =>
          useSessionPersistence({
            tracks,
            tracksRef,
            addPaths,
            reportNothingReopened: vi.fn(),
            seedRestoredEdits: vi.fn(),
            seedRestoredBaked: vi.fn(),
            store: createAppStore(),
            selectedPath: null,
            selectedPaths: [],
            selectRestored: vi.fn(),
            recovered: NONE,
            tracksListView: () => null,
            showTracks: vi.fn(),
            playbackPosition: () => null,
            resumePlayback: vi.fn(),
            sides: [],
            restoreSides: vi.fn(),
          }),
        { initialProps: { tracks: tracksRef.current } },
      )
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
      })
      tracksRef.current = []
      rerender({ tracks: [] })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
      })
      vi.useRealTimers()
      expect(window.api.saveLastSession).toHaveBeenLastCalledWith(
        [],
        {},
        expect.anything(),
        {},
        undefined,
      )
      expect(result.current.canReopen()).toBe(true)
      await act(async () => result.current.reopen())
      expect(addPaths).toHaveBeenCalledWith(cleared.paths, cleared.edits)
    })
  })
})

// A recording left behind by a crash comes to the list on its own at launch. The DJ has not begun
// anything with it, and the session of last night is still the one to go back to.
describe('with only the recordings recovered at launch in Tracks', () => {
  const row = (path: string): TrackItem =>
    ({ id: path, inputPath: path, inFiles: true, meta: emptyMetadata() }) as TrackItem
  const LEFT = '/rec/Sesión.wav'.normalize('NFD')
  const nfc = (path: string): string => path.normalize('NFC')
  const recovered: ReadonlySet<string> = new Set([nfc(LEFT)])
  const title = (text: string) => ({ meta: { ...emptyMetadata(), title: text } })
  // What auto-match stages on its own is an edit like any other.
  const edited = (path: string, text: string): TrackItem =>
    ({ ...row(path), ...title(text), diskSignature: 'of the file' }) as TrackItem
  const SESSION: SessionData = { paths: ['/music/a.wav', '/music/b.wav'], edits: {} }

  async function launch(last: SessionData | Promise<SessionData> = SESSION) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => void vi.useRealTimers())
    const saveLastSession = vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined)
    const saveLastSessionSync = vi.fn<Api['saveLastSessionSync']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      getLastSession: vi.fn(async () => last),
      saveLastSession,
      saveLastSessionSync,
      loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(null),
      expandPaths: vi.fn(async (paths: string[]) => paths),
    }
    const tracksRef: { current: TrackItem[] } = { current: [] }
    const addPaths = vi.fn().mockResolvedValue(undefined)
    const reportNothingReopened = vi.fn()
    const seedRestoredEdits = vi.fn()
    const seedRestoredBaked = vi.fn()
    const view = renderHook(
      ({ tracks, sides = [] }: { tracks: TrackItem[]; sides?: Side[] }) => {
        tracksRef.current = tracks
        return useSessionPersistence({
          tracks,
          tracksRef,
          recovered,
          addPaths,
          reportNothingReopened,
          seedRestoredEdits,
          seedRestoredBaked,
          store: createAppStore(),
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides,
          restoreSides: vi.fn(),
        })
      },
      { initialProps: { tracks: [] as TrackItem[] } },
    )
    const pass = (ms = 5_000): Promise<void> =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    await pass(0)
    return {
      ...view,
      pass,
      saveLastSession,
      saveLastSessionSync,
      addPaths,
      reportNothingReopened,
      seedRestoredEdits,
      seedRestoredBaked,
    }
  }

  it('goes on offering the last session, and leaves the saved one as it is', async () => {
    const { result, rerender, pass, saveLastSession, saveLastSessionSync } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await pass()
    expect(result.current.offered).toBe(2)
    expect(result.current.canReopen()).toBe(true)
    expect([...result.current.saved]).toEqual([])
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSession).not.toHaveBeenCalled()
    expect(saveLastSessionSync).not.toHaveBeenCalled()
  })

  // Looking at the row is what begins the write, and the list is empty by the time it is done.
  it('leaves the saved session as it is when they are taken out of the list', async () => {
    const { result, rerender, pass, saveLastSession } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await pass(500)
    rerender({ tracks: [] })
    await pass()
    expect(saveLastSession).not.toHaveBeenCalled()
    expect(result.current.offered).toBe(2)
  })

  it('leaves it as it is too when Surco quits just after', async () => {
    const { rerender, pass, saveLastSession, saveLastSessionSync } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await pass(500)
    rerender({ tracks: [] })
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSessionSync).not.toHaveBeenCalled()
    expect(saveLastSession).not.toHaveBeenCalled()
  })

  // Read from a share, the saved list can come after the recordings.
  it('waits for the last session to be read before it takes its place', async () => {
    let answer = (_: SessionData): void => {}
    const { result, rerender, pass, saveLastSession } = await launch(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    rerender({ tracks: [row(LEFT)] })
    await pass()
    expect(saveLastSession).not.toHaveBeenCalled()
    await act(async () => answer(SESSION))
    await pass()
    expect(result.current.offered).toBe(2)
    expect(saveLastSession).not.toHaveBeenCalled()
  })

  it('brings the session back beside them', async () => {
    const { result, rerender, pass, addPaths, reportNothingReopened } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await act(async () => void result.current.reopen())
    await pass(0)
    expect(addPaths).toHaveBeenCalledExactlyOnceWith(SESSION.paths, {})
    expect(reportNothingReopened).not.toHaveBeenCalled()
  })

  it('does not add one again that the session had too', async () => {
    const { result, rerender, pass, addPaths } = await launch({
      paths: [LEFT, '/music/a.wav'],
      edits: {},
    })
    rerender({ tracks: [row(LEFT)] })
    await act(async () => void result.current.reopen())
    await pass(0)
    expect(addPaths).toHaveBeenCalledExactlyOnceWith(['/music/a.wav'], {})
  })

  it('says so when none of the files of the session are there', async () => {
    const { result, rerender, pass, reportNothingReopened } = await launch()
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue([])
    rerender({ tracks: [row(LEFT)] })
    await act(async () => void result.current.reopen())
    await pass(0)
    expect(reportNothingReopened).toHaveBeenCalledTimes(1)
    expect(result.current.offered).toBe(2)
  })

  it('takes the offer away and saves as ever once the DJ adds something', async () => {
    const { result, rerender, pass, saveLastSession } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await pass()
    rerender({ tracks: [row(LEFT), row('/music/new.wav')] })
    await pass()
    expect(result.current.offered).toBe(0)
    expect(result.current.canReopen()).toBe(false)
    expect(saveLastSession.mock.lastCall?.[0]).toEqual([LEFT, '/music/new.wav'])
    expect([...result.current.saved]).toEqual([LEFT, '/music/new.wav'].map(nfc))
    // From then on they are tracks like any other.
    rerender({ tracks: [row(LEFT)] })
    await pass()
    expect(saveLastSession.mock.lastCall?.[0]).toEqual([LEFT])
  })

  it('saves them when there is no session to go back to', async () => {
    const { result, rerender, pass, saveLastSession } = await launch({ paths: [], edits: {} })
    expect([...result.current.saved]).toEqual([])
    rerender({ tracks: [row(LEFT)] })
    await pass()
    expect(saveLastSession.mock.lastCall?.[0]).toEqual([LEFT])
    expect([...result.current.saved]).toEqual([nfc(LEFT)])
  })

  // The session holds a list once it is on disk, which is when the recorder can forget what is in
  // it. Before that a crash would leave them in neither.
  it('says what the saved session has only once it is saved', async () => {
    const { result, rerender, pass, saveLastSession } = await launch({ paths: [], edits: {} })
    let written = (): void => {}
    saveLastSession.mockImplementation(
      () =>
        new Promise((resolve) => {
          written = resolve
        }),
    )
    rerender({ tracks: [row('/a.wav'), { ...row('/b.wav'), loadingMeta: true }] })
    await pass()
    expect(saveLastSession).not.toHaveBeenCalled()
    rerender({ tracks: [row('/a.wav'), row('/b.wav')] })
    await pass()
    expect(saveLastSession).toHaveBeenCalledTimes(1)
    expect([...result.current.saved]).toEqual([])
    await act(async () => written())
    expect([...result.current.saved]).toEqual(['/a.wav', '/b.wav'])
  })

  it('saves what was typed for them beside the session, which stays as it was', async () => {
    const session: SessionData = {
      paths: ['/music/a.wav'],
      edits: { '/music/a.wav': title('Staged') },
      view: { search: 'x' },
      baked: { '/music/a.wav': { dials: {} } },
      sides: [],
    }
    const { result, rerender, pass, saveLastSession } = await launch(session)
    rerender({ tracks: [edited(LEFT, 'Typed')] })
    await pass()
    expect(saveLastSession).toHaveBeenCalledExactlyOnceWith(
      session.paths,
      session.edits,
      session.view,
      session.baked,
      session.sides,
      { edits: { [LEFT]: title('Typed') }, baked: {} },
    )
    expect(result.current.offered).toBe(1)
    expect(result.current.canReopen()).toBe(true)
    expect([...result.current.saved]).toEqual([])
    rerender({ tracks: [] })
    await pass()
    expect(saveLastSession.mock.lastCall?.[0]).toEqual(session.paths)
    expect(saveLastSession.mock.lastCall?.[5]).toEqual({ edits: {}, baked: {} })
  })

  // The drive of a recording can be unplugged today, and it comes back another day.
  describe('with what was typed for one that is not in the list', () => {
    const AWAY = '/Volumes/Crates/away.wav'
    const away = { edits: { [AWAY]: title('Away') }, baked: { [AWAY]: { dials: {} } } }

    it('keeps it beside what is typed for the others', async () => {
      const { rerender, pass, saveLastSession } = await launch({ ...SESSION, recovered: away })
      rerender({ tracks: [edited(LEFT, 'Typed')] })
      await pass()
      expect(saveLastSession.mock.lastCall?.[5]).toEqual({
        edits: { [AWAY]: title('Away'), [LEFT]: title('Typed') },
        baked: away.baked,
      })
    })

    it('keeps it when the list of the DJ takes the place of the session', async () => {
      const { result, rerender, pass, saveLastSession } = await launch({
        ...SESSION,
        recovered: away,
      })
      rerender({ tracks: [row('/music/new.wav')] })
      await pass()
      expect(saveLastSession.mock.lastCall?.[0]).toEqual(['/music/new.wav'])
      expect(saveLastSession.mock.lastCall?.[5]).toEqual(away)
      expect([...result.current.saved]).toEqual(['/music/new.wav'])
    })

    it('lets go of it once it has been in the list', async () => {
      const { rerender, pass, saveLastSession } = await launch({
        ...SESSION,
        recovered: { edits: { [nfc(LEFT)]: title('Older') } },
      })
      rerender({ tracks: [edited(LEFT, 'Typed')] })
      await pass()
      expect(saveLastSession.mock.lastCall?.[5]).toEqual({
        edits: { [LEFT]: title('Typed') },
        baked: {},
      })
      rerender({ tracks: [] })
      await pass()
      expect(saveLastSession.mock.lastCall?.[5]).toEqual({ edits: {}, baked: {} })
      rerender({ tracks: [row('/music/new.wav')] })
      await pass()
      expect(saveLastSession.mock.lastCall?.[5]).toBeUndefined()
    })
  })

  // A network disk can hand back the accents of a name in its own way.
  it('knows them by their name however its accents are written', async () => {
    const { result, seedRestoredEdits } = await launch({
      paths: [],
      edits: {},
      recovered: { edits: { [LEFT]: title('Typed') } },
    })
    await act(() => result.current.seedRecovered([nfc(LEFT)]))
    expect(seedRestoredEdits).toHaveBeenCalledExactlyOnceWith({ [LEFT]: title('Typed') })
  })

  // Text typed a moment before quitting has started no write of its own.
  it('saves it too as Surco quits', async () => {
    const { rerender, pass, saveLastSession, saveLastSessionSync } = await launch()
    const view = { tracks: [row(LEFT)] }
    rerender(view)
    await pass()
    expect(saveLastSession).not.toHaveBeenCalled()
    view.tracks.splice(0, 1, edited(LEFT, 'Typed'))
    window.dispatchEvent(new Event('pagehide'))
    expect(saveLastSessionSync).toHaveBeenCalledExactlyOnceWith(
      SESSION.paths,
      {},
      undefined,
      undefined,
      undefined,
      { edits: { [LEFT]: title('Typed') }, baked: {} },
    )
  })

  // Saved beside the session, or in it by a run that quit before the recorder forgot them.
  it('gives them back what was typed for them the last time, and nothing of the others', async () => {
    const { result, seedRestoredEdits, seedRestoredBaked } = await launch({
      paths: ['/rec/in.wav', '/music/a.wav'],
      edits: {
        '/rec/in.wav': title('In the session'),
        '/music/a.wav': title('Staged'),
        '/rec/both.wav': title('Older'),
      },
      baked: { '/rec/in.wav': { dials: {} }, '/music/a.wav': { dials: {} } },
      recovered: {
        edits: {
          '/rec/beside.wav': { ...title('Beside'), coverPath: '/art.png' },
          '/rec/both.wav': title('Newer'),
          '/rec/gone.wav': title('Gone'),
        },
      },
      coverPreviews: { '/art.png': 'data:x' },
    })
    await act(() =>
      result.current.seedRecovered(['/rec/in.wav', '/rec/beside.wav', '/rec/both.wav']),
    )
    expect(seedRestoredEdits).toHaveBeenCalledExactlyOnceWith({
      '/rec/in.wav': title('In the session'),
      '/rec/beside.wav': { ...title('Beside'), coverPath: '/art.png', coverUrl: 'data:x' },
      '/rec/both.wav': title('Newer'),
    })
    expect(seedRestoredBaked).toHaveBeenCalledExactlyOnceWith({ '/rec/in.wav': { dials: {} } })
  })

  it('reopens the session without touching the rows that are there', async () => {
    const { result, rerender, pass, seedRestoredEdits, seedRestoredBaked } = await launch({
      paths: [LEFT, '/music/a.wav'],
      edits: { [LEFT]: title('Older'), '/music/a.wav': title('Staged') },
      baked: { [LEFT]: { dials: {} }, '/music/a.wav': { dials: {} } },
    })
    rerender({ tracks: [row(LEFT)] })
    await act(async () => void result.current.reopen())
    await pass(0)
    expect(seedRestoredEdits).toHaveBeenCalledExactlyOnceWith({
      '/music/a.wav': title('Staged'),
    })
    expect(seedRestoredBaked).toHaveBeenCalledExactlyOnceWith({ '/music/a.wav': { dials: {} } })
  })

  // Converting it in its place writes another file, and it is still not something the DJ brought.
  it('goes on offering the session when one of them is a file of another name', async () => {
    const { result, rerender, pass, saveLastSession } = await launch()
    rerender({ tracks: [row(LEFT)] })
    await pass()
    rerender({ tracks: [{ ...row(LEFT), inputPath: '/rec/Sesión.aiff' }] })
    await pass()
    expect(result.current.offered).toBe(2)
    expect(result.current.canReopen()).toBe(true)
    expect(saveLastSession).not.toHaveBeenCalled()
  })
})
