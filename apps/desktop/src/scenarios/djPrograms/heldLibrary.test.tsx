// @vitest-environment jsdom
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { app, type WebContents } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('../electronFake')).electronFake())
vi.mock('../../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../../main/seratoProcess', () => ({ isSeratoRunning: vi.fn(async () => false) }))
vi.mock('../../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

import { repairDamage } from '../../main/damageRepair'
import { damageDeps } from '../../main/damageWiring'
import { toNmlLocation } from '../../main/ffmpeg'
import {
  duplicateLibraryDeps,
  flushConversionBatch,
  type LibraryHost,
  removalLibraryDeps,
  restoreUnlessHeld,
  syncTagsInLibraries,
} from '../../main/libraryFlushes'
import { createMediaAccess } from '../../main/mediaAccess'
import { beginNmlBatch, recordNmlPatch } from '../../main/nmlBatch'
import { beginRekordboxBatch, recordRekordboxRepoint } from '../../main/rekordboxBatch'
import { createRekordboxQueue, type RekordboxQueue } from '../../main/rekordboxQueue'
import type { BatchResult, QueueOp } from '../../main/rekordboxQueueOps'
import { createSessionBackup } from '../../main/rekordboxSessionBackup'
import { applySeratoBatch } from '../../main/seratoBatch'
import { isSeratoRunning } from '../../main/seratoProcess'
import { repointSerato } from '../../main/seratoRepoint'
import { saveSettings } from '../../main/settings'
import { entryStates, type NmlPatch } from '../../main/traktorNml'
import { bootVolumeName, syncCollection } from '../../main/traktorNmlLibrary'
import { type QueuedNmlPatch, syncQueuedPatches } from '../../main/traktorPatchQueue'
import { applyVirtualdjBatch } from '../../main/virtualdjBatch'
import { virtualdjDriveRoots } from '../../main/virtualdjLibrary'
import { isVirtualdjRunning } from '../../main/virtualdjProcess'
import { repointVirtualdjTracks } from '../../main/virtualdjTrackWrite'
import { DJ_PROGRAMS, type DjProgram } from '../../shared/djProgram'
import { holdOf } from '../../shared/recovery'
import type { RekordboxSyncIssue, Settings } from '../../shared/types'
import { makeTrack, scenarioDir } from '../fixtures'
import { TEST_LIBRARIES } from './libraries'
import type { BatteryTrack } from './testLibrary'

const HOME = join(app.getPath('home'))
const DATA = app.getPath('userData')
const sessions = {
  rekordbox: createSessionBackup({}),
  traktor: createSessionBackup({}),
  engine: createSessionBackup({}),
  serato: createSessionBackup({}),
  virtualdj: createSessionBackup({}),
}
const OFF: Partial<Settings> = {
  syncRekordbox: false,
  addToRekordbox: false,
  syncTraktor: false,
  addToTraktor: false,
  syncEngineDj: false,
  addToEngineDj: false,
  syncSerato: false,
  addToSerato: false,
  syncVirtualdj: false,
  addToVirtualdj: false,
}

// Every file with its bytes and every folder, its copies included.
function everything(dir: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name)
    found[relative(dir, path)] = entry.isDirectory() ? 'folder' : readFileSync(path, 'base64')
  }
  return found
}

interface Bench {
  library: string
  one: BatteryTrack
  two: BatteryTrack
  queue: RekordboxQueue
  traktorQueue: RekordboxQueue<QueuedNmlPatch>
  host: LibraryHost
  told: [DjProgram, RekordboxSyncIssue][]
  applies: () => void
  // Every apply a writer asked for has ended.
  quiet: () => Promise<void>
}

const libraryOf: Record<DjProgram, (s: Partial<Settings>) => string> = {
  rekordbox: (s) => dirname(s.rekordboxDbPath as string),
  traktor: (s) => dirname(s.traktorNmlPath as string),
  engine: (s) => s.engineLibraryDir as string,
  serato: () => join(HOME, 'Music', '_Serato_'),
  virtualdj: (s) => s.virtualdjLibraryDir as string,
}

const memory = () => {
  let stored: string | null = null
  return {
    read: () => stored,
    write: (text: string) => {
      stored = text
    },
    setAside: () => {
      stored = null
    },
  }
}

type Batch = (
  ops: QueueOp[],
  ensureClosed: () => Promise<boolean>,
  stillQueued: (id: string) => boolean,
) => Promise<BatchResult>

const open = async () => false
let benches = 0

async function bench(program: DjProgram, held: boolean): Promise<Bench> {
  rmSync(join(HOME, 'Music'), { recursive: true, force: true })
  benches += 1
  const root = scenarioDir(`held-${program}-${benches}`)
  const tracks = ['One', 'Two'].map((title): BatteryTrack => {
    const path = makeTrack(join(root, 'Crate', `${title}.mp3`), { title, artist: 'Surco' })
    return { format: 'mp3', path, title, artist: 'Surco', durationSec: 4 }
  })
  const settings = TEST_LIBRARIES[program].build({ root, home: HOME }, tracks, 'List')
  const sync = `sync${{ rekordbox: 'Rekordbox', traktor: 'Traktor', engine: 'EngineDj', serato: 'Serato', virtualdj: 'Virtualdj' }[program]}`
  saveSettings({ ...OFF, ...settings, [sync]: true })
  const library = libraryOf[program](settings)
  const common = {
    collection: () => library,
    nodeStamps: async () => ({}),
    onChange: () => {},
    addsTracks: false,
  }
  const batch = async (...[ops, ensureClosed, stillQueued]: Parameters<Batch>) => {
    const broke = ops.some((op) => op.id === 'broke it')
    const shared = { ensureClosed, stillQueued, volumes: join(root, 'Volumes') }
    if (!broke && program === 'serato')
      return applySeratoBatch(ops, {
        ...shared,
        roots: () => [{ dir: library, root: '/' }],
        backupDir: join(DATA, 'serato-backups'),
        rewritten: () => {},
        seratoOpen: open,
      })
    if (!broke && program === 'virtualdj')
      return applyVirtualdjBatch(ops, {
        ...shared,
        roots: () => virtualdjDriveRoots(library, []),
        backupDir: join(DATA, 'virtualdj-backups'),
        virtualdjOpen: open,
      })
    return { ok: false, reason: 'write-unknown' } as const
  }
  const queue = createRekordboxQueue({
    ...common,
    store: memory(),
    applyBatch: (_at, ops, ensureClosed, stillQueued) => batch(ops, ensureClosed, stillQueued),
    repoint: async (_at, list) =>
      program === 'serato'
        ? repointSerato(list, {
            roots: () => [{ dir: library, root: '/' }],
            backupDir: join(DATA, 'serato-backups'),
            seratoOpen: open,
          })
        : program === 'virtualdj'
          ? repointVirtualdjTracks(list, {
              roots: () => virtualdjDriveRoots(library, []),
              backupDir: join(DATA, 'virtualdj-backups'),
              virtualdjOpen: open,
              lengthOf: async () => undefined,
            })
          : [],
  })
  const traktorQueue = createRekordboxQueue<QueuedNmlPatch>({
    ...common,
    store: memory(),
    applyBatch: async () => ({ ok: false, reason: 'write-unknown' }),
    repoint: (nml, patches) =>
      syncQueuedPatches(
        join(nml, 'collection.nml'),
        patches,
        (path, list) => syncCollection(path, list, sessions.traktor),
        bootVolumeName(),
      ),
  })
  const broken: QueueOp = {
    id: 'broke it',
    kind: 'edit',
    edit: { kind: 'rename', playlistId: 'x', name: 'y' },
    stamps: {},
    label: 'y',
  }
  const own = program === 'traktor' ? traktorQueue : queue
  if (held) {
    own.enqueue([broken])
    await own.apply(async () => true)
    own.drop(broken.id)
    expect(own.state().halted).toBe(true)
  }
  const told: Bench['told'] = []
  const host: LibraryHost = {
    ensureClosed: async () => {
      if (held) throw new Error('asked to close it for a write that will not be made')
      return true
    },
    showBlockedDialog: () => {
      throw new Error('said that the program was open')
    },
    reportIssue: (of, issue) => told.push([of, issue]),
    held: (of) => (of === program ? holdOf(own.state()) : undefined),
    hold: (_of, broke) => own.hold(broke),
    provisional: { add: () => {} },
    review: { add: () => {}, list: () => [] },
    rekordboxWitnessed: () => {},
  }
  const going: Promise<unknown>[] = []
  return {
    library,
    one: tracks[0],
    two: tracks[1],
    queue,
    traktorQueue,
    host,
    told,
    applies: () => void going.push(own.apply(async () => true)),
    quiet: async () => {
      await Promise.all(going)
    },
  }
}

const roots = (program: DjProgram, library: string) => () => ({
  serato: program === 'serato' ? [{ dir: library, root: '/' }] : [],
  virtualdj: program === 'virtualdj' ? virtualdjDriveRoots(library, []) : [],
})

const located = (path: string) => {
  const { volume, dir, file } = toNmlLocation(path)
  return { volume: volume || bootVolumeName(), dir, file }
}

const queues = ({ queue, traktorQueue, applies, library }: Bench, program: DjProgram) => ({
  rekordbox: { enqueue: queue.enqueue, applyQuietly: applies },
  engine: { enqueue: queue.enqueue, applyQuietly: applies },
  traktor: { enqueue: traktorQueue.enqueue, state: traktorQueue.state, applyQuietly: applies },
  ...(program === 'serato' && {
    serato: {
      enqueue: queue.enqueue,
      applyQuietly: applies,
      roots: () => roots('serato', library)().serato,
    },
  }),
  ...(program === 'virtualdj' && {
    virtualdj: {
      enqueue: queue.enqueue,
      applyQuietly: applies,
      roots: () => roots('virtualdj', library)().virtualdj,
    },
  }),
})

type Writer = (b: Bench, program: DjProgram) => Promise<unknown>

const WRITERS = {
  // The source is gone by then, in the Trash or replaced, and the library names it still.
  conversion: async (b, program) => {
    const to = makeTrack(join(dirname(b.one.path), 'One.aiff'), { title: 'One', artist: 'Surco' })
    rmSync(b.one.path)
    beginRekordboxBatch()
    beginNmlBatch()
    recordRekordboxRepoint({ from: b.one.path, to, replaced: true })
    const output = toNmlLocation(to)
    recordNmlPatch(
      {
        ...toNmlLocation(b.one.path),
        relocates: true,
        outputVolume: output.volume,
        outputDir: output.dir,
        outputFile: output.file,
      } as NmlPatch,
      { input: b.one.path, output: to },
    )
    return flushConversionBatch(b.host, sessions, queues(b, program))
  },
  'tag sync': async (b, program) => {
    const tagQueue = {
      queue: b.queue,
      isRunning: open,
      onWaiting: () => {},
      onApplied: () => {},
    }
    const result = await syncTagsInLibraries(
      [{ path: b.one.path, fields: { title: { from: 'One', to: 'New One' } } }],
      b.host,
      sessions,
      () => {},
      { ...tagQueue, roots: () => roots(program, b.library)().serato },
      { ...tagQueue, roots: () => roots(program, b.library)().virtualdj },
      queues(b, program).traktor,
    )
    return result[program]
  },
  duplicates: async (b, program) =>
    duplicateLibraryDeps(b.host, sessions, roots(program, b.library)).libraries[program]?.([
      { from: b.one.path, to: b.two.path },
    ]),
  removal: async (b, program) => {
    const step = removalLibraryDeps(b.host, sessions, roots(program, b.library))[program]
    return (await step?.ready([b.one.path])) ? step?.run([b.one.path]) : 'not ready'
  },
  'removal of a lost file': async (b, program) => {
    const step = removalLibraryDeps(b.host, sessions, roots(program, b.library), {
      dropsEngineRow: true,
    })[program]
    return (await step?.ready([b.one.path])) ? step?.run([b.one.path]) : 'not ready'
  },
} satisfies Record<string, Writer>

const ON_HOLD = { blocked: 'write-unknown', ambiguous: [] }

beforeEach(() => mkdirSync(join(HOME, 'Music'), { recursive: true }))

// The copy that puts the library back is the one from before what broke it. Any other write makes
// its own over it, and the steps the DJ was given would then bring back the broken library.
describe.each(DJ_PROGRAMS)('a library of %s on hold', (program) => {
  it.each(['tag sync', 'duplicates', 'removal', 'removal of a lost file'] as const)(
    'takes nothing from a %s, and says so',
    async (writer) => {
      const b = await bench(program, true)
      const before = everything(b.library)
      const answer = await WRITERS[writer](b, program)
      await b.quiet()
      expect(everything(b.library)).toEqual(before)
      expect(existsSync(b.one.path)).toBe(true)
      const waits = writer === 'tag sync' && ['traktor', 'serato', 'virtualdj'].includes(program)
      if (waits) {
        const own = program === 'traktor' ? b.traktorQueue : b.queue
        expect(own.state().items).toHaveLength(1)
        return
      }
      const own = program === 'traktor' ? b.traktorQueue : b.queue
      expect(b.told).toEqual([[program, { ...ON_HOLD, hold: holdOf(own.state()) }]])
      expect(answer).toEqual(
        writer === 'tag sync'
          ? { outcome: 'failed' }
          : writer === 'duplicates'
            ? ['failed']
            : program === 'rekordbox'
              ? ['skipped']
              : 'not ready',
      )
    },
  )

  // Without it the track would be lost to the DJ: its old file is no longer there.
  it('keeps in its queue where a converted track went, and follows it with Apply now', async () => {
    const b = await bench(program, true)
    const before = everything(b.library)
    await WRITERS.conversion(b, program)
    await b.quiet()
    expect(everything(b.library)).toEqual(before)
    const own = program === 'traktor' ? b.traktorQueue : b.queue
    expect(own.state().items).toEqual([
      expect.objectContaining({ parts: expect.arrayContaining([{ kind: 'repoint' }]) }),
    ])
    expect(b.told).toEqual([])
  })

  // What keeps the tests above honest: off hold, each of these does write.
  it.each(Object.keys(WRITERS) as (keyof typeof WRITERS)[])(
    'takes a %s once off hold',
    async (writer) => {
      const b = await bench(program, false)
      const before = everything(b.library)
      await WRITERS[writer](b, program)
      await b.quiet()
      expect(everything(b.library)).not.toEqual(before)
    },
  )

  it('is not put back by the Undo of a transfer, which would take the copy of its steps', async () => {
    const b = await bench(program, true)
    const restore = vi.fn(async () => ({ ok: true }) as const)
    expect(await restoreUnlessHeld(b.host, program, restore)).toEqual({
      ok: false,
      reason: 'write-unknown',
    })
    expect(restore).not.toHaveBeenCalled()
    expect(b.told).toEqual([[program, { ...ON_HOLD, hold: b.host.held(program) }]])
    const free = await bench(program, false)
    expect(await restoreUnlessHeld(free.host, program, restore)).toEqual({ ok: true })
  })
})

// From the first of its files written, the disk takes nothing more: nor the undo.
function freezesAfterTheFirst(program: 'serato' | 'virtualdj', folder: string): () => void {
  const before = JSON.stringify(everything(folder))
  const all = () =>
    readdirSync(folder, { withFileTypes: true, recursive: true })
      .map((entry) => ({ path: join(entry.parentPath, entry.name), dir: entry.isDirectory() }))
      .concat({ path: folder, dir: true })
  vi.mocked(program === 'serato' ? isSeratoRunning : isVirtualdjRunning).mockImplementation(
    async () => {
      if (JSON.stringify(everything(folder)) !== before)
        for (const { path, dir } of all()) chmodSync(path, dir ? 0o555 : 0o444)
      return false
    },
  )
  return () => {
    for (const { path, dir } of all()) chmodSync(path, dir ? 0o755 : 0o644)
    vi.mocked(program === 'serato' ? isSeratoRunning : isVirtualdjRunning).mockImplementation(open)
  }
}

// Serato and VirtualDJ write several files, and these two do not go through their queue.
describe.each(['serato', 'virtualdj'] as const)('a write of %s that breaks half way', (program) => {
  it.each(['duplicates', 'removal'] as const)(
    'leaves the library on hold after a %s, with the copies that put it back',
    async (writer) => {
      const b = await bench(program, false)
      const folder = program === 'serato' ? b.library : join(b.library, 'MyLists')
      if (program === 'virtualdj')
        cpSync(join(folder, 'List.vdjfolder'), join(folder, 'Another.vdjfolder'))
      const before = everything(folder)
      const thaw = freezesAfterTheFirst(program, folder)
      try {
        await WRITERS[writer](b, program)
      } finally {
        thaw()
      }
      expect(everything(folder)).not.toEqual(before)
      const hold = holdOf(b.queue.state())
      expect(hold?.waits).toBe(false)
      expect(b.told).toEqual([[program, { ...ON_HOLD, hold }]])
      for (const { path, copies } of hold?.broke.flatMap((s) => s.files) ?? []) {
        rmSync(path, { recursive: true, force: true })
        if (copies[0].path) cpSync(copies[0].path, path, { recursive: true })
      }
      expect(everything(folder)).toEqual(before)
      b.told.length = 0
      expect(await WRITERS.duplicates(b, program)).toEqual(['failed'])
      expect(b.told).toEqual([[program, { ...ON_HOLD, hold }]])
    },
  )
})

// The review says that the repair waits, as with the program open.
describe.each(['traktor', 'engine'] as const)('a repair of damage in %s', (program) => {
  const repair = async (held: boolean) => {
    const b = await bench(program, held)
    const before = everything(b.library)
    const mediaAccess = createMediaAccess()
    mediaAccess.allow(b.one.path)
    const deps = damageDeps({
      mediaAccess,
      tmp: { track: () => {}, untrack: () => {} } as never,
      hostFor: () => b.host,
      sessions,
      beginMoment: () => {},
      backups: async () => [],
      traktorQueue: queues(b, program).traktor,
      engineQueue: queues(b, program).engine,
    }).repairDeps({} as WebContents)
    const entry = located(b.one.path)
    const [entryState] =
      program === 'traktor'
        ? entryStates(
            readFileSync(join(b.library, 'collection.nml'), 'utf8'),
            [entry as NmlPatch],
            bootVolumeName(),
          )
        : ['']
    const outcomes = await repairDamage(
      [
        {
          id: 'one',
          repair:
            program === 'traktor'
              ? {
                  target: 'traktor',
                  path: b.one.path,
                  addMs: -20,
                  entry: { ...entry, entryState: entryState as string },
                }
              : {
                  target: 'engine',
                  path: b.one.path,
                  fileBytes: statSync(b.one.path).size,
                  expectTrackData: { sampleRate: 44100, sampleCount: 1 },
                  trimmedMs: 0,
                },
        },
      ],
      deps,
    )
    await b.quiet()
    return {
      b,
      outcomes,
      changed: JSON.stringify(everything(b.library)) !== JSON.stringify(before),
    }
  }

  it('waits in its queue while the library is on hold', async () => {
    const { b, outcomes, changed } = await repair(true)
    expect(changed).toBe(false)
    expect(outcomes).toEqual([{ id: 'one', state: 'pending' }])
    const own = program === 'traktor' ? b.traktorQueue : b.queue
    expect(own.state().items).toHaveLength(1)
  })

  it('reaches the library when it is not', async () => {
    const { outcomes } = await repair(false)
    expect(outcomes[0].state).not.toBe('pending')
  })
})
