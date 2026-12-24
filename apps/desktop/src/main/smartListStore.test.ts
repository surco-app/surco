import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const held = vi.hoisted(() => ({ code: null as string | null }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return {
    ...fs,
    readFileSync: ((...args: Parameters<typeof fs.readFileSync>) => {
      if (held.code) throw Object.assign(new Error(held.code), { code: held.code })
      return fs.readFileSync(...args)
    }) as typeof fs.readFileSync,
  }
})

import { createSmartListStore, unlinkPlaylist } from './smartListStore'

afterEach(() => {
  held.code = null
})

async function fileIn(): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), 'surco-smartstore-')), 'smart-lists.json')
}

const draft = (id: string, name = 'House') => ({
  id,
  name,
  match: 'all' as const,
  rules: [{ field: 'genre', op: 'has' as const, value: 'House' }],
})

const HOUSE_RULES = { match: draft('a').match, rules: draft('a').rules }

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

  // An antivirus holding the file on Windows fails one read. Taken for an empty store, the next
  // save wrote that one list over every other and over what their playlists are.
  it('refuses to save over a file it could not read, so one failed read never erases every list', async () => {
    const file = await fileIn()
    const store = createSmartListStore(file)
    store.save(draft('a'))
    store.save(draft('b', 'Techno'))
    held.code = 'EBUSY'
    expect(store.all()).toEqual([])
    expect(() => store.save(draft('c', 'Trance'))).toThrow('EBUSY')
    held.code = null
    expect(store.all().map((l) => l.id)).toEqual(['a', 'b'])
  })

  it('keeps a file it cannot parse beside the one it writes, so its lists can be recovered', async () => {
    const file = await fileIn()
    await writeFile(file, '{"version":1,"lists":[{"id":"a","name":"Hou')
    createSmartListStore(file).save(draft('b', 'Techno'))
    expect(readFileSync(`${file}.unreadable`, 'utf8')).toBe(
      '{"version":1,"lists":[{"id":"a","name":"Hou',
    )
    expect(
      createSmartListStore(file)
        .all()
        .map((l) => l.id),
    ).toEqual(['b'])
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

  it('skips malformed entries in the file, so one bad entry does not hide the good lists', async () => {
    const file = await fileIn()
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        lists: [null, 3, { id: 1, name: 'x' }, { ...draft('ok'), links: {} }],
      }),
    )
    expect(
      createSmartListStore(file)
        .all()
        .map((l) => l.id),
    ).toEqual(['ok'])
  })

  it('does not write when linking an unknown list', async () => {
    const file = await fileIn()
    createSmartListStore(file).setLink('nope', 'rekordbox', { playlistId: '1' })
    expect(existsSync(file)).toBe(false)
  })

  it('keeps a link to the library it was made in, so another library never sees it as the list', async () => {
    const file = await fileIn()
    let library = '/A'
    const store = createSmartListStore(file, () => library)
    store.save(draft('a'))
    store.setLink('a', 'engine', { playlistId: '5' })
    library = '/B'
    expect(store.get('a')?.links).toEqual({})
    expect(store.linkedElsewhere('a', 'engine')).toBe(true)
    expect(store.linkedElsewhere('a', 'rekordbox')).toBe(false)
    store.setLink('a', 'engine', { playlistId: '9' })
    library = '/A'
    expect(createSmartListStore(file, () => library).get('a')?.links).toEqual({
      engine: { playlistId: '5' },
    })
  })

  it('reads a link saved before links had a library as one from an unknown library', async () => {
    const file = await fileIn()
    await writeFile(
      file,
      JSON.stringify({
        version: 1,
        lists: [{ ...draft('a'), links: { engine: { playlistId: '5' } } }],
      }),
    )
    const store = createSmartListStore(file, () => '/A')
    expect(store.get('a')?.links).toEqual({})
    expect(store.linkedElsewhere('a', 'engine')).toBe(true)
  })

  it('keeps what a removed list left in each program, so a program turned off later loses it too', async () => {
    const file = await fileIn()
    let library = '/A'
    const store = createSmartListStore(file, () => library)
    store.save(draft('a'))
    store.setLink('a', 'traktor', { playlistId: 't' })
    store.setLink('a', 'engine', { dropped: true })
    library = '/B'
    store.setLink('a', 'traktor', { playlistId: 'u' })
    store.remove('a')
    const reopened = createSmartListStore(file, () => library)
    expect(reopened.buried('traktor')).toEqual([
      { listId: 'a', name: 'House', link: { playlistId: 'u' }, rules: HOUSE_RULES },
    ])
    expect(reopened.buried('engine')).toEqual([])
    reopened.unbury('a', 'traktor')
    expect(reopened.buried('traktor')).toEqual([])
    library = '/A'
    expect(reopened.buried('traktor')).toEqual([
      { listId: 'a', name: 'House', link: { playlistId: 't' }, rules: HOUSE_RULES },
    ])
  })

  it('clearLink forgets one program link, so a discarded create is made again', async () => {
    const store = createSmartListStore(await fileIn())
    store.save(draft('a'))
    store.setLink('a', 'rekordbox', { opId: 'q1' })
    store.setLink('a', 'traktor', { playlistId: 't' })
    store.clearLink('a', 'rekordbox')
    expect(store.get('a')?.links).toEqual({ traktor: { playlistId: 't' } })
  })

  it('lets go of a playlist in one program for every list linked to it there, and of no other', async () => {
    const store = createSmartListStore(await fileIn())
    store.save(draft('a'))
    store.save(draft('b', 'Techno'))
    store.setLink('a', 'serato', { playlistId: 'House' })
    store.setLink('a', 'virtualdj', { playlistId: 'House' })
    store.setLink('b', 'serato', { playlistId: 'Techno' })
    unlinkPlaylist(store, 'serato', 'House')
    expect(store.get('a')?.links).toEqual({ virtualdj: { playlistId: 'House' } })
    expect(store.get('b')?.links).toEqual({ serato: { playlistId: 'Techno' } })
  })
})
