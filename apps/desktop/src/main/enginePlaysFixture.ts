import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'

export interface EngineHistoryFixture {
  tracks: {
    id: number
    path: string
    originUuid: string | null
    originTrackId: number | null
    title?: string
    artist?: string
  }[]
  sessions: { id: number; isDeleted?: 0 | 1; startTime?: number | string }[]
  entries: { listId: number; trackId: number }[]
  wal?: boolean
}

export function engineHistoryPath(libraryDir: string): string {
  return join(libraryDir, 'Database2', 'hm.db')
}

// The tables of an hm.db Engine DJ 5.3.0 created, with the Track columns plays need.
const HISTORY_SCHEMA = `
CREATE TABLE Track (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT, originDatabaseUuid TEXT,
  originTrackId INTEGER, title TEXT, artist TEXT,
  CONSTRAINT C_originDatabaseUuid_originTrackId UNIQUE (originDatabaseUuid, originTrackId),
  CONSTRAINT C_path UNIQUE (path));
CREATE TABLE Historylist (id INTEGER PRIMARY KEY AUTOINCREMENT, sessionId TEXT, title TEXT,
  startTime DATETIME, timezone TEXT, originDriveName TEXT, originDatabaseUuid TEXT,
  originListId INTEGER, isDeleted BOOLEAN, editTime DATETIME,
  CONSTRAINT C_UNIQUE_ORIGIN_UUID_AND_LIST_ID UNIQUE (originDatabaseUuid, originListId));
CREATE TABLE HistorylistEntity (id INTEGER PRIMARY KEY AUTOINCREMENT, listId INTEGER,
  trackId INTEGER, startTime DATETIME,
  FOREIGN KEY (listId) REFERENCES Historylist (id) ON DELETE CASCADE,
  FOREIGN KEY (trackId) REFERENCES Track (id) ON DELETE CASCADE);
`

export function writeEngineHistoryFixture(
  libraryDir: string,
  data: EngineHistoryFixture,
): Database.Database {
  mkdirSync(join(libraryDir, 'Database2'), { recursive: true })
  const db = new Database(engineHistoryPath(libraryDir))
  if (data.wal) db.pragma('journal_mode = WAL')
  db.exec(HISTORY_SCHEMA)
  const track = db.prepare(`INSERT INTO Track (id, path, originDatabaseUuid, originTrackId,
    title, artist) VALUES (?, ?, ?, ?, ?, ?)`)
  for (const t of data.tracks)
    track.run(t.id, t.path, t.originUuid, t.originTrackId, t.title ?? null, t.artist ?? null)
  const session = db.prepare(
    `INSERT INTO Historylist (id, originDatabaseUuid, originListId, isDeleted, startTime)
      VALUES (?, 'ssd', ?, ?, ?)`,
  )
  for (const s of data.sessions) session.run(s.id, s.id, s.isDeleted ?? null, s.startTime ?? null)
  const entry = db.prepare(
    'INSERT INTO HistorylistEntity (listId, trackId, startTime) VALUES (?, ?, ?)',
  )
  data.entries.forEach((e, i) => {
    entry.run(e.listId, e.trackId, 1_790_000_000 + i * 240)
  })
  return db
}
