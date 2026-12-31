// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../../../shared/allTracks'
import type { DjApi } from '../../../shared/djApi'
import type { DjProgram } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { MATCHING_ID } from '../../../shared/matching'
import { PREPARE_ID, type PreparedLists } from '../../../shared/prepare'
import { RECENTLY_ADDED_ID } from '../../../shared/recentlyAdded'
import { type ReplacedEntry, TO_REVIEW_ID } from '../../../shared/toReview'
import type { PlaylistSource, SourceNode } from '../../../shared/types'
import { markOwnRemovals, takeOwnRemoval } from '../lib/ownRemovals'
import { endReviewRun, reviewQueueOf, startReviewRun } from '../lib/reviewRun'
import type { DjReads, ProgramReads } from '../test/api'
import { useRekordboxMembership } from './useRekordboxPlaylists'
import { readPlaylistAfresh, useSourceBrowser } from './useSourceBrowser'

afterEach(cleanup)
afterEach(() => vi.unstubAllEnvs())
afterEach(() => takeOwnRemoval('house'))
afterEach(endReviewRun)

function stubbedOnly(...layers: DjReads[]): DjApi {
  const pick = <K extends keyof ProgramReads>(p: DjProgram, op: K): ProgramReads[K] => {
    const found = layers.map((layer) => layer[p]?.[op]).findLast((fn) => fn !== undefined)
    if (!found) throw new TypeError(`${p}.${op} is not stubbed`)
    return found
  }
  return {
    available: vi.fn((p) => pick(p, 'available')()),
    tree: vi.fn((p) => pick(p, 'tree')()),
    recentCount: vi.fn((p) => pick(p, 'recentCount')()),
    trackCount: vi.fn((p) => pick(p, 'trackCount')()),
    playlist: vi.fn((p, id) => pick(p, 'playlist')(id)),
    membership: vi.fn((p, paths) => pick(p, 'membership')(paths)),
    collection: vi.fn((p) => pick(p, 'collection')()),
    matching: vi.fn((p) => pick(p, 'matching')()),
    playYears: vi.fn((p) => pick(p, 'playYears')()),
    playedTogether: vi.fn((p, ids) => pick(p, 'playedTogether')(ids)),
    editPlaylist: vi.fn((p, edit, label) => pick(p, 'editPlaylist')(edit, label)),
    hasSeparator: vi.fn((p) => pick(p, 'hasSeparator')()),
    match: vi.fn((p, action, pair, label) => pick(p, 'match')(action, pair, label)),
    matchAll: vi.fn((p, action, pairs) => pick(p, 'matchAll')(action, pairs)),
    cueQueue: vi.fn((p) => pick(p, 'cueQueue')()),
    applyCueQueue: vi.fn((p) => pick(p, 'applyCueQueue')()),
    discardCueQueue: vi.fn((p) => pick(p, 'discardCueQueue')()),
    withdrawEdits: vi.fn((p, opIds) => pick(p, 'withdrawEdits')(opIds)),
    cueQueueReady: vi.fn((p) => pick(p, 'cueQueueReady')()),
    onCueQueueChanged: vi.fn((p, cb) => pick(p, 'onCueQueueChanged')(cb)),
    onCueQueueApplied: vi.fn((p, cb) => pick(p, 'onCueQueueApplied')(cb)),
    exportCollection: vi.fn((p, payload) => pick(p, 'exportCollection')(payload)),
    pickLibraryPath: vi.fn((p) => pick(p, 'pickLibraryPath')()),
    running: vi.fn((p) => pick(p, 'running')()),
    askToApply: vi.fn(async () => {
      throw new TypeError('askToApply is not stubbed')
    }),
    quitProgram: vi.fn(async () => {
      throw new TypeError('quitProgram is not stubbed')
    }),
    openRekordbox: vi.fn(async () => {
      throw new TypeError('openRekordbox is not stubbed')
    }),
    onConfirmClose: vi.fn(() => {
      throw new TypeError('onConfirmClose is not stubbed')
    }),
    onConfirmCloseWithdrawn: vi.fn(() => {
      throw new TypeError('onConfirmCloseWithdrawn is not stubbed')
    }),
    answerConfirmClose: vi.fn(() => {
      throw new TypeError('answerConfirmClose is not stubbed')
    }),
    onSyncIssue: vi.fn((p, cb) => pick(p, 'onSyncIssue')(cb)),
    rekordboxAwaiting: vi.fn(() => {
      throw new TypeError('rekordboxAwaiting is not stubbed')
    }),
    onRekordboxAwaitingChanged: vi.fn(() => {
      throw new TypeError('onRekordboxAwaitingChanged is not stubbed')
    }),
  }
}

const defaultReads = (): DjReads => ({
  rekordbox: {
    available: vi.fn().mockResolvedValue(true),
    tree: vi.fn().mockResolvedValue([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }]),
    playlist: vi.fn().mockResolvedValue([{ path: '/m/a.wav', separator: false, meta: {} }]),
  },
  engine: {
    available: vi.fn().mockResolvedValue(true),
    tree: vi.fn().mockResolvedValue([{ id: '7', name: 'Friday', kind: 'playlist', count: 1 }]),
    playlist: vi.fn().mockResolvedValue([{ path: '/m/e.wav', separator: false, meta: {} }]),
  },
  traktor: {
    available: vi.fn().mockResolvedValue(false),
    tree: vi.fn().mockResolvedValue([{ id: 'u1', name: 'Saturday', kind: 'playlist', count: 1 }]),
    recentCount: vi.fn().mockResolvedValue(3),
    playlist: vi.fn().mockResolvedValue([{ path: '/m/t.wav', separator: false, meta: {} }]),
  },
  serato: {
    available: vi.fn().mockResolvedValue(false),
    tree: vi.fn().mockResolvedValue([{ id: 'Sets', name: 'Sets', kind: 'playlist', count: 1 }]),
    recentCount: vi.fn().mockResolvedValue(4),
    trackCount: vi.fn().mockResolvedValue(9),
    playlist: vi
      .fn()
      .mockResolvedValue([
        { path: '/m/s.mp3', separator: false, meta: {}, contentId: 'serato:/m/s.mp3' },
      ]),
  },
})

function setup(
  api: Record<string, unknown>,
  platform = 'darwin',
  onPlaylistGone: (name: string, source: string) => void = () => {},
  hiddenSources: PlaylistSource[] = [],
  matchingPathPairs: [string, string][] = [],
  replacedEntries: ReplacedEntry[] = [],
  gridReviews: GridReviewEntry[] = [],
  preparedLists: PreparedLists = {},
  player = false,
) {
  let focus: (focused: boolean) => void = () => {}
  const state: {
    hidden: PlaylistSource[]
    folders: string[] | null
    replaced: ReplacedEntry[]
    reviews: GridReviewEntry[]
    prepared: PreparedLists
  } = {
    hidden: hiddenSources,
    folders: null,
    replaced: replacedEntries,
    reviews: gridReviews,
    prepared: preparedLists,
  }
  ;(window as unknown as { api: unknown }).api = {
    platform,
    loadAppleMusicPlaylists: vi.fn().mockResolvedValue([]),
    loadAppleMusicPlaylistsCached: vi.fn().mockResolvedValue(null),
    loadAppleMusicPlaylistTracks: vi.fn(),
    loadAppleMusicLibraryPlaylistTracks: vi.fn().mockResolvedValue(null),
    loadAppleMusicPlaylistCached: vi.fn().mockResolvedValue(null),
    onWindowFocus: vi.fn((cb: (f: boolean) => void) => {
      focus = cb
      return () => {}
    }),
    ...api,
    dj: stubbedOnly(defaultReads(), (api.dj ?? {}) as DjReads),
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    () =>
      useSourceBrowser({
        onPlaylistGone,
        hiddenSources: state.hidden,
        matchingPathPairs,
        libraryFolders: state.folders,
        replacedEntries: state.replaced,
        gridReviews: state.reviews,
        preparedLists: state.prepared,
        player,
      }),
    {
      wrapper,
    },
  )
  return {
    ...hook,
    client,
    focus: () => focus(true),
    hide: (next: PlaylistSource[]) => {
      state.hidden = next
      hook.rerender()
    },
    pickFolders: (next: string[]) => {
      state.folders = next
      hook.rerender()
    },
    replace: (next: ReplacedEntry[]) => {
      state.replaced = next
      hook.rerender()
    },
    review: (next: GridReviewEntry[]) => {
      state.reviews = next
      hook.rerender()
    },
    prepare: (next: PreparedLists) => {
      state.prepared = next
      hook.rerender()
    },
  }
}

describe('useSourceBrowser', () => {
  it('offers Music on macOS, rekordbox when a collection is readable, and Engine DJ', async () => {
    const { result } = setup({})
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine']),
    )
  })

  it('offers Engine DJ in a release build too, now that its source is tested against Engine DJ and offered to every user', async () => {
    vi.stubEnv('DEV', false)
    const { result } = setup({})
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine']),
    )
  })

  it('hands back the same sources on a render that changes none of them, so the memoized editor that reads them does not re-render on every keystroke', async () => {
    const { result, rerender } = setup({})
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine']),
    )
    const before = result.current.sources
    rerender()
    expect(result.current.sources).toBe(before)
  })

  it('leaves out a source the user hid, whichever one it is', async () => {
    const { result } = setup({}, 'darwin', () => {}, ['appleMusic', 'engine'])
    await waitFor(() => expect(result.current.sources).toEqual(['rekordbox']))
  })

  it('offers nothing when every source is hidden, so no rail is drawn', async () => {
    const { result } = setup({}, 'darwin', () => {}, ['appleMusic', 'rekordbox', 'engine'])
    await waitFor(() => expect(window.api.dj.available).toHaveBeenCalledWith('rekordbox'))
    expect(result.current.sources).toEqual([])
  })

  it('goes back to the working list when the open source gets hidden, so no rows of a source off the rail stay on screen', async () => {
    const { result, hide } = setup({})
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine']),
    )
    act(() => result.current.selectSource('rekordbox'))
    expect(result.current.source).toBe('rekordbox')
    hide(['rekordbox'])
    expect(result.current.source).toBeNull()
    expect(result.current.sources).toEqual(['appleMusic', 'engine'])
  })

  it('leaves Engine DJ out on a machine without its library, as rekordbox is left out without a collection, so no tab shows for an app the DJ does not have', async () => {
    const { result } = setup(
      {
        dj: {
          rekordbox: { available: vi.fn().mockResolvedValue(false) },
          engine: { available: vi.fn().mockResolvedValue(false) },
        },
      },
      'win32',
    )
    await waitFor(() => expect(window.api.dj.available).toHaveBeenCalledWith('engine'))
    await waitFor(() => expect(window.api.dj.available).toHaveBeenCalledWith('rekordbox'))
    expect(result.current.sources).toEqual([])
  })

  it('says the Engine DJ library is missing only while Engine DJ is open and its database is not there', async () => {
    const engineAvailable = vi.fn().mockResolvedValue(false)
    const { result, focus } = setup({ dj: { engine: { available: engineAvailable } } })
    expect(result.current.libraryMissing).toBe(false)
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.libraryMissing).toBe(true))
    engineAvailable.mockResolvedValue(true)
    act(() => focus())
    await waitFor(() => expect(result.current.libraryMissing).toBe(false))
    act(() => result.current.selectSource('rekordbox'))
    expect(result.current.libraryMissing).toBe(false)
  })

  it('only sends Engine DJ’s tab to the missing-library notice, since rekordbox and Traktor without a collection have no tab to show it in', async () => {
    const rekordboxAvailable = vi.fn().mockResolvedValue(false)
    const traktorAvailable = vi.fn().mockResolvedValue(false)
    const { result } = setup({
      dj: {
        rekordbox: { available: rekordboxAvailable },
        traktor: { available: traktorAvailable },
      },
    })
    await waitFor(() => expect(rekordboxAvailable).toHaveBeenCalled())
    await waitFor(() => expect(traktorAvailable).toHaveBeenCalled())
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.tree).toBeDefined())
    expect(result.current.libraryMissing).toBe(false)
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toBeDefined())
    expect(result.current.libraryMissing).toBe(false)
  })

  it('offers Traktor after the other libraries when its collection is found, so it shows only where Traktor is installed', async () => {
    const { result } = setup({ dj: { traktor: { available: vi.fn().mockResolvedValue(true) } } })
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine', 'traktor']),
    )
  })

  it('offers Serato after Traktor when a Serato library is found, so its tab comes last on the rail', async () => {
    const { result } = setup({
      dj: {
        traktor: { available: vi.fn().mockResolvedValue(true) },
        serato: { available: vi.fn().mockResolvedValue(true) },
      },
    })
    await waitFor(() =>
      expect(result.current.sources).toEqual([
        'appleMusic',
        'rekordbox',
        'engine',
        'traktor',
        'serato',
      ]),
    )
  })

  it('leaves Serato out on a machine without a Serato library, so no tab shows for an app the DJ does not have', async () => {
    const seratoAvailable = vi.fn().mockResolvedValue(false)
    const { result, client } = setup({ dj: { serato: { available: seratoAvailable } } })
    await waitFor(() =>
      expect(client.getQueryState(['source-available', 'serato'])?.status).toBe('success'),
    )
    await waitFor(() =>
      expect(result.current.sources).toEqual(['appleMusic', 'rekordbox', 'engine']),
    )
  })

  it('adds Matching after All tracks in rekordbox, counting each track that has a partner once', async () => {
    const { result } = setup({
      dj: {
        rekordbox: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(9),
          matching: vi.fn().mockResolvedValue([
            ['1', '2'],
            ['2', '3'],
          ]),
        },
      },
    })
    await waitFor(() => expect(result.current.sources).toContain('rekordbox'))
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(MATCHING_ID))
    expect(result.current.tree?.[0]).toMatchObject({ id: ALL_TRACKS_ID })
    expect(result.current.tree?.[2]).toMatchObject({ name: 'sources.matching', count: 3 })
  })

  it('gives Traktor its own Matching entry with the pairs Surco keeps, block by block', async () => {
    const all = [
      {
        path: '/m/a.wav',
        separator: false,
        meta: {},
        preview: { title: 'Alpha', artist: '', durationSec: 1, cues: [] },
      },
      {
        path: '/m/b.wav',
        separator: false,
        meta: {},
        preview: { title: 'Bravo', artist: '', durationSec: 1, cues: [] },
      },
      {
        path: '/m/z.wav',
        separator: false,
        meta: {},
        preview: { title: 'Zulu', artist: '', durationSec: 1, cues: [] },
      },
    ]
    const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? all : []))
    const { result } = setup(
      {
        dj: {
          traktor: {
            available: vi.fn().mockResolvedValue(true),
            trackCount: vi.fn().mockResolvedValue(3),
            playlist,
          },
        },
      },
      'darwin',
      () => {},
      [],
      [['/m/b.wav', '/m/a.wav']],
    )
    await waitFor(() => expect(result.current.sources).toContain('traktor'))
    act(() => result.current.selectSource('traktor'))
    await waitFor(() =>
      expect(result.current.tree?.find((n) => n.id === MATCHING_ID)).toMatchObject({ count: 2 }),
    )
    act(() =>
      result.current.selectPlaylist(
        { id: MATCHING_ID, name: 'Matching', kind: 'playlist', count: 2 },
        [],
      ),
    )
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/b.wav', '/m/a.wav']),
    )
    expect(playlist).not.toHaveBeenCalledWith(MATCHING_ID)
  })

  describe('To review', () => {
    const row = (path: string) => ({
      path,
      separator: false,
      meta: {},
      preview: {
        title: path,
        artist: '',
        durationSec: 1,
        cues: [{ ms: 1000, kind: 0, color: null }],
      },
    })
    const replaced = (
      newPath: string,
      replacedAt: number,
      shift: ReplacedEntry['shift'],
      pending: DjProgram[] = ['rekordbox'],
    ): ReplacedEntry => ({ newPath, oldPath: `${newPath}.old`, replacedAt, shift, pending })
    const allTracks = [row('/m/a.flac'), row('/m/b.flac'), row('/m/c.flac')]
    const rekordbox = (
      playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : [])),
    ) => ({
      dj: {
        rekordbox: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(3),
          playlist,
        },
      },
    })

    // To review sits below the two lists the DJ reaches for most, the whole collection and
    // what just came in, so opening the library never lands on a chore first.
    it('adds To review right below Recently added, counting the tracks still to review here', async () => {
      const { result } = setup(
        rekordbox(),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 }), replaced('/m/b.flac', 2, { moved: -40 })],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      expect(result.current.tree?.map((n) => n.id).slice(0, 3)).toEqual([
        ALL_TRACKS_ID,
        RECENTLY_ADDED_ID,
        TO_REVIEW_ID,
      ])
      expect(result.current.tree?.[2]).toEqual({
        id: TO_REVIEW_ID,
        name: 'sources.toReview',
        kind: 'playlist',
        count: 2,
      })
    })

    // The grid block of the editor keeps the place of its line to To review while the whole
    // collection is read, and lets it go once the list is there to show.
    it('tells that To review is being read until the whole collection is in', async () => {
      let readAll: (rows: typeof allTracks) => void = () => {}
      const playlist = vi.fn((id: string) =>
        id === ALL_TRACKS_ID
          ? new Promise<typeof allTracks>((resolve) => {
              readAll = resolve
            })
          : Promise.resolve([]),
      )
      const { result } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 })],
      )
      expect(result.current.toReviewReading).toBe(false)
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.toReviewReading).toBe(true))
      expect(result.current.tree?.some((n) => n.id === TO_REVIEW_ID) ?? false).toBe(false)

      act(() => readAll(allTracks))

      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      expect(result.current.toReviewReading).toBe(false)
    })

    // A track reviewed or never replaced for this program has nothing to check here, and
    // an empty node would only ask the DJ to open a list with nothing in it.
    it('hides To review when nothing is left to review in this program', async () => {
      const { result } = setup(
        rekordbox(),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 }, ['traktor'])],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[1]?.id).toBe(RECENTLY_ADDED_ID))
      await act(async () => {})
      expect(result.current.tree?.some((n) => n.id === TO_REVIEW_ID)).toBe(false)
    })

    // The tracks Surco could not line up are the ones whose cues are surely off; they
    // come first so the DJ fixes those before the ones that only moved.
    it('opens To review with the unmoved tracks first', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [
          replaced('/m/a.flac', 3, { moved: 120 }),
          replaced('/m/b.flac', 1, { unmoved: 'noMatch' }),
          replaced('/m/c.flac', 2, { moved: 0 }),
        ],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      act(() => result.current.selectPlaylist(result.current.tree?.[2] as SourceNode, []))
      await waitFor(() =>
        expect(result.current.entries?.map((e) => e.path)).toEqual([
          '/m/b.flac',
          '/m/a.flac',
          '/m/c.flac',
        ]),
      )
      expect(playlist).not.toHaveBeenCalledWith(TO_REVIEW_ID)
    })

    // Reading a whole rekordbox collection with previews takes seconds on a big library,
    // and the window gets the focus back on every alt-tab: only counting the node must not
    // cost that each time. Opening the node, or All tracks, reads what rekordbox holds now.
    it('reads the whole collection again only when To review or All tracks is opened after the focus comes back', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result, focus } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 })],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      act(() => result.current.selectPlaylist(result.current.tree?.[1] as SourceNode, []))
      const wholeReads = () => playlist.mock.calls.filter(([id]) => id === ALL_TRACKS_ID).length
      const treeReads = () =>
        vi.mocked(window.api.dj.tree).mock.calls.filter(([p]) => p === 'rekordbox').length
      expect(wholeReads()).toBe(1)
      const trees = treeReads()
      act(() => focus())
      await waitFor(() => expect(treeReads()).toBeGreaterThan(trees))
      await act(async () => {})
      expect(wholeReads()).toBe(1)
      act(() => result.current.selectPlaylist(result.current.tree?.[2] as SourceNode, []))
      await waitFor(() => expect(wholeReads()).toBe(2))
      act(() => focus())
      await waitFor(() => expect(wholeReads()).toBe(3))
    })

    // The cue flow preview picks its track from the same All tracks read. While it is open
    // it is shown, not only counted, so a focus refreshes it as it always did.
    it('still reads All tracks on focus while another view shows it, such as the flow preview', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result, focus, client } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 })],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      const wholeReads = () => playlist.mock.calls.filter(([id]) => id === ALL_TRACKS_ID).length
      const preview = new QueryObserver(client, {
        queryKey: ['source-playlist', 'rekordbox', ALL_TRACKS_ID],
        staleTime: Number.POSITIVE_INFINITY,
      })
      const stop = preview.subscribe(() => {})
      try {
        act(() => focus())
        await waitFor(() => expect(wholeReads()).toBe(2))
      } finally {
        stop()
      }
    })

    it('reads All tracks fresh when it is opened after the focus came back', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result, focus } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 })],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      act(() => result.current.selectPlaylist(result.current.tree?.[1] as SourceNode, []))
      const wholeReads = () => playlist.mock.calls.filter(([id]) => id === ALL_TRACKS_ID).length
      act(() => focus())
      await act(async () => {})
      expect(wholeReads()).toBe(1)
      act(() => result.current.selectPlaylist(result.current.tree?.[0] as SourceNode, []))
      await waitFor(() => expect(wholeReads()).toBe(2))
    })

    // A grid Surco saved on its own is in the DJ's library with nothing else to say so: with
    // no conversion waiting, the list still has to be there.
    it('adds To review for a grid Surco adjusted or set aside, with no conversion waiting', async () => {
      const grid = { bpm: 120, anchorMs: 0 }
      const aside: GridReviewEntry = {
        collection: '',
        contentId: '7',
        path: '/m/c.flac',
        label: 'c',
        at: 1,
        state: { kind: 'aside', reason: { kind: 'cueJump', ms: 40 } },
      }
      const adjusted: GridReviewEntry = {
        collection: '',
        contentId: '8',
        path: '/m/a.flac',
        label: 'a',
        at: 1,
        state: {
          kind: 'adjusted',
          beforeMs: 38,
          afterMs: 3,
          zones: 1,
          was: { grid, cues: [], flowId: '' },
          left: { grid, cues: [] },
        },
      }
      // The rows are told by the handle rekordbox gives each track, not by where its file is.
      const rows = [
        { ...row('/out/a.aiff'), contentId: '8' },
        row('/m/b.flac'),
        { ...row('/m/c.flac'), contentId: '7' },
      ]
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? rows : []))
      const { result } = setup(
        rekordbox(playlist),
        'darwin',
        () => {},
        [],
        [],
        [],
        [adjusted, aside],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      expect(result.current.tree?.[2]?.count).toBe(2)
      act(() => result.current.selectPlaylist(result.current.tree?.[2] as SourceNode, []))
      await waitFor(() =>
        expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/c.flac', '/out/a.aiff']),
      )
    })

    // A decided track leaves To review under the quick review, and with its row the editor the
    // review is showing would unmount, the tracks after it moving up under the DJ.
    it('keeps the rows of a quick review in To review while it lasts', async () => {
      const aside = (contentId: string, path: string): GridReviewEntry => ({
        collection: '',
        contentId,
        path,
        label: `Track ${contentId}`,
        at: 1,
        state: { kind: 'aside', reason: { kind: 'cueJump', ms: 40 } },
      })
      const entries = [aside('7', '/m/c.flac'), aside('8', '/m/a.flac')]
      const rows = [
        { ...row('/m/a.flac'), contentId: '8' },
        { ...row('/m/c.flac'), contentId: '7' },
      ]
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? rows : []))
      const { result, review } = setup(rekordbox(playlist), 'darwin', () => {}, [], [], [], entries)
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      act(() => result.current.selectPlaylist(result.current.tree?.[2] as SourceNode, []))
      await waitFor(() => expect(result.current.entries).toHaveLength(2))
      act(() => startReviewRun(reviewQueueOf(entries, ['7', '8'])))
      review([entries[1]])
      await act(async () => {})
      expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/c.flac', '/m/a.flac'])
      act(() => endReviewRun())
      await waitFor(() => expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/a.flac']))
    })

    // Reviewing the last track is the DJ finishing the job; telling them the list went
    // away in rekordbox would read as something having gone wrong.
    it('goes back to the tree without a "playlist deleted" notice when the last track is reviewed', async () => {
      const onPlaylistGone = vi.fn()
      const { result, replace } = setup(
        rekordbox(),
        'darwin',
        onPlaylistGone,
        [],
        [],
        [replaced('/m/a.flac', 1, { moved: 120 })],
      )
      act(() => result.current.selectSource('rekordbox'))
      await waitFor(() => expect(result.current.tree?.[2]?.id).toBe(TO_REVIEW_ID))
      act(() => result.current.selectPlaylist(result.current.tree?.[2] as SourceNode, []))
      await waitFor(() => expect(result.current.entries).toHaveLength(1))
      replace([])
      await waitFor(() => expect(result.current.playlist?.id).not.toBe(TO_REVIEW_ID))
      expect(onPlaylistGone).not.toHaveBeenCalled()
    })
  })

  // The list column is held with its skeleton while the counts say which playlist a program
  // opens on, or it popped in a few hundred ms after the tree on a first open. A library with
  // no tracks at all lets it go, so it never waits for a playlist that will not come.
  it('says the starting playlist is pending until the counts are read, and never for an empty library', async () => {
    let recent: (count: number) => void = () => {}
    const { result } = setup({
      dj: {
        serato: {
          available: vi.fn().mockResolvedValue(true),
          recentCount: vi.fn(
            () =>
              new Promise<number>((done) => {
                recent = done
              }),
          ),
          trackCount: vi.fn().mockResolvedValue(0),
        },
      },
    })
    await waitFor(() => expect(result.current.sources).toContain('serato'))
    expect(result.current.playlistPending).toBe(false)
    act(() => result.current.selectSource('serato'))
    expect(result.current.playlist).toBeNull()
    expect(result.current.playlistPending).toBe(true)
    await act(async () => recent(0))
    await waitFor(() => expect(result.current.playlistPending).toBe(false))
    expect(result.current.playlist).toBeNull()
  })

  it('stops pending once the starting playlist is known', async () => {
    const { result } = setup({ dj: { serato: { available: vi.fn().mockResolvedValue(true) } } })
    await waitFor(() => expect(result.current.sources).toContain('serato'))
    act(() => result.current.selectSource('serato'))
    expect(result.current.playlistPending).toBe(true)
    await waitFor(() => expect(result.current.playlist?.id).toBe(ALL_TRACKS_ID))
    expect(result.current.playlistPending).toBe(false)
  })

  it('reads the Serato tree, its counts and the picked crate from Serato’s own library, never from rekordbox’s', async () => {
    const rekordboxRecentCount = vi.fn().mockResolvedValue(1)
    const rekordboxTrackCount = vi.fn().mockResolvedValue(1)
    const { result } = setup({
      dj: {
        serato: { available: vi.fn().mockResolvedValue(true) },
        rekordbox: { recentCount: rekordboxRecentCount, trackCount: rekordboxTrackCount },
      },
    })
    await waitFor(() => expect(result.current.sources).toContain('serato'))
    act(() => result.current.selectSource('serato'))
    await waitFor(() => expect(result.current.tree).toHaveLength(3))
    expect(result.current.tree?.[0]).toMatchObject({ id: ALL_TRACKS_ID, count: 9 })
    expect(result.current.tree?.[1]).toMatchObject({ id: RECENTLY_ADDED_ID, count: 4 })
    expect(result.current.tree?.[2].name).toBe('Sets')
    act(() =>
      result.current.selectPlaylist({ id: 'Sets', name: 'Sets', kind: 'playlist', count: 1 }, []),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('serato', 'Sets')
    expect(rekordboxRecentCount).not.toHaveBeenCalled()
    expect(rekordboxTrackCount).not.toHaveBeenCalled()
    expect(result.current.canInsertSeparator).toBe(false)
  })

  it('reads the Traktor tree, with Recently added first, and the picked playlist from the collection', async () => {
    const { result } = setup({ dj: { traktor: { available: vi.fn().mockResolvedValue(true) } } })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    expect(result.current.tree?.[0]).toMatchObject({ id: RECENTLY_ADDED_ID, count: 3 })
    expect(result.current.tree?.[1].name).toBe('Saturday')
    act(() =>
      result.current.selectPlaylist({ id: 'u1', name: 'Saturday', kind: 'playlist', count: 1 }, []),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('traktor', 'u1')
  })

  it('reads the Engine DJ tree and the picked playlist from the Engine library', async () => {
    const { result } = setup({})
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree?.map((n) => n.name)).toEqual(['Friday']))
    act(() =>
      result.current.selectPlaylist({ id: '7', name: 'Friday', kind: 'playlist', count: 1 }, []),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('engine', '7')
  })

  // Music only reports how many rows a playlist has, repeats included, while the list shows
  // each file once: the tree said 3 beside a list of 2. Once the rows are read, the tree
  // counts what the list will hold (a file-less row still counts, as rekordbox's does).
  it('counts a read Music playlist by its distinct tracks, as the list shows them', async () => {
    const { result } = setup({
      loadAppleMusicPlaylists: vi
        .fn()
        .mockResolvedValue([{ persistentId: 'P1', name: 'Friday', count: 4 }]),
      loadAppleMusicPlaylistTracks: vi.fn().mockResolvedValue({
        paths: ['/m/a.wav', '/m/b.wav', '/m/a.wav'],
        persistentIds: {},
        meta: {},
        missing: 1,
      }),
    })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(4))
    act(() =>
      result.current.selectPlaylist({ id: 'P1', name: 'Friday', kind: 'playlist', count: 4 }, []),
    )
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(3))
  })

  describe('Prepare', () => {
    const row = (path: string) => ({ path, separator: false, meta: {} })
    const allTracks = [row('/m/a.flac'), row('/m/b.flac'), row('/m/c.flac')]
    const rekordbox = (
      playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : [])),
    ) => ({
      dj: {
        rekordbox: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(3),
          playlist,
        },
      },
    })
    const inOrder = (...paths: string[]): PreparedLists => ({
      rekordbox: paths.map((path) => ({ path })),
    })
    const open = (
      lists: PreparedLists,
      { api = rekordbox(), replaced = [] as ReplacedEntry[], player = false, gone = vi.fn() } = {},
    ) => {
      const hook = setup(api, 'darwin', gone, [], [], replaced, [], lists, player)
      act(() => hook.result.current.selectSource('rekordbox'))
      return { ...hook, gone }
    }
    const nodeOf = (result: ReturnType<typeof open>['result']) =>
      result.current.tree?.find((n) => n.id === PREPARE_ID)
    const openPrepare = async (result: ReturnType<typeof open>['result']) => {
      await waitFor(() => expect(nodeOf(result)).toBeDefined())
      act(() => result.current.selectPlaylist(nodeOf(result) as SourceNode, []))
    }

    it('adds Prepare right below To review, counting its tracks', async () => {
      const { result } = open(inOrder('/m/a.flac', '/m/b.flac'), {
        replaced: [
          {
            newPath: '/m/c.flac',
            oldPath: '/m/c.old',
            replacedAt: 1,
            shift: { moved: 1 },
            pending: ['rekordbox'],
          },
        ],
      })
      await waitFor(() => expect(result.current.tree?.[3]?.id).toBe(PREPARE_ID))
      expect(result.current.tree?.map((n) => n.id).slice(0, 4)).toEqual([
        ALL_TRACKS_ID,
        RECENTLY_ADDED_ID,
        TO_REVIEW_ID,
        PREPARE_ID,
      ])
      expect(result.current.tree?.[3]).toEqual({
        id: PREPARE_ID,
        name: 'sources.prepare',
        kind: 'playlist',
        count: 2,
      })
    })

    it('draws no Prepare while it is empty', async () => {
      const { result } = open({ rekordbox: [] })
      await waitFor(() => expect(result.current.tree?.[1]?.id).toBe(RECENTLY_ADDED_ID))
      await act(async () => {})
      expect(nodeOf(result)).toBeUndefined()
      expect(result.current.prepared).toEqual([])
    })

    it('shows each program only its own list', async () => {
      const { result } = open({ traktor: [{ path: '/m/a.flac' }] })
      await waitFor(() => expect(result.current.tree?.[1]?.id).toBe(RECENTLY_ADDED_ID))
      await act(async () => {})
      expect(nodeOf(result)).toBeUndefined()
    })

    it('stops counting a track deleted from the program', async () => {
      const { result, prepare } = open(inOrder('/m/a.flac', '/m/gone.flac'))
      await waitFor(() => expect(nodeOf(result)?.count).toBe(1))
      act(() => prepare(inOrder('/m/gone.flac')))
      await waitFor(() => expect(nodeOf(result)).toBeUndefined())
    })

    it('opens Prepare in its own order without asking the program for it', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result } = open(inOrder('/m/c.flac', '/m/a.flac'), { api: rekordbox(playlist) })
      await openPrepare(result)
      expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/c.flac', '/m/a.flac'])
      expect(result.current.prepared).toEqual(result.current.entries)
      expect(playlist.mock.calls.map(([id]) => id)).not.toContain(PREPARE_ID)
    })

    it('keeps Prepare in the player', async () => {
      const { result } = open(inOrder('/m/a.flac'), { player: true })
      await openPrepare(result)
      await act(async () => {})
      expect(nodeOf(result)?.count).toBe(1)
      expect(result.current.playlist?.id).toBe(PREPARE_ID)
    })

    it('goes back to the starting playlist without a notice when Prepare empties', async () => {
      const { result, prepare, gone } = open(inOrder('/m/a.flac'))
      await openPrepare(result)
      act(() => prepare({}))
      await waitFor(() => expect(result.current.playlist?.id).toBe(ALL_TRACKS_ID))
      expect(gone).not.toHaveBeenCalled()
    })

    it('keeps Prepare open while the collection is read again from scratch', async () => {
      const { result, client, gone } = open(inOrder('/m/a.flac'))
      await openPrepare(result)
      act(() => client.removeQueries({ queryKey: ['source-playlist', 'rekordbox', ALL_TRACKS_ID] }))
      await act(async () => {})
      expect(result.current.playlist?.id).toBe(PREPARE_ID)
      expect(gone).not.toHaveBeenCalled()
    })

    it('says that Prepare could not be read instead of loading for ever', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result, client, gone } = open(inOrder('/m/a.flac'), { api: rekordbox(playlist) })
      await openPrepare(result)
      playlist.mockRejectedValue(new Error('unreadable'))
      act(() => {
        void client.resetQueries({ queryKey: ['source-playlist', 'rekordbox', ALL_TRACKS_ID] })
      })
      await waitFor(() => expect(result.current.entriesFailed).toBe(true))
      expect(result.current.entriesLoading).toBe(false)
      expect(result.current.playlist?.id).toBe(PREPARE_ID)
      expect(gone).not.toHaveBeenCalled()
    })

    it('reads the whole collection again only when Prepare is opened after the focus comes back', async () => {
      const playlist = vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? allTracks : []))
      const { result, focus } = open(inOrder('/m/a.flac'), { api: rekordbox(playlist) })
      await waitFor(() => expect(nodeOf(result)).toBeDefined())
      act(() => result.current.selectPlaylist(result.current.tree?.[1] as SourceNode, []))
      const wholeReads = () => playlist.mock.calls.filter(([id]) => id === ALL_TRACKS_ID).length
      act(() => focus())
      await act(async () => {})
      expect(wholeReads()).toBe(1)
      await openPrepare(result)
      await waitFor(() => expect(wholeReads()).toBe(2))
    })
  })

  describe('a long Music playlist', () => {
    const stretch = (from: number, count: number, total: number) => ({
      paths: Array.from({ length: count }, (_, i) => `/m/${from + i}.wav`),
      persistentIds: {},
      meta: {},
      missing: 0,
      total,
    })
    const pending = <T,>() => {
      let resolve: (v: T) => void = () => {}
      const promise = new Promise<T>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }
    const FRIDAY = { id: 'P1', name: 'Friday', kind: 'playlist' as const, count: 450 }
    const openFriday = (
      load: ReturnType<typeof vi.fn>,
      other = false,
      library: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(null),
    ) => {
      const hook = setup({
        loadAppleMusicLibraryPlaylistTracks: library,
        loadAppleMusicPlaylists: vi
          .fn()
          .mockResolvedValue([
            { persistentId: 'P1', name: 'Friday', count: 450 },
            ...(other ? [{ persistentId: 'P2', name: 'Saturday', count: 1 }] : []),
          ]),
        loadAppleMusicPlaylistTracks: load,
      })
      act(() => hook.result.current.selectSource('appleMusic'))
      act(() => hook.result.current.selectPlaylist(FRIDAY, []))
      return hook
    }

    // Read through Music, a 2,044-track playlist took a minute, and the counts and filters
    // climbed 200 at a time while it did. The library database gives every row at once.
    it('reads the whole playlist from the library database at once, without asking Music', async () => {
      const load = vi.fn()
      const library = vi.fn().mockResolvedValue(stretch(1, 450, 450))
      const { result } = openFriday(load, false, library)
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      expect(library).toHaveBeenCalledWith('P1')
      expect(load).not.toHaveBeenCalled()
    })

    // The same read took 0.3 s one time and 14 s the next on a NAS. The last whole read
    // shows at once, every count right, and the fresh one replaces it whole.
    it('shows the last whole read while the database reads the playlist again', async () => {
      const fresh = pending<ReturnType<typeof stretch>>()
      const library = vi.fn(() => fresh.promise)
      const hook = setup({
        loadAppleMusicPlaylists: vi
          .fn()
          .mockResolvedValue([{ persistentId: 'P1', name: 'Friday', count: 450 }]),
        loadAppleMusicLibraryPlaylistTracks: library,
        loadAppleMusicPlaylistCached: vi.fn().mockResolvedValue(stretch(1, 450, 450)),
        loadAppleMusicPlaylistTracks: vi.fn(),
      })
      act(() => hook.result.current.selectSource('appleMusic'))
      act(() => hook.result.current.selectPlaylist(FRIDAY, []))
      await waitFor(() => expect(hook.result.current.entries).toHaveLength(450))
      expect(library).toHaveBeenCalledWith('P1')
      act(() => fresh.resolve(stretch(1, 451, 451)))
      await waitFor(() => expect(hook.result.current.entries).toHaveLength(451))
    })

    // Every count and filter is worked out from the rows on screen, so a row shown before
    // the rest arrive makes each of them read a number that is about to change.
    it('shows no row until Music has given every stretch, when the database cannot', async () => {
      const second = pending<ReturnType<typeof stretch>>()
      const load = vi.fn(async (_id: string, from: number) =>
        from === 1 ? stretch(1, 200, 450) : from === 201 ? second.promise : stretch(401, 50, 450),
      )
      const { result } = openFriday(load)
      await waitFor(() => expect(load).toHaveBeenCalledWith('P1', 201, 400))
      expect(result.current.entries).toBeUndefined()
      expect(result.current.entriesLoading).toBe(true)
      act(() => second.resolve(stretch(201, 200, 450)))
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      expect(load).toHaveBeenLastCalledWith('P1', 401, 600)
    })

    // A stretch failed once in the user's log (-1700) and took the 600 rows already shown
    // down with it; asking once more costs one stretch, failing costs the whole playlist.
    it('asks once more for a stretch Music failed, keeping the rows already read', async () => {
      let failed = false
      const load = vi.fn(async (_id: string, from: number) => {
        if (from === 201 && !failed) {
          failed = true
          throw new Error('Can’t make «class pPIS» into type Unicode text. (-1700)')
        }
        return from === 1
          ? stretch(1, 200, 450)
          : from === 201
            ? stretch(201, 200, 450)
            : stretch(401, 50, 450)
      })
      const { result } = openFriday(load)
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      expect(result.current.entriesFailed).toBe(false)
      expect(load.mock.calls.map(([, from]) => from)).toEqual([1, 201, 201, 401])
    })

    // The tree read "200" beside a 2,044-track playlist while its stretches came in: the
    // count of what was read stands only once all of it has been.
    it('keeps the count Music gives until every stretch is read', async () => {
      const second = pending<ReturnType<typeof stretch>>()
      const load = vi.fn(async (_id: string, from: number) =>
        from === 1 ? stretch(1, 200, 450) : from === 201 ? second.promise : stretch(401, 49, 450),
      )
      const { result } = openFriday(load)
      await waitFor(() => expect(load).toHaveBeenCalledWith('P1', 201, 400))
      await waitFor(() => expect(result.current.tree?.[0].count).toBe(450))
      act(() => second.resolve(stretch(201, 200, 450)))
      await waitFor(() => expect(result.current.entries).toHaveLength(449))
      await waitFor(() => expect(result.current.tree?.[0].count).toBe(449))
    })

    it('stops asking Music for a playlist once another is opened', async () => {
      const second = pending<ReturnType<typeof stretch>>()
      const load = vi.fn(async (_id: string, from: number) =>
        from === 1 ? stretch(1, 200, 600) : second.promise,
      )
      const { result } = openFriday(load, true)
      await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
      act(() =>
        result.current.selectPlaylist(
          { id: 'P2', name: 'Saturday', kind: 'playlist', count: 1 },
          [],
        ),
      )
      await act(async () => second.resolve(stretch(201, 200, 600)))
      await new Promise((r) => setTimeout(r, 50))
      expect(load.mock.calls.filter(([id]) => id === 'P1').map(([, from]) => from)).toEqual([
        1, 201,
      ])
    })

    it('keeps every row on screen while opening the Music tab again reads the playlist again', async () => {
      let rereading: ReturnType<typeof pending<ReturnType<typeof stretch>>> | null = null
      const load = vi.fn(async (_id: string, from: number) => {
        if (from === 1) return stretch(1, 200, 450)
        if (from === 201 && rereading) return rereading.promise
        return from === 201 ? stretch(201, 200, 450) : stretch(401, 50, 450)
      })
      const { result } = openFriday(load)
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      rereading = pending()
      act(() => result.current.selectSource(null))
      act(() => result.current.selectSource('appleMusic'))
      await waitFor(() => expect(load).toHaveBeenCalledTimes(5))
      expect(result.current.entries).toHaveLength(450)
    })

    // Measured 01/11: listing the playlists took 1.8 s and reading the open one again up to
    // 19 s, and both ran every time the window got the focus back. Music's playlists change
    // in Music, not while Surco is in front, so they are read again when the tab is opened.
    it('asks Music nothing when Surco gets the focus back', async () => {
      const library = vi.fn().mockResolvedValue(stretch(1, 450, 450))
      const { result, focus } = openFriday(vi.fn(), false, library)
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      const lists = vi.mocked(window.api.loadAppleMusicPlaylists)
      const listed = lists.mock.calls.length

      act(() => focus())
      await new Promise((r) => setTimeout(r, 20))

      expect(lists).toHaveBeenCalledTimes(listed)
      expect(library).toHaveBeenCalledOnce()
    })

    it('lists the playlists and reads the open one again when the Music tab is opened again', async () => {
      const library = vi.fn().mockResolvedValue(stretch(1, 450, 450))
      const { result } = openFriday(vi.fn(), false, library)
      await waitFor(() => expect(result.current.entries).toHaveLength(450))
      const lists = vi.mocked(window.api.loadAppleMusicPlaylists)
      const listed = lists.mock.calls.length

      act(() => result.current.selectSource(null))
      act(() => result.current.selectSource('appleMusic'))

      await waitFor(() => expect(library).toHaveBeenCalledTimes(2))
      expect(lists).toHaveBeenCalledTimes(listed + 1)
    })

    it('shows the playlists as last listed while Music lists them again', async () => {
      const fresh = pending<{ persistentId: string; name: string; count: number }[]>()
      const hook = setup({
        loadAppleMusicPlaylists: vi.fn(() => fresh.promise),
        loadAppleMusicPlaylistsCached: vi
          .fn()
          .mockResolvedValue([{ persistentId: 'P1', name: 'Friday', count: 450 }]),
      })
      act(() => hook.result.current.selectSource('appleMusic'))

      await waitFor(() => expect(hook.result.current.tree?.map((n) => n.name)).toContain('Friday'))
      act(() =>
        fresh.resolve([
          { persistentId: 'P1', name: 'Friday', count: 450 },
          { persistentId: 'P2', name: 'Saturday', count: 1 },
        ]),
      )
      await waitFor(() =>
        expect(hook.result.current.tree?.map((n) => n.name)).toContain('Saturday'),
      )
    })
  })

  it('loads the picked playlist rows', async () => {
    const { result } = setup({})
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('rekordbox', 'house')
  })

  it('re-reads which playlists the tracks are in when Surco gets the focus back, so an edit starts from what rekordbox holds now', async () => {
    const rekordboxMembership = vi.fn().mockResolvedValue({ '/m/a.wav': ['3000'] })
    const { focus } = setup({ dj: { rekordbox: { membership: rekordboxMembership } } })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    renderHook(
      () => {
        useSourceBrowser({ onPlaylistGone: () => {}, hiddenSources: [] })
        return useRekordboxMembership(['/m/a.wav'], true)
      },
      { wrapper },
    )
    await waitFor(() => expect(rekordboxMembership).toHaveBeenCalledTimes(1))
    act(() => focus())
    await waitFor(() => expect(rekordboxMembership).toHaveBeenCalledTimes(2))
  })

  it('re-reads the tree and the open playlist when Surco gets the focus back, to show what changed in rekordbox', async () => {
    const { result, focus } = setup({})
    act(() => result.current.selectSource('rekordbox'))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    const rekordboxTreeCalls = () =>
      vi.mocked(window.api.dj.tree).mock.calls.filter(([program]) => program === 'rekordbox').length
    const treeCalls = rekordboxTreeCalls()
    act(() => focus())
    await waitFor(() => expect(rekordboxTreeCalls()).toBeGreaterThan(treeCalls))
  })

  it('closes a playlist deleted in rekordbox once the refreshed tree no longer has it', async () => {
    const loadRekordboxTree = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }])
      .mockResolvedValue([])
    const { result, focus } = setup({ dj: { rekordbox: { tree: loadRekordboxTree } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    act(() => focus())
    await waitFor(() => expect(result.current.playlist).toBeNull())
  })

  // The list jumping back to the whole working list with no reason reads as Surco losing
  // the playlist; naming it is what tells the user it went away in rekordbox.
  it('names the playlist that was deleted in rekordbox while it was open', async () => {
    const loadRekordboxTree = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }])
      .mockResolvedValue([])
    const onPlaylistGone = vi.fn()
    const { result, focus } = setup(
      { dj: { rekordbox: { tree: loadRekordboxTree } } },
      'darwin',
      onPlaylistGone,
    )
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    act(() => focus())
    await waitFor(() => expect(result.current.playlist).toBeNull())
    expect(onPlaylistGone).toHaveBeenCalledTimes(1)
    expect(onPlaylistGone).toHaveBeenCalledWith('House', 'rekordbox')
  })

  // A playlist made while rekordbox was open has its real id from the start and waits in the
  // queue; the queue being written only drops the mark, so the list stays where it was.
  describe('a playlist made while rekordbox was open', () => {
    const WAITING = {
      id: '777',
      name: 'Bolo',
      kind: 'playlist' as const,
      count: 1,
      waiting: true as const,
    }
    const WRITTEN = { id: '777', name: 'Bolo', kind: 'playlist' as const, count: 1 }

    async function open(...later: SourceNode[][]) {
      const tree = vi.fn().mockResolvedValueOnce([WAITING])
      for (const next of later) tree.mockResolvedValueOnce(next)
      const onPlaylistGone = vi.fn()
      const made = setup({ dj: { rekordbox: { tree } } }, 'darwin', onPlaylistGone)
      act(() => made.result.current.selectSource('rekordbox'))
      await waitFor(() => expect(made.result.current.tree).toHaveLength(1))
      act(() => made.result.current.selectPlaylist(WAITING, []))
      return { ...made, onPlaylistGone }
    }

    it('keeps a waiting playlist open when the queue is written, with no rename', async () => {
      const { result, focus, onPlaylistGone } = await open([WRITTEN])
      act(() => focus())
      await waitFor(() => expect(result.current.tree?.[0]?.waiting).toBeUndefined())
      expect(result.current.playlist?.id).toBe('777')
      expect(onPlaylistGone).not.toHaveBeenCalled()
    })

    // Its queue was discarded: rekordbox never had it, so there is nothing deleted there to
    // tell about, and nothing to wait for either.
    it('closes a waiting playlist at once and says nothing when it leaves the tree', async () => {
      const { result, focus, onPlaylistGone } = await open([])
      vi.useFakeTimers()
      try {
        act(() => focus())
        await act(async () => {
          await vi.waitFor(() => expect(result.current.tree).toEqual([]))
        })
        expect(result.current.playlist).toBeNull()
        expect(onPlaylistGone).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('still tells when a playlist rekordbox had is deleted there', async () => {
      const { result, focus, onPlaylistGone } = await open([WRITTEN], [])
      act(() => focus())
      await waitFor(() => expect(result.current.tree?.[0]?.waiting).toBeUndefined())
      act(() => focus())
      await waitFor(() => expect(result.current.playlist).toBeNull())
      expect(onPlaylistGone).toHaveBeenCalledWith('Bolo', 'rekordbox')
    })
  })

  it('closes a playlist Surco itself deleted without saying it went away in rekordbox', async () => {
    const loadRekordboxTree = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }])
      .mockResolvedValue([])
    const onPlaylistGone = vi.fn()
    const { result, focus } = setup(
      { dj: { rekordbox: { tree: loadRekordboxTree } } },
      'darwin',
      onPlaylistGone,
    )
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    markOwnRemovals(['house'])
    act(() => focus())
    await waitFor(() => expect(result.current.playlist).toBeNull())
    expect(onPlaylistGone).not.toHaveBeenCalled()
  })

  // rekordbox mid-write fails one read; the playlist the user is looking at is still
  // there, and closing it would read as a deletion that never happened.
  it('keeps the open playlist when a refocus read of the tree fails', async () => {
    const loadRekordboxTree = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }])
      .mockRejectedValue(new Error('database is locked'))
    const { result, focus } = setup({ dj: { rekordbox: { tree: loadRekordboxTree } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    act(() => focus())
    await waitFor(() => expect(result.current.treeFailed).toBe(true))
    expect(result.current.playlist?.id).toBe('house')
  })

  it('shows the tree of the folder just picked in Settings, not the one picked before', async () => {
    const loadRekordboxTree = vi
      .fn()
      .mockResolvedValueOnce([{ id: 'house', name: 'House', kind: 'playlist', count: 1 }])
      .mockResolvedValue([{ id: 'techno', name: 'Techno', kind: 'playlist', count: 1 }])
    const { result, pickFolders } = setup({ dj: { rekordbox: { tree: loadRekordboxTree } } })
    pickFolders(['', '', ''])
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.some((n) => n.name === 'House')).toBe(true))
    pickFolders(['/Volumes/USB/rekordbox/master.db', '', ''])
    await waitFor(() => expect(result.current.tree?.some((n) => n.name === 'Techno')).toBe(true))
  })

  it('reads no library again when the settings first arrive, so opening Surco costs no extra read', async () => {
    const { result, pickFolders } = setup({})
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.some((n) => n.name === 'House')).toBe(true))
    const treeCalls = vi.mocked(window.api.dj.tree).mock.calls.length
    pickFolders(['', '', ''])
    await act(async () => {})
    expect(window.api.dj.tree).toHaveBeenCalledTimes(treeCalls)
  })

  // Each source is its own list: another source never shows this one's playlist, and coming
  // back finds the set the DJ left open instead of making them dig it out of the tree again.
  it('keeps each source’s open playlist apart and gives it back on return', async () => {
    const { result } = setup({})
    act(() => result.current.selectSource('rekordbox'))
    act(() =>
      result.current.selectPlaylist({ id: 'house', name: 'House', kind: 'playlist', count: 1 }, []),
    )
    act(() => result.current.selectSource('appleMusic'))
    expect(result.current.playlist).toBeNull()
    act(() => result.current.selectSource(null))
    expect(result.current.playlist).toBeNull()
    act(() => result.current.selectSource('rekordbox'))
    expect(result.current.playlist?.id).toBe('house')
  })

  it('puts Recently added first in rekordbox, above every playlist, with its count', async () => {
    const { result } = setup({ dj: { rekordbox: { recentCount: vi.fn().mockResolvedValue(12) } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    expect(result.current.tree?.[0]).toEqual({
      id: RECENTLY_ADDED_ID,
      name: 'sources.recentlyAdded',
      kind: 'playlist',
      count: 12,
    })
    expect(result.current.tree?.[1].id).toBe('house')
  })

  // Each row waited for its own count and came in on top, moving every playlist down under a
  // pointer already on one.
  it('shows All tracks, Recently added and Matching with the tree, before their counts are read', async () => {
    const later: Record<string, (value: never) => void> = {}
    const held = (name: string) =>
      vi.fn(
        () =>
          new Promise<never>((done) => {
            later[name] = done
          }),
      )
    const { result } = setup({
      dj: {
        rekordbox: {
          trackCount: held('all'),
          recentCount: held('recent'),
          matching: held('matching'),
        },
      },
    })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toBeDefined())
    const ids = [ALL_TRACKS_ID, RECENTLY_ADDED_ID, MATCHING_ID, 'house']
    expect(result.current.tree?.map((n) => n.id)).toEqual(ids)
    expect(result.current.tree?.slice(0, 3).map((n) => n.count)).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    await act(async () => {
      later.all(9 as never)
      later.recent(3 as never)
      later.matching([['1', '2']] as never)
    })
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(9))
    expect(result.current.tree?.map((n) => n.id)).toEqual(ids)
    expect(result.current.tree?.slice(0, 3).map((n) => n.count)).toEqual([9, 3, 2])
  })

  it.each(['rekordbox', 'engine', 'traktor'] as const)(
    'puts All tracks first in %s, the whole collection every other list is cut from, with Recently added right below',
    async (source) => {
      const dj: DjReads = {
        traktor: { available: vi.fn().mockResolvedValue(true) },
        rekordbox: { recentCount: vi.fn().mockResolvedValue(3) },
        engine: { recentCount: vi.fn().mockResolvedValue(3) },
      }
      dj[source] = { ...dj[source], trackCount: vi.fn().mockResolvedValue(2078) }
      const { result } = setup({ dj })
      act(() => result.current.selectSource(source))
      await waitFor(() => expect(result.current.tree).toHaveLength(3))
      expect(result.current.tree?.[0]).toEqual({
        id: ALL_TRACKS_ID,
        name: 'sources.allTracks',
        kind: 'playlist',
        count: 2078,
      })
      expect(result.current.tree?.[1].id).toBe(RECENTLY_ADDED_ID)
      act(() => result.current.selectPlaylist(result.current.tree?.[0] as SourceNode, []))
      await waitFor(() => expect(result.current.entries).toHaveLength(1))
      expect(window.api.dj.playlist).toHaveBeenCalledWith(source, ALL_TRACKS_ID)
    },
  )

  it('re-counts All tracks whenever the tree is re-read, so a track just added shows up', async () => {
    const rekordboxTrackCount = vi.fn().mockResolvedValueOnce(1).mockResolvedValue(2)
    const { result, focus } = setup({ dj: { rekordbox: { trackCount: rekordboxTrackCount } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(1))
    act(() => focus())
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(2))
  })

  it('reads as loading, not failed, when a playlist whose read was dropped is opened again', async () => {
    const loadRekordboxPlaylist = vi
      .fn()
      .mockRejectedValueOnce(new Error('superseded'))
      .mockReturnValue(new Promise(() => {}))
    const { result } = setup({ dj: { rekordbox: { playlist: loadRekordboxPlaylist } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    const house = result.current.tree?.[0] as SourceNode
    act(() => result.current.selectPlaylist(house, []))
    await waitFor(() => expect(result.current.entriesFailed).toBe(true))
    act(() => result.current.selectPlaylist({ ...house, id: 'other' }, []))
    act(() => result.current.selectPlaylist(house, []))
    await waitFor(() => expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(3))
    expect(result.current.entriesFailed).toBe(false)
    expect(result.current.entriesLoading).toBe(true)
  })

  it('leaves Recently added out of Music, which has its own', async () => {
    const rekordboxRecentCount = vi.fn().mockResolvedValue(12)
    const loadAppleMusicPlaylists = vi
      .fn()
      .mockResolvedValue([{ persistentId: 'P1', name: 'Friday', count: 4 }])
    const rekordboxTrackCount = vi.fn().mockResolvedValue(2078)
    const { result } = setup({
      dj: { rekordbox: { recentCount: rekordboxRecentCount, trackCount: rekordboxTrackCount } },
      loadAppleMusicPlaylists,
    })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    expect(result.current.tree?.[0].id).toBe('P1')
    expect(rekordboxRecentCount).not.toHaveBeenCalled()
    expect(rekordboxTrackCount).not.toHaveBeenCalled()
  })

  it('opens Recently added through the playlist read, so its rows behave like any playlist', async () => {
    const { result } = setup({ dj: { rekordbox: { recentCount: vi.fn().mockResolvedValue(1) } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() => result.current.selectPlaylist(result.current.tree?.[0] as SourceNode, []))
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('rekordbox', RECENTLY_ADDED_ID)
  })

  it('re-counts Recently added whenever the tree is re-read, so a track just added to rekordbox shows up', async () => {
    const rekordboxRecentCount = vi.fn().mockResolvedValueOnce(1).mockResolvedValue(2)
    const { result, focus } = setup({ dj: { rekordbox: { recentCount: rekordboxRecentCount } } })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(1))
    act(() => focus())
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(2))
  })

  it('puts Recently added first in Engine DJ too, above every playlist, with its count', async () => {
    const { result } = setup({ dj: { engine: { recentCount: vi.fn().mockResolvedValue(5) } } })
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    expect(result.current.tree?.[0]).toEqual({
      id: RECENTLY_ADDED_ID,
      name: 'sources.recentlyAdded',
      kind: 'playlist',
      count: 5,
    })
    expect(result.current.tree?.[1].id).toBe('7')
  })

  it('counts each library’s own Recently added, so switching sources never shows the other’s number', async () => {
    const { result } = setup({
      dj: {
        rekordbox: { recentCount: vi.fn().mockResolvedValue(12) },
        engine: { recentCount: vi.fn().mockResolvedValue(5) },
      },
    })
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(12))
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree?.[1]?.id).toBe('7'))
    expect(result.current.tree?.[0].count).toBe(5)
  })

  it.each(['traktor', 'engine'] as const)(
    'counts %s from its own collection, never from rekordbox’s, so the tab shows the numbers of the library it is on',
    async (source) => {
      const counts = {
        rekordbox: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(1),
        },
        traktor: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(1),
        },
        engine: {
          recentCount: vi.fn().mockResolvedValue(1),
          trackCount: vi.fn().mockResolvedValue(1),
        },
      }
      const { result } = setup({
        dj: {
          ...counts,
          traktor: { ...counts.traktor, available: vi.fn().mockResolvedValue(true) },
        },
      })
      act(() => result.current.selectSource(source))
      await waitFor(() => expect(result.current.tree).toHaveLength(3))
      expect(counts[source].recentCount).toHaveBeenCalled()
      expect(counts[source].trackCount).toHaveBeenCalled()
      expect(counts.rekordbox.recentCount).not.toHaveBeenCalled()
      expect(counts.rekordbox.trackCount).not.toHaveBeenCalled()
    },
  )

  it('asks no DJ program for a count while Music is open, since Music has no All tracks or Recently added of Surco’s', async () => {
    const counts = {
      rekordbox: {
        recentCount: vi.fn().mockResolvedValue(1),
        trackCount: vi.fn().mockResolvedValue(1),
      },
      traktor: {
        recentCount: vi.fn().mockResolvedValue(1),
        trackCount: vi.fn().mockResolvedValue(1),
      },
      engine: {
        recentCount: vi.fn().mockResolvedValue(1),
        trackCount: vi.fn().mockResolvedValue(1),
      },
    }
    const loadAppleMusicPlaylists = vi
      .fn()
      .mockResolvedValue([{ persistentId: 'P1', name: 'Friday', count: 4 }])
    const { result } = setup({ dj: counts, loadAppleMusicPlaylists })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    for (const program of Object.values(counts))
      for (const count of Object.values(program)) expect(count).not.toHaveBeenCalled()
  })

  it.each(['traktor', 'engine'] as const)(
    're-reads which %s playlists the tracks are in when Surco gets the focus back',
    async (library) => {
      const membership = vi.fn().mockResolvedValue({ '/m/a.wav': ['1'] })
      const { focus } = setup({ dj: { [library]: { membership } } })
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      )
      renderHook(
        () => {
          useSourceBrowser({ onPlaylistGone: () => {}, hiddenSources: [] })
          return useRekordboxMembership(['/m/a.wav'], true, library)
        },
        { wrapper },
      )
      await waitFor(() => expect(membership).toHaveBeenCalledTimes(1))
      act(() => focus())
      await waitFor(() => expect(membership).toHaveBeenCalledTimes(2))
    },
  )

  it('opens Engine DJ’s Recently added through the Engine playlist read', async () => {
    const { result } = setup({ dj: { engine: { recentCount: vi.fn().mockResolvedValue(1) } } })
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() => result.current.selectPlaylist(result.current.tree?.[0] as SourceNode, []))
    await waitFor(() => expect(result.current.entries).toHaveLength(1))
    expect(window.api.dj.playlist).toHaveBeenCalledWith('engine', RECENTLY_ADDED_ID)
  })

  it('re-counts Engine DJ’s Recently added on focus, so a track just added in Engine shows up', async () => {
    const engineRecentCount = vi.fn().mockResolvedValueOnce(1).mockResolvedValue(2)
    const { result, focus } = setup({ dj: { engine: { recentCount: engineRecentCount } } })
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(1))
    act(() => focus())
    await waitFor(() => expect(result.current.tree?.[0].count).toBe(2))
  })

  // "Insert separator" copies the collection's own separator; with none, the menu item says
  // so instead of failing after the user picked it.
  it('knows whether Traktor has a separator to copy', async () => {
    const { result } = setup({
      dj: {
        traktor: {
          available: vi.fn().mockResolvedValue(true),
          hasSeparator: vi.fn().mockResolvedValue(true),
        },
      },
    })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.canInsertSeparator).toBe(true))
  })

  it('knows whether rekordbox has a separator to copy', async () => {
    const { result } = setup({
      dj: { rekordbox: { hasSeparator: vi.fn().mockResolvedValue(true) } },
    })
    expect(result.current.canInsertSeparator).toBe(false)
    act(() => result.current.selectSource('rekordbox'))
    await waitFor(() => expect(result.current.canInsertSeparator).toBe(true))
  })

  it('asks no collection for a separator in Engine DJ, whose playlists have none', async () => {
    const rekordboxHasSeparator = vi.fn().mockResolvedValue(true)
    const traktorHasSeparator = vi.fn().mockResolvedValue(true)
    const { result } = setup({
      dj: {
        rekordbox: { hasSeparator: rekordboxHasSeparator },
        traktor: { hasSeparator: traktorHasSeparator },
      },
    })
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree).toBeDefined())
    expect(rekordboxHasSeparator).not.toHaveBeenCalled()
    expect(traktorHasSeparator).not.toHaveBeenCalled()
    expect(result.current.canInsertSeparator).toBe(false)
  })
})

// A palette jump lands in another source in one step: the source and its playlist change
// together, or the playlist would be filed under the source being left.
// What a list holds is asked before going to it, for the lists Surco makes as well.
describe('useSourceBrowser reading a list that is not open', () => {
  const path = (p: string) => ({ path: p, separator: false, meta: {}, contentId: `rekordbox:${p}` })
  const reads = (tree = [{ id: 'house', name: 'House', kind: 'playlist', count: 1 }]) => ({
    dj: {
      rekordbox: {
        trackCount: vi.fn().mockResolvedValue(2),
        recentCount: vi.fn().mockResolvedValue(0),
        matching: vi.fn().mockResolvedValue([]),
        hasSeparator: vi.fn().mockResolvedValue(false),
        tree: vi.fn().mockResolvedValue(tree),
        playlist: vi.fn(async (id: string) =>
          id === ALL_TRACKS_ID ? [path('/m/a.wav'), path('/m/b.wav')] : [path('/m/a.wav')],
        ),
      },
    },
  })
  const read = async (hook: ReturnType<typeof setup>, id: string) => {
    await waitFor(() => expect(hook.result.current.sources).toContain('rekordbox'))
    const entries = await hook.result.current.readList('rekordbox', id)
    return entries.map((e) => e.path)
  }

  it('reads a playlist and All tracks', async () => {
    const hook = setup(reads())
    expect(await read(hook, 'house')).toEqual(['/m/a.wav'])
    expect(await read(hook, ALL_TRACKS_ID)).toEqual(['/m/a.wav', '/m/b.wav'])
  })

  // The program still answers for a deleted playlist whose rows it kept.
  it('has nothing for a playlist that is not in the tree', async () => {
    expect(await read(setup(reads([])), 'house')).toEqual([])
  })

  it('has nothing for a hidden program', async () => {
    const hook = setup(reads())
    await waitFor(() => expect(hook.result.current.sources).toContain('rekordbox'))
    hook.hide(['rekordbox'])
    expect(await hook.result.current.readList('rekordbox', 'house')).toEqual([])
  })

  // Music takes seconds to answer, and opening its tab reads it again anyway.
  describe('of Apple Music', () => {
    const never = () => new Promise<never>(() => {})
    const paths = (entries: { path: string | null }[]) => entries.map((e) => e.path)

    it('has what Music last said, without asking again', async () => {
      const { result, client } = setup({ loadAppleMusicPlaylists: vi.fn(never) })
      client.setQueryData(['source-playlist', 'appleMusic', 'p1'], [path('/m/a.wav')])
      await client.invalidateQueries({ queryKey: ['source-playlist', 'appleMusic'] })
      expect(paths(await result.current.readList('appleMusic', 'p1'))).toEqual(['/m/a.wav'])
    })

    it('has the copy kept from the last session when nothing was read in this one', async () => {
      const { result } = setup({
        loadAppleMusicPlaylists: vi.fn(never),
        loadAppleMusicPlaylistCached: vi
          .fn()
          .mockResolvedValue({ paths: ['/m/k.wav'], persistentIds: {}, meta: {}, missing: 0 }),
      })
      expect(paths(await result.current.readList('appleMusic', 'p1'))).toEqual(['/m/k.wav'])
    })

    it('has nothing for a playlist Music already said was gone', async () => {
      const { result, client } = setup({ loadAppleMusicPlaylists: vi.fn(never) })
      client.setQueryData(['source-tree', 'appleMusic'], [])
      client.setQueryData(['source-playlist', 'appleMusic', 'p1'], [path('/m/a.wav')])
      expect(await result.current.readList('appleMusic', 'p1')).toEqual([])
    })
  })

  it('has what is in Prepare now', async () => {
    const hook = setup(reads())
    hook.prepare({ rekordbox: [{ path: '/m/b.wav', contentId: 'rekordbox:/m/b.wav' }] })
    expect(await read(hook, PREPARE_ID)).toEqual(['/m/b.wav'])
    hook.prepare({ rekordbox: [] })
    expect(await read(hook, PREPARE_ID)).toEqual([])
  })

  it('has the pairs of Matching, which only rekordbox keeps itself', async () => {
    const pairs: [string, string][] = [['/m/a.wav', '/m/b.wav']]
    const all = ['/m/a.wav', '/m/b.wav', '/m/c.wav'].map((p) => ({
      path: p,
      separator: false,
      meta: {},
      contentId: `engine:${p}`,
    }))
    const engine = { playlist: vi.fn(async (id: string) => (id === ALL_TRACKS_ID ? all : [])) }
    const inEngine = async (matched: [string, string][]) => {
      const hook = setup({ dj: { engine } }, 'darwin', () => {}, [], matched)
      await waitFor(() => expect(hook.result.current.sources).toContain('engine'))
      const entries = await hook.result.current.readList('engine', MATCHING_ID)
      return entries.flatMap((e) => (e.separator ? [] : [e.path]))
    }
    expect(await inEngine(pairs)).toEqual(['/m/a.wav', '/m/b.wav'])
    expect(await inEngine([])).toEqual([])

    const inRekordbox = setup(reads())
    expect(await read(inRekordbox, MATCHING_ID)).toEqual(['/m/a.wav'])
    expect(window.api.dj.playlist).toHaveBeenCalledWith('rekordbox', MATCHING_ID)
  })

  // The decks have no To review, and would send the DJ to another list.
  it.each([
    ['in the list', false, ['/m/b.wav']],
    ['with the decks on screen', true, []],
  ])('has what is still to review %s', async (_, player, found) => {
    const entry = {
      newPath: '/m/b.wav',
      oldPath: '/m/b.old',
      replacedAt: 1,
      shift: null,
      pending: ['rekordbox'],
    } as unknown as ReplacedEntry
    const hook = setup(reads(), 'darwin', () => {}, [], [], [entry], [], {}, player)
    expect(await read(hook, TO_REVIEW_ID)).toEqual(found)
    hook.replace([])
    expect(await read(hook, TO_REVIEW_ID)).toEqual([])
  })
})

describe('useSourceBrowser palette jumps', () => {
  it('opens a playlist of another source in one step', async () => {
    const { result } = setup({}, 'win32')
    await waitFor(() => expect(result.current.sources).toEqual(['rekordbox', 'engine']))
    act(() =>
      result.current.openPlaylist(
        'engine',
        { id: '7', name: 'Friday', kind: 'playlist', count: 1 },
        ['Gigs'],
      ),
    )
    expect(result.current.source).toBe('engine')
    expect(result.current.playlist).toEqual({ id: '7', name: 'Friday', folders: ['Gigs'] })
  })

  // The palette searches every source, and reads each tree through the cache the rail uses,
  // so opening the source afterwards reads nothing again.
  it('reads the trees of every source once, through the cache the rail shares', async () => {
    const { result } = setup({}, 'win32')
    await waitFor(() => expect(result.current.sources).toEqual(['rekordbox', 'engine']))
    let trees: Awaited<ReturnType<typeof result.current.loadTrees>> = []
    await act(async () => {
      trees = await result.current.loadTrees()
    })
    expect(trees.map((t) => [t.source, t.tree.map((n) => n.name)])).toEqual([
      ['rekordbox', ['House']],
      ['engine', ['Friday']],
    ])
    act(() => result.current.selectSource('engine'))
    await waitFor(() => expect(result.current.tree?.some((n) => n.name === 'Friday')).toBe(true))
    expect(window.api.dj.tree).toHaveBeenCalledTimes(2)
  })
})

// Opening a DJ library with nothing picked showed an empty column. All tracks heads the tree
// as the whole collection every other list is cut from, so it is what the tab opens on, as a
// DJ program opens on its collection. A playlist the user picked there before still wins
// when they come back.
describe('useSourceBrowser default playlist', () => {
  it('opens All tracks when a library is entered with nothing picked', async () => {
    const { result } = setup({
      dj: {
        traktor: {
          available: vi.fn().mockResolvedValue(true),
          trackCount: vi.fn().mockResolvedValue(12),
        },
      },
    })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.playlist?.id).toBe(ALL_TRACKS_ID))
    expect(result.current.playlist?.folders).toEqual([])
  })

  it('hands back the same All tracks on every render, so the list it opens is not rebuilt in a loop', async () => {
    const { result, rerender } = setup({
      dj: {
        traktor: {
          available: vi.fn().mockResolvedValue(true),
          trackCount: vi.fn().mockResolvedValue(12),
        },
      },
    })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.playlist?.id).toBe(ALL_TRACKS_ID))
    const opened = result.current.playlist
    rerender()
    expect(result.current.playlist).toBe(opened)
  })

  it('keeps the playlist picked there before', async () => {
    const { result } = setup({ dj: { traktor: { available: vi.fn().mockResolvedValue(true) } } })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() =>
      result.current.selectPlaylist({ id: 'u1', name: 'Saturday', kind: 'playlist', count: 1 }, []),
    )
    act(() => result.current.selectSource(null))
    act(() => result.current.selectSource('traktor'))
    expect(result.current.playlist?.id).toBe('u1')
  })

  it('opens nothing when the collection is empty, since All tracks has no rows to show', async () => {
    const { result } = setup({
      dj: {
        traktor: {
          available: vi.fn().mockResolvedValue(true),
          recentCount: vi.fn().mockResolvedValue(0),
          trackCount: vi.fn().mockResolvedValue(0),
        },
      },
    })
    act(() => result.current.selectSource('traktor'))
    await waitFor(() =>
      expect(result.current.tree?.[0]).toMatchObject({ id: ALL_TRACKS_ID, count: 0 }),
    )
    expect(result.current.playlist).toBeNull()
  })

  it('leaves Music with nothing picked, since it has no Recently added', async () => {
    const { result } = setup({})
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.tree).toBeDefined())
    expect(result.current.playlist).toBeNull()
  })
})

// Music lists only the playlists the user made, so the tracks added last, the ones a DJ opens
// the library for, had no list of their own there while every DJ program's tab had one.
describe('useSourceBrowser Music Recently added', () => {
  const recentRead = (paths: string[]) => ({
    paths,
    persistentIds: {},
    meta: {},
    missing: 0,
    total: paths.length,
  })

  it('puts Recently added first in Music, above All tracks, with its count', async () => {
    const { result } = setup({
      loadAppleMusicPlaylists: vi
        .fn()
        .mockResolvedValue([{ persistentId: 'LIB', name: 'Music', count: 9, library: true }]),
      loadAppleMusicRecentCount: vi.fn().mockResolvedValue(5),
    })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() =>
      expect(result.current.tree?.map((n) => [n.id, n.count])).toEqual([
        [RECENTLY_ADDED_ID, 5],
        ['LIB', 9],
      ]),
    )
  })

  it('opens Recently added when Music is entered with nothing picked, read from the library database', async () => {
    const library = vi.fn().mockResolvedValue(recentRead(['/m/new.aiff', '/m/older.aiff']))
    const { result } = setup({
      loadAppleMusicRecentCount: vi.fn().mockResolvedValue(2),
      loadAppleMusicLibraryPlaylistTracks: library,
    })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.playlist?.id).toBe(RECENTLY_ADDED_ID))
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.path)).toEqual(['/m/new.aiff', '/m/older.aiff']),
    )
    expect(library).toHaveBeenCalledWith(RECENTLY_ADDED_ID)
  })

  it('opens nothing in Music when nothing was added lately, as before', async () => {
    const { result } = setup({ loadAppleMusicRecentCount: vi.fn().mockResolvedValue(0) })
    act(() => result.current.selectSource('appleMusic'))
    await waitFor(() => expect(result.current.tree?.[0]).toMatchObject({ count: 0 }))
    expect(result.current.playlist).toBeNull()
  })
})

describe('readPlaylistAfresh', () => {
  const tracks = (...paths: string[]) => ({ paths, persistentIds: {}, meta: {}, missing: 0 })
  const music = (api: Record<string, unknown>) => {
    ;(window as unknown as { api: unknown }).api = {
      loadAppleMusicLibraryPlaylistTracks: vi.fn().mockResolvedValue(null),
      loadAppleMusicPlaylistCached: vi.fn().mockResolvedValue(null),
      loadAppleMusicPlaylistTracks: vi.fn(),
      loadAppleMusicPlaylistTracksInTurn: vi.fn(),
      ...api,
    }
  }
  const read = (signal = new AbortController().signal) =>
    readPlaylistAfresh('appleMusic', 'P1', signal)

  // Music's saved list from last session is what the list shows while it reads: a copy of
  // the set must be the read itself, or it hands over tracks since removed.
  it("reads Music's library rather than taking last session's list", async () => {
    music({
      loadAppleMusicLibraryPlaylistTracks: vi.fn().mockResolvedValue(tracks('/m/new.mp3')),
      loadAppleMusicPlaylistCached: vi.fn().mockResolvedValue(tracks('/m/old.mp3')),
    })
    expect((await read()).map((e) => e.path)).toEqual(['/m/new.mp3'])
  })

  // Music answers one stretched read at a time and drops the one waiting for a newer one:
  // the copy's stretches wait their turn instead, so neither it nor the list loses its read.
  it('reads a Music playlist in stretches that wait their turn when its library cannot be read', async () => {
    const inTurn = vi.fn().mockResolvedValue({ ...tracks('/m/a.mp3'), total: 1 })
    const listTurn = vi.fn()
    music({ loadAppleMusicPlaylistTracksInTurn: inTurn, loadAppleMusicPlaylistTracks: listTurn })
    expect((await read()).map((e) => e.path)).toEqual(['/m/a.mp3'])
    expect(inTurn).toHaveBeenCalledWith('P1', 1, expect.any(Number))
    expect(listTurn).not.toHaveBeenCalled()
  })

  it('reads every later stretch in turn too', async () => {
    const inTurn = vi
      .fn()
      .mockResolvedValueOnce({ ...tracks('/m/a.mp3'), total: 300 })
      .mockResolvedValueOnce({ ...tracks('/m/b.mp3'), total: 300 })
    const listTurn = vi.fn()
    music({ loadAppleMusicPlaylistTracksInTurn: inTurn, loadAppleMusicPlaylistTracks: listTurn })
    expect((await read()).map((e) => e.path)).toEqual(['/m/a.mp3', '/m/b.mp3'])
    expect(listTurn).not.toHaveBeenCalled()
  })

  it('stops reading Music stretches once the read is called off', async () => {
    const calledOff = new AbortController()
    const inTurn = vi.fn(async () => {
      calledOff.abort()
      return { ...tracks('/m/a.mp3'), total: 1000 }
    })
    music({ loadAppleMusicPlaylistTracksInTurn: inTurn })
    await expect(read(calledOff.signal)).rejects.toThrow()
    expect(inTurn).toHaveBeenCalledTimes(1)
  })
})
