import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  findTrackByPath,
  isAmbiguous,
  openRekordboxDb,
  REKORDBOX_KEY,
  rekordboxRawKey,
  trackFinder,
} from './rekordboxDb'
import { sendLogsTo } from './threadLog'

vi.mock('electron-log/main', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

// A real master.db is 56 MB of the user's own collection and cannot live in the repo, so
// every test here builds a miniature one with the same encryption and the same column
// names taken from a live rekordbox 7 database. What it must reproduce faithfully is the
// part the code depends on: the SQLCipher settings, the path columns, and the fact that
// playlists reference a track by ID rather than by path.
let dbPath: string

beforeAll(() => sendLogsTo(log))

const TRACKS = [
  {
    ID: '127110986',
    FolderPath: '/Volumes/Public/Music/Acid Tribute/02 Everybody.mp3',
    FileNameL: '02 Everybody.mp3',
    FileType: 1,
    FileSize: 18307141,
    // Set on tracks the user moved between volumes. rekordbox keeps running with this
    // stale, which is why nothing here may rewrite it.
    OrgFolderPath: '/Users/vicent/Music/Acid Tribute/02 Everybody.mp3',
  },
  {
    ID: '200000001',
    FolderPath: '/Volumes/Public/Music/Sylver/Forgiven.wav',
    FileNameL: 'Forgiven.wav',
    FileType: 11,
    FileSize: 52000000,
    OrgFolderPath: '',
  },
  {
    // A streaming track: no file on disk, an identifier where the path goes, size zero.
    // Repointing one is meaningless, so lookups must never return it.
    ID: '300000001',
    FolderPath: 'spotify:track:0OTO8ZF2YqFQVw9hnZylTd',
    FileNameL: 'spotify:track:0OTO8ZF2YqFQVw9hnZylTd',
    FileType: 25,
    FileSize: 0,
    OrgFolderPath: '',
  },
  {
    // Imported through ~/Music/Music, which is a symlink to the same volume Surco scans.
    ID: '400000001',
    FolderPath: '/Users/vicent/Music/Music/Linked/Through Link.mp3',
    FileNameL: 'Through Link.mp3',
    FileType: 1,
    FileSize: 9000000,
    OrgFolderPath: '',
  },
  // One file, two rows, one per prefix — and different sizes, as in the real collection.
  {
    ID: '500000001',
    FolderPath: '/Users/vicent/Music/Music/Twin/Both Ways.wav',
    FileNameL: 'Both Ways.wav',
    FileType: 11,
    FileSize: 78581448,
    OrgFolderPath: '',
  },
  {
    ID: '500000002',
    FolderPath: '/Volumes/Public/Music/Twin/Both Ways.wav',
    FileNameL: 'Both Ways.wav',
    FileType: 11,
    FileSize: 116951070,
    OrgFolderPath: '',
  },
  // rekordbox keeps whichever Unicode form it was handed: composed here, decomposed below.
  {
    ID: '700000001',
    FolderPath: '/Volumes/Public/Music/Señor/Café Noir.mp3'.normalize('NFC'),
    FileNameL: 'Café Noir.mp3'.normalize('NFC'),
    FileType: 1,
    FileSize: 7000000,
    OrgFolderPath: '',
  },
  {
    ID: '700000002',
    FolderPath: '/Volumes/Public/Music/Björk/Jóga.wav'.normalize('NFD'),
    FileNameL: 'Jóga.wav'.normalize('NFD'),
    FileType: 11,
    FileSize: 40000000,
    OrgFolderPath: '',
  },
]

beforeAll(async () => {
  dbPath = join(await mkdtemp(join(tmpdir(), 'surco-rb-')), 'master.db')
  const db = new Database(dbPath)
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
    rb_LocalFolderPath VARCHAR(255),
    rb_local_deleted TINYINT(1) DEFAULT 0
  )`)
  db.exec(`CREATE TABLE djmdSongPlaylist (
    ID VARCHAR(255) PRIMARY KEY,
    PlaylistID VARCHAR(255),
    ContentID VARCHAR(255),
    TrackNo INTEGER
  )`)
  const insert = db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, OrgFolderPath)
     VALUES (@ID, @FolderPath, @FileNameL, @FileType, @FileSize, @OrgFolderPath)`,
  )
  for (const t of TRACKS) insert.run(t)
  // The MP3 sits in two playlists, linked by ContentID.
  db.prepare(
    `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo) VALUES (?, ?, ?, ?)`,
  ).run('1', 'pl1', '127110986', 1)
  db.prepare(
    `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo) VALUES (?, ?, ?, ?)`,
  ).run('2', 'pl2', '127110986', 7)
  db.close()
})

// Opens the fixture and fails the test if it could not be decrypted, so each case below
// works with a real handle instead of asserting it away.
function open(): NonNullable<ReturnType<typeof openRekordboxDb>> {
  const db = openRekordboxDb(dbPath)
  if (!db) throw new Error('fixture did not decrypt')
  return db
}

// Narrows a lookup to the single-track case, so a test that means to assert on one match
// fails loudly if the code returns an ambiguous verdict instead of quietly reading
// undefined off it.
function single(found: ReturnType<typeof findTrackByPath>) {
  if (found === null || isAmbiguous(found)) throw new Error(`expected one track, got ${found}`)
  return found
}

describe('openRekordboxDb', () => {
  it('opens an encrypted rekordbox database', () => {
    const db = openRekordboxDb(dbPath)
    expect(db).not.toBeNull()
    db?.close()
  })

  // The key is passed as plaintext, not as hex bytes. Both forms are accepted by the
  // driver and only one decrypts, so a regression here would surface as "file is not a
  // database" — indistinguishable from a wrong key or a corrupt file.
  it('reads rows through the cipher rather than failing to decrypt', () => {
    const db = open()
    const row = db.prepare('SELECT count(*) c FROM djmdContent').get() as { c: number }
    expect(row.c).toBe(TRACKS.length)
    db?.close()
  })

  it('returns null for a file that is not a rekordbox database', async () => {
    const junk = join(await mkdtemp(join(tmpdir(), 'surco-rb-')), 'nope.db')
    const plain = new Database(junk)
    plain.exec('CREATE TABLE t (a)')
    plain.close()
    expect(openRekordboxDb(junk)).toBeNull()
  })

  it('returns null when the file does not exist', () => {
    expect(openRekordboxDb('/nonexistent/master.db')).toBeNull()
  })
})

describe('rekordboxRawKey', () => {
  it('opens the collection with the key stretched once from its salt, so a read skips the 80 ms derivation that held the main process', async () => {
    const db = openRekordboxDb(dbPath, { readonly: true, key: await rekordboxRawKey(dbPath) })
    expect(db?.prepare('SELECT count(*) c FROM djmdContent').get()).toEqual({ c: TRACKS.length })
    db?.close()
  })

  it('stretches a key per collection, since each file has its own salt', async () => {
    const other = join(await mkdtemp(join(tmpdir(), 'surco-rb-')), 'master.db')
    const db = new Database(other)
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(`key='${REKORDBOX_KEY}'`)
    db.exec('CREATE TABLE djmdContent (ID VARCHAR(255))')
    db.close()
    const key = await rekordboxRawKey(other)
    expect(key).not.toBe(await rekordboxRawKey(dbPath))
    expect(openRekordboxDb(dbPath, { readonly: true, key })).toBeNull()
  })
})

describe.each([
  ['findTrackByPath', findTrackByPath],
  [
    'trackFinder, which answers many lookups from one read',
    ((db, path, options) => trackFinder(db)(path, options)) as typeof findTrackByPath,
  ],
])('%s', (_name, find) => {
  it('finds a Windows track rekordbox stores with forward slashes from the backslashed path', async () => {
    const winPath = join(await mkdtemp(join(tmpdir(), 'surco-rb-win-')), 'master.db')
    const writer = new Database(winPath)
    writer.pragma(`cipher='sqlcipher'`)
    writer.pragma('legacy=4')
    writer.pragma(`key='${REKORDBOX_KEY}'`)
    writer.exec(
      'CREATE TABLE djmdContent (ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255), FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0)',
    )
    writer
      .prepare(
        'INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize) VALUES (?, ?, ?, ?, ?)',
      )
      .run('600000001', 'C:/Users/dj/Music/Win Track.mp3', 'Win Track.mp3', 1, 8000000)
    writer.close()
    const db = openRekordboxDb(winPath)
    if (!db) throw new Error('fixture did not decrypt')
    expect(single(find(db, 'C:\\Users\\dj\\Music\\Win Track.mp3')).id).toBe('600000001')
    db.close()
  })

  // A NAS opened by its network path hands Surco a backslashed UNC path, which keeps its
  // backslashes. Cut only at "/", the whole path was the "file name", no row was named
  // that, and a conversion left rekordbox on the old file without a word.
  it('finds a Windows track on a UNC network path by its file name', async () => {
    const winPath = join(await mkdtemp(join(tmpdir(), 'surco-rb-unc-')), 'master.db')
    const writer = new Database(winPath)
    writer.pragma(`cipher='sqlcipher'`)
    writer.pragma('legacy=4')
    writer.pragma(`key='${REKORDBOX_KEY}'`)
    writer.exec(
      'CREATE TABLE djmdContent (ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255), FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0)',
    )
    writer
      .prepare(
        'INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize) VALUES (?, ?, ?, ?, ?)',
      )
      .run('600000002', '\\\\NAS\\Musica\\pista.mp3', 'pista.mp3', 1, 8000000)
    writer.close()
    const db = openRekordboxDb(winPath)
    if (!db) throw new Error('fixture did not decrypt')
    expect(single(find(db, '\\\\NAS\\Musica\\pista.mp3')).id).toBe('600000002')
    db.close()
  })

  it('finds the track that a conversion is about to replace', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Acid Tribute/02 Everybody.mp3')
    expect(found).toEqual({
      id: '127110986',
      folderPath: '/Volumes/Public/Music/Acid Tribute/02 Everybody.mp3',
      fileName: '02 Everybody.mp3',
      fileType: 1,
      fileSize: 18307141,
    })
    db?.close()
  })

  // The normal case for a user who keeps only part of their library in rekordbox: no
  // match is an answer, not a failure.
  it('returns null when the collection does not have the track', () => {
    const db = open()
    expect(find(db, '/Volumes/Public/Music/Never/Imported.mp3')).toBeNull()
    db?.close()
  })

  // A streaming entry has an identifier where the path belongs. Returning one would let
  // a later write stamp a real file path onto a track that has no file.
  it('never returns a streaming track', () => {
    const db = open()
    expect(find(db, 'spotify:track:0OTO8ZF2YqFQVw9hnZylTd')).toBeNull()
    db?.close()
  })

  // macOS and Windows both treat the music volume case-insensitively in practice, and
  // the path Surco holds comes from its own scan rather than from rekordbox, so the two
  // spellings of the same file must resolve to one track.
  it('matches a path that differs only in case', () => {
    const db = open()
    const found = find(db, '/volumes/public/music/acid tribute/02 everybody.MP3')
    expect(single(found).id).toBe('127110986')
    db.close()
  })

  // The user's own library reaches one volume two ways: ~/Music/Music is a symlink to
  // /Volumes/Public/Music, and rekordbox stored whichever path was used at import —
  // 1513 tracks under the link against 413 under the target. Surco scans the resolved
  // path, so comparing the strings alone misses every track imported through the link.
  it('finds a track stored under a symlinked path', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Linked/Through Link.mp3', {
      realPath: (p) => p.replace('/Users/vicent/Music/Music/', '/Volumes/Public/Music/'),
    })
    expect(single(found).id).toBe('400000001')
    db.close()
  })

  // 35 files in the real collection have two rows, one per prefix, and 67 of those rows
  // sit in playlists — with differing FileSize, so they are not interchangeable copies.
  // Repointing one would leave its twin aimed at the file the conversion replaced: the
  // missing-file "!" this feature exists to remove, on half the playlists. Which row is
  // the right one is the user's call, so an ambiguous match refuses rather than guesses.
  it('refuses to choose when two rows point at one real file', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Twin/Both Ways.wav', {
      realPath: (p) => p.replace('/Users/vicent/Music/Music/', '/Volumes/Public/Music/'),
    })
    expect(found).toEqual({ ambiguous: ['500000001', '500000002'] })
    db.close()
  })

  // Resolution fails for a file that is already gone — 11 of the user's tracks are in
  // that state and show the "!" in rekordbox today. Falling back to the literal strings
  // then makes the two prefixes look like different files, so the pair stops reading as
  // ambiguous and one row gets picked: the exact silent choice the ambiguity check
  // exists to prevent, reappearing precisely where the collection is already damaged.
  it('still refuses when the file is gone and paths cannot be resolved', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Twin/Both Ways.wav', {
      // The link itself resolves — it is the tracks under it that no longer exist, which
      // is the real shape: the folder is fine, the files were deleted or renamed.
      realPath: (p) => {
        if (p === '/Users/vicent/Music/Music') return '/Volumes/Public/Music'
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      },
      homeMusicDir: '/Users/vicent/Music/Music',
    })
    expect(found).toEqual({ ambiguous: ['500000001', '500000002'] })
    db.close()
  })

  // macOS and the user's SMB NAS hand Surco decomposed names, while the collection holds
  // whatever form rekordbox was given. A miss here leaves rekordbox on the old file after
  // a conversion, cues and playlists stranded behind a "!".
  it('finds a composed row from the decomposed path macOS hands over', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Señor/Café Noir.mp3'.normalize('NFD'))
    expect(single(found).id).toBe('700000001')
    db.close()
  })

  it('finds a decomposed row from a composed path', () => {
    const db = open()
    const found = find(db, '/Volumes/Public/Music/Björk/Jóga.wav'.normalize('NFC'))
    expect(single(found).id).toBe('700000002')
    db.close()
  })

  // rekordbox repoints FolderPath when a file moves but leaves FileNameL as it was: Music
  // renamed 87 of the DJ's 2366 files to "01 Title.wav" and their rows still say
  // "Title.wav". Looked up by FileNameL alone, their playlists, tags and cues were out of
  // reach, so the playlists field of a FLAC beside one of them came up empty.
  it('finds a row whose FileNameL was left behind when its file was renamed', async () => {
    const db = await collectionOf([
      [
        '32477609',
        '/Volumes/Public/Music/Gilly B_/Tonight/01 Tonight (Alternative Mix).wav',
        'Tonight (Alternative Mix).wav',
      ],
    ])
    const found = find(
      db,
      '/Volumes/Public/Music/Gilly B_/Tonight/01 Tonight (Alternative Mix).wav',
    )
    expect(single(found).id).toBe('32477609')
    db.close()
  })

  it('finds a renamed row on a UNC network path, which keeps its backslashes', async () => {
    const db = await collectionOf([['600000003', '\\\\NAS\\Musica\\01 pista.wav', 'pista.wav']])
    expect(single(find(db, '\\\\NAS\\Musica\\01 pista.wav')).id).toBe('600000003')
    db.close()
  })

  // The writer looks up through trackFinder and the check through SQL: a row one sees and
  // the other does not reads as a conversion that left a second row behind.
  it('finds a row rekordbox left without a FileNameL by its FolderPath', async () => {
    const db = await collectionOf([['600000004', '/Music/sin nombre.wav', null]])
    expect(single(find(db, '/Music/sin nombre.wav')).id).toBe('600000004')
    db.close()
  })

  it('still finds a track when another row has no FolderPath', async () => {
    const db = await collectionOf([
      ['600000005', null, 'roto.wav'],
      ['600000006', '/Music/bien.wav', 'bien.wav'],
    ])
    expect(single(find(db, '/Music/bien.wav')).id).toBe('600000006')
    db.close()
  })
})

async function collectionOf(rows: [string, string | null, string | null][]) {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rb-rows-')), 'master.db')
  const writer = new Database(path)
  writer.pragma(`cipher='sqlcipher'`)
  writer.pragma('legacy=4')
  writer.pragma(`key='${REKORDBOX_KEY}'`)
  writer.exec(
    'CREATE TABLE djmdContent (ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255), FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0)',
  )
  const insert = writer.prepare(
    'INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize) VALUES (?, ?, ?, 11, 1000)',
  )
  for (const row of rows) insert.run(...row)
  writer.close()
  const db = openRekordboxDb(path)
  if (!db) throw new Error('fixture did not decrypt')
  return db
}

describe('findTrackByPath quiet', () => {
  it('logs no miss when asked to be quiet, because the membership read asks for every row and most were never in rekordbox', () => {
    const db = openRekordboxDb(dbPath)
    if (!db) throw new Error('fixture did not open')
    vi.mocked(log.info).mockClear()
    expect(findTrackByPath(db, '/nowhere/x.wav', { quiet: true })).toBeNull()
    expect(log.info).not.toHaveBeenCalled()
    findTrackByPath(db, '/nowhere/x.wav')
    expect(log.info).toHaveBeenCalled()
    db.close()
  })
})
