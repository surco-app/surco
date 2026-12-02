#!/usr/bin/env node
// Measurement kit, run by hand on a throwaway track: does rekordbox hide a djmdContent row
// marked rb_local_deleted = 1 (--mark), or survive the row deleted with its djmdCue rows
// (--delete)? It backs master.db up next to itself before it writes, and prints the restore.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'

// The same key Surco opens master.db with (apps/desktop/src/main/rekordboxDb.ts).
const REKORDBOX_KEY = '402fd482c38817c35ffa8ffb8c7d93143b749e7d315df7a81732a1ff43608497'

const [dbArg, fileArg, variant] = process.argv.slice(2)
if (!dbArg || !fileArg || !['--mark', '--delete'].includes(variant)) {
  console.error('Uso: node rekordbox-quitar-fila.mjs <master.db> <fichero de la pista> --mark|--delete')
  process.exit(2)
}
const dbPath = resolve(dbArg)
const file = resolve(fileArg)

// pgrep -x matches the app alone, not rekordboxAgent; exit 1 is its only "nothing running".
function rekordboxRunning() {
  try {
    execFileSync('pgrep', ['-x', 'rekordbox'])
    return true
  } catch (err) {
    return err.status !== 1
  }
}
if (rekordboxRunning()) {
  console.error('rekordbox está abierto. Ciérralo y vuelve a lanzar el script.')
  process.exit(1)
}
if (!existsSync(dbPath)) {
  console.error(`No existe ${dbPath}`)
  process.exit(1)
}

const db = new Database(dbPath, { fileMustExist: true })
db.pragma(`cipher='sqlcipher'`)
db.pragma('legacy=4')
db.pragma(`key='${REKORDBOX_KEY}'`)

const rows = db
  .prepare(
    `SELECT ID, Title, FolderPath FROM djmdContent
      WHERE FolderPath IN (?, ?) AND (rb_local_deleted IS NULL OR rb_local_deleted = 0)`,
  )
  .all(file.normalize('NFC'), file.normalize('NFD'))
if (rows.length !== 1) {
  console.error(`Se esperaba una fila para ${file} y hay ${rows.length}. No se toca nada.`)
  process.exit(1)
}
const { ID: id, Title: title } = rows[0]

// Every table that names the track, so the result says what a deleted row leaves behind.
const tables = db
  .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
  .all()
  .map((t) => t.name)
  .filter((t) => db.pragma(`table_info(${t})`).some((c) => c.name === 'ContentID'))
const refs = Object.fromEntries(
  tables.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${t} WHERE ContentID = ?`).get(id).n]),
)
console.log(`Pista ${id} «${title}». Filas que la nombran por tabla:`, refs)

const listed = db
  .prepare(
    `SELECT count(*) AS n FROM djmdSongPlaylist
      WHERE ContentID = ? AND (rb_local_deleted IS NULL OR rb_local_deleted = 0)`,
  )
  .get(id).n
if (listed > 0) {
  console.error(`Sigue en ${listed} listas. Quítala antes de sus listas, como hace Surco, y repite.`)
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const restore = []
for (const suffix of ['', '-wal', '-shm']) {
  // A WAL the program writes later would be replayed over the restored file.
  if (!existsSync(dbPath + suffix)) {
    restore.push(`rm -f "${dbPath}${suffix}"`)
    continue
  }
  const backup = `${dbPath}${suffix}.antes-de-medir-${stamp}`
  copyFileSync(dbPath + suffix, backup)
  restore.push(`cp -p "${backup}" "${dbPath}${suffix}"`)
}

const now = `${new Date().toISOString().replace('T', ' ').replace('Z', '')} +00:00`
db.transaction(() => {
  const { int_1 } = db
    .prepare(`SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`)
    .get()
  const usn = Number(int_1) + 1
  db.prepare(
    `UPDATE agentRegistry SET int_1 = ?, updated_at = ? WHERE registry_id = 'localUpdateCount'`,
  ).run(usn, now)
  if (variant === '--mark') {
    db.prepare(
      `UPDATE djmdContent SET rb_local_deleted = 1, rb_local_usn = ?, updated_at = ? WHERE ID = ?`,
    ).run(usn, now, id)
  } else {
    db.prepare(`DELETE FROM djmdCue WHERE ContentID = ?`).run(id)
    db.prepare(`DELETE FROM djmdContent WHERE ID = ?`).run(id)
  }
})()
db.close()

console.log(`Hecho (${variant}). Para volver atrás, con rekordbox cerrado:`)
for (const line of restore) console.log(`  ${line}`)
