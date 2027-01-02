import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { createAwaitingList } from './rekordboxAwaiting'
import { trackFinder } from './rekordboxDb'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import type { QueueStore } from './rekordboxQueue'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('./rekordboxDb', async (load) => {
  const real = await load<typeof import('./rekordboxDb')>()
  return { ...real, trackFinder: vi.fn(real.trackFinder) }
})

const GOWAN = '/Volumes/NoSuchNAS/Music/Gowan.wav'
const VACATION = '/Volumes/NoSuchNAS/Music/Vacation.wav'
const gowan = { path: GOWAN, contentId: '103' }
const vacation = { path: VACATION, contentId: '104' }

async function collection(
  over: {
    analysed?: string[]
    deleted?: string[]
    missing?: string[]
    twin?: boolean
    moved?: Record<string, string>
  } = {},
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
        ...(over.moved?.[c.ID] ? { FolderPath: over.moved[c.ID] } : {}),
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
  key: (collection: string) => Promise<string | undefined> = async () => undefined,
  platform?: typeof win32,
) {
  const onChange = vi.fn()
  const list = createAwaitingList({
    store,
    collection: typeof path === 'function' ? path : () => path,
    provisional: () => provisional.map((contentId) => ({ contentId })),
    key,
    onChange,
    ...(platform && { platform }),
  })
  return { list, onChange }
}

describe('createAwaitingList', () => {
  it('counts a track Surco added until rekordbox analyses it', async () => {
    const waiting = await collection()
    const { list } = listOver(waiting)
    list.add([gowan])
    expect(list.state().tracks).toBe(1)
    const analysed = await collection({ analysed: ['103'] })
    const again = listOver(analysed).list
    again.add([gowan])
    await again.settle()
    expect(again.state().tracks).toBe(0)
    await list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('forgets a track rekordbox no longer lists', async () => {
    const deleted = listOver(await collection({ deleted: ['103'] })).list
    deleted.add([gowan])
    await deleted.settle()
    expect(deleted.state().tracks).toBe(0)
    const gone = listOver(await collection({ missing: ['104'] })).list
    gone.add([vacation])
    await gone.settle()
    expect(gone.state().tracks).toBe(0)
  })

  it('keeps the list when the collection cannot be read, so a drive that is unplugged does not empty it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-awaiting-'))
    const { list } = listOver(join(dir, 'missing.db'))
    list.add([gowan])
    await list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('keeps the list while rekordbox is open and refuses the read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-awaiting-'))
    const locked = join(dir, 'master.db')
    await writeFile(locked, 'not a database the way a refused read looks')
    const { list } = listOver(locked)
    list.add([gowan])
    await list.settle()
    expect(list.state().tracks).toBe(1)
  })

  it('does not wait forever on a file rekordbox lists twice', async () => {
    const withoutId = (c: string) =>
      memoryStore(JSON.stringify({ version: 1, collection: c, paths: [GOWAN] }))
    const halfPath = await collection({ twin: true, analysed: ['103'] })
    const half = listOver(halfPath, withoutId(halfPath)).list
    await half.settle()
    expect(half.state().tracks).toBe(1)
    const donePath = await collection({ twin: true, analysed: ['103', '901'] })
    const done = listOver(donePath, withoutId(donePath)).list
    await done.settle()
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
    await list.settle()
    list.add([vacation])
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
    list.add([gowan])
    expect(list.state().withCues).toBe(1)
  })

  it('keeps the stored list when the collection is not known at launch', async () => {
    const own = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: own, paths: [GOWAN] }))
    const { list } = listOver('', store)
    expect(list.state().paths).toEqual([GOWAN])
    await list.settle()
    expect(list.state().paths).toEqual([GOWAN])
  })

  it('keeps what was waiting when a track is added while the collection is not known', async () => {
    const own = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: own, paths: [GOWAN] }))
    const { list } = listOver('', store)
    list.add([vacation])
    expect(list.state().paths).toEqual([GOWAN, VACATION])
    expect(JSON.parse(store.read() ?? '').collection).toBe(own)
  })

  it('takes the ids the write gave, without reading the whole collection again', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    const { list } = listOver(path, memoryStore(), ['103'])
    vi.mocked(trackFinder).mockClear()
    list.add([gowan])
    expect(list.state().withCues).toBe(1)
    expect(trackFinder).not.toHaveBeenCalled()
  })

  it('opens the collection with the key it is given, so a settle does not derive it again', async () => {
    const path = await collection({ analysed: ['103'] })
    const key = vi.fn(async () => `x'${'00'.repeat(48)}'`)
    const { list } = listOver(path, memoryStore(), [], key)
    list.add([gowan])
    await list.settle()
    expect(key).toHaveBeenCalledWith(path)
    expect(list.state().tracks).toBe(1)
  })

  it('counts only waiting tracks as having cues', async () => {
    const { list } = listOver(await collection(), memoryStore(), ['103', '999'])
    list.add([gowan, vacation])
    await list.settle()
    expect(list.state()).toMatchObject({ tracks: 2, withCues: 1 })
  })

  it('does not count the same path twice', async () => {
    const { list } = listOver(await collection())
    list.add([gowan])
    list.add([gowan, gowan])
    expect(list.state().paths).toEqual([GOWAN])
  })

  it('tells its listener on every change and not when nothing changed', async () => {
    const path = await collection({ analysed: ['103'] })
    const { list, onChange } = listOver(path)
    list.add([gowan, vacation])
    expect(onChange).toHaveBeenCalledTimes(1)
    list.add([gowan])
    expect(onChange).toHaveBeenCalledTimes(1)
    await list.settle()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange).toHaveBeenLastCalledWith({ tracks: 1, withCues: 0, paths: [VACATION] })
    await list.settle()
    expect(onChange).toHaveBeenCalledTimes(2)
  })

  it('survives a restart with what it was waiting for', async () => {
    const path = await collection()
    const store = memoryStore()
    listOver(path, store).list.add([gowan])
    expect(listOver(path, store).list.state().paths).toEqual([GOWAN])
  })

  it('checks tracks whose id it knows without reading the whole collection, which blocks the window on a big library', async () => {
    const path = await collection({ analysed: ['104'] })
    const { list } = listOver(path)
    list.add([gowan, vacation])
    vi.mocked(trackFinder).mockClear()
    await list.settle()
    expect(list.state().paths).toEqual([GOWAN])
    expect(trackFinder).not.toHaveBeenCalled()
  })

  // The settle after each write Surco applies runs on the main thread while the DJ works: a
  // read of every row there would block the window on a big library. The full lookup is left
  // to the close of rekordbox and to launch.
  it('leaves an entry without id as it is in a settle by id, and resolves it at the full settle', async () => {
    const path = await collection({ analysed: ['103'] })
    const store = memoryStore(JSON.stringify({ version: 1, collection: path, paths: [GOWAN] }))
    const { list } = listOver(path, store)
    vi.mocked(trackFinder).mockClear()
    await list.settle({ byIdOnly: true })
    expect(trackFinder).not.toHaveBeenCalled()
    expect(list.state().paths).toEqual([GOWAN])
    await list.settle()
    expect(trackFinder).toHaveBeenCalled()
    expect(list.state().paths).toEqual([])
  })

  it('keeps the ids across a restart, so the cues line is right while rekordbox holds the collection', async () => {
    const path = await collection()
    const store = memoryStore()
    listOver(path, store).list.add([gowan])
    const { list } = listOver(path, store, ['103'])
    expect(list.state().withCues).toBe(1)
  })

  it('loads a list saved before ids were kept and learns them at the next settle', async () => {
    const path = await collection()
    const store = memoryStore(JSON.stringify({ version: 1, collection: path, paths: [GOWAN] }))
    const { list } = listOver(path, store, ['103'])
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 0 })
    await list.settle()
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 1 })
  })

  it('forgets a track whose known row rekordbox deleted', async () => {
    const path = await collection({ deleted: ['103'] })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list } = listOver(path, store)
    await list.settle()
    expect(list.state().tracks).toBe(0)
  })

  it('follows the file to a new row when the known one is gone, as a lookup by path would', async () => {
    const path = await collection({ missing: ['103'], twin: true })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list } = listOver(path, store, ['901'])
    await list.settle()
    expect(list.state()).toMatchObject({ tracks: 1, withCues: 1 })
  })

  // Surco moves, renames and converts files in place in rekordbox: the row keeps its id and
  // takes the new path, and the window finds the track by that path.
  it('keeps waiting on a track Surco moved, renamed or converted, under the path its row has now', async () => {
    const moved = '/Volumes/Other/Gowan (edit).wav'
    const path = await collection({ moved: { '103': moved } })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list, onChange } = listOver(path, store, ['103'])
    await list.settle()
    expect(list.state()).toEqual({ tracks: 1, withCues: 1, paths: [moved] })
    expect(onChange).toHaveBeenLastCalledWith({ tracks: 1, withCues: 1, paths: [moved] })
    expect(JSON.parse(store.text() ?? '')).toMatchObject({
      paths: [moved],
      ids: { [moved]: '103' },
    })
  })

  // rekordbox on Windows stores C:/..., and every row the window lists went through entryPath,
  // which spells it C:\...: a path kept in rekordbox's spelling would match no row.
  it('keeps a moved track under the spelling the window lists rows with, on Windows', async () => {
    const stored = 'C:\\Music\\Gowan.wav'
    const path = await collection({ moved: { '103': 'C:/Music/Edits/Gowan.wav' } })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [stored], ids: { [stored]: '103' } }),
    )
    const { list } = listOver(path, store, [], undefined, win32)
    await list.settle()
    expect(list.state().paths).toEqual(['C:\\Music\\Edits\\Gowan.wav'])
    list.add([{ path: 'C:\\Music\\Edits\\Gowan.wav', contentId: '103' }])
    expect(list.state().tracks).toBe(1)
  })

  it('sees a track rekordbox lists under its own spelling as not moved, on Windows', async () => {
    const stored = 'C:\\Music\\Gowan.wav'
    const path = await collection({ moved: { '103': 'C:/Music/Gowan.wav' } })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [stored], ids: { [stored]: '103' } }),
    )
    const { list, onChange } = listOver(path, store, [], undefined, win32)
    await list.settle()
    expect(list.state().paths).toEqual([stored])
    expect(onChange).not.toHaveBeenCalled()
  })

  // A twin row of the file, or an entry without id that the lookup finds, can lead two
  // entries to one path: the pill would count one file twice.
  it('counts a file once when two waiting entries lead to it', async () => {
    const old = '/Volumes/Old/Gowan.wav'
    const path = await collection({ twin: true })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN, old], ids: { [old]: '901' } }),
    )
    const { list } = listOver(path, store, ['901'])
    await list.settle()
    expect(list.state()).toEqual({ tracks: 1, withCues: 1, paths: [GOWAN] })
  })

  // The watch retries every few seconds while the collection does not read: one line per try
  // would push what matters out of the log a DJ sends with a bug report.
  it('warns once when the collection stops reading, and again only after it read in between', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const path = join(await mkdtemp(join(tmpdir(), 'surco-awaiting-')), 'master.db')
    const { list } = listOver(path)
    list.add([gowan])
    await list.settle()
    await list.retry()
    await list.retry()
    const notSettled = () =>
      warn.mock.calls.filter((c) => String(c[0]).includes('not settled')).length
    expect(notSettled()).toBe(1)
    writeRekordboxPlaylistFixture(path, ORGANISE_FIXTURE)
    await list.retry()
    await list.settle()
    expect(notSettled()).toBe(1)
    await writeFile(path, 'not a database')
    await list.settle()
    await list.retry()
    expect(notSettled()).toBe(2)
    warn.mockRestore()
  })

  it('lets a moved track go once rekordbox analysed it', async () => {
    const path = await collection({
      moved: { '103': '/Volumes/Other/Gowan.wav' },
      analysed: ['103'],
    })
    const store = memoryStore(
      JSON.stringify({ version: 1, collection: path, paths: [GOWAN], ids: { [GOWAN]: '103' } }),
    )
    const { list } = listOver(path, store)
    await list.settle()
    expect(list.state().tracks).toBe(0)
  })

  it('drops the tracks of the old collection when settle is first to see a new one, so the next add only appends', async () => {
    const old = await collection()
    const fresh = await collection()
    let current = old
    const store = memoryStore()
    const { list, onChange } = listOver(() => current, store)
    list.add([gowan])
    current = fresh
    await list.settle()
    const shown = list.state().paths
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ paths: shown }))
    list.add([vacation])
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
      key: async () => undefined,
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
