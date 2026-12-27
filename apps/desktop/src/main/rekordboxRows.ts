import type Database from 'better-sqlite3-multiple-ciphers'

type Db = InstanceType<typeof Database>

const compiled = new WeakMap<Db, Map<string, Database.Statement>>()

export function statementOf(db: Db, sql: string): Database.Statement {
  let ofDb = compiled.get(db)
  if (!ofDb) {
    ofDb = new Map()
    compiled.set(db, ofDb)
  }
  let statement = ofDb.get(sql)
  if (!statement) {
    statement = db.prepare(sql)
    ofDb.set(sql, statement)
  }
  return statement
}

// What every row Surco writes into a rekordbox collection shares with the rows rekordbox
// writes itself. Kept in one place because each writer (the metadata sync, the playlist
// edits) must make rows rekordbox cannot tell from its own.

// UTC with milliseconds and an explicit offset, the format of every created_at and
// updated_at in a rekordbox 7 collection.
export function rekordboxStamp(now: Date): string {
  return `${now.toISOString().replace('T', ' ').replace('Z', '')} +00:00`
}

// rekordbox 7 stamps every row '2026-10-15 18:00:00.000 +00:00' (all 95 playlists of
// Vicent's collection, 19/10); dropping the two spaces makes it ISO 8601, which every
// engine parses the same.
export function rekordboxStampMs(stamp: string): number {
  return Date.parse(stamp.replace(' ', 'T').replace(' ', '')) || 0
}

export function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// rekordbox numbers every local change from one counter (agentRegistry localUpdateCount)
// and stamps the row with it (rb_local_usn). Taking the next number and moving the counter
// on keeps a row Surco writes ordered after every change rekordbox already made.
export function takeLocalUsn(db: Db, stamp: string): number {
  const { int_1 } = statementOf(
    db,
    `SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`,
  ).get() as { int_1: number }
  const usn = Number(int_1) + 1
  statementOf(
    db,
    `UPDATE agentRegistry SET int_1 = ?, updated_at = ? WHERE registry_id = 'localUpdateCount'`,
  ).run(usn, stamp)
  return usn
}

// rekordbox picks row IDs at random, so a generated one can collide with a row already
// there; drawing again until it is free is what rekordbox and pyrekordbox both do.
export function unusedRowId(db: Db, table: string, next: () => string): string {
  const taken = statementOf(db, `SELECT 1 FROM ${table} WHERE ID = ?`)
  for (;;) {
    const id = next()
    if (!taken.get(id)) return id
  }
}
