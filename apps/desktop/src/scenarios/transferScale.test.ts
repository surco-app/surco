import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { describe, it, vi } from 'vitest'
import { engineCueSource } from '../main/engineCueSource'
import { applyEngineCuesBatch } from '../main/engineCuesWrite'
import {
  beatDataBlob,
  overviewBlob,
  quickCuesBlob,
  trackDataBlob,
} from '../main/enginePerformanceFixture'
import { engineRead } from '../main/enginePlaylistsIpc'
import { probeDuration, probeProperties, readTags } from '../main/ffmpeg'
import { type LibraryLocations, libraryTracksIn } from '../main/libraryFileUse'
import { pathKey } from '../main/libraryPathKey'
import { programLeadOfFile } from '../main/programClock'
import { type ContentFacts, readContentFacts } from '../main/rekordboxContentAdd'
import { rekordboxCueSource } from '../main/rekordboxCueSource'
import { readNodeStamps } from '../main/rekordboxMasterXml'
import { type RekordboxMeta, rekordboxMetaFrom } from '../main/rekordboxMetadata'
import { rekordboxRead } from '../main/rekordboxPlaylistsIpc'
import { applyRekordboxBatch } from '../main/rekordboxPlaylistWrite'
import {
  createRekordboxQueue,
  fileStore,
  type QueueApply,
  type RekordboxQueue,
} from '../main/rekordboxQueue'
import type { BatchResult, QueueOp } from '../main/rekordboxQueueOps'
import { createSessionBackup } from '../main/rekordboxSessionBackup'
import { applySeratoBatch } from '../main/seratoBatch'
import { seratoCueSource } from '../main/seratoCueSource'
import { seratoRead } from '../main/seratoPlaylistsIpc'
import { traktorCueSource } from '../main/traktorCueSource'
import { applyTraktorBatch } from '../main/traktorCuesWrite'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { traktorRead } from '../main/traktorPlaylistsIpc'
import { readTransfer, sessionReads, type TransferReadDeps } from '../main/transferRead'
import { createTransferRunner, type TransferRunDeps } from '../main/transferRun'
import { applyVirtualdjBatch } from '../main/virtualdjBatch'
import { virtualdjCueSource } from '../main/virtualdjCueSource'
import { type VirtualdjRoot, virtualdjDriveRoots } from '../main/virtualdjLibrary'
import { virtualdjRead } from '../main/virtualdjPlaylistsIpc'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { DjReadMain } from '../shared/djApi'
import type { DjProgram } from '../shared/djProgram'
import type { TransferEvent } from '../shared/transferApi'
import type { CarriedTrack, TransferPlan } from '../shared/transferPlan'

// How a transfer of 8.000 tracks behaves in each program, on copies only. Run by hand, under
// the heavy lock:
//   SURCO_TRANSFER_SCALE=1 SURCO_SCALE_DIR=<empty folder> npx vitest run src/scenarios/transferScale.test.ts
// The libraries copied are read from SURCO_REAL_HOME (testTmpRoot keeps HOME temporary) and
// never written: every write goes to the copies under SURCO_SCALE_DIR.

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../main/seratoProcess', () => ({
  isSeratoRunning: vi.fn(async () => false),
  waitForSeratoExit: vi.fn(async () => true),
}))
vi.mock('../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

// The app runs these reads in a worker thread; here they run inline, so the time each one
// takes is set apart from what would block main.
const workerSpans = vi.hoisted(() => [] as [number, number][])
vi.mock('../main/worker', async (importOriginal) => {
  const mod = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(
    Object.entries(mod).map(([name, value]) => {
      if (typeof value !== 'function' || !/^(read|run|find|traktorHolds)/.test(name))
        return [name, value]
      const fn = value as (...args: unknown[]) => unknown
      return [
        name,
        (...args: unknown[]) => {
          const start = performance.now()
          const out = fn(...args)
          if (out instanceof Promise)
            return out.finally(() => workerSpans.push([start, performance.now()]))
          workerSpans.push([start, performance.now()])
          return out
        },
      ]
    }),
  )
})

const ON = process.env.SURCO_TRANSFER_SCALE === '1'
const N = Number(process.env.SURCO_SCALE_N ?? 8000)
const PLAYLISTS = Number(process.env.SURCO_SCALE_PLAYLISTS ?? 30)
const PER_PLAYLIST = Number(process.env.SURCO_SCALE_PER_PLAYLIST ?? 300)
const ROOT = process.env.SURCO_SCALE_DIR ?? ''
const REAL_HOME = process.env.SURCO_REAL_HOME ?? ''
const ONLY = (process.env.SURCO_SCALE_ONLY ?? 'rekordbox,traktor,engine,serato,virtualdj')
  .split(',')
  .filter(Boolean) as DjProgram[]

const REAL = {
  rekordbox: join(REAL_HOME, 'Library', 'Pioneer', 'rekordbox'),
  traktor: join(REAL_HOME, 'Documents', 'Native Instruments'),
  engine: join(REAL_HOME, 'Music', 'Engine Library'),
  serato: join(REAL_HOME, 'Music', '_Serato_'),
  virtualdj: join(REAL_HOME, 'Library', 'Application Support', 'VirtualDJ'),
}

const RATE = 8000
const SECONDS = 2

function wav(i: number): Buffer {
  const samples = RATE * SECONDS
  const out = Buffer.alloc(44 + samples * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + samples * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(RATE, 24)
  out.writeUInt32LE(RATE * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples * 2, 40)
  let seed = i + 1
  for (let s = 0; s < samples; s++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    out.writeInt16LE((seed % 2000) - 1000, 44 + s * 2)
  }
  return out
}

// The clock: every gap between ticks longer than 20 ms, and the part of it no inline worker
// read explains.
interface Gap {
  from: number
  to: number
}
const gaps: Gap[] = []
const rss: [number, number][] = []
let ticking = false
function startClock(): void {
  ticking = true
  let last = performance.now()
  const tick = (): void => {
    const now = performance.now()
    if (now - last > 20) gaps.push({ from: last, to: now })
    last = now
    if (ticking) setTimeout(tick, 1)
  }
  setTimeout(tick, 1)
  const sample = (): void => {
    rss.push([performance.now(), process.memoryUsage().rss])
    if (ticking) setTimeout(sample, 50)
  }
  sample()
}

function overlap(a: number, b: number): number {
  let covered = 0
  let reach = a
  for (const [s, e] of [...workerSpans].sort((x, y) => x[0] - y[0])) {
    const from = Math.max(s, reach)
    const to = Math.min(e, b)
    if (to > from) {
      covered += to - from
      reach = to
    }
  }
  return covered
}

interface Mark {
  t: number
  label: string
}
const marks: Mark[] = []
const mark = (label: string): void => {
  marks.push({ t: performance.now(), label })
}
const lines: string[] = []
const say = (line: string): void => {
  lines.push(line)
  process.stdout.write(`${line}\n`)
}

function windowStats(a: number, b: number): { gap: number; main: number; mb: number } {
  let gap = 0
  let main = 0
  for (const g of gaps) {
    const from = Math.max(g.from, a)
    const to = Math.min(g.to, b)
    if (to <= from) continue
    gap = Math.max(gap, to - from)
    main = Math.max(main, to - from - overlap(from, to))
  }
  let mb = 0
  for (const [t, bytes] of rss) if (t >= a - 50 && t <= b + 50) mb = Math.max(mb, bytes)
  if (mb === 0) mb = rss.filter(([t]) => t <= b).pop()?.[1] ?? 0
  return { gap, main, mb: mb / 1024 / 1024 }
}

// A block is only known once the clock ticks after it: a stage that ends inside one macrotask
// (VirtualDJ's whole batch did) is reported before that tick unless the clock catches up first.
async function report(title: string, from: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
  const own = marks.filter((m) => m.t >= from)
  say(`\n## ${title}`)
  for (let i = 0; i + 1 < own.length; i++) {
    const a = own[i]
    const b = own[i + 1]
    const s = windowStats(a.t, b.t)
    say(
      `${(b.t - a.t).toFixed(0).padStart(8)} ms  block ${s.gap.toFixed(0).padStart(5)} ms (main ${s.main.toFixed(0).padStart(5)})  rss ${s.mb.toFixed(0).padStart(5)} MB  ${a.label} -> ${b.label}`,
    )
  }
}

const sync = <T>(label: string, task: () => T): T => {
  const start = performance.now()
  try {
    return task()
  } finally {
    say(`sync ${label}: ${(performance.now() - start).toFixed(1)} ms`)
  }
}

interface Libraries {
  rekordbox: string
  engine: string
  traktor: string
  serato: string
  virtualdj: string
}

const none = async () => null
const closed = async () => true
const notRunning = async () => false
const realPath = (p: string) => realpathSync(p)

function copyRekordbox(to: string): string {
  mkdirSync(to, { recursive: true })
  for (const name of ['master.db', 'master.db-wal', 'master.db-shm', 'masterPlaylists6.xml'])
    if (existsSync(join(REAL.rekordbox, name))) cpSync(join(REAL.rekordbox, name), join(to, name))
  return join(to, 'master.db')
}

function copyTraktor(to: string): string {
  const dir = readdirSync(REAL.traktor)
    .filter((name) => name.startsWith('Traktor '))
    .sort()
    .pop()
  if (!dir) throw new Error('no Traktor folder')
  mkdirSync(to, { recursive: true })
  cpSync(join(REAL.traktor, dir, 'collection.nml'), join(to, 'collection.nml'))
  return join(to, 'collection.nml')
}

function copyEngine(to: string): string {
  const dir = join(to, 'Engine Library')
  mkdirSync(join(dir, 'Database2'), { recursive: true })
  for (const name of readdirSync(join(REAL.engine, 'Database2')))
    if (/\.db$/.test(name))
      cpSync(join(REAL.engine, 'Database2', name), join(dir, 'Database2', name))
  return dir
}

function copySerato(to: string): string {
  const dir = join(to, '_Serato_')
  mkdirSync(dir, { recursive: true })
  for (const name of ['database V2', 'neworder.pref'])
    if (existsSync(join(REAL.serato, name))) cpSync(join(REAL.serato, name), join(dir, name))
  for (const name of ['Subcrates', 'SmartCrates'])
    if (existsSync(join(REAL.serato, name)))
      cpSync(join(REAL.serato, name), join(dir, name), { recursive: true })
  return dir
}

function copyVirtualdj(to: string): string {
  const dir = join(to, 'VirtualDJ')
  mkdirSync(join(dir, 'MyLists'), { recursive: true })
  cpSync(join(REAL.virtualdj, 'database.xml'), join(dir, 'database.xml'))
  for (const name of ['MyLists', 'Folders'])
    if (existsSync(join(REAL.virtualdj, name)))
      cpSync(join(REAL.virtualdj, name), join(dir, name), { recursive: true })
  return dir
}

const vdjRoots = (dir: string): VirtualdjRoot[] => (dir ? virtualdjDriveRoots(dir, []) : [])
const seratoRoots = (dir: string) => (dir ? [{ dir, root: '/' }] : [])

// One world: a queue per program over the current copies, the readers and cue sources the
// app builds over them, and the batch writers the app's queues call.
function world(libs: Libraries, runDir: string) {
  const sessions = {
    rekordbox: createSessionBackup({}),
    traktor: createSessionBackup({}),
    engine: createSessionBackup({}),
  }
  const applied: Record<
    DjProgram,
    (ops: QueueOp[], stillQueued: (id: string) => boolean) => Promise<BatchResult>
  > = {
    rekordbox: (ops, stillQueued) =>
      applyRekordboxBatch(libs.rekordbox, ops, {
        ensureClosed: closed,
        stillQueued,
        sessionBackup: (path) => sessions.rekordbox.ensure(path),
        realPath,
      }),
    engine: (ops, stillQueued) =>
      applyEngineCuesBatch(libs.engine, ops, {
        ensureClosed: closed,
        stillQueued,
        sessionBackup: (path) => sessions.engine.ensure(path),
      }),
    traktor: (ops, stillQueued) =>
      applyTraktorBatch(libs.traktor, ops, {
        ensureClosed: closed,
        stillQueued,
        session: sessions.traktor,
      }),
    serato: (ops, stillQueued) =>
      applySeratoBatch(ops, {
        roots: () => seratoRoots(libs.serato),
        volumes: join(runDir, 'Volumes'),
        backupDir: join(runDir, 'serato-backups'),
        ensureClosed: closed,
        stillQueued,
        converting: () => false,
        seratoOpen: notRunning,
      }),
    virtualdj: (ops, stillQueued) =>
      applyVirtualdjBatch(ops, {
        roots: () => vdjRoots(libs.virtualdj),
        volumes: join(runDir, 'Volumes'),
        backupDir: join(runDir, 'virtualdj-backups'),
        ensureClosed: closed,
        stillQueued,
        virtualdjOpen: notRunning,
      }),
  }
  const queues = {} as Record<DjProgram, RekordboxQueue>
  for (const program of ['rekordbox', 'engine', 'traktor', 'serato', 'virtualdj'] as const) {
    mkdirSync(join(runDir, 'queues'), { recursive: true })
    queues[program] = createRekordboxQueue({
      store: fileStore(join(runDir, 'queues', `${program}.json`)),
      collection: () => libs[program],
      applyBatch: async (_path, ops, ensureClosed, stillQueued) => {
        if (!(await ensureClosed())) return { ok: false, reason: 'cancelled' }
        const kinds = [...new Set(ops.map((op) => op.kind))].join('+')
        mark(`${program} apply ${ops.length} ${kinds}`)
        const result = await applied[program](ops, stillQueued)
        mark(`${program} applied`)
        say(`${program} batch of ${ops.length} ${kinds}: ${summary(result)}`)
        return result
      },
      repoint: async () => [],
      nodeStamps: async (path) => (program === 'rekordbox' ? readNodeStamps(path) : {}),
      // The app sends the state to the window on every change: its cost is the clone.
      onChange: (state) => {
        structuredClone(state)
      },
      ...(program === 'rekordbox' ? { ordered: true as const } : { addsTracks: false }),
    })
  }
  const applyQuietly = (): void => {}
  const reads: Record<DjProgram, DjReadMain> = {
    rekordbox: rekordboxRead(
      () => libs.rekordbox,
      () => libs.rekordbox,
      {},
    ),
    engine: engineRead(() => libs.engine, { artDir: () => join(runDir, 'art') }),
    traktor: traktorRead(() => libs.traktor, { bootVolume: bootVolumeName }),
    serato: seratoRead({ roots: () => seratoRoots(libs.serato) }),
    virtualdj: virtualdjRead({ roots: () => vdjRoots(libs.virtualdj) }),
  }
  const cues = {
    rekordbox: rekordboxCueSource({
      collection: () => libs.rekordbox,
      queue: queues.rekordbox,
      applyQuietly,
      beatGrid: none,
      gridAudit: none,
      words: none,
      ownAnalysed: () => false,
    }),
    engine: engineCueSource(
      {
        libraryDir: () => libs.engine,
        queue: queues.engine,
        applyQuietly,
        words: none,
      },
      () => '',
      none,
      none,
    ),
    traktor: traktorCueSource(
      {
        nml: () => libs.traktor,
        bootVolume: bootVolumeName,
        queue: queues.traktor,
        applyQuietly,
        words: none,
      },
      () => '',
      none,
      none,
    ),
    serato: seratoCueSource({ words: none, queue: queues.serato, applyQuietly }, () => ''),
    virtualdj: virtualdjCueSource(
      {
        roots: () => vdjRoots(libs.virtualdj),
        words: none,
        beatGrid: none,
        queue: queues.virtualdj,
        applyQuietly,
      },
      () => '',
    ),
  }
  const locations = (): LibraryLocations => ({
    rekordbox: libs.rekordbox,
    engine: libs.engine,
    traktor: libs.traktor,
    serato: seratoRoots(libs.serato),
    virtualdj: vdjRoots(libs.virtualdj),
  })
  const tracksIn = (program: DjProgram, paths: string[]) =>
    libraryTracksIn(program, locations(), paths, { realPath })
  return { queues, reads, cues, tracksIn }
}

function summary(result: BatchResult): string {
  if (!result.ok) return `refused ${result.reason}`
  const applied = result.outcomes.filter((o) => o.applied).length
  const reasons = new Map<string, number>()
  for (const o of result.outcomes)
    if (!o.applied) reasons.set(o.reason ?? '?', (reasons.get(o.reason ?? '?') ?? 0) + 1)
  return `${applied} applied${[...reasons].map(([r, n]) => `, ${n} ${r}`).join('')}`
}

const memo = <T>(read: (path: string) => Promise<T>) => {
  const held = new Map<string, Promise<T>>()
  return (path: string): Promise<T> => {
    let got = held.get(path)
    if (!got) {
      got = read(path)
      held.set(path, got)
    }
    return got
  }
}

const WANTED = [
  { ms: 100, kind: 1, color: null },
  { ms: 600, kind: 2, color: null },
  { ms: 1200, kind: 3, color: null },
]

function planOf(to: DjProgram, files: string[]): TransferPlan {
  const added: CarriedTrack[] = files.map((path) =>
    to === 'engine' ? { path, wanted: [], bare: true } : { path, wanted: WANTED },
  )
  const playlists = Array.from({ length: PLAYLISTS }, (_, p) => ({
    path: [`Escala ${String(p + 1).padStart(2, '0')}`],
    tracks: Array.from(
      { length: PER_PLAYLIST },
      (_, i) => files[(p * PER_PLAYLIST + i) % files.length],
    ),
    replaces: false,
  }))
  return {
    existing: [],
    added,
    playlists,
    counts: { tracks: files.length, existing: 0, added: files.length, playlists: playlists.length },
    warnings: {
      missing: [],
      unreadable: [],
      ambiguous: [],
      noGrid: [],
      unanalysed: [],
      unknownDisk: [],
      networkPath: [],
      readOnlyDisk: [],
      formatRefused: [],
      silentDisk: [],
      unmeasuredFrom: [],
      unmeasuredTo: [],
      calls: 0,
      slots: 0,
      callsIn: [],
      slotsIn: [],
      repeats: 0,
      repeatsIn: [],
    },
  }
}

// The runner as main wires it (transferIpc, index.ts): the program's queue, applied when the
// runner asks, and each apply told back to the runner as queueSettled does.
function runnerOver(
  w: ReturnType<typeof world>,
  runDir: string,
  meta: (path: string) => Promise<RekordboxMeta | null>,
  facts: (path: string, m: RekordboxMeta) => Promise<ContentFacts | null>,
  opts: { applies: boolean },
) {
  let onEvent: (event: TransferEvent) => void = () => {}
  const runner = createTransferRunner({
    queue: (program) => {
      const queue = w.queues[program]
      return {
        enqueue: (ops) => {
          mark(`${program} enqueue ${ops.length} ${[...new Set(ops.map((o) => o.kind))].join('+')}`)
          sync(`${program} enqueue ${ops.length}`, () => queue.enqueue(ops))
          mark(`${program} enqueued`)
        },
        queuedOps: () => queue.queuedOps(),
        dropMany: (ids) => sync(`${program} dropMany ${ids.length}`, () => queue.dropMany(ids)),
        settled: () => queue.settled(),
        busy: () => queue.busy(),
        applyQuietly: () => {
          if (!opts.applies) return
          void queue.apply(closed).then(
            (result: QueueApply) => runner.settled(program, result),
            () => runner.settled(program, 'threw'),
          )
        },
        hold: () => {},
      }
    },
    moments: { begin: () => {}, hold: () => {} },
    isRunning: notRunning,
    tracksIn: w.tracksIn,
    cues: w.cues,
    read: w.reads,
    smartListIds: () => new Set(),
    replacing: () => {},
    meta,
    facts,
    copies: async () => [],
    restore: async () => ({ ok: false, reason: 'not-found' }) as never,
    store: fileStore(join(runDir, 'transfer-pending.json')),
    emit: (event) => onEvent(event),
  } satisfies TransferRunDeps)
  const until = (phases: TransferEvent['phase'][]): Promise<TransferEvent> =>
    new Promise((resolveEvent) => {
      onEvent = (event) => {
        if (phases.includes(event.phase)) resolveEvent(event)
      }
    })
  return { runner, until }
}

function told(event: TransferEvent): string {
  if (event.phase !== 'done') return JSON.stringify(event)
  return `done: ${event.tracks} tracks, ${event.playlists} playlists, notFound ${event.notFound.length}, unreadable ${event.unreadable.length}, refused ${event.refused.length}, failed ${event.failed.length}, failedPlaylists ${event.failedPlaylists.length}`
}

describe.skipIf(!ON)('taking 8.000 tracks into each DJ program', () => {
  it(
    'measures every stage',
    async () => {
      if (!ROOT || !REAL_HOME) throw new Error('SURCO_SCALE_DIR and SURCO_REAL_HOME are needed')
      if (resolve(ROOT).startsWith(resolve(REAL_HOME))) throw new Error('scale dir inside home')
      log.transports.console.level = false
      startClock()
      const runDir = join(ROOT, 'run')
      mkdirSync(runDir, { recursive: true })

      const tracksDir = join(ROOT, 'tracks')
      mkdirSync(tracksDir, { recursive: true })
      const files = Array.from({ length: N }, (_, i) =>
        join(tracksDir, `Escala ${String(i + 1).padStart(4, '0')}.wav`),
      )
      const t0 = performance.now()
      for (const [i, file] of files.entries()) if (!existsSync(file)) writeFileSync(file, wav(i))
      say(`files: ${N} in ${(performance.now() - t0).toFixed(0)} ms`)

      const libs: Libraries = { rekordbox: '', engine: '', traktor: '', serato: '', virtualdj: '' }
      const w = world(libs, runDir)
      const spent = { meta: 0, facts: 0 }
      const meta = memo(async (path) => {
        const start = performance.now()
        const tags = await readTags(path)
        spent.meta += performance.now() - start
        return rekordboxMetaFrom(tags)
      })
      const factsOf = new Map<string, Promise<ContentFacts | null>>()
      const facts = (path: string, m: RekordboxMeta): Promise<ContentFacts | null> => {
        let got = factsOf.get(path)
        if (!got) {
          const start = performance.now()
          got = readContentFacts(path, m, {
            properties: probeProperties,
            duration: (p) => probeDuration(p),
          }).finally(() => {
            spent.facts += performance.now() - start
          })
          factsOf.set(path, got)
        }
        return got
      }

      for (const to of ONLY) {
        const dest = join(ROOT, to)
        if (to === 'rekordbox') libs.rekordbox = copyRekordbox(dest)
        if (to === 'traktor') libs.traktor = copyTraktor(dest)
        if (to === 'engine') libs.engine = copyEngine(dest)
        if (to === 'serato') libs.serato = copySerato(dest)
        if (to === 'virtualdj') libs.virtualdj = copyVirtualdj(dest)
        const from = performance.now()
        const { runner, until } = runnerOver(w, join(runDir, to), meta, facts, { applies: true })
        mkdirSync(join(runDir, to), { recursive: true })
        const ended = until(['done', 'failed'])
        mark(`${to} start`)
        await runner.start(planOf(to, files), to, 'rekordbox')
        const event = await ended
        mark(`${to} ${event.phase}`)
        say(`${to} ${told(event)}`)
        say(
          `tags read so far ${spent.meta.toFixed(0)} ms, facts read so far ${spent.facts.toFixed(0)} ms (summed per call)`,
        )
        await report(`${to}: ${N} tracks, ${PLAYLISTS} playlists of ${PER_PLAYLIST}`, from)
      }

      // Engine refuses cues on a track it has not analysed, so the cues of the tracks just
      // added there only travel once Engine analysed them: a copy where they are analysed.
      if (ONLY.includes('engine')) {
        const analysed = join(ROOT, 'engine-analysed')
        cpSync(join(ROOT, 'engine'), analysed, { recursive: true })
        libs.engine = join(analysed, 'Engine Library')
        const db = new Database(join(libs.engine, 'Database2', 'm.db'))
        const samples = RATE * SECONDS
        const update = db.prepare(
          'UPDATE PerformanceData SET trackData = ?, beatData = ?, quickCues = ?, overviewWaveFormData = ? WHERE trackId = ?',
        )
        const rows = db.prepare("SELECT id FROM Track WHERE path LIKE '%Escala %.wav'").all() as {
          id: number
        }[]
        db.transaction(() => {
          for (const { id } of rows)
            update.run(
              trackDataBlob(RATE, samples),
              beatDataBlob(RATE, samples, [
                [0, 0],
                [samples, 4],
              ]),
              quickCuesBlob([]),
              overviewBlob([[10, 20, 30]]),
              id,
            )
        })()
        db.close()
        say(`engine-analysed: ${rows.length} tracks given an analysis`)
        const from = performance.now()
        mark('engine existing read')
        const there = await w.tracksIn('engine', files)
        mark('engine tracksIn done')
        const existing: TransferPlan['existing'] = []
        for (const path of files) {
          const contentId = there.found.get(path)
          if (!contentId) continue
          const cues = await w.cues.engine.trackCues(contentId)
          if (!cues) continue
          existing.push({
            path,
            wanted: WANTED,
            contentId,
            fingerprint: cues.fingerprint,
            gridFingerprint: cues.gridFingerprint,
          })
        }
        mark('engine trackCues done')
        const { runner, until } = runnerOver(w, join(runDir, 'engine-analysed'), meta, facts, {
          applies: true,
        })
        mkdirSync(join(runDir, 'engine-analysed'), { recursive: true })
        const plan = planOf('engine', files)
        const ended = until(['done', 'failed'])
        mark('engine cues start')
        await runner.start(
          {
            ...plan,
            added: [],
            playlists: [],
            existing,
            counts: { ...plan.counts, existing: existing.length, added: 0, playlists: 0 },
          },
          'engine',
          'rekordbox',
        )
        const event = await ended
        mark(`engine cues ${event.phase}`)
        say(`engine-analysed ${told(event)}`)
        await report(`engine: ${existing.length} CuesOps on analysed tracks`, from)
        libs.engine = join(ROOT, 'engine', 'Engine Library')

        // Engine keeps paths relative to its library folder: a copy for Vicent to open in place
        // names the files from ~/Music/Engine Library.
        const open = join(ROOT, 'open', 'engine', 'Engine Library')
        cpSync(join(ROOT, 'engine', 'Engine Library'), open, { recursive: true })
        const odb = new Database(join(open, 'Database2', 'm.db'))
        const tracks = odb.prepare('SELECT id, path FROM Track').all() as {
          id: number
          path: string
        }[]
        const repath = odb.prepare('UPDATE Track SET path = ? WHERE id = ?')
        odb.transaction(() => {
          for (const t of tracks) {
            if (!t.path.includes('Escala ')) continue
            const file = resolve(join(ROOT, 'engine', 'Engine Library'), t.path)
            repath.run(relative(REAL.engine, file), t.id)
          }
        })()
        odb.close()
      }

      // Cancelling while pass 1 still waits: the runner takes its 8.000 ops out (dropMany).
      for (const to of ONLY.filter((p) => p === 'rekordbox' || p === 'traktor')) {
        const from = performance.now()
        const { runner } = runnerOver(w, join(runDir, `${to}-cancel`), meta, facts, {
          applies: false,
        })
        mkdirSync(join(runDir, `${to}-cancel`), { recursive: true })
        mark(`${to} cancel start`)
        await runner.start(planOf(to, files), to, 'rekordbox')
        mark(`${to} undo`)
        const undone = await runner.undo()
        mark(`${to} undone`)
        await new Promise((r) => setTimeout(r, 200))
        mark(`${to} quiet`)
        say(`${to} undo: ${JSON.stringify(undone)}, left queued ${w.queues[to].queuedOps().length}`)
        await report(`${to}: cancel with ${N} TrackOps queued`, from)
      }

      // Planning: the read the modal and Llevar do, over the 30 playlists in the rekordbox copy.
      if (ONLY.includes('rekordbox') && ONLY.includes('traktor')) {
        const tree = await w.reads.rekordbox.tree()
        const ids = tree.filter((n) => n.name.startsWith('Escala ')).map((n) => n.id)
        for (const [label, nml] of [
          ['fresh Traktor', copyTraktor(join(ROOT, 'traktor-fresh'))],
          ['Traktor holding them', join(ROOT, 'traktor', 'collection.nml')],
        ] as const) {
          libs.traktor = nml
          const deps: TransferReadDeps = {
            read: w.reads,
            cues: w.cues,
            tracksIn: w.tracksIn,
            pathKey: pathKey({ realPath }),
            leadOf: programLeadOfFile,
            stat: (path) => stat(path),
            addsOn: async () => () => null,
            platform: process.platform,
            smartListIds: () => new Set(),
          }
          const from = performance.now()
          mark(`plan into ${label}`)
          const plan = await readTransfer(
            { from: 'rekordbox', to: 'traktor', playlistIds: ids },
            sessionReads(deps).reads,
          )
          mark('planned')
          say(
            `plan into ${label}: ${plan.counts.tracks} tracks, ${plan.counts.existing} existing, ${plan.counts.added} added, ${plan.playlists.length} playlists`,
          )
          await report(`readTransfer rekordbox copy -> ${label}`, from)
        }
        libs.traktor = join(ROOT, 'traktor', 'collection.nml')
      }

      // CueSource.trackCues over the tracks of a copy of Vicent's own collection.
      {
        const own = copyRekordbox(join(ROOT, 'rekordbox-source'))
        const saved = libs.rekordbox
        libs.rekordbox = own
        const from = performance.now()
        mark('own collection read')
        const paths = (await w.reads.rekordbox.playlist(ALL_TRACKS_ID)).flatMap((e) =>
          e.path ? [e.path] : [],
        )
        mark(`own tracksIn over ${paths.length}`)
        const ids = await w.tracksIn('rekordbox', paths)
        mark(`own trackCues over ${ids.found.size}`)
        let read = 0
        for (const id of [...ids.found.values()].slice(0, N))
          if (await w.cues.rekordbox.trackCues(id)) read += 1
        mark('own trackCues done')
        say(`own collection: ${paths.length} paths, ${ids.found.size} ids, ${read} read`)
        await report("trackCues over a copy of Vicent's rekordbox collection", from)
        libs.rekordbox = saved
      }

      ticking = false
      const peak = Math.max(...rss.map(([, b]) => b)) / 1024 / 1024
      say(`\npeak rss ${peak.toFixed(0)} MB`)
      writeFileSync(join(ROOT, 'scale-report.txt'), `${lines.join('\n')}\n`)
    },
    4 * 60 * 60 * 1000,
  )
})
