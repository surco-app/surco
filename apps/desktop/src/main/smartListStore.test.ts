import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createSmartListStore } from './smartListStore'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-smartstore-')), 'smart-lists.json')
}

const draft = (id: string, name = 'House') => ({
  id,
  name,
  match: 'all' as const,
  rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
})

describe('createSmartListStore', () => {
  it('persists lists across instances, so a smart list is still there tomorrow', async () => {
    const file = await fileIn()
    createSmartListStore(file).save(draft('a'))
    expect(
      createSmartListStore(file)
        .all()
        .map((l) => l.name),
    ).toEqual(['House'])
  })

  it('keeps links when rules are saved again, so the playlist in the program is not orphaned', async () => {
    const store = createSmartListStore(await fileIn())
    store.save(draft('a'))
    store.setLink('a', 'rekordbox', { playlistId: '42' })
    store.save({ ...draft('a'), match: 'any' })
    expect(store.get('a')?.links).toEqual({ rekordbox: { playlistId: '42' } })
    expect(store.get('a')?.match).toBe('any')
  })

  it('starts empty on a corrupt file, so a damaged file never blocks the app', async () => {
    const file = await fileIn()
    await writeFile(file, '{nope')
    expect(createSmartListStore(file).all()).toEqual([])
  })

  it('remove returns the list so its playlists can be deleted', async () => {
    const store = createSmartListStore(await fileIn())
    store.save(draft('a'))
    store.setLink('a', 'traktor', { playlistId: 'x' })
    expect(store.remove('a')?.links.traktor).toEqual({ playlistId: 'x' })
    expect(store.all()).toEqual([])
    expect(store.remove('a')).toBeUndefined()
  })

  it('assigns a new id to a list saved without one', async () => {
    const store = createSmartListStore(await fileIn())
    const { id: _omit, ...noId } = draft('x')
    const first = store.save(noId)
    const second = store.save(noId)
    expect(first.id).toBeTruthy()
    expect(second.id).not.toBe(first.id)
    expect(store.all()).toHaveLength(2)
  })
})
