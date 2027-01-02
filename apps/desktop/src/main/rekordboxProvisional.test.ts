import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TrackCueRow } from '../shared/types'
import { anlzFile, pqtzSection } from './anlzFixture'
import { openRekordboxDb } from './rekordboxDb'
import { repointTracks } from './rekordboxLibrary'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import {
  adjustmentOps,
  adjustProvisional,
  createProvisionalList,
  onRekordboxGrid,
  type ProvisionalEntry,
} from './rekordboxProvisional'
import type { QueueStore, RekordboxQueue } from './rekordboxQueue'
import { rekordboxRepointFor } from './rekordboxRepointFor'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const BEATS = Array.from({ length: 800 }, (_, i) => i * 500)
const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'

const row = (id: string, ms: number, kind: number, color: number | null = null): TrackCueRow => ({
  id,
  ms,
  kind,
  color,
})

describe('onRekordboxGrid', () => {
  it('moves each cue onto the nearest rekordbox beat, keeping its id so rekordbox updates it in place', () => {
    const out = onRekordboxGrid([row('a', 64_012, 0), row('b', 32_000 - 7, 1, 42)], BEATS)
    expect(out.wanted).toEqual([
      { id: 'a', ms: 64_000, kind: 0, color: null },
      { id: 'b', ms: 32_000, kind: 1, color: 42 },
    ])
    expect(out.moved).toBe(2)
    expect(out.maxMs).toBe(12)
  })

  it("leaves a cue more than a quarter beat from rekordbox's grid where it is, since Surco cannot tell which beat it meant", () => {
    const out = onRekordboxGrid([row('a', 64_250, 0), row('b', 32_003, 1, 42)], BEATS)
    expect(out.wanted[0]).toEqual({ id: 'a', ms: 64_250, kind: 0, color: null })
    expect(out.unfit).toBe(1)
    expect(out.moved).toBe(1)
  })

  it('never moves a loop, which Surco does not edit', () => {
    const loop = { ...row('l', 64_010, 0), loop: true }
    const out = onRekordboxGrid([loop], BEATS)
    expect(out.wanted).toEqual([{ id: 'l', ms: 64_010, kind: 0, color: null }])
    expect(out.moved).toBe(0)
  })

  it('counts a cue already on the beat as in place', () => {
    expect(onRekordboxGrid([row('a', 64_000, 0)], BEATS).moved).toBe(0)
  })
})

const entry = (over: Partial<ProvisionalEntry> = {}): ProvisionalEntry => ({
  contentId: '103',
  label: 'Gowan',
  wanted: [
    { ms: 64_012, kind: 0, color: null },
    { ms: 32_012, kind: 1, color: 42 },
  ],
  ...over,
})

async function collection(analysed: boolean, cues = entry().wanted): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-provisional-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '103' && analysed ? { ...c, AnalysisDataPath: ANLZ } : c,
    ),
    cueRows: cues.map((c, i) => ({
      ID: `q${i}`,
      ContentID: '103',
      InMsec: c.ms,
      Kind: c.kind,
      ColorTableIndex: c.color,
    })),
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
  return path
}

function opsFor(path: string, entries: ProvisionalEntry[]) {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return adjustmentOps(db, join(path, '..', 'share'), entries, () => 'op')
  } finally {
    db.close()
  }
}

describe('adjustmentOps', () => {
  it("queues the cues moved onto rekordbox's grid once rekordbox has analysed the track, and says how far they moved", async () => {
    const path = await collection(true)
    const { ops, settled } = opsFor(path, [entry()])
    expect(settled).toEqual(['103'])
    expect(ops).toHaveLength(1)
    expect(ops[0].wanted?.map((c) => c.ms).sort((a, b) => a - b)).toEqual([32_000, 64_000])
    expect(ops[0].notices).toEqual([{ code: 'cues-adjusted', track: 'Gowan', moved: 2, maxMs: 12 }])
  })

  it('waits for a track rekordbox has not analysed yet', async () => {
    const path = await collection(false)
    expect(opsFor(path, [entry()])).toEqual({ ops: [], settled: [] })
  })

  it('lets rekordbox win when the cues were changed there, and stops watching the track', async () => {
    const path = await collection(true, [{ ms: 70_010, kind: 0, color: null }])
    expect(opsFor(path, [entry()])).toEqual({ ops: [], settled: ['103'] })
  })

  it('stops watching a track the collection no longer holds', async () => {
    const path = await collection(true)
    expect(opsFor(path, [entry({ contentId: '999' })])).toEqual({ ops: [], settled: ['999'] })
  })

  it('says which cues it left alone even when nothing else needed moving, and where the first one sits so the notice can take the DJ to it', async () => {
    const far = [{ ms: 64_250, kind: 0, color: null }]
    const path = await collection(true, far)
    const { ops } = opsFor(path, [entry({ wanted: far })])
    expect(ops[0].notices).toEqual([
      { code: 'cues-unfit', track: 'Gowan', count: 1, contentId: '103', ms: 64_250 },
    ])
  })

  it("settles a track whose cues already sit on rekordbox's beats without queuing anything", async () => {
    const exact = [{ ms: 64_000, kind: 0, color: null }]
    const path = await collection(true, exact)
    expect(opsFor(path, [entry({ wanted: exact })])).toEqual({ ops: [], settled: ['103'] })
  })
})

function memoryStore(): QueueStore & { text: string | null } {
  const store = {
    text: null as string | null,
    read: () => store.text,
    write: (t: string) => {
      store.text = t
    },
    setAside: () => {
      store.text = null
    },
  }
  return store
}

describe('createProvisionalList', () => {
  it('keeps the tracks waiting across a restart of Surco', () => {
    const store = memoryStore()
    createProvisionalList(store).add(entry())
    expect(createProvisionalList(store).all()).toEqual([entry()])
  })

  it('keeps one entry per track, the last set saved', () => {
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    list.add(entry({ wanted: [] }))
    expect(list.all()).toEqual([entry({ wanted: [] })])
  })

  it('forgets the tracks it settled', () => {
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    list.add(entry({ contentId: '104' }))
    list.settle(['103'])
    expect(list.all().map((e) => e.contentId)).toEqual(['104'])
  })

  it('says when a track starts waiting, so a Surco left open watches for rekordbox closing instead of waiting for a restart', () => {
    const waiting = vi.fn()
    const list = createProvisionalList(memoryStore(), waiting)
    list.add(entry())
    expect(waiting).toHaveBeenCalledTimes(1)
  })

  it('starts empty from a file it cannot read, instead of refusing to start', () => {
    const store = memoryStore()
    store.text = '{not json'
    expect(createProvisionalList(store).all()).toEqual([])
  })
})

describe('adjustProvisional', () => {
  const queueOf = (over: Partial<Pick<RekordboxQueue, 'enqueue' | 'cuesOp' | 'state'>> = {}) => ({
    enqueue: vi.fn<RekordboxQueue['enqueue']>(() => true),
    cuesOp: vi.fn<RekordboxQueue['cuesOp']>(() => undefined),
    state: vi.fn<RekordboxQueue['state']>(() => ({ tracks: 0, changes: 0, items: [] })),
    ...over,
  })

  it('queues the adjustment of every analysed track and stops watching it', async () => {
    const path = await collection(true)
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    const queue = queueOf()
    adjustProvisional({ list, collection: () => path, queue, newId: () => 'op' })
    expect(queue.enqueue).toHaveBeenCalledWith([expect.objectContaining({ contentId: '103' })])
    expect(list.all()).toEqual([])
  })

  it('leaves a track alone while its own save still waits in the queue, which would look like a change made in rekordbox', async () => {
    const path = await collection(true)
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    const queue = queueOf({ cuesOp: vi.fn(() => ({}) as ReturnType<RekordboxQueue['cuesOp']>) })
    adjustProvisional({ list, collection: () => path, queue, newId: () => 'op' })
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(list.all()).toEqual([entry()])
  })

  // Moving the cues under a draft the DJ is still editing would throw that draft away; the
  // track keeps waiting and is adjusted on a later close.
  it('leaves a track alone while the DJ holds unsaved cues for it in Surco', async () => {
    const path = await collection(true)
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    const queue = queueOf()
    adjustProvisional({
      list,
      collection: () => path,
      queue,
      newId: () => 'op',
      unsaved: () => new Set(['103']),
    })
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(list.all()).toEqual([entry()])
  })

  it('touches nothing while the queue is halted', async () => {
    const path = await collection(true)
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    const queue = queueOf({
      state: vi.fn(() => ({ tracks: 0, changes: 0, items: [], halted: true as const })),
    })
    adjustProvisional({ list, collection: () => path, queue, newId: () => 'op' })
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(list.all()).toEqual([entry()])
  })

  it('adjusts the collection in use while another collection has changes waiting in its own queue', async () => {
    const path = await collection(true)
    const list = createProvisionalList(memoryStore())
    list.add(entry())
    const queue = queueOf({
      state: vi.fn(() => ({ tracks: 0, changes: 0, items: [], elsewhere: 2 })),
    })
    adjustProvisional({ list, collection: () => path, queue, newId: () => 'op' })
    expect(queue.enqueue).toHaveBeenCalledWith([expect.objectContaining({ contentId: '103' })])
    expect(list.all()).toEqual([])
  })
})

// World of Dreams, 24/11: another master of the track, measured 264 ms earlier on the
// envelope and 290 ms once each file's lead in rekordbox is counted. Its kick runs a hair off
// the old one's, so the hot cue moved to 9 710 ms still misses the beat rekordbox finds at
// 9 700 ms when it analyses the new file. Only the whole chain, from the conversion's repoint
// to the adjustment after rekordbox's analysis, puts it on that beat.
describe('another master, from the replacement to the grid rekordbox draws for it', () => {
  // The old master's grid (BEATS) is on disk when the replacement is written; rekordbox's
  // analysis of the new one draws its beats 200 ms into each old one.
  async function replacedByAnotherMaster(
    cueRows: NonNullable<Parameters<typeof writeRekordboxPlaylistFixture>[1]['cueRows']>,
  ) {
    const dir = await mkdtemp(join(tmpdir(), 'surco-other-master-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '103' ? { ...c, AnalysisDataPath: ANLZ, Analysed: 105 } : c,
      ),
      cueRows,
    })
    mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
    writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
    const output = join(dir, 'Gowan.aiff')
    await writeFile(output, Buffer.alloc(5000))
    const repoint = rekordboxRepointFor('/downloads/Gowan.flac', output, {
      replaces: '/Volumes/NoSuchNAS/Music/Gowan.wav',
      replaceShift: { moved: -264, master: 'other' },
      replaceAudio: { oldShiftMs: 26.12, newShiftMs: 0 },
    })
    if (!repoint) throw new Error('no repoint')

    const [result] = await repointTracks(path, [repoint])
    const waiting = result.written ? result.settleOnGrid?.['103'] : undefined
    if (!waiting) throw new Error('nothing left waiting for the grid')

    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare(`UPDATE djmdContent SET AnalysisDataPath = ?, Analysed = 105 WHERE ID = '103'`).run(
      ANLZ,
    )
    db.close()
    writeFileSync(
      join(dir, 'share', ANLZ),
      anlzFile(pqtzSection(Array.from({ length: 800 }, (_, i) => 200 + i * 500))),
    )
    return opsFor(path, [{ contentId: '103', label: 'Gowan', ...waiting }])
  }

  it('settles the moved hot cue on the beat of the new grid, leaving the loop alone', async () => {
    const { ops } = await replacedByAnotherMaster([
      { ID: 'hot', ContentID: '103', InMsec: 10_000, Kind: 1, ColorTableIndex: 42 },
      {
        ID: 'loop',
        ContentID: '103',
        InMsec: 20_000,
        Kind: 0,
        ColorTableIndex: null,
        OutMsec: 24_000,
      },
    ])
    expect(ops[0]?.wanted).toEqual([
      { id: 'hot', ms: 9700, kind: 1, color: 42 },
      { id: 'loop', ms: 19_710, kind: 0, color: null },
    ])
  })

  // A DJ who set a cue 60 ms after the kick, or on the offbeat, meant it there: snapping it to
  // the new grid would pull it onto a beat they chose not to use, and an offbeat cue would raise
  // a warning about a cue that moved exactly as it should.
  it('leaves the cues the DJ set off the old grid where the shift put them', async () => {
    const { ops } = await replacedByAnotherMaster([
      { ID: 'hot', ContentID: '103', InMsec: 10_000, Kind: 1, ColorTableIndex: 42 },
      { ID: 'late', ContentID: '103', InMsec: 15_060, Kind: 2, ColorTableIndex: null },
      { ID: 'offbeat', ContentID: '103', InMsec: 12_250, Kind: 3, ColorTableIndex: null },
    ])
    expect(ops[0]?.wanted).toEqual([
      { id: 'hot', ms: 9700, kind: 1, color: 42 },
      { id: 'late', ms: 14_770, kind: 2, color: null },
      { id: 'offbeat', ms: 11_960, kind: 3, color: null },
    ])
    expect(ops[0]?.notices).toEqual([
      { code: 'cues-adjusted', track: 'Gowan', moved: 1, maxMs: 10 },
    ])
  })
})
