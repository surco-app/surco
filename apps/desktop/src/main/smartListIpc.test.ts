import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

import type { DjProgram } from '../shared/djProgram'
import type { SmartList } from '../shared/smartList'
import { registerSmartListIpc } from './smartListIpc'
import { createSmartListStore } from './smartListStore'

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

// As ipcMain.handle does, a handler that throws answers the renderer with a rejection.
const invoke = async (channel: string, ...args: unknown[]): Promise<unknown> =>
  handler(channel)({}, ...args)

const HOUSE: Omit<SmartList, 'id' | 'links'> = {
  name: 'House',
  match: 'all',
  rules: [{ field: 'genre', op: 'has', value: 'House' }],
}

async function setup(enabled: DjProgram[] = ['rekordbox']) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-smartipc-'))
  const store = createSmartListStore(join(dir, 'smart-lists.json'))
  const sync = {
    run: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    previewCounts: vi.fn(async () => ({ rekordbox: 3 })),
    takenNames: vi.fn(async () => new Set<string>()),
    nameTaken: vi.fn(async () => false),
  }
  const changed = vi.fn()
  registerSmartListIpc({ store, sync, changed, enabled: () => enabled, platform: 'darwin' })
  return { store, sync, changed }
}

describe('registerSmartListIpc', () => {
  it('rejects a rule whose op does not fit its field, since no program could filter on it', async () => {
    const { store, sync } = await setup()
    await expect(
      invoke('smartLists:save', {
        ...HOUSE,
        rules: [{ field: 'grouping', op: 'gt', value: '3' }],
      }),
    ).rejects.toThrow()
    expect(store.all()).toEqual([])
    expect(sync.run).not.toHaveBeenCalled()
  })

  // Engine DJ, Serato and VirtualDJ would refuse the playlist on every sync, silently.
  it('rejects a name another playlist has where the list playlist would go', async () => {
    const { store, sync } = await setup(['engine'])
    sync.nameTaken.mockResolvedValue(true)
    await expect(
      invoke('smartLists:save', { ...HOUSE, placeIn: { program: 'engine', parentId: '3' } }),
    ).rejects.toThrow()
    expect(sync.nameTaken).toHaveBeenCalledWith({
      name: 'House',
      placeIn: { program: 'engine', parentId: '3' },
    })
    expect(store.all()).toEqual([])
    expect(sync.run).not.toHaveBeenCalled()
    expect(await invoke('smartLists:nameTaken', { name: ' House ' })).toBe(true)
    expect(sync.nameTaken).toHaveBeenLastCalledWith({ name: 'House' })
  })

  it('rejects an empty name, which would make a playlist the DJ cannot find', async () => {
    const { store } = await setup()
    await expect(invoke('smartLists:save', { ...HOUSE, name: '  ' })).rejects.toThrow()
    expect(store.all()).toEqual([])
  })

  it('accepts contains on grouping, a multi-value field', async () => {
    const { store } = await setup()
    await invoke('smartLists:save', {
      ...HOUSE,
      rules: [{ field: 'grouping', op: 'contains', value: 'Bases' }],
    })
    expect(store.all()).toHaveLength(1)
  })

  it('rejects a rule with no value, and a between with no upper bound, as incomplete', async () => {
    const { store, sync } = await setup()
    await expect(
      invoke('smartLists:save', { ...HOUSE, rules: [{ field: 'genre', op: 'has', value: '' }] }),
    ).rejects.toThrow()
    await expect(
      invoke('smartLists:preview', {
        match: 'all',
        rules: [{ field: 'bpm', op: 'between', value: '120' }],
      }),
    ).rejects.toThrow()
    expect(store.all()).toEqual([])
    expect(sync.previewCounts).not.toHaveBeenCalled()
  })

  it('rejects a number rule that is not a number, or a range that ends below its start', async () => {
    const { store } = await setup()
    await expect(
      invoke('smartLists:save', { ...HOUSE, rules: [{ field: 'bpm', op: 'gt', value: 'fast' }] }),
    ).rejects.toThrow()
    await expect(
      invoke('smartLists:save', {
        ...HOUSE,
        rules: [{ field: 'bpm', op: 'between', value: '140', value2: '120' }],
      }),
    ).rejects.toThrow()
    expect(store.all()).toEqual([])
    await invoke('smartLists:save', {
      ...HOUSE,
      rules: [{ field: 'bpm', op: 'between', value: '120', value2: '140.5' }],
    })
    expect(store.all()).toHaveLength(1)
  })

  it('rejects a list without rules, which would copy the whole collection into the program', async () => {
    const { store, sync } = await setup()
    await expect(invoke('smartLists:save', { ...HOUSE, rules: [] })).rejects.toThrow()
    await expect(invoke('smartLists:preview', { match: 'any', rules: [] })).rejects.toThrow()
    expect(store.all()).toEqual([])
    expect(sync.previewCounts).not.toHaveBeenCalled()
  })

  const plays = { field: '@plays', op: 'gt', value: '3' }

  it('keeps the period of a plays rule', async () => {
    const { sync } = await setup()
    const rules = [{ ...plays, period: 'lastYear' }]
    const saved = (await invoke('smartLists:save', { ...HOUSE, rules })) as SmartList
    expect(saved.rules).toEqual(rules)
    await invoke('smartLists:preview', { match: 'all', rules })
    expect(sync.previewCounts).toHaveBeenCalledWith({ match: 'all', rules })
  })

  it('keeps several periods of a plays rule', async () => {
    await setup()
    const rules = [{ ...plays, period: ['thisYear', 2024, 2023] }]
    const saved = (await invoke('smartLists:save', { ...HOUSE, rules })) as SmartList
    expect(saved.rules).toEqual(rules)
  })

  it.each([
    ['inLast', '30', true],
    ['since', '2026-12-01', true],
    ['inLast', 'soon', false],
    ['before', '2026-13-01', false],
    ['gt', '30', false],
  ])('takes a rule on the day added as %s %s: %s', async (op, value, taken) => {
    const { store } = await setup()
    const rules = [{ field: '@added', op, value }]
    const saving = invoke('smartLists:save', { ...HOUSE, rules })
    if (taken) expect(((await saving) as SmartList).rules).toEqual(rules)
    else {
      await expect(saving).rejects.toThrow()
      expect(store.all()).toEqual([])
    }
  })

  it('saves no period on another field', async () => {
    await setup()
    const saved = (await invoke('smartLists:save', {
      ...HOUSE,
      rules: [{ field: 'bpm', op: 'gt', value: '120', period: 2026 }],
    })) as SmartList
    expect(saved.rules[0]).not.toHaveProperty('period')
  })

  it.each([['sometimes'], [26], [2026.5], [[]], [[2025, 'sometimes']]])(
    'refuses %j as a period',
    async (period) => {
      const { store } = await setup()
      await expect(
        invoke('smartLists:save', { ...HOUSE, rules: [{ ...plays, period }] }),
      ).rejects.toThrow()
      expect(store.all()).toEqual([])
    },
  )

  it('saves the name trimmed, since the programs trim it and would be renamed every sync', async () => {
    const { store } = await setup()
    const saved = (await invoke('smartLists:save', { ...HOUSE, name: '  House  ' })) as SmartList
    expect(saved.name).toBe('House')
    expect(store.get(saved.id)?.name).toBe('House')
  })

  it('saves and starts a sync for that list only, so the other lists are not rewritten', async () => {
    const { store, sync } = await setup()
    const saved = (await invoke('smartLists:save', HOUSE)) as { id: string }
    expect(store.all()).toEqual([{ ...HOUSE, id: saved.id, links: {} }])
    expect(sync.run).toHaveBeenCalledWith([saved.id])
    expect(await invoke('smartLists:list')).toEqual(store.all())
  })

  it('keeps the links of a list saved again, so its playlists are updated and not duplicated', async () => {
    const { store } = await setup()
    const first = store.save(HOUSE)
    store.setLink(first.id, 'rekordbox', { playlistId: '7' })
    await invoke('smartLists:save', {
      ...HOUSE,
      id: first.id,
      name: 'Deep',
      links: { rekordbox: { playlistId: 'forged' } },
    })
    expect(store.get(first.id)?.name).toBe('Deep')
    expect(store.get(first.id)?.links).toEqual({ rekordbox: { playlistId: '7' } })
  })

  it('duplicate copies rules without links, so the copy gets playlists of its own', async () => {
    const { store, sync } = await setup()
    const first = store.save(HOUSE)
    store.setLink(first.id, 'rekordbox', { playlistId: '7' })
    const copy = (await invoke('smartLists:duplicate', first.id)) as { id: string }
    expect(copy.id).not.toBe(first.id)
    expect(store.get(copy.id)).toEqual({ ...HOUSE, name: 'House (2)', id: copy.id, links: {} })
    expect(sync.run).toHaveBeenCalledWith([copy.id])
  })

  it('rejects a name a synced program would refuse, which would never reach it', async () => {
    const serato = await setup(['rekordbox', 'serato'])
    await expect(invoke('smartLists:save', { ...HOUSE, name: 'Bases / Makina' })).rejects.toThrow()
    expect(serato.store.all()).toEqual([])
    const rekordbox = await setup(['rekordbox'])
    await invoke('smartLists:save', { ...HOUSE, name: 'Bases / Makina' })
    expect(rekordbox.store.all().map((l) => l.name)).toEqual(['Bases / Makina'])
  })

  it('names a copy apart from every list and playlist, so no program refuses it as taken', async () => {
    const { store, sync } = await setup()
    const first = store.save(HOUSE)
    sync.takenNames.mockResolvedValue(new Set(['House (2)']))
    const copy = (await invoke('smartLists:duplicate', first.id)) as SmartList
    expect(copy.name).toBe('House (3)')
    const again = (await invoke('smartLists:duplicate', first.id)) as SmartList
    expect(again.name).toBe('House (4)')
  })

  it('removes the list and deletes its playlists through the sync, links included', async () => {
    const { store, sync } = await setup()
    const first = store.save(HOUSE)
    store.setLink(first.id, 'rekordbox', { playlistId: '7' })
    await invoke('smartLists:remove', first.id)
    expect(store.all()).toEqual([])
    expect(sync.remove).toHaveBeenCalledWith({
      ...HOUSE,
      id: first.id,
      links: { rekordbox: { playlistId: '7' } },
    })
  })

  // A folder id means that folder only in the library it was chosen in: stamped with the library
  // in use now, the copy would put its playlist in whatever folder has that id there.
  it('duplicates a list placed in a folder of another library with that library and folder name', async () => {
    let library = '/A'
    const store = createSmartListStore(
      join(await mkdtemp(join(tmpdir(), 'surco-smartipc-')), 'smart-lists.json'),
      () => library,
    )
    registerSmartListIpc({
      store,
      sync: {
        run: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
        previewCounts: vi.fn(async () => ({})),
        takenNames: vi.fn(async () => new Set<string>()),
        nameTaken: vi.fn(async () => false),
      },
      changed: vi.fn(),
      enabled: () => ['engine'],
      platform: 'darwin',
    })
    const first = store.save({ ...HOUSE, placeIn: { program: 'engine', parentId: '3' } })
    store.setPlaceName(first.id, 'Sets')
    library = '/B'
    const copy = (await invoke('smartLists:duplicate', first.id)) as SmartList
    expect(copy.placeIn).toEqual({ program: 'engine', parentId: '3', library: '/A', name: 'Sets' })
  })

  it('tells every window after a save, a duplicate and a remove, so a reopened list shows its rules', async () => {
    const { changed } = await setup()
    const saved = (await invoke('smartLists:save', HOUSE)) as SmartList
    expect(changed).toHaveBeenCalledTimes(1)
    await invoke('smartLists:duplicate', saved.id)
    expect(changed).toHaveBeenCalledTimes(2)
    await invoke('smartLists:remove', saved.id)
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('previews the counts per program for valid rules', async () => {
    const { sync } = await setup()
    const rules = { match: 'any', rules: HOUSE.rules }
    expect(await invoke('smartLists:preview', rules)).toEqual({ rekordbox: 3 })
    expect(sync.previewCounts).toHaveBeenCalledWith(rules)
  })
})
