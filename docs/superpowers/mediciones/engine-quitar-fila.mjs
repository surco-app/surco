#!/usr/bin/env node
// Measurement kit, run by hand on a throwaway track: does Engine DJ open cleanly, with its
// history and playlists intact, after the track's Track row is deleted from m.db? It backs
// m.db up next to itself before it writes, says what Engine's triggers and foreign keys
// touched, and prints the restore.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'

const [libraryArg, fileArg] = process.argv.slice(2)
if (!libraryArg || !fileArg) {
  console.error('Uso: node engine-quitar-fila.mjs <carpeta Engine Library> <fichero de la pista>')
  process.exit(2)
}
const libraryDir = resolve(libraryArg)
const dbPath = join(libraryDir, 'Database2', 'm.db')
const file = resolve(fileArg).normalize('NFC')

// pgrep -x "Engine DJ" is the check Surco makes; exit 1 is its only "nothing running".
function engineRunning() {
  try {
    execFileSync('pgrep', ['-x', 'Engine DJ'])
    return true
  } catch (err) {
    return err.status !== 1
  }
}
if (engineRunning()) {
  console.error('Engine DJ está abierto. Ciérralo y vuelve a lanzar el script.')
  process.exit(1)
}
if (!existsSync(dbPath)) {
  console.error(`No existe ${dbPath}`)
  process.exit(1)
}

const db = new Database(dbPath, { fileMustExist: true })
// Engine stores each path relative to the library folder.
const rows = db
  .prepare('SELECT id, title, path FROM Track')
  .all()
  .filter((r) => resolve(libraryDir, r.path).normalize('NFC') === file)
if (rows.length !== 1) {
  console.error(`Se esperaba una fila para ${file} y hay ${rows.length}. No se toca nada.`)
  process.exit(1)
}
const { id, title } = rows[0]

const triggers = db
  .prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'Track'`)
  .all()
console.log(`Pista ${id} «${title}». Disparadores sobre Track:`)
for (const t of triggers) console.log(`  ${t.name}: ${t.sql}`)
const tables = db
  .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
  .all()
  .map((t) => t.name)
  .filter((t) => db.pragma(`table_info(${t})`).some((c) => c.name === 'trackId'))
const count = () =>
  Object.fromEntries(
    tables.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${t} WHERE trackId = ?`).get(id).n]),
  )
console.log('Filas que la nombran por tabla, antes:', count())

const listed = db.prepare('SELECT count(*) AS n FROM PlaylistEntity WHERE trackId = ?').get(id).n
if (listed > 0) {
  console.error(`Sigue en ${listed} listas. Quítala antes de sus listas, como hace Surco, y repite.`)
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const restore = []
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  // A WAL the program writes later would be replayed over the restored file.
  if (!existsSync(dbPath + suffix)) {
    restore.push(`rm -f "${dbPath}${suffix}"`)
    continue
  }
  const backup = `${dbPath}${suffix}.antes-de-medir-${stamp}`
  copyFileSync(dbPath + suffix, backup)
  restore.push(`cp -p "${backup}" "${dbPath}${suffix}"`)
}

// Engine runs with foreign keys on, so a cascade it would make is made here too.
db.pragma('foreign_keys = ON')
const before = db.prepare('SELECT total_changes() AS n').get().n
db.prepare('DELETE FROM Track WHERE id = ?').run(id)
const touched = db.prepare('SELECT total_changes() AS n').get().n - before
console.log(`Filas tocadas por el borrado, disparadores y cascadas incluidos: ${touched}`)
console.log('Filas que la nombran por tabla, después:', count())
db.close()

console.log('Hecho. Para volver atrás, con Engine DJ cerrado:')
for (const line of restore) console.log(`  ${line}`)
