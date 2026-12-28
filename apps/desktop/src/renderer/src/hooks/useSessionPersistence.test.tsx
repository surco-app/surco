// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import type { Side } from '../../../shared/sides'
import type { SessionData } from '../../../shared/types'
import { createAppStore } from '../lib/appStore'
import { sessionViewOf } from '../lib/sessionView'
import { savedSides } from '../lib/sideSession'
import { dismissToastByExpiry, dismissToastByUser } from '../lib/toastQueue'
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
    clearPreviousSession: vi.fn<Api['clearPreviousSession']>().mockResolvedValue(undefined),
  }
  const store = createAppStore()
  const showTracks = vi.fn()
  const seedRestoredEdits = vi.fn()
  const seedRestoredBaked = vi.fn()
  renderHook(() =>
    useSessionPersistence({
      tracks: [],
      tracksRef: { current: [] },
      addPaths: vi.fn().mockResolvedValue(undefined),
      seedRestoredEdits,
      seedRestoredBaked,
      store,
      withdrawOffer: false,
      selectedPath: null,
      selectedPaths: [],
      selectRestored: vi.fn(),
      tracksListView: () => null,
      showTracks,
      playbackPosition: () => null,
      resumePlayback: vi.fn(),
      sides: [],
      restoreSides: vi.fn(),
    }),
  )
  await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
  return {
    store,
    toast: store.getState().toasts[0],
    saveLastSession,
    showTracks,
    seedRestoredEdits,
    seedRestoredBaked,
  }
}

const withEdits: SessionData = {
  paths: ['/music/a.wav'],
  edits: { '/music/a.wav': { meta: { title: 'Staged' } } as never },
}

describe('useSessionPersistence', () => {
  // What a file carries travels beside the edits: it is seeded before the rows exist, like
  // them, and a session with nothing else to say is offered and dropped as before.
  it('hands what the files carry to the rows it reopens', async () => {
    const baked = { '/music/a.wav': { dials: { noise: { value: 'medium', at: 1 } }, duration: 9 } }
    const { toast, seedRestoredBaked, seedRestoredEdits } = await offer({
      paths: ['/music/a.wav'],
      edits: {},
      baked: baked as never,
    })
    toast.action?.onAction()
    await waitFor(() => expect(seedRestoredBaked).toHaveBeenCalledExactlyOnceWith(baked))
    expect(seedRestoredEdits).toHaveBeenCalledWith({})
  })

  it('shows the picked cover on every track that shares it, sent once beside the edits', async () => {
    const meta = emptyMetadata()
    const { toast, seedRestoredEdits } = await offer({
      paths: ['/m/a.wav', '/m/b.wav', '/m/c.wav'],
      edits: {
        '/m/a.wav': { meta, coverPath: '/art/x.png' },
        '/m/b.wav': { meta, coverPath: '/art/x.png' },
        '/m/c.wav': { meta, coverPath: '/art/x.png', coverUrl: 'https://art/release.jpg' },
      },
      coverPreviews: { '/art/x.png': 'data:image/png;base64,X' },
    })
    toast.action?.onAction()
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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

  it('keeps a paths-only session when the offer ages out unseen, since the window can paint late', async () => {
    const { store, toast, saveLastSession } = await offer({ paths: ['/music/a.wav'], edits: {} })
    expect(toast.duration).toBeGreaterThan(0)
    dismissToastByExpiry(store, toast.id)
    expect(store.getState().toasts).toHaveLength(0)
    expect(saveLastSession).not.toHaveBeenCalled()
  })

  it('lets an offer with staged edits age out without dropping the saved session', async () => {
    const { store, toast, saveLastSession } = await offer(withEdits)
    expect(toast.duration).toBeGreaterThan(0)
    dismissToastByExpiry(store, toast.id)
    expect(store.getState().toasts).toHaveLength(0)
    expect(saveLastSession).not.toHaveBeenCalled()
  })

  it('drops a paths-only session when the offer is closed by hand', async () => {
    const { store, toast, saveLastSession } = await offer({ paths: ['/music/a.wav'], edits: {} })
    dismissToastByUser(store, toast.id)
    expect(saveLastSession).toHaveBeenCalledWith([], {})
  })

  it('still drops the saved session when the offer with edits is closed by hand', async () => {
    const { store, toast, saveLastSession } = await offer(withEdits)
    dismissToastByUser(store, toast.id)
    expect(saveLastSession).toHaveBeenCalledWith([], {})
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
    const { rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      { initialProps: { tracks: [playlistRow] } },
    )
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
    rerender({ tracks: [{ ...playlistRow }] })
    expect(store.getState().toasts).toHaveLength(1)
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
    const { store, toast } = await offer({ ...withEdits, view: savedView })
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue(withEdits.paths)
    await act(async () => toast.action?.onAction())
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
    const { store, toast, showTracks } = await offer({ ...withEdits, view: savedView })
    window.api.expandPaths = vi.fn<Api['expandPaths']>().mockResolvedValue(withEdits.paths)
    showTracks.mockImplementation(() => store.setState({ search: 'kept for Tracks' }))
    await act(async () => toast.action?.onAction())
    expect(showTracks).toHaveBeenCalledTimes(1)
    expect(store.getState().search).toBe('dub')
  })

  // The view belongs to the list it was saved with. Without the reopen the user is starting
  // something else, and a filter left over from yesterday would hide part of today's drop.
  it('leaves the list view untouched when the reopen is not taken', async () => {
    const { store, toast } = await offer({ ...withEdits, view: savedView })
    dismissToastByExpiry(store, toast.id)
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath,
          selectedPaths,
          selectRestored: vi.fn(),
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
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath,
          selectedPaths,
          selectRestored: vi.fn(),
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        withdrawOffer: false,
        selectedPath: '/music/a.wav',
        selectedPaths: [],
        selectRestored: vi.fn(),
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
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store: createAppStore(),
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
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
    renderHook(() =>
      useSessionPersistence({
        tracks: [],
        tracksRef: { current: [] },
        addPaths: vi.fn(),
        seedRestoredEdits: vi.fn(),
        seedRestoredBaked: vi.fn(),
        store,
        withdrawOffer: false,
        selectedPath: null,
        selectedPaths: [],
        selectRestored: vi.fn(),
        tracksListView: () => null,
        showTracks: vi.fn(),
        playbackPosition: () => null,
        resumePlayback,
        sides: [],
        restoreSides: vi.fn(),
      }),
    )
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
    await act(async () => store.getState().toasts[0].action?.onAction())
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
    const { rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths,
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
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
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
    vi.useFakeTimers()
    await act(async () => store.getState().toasts[0].action?.onAction())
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
    const { rerender } = renderHook(
      ({ tracks }) =>
        useSessionPersistence({
          tracks,
          tracksRef,
          addPaths: vi.fn(),
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
          tracksListView: () => null,
          showTracks: vi.fn(),
          playbackPosition: () => null,
          resumePlayback: vi.fn(),
          sides: [],
          restoreSides: vi.fn(),
        }),
      { initialProps: { tracks: [] as TrackItem[] } },
    )
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
    vi.useFakeTimers()
    await act(async () => store.getState().toasts[0].action?.onAction())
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
      ;(window as unknown as { api: Partial<Api> }).api = {
        getLastSession: vi.fn<Api['getLastSession']>().mockResolvedValue(session),
        saveLastSession: vi.fn<Api['saveLastSession']>().mockResolvedValue(undefined),
        loadPreviousSession: vi.fn<Api['loadPreviousSession']>().mockResolvedValue(previous),
        clearPreviousSession: vi.fn<Api['clearPreviousSession']>().mockResolvedValue(undefined),
        expandPaths: vi.fn<Api['expandPaths']>((paths) => Promise.resolve(paths)),
      }
      const store = createAppStore()
      const { result } = renderHook(() =>
        useSessionPersistence({
          tracks,
          tracksRef: { current: tracks },
          addPaths,
          seedRestoredEdits: vi.fn(),
          seedRestoredBaked: vi.fn(),
          store,
          withdrawOffer: false,
          selectedPath: null,
          selectedPaths: [],
          selectRestored: vi.fn(),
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
      return { store, result, addPaths }
    }

    it('reopens the offered session after the offer aged out unseen, while Files is empty', async () => {
      const { store, result, addPaths } = await mount(withEdits, null)
      dismissToastByExpiry(store, store.getState().toasts[0].id)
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
      const { store, result, addPaths } = await mount(withEdits, previous)
      dismissToastByExpiry(store, store.getState().toasts[0].id)
      await act(async () => {
        result.current.reopen()
        result.current.reopen()
      })
      expect(addPaths).toHaveBeenCalledTimes(1)
    })

    it('loads once when the offer is accepted and the command runs before the import lands', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { store, result, addPaths } = await mount(withEdits, previous)
      let expand: (paths: string[]) => void = () => {}
      window.api.expandPaths = vi.fn<Api['expandPaths']>(
        () =>
          new Promise<string[]>((resolve) => {
            expand = resolve
          }),
      )
      await act(async () => {
        void store.getState().toasts[0].action?.onAction()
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
            seedRestoredEdits: vi.fn(),
            seedRestoredBaked: vi.fn(),
            store: createAppStore(),
            withdrawOffer: false,
            selectedPath: null,
            selectedPaths: [],
            selectRestored: vi.fn(),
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

    it('offers nothing after the offer is closed by hand, since the ✕ said no to that list', async () => {
      const previous: SessionData = { paths: ['/music/old.wav'], edits: {} }
      const { store, result } = await mount(withEdits, previous)
      dismissToastByUser(store, store.getState().toasts[0].id)
      expect(window.api.clearPreviousSession).toHaveBeenCalled()
      expect(result.current.canReopen()).toBe(false)
    })
  })
})
