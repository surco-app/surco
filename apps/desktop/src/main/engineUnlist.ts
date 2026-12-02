import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import log from 'electron-log/main'
import type { Database } from 'sql.js'
import type { LibraryRemoveOutcome } from '../shared/types'
import { loadSqlJs } from './engine'
import {
  deletePlaylistEntity,
  type EngineDuplicateOptions,
  writeEngineChange,
} from './engineDuplicates'
import { assertEngineClosed, withEngineDatabase } from './engineLibrary'
import { engineRowFinder } from './engineRows'
import { pathKey } from './libraryPathKey'
import type { LibraryRemoveReport } from './libraryRemoveReport'

// A file the user throws away leaves every Engine DJ playlist, so no set points at a file
// that is gone. Its Track row stays: Engine's other databases (history, sync) can name a
// track id, and nothing measured shows that deleting it leaves them valid.

const SKIPPED = new Set(['engine-running', 'backup-failed'])

export interface EngineUnlistOptions extends EngineDuplicateOptions {
  // Asked before the library is read, because Engine's newest rows sit in a WAL the read does
  // not see and a close folds them in. It answers true at once when Engine is not running.
  ensureClosed?: () => Promise<boolean>
}

export async function unlistEngineTracks(
  libraryDir: string,
  requested: string[],
  options: EngineUnlistOptions = {},
): Promise<LibraryRemoveOutcome[]> {
  const reports = await unlistEngineReports(libraryDir, requested, options)
  return reports.map((r) => r.outcome)
}

export function unlistEngineReports(
  libraryDir: string,
  requested: string[],
  options: EngineUnlistOptions = {},
): Promise<LibraryRemoveReport[]> {
  const key = pathKey(options)
  const paths = [...new Map(requested.map((p) => [key(p), p])).values()]
  return withEngineDatabase(join(libraryDir, 'Database2', 'm.db'), async () => {
    const reports = await unlistUnique(libraryDir, paths, options)
    const byKey = new Map(paths.map((p, i) => [key(p), reports[i]]))
    return requested.map((p) => byKey.get(key(p)) as LibraryRemoveReport)
  })
}

async function unlistUnique(
  libraryDir: string,
  paths: string[],
  options: EngineUnlistOptions,
): Promise<LibraryRemoveReport[]> {
  const dbPath = join(libraryDir, 'Database2', 'm.db')
  if (options.ensureClosed && !(await options.ensureClosed()))
    return paths.map(() => ({ outcome: 'skipped', reason: 'engine-running' }))

  let db: Database | undefined
  let uuid: string
  try {
    const SQL = await loadSqlJs()
    db = new SQL.Database(await readFile(dbPath))
    db.exec('SELECT id FROM Track LIMIT 1')
    uuid = String(db.exec('SELECT uuid FROM Information')[0].values[0][0])
  } catch (e) {
    db?.close()
    log.warn(`Engine DJ unlist: cannot read ${dbPath}: ${(e as Error).message}`)
    return paths.map(() => ({ outcome: 'failed', reason: 'unreadable' }))
  }

  try {
    const stored = (db.exec('SELECT id, path FROM Track ORDER BY id')[0]?.values ?? []).map(
      ([id, path]) => ({ id: Number(id), path: String(path) }),
    )
    const key = pathKey(options)
    const rowsOf = engineRowFinder(libraryDir, stored)
    const outcomes: LibraryRemoveReport[] = []
    const entityIds: number[] = []
    const pending: number[] = []
    for (const [index, path] of paths.entries()) {
      const rows = rowsOf(path, key)
      if (rows.length > 1) outcomes.push({ outcome: 'failed', reason: 'ambiguous' })
      else if (rows.length === 0) outcomes.push({ outcome: 'none' })
      else {
        outcomes.push({ outcome: 'unlisted' })
        const entities = (
          db.exec('SELECT id FROM PlaylistEntity WHERE trackId = ? AND databaseUuid = ?', [
            rows[0].id,
            uuid,
          ])[0]?.values ?? []
        ).map(([id]) => Number(id))
        if (entities.length === 0) continue
        entityIds.push(...entities)
        pending.push(index)
      }
    }
    if (pending.length === 0) return outcomes

    // The prompt came before the read; this is the last guard before the swap, which also
    // catches a WAL left by a crashed session.
    const closed = await assertEngineClosed(dbPath).then(
      () => true,
      () => false,
    )
    const reason = closed
      ? await writeEngineChange(db, dbPath, options, () => {
          for (const id of entityIds) deletePlaylistEntity(db, id)
        })
      : 'engine-running'
    for (const index of pending)
      outcomes[index] = reason
        ? { outcome: SKIPPED.has(reason) ? 'skipped' : 'failed', reason }
        : { outcome: 'unlisted', wrote: true }
    return outcomes
  } finally {
    db.close()
  }
}
