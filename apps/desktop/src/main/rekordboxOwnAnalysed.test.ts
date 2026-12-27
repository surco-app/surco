import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import log from 'electron-log/main'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { entries } from './folderTreeFixture'
import { createOwnAnalysis, type OwnAnalysisJob, type OwnAnalysisRun } from './ownAnalysis'
import { settledAdditions } from './rekordboxAwaiting'
import { openRekordboxDb } from './rekordboxDb'
import {
  analyseAdditions,
  createOwnAnalysedList,
  discardAnalyses,
  ownAnalysisRunner,
  ownAnalysisTurns,
  settleOwnAnalysed,
  settlingOwnAnalysed,
  sweepOwnAnalysis,
  withOwnAnalyses,
} from './rekordboxOwnAnalysed'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import { createRekordboxQueue, type QueueDeps, type QueueStore } from './rekordboxQueue'
import type { AnalysisOp, BatchResult, CuesOp, QueueOp } from './rekordboxQueueOps'
import { readRekordbox } from './worker'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('node:fs/promises', async (load) => {
  const real = await load<typeof import('node:fs/promises')>()
  return { ...real, readFile: vi.fn(real.readFile) }
})
vi.mock('./worker', async (load) => {
  const real = await load<typeof import('./worker')>()
  return { ...real, readRekordbox: vi.fn(real.readRekordbox) }
})
vi.mock('./rekordboxDb', async (load) => {
  const real = await load<typeof import('./rekordboxDb')>()
  return { ...real, openRekordboxDb: vi.fn(real.openRekordboxDb) }
})

const OURS = '/PIONEER/USBANLZ/a1b/2c3d4/ANLZ0000.DAT'
const THEIRS = '/PIONEER/USBANLZ/fff/00000/ANLZ0000.DAT'
const SURCOS_DAT = Buffer.from('the DAT Surco wrote')
const hashOf = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')
const HASH = hashOf(SURCOS_DAT)
const ours = (contentId: string) => ({
  contentId,
  analysisPath: OURS,
  datHash: HASH,
  datSize: SURCOS_DAT.length,
})

// The analysis files of a track, where rekordbox keeps them: in the share folder beside the
// collection, at the row's AnalysisDataPath.
function writeDat(collectionPath: string, analysisPath: string, bytes: Buffer | string): string {
  const at = join(dirname(collectionPath), 'share', analysisPath)
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, bytes)
  return at
}

function memoryStore(text: string | null = null): QueueStore & { text: () => string | null } {
  let saved = text
  return { read: () => saved, write: (t) => (saved = t), setAside: () => {}, text: () => saved }
}

async function collection(
  paths: Record<string, string | null>,
  deleted: string[] = [],
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-own-analysed-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content
      .filter((c) => paths[c.ID] !== null)
      .map((c) => ({
        ...c,
        ...(paths[c.ID] && { AnalysisDataPath: paths[c.ID] as string }),
        ...(deleted.includes(c.ID) && { deleted: true }),
      })),
  })
  return path
}

const A = '/Volumes/Real/rekordbox/master.db'
const B = '/Users/dj/copy/master.db'

describe('the tracks Surco analysed itself', () => {
  it('remembers a track across a restart, so Surco still knows the analysis is its own', () => {
    const store = memoryStore()
    createOwnAnalysedList(store).add(A, ours('103'))
    const again = createOwnAnalysedList(store)
    expect(again.has(A, '103')).toBe(true)
    expect(again.has(A, '104')).toBe(false)
  })

  // rekordbox analysing the track again replaces Surco's files with its own: from then on the
  // analysis is rekordbox's, whatever Surco wrote first.
  it('forgets a track rekordbox analysed again', () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    list.add(A, ours('104'))
    list.settle(A, [{ contentId: '103', analysisPath: THEIRS, datHash: HASH }, ours('104')])
    expect(list.has(A, '103')).toBe(false)
    expect(list.has(A, '104')).toBe(true)
  })

  // rekordbox analyses a track again into the same folder, so the path stays and only the
  // bytes say the files are no longer the ones Surco wrote.
  it('forgets a track whose analysis was rewritten in place, at the same path', () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    list.add(A, ours('104'))
    list.settle(A, [
      { contentId: '103', analysisPath: OURS, datHash: hashOf('rekordbox analysed it again') },
      ours('104'),
    ])
    expect(list.has(A, '103')).toBe(false)
    expect(list.has(A, '104')).toBe(true)
  })

  it('forgets a track whose analysis file could not be read, since Surco can no longer vouch for it', () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    list.settle(A, [{ contentId: '103', analysisPath: OURS, datHash: null }])
    expect(list.has(A, '103')).toBe(false)
  })

  it('forgets a track that left the collection', () => {
    const store = memoryStore()
    const list = createOwnAnalysedList(store)
    list.add(A, ours('103'))
    list.add(A, ours('104'))
    list.settle(A, [ours('104')])
    expect(list.has(A, '103')).toBe(false)
    expect(createOwnAnalysedList(store).has(A, '103')).toBe(false)
  })

  // Unlike the waiting list, this one does not empty on a switch: it is Surco's only record that
  // an analysis in a collection is its own, and pointing Surco at a copy and back must keep it.
  it('keeps each collection’s tracks apart, so a switch to a copy and back loses nothing', () => {
    const store = memoryStore()
    const list = createOwnAnalysedList(store)
    list.add(A, ours('103'))
    expect(list.has(B, '103')).toBe(false)
    list.settle(B, [ours('104')])
    list.add(B, ours('104'))
    expect(list.has(A, '103')).toBe(true)
    expect(list.has(A, '104')).toBe(false)
    const again = createOwnAnalysedList(store)
    expect(again.all(A)).toEqual([ours('103')])
    expect(again.all(B)).toEqual([ours('104')])
  })

  // A corrupt file must never stop Surco from starting: what it held only says which analyses
  // were Surco's, and losing that loses nothing rekordbox has.
  it('starts empty from a list it cannot read', () => {
    for (const store of [
      memoryStore('{ not json'),
      memoryStore(JSON.stringify({ version: 2, collections: { [A]: [{ contentId: 7 }] } })),
      memoryStore(JSON.stringify({ version: 2, collections: { [A]: 'x' } })),
      memoryStore(JSON.stringify({ version: 2, collections: [] })),
      // The first form this list had, never shipped: one collection's entries, without its path.
      memoryStore(
        JSON.stringify({ version: 1, entries: [{ contentId: '103', analysisPath: OURS }] }),
      ),
      {
        read: () => {
          throw new Error('EACCES')
        },
        write: () => {},
        setAside: () => {},
      },
    ]) {
      const list = createOwnAnalysedList(store)
      expect(list.all(A)).toEqual([])
      expect(list.has(A, '103')).toBe(false)
    }
  })

  // An earlier build of this branch, never shipped, kept no fingerprint: such an entry cannot
  // tell a reanalysis apart, so it goes, and the rest of the list stays.
  it('drops an entry kept without the fingerprint of its analysis file, and keeps the others', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        collections: { [A]: [{ contentId: '103', analysisPath: OURS }, ours('104')] },
      }),
    )
    const list = createOwnAnalysedList(store)
    expect(list.all(A)).toEqual([ours('104')])
  })

  // The size is what lets a settle drop a rewritten file without reading it: an entry an earlier
  // build of this branch kept without it goes, as one without the fingerprint does.
  it('drops an entry kept without the size of its analysis file, and keeps the others', () => {
    const store = memoryStore(
      JSON.stringify({
        version: 2,
        collections: {
          [A]: [{ contentId: '103', analysisPath: OURS, datHash: HASH }, ours('104')],
        },
      }),
    )
    expect(createOwnAnalysedList(store).all(A)).toEqual([ours('104')])
  })

  it('writes nothing until it has something to remember', () => {
    const write = vi.fn()
    const list = createOwnAnalysedList({ read: () => null, write, setAside: () => {} })
    list.settle(A, [])
    expect(write).not.toHaveBeenCalled()
  })
})

describe('settleOwnAnalysed', () => {
  it('reads the rows of the tracks it remembers and forgets those rekordbox analysed again or deleted', async () => {
    const path = await collection({ '103': THEIRS, '104': null })
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    list.add(path, ours('104'))
    const keep = await collection({ '103': OURS })
    writeDat(keep, OURS, SURCOS_DAT)
    const kept = createOwnAnalysedList(memoryStore())
    kept.add(keep, ours('103'))
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    await settleOwnAnalysed({ list: kept, collection: () => keep, key: async () => undefined })
    expect(list.all(path)).toEqual([])
    expect(kept.all(keep)).toEqual([ours('103')])
  })

  // A row the DJ deleted stays in master.db with rb_local_deleted set until rekordbox purges it,
  // still pointing at Surco's files. Kept, its folder would never be released.
  it('forgets a track whose row rekordbox marks as deleted, even with Surco’s analysis still on it', async () => {
    const path = await collection({ '103': OURS }, ['103'])
    writeDat(path, OURS, SURCOS_DAT)
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(list.all(path)).toEqual([])
  })

  it('forgets a track rekordbox analysed again into the same folder, and keeps one whose file is as Surco wrote it', async () => {
    const MINE = '/PIONEER/USBANLZ/b2c/3d4e5/ANLZ0000.DAT'
    const path = await collection({ '103': OURS, '104': MINE })
    writeDat(path, OURS, 'rekordbox analysed it again')
    writeDat(path, MINE, SURCOS_DAT)
    const other = await collection({ '103': OURS })
    writeDat(other, OURS, 'rekordbox analysed it again')
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    list.add(path, { ...ours('104'), analysisPath: MINE })
    list.add(other, ours('103'))
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(list.all(path)).toEqual([{ ...ours('104'), analysisPath: MINE }])
    expect(list.all(other)).toEqual([ours('103')])
  })

  // The DATs are read after the rows, and a batch can remember another track meanwhile: one
  // the rows were not read for has not left the collection.
  it('keeps a track remembered while the analysis files were read', async () => {
    const path = await collection({ '103': OURS })
    writeDat(path, OURS, SURCOS_DAT)
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    const { readFile: real } =
      await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    vi.mocked(readFile).mockImplementationOnce(async (...args: Parameters<typeof real>) => {
      list.add(path, ours('104'))
      return real(...args)
    })
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(list.all(path)).toEqual([ours('103'), ours('104')])
  })

  it('forgets a track whose analysis file is gone or cannot be read', async () => {
    const MINE = '/PIONEER/USBANLZ/b2c/3d4e5/ANLZ0000.DAT'
    const path = await collection({ '103': OURS, '104': MINE })
    mkdirSync(join(dirname(path), 'share', MINE), { recursive: true })
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    list.add(path, { ...ours('104'), analysisPath: MINE })
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(list.all(path)).toEqual([])
  })

  it('settles only the collection in use, leaving another one’s tracks as they are', async () => {
    const copy = await collection({ '103': null, '104': null })
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    list.add(copy, ours('104'))
    await settleOwnAnalysed({ list, collection: () => copy, key: async () => undefined })
    expect(list.all(copy)).toEqual([])
    expect(list.has(A, '103')).toBe(true)
  })

  // An unplugged drive or rekordbox holding the file must not read as every track gone.
  it('keeps the list when the collection cannot be read', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-own-analysed-'))
    const broken = join(dir, 'master.db')
    await writeFile(broken, 'not a database')
    const list = createOwnAnalysedList(memoryStore())
    const places = [broken, join(dir, 'missing.db'), '']
    for (const at of places) {
      list.add(at, ours('103'))
      await settleOwnAnalysed({ list, collection: () => at, key: async () => undefined })
    }
    for (const at of places) expect(list.has(at, '103')).toBe(true)
  })

  // A file of another size is not the one Surco wrote: it goes without being read, so a settle
  // of a long list reads only the files that might still be Surco's.
  it('forgets a track whose analysis file changed size without reading it, and hashes one of the same size', async () => {
    const MINE = '/PIONEER/USBANLZ/b2c/3d4e5/ANLZ0000.DAT'
    const path = await collection({ '103': OURS, '104': MINE })
    const resized = writeDat(path, OURS, 'rekordbox analysed it again')
    const sameSize = Buffer.from(SURCOS_DAT).fill('x')
    writeDat(path, MINE, sameSize)
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    list.add(path, { ...ours('104'), analysisPath: MINE })
    vi.mocked(readFile).mockClear()
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(list.all(path)).toEqual([])
    const read = vi.mocked(readFile).mock.calls.map(([file]) => String(file))
    expect(read).not.toContain(resized)
    expect(read).toContain(join(dirname(path), 'share', MINE))
  })

  // On the main thread each remembered track was one synchronous query: a long list blocked the
  // window at every close and launch of rekordbox.
  it('reads every remembered row in one read on the collection thread', async () => {
    const path = await collection({ '103': OURS, '104': OURS })
    writeDat(path, OURS, SURCOS_DAT)
    const list = createOwnAnalysedList(memoryStore())
    list.add(path, ours('103'))
    list.add(path, ours('104'))
    const read = vi.mocked(readRekordbox)
    read.mockClear()
    await settleOwnAnalysed({ list, collection: () => path, key: async () => undefined })
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(path, undefined, 'ownAnalysisPaths', ['103', '104'])
    expect(list.all(path)).toEqual([ours('103'), ours('104')])
  })

  // SQLite caps the parameters of one statement; a list of thousands is read in chunks.
  it('reads the rows of more remembered tracks than one statement takes', async () => {
    const path = await collection({ '103': OURS })
    const ids = [...Array.from({ length: 2500 }, (_, i) => `9${i}`), '103']
    expect(await readRekordbox(path, undefined, 'ownAnalysisPaths', ids)).toEqual([
      { contentId: '103', analysisPath: OURS },
    ])
  })

  // With the setting off the list stays empty, and Surco must not open the collection for it:
  // that is a read of the DJ's database Surco did not make before.
  it('does not open the collection while it remembers nothing of it', async () => {
    const open = vi.mocked(openRekordboxDb)
    open.mockClear()
    vi.mocked(readFile).mockClear()
    const key = vi.fn(async () => undefined)
    const path = await collection({ '103': OURS })
    const collectionPath = vi.fn(() => path)
    await settleOwnAnalysed({
      list: createOwnAnalysedList(memoryStore()),
      collection: collectionPath,
      key,
    })
    const elsewhere = createOwnAnalysedList(memoryStore())
    elsewhere.add(A, ours('103'))
    await settleOwnAnalysed({ list: elsewhere, collection: collectionPath, key })
    expect(open).not.toHaveBeenCalled()
    expect(readFile).not.toHaveBeenCalled()
    expect(key).not.toHaveBeenCalled()
    expect(elsewhere.has(A, '103')).toBe(true)
  })
})

const WORK_PREFIX = 'surco-own-analysis-wiring-'
let work = ''
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), WORK_PREFIX))
})
// Removes only the folder this suite made under the system's temp folder.
afterAll(() => {
  const at = resolve(work)
  if (dirname(at) === resolve(tmpdir()) && basename(at).startsWith(WORK_PREFIX))
    rmSync(at, { recursive: true, force: true })
})
let fresh = 0
function setup() {
  const dir = join(work, `case-${fresh++}`)
  mkdirSync(dir)
  const root = join(dir, 'own-analysis')
  const [gowan, vacation] = ['Gowan.wav', 'Vacation.wav'].map((name) => {
    const path = join(dir, name)
    writeFileSync(path, name)
    return path
  })
  return { dir, root, gowan, vacation }
}

const RUN: OwnAnalysisRun = {
  files: { dat: new Uint8Array([1]), ext: new Uint8Array([2]), twoEx: new Uint8Array([3]) },
  bpm: 128,
  key: { camelot: '8A', name: 'Am', confidence: 0.9 },
}

function analyser(
  c: { root: string },
  over: Partial<Parameters<typeof analyseAdditions>[0]> & {
    run?: (path: string) => Promise<OwnAnalysisRun | null>
  } = {},
) {
  const run = vi.fn(over.run ?? (async () => RUN))
  const own = createOwnAnalysis({ root: c.root, run })
  const enqueued: AnalysisOp[] = []
  // How many operations were queued each time a write was asked for.
  const applied: number[] = []
  let n = 0
  const deps = {
    enabled: () => true,
    analyse: own.analyse,
    discard: own.discard,
    enqueue: (op: AnalysisOp) => void enqueued.push(op),
    apply: () => void applied.push(enqueued.length),
    collection: () => A,
    list: createOwnAnalysedList(memoryStore()),
    queued: () => [] as QueueOp[],
    waiting: () => [] as QueueOp[],
    writable: vi.fn(async () => true),
    turn: ownAnalysisTurns(),
    newId: () => `op${++n}`,
    ...over,
  }
  return { run, own, enqueued, applied, deps, analyse: analyseAdditions(deps) }
}

// The editor reads a track while the settle at launch may still be reading the collection and
// hashing the DATs: asked then, the list would still name a track rekordbox analysed again.
describe('settlingOwnAnalysed', () => {
  it('answers after a settle in flight, from the list it left', async () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    let open = () => {}
    const gate = new Promise<void>((done) => {
      open = done
    })
    const own = settlingOwnAnalysed(list, async () => {
      await gate
      list.settle(A, [])
    })
    const settled = own.settle()
    const answer = own.has(A, '103')
    open()
    await settled
    expect(await answer).toBe(false)
  })

  it('answers at once with no settle in flight, or with nothing remembered of that collection', async () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    const own = settlingOwnAnalysed(list, () => new Promise(() => {}))
    expect(own.has(A, '103')).toBe(true)
    void own.settle()
    expect(own.has(B, '103')).toBe(false)
  })

  it('answers at once again once the settle is over', async () => {
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    const own = settlingOwnAnalysed(list, async () => {})
    await own.settle()
    expect(own.has(A, '103')).toBe(true)
  })
})

describe('analyseAdditions', () => {
  it('analyses nothing while the setting is off', async () => {
    const c = setup()
    const { run, enqueued, analyse } = analyser(c, { enabled: () => false })
    await analyse([{ path: c.gowan, contentId: '103' }])
    expect(run).not.toHaveBeenCalled()
    expect(enqueued).toEqual([])
    expect(existsSync(c.root)).toBe(false)
  })

  // Each write opens a dated copy of the collection and tells the user: one per track would
  // fill the backups and the screen for what the DJ sees as one add.
  it('asks for one write once the run is over, not one per track', async () => {
    const c = setup()
    const third = join(c.dir, 'Third.wav')
    writeFileSync(third, 'third')
    const { enqueued, applied, analyse } = analyser(c)
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
      { path: third, contentId: '105' },
    ])
    expect(enqueued).toHaveLength(3)
    expect(applied).toEqual([3])
  })

  it('asks for no write when it queued nothing', async () => {
    const c = setup()
    const { applied, analyse } = analyser(c, { run: async () => null })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(applied).toEqual([])
    const off = analyser(c, { enabled: () => false })
    await off.analyse([{ path: c.gowan, contentId: '103' }])
    expect(off.applied).toEqual([])
  })

  it('still asks for the write of what it queued when a later track throws', async () => {
    const c = setup()
    const list = {
      has: (_at: string, contentId: string) => {
        if (contentId === '104') throw new Error('list unreadable')
        return false
      },
    }
    const { enqueued, applied, analyse } = analyser(c, { list })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(enqueued.map((o) => o.contentId)).toEqual(['103'])
    expect(applied).toEqual([1])
  })

  // The additions belong to the collection their batch wrote to: a track's row id means
  // nothing in another one.
  it('stops the run when Surco is pointed at another collection, queueing nothing for the rest', async () => {
    const c = setup()
    let at = A
    const { run, enqueued, applied, analyse } = analyser(c, {
      collection: () => at,
      enqueue: (op) => {
        enqueued.push(op)
        at = B
      },
    })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(enqueued.map((o) => o.contentId)).toEqual(['103'])
    expect(run).toHaveBeenCalledTimes(1)
    expect(applied).toEqual([1])
    expect(entries(c.root)).toHaveLength(1)
  })

  it('queues nothing for a track whose analysis ended after Surco was pointed at another collection', async () => {
    const c = setup()
    let at = A
    const { enqueued, applied, analyse } = analyser(c, {
      collection: () => at,
      run: async () => {
        at = B
        return RUN
      },
    })
    await analyse([{ path: c.gowan, contentId: '103' }])
    expect(enqueued).toEqual([])
    expect(applied).toEqual([])
    expect(entries(c.root)).toEqual([])
  })

  it('takes a run that starts during another after it, one track at a time, each asking for one write', async () => {
    const c = setup()
    let running = 0
    let most = 0
    const { enqueued, applied, analyse } = analyser(c, {
      run: async () => {
        most = Math.max(most, ++running)
        await new Promise((r) => setTimeout(r, 5))
        running--
        return RUN
      },
    })
    const third = join(c.dir, 'Third.wav')
    writeFileSync(third, 'third')
    await Promise.all([
      analyse([
        { path: c.gowan, contentId: '103' },
        { path: c.vacation, contentId: '104' },
      ]),
      analyse([{ path: third, contentId: '105' }]),
    ])
    expect(most).toBe(1)
    expect(enqueued.map((o) => o.contentId)).toEqual(['103', '104', '105'])
    expect(applied).toEqual([2, 3])
  })

  // Each analysis decodes the whole track twice in the app's own process: two at once would
  // double the memory and take the cores the DJ's playback needs.
  it('queues the analysis of each track it added, one at a time', async () => {
    const c = setup()
    const started: string[] = []
    const finish: (() => void)[] = []
    const { enqueued, analyse } = analyser(c, {
      run: (path) =>
        new Promise((done) => {
          started.push(path)
          finish.push(() => done(RUN))
        }),
    })
    const first = analyse([{ path: c.gowan, contentId: '103' }])
    const second = analyse([{ path: c.vacation, contentId: '104' }])
    await vi.waitFor(() => expect(started).toEqual([c.gowan]))
    await new Promise((r) => setTimeout(r, 20))
    expect(started).toEqual([c.gowan])
    finish[0]()
    await first
    await vi.waitFor(() => expect(started).toEqual([c.gowan, c.vacation]))
    finish[1]()
    await second
    const st = statSync(c.gowan)
    expect(enqueued).toEqual([
      {
        id: 'op1',
        kind: 'analysis',
        contentId: '103',
        path: c.gowan,
        label: 'Gowan',
        size: st.size,
        mtimeMs: st.mtimeMs,
        bpm: 128,
        key: { camelot: '8A', name: 'Am' },
        dir: expect.stringContaining(c.root),
      },
      expect.objectContaining({ id: 'op2', contentId: '104', path: c.vacation }),
    ])
    for (const op of enqueued)
      expect(entries(op.dir)).toEqual(['ANLZ0000.2EX', 'ANLZ0000.DAT', 'ANLZ0000.EXT'])
  })

  it('analyses the tracks of one write one after the other too', async () => {
    const c = setup()
    let running = 0
    let most = 0
    const { enqueued, analyse } = analyser(c, {
      run: async () => {
        most = Math.max(most, ++running)
        await new Promise((r) => setTimeout(r, 5))
        running--
        return RUN
      },
    })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(most).toBe(1)
    expect(enqueued.map((o) => o.contentId)).toEqual(['103', '104'])
  })

  it('queues nothing for a track it is not sure of', async () => {
    const c = setup()
    const { run, enqueued, analyse } = analyser(c, { run: async () => null })
    await analyse([{ path: c.gowan, contentId: '103' }])
    expect(run).toHaveBeenCalledTimes(1)
    expect(enqueued).toEqual([])
    expect(entries(c.root)).toEqual([])
  })

  // Turning the setting off must stop what is still to come, not only the next write's tracks.
  it('reads the setting before each track, so turning it off stops the rest', async () => {
    const c = setup()
    let on = true
    const { run, enqueued, analyse } = analyser(c, {
      enabled: () => on,
      run: async () => {
        on = false
        return RUN
      },
    })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(run).toHaveBeenCalledTimes(1)
    expect(enqueued).toEqual([])
    expect(entries(c.root)).toEqual([])
  })

  it('analyses a track once: not one it already analysed, nor one whose analysis waits in the queue', async () => {
    const c = setup()
    const list = createOwnAnalysedList(memoryStore())
    list.add(A, ours('103'))
    list.add(B, ours('104'))
    const waiting = { kind: 'analysis', contentId: '104' } as AnalysisOp
    const { run, enqueued, analyse } = analyser(c, { list, waiting: () => [waiting] })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(run).not.toHaveBeenCalled()
    expect(enqueued).toEqual([])
  })

  // The same id in another collection is another track.
  it('analyses a track whose id only another collection’s list or queue names', async () => {
    const c = setup()
    const list = createOwnAnalysedList(memoryStore())
    list.add(B, ours('103'))
    const elsewhere = { kind: 'analysis', contentId: '103' } as AnalysisOp
    const { enqueued, analyse } = analyser(c, { list, queued: () => [elsewhere] })
    await analyse([{ path: c.gowan, contentId: '103' }])
    expect(enqueued.map((o) => o.contentId)).toEqual(['103'])
  })

  // Something outside Surco removed a file from a finished folder: the folder is not trusted,
  // and the track is left to rekordbox instead of being tried again and again.
  it('discards a folder left incomplete and goes on with the next track', async () => {
    const c = setup()
    const first = analyser(c)
    await first.analyse([{ path: c.gowan, contentId: '103' }])
    const cut = first.enqueued[0].dir
    rmSync(join(cut, 'ANLZ0000.EXT'))
    const { run, enqueued, analyse } = analyser(c)
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(run).toHaveBeenCalledTimes(2)
    expect(existsSync(cut)).toBe(false)
    expect(enqueued.map((o) => o.contentId)).toEqual(['104'])
  })

  it('discards the folder when the analysis cannot be queued', async () => {
    const c = setup()
    const { analyse } = analyser(c, {
      enqueue: () => {
        throw new Error('disk full')
      },
    })
    await analyse([{ path: c.gowan, contentId: '103' }])
    expect(entries(c.root)).toEqual([])
  })

  // rekordbox 7 on macOS is the only one seen taking an analysis it did not write; anywhere else
  // the write refuses it, so analysing would only spend minutes of decoding for nothing.
  it('analyses nothing for a collection whose write would refuse it, asking once per run', async () => {
    const c = setup()
    const writable = vi.fn(async () => false)
    const { run, enqueued, applied, analyse } = analyser(c, { writable })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(writable).toHaveBeenCalledTimes(1)
    expect(writable).toHaveBeenCalledWith(A)
    expect(run).not.toHaveBeenCalled()
    expect(enqueued).toEqual([])
    expect(applied).toEqual([])
  })

  it('asks whether the collection takes an analysis once per run, not per track', async () => {
    const c = setup()
    const { deps, enqueued, analyse } = analyser(c)
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(enqueued).toHaveLength(2)
    expect(deps.writable).toHaveBeenCalledTimes(1)
  })

  // The analysis thread holds hundreds of megabytes while it works; once nothing more is to be
  // analysed it is ended, and the next run starts another.
  it('ends the analysis thread once a run that analysed is over, and not for one that analysed nothing', async () => {
    const c = setup()
    const rested = vi.fn()
    const { analyse } = analyser(c, { rested })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(rested).toHaveBeenCalledTimes(1)
    const off = analyser(c, { rested, enabled: () => false })
    await off.analyse([{ path: c.gowan, contentId: '103' }])
    expect(rested).toHaveBeenCalledTimes(1)
  })

  it('goes on with the next track when one fails', async () => {
    const c = setup()
    const { enqueued, analyse } = analyser(c, {
      run: async (path) => {
        if (path === c.gowan) throw new Error('decode failed')
        return RUN
      },
    })
    await analyse([
      { path: c.gowan, contentId: '103' },
      { path: c.vacation, contentId: '104' },
    ])
    expect(enqueued.map((o) => o.contentId)).toEqual(['104'])
  })
})

describe('ownAnalysisRunner', () => {
  const runner = (over: Partial<Parameters<typeof ownAnalysisRunner>[0]> = {}) => {
    const order: string[] = []
    const deps = {
      ffmpegPath: '/bin/ffmpeg',
      properties: vi.fn(async () => ({ sampleRateHz: 96000, codec: 'flac' })),
      duration: vi.fn(async (): Promise<number | null> => 300.5),
      shift: vi.fn(async () => 26),
      limit: vi.fn(async (task: () => Promise<OwnAnalysisRun | null>) => {
        order.push('slot')
        return task()
      }),
      work: vi.fn(async (_job: OwnAnalysisJob) => {
        order.push('work')
        return RUN
      }),
      ...over,
    }
    return { deps, order, run: ownAnalysisRunner(deps) }
  }

  it('analyses at the file’s own rate on rekordbox’s timeline over the track’s real length, in a slot of the analyses', async () => {
    const { deps, order, run } = runner()
    expect(await run('/m/a.flac')).toBe(RUN)
    expect(deps.shift).toHaveBeenCalledWith('/m/a.flac', 96000)
    expect(deps.work).toHaveBeenCalledWith({
      input: '/m/a.flac',
      ffmpegPath: '/bin/ffmpeg',
      sampleRate: 96000,
      codec: 'flac',
      shiftMs: 26,
      durationMs: 300500,
    })
    expect(order).toEqual(['slot', 'work'])
  })

  // The 20-minute cap on a decode is measured on this length: without it a two-hour mix would
  // be decoded whole.
  it('leaves a track of unknown length to rekordbox', async () => {
    for (const duration of [null, 0, Number.NaN]) {
      const { deps, run } = runner({ duration: vi.fn(async () => duration) })
      expect(await run('/m/a.flac')).toBeNull()
      expect(deps.work).not.toHaveBeenCalled()
    }
    const { deps, run } = runner({
      properties: vi.fn(async () => ({ sampleRateHz: 0, codec: '' })),
    })
    expect(await run('/m/a.flac')).toBeNull()
    expect(deps.work).not.toHaveBeenCalled()
  })
})

describe('withOwnAnalyses', () => {
  const DATA_PATH = '/PIONEER/USBANLZ/a1b/2c3d4/ANLZ0000.DAT'

  async function folders(c: { root: string }, names: string[]) {
    for (const name of names) {
      mkdirSync(join(c.root, name), { recursive: true })
      writeFileSync(join(c.root, name, 'ANLZ0000.DAT'), name)
    }
  }

  const analysis = (id: string, contentId: string, dir: string): AnalysisOp => ({
    id,
    kind: 'analysis',
    contentId,
    path: `/m/${contentId}.wav`,
    label: contentId,
    size: 1,
    mtimeMs: 1,
    bpm: 128,
    key: null,
    dir,
  })

  // The writer says where each analysis it wrote lives, as the row holds it.
  const written = (o: QueueOp) =>
    o.kind === 'analysis'
      ? { id: o.id, applied: true, notices: [], analysisPath: DATA_PATH }
      : { id: o.id, applied: true, notices: [] }

  async function wrapped(
    over: {
      result?: (ops: QueueOp[], stillQueued: (id: string) => boolean) => BatchResult
      enabled?: () => boolean
      queued?: () => QueueOp[]
      discard?: (analysis: { dir: string }) => Promise<void>
    } = {},
  ) {
    const c = setup()
    const path = await collection({ '103': DATA_PATH })
    const list = createOwnAnalysedList(memoryStore())
    const own = createOwnAnalysis({ root: c.root, run: async () => null })
    const seen: boolean[] = []
    const apply = vi.fn<QueueDeps['applyBatch']>(async (_at, ops, _closed, stillQueued) => {
      seen.push(list.has(path, '103'))
      return over.result
        ? over.result(ops, stillQueued)
        : { ok: true, wrote: true, outcomes: ops.map(written) }
    })
    const batch = withOwnAnalyses(apply, {
      enabled: over.enabled ?? (() => true),
      list,
      queued: over.queued ?? (() => []),
      discard: over.discard ?? own.discard,
      turn: ownAnalysisTurns(),
    })
    return { c, path, list, apply, batch, seen, own }
  }

  // Remembered from what the write itself says, before its result is returned and before the
  // folder goes: reading the collection again could find it locked, or Surco could quit first,
  // and the track would be lost from the list with its folder gone.
  it('remembers the track before the batch returns and before its folder goes, without opening the collection', async () => {
    const atDiscard: boolean[] = []
    let discard: (a: { dir: string }) => Promise<void> = async () => {}
    const { c, path, list, batch } = await wrapped({
      discard: async (a) => {
        atDiscard.push(list.has(path, '103'))
        await discard(a)
      },
    })
    discard = createOwnAnalysis({ root: c.root, run: async () => null }).discard
    await folders(c, ['abc'])
    const open = vi.mocked(openRekordboxDb)
    open.mockClear()
    await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc'))],
      async () => true,
      () => true,
    )
    expect(list.all(path)).toEqual([
      { contentId: '103', analysisPath: DATA_PATH, datHash: hashOf('abc'), datSize: 3 },
    ])
    await vi.waitFor(() => expect(entries(c.root)).toEqual([]))
    expect(atDiscard).toEqual([true])
    expect(open).not.toHaveBeenCalled()
  })

  it('remembers the others when one analysis file Surco wrote cannot be read, and logs that one', async () => {
    const warn = vi.spyOn(log, 'warn')
    const { c, path, list, batch } = await wrapped()
    await folders(c, ['abc'])
    mkdirSync(join(c.root, 'def'))
    await batch(
      path,
      [analysis('a', '104', join(c.root, 'def')), analysis('b', '103', join(c.root, 'abc'))],
      async () => true,
      () => true,
    )
    expect(list.all(path).map((e) => e.contentId)).toEqual(['103'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('own analysis of 104 not remembered'))
    warn.mockRestore()
  })

  // While the batch writes, an analysis of the same file may be queued again: its folder is the
  // same one and must stay.
  it('keeps a folder an analysis queued while the batch wrote still needs', async () => {
    const queued: QueueOp[] = []
    const { c, path, list, batch } = await wrapped({
      queued: () => queued,
      result: (ops) => {
        queued.push(analysis('b', '901', join(c.root, 'abc')))
        return { ok: true, wrote: true, outcomes: ops.map(written) }
      },
    })
    await folders(c, ['abc'])
    await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc'))],
      async () => true,
      () => true,
    )
    expect(list.has(path, '103')).toBe(true)
    await new Promise((r) => setTimeout(r, 50))
    expect(entries(c.root)).toEqual(['abc'])
  })

  it('remembers a track only once its analysis was written, with the path rekordbox got', async () => {
    const { c, path, list, batch, seen } = await wrapped()
    await folders(c, ['abc'])
    const ops = [analysis('a', '103', join(c.root, 'abc'))]
    await batch(
      path,
      ops,
      async () => true,
      () => true,
    )
    expect(seen).toEqual([false])
    await vi.waitFor(() =>
      expect(list.all(path)).toEqual([
        { contentId: '103', analysisPath: DATA_PATH, datHash: hashOf('abc'), datSize: 3 },
      ]),
    )
  })

  // The fingerprint is of the bytes Surco wrote: by the time the batch is over, rekordbox may
  // already be analysing the track again, and that file is not Surco's to vouch for.
  it('fingerprints the analysis file Surco wrote, not what the analysis path holds afterwards', async () => {
    const { c, path, list, batch } = await wrapped()
    writeDat(path, DATA_PATH, 'rekordbox analysed it again')
    await folders(c, ['abc'])
    await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc'))],
      async () => true,
      () => true,
    )
    await vi.waitFor(() => expect(list.has(path, '103')).toBe(true))
    expect(list.all(path)[0].datHash).toBe(hashOf('abc'))
  })

  it('discards the folder once its analysis is written, dropped or refused, and remembers none that was not written', async () => {
    const { c, path, list, batch } = await wrapped({
      result: (ops) => ({
        ok: true,
        wrote: true,
        outcomes: ops.map((o) =>
          o.id === 'a'
            ? written(o)
            : { id: o.id, applied: false, reason: 'stale' as const, notices: [] },
        ),
      }),
    })
    await folders(c, ['abc', 'def', 'ghi'])
    await batch(
      path,
      [
        analysis('a', '103', join(c.root, 'abc')),
        analysis('b', '104', join(c.root, 'def')),
        analysis('c', '105', join(c.root, 'ghi')),
      ],
      async () => true,
      (id) => id !== 'c',
    )
    await vi.waitFor(() => expect(entries(c.root)).toEqual([]))
    expect(list.all(path).map((e) => e.contentId)).toEqual(['103'])
  })

  // A batch that did not go through leaves every operation queued for the next one.
  it('keeps the folders and remembers nothing when the batch did not go through', async () => {
    const { c, path, list, batch } = await wrapped({
      result: () => ({ ok: false, reason: 'rekordbox-running' }),
    })
    await folders(c, ['abc'])
    await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc'))],
      async () => true,
      () => true,
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(entries(c.root)).toEqual(['abc'])
    expect(list.all(path)).toEqual([])
  })

  // A big batch goes in several writes: when a later one fails, what the earlier ones wrote is
  // out of the queue and in the collection, Surco's own as if the batch had gone through.
  it('remembers what the earlier writes of a failed batch put in, and keeps the rest queued', async () => {
    const { c, path, list, batch } = await wrapped({
      result: (ops) => ({ ok: false, reason: 'write-failed', written: [written(ops[0])] }),
    })
    await folders(c, ['abc', 'def'])
    await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc')), analysis('b', '104', join(c.root, 'def'))],
      async () => true,
      () => true,
    )
    expect(list.all(path).map((e) => e.contentId)).toEqual(['103'])
    await vi.waitFor(() => expect(entries(c.root)).toEqual(['def']))
  })

  it('keeps a folder another queued analysis still needs', async () => {
    const dir = { at: '' }
    const { c, path, batch } = await wrapped({
      queued: () => [analysis('a', '103', dir.at), analysis('b', '901', dir.at)],
    })
    dir.at = join(c.root, 'abc')
    await folders(c, ['abc'])
    await batch(
      path,
      [analysis('a', '103', dir.at)],
      async () => true,
      () => true,
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(entries(c.root)).toEqual(['abc'])
  })

  // The switch is read when the batch writes, not when the analysis was queued: once it is off,
  // nothing more of Surco's analysis reaches rekordbox, and the rest of the batch goes as it
  // would without them.
  it('writes no queued analysis once the setting is off, discards its folder and applies the rest without it', async () => {
    const given: string[][] = []
    const { c, path, list, batch } = await wrapped({
      enabled: () => false,
      result: (ops) => {
        given.push(ops.map((o) => o.id))
        return {
          ok: true,
          wrote: true,
          outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
        }
      },
    })
    await folders(c, ['abc'])
    const comment: QueueOp = {
      id: 'k',
      kind: 'comment',
      contentId: '104',
      path: '/m/104.wav',
      label: '104',
      count: '8',
      mode: 'prepend',
    }
    const result = await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc')), comment],
      async () => true,
      () => true,
    )
    expect(given).toEqual([['k']])
    expect(result).toEqual({
      ok: true,
      wrote: true,
      outcomes: [
        { id: 'a', applied: false, reason: 'cancelled', notices: [] },
        { id: 'k', applied: true, notices: [] },
      ],
    })
    await vi.waitFor(() => expect(entries(c.root)).toEqual([]))
    expect(list.all(path)).toEqual([])
  })

  // Closing rekordbox, the checkpoint and the dated copy are for a batch that writes; one left
  // with nothing once its analyses are cancelled must not ask for any of them.
  it('leaves the collection alone when the setting is off and the batch holds only analyses', async () => {
    const { c, path, list, apply, batch } = await wrapped({ enabled: () => false })
    await folders(c, ['abc', 'def'])
    const ensureClosed = vi.fn(async () => true)
    const result = await batch(
      path,
      [analysis('a', '103', join(c.root, 'abc')), analysis('b', '104', join(c.root, 'def'))],
      ensureClosed,
      () => true,
    )
    expect(apply).not.toHaveBeenCalled()
    expect(ensureClosed).not.toHaveBeenCalled()
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [
        { id: 'a', applied: false, reason: 'cancelled', notices: [] },
        { id: 'b', applied: false, reason: 'cancelled', notices: [] },
      ],
    })
    await vi.waitFor(() => expect(entries(c.root)).toEqual([]))
    expect(list.all(path)).toEqual([])
  })

  it('leaves a batch without analyses as it is', async () => {
    const { path, apply, batch } = await wrapped()
    const stillQueued = () => true
    await batch(path, [], async () => true, stillQueued)
    expect(apply.mock.calls[0][3]).toBe(stillQueued)
  })

  const cuesOn = (id: string, contentId: string, grid: boolean): CuesOp => ({
    id,
    kind: 'cues',
    contentId,
    path: `/m/${contentId}.wav`,
    label: contentId,
    wanted: [],
    fingerprint: 'f0',
    ...(grid && { grid: { bpm: 128, anchorMs: 0 }, gridFingerprint: 'g0' }),
  })

  // From a grid the DJ saves the DAT is the DJ's, and its 1 is no longer Surco's guess. The
  // editor reads the track again as soon as the batch returns, so the list cannot wait for the
  // next settle, which only comes when rekordbox closes or Surco starts.
  it('forgets a track whose grid the batch wrote, before it returns, and keeps one whose cues alone it wrote', async () => {
    const { path, list, batch } = await wrapped()
    list.add(path, ours('103'))
    list.add(path, ours('104'))
    await batch(
      path,
      [cuesOn('a', '103', true), cuesOn('b', '104', false)],
      async () => true,
      () => true,
    )
    expect(list.all(path).map((e) => e.contentId)).toEqual(['104'])
  })

  it('forgets a track whose grid an earlier write of a failed batch put in', async () => {
    const { path, list, batch } = await wrapped({
      result: (ops) => ({ ok: false, reason: 'write-failed', written: [written(ops[0])] }),
    })
    list.add(path, ours('103'))
    list.add(path, ours('104'))
    await batch(
      path,
      [cuesOn('a', '103', true), cuesOn('b', '104', true)],
      async () => true,
      () => true,
    )
    expect(list.all(path).map((e) => e.contentId)).toEqual(['104'])
  })

  it('keeps a track whose grid write was refused, since its DAT is still the one Surco wrote', async () => {
    const { path, list, batch } = await wrapped({
      result: (ops) => ({
        ok: true,
        wrote: false,
        outcomes: ops.map((o) => ({
          id: o.id,
          applied: false,
          reason: 'stale' as const,
          notices: [],
        })),
      }),
    })
    list.add(path, ours('103'))
    await batch(
      path,
      [cuesOn('a', '103', true)],
      async () => true,
      () => true,
    )
    expect(list.has(path, '103')).toBe(true)
  })
})

// What makes a folder of Surco's own analyses and what removes one take turns on one chain: a
// removal decided from a snapshot of the queue, then made after an await, could otherwise take a
// folder an analysis of the same file had just found complete and was about to queue.
describe('one turn for making and removing the folders', () => {
  it('never removes a folder an analysis found complete and queued while the removal waited', async () => {
    const c = setup()
    const turn = ownAnalysisTurns()
    const first = analyser(c, { turn })
    await first.analyse([{ path: c.gowan, contentId: '103' }])
    const written = first.enqueued[0]
    const queued: QueueOp[] = []
    let open = (): void => {}
    const gate = new Promise<void>((done) => {
      open = done
    })
    const removals: Promise<void>[] = []
    const batch = withOwnAnalyses(
      async (_at, ops) => ({
        ok: true,
        wrote: true,
        outcomes: ops.map((o) => ({ id: o.id, applied: false, reason: 'stale', notices: [] })),
      }),
      {
        enabled: () => true,
        list: createOwnAnalysedList(memoryStore()),
        queued: () => queued,
        discard: (a) => {
          const removal = gate.then(() => first.own.discard(a))
          removals.push(removal)
          return removal
        },
        turn,
      },
    )
    await batch(
      A,
      [written],
      async () => true,
      () => true,
    )
    const again = analyser(c, {
      turn,
      queued: () => queued,
      enqueue: (op) => void queued.push(op),
    })
    const running = again.analyse([{ path: c.gowan, contentId: '901' }])
    await new Promise((r) => setTimeout(r, 30))
    open()
    await running
    await Promise.all(removals)
    expect(queued.map((o) => (o as AnalysisOp).contentId)).toEqual(['901'])
    expect(entries((queued[0] as AnalysisOp).dir)).toEqual([
      'ANLZ0000.2EX',
      'ANLZ0000.DAT',
      'ANLZ0000.EXT',
    ])
  })
})

describe('discardAnalyses', () => {
  it('discards the folders of the analyses a discarded queue dropped, but not one still queued', async () => {
    const c = setup()
    mkdirSync(join(c.root, 'abc'), { recursive: true })
    mkdirSync(join(c.root, 'def'), { recursive: true })
    const own = createOwnAnalysis({ root: c.root, run: async () => null })
    const op = (dir: string) => ({ kind: 'analysis', contentId: '1', dir }) as AnalysisOp
    await discardAnalyses([op(join(c.root, 'abc')), op(join(c.root, 'def'))], {
      queued: () => [op(join(c.root, 'def'))],
      discard: own.discard,
      turn: ownAnalysisTurns(),
    })
    expect(entries(c.root)).toEqual(['def'])
  })
})

describe('sweepOwnAnalysis', () => {
  const needing = (dir: string) => ({ kind: 'analysis', contentId: '1', dir }) as AnalysisOp

  it('does nothing when Surco never analysed anything', async () => {
    const c = setup()
    await sweepOwnAnalysis(c.root, [])
    expect(existsSync(c.root)).toBe(false)
  })

  it('removes the half-written folders and the analyses no queued operation needs, and keeps the rest', async () => {
    const c = setup()
    for (const name of ['abc', 'def', '.abc.1234.partial'])
      mkdirSync(join(c.root, name, 'inner'), { recursive: true })
    writeFileSync(join(c.root, 'notes.txt'), 'not an analysis')
    await sweepOwnAnalysis(c.root, [needing(join(c.root, 'abc')), { kind: 'comment' } as QueueOp])
    expect(entries(c.root)).toEqual(['abc', 'notes.txt'])
    expect(entries(join(c.root, 'abc'))).toEqual(['inner'])
  })

  // A link in the folder may point anywhere, a home folder included: the link goes, never what
  // it points to.
  it('unlinks a link in its folder without following it', async () => {
    const c = setup()
    const outside = join(c.dir, 'outside')
    mkdirSync(join(outside, 'keep'), { recursive: true })
    writeFileSync(join(outside, 'keep', 'file'), 'mine')
    mkdirSync(c.root)
    symlinkSync(outside, join(c.root, 'abc'))
    symlinkSync(join(outside, 'keep', 'file'), join(c.root, 'def'))
    await sweepOwnAnalysis(c.root, [])
    expect(entries(c.root)).toEqual([])
    expect(readFileSync(join(outside, 'keep', 'file'), 'utf8')).toBe('mine')
  })

  it('touches nothing beside its own folder, even when a queued operation names a path outside it', async () => {
    const c = setup()
    mkdirSync(join(c.root, 'abc'), { recursive: true })
    mkdirSync(join(c.dir, 'beside'))
    await sweepOwnAnalysis(c.root, [needing(join(c.dir, 'beside'))])
    expect(entries(c.root)).toEqual([])
    expect(existsSync(join(c.dir, 'beside'))).toBe(true)
    expect(existsSync(c.gowan)).toBe(true)
  })
})

describe('an add applied with the setting off', () => {
  // The switch is hidden and off: Surco must behave exactly as before it existed.
  it('starts no analysis, writes no file and queues nothing', async () => {
    const c = setup()
    const store = { read: vi.fn(() => null), write: vi.fn(), setAside: vi.fn() }
    const list = createOwnAnalysedList(store)
    const run = vi.fn(async () => RUN)
    const apply = vi.fn()
    const own = createOwnAnalysis({ root: c.root, run })
    const queue = createRekordboxQueue({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => '/c/master.db',
      applyBatch: withOwnAnalyses(
        async (_at, ops) => ({
          ok: true,
          wrote: true,
          outcomes: ops.map((o) => ({
            id: o.id,
            applied: true,
            added: true as const,
            contentId: '901',
            notices: [],
          })),
        }),
        {
          enabled: () => false,
          list,
          queued: () => [],
          discard: own.discard,
          turn: ownAnalysisTurns(),
        },
      ),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    const writable = vi.fn(async () => true)
    const analyse = analyseAdditions({
      enabled: () => false,
      analyse: own.analyse,
      discard: own.discard,
      enqueue: (op) => queue.enqueue([op]),
      apply,
      collection: () => '/c/master.db',
      list,
      queued: () => queue.everyQueuedOp(),
      waiting: () => queue.queuedOps(),
      writable,
      turn: ownAnalysisTurns(),
    })
    queue.enqueue([
      {
        id: 't',
        kind: 'track',
        path: c.gowan,
        label: 'Gowan',
        facts: null,
        wanted: [],
        known: [],
        stamps: {},
        add: true,
      },
    ])
    const result = await queue.apply(async () => true)
    expect(settledAdditions('rekordbox', result)).toEqual([{ path: c.gowan, contentId: '901' }])
    await analyse(settledAdditions('rekordbox', result))
    await sweepOwnAnalysis(c.root, queue.everyQueuedOp())
    expect(run).not.toHaveBeenCalled()
    expect(existsSync(c.root)).toBe(false)
    expect(queue.isEmpty()).toBe(true)
    expect(store.write).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    expect(writable).not.toHaveBeenCalled()
  })
})

describe('own analysis in the main process', () => {
  const source = readFileSync(join(__dirname, 'index.ts'), 'utf-8')

  it('analyses the tracks of every settled rekordbox write, after the waiting list took them', () => {
    expect(source).toMatch(
      /noteSettled\(program, done, awaiting, rekordboxQueueWatch\)\s+void analyseRekordboxAdditions\(settledAdditions\(program, done\)\)/,
    )
  })

  it('reads the switch from the settings each time, when a track is analysed and when a batch writes', () => {
    expect(source).toMatch(
      /analyseAdditions\(\{\s+enabled: \(\) => getSettings\(\)\.rekordboxOwnAnalysis,/,
    )
    expect(source).toMatch(
      /\{\s+enabled: \(\) => getSettings\(\)\.rekordboxOwnAnalysis,\s+list: ownAnalysed,\s+\.\.\.ownAnalysisFolders,/,
    )
    expect(source.match(/getSettings\(\)\.rekordboxOwnAnalysis/g)).toHaveLength(2)
  })

  it('asks for one quiet write per run of additions', () => {
    expect(source).toMatch(/apply: \(\) => applyRekordboxQueueQuietly\(\),/)
    expect(source).toMatch(/enqueue: \(op\) => rekordboxQueue\.enqueue\(\[op\]\),/)
  })

  it('hands every rekordbox batch through withOwnAnalyses', () => {
    expect(source).toMatch(
      /applyBatch: withOwnAnalyses\(\s*\(collectionPath, ops, ensureClosed, stillQueued\) =>\s+applyRekordboxBatch\(/,
    )
  })

  // A restored copy may no longer hold the tracks Surco analysed, or holds them as they were
  // before: rekordbox is closed then, so nothing else would read them again, and the editor
  // would still take their grids for Surco's own.
  it('settles the list once a rekordbox copy is restored, as the waiting list is', () => {
    expect(source).toMatch(
      /onRestored: \(\) => \{\s+void awaiting\.settle\(\)\s+void settleOwnRekordboxAnalysed\(\)\s+\},/,
    )
  })

  it('settles the list where the waiting list is settled, at close and at launch', () => {
    expect(source).toMatch(/void awaiting\.settle\(\)\s+void settleOwnRekordboxAnalysed\(\)/)
    expect(source).toMatch(
      /if \(closed\) void awaiting\.settle\(\)\s+const settled = closed \? settleOwnRekordboxAnalysed\(\) : undefined/,
    )
  })

  // The marking asks the list which tracks Surco analysed itself: started together, it would
  // read whatever the list held before rekordbox's own analyses took tracks out of it.
  it('marks rekordbox’s new tracks only once the list is settled, at close and at launch', () => {
    expect(source).toMatch(
      /void settleOwnRekordboxAnalysed\(\)\.finally\(\(\) => autoMarker\.mark\('rekordbox'\)\)/,
    )
    expect(source).toMatch(/rekordboxQueueWatch\.poke\(\)\s+await settled\s+\}/)
    expect(source).toMatch(
      /void adjustProvisionalCuesOnLaunch\(\)\.finally\(\(\) => autoMarker\.mark\('rekordbox'\)\)/,
    )
    expect(source.match(/autoMarker\.mark\('rekordbox'\)/g)).toHaveLength(2)
  })

  // The shared pool serves the selected track's BPM and key, the cue editor's waveforms and a
  // conversion's tags; an analysis holds a thread for minutes.
  it('runs the analysis on its own thread, never in the shared pool, and ends it after each run', () => {
    expect(source).toMatch(/work: ownAnalysisInThread,/)
    expect(source).not.toMatch(/type: 'ownAnalysis'/)
    expect(source).toMatch(/rested: releaseOwnAnalysisThread,/)
  })

  it('asks the collection whether it takes an analysis, on the collection thread', () => {
    expect(source).toMatch(
      /writable: async \(at\) => readRekordbox\(at, await keyOf\(at\), 'rekordbox7', undefined\),/,
    )
  })

  it('takes the runs of additions and the releases of folders in turns of one chain', () => {
    expect(source).toMatch(/discard: ownAnalysis\.discard,\s+turn: ownAnalysisTurns\(\),\s+\}/)
    expect(source).toMatch(/queued: ownAnalysisFolders\.queued,\s+turn: ownAnalysisFolders\.turn,/)
    expect(source.match(/ownAnalysisTurns\(\)/g)).toHaveLength(1)
  })

  it('discards the folders of a discarded rekordbox queue', () => {
    expect(source).toMatch(/if \(program === 'rekordbox'\) void discardAnalyses\(ops, /)
  })
})
