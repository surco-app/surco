// @vitest-environment jsdom
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
import type { BatchResult, EditOp, QueueOp, TagsOp } from '../../main/rekordboxQueueOps'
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
import { storesOf } from '../../shared/recovery'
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
  // As a conversion moves it to the file it made.
  repoint?: Repoint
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
    return { library, tracks, data, write, breaks: broken(library, 1, write), repoint }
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
    return { library, tracks, data, write, breaks: broken(library, 2, write), repoint }
  }
  if (program === 'rekordbox') {
    const path = settings.rekordboxDbPath as string
    const library = dirname(path)
    const write: Write = (ops, _closed, stillQueued) =>
      applyRekordboxBatch(path, ops, { ...shared, stillQueued, realPath: realpathSync })
    // A reader left open keeps the commit from going in, once the XML is already the new one.
    const breaks: Write = async (ops, _closed, stillQueued) => {
      const reader = openRekordboxDb(path, { readonly: true })
      try {
        return await applyRekordboxBatch(path, ops, {
          ...shared,
          stillQueued,
          realPath: realpathSync,
          onWrite: () => {
            reader?.exec('BEGIN')
            reader?.prepare('SELECT count(*) FROM djmdPlaylist').get()
            gone(library, 1)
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
    return { library, tracks, data, write, breaks }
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
  return { library: dirname(path), tracks, data, write, breaks }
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

// The queue as the app builds it, with the window that hears it: what it tells goes through the
// notices of main to the hooks that open the dialog.
function app(program: DjProgram, { library, data, write, repoint }: Bench) {
  mkdirSync(data, { recursive: true })
  installApi({})
  const heard = new Set<(applied: RekordboxQueueApplied) => void>()
  const shown = new Set<(state: RekordboxQueueState) => void>()
  let writes = write
  let repoints = repoint ?? (async () => [])
  const queue = createRekordboxQueue({
    store: fileStore(join(data, 'queue.json')),
    collection: () => library,
    stores: storesOf(program),
    applyBatch: (_path, ops, ensureClosed, stillQueued) => writes(ops, ensureClosed, stillQueued),
    repoint: (...args) => repoints(...args),
    nodeStamps: async () => ({}),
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
    applyNow: async () => pressedNotice(await queue.apply(closed, { manual: true })),
  }
  const opened: string[] = []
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
      const see = useRecovery(
        line,
        (of, hold) => opened.push(recoveryText(i18n.t, of, hold)),
        handle.state.broke
          ? { [program]: { broke: handle.state.broke, waits: handle.state.items.length > 0 } }
          : {},
      )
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
    opened,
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

// As Finder puts something where there is already something of its name: in its place, whole.
function put(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true })
  cpSync(from, to, { recursive: true })
}

// Does with the files what each step says, and nothing it does not. What is moved goes to `aside`.
function follow(text: string, library: string, aside: string): string[][] {
  const steps = text
    .split(/^\d+\. /m)
    .slice(1)
    .map((step) => step.trimEnd().split('\n'))
  expect(steps.pop()?.join(' ')).toContain('Discard')
  const moveOut = (path: string): void => {
    let place = join(aside, basename(path))
    for (let n = 2; existsSync(place); n++) place = join(aside, `${basename(path)} ${n}`)
    renameSync(path, place)
  }
  const whole = (path: string): string => (path.startsWith('/') ? path : join(library, path))
  const said = (step: string[], ...shape: string[]): boolean =>
    shape.every((words, i) => step[i * 2] === words)
  for (const step of steps) {
    const oneCopy = step[0].match(/^Replace (.+) with the copy (.+\.surco-backup), in Settings/)
    if (step[0] === 'Move out of its folder, if still there')
      for (const path of step.slice(1).map(whole)) existsSync(path) && moveOut(path)
    else if (said(step, 'Move somewhere else', 'and put in its place a copy of')) {
      moveOut(step[1])
      put(step[3], step[1])
    } else if (said(step, 'Replace', 'with this copy')) put(step[3], step[1])
    else if (said(step, 'Copy to', 'these copies, replacing what has the same name'))
      for (const from of step.slice(3)) put(from, join(step[1], basename(from)))
    else if (oneCopy) {
      const copies = readdirSync(libraryBackupRoot(), { recursive: true, encoding: 'utf8' })
        .filter((name) => basename(name) === oneCopy[2] && name.startsWith(basename(library)))
        .map((name) => join(libraryBackupRoot(), name))
      expect(copies).toHaveLength(1)
      put(copies[0], join(library, oneCopy[1]))
    } else throw new Error(`nobody could do this: ${step.join(' / ')}`)
  }
  return steps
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
    const surco = app('serato', { library, tracks, data, write, breaks: write })
    surco.using(async (...args) => {
      disk.unplug = () => renameSync(drive, away)
      try {
        return await broken(library, 2, write)(...args)
      } finally {
        renameSync(away, drive)
      }
    })
    await surco.applies([...CHANGES.serato(tracks), rename('Battery', 'Renamed list')])
    return { surco, library, before, data, write }
  }

  it('keeps every crate the write never touched when the drive went away during it', async () => {
    const { surco, library, before, data, write } = await unplugged()
    follow(surco.opened[0], library, data)
    expect(everything(library)).toEqual(before)
    surco.using(write)
    await surco.pressesApply()
    expect(surco.queue.state().items).toEqual([])
  })

  // The crate was going to be made and never was, so one of that name is the DJ's.
  it('does not name what the write had only planned', async () => {
    const { surco } = await unplugged()
    expect(surco.opened[0]).not.toContain('Other.crate')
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

  // The first copy would take away what the DJ did since he put the library back.
  it.each(['serato', 'virtualdj'] as const)(
    'goes back to the last copy of %s once the DJ put it back and went on working',
    async (program) => {
      const { library, tracks, data, surco, write } = await halfWritten(program, CHANGES[program])
      const aside = join(data, 'aside')
      mkdirSync(aside)
      follow(surco.opened[0], library, aside)
      const since =
        program === 'serato' ? retitle(tracks[1], 'Since') : create('Since the library went back')
      expect(await write([since], closed, () => true)).toMatchObject({ ok: true, wrote: true })
      const worked = everything(library)
      await surco.pressesApply()
      follow(surco.opened[1], library, aside)
      expect(everything(library)).toEqual(worked)
    },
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
