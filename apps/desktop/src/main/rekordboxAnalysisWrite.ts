import { randomInt, randomUUID } from 'node:crypto'
import { lstatSync, statSync } from 'node:fs'
import { lstat, mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { insideShare } from './rekordboxArtwork'
import { rekordboxPathKey } from './rekordboxDb'
import { EditRefused } from './rekordboxPlaylistEdit'
import type { AnalysisOp, OpOutcome } from './rekordboxQueueOps'
import { rekordboxStamp, takeLocalUsn, unusedRowId } from './rekordboxRows'

type Db = InstanceType<typeof Database>

const NAMES = ['ANLZ0000.DAT', 'ANLZ0000.EXT', 'ANLZ0000.2EX']

// rekordbox takes an analysis it did not write as its own, without analysing the track again,
// when the row says 105: the bits rekordbox itself sets once it has analysed a track. 233 is
// 105 with the grid locked, which is the DJ's call, not Surco's.
const ANALYSED = 105

// rekordbox names a track's analysis folder after the row's UUID, cut after its third
// character. Anything but hex digits and dashes there is not a UUID rekordbox wrote.
const UUID_SHAPE = /^[0-9a-f-]{4,}$/i

const CAMELOT = /^\d{1,2}[AB]$/

// AnalysisDataPath as rekordbox stores it: from the share folder, with a leading slash, which
// is how anlzPathsOf and the other readers resolve it.
export const analysisPathOf = (target: string): string =>
  `/PIONEER/USBANLZ/${basename(dirname(target))}/${basename(target)}/${NAMES[0]}`

// Only rekordbox 7 was seen taking an analysis it did not write; LangPath is the one row of
// agentRegistry read here, since the table also holds the account's credentials. Only the macOS
// form of LangPath was measured; the Windows one has not been, so on Windows this is false and
// nothing is written until it is.
export function isRekordbox7(db: Db): boolean {
  try {
    const row = db
      .prepare(`SELECT str_1 FROM agentRegistry WHERE registry_id = 'LangPath'`)
      .get() as { str_1: string | null } | undefined
    return typeof row?.str_1 === 'string' && row.str_1.includes('/rekordbox 7/')
  } catch {
    return false
  }
}

const sameFile = (op: AnalysisOp): boolean => {
  const st = statSync(op.path, { throwIfNoEntry: false })
  return !!st?.isFile() && st.size === op.size && st.mtimeMs === op.mtimeMs
}

const filesReady = (dir: string): boolean =>
  NAMES.every((name) => {
    const st = lstatSync(join(dir, name), { throwIfNoEntry: false })
    return !!st?.isFile() && st.size > 0
  })

// What a row looks like until rekordbox (or Surco) has analysed it: insertContent writes 0,
// older rows can hold NULL.
const UNANALYSED = `coalesce(AnalysisDataPath, '') = '' AND coalesce(Analysed, 0) = 0`

export function planAnalysis(
  probe: Db,
  op: AnalysisOp,
  shareDir: string,
): { op: AnalysisOp; target: string } | { outcome: OpOutcome } {
  const stale = { outcome: { id: op.id, applied: false, reason: 'stale' as const, notices: [] } }
  if (!isRekordbox7(probe)) return stale
  const row = probe
    .prepare(
      `SELECT FolderPath, UUID FROM djmdContent
        WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0 AND ${UNANALYSED}`,
    )
    .get(op.contentId) as { FolderPath: string | null; UUID: string | null } | undefined
  if (!row?.FolderPath || !row.UUID || !UUID_SHAPE.test(row.UUID)) return stale
  const key = rekordboxPathKey()
  if (key(row.FolderPath) !== key(op.path) || !sameFile(op) || !filesReady(op.dir)) return stale
  const target = resolve(shareDir, 'PIONEER/USBANLZ', row.UUID.slice(0, 3), row.UUID.slice(3))
  if (!insideShare(shareDir, target) || lstatSync(target, { throwIfNoEntry: false })) return stale
  return { op, target }
}

// Never overwrites and never removes what it did not make: each missing folder from the share
// folder down (PIONEER, USBANLZ, the {UUID[0:3]} prefix, the target) is made one at a time, and
// every folder and file goes into written the moment it exists, so removeAnalysisFiles can take
// back exactly that after a failure at any point. The share folder itself is never made, and the
// target must not exist yet.
export async function writeAnalysisFiles(
  dir: string,
  target: string,
  written: string[],
): Promise<void> {
  const chain = [dirname(dirname(dirname(target))), dirname(dirname(target)), dirname(target)]
  for (const folder of chain) {
    try {
      await mkdir(folder)
      written.push(folder)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  await mkdir(target)
  written.push(target)
  for (const name of NAMES) {
    const bytes = await readFile(join(dir, name))
    const to = join(target, name)
    const file = await open(to, 'wx')
    written.push(to)
    try {
      await file.writeFile(bytes)
    } finally {
      await file.close()
    }
  }
}

// Newest first, so each folder is empty by the time it is reached; a folder that is not (someone
// else wrote into it meanwhile) stays.
export async function removeAnalysisFiles(written: string[]): Promise<void> {
  for (let path = written.pop(); path !== undefined; path = written.pop()) {
    try {
      if ((await lstat(path)).isDirectory()) await rmdir(path)
      else await unlink(path)
    } catch (err) {
      log.error(`rekordbox analysis ${path} could not be removed: ${String(err)}`)
    }
  }
}

function keyIdOf(db: Db, key: { camelot: string; name: string }, stamp: string): string {
  const rows = db
    .prepare('SELECT ID, ScaleName FROM djmdKey WHERE coalesce(rb_local_deleted, 0) = 0')
    .all() as { ID: string; ScaleName: string | null }[]
  // A collection keeps one notation, the one its DJ chose in rekordbox; a new collection has no
  // keys and rekordbox's default is the name.
  const camelot = rows.some((r) => r.ScaleName !== null && CAMELOT.test(r.ScaleName))
  const name = camelot ? key.camelot : key.name
  const found = rows.find((r) => r.ScaleName === name)
  if (found) return found.ID
  const id = unusedRowId(db, 'djmdKey', () => String(randomInt(1, 2 ** 32)))
  // Last in the table's own order, as the rows rekordbox wrote are numbered; the spike did not
  // measure what rekordbox itself gives a new key.
  const { seq } = db.prepare('SELECT coalesce(max(Seq), 0) + 1 AS seq FROM djmdKey').get() as {
    seq: number
  }
  const values = {
    ID: id,
    ScaleName: name,
    Seq: seq,
    UUID: randomUUID(),
    rb_data_status: 0,
    rb_local_data_status: 0,
    rb_local_deleted: 0,
    rb_local_synced: 0,
    usn: null,
    rb_local_usn: takeLocalUsn(db, stamp),
    created_at: stamp,
    updated_at: stamp,
  }
  const names = Object.keys(values)
  db.prepare(
    `INSERT INTO djmdKey (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
  ).run(...Object.values(values))
  return id
}

// The plan checked the row on a read-only handle before rekordbox was closed; it is checked
// again here, in the write itself, so an analysis rekordbox made in between is never replaced.
export function applyAnalysisRow(
  db: Db,
  op: AnalysisOp,
  analysisPath: string,
  ctx: { now: Date },
): void {
  const stamp = rekordboxStamp(ctx.now)
  const keyId = op.key ? keyIdOf(db, op.key, stamp) : null
  const { changes } = db
    .prepare(
      `UPDATE djmdContent SET BPM = ?, KeyID = coalesce(?, KeyID), AnalysisDataPath = ?,
         Analysed = ${ANALYSED}, rb_local_usn = ?, updated_at = ?
        WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0 AND ${UNANALYSED}`,
    )
    .run(
      Math.round(op.bpm * 100),
      keyId,
      analysisPath,
      takeLocalUsn(db, stamp),
      stamp,
      op.contentId,
    )
  if (changes === 0) throw new EditRefused('stale')
}
