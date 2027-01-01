import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRekordbox } from '../scenarios/rekordboxFixture'
import { emptyMetadata } from '../shared/metadata'
import { anlzFile, pqtzSection } from './anlzFixture'
import * as rekordboxDb from './rekordboxDb'
import { openRekordboxDb, REKORDBOX_KEY } from './rekordboxDb'
import { repointTrack, repointTracks } from './rekordboxLibrary'
import { rekordboxMetaFrom } from './rekordboxMetadata'

// The probe shells out to pgrep/tasklist; pinned so the suite never depends on whether
// rekordbox happens to be open on the machine running it.
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: (buf: Buffer) => ({
      isEmpty: () => buf.length === 0,
      getSize: () => ({ width: 600, height: 600 }),
      resize: () => ({ toJPEG: () => Buffer.from(`small:${buf}`) }),
      toJPEG: () => Buffer.from(`jpeg:${buf}`),
    }),
  },
}))

import { backupOf } from './libraryBackups'
import { isRekordboxRunning } from './rekordboxProcess'

const MP3 = '/Volumes/Public/Music/Acid/02 Everybody.mp3'

let dbPath: string
let audioDir: string

// Builds a miniature encrypted collection with the same column names and cipher settings
// as a live rekordbox 7 database, plus the playlist links that make the repoint worth
// doing at all.
async function makeDb(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbw-')), 'master.db')
  const db = new Database(path)
  db.pragma(`cipher='sqlcipher'`)
  db.pragma('legacy=4')
  db.pragma(`key='${REKORDBOX_KEY}'`)
  db.exec(`CREATE TABLE djmdContent (
    ID VARCHAR(255) PRIMARY KEY,
    FolderPath VARCHAR(255),
    FileNameL VARCHAR(255),
    FileNameS VARCHAR(255),
    FileType INTEGER,
    FileSize INTEGER,
    OrgFolderPath VARCHAR(255),
    rb_local_deleted TINYINT(1) DEFAULT 0,
    rb_local_usn BIGINT,
    updated_at DATETIME
  )`)
  db.exec(
    `CREATE TABLE agentRegistry (registry_id VARCHAR(255), int_1 BIGINT, updated_at DATETIME)`,
  )
  db.prepare(`INSERT INTO agentRegistry VALUES ('localUpdateCount', 10, NULL)`).run()
  db.exec(`CREATE TABLE djmdSongPlaylist (
    ID VARCHAR(255) PRIMARY KEY, PlaylistID VARCHAR(255), ContentID VARCHAR(255)
  )`)
  db.exec(`CREATE TABLE djmdCue (
    ID VARCHAR(255) PRIMARY KEY, ContentID VARCHAR(255), InMsec INTEGER
  )`)
  db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, OrgFolderPath)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('900001', MP3, '02 Everybody.mp3', 1, 18307141, '/Users/vicent/Music/Music/old.mp3')
  db.prepare(`INSERT INTO djmdSongPlaylist VALUES (?, ?, ?)`).run('1', 'pl1', '900001')
  db.prepare(`INSERT INTO djmdSongPlaylist VALUES (?, ?, ?)`).run('2', 'pl2', '900001')
  db.prepare(`INSERT INTO djmdCue VALUES (?, ?, ?)`).run('c1', '900001', 32000)
  db.close()
  return path
}

function readRow(path: string, id = '900001') {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  const row = db
    .prepare(`SELECT FolderPath, FileNameL, FileType, FileSize, OrgFolderPath FROM djmdContent
              WHERE ID = ?`)
    .get(id) as {
    FolderPath: string
    FileNameL: string
    FileType: number
    FileSize: number
    OrgFolderPath: string
  }
  const playlists = db
    .prepare(`SELECT count(*) c FROM djmdSongPlaylist WHERE ContentID = ?`)
    .get(id) as { c: number }
  const cues = db.prepare(`SELECT count(*) c FROM djmdCue WHERE ContentID = ?`).get(id) as {
    c: number
  }
  db.close()
  return { ...row, playlists: playlists.c, cues: cues.c }
}

function addMetadataTables(path: string): void {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  for (const column of [
    'Title',
    'ArtistID',
    'AlbumID',
    'GenreID',
    'LabelID',
    'RemixerID',
    'ImagePath',
  ])
    db.exec(`ALTER TABLE djmdContent ADD COLUMN ${column} VARCHAR(255)`)
  for (const column of ['Commnt TEXT', 'ReleaseYear INTEGER', 'TrackNo INTEGER', 'DiscNo INTEGER'])
    db.exec(`ALTER TABLE djmdContent ADD COLUMN ${column}`)
  db.exec(`CREATE TABLE djmdArtist (ID VARCHAR(255) PRIMARY KEY, Name VARCHAR(255),
    UUID VARCHAR(255), rb_data_status INTEGER, rb_local_data_status INTEGER,
    rb_local_deleted TINYINT(1), rb_local_synced TINYINT(1), usn BIGINT, rb_local_usn BIGINT,
    created_at DATETIME, updated_at DATETIME)`)
  db.close()
}

function readImagePath(path: string): string | null {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  const row = db.prepare(`SELECT ImagePath FROM djmdContent WHERE ID = '900001'`).get() as {
    ImagePath: string | null
  }
  db.close()
  return row.ImagePath
}

function readDetails(path: string): { Title: string; Artist: string | null } {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  const details = db
    .prepare(
      `SELECT c.Title, a.Name AS Artist FROM djmdContent c
         LEFT JOIN djmdArtist a ON a.ID = c.ArtistID WHERE c.ID = '900001'`,
    )
    .get() as { Title: string; Artist: string | null }
  db.close()
  return details
}

beforeEach(async () => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  dbPath = await makeDb()
  audioDir = await mkdtemp(join(tmpdir(), 'surco-rba-'))
})

describe('repointTrack', () => {
  it('moves the entry onto the converted file', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result.written).toBe(true)
    const row = readRow(dbPath)
    expect(row.FolderPath).toBe(output)
    expect(row.FileNameL).toBe('02 Everybody.wav')
    // wav is 11; leaving the mp3 code behind would describe the row as a file it is not.
    expect(row.FileType).toBe(11)
    expect(row.FileSize).toBe(5000)
  })

  // rekordbox shows its collection, not the file's tags, so a corrected title has to be
  // written onto the entry in the same write that moves it.
  it('writes the track details onto the entry along with the new path', async () => {
    addMetadataTables(dbPath)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Everybody', artist: 'B.F.I.' })
    const result = await repointTrack(dbPath, { from: MP3, to: output, meta })

    expect(result.written).toBe(true)
    expect(readDetails(dbPath)).toEqual({ Title: 'Everybody', Artist: 'B.F.I.' })
  })

  it('updates the details of a file whose path did not change', async () => {
    addMetadataTables(dbPath)
    const file = join(audioDir, 'kept.wav')
    await writeFile(file, Buffer.alloc(4000))
    const db = openRekordboxDb(dbPath)
    db?.prepare(`UPDATE djmdContent SET FolderPath = ?, FileNameL = ? WHERE ID = '900001'`).run(
      file,
      'kept.wav',
    )
    db?.close()

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Kept' })
    const result = await repointTrack(dbPath, { from: file, to: file, meta })

    expect(result.written).toBe(true)
    expect(readDetails(dbPath).Title).toBe('Kept')
    expect(readRow(dbPath).FileSize).toBe(4000)
  })

  // rekordbox draws artwork from its own share folder, never from the file, so a cover
  // fixed in Surco stayed old in rekordbox.
  it('gives the entry the cover of the converted file', async () => {
    addMetadataTables(dbPath)
    const share = join(dirname(dbPath), 'share')
    await mkdir(share)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Everybody' })
    const [result] = await repointTracks(dbPath, [{ from: MP3, to: output, meta }], {
      readCover: () => Buffer.from('cover'),
    })

    expect(result.written).toBe(true)
    const imagePath = readImagePath(dbPath)
    expect(imagePath).toMatch(/^\/PIONEER\/Artwork\/[0-9a-f]{3}\/[0-9a-f-]+\/artwork\.jpg$/)
    expect(await readFile(join(share, `.${imagePath}`), 'utf8')).toBe('jpeg:cover')
  })

  // Each staged cover is a folder in the DJ's rekordbox share: the first of two moves of one
  // row would leave one nothing points at.
  it('stages only the last cover of a track the run moves twice', async () => {
    addMetadataTables(dbPath)
    const share = join(dirname(dbPath), 'share')
    await mkdir(share)
    const wav = join(audioDir, '02 Everybody.wav')
    const flac = join(audioDir, '02 Everybody.flac')
    await writeFile(wav, Buffer.alloc(5000))
    await writeFile(flac, Buffer.alloc(4000))

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Everybody' })
    await repointTracks(
      dbPath,
      [
        { from: MP3, to: wav, meta },
        { from: wav, to: flac, meta },
      ],
      { readCover: (file) => Buffer.from(file === flac ? 'flac' : 'wav') },
    )

    const imagePath = readImagePath(dbPath)
    expect(await readFile(join(share, `.${imagePath}`), 'utf8')).toBe('jpeg:flac')
    const shelves = await readdir(join(share, 'PIONEER', 'Artwork'))
    const folders = await Promise.all(
      shelves.map((s) => readdir(join(share, 'PIONEER', 'Artwork', s))),
    )
    expect(folders.flat()).toHaveLength(1)
  })

  it('leaves the artwork alone when the file carries no cover', async () => {
    addMetadataTables(dbPath)
    await mkdir(join(dirname(dbPath), 'share'))
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Everybody' })
    await repointTracks(dbPath, [{ from: MP3, to: output, meta }], { readCover: () => null })

    expect(readImagePath(dbPath)).toBeNull()
  })

  // A write that fails is rolled back from the backup, which knows nothing of the images
  // staged for it: left behind, they would be files no entry points at.
  it('removes the staged artwork when the write fails', async () => {
    addMetadataTables(dbPath)
    const share = join(dirname(dbPath), 'share')
    await mkdir(share)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Everybody' })
    const [result] = await repointTracks(
      dbPath,
      [
        {
          from: MP3,
          to: output,
          meta,
          onWrite: () => {
            throw new Error('disk gone')
          },
        },
      ],
      { readCover: () => Buffer.from('cover') },
    )

    expect(result.written).toBe(false)
    expect(readImagePath(dbPath)).toBeNull()
    const left = await readdir(join(share, 'PIONEER', 'Artwork'), { recursive: true }).catch(
      () => [],
    )
    expect(left.filter((f) => String(f).endsWith('.jpg'))).toEqual([])
  })

  // The entire reason to repoint rather than re-import: the row keeps its ID, so every
  // playlist entry and cue that references it survives untouched.
  it('keeps the track in its playlists and keeps its cues', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output })

    const row = readRow(dbPath)
    expect(row.playlists).toBe(2)
    expect(row.cues).toBe(1)
  })

  // OrgFolderPath records where the track originally came from. In the real collection
  // 846 rows already disagree with the live path and rekordbox runs fine, so it is
  // history, not a second address to keep in step.
  // rekordbox numbers every local change and stamps the row with it; its Cloud Library Sync
  // uploads rows by that number. A move left unstamped never reaches the cloud, and the next
  // edit of the track on another computer brings the old path back over it, so the track
  // shows as missing. Every other write Surco makes already stamps its rows.
  it('stamps the moved entry as a local change, as rekordbox does', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output })

    const db = openRekordboxDb(dbPath)
    if (!db) throw new Error('could not reopen the collection')
    const row = db
      .prepare(`SELECT rb_local_usn, updated_at FROM djmdContent WHERE ID = '900001'`)
      .get() as { rb_local_usn: number; updated_at: string | null }
    const counter = db
      .prepare(`SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`)
      .get() as { int_1: number }
    db.close()
    expect(row.rb_local_usn).toBe(11)
    expect(counter.int_1).toBe(11)
    expect(row.updated_at).toEqual(expect.any(String))
  })

  it('leaves the original-path column alone', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output })

    expect(readRow(dbPath).OrgFolderPath).toBe('/Users/vicent/Music/Music/old.mp3')
  })

  it('writes a backup next to the collection before touching it', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    const before = await readFile(dbPath)

    await repointTrack(dbPath, { from: MP3, to: output })

    expect(await readFile(backupOf(dbPath, 'backup'))).toEqual(before)
  })

  // A copy keeps the mode of what it copied: a read-only file left a read-only backup, and
  // copying the next one over it was refused, blocking every later write.
  it('replaces a read-only backup left by an earlier write', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    const before = await readFile(dbPath)
    mkdirSync(dirname(backupOf(dbPath, 'backup')), { recursive: true })
    await writeFile(backupOf(dbPath, 'backup'), 'stale')
    await chmod(backupOf(dbPath, 'backup'), 0o444)

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result.written).toBe(true)
    expect(await readFile(backupOf(dbPath, 'backup'))).toEqual(before)
  })

  // The per-write backup below is overwritten before every track, so after a long run it
  // holds the collection as it was before the LAST track. The session copy is what can
  // still put things back the way they were before the run started, so it has to be taken
  // before the first write — and, like the other backup, no copy means no write.
  it('takes the session copy before writing', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    const sessionBackup = vi.fn(async () => {})

    await repointTrack(dbPath, { from: MP3, to: output, sessionBackup })

    expect(sessionBackup).toHaveBeenCalledWith(dbPath)
    expect(readRow(dbPath).FolderPath).toBe(output)
  })

  it('logs why the backup could not be made', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    vi.mocked(log.warn).mockClear()

    await repointTrack(dbPath, {
      from: MP3,
      to: output,
      sessionBackup: async () => {
        throw new Error('disk full')
      },
    })

    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/backup.*disk full/))
  })

  it('refuses to write when the session copy cannot be made', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, {
      from: MP3,
      to: output,
      sessionBackup: async () => {
        throw new Error('disk full')
      },
    })

    expect(result).toEqual({ written: false, reason: 'backup-failed' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // No backup, no write. A write without a recoverable copy beside it is the one outcome
  // this module exists to rule out — the collection cannot be rebuilt from anywhere else.
  it('refuses to write when the backup cannot be made', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, {
      from: MP3,
      to: output,
      backup: async () => {
        throw new Error('read-only volume')
      },
    })

    expect(result).toEqual({ written: false, reason: 'backup-failed' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // rekordbox holds master.db open for as long as it runs, so a write underneath it can
  // be lost or can corrupt the file.
  it('refuses to write while rekordbox is open', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result).toEqual({ written: false, reason: 'rekordbox-running' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // The file has to be on disk before the collection is told to point at it, or the
  // repoint trades one missing-file "!" for another.
  it('refuses to point the entry at a file that is not there', async () => {
    const result = await repointTrack(dbPath, { from: MP3, to: join(audioDir, 'never.wav') })

    expect(result).toEqual({ written: false, reason: 'output-missing' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // A user who keeps only part of their library in rekordbox is the normal case, not an
  // error, and nothing should be written or backed up for a track it never had.
  it('reports no match without writing when the collection lacks the track', async () => {
    const output = join(audioDir, 'Other.wav')
    await writeFile(output, Buffer.alloc(10))

    const result = await repointTrack(dbPath, { from: '/elsewhere/Other.mp3', to: output })

    expect(result).toEqual({ written: false, reason: 'no-match' })
    await expect(stat(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })

  it('refuses to move two rows whose paths compare equal but name two different files', async () => {
    const one = join(audioDir, 'DJ Swisherman', '02 Everybody.mp3')
    const two = join(audioDir, 'DJ Swisherman-other', '02 Everybody.mp3')
    for (const f of [one, two]) {
      await mkdir(dirname(f), { recursive: true })
      await writeFile(f, Buffer.alloc(100))
    }
    seedTwins(dbPath, one, two)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, {
      from: one,
      to: output,
      realPath: (p) => p.replace('DJ Swisherman-other', 'DJ Swisherman'),
      homeMusicDir: '/nowhere',
    })

    expect(result).toEqual({ written: false, reason: 'ambiguous', ids: ['900001', '900002'] })
    expect(readRow(dbPath).FolderPath).toBe(one)
    expect(readRow(dbPath, '900002').FolderPath).toBe(two)
    await expect(stat(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })

  it('refuses to move two rows when one of them cannot be read from disk', async () => {
    const one = join(audioDir, '02 Everybody.mp3')
    await writeFile(one, Buffer.alloc(100))
    const gone = join(audioDir, 'gone', '02 Everybody.mp3')
    seedTwins(dbPath, one, gone)
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    const result = await repointTrack(dbPath, {
      from: one,
      to: output,
      realPath: (p) => p.replace('/gone', ''),
      homeMusicDir: '/nowhere',
    })

    expect(result).toEqual({ written: false, reason: 'ambiguous', ids: ['900001', '900002'] })
    expect(readRow(dbPath).FolderPath).toBe(one)
  })

  it('refuses to move an entry onto a file the collection already holds', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    addTrack(dbPath, '900003', output)

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result).toEqual({ written: false, reason: 'occupied' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // The guard is checked again immediately before the write: rekordbox can be launched
  // during the lookup and the backup, and that window is exactly when a user double-clicks
  // the app after starting a conversion.
  it('checks again right before writing, after the backup', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    vi.mocked(isRekordboxRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result).toEqual({ written: false, reason: 'rekordbox-running' })
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  // A collection whose file is not writable reports its own reason, because the fix is
  // the user's to make and "write-failed" does not say what to do. Hit for real while
  // testing against a copy of the live collection: the copy inherited read-only
  // permissions and every repoint came back as a generic failure.
  it('says so when the collection file is read-only', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    await chmod(dbPath, 0o444)

    const result = await repointTrack(dbPath, { from: MP3, to: output })

    expect(result).toEqual({ written: false, reason: 'read-only' })
    await chmod(dbPath, 0o644)
    expect(readRow(dbPath).FolderPath).toBe(MP3)
  })

  it('restores the collection from the backup when the write fails midway', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    const before = await readFile(dbPath)

    const result = await repointTrack(dbPath, {
      from: MP3,
      to: output,
      onWrite: () => {
        throw new Error('disk went away')
      },
    })

    expect(result).toEqual({ written: false, reason: 'write-failed' })
    expect(await readFile(dbPath)).toEqual(before)
  })

  // A rekordbox launched between the last check and the write makes the UPDATE fail as
  // busy. SQLite has already undone it by then, and copying the backup over a master.db
  // rekordbox now holds open is the one thing that can lose or corrupt the library.
  describe('a write that fails', () => {
    const notTheCollection = async (_from: string, to: string) => {
      mkdirSync(dirname(to), { recursive: true })
      await writeFile(to, 'not the collection')
    }
    const busy = () => {
      throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' })
    }

    async function rollbackFails(): Promise<void> {
      const { openRekordboxDb: open } = await vi.importActual<typeof rekordboxDb>('./rekordboxDb')
      vi.spyOn(rekordboxDb, 'openRekordboxDb').mockImplementation((path, options) => {
        const db = open(path, options)
        if (!db || options?.readonly) return db
        const exec = db.exec.bind(db)
        return new Proxy(db, {
          get(target, key) {
            if (key === 'inTransaction') return true
            if (key === 'exec')
              return (sql: string) => {
                if (sql === 'ROLLBACK') throw new Error('rollback failed')
                return exec(sql)
              }
            const value = Reflect.get(target, key)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      })
    }

    it('leaves the collection to SQLite rollback instead of copying the backup over it', async () => {
      const output = join(audioDir, '02 Everybody.wav')
      await writeFile(output, Buffer.alloc(5000))

      const result = await repointTrack(dbPath, {
        from: MP3,
        to: output,
        backup: notTheCollection,
        onWrite: busy,
      })

      expect(result).toEqual({ written: false, reason: 'write-failed' })
      expect(readRow(dbPath).FolderPath).toBe(MP3)
    })

    it('puts the backup back when even the rollback failed', async () => {
      const output = join(audioDir, '02 Everybody.wav')
      await writeFile(output, Buffer.alloc(5000))
      await rollbackFails()

      const result = await repointTrack(dbPath, {
        from: MP3,
        to: output,
        backup: notTheCollection,
        onWrite: busy,
      })

      expect(result).toEqual({ written: false, reason: 'write-failed' })
      expect(await readFile(dbPath, 'utf8')).toBe('not the collection')
    })

    it('never puts the backup back over a collection rekordbox has open', async () => {
      const output = join(audioDir, '02 Everybody.wav')
      await writeFile(output, Buffer.alloc(5000))
      await rollbackFails()
      vi.mocked(isRekordboxRunning)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValue(true)

      const result = await repointTrack(dbPath, {
        from: MP3,
        to: output,
        backup: notTheCollection,
        onWrite: busy,
      })

      expect(result).toEqual({ written: false, reason: 'write-failed' })
      expect(await readFile(dbPath, 'utf8')).not.toBe('not the collection')
    })

    afterEach(() => {
      vi.mocked(rekordboxDb.openRekordboxDb).mockRestore?.()
    })
  })

  function walWriter(path: string): Database.Database {
    const db = new Database(path)
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(`key='${REKORDBOX_KEY}'`)
    db.pragma('journal_mode = WAL')
    db.prepare(`INSERT INTO djmdSongPlaylist VALUES ('w1', 'pl3', '900001')`).run()
    return db
  }

  function songPlaylistIds(path: string): string[] {
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    try {
      return (
        db.prepare('SELECT ID FROM djmdSongPlaylist ORDER BY ID').all() as { ID: string }[]
      ).map((r) => r.ID)
    } finally {
      db.close()
    }
  }

  it('backs up the changes rekordbox committed that still sit in the WAL', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))
    const other = walWriter(dbPath)
    try {
      const result = await repointTrack(dbPath, { from: MP3, to: output })
      expect(result.written).toBe(true)
    } finally {
      other.close()
    }

    expect(songPlaylistIds(backupOf(dbPath, 'backup'))).toEqual(['1', '2', 'w1'])
  })
})

function seedTwins(path: string, first: string, second: string): void {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  db.prepare(`UPDATE djmdContent SET FolderPath = ? WHERE ID = '900001'`).run(first)
  db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, OrgFolderPath)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('900002', second, '02 Everybody.mp3', 1, 999, '')
  db.prepare(`INSERT INTO djmdCue (ID, ContentID, InMsec) VALUES (?, ?, ?)`).run(
    'c2',
    '900002',
    40000,
  )
  db.close()
}

// Adds a second and third track the collection knows, for the runs below.
function addTrack(path: string, id: string, file: string): void {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('could not reopen the collection')
  db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, OrgFolderPath)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, file, file.split('/').pop(), 1, 1000, file)
  db.close()
}

describe('repointTracks', () => {
  const MP3_B = '/Volumes/Public/Music/Acid/03 Beta.mp3'
  const MP3_C = '/Volumes/Public/Music/Acid/04 Gamma.mp3'

  async function outputs(...names: string[]): Promise<string[]> {
    const paths = names.map((n) => join(audioDir, n))
    for (const p of paths) await writeFile(p, Buffer.alloc(5000))
    return paths
  }

  // Each track used to copy the whole collection (the user's is 56 MB) and open it twice
  // through the cipher's key derivation, so a run of hundreds of tracks spent minutes on
  // the main process at the end of the batch. A run is one decision: one check that
  // rekordbox is closed, one read, one backup, one more check, one write.
  it('reads, backs up and writes the collection once for a whole run', async () => {
    addTrack(dbPath, '900002', MP3_B)
    addTrack(dbPath, '900003', MP3_C)
    const [a, b, c] = await outputs('a.wav', 'b.wav', 'c.wav')
    vi.mocked(isRekordboxRunning).mockClear()
    const opens = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    const backup = vi.fn(async (from: string, to: string) => {
      mkdirSync(dirname(to), { recursive: true })
      await copyFile(from, to)
    })

    const results = await repointTracks(
      dbPath,
      [
        { from: MP3, to: a },
        { from: MP3_B, to: b },
        { from: MP3_C, to: c },
      ],
      { backup },
    )

    expect(results.map((r) => r.written)).toEqual([true, true, true])
    expect(opens).toHaveBeenCalledTimes(2)
    expect(backup).toHaveBeenCalledTimes(1)
    expect(isRekordboxRunning).toHaveBeenCalledTimes(2)
    expect([readRow(dbPath).FolderPath, readRow(dbPath, '900003').FolderPath]).toEqual([a, c])
  })

  // The flush reports per track and stops at the first failure that concerns the whole
  // collection, so every track keeps its own outcome, in the order it was given.
  it('reports each track its own outcome, in order', async () => {
    addTrack(dbPath, '900003', MP3_C)
    const [a, c] = await outputs('a.wav', 'c.wav')

    const results = await repointTracks(dbPath, [
      { from: MP3, to: a },
      { from: '/Volumes/Public/Music/never-imported.mp3', to: join(audioDir, 'x.wav') },
      { from: '/Volumes/Public/Music/also-never.mp3', to: a },
      { from: MP3_C, to: c },
    ])

    expect(results.map((r) => (r.written ? 'written' : r.reason))).toEqual([
      'written',
      'output-missing',
      'no-match',
      'written',
    ])
  })

  // Two tracks converted onto one name both passed against the collection as it was, and
  // one file then had two rows: a DJ who loads it gets either set of cues and playlists.
  it('moves only the first of two tracks the run sends to the same file', async () => {
    addTrack(dbPath, '900002', MP3_B)
    const [a] = await outputs('a.wav')

    const results = await repointTracks(dbPath, [
      { from: MP3, to: a },
      { from: MP3_B, to: a },
    ])

    expect(results).toEqual([
      { written: true, id: '900001' },
      { written: false, reason: 'occupied' },
    ])
    expect(readRow(dbPath, '900002').FolderPath).toBe(MP3_B)
  })

  it('stops a second conversion of a track at a file another track of the run took', async () => {
    addTrack(dbPath, '900002', MP3_B)
    const [a, b] = await outputs('a.wav', 'b.wav')

    const results = await repointTracks(dbPath, [
      { from: MP3_B, to: b },
      { from: MP3, to: a },
      { from: a, to: b },
    ])

    expect(results).toEqual([
      { written: true, id: '900002' },
      { written: true, id: '900001' },
      { written: false, reason: 'occupied' },
    ])
    expect([readRow(dbPath).FolderPath, readRow(dbPath, '900002').FolderPath]).toEqual([a, b])
  })

  // One backup now stands behind the whole run, so a write that dies must put back the
  // whole run: a track can never be reported written from a collection that was restored.
  it('writes none of the run when one of its writes fails', async () => {
    addTrack(dbPath, '900002', MP3_B)
    const [a, b] = await outputs('a.wav', 'b.wav')
    const before = await readFile(dbPath)

    const results = await repointTracks(dbPath, [
      { from: MP3, to: a },
      {
        from: MP3_B,
        to: b,
        onWrite: () => {
          throw new Error('disk went away')
        },
      },
    ])

    expect(results).toEqual([
      { written: false, reason: 'write-failed' },
      { written: false, reason: 'write-failed' },
    ])
    expect(await readFile(dbPath)).toEqual(before)
  })
})

describe('a repoint whose audio was rewritten', () => {
  function addCueAndAnalysisColumns(path: string): void {
    const db = openRekordboxDb(path)
    if (!db) throw new Error('could not reopen the collection')
    for (const column of [
      'InFrame INTEGER',
      'InMpegFrame INTEGER',
      'InMpegAbs INTEGER',
      'OutMsec INTEGER DEFAULT -1',
      'OutFrame INTEGER',
      'OutMpegFrame INTEGER',
      'OutMpegAbs INTEGER',
      'rb_local_deleted TINYINT(1) DEFAULT 0',
      'rb_local_usn BIGINT',
      'updated_at DATETIME',
    ])
      db.exec(`ALTER TABLE djmdCue ADD COLUMN ${column}`)
    for (const column of [
      'AnalysisDataPath VARCHAR(255)',
      'Analysed INTEGER',
      'AnalysisUpdated INTEGER',
      'CueUpdated VARCHAR(255)',
    ])
      db.exec(`ALTER TABLE djmdContent ADD COLUMN ${column}`)
    db.exec(
      `CREATE TABLE contentCue (ID VARCHAR(255), ContentID VARCHAR(255), Cues TEXT,
        rb_local_usn BIGINT, updated_at DATETIME)`,
    )
    db.prepare(
      `UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/167/710bc/ANLZ0000.DAT',
         Analysed = 105, AnalysisUpdated = 1 WHERE ID = '900001'`,
    ).run()
    db.close()
  }

  function readAfter(path: string) {
    const db = openRekordboxDb(path)
    if (!db) throw new Error('could not reopen the collection')
    const cue = db.prepare(`SELECT InMsec FROM djmdCue WHERE ID = 'c1'`).get() as {
      InMsec: number
    }
    const analysis = db
      .prepare(
        `SELECT AnalysisDataPath, Analysed, AnalysisUpdated FROM djmdContent WHERE ID = '900001'`,
      )
      .get()
    db.close()
    return { cueMs: cue.InMsec, analysis }
  }

  beforeEach(() => addCueAndAnalysisColumns(dbPath))

  // Measured 24/10 in the user's rekordbox: a LAME MP3 converted to AIFF left every hot cue
  // 51 ms after the kick it was set on, once rekordbox analysed the new file.
  it('moves the cues by the shift the conversion measured', async () => {
    const output = join(audioDir, '02 Everybody.aiff')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output, audio: { cueShiftMs: -51 } })

    expect(readAfter(dbPath).cueMs).toBe(31949)
  })

  // The run pools its repoints by the file they start from, so a track converted and then
  // converted again from that output arrives as two steps. Read against the collection as it
  // was, the second found no row on the first one's file: the row stayed on a file the second
  // conversion replaced, its cues short of the second move.
  it('follows a track converted twice in one run onto the last file, moving its cues by both', async () => {
    const wav = join(audioDir, '02 Everybody.wav')
    const flac = join(audioDir, '02 Everybody.flac')
    await writeFile(wav, Buffer.alloc(5000))
    await writeFile(flac, Buffer.alloc(4000))

    const results = await repointTracks(dbPath, [
      { from: MP3, to: wav, audio: { cueShiftMs: -51 } },
      { from: wav, to: flac, audio: { cueShiftMs: -10 } },
    ])

    expect(results).toEqual([
      { written: true, id: '900001' },
      { written: true, id: '900001' },
    ])
    expect(readRow(dbPath).FolderPath).toBe(flac)
    expect(readAfter(dbPath).cueMs).toBe(31939)
  })

  // A file rewritten in place is found under the same path whether or not the row took its move:
  // one written while the library was on hold waits on, and a second shift would move the cues
  // the DJ did not go back from.
  it('does not move the cues twice for a rewrite in place the row already has', async () => {
    const song = join(audioDir, 'In place.mp3')
    await writeFile(song, Buffer.alloc(5000))
    await repointTrack(dbPath, { from: MP3, to: song })
    await writeFile(song, Buffer.alloc(4000))
    const move = { from: song, to: song, audio: { cueShiftMs: -51 } }
    expect(await repointTrack(dbPath, move)).toMatchObject({ written: true })
    expect(await repointTrack(dbPath, { ...move, wrote: 4000 })).toMatchObject({ written: true })
    expect(readAfter(dbPath).cueMs).toBe(31949)
  })

  it('moves them when the DJ went back to a copy from before that rewrite', async () => {
    const song = join(audioDir, 'In place.mp3')
    await writeFile(song, Buffer.alloc(5000))
    await repointTrack(dbPath, { from: MP3, to: song })
    await writeFile(song, Buffer.alloc(4000))
    const move = { from: song, to: song, audio: { cueShiftMs: -51 }, wrote: 4000 }
    expect(await repointTrack(dbPath, move)).toMatchObject({ written: true })
    expect(readAfter(dbPath).cueMs).toBe(31949)
  })

  // Same test: rekordbox never analysed the converted file on its own, not even with
  // "Analyse track", and kept drawing the old MP3's waveform and grid over the new audio.
  // That is why the cues still LOOKED right while they sounded off. Clearing the analysis
  // is what made it analyse the new file, keeping every cue.
  it('marks the track as not analysed so rekordbox analyses the new file', async () => {
    const output = join(audioDir, '02 Everybody.aiff')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output, audio: { cueShiftMs: 0 } })

    expect(readAfter(dbPath).analysis).toEqual({
      AnalysisDataPath: '',
      Analysed: 0,
      AnalysisUpdated: null,
    })
  })

  // A tags-only update leaves the audio as it was: its analysis is still true, and making
  // rekordbox redo it would throw away a grid the DJ may have corrected by hand.
  describe('a file with a row under each spelling', () => {
    async function twins() {
      const real = join(audioDir, 'real', '02 Everybody.mp3')
      await mkdir(dirname(real), { recursive: true })
      await writeFile(real, Buffer.alloc(100))
      await symlink(join(audioDir, 'real'), join(audioDir, 'link'))
      const linked = join(audioDir, 'link', '02 Everybody.mp3')
      seedTwins(dbPath, real, linked)
      const output = join(audioDir, '02 Everybody.aiff')
      await writeFile(output, Buffer.alloc(5000))
      return { real, linked, output }
    }

    const cuesOf = (path: string) => {
      const db = openRekordboxDb(path)
      if (!db) throw new Error('could not reopen the collection')
      const rows = db.prepare(`SELECT ID, InMsec FROM djmdCue ORDER BY ID`).all()
      db.close()
      return rows
    }

    const find = { realPath: (p: string) => realpathSync(p), homeMusicDir: '/nowhere' }

    it('moves both rows and shifts the cues of each exactly once', async () => {
      const { real, output } = await twins()

      const result = await repointTrack(dbPath, {
        from: real,
        to: output,
        audio: { cueShiftMs: -51 },
        ...find,
      })

      expect(result).toEqual({ written: true, id: '900001', ids: ['900001', '900002'] })
      expect(readRow(dbPath).FolderPath).toBe(output)
      expect(readRow(dbPath, '900002')).toMatchObject({ FolderPath: output, FileSize: 5000 })
      expect(cuesOf(dbPath)).toEqual([
        { ID: 'c1', InMsec: 31949 },
        { ID: 'c2', InMsec: 39949 },
      ])
    })

    it('shifts each row once when the run names the file twice, under both spellings', async () => {
      const { real, linked, output } = await twins()

      const results = await repointTracks(dbPath, [
        { from: real, to: output, audio: { cueShiftMs: -51 }, ...find },
        { from: linked, to: output, audio: { cueShiftMs: -51 }, ...find },
      ])

      expect(results).toEqual([
        { written: true, id: '900001', ids: ['900001', '900002'] },
        { written: false, reason: 'occupied' },
      ])
      expect(cuesOf(dbPath)).toEqual([
        { ID: 'c1', InMsec: 31949 },
        { ID: 'c2', InMsec: 39949 },
      ])
    })
  })

  describe('another master, whose cues settle on the grid rekordbox draws next', () => {
    function hotCueAt(path: string, ms: number): void {
      const db = openRekordboxDb(path)
      if (!db) throw new Error('could not reopen the collection')
      db.exec('ALTER TABLE djmdCue ADD COLUMN Kind INTEGER')
      db.exec('ALTER TABLE djmdCue ADD COLUMN ColorTableIndex INTEGER')
      db.exec('ALTER TABLE djmdContent ADD COLUMN Length INTEGER')
      db.prepare(`UPDATE djmdCue SET InMsec = ?, Kind = 1 WHERE ID = 'c1'`).run(ms)
      db.close()
    }

    // The old master's analysis, a beat every 500 ms, where addCueAndAnalysisColumns points.
    function oldGrid(path: string): void {
      const dat = join(dirname(path), 'share/PIONEER/USBANLZ/167/710bc/ANLZ0000.DAT')
      mkdirSync(dirname(dat), { recursive: true })
      writeFileSync(dat, anlzFile(pqtzSection(Array.from({ length: 800 }, (_, i) => i * 500))))
    }

    async function replaced(snapToGrid?: true) {
      const output = join(audioDir, '02 Everybody.aiff')
      await writeFile(output, Buffer.alloc(5000))
      const [result] = await repointTracks(dbPath, [
        { from: MP3, to: output, audio: { cueShiftMs: -290 }, snapToGrid },
      ])
      return result
    }

    // The provisional list compares these against what rekordbox holds once it has analysed
    // the new file, so they have to be the cues as this very write left them: 290 ms earlier,
    // where the new master's kick sounds.
    it('hands back the cues as the shift left them', async () => {
      hotCueAt(dbPath, 10_000)
      oldGrid(dbPath)

      expect(await replaced(true)).toEqual({
        written: true,
        id: '900001',
        settleOnGrid: { '900001': { wanted: [{ id: 'c1', ms: 9710, kind: 1, color: null }] } },
      })
    })

    // A cue the DJ set 60 ms after the kick was never the grid's: settling it on the new grid
    // would pull it onto the beat they chose not to use, so it stays at the constant shift.
    it('hands back nothing for a row with no cue on the old grid', async () => {
      hotCueAt(dbPath, 10_060)
      oldGrid(dbPath)

      expect(await replaced(true)).toEqual({ written: true, id: '900001' })
    })

    // Without the old grid nothing says which cues were on the beat, and a guess would snap
    // the DJ's offbeat cues: every cue keeps the constant shift.
    it('hands back nothing when the old grid does not read', async () => {
      hotCueAt(dbPath, 10_000)

      expect(await replaced(true)).toEqual({ written: true, id: '900001' })
    })

    // The same master keeps the grid the cues were set on: nothing waits for rekordbox.
    it('hands back nothing for a row that does not settle on the grid', async () => {
      hotCueAt(dbPath, 10_000)
      oldGrid(dbPath)

      expect(await replaced()).toEqual({ written: true, id: '900001' })
    })
  })

  it('keeps the analysis and the cues when the audio was not rewritten', async () => {
    const output = join(audioDir, '02 Everybody.wav')
    await writeFile(output, Buffer.alloc(5000))

    await repointTrack(dbPath, { from: MP3, to: output })

    expect(readAfter(dbPath)).toEqual({
      cueMs: 32000,
      analysis: {
        AnalysisDataPath: '/PIONEER/USBANLZ/167/710bc/ANLZ0000.DAT',
        Analysed: 105,
        AnalysisUpdated: 1,
      },
    })
  })
})

// The user's music lives on an SMB NAS, whose names reach Surco decomposed, while the
// collection holds whichever form rekordbox was given. A lookup that misses on the form
// leaves rekordbox on the replaced file, its cues and playlists behind a "!".
describe('a repoint across Unicode forms', () => {
  const FROM = '/Volumes/Public/Music/Señor/Café.mp3'

  function seed(folderPath: string): void {
    const db = openRekordboxDb(dbPath)
    if (!db) throw new Error('could not reopen the collection')
    db.prepare(`UPDATE djmdContent SET FolderPath = ?, FileNameL = ? WHERE ID = '900001'`).run(
      folderPath,
      folderPath.split('/').pop(),
    )
    db.close()
  }

  async function output(form: 'NFC' | 'NFD'): Promise<string> {
    const path = join(audioDir, 'Café.wav'.normalize(form))
    await writeFile(path, Buffer.alloc(5000))
    return path
  }

  it('moves a composed row from the decomposed path, keeping its cues and playlists', async () => {
    seed(FROM.normalize('NFC'))
    const to = await output('NFD')

    const result = await repointTrack(dbPath, { from: FROM.normalize('NFD'), to })

    expect(result.written).toBe(true)
    const row = readRow(dbPath)
    expect(row.FolderPath).toBe(to)
    expect(row.playlists).toBe(2)
    expect(row.cues).toBe(1)
  })

  it('moves a decomposed row from a composed path, keeping its cues and playlists', async () => {
    seed(FROM.normalize('NFD'))
    const to = await output('NFC')

    const result = await repointTrack(dbPath, { from: FROM.normalize('NFC'), to })

    expect(result.written).toBe(true)
    const row = readRow(dbPath)
    expect(row.FolderPath).toBe(to)
    expect(row.playlists).toBe(2)
    expect(row.cues).toBe(1)
  })

  // On NTFS the composed and decomposed names are two different files, so a Mac-copied
  // decomposed name written back composed would leave rekordbox on a path that is not there.
  it('writes the new path exactly as the file is named on disk', async () => {
    seed(FROM.normalize('NFC'))
    const to = await output('NFD')

    await repointTrack(dbPath, { from: FROM.normalize('NFD'), to })

    const row = readRow(dbPath)
    expect(row.FolderPath).toBe(to)
    expect(row.FileNameL).toBe('Café.wav'.normalize('NFD'))
  })
})

// The 23/11 replacement test on a copy of a real collection: a row moved from a 320 kbps
// MP3 onto an AIFF still said 320 kbps, 16 bits and the MP3's length, because the repoint
// only rewrote the file columns. rekordbox reads these off the file when it imports it, so
// the moved row takes them from the new file the same way an added one does.
describe('the technical columns of a moved row', () => {
  const probe = {
    properties: async () => ({ sampleRateHz: 48000, bitDepth: 24, channels: 2, bitrateKbps: null }),
    duration: async () => 301.6,
  }

  async function moved(options: { probe?: typeof probe } = {}) {
    const from = join(audioDir, 'Prueba.mp3')
    const collection = makeRekordbox(join(audioDir, 'rekordbox'), [
      { id: '100', path: from, title: 'Prueba', artist: 'Surco', fileType: 1, cuesMs: [] },
    ])
    const db = new Database(collection)
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(`key='${REKORDBOX_KEY}'`)
    db.prepare(
      `UPDATE djmdContent SET BitRate = 320, BitDepth = 16, SampleRate = 44100, Length = 280`,
    ).run()
    db.close()
    const to = join(audioDir, 'Prueba.aiff')
    await writeFile(to, 'aiff')
    const [result] = await repointTracks(collection, [{ from, to }], {
      backup: async () => {},
      ...options,
    })
    expect(result.written).toBe(true)
    const read = openRekordboxDb(collection, { readonly: true })
    if (!read) throw new Error('collection did not open')
    const row = read
      .prepare(`SELECT BitRate, BitDepth, SampleRate, Length FROM djmdContent WHERE ID = '100'`)
      .get()
    read.close()
    return row
  }

  it("takes the new file's bitrate, depth, rate and length", async () => {
    expect(await moved({ probe })).toEqual({
      BitRate: 2304,
      BitDepth: 24,
      SampleRate: 48000,
      Length: 301,
    })
  })

  it('keeps them when the new file cannot be read', async () => {
    expect(
      await moved({
        probe: {
          ...probe,
          properties: async () => {
            throw new Error('ffprobe failed')
          },
        },
      }),
    ).toEqual({ BitRate: 320, BitDepth: 16, SampleRate: 44100, Length: 280 })
  })
})

// The check after a conversion can run hours later, after the DJ moved cues or edited
// playlists in rekordbox. Only the write itself, inside its own transaction, can tell what
// it did to them, so it judges itself there and hands the verdict back.
describe('a repoint that judges its own write', () => {
  async function library() {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbw-witness-'))
    const from = join(dir, 'Title.aiff')
    const to = join(dir, 'Title.wav')
    const later = join(dir, 'Title.mp3')
    await writeFile(from, 'aiff')
    await writeFile(to, 'wav')
    await writeFile(later, 'mp3')
    const path = makeRekordbox(join(dir, 'rekordbox'), [
      {
        id: '100',
        path: from,
        title: 'Title',
        artist: 'Artist',
        fileType: 12,
        cuesMs: [1000, 2000],
        playlists: ['77', '78'],
      },
    ])
    run(
      path,
      `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
       VALUES ('77', 1, 'Warmup', 0, 'root', 0), ('78', 2, 'Peak', 0, 'root', 0)`,
    )
    return { path, from, to, later }
  }

  function run(path: string, statement: string): void {
    const db = openRekordboxDb(path)
    if (!db) throw new Error('fixture did not open')
    db.prepare(statement).run()
    db.close()
  }

  type Db = NonNullable<ReturnType<typeof openRekordboxDb>>
  const during = (statement: string) => (db: Db) => {
    db.prepare(statement).run()
  }

  async function repointed(onWrite?: (db: Db) => void, cueShiftMs = 25) {
    const t = await library()
    const [result] = await repointTracks(
      t.path,
      [{ from: t.from, to: t.to, audio: { cueShiftMs }, onWrite }],
      { backup: async () => {} },
    )
    return result
  }

  const verdict = (result: Awaited<ReturnType<typeof repointed>>) =>
    result.written ? result.witnessed?.['100'] : result.reason

  it('a write that shifts every cue and keeps every playlist is ok', async () => {
    expect(verdict(await repointed())).toBe('ok')
  })

  it('a cue the write lost is rekordboxCuesLost with how many there were and are', async () => {
    expect(verdict(await repointed(during(`DELETE FROM djmdCue WHERE ID = '100-cue0'`)))).toEqual({
      key: 'rekordboxCuesLost',
      params: { before: 2, after: 1 },
    })
  })

  it('a cue the write added is rekordboxCuesChanged', async () => {
    const extra = `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted)
                   VALUES ('x', '100', 5, 0, 0)`
    expect(verdict(await repointed(during(extra)))).toEqual({
      key: 'rekordboxCuesChanged',
      params: { before: 2, after: 3 },
    })
  })

  it('a cue the write put anywhere but where the shift goes is rekordboxCuesMisplaced', async () => {
    const moved = `UPDATE djmdCue SET InMsec = InMsec + 500 WHERE ID = '100-cue1'`
    expect(verdict(await repointed(during(moved)))).toEqual({ key: 'rekordboxCuesMisplaced' })
  })

  it('a playlist link the write dropped is rekordboxPlaylistMissing naming the playlist', async () => {
    const dropped = `DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`
    expect(verdict(await repointed(during(dropped)))).toEqual({
      key: 'rekordboxPlaylistMissing',
      params: { playlist: 'Peak' },
    })
  })

  // rekordbox marks a playlist synced through Cloud Library Sync -128 (the user's
  // Acapellas, 02/12): losing the track from it is as real a loss as from any other.
  it('a link the write dropped from a playlist marked for Cloud Library Sync is rekordboxPlaylistMissing', async () => {
    const synced = `UPDATE djmdPlaylist SET Attribute = -128 WHERE ID = '78'`
    const t = await library()
    run(t.path, synced)
    const [result] = await repointTracks(
      t.path,
      [
        {
          from: t.from,
          to: t.to,
          audio: { cueShiftMs: 25 },
          onWrite: during(`DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`),
        },
      ],
      { backup: async () => {} },
    )
    expect(verdict(result)).toEqual({
      key: 'rekordboxPlaylistMissing',
      params: { playlist: 'Peak' },
    })
  })

  // What the DJ did before the write is what the write starts from, never its doing.
  it('cues and playlists the DJ changed before the write are ok', async () => {
    const t = await library()
    run(t.path, `UPDATE djmdCue SET InMsec = 1500 WHERE ID = '100-cue0'`)
    run(t.path, `DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`)
    run(
      t.path,
      `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted) VALUES ('x', '100', 5, 0, 0)`,
    )
    const [result] = await repointTracks(
      t.path,
      [{ from: t.from, to: t.to, audio: { cueShiftMs: 25 } }],
      { backup: async () => {} },
    )
    expect(verdict(result)).toBe('ok')
  })

  // rekordbox hides a cue or a playlist link it marked deleted: the shift leaves such a cue
  // where it was and rekordbox may purge such a link at any time. Neither is anything the DJ
  // still has, so neither may turn a good write into a lost or misplaced cue or a missing list.
  it('a cue and a playlist link rekordbox marked deleted take no part in the verdict', async () => {
    const t = await library()
    run(
      t.path,
      `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted) VALUES ('gone', '100', 3000, 0, 1)`,
    )
    run(
      t.path,
      `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
       VALUES ('79', 3, 'Closing', 0, 'root', 0)`,
    )
    run(
      t.path,
      `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, rb_local_deleted) VALUES ('gone', '79', '100', 1)`,
    )
    const purge = during(`DELETE FROM djmdSongPlaylist WHERE ID = 'gone'`)
    const [result] = await repointTracks(
      t.path,
      [{ from: t.from, to: t.to, audio: { cueShiftMs: 25 }, onWrite: purge }],
      { backup: async () => {} },
    )
    expect(verdict(result)).toBe('ok')
  })

  // A row moved twice in one run went through both shifts, each clamped at the start the way
  // shiftCues clamps it: -1500 then +100 leaves a cue at 1000 ms on 100, not on 0.
  it('a row the run moved twice is judged from where it started through both shifts', async () => {
    const t = await library()
    const results = await repointTracks(
      t.path,
      [
        { from: t.from, to: t.to, audio: { cueShiftMs: -1500 } },
        { from: t.to, to: t.later, audio: { cueShiftMs: 100 } },
      ],
      { backup: async () => {} },
    )
    expect(results.map(verdict)).toEqual(['ok', 'ok'])
  })

  // A collection whose cues or playlists do not read says nothing about them, and the write
  // goes ahead: a verdict is never worth a conversion that did not reach rekordbox.
  it('a collection whose cues and playlists cannot be read is written with no verdict', async () => {
    const t = await library()
    run(t.path, 'DROP TABLE djmdPlaylist')
    const [result] = await repointTracks(
      t.path,
      [{ from: t.from, to: t.to, audio: { cueShiftMs: 25 } }],
      { backup: async () => {} },
    )
    expect(result).toEqual({ written: true, id: '100' })
  })
})
