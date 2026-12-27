import { mkdirSync, realpathSync } from 'node:fs'
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import { ENGINE_3_SCHEMA } from './engine3Fixture'
import { openingEngineDuringTheWait } from './engineLateOpen.fixture'
import { addToEngineLibrary, setEngineWriteGatherMs } from './engineLibrary'
import { isEngineDjRunning } from './engineProcess'
import { updateEngineTags } from './engineTags'
import { backupOf } from './libraryBackups'
import { renameWithRetry } from './renameRetry'

vi.mock('./engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('./renameRetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./renameRetry')>()
  return { ...actual, renameWithRetry: vi.fn(actual.renameWithRetry) }
})

let SQL: SqlJsStatic
beforeAll(async () => {
  const require = createRequire(import.meta.url)
  const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
  SQL = await initSqlJs({
    wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  })
})
beforeEach(() => vi.mocked(isEngineDjRunning).mockResolvedValue(false))

interface Library {
  dir: string
  dbPath: string
  music: string
  file: string
}

async function library(
  rows: string[] = ['../music/c.mp3'],
  storedArtist = 'Dj Lara',
): Promise<Library> {
  const root = await mkdtemp(join(tmpdir(), 'surco-engine-tags-'))
  const dir = join(root, 'Engine Library')
  const music = join(root, 'music')
  await mkdir(join(dir, 'Database2'), { recursive: true })
  await mkdir(music)
  await writeFile(join(music, 'c.mp3'), Buffer.alloc(100))
  const db = new SQL.Database()
  db.exec(ENGINE_3_SCHEMA)
  for (const path of rows) {
    db.run(
      "INSERT INTO Track (path, filename, fileType, fileBytes, bitrate, title, artist, album, genre) VALUES (?, 'c.mp3', 'mp3', 100, 320, 'Old Title', ?, 'X', 'electronic')",
      [path, storedArtist],
    )
  }
  const dbPath = join(dir, 'Database2', 'm.db')
  await writeFile(dbPath, db.export())
  db.close()
  return { dir, dbPath, music, file: join(music, 'c.mp3') }
}

async function track(path: string, id = 1): Promise<Record<string, unknown>> {
  const db: Database = new SQL.Database(await readFile(path))
  const stmt = db.prepare('SELECT * FROM Track WHERE id = ?', [id])
  stmt.step()
  const row = stmt.getAsObject()
  stmt.free()
  db.close()
  return row
}

const artist = (path: string, from = 'Dj Lara', to = 'DJ Lara') => ({
  path,
  fields: { artist: { from, to } },
})

describe('updateEngineTags', () => {
  // One name the library turns down (a trigger, a constraint) must not lose the others.
  it('fixes the other names when the library turns one row down, and says which', async () => {
    const lib = await library(['../music/c.mp3', '../music/d.mp3'])
    await writeFile(join(lib.music, 'd.mp3'), Buffer.alloc(100))
    const db = new SQL.Database(await readFile(lib.dbPath))
    db.exec(
      "CREATE TRIGGER turn_down BEFORE UPDATE OF title ON Track WHEN NEW.id = 1 BEGIN SELECT RAISE(ABORT, 'turned down'); END",
    )
    await writeFile(lib.dbPath, db.export())
    db.close()
    const fields = { title: { from: 'Old Title', to: 'New Title' } }

    const results = await updateEngineTags(lib.dir, [
      { path: lib.file, fields },
      { path: join(lib.music, 'd.mp3'), fields },
    ])

    expect(results).toEqual([{ written: false, reason: 'turned-down' }, { written: true }])
    expect((await track(lib.dbPath, 1)).title).toBe('Old Title')
    expect((await track(lib.dbPath, 2)).title).toBe('New Title')
  })

  it('rewrites the artist of the row that names this file and nothing else', async () => {
    const lib = await library()
    const before = await track(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result).toEqual({ written: true })
    // Engine's own trigger stamps lastEditTime on any update.
    expect(await track(lib.dbPath)).toEqual({
      ...before,
      artist: 'DJ Lara',
      lastEditTime: expect.any(Number),
    })
  })

  it('rewrites every field the review changed in one row', async () => {
    const lib = await library()
    const [result] = await updateEngineTags(lib.dir, [
      {
        path: lib.file,
        fields: {
          title: { from: 'Old Title', to: 'New Title' },
          album: { from: 'X', to: 'Y' },
          genre: { from: 'electronic', to: 'Electronic' },
        },
      },
    ])
    expect(result).toEqual({ written: true })
    expect(await track(lib.dbPath)).toMatchObject({
      title: 'New Title',
      artist: 'Dj Lara',
      album: 'Y',
      genre: 'Electronic',
    })
  })

  // The user may have fixed the name in Engine already; the review must not undo it.
  it('leaves a row whose artist Engine already spells otherwise', async () => {
    const lib = await library()
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file, 'DJ LARA')])
    expect(result).toEqual({ written: false, reason: 'changed' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // The 23/11 replacement test: the row's title came from the file name and the file had no
  // title tag, so the title Surco filled in did not match, and the artist the DJ typed was
  // held back with it. Each field is judged on its own, as Traktor's are.
  it('rewrites the artist when Engine already spells the title otherwise', async () => {
    const lib = await library()
    const [result] = await updateEngineTags(lib.dir, [
      {
        path: lib.file,
        fields: {
          title: { from: '', to: 'New Title' },
          artist: { from: 'Dj Lara', to: 'DJ Lara' },
        },
      },
    ])
    expect(result).toEqual({ written: true, kept: true })
    expect(await track(lib.dbPath)).toMatchObject({ title: 'Old Title', artist: 'DJ Lara' })
  })

  // Reads trim, and Engine may hold the name with the spaces or without them: that is the
  // same name, not one the DJ chose, and it left Engine on the old spelling.
  it.each([
    ['Dj Lara', 'Dj Lara '],
    ['Dj Lara ', 'Dj Lara'],
  ])('fixes "%s" when the review read "%s"', async (stored, from) => {
    const lib = await library(['../music/c.mp3'], stored)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file, from)])
    expect(result).toEqual({ written: true })
    expect((await track(lib.dbPath)).artist).toBe('DJ Lara')
  })

  it('still writes a fix that only changes how the accents are composed', async () => {
    const [split, whole] = ['Cafe\u0301', 'Caf\u00e9']
    const lib = await library(['../music/c.mp3'], split)
    await updateEngineTags(lib.dir, [artist(lib.file, split, whole)])
    expect((await track(lib.dbPath)).artist).toBe(whole)
  })

  it('takes away the spaces Engine still holds when that is all the review fixed', async () => {
    const lib = await library(['../music/c.mp3'], 'DJ Lara ')
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file, 'DJ Lara ')])
    expect(result).toEqual({ written: true })
    expect((await track(lib.dbPath)).artist).toBe('DJ Lara')
  })

  // Add to Engine DJ writes the new tags into the row before the name patch runs, so a row that
  // already holds what the review wrote is done, not changed behind its back.
  it('counts a row that already holds the new artist as written without touching the library', async () => {
    const lib = await library(['../music/c.mp3'], 'DJ Lara')
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file, '', 'DJ Lara')])
    expect(result).toEqual({ written: true })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  it('compares names regardless of Unicode normalization', async () => {
    const lib = await library(['../music/c.mp3'], 'José'.normalize('NFC'))
    const [result] = await updateEngineTags(lib.dir, [
      artist(lib.file, 'José'.normalize('NFD'), 'Jose'),
    ])
    expect(result).toEqual({ written: true })
  })

  it('writes nothing for an album artist, which Engine does not store', async () => {
    const lib = await library()
    const before = await stat(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [
      { path: lib.file, fields: { albumArtist: { from: 'a', to: 'b' } } },
    ])
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect((await stat(lib.dbPath)).mtimeMs).toBe(before.mtimeMs)
  })

  it('leaves the library untouched for a file it never had', async () => {
    const lib = await library()
    const before = await stat(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(join(lib.music, 'other.mp3'))])
    expect(result).toEqual({ written: false, reason: 'no-match' })
    expect((await stat(lib.dbPath)).mtimeMs).toBe(before.mtimeMs)
  })

  it('refuses to choose between two rows for the same file', async () => {
    const lib = await library(['../music/c.mp3', '../link/c.mp3'])
    await symlink(lib.music, join(lib.dir, '..', 'link'))
    const [result] = await updateEngineTags(lib.dir, [
      { ...artist(lib.file), realPath: realpathSync },
    ])
    expect(result).toEqual({ written: false, reason: 'ambiguous' })
  })

  // Each resolve pays an lstat per path component, on a NAS library too: resolving every
  // row for every reviewed track made the sync grow with library size times batch size.
  it('resolves only the rows that share the file name', async () => {
    const lib = await library([
      '../music/c.mp3',
      ...Array.from({ length: 40 }, (_, i) => `../music/other-${i}.mp3`),
    ])
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return realpathSync(p)
    }
    const [result] = await updateEngineTags(lib.dir, [{ ...artist(lib.file), realPath }])
    expect(result).toEqual({ written: true })
    expect(resolved.filter((p) => p.includes('other-'))).toEqual([])
  })

  it('finds a row stored through a symlinked folder', async () => {
    const lib = await library(['../link/c.mp3'])
    await symlink(lib.music, join(lib.dir, '..', 'link'))
    const [result] = await updateEngineTags(lib.dir, [
      { ...artist(lib.file), realPath: realpathSync },
    ])
    expect(result).toEqual({ written: true })
  })

  // Engine keeps the library in memory and writes it back on exit, so a write made while it
  // runs would be lost.
  it('refuses while Engine DJ is open', async () => {
    const lib = await library()
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  // The write waits for Surco's own read of a big library, long enough for the DJ to open
  // Engine, whose changes the swap would throw away.
  it('refuses when Engine DJ opens while the write waits for a read', async () => {
    const lib = await library()
    const bytes = await readFile(lib.dbPath)
    const [result] = await openingEngineDuringTheWait(lib.dbPath, () =>
      updateEngineTags(lib.dir, [artist(lib.file)]),
    )
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
    expect(await readdir(join(lib.dir, 'Database2'))).not.toContain('m.db.surco-tmp')
  })

  // Engine may launch while the rows are being read; it would write its old copy back over
  // ours on quit, so the check repeats right before the swap.
  it('refuses when Engine DJ opens after the rows were read', async () => {
    const lib = await library()
    vi.mocked(isEngineDjRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result).toEqual({ written: false, reason: 'engine-running' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
    expect(await readdir(join(lib.dir, 'Database2'))).not.toContain('m.db.surco-tmp')
  })

  it('reports a failed swap, keeps the library and leaves no temporary file', async () => {
    const lib = await library()
    vi.mocked(renameWithRetry).mockRejectedValueOnce(new Error('EPERM'))
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result).toEqual({ written: false, reason: 'write-failed' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
    expect(await readdir(join(lib.dir, 'Database2'))).not.toContain('m.db.surco-tmp')
  })

  it('keeps the library as it was in a backup, and takes the session copy first', async () => {
    const lib = await library()
    const bytes = await readFile(lib.dbPath)
    const sessionBackup = vi.fn(async () => {})
    await updateEngineTags(lib.dir, [artist(lib.file)], { sessionBackup })
    expect(sessionBackup).toHaveBeenCalledWith(lib.dbPath)
    expect(await readFile(backupOf(lib.dbPath, 'backup'))).toEqual(bytes)
  })

  // A copy keeps the mode of what it copied: a read-only file left a read-only backup, and
  // copying the next one over it was refused, blocking every later write.
  it('replaces a read-only backup left by an earlier write', async () => {
    const lib = await library()
    const bytes = await readFile(lib.dbPath)
    mkdirSync(dirname(backupOf(lib.dbPath, 'backup')), { recursive: true })
    await writeFile(backupOf(lib.dbPath, 'backup'), 'stale')
    await chmod(backupOf(lib.dbPath, 'backup'), 0o444)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result.written).toBe(true)
    expect(await readFile(backupOf(lib.dbPath, 'backup'))).toEqual(bytes)
  })

  it('writes nothing when the session backup fails', async () => {
    const lib = await library()
    const bytes = await readFile(lib.dbPath)
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)], {
      sessionBackup: async () => {
        throw new Error('disk full')
      },
    })
    expect(result).toEqual({ written: false, reason: 'backup-failed' })
    expect(await readFile(lib.dbPath)).toEqual(bytes)
  })

  it('reports an unreadable database without throwing', async () => {
    const lib = await library()
    await writeFile(lib.dbPath, 'not a database')
    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)])
    expect(result).toEqual({ written: false, reason: 'unreadable' })
  })
})

describe('updateEngineTags alongside a conversion adding to Engine', () => {
  it('keeps the row a conversion added while the tag sync was copying the library', async () => {
    const lib = await library()
    const seeded: Database = new SQL.Database(await readFile(lib.dbPath))
    seeded.run(
      "INSERT INTO Information (uuid, schemaVersionMajor, schemaVersionMinor, schemaVersionPatch) VALUES ('u-1', 3, 0, 0)",
    )
    await writeFile(lib.dbPath, seeded.export())
    seeded.close()
    const converted = join(lib.music, 'new.aiff')
    await writeFile(converted, 'audio')
    setEngineWriteGatherMs(0)
    let added: Promise<void> = Promise.resolve()

    const [result] = await updateEngineTags(lib.dir, [artist(lib.file)], {
      sessionBackup: async () => {
        added = addToEngineLibrary(lib.dir, converted, emptyMetadata())
        await Promise.race([added, new Promise((r) => setTimeout(r, 500))])
      },
    })
    await added

    const after: Database = new SQL.Database(await readFile(lib.dbPath))
    const rows = after.exec('SELECT path, artist FROM Track ORDER BY id')[0].values
    after.close()
    expect(result).toEqual({ written: true })
    expect(rows.map((r) => r[0])).toContain('../music/new.aiff')
    expect(rows.find((r) => r[0] === '../music/c.mp3')?.[1]).toBe('DJ Lara')
  })
})
