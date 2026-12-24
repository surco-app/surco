// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../../../shared/metadata'
import type { SmartList } from '../../../shared/smartList'
import { SettingsProvider } from '../lib/settingsContext'
import { djReads, installApi, type ProgramReads, stubApi } from '../test/api'
import type { TrackItem } from '../types'
import { useVersionCopyPlaylists } from './useVersionCopyPlaylists'

const withSync =
  (syncRekordbox: boolean) =>
  ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <SettingsProvider settings={{ syncRekordbox }}>{children}</SettingsProvider>
    </QueryClientProvider>
  )
const wrapper = withSync(true)

function track(over: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 't1',
    inputPath: '/new/strobe.flac',
    fileName: 'strobe.flac',
    listLabel: 'Strobe',
    query: '',
    status: 'idle',
    meta: emptyMetadata(),
    ...over,
  }
}

const makina = [
  { id: '3000', name: 'Makina', kind: 'playlist' as const, count: 1 },
  { id: '3001', name: 'Bases', kind: 'playlist' as const, count: 1 },
]

function programs(
  membership: ProgramReads['membership'],
  traktor?: ProgramReads['membership'],
  smartLists: SmartList[] | 'fails' = [],
) {
  installApi({
    smartLists: {
      ...stubApi().smartLists,
      list: async () => {
        if (smartLists === 'fails') throw new Error('store unreadable')
        return smartLists
      },
    },
    dj: djReads({
      rekordbox: {
        available: async () => true,
        tree: async () => makina,
        membership,
      },
      ...(traktor
        ? {
            traktor: {
              available: async () => true,
              tree: async () => [{ id: 'fri', name: 'Friday', kind: 'playlist', count: 1 }],
              membership: traktor,
            },
          }
        : {}),
    }),
  })
}

// Renders the track beside a control track the gate lets through, sharing the reads: once the
// control has staged, every read the track could have waited on has landed too.
async function renderBesideControl(item: TrackItem): Promise<ReturnType<typeof vi.fn>> {
  const onChange = vi.fn()
  const control = vi.fn()
  renderHook(
    () => {
      useVersionCopyPlaylists({ item, copies: { rekordbox: '/r/strobe.mp3' }, onChange })
      useVersionCopyPlaylists({
        item: track({ id: 'control', inputPath: '/new/control.flac' }),
        copies: { rekordbox: '/r/strobe.mp3' },
        onChange: control,
      })
    },
    { wrapper },
  )
  await waitFor(() => expect(control).toHaveBeenCalled())
  return onChange
}

describe('useVersionCopyPlaylists', () => {
  // The DJ filed the other edit of this track in its playlists: the new file belongs there too,
  // so the field shows them ticked and the convert files it there.
  it("stages the playlists of the program's copy that is another version", async () => {
    programs(vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3001'] })))
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: [{ id: '3001', name: 'Bases' }], base: [] } },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // The copy sits in a Surco smart list because its tags match the rules; the new file joins
  // it the same way once converted, and staged by hand it would be taken out at the next sync.
  it('stages no Surco smart list the copy is in', async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000', '3001'] })),
      undefined,
      [
        {
          id: 's',
          name: 'Makina',
          match: 'all',
          rules: [{ field: 'genre', op: 'has', value: 'Makina' }],
          links: { rekordbox: { playlistId: '3000' } },
        },
      ],
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: [{ id: '3001', name: 'Bases' }], base: [] } },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // Until the settings are read every program looks unsynced: staged then, the list's playlist
  // went with the rest.
  it('stages nothing until the settings say which programs are synced', async () => {
    const membership = vi.fn<ProgramReads['membership']>(async () => ({
      '/r/strobe.mp3': ['3000', '3001'],
    }))
    programs(membership, undefined, [
      {
        id: 's',
        name: 'Makina',
        match: 'all',
        rules: [{ field: 'genre', op: 'has', value: 'Makina' }],
        links: { rekordbox: { playlistId: '3000' } },
      },
    ])
    const client = new QueryClient()
    let settings: { syncRekordbox: boolean } | null = null
    const onChange = vi.fn()
    const hook = renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      {
        wrapper: ({ children }: { children: React.ReactNode }) => (
          <QueryClientProvider client={client}>
            <SettingsProvider settings={settings}>{children}</SettingsProvider>
          </QueryClientProvider>
        ),
      },
    )
    await waitFor(() => expect(membership).toHaveBeenCalled())
    await act(async () => {})
    expect(onChange).not.toHaveBeenCalled()
    settings = { syncRekordbox: true }
    hook.rerender()
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: [{ id: '3001', name: 'Bases' }], base: [] } },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // With the sync off Surco no longer fills that playlist: it is the DJ's, staged like the rest.
  it('stages the playlist a Surco smart list left in a program that is not synced', async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000', '3001'] })),
      undefined,
      [
        {
          id: 's',
          name: 'Makina',
          match: 'all',
          rules: [{ field: 'genre', op: 'has', value: 'Makina' }],
          links: { rekordbox: { playlistId: '3000' } },
        },
      ],
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper: withSync(false) },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: {
        rekordbox: {
          targets: [
            { id: '3000', name: 'Makina' },
            { id: '3001', name: 'Bases' },
          ],
          base: [],
        },
      },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // The open file already sits in a Surco list: left in the base while the field never offers
  // it, the convert would read it as unticked and take the file out.
  it('keeps a Surco smart list the file is in out of the staged base', async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({
        '/new/strobe.flac': ['3000'],
        '/r/strobe.mp3': ['3001'],
      })),
      undefined,
      [
        {
          id: 's',
          name: 'Makina',
          match: 'all',
          rules: [{ field: 'genre', op: 'has', value: 'Makina' }],
          links: { rekordbox: { playlistId: '3000' } },
        },
      ],
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: [{ id: '3001', name: 'Bases' }], base: [] } },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // A smart list store main cannot read must not stop the other version's playlists from
  // reaching the new file: with no Surco list known, none is left out.
  it('stages the copy’s playlists when the smart lists cannot be read', async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3001'] })),
      undefined,
      'fails',
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: { rekordbox: { targets: [{ id: '3001', name: 'Bases' }], base: [] } },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // The open file is in rekordbox too: staging the copy's playlists alone would leave Friday
  // out of the picks while it stays in the base, and the convert would take the file out.
  it("keeps the playlists the track's own file is in beside the copy's", async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({
        '/new/strobe.flac': ['3000'],
        '/r/strobe.mp3': ['3001'],
      })),
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({
      playlists: {
        rekordbox: {
          targets: [
            { id: '3000', name: 'Makina' },
            { id: '3001', name: 'Bases' },
          ],
          base: ['3000'],
        },
      },
      copyPlaylistsFilled: ['rekordbox'],
    })
  })

  // Staging what the field already shows is no edit: it would only add an undo step and mark
  // the track as changed on opening.
  it("stages nothing when the copy's playlists add none to the track's own", async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({
        '/new/strobe.flac': ['3000', '3001'],
        '/r/strobe.mp3': ['3001'],
      })),
    )
    const onChange = vi.fn()
    const onRecordUndo = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
          onRecordUndo,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({ copyPlaylistsFilled: ['rekordbox'] })
    expect(onRecordUndo).not.toHaveBeenCalled()
  })

  it('records an undo step first, so ⌘Z takes the staged playlists back', async () => {
    programs(vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000'] })))
    const order: string[] = []
    const onRecordUndo = vi.fn(() => order.push('undo'))
    const onChange = vi.fn(() => order.push('change'))
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
          onRecordUndo,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onRecordUndo).toHaveBeenCalledWith(['t1'])
    expect(order).toEqual(['undo', 'change'])
  })

  // Nothing to stage, but the copy was looked at: a later pick of the DJ is not waited on.
  it('marks a copy in no playlists as seen without staging nor an undo step', async () => {
    programs(vi.fn<ProgramReads['membership']>(async () => ({})))
    const onChange = vi.fn()
    const onRecordUndo = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3' },
          onChange,
          onRecordUndo,
        }),
      { wrapper },
    )
    await waitFor(() => expect(onChange).toHaveBeenCalled())
    expect(onChange).toHaveBeenCalledWith({ copyPlaylistsFilled: ['rekordbox'] })
    expect(onRecordUndo).not.toHaveBeenCalled()
  })

  // Once per track: after ⌘Z or after the DJ emptied the field, staging again would undo them.
  it('stages nothing again for a program already filled from its copy', async () => {
    const membership = vi.fn<ProgramReads['membership']>(async () => ({
      '/r/strobe.mp3': ['3000'],
    }))
    programs(membership)
    const onChange = await renderBesideControl(track({ copyPlaylistsFilled: ['rekordbox'] }))
    expect(onChange).not.toHaveBeenCalled()
    expect(membership).toHaveBeenCalledTimes(1)
  })

  it('keeps what the DJ already staged for that program', async () => {
    programs(vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000'] })))
    const onChange = await renderBesideControl(
      track({ playlists: { rekordbox: { targets: [], base: [] } } }),
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  // Clear all asks for an empty track: nothing the library holds comes back after it.
  it('stages nothing after Clear all', async () => {
    programs(vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000'] })))
    const onChange = await renderBesideControl(track({ metaCleared: true }))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('stages each program from its own copy, in one change when both are ready together', async () => {
    programs(
      vi.fn<ProgramReads['membership']>(async () => ({ '/r/strobe.mp3': ['3000'] })),
      vi.fn<ProgramReads['membership']>(async () => ({ '/t/strobe.wav': ['fri'] })),
    )
    const onChange = vi.fn()
    renderHook(
      () =>
        useVersionCopyPlaylists({
          item: track(),
          copies: { rekordbox: '/r/strobe.mp3', traktor: '/t/strobe.wav' },
          onChange,
        }),
      { wrapper },
    )
    await waitFor(() =>
      expect(onChange.mock.calls.flatMap(([p]) => p.copyPlaylistsFilled)).toHaveLength(2),
    )
    const staged = Object.assign({}, ...onChange.mock.calls.map(([p]) => p.playlists))
    expect(staged).toEqual({
      rekordbox: { targets: [{ id: '3000', name: 'Makina' }], base: [] },
      traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: [] },
    })
  })
})
