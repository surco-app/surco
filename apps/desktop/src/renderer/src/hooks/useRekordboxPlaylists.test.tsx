// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { SmartList } from '../../../shared/smartList'
import type { PlaylistLibrary, RekordboxEditResult, Settings } from '../../../shared/types'
import '../i18n'
import { onEdits } from '../lib/editRefused'
import { type Membership, rekordboxPathOf } from '../lib/rekordboxPlaylists'
import { SettingsProvider } from '../lib/settingsContext'
import { ToastProvider } from '../lib/toastContext'
import { djReads, installApi, type ProgramReads, stubApi } from '../test/api'
import type { TrackItem } from '../types'
import {
  useLibraryAvailable,
  useOfferPlaylistFields,
  usePlaylistsSpec,
  useRekordboxMembership,
  useRekordboxPlaylistOptions,
  useRekordboxPlaylistTree,
} from './useRekordboxPlaylists'

let stopHearing = (): void => {}
afterEach(() => stopHearing())

vi.mock('../lib/rekordboxPlaylists', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/rekordboxPlaylists')>()
  return { ...real, rekordboxPathOf: vi.fn(real.rekordboxPathOf) }
})

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

describe('useRekordboxPlaylists', () => {
  it('turns the tree into options with their folder paths', async () => {
    installApi({
      dj: djReads({
        rekordbox: {
          tree: vi.fn<ProgramReads['tree']>(async () => [
            {
              id: '1',
              name: 'BOLOS',
              kind: 'folder',
              count: 1,
              children: [{ id: '2', name: 'Verano', kind: 'playlist', count: 3 }],
            },
          ]),
        },
      }),
    })
    const { result } = renderHook(() => useRekordboxPlaylistOptions(true), { wrapper })
    await waitFor(() =>
      expect(result.current).toEqual([{ id: '2', name: 'Verano', path: 'BOLOS' }]),
    )
  })

  it('hands the tree as rekordbox draws it, since the field shows its folders and counts', async () => {
    const tree = [
      {
        id: '1',
        name: 'BOLOS',
        kind: 'folder' as const,
        count: 1,
        children: [{ id: '2', name: 'Verano', kind: 'playlist' as const, count: 3 }],
      },
    ]
    installApi({
      dj: djReads({ rekordbox: { tree: vi.fn<ProgramReads['tree']>(async () => tree) } }),
    })
    const { result } = renderHook(() => useRekordboxPlaylistTree(true), { wrapper })
    await waitFor(() => expect(result.current).toEqual(tree))
  })

  it('has no options while the tree has not arrived, so the field is not drawn half-known', () => {
    installApi({
      dj: djReads({
        rekordbox: { tree: vi.fn<ProgramReads['tree']>(() => new Promise(() => {})) },
      }),
    })
    const { result } = renderHook(() => useRekordboxPlaylistOptions(true), { wrapper })
    expect(result.current).toBeUndefined()
  })

  it('asks main once for every path, sorted and without repeats, never one read per row', async () => {
    const rekordboxMembership = vi.fn<ProgramReads['membership']>(async () => ({
      '/m/a.wav': ['3000'],
    }))
    installApi({ dj: djReads({ rekordbox: { membership: rekordboxMembership } }) })
    const { result } = renderHook(
      () => useRekordboxMembership(['/m/b.wav', '/m/a.wav', '/m/b.wav'], true),
      { wrapper },
    )
    await waitFor(() => expect(result.current.data).toEqual({ '/m/a.wav': ['3000'] }))
    expect(rekordboxMembership).toHaveBeenCalledTimes(1)
    expect(rekordboxMembership).toHaveBeenCalledWith(['/m/a.wav', '/m/b.wav'])
  })

  it('asks nothing while disabled', () => {
    const rekordboxMembership = vi.fn<ProgramReads['membership']>(async () => ({}))
    installApi({ dj: djReads({ rekordbox: { membership: rekordboxMembership } }) })
    const { result } = renderHook(() => useRekordboxMembership(['/m/a.wav'], false), { wrapper })
    expect(rekordboxMembership).not.toHaveBeenCalled()
    expect(result.current.data).toBeUndefined()
  })

  it('offers the field once, when a collection is there', () => {
    const save = vi.fn()
    const settings = { visibleFields: ['title'], rekordboxPlaylistsFieldOffered: false } as Settings
    renderHook(() =>
      useOfferPlaylistFields(
        settings,
        { rekordbox: true, traktor: false, engine: false, serato: false, virtualdj: false },
        save,
      ),
    )
    expect(save).toHaveBeenCalledWith({
      visibleFields: ['title', 'rekordboxPlaylists'],
      rekordboxPlaylistsFieldOffered: true,
    })
    save.mockClear()
    renderHook(() =>
      useOfferPlaylistFields(
        { ...settings, rekordboxPlaylistsFieldOffered: true },
        { rekordbox: true, traktor: false, engine: false, serato: false, virtualdj: false },
        save,
      ),
    )
    expect(save).not.toHaveBeenCalled()
  })

  it('tries the offer once per session even if the save is rolled back', () => {
    const save = vi.fn()
    const settings = { visibleFields: ['title'], rekordboxPlaylistsFieldOffered: false } as Settings
    const { rerender } = renderHook(
      ({ current }) =>
        useOfferPlaylistFields(
          current,
          { rekordbox: true, traktor: false, engine: false, serato: false, virtualdj: false },
          save,
        ),
      {
        initialProps: { current: settings },
      },
    )
    rerender({ current: { ...settings } })
    rerender({ current: { ...settings } })
    expect(save).toHaveBeenCalledTimes(1)
  })
})

describe('the Traktor and Engine DJ playlists', () => {
  it('reads each library from its own app', async () => {
    const loadTraktorTree = vi.fn<ProgramReads['tree']>(async () => [
      { id: 'fri', name: 'Friday', kind: 'playlist', count: 1 },
    ])
    const engineMembership = vi.fn<ProgramReads['membership']>(async () => ({ '/m/a.wav': ['7'] }))
    const traktorAvailable = vi.fn<ProgramReads['available']>(async () => true)
    installApi({
      dj: djReads({
        traktor: { tree: loadTraktorTree, available: traktorAvailable },
        engine: { membership: engineMembership },
      }),
    })
    const options = renderHook(() => useRekordboxPlaylistOptions(true, 'traktor'), { wrapper })
    const membership = renderHook(() => useRekordboxMembership(['/m/a.wav'], true, 'engine'), {
      wrapper,
    })
    const available = renderHook(() => useLibraryAvailable('traktor'), { wrapper })
    await waitFor(() =>
      expect(options.result.current).toEqual([{ id: 'fri', name: 'Friday', path: '' }]),
    )
    await waitFor(() => expect(membership.result.current.data).toEqual({ '/m/a.wav': ['7'] }))
    await waitFor(() => expect(available.result.current).toBe(true))
  })

  it('offers every library found in one save, so one offer never undoes another', () => {
    const save = vi.fn()
    const settings = {
      visibleFields: ['title'],
      rekordboxPlaylistsFieldOffered: true,
      traktorPlaylistsFieldOffered: false,
      enginePlaylistsFieldOffered: false,
    } as Settings
    renderHook(() =>
      useOfferPlaylistFields(
        settings,
        { rekordbox: true, traktor: true, engine: true, serato: false, virtualdj: false },
        save,
      ),
    )
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({
      visibleFields: ['title', 'traktorPlaylists', 'enginePlaylists'],
      traktorPlaylistsFieldOffered: true,
      enginePlaylistsFieldOffered: true,
    })
  })

  it('offers a library found later on its own, once', () => {
    const save = vi.fn()
    const settings = {
      visibleFields: ['title'],
      rekordboxPlaylistsFieldOffered: true,
      traktorPlaylistsFieldOffered: false,
      enginePlaylistsFieldOffered: false,
    } as Settings
    const { rerender } = renderHook(
      ({ engine }) =>
        useOfferPlaylistFields(
          settings,
          { rekordbox: false, traktor: false, engine, serato: false, virtualdj: false },
          save,
        ),
      { initialProps: { engine: false, serato: false, virtualdj: false } },
    )
    expect(save).not.toHaveBeenCalled()
    rerender({ engine: true, serato: false, virtualdj: false })
    rerender({ engine: true, serato: false, virtualdj: false })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({
      visibleFields: ['title', 'enginePlaylists'],
      enginePlaylistsFieldOffered: true,
    })
  })
})

describe('the Serato crates field', () => {
  it('is offered once a Serato library is there', () => {
    const save = vi.fn()
    const settings = {
      visibleFields: ['title'],
      rekordboxPlaylistsFieldOffered: true,
      traktorPlaylistsFieldOffered: true,
      enginePlaylistsFieldOffered: true,
      seratoPlaylistsFieldOffered: false,
    } as Settings
    renderHook(() =>
      useOfferPlaylistFields(
        settings,
        { rekordbox: false, traktor: false, engine: false, serato: true, virtualdj: false },
        save,
      ),
    )
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        seratoPlaylistsFieldOffered: true,
        visibleFields: expect.arrayContaining(['seratoPlaylists']),
      }),
    )
  })
})

describe('usePlaylistsSpec', () => {
  const fresh = { id: 't1', inputPath: '/m/new.flac', meta: {} } as TrackItem
  let settings: Partial<Settings> = {}
  const changed = vi.fn()
  function spec(
    library: 'engine' | 'traktor',
    canSave = true,
    smartLists: SmartList[] | Promise<SmartList[]> = [],
    engineMembership: Membership = {},
    failing?: 'tree' | 'membership',
  ) {
    changed.mockClear()
    settings = { traktorNmlPath: '' }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const withSettings = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>
        <SettingsProvider settings={{ ...settings }}>{children}</SettingsProvider>
      </QueryClientProvider>
    )
    installApi({
      dj: djReads({
        engine: {
          available: vi.fn<ProgramReads['available']>(async () => true),
          tree: vi.fn<ProgramReads['tree']>(async () => {
            if (failing === 'tree') throw new Error('locked')
            return [
              { id: '7', name: 'Friday', kind: 'playlist', count: 1 },
              {
                id: 'f1',
                name: 'BASES',
                kind: 'folder',
                children: [{ id: '9', name: 'Bases makina', kind: 'playlist', count: 47 }],
              },
            ]
          }),
          membership: vi.fn<ProgramReads['membership']>(async () => {
            if (failing === 'membership') throw new Error('locked')
            return engineMembership
          }),
        },
        traktor: {
          available: vi.fn<ProgramReads['available']>(async () => true),
          tree: vi.fn<ProgramReads['tree']>(async () => [
            { id: 'u1', name: 'Friday', kind: 'playlist', count: 1 },
          ]),
          membership: vi.fn<ProgramReads['membership']>(async () => ({})),
        },
      }),
      traktorCanSave: vi.fn<Api['traktorCanSave']>(async () => canSave),
      smartLists: { ...stubApi().smartLists, list: () => Promise.resolve(smartLists) },
    })
    return renderHook(
      () =>
        usePlaylistsSpec(library, { shown: true, item: fresh, tracks: [fresh], onChange: changed }),
      { wrapper: withSettings },
    )
  }

  // Surco fills its own smart lists from their rules: a track ticked into one would be taken
  // out again at the next sync, so the field offers them neither in its search nor its tree.
  it('offers no Surco smart list of the program as a playlist to add to', async () => {
    const hook = spec('engine', true, [
      {
        id: 's',
        name: 'Bases makina',
        match: 'all',
        rules: [{ field: 'bpm', op: 'gt', value: '135' }],
        links: { engine: { playlistId: '9' }, rekordbox: { playlistId: '7' } },
      },
    ])
    await waitFor(() => expect(hook.result.current?.options.map((o) => o.id)).toEqual(['7']))
    expect(JSON.stringify(hook.result.current?.tree)).not.toContain('"9"')
    expect(hook.result.current?.tree.map((n) => n.id)).toEqual(['7', 'f1'])
  })

  // The track sits in a Surco list by its rules: the field shows no chip to take it out, and
  // no edit made in the field takes it out either, since the next sync would put it back.
  it('never takes a track out of a Surco smart list from the field', async () => {
    const list: SmartList = {
      id: 's',
      name: 'Bases makina',
      match: 'all',
      rules: [{ field: 'bpm', op: 'gt', value: '135' }],
      links: { engine: { playlistId: '9' } },
    }
    const hook = spec('engine', true, [list], { '/m/new.flac': ['7', '9'] })
    await waitFor(() =>
      expect(hook.result.current?.single.value).toEqual([{ id: '7', name: 'Friday' }]),
    )
    act(() => hook.result.current?.single.onChange([]))
    expect(changed).toHaveBeenLastCalledWith({
      playlists: { engine: { targets: [], base: ['7'] } },
    })
  })

  // Until Surco's lists are known a Surco list would show as a plain playlist to tick, and an
  // edit then would add the track to it or take it out: the field waits, as for its tree, in a
  // row already drawn so that the answer pushes nothing under it down.
  it('offers no playlist before the smart lists are known', async () => {
    let answer: (lists: SmartList[]) => void = () => {}
    const hook = spec(
      'engine',
      true,
      new Promise<SmartList[]>((resolve) => {
        answer = resolve
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(hook.result.current).toMatchObject({ disabled: 'reading', tree: [], options: [] })
    act(() => hook.result.current?.single.onChange([{ id: '7', name: 'Friday' }]))
    expect(changed).not.toHaveBeenCalled()
    await act(async () => answer([]))
    await waitFor(() => expect(hook.result.current?.disabled).toBeUndefined())
    expect(hook.result.current?.options.map((o) => o.id)).toEqual(['7', '9'])
  })

  // Nothing is known of this track, so nothing can be picked, but the wait is over: a row still
  // busy would be announced as loading for as long as the track is open.
  it('stops waiting when the playlists of the track cannot be read, and takes no pick', async () => {
    const hook = spec('engine', true, [], undefined, 'membership')
    await waitFor(() => expect(hook.result.current?.disabled).toBe('unreadable'))
    act(() => hook.result.current?.single.onChange([{ id: '7', name: 'Friday' }]))
    expect(changed).not.toHaveBeenCalled()
  })

  it('draws no row for a program whose playlists cannot be read at all', async () => {
    const hook = spec('engine', true, [], undefined, 'tree')
    await waitFor(() => expect(window.api.dj.tree).toHaveBeenCalledWith('engine'))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(hook.result.current).toBeUndefined()
  })

  it('lets a track Engine DJ does not have yet be sent to its playlists, since converting adds it to the collection', async () => {
    const hook = spec('engine')
    await waitFor(() => expect(hook.result.current).toBeDefined())
    expect(hook.result.current?.disabled).toBeUndefined()
  })

  it('lets a track Traktor does not have yet be sent to its playlists too', async () => {
    const hook = spec('traktor')
    await waitFor(() => expect(hook.result.current).toBeDefined())
    expect(hook.result.current?.disabled).toBeUndefined()
  })

  it('holds Traktor’s playlists until its collection is confirmed, since Surco writes to that one only', async () => {
    const hook = spec('traktor', false)
    await waitFor(() => expect(hook.result.current?.disabled).toBe('unconfirmed'))
  })

  it('frees Traktor’s playlists as soon as its collection is confirmed in Settings, without a restart', async () => {
    const hook = spec('traktor', false)
    await waitFor(() => expect(hook.result.current?.disabled).toBe('unconfirmed'))
    vi.mocked(window.api.traktorCanSave).mockResolvedValue(true)
    settings.traktorNmlPath = '/Users/dj/Documents/Native Instruments/Traktor 4.4.1/collection.nml'
    hook.rerender()
    await waitFor(() => expect(hook.result.current?.disabled).toBeUndefined())
  })

  // The editor asks for every library's field on every render, over the whole selection.
  // A hidden field, or a render where the selection did not change, must not walk the
  // tracks again to rebuild the membership key.
  it('walks the selection only when it changes, and not at all while the field is hidden', async () => {
    const tracks = Array.from(
      { length: 50 },
      (_, i) => ({ id: `t${i}`, inputPath: `/m/${i}.flac`, meta: {} }) as TrackItem,
    )
    installApi({
      dj: djReads({
        engine: {
          available: vi.fn<ProgramReads['available']>(async () => true),
          tree: vi.fn<ProgramReads['tree']>(async () => []),
          membership: vi.fn<ProgramReads['membership']>(async () => ({})),
        },
      }),
    })
    const onChange = vi.fn()
    vi.mocked(rekordboxPathOf).mockClear()
    const hook = renderHook(
      ({ shown }: { shown: boolean }) =>
        usePlaylistsSpec('engine', { shown, item: tracks[0], tracks, onChange }),
      { wrapper, initialProps: { shown: false } },
    )
    await act(async () => {})
    for (let i = 0; i < 3; i++) hook.rerender({ shown: false })
    expect(rekordboxPathOf).not.toHaveBeenCalled()
    hook.rerender({ shown: true })
    await act(async () => {})
    const walked = vi.mocked(rekordboxPathOf).mock.calls.length
    expect(walked).toBe(tracks.length)
    for (let i = 0; i < 3; i++) hook.rerender({ shown: true })
    expect(vi.mocked(rekordboxPathOf).mock.calls.length).toBe(walked)
  })

  it('never holds Engine DJ’s playlists behind Traktor’s collection check', async () => {
    const hook = spec('engine', false)
    await waitFor(() => expect(hook.result.current).toBeDefined())
    await act(async () => {})
    expect(hook.result.current?.disabled).toBeUndefined()
    expect(window.api.traktorCanSave).not.toHaveBeenCalled()
  })
})

describe('usePlaylistsSpec on a library copy', () => {
  const COPY = '/r/a.aiff'
  const open = { id: 't1', inputPath: '/m/a.flac', meta: {} } as TrackItem
  const tree = [
    { id: 'p1', name: 'Verano', kind: 'playlist' as const, count: 1 },
    { id: 'p2', name: 'Invierno', kind: 'playlist' as const, count: 1 },
    { id: 'p3', name: 'Otoño', kind: 'playlist' as const, count: 1 },
  ]

  function onCopy({
    library = 'rekordbox',
    item = open,
    tracks = [item],
    copyPathOf = () => COPY,
    membership = { [COPY]: ['p1'] },
    canSave = true,
    playlist = vi.fn<ProgramReads['playlist']>(async () => []),
  }: {
    library?: PlaylistLibrary
    item?: TrackItem
    tracks?: TrackItem[]
    copyPathOf?: ((t: TrackItem) => string | undefined) | null
    membership?: Membership
    canSave?: boolean | 'pending' | 'fails'
    playlist?: ProgramReads['playlist']
  } = {}) {
    const readMembership = vi.fn<ProgramReads['membership']>(async () => membership)
    const editPlaylist = vi.fn<ProgramReads['editPlaylist']>(
      async (): Promise<RekordboxEditResult> => ({ applied: true }),
    )
    installApi({
      dj: djReads({
        [library]: {
          available: vi.fn<ProgramReads['available']>(async () => true),
          tree: vi.fn<ProgramReads['tree']>(async () => tree),
          membership: readMembership,
          editPlaylist,
          playlist,
        },
      }),
      traktorCanSave: vi.fn<Api['traktorCanSave']>(() =>
        canSave === 'pending'
          ? new Promise(() => {})
          : canSave === 'fails'
            ? Promise.reject(new Error('unreadable'))
            : Promise.resolve(canSave),
      ),
    })
    const refused = vi.fn()
    stopHearing = onEdits({ refused, saved: () => {} })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>
        <SettingsProvider settings={{ traktorNmlPath: '' }}>
          <ToastProvider value={{ reportUndo: () => () => {}, reportNotice: vi.fn() }}>
            {children}
          </ToastProvider>
        </SettingsProvider>
      </QueryClientProvider>
    )
    const onChange = vi.fn()
    const onChangeTracks = vi.fn()
    const hook = renderHook(
      () =>
        usePlaylistsSpec(library, {
          shown: true,
          item,
          tracks,
          onChange,
          onChangeTracks,
          ...(copyPathOf && { copyPathOf }),
        }),
      { wrapper },
    )
    return { hook, onChange, onChangeTracks, readMembership, editPlaylist, refused }
  }

  it('shows the playlists of the copy, not of the open file, when the program has a copy', async () => {
    const { hook, readMembership } = onCopy()
    await waitFor(() =>
      expect(hook.result.current?.single.value).toEqual([{ id: 'p1', name: 'Verano' }]),
    )
    expect(readMembership).toHaveBeenCalledWith([COPY])
  })

  it('sends a tick on the copy straight to the program and stages nothing on the track', async () => {
    const { hook, onChange, editPlaylist } = onCopy()
    await waitFor(() => expect(hook.result.current?.single.value).toHaveLength(1))
    const spec = hook.result.current
    await act(async () => {
      spec?.single.onChange([...spec.single.value, { id: 'p2', name: 'Invierno' }])
    })
    await waitFor(() =>
      expect(editPlaylist).toHaveBeenCalledWith(
        { kind: 'add', playlistId: 'p2', tracks: [{ paths: [COPY] }] },
        'Invierno',
      ),
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it('stages as today when the program has no copy', async () => {
    const { hook, onChange, editPlaylist } = onCopy({ copyPathOf: null, membership: {} })
    await waitFor(() => expect(hook.result.current).toBeDefined())
    const next = [{ id: 'p2', name: 'Invierno' }]
    await act(async () => {
      hook.result.current?.single.onChange(next)
    })
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: next, base: [] } },
    })
    expect(editPlaylist).not.toHaveBeenCalled()
  })

  it('keeps staging on a track that already had playlists staged, so nothing staged is hidden from the DJ', async () => {
    const staged = {
      ...open,
      playlists: { rekordbox: { targets: [{ id: 'p3', name: 'Otoño' }], base: [] } },
    } as TrackItem
    const { hook, onChange, editPlaylist } = onCopy({ item: staged })
    await waitFor(() =>
      expect(hook.result.current?.single.value).toEqual([{ id: 'p3', name: 'Otoño' }]),
    )
    const next = [
      { id: 'p3', name: 'Otoño' },
      { id: 'p1', name: 'Verano' },
    ]
    await act(async () => {
      hook.result.current?.single.onChange(next)
    })
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: next, base: [] } },
    })
    expect(editPlaylist).not.toHaveBeenCalled()
  })

  it('writes nothing to Traktor’s collection on the copy until it is confirmed', async () => {
    const { hook, onChange, editPlaylist } = onCopy({ library: 'traktor', canSave: false })
    await waitFor(() => expect(hook.result.current?.disabled).toBe('unconfirmed'))
    await waitFor(() => expect(hook.result.current?.single.value).toHaveLength(1))
    const spec = hook.result.current
    await act(async () => {
      spec?.single.onChange([...spec.single.value, { id: 'p2', name: 'Invierno' }])
    })
    expect(editPlaylist).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  // Main has no check of its own, so a collection not yet known to be confirmed is treated
  // as unconfirmed, as the sidebar does.
  it.each([
    ['is still running', 'pending'],
    ['failed', 'fails'],
  ] as const)(
    'writes nothing to Traktor’s collection on the copy while its collection check %s',
    async (_, canSave) => {
      const { hook, editPlaylist } = onCopy({ library: 'traktor', canSave })
      await waitFor(() => expect(hook.result.current?.single.value).toHaveLength(1))
      if (canSave === 'fails')
        await waitFor(() => expect(window.api.traktorCanSave).toHaveBeenCalled())
      await act(async () => {})
      const spec = hook.result.current
      await act(async () => {
        spec?.single.onChange([...(spec?.single.value ?? []), { id: 'p2', name: 'Invierno' }])
      })
      await act(async () => {})
      expect(editPlaylist).not.toHaveBeenCalled()
    },
  )

  // A tick on the copy does nothing until the check answers, so the field must not look live
  // meanwhile: a tick that silently goes nowhere reads as Surco losing it.
  // Still checking is not "not set up": calling it unconfirmed offered Set up to a DJ whose
  // collection was fine, and the field changed shape when the answer came.
  it('greys the copy field out while Traktor’s collection check is still running, without calling it unconfirmed', async () => {
    const { hook } = onCopy({ library: 'traktor', canSave: 'pending' })
    await waitFor(() => expect(hook.result.current?.single.value).toHaveLength(1))
    expect(hook.result.current?.disabled).toBe('checking')
  })

  // Staging only records the pick on the track, which waits for the convert anyway.
  it('leaves the staging field live while Traktor’s collection check is still running', async () => {
    const { hook } = onCopy({ library: 'traktor', canSave: 'pending', copyPathOf: null })
    await waitFor(() => expect(hook.result.current).toBeDefined())
    expect(hook.result.current?.disabled).toBeUndefined()
  })

  // The suite exits 1 on an unhandled rejection, and the DJ would be told nothing.
  it('says so when the program cannot be read before untagging the copy', async () => {
    const { hook, refused, editPlaylist } = onCopy({
      playlist: vi.fn<ProgramReads['playlist']>(async () => {
        throw new Error('locked')
      }),
    })
    await waitFor(() => expect(hook.result.current?.single.value).toHaveLength(1))
    await act(async () => {
      hook.result.current?.single.onChange([])
    })
    await waitFor(() =>
      expect(refused).toHaveBeenCalledWith('rekordbox', 'unreadable', undefined, undefined),
    )
    expect(editPlaylist).not.toHaveBeenCalled()
  })

  describe('with several tracks selected', () => {
    const withCopy = { id: 'a', inputPath: '/m/a.flac', meta: {} } as TrackItem
    const without = { id: 'b', inputPath: '/m/b.flac', meta: {} } as TrackItem
    const copyOfA = (t: TrackItem) => (t.id === 'a' ? COPY : undefined)
    const verano = { id: 'p1', name: 'Verano' }

    // One edit for every copy, so the DJ gets one notice and one Undo for the whole tick.
    it('adds the copies of a selection at once and stages the tracks without a copy', async () => {
      const { hook, editPlaylist, onChangeTracks } = onCopy({
        item: withCopy,
        tracks: [withCopy, without],
        copyPathOf: copyOfA,
        membership: { [COPY]: [], '/m/b.flac': [] },
      })
      await waitFor(() => expect(hook.result.current).toBeDefined())
      await act(async () => {
        hook.result.current?.bulk.onToggle(verano, true)
      })
      await waitFor(() => expect(editPlaylist).toHaveBeenCalledTimes(1))
      expect(editPlaylist).toHaveBeenCalledWith(
        { kind: 'add', playlistId: 'p1', tracks: [{ paths: [COPY] }] },
        'Verano',
      )
      expect(onChangeTracks).toHaveBeenCalledWith([
        { id: 'b', playlists: { rekordbox: { targets: [verano], base: [] } } },
      ])
    })

    it('counts a selected track as in a playlist when its copy is there', async () => {
      const staged = {
        ...without,
        playlists: { rekordbox: { targets: [verano], base: [] } },
      } as TrackItem
      const { hook } = onCopy({
        item: withCopy,
        tracks: [withCopy, staged],
        copyPathOf: copyOfA,
        membership: { [COPY]: ['p1'], '/m/b.flac': [] },
      })
      await waitFor(() =>
        expect(hook.result.current?.bulk.states).toEqual([{ target: verano, state: 'all' }]),
      )
    })

    it('writes nothing to Traktor’s collection on the copies until it is confirmed', async () => {
      const { hook, editPlaylist } = onCopy({
        library: 'traktor',
        canSave: false,
        item: withCopy,
        tracks: [withCopy, without],
        copyPathOf: copyOfA,
        membership: { [COPY]: [], '/m/b.flac': [] },
      })
      await waitFor(() => expect(hook.result.current?.disabled).toBe('unconfirmed'))
      await act(async () => {
        hook.result.current?.bulk.onToggle(verano, true)
      })
      await act(async () => {})
      expect(editPlaylist).not.toHaveBeenCalled()
    })

    it('says so when the program cannot be read before untagging the copies', async () => {
      const { hook, refused, editPlaylist } = onCopy({
        item: withCopy,
        tracks: [withCopy, without],
        copyPathOf: copyOfA,
        membership: { [COPY]: ['p1'], '/m/b.flac': [] },
        playlist: vi.fn<ProgramReads['playlist']>(async () => {
          throw new Error('locked')
        }),
      })
      await waitFor(() => expect(hook.result.current?.bulk.states).toHaveLength(1))
      await act(async () => {
        hook.result.current?.bulk.onToggle(verano, false)
      })
      await waitFor(() =>
        expect(refused).toHaveBeenCalledWith('rekordbox', 'unreadable', undefined, undefined),
      )
      expect(editPlaylist).not.toHaveBeenCalled()
    })
  })
})
