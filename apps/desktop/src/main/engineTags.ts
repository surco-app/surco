import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import log from 'electron-log/main'
import type { Database } from 'sql.js'
import { keepsOwnName, sameName, saysNew } from '../shared/sameName'
import type { LibraryTagUpdate, TagChange } from '../shared/types'
import { loadSqlJs } from './engine'
import {
  assertEngineClosed,
  engineOpened,
  writeEngineDatabase,
  writeEngineRow,
} from './engineLibrary'
import { renameEngineDatabase } from './engineRename'
import { engineRowFinder } from './engineRepoint'
import { backupOf } from './libraryBackups'
import { type PathMatchOptions, pathKey } from './libraryPathKey'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { writeBackup } from './rekordboxSessionBackup'

// Rewrites the text names Engine DJ keeps on a Track row when a review fixed the file.
// The twin of engineRepoint.ts: Engine closed, a backup first, write-then-rename, and a
// name Engine already spells otherwise is left alone rather than overwritten.

const FIELDS = ['title', 'artist', 'album', 'genre'] as const
type EngineField = (typeof FIELDS)[number]

// Engine stores no album artist, so that field never reaches this library.
const isEngineField = (field: string): field is EngineField =>
  (FIELDS as readonly string[]).includes(field)

const textOf = (stored: unknown) => String(stored ?? '')

const landedAs = (kept: boolean): LibraryRepointResult => ({
  written: true,
  ...(kept && { kept }),
})

export interface EngineTagsOptions {
  sessionBackup?: (dbPath: string) => Promise<void>
}

export function updateEngineTags(
  libraryDir: string,
  updates: (LibraryTagUpdate & PathMatchOptions)[],
  options: EngineTagsOptions = {},
): Promise<LibraryRepointResult[]> {
  return writeEngineDatabase(join(libraryDir, 'Database2', 'm.db'), () =>
    writeEngineTags(libraryDir, updates, options),
  )
}

async function writeEngineTags(
  libraryDir: string,
  updates: (LibraryTagUpdate & PathMatchOptions)[],
  options: EngineTagsOptions = {},
): Promise<LibraryRepointResult[]> {
  const dbPath = join(libraryDir, 'Database2', 'm.db')
  const results: (LibraryRepointResult | null)[] = updates.map(() => null)
  const settle = (fallback: LibraryRepointResult) => results.map((r) => r ?? fallback)

  try {
    await assertEngineClosed(dbPath)
  } catch {
    return settle({ written: false, reason: 'engine-running' })
  }

  let db: Database
  try {
    const SQL = await loadSqlJs()
    db = new SQL.Database(await readFile(dbPath))
    db.exec('SELECT id FROM Track LIMIT 1')
  } catch (e) {
    log.warn(`Engine DJ tags: cannot read ${dbPath}: ${(e as Error).message}`)
    return settle({ written: false, reason: 'unreadable' })
  }

  try {
    const rows = (
      db.exec('SELECT id, path, title, artist, album, genre FROM Track ORDER BY id')[0]?.values ??
      []
    ).map(([id, path, title, artist, album, genre]) => ({
      id: Number(id),
      path: String(path),
      title,
      artist,
      album,
      genre,
    }))
    const find = engineRowFinder(libraryDir, rows)
    const writes: { index: number; id: number; set: [EngineField, TagChange][]; kept: boolean }[] =
      []
    for (const [index, update] of updates.entries()) {
      const set = Object.entries(update.fields).filter(
        (entry): entry is [EngineField, TagChange] => isEngineField(entry[0]) && !!entry[1],
      )
      if (set.length === 0) {
        results[index] = { written: false, reason: 'no-match' }
        continue
      }
      const matches = find(update.path, pathKey(update))
      // Each field on its own, as Traktor's: one Engine spells otherwise stays, and holds
      // back none of the others.
      const still =
        matches.length === 1
          ? set.filter(([field, change]) => {
              const held = textOf(matches[0][field])
              return sameName(held, change.from) && !saysNew(held, change)
            })
          : []
      const already =
        matches.length === 1 &&
        set.some(([field, change]) => saysNew(textOf(matches[0][field]), change))
      const kept =
        matches.length === 1 &&
        set.some(([field, change]) => keepsOwnName(textOf(matches[0][field]), change))
      if (matches.length === 0) results[index] = { written: false, reason: 'no-match' }
      else if (matches.length > 1) results[index] = { written: false, reason: 'ambiguous' }
      else if (still.length === 0)
        results[index] = already ? landedAs(kept) : { written: false, reason: 'changed' }
      else writes.push({ index, id: matches[0].id, set: still, kept })
    }
    if (writes.length === 0) return settle({ written: false, reason: 'no-match' })

    try {
      await options.sessionBackup?.(dbPath)
      await writeBackup(dbPath, backupOf(dbPath, 'backup'))
    } catch (e) {
      log.warn(`Engine DJ tags: backup failed: ${(e as Error).message}`)
      return settle({ written: false, reason: 'backup-failed' })
    }

    const landed = writes.filter((w) => {
      const written = writeEngineRow(db, w.id, () =>
        db.run(
          `UPDATE Track SET ${w.set.map(([field]) => `${field} = ?`).join(', ')} WHERE id = ?`,
          [...w.set.map(([, change]) => change.to), w.id],
        ),
      )
      if (!written) results[w.index] = { written: false, reason: 'turned-down' }
      return written
    })
    if (landed.length === 0) return settle({ written: false, reason: 'no-match' })

    // Engine launched while the rows were being read would write its old copy back over
    // this one on quit, so the check repeats right before the swap.
    try {
      await assertEngineClosed(dbPath)
    } catch {
      return settle({ written: false, reason: 'engine-running' })
    }
    const tmp = `${dbPath}.surco-tmp`
    try {
      await writeFile(tmp, db.export())
      await renameEngineDatabase(tmp, dbPath, () => assertEngineClosed(dbPath))
    } catch (e) {
      log.warn(`Engine DJ tags: write failed: ${(e as Error).message}`)
      await unlink(tmp).catch(() => {})
      return settle({
        written: false,
        reason: engineOpened(e) ? 'engine-running' : 'write-failed',
      })
    }
    for (const w of landed) results[w.index] = landedAs(w.kept)
    return settle({ written: false, reason: 'no-match' })
  } finally {
    db.close()
  }
}
