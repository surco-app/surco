import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createOwnAnalysedList, settleOwnAnalysed } from './rekordboxOwnAnalysed'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import type { QueueStore } from './rekordboxQueue'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const OURS = '/PIONEER/USBANLZ/a1b/2c3d4/ANLZ0000.DAT'
const THEIRS = '/PIONEER/USBANLZ/fff/00000/ANLZ0000.DAT'

function memoryStore(text: string | null = null): QueueStore & { text: () => string | null } {
  let saved = text
  return { read: () => saved, write: (t) => (saved = t), setAside: () => {}, text: () => saved }
}

async function collection(paths: Record<string, string | null>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-own-analysed-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content
      .filter((c) => paths[c.ID] !== null)
      .map((c) => (paths[c.ID] ? { ...c, AnalysisDataPath: paths[c.ID] as string } : c)),
  })
  return path
}

describe('the tracks Surco analysed itself', () => {
  it('remembers a track across a restart, so Surco still knows the analysis is its own', () => {
    const store = memoryStore()
    createOwnAnalysedList(store).add({ contentId: '103', analysisPath: OURS })
    const again = createOwnAnalysedList(store)
    expect(again.has('103')).toBe(true)
    expect(again.has('104')).toBe(false)
  })

  // rekordbox analysing the track again replaces Surco's files with its own: from then on the
  // analysis is rekordbox's, whatever Surco wrote first.
  it('forgets a track rekordbox analysed again', () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add({ contentId: '103', analysisPath: OURS })
    list.add({ contentId: '104', analysisPath: OURS })
    list.settle([
      { contentId: '103', analysisPath: THEIRS },
      { contentId: '104', analysisPath: OURS },
    ])
    expect(list.has('103')).toBe(false)
    expect(list.has('104')).toBe(true)
  })

  it('forgets a track that left the collection', () => {
    const store = memoryStore()
    const list = createOwnAnalysedList(store)
    list.add({ contentId: '103', analysisPath: OURS })
    list.add({ contentId: '104', analysisPath: OURS })
    list.settle([{ contentId: '104', analysisPath: OURS }])
    expect(list.has('103')).toBe(false)
    expect(createOwnAnalysedList(store).has('103')).toBe(false)
  })

  // A corrupt file must never stop Surco from starting: what it held only says which analyses
  // were Surco's, and losing that loses nothing rekordbox has.
  it('starts empty from a list it cannot read', () => {
    for (const store of [
      memoryStore('{ not json'),
      memoryStore(JSON.stringify({ version: 1, entries: [{ contentId: 7 }] })),
      memoryStore(JSON.stringify({ version: 1, entries: 'x' })),
      {
        read: () => {
          throw new Error('EACCES')
        },
        write: () => {},
        setAside: () => {},
      },
    ]) {
      const list = createOwnAnalysedList(store)
      expect(list.all()).toEqual([])
    }
  })

  it('writes nothing until it has something to remember', () => {
    const write = vi.fn()
    const list = createOwnAnalysedList({ read: () => null, write, setAside: () => {} })
    list.settle([])
    expect(write).not.toHaveBeenCalled()
  })
})

describe('settleOwnAnalysed', () => {
  it('reads the rows of the tracks it remembers and forgets those rekordbox analysed again or deleted', async () => {
    const path = await collection({ '103': THEIRS, '104': null })
    const list = createOwnAnalysedList(memoryStore())
    list.add({ contentId: '103', analysisPath: OURS })
    list.add({ contentId: '104', analysisPath: OURS })
    const keep = await collection({ '103': OURS })
    const kept = createOwnAnalysedList(memoryStore())
    kept.add({ contentId: '103', analysisPath: OURS })
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    await settleOwnAnalysed({ list: kept, collection: () => keep, key: async () => undefined })
    expect(list.all()).toEqual([])
    expect(kept.all()).toEqual([{ contentId: '103', analysisPath: OURS }])
  })

  // An unplugged drive or rekordbox holding the file must not read as every track gone.
  it('keeps the list when the collection cannot be read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-own-analysed-'))
    const broken = join(dir, 'master.db')
    await writeFile(broken, 'not a database')
    const list = createOwnAnalysedList(memoryStore())
    list.add({ contentId: '103', analysisPath: OURS })
    for (const at of [broken, join(dir, 'missing.db'), ''])
      await settleOwnAnalysed({ list, collection: () => at, key: async () => undefined })
    expect(list.has('103')).toBe(true)
  })

  it('does not open the collection while it remembers nothing', async () => {
    const key = vi.fn(async () => undefined)
    const collectionPath = vi.fn(() => '/nowhere/master.db')
    await settleOwnAnalysed({
      list: createOwnAnalysedList(memoryStore()),
      collection: collectionPath,
      key,
    })
    expect(key).not.toHaveBeenCalled()
    expect(collectionPath).not.toHaveBeenCalled()
  })
})
