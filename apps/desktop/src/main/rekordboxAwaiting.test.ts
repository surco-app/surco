import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAwaitingList } from './rekordboxAwaiting'
import { trackFinder } from './rekordboxDb'
import type { QueueStore } from './rekordboxQueue'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('./rekordboxDb', async (load) => {
  const real = await load<typeof import('./rekordboxDb')>()
  return { ...real, trackFinder: vi.fn(real.trackFinder) }
})

const GOWAN = '/Volumes/Public/Music/Gowan.wav'
const VACATION = '/Volumes/Public/Music/Vacation.wav'

async function collection(
  over: { analysed?: string[]; deleted?: string[]; missing?: string[]; twin?: boolean } = {},
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-awaiting-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: [
      ...ORGANISE_FIXTURE.content,
      ...(over.twin
        ? [{ ID: '901', FolderPath: GOWAN, FileType: 11, Title: 'Gowan twin', Length: 300 }]
        : []),
    ]
      .filter((c) => !over.missing?.includes(c.ID))
      .map((c) => ({
        ...c,
        ...(over.analysed?.includes(c.ID)
          ? { AnalysisDataPath: '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT' }
          : {}),
        ...(over.deleted?.includes(c.ID) ? { deleted: true } : {}),
      })),
  })
  return path
}

function memoryStore(text: string | null = null): QueueStore & { text: () => string | null } {
  let saved = text
  return { read: () => saved, write: (t) => (saved = t), setAside: () => {}, text: () => saved }
}

function listOver(
  path: string | (() => string),
  store: QueueStore = memoryStore(),
  provisional: string[] = [],
) {
  const onChange = vi.fn()
  const list = createAwaitingList({
    store,
    collection: typeof path === 'function' ? path : () => path,
    provisional: () => provisional.map((contentId) => ({ contentId })),
    onChange,
  })
  return { list, onChange }
}

describe('createAwaitingList', () => {
  it('counts a track Surco added until rekordbox analyses it', async () => {
    const waiting = await collection()
    const { list } = listOver(waiting)
    list.add([GOWAN])
    expect(list.state().tracks).toBe(1)
    const analysed = await collection({ analysed: ['103'] })
    const again = listOver(analysed).list
    again.add([GOWAN])
    again.settle()
    expect(again.state().tracks).toBe(0)
    list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('forgets a track rekordbox no longer lists', async () => {
    const deleted = listOver(await collection({ deleted: ['103'] })).list
    deleted.add([GOWAN])
    deleted.settle()
    expect(deleted.state().tracks).toBe(0)
    const gone = listOver(await collection({ missing: ['104'] })).list
    gone.add([VACATION])
    gone.settle()
    expect(gone.state().tracks).toBe(0)
  })

  it('keeps the list when the collection cannot be read, so a drive that is unplugged does not empty it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-awaiting-'))
    const { list } = listOver(join(dir, 'missing.db'))
    list.add([GOWAN])
    list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('keeps the list while rekordbox is open and refuses the read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-awaiting-'))
    const locked = join(dir, 'master.db')
    await writeFile(locked, 'not a database the way a refused read looks')
    const { list } = listOver(locked)
    list.add([GOWAN])
    list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('does not wait forever on a file rekordbox lists twice', async () => {
    const half = listOver(await collection({ twin: true, analysed: ['103'] })).list
    half.add([GOWAN])
    half.settle()
    expect(half.state().tracks).toBe(1)
    const done = listOver(await collection({ twin: true, analysed: ['103', '901'] })).list
    done.add([GOWAN])
    done.settle()
    expect(done.state().tracks).toBe(0)
  })

  it.each([
    ['an empty object', () => '{}'],
    [
      'another version',
      (c: string) => JSON.stringify({ version: 2, collection: c, paths: [GOWAN] }),
    ],
    [
      'paths that are not a list',
      (c: string) => JSON.stringify({ version: 1, collection: c, paths: GOWAN }),
    ],
    [
      'paths that are not text',
      (c: string) => JSON.stringify({ version: 1, collection: c, paths: [1] }),
    ],
    [
      'ids that are not text',
      (c: string) =>
        JSON.stringify({ version: 1, collection: c, paths: [GOWAN], ids: { [GOWAN]: 103 } }),
    ],
    [
      'ids that are a list',
      (c: string) => JSON.stringify({ version: 1, collection: c, paths: [GOWAN], ids: ['103'] }),
    ],
    [
      'a collection that is not text',
      () => JSON.stringify({ version: 1, collection: 1, paths: [GOWAN] }),
    ],
  ])('starts empty when the stored list is %s', async (_, text) => {
    const own = await collection()
    const { list } = listOver(own, memoryStore(text(own)))
    expect(list.state().tracks).toBe(0)
    list.settle()
    list.add([VACATION])
    expect(list.state().paths).toEqual([VACATION])
  })

  it('starts empty when the stored list is unreadable', async () => {
    const { list } = listOver(await collection(), memoryStore('{'))
    expect(list.state().tracks).toBe(0)
  })

  it('starts empty when the stored list belongs to another collection', async () => {
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: '/other/master.db', paths: [GOWAN] }),
    )
    expect(listOver(await collection(), store).list.state().tracks).toBe(0)
    const own = await collection()
    const kept = memoryStore(JSON.stringify({ version: 1, collection: own, paths: [GOWAN] }))
    expect(listOver(own, kept).list.state().tracks).toBe(1)
  })

  it('counts a waiting track as having cues as soon as it is added', async () => {
    const { list } = listOver(await collection(), memoryStore(), ['103'])
    list.add([GOWAN])
    expect(list.state().withCues).toBe(1)
  })

  it('keeps the stored list when the collection is not known at launch', async () => {
    const own = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: own, paths: [GOWAN] }))
    const { list } = listOver('', store)
    expect(list.state().paths).toEqual([GOWAN])
    list.settle()
    expect(list.state().paths).toEqual([GOWAN])
  })

  it('keeps what was waiting when a track is added while the collection is not known', async () => {
    const own = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: own, paths: [GOWAN] }))
    const { list } = listOver('', store)
    list.add([VACATION])
    expect(list.state().paths).toEqual([GOWAN, VACATION])
    expect(JSON.parse(store.read() ?? '').collection).toBe(own)
  })

  it('learns the id of a track added while the collection was unreadable at the next settle', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    const { list } = listOver(path, memoryStore(), ['103'])
    list.add([GOWAN])
    expect(list.state().withCues).toBe(0)
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    list.settle()
    expect(list.state().withCues).toBe(1)
  })

  it('counts only waiting tracks as having cues', async () => {
    const { list } = listOver(await collection(), memoryStore(), ['103', '999'])
    list.add([GOWAN, VACATION])
    list.settle()
    expect(list.state()).toMatchObject({ tracks: 2, withCues: 1 })
  })

  it('does not count the same path twice', async () => {
    const { list } = listOver(await collection())
    list.add([GOWAN])
    list.add([GOWAN, GOWAN])
    expect(list.state().paths).toEqual([GOWAN])
  })

  it('tells its listener on every change and not when nothing changed', async () => {
    const path = await collection({ analysed: ['103'] })
    const { list, onChange } = listOver(path)
    list.add([GOWAN, VACATION])
    expect(onChange).toHaveBeenCalledTimes(1)
    list.add([GOWAN])
    expect(onChange).toHaveBeenCalledTimes(1)
    list.settle()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith({ tracks: 1, withCues: 0, paths: [VACATION] })
    list.settle()
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('survives a restart with what it was waiting for', async () => {
    const path = await collection()
    const store = memoryStore()
    listOver(path, store).list.add([GOWAN])
    expect(listOver(path, store).list.state().paths).toEqual([GOWAN])
  })

  it('checks tracks whose id it knows without reading the whole collection, which blocks the window on a big library', async () => {
    const path = await collection({ analysed: ['104'] })
    const { list } = listOver(path)
    list.add([GOWAN, VACATION])
    vi.mocked(trackFinder).mockClear()
    list.settle()
    expect(list.state().paths).toEqual([GOWAN])
    expect(trackFinder).not.toHaveBeenCalled()
  })

  it('keeps the ids across a restart, so the cues line is right while rekordbox holds the collection', async () => {
    const path = await collection()
    const store = memoryStore()
    listOver(path, store).list.add([GOWAN])
    const { list } = listOver(path, store, ['103'])
    expect(list.state().withCues).toBe(1)
  })

  it('loads a list saved before ids were kept and learns them at the next settle', async () => {
    const path = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: path, paths: [GOWAN] }))
    const { list } = listOver(path, store, ['103'])
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 0 })
    list.settle()
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 1 })
  })

  it('forgets a track whose known row rekordbox deleted', async () => {
    const path = await collection({ deleted: ['103'] })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list } = listOver(path, store)
    list.settle()
    expect(list.state().tracks).toBe(0)
  })

  it('follows the file to a new row when the known one is gone, as a lookup by path would', async () => {
    const path = await collection({ missing: ['103'], twin: true })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list } = listOver(path, store, ['901'])
    list.settle()
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 1 })
  })

  it('does not trust a known id whose row now names another file', async () => {
    const path = await collection()
    const store = memoryStore(
      JSON.stringify({
        version: 1,
        collection: path,
        paths: [VACATION],
        ids: { [VACATION]: '103' },
      }),
    )
    const { list } = listOver(path, store, ['104'])
    list.settle()
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 1 })
  })

  it('drops the tracks of the old collection when settle is first to see a new one, so the next add only appends', async () => {
    const old = await collection()
    const fresh = await collection()
    let current = old
    const store = memoryStore()
    const { list, onChange } = listOver(() => current, store)
    list.add([GOWAN])
    current = fresh
    list.settle()
    const shown = list.state().paths
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ paths: shown }))
    list.add([VACATION])
    expect(list.state().paths).toEqual([...shown, VACATION])
  })

  it('tells the window about a cues change only when the count it shows moved, not on every provisional write', async () => {
    const provisional: string[] = []
    const onChange = vi.fn()
    const list = createAwaitingList({
      store: memoryStore(
        JSON.stringify({ version: 1, collection: '', paths: [GOWAN], ids: { [GOWAN]: '103' } }),
      ),
      collection: () => '',
      provisional: () => provisional.map((contentId) => ({ contentId })),
      onChange,
    })
    list.tell()
    expect(onChange).not.toHaveBeenCalled()
    provisional.push('103')
    list.tell()
    list.tell()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenLastCalledWith({ tracks: 1, withCues: 1, paths: [GOWAN] })
  })
})
