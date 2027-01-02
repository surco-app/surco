// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../../../shared/djProgram'
import type {
  PlaylistLibrary,
  RekordboxEditResult,
  SourcePlaylistEntry,
} from '../../../shared/types'
import '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { clearActionUndo, takeActionUndo } from '../lib/actionUndo'
import { ANSWER_LIMIT_MS } from '../lib/answerLimit'
import { onAppliesLater } from '../lib/appliesLater'
import { onEdits } from '../lib/editRefused'
import type { Membership } from '../lib/rekordboxPlaylists'
import { ToastProvider } from '../lib/toastContext'
import { djReads, installApi } from '../test/api'
import { queuedKey, useCopyPlaylistEdits } from './useCopyPlaylistEdits'

const COPY = '/r/a.aiff'

const row = (path: string | null, linkId: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {} as SourcePlaylistEntry['meta'],
  linkId,
})

const ADDED_ONE: RekordboxEditResult = {
  applied: true,
  report: { added: 1, already: 0, notInCollection: 0, ambiguous: 0 },
}

let stopHearing = (): void => {}

function setup({
  library = 'rekordbox',
  edits = [],
  playlists = [],
  membership = {},
}: {
  library?: PlaylistLibrary
  edits?: RekordboxEditResult[]
  playlists?: SourcePlaylistEntry[][]
  membership?: Membership
} = {}) {
  const editPlaylist = vi.fn<(...args: unknown[]) => Promise<RekordboxEditResult>>()
  for (const result of edits) editPlaylist.mockResolvedValueOnce(result)
  editPlaylist.mockResolvedValue({ applied: true })
  const playlist = vi.fn<(id: string) => Promise<SourcePlaylistEntry[]>>()
  for (const entries of playlists) playlist.mockResolvedValueOnce(entries)
  playlist.mockResolvedValue([])
  const dj = djReads({ [library as DjProgram]: { editPlaylist, playlist } })
  installApi({ dj })
  const reportUndo = vi.fn((_message: string, _onUndo: () => unknown) => () => {})
  const reportNotice = vi.fn()
  const failed = vi.fn()
  stopHearing = onEdits({
    refused: (program, reason) => failed(`${program} ${reason}`),
    saved: () => {},
  })
  const line = createActionLineStore(({ text }) => failed(text))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider value={{ reportUndo, reportNotice }}>
        <ActionLineContext.Provider value={line}>{children}</ActionLineContext.Provider>
      </ToastProvider>
    </QueryClientProvider>
  )
  const hook = renderHook(
    ({ membership: m }: { membership: Membership }) => useCopyPlaylistEdits(library, m),
    { wrapper, initialProps: { membership } },
  )
  const undo = async () => {
    await act(async () => {
      reportUndo.mock.calls[0][1]()
    })
    await waitFor(() => expect(dj.editPlaylist).toHaveBeenCalledTimes(edits.length + 1))
  }
  return { hook, client, dj, playlist, reportUndo, reportNotice, failed, line, undo }
}

afterEach(() => {
  clearActionUndo()
  stopHearing()
})

const NOT_IN_PLACE = { key: 'notices.orderNotBack', values: { name: 'Verano' } }

describe('useCopyPlaylistEdits', () => {
  it('adds the copy to the playlist right away and offers Undo, so the DJ never leaves Surco to file it', async () => {
    const { hook, dj, reportUndo } = setup({ edits: [ADDED_ONE] })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    expect(dj.editPlaylist).toHaveBeenCalledWith(
      'rekordbox',
      { kind: 'add', playlistId: 'p1', tracks: [{ paths: [COPY] }] },
      'Verano',
    )
    expect(reportUndo).toHaveBeenCalledWith(
      expect.stringContaining('1 added'),
      expect.any(Function),
    )
  })

  it('offers no Undo when the copy was already in the playlist, so Undo never takes out a row the DJ filed', async () => {
    const { hook, reportUndo, reportNotice } = setup({
      edits: [
        { applied: true, report: { added: 0, already: 1, notInCollection: 0, ambiguous: 0 } },
      ],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    expect(reportNotice).toHaveBeenCalledWith(expect.stringContaining('Verano'), 'warn')
    expect(reportUndo).not.toHaveBeenCalled()
  })

  it('takes out only the rows it added on Undo, leaving a copy the DJ had filed before', async () => {
    const OTHER = '/r/b.aiff'
    const { hook, dj, undo } = setup({
      edits: [
        { applied: true, report: { added: 1, already: 1, notInCollection: 0, ambiguous: 0 } },
      ],
      playlists: [[row(OTHER, 'L1')], [row(OTHER, 'L1'), row(COPY, 'L5')]],
    })
    await act(() => hook.result.current.toggle([COPY, OTHER], { id: 'p1', name: 'Verano' }, true))
    await undo()
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'rekordbox',
      { kind: 'remove', playlistId: 'p1', linkIds: ['L5'] },
      'Verano',
    )
  })

  // Taken as gone back, it would be said to be undone under its own refusal.
  it('answers that an Undo did not go back when the program turns it down', async () => {
    const { hook, reportUndo } = setup({
      edits: [ADDED_ONE, { applied: false, reason: 'write-failed' }],
      playlists: [[], [row(COPY, 'L5')]],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    await act(async () => {
      expect(await reportUndo.mock.calls[0][1]()).toBe(false)
    })
  })

  it('says in red when Undo cannot read the playlist, so the DJ knows the copy is still there', async () => {
    const { hook, playlist, reportUndo, failed } = setup({ edits: [ADDED_ONE] })
    playlist.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('locked'))
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    await act(async () => {
      reportUndo.mock.calls[0][1]()
    })
    await waitFor(() => expect(failed).toHaveBeenCalledWith('rekordbox unreadable'))
  })

  // The undos pressed after it wait for this one.
  it('gives up its Undo and says so when the playlist never answers, and takes nothing out later', async () => {
    const { hook, dj, playlist, reportUndo, failed } = setup({ edits: [ADDED_ONE] })
    let answer = (_: SourcePlaylistEntry[]): void => {}
    playlist.mockResolvedValueOnce([]).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    vi.useFakeTimers()
    try {
      const ended = vi.fn()
      void Promise.resolve(reportUndo.mock.calls[0][1]()).then(ended)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      expect(ended).toHaveBeenCalled()
      expect(failed).toHaveBeenCalledOnce()
      answer([row(COPY, 'L7')])
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      expect(dj.editPlaylist).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives up putting the copy back in its place when the playlist never answers, with the copy back in it', async () => {
    const { hook, dj, playlist, reportUndo, failed } = setup({
      edits: [{ applied: true }],
      playlists: [[row(COPY, 'L1'), row('/r/b.aiff', 'L2')]],
    })
    playlist.mockReturnValue(new Promise(() => {}))
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    vi.useFakeTimers()
    try {
      const ended = vi.fn()
      void Promise.resolve(reportUndo.mock.calls[0][1]()).then(ended)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      expect(ended).toHaveBeenCalled()
      expect(vi.mocked(dj.editPlaylist).mock.calls.map(([, edit]) => edit.kind)).toEqual([
        'remove',
        'add',
      ])
      // The copy is back, at the end: «nothing changed» would send the DJ to add it by hand.
      expect(failed).toHaveBeenCalledExactlyOnceWith(NOT_IN_PLACE)
    } finally {
      vi.useRealTimers()
    }
  })

  // Said to be undone as well, one press would answer with an error and a «done».
  describe('answers that its Undo did not go back when the copy is back and out of its place', () => {
    const undoAnswer = async (made: ReturnType<typeof setup>) => {
      await act(() => made.hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
      return act(async () => await made.reportUndo.mock.calls[0][1]())
    }
    const filed = [row(COPY, 'L1'), row('/r/b.aiff', 'L2')]

    it('because the playlist could not be read', async () => {
      const made = setup({ edits: [{ applied: true }], playlists: [filed] })
      made.playlist.mockRejectedValueOnce(new Error('locked'))
      expect(await undoAnswer(made)).toBe(false)
      expect(made.failed).toHaveBeenCalledOnce()
    })

    it('because the program turned the move down', async () => {
      const made = setup({
        edits: [{ applied: true }, { applied: true }, { applied: false, reason: 'write-failed' }],
        playlists: [filed, [row('/r/b.aiff', 'L2'), row(COPY, 'L9')]],
      })
      expect(await undoAnswer(made)).toBe(false)
      expect(made.failed).toHaveBeenCalledOnce()
    })

    it('and that it did when the copy is in its place', async () => {
      const made = setup({
        edits: [{ applied: true }],
        playlists: [filed, [row('/r/b.aiff', 'L2'), row(COPY, 'L9')]],
      })
      expect(await undoAnswer(made)).toBe(true)
      expect(made.failed).not.toHaveBeenCalled()
    })
  })

  describe('with the copy back but its place not known, as the playlist could not be read', () => {
    const backAtTheEnd = async () => {
      const made = setup({
        edits: [{ applied: true }],
        playlists: [[row(COPY, 'L1'), row('/r/b.aiff', 'L2')]],
      })
      made.playlist.mockRejectedValueOnce(new Error('locked'))
      const logError = vi.spyOn(window.api, 'logError')
      await act(() => made.hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
      await act(async () => {
        await made.reportUndo.mock.calls[0][1]()
      })
      expect(made.failed).toHaveBeenCalledOnce()
      expect(logError).toHaveBeenCalledWith('Error: locked')
      const kinds = () => vi.mocked(made.dj.editPlaylist).mock.calls.map(([, edit]) => edit.kind)
      expect(kinds()).toEqual(['remove', 'add'])
      const undoKey = () => act(async () => takeActionUndo()?.())
      return { ...made, kinds, undoKey }
    }

    it('puts it in its place with the next ⌘Z, without adding it again', async () => {
      const { dj, playlist, failed, line, kinds, undoKey } = await backAtTheEnd()
      playlist.mockResolvedValueOnce([row('/r/b.aiff', 'L2'), row(COPY, 'L9')])
      await undoKey()
      expect(kinds()).toEqual(['remove', 'add', 'move'])
      expect(dj.editPlaylist).toHaveBeenLastCalledWith(
        'rekordbox',
        { kind: 'move', playlistId: 'p1', linkIds: ['L9'], beforeLinkId: 'L2' },
        'Verano',
      )
      expect(failed).toHaveBeenCalledOnce()
      // Left in the line, it would send the DJ to order a playlist that is in order.
      expect(line.getState().failures).toEqual([])
    })

    // Offered for ever, a playlist that is never read would keep ⌘Z from anything before it.
    it('says so and is done when the playlist cannot be read then either, so ⌘Z reaches what is before', async () => {
      const { playlist, failed, kinds, undoKey } = await backAtTheEnd()
      playlist.mockRejectedValueOnce(new Error('locked'))
      await undoKey()
      expect(failed).toHaveBeenCalledTimes(2)
      expect(kinds()).toEqual(['remove', 'add'])
      expect(takeActionUndo()).toBeNull()
    })
  })

  it('ends its Undo once written, though reading the open tree again hangs', async () => {
    const { hook, client, dj, reportUndo } = setup({
      edits: [ADDED_ONE],
      playlists: [[], [row(COPY, 'L7')]],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    let reads = 0
    const stop = new QueryObserver(client, {
      queryKey: ['source-tree', 'rekordbox'],
      queryFn: () => (reads++ === 0 ? Promise.resolve([]) : new Promise<never>(() => {})),
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => {})
    await waitFor(() => expect(reads).toBe(1))
    const ended = vi.fn()
    void Promise.resolve(reportUndo.mock.calls[0][1]()).then(ended)
    await waitFor(() => expect(ended).toHaveBeenCalled())
    expect(reads).toBe(2)
    expect(dj.editPlaylist).toHaveBeenCalledTimes(2)
    stop()
  })

  it('says nothing went in, without Undo, when the program had nothing to add', async () => {
    const { hook, reportUndo, reportNotice, failed } = setup({
      edits: [
        {
          applied: false,
          reason: 'nothing-to-add',
          report: { added: 0, already: 0, notInCollection: 1, ambiguous: 0 },
        },
      ],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    expect(reportNotice).toHaveBeenCalledWith(expect.stringContaining('Verano'), 'warn')
    expect(reportUndo).not.toHaveBeenCalled()
    expect(failed).not.toHaveBeenCalled()
  })

  it('asks to apply now or later first, like the sidebar', async () => {
    const { hook, dj } = setup({ edits: [ADDED_ONE] })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    expect(dj.askToApply).toHaveBeenCalledWith(['rekordbox'])
    expect(vi.mocked(dj.askToApply).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(dj.editPlaylist).mock.invocationCallOrder[0],
    )
  })

  it('takes the added copy back out on Undo', async () => {
    const { hook, dj, undo } = setup({
      edits: [ADDED_ONE],
      playlists: [[row('/r/other.aiff', 'L1')], [row('/r/other.aiff', 'L1'), row(COPY, 'L7')]],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    await undo()
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'rekordbox',
      { kind: 'remove', playlistId: 'p1', linkIds: ['L7'] },
      'Verano',
    )
  })

  it('removes every row of the copy and on Undo puts one row back before the row that followed it', async () => {
    const { hook, dj, reportUndo } = setup({
      edits: [{ applied: true }, ADDED_ONE, { applied: true }],
      playlists: [
        [row('/r/x.aiff', 'a'), row(COPY, 'L2'), row(COPY, 'L4'), row('/r/y.aiff', 'b')],
        [row('/r/x.aiff', 'a'), row('/r/y.aiff', 'b'), row(COPY, 'L9')],
      ],
      membership: { [COPY]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    expect(dj.editPlaylist).toHaveBeenCalledWith(
      'rekordbox',
      { kind: 'remove', playlistId: 'p1', linkIds: ['L2', 'L4'] },
      'Verano',
    )
    expect(reportUndo.mock.calls[0][0]).toBe('1 removed from “Verano”')
    await act(async () => {
      reportUndo.mock.calls[0][1]()
    })
    await waitFor(() => expect(dj.editPlaylist).toHaveBeenCalledTimes(3))
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      2,
      'rekordbox',
      { kind: 'add', playlistId: 'p1', tracks: [{ paths: [COPY] }] },
      'Verano',
    )
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      3,
      'rekordbox',
      { kind: 'move', playlistId: 'p1', linkIds: ['L9'], beforeLinkId: 'b' },
      'Verano',
    )
  })

  it('puts the copy back in its place on Undo in a program whose row handles are positions, like Traktor', async () => {
    const { hook, dj, undo } = setup({
      library: 'traktor',
      edits: [{ applied: true }, ADDED_ONE],
      playlists: [
        [row('/r/x.aiff', 'u:0:x'), row(COPY, 'u:1:c'), row('/r/y.aiff', 'u:2:y')],
        [row('/r/x.aiff', 'u:0:x'), row('/r/y.aiff', 'u:1:y'), row(COPY, 'u:2:c')],
      ],
      membership: { [COPY]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    await undo()
    await waitFor(() => expect(dj.editPlaylist).toHaveBeenCalledTimes(3))
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'traktor',
      { kind: 'move', playlistId: 'p1', linkIds: ['u:2:c'], beforeLinkId: 'u:1:y' },
      'Verano',
    )
  })

  it('puts several copies removed at once back each in its own place, so the set keeps its order', async () => {
    const B = '/r/b.aiff'
    const others = (n: number) => Array.from({ length: n }, (_, i) => row(`/r/o${i}.aiff`, `o${i}`))
    const [o0, o1, o2, o3, o4, o5, o6, o7] = others(8)
    const { hook, dj, undo } = setup({
      edits: [{ applied: true }, { applied: true }, { applied: true }],
      playlists: [
        [o0, row(COPY, 'La'), o1, o2, o3, o4, o5, o6, row(B, 'Lb'), o7],
        [o0, o1, o2, o3, o4, o5, o6, o7, row(COPY, 'Na'), row(B, 'Nb')],
        [o0, row(COPY, 'Na'), o1, o2, o3, o4, o5, o6, o7, row(B, 'Nb')],
      ],
      membership: { [COPY]: ['p1'], [B]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([B, COPY], { id: 'p1', name: 'Verano' }, false))
    await undo()
    await waitFor(() => expect(dj.editPlaylist).toHaveBeenCalledTimes(4))
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      3,
      'rekordbox',
      { kind: 'move', playlistId: 'p1', linkIds: ['Na'], beforeLinkId: 'o1' },
      'Verano',
    )
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      4,
      'rekordbox',
      { kind: 'move', playlistId: 'p1', linkIds: ['Nb'], beforeLinkId: 'o7' },
      'Verano',
    )
  })

  it('puts several copies back each in its own place in Traktor, reading the new positions after each move', async () => {
    const B = '/r/b.aiff'
    const { hook, dj, undo } = setup({
      library: 'traktor',
      edits: [{ applied: true }, { applied: true }, { applied: true }],
      playlists: [
        [row(COPY, 'u:0:a'), row('/r/x.aiff', 'u:1:x'), row(B, 'u:2:b'), row('/r/y.aiff', 'u:3:y')],
        [row('/r/x.aiff', 'u:0:x'), row('/r/y.aiff', 'u:1:y'), row(COPY, 'u:2:a'), row(B, 'u:3:b')],
        [row(COPY, 'u:0:a'), row('/r/x.aiff', 'u:1:x'), row('/r/y.aiff', 'u:2:y'), row(B, 'u:3:b')],
      ],
      membership: { [COPY]: ['p1'], [B]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([COPY, B], { id: 'p1', name: 'Verano' }, false))
    await undo()
    await waitFor(() => expect(dj.editPlaylist).toHaveBeenCalledTimes(4))
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      3,
      'traktor',
      { kind: 'move', playlistId: 'p1', linkIds: ['u:2:a'], beforeLinkId: 'u:0:x' },
      'Verano',
    )
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      4,
      'traktor',
      { kind: 'move', playlistId: 'p1', linkIds: ['u:3:b'], beforeLinkId: 'u:2:y' },
      'Verano',
    )
  })

  it('puts back on Undo only the copies it removed, so a selected track that was never there stays out', async () => {
    const { hook, dj, undo } = setup({
      edits: [{ applied: true }],
      playlists: [[row(COPY, 'L1'), row('/r/x.aiff', 'x')]],
      membership: { [COPY]: ['p1'] },
    })
    await act(() =>
      hook.result.current.toggle([COPY, '/r/never.aiff'], { id: 'p1', name: 'Verano' }, false),
    )
    await undo()
    expect(dj.editPlaylist).toHaveBeenNthCalledWith(
      2,
      'rekordbox',
      { kind: 'add', playlistId: 'p1', tracks: [{ paths: [COPY] }] },
      'Verano',
    )
  })

  it('leaves the copy at the end on Undo in Traktor when it was the last row', async () => {
    const { hook, dj, undo } = setup({
      library: 'traktor',
      edits: [{ applied: true }],
      playlists: [
        [row('/r/x.aiff', 'u:0:x'), row('/r/y.aiff', 'u:1:y'), row(COPY, 'u:2:c')],
        [row('/r/x.aiff', 'u:0:x'), row('/r/y.aiff', 'u:1:y'), row(COPY, 'u:2:c')],
      ],
      membership: { [COPY]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    await undo()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(dj.editPlaylist).toHaveBeenCalledTimes(2)
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'traktor',
      { kind: 'add', playlistId: 'p1', tracks: [{ paths: [COPY] }] },
      'Verano',
    )
  })

  it('creates the playlist with the copy inside and deletes it on Undo', async () => {
    const { hook, dj, undo } = setup({
      edits: [{ ...ADDED_ONE, createdId: 'n1' }],
    })
    await act(() => hook.result.current.toggle([COPY], { name: 'Nueva' }, true))
    expect(dj.editPlaylist).toHaveBeenCalledWith(
      'rekordbox',
      {
        kind: 'create',
        parentId: 'root',
        name: 'Nueva',
        folder: false,
        tracks: [{ paths: [COPY] }],
      },
      'Nueva',
    )
    await undo()
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'rekordbox',
      { kind: 'delete', playlistId: 'n1' },
      'Nueva',
    )
  })

  it('keeps a queued change ticked and offers no Undo while the program is open', async () => {
    const { hook, reportUndo, reportNotice } = setup({
      edits: [{ applied: false, queued: true, opId: 'o' }],
      membership: { [COPY]: [] },
    })
    const announced = vi.fn()
    const stop = onAppliesLater(announced)
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    stop()
    expect(announced).toHaveBeenCalledWith('rekordbox')
    expect(reportNotice).not.toHaveBeenCalled()
    expect(reportUndo).not.toHaveBeenCalled()
    expect(hook.result.current.queued.get(queuedKey(COPY, 'p1'))).toBe(true)
    hook.rerender({ membership: { [COPY]: ['p2'] } })
    expect(hook.result.current.queued.get(queuedKey(COPY, 'p1'))).toBe(true)
    hook.rerender({ membership: { [COPY]: ['p1', 'p2'] } })
    await waitFor(() => expect(hook.result.current.queued.has(queuedKey(COPY, 'p1'))).toBe(false))
  })

  // The queued add is not on disk yet, so the untick found no row and did nothing: the tick
  // could not be taken back. The program's queue cannot take one change out, so the add still
  // lands when the program closes, and the DJ is told so.
  it('unticks an add queued while the program is open and says it still lands when it closes', async () => {
    const { hook, dj, reportNotice } = setup({
      edits: [{ applied: false, queued: true, opId: 'o' }],
      membership: { [COPY]: [] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    reportNotice.mockClear()
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    expect(hook.result.current.queued.has(queuedKey(COPY, 'p1'))).toBe(false)
    expect(reportNotice).toHaveBeenCalledWith(
      'When rekordbox closes, this track still goes into “Verano”',
    )
    expect(dj.editPlaylist).toHaveBeenCalledTimes(1)
  })

  it('says the refusal in red and changes nothing when the write fails', async () => {
    const { hook, reportUndo, failed } = setup({
      edits: [{ applied: false, reason: 'write-failed' }],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    expect(failed).toHaveBeenCalledExactlyOnceWith('rekordbox write-failed')
    expect(reportUndo).not.toHaveBeenCalled()
    expect(hook.result.current.queued.size).toBe(0)
  })

  it('takes the copy out of an Engine DJ playlist, now that Engine takes a track out', async () => {
    const { hook, dj } = setup({
      library: 'engine',
      playlists: [[row(COPY, '12')]],
      membership: { [COPY]: ['p1'] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, false))
    expect(dj.editPlaylist).toHaveBeenCalledWith(
      'engine',
      { kind: 'remove', playlistId: 'p1', linkIds: ['12'] },
      'Verano',
    )
  })

  it('adds to Engine DJ with an Undo that takes the track back out, as in rekordbox', async () => {
    const { hook, dj, undo } = setup({
      library: 'engine',
      edits: [ADDED_ONE],
      playlists: [[], [row(COPY, '12')]],
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    await undo()
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'engine',
      { kind: 'remove', playlistId: 'p1', linkIds: ['12'] },
      'Verano',
    )
  })

  it('undoes on the copy it edited even after the DJ moved to another track', async () => {
    const { hook, dj, undo } = setup({
      edits: [ADDED_ONE],
      playlists: [[row('/r/b.aiff', 'L8')], [row(COPY, 'L7'), row('/r/b.aiff', 'L8')]],
      membership: { [COPY]: [] },
    })
    await act(() => hook.result.current.toggle([COPY], { id: 'p1', name: 'Verano' }, true))
    hook.rerender({ membership: { '/r/b.aiff': ['p1'] } })
    await undo()
    expect(dj.playlist).toHaveBeenCalledWith('rekordbox', 'p1')
    expect(dj.editPlaylist).toHaveBeenLastCalledWith(
      'rekordbox',
      { kind: 'remove', playlistId: 'p1', linkIds: ['L7'] },
      'Verano',
    )
  })
})
