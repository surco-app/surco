import { randomInt, randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { ENHARMONIC, MAJOR_NAMES, MINOR_NAMES } from '../shared/keyNames'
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

// The letter of a Camelot position is a ring, not a mode, so its case means nothing.
const CAMELOT = /^\d{1,2}[AB]$/i

// 08A is the position 8A with a zero in front, as CAMELOT already accepts it.
const camelotPosition = (scale: string): string => scale.toUpperCase().replace(/^0(?=\d)/, '')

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

export interface AnalysisPlan {
  op: AnalysisOp
  target: string
  // The target already holds exactly this analysis: Surco wrote it and the batch never
  // committed. The row takes it as it is, and nothing in it is ever removed.
  adopt: boolean
}

const isFile = (path: string): boolean => !!lstatSync(path, { throwIfNoEntry: false })?.isFile()

// Finder drops one into any folder the DJ opens; it is the only file adoption looks past.
const FINDER_FILE = '.DS_Store'

function holdsThisAnalysis(target: string, dir: string): boolean {
  if (!lstatSync(target).isDirectory()) return false
  const names = readdirSync(target)
    .filter((name) => name !== FINDER_FILE)
    .sort()
  if (names.join('/') !== [...NAMES].sort().join('/')) return false
  return NAMES.every(
    (name) =>
      isFile(join(target, name)) &&
      readFileSync(join(target, name)).equals(readFileSync(join(dir, name))),
  )
}

// Whatever cannot be read here (an existing folder or file someone else made unreadable) is not
// Surco's to take, and must not stop the batch, so it reads as no.
const readable = (check: () => boolean): boolean => {
  try {
    return check()
  } catch {
    return false
  }
}

export function planAnalysis(
  probe: Db,
  op: AnalysisOp,
  shareDir: string,
): AnalysisPlan | { outcome: OpOutcome } {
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
  if (key(row.FolderPath) !== key(op.path)) return stale
  if (!readable(() => sameFile(op)) || !readable(() => filesReady(op.dir))) return stale
  const target = resolve(shareDir, 'PIONEER/USBANLZ', row.UUID.slice(0, 3), row.UUID.slice(3))
  if (!insideShare(shareDir, target)) return stale
  if (readable(() => !lstatSync(target, { throwIfNoEntry: false })))
    return { op, target, adopt: false }
  return readable(() => holdsThisAnalysis(target, op.dir)) ? { op, target, adopt: true } : stale
}

// Everything a batch's analyses created, in creation order, each with the operation that made
// it, so a failure takes back exactly what this batch made and never what was there before.
export type CreationLog = { path: string; op: string; folder: boolean }[]

// Never overwrites and never removes what it did not make: each missing folder from the share
// folder down (PIONEER, USBANLZ, the {UUID[0:3]} prefix, the target) is made one at a time, and
// every folder and file goes into the log the moment it exists, so a failure at any point can be
// taken back. The share folder itself is never made, and the target must not exist yet.
export async function writeAnalysisFiles(
  dir: string,
  target: string,
  created: CreationLog,
  op: string,
): Promise<void> {
  const chain = [dirname(dirname(dirname(target))), dirname(dirname(target)), dirname(target)]
  for (const folder of chain) {
    try {
      await mkdir(folder)
      created.push({ path: folder, op, folder: true })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  await mkdir(target)
  created.push({ path: target, op, folder: true })
  for (const name of NAMES) {
    const bytes = await readFile(join(dir, name))
    const to = join(target, name)
    const file = await open(to, 'wx')
    created.push({ path: to, op, folder: false })
    try {
      await file.writeFile(bytes)
    } finally {
      await file.close()
    }
  }
}

async function removeOne(entry: CreationLog[number], wholeBatch: boolean): Promise<boolean> {
  try {
    if (entry.folder) await rmdir(entry.path)
    else await unlink(entry.path)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (entry.folder && (code === 'ENOTEMPTY' || code === 'EEXIST')) {
      // When one analysis fails, a folder another analysis of the batch still uses stays and
      // the last one out takes it. When the whole batch is taken back nothing of it is left, so
      // something foreign was written there and the share is not as it was.
      if (wholeBatch) log.warn(`rekordbox analysis folder ${entry.path} kept: it is not empty`)
      return false
    }
    log.error(`rekordbox analysis ${entry.path} could not be removed: ${String(err)}`)
    return false
  }
}

// Newest first, so each folder is reached after what it holds. With op, what that operation
// made, then every folder above it that the batch made and that is left empty; without, all of
// it. What is removed leaves the log, so a later failure only takes back what is still there.
export async function removeAnalysisFiles(created: CreationLog, op?: string): Promise<void> {
  const removed: string[] = []
  for (let i = created.length - 1; i >= 0; i--) {
    const entry = created[i]
    const above = entry.folder && removed.some((path) => path.startsWith(entry.path + sep))
    if (op !== undefined && entry.op !== op && !above) continue
    if (!(await removeOne(entry, op === undefined))) continue
    removed.push(entry.path)
    created.splice(i, 1)
  }
}

// The names Surco writes for a key: its own and the other spelling of the same pitch (G#m and
// Abm), never one whose mode would have to be guessed from case (AM, am, a).
function spellingsOf(name: string): string[] {
  for (const [names, suffix] of [
    [MAJOR_NAMES, ''],
    [MINOR_NAMES, 'm'],
  ] as const) {
    const pitch = names.findIndex(
      (n, p) => n === name || (ENHARMONIC[p] ?? []).some((e) => `${e}${suffix}` === name),
    )
    if (pitch >= 0) return [names[pitch], ...(ENHARMONIC[pitch] ?? []).map((e) => `${e}${suffix}`)]
  }
  return [name]
}

function keyIdOf(db: Db, key: { camelot: string; name: string }, stamp: string): string {
  const rows = db
    .prepare(
      `SELECT ID, ScaleName FROM djmdKey WHERE coalesce(rb_local_deleted, 0) = 0
        ORDER BY Seq IS NULL, Seq, CAST(ID AS INTEGER), ID`,
    )
    .all() as { ID: string; ScaleName: string | null }[]
  // A collection keeps one notation, the one its DJ chose in rekordbox; a new collection has no
  // keys and rekordbox's default is the name.
  const camelot = rows.some((r) => r.ScaleName !== null && CAMELOT.test(r.ScaleName.trim()))
  const name = camelot ? key.camelot : key.name
  // rekordbox's own spelling of the name notation has not been measured, so a row is taken in
  // any spelling Surco itself writes for the key, rather than risk a second row; never with its
  // case folded, since AM (A major as a chord) and a (A minor, classically) are opposite modes.
  // Several matching rows: the first in the table's own order.
  const spellings = spellingsOf(key.name)
  const same = (scale: string): boolean =>
    camelot
      ? camelotPosition(scale) === camelotPosition(key.camelot)
      : !CAMELOT.test(scale) && spellings.includes(scale)
  const found = rows.find((r) => r.ScaleName !== null && same(r.ScaleName.trim()))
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
