// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, QueryObserver, useQuery } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import type { RekordboxEditResult, SourceNode, SourcePlaylistEntry } from '../../../shared/types'
import '../i18n'
import { onAppliesLater } from '../lib/appliesLater'
import { onEdits } from '../lib/editRefused'
import { markOwnRemovals, takeOwnRemoval } from '../lib/ownRemovals'
import { djReads, type ProgramReads } from '../test/api'
import { useRekordboxEdits } from './useRekordboxEdits'

afterEach(cleanup)

const row = (linkId: string): SourcePlaylistEntry => ({
  path: `/m/${linkId}.wav`,
  separator: false,
  meta: {},
  linkId,
})
const ORDER = [row('a'), row('b'), row('c')]
const playlist = (id: string): SourceNode => ({ id, name: id, kind: 'playlist', count: 1 })
const TREE: SourceNode[] = [
  { id: 'A', name: 'A', kind: 'folder', count: 1, children: [playlist('a1')] },
  playlist('b'),
]

function setup(
  answer: Promise<RekordboxEditResult>,
  beforeWrite?: () => Promise<unknown>,
  program: DjProgram = 'rekordbox',
) {
  const loadRekordboxPlaylist = vi.fn().mockResolvedValue(ORDER)
  const loadRekordboxTree = vi.fn().mockResolvedValue(TREE)
  ;(window as unknown as { api: unknown }).api = {
    dj: djReads({
      [program]: {
        playlist: loadRekordboxPlaylist,
        tree: loadRekordboxTree,
        editPlaylist: vi.fn(() => answer),
      },
    }),
  }
  const notify = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(
    () => ({
      edit: useRekordboxEdits(notify, program, beforeWrite),
      entries: useQuery({
        queryKey: ['source-playlist', program, 'f'],
        queryFn: () => window.api.dj.playlist(program, 'f'),
        staleTime: Number.POSITIVE_INFINITY,
      }).data,
      tree: useQuery({
        queryKey: ['source-tree', program],
        queryFn: () => window.api.dj.tree(program),
        staleTime: Number.POSITIVE_INFINITY,
      }).data,
    }),
    { wrapper },
  )
  return { ...hook, notify, loadRekordboxPlaylist, loadRekordboxTree, client }
}

describe('useRekordboxEdits', () => {
  // The dragged row must not snap back while rekordbox is written; if the write is refused,
  // the re-read puts the collection's real order back and the notice says why.
  it('shows a move at once and returns to the real order when it is refused', async () => {
    let refuse: (r: RekordboxEditResult) => void = () => {}
    const { result, notify, loadRekordboxPlaylist } = setup(
      new Promise((resolve) => {
        refuse = resolve
      }),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    let done: Promise<RekordboxEditResult> = Promise.resolve({ applied: true })
    act(() => {
      done = result.current.edit(
        { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: 'a' },
        'Factory',
      )
    })
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.linkId)).toEqual(['c', 'a', 'b']),
    )
    await act(async () => {
      refuse({ applied: false, reason: 'cancelled' })
      await done
    })
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2)
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.linkId)).toEqual(['a', 'b', 'c']),
    )
    expect(notify).not.toHaveBeenCalled()
  })

  // A renumber is drawn like a move: the rows must not sit in the old order while the program
  // is written, and a refused write brings the real order back by the re-read.
  it('shows a reorder at once and returns to the real order when it is refused', async () => {
    let refuse: (r: RekordboxEditResult) => void = () => {}
    const { result, loadRekordboxPlaylist } = setup(
      new Promise((resolve) => {
        refuse = resolve
      }),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    let done: Promise<RekordboxEditResult> = Promise.resolve({ applied: true })
    act(() => {
      done = result.current.edit(
        { kind: 'reorder', playlistId: 'f', linkIds: ['c', 'a', 'b'] },
        'Factory',
      )
    })
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.linkId)).toEqual(['c', 'a', 'b']),
    )
    await act(async () => {
      refuse({ applied: false, reason: 'stale' })
      await done
    })
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2)
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.linkId)).toEqual(['a', 'b', 'c']),
    )
  })

  it('paints a move at once while the ask before writing is still unanswered', async () => {
    const { result } = setup(Promise.resolve({ applied: true }), () => new Promise(() => {}))
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    act(() => {
      void result.current.edit(
        { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: 'a' },
        'Factory',
      )
    })
    await waitFor(() =>
      expect(result.current.entries?.map((e) => e.linkId)).toEqual(['c', 'a', 'b']),
    )
    expect(window.api.dj.editPlaylist).not.toHaveBeenCalled()
  })

  it('does not ask for an edit the program cannot do', async () => {
    const beforeWrite = vi.fn(async () => {})
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    ;(window as unknown as { api: unknown }).api = { dj: djReads() }
    const { result } = renderHook(() => useRekordboxEdits(vi.fn(), 'engine', beforeWrite), {
      wrapper,
    })
    await act(async () => {
      await result.current(
        { kind: 'insertSeparator', playlistId: '7', beforeLinkId: '1' },
        'Sesion',
      )
    })
    expect(beforeWrite).not.toHaveBeenCalled()
  })

  it('sends two quick edits in the order they were painted even when the second ask would answer first', async () => {
    let releaseFirst: () => void = () => {}
    const beforeWrite = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>((resolve) => (releaseFirst = resolve)))
      .mockResolvedValue(undefined)
    const { result } = setup(Promise.resolve({ applied: true }), beforeWrite)
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    let both: Promise<unknown> = Promise.resolve()
    act(() => {
      both = Promise.all([
        result.current.edit({ kind: 'rename', playlistId: 'f', name: 'One' }, 'One'),
        result.current.edit({ kind: 'rename', playlistId: 'f', name: 'Two' }, 'Two'),
      ])
    })
    await waitFor(() => expect(beforeWrite).toHaveBeenCalled())
    expect(window.api.dj.editPlaylist).not.toHaveBeenCalled()
    await act(async () => {
      releaseFirst()
      await both
    })
    expect(vi.mocked(window.api.dj.editPlaylist).mock.calls.map((c) => c[2])).toEqual([
      'One',
      'Two',
    ])
  })

  it('sends the playlist name with the edit, for the queue to show', async () => {
    const { result } = setup(Promise.resolve({ applied: true }))
    await act(async () => {
      await result.current.edit({ kind: 'rename', playlistId: 'f', name: 'Factory 26' }, 'Factory')
    })
    expect(window.api.dj.editPlaylist).toHaveBeenCalledWith(
      'rekordbox',
      { kind: 'rename', playlistId: 'f', name: 'Factory 26' },
      'Factory',
    )
  })

  it('refuses on Engine DJ an edit its writer cannot do, without sending it', async () => {
    const dj = djReads()
    ;(window as unknown as { api: unknown }).api = { dj }
    const client = new QueryClient()
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useRekordboxEdits(vi.fn(), 'engine'), { wrapper })
    let answer: RekordboxEditResult | undefined
    await act(async () => {
      answer = await result.current(
        { kind: 'insertSeparator', playlistId: '7', beforeLinkId: '1' },
        'Sesion',
      )
    })
    expect(answer).toEqual({ applied: false, reason: 'read-only' })
    expect(dj.editPlaylist).not.toHaveBeenCalled()
  })

  it('re-reads the membership after an edit, since a deleted playlist changes the dots', async () => {
    const { result, client } = setup(Promise.resolve({ applied: true }))
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await act(async () => {
      await result.current.edit({ kind: 'delete', playlistId: 'f' }, 'Factory')
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-membership'] })
  })

  // A focus re-read already in flight when the row is dropped answers with the order from
  // before the move; landing over the drawn move, it flashed the old order until the
  // re-read after the write put the new one back.
  it('keeps the drawn move over a re-read that started before it', async () => {
    const { result, loadRekordboxPlaylist, client } = setup(new Promise(() => {}))
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    let stale: (rows: SourcePlaylistEntry[]) => void = () => {}
    loadRekordboxPlaylist.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          stale = resolve
        }),
    )
    act(() => {
      void client.invalidateQueries({ queryKey: ['source-playlist'] })
    })
    await waitFor(() => expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2))
    act(() => {
      void result.current.edit(
        { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: 'a' },
        'Factory',
      )
    })
    await act(async () => {
      stale(ORDER)
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.entries?.map((e) => e.linkId)).toEqual(['c', 'a', 'b'])
  })

  it('reports an add by what it did with each track', async () => {
    const { result, notify } = setup(
      Promise.resolve({
        applied: true,
        report: { added: 1, already: 0, notInCollection: 1, ambiguous: 0 },
      }),
    )
    await act(async () => {
      await result.current.edit({ kind: 'add', playlistId: 'h', tracks: [] }, 'House')
    })
    expect(notify).toHaveBeenCalledWith(
      '1 added to “House”. 1 is not in the rekordbox collection',
      'done',
    )
  })

  // The check before the write found rekordbox closed, but it opened before the write and the
  // edit was queued. The DJ is told it waits, with the way to close it, even so.
  it('says a queued edit waits for the program to close, even when the check before it found it closed', async () => {
    const { result, notify } = setup(Promise.resolve({ applied: false, queued: true, opId: 'o' }))
    const announced = vi.fn()
    const stop = onAppliesLater(announced)
    await act(async () => {
      await result.current.edit({ kind: 'add', playlistId: 'h', tracks: [] }, 'House')
    })
    stop()
    expect(announced).toHaveBeenCalledExactlyOnceWith('rekordbox')
    expect(notify).not.toHaveBeenCalled()
  })

  // A held ⌥⌘↑ queues a move per repeat. The re-read after the first would bring the order
  // from before the second and send the row back a step, so the playlist is read again only
  // once the last of them is written; a refused one reads it at once, whatever is queued.
  it('re-reads a playlist only after its last queued move, or at once when one is refused', async () => {
    const answers: ((r: RekordboxEditResult) => void)[] = []
    const { result, loadRekordboxPlaylist } = setup(Promise.resolve({ applied: true }))
    vi.mocked(window.api.dj.editPlaylist).mockImplementation(
      () =>
        new Promise((resolve) => {
          answers.push(resolve)
        }),
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    const move = () =>
      act(() => {
        void result.current.edit(
          { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: 'a' },
          'Factory',
        )
      })
    move()
    move()
    move()
    await waitFor(() => expect(answers).toHaveLength(3))
    await act(async () => answers[0]({ applied: true }))
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(1)
    await act(async () => answers[1]({ applied: false, reason: 'write-failed' }))
    await waitFor(() => expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2))
    await act(async () => answers[2]({ applied: true }))
    await waitFor(() => expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(3))
  })

  // A move that failed before its write still leaves the queue: left counted, it kept the
  // playlist from ever being read again after the moves that followed.
  it('re-reads the playlist after a later move when an earlier one threw before its write', async () => {
    const { result, client, loadRekordboxPlaylist } = setup(Promise.resolve({ applied: true }))
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    const move = () =>
      result.current.edit(
        { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: 'a' },
        'Factory',
      )
    const draw = vi.spyOn(client, 'setQueryData').mockImplementationOnce(() => {
      throw new Error('draw failed')
    })
    await act(async () => {
      await expect(move()).rejects.toThrow('draw failed')
    })
    draw.mockRestore()
    await act(async () => {
      await move()
    })
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2)
  })

  // A move that lands where it already was comes back applied with no write: the collection
  // is still re-read, but there is nothing to announce.
  it('re-reads and stays quiet for a move that changed nothing', async () => {
    const { result, notify, loadRekordboxPlaylist } = setup(Promise.resolve({ applied: true }))
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    await act(async () => {
      await result.current.edit(
        { kind: 'move', playlistId: 'f', linkIds: ['c'], beforeLinkId: null },
        'Factory',
      )
    })
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2)
    expect(notify).not.toHaveBeenCalled()
  })
})

describe('useRekordboxEdits drawing the tree', () => {
  it('draws a created playlist in the tree at once, pending, and re-reads the tree after the write', async () => {
    let answer: (r: RekordboxEditResult) => void = () => {}
    const { result, loadRekordboxTree } = setup(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let done: Promise<RekordboxEditResult> = Promise.resolve({ applied: true })
    act(() => {
      done = result.current.edit(
        { kind: 'create', parentId: 'A', name: 'New', folder: false },
        'New',
      )
    })
    await waitFor(() =>
      expect(result.current.tree?.[0].children?.map((n) => n.name)).toEqual(['a1', 'New']),
    )
    expect(result.current.tree?.[0].children?.[1].id.startsWith('pending:')).toBe(true)
    await act(async () => {
      answer({ applied: true, createdId: '777' })
      await done
    })
    expect(loadRekordboxTree).toHaveBeenCalledTimes(2)
  })

  it('draws a rename, a delete and a node move before the program answers', async () => {
    const { result } = setup(new Promise(() => {}))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() => {
      void result.current.edit({ kind: 'rename', playlistId: 'b', name: 'B2' }, 'b')
    })
    await waitFor(() => expect(result.current.tree?.[1].name).toBe('B2'))
    act(() => {
      void result.current.edit(
        { kind: 'moveNode', playlistId: 'b', parentId: 'A', beforeId: 'a1' },
        'b',
      )
    })
    await waitFor(() =>
      expect(result.current.tree?.[0].children?.map((n) => n.id)).toEqual(['b', 'a1']),
    )
    act(() => {
      void result.current.edit({ kind: 'delete', playlistId: 'A' }, 'A')
    })
    await waitFor(() => expect(result.current.tree).toEqual([]))
  })

  it('returns to the real tree when the write is refused', async () => {
    let refuse: (r: RekordboxEditResult) => void = () => {}
    const { result } = setup(
      new Promise((resolve) => {
        refuse = resolve
      }),
    )
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let done: Promise<RekordboxEditResult> = Promise.resolve({ applied: true })
    act(() => {
      done = result.current.edit({ kind: 'delete', playlistId: 'b' }, 'b')
    })
    await waitFor(() => expect(result.current.tree).toHaveLength(1))
    await act(async () => {
      refuse({ applied: false, reason: 'cancelled' })
      await done
    })
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
  })

  it('marks what a delete takes as Surco’s own removal, so the open playlist closes quietly', async () => {
    const { result } = setup(new Promise(() => {}))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() => {
      void result.current.edit({ kind: 'delete', playlistId: 'A' }, 'A')
    })
    expect(takeOwnRemoval('a1')).toBe(true)
  })

  it('leaves no own-removal mark behind once a refused delete has settled', async () => {
    let refuse: (r: RekordboxEditResult) => void = () => {}
    const { result } = setup(
      new Promise((resolve) => {
        refuse = resolve
      }),
    )
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let done: Promise<RekordboxEditResult> = Promise.resolve({ applied: true })
    act(() => {
      done = result.current.edit({ kind: 'delete', playlistId: 'b' }, 'b')
    })
    await act(async () => {
      refuse({ applied: false, reason: 'cancelled' })
      await done
    })
    expect(takeOwnRemoval('b')).toBe(false)
  })

  // Whoever sent it goes on over the list as it is by then: a selection, the next move.
  it('ends any other edit only once the tree is read again', async () => {
    const { result, loadRekordboxTree } = setup(Promise.resolve({ applied: true }))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let arrive = (_: SourceNode[]): void => {}
    loadRekordboxTree.mockImplementation(
      () =>
        new Promise<SourceNode[]>((resolve) => {
          arrive = resolve
        }),
    )
    const ended = vi.fn()
    await act(async () => {
      void result.current.edit({ kind: 'delete', playlistId: 'b' }, 'b').then(ended)
    })
    await waitFor(() => expect(loadRekordboxTree).toHaveBeenCalledTimes(2))
    expect(ended).not.toHaveBeenCalled()
    await act(async () => arrive([TREE[0]]))
    await waitFor(() => expect(ended).toHaveBeenCalled())
  })

  // The undo of an edit holds the ones after it. The tree still has to be told whose removal it was
  // when it does arrive.
  it('ends an undo once written, with the re-read of the tree still to come', async () => {
    const { result, loadRekordboxTree } = setup(Promise.resolve({ applied: true }))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let arrive = (_: SourceNode[]): void => {}
    loadRekordboxTree.mockImplementation(
      () =>
        new Promise<SourceNode[]>((resolve) => {
          arrive = resolve
        }),
    )
    const ended = vi.fn()
    await act(async () => {
      void result.current
        .edit({ kind: 'delete', playlistId: 'b' }, 'b', { waitsForReread: false })
        .then(ended)
    })
    await waitFor(() => expect(ended).toHaveBeenCalledWith({ applied: true }))
    expect(takeOwnRemoval('b')).toBe(true)
    markOwnRemovals(['b'])
    await act(async () => arrive([TREE[0]]))
    await waitFor(() => expect(takeOwnRemoval('b')).toBe(false))
  })

  // The next move of the DJ goes over what is drawn. A row named by its place is another one until
  // the playlist is read again, and an order that was not taken is not the one there.
  it.each<[string, DjProgram, RekordboxEditResult, boolean]>([
    ['at once in rekordbox', 'rekordbox', { applied: true }, false],
    ['at once in Engine DJ', 'engine', { applied: true }, false],
    ['with the playlist read in Traktor', 'traktor', { applied: true }, true],
    ['with the playlist read in Serato', 'serato', { applied: true }, true],
    ['with the playlist read in VirtualDJ', 'virtualdj', { applied: true }, true],
    ['with it read when refused', 'rekordbox', { applied: false, reason: 'stale' }, true],
  ])(
    'ends the undo of an order %s, and never waits for the tree',
    async (_, program, answer, waits) => {
      const { result, loadRekordboxPlaylist, loadRekordboxTree } = setup(
        Promise.resolve(answer),
        undefined,
        program,
      )
      await waitFor(() => expect(result.current.entries).toHaveLength(3))
      await waitFor(() => expect(result.current.tree).toHaveLength(2))
      loadRekordboxTree.mockImplementation(() => new Promise(() => {}))
      let arrive = (): void => {}
      loadRekordboxPlaylist.mockImplementation(
        () =>
          new Promise((resolve) => {
            arrive = () => resolve(ORDER)
          }),
      )
      const ended = vi.fn()
      await act(async () => {
        void result.current
          .edit({ kind: 'reorder', playlistId: 'f', linkIds: ['c', 'a', 'b'] }, 'Factory', {
            waitsForReread: false,
          })
          .then(ended)
      })
      await waitFor(() => expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2))
      await act(async () => new Promise((next) => setTimeout(next, 20)))
      expect(ended).toHaveBeenCalledTimes(waits ? 0 : 1)
      await act(async () => arrive())
      await waitFor(() => expect(ended).toHaveBeenCalledOnce())
    },
  )

  // One of them can be of a volume that hangs, or the whole collection.
  it.each<[string, RekordboxEditResult]>([
    ['taken', { applied: true }],
    ['refused', { applied: false, reason: 'stale' }],
  ])('ends the undo of an order %s with the other lists still being read', async (_, answer) => {
    const { result, loadRekordboxPlaylist, client } = setup(
      Promise.resolve(answer),
      undefined,
      'traktor',
    )
    await waitFor(() => expect(result.current.entries).toHaveLength(3))
    const readOther = vi.fn().mockResolvedValue([])
    const other = new QueryObserver(client, {
      queryKey: ['source-playlist', 'traktor', 'other'],
      queryFn: readOther,
    })
    onTestFinished(other.subscribe(() => {}))
    await waitFor(() => expect(other.getCurrentResult().isSuccess).toBe(true))
    readOther.mockImplementation(() => new Promise(() => {}))
    const ended = vi.fn()
    await act(async () => {
      void result.current
        .edit({ kind: 'reorder', playlistId: 'f', linkIds: ['c', 'a', 'b'] }, 'Factory', {
          waitsForReread: false,
        })
        .then(ended)
    })
    await waitFor(() => expect(ended).toHaveBeenCalledWith(answer))
    expect(loadRekordboxPlaylist).toHaveBeenCalledTimes(2)
    expect(readOther).toHaveBeenCalledTimes(2)
  })

  it('marks nothing for a move in rekordbox, whose ids survive it, so the moved open playlist stays open', async () => {
    const { result } = setup(new Promise(() => {}))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    act(() => {
      void result.current.edit(
        { kind: 'moveNode', playlistId: 'b', parentId: 'A', beforeId: null },
        'b',
      )
    })
    await waitFor(() =>
      expect(result.current.tree?.[0].children?.map((n) => n.id)).toEqual(['a1', 'b']),
    )
    expect(takeOwnRemoval('b')).toBe(false)
  })

  it('keeps the drawn tree over a re-read that started before the edit', async () => {
    const { result, loadRekordboxTree, client } = setup(new Promise(() => {}))
    await waitFor(() => expect(result.current.tree).toHaveLength(2))
    let stale: (nodes: SourceNode[]) => void = () => {}
    loadRekordboxTree.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          stale = resolve
        }),
    )
    act(() => {
      void client.invalidateQueries({ queryKey: ['source-tree'] })
    })
    await waitFor(() => expect(loadRekordboxTree).toHaveBeenCalledTimes(2))
    act(() => {
      void result.current.edit({ kind: 'rename', playlistId: 'b', name: 'B2' }, 'b')
    })
    await act(async () => {
      stale(TREE)
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.tree?.[1].name).toBe('B2')
  })
})

describe('useRekordboxEdits on Traktor', () => {
  it('sends the edit to Traktor and names Traktor in what it reports', async () => {
    const editTraktorPlaylist = vi.fn(async () => ({
      applied: true as const,
      report: { added: 1, already: 0, notInCollection: 1, ambiguous: 0 },
    }))
    const editRekordboxPlaylist = vi.fn<ProgramReads['editPlaylist']>()
    ;(window as unknown as { api: unknown }).api = {
      dj: djReads({
        rekordbox: { editPlaylist: editRekordboxPlaylist },
        traktor: { editPlaylist: editTraktorPlaylist },
      }),
    }
    const notify = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useRekordboxEdits(notify, 'traktor'), { wrapper })
    await act(async () => {
      await result.current(
        { kind: 'add', playlistId: 'fri', tracks: [{ paths: ['/m/a.wav'] }] },
        'Friday',
      )
    })
    expect(editTraktorPlaylist).toHaveBeenCalled()
    expect(editRekordboxPlaylist).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      '1 added to “Friday”. 1 is not in the Traktor collection',
      'done',
    )
  })

  function traktorEdits(answer: RekordboxEditResult) {
    ;(window as unknown as { api: unknown }).api = {
      dj: djReads({
        rekordbox: { editPlaylist: vi.fn() },
        traktor: { editPlaylist: vi.fn(async () => answer) },
      }),
    }
    const notify = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useRekordboxEdits(notify, 'traktor'), { wrapper })
    return { edit: result, notify, client }
  }

  it('names Traktor, not rekordbox, when Traktor refuses an edit', async () => {
    const { edit, notify } = traktorEdits({ applied: false, reason: 'read-only' })
    const refused = vi.fn()
    const stop = onEdits({ refused, saved: () => {} })
    await act(async () => {
      await edit.current({ kind: 'rename', playlistId: 'fri', name: 'Sat' }, 'Friday')
    })
    stop()
    expect(refused).toHaveBeenCalledExactlyOnceWith('traktor', 'read-only', 'fri', 'Friday')
    expect(notify).not.toHaveBeenCalled()
  })

  // A new list has no id yet, and the name it was refused for belongs to the folder it goes in.
  it('says which list each edit was of, and the folder of a new one', async () => {
    const { edit } = traktorEdits({ applied: true })
    const saved = vi.fn()
    const stop = onEdits({ refused: () => {}, saved })
    await act(async () => {
      await edit.current({ kind: 'rename', playlistId: 'fri', name: 'Sat' }, 'Friday')
      await edit.current({ kind: 'create', parentId: 'gigs', name: 'Sun', folder: false }, 'Sun')
    })
    stop()
    expect(saved.mock.calls).toEqual([
      ['traktor', 'fri'],
      ['traktor', 'gigs'],
    ])
  })

  it('re-reads which rekordbox, Traktor and Engine DJ playlists hold each track after an edit, since any of them may have changed', async () => {
    const { edit, client } = traktorEdits({ applied: true })
    for (const p of ['rekordbox', 'traktor', 'engine'])
      client.setQueryData([`${p}-membership`, ['/m/a.wav']], {})
    await act(async () => {
      await edit.current({ kind: 'rename', playlistId: 'fri', name: 'Sat' }, 'Friday')
    })
    const invalidated = (p: string) =>
      client.getQueryState([`${p}-membership`, ['/m/a.wav']])?.isInvalidated
    expect(invalidated('rekordbox')).toBe(true)
    expect(invalidated('traktor')).toBe(true)
    expect(invalidated('engine')).toBe(true)
  })
})

describe('useRekordboxEdits on Serato', () => {
  function seratoEdits(answer: RekordboxEditResult) {
    const editRekordboxPlaylist = vi.fn<ProgramReads['editPlaylist']>()
    const editSeratoPlaylist = vi.fn<ProgramReads['editPlaylist']>(async () => answer)
    ;(window as unknown as { api: unknown }).api = {
      dj: djReads({
        rekordbox: { editPlaylist: editRekordboxPlaylist },
        serato: { editPlaylist: editSeratoPlaylist },
      }),
    }
    const notify = vi.fn()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => useRekordboxEdits(notify, 'serato'), { wrapper })
    return { edit: result, notify, client, editRekordboxPlaylist, editSeratoPlaylist }
  }

  it('sends the edit to Serato and names Serato and its crate in what it reports', async () => {
    const { edit, notify, editRekordboxPlaylist, editSeratoPlaylist } = seratoEdits({
      applied: true,
      report: { added: 1, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    await act(async () => {
      await edit.current(
        { kind: 'add', playlistId: 'fri', tracks: [{ paths: ['/m/a.wav'] }] },
        'Friday',
      )
    })
    expect(editSeratoPlaylist).toHaveBeenCalled()
    expect(editRekordboxPlaylist).not.toHaveBeenCalled()
    expect(notify).toHaveBeenCalledWith(
      '1 added to “Friday”. 1 is on another drive or no longer exists',
      'done',
    )
  })

  it('re-reads which Serato crates hold each track after an edit', async () => {
    const { edit, client } = seratoEdits({ applied: true })
    client.setQueryData(['serato-membership', ['/m/a.wav']], {})
    await act(async () => {
      await edit.current({ kind: 'rename', playlistId: 'fri', name: 'Sat' }, 'Friday')
    })
    expect(client.getQueryState(['serato-membership', ['/m/a.wav']])?.isInvalidated).toBe(true)
  })
})
