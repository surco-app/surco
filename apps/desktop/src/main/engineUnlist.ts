import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import log from 'electron-log/main'
import type { Database } from 'sql.js'
import { loadSqlJs } from './engine'
import { deletePlaylistEntity, dropEngineTrack, dropEngineWaves } from './engineDrop'
import { type EngineDuplicateOptions, writeEngineChange } from './engineDuplicates'
import { assertEngineClosed, foldLeftJournal, writeEngineDatabase } from './engineLibrary'
import { engineRowFinder } from './engineRows'
import { pathKey } from './libraryPathKey'
import type { LibraryRemoveReport } from './libraryRemoveReport'

// A file the user throws away leaves every Engine DJ playlist, so no set points at a file
// that is gone. Its Track row stays, out of every playlist, unless the DJ asked for the track to
// leave the collection (`drop`): it then goes as Engine itself takes one out (engineDrop.ts).

const SKIPPED = new Set(['engine-running', 'backup-failed'])

export interface EngineUnlistOptions extends EngineDuplicateOptions {
  // Asked before the library is read, because Engine's newest rows sit in a WAL the read does
  // not see and a close folds them in. It answers true at once when Engine is not running.
  ensureClosed?: () => Promise<boolean>
  drop?: boolean
}

export function unlistEngineReports(
  libraryDir: string,
  requested: string[],
  options: EngineUnlistOptions = {},
): Promise<LibraryRemoveReport[]> {
  const key = pathKey(options)
  const paths = [...new Map(requested.map((p) => [key(p), p])).values()]
  return writeEngineDatabase(join(libraryDir, 'Database2', 'm.db'), async () => {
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
  if (options.ensureClosed) {
    if (!(await options.ensureClosed()))
      return paths.map(() => ({ outcome: 'skipped', reason: 'engine-running' }))
    await foldLeftJournal(dbPath)
  }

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
    // Two spellings can reach the same row, and a second delete of one entry would fail.
    const entityIds = new Set<number>()
    const dropped = new Set<number>()
    const pending: number[] = []
    for (const [index, path] of paths.entries()) {
      const rows = rowsOf(path, key)
      if (rows.length > 1) outcomes.push({ outcome: 'failed', reason: 'ambiguous' })
      else if (rows.length === 0) outcomes.push({ outcome: 'none' })
      else if (options.drop) {
        outcomes.push({ outcome: 'none' })
        dropped.add(rows[0].id)
        pending.push(index)
      } else {
        outcomes.push({ outcome: 'unlisted' })
        const entities = (
          db.exec('SELECT id FROM PlaylistEntity WHERE trackId = ? AND databaseUuid = ?', [
            rows[0].id,
            uuid,
          ])[0]?.values ?? []
        ).map(([id]) => Number(id))
        if (entities.length === 0) continue
        for (const id of entities) entityIds.add(id)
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
          const now = options.now?.() ?? new Date()
          for (const id of dropped) dropEngineTrack(db, uuid, id, now)
        })
      : 'engine-running'
    if (reason === null) await dropEngineWaves(libraryDir, uuid, [...dropped])
    for (const index of pending)
      outcomes[index] = reason
        ? { outcome: SKIPPED.has(reason) ? 'skipped' : 'failed', reason }
        : { outcome: options.drop ? 'removed' : 'unlisted', wrote: true }
    return outcomes
  } finally {
    db.close()
  }
}
