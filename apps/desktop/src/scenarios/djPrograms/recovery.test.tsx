// @vitest-environment jsdom
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// From the moment it is armed, a library takes `lets` more files put in place and then nothing, as
// a disk that goes away half way: neither the rest of the write nor its undo gets through. With a
// half, the next one is written beside its place and stays there.
const disk = vi.hoisted(() => ({
  library: '',
  lets: Number.POSITIVE_INFINITY,
  unplug: undefined as (() => void) | undefined,
  gate(name: string, args: unknown[]): void {
    const moves = name.startsWith('rename') || name.startsWith('copyFile')
    const path = String(args[moves ? 1 : 0])
    if (!this.library || !path.startsWith(this.library)) return
    const renames = name.startsWith('rename')
    if (this.lets <= 0 || (renames && this.lets < 1)) {
      this.lets = 0
      this.unplug?.()
      this.unplug = undefined
      throw Object.assign(new Error('disk gone'), { code: 'EIO' })
    }
    if (renames) this.lets--
  },
}))

vi.mock('electron', async () => (await import('../electronFake')).electronFake())
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const gated = Object.fromEntries(
    (['renameSync', 'copyFileSync', 'writeFileSync', 'rmSync'] as const).map((name) => [
      name,
      (...args: unknown[]) => {
        disk.gate(name, args)
        return (fs[name] as (...a: unknown[]) => unknown)(...args)
      },
    ]),
  )
  return { ...fs, ...gated }
})
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  const gated = Object.fromEntries(
    (['rename', 'copyFile', 'writeFile'] as const).map((name) => [
      name,
      async (...args: unknown[]) => {
        disk.gate(name, args)
        return (fs[name] as (...a: unknown[]) => unknown)(...args)
      },
    ]),
  )
  return { ...fs, ...gated }
})
vi.mock('../../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { applyEngineCuesBatch } from '../../main/engineCuesWrite'
import { libraryBackupRoot } from '../../main/libraryBackups'
import { repointRekordbox } from '../../main/libraryFlushes'
import { applyEditOps } from '../../main/playlistEditApply'
import { openRekordboxDb } from '../../main/rekordboxDb'
import { applyRekordboxBatch } from '../../main/rekordboxPlaylistWrite'
import {
  createRekordboxQueue,
  fileStore,
  type QueueApply,
  type QueueDeps,
} from '../../main/rekordboxQueue'
import { appliedNotice, pressedNotice } from '../../main/rekordboxQueueIpc'
import type { BatchResult, CommentOp, EditOp, QueueOp, TagsOp } from '../../main/rekordboxQueueOps'
import { createSessionBackup } from '../../main/rekordboxSessionBackup'
import { applySeratoBatch } from '../../main/seratoBatch'
import { repointSerato } from '../../main/seratoRepoint'
import { applyTraktorBatch } from '../../main/traktorCuesWrite'
import { applyVirtualdjBatch } from '../../main/virtualdjBatch'
import { virtualdjDriveRoots } from '../../main/virtualdjLibrary'
import { repointVirtualdjTracks } from '../../main/virtualdjTrackWrite'
import { useRecovery } from '../../renderer/src/hooks/useRecovery'
import {
  PROGRAM_QUEUES,
  type QueueSource,
  useRekordboxQueue,
} from '../../renderer/src/hooks/useRekordboxQueue'
import i18n from '../../renderer/src/i18n'
import { createActionLineStore, type FailureTold } from '../../renderer/src/lib/actionLine'
import { tellEdit } from '../../renderer/src/lib/editRefused'
import { recoveryText } from '../../renderer/src/lib/recovery'
import { installApi } from '../../renderer/src/test/api'
import type { DjProgram } from '../../shared/djProgram'
import { holdOf, storesOf } from '../../shared/recovery'
import type {
  RekordboxPlaylistEdit,
  RekordboxQueueApplied,
  RekordboxQueueState,
} from '../../shared/types'
import { scenarioDir } from '../fixtures'
import { TEST_LIBRARIES } from './libraries'
import type { BatteryTrack } from './testLibrary'

afterEach(() => {
  cleanup()
  disk.library = ''
  disk.lets = Number.POSITIVE_INFINITY
  disk.unplug = undefined
})

// A day goes by before each try, as the steps tell one failure from another by its time.
const DAY_MS = 24 * 60 * 60 * 1000
let days = 0
beforeEach(() => {
  const now = Date.now
  days = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + days * DAY_MS)
})
afterEach(() => {
  vi.mocked(Date.now).mockRestore()
})

const gone = (library: string, lets: number): void => {
  disk.library = library
  disk.lets = lets
}
const back = (): void => gone('', Number.POSITIVE_INFINITY)

// Every file with its bytes and every folder, as the DJ would find it.
function everything(dir: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name)
    found[relative(dir, path)] = entry.isDirectory() ? 'folder' : readFileSync(path, 'base64')
  }
  return found
}

function tracksIn(dir: string): BatteryTrack[] {
  mkdirSync(dir, { recursive: true })
  return ['One', 'Two'].map((title) => {
    const path = join(dir, `${title}.mp3`)
    writeFileSync(path, 'audio')
    return { format: 'mp3' as const, path, title, artist: 'Surco', durationSec: 8 }
  })
}

const create = (name: string): EditOp => ({
  id: `create ${name}`,
  kind: 'edit',
  edit: { kind: 'create', parentId: 'root', name, folder: false } satisfies RekordboxPlaylistEdit,
  stamps: {},
  label: name,
})
const rename = (playlistId: string, name: string): EditOp => ({
  id: `rename ${playlistId}`,
  kind: 'edit',
  edit: { kind: 'rename', playlistId, name } satisfies RekordboxPlaylistEdit,
  stamps: {},
  label: name,
})
const addTo = (playlistId: string, { path }: BatteryTrack): EditOp => ({
  id: `add ${path}`,
  kind: 'edit',
  edit: {
    kind: 'add',
    playlistId,
    tracks: [{ paths: [path] }],
  } satisfies RekordboxPlaylistEdit,
  stamps: {},
  label: playlistId,
})
const retitle = (track: BatteryTrack, title: string): TagsOp => ({
  id: `title ${title}`,
  kind: 'tags',
  path: track.path,
  label: track.title,
  fields: { tsng: title },
})

type Write = (
  ops: QueueOp[],
  ensureClosed: () => Promise<boolean>,
  stillQueued: (id: string) => boolean,
) => Promise<BatchResult>

type Repoint = QueueDeps['repoint']

interface Bench {
  // The folder the program reads.
  library: string
  tracks: BatteryTrack[]
  data: string
  // The write as it is in the app, and one that leaves the library neither saved nor undone.
  write: Write
  breaks: Write
  // One that fails and is undone, so the library is as it was.
  undone: Write
  // As a conversion moves it to the file it made.
  repoint?: Repoint
  // A batch in several writes: the first goes in and the second breaks.
  splits?: Write
}

const closed = async (): Promise<boolean> => true
const open = async (): Promise<boolean> => false

function bench(program: DjProgram): Bench {
  const root = realpathSync(scenarioDir(`recovery-${program}`))
  const home = join(root, 'home')
  const tracks = tracksIn(join(root, 'Music'))
  const settings = TEST_LIBRARIES[program].build({ root, home }, tracks, 'Battery')
  const data = join(root, 'data')
  const session = createSessionBackup({})
  const shared = { ensureClosed: closed, sessionBackup: (path: string) => session.ensure(path) }
  if (program === 'virtualdj') {
    const library = settings.virtualdjLibraryDir as string
    // A folder of lists the DJ emptied is one too, and no file of it goes into a copy.
    mkdirSync(join(library, 'MyLists', 'Emptied'))
    const write: Write = (ops, ensureClosed, stillQueued) =>
      applyVirtualdjBatch(ops, {
        roots: () => virtualdjDriveRoots(library, []),
        volumes: join(root, 'Volumes'),
        backupDir: join(data, 'virtualdj-backups'),
        ensureClosed,
        stillQueued,
        virtualdjOpen: open,
      })
    const repoint: Repoint = (_at, repoints) =>
      repointVirtualdjTracks(repoints, {
        roots: () => virtualdjDriveRoots(library, []),
        backupDir: join(data, 'virtualdj-backups'),
        virtualdjOpen: open,
        lengthOf: async () => undefined,
      })
    return {
      library,
      tracks,
      data,
      write,
      breaks: broken(library, 1, write),
      undone: undone(library, write),
      repoint,
    }
  }
  if (program === 'serato') {
    const library = join(home, 'Music', '_Serato_')
    const write: Write = (ops, ensureClosed, stillQueued) =>
      applySeratoBatch(ops, {
        roots: () => [{ dir: library, root: '/' }],
        volumes: join(root, 'Volumes'),
        backupDir: join(data, 'serato-backups'),
        ensureClosed,
        stillQueued,
        rewritten: () => {},
        seratoOpen: open,
      })
    const repoint: Repoint = (_at, repoints) =>
      repointSerato(repoints, {
        roots: () => [{ dir: library, root: '/' }],
        backupDir: join(data, 'serato-backups'),
        seratoOpen: open,
      })
    return {
      library,
      tracks,
      data,
      write,
      breaks: broken(library, 2, write),
      undone: undone(library, write),
      repoint,
    }
  }
  if (program === 'rekordbox') {
    const path = settings.rekordboxDbPath as string
    const library = dirname(path)
    const write: Write = (ops, ensureClosed, stillQueued) =>
      applyRekordboxBatch(path, ops, {
        ...shared,
        ensureClosed,
        stillQueued,
        realPath: realpathSync,
      })
    // A reader left open keeps the commit from going in, once the XML is already the new one.
    const breaksAt =
      (at: 'first' | 'last', perWrite?: number): Write =>
      async (ops, ensureClosed, stillQueued) => {
        let asked = ''
        const reader = openRekordboxDb(path, { readonly: true })
        try {
          return await applyRekordboxBatch(path, ops, {
            ...shared,
            ensureClosed,
            stillQueued: (id) => {
              asked = id
              return stillQueued(id)
            },
            realPath: realpathSync,
            perWrite,
            onWrite: () => {
              if (at === 'last' && asked !== ops.at(-1)?.id) return
              reader?.exec('BEGIN')
              reader?.prepare('SELECT count(*) FROM djmdPlaylist').get()
              // With a log a reader keeps nothing out, and it is the XML that does not go in.
              gone(library, reader?.pragma('journal_mode', { simple: true }) === 'wal' ? 0 : 1)
            },
            onRollback: () => {
              throw new Error('disk gone')
            },
          })
        } finally {
          reader?.close()
          back()
        }
      }
    const repoint: Repoint = (_at, repoints) =>
      repointRekordbox(path, repoints, { rekordbox: session }, { add: () => {} })
    const undone: Write = (ops, ensureClosed, stillQueued) =>
      applyRekordboxBatch(path, ops, {
        ...shared,
        ensureClosed,
        stillQueued,
        realPath: realpathSync,
        onWrite: () => {
          throw new Error('disk full')
        },
      })
    return {
      library,
      tracks,
      data,
      write,
      breaks: breaksAt('first'),
      undone,
      repoint,
      splits: breaksAt('last', 1),
    }
  }
  const path =
    program === 'traktor'
      ? (settings.traktorNmlPath as string)
      : join(settings.engineLibraryDir as string, 'Database2', 'm.db')
  const write: Write = (ops) =>
    program === 'traktor'
      ? applyTraktorBatch(path, ops, { ensureClosed: closed, session })
      : applyEngineCuesBatch(settings.engineLibraryDir as string, ops, shared)
  // These two writers put the whole file in place at once and have nothing to undo, so none of
  // them answers this today: the damage is made here, over the file their real write left.
  const breaks: Write = async (ops, ensureClosed, stillQueued) => {
    const result = await write(ops, ensureClosed, stillQueued)
    if (!result.ok || !result.wrote) return result
    writeFileSync(path, readFileSync(path).subarray(0, 100))
    return { ok: false, reason: 'write-unknown' }
  }
  return { library: dirname(path), tracks, data, write, breaks, undone: write }
}

const broken =
  <A extends unknown[], R>(library: string, lets: number, write: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    gone(library, lets)
    try {
      return await write(...args)
    } finally {
      back()
    }
  }

// The disk fails once and then takes everything again, the undo with it.
const undone =
  (library: string, write: Write): Write =>
  async (...args) => {
    gone(library, 0.5)
    disk.unplug = back
    try {
      return await write(...args)
    } finally {
      back()
    }
  }

// The queue as the app builds it, with the window that hears it: what it tells goes through the
// notices of main to the hooks that open the dialog.
function app(program: DjProgram, { library, data, write, repoint }: Bench) {
  mkdirSync(data, { recursive: true })
  installApi({})
  const heard = new Set<(applied: RekordboxQueueApplied) => void>()
  const shown = new Set<(state: RekordboxQueueState) => void>()
  let writes = write
  let isClosed = true
  let repoints = repoint ?? (async () => [])
  const leftOut: string[] = []
  const queue = createRekordboxQueue({
    store: fileStore(join(data, 'queue.json')),
    collection: () => library,
    stores: storesOf(program),
    applyBatch: (_path, ops, ensureClosed, stillQueued) => writes(ops, ensureClosed, stillQueued),
    repoint: (...args) => repoints(...args),
    nodeStamps: async () => ({}),
    onLeftOut: (paths) => leftOut.push(...paths),
    onChange: (state) => {
      for (const show of shown) show(structuredClone(state))
    },
    ...(program === 'rekordbox' ? { ordered: true as const } : { addsTracks: false }),
  } satisfies QueueDeps)
  const source: QueueSource = {
    ...PROGRAM_QUEUES[program].source,
    read: async () => structuredClone(queue.state()),
    onChanged: (cb) => {
      shown.add(cb)
      return () => shown.delete(cb)
    },
    onApplied: (cb) => {
      heard.add(cb)
      return () => heard.delete(cb)
    },
    ready: async () => {},
    onIssue: () => () => {},
    applyNow: async () => {
      const result = await queue.apply(async () => isClosed, { manual: true })
      answers.push(result)
      return pressedNotice(result)
    },
  }
  const opened: string[] = []
  const answers: QueueApply[] = []
  const told: FailureTold[] = []
  const line = createActionLineStore((failure) => told.push(failure))
  const client = new QueryClient()
  const hook = renderHook(
    () => {
      const handle = useRekordboxQueue(
        line,
        () => {},
        () => {},
        source,
      )
      const see = useRecovery(line, (of, hold) => opened.push(recoveryText(i18n.t, of, hold)), {
        [program]: holdOf(handle.state),
      })
      return { handle, see }
    },
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  )
  return {
    queue,
    leftOut,
    opened,
    answers,
    told,
    line,
    hook,
    using: (next: Write) => {
      writes = next
    },
    repointing: (next: Repoint) => {
      repoints = next
    },
    // As the program closing does.
    applies: async (ops: QueueOp[] = []): Promise<QueueApply> => {
      if (ops.length > 0) queue.enqueue(ops)
      days += 1
      let result: QueueApply = { status: 'empty' }
      await act(async () => {
        result = await queue.apply(closed)
        const notice = appliedNotice(result)
        if (notice) for (const hear of heard) hear(notice)
      })
      return result
    },
    // As a list edited in the window does.
    edits: async (op: EditOp): Promise<void> => {
      await act(async () => {
        const [result] = await applyEditOps({ isRunning: open, queue }, [op])
        tellEdit(program, result)
      })
    },
    pressesApply: async (): Promise<void> => {
      days += 1
      isClosed = true
      await act(async () => {
        await hook.result.current.handle.applyNow()
      })
    },
    pressesApplyWithItOpen: async (): Promise<void> => {
      isClosed = false
      await act(async () => {
        await hook.result.current.handle.applyNow()
      })
    },
    fromThePill: (): string => {
      act(() => hook.result.current.see(program))
      return opened.at(-1) as string
    },
  }
}

// Does with the files what each step says, and nothing it does not. What is moved goes to `aside`.
// `back` is when the DJ had last put the library back, if he had. Answers when he did this time.
function follow(text: string, library: string, aside: string, back = 0): number {
  const steps = text
    .split(/^\d+\. /m)
    .slice(1)
    .map((step) => step.trimEnd().split('\n'))
  // What is done in the program comes after the last step.
  while (!steps.at(-1)?.join(' ').includes('Discard')) expect(steps.pop()).toBeDefined()
  steps.pop()
  const dated = text.includes(i18n.t('recovery.again'))
  const moveOut = (path: string): void => {
    let place = join(aside, basename(path))
    for (let n = 2; existsSync(place); n++) place = join(aside, `${basename(path)} ${n}`)
    renameSync(path, place)
  }
  // Nothing is ever put over something that is there.
  const put = (from: string, to: string): void => {
    expect(existsSync(to), to).toBe(false)
    cpSync(from, to, { recursive: true })
  }
  const isPath = (line: string): boolean => line.startsWith('/')
  for (const [move, ...rest] of steps) {
    expect(move).toBe('Move out of its folder, if still there')
    const end = rest.findIndex((line) => /^(and then|before) /.test(line))
    const paths = (end === -1 ? rest : rest.slice(0, end)).map((path) =>
      isPath(path) ? path : join(library, path),
    )
    // Each copy the step gives, with the failure it is from before.
    const given: { at: number; from: string[] }[] = dated ? [] : [{ at: 0, from: [] }]
    for (const line of end === -1 ? [] : rest.slice(end)) {
      const when = line.match(/^before the failure on (.+?[AP]M)/)
      if (when) given.push({ at: Date.parse(when[1].replace(/\s/g, ' ')), from: [] })
      else if (isPath(line)) given.at(-1)?.from.push(line)
    }
    const chosen = dated ? given.find(({ at }) => at > back) : given[0]
    if (!chosen) continue
    for (const path of paths) if (existsSync(path)) moveOut(path)
    const oneCopy = rest[end]?.match(
      /^and then put in its place, with the name (\S+), a copy of (\S+),/,
    )
    if (oneCopy) {
      const found = readdirSync(libraryBackupRoot(), { recursive: true, encoding: 'utf8' })
        .filter((name) => basename(name) === oneCopy[2] && name.startsWith(basename(library)))
        .map((name) => join(libraryBackupRoot(), name))
      expect(found).toHaveLength(1)
      put(found[0], join(library, oneCopy[1]))
      continue
    }
    const name = rest.at(-1)?.match(/^and name it (.+)$/)?.[1]
    for (const from of chosen.from) put(from, join(dirname(paths[0]), name ?? basename(from)))
  }
  return Date.now()
}

const databaseOf = (library: string): string => join(library, 'database.xml')
const listsOf = (library: string): string => join(library, 'MyLists')

describe('the steps of VirtualDJ, which keeps its lists apart from its database', () => {
  const start = () => {
    const made = bench('virtualdj')
    return { ...made, app: app('virtualdj', made), noWrite: broken(made.library, 0, made.write) }
  }

  // A list edited while the database is on hold is turned down with nothing tried.
  it('stay on the database when a list edited afterwards is turned down by the hold', async () => {
    const { app, library, tracks, noWrite } = start()
    app.using(noWrite)
    await app.applies([retitle(tracks[0], 'Held')])
    expect(app.opened).toHaveLength(1)
    await app.edits(create('Later'))
    for (const text of [app.opened[0], app.told.at(-1)?.whole, app.fromThePill()]) {
      expect(text).toContain(databaseOf(library))
      expect(text).not.toContain('MyLists')
    }
  })

  // The queue writes lists too, and it is the one that answers.
  it('are those of the lists when the queue fails at them', async () => {
    const { app, library, breaks } = start()
    app.using(breaks)
    await app.applies([create('New')])
    for (const text of [app.opened[0], app.told[0].whole, app.fromThePill()]) {
      expect(text).toContain(listsOf(library))
      expect(text).not.toContain('database.xml')
    }
  })

  // An edit writes the whole queue with it, its database first.
  it('are those of the database when a list is edited and what waited is what fails', async () => {
    const { app, library, tracks, noWrite } = start()
    app.queue.enqueue([retitle(tracks[0], 'Waiting')])
    app.using(noWrite)
    await app.edits(create('New'))
    expect(app.opened).toHaveLength(1)
    for (const text of [app.opened[0], app.told[0].whole, app.fromThePill()]) {
      expect(text).toContain(databaseOf(library))
      expect(text).not.toContain('MyLists')
    }
  })

  it('are the same after Surco is opened again', async () => {
    const made = start()
    made.app.using(made.breaks)
    await made.app.applies([create('New')])
    cleanup()
    const again = app('virtualdj', made)
    await act(async () => {})
    expect(again.opened).toEqual([])
    expect(again.fromThePill()).toBe(made.app.opened[0])
  })

  // Surco 1.62 and before kept only that it was on hold.
  it('give both copies and say which one is needed when an earlier version left the hold', async () => {
    const made = start()
    made.app.using(made.breaks)
    await made.app.applies([create('New')])
    cleanup()
    const path = join(made.data, 'queue.json')
    const file = JSON.parse(readFileSync(path, 'utf8'))
    for (const queue of file.queues) delete queue.broke
    writeFileSync(path, JSON.stringify(file))
    const again = app('virtualdj', made)
    await act(async () => {})
    const text = again.fromThePill()
    expect(text).toContain(i18n.t('recovery.unsure'))
    expect(text).toContain('database.xml')
    expect(text).toContain('MyLists')
  })

  // The DJ presses Apply now without putting anything back, and it is the database that fails.
  it('add those of a second part that breaks inside one hold', async () => {
    const { app, library, tracks, breaks, noWrite } = start()
    app.using(breaks)
    await app.applies([create('New')])
    app.queue.enqueue([retitle(tracks[0], 'Waiting')])
    app.using(noWrite)
    await app.pressesApply()
    expect(app.opened).toHaveLength(2)
    expect(app.opened[1]).toContain(databaseOf(library))
    expect(app.opened[1]).toContain(listsOf(library))
  })

  // Going back to the copy of before the hold would undo what that write has just put in.
  it('let go of the database once a later try writes it, though the lists then fail', async () => {
    const { app, library, tracks, write, noWrite } = start()
    app.using(noWrite)
    await app.applies([retitle(tracks[0], 'Waiting'), create('New')])
    expect(app.opened[0]).toContain(databaseOf(library))
    app.using(broken(library, 2, write))
    await app.pressesApply()
    expect(app.opened).toHaveLength(2)
    expect(app.opened[1]).toContain(listsOf(library))
    expect(app.opened[1]).not.toContain('database.xml')
  })
})

const CHANGES: Record<DjProgram, (tracks: BatteryTrack[]) => QueueOp[]> = {
  rekordbox: () => [create('New')],
  traktor: () => [create('New')],
  engine: () => [create('New')],
  serato: ([one]) => [retitle(one, 'Renamed'), create('New'), create('Other')],
  virtualdj: () => [create('New')],
}

const halfWritten = async (program: DjProgram, ops: (tracks: BatteryTrack[]) => QueueOp[]) => {
  const made = bench(program)
  const before = everything(made.library)
  const surco = app(program, made)
  surco.using(made.breaks)
  const result = await surco.applies(ops(made.tracks))
  expect(result).toMatchObject({ status: 'refused', reason: 'write-unknown' })
  expect(everything(made.library)).not.toEqual(before)
  return { ...made, before, surco }
}

describe('doing what the dialog says', () => {
  it.each(Object.entries(CHANGES) as [DjProgram, (typeof CHANGES)[DjProgram]][])(
    'leaves the library of %s as it was before the write, and Apply now works after',
    async (program, ops) => {
      const { library, data, before, surco, write } = await halfWritten(program, ops)
      const aside = join(data, 'aside')
      mkdirSync(aside)
      follow(surco.opened[0], library, aside)
      expect(everything(library)).toEqual(before)
      surco.using(write)
      await surco.pressesApply()
      expect(surco.queue.state()).toEqual({ tracks: 0, changes: 0, items: [] })
      expect(surco.line.getState().failures).toEqual([])
      expect(everything(library)).not.toEqual(before)
    },
    // rekordbox's commit waits five seconds for the reader that keeps it out.
    20_000,
  )

  it('leaves the database of VirtualDJ as it was, with nothing of the write beside it', async () => {
    const made = bench('virtualdj')
    const before = everything(made.library)
    const surco = app('virtualdj', made)
    surco.using(broken(made.library, 0.5, made.write))
    await surco.applies([retitle(made.tracks[0], 'Renamed')])
    expect(everything(made.library)).not.toEqual(before)
    follow(surco.opened[0], made.library, made.data)
    expect(everything(made.library)).toEqual(before)
    surco.using(made.write)
    await surco.pressesApply()
    expect(readFileSync(databaseOf(made.library), 'utf8')).toContain('Renamed')
  })

  // Removals, tag changes and duplicates go to these libraries without the queue, and leave a
  // newer copy of a library already half written.
  it.each(['serato', 'virtualdj'] as const)(
    'goes back to the copy of that write in %s, though a later one left a newer copy',
    async (program) => {
      const { library, data, before, surco, write } = await halfWritten(program, CHANGES[program])
      await write([create('By another way')], closed, () => true)
      follow(surco.opened[0], library, data)
      const found = everything(library)
      for (const [name, bytes] of Object.entries(before)) expect(found[name], name).toBe(bytes)
    },
  )
})

describe('following the steps destroys nothing', () => {
  // Serato's library of a drive that goes away half way through a write.
  const unplugged = async () => {
    const root = realpathSync(scenarioDir('recovery-unplugged'))
    const drive = join(root, 'USB')
    const away = join(root, 'USB out')
    const tracks = tracksIn(join(root, 'Music'))
    TEST_LIBRARIES.serato.build({ root, home: root }, tracks, 'Battery')
    const library = join(drive, '_Serato_')
    mkdirSync(drive)
    renameSync(join(root, 'Music', '_Serato_'), library)
    writeFileSync(join(library, 'Subcrates', 'Never touched.crate'), 'mine')
    const before = everything(library)
    const roots = () => (existsSync(library) ? [{ dir: library, root: '/' }] : [])
    const data = join(root, 'data')
    const write: Write = (ops, ensureClosed, stillQueued) =>
      applySeratoBatch(ops, {
        roots,
        volumes: join(root, 'Volumes'),
        backupDir: join(data, 'serato-backups'),
        ensureClosed,
        stillQueued,
        rewritten: () => {},
        seratoOpen: open,
      })
    const surco = app('serato', {
      library,
      tracks,
      data,
      write,
      breaks: write,
      undone: write,
    })
    surco.using(async (...args) => {
      disk.unplug = () => renameSync(drive, away)
      try {
        return await broken(library, 2, write)(...args)
      } finally {
        renameSync(away, drive)
      }
    })
    await surco.applies([...CHANGES.serato(tracks), rename('Battery', 'Renamed list')])
    return { surco, library, tracks, before, data, write }
  }

  it('keeps every crate the write never touched when the drive went away during it', async () => {
    const { surco, library, before, data, write } = await unplugged()
    follow(surco.opened[0], library, data)
    expect(everything(library)).toEqual(before)
    surco.using(write)
    await surco.pressesApply()
    expect(surco.queue.state().items).toEqual([])
  })

  it('gives back what the DJ did on a drive that came back, when a second try breaks', async () => {
    const { surco, library, tracks, data, write } = await unplugged()
    const back = follow(surco.opened[0], library, asideOf(data))
    const since = retitle(tracks[1], 'Since the drive came back')
    expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
    const worked = everything(library)
    surco.using(broken(library, 2, write))
    await surco.pressesApply()
    const there = everything(library)
    const aside = asideOf(data, 'second')
    follow(surco.fromThePill(), library, aside, back)
    expect(everything(library)).toEqual(worked)
    expect(lost(there, library, aside)).toEqual([])
  })

  // The crate was going to be made and never was, so one of that name is the DJ's.
  it('does not name what the write had only planned', async () => {
    const { surco } = await unplugged()
    expect(surco.opened[0]).not.toContain('Other.crate')
  })

  // No file of it goes into a copy, so there is nothing to put back: VirtualDJ makes the folder.
  it('moves away the lists of a VirtualDJ that had none, and Apply now works after', async () => {
    const made = bench('virtualdj')
    const lists = listsOf(made.library)
    rmSync(lists, { recursive: true })
    mkdirSync(lists)
    const surco = app('virtualdj', made)
    surco.using(made.breaks)
    await surco.applies([create('New')])
    const there = everything(made.library)
    const aside = asideOf(made.data)
    follow(surco.opened[0], made.library, aside)
    expect(existsSync(lists)).toBe(false)
    expect(lost(there, made.library, aside)).toEqual([])
    surco.using(made.write)
    await surco.pressesApply()
    expect(readdirSync(lists)).toContain('New.vdjfolder')
  })

  it('keeps what of the lists of VirtualDJ never went into the copy, and the lists made since', async () => {
    const made = bench('virtualdj')
    const lists = listsOf(made.library)
    writeFileSync(join(made.data, '..', 'elsewhere.vdjfolder'), 'linked')
    symlinkSync(join(made.data, '..', 'elsewhere.vdjfolder'), join(lists, 'Linked.vdjfolder'))
    const surco = app('virtualdj', made)
    surco.using(made.breaks)
    await surco.applies([create('New')])
    writeFileSync(join(lists, 'Made since.vdjfolder'), 'since')
    const aside = join(made.data, 'aside')
    mkdirSync(aside)
    follow(surco.opened[0], made.library, aside)
    expect(existsSync(join(aside, 'MyLists', 'Linked.vdjfolder'))).toBe(true)
    expect(existsSync(join(aside, 'MyLists', 'Made since.vdjfolder'))).toBe(true)
  })
})

describe('a second write that breaks inside one hold', () => {
  // The DJ may put the library back days later, with Surco in use meanwhile.
  it.each(['serato', 'virtualdj'] as const)(
    'finds the copy of %s the steps name, however many were made after it',
    async (program) => {
      const { library, tracks, data, before, surco, write } = await halfWritten(
        program,
        CHANGES[program],
      )
      const another = (name: string): QueueOp =>
        program === 'serato' ? retitle(tracks[0], name) : create(name)
      for (let n = 0; n < 25; n++) await write([another(`After ${n}`)], closed, () => true)
      follow(surco.opened[0], library, data)
      const found = everything(library)
      for (const [name, bytes] of Object.entries(before)) expect(found[name], name).toBe(bytes)
      // Once it is off hold its copy is one more of them.
      surco.queue.discard()
      for (let n = 0; n < 25; n++) await write([another(`Later ${n}`)], closed, () => true)
      const copies = join(data, program === 'serato' ? 'serato-backups' : 'virtualdj-backups/lists')
      expect(readdirSync(copies)).toHaveLength(20)
    },
  )

  const PROGRAMS = ['rekordbox', 'serato', 'virtualdj'] as const

  // Its own copy is of the library the first one left half written.
  it.each(PROGRAMS)(
    'goes back to the first copy of %s when nobody put it back',
    async (program) => {
      const { library, tracks, data, before, surco } = await halfWritten(program, CHANGES[program])
      surco.queue.enqueue([
        create('Later'),
        ...(program === 'serato' ? [retitle(tracks[1], 'Later')] : []),
      ])
      await surco.pressesApply()
      expect(surco.opened).toHaveLength(2)
      const aside = join(data, 'aside')
      mkdirSync(aside)
      follow(surco.opened[1], library, aside)
      expect(everything(library)).toEqual(before)
    },
    20_000,
  )
})

// A conversion leaves the library naming a file that is gone until this write goes in.
describe.each([
  ['serato', 1],
  ['virtualdj', 0.5],
  // Its database is in by then, and it is the lists that are left half way.
  ['virtualdj', 1.5],
] as const)(
  'a converted track that %s was left half pointed at, after %s files',
  (program, lets) => {
    const start = async () => {
      const made = bench(program)
      if (program === 'virtualdj') {
        await made.write([create('List')], closed, () => true)
        await made.write([addTo('List', made.tracks[0])], closed, () => true)
      }
      const before = everything(made.library)
      const surco = app(program, made)
      const repoint = made.repoint as Repoint
      const to = join(dirname(made.tracks[0].path), 'One.aiff')
      writeFileSync(to, 'converted')
      surco.repointing(broken(made.library, lets, repoint))
      surco.queue.enqueue([], [{ from: made.tracks[0].path, to }])
      await surco.applies()
      return { ...made, before, surco, repoint }
    }

    it('opens the steps, and they put it back', async () => {
      const { surco, library, data, before } = await start()
      expect(everything(library)).not.toEqual(before)
      expect(surco.opened).toHaveLength(1)
      expect(surco.queue.state().items).toHaveLength(1)
      follow(surco.opened[0], library, data)
      const store = lets === 1.5 ? 'MyLists' : ''
      for (const [name, bytes] of Object.entries(before))
        if (name.startsWith(store)) expect(everything(library)[name], name).toBe(bytes)
    })

    // Nothing else waits: the library was written and the line kept saying that it was not.
    it('is off hold once Apply now has written it', async () => {
      const { surco, library, data, repoint } = await start()
      follow(surco.opened[0], library, data)
      surco.repointing(repoint)
      await surco.pressesApply()
      expect(surco.queue.state()).toEqual({ tracks: 0, changes: 0, items: [] })
      expect(surco.line.getState().failures).toEqual([])
    })
  },
)

type Kept = 'rekordbox' | 'serato' | 'virtualdj'
const KEPT = ['rekordbox', 'serato', 'virtualdj'] as const

const asideOf = (data: string, name = 'aside'): string => {
  const aside = join(data, name)
  mkdirSync(aside)
  return aside
}

// What was there and is now neither in the library nor where the steps had it moved.
function lost(there: Record<string, string>, ...places: string[]): string[] {
  const kept = new Set(places.flatMap((place) => Object.values(everything(place))))
  return Object.keys(there).filter((name) => !kept.has(there[name]))
}

// The copies the steps name, with what is in them.
const copiesIn = (text: string, data: string): Record<string, unknown> =>
  Object.fromEntries(
    text
      .split('\n')
      .filter((line) => line.startsWith(data) || line.startsWith(libraryBackupRoot()))
      .map((path) => [
        path,
        statSync(path).isDirectory() ? everything(path) : readFileSync(path, 'base64'),
      ]),
  )

// rekordbox dying with changes of its own in the log, which the next to open the collection folds.
function leavesLog(library: string, data: string): void {
  const db = join(library, 'master.db')
  const names = [db, `${db}-wal`]
  const reader = openRekordboxDb(db)
  reader?.pragma('journal_mode = WAL')
  reader?.exec('BEGIN')
  reader?.prepare('SELECT count(*) FROM djmdPlaylist').get()
  const writer = openRekordboxDb(db)
  writer?.exec("UPDATE djmdPlaylist SET Name = Name || ' seen'")
  for (const name of names) cpSync(name, join(data, basename(name)))
  writer?.close()
  reader?.close()
  for (const name of names) renameSync(join(data, basename(name)), name)
  rmSync(`${db}-shm`, { force: true })
  expect(statSync(`${db}-wal`).size).not.toBe(0)
}

describe('trying again while the library is on hold', () => {
  const another = (program: Kept, tracks: BatteryTrack[], name: string): QueueOp =>
    program === 'serato' ? retitle(tracks[1], name) : create(name)
  // What the first try left in place is not written again, and it takes more than that to break.
  const more = (program: Kept, tracks: BatteryTrack[]): QueueOp[] => [
    ...(program === 'serato' ? [retitle(tracks[1], 'More')] : []),
    create('More'),
  ]

  // The DJ presses Apply now with nothing put back: each try backs up what the first one left.
  it.each(KEPT)(
    'keeps the steps of %s whole after two undone tries, and gives both copies after a third that breaks',
    async (program) => {
      const { library, tracks, data, before, surco, undone, breaks } = await halfWritten(
        program,
        CHANGES[program],
      )
      const first = surco.opened[0]
      const copies = copiesIn(first, data)
      expect(Object.keys(copies)).not.toEqual([])
      if (program === 'rekordbox') leavesLog(library, data)
      surco.queue.enqueue(more(program, tracks))
      surco.using(undone)
      for (const _ of [1, 2]) {
        const waited = surco.queue.state().items
        await surco.pressesApply()
        expect(surco.queue.state().items).toEqual(waited)
        expect(surco.fromThePill()).toBe(first)
        expect(copiesIn(first, data)).toEqual(copies)
      }
      surco.using(breaks)
      await surco.pressesApply()
      const both = surco.fromThePill()
      for (const path of Object.keys(copies)) expect(both).toContain(path)
      expect(Object.keys(copiesIn(both, data)).length).toBeGreaterThan(Object.keys(copies).length)
      const there = everything(library)
      const aside = asideOf(data)
      follow(both, library, aside)
      expect(everything(library)).toEqual(before)
      expect(lost(there, library, aside)).toEqual([])
    },
    30_000,
  )

  it.each(KEPT)(
    'gives back what the DJ did in %s after putting it back, when a second try breaks',
    async (program) => {
      const { library, tracks, data, surco, write, breaks } = await halfWritten(
        program,
        CHANGES[program],
      )
      const back = follow(surco.opened[0], library, asideOf(data))
      const since = another(program, tracks, 'Since it went back')
      expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
      const worked = everything(library)
      surco.using(breaks)
      await surco.pressesApply()
      const there = everything(library)
      const aside = asideOf(data, 'second')
      follow(surco.fromThePill(), library, aside, back)
      expect(everything(library)).toEqual(worked)
      expect(lost(there, library, aside)).toEqual([])
    },
    30_000,
  )

  // He took nothing back, as what he opened was right. The copy from before the first failure has
  // none of what he did since.
  it.each(KEPT)(
    'keeps what the DJ did in %s in two weeks of work after opening it and seeing it right',
    async (program) => {
      const { library, tracks, data, surco, write, breaks } = await halfWritten(
        program,
        CHANGES[program],
      )
      const opened = Date.now()
      const since = another(program, tracks, 'Two weeks')
      expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
      days += 14
      const worked = everything(library)
      surco.using(breaks)
      surco.queue.enqueue(more(program, tracks))
      await surco.pressesApply()
      expect(surco.answers.at(-1)).toMatchObject({ reason: 'write-unknown' })
      const text = surco.fromThePill()
      expect(text).toContain('or opened it and it was right')
      follow(text, library, asideOf(data), opened)
      expect(everything(library)).toEqual(worked)
    },
    30_000,
  )

  // Its database broke only the second time, so its step has no copy from the first failure: the
  // one it has is the one to use, and there is none to look for.
  it('gives the database of VirtualDJ back from a failure later than the one of its lists', async () => {
    const { library, tracks, data, before, surco, write } = await halfWritten(
      'virtualdj',
      CHANGES.virtualdj,
    )
    surco.queue.dropMany(surco.queue.queuedOps().map((op) => op.id))
    surco.queue.enqueue([retitle(tracks[0], 'Later')])
    surco.using(broken(library, 0, write))
    await surco.pressesApply()
    const text = surco.fromThePill()
    expect(text).toContain('Of the copies in each step')
    follow(text, library, asideOf(data))
    expect(everything(library)).toEqual(before)
  })

  // The second try never gets to what the first one broke, which the DJ had put back by then.
  it('leaves alone a crate put back that only the first try broke', async () => {
    const { library, tracks, data, surco, write } = await halfWritten('serato', ([one]) => [
      rename('Battery', 'Renamed list'),
      retitle(one, 'Renamed'),
    ])
    const back = follow(surco.opened[0], library, asideOf(data))
    const since = [addTo('Battery', tracks[0]), create('Mine')]
    expect(await write(since, closed, () => true)).toMatchObject({ ok: true })
    surco.queue.dropMany(surco.queue.queuedOps().map((op) => op.id))
    const worked = everything(library)
    surco.queue.enqueue([retitle(tracks[1], 'Later'), create('Later')])
    surco.using(broken(library, 1, write))
    await surco.pressesApply()
    follow(surco.fromThePill(), library, asideOf(data, 'second'), back)
    expect(everything(library)).toEqual(worked)
  })

  // What an earlier write of it puts in leaves the queue, and the copy from before the first
  // failure does not have it.
  it('leaves everything waiting when a batch of rekordbox in several writes breaks at its last', async () => {
    const { library, data, before, surco, splits, write } = await halfWritten(
      'rekordbox',
      CHANGES.rekordbox,
    )
    surco.queue.enqueue([create('Second')])
    surco.using(splits as Write)
    await surco.pressesApply()
    expect(surco.queue.state().items).toHaveLength(2)
    expect(surco.answers.at(-1)).not.toHaveProperty('applied')
    follow(surco.fromThePill(), library, asideOf(data))
    expect(everything(library)).toEqual(before)
    surco.using(write)
    await surco.pressesApply()
    const db = openRekordboxDb(join(library, 'master.db'), { readonly: true })
    const names = db?.prepare('SELECT Name FROM djmdPlaylist').pluck().all()
    db?.close()
    expect(names).toEqual(expect.arrayContaining(['New', 'Second']))
  }, 30_000)

  // Nobody put it back: the program rewrote it as it closed, and its date says nothing.
  it.each(KEPT)(
    'still gives the first copy of %s when the program rewrote a file in between',
    async (program) => {
      const { library, tracks, data, before, surco, write, breaks } = await halfWritten(
        program,
        CHANGES[program],
      )
      surco.queue.enqueue(more(program, tracks))
      if (program === 'rekordbox') {
        const db = openRekordboxDb(join(library, 'master.db'))
        db?.exec("UPDATE djmdPlaylist SET Name = Name || ' seen'")
        db?.close()
      } else if (program === 'serato')
        await write([retitle(tracks[1], 'By Serato')], closed, () => true)
      else
        for (const name of Object.keys(everything(library)))
          if (/MyLists.+Battery/.test(name)) appendFileSync(join(library, name), '\n')
      for (const name of Object.keys(everything(library)))
        utimesSync(join(library, name), new Date(), new Date())
      surco.using(breaks)
      await surco.pressesApply()
      const there = everything(library)
      const aside = asideOf(data)
      follow(surco.fromThePill(), library, aside)
      expect(everything(library)).toEqual(before)
      expect(lost(there, library, aside)).toEqual([])
    },
    30_000,
  )

  it.each(KEPT)(
    'keeps the steps of %s whole when it is put back, worked on and Apply now finds it open',
    async (program) => {
      const { library, tracks, data, before, surco, write } = await halfWritten(
        program,
        CHANGES[program],
      )
      const first = surco.opened[0]
      follow(first, library, asideOf(data))
      const since = another(program, tracks, 'Since it went back')
      expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
      const there = everything(library)
      await surco.pressesApplyWithItOpen()
      expect(surco.queue.state().halted).toBe(true)
      expect(surco.fromThePill()).toBe(first)
      const aside = asideOf(data, 'second')
      follow(surco.fromThePill(), library, aside)
      expect(everything(library)).toEqual(before)
      expect(lost(there, library, aside)).toEqual([])
    },
    30_000,
  )

  it.each(KEPT)(
    'gives only the new copy of %s once a try went in and a later one breaks',
    async (program) => {
      const { library, tracks, data, surco, write, breaks } = await halfWritten(
        program,
        CHANGES[program],
      )
      const old = Object.keys(copiesIn(surco.opened[0], data))
      follow(surco.opened[0], library, asideOf(data))
      surco.using(write)
      await surco.pressesApply()
      expect(surco.queue.state().halted).toBeUndefined()
      const written = everything(library)
      surco.using(breaks)
      await surco.applies([
        another(program, tracks, 'Later'),
        create('Later too'),
        create('And this'),
      ])
      const text = surco.fromThePill()
      for (const path of old) expect(text).not.toContain(path)
      follow(text, library, asideOf(data, 'second'))
      expect(everything(library)).toEqual(written)
    },
    30_000,
  )

  // Each try breaks, and the DJ puts the library back before one of them or before none.
  it.each(
    KEPT.flatMap((program) =>
      [3, 4].flatMap((failures) =>
        [0, 2, 3].map((backBefore) => [program, failures, backBefore] as const),
      ),
    ),
  )(
    'gives the right copy of %s after %i failures, put back before number %i',
    async (program, failures, backBefore) => {
      const made = bench(program)
      // With a log it does not wait for the reader that keeps the write out, but what each try
      // leaves is the same: where a copy in between is the good one, they have to differ.
      if (program === 'rekordbox' && (backBefore === 0 || backBefore === failures)) {
        const db = openRekordboxDb(join(made.library, 'master.db'))
        db?.pragma('journal_mode = WAL')
        db?.close()
      }
      const { library, tracks, data, write } = made
      let sound = everything(library)
      const surco = app(program, made)
      surco.using(made.breaks)
      await surco.applies(CHANGES[program](tracks))
      let back = 0
      for (let n = 2; n <= failures; n++) {
        if (n === backBefore) {
          back = follow(surco.fromThePill(), library, asideOf(data, `before ${n}`), back)
          expect(everything(library)).toEqual(sound)
          const since = another(program, tracks, 'Since it went back')
          expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
          sound = everything(library)
        }
        surco.queue.enqueue(
          program === 'serato'
            ? [retitle(tracks[1], `Try ${n}`), create(`Try ${n}`)]
            : [create(`Try ${n}`)],
        )
        await surco.pressesApply()
        expect(everything(library)).not.toEqual(sound)
      }
      const there = everything(library)
      const aside = asideOf(data)
      follow(surco.fromThePill(), library, aside, back)
      expect(everything(library)).toEqual(sound)
      expect(lost(there, library, aside)).toEqual([])
    },
    60_000,
  )

  // That copy was taken after the move, so going back to it takes nothing of the move away.
  it.each(KEPT)(
    'has the move that went in before the first failure of %s in the copy of its steps',
    async (program) => {
      const made = bench(program)
      const { library, tracks, data } = made
      const to = join(dirname(tracks[0].path), 'One.aiff')
      writeFileSync(to, 'converted')
      const surco = app(program, made)
      surco.repointing(made.repoint as Repoint)
      surco.using(made.breaks)
      surco.queue.enqueue([], [{ from: tracks[0].path, to }])
      await surco.applies(CHANGES[program]([tracks[1]]))
      expect(surco.queue.state().items.map((item) => item.key)).not.toContain(`track:${to}`)
      follow(surco.opened[0], library, asideOf(data))
      const [again] = await (made.repoint as Repoint)(library, [{ from: tracks[0].path, to }])
      expect(again.written).toBe(program !== 'rekordbox')
    },
    30_000,
  )

  // Nothing was on hold when that batch began, so its first write is told as done: the copy the
  // steps give has to be from after it.
  it('has the first write of a batch of rekordbox whose last one breaks in the copy of its steps', async () => {
    const made = bench('rekordbox')
    const { library, data, tracks } = made
    const surco = app('rekordbox', made)
    surco.using(made.splits as Write)
    await surco.applies([...CHANGES.rekordbox(tracks), create('Second')])
    expect(surco.queue.state().items).toHaveLength(1)
    follow(surco.opened[0], library, asideOf(data))
    const db = openRekordboxDb(join(library, 'master.db'), { readonly: true })
    const names = db?.prepare('SELECT Name FROM djmdPlaylist').pluck().all()
    db?.close()
    expect(names).toContain('New')
    expect(names).not.toContain('Second')
  }, 30_000)

  // Its move went in and the rest broke. The copy is from before it, and nobody asks for it again.
  it.each(KEPT)(
    'names the track of %s that moved while it was on hold, and hands it over once put back and discarded',
    async (program) => {
      const { library, tracks, data, surco, repoint } = await halfWritten(program, CHANGES[program])
      const to = join(dirname(tracks[0].path), 'One.aiff')
      writeFileSync(to, 'converted')
      surco.repointing(repoint as Repoint)
      surco.queue.enqueue(more(program, tracks), [{ from: tracks[0].path, to }])
      await surco.pressesApply()
      expect(surco.queue.queuedRepoints()).toEqual([])
      const text = surco.fromThePill()
      expect(text.split('\n').slice(-1)).toEqual(['One.aiff'])
      follow(text, library, asideOf(data))
      expect(surco.leftOut).toEqual([])
      surco.queue.discard()
      expect(surco.leftOut).toEqual([to])
      expect(surco.queue.state()).toEqual({ tracks: 0, changes: 0, items: [] })
    },
    30_000,
  )

  // Its database is in by then and the lists are not: asked again, its cues would be in doubt.
  it('asks once for the move of a file VirtualDJ has in place, and then to check its cues', async () => {
    const made = bench('virtualdj')
    const { library, tracks, write } = made
    await write([create('List'), addTo('List', tracks[0])], closed, () => true)
    const fromBytes = statSync(tracks[0].path).size
    writeFileSync(tracks[0].path, 'rewritten where it was')
    const surco = app('virtualdj', made)
    surco.repointing(broken(library, 0, made.repoint as Repoint))
    surco.queue.enqueue([], [{ from: tracks[0].path, to: tracks[0].path, fromBytes }])
    await surco.applies()
    expect(surco.queue.queuedRepoints()).toEqual([])
    const last = surco.fromThePill().split('\n').slice(-2)
    expect(last[0]).toContain(i18n.t('recovery.step.cues', { program: 'VirtualDJ' }))
    expect(last[1]).toBe(basename(tracks[0].path))
  })

  // The list file broke with the collection, and the count of a comment is only in the collection.
  it('keeps rekordbox on hold for its list file when only its collection is written', async () => {
    const { library, tracks, surco, write } = await halfWritten('rekordbox', CHANGES.rekordbox)
    const held = () =>
      surco.queue.state().broke?.flatMap((b) => b.files.map((f) => basename(f.path)))
    expect(held()).toEqual(['master.db', 'masterPlaylists6.xml'])
    surco.queue.dropMany(surco.queue.queuedOps().map((op) => op.id))
    surco.using(write)
    surco.queue.enqueue([recount(tracks[0], '8')])
    await surco.pressesApply()
    expect(held()).toEqual(['masterPlaylists6.xml'])
    expect(existsSync(library)).toBe(true)
  }, 20_000)
})

const recount = (track: BatteryTrack, count: string): CommentOp => ({
  id: `count ${count}`,
  kind: 'comment',
  contentId: '60001',
  path: track.path,
  label: track.title,
  count,
  mode: 'replace',
})

const OUTCOMES = ['clean', 'undone', 'broken'] as const
const BEFORE = ['', 'puts it back', 'discards', 'takes out what waits'] as const
const ASKS = ['the same', 'other files'] as const
interface Turn {
  outcome: (typeof OUTCOMES)[number]
  before: (typeof BEFORE)[number]
  asks: (typeof ASKS)[number]
}

const TURNS: Turn[] = BEFORE.flatMap((before) =>
  ASKS.flatMap((asks) => OUTCOMES.map((outcome) => ({ before, asks, outcome }))),
)
const sequences = (length: number): Turn[][] =>
  length === 0 ? [[]] : sequences(length - 1).flatMap((turns) => TURNS.map((t) => [...turns, t]))

const PARTS = [
  'rekordbox',
  'serato',
  'the lists of virtualdj',
  'the database of virtualdj',
] as const
type Part = (typeof PARTS)[number]

interface Ask {
  ops: (name: string, track: BatteryTrack) => QueueOp[]
  breaks: (made: Bench) => Write
  // What a broken write of it leaves in doubt though its bytes are the same, and what it had
  // already put in whole.
  doubt: string[]
  whole?: string
}

const collection: Ask = {
  ops: (name) => [create(name)],
  breaks: (made) => made.breaks,
  doubt: ['master.db'],
}
const lists: Ask = {
  ops: (name) => [create(name)],
  breaks: (made) => made.breaks,
  doubt: ['MyLists'],
  whole: 'database.xml',
}
const database: Ask = {
  ops: (name, track) => [retitle(track, name)],
  breaks: ({ library, write }) => broken(library, 0, write),
  doubt: ['database.xml'],
}
const crates = (name: string): QueueOp[] => [create(name), create(`${name} too`)]

// What is asked, in the files that broke first or only in others.
const ASKED: Record<Part, Record<(typeof ASKS)[number], Ask>> = {
  rekordbox: {
    'the same': collection,
    'other files': { ...collection, ops: (name, track) => [recount(track, name)] },
  },
  serato: {
    'the same': {
      ops: (name, track) => [retitle(track, name), ...crates(name)],
      breaks: (made) => made.breaks,
      doubt: [],
    },
    'other files': {
      ops: crates,
      breaks: ({ library, write }) => broken(library, 1, write),
      doubt: [],
    },
  },
  'the lists of virtualdj': { 'the same': lists, 'other files': database },
  'the database of virtualdj': { 'the same': database, 'other files': lists },
}

// Read straight from the files, by none of the code that writes them.
function has(library: string, op: QueueOp): boolean {
  const name = op.kind === 'tags' ? (op.fields.tsng as string) : (op as EditOp).label
  const rekordbox = join(library, 'master.db')
  if (existsSync(rekordbox)) {
    const db = openRekordboxDb(rekordbox, { readonly: true })
    const row =
      op.kind === 'comment'
        ? db
            ?.prepare('SELECT 1 FROM djmdContent WHERE ID = 60001 AND Commnt LIKE ?')
            .get(`%${op.count}%`)
        : db?.prepare('SELECT 1 FROM djmdPlaylist WHERE Name = ?').get(name)
    db?.close()
    return row !== undefined
  }
  const files = Object.entries(everything(library))
  if (op.kind === 'edit') return files.some(([path]) => basename(path).startsWith(`${name}.`))
  return files.some(([, b64]) => {
    const bytes = Buffer.from(b64, 'base64')
    return (
      bytes.includes(name as string) ||
      bytes.includes(Buffer.from(name as string, 'utf16le').swap16())
    )
  })
}

// How a hold ends, whatever the DJ does. What is on hold is worked out from the bytes on the disk.
describe('every sequence of applies while a library is on hold', () => {
  const play = async (part: Part, turns: Turn[]): Promise<void> => {
    const program = part.endsWith('virtualdj') ? 'virtualdj' : (part as Kept)
    const made = bench(program)
    const { library, tracks, data } = made
    if (program === 'rekordbox') {
      // Without a log each broken try waits five seconds for the reader that keeps it out.
      const db = openRekordboxDb(join(library, 'master.db'))
      db?.pragma('journal_mode = WAL')
      db?.close()
    }
    const surco = app(program, made)
    // The lists go back whole, so they are one.
    const fileOf = (path: string): string => (path.startsWith('MyLists') ? 'MyLists' : path)
    const read = (): Map<string, string> => {
      const files = new Map<string, string>()
      for (const [path, bytes] of Object.entries(everything(library)))
        if (bytes !== 'folder' && !/-(wal|shm)$/.test(path))
          files.set(fileOf(path), `${files.get(fileOf(path)) ?? ''}${path} ${bytes} `)
      return files
    }
    // A file put in again with the same bytes is another one.
    const placed = (): Map<string, string> => {
      const files = new Map<string, string>()
      for (const path of Object.keys(everything(library))) {
        const { ino, mtimeMs } = statSync(join(library, path))
        files.set(fileOf(path), `${files.get(fileOf(path)) ?? ''}${path} ${ino} ${mtimeMs} `)
      }
      return files
    }
    // Each file in doubt as it was before the failure the DJ goes back to. Once he has, that is
    // the one of the next failure.
    const held = new Map<string, { sound?: string; back: boolean }>()
    let waits: QueueOp[] = []
    let back = 0
    let asides = 0
    const writes = async (
      n: string,
      asks: Turn['asks'],
      outcome: Turn['outcome'],
    ): Promise<void> => {
      const { ops, breaks, doubt, whole } = ASKED[part][asks]
      const asked = ops(n, tracks[1])
      // One count waits for each track, the last.
      waits = [
        ...waits.filter((op) => op.kind !== 'comment' || asked.every((x) => x.kind !== op.kind)),
        ...asked,
      ]
      surco.queue.enqueue(asked)
      surco.using({ clean: made.write, undone: made.undone, broken: breaks(made) }[outcome])
      const before = read()
      const was = placed()
      await (held.size > 0 ? surco.pressesApply() : surco.applies())
      const after = read()
      const wrote = [...new Set([...before.keys(), ...after.keys()])].filter(
        (path) => before.get(path) !== after.get(path),
      )
      if (outcome === 'clean') {
        // A title or a count is the last one asked.
        const last = new Map(waits.map((op) => [op.kind === 'edit' ? op.id : op.kind, op]))
        for (const op of last.values()) expect(has(library, op), op.id).toBe(true)
        waits = []
        const is = placed()
        for (const path of held.keys()) if (is.get(path) !== was.get(path)) held.delete(path)
        if (wrote.length > 0)
          for (const [path, { sound }] of held)
            if (sound === undefined && !after.has(path)) held.delete(path)
      }
      if (outcome === 'undone') expect(wrote.filter((path) => path !== 'master.db')).toEqual([])
      if (outcome === 'broken' && whole && wrote.includes(whole)) held.delete(whole)
      if (outcome === 'broken')
        for (const path of new Set([...wrote.filter((path) => path !== whole), ...doubt]))
          if (held.get(path)?.back !== false)
            held.set(path, { sound: before.get(path), back: false })
      expect(surco.queue.queuedOps().map((op) => op.id)).toEqual(waits.map((op) => op.id))
      expect(surco.queue.state().halted ?? false).toBe(held.size > 0)
      const named = surco.queue.state().broke?.flatMap((b) => b.files) ?? []
      expect(named.map(({ path }) => relative(library, path)).sort()).toEqual(
        [...held.keys()].sort(),
      )
      if (held.size === 0) return
      // With nothing waiting only Discard ends it, and the steps have to say so.
      const last = waits.length > 0 ? 'finish' : 'finishDiscard'
      expect(
        surco
          .fromThePill()
          .trimEnd()
          .endsWith(i18n.t(`recovery.step.${last}`)),
      ).toBe(true)
    }
    await writes('First', 'the same', 'broken')
    for (const [n, { before, asks, outcome }] of turns.entries()) {
      if (before === 'puts it back' && held.size > 0) {
        back = follow(surco.fromThePill(), library, asideOf(data, `aside ${asides++}`), back)
        const now = read()
        for (const [path, file] of held) {
          if (!file.back) expect(now.get(path), path).toBe(file.sound)
          held.set(path, { sound: now.get(path), back: true })
        }
      }
      if (before === 'discards') {
        surco.queue.discard()
        held.clear()
        waits = []
        expect(surco.queue.state()).toEqual({ tracks: 0, changes: 0, items: [] })
      }
      if (before === 'takes out what waits') {
        surco.queue.dropMany(waits.map((op) => op.id))
        waits = []
      }
      await writes(`Turn ${n}`, asks, outcome)
    }
    surco.queue.discard()
    held.clear()
    waits = []
    await writes('Last', 'the same', 'clean')
    cleanup()
    rmSync(dirname(data), { recursive: true, force: true })
  }

  // Two of each in full: SURCO_SEQUENCES=2. Each opening of rekordbox takes a tenth of a second.
  it.each([
    ['serato', 2],
    ['the lists of virtualdj', 1],
    ['the database of virtualdj', 1],
    ['rekordbox', 1],
  ] as const)(
    'holds of %s just the files no write put in whole, in %i applies',
    async (part, length) => {
      // The count of a comment goes in whatever is done to the list file of rekordbox.
      const all = sequences(Number(process.env.SURCO_SEQUENCES ?? length)).filter(
        (turns) =>
          part !== 'rekordbox' ||
          !turns.some((t) => t.asks === 'other files' && t.outcome === 'broken'),
      )
      const wrong: string[] = []
      for (const turns of all)
        await play(part, turns).catch((err: Error) => {
          cleanup()
          const said = turns.map((t) => `${t.before} asks ${t.asks} ${t.outcome}`).join(' / ')
          wrong.push(`${said}: ${err.message.split('\n').slice(0, 9).join(' ')}`)
        })
      expect(wrong.slice(0, 10)).toEqual([])
    },
    3_600_000,
  )
})
