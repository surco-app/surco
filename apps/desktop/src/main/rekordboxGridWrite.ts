import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { anlzSections } from './anlz'
import { encodePqt2, encodePqtz, replaceSection } from './anlzWrite'
import { backupOf } from './libraryBackups'
import { keepsCopyOf } from './recoveryFiles'
import { insideShare } from './rekordboxArtwork'
import { GRID_LOCK } from './rekordboxCues'
import { rekordboxStamp, takeLocalUsn } from './rekordboxRows'
import { writeBackup } from './rekordboxSessionBackup'
import { replaceFile } from './replaceFile'

type Db = InstanceType<typeof Database>

export interface GridWrite {
  beats: { ms: number; beat: number; bpm?: number }[]
  bpm: number
}

export interface AnlzPaths {
  dat: string
  ext: string
}

export function anlzPathsOf(db: Db, shareDir: string, contentId: string): AnlzPaths | null {
  const row = db
    .prepare(
      `SELECT AnalysisDataPath FROM djmdContent
        WHERE ID = ? AND coalesce(rb_local_deleted, 0) = 0`,
    )
    .get(contentId) as { AnalysisDataPath: string | null } | undefined
  if (!row?.AnalysisDataPath) return null
  const dat = resolve(shareDir, `.${row.AnalysisDataPath}`)
  if (!insideShare(shareDir, dat)) return null
  return { dat, ext: dat.replace(/\.DAT$/, '.EXT') }
}

// A save may rewrite one file twice, the grid and then the waveform: the copy a failed
// transaction puts back is the one from before the first, so the second leaves it alone.
export async function replaceAtomically(
  path: string,
  bytes: Buffer,
  written: string[],
): Promise<void> {
  const original = backupOf(path, 'session')
  if (!existsSync(original)) await writeBackup(path, original)
  const again = written.includes(path)
  if (!again && !keepsCopyOf(path)) await writeBackup(path, backupOf(path, 'backup'))
  await replaceFile(path, bytes)
  if (!again) written.push(path)
}

// Nobody has decoded these PQT2 header words. A grid save rewrites the section whole, so it
// carries over what rekordbox had there instead of guessing; only Surco's own analysis, built
// from nothing, leaves them at the zero of the fixtures.
const PQT2_UNKNOWN = [12, 20, 48, 52]

function withUnknownHeader(pqt2: Buffer, old: Buffer): Buffer {
  for (const at of PQT2_UNKNOWN)
    if (at + 4 <= old.length) pqt2.writeUInt32BE(old.readUInt32BE(at), at)
  return pqt2
}

export async function writeGridFiles(
  paths: AnlzPaths,
  grid: GridWrite,
  written: string[],
): Promise<void> {
  const dat = await readFile(paths.dat)
  await replaceAtomically(
    paths.dat,
    replaceSection(dat, 'PQTZ', encodePqtz(grid.beats, grid.bpm)),
    written,
  )
  if (!existsSync(paths.ext)) return
  const ext = await readFile(paths.ext)
  const found = anlzSections(ext).find((s) => s.tag === 'PQT2')
  if (!found) return
  const old = ext.subarray(found.start, found.start + found.length)
  const pqt2 = withUnknownHeader(encodePqt2(grid.beats, grid.bpm), old)
  await replaceAtomically(paths.ext, replaceSection(ext, 'PQT2', pqt2), written)
}

// Answers those it could not put back.
export async function restoreGridFiles(written: string[]): Promise<string[]> {
  const left: string[] = []
  for (const path of written) {
    try {
      await replaceFile(path, await readFile(backupOf(path, 'backup')))
    } catch (err) {
      log.error(`rekordbox ${path} could not be restored: ${String(err)}`)
      left.push(path)
    }
  }
  return left
}

export function applyGridBpm(db: Db, contentId: string, bpm: number, ctx: { now: Date }): void {
  const stamp = rekordboxStamp(ctx.now)
  db.prepare(
    `UPDATE djmdContent SET BPM = ?, Analysed = coalesce(Analysed, 0) | ${GRID_LOCK},
       rb_local_usn = ?, updated_at = ? WHERE ID = ?`,
  ).run(Math.round(bpm * 100), takeLocalUsn(db, stamp), stamp, contentId)
}
