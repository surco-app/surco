import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const renames = vi.hoisted(() => ({ refuse: (_from: string): boolean => false }))

vi.mock('./renameRetry', async (importOriginal) => {
  const real = await importOriginal<typeof import('./renameRetry')>()
  return {
    ...real,
    renameWithRetry: async (from: string, to: string) => {
      if (renames.refuse(from)) throw Object.assign(new Error('EIO: refused'), { code: 'EIO' })
      return real.renameWithRetry(from, to)
    },
  }
})

vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import type { LibraryCopy } from '../shared/types'
import { foldLeftJournal } from './engineLibrary'
import { setLibraryBackupRoot } from './libraryBackups'
import { copyFolder, listCopies, restoreSlot, stageRestoreCopy, takeCopy } from './libraryHistory'
import { enginePendingLog, rekordboxPendingLog, restoreCopy } from './libraryRestore'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-restore-'))
  setLibraryBackupRoot(join(dir, 'backups'))
  renames.refuse = () => false
})

afterEach(() => {
  vi.restoreAllMocks()
})

function collection(folder: string, name: string, content: string): string {
  const path = join(dir, folder, name)
  mkdirSync(join(dir, folder), { recursive: true })
  writeFileSync(path, content)
  return path
}

function deps(overrides: Partial<Parameters<typeof restoreCopy>[1]> = {}) {
  return {
    ensureClosed: async () => true,
    isRunning: async () => false,
    pendingLog: () => false,
    discardQueue: vi.fn(),
    busy: () => false,
    exclusive: <T>(task: () => Promise<T>) => task(),
    ...overrides,
  }
}

function leftovers(path: string): string[] {
  return readdirSync(dirname(path)).filter((name) => name.endsWith('.surco-tmp'))
}

describe('restoreCopy', () => {
  it('puts the collection back byte for byte', async () => {
    const path = collection('Traktor', 'collection.nml', 'before\u0000ÿ')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'after')
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: true,
    })
    expect(readFileSync(path)).toEqual(Buffer.from('before\u0000ÿ'))
    expect(leftovers(path)).toEqual([])
  })

  it('restores master.db and its playlist XML together', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(xml, 'xml-after')
    expect((await restoreCopy({ collectionPath: db, copyId: copy.id }, deps())).ok).toBe(true)
    expect(readFileSync(db, 'utf8')).toBe('db-before')
    expect(readFileSync(xml, 'utf8')).toBe('xml-before')
  })

  it('keeps a copy of what it overwrote so restoring can be undone', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(xml, 'xml-after')
    await restoreCopy({ collectionPath: db, copyId: copy.id }, deps())
    const undo = await restoreSlot(db)
    expect(undo?.files.map((f) => f.target)).toEqual([db, xml])
    expect((await restoreCopy({ collectionPath: db, copyId: undo?.id ?? '' }, deps())).ok).toBe(
      true,
    )
    expect(readFileSync(db, 'utf8')).toBe('db-after')
    expect(readFileSync(xml, 'utf8')).toBe('xml-after')
  })

  it('restoring never changes the five history copies', async () => {
    const path = collection('Traktor', 'collection.nml', 'v0')
    for (let now = 1; now <= 5; now++) {
      writeFileSync(path, `v${now}`)
      await takeCopy(path, [], 'run', now)
    }
    const before = (await listCopies(path)).map((c) => c.id)
    const oldest = before[before.length - 1]
    await restoreCopy({ collectionPath: path, copyId: oldest }, deps())
    await restoreCopy({ collectionPath: path, copyId: oldest }, deps())
    await restoreCopy({ collectionPath: path, copyId: before[0] }, deps())
    expect((await listCopies(path)).map((c) => c.id)).toEqual(before)
    expect(readFileSync(path, 'utf8')).toBe('v5')
  })

  it('a restore stopped before any file was replaced keeps the previous undo copy as it was', async () => {
    const path = collection('Traktor', 'collection.nml', 'first')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'second')
    await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())
    const slot = await restoreSlot(path)
    const kept = readFileSync(join(copyFolder(slot as LibraryCopy), 'collection.nml'))
    writeFileSync(path, 'third')
    expect(
      await restoreCopy(
        { collectionPath: path, copyId: copy.id },
        deps({ isRunning: async () => true }),
      ),
    ).toEqual({ ok: false, reason: 'running' })
    expect(await restoreSlot(path)).toEqual(slot)
    expect(readFileSync(join(copyFolder(slot as LibraryCopy), 'collection.nml'))).toEqual(kept)
    expect(readFileSync(path, 'utf8')).toBe('third')
  })

  it('restoring from the undo copy and being stopped keeps that undo copy', async () => {
    const path = collection('Traktor', 'collection.nml', 'first')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'second')
    await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())
    const slot = (await restoreSlot(path)) as LibraryCopy
    writeFileSync(path, 'third')
    expect(
      await restoreCopy(
        { collectionPath: path, copyId: slot.id },
        deps({ isRunning: async () => true }),
      ),
    ).toEqual({ ok: false, reason: 'running' })
    expect(await restoreSlot(path)).toEqual(slot)
    expect(readFileSync(join(copyFolder(slot), 'collection.nml'), 'utf8')).toBe('second')
    expect(await restoreCopy({ collectionPath: path, copyId: slot.id }, deps())).toEqual({
      ok: true,
    })
    expect(readFileSync(path, 'utf8')).toBe('second')
  })

  it('refuses while the program is open and changes nothing', async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'after')
    const d = deps({ ensureClosed: async () => false })
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, d)).toEqual({
      ok: false,
      reason: 'running',
    })
    expect(readFileSync(path, 'utf8')).toBe('after')
    expect(await restoreSlot(path)).toBeNull()
    expect(d.discardQueue).not.toHaveBeenCalled()
  })

  it('stops if the program opens mid-restore and says the restore is half done', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(xml, 'xml-after')
    const isRunning = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const d = deps({ isRunning })
    expect(await restoreCopy({ collectionPath: db, copyId: copy.id }, d)).toEqual({
      ok: false,
      reason: 'partial',
    })
    expect(readFileSync(db, 'utf8')).toBe('db-before')
    expect(readFileSync(xml, 'utf8')).toBe('xml-after')
    expect(leftovers(db)).toEqual([])
    expect(d.discardQueue).toHaveBeenCalledTimes(1)
  })

  it('keeps the waiting changes when the program opens before any file was replaced', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(xml, 'xml-after')
    const d = deps({ isRunning: async () => true })
    expect(await restoreCopy({ collectionPath: db, copyId: copy.id }, d)).toEqual({
      ok: false,
      reason: 'running',
    })
    expect(readFileSync(db, 'utf8')).toBe('db-after')
    expect(readFileSync(xml, 'utf8')).toBe('xml-after')
    expect(leftovers(db)).toEqual([])
    expect(d.discardQueue).not.toHaveBeenCalled()
  })

  it('a running check that fails before any file was replaced is a failure, not an open program', async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'after')
    const d = deps({ isRunning: async () => Promise.reject(new Error('ps')) })
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, d)).toEqual({
      ok: false,
      reason: 'failed',
    })
    expect(readFileSync(path, 'utf8')).toBe('after')
    expect(leftovers(path)).toEqual([])
    expect(d.discardQueue).not.toHaveBeenCalled()
  })

  it('a running check that fails after a file was replaced says the restore is half done and leaves no temp files', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(xml, 'xml-after')
    const isRunning = vi.fn().mockResolvedValueOnce(false).mockRejectedValue(new Error('ps'))
    const d = deps({ isRunning })
    expect(await restoreCopy({ collectionPath: db, copyId: copy.id }, d)).toEqual({
      ok: false,
      reason: 'partial',
    })
    expect(readFileSync(xml, 'utf8')).toBe('xml-after')
    expect(leftovers(db)).toEqual([])
    expect(d.discardQueue).toHaveBeenCalledTimes(1)
  })

  it('fails without changing anything when the closed or log checks throw', async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'after')
    const req = { collectionPath: path, copyId: copy.id }
    const closedThrows = deps({ ensureClosed: async () => Promise.reject(new Error('ps')) })
    const logThrows = deps({
      pendingLog: () => {
        throw new Error('stat')
      },
    })
    expect(await restoreCopy(req, closedThrows)).toEqual({ ok: false, reason: 'failed' })
    expect(await restoreCopy(req, logThrows)).toEqual({ ok: false, reason: 'failed' })
    expect(readFileSync(path, 'utf8')).toBe('after')
    expect(await restoreSlot(path)).toBeNull()
    expect(leftovers(path)).toEqual([])
  })

  it('brings back a collection whose file was deleted', async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    rmSync(path)
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: true,
    })
    expect(readFileSync(path, 'utf8')).toBe('before')
    expect(leftovers(path)).toEqual([])
  })

  // Engine can leave its -wal with frames after it closes, and a crash always does. Read
  // as "still saving", that -wal refused every restore for good. Folded first, the restore
  // goes ahead, and its undo copy holds what Engine saved in the -wal too.
  it('restores over a journal Engine left behind, keeping it in the undo copy', async () => {
    const db = join(dir, 'Engine Library', 'Database2', 'm.db')
    mkdirSync(dirname(db), { recursive: true })
    const before = new Database(db)
    before.exec("CREATE TABLE Track (title TEXT); INSERT INTO Track VALUES ('Before')")
    before.close()
    const copy = await takeCopy(db, [], 'cues', 1)
    const engine = new Database(db)
    engine.pragma('journal_mode = WAL')
    engine.pragma('wal_autocheckpoint = 0')
    engine.exec("UPDATE Track SET title = 'Saved by Engine'")
    copyFileSync(db, `${db}.crash`)
    copyFileSync(`${db}-wal`, `${db}-wal.crash`)
    engine.close()
    copyFileSync(`${db}.crash`, db)
    copyFileSync(`${db}-wal.crash`, `${db}-wal`)

    expect(
      await restoreCopy(
        { collectionPath: db, copyId: copy.id },
        deps({ pendingLog: enginePendingLog, foldLog: foldLeftJournal }),
      ),
    ).toEqual({ ok: true })

    expect(existsSync(`${db}-wal`)).toBe(false)
    const restored = new Database(db, { readonly: true })
    expect(restored.prepare('SELECT title FROM Track').all()).toEqual([{ title: 'Before' }])
    restored.close()
    const undo = (await restoreSlot(db)) as LibraryCopy
    const kept = new Database(join(copyFolder(undo), 'm.db'), { readonly: true })
    expect(kept.prepare('SELECT title FROM Track').all()).toEqual([{ title: 'Saved by Engine' }])
    kept.close()
  })

  it('refuses when rekordbox still has an unfolded log', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const copy = await takeCopy(db, [], 'cues', 1)
    writeFileSync(db, 'db-after')
    writeFileSync(`${db}-wal`, 'frames')
    expect(
      await restoreCopy(
        { collectionPath: db, copyId: copy.id },
        deps({ pendingLog: rekordboxPendingLog }),
      ),
    ).toEqual({ ok: false, reason: 'pending-log' })
    expect(readFileSync(db, 'utf8')).toBe('db-after')
    expect(await restoreSlot(db)).toBeNull()
  })

  it('treats an empty rekordbox log as folded so the restore can go ahead', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    writeFileSync(`${db}-wal`, '')
    expect(rekordboxPendingLog(db)).toBe(false)
    writeFileSync(`${db}-wal`, 'frames')
    expect(rekordboxPendingLog(db)).toBe(true)
  })

  it('sees an Engine wal or journal with data as a log still to fold', async () => {
    const db = collection('Engine Library/Database2', 'm.db', 'db')
    expect(enginePendingLog(db)).toBe(false)
    writeFileSync(`${db}-journal`, 'pages')
    expect(enginePendingLog(db)).toBe(true)
    rmSync(`${db}-journal`)
    writeFileSync(`${db}-wal`, 'frames')
    expect(enginePendingLog(db)).toBe(true)
  })

  it('refuses a copy of another collection', async () => {
    const old = collection('Traktor 4.4', 'collection.nml', 'old')
    const current = collection('Traktor 4.5', 'collection.nml', 'current')
    const copy = await takeCopy(old, [], 'run', 1)
    expect(await restoreCopy({ collectionPath: current, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(readFileSync(current, 'utf8')).toBe('current')
    expect(readFileSync(old, 'utf8')).toBe('old')
  })

  it('refuses a listed copy whose manifest names another collection', async () => {
    const path = collection('Traktor 4.5', 'collection.nml', 'current')
    const other = collection('Traktor 4.4', 'collection.nml', 'old')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'after')
    writeFileSync(
      join(copyFolder(copy), 'copy.json'),
      JSON.stringify({
        ...copy,
        collectionPath: other,
        files: [{ name: 'collection.nml', target: other }],
      }),
    )
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'other-collection',
    })
    expect(readFileSync(path, 'utf8')).toBe('after')
    expect(readFileSync(other, 'utf8')).toBe('old')
    expect(await restoreSlot(path)).toBeNull()
  })

  it('refuses a copy whose manifest points a file outside the collection folder and leaves that file alone', async () => {
    const path = collection('Traktor', 'collection.nml', 'current')
    const outside = collection('Elsewhere', 'settings.tsi', 'outside')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(
      join(copyFolder(copy), 'copy.json'),
      JSON.stringify({ ...copy, files: [{ name: 'collection.nml', target: outside }] }),
    )
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(readFileSync(outside, 'utf8')).toBe('outside')
    expect(readFileSync(path, 'utf8')).toBe('current')
  })

  it('on Windows a copy whose path differs only in letter case is the same collection', async () => {
    const platform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const path = collection('TRAKTOR', 'collection.nml', 'before')
      const copy = await takeCopy(path, [], 'run', 1)
      writeFileSync(path, 'after')
      expect(
        await restoreCopy({ collectionPath: path.toUpperCase(), copyId: copy.id }, deps()),
      ).toEqual({ ok: true })
      expect(readFileSync(path, 'utf8')).toBe('before')
    } finally {
      Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    }
  })

  it('refuses an id that is not among the copies', async () => {
    const path = collection('Traktor', 'collection.nml', 'current')
    await takeCopy(path, [], 'run', 1)
    expect(await restoreCopy({ collectionPath: path, copyId: '999' }, deps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
  })

  it('fails without touching the collection when the undo copy cannot be taken', async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    rmSync(path)
    mkdirSync(path)
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'failed',
    })
    expect(readdirSync(path)).toEqual([])
    expect(leftovers(path)).toEqual([])
  })

  it("discards that program's waiting changes so they don't land on the restored copy", async () => {
    const path = collection('Traktor', 'collection.nml', 'before')
    const copy = await takeCopy(path, [], 'run', 1)
    const d = deps()
    await restoreCopy({ collectionPath: path, copyId: copy.id }, d)
    expect(d.discardQueue).toHaveBeenCalledTimes(1)
  })

  it('a failed undo-copy commit puts the library back and keeps the previous undo copy', async () => {
    const path = collection('Traktor', 'collection.nml', 'first')
    const copy = await takeCopy(path, [], 'run', 1)
    writeFileSync(path, 'second')
    await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())
    const slot = (await restoreSlot(path)) as LibraryCopy
    writeFileSync(path, 'third')
    renames.refuse = (from) => from.endsWith('.staged')
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'failed',
    })
    expect(readFileSync(path, 'utf8')).toBe('third')
    expect(leftovers(path)).toEqual([])
    expect(await restoreSlot(path)).toEqual(slot)
    expect(readFileSync(join(copyFolder(slot), 'collection.nml'), 'utf8')).toBe('second')
  })

  it('a half-done restore whose undo copy could not be kept makes it «Antes de restaurar» once the disk lets it, so the state before that restore is not left hidden', async () => {
    const path = collection('Traktor', 'collection.nml', 'first')
    const copy = await takeCopy(path, [], 'run', 1)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    writeFileSync(path, 'second')
    await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())
    writeFileSync(path, 'third')
    now.mockReturnValue(2000)
    let commitTries = 0
    renames.refuse = (from) =>
      from.endsWith('.staged')
        ? commitTries++ === 0
        : commitTries > 0 && from.endsWith('.surco-tmp')
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'partial',
    })
    const slot = (await restoreSlot(path)) as LibraryCopy
    expect(slot.takenAt).toBe(2000)
    expect(readFileSync(join(copyFolder(slot), 'collection.nml'), 'utf8')).toBe('third')
  })

  it('restoring the old «Antes de restaurar» after a half-done restore never loses the state before that restore', async () => {
    const path = collection('Traktor', 'collection.nml', 'first')
    const copy = await takeCopy(path, [], 'run', 1)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    writeFileSync(path, 'second')
    await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())
    const shown = (await restoreSlot(path)) as LibraryCopy
    writeFileSync(path, 'third')
    now.mockReturnValue(2000)
    let commitTried = false
    renames.refuse = (from) => {
      if (from.endsWith('.staged')) commitTried = true
      return from.endsWith('.staged') || (commitTried && from.endsWith('.surco-tmp'))
    }
    expect(await restoreCopy({ collectionPath: path, copyId: copy.id }, deps())).toEqual({
      ok: false,
      reason: 'partial',
    })
    renames.refuse = () => false
    now.mockReturnValue(3000)
    expect(await restoreCopy({ collectionPath: path, copyId: shown.id }, deps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
    const slot = (await restoreSlot(path)) as LibraryCopy
    expect(slot.takenAt).toBe(2000)
    expect(await restoreCopy({ collectionPath: path, copyId: slot.id }, deps())).toEqual({
      ok: true,
    })
    expect(readFileSync(path, 'utf8')).toBe('third')
  })

  it('restoring the old «Antes de restaurar» when a crash left a newer one staged and Surco could not recover it at launch keeps the newer one', async () => {
    const path = collection('Traktor', 'collection.nml', 'second')
    const shown = await takeCopy(path, [], 'restore', 1000)
    writeFileSync(path, 'third')
    await stageRestoreCopy(path, [], 2000)
    writeFileSync(path, 'first')
    vi.spyOn(Date, 'now').mockReturnValue(3000)
    expect(await restoreCopy({ collectionPath: path, copyId: shown.id }, deps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
    const slot = (await restoreSlot(path)) as LibraryCopy
    expect(slot.takenAt).toBe(2000)
    expect(readFileSync(join(copyFolder(slot), 'collection.nml'), 'utf8')).toBe('third')
    expect(readFileSync(path, 'utf8')).toBe('first')
  })

  it('undoing a restore removes the playlist file the restore brought back where there was none', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    writeFileSync(db, 'db-after')
    rmSync(xml)
    await restoreCopy({ collectionPath: db, copyId: copy.id }, deps())
    expect(readFileSync(xml, 'utf8')).toBe('xml-before')
    const undo = (await restoreSlot(db)) as LibraryCopy
    expect(await restoreCopy({ collectionPath: db, copyId: undo.id }, deps())).toEqual({ ok: true })
    expect(readFileSync(db, 'utf8')).toBe('db-after')
    expect(readdirSync(dirname(db))).toEqual(['master.db'])
  })

  it('keeps an undo copy of the playlist file a restore overwrites even when master.db is gone', async () => {
    const db = collection('rekordbox', 'master.db', 'db-before')
    const xml = collection('rekordbox', 'masterPlaylists6.xml', 'xml-before')
    const copy = await takeCopy(db, [xml], 'cues', 1)
    rmSync(db)
    writeFileSync(xml, 'xml-after')
    expect(await restoreCopy({ collectionPath: db, copyId: copy.id }, deps())).toEqual({ ok: true })
    const undo = (await restoreSlot(db)) as LibraryCopy
    expect(readFileSync(join(copyFolder(undo), 'masterPlaylists6.xml'), 'utf8')).toBe('xml-after')
    expect(await restoreCopy({ collectionPath: db, copyId: undo.id }, deps())).toEqual({ ok: true })
    expect(readFileSync(xml, 'utf8')).toBe('xml-after')
    expect(readdirSync(dirname(db))).toEqual(['masterPlaylists6.xml'])
  })
})
