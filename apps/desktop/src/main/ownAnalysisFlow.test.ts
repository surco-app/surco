import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DJ_CUE_QUEUE_APPLIED } from '../shared/djApi'
import { CUE_PROGRAMS } from '../shared/djProgram'
import type { GridSignals } from '../shared/gridSure'
import { gridIsSure } from '../shared/gridSure'
import { emptyMetadata } from '../shared/metadata'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))
// The real check asks the OS whether rekordbox runs: on the Mac running the suite it may, and that
// says nothing about the fixture collection, which no rekordbox ever opens.
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { beatGrid, colorWave, wavePreview } from './anlz'
import { ffmpegPath } from './binaries'
import { probeDuration, probeProperties } from './ffmpeg'
import { entries, tree } from './folderTreeFixture'
import { createOwnAnalysis, type OwnAnalysisJob, runOwnAnalysis } from './ownAnalysis'
import { createProgramQueue, type ProgramQueueDeps } from './programQueue'
import { createAwaitingList, noteSettled, settledAdditions } from './rekordboxAwaiting'
import { openRekordboxDb } from './rekordboxDb'
import { readNodeStamps } from './rekordboxMasterXml'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import {
  analyseAdditions,
  createOwnAnalysedList,
  discardAnalyses,
  ownAnalysisRunner,
  ownAnalysisTurns,
  settleOwnAnalysed,
  sweepOwnAnalysis,
  withOwnAnalyses,
} from './rekordboxOwnAnalysed'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import { keyOf } from './rekordboxPlaylistsIpc'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import { fileStore, type QueueApply } from './rekordboxQueue'
import { trackOpsFromRun } from './rekordboxQueueFromRun'
import type { AnalysisOp, QueueOp } from './rekordboxQueueOps'
import { rekordboxShiftOfFile } from './rekordboxTimeline'
import { sectionOf, spikeAudio } from './spikeAudioFixture'
import { readRekordbox } from './worker'

const LANG_7 = '/Applications/rekordbox 7/rekordbox.app/Contents/Resources/language/'
const RATE = 44100
const BEAT_MS = 60_000 / 128

function wav(samples: Float32Array): Buffer {
  const data = Buffer.alloc(samples.length * 2)
  for (let i = 0; i < samples.length; i++)
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

type Row = {
  ID: string
  UUID: string
  BPM: number
  AnalysisDataPath: string | null
  Analysed: number | null
}

function rowAt(collection: string, path: string): Row | undefined {
  const db = openRekordboxDb(collection, { readonly: true })
  if (!db) throw new Error('fixture collection did not open')
  try {
    return db
      .prepare(
        'SELECT ID, UUID, BPM, AnalysisDataPath, Analysed FROM djmdContent WHERE FolderPath = ?',
      )
      .get(path) as Row | undefined
  } finally {
    db.close()
  }
}

let track = ''

beforeAll(() => {
  const music = join(realpathSync(mkdtempSync(join(tmpdir(), 'surco-own-flow-music-'))), 'Music')
  mkdirSync(music)
  track = join(music, 'Spike.wav')
  writeFileSync(track, wav(spikeAudio(RATE)))
})

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

// The pieces index.ts wires for the app, in the same order and with the same deps, but over a
// fixture collection and a userData folder in the run's temporary folder. Only these stand in:
// the analysis thread (its job runs here), the analysis limiter (a pass-through), the setting
// (a variable), the grid verdict (as each test says), and what reaches beyond the main process
// (the window, the dated copies, the OS process list).
function flow(opts: {
  sure: (signals: GridSignals | null) => boolean
  enabled: boolean
  langPath?: string
}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'surco-own-flow-')))
  const collectionPath = join(dir, 'rekordbox', 'master.db')
  mkdirSync(join(dir, 'rekordbox'))
  writeRekordboxPlaylistFixture(collectionPath, {
    ...ORGANISE_FIXTURE,
    langPath: opts.langPath ?? LANG_7,
  })
  const share = join(dir, 'rekordbox', 'share')
  mkdirSync(join(share, 'PIONEER', 'USBANLZ'), { recursive: true })
  const userData = join(dir, 'userData')
  mkdirSync(userData)
  const setting = { enabled: opts.enabled }
  const jobs: OwnAnalysisJob[] = []
  const produced: NonNullable<Awaited<ReturnType<typeof runOwnAnalysis>>>[] = []
  const enqueued: AnalysisOp[] = []
  let applies = 0
  const broadcasts: { channel: string; payload: unknown }[] = []
  const settled: (QueueApply | 'threw')[] = []
  const runs: Promise<void>[] = []
  const rekordboxCollectionPath = () => collectionPath

  const ownAnalysisRoot = join(userData, 'own-analysis')
  const ownAnalysis = createOwnAnalysis({
    root: ownAnalysisRoot,
    run: ownAnalysisRunner({
      ffmpegPath,
      properties: probeProperties,
      duration: (path) => probeDuration(path),
      shift: rekordboxShiftOfFile,
      limit: (task) => task(),
      work: async (job) => {
        jobs.push(job)
        const out = await runOwnAnalysis(job, opts.sure)
        if (out) produced.push(out)
        return out
      },
    }),
  })
  const ownAnalysisFolders = {
    queued: (): QueueOp[] => rekordboxQueue.everyQueuedOp(),
    discard: ownAnalysis.discard,
    turn: ownAnalysisTurns(),
  }
  const ownAnalysed = createOwnAnalysedList(
    fileStore(join(userData, 'rekordbox-own-analysed.json')),
  )
  const settleOwnRekordboxAnalysed = (): Promise<void> =>
    settleOwnAnalysed({ list: ownAnalysed, collection: rekordboxCollectionPath, key: keyOf })
  const analyseRekordboxAdditions = analyseAdditions({
    enabled: () => setting.enabled,
    analyse: async (path) => {
      await ownAnalysisSwept
      return ownAnalysis.analyse(path)
    },
    discard: ownAnalysis.discard,
    enqueue: (op) => {
      enqueued.push(op)
      rekordboxQueue.enqueue([op])
    },
    apply: () => {
      applies += 1
      applyRekordboxQueueQuietly()
    },
    collection: rekordboxCollectionPath,
    list: ownAnalysed,
    queued: ownAnalysisFolders.queued,
    turn: ownAnalysisFolders.turn,
    waiting: () => rekordboxQueue.queuedOps(),
    writable: async (at) => readRekordbox(at, await keyOf(at), 'rekordbox7', undefined),
  })
  const queueSettled: ProgramQueueDeps['settled'] = (program, result) => {
    settled.push(result)
    noteSettled(program, result, awaiting, rekordboxQueueWatch)
    runs.push(analyseRekordboxAdditions(settledAdditions(program, result)))
  }
  const programQueueDeps: ProgramQueueDeps = {
    broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
    settled: queueSettled,
    discarded: (program, ops) => {
      if (program === 'rekordbox') void discardAnalyses(ops, ownAnalysisFolders)
    },
    moments: { begin: () => {} },
    serial: (task) => task(),
    processes: Object.fromEntries(
      CUE_PROGRAMS.map((p) => [p, { isRunning: async () => false }]),
    ) as ProgramQueueDeps['processes'],
  }
  const programQueue = createProgramQueue(
    {
      program: 'rekordbox',
      queue: {
        store: fileStore(join(userData, 'rekordbox-queue.json')),
        collection: rekordboxCollectionPath,
        configured: rekordboxCollectionPath,
        applyBatch: withOwnAnalyses(
          (at, ops, ensureClosed, stillQueued) =>
            applyRekordboxBatch(at, ops, {
              ensureClosed,
              stillQueued,
              sessionBackup: async () => {},
              realPath: (p: string) => realpathSync(p),
            }),
          {
            enabled: () => setting.enabled,
            list: ownAnalysed,
            ...ownAnalysisFolders,
          },
        ),
        // The flow adds a track and writes its analysis; it never repoints one.
        repoint: async () => [],
        nodeStamps: async (at) => readNodeStamps(at),
        onChange: () => {},
      },
      alwaysWatch: () => awaiting.state().tracks > 0,
      onClosed: () => {
        void awaiting.settle()
        void settleOwnRekordboxAnalysed()
      },
      onStillClosed: () => void awaiting.retry(),
    },
    programQueueDeps,
  )
  const rekordboxQueue = programQueue.queue
  const rekordboxQueueWatch = programQueue.watch
  const applyRekordboxQueueQuietly = programQueue.applyQuietly
  stops.push(rekordboxQueueWatch.stop)
  // index.ts starts the sweep a few seconds after launch; here the queue it reads exists now.
  const ownAnalysisSwept = sweepOwnAnalysis(ownAnalysisRoot, ownAnalysisFolders.queued())
  const awaiting = createAwaitingList({
    store: fileStore(join(userData, 'rekordbox-awaiting.json')),
    collection: rekordboxCollectionPath,
    provisional: () => [],
    key: keyOf,
    onChange: () => {},
  })

  // The same operations a conversion run with "Add to rekordbox" on queues (libraryFlushes.ts), so
  // the analysis starts from the row the app itself adds.
  async function add(): Promise<QueueApply | 'threw'> {
    const ops = await trackOpsFromRun(
      collectionPath,
      [
        {
          from: track,
          to: track,
          meta: rekordboxMetaFrom({ ...emptyMetadata(), artist: 'Surco', title: 'Spike' }),
        },
      ],
      {
        repointing: true,
        probe: { properties: probeProperties, duration: (p) => probeDuration(p) },
        find: { realPath: (p: string) => realpathSync(p) },
        addNew: true,
      },
    )
    rekordboxQueue.enqueue(ops)
    return programQueue.applyNow()
  }

  return {
    dir,
    collectionPath,
    share,
    ownAnalysisRoot,
    setting,
    jobs,
    produced,
    enqueued,
    applies: () => applies,
    broadcasts,
    settled,
    runs,
    awaiting,
    ownAnalysed,
    rekordboxQueue,
    settleOwnRekordboxAnalysed,
    add,
  }
}

describe('Surco’s own analysis of a track it added to rekordbox, end to end', () => {
  it('writes a sure grid into the row of the track it added and stops counting it as awaiting', async () => {
    const f = flow({ sure: () => true, enabled: true })
    expect(rowAt(f.collectionPath, track)).toBeUndefined()

    const added = await f.add()
    expect(added).toMatchObject({ status: 'applied', tracks: 1 })
    const fresh = rowAt(f.collectionPath, track)
    expect(fresh).toBeDefined()
    if (!fresh) return
    expect(fresh.AnalysisDataPath ?? '').toBe('')
    expect(fresh.Analysed ?? 0).toBe(0)
    expect(f.awaiting.state().paths).toEqual([track])

    await f.runs[0]
    expect(f.jobs).toHaveLength(1)
    expect(f.produced).toHaveLength(1)
    expect(f.enqueued).toHaveLength(1)
    expect(f.applies()).toBe(1)
    const own = f.enqueued[0].dir
    await vi.waitFor(
      () => {
        expect(f.settled).toHaveLength(2)
        expect(f.ownAnalysed.has(f.collectionPath, fresh.ID)).toBe(true)
        expect(existsSync(own)).toBe(false)
        expect(f.awaiting.state().tracks).toBe(0)
      },
      { timeout: 10_000 },
    )

    const row = rowAt(f.collectionPath, track)
    const dataPath = `/PIONEER/USBANLZ/${fresh.UUID.slice(0, 3)}/${fresh.UUID.slice(3)}/ANLZ0000.DAT`
    expect(row).toMatchObject({
      ID: fresh.ID,
      Analysed: 105,
      BPM: 12800,
      AnalysisDataPath: dataPath,
    })
    const folder = join(f.share, dataPath, '..')
    const dat = readFileSync(join(folder, 'ANLZ0000.DAT'))
    const ext = readFileSync(join(folder, 'ANLZ0000.EXT'))
    const twoEx = readFileSync(join(folder, 'ANLZ0000.2EX'))
    const { files } = f.produced[0]
    expect(dat.equals(Buffer.from(files.dat))).toBe(true)
    expect(ext.equals(Buffer.from(files.ext))).toBe(true)
    expect(twoEx.equals(Buffer.from(files.twoEx))).toBe(true)
    expect(entries(f.ownAnalysisRoot)).toEqual([])

    const grid = beatGrid(dat)
    expect(grid[0].beat).toBe(1)
    // 10 ms is the feature's accuracy bar against rekordbox. The fit lands 3 ms early on this
    // file with the bundled ffmpeg, and rekordbox itself puts that first beat at 99 ms, so a
    // tighter bound would fail on a 1 ms change in ffmpeg or the fit without saying why.
    expect(Math.abs(grid[0].ms - 100)).toBeLessThanOrEqual(10)
    expect(grid.every((b) => b.bpm === 128)).toBe(true)
    expect(Math.abs(grid[100].ms - (100 + 100 * BEAT_MS))).toBeLessThanOrEqual(10)
    // Each beat sits at its fitted time: PQTZ holds the whole milliseconds, PQT2 the rest.
    const pqt2 = sectionOf(ext, 'PQT2')
    expect(grid.some((_, i) => pqt2.readUInt16BE(56 + i * 2) > 0)).toBe(true)
    expect(wavePreview(dat)).not.toBeNull()
    expect(colorWave(ext)).not.toBeNull()

    expect(f.ownAnalysed.has(join(f.dir, 'other', 'master.db'), fresh.ID)).toBe(false)
    const notices = f.broadcasts.filter((b) => b.channel === DJ_CUE_QUEUE_APPLIED)
    expect(notices).toHaveLength(2)
    expect(notices[1].payload).toEqual({
      program: 'rekordbox',
      value: { tracks: 0, changes: 0, notices: [], written: [] },
    })

    await f.settleOwnRekordboxAnalysed()
    expect(f.ownAnalysed.has(f.collectionPath, fresh.ID)).toBe(true)
  }, 120_000)

  // Unsure, or turned off, the track is left to rekordbox exactly as today: its row untouched,
  // no file in the share, nothing queued, nothing kept, and it still waits for rekordbox.
  async function expectLeftToRekordbox(f: ReturnType<typeof flow>) {
    const shareBefore = tree(f.share)
    const added = await f.add()
    expect(added).toMatchObject({ status: 'applied', tracks: 1 })
    await Promise.all(f.runs)
    const row = rowAt(f.collectionPath, track)
    expect(row).toBeDefined()
    if (!row) return
    expect(row.AnalysisDataPath ?? '').toBe('')
    expect(row.Analysed ?? 0).toBe(0)
    expect(tree(f.share)).toEqual(shareBefore)
    expect(f.enqueued).toEqual([])
    expect(f.applies()).toBe(0)
    expect(f.rekordboxQueue.everyQueuedOp()).toEqual([])
    expect(entries(f.ownAnalysisRoot)).toEqual([])
    expect(f.settled).toHaveLength(1)
    expect(f.awaiting.state().paths).toEqual([track])
    expect(f.ownAnalysed.has(f.collectionPath, row.ID)).toBe(false)
  }

  it('leaves the track to rekordbox while no grid is sure, as the real verdict holds today', async () => {
    const f = flow({ sure: gridIsSure, enabled: true })
    await expectLeftToRekordbox(f)
    expect(f.jobs).toHaveLength(1)
  }, 120_000)

  // Only rekordbox 7 on macOS was seen taking an analysis it did not write.
  it('does not even decode the track for a collection rekordbox 7 never opened', async () => {
    const f = flow({
      sure: () => true,
      enabled: true,
      langPath: '/Applications/rekordbox 6/rekordbox.app/Contents/Resources/language/',
    })
    await expectLeftToRekordbox(f)
    expect(f.jobs).toEqual([])
  }, 120_000)

  it('does not even decode the track with the setting off, so off behaves as before', async () => {
    const f = flow({ sure: () => true, enabled: false })
    await expectLeftToRekordbox(f)
    expect(f.jobs).toEqual([])
  }, 120_000)
})
