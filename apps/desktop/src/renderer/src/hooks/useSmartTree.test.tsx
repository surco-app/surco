// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type React from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { SmartList, SmartListRules } from '../../../shared/smartList'
import { createQueryClient } from '../lib/queryClient'
import { djReads, installApi, testSettings } from '../test/api'
import { useSmartTree } from './useSmartTree'

const RULES: SmartListRules = { match: 'all', rules: [{ field: 'bpm', op: 'gt', value: '135' }] }

const BASES: SmartList = {
  id: 'smart-bases',
  name: 'Bases makina',
  ...RULES,
  placeIn: { program: 'rekordbox', parentId: 'f1' },
  links: { rekordbox: { playlistId: 'p9' }, traktor: { opId: 'op1' } },
}

function setUp(
  over: { syncRekordbox?: boolean; syncSerato?: boolean; syncEngineDj?: boolean } = {},
) {
  let changed: () => void = () => {}
  let indexed: () => void = () => {}
  const preview = vi.fn()
  const playYears = vi.fn(async () => [2026, 2025])
  const api = installApi({
    dj: djReads({ engine: { playYears } }),
    smartLists: {
      list: vi.fn(async () => [BASES]),
      save: vi.fn(async (list) => ({ ...BASES, ...list, id: list.id ?? 'new' })),
      remove: vi.fn(async () => {}),
      duplicate: vi.fn(async () => BASES),
      preview,
      nameTaken: vi.fn(async () => true),
      onChanged: (cb) => {
        changed = cb
        return () => {}
      },
      onIndexed: (cb) => {
        indexed = cb
        return () => {}
      },
    },
  })
  const client = createQueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const settings = {
    ...testSettings,
    syncRekordbox: over.syncRekordbox ?? true,
    syncSerato: over.syncSerato ?? false,
    syncEngineDj: over.syncEngineDj ?? false,
  }
  const hook = renderHook(() => useSmartTree('rekordbox', settings), { wrapper })
  return {
    api,
    client,
    hook,
    preview,
    playYears,
    changed: () => changed(),
    indexed: () => indexed(),
  }
}

describe('useSmartTree', () => {
  it('marks only the playlists a Surco list owns in this program', async () => {
    const { hook } = setUp()
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    expect(hook.result.current.smart?.idsHere.size).toBe(1)
  })

  // With the sync off Surco no longer keeps that playlist up to date, so it is the DJ's again.
  it('marks no playlist where the program does not sync', async () => {
    const { api, hook } = setUp({ syncRekordbox: false })
    await waitFor(() => expect(api.smartLists.list).toHaveBeenCalled())
    await act(async () => {})
    expect(hook.result.current.smart?.idsHere.size).toBe(0)
  })

  // A list made where the program is not synced would never be written there.
  it('offers creating only where the program syncs', () => {
    expect(setUp({ syncRekordbox: false }).hook.result.current.smart?.canCreate).toBe(false)
    expect(setUp().hook.result.current.smart?.canCreate).toBe(true)
  })

  // A rename goes to the list, so every program follows, and keeps where the DJ put it.
  it('renames through the smart list with its rules and place', async () => {
    const { api, hook } = setUp()
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onRename('p9', 'Bases 140'))
    expect(api.smartLists.save).toHaveBeenCalledWith({
      id: 'smart-bases',
      name: 'Bases 140',
      ...RULES,
      placeIn: BASES.placeIn,
    })
  })

  it('refuses in the tree a rename only a synced program would refuse', () => {
    expect(setUp({ syncSerato: true }).hook.result.current.smart?.nameRefused('a / b')).toBe(true)
    expect(setUp().hook.result.current.smart?.nameRefused('a / b')).toBe(false)
  })

  // Main tells a name taken where the playlist is, or where a new list would make it.
  it('asks main whether a name is taken where the list is or will be', async () => {
    const { api, hook } = setUp()
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    expect(await hook.result.current.smart?.nameTaken('p9', 'Warm')).toBe(true)
    expect(api.smartLists.nameTaken).toHaveBeenLastCalledWith({
      id: 'smart-bases',
      name: 'Warm',
      placeIn: BASES.placeIn,
    })
    act(() => hook.result.current.smart?.onCreate('f2'))
    await hook.result.current.modal?.nameTaken('Warm')
    expect(api.smartLists.nameTaken).toHaveBeenLastCalledWith({
      name: 'Warm',
      placeIn: { program: 'rekordbox', parentId: 'f2' },
    })
  })

  it('offers the period where the lists go to Engine DJ, and asks its years with the dialog', async () => {
    const { hook, playYears } = setUp({ syncEngineDj: true })
    expect(playYears).not.toHaveBeenCalled()
    act(() => hook.result.current.smart?.onCreate('root'))
    expect(hook.result.current.modal?.datedPlays).toBe(true)
    await waitFor(() => expect(hook.result.current.modal?.playYears).toEqual([2026, 2025]))
  })

  it('offers no period, and reads no years, where the lists do not go to Engine DJ', async () => {
    const { hook, playYears } = setUp()
    act(() => hook.result.current.smart?.onCreate('root'))
    await act(async () => {})
    expect(hook.result.current.modal?.datedPlays).toBe(false)
    expect(hook.result.current.modal?.playYears).toEqual([])
    expect(playYears).not.toHaveBeenCalled()
  })

  it('refuses in the dialog a name only a synced program would refuse', () => {
    const named = (sync: { syncSerato?: boolean }) => {
      const { hook } = setUp(sync)
      act(() => hook.result.current.smart?.onCreate('root'))
      return hook.result.current.modal?.nameRefused('Bases / Makina')
    }
    expect(named({ syncSerato: true })).toBe(true)
    expect(named({ syncSerato: false })).toBe(false)
  })

  // A refusal from main (a name a program refuses, a list gone) is logged like the app's other
  // failed calls, never left as an unhandled rejection.
  it('logs a save, duplicate, delete or count main refused', async () => {
    const { api, hook } = setUp()
    const refused = async () => {
      throw new Error('refused')
    }
    const logError = vi.fn()
    api.logError = logError
    api.smartLists.save = vi.fn(refused)
    api.smartLists.duplicate = vi.fn(refused)
    api.smartLists.remove = vi.fn(refused)
    api.smartLists.preview = vi.fn(refused)
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onRename('p9', 'Bases 140'))
    act(() => hook.result.current.smart?.onDuplicate('p9'))
    act(() => hook.result.current.smart?.onDelete('p9'))
    act(() => hook.result.current.smart?.onEdit('p9'))
    act(() => hook.result.current.modal?.onPreview(RULES))
    act(() => void hook.result.current.modal?.onSave({ name: 'Bases', ...RULES })?.catch(() => {}))
    await waitFor(() => expect(logError).toHaveBeenCalledTimes(5))
  })

  it('tells the dialog of a save main refused, so it can stay open', async () => {
    const { api, hook } = setUp()
    api.logError = vi.fn()
    api.smartLists.save = vi.fn(async () => {
      throw new Error('refused')
    })
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onEdit('p9'))
    await expect(hook.result.current.modal?.onSave({ name: 'Bases', ...RULES })).rejects.toThrow(
      'refused',
    )
  })

  // Escape reaches the dialog through App, which asks here whether it may close it.
  it('says the save is on its way from when it is sent until main answers', async () => {
    const { api, hook } = setUp()
    let done = () => {}
    api.smartLists.save = vi.fn(
      () => new Promise<SmartList>((resolve) => (done = () => resolve(BASES))),
    )
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onEdit('p9'))
    expect(hook.result.current.saving).toBe(false)
    act(() => void hook.result.current.modal?.onSave({ name: 'Bases', ...RULES }))
    expect(hook.result.current.saving).toBe(true)
    await act(async () => done())
    expect(hook.result.current.saving).toBe(false)
  })

  it('saves nothing for a dialog closed before its save was sent', async () => {
    const { api, hook } = setUp()
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onEdit('p9'))
    const modal = hook.result.current.modal
    act(() => modal?.onClose())
    await act(async () => void (await modal?.onSave({ name: 'Bases', ...RULES })))
    expect(api.smartLists.save).not.toHaveBeenCalled()
  })

  it('creates a list in the folder it was asked from', () => {
    const { api, hook } = setUp()
    act(() => hook.result.current.smart?.onCreate('f2'))
    act(() => void hook.result.current.modal?.onSave({ name: 'Nueva', ...RULES }))
    expect(api.smartLists.save).toHaveBeenCalledWith({
      name: 'Nueva',
      ...RULES,
      placeIn: { program: 'rekordbox', parentId: 'f2' },
    })
  })

  // Counts left from rules since broken, or from the last list edited, would describe a list
  // that is not the one on screen.
  it('drops the counts when the dialog opens and when the rules break, ignoring late answers', async () => {
    const { hook, preview } = setUp()
    let answer: (counts: object) => void = () => {}
    preview.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    act(() => hook.result.current.smart?.onCreate('root'))
    act(() => hook.result.current.modal?.onPreview(RULES))
    await act(async () => answer({ rekordbox: 47 }))
    expect(hook.result.current.modal?.counts).toEqual({ rekordbox: 47 })

    act(() => hook.result.current.modal?.onPreview(RULES))
    act(() => hook.result.current.modal?.onIncomplete())
    expect(hook.result.current.modal?.counts).toEqual({})
    await act(async () => answer({ rekordbox: 12 }))
    expect(hook.result.current.modal?.counts).toEqual({})

    act(() => hook.result.current.modal?.onClose())
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    act(() => hook.result.current.smart?.onEdit('p9'))
    expect(hook.result.current.modal?.initial).toEqual(BASES)
    expect(hook.result.current.modal?.counts).toEqual({})
  })

  // A program still reading its tags counts as pending: the real number has to show up on its
  // own once main has read them, for the rules on screen and only while they are complete.
  it('asks for the counts of the rules on screen again once main has read the tags', async () => {
    const { hook, preview, indexed } = setUp()
    preview.mockResolvedValueOnce({ rekordbox: null }).mockResolvedValueOnce({ rekordbox: 47 })
    act(() => hook.result.current.smart?.onCreate('root'))
    await act(async () => hook.result.current.modal?.onPreview(RULES))
    expect(hook.result.current.modal?.counts).toEqual({ rekordbox: null })

    await act(async () => indexed())
    expect(preview).toHaveBeenLastCalledWith(RULES)
    expect(hook.result.current.modal?.counts).toEqual({ rekordbox: 47 })

    act(() => hook.result.current.modal?.onIncomplete())
    act(() => indexed())
    act(() => hook.result.current.modal?.onClose())
    act(() => indexed())
    expect(preview).toHaveBeenCalledTimes(2)
  })

  it('reads the lists and every program tree again when main changes them', async () => {
    const { client, changed } = setUp()
    client.setQueryData(['source-tree', 'traktor'], [])
    client.setQueryData(['smart-lists'], [])
    changed()
    expect(client.getQueryState(['source-tree', 'traktor'])?.isInvalidated).toBe(true)
    expect(client.getQueryState(['smart-lists'])?.isInvalidated).toBe(true)
  })

  // A sync that took a track out of a list's playlist left it on screen in the open playlist
  // until the DJ opened another and came back.
  it('reads the playlist of a list again when main changes it, and no playlist of the DJ', async () => {
    const { client, hook, changed } = setUp()
    await waitFor(() => expect(hook.result.current.smart?.idsHere.has('p9')).toBe(true))
    client.setQueryData(['source-playlist', 'rekordbox', 'p9'], [])
    client.setQueryData(['source-playlist', 'rekordbox', 'p1'], [])
    client.setQueryData(['source-playlist', 'traktor', 'p9'], [])
    changed()
    await waitFor(() =>
      expect(client.getQueryState(['source-playlist', 'rekordbox', 'p9'])?.isInvalidated).toBe(
        true,
      ),
    )
    expect(client.getQueryState(['source-playlist', 'rekordbox', 'p1'])?.isInvalidated).toBe(false)
    expect(client.getQueryState(['source-playlist', 'traktor', 'p9'])?.isInvalidated).toBe(false)
  })

  // With a program's sync off what a list left there is the DJ's playlist: read again while
  // the DJ reorders it, its rows went back a step though the sync wrote somewhere else.
  it('does not read again the playlist a list left in a program that is not synced', async () => {
    const { api, client, changed } = setUp({ syncRekordbox: false })
    await waitFor(() => expect(client.getQueryData(['smart-lists'])).toEqual([BASES]))
    client.setQueryData(['source-playlist', 'rekordbox', 'p9'], [])
    changed()
    await waitFor(() => expect(api.smartLists.list).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(client.getQueryState(['source-playlist', 'rekordbox', 'p9'])?.isInvalidated).toBe(false)
  })

  // The DJ saves a list named like the playlist that is open: the sync takes that playlist for
  // the list and fills it, and the lists read before the sync know of no link to it.
  it('reads again the playlist a list took in the sync that is being told', async () => {
    const { api, client, changed } = setUp()
    await waitFor(() => expect(client.getQueryData(['smart-lists'])).toEqual([BASES]))
    client.setQueryData(['source-playlist', 'rekordbox', 'p4'], [])
    vi.mocked(api.smartLists.list).mockResolvedValue([
      { ...BASES, links: { rekordbox: { playlistId: 'p4' } } },
    ])
    changed()
    await waitFor(() =>
      expect(client.getQueryState(['source-playlist', 'rekordbox', 'p4'])?.isInvalidated).toBe(
        true,
      ),
    )
  })
})
