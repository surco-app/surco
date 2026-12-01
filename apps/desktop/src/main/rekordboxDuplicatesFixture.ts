import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { REKORDBOX_KEY } from './rekordboxDb'

export const OLD = '2024-01-01 00:00:00.000 +00:00'

export function openEncrypted(path: string): Database.Database {
  const db = new Database(path)
  db.pragma(`cipher='sqlcipher'`)
  db.pragma('legacy=4')
  db.pragma(`key='${REKORDBOX_KEY}'`)
  return db
}

export async function makeDuplicatesDb(
  dir: string,
  from: string,
  to: string,
  withTo = true,
): Promise<string> {
  const path = join(dir, 'master.db')
  const db = openEncrypted(path)
  db.exec(`CREATE TABLE djmdContent (
    ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255),
    FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0,
    rb_local_usn BIGINT, updated_at DATETIME
  )`)
  db.exec(`CREATE TABLE djmdSongPlaylist (
    ID VARCHAR(255) PRIMARY KEY, PlaylistID VARCHAR(255), ContentID VARCHAR(255),
    TrackNo INTEGER, UUID VARCHAR(255), rb_local_deleted TINYINT(1) DEFAULT 0,
    rb_local_usn BIGINT, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
  )`)
  db.exec(`CREATE TABLE djmdCue (
    ID VARCHAR(255) PRIMARY KEY, ContentID VARCHAR(255), InMsec INTEGER,
    rb_local_deleted TINYINT(1) DEFAULT 0, rb_local_usn BIGINT, updated_at DATETIME
  )`)
  db.exec(
    `CREATE TABLE agentRegistry (registry_id VARCHAR(255) PRIMARY KEY, int_1 BIGINT, updated_at DATETIME)`,
  )
  db.exec(`INSERT INTO agentRegistry (registry_id, int_1) VALUES ('localUpdateCount', 100)`)
  const content = db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, rb_local_deleted, rb_local_usn, updated_at)
     VALUES (?, ?, ?, 12, 100, 0, 7, ?)`,
  )
  content.run('A', from, 'from.aiff', OLD)
  if (withTo) content.run('B', to, 'to.aiff', OLD)
  content.run('X', '/m/x.aiff', 'x.aiff', OLD)
  const entry = db.prepare(
    `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, rb_local_deleted, rb_local_usn, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 7, ?, ?)`,
  )
  entry.run('e1', 'p1', 'A', 1, 'u1', 0, OLD, OLD)
  entry.run('e2', 'p1', 'X', 2, 'u2', 0, OLD, OLD)
  if (withTo) entry.run('e3', 'p2', 'B', 1, 'u3', 0, OLD, OLD)
  entry.run('e4', 'p2', 'X', withTo ? 2 : 1, 'u4', 0, OLD, OLD)
  entry.run('e5', 'p2', 'A', withTo ? 3 : 2, 'u5', 0, OLD, OLD)
  entry.run('e6', 'p2', 'Y', withTo ? 4 : 3, 'u6', 0, OLD, OLD)
  entry.run('e7', 'p3', 'A', 1, 'u7', 1, OLD, OLD)
  const cue = db.prepare(
    `INSERT INTO djmdCue (ID, ContentID, InMsec, rb_local_deleted, rb_local_usn, updated_at) VALUES (?, ?, ?, 0, 7, ?)`,
  )
  cue.run('c1', 'A', 1000, OLD)
  if (withTo) cue.run('c2', 'B', 2000, OLD)
  db.close()
  return path
}
