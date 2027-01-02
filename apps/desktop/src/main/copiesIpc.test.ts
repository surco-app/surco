import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: () => null },
}))

const events = vi.hoisted(() => [] as string[])

vi.mock('./libraryHistory', async (importOriginal) => {
  const real = await importOriginal<typeof import('./libraryHistory')>()
  return {
    ...real,
    recoverRestoreSlot: (collectionPath: string) => {
      events.push('recover')
      return real.recoverRestoreSlot(collectionPath)
    },
  }
})

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import { DJ_SYNC_ISSUE } from '../shared/djApi'
import type { LibraryProgram } from '../shared/djProgram'
import type { BrokenStore } from '../shared/recovery'
import type { ProgramCopies } from '../shared/types'
import { type CopiesProgram, registerCopiesIpc, transferRestore } from './copiesIpc'
import { withEngineDatabase } from './engineLibrary'
import { setLibraryBackupRoot } from './libraryBackups'
import { stageRestoreCopy, takeCopy } from './libraryHistory'
import { serialLibraryFlush } from './libraryTagSync'

function handlerFor(channel: string): (e: unknown, ...args: unknown[]) => Promise<unknown> {
  const call = (ipcMain.handle as ReturnType<typeof vi.fn>).mock.calls.findLast(
    ([ch]) => ch === channel,
  )
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1]
}

function program(over: Partial<CopiesProgram> = {}): CopiesProgram {
  return {
    collectionPath: () => null,
    untouched: () => false,
    session: {
      ensure: async () => {},
      begin: () => {},
      beginLoose: () => {},
      inRunFlush: () => {},
      ensureForRun: async () => {},
      endRun: () => {},
      hold: () => {},
      failed: () => new Set(),
    },
    queue: { state: () => ({ tracks: 0, changes: 0 }), discardCurrent: vi.fn() },
    ensureClosed: async () => true,
    isRunning: async () => false,
    pendingLog: () => false,
    exclusive: (_path, task) => task(),
    ...over,
  }
}

function programs(over: Partial<Record<LibraryProgram, Partial<CopiesProgram>>> = {}) {
  return {
    rekordbox: program(over.rekordbox),
    traktor: program(over.traktor),
    engine: program(over.engine),
    serato: program({ collectionPath: () => null, ...over.serato }),
    virtualdj: program({ collectionPath: () => null, ...over.virtualdj }),
  }
}

let dir: string
let broadcast: ReturnType<typeof vi.fn<(channel: string, payload: unknown) => void>>

function collection(name: string): string {
  const path = join(dir, name)
  writeFileSync(path, name)
  return path
}

beforeEach(() => {
  vi.clearAllMocks()
  events.length = 0
  dir = mkdtempSync(join(tmpdir(), 'copies-ipc-'))
  const root = join(dir, 'backups')
  mkdirSync(root)
  setLibraryBackupRoot(root)
  broadcast = vi.fn()
})

async function status(): Promise<ProgramCopies[]> {
  return (await handlerFor('copies:status')({})) as ProgramCopies[]
}

describe('copies:status', () => {
  it('lists only the current collection copies, so a DJ who moved to a new Traktor version does not see the old one', async () => {
    const oldNml = collection('traktor-4.4.nml')
    const newNml = collection('traktor-4.5.nml')
    await takeCopy(oldNml, [], 'run', 1000)
    registerCopiesIpc(
      programs({ traktor: { collectionPath: () => newNml } }),
      broadcast,
      () => false,
    )
    const [traktor] = await status()
    expect(traktor.collectionPath).toBe(newNml)
    expect(traktor.copies).toEqual([])
  })

  // Replacing m.db waits for the reads of a big library, up to half a minute: a panel that only
  // lists copies must not pay it, only the restore.
  it('takes the wait for replacing the library only for a restore, never to list the copies', async () => {
    const mdb = collection('m.db')
    await takeCopy(mdb, [], 'run', 1000)
    const waited: string[] = []
    const replacing: CopiesProgram['replacing'] = (path, task) => {
      waited.push(path)
      return task()
    }
    registerCopiesIpc(
      programs({ engine: { collectionPath: () => mdb, replacing } }),
      broadcast,
      () => false,
    )
    await status()
    expect(waited).toEqual([])
    expect(await handlerFor('copies:restore')({}, 'engine', '1000')).toMatchObject({ ok: true })
    expect(waited).toEqual([mdb])
  })

  it('lists only programs found on this machine', async () => {
    registerCopiesIpc(
      programs({ engine: { collectionPath: () => collection('m.db') } }),
      broadcast,
      () => false,
    )
    expect((await status()).map((p) => p.program)).toEqual(['engine'])
  })

  it('reports waiting changes and a halted queue per program', async () => {
    registerCopiesIpc(
      programs({
        rekordbox: {
          collectionPath: () => collection('master.db'),
          queue: {
            state: () => ({ tracks: 2, changes: 3, halted: true }),
            discardCurrent: vi.fn(),
          },
        },
        engine: { collectionPath: () => collection('m.db') },
      }),
      broadcast,
      () => false,
    )
    const [rekordbox, engine] = await status()
    expect(rekordbox).toMatchObject({ pending: 5, halted: true })
    expect(engine).toMatchObject({ pending: 0, halted: false })
  })

  it('reports a failed copy so the screen can warn before the next write', async () => {
    const path = collection('master.db')
    registerCopiesIpc(
      programs({
        rekordbox: {
          collectionPath: () => path,
          session: {
            ensure: async () => {},
            begin: () => {},
            beginLoose: () => {},
            inRunFlush: () => {},
            ensureForRun: async () => {},
            endRun: () => {},
            hold: () => {},
            failed: () => new Set([path]),
          },
        },
      }),
      broadcast,
      () => false,
    )
    expect((await status())[0].copyFailed).toBe(true)
  })

  it('marks a program the DJ set to "No tocar" as untouched but still lists its copies', async () => {
    const path = collection('collection.nml')
    await takeCopy(path, [], 'run', 1000)
    registerCopiesIpc(
      programs({ traktor: { collectionPath: () => path, untouched: () => true } }),
      broadcast,
      () => false,
    )
    const [traktor] = await status()
    expect(traktor.untouched).toBe(true)
    expect(traktor.copies).toHaveLength(1)
  })
})

describe('opening Surco', () => {
  it('turns an undo copy a crash left staged into the undo copy, so «Antes de restaurar» holds the state before that restore', async () => {
    const path = collection('collection.nml')
    await takeCopy(path, [], 'restore', 1000)
    writeFileSync(path, 'before the restore')
    await stageRestoreCopy(path, [], 2000)
    writeFileSync(path, 'restored')
    registerCopiesIpc(programs({ traktor: { collectionPath: () => path } }), broadcast, () => false)
    await serialLibraryFlush(async () => undefined)
    expect((await status())[0].restore?.takenAt).toBe(2000)
  })
})

describe('copies:status', () => {
  it('turns an undo copy a crash left staged into «Antes de restaurar» even when the collection was not found at launch, such as an unmounted Traktor drive', async () => {
    const path = collection('collection.nml')
    await takeCopy(path, [], 'restore', 1000)
    writeFileSync(path, 'before the restore')
    await stageRestoreCopy(path, [], 2000)
    writeFileSync(path, 'restored')
    let mounted: string | null = null
    registerCopiesIpc(
      programs({ traktor: { collectionPath: () => mounted } }),
      broadcast,
      () => false,
    )
    await serialLibraryFlush(async () => undefined)
    mounted = path
    expect((await status())[0].restore?.takenAt).toBe(2000)
  })

  it('a status asked for while a restore is under way waits for it, so its recovery never touches the undo copy that restore is staging', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    let letCheck: () => void = () => {}
    const checked = new Promise<void>((resolve) => {
      letCheck = resolve
    })
    let checking: () => void = () => {}
    const reached = new Promise<void>((resolve) => {
      checking = resolve
    })
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          isRunning: async () => {
            events.push('checking')
            checking()
            await checked
            return false
          },
          queue: {
            state: () => ({ tracks: 0, changes: 0 }),
            discardCurrent: () => events.push('restored'),
          },
        },
      }),
      broadcast,
      () => false,
    )
    const restoring = handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)
    await reached
    const asked = status()
    letCheck()
    expect(await restoring).toEqual({ ok: true })
    const [traktor] = await asked
    expect(events.slice(events.indexOf('checking'))).toEqual(['checking', 'restored', 'recover'])
    expect(traktor.restore).not.toBeNull()
  })
})

describe('VirtualDJ copies', () => {
  const copy = {
    id: 'tracks/2026-11-11T10-01-00-000Z',
    collectionPath: '/VirtualDJ/database.xml',
    takenAt: 1000,
    reason: 'tracks' as const,
    files: [],
  }

  it('lists the copies VirtualDJ keeps itself, with its waiting changes', async () => {
    registerCopiesIpc(
      programs({
        virtualdj: {
          collectionPath: () => '/VirtualDJ/database.xml',
          history: {
            list: () => ({ copies: [copy], restore: null }),
            restore: vi.fn(),
            recover: vi.fn(),
          },
          queue: { state: () => ({ tracks: 2, changes: 1 }), discardCurrent: vi.fn() },
        },
      }),
      broadcast,
      () => false,
    )
    expect(await status()).toEqual([
      {
        program: 'virtualdj',
        collectionPath: '/VirtualDJ/database.xml',
        copies: [copy],
        restore: null,
        pending: 3,
        halted: false,
        copyFailed: false,
        untouched: false,
      },
    ])
    expect(events).toEqual([])
  })

  it('recovers what a VirtualDJ restore cut short left, at launch and before each listing', async () => {
    const recover = vi.fn()
    registerCopiesIpc(
      programs({
        virtualdj: {
          collectionPath: () => '/VirtualDJ/database.xml',
          history: { list: () => ({ copies: [copy], restore: null }), restore: vi.fn(), recover },
        },
      }),
      broadcast,
      () => false,
    )
    await serialLibraryFlush(async () => {})
    expect(recover).toHaveBeenCalledTimes(1)
    await status()
    expect(recover).toHaveBeenCalledTimes(2)
  })

  it('restores through VirtualDJ, asking it closed and dropping only its queue', async () => {
    const order: string[] = []
    const restore = vi.fn<NonNullable<CopiesProgram['history']>['restore']>(async (_id, deps) => {
      if (!(await deps.ensureClosed())) return { ok: false, reason: 'running' }
      deps.discardQueue()
      return { ok: true }
    })
    const traktorDiscard = vi.fn()
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => collection('collection.nml'),
          queue: { state: () => ({ tracks: 0, changes: 0 }), discardCurrent: traktorDiscard },
        },
        virtualdj: {
          collectionPath: () => '/VirtualDJ/database.xml',
          history: { list: () => ({ copies: [copy], restore: null }), restore, recover: vi.fn() },
          ensureClosed: async () => {
            order.push('close')
            return true
          },
          queue: {
            state: () => ({ tracks: 0, changes: 0 }),
            discardCurrent: () => order.push('discard'),
          },
          onDiscarded: () => order.push('settled'),
        },
      }),
      broadcast,
      () => false,
    )
    expect(await handlerFor('copies:restore')({ sender: {} }, 'virtualdj', copy.id)).toEqual({
      ok: true,
    })
    expect(restore.mock.calls[0][0]).toBe(copy.id)
    expect(order).toEqual(['close', 'discard', 'settled'])
    expect(traktorDiscard).not.toHaveBeenCalled()
    expect(broadcast).toHaveBeenCalledWith('copies:changed', null)
  })
})

describe('copies:restore', () => {
  it('restoring broadcasts copies:changed so the screen refreshes', async () => {
    const path = collection('collection.nml')
    registerCopiesIpc(programs({ traktor: { collectionPath: () => path } }), broadcast, () => false)
    const result = await handlerFor('copies:restore')({ sender: {} }, 'traktor', 'nope')
    expect(result).toEqual({ ok: false, reason: 'not-found' })
    expect(broadcast).toHaveBeenCalledWith('copies:changed', null)
  })

  it('restores the chosen copy and discards the waiting queue', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    const discard = vi.fn()
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          queue: { state: () => ({ tracks: 0, changes: 0 }), discardCurrent: discard },
        },
      }),
      broadcast,
      () => false,
    )
    const result = await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)
    expect(result).toEqual({ ok: true })
    expect(discard).toHaveBeenCalled()
  })

  // What waits on the collection, such as the tracks waiting for rekordbox's analysis, may be
  // gone with the copy back: it is read again, or the pill keeps counting tracks no longer there.
  it('tells the program its collection is back once the copy is restored, and only then', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    const onRestored = vi.fn()
    registerCopiesIpc(
      programs({ traktor: { collectionPath: () => path, onRestored } }),
      broadcast,
      () => false,
    )
    await handlerFor('copies:restore')({ sender: {} }, 'traktor', 'nope')
    expect(onRestored).not.toHaveBeenCalled()
    await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)
    expect(onRestored).toHaveBeenCalledTimes(1)
  })

  // A log the program left behind is folded before the restore looks for one, so Engine's
  // leftover -wal no longer refuses every restore as "still saving".
  it('folds the log the program left behind before the restore checks for one', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(`${path}-wal`, 'frames')
    const foldLog = vi.fn(async (collectionPath: string) => rmSync(`${collectionPath}-wal`))
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          pendingLog: (collectionPath) => existsSync(`${collectionPath}-wal`),
          foldLog,
        },
      }),
      broadcast,
      () => false,
    )
    expect(await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)).toEqual({
      ok: true,
    })
    expect(foldLog).toHaveBeenCalledWith(path)
  })

  // The tracks a conversion left pending on that queue will never see it apply: they are
  // settled as failed, never left pending.
  it('tells the verification the waiting queue was discarded by the restore', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    const order: string[] = []
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          queue: {
            state: () => ({ tracks: 0, changes: 0 }),
            discardCurrent: () => order.push('discard'),
          },
          onDiscarded: () => order.push('settled'),
        },
      }),
      broadcast,
      () => false,
    )
    await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)
    expect(order).toEqual(['discard', 'settled'])
  })

  it('a library flush that arrives during a restore waits for it and finds the waiting changes gone', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    let waiting = ['cue']
    let letClose: (closed: boolean) => void = () => {}
    const closing = new Promise<boolean>((resolve) => {
      letClose = resolve
    })
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          ensureClosed: () => closing,
          queue: {
            state: () => ({ tracks: 0, changes: waiting.length }),
            discardCurrent: () => {
              waiting = []
            },
          },
        },
      }),
      broadcast,
      () => false,
    )
    const restoring = handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)
    await Promise.resolve()
    const flushed = serialLibraryFlush(async () => {
      const found = waiting.length
      if (found > 0) writeFileSync(path, 'queued write')
      return found
    })
    letClose(true)
    expect(await restoring).toEqual({ ok: true })
    expect(await flushed).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe('collection.nml')
  })

  it('refuses while Surco is converting, because the run writes the library outside the flush chain', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    registerCopiesIpc(programs({ traktor: { collectionPath: () => path } }), broadcast, () => true)
    expect(await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)).toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(readFileSync(path, 'utf8')).toBe('changed')
  })

  it('refuses when a conversion began while the program was being closed, before touching the library', async () => {
    const path = collection('collection.nml')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    let converting = false
    registerCopiesIpc(
      programs({
        traktor: {
          collectionPath: () => path,
          ensureClosed: async () => {
            converting = true
            return true
          },
        },
      }),
      broadcast,
      () => converting,
    )
    expect(await handlerFor('copies:restore')({ sender: {} }, 'traktor', copy.id)).toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(readFileSync(path, 'utf8')).toBe('changed')
  })

  it('an Engine add from a conversion that starts mid-restore waits and lands in the restored m.db', async () => {
    const path = collection('m.db')
    const copy = await takeCopy(path, [], 'run', 1000)
    writeFileSync(path, 'changed')
    let added: Promise<void> = Promise.resolve()
    registerCopiesIpc(
      programs({
        engine: {
          collectionPath: () => path,
          exclusive: withEngineDatabase,
          isRunning: async () => {
            added = withEngineDatabase(path, async () => {
              writeFileSync(path, `${readFileSync(path, 'utf8')}+added`)
            })
            await new Promise((resolve) => setTimeout(resolve, 20))
            return false
          },
        },
      }),
      broadcast,
      () => false,
    )
    expect(await handlerFor('copies:restore')({ sender: {} }, 'engine', copy.id)).toEqual({
      ok: true,
    })
    await added
    expect(readFileSync(path, 'utf8')).toBe('m.db+added')
  })
})

describe('Serato copies', () => {
  const copy = {
    id: '2026-11-11T10-01-00-000Z',
    collectionPath: '/Music/_Serato_/database V2',
    takenAt: 1000,
    reason: 'queue' as const,
    files: [],
  }

  it('lists and restores Serato copies, asking Serato closed and dropping only its queue', async () => {
    const order: string[] = []
    const restore = vi.fn<NonNullable<CopiesProgram['history']>['restore']>(async (_id, deps) => {
      if (!(await deps.ensureClosed())) return { ok: false, reason: 'running' }
      deps.discardQueue()
      return { ok: true }
    })
    const virtualdjDiscard = vi.fn()
    registerCopiesIpc(
      programs({
        virtualdj: {
          collectionPath: () => '/VirtualDJ/database.xml',
          queue: { state: () => ({ tracks: 0, changes: 0 }), discardCurrent: virtualdjDiscard },
        },
        serato: {
          collectionPath: () => '/Music/_Serato_/database V2',
          history: { list: () => ({ copies: [copy], restore: null }), restore, recover: vi.fn() },
          ensureClosed: async () => {
            order.push('close')
            return true
          },
          queue: {
            state: () => ({ tracks: 1, changes: 1 }),
            discardCurrent: () => order.push('discard'),
          },
          onDiscarded: () => order.push('settled'),
        },
      }),
      broadcast,
      () => false,
    )
    expect((await status()).find((p) => p.program === 'serato')).toEqual({
      program: 'serato',
      collectionPath: '/Music/_Serato_/database V2',
      copies: [copy],
      restore: null,
      pending: 2,
      halted: false,
      copyFailed: false,
      untouched: false,
    })
    expect(await handlerFor('copies:restore')({ sender: {} }, 'serato', copy.id)).toEqual({
      ok: true,
    })
    expect(restore.mock.calls[0][0]).toBe(copy.id)
    expect(order).toEqual(['close', 'discard', 'settled'])
    expect(virtualdjDiscard).not.toHaveBeenCalled()
  })
})

describe("the transfer's Undo", () => {
  const start = async () => {
    const nml = collection('collection.nml')
    await takeCopy(nml, [], 'transfer', 1000)
    writeFileSync(nml, 'after the transfer')
    const broke: BrokenStore[] = [{ store: 'library', files: [] }]
    let held = false
    const waiting = programs({ traktor: { collectionPath: () => nml } })
    const { state } = waiting.traktor.queue
    waiting.traktor.queue.state = () => (held ? { ...state(), halted: true, broke } : state())
    const restore = transferRestore(waiting, () => false, broadcast)
    return {
      nml,
      broke,
      undo: () => restore('traktor', '1000', null),
      breaks: () => {
        held = true
      },
    }
  }

  // It waits for the write before it, and that one is what breaks: asked on the way in, the copy
  // would go over a library that only its steps put back.
  it('is turned down when the library goes on hold while it waits for its turn', async () => {
    const { nml, undo, breaks, broke } = await start()
    let end = (): void => {}
    const writing = new Promise<void>((resolve) => {
      end = resolve
    })
    const before = serialLibraryFlush(async () => {
      await writing
      breaks()
    })
    const undone = undo()
    end()
    await before
    expect(await undone).toEqual({ ok: false, reason: 'write-unknown' })
    expect(readFileSync(nml, 'utf8')).toBe('after the transfer')
    // The window opens the steps with what it is on hold for.
    expect(broadcast).toHaveBeenCalledWith(DJ_SYNC_ISSUE, {
      program: 'traktor',
      value: { blocked: 'write-unknown', ambiguous: [], hold: { broke, waits: false } },
    })
  })

  it('puts the copy back when nothing is on hold', async () => {
    const { nml, undo } = await start()
    expect(await undo()).toMatchObject({ ok: true })
    expect(readFileSync(nml, 'utf8')).toBe('collection.nml')
  })
})
