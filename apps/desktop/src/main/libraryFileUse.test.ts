import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import initSqlJs from 'sql.js'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

// Records every file read, so a test can assert a library was loaded once per run.
const { reads } = vi.hoisted(() => ({ reads: [] as string[] }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  const readFileSync = ((...args: Parameters<typeof real.readFileSync>) => {
    reads.push(String(args[0]))
    return real.readFileSync(...args)
  }) as typeof real.readFileSync
  return { ...real, readFileSync }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = ((...args: Parameters<typeof real.readFile>) => {
    reads.push(String(args[0]))
    return real.readFile(...args)
  }) as typeof real.readFile
  return { ...real, readFile }
})

import {
  djLibraryFileUse,
  libraryCopyInfo,
  libraryGenresOf,
  libraryTracksIn,
  libraryTracksOf,
  usedByDjLibrary,
} from './libraryFileUse'
import * as rekordboxDb from './rekordboxDb'
import { REKORDBOX_KEY } from './rekordboxDb'
import { crateFileOf } from './seratoCrateFile'
import { concat, frame, track, utf16be } from './seratoDatabaseFixture'
import { type SeratoLibraryRoot, seratoLibraryRoots } from './seratoLibrary'
import { crateBytes } from './seratoLibraryFixture'
import { threadLog } from './threadLog'
import { virtualdjLibraryRoots } from './virtualdjLibrary'
import * as worker from './worker'

const OFF = { rekordbox: '', engine: '', traktor: '', serato: [], virtualdj: [] }
let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'surco-file-use-'))
})

async function rekordbox(folderPath: string, ...more: string[]): Promise<string> {
  const path = join(root, `master-${Math.random().toString(36).slice(2)}.db`)
  const db = new Database(path)
  db.pragma(`cipher='sqlcipher'`)
  db.pragma('legacy=4')
  db.pragma(`key='${REKORDBOX_KEY}'`)
  db.exec(`CREATE TABLE djmdContent (
    ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255),
    FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0
  )`)
  const insert = db.prepare(
    'INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize) VALUES (?, ?, ?, 1, 10)',
  )
  for (const [i, path] of [folderPath, ...more].entries())
    insert.run(String(i + 1), path, path.slice(path.lastIndexOf('/') + 1))
  db.close()
  return path
}

async function engine(stored: string, ...more: string[]): Promise<string> {
  const require = createRequire(import.meta.url)
  const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
  const SQL = await initSqlJs({
    wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  })
  const dir = join(root, `Engine-${Math.random().toString(36).slice(2)}`, 'Engine Library')
  await mkdir(join(dir, 'Database2'), { recursive: true })
  const db = new SQL.Database()
  db.run('CREATE TABLE Track (id INTEGER PRIMARY KEY, path TEXT)')
  db.run('INSERT INTO Track (id, path) VALUES (1, ?)', [stored])
  for (const path of more) db.run('INSERT INTO Track (path) VALUES (?)', [path])
  await writeFile(join(dir, 'Database2', 'm.db'), db.export())
  return dir
}

async function traktor(volume: string, dir: string, file: string): Promise<string> {
  const path = join(root, `collection-${Math.random().toString(36).slice(2)}.nml`)
  await writeFile(
    path,
    `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}"></LOCATION></ENTRY></COLLECTION></NML>`,
  )
  return path
}

describe('usedByDjLibrary', () => {
  it('says no when no library has its sync on', async () => {
    expect(await usedByDjLibrary('/Volumes/M/a.mp3', OFF)).toBe(false)
  })

  it('finds the file in a rekordbox collection', async () => {
    const collection = await rekordbox('/Volumes/M/a.mp3')
    expect(await usedByDjLibrary('/Volumes/M/a.mp3', { ...OFF, rekordbox: collection })).toBe(true)
    expect(await usedByDjLibrary('/Volumes/M/b.mp3', { ...OFF, rekordbox: collection })).toBe(false)
  })

  // The window asks this for every track in the crate each time a library changes, and most
  // are in no collection: the miss line meant for a repoint filled the log with one per track.
  it('says rekordbox does not use a file without logging the miss', async () => {
    const collection = await rekordbox('/Volumes/M/a.mp3')
    const info = vi.spyOn(threadLog, 'info')
    await usedByDjLibrary('/Volumes/M/b.mp3', { ...OFF, rekordbox: collection })
    expect(info).not.toHaveBeenCalled()
    info.mockRestore()
  })

  it('looks in rekordbox read-only', async () => {
    const collection = await rekordbox('/Volumes/M/a.mp3')
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    await usedByDjLibrary('/Volumes/M/a.mp3', { ...OFF, rekordbox: collection })
    expect(open).toHaveBeenCalledWith(collection, expect.objectContaining({ readonly: true }))
    open.mockRestore()
  })

  it('finds the file in an Engine DJ library by its stored relative path', async () => {
    const dir = await engine('../../music/a.mp3')
    const file = join(dir, '..', '..', 'music', 'a.mp3')
    expect(await usedByDjLibrary(file, { ...OFF, engine: dir })).toBe(true)
    expect(await usedByDjLibrary(`${file}.flac`, { ...OFF, engine: dir })).toBe(false)
  })

  // Asked once per file a duplicate replace is about to trash. Each resolve pays an lstat
  // per path component, so resolving every row of the library for each file made the
  // check grow with library size times the files trashed.
  it('resolves only the Engine DJ rows that share the file name', async () => {
    const others = Array.from({ length: 40 }, (_, i) => `../../music/other-${i}.mp3`)
    const dir = await engine('../../music/a.mp3', ...others)
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return p
    }
    const music = join(dir, '..', '..', 'music')
    expect(await usedByDjLibrary(join(music, 'a.mp3'), { ...OFF, engine: dir }, { realPath })).toBe(
      true,
    )
    expect(await usedByDjLibrary(join(music, 'b.mp3'), { ...OFF, engine: dir }, { realPath })).toBe(
      false,
    )
    expect(resolved.filter((p) => p.includes('other-'))).toEqual([])
  })

  it('finds the file in a Traktor collection by its location', async () => {
    const nml = await traktor('M', '/:Music/:', 'a.mp3')
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, traktor: nml })).toBe(true)
    expect(await usedByDjLibrary('/Volumes/M/Music/a.flac', { ...OFF, traktor: nml })).toBe(false)
  })

  // Traktor names the boot disk ("Macintosh HD") where Surco's location leaves the volume
  // empty; a miss there would trash a file Traktor uses.
  it('finds a boot-disk file whatever volume name Traktor gave it', async () => {
    const nml = await traktor('Macintosh HD', '/:Users/:me/:Music/:', 'a.mp3')
    expect(await usedByDjLibrary('/Users/me/Music/a.mp3', { ...OFF, traktor: nml })).toBe(true)
  })

  // A duplicate replace asks once per removed copy. Reading the Engine database and the
  // whole collection.nml again for every copy, and deriving the rekordbox key again (a
  // 256000-round PBKDF2) on every open, made a review of hundreds of copies crawl.
  it('reads each library once for a whole run of files', async () => {
    const dir = await engine('../../music/a.mp3')
    const nml = await traktor('M', '/:Music/:', 'a.mp3')
    const collection = await rekordbox('/Volumes/M/a.mp3')
    const used = djLibraryFileUse({ ...OFF, rekordbox: collection, engine: dir, traktor: nml })
    reads.length = 0
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')

    for (const name of ['b.mp3', 'c.mp3', 'd.mp3'])
      expect(await used(`/Volumes/M/${name}`)).toBe(false)
    expect(await used('/Volumes/M/a.mp3')).toBe(true)

    expect(reads.filter((p) => p.endsWith('m.db'))).toHaveLength(1)
    expect(reads.filter((p) => p === nml)).toHaveLength(1)
    for (const call of open.mock.calls)
      expect(call).toEqual([collection, { readonly: true, key: expect.stringMatching(/^x'/) }])
    open.mockRestore()
  })

  it('looks in rekordbox, then Engine DJ, then Traktor, and stops at the first that has the file', async () => {
    const dir = await engine('../../music/a.mp3')
    const file = join(dir, '..', '..', 'music', 'a.mp3')
    const collection = await rekordbox(file)
    const nml = await traktor(
      'Macintosh HD',
      `/:${dirname(file).split('/').filter(Boolean).join('/:')}/:`,
      'a.mp3',
    )
    for (const one of [{ rekordbox: collection }, { engine: dir }, { traktor: nml }])
      expect(await usedByDjLibrary(file, { ...OFF, ...one })).toBe(true)

    reads.length = 0
    expect(
      await usedByDjLibrary(file, { ...OFF, rekordbox: collection, engine: dir, traktor: nml }),
    ).toBe(true)
    expect(reads.filter((p) => p.endsWith('m.db') || p === nml)).toEqual([])

    reads.length = 0
    expect(await usedByDjLibrary(file, { ...OFF, engine: dir, traktor: nml })).toBe(true)
    expect(reads.filter((p) => p.endsWith('m.db') || p === nml)).toEqual([
      join(dir, 'Database2', 'm.db'),
    ])
  })

  it('throws on an unreadable rekordbox before it looks in Engine DJ or Traktor', async () => {
    const junk = join(root, 'junk-first.db')
    await writeFile(junk, 'not a database')
    const dir = await engine('../../music/a.mp3')
    const nml = await traktor('M', '/:Music/:', 'a.mp3')
    reads.length = 0
    await expect(
      usedByDjLibrary(join(dir, '..', '..', 'music', 'a.mp3'), {
        rekordbox: junk,
        engine: dir,
        traktor: nml,
        serato: [],
        virtualdj: [],
      }),
    ).rejects.toThrow('rekordbox collection unreadable')
    expect(reads.filter((p) => p.endsWith('m.db') || p === nml)).toEqual([])
  })

  // Music hands Surco the volume path while a library may have imported the same file
  // through the ~/Music/Music link, or the other way round: a miss either way trashed a
  // file the library still plays.
  describe('the same file spelled another way', () => {
    const home = '/Users/v/Music/Music'
    const options = {
      homeMusicDir: home,
      realPath: (p: string) => (p === home ? '/Volumes/Public/Music' : p),
    }
    const onVolume = '/Volumes/Public/Music/T/Café.mp3'
    const throughLink = `${home}/T/Café.mp3`

    it.each([
      ['through the link', throughLink, onVolume],
      ['on the volume', onVolume, throughLink],
    ])('finds a rekordbox row stored %s', async (_, stored, asked) => {
      const collection = await rekordbox(stored)
      expect(await usedByDjLibrary(asked, { ...OFF, rekordbox: collection }, options)).toBe(true)
    })

    it.each([
      ['through the link', throughLink, onVolume],
      ['on the volume', onVolume, throughLink],
    ])('finds an Engine DJ row stored %s', async (_, stored, asked) => {
      const dir = await engine(stored)
      expect(await usedByDjLibrary(asked, { ...OFF, engine: dir }, options)).toBe(true)
    })

    it('finds a Traktor entry imported through the link from the boot disk', async () => {
      const nml = await traktor('Macintosh HD', '/:Users/:v/:Music/:Music/:T/:', 'Café.mp3')
      expect(await usedByDjLibrary(onVolume, { ...OFF, traktor: nml }, options)).toBe(true)
    })

    it('finds a Traktor entry on the volume when asked through the link', async () => {
      const nml = await traktor('Public', '/:Music/:T/:', 'Café.mp3')
      expect(await usedByDjLibrary(throughLink, { ...OFF, traktor: nml }, options)).toBe(true)
    })

    it('finds each library’s row stored decomposed, as the NAS keeps names', async () => {
      const nfd = onVolume.normalize('NFD')
      const collection = await rekordbox(nfd)
      const dir = await engine(nfd)
      const nml = await traktor('Public', '/:Music/:T/:', 'Café.mp3'.normalize('NFD'))
      for (const libraries of [
        { ...OFF, rekordbox: collection },
        { ...OFF, engine: dir },
        { ...OFF, traktor: nml },
      ])
        expect(await usedByDjLibrary(onVolume, libraries, options)).toBe(true)
    })

    it('finds a Traktor entry whose case differs, as macOS and Windows disks ignore it', async () => {
      const nml = await traktor('Public', '/:music/:t/:', 'café.MP3')
      expect(await usedByDjLibrary(onVolume, { ...OFF, traktor: nml }, options)).toBe(true)
    })
  })

  // A library that cannot be read may still use the file.
  it('throws when a library with its sync on cannot be read', async () => {
    const junk = join(root, 'junk.db')
    await writeFile(junk, 'not a database')
    await expect(usedByDjLibrary('/a.mp3', { ...OFF, rekordbox: junk })).rejects.toThrow()
    await expect(
      usedByDjLibrary('/a.mp3', { ...OFF, traktor: join(root, 'missing.nml') }),
    ).rejects.toThrow()
    await expect(
      usedByDjLibrary('/a.mp3', { ...OFF, engine: join(root, 'no-engine') }),
    ).rejects.toThrow()
  })
})

describe('libraryCopyInfo', () => {
  async function richRekordbox(): Promise<string> {
    const path = join(root, `rich-${Math.random().toString(36).slice(2)}.db`)
    const db = new Database(path)
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(`key='${REKORDBOX_KEY}'`)
    db.exec(`CREATE TABLE djmdContent (
      ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255), FileNameL VARCHAR(255),
      FileType INTEGER, FileSize INTEGER, rb_local_deleted TINYINT(1) DEFAULT 0
    )`)
    db.exec(
      `CREATE TABLE djmdCue (ID VARCHAR(255) PRIMARY KEY, ContentID VARCHAR(255), rb_local_deleted TINYINT(1))`,
    )
    db.exec(
      `CREATE TABLE djmdSongPlaylist (ID VARCHAR(255) PRIMARY KEY, PlaylistID VARCHAR(255), ContentID VARCHAR(255), rb_local_deleted TINYINT(1))`,
    )
    db.prepare(
      `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize) VALUES ('1', '/m/a.aiff', 'a.aiff', 12, 10)`,
    ).run()
    const cue = db.prepare(`INSERT INTO djmdCue VALUES (?, '1', ?)`)
    cue.run('c1', 0)
    cue.run('c2', null)
    cue.run('c3', 1)
    const entry = db.prepare(`INSERT INTO djmdSongPlaylist VALUES (?, ?, '1', ?)`)
    entry.run('e1', 'p1', 0)
    entry.run('e2', 'p1', 0)
    entry.run('e3', 'p2', 0)
    entry.run('e4', 'p3', 1)
    db.close()
    return path
  }

  it('counts the live cues and playlists of each copy rekordbox has', async () => {
    const collection = await richRekordbox()
    expect(
      await libraryCopyInfo(['/m/a.aiff', '/m/b.aiff'], { ...OFF, rekordbox: collection }),
    ).toEqual({
      '/m/a.aiff': { rekordbox: { cues: 2, playlists: 2 } },
      '/m/b.aiff': { rekordbox: null },
    })
  })

  it('counts the lists of each copy an Engine DJ library has', async () => {
    const dir = await engine('../../music/a.mp3')
    const require = createRequire(import.meta.url)
    const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
    const SQL = await initSqlJs({
      wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    })
    const dbPath = join(dir, 'Database2', 'm.db')
    const db = new SQL.Database(await readFile(dbPath))
    db.run('CREATE TABLE Information (uuid TEXT)')
    db.run("INSERT INTO Information VALUES ('mine')")
    db.run(
      'CREATE TABLE PlaylistEntity (id INTEGER PRIMARY KEY, listId INTEGER, trackId INTEGER, databaseUuid TEXT)',
    )
    db.run(
      "INSERT INTO PlaylistEntity VALUES (1, 7, 1, 'mine'), (2, 8, 1, 'mine'), (3, 8, 2, 'mine'), (4, 9, 1, 'other')",
    )
    await writeFile(dbPath, db.export())
    const file = join(dir, '..', '..', 'music', 'a.mp3')
    expect(await libraryCopyInfo([file, `${file}.flac`], { ...OFF, engine: dir })).toEqual({
      [file]: { engine: { playlists: 2 } },
      [`${file}.flac`]: { engine: null },
    })
  })

  it('counts the cues, without the beatgrid, and the playlists of each copy Traktor has', async () => {
    const path = join(root, `info-${Math.random().toString(36).slice(2)}.nml`)
    await writeFile(
      path,
      `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="/:Music/:" FILE="a.mp3" VOLUME="M"></LOCATION>` +
        `<CUE_V2 NAME="AutoGrid" TYPE="4" START="0"></CUE_V2><CUE_V2 NAME="Drop" TYPE="0" START="9"></CUE_V2><CUE_V2 NAME="L" TYPE="5" START="20"></CUE_V2></ENTRY></COLLECTION>` +
        `<PLAYLISTS><PLAYLIST ENTRIES="1" UUID="a"><ENTRY><PRIMARYKEY TYPE="TRACK" KEY="M/:Music/:a.mp3"></PRIMARYKEY></ENTRY></PLAYLIST>` +
        `<PLAYLIST ENTRIES="1" UUID="b"><ENTRY><PRIMARYKEY TYPE="TRACK" KEY="M/:Music/:z.mp3"></PRIMARYKEY></ENTRY></PLAYLIST></PLAYLISTS></NML>`,
    )
    expect(
      await libraryCopyInfo(['/Volumes/M/Music/a.mp3', '/Volumes/M/Music/b.mp3'], {
        ...OFF,
        traktor: path,
      }),
    ).toEqual({
      '/Volumes/M/Music/a.mp3': { traktor: { cues: 2, playlists: 1 } },
      '/Volumes/M/Music/b.mp3': { traktor: null },
    })
  })

  // The duplicate detail says how much work a copy carries in VirtualDJ, so the DJ keeps
  // the one with the hot cues. Only pads 1 to 8 are hot cues; loops, the beatgrid and the
  // automatic markers VirtualDJ keeps beside them are not work anyone did.
  it('counts the hot cues on pads 1 to 8 and the playlists of each copy VirtualDJ has', async () => {
    const dir = await mkdtemp(join(root, 'vdj-info-'))
    const pois = [
      '<Poi Pos="1.0" Num="1" Type="cue" />',
      '<Poi Pos="2.0" Num="8" Type="cue" />',
      '<Poi Pos="3.0" Num="9" Type="cue" />',
      '<Poi Pos="4.0" Num="0" Type="cue" />',
      '<Poi Pos="5.0" Type="cue" />',
      '<Poi Pos="6.0" Num="2" Type="loop" Size="4.0" />',
      '<Poi Pos="7.0" Num="3" Type="remix" />',
      '<Poi Pos="0.5" Type="beatgrid" />',
    ]
    await writeFile(
      join(dir, 'database.xml'),
      `<VirtualDJ_Database Version="2026">\r\n<Song FilePath="/Volumes/M/Music/a.mp3">\r\n${pois.join('\r\n')}\r\n</Song>\r\n<Song FilePath="/Volumes/M/Music/b.mp3" />\r\n</VirtualDJ_Database>\r\n`,
    )
    await mkdir(join(dir, 'MyLists'))
    const list = async (name: string, paths: string[]) =>
      writeFile(
        join(dir, 'MyLists', `${name}.vdjfolder`),
        `<VirtualFolder>\r\n${paths.map((p, i) => `<song path="${p}" idx="${i}" />`).join('\r\n')}\r\n</VirtualFolder>`,
      )
    await list('Friday', ['/Volumes/M/Music/a.mp3'])
    await list('Gigs', ['/Volumes/M/Music/b.mp3', '/Volumes/M/Music/a.mp3'])
    await list('Other', ['/Volumes/M/Music/b.mp3'])

    expect(
      await libraryCopyInfo(['/Volumes/M/Music/a.mp3', '/Volumes/M/Music/b.mp3', '/m/c.mp3'], {
        ...OFF,
        virtualdj: [{ dir, root: '/' }],
      }),
    ).toEqual({
      '/Volumes/M/Music/a.mp3': { virtualdj: { cues: 2, playlists: 2 } },
      '/Volumes/M/Music/b.mp3': { virtualdj: { cues: 0, playlists: 2 } },
      '/m/c.mp3': { virtualdj: null },
    })
  })

  // A removed copy takes its Serato crates with it, so the detail counts them per copy.
  it('tells the duplicate detail which copies Serato lists and in how many crates', async () => {
    const home = await mkdtemp(join(root, 'serato-info-'))
    const dir = join(home, 'Music', '_Serato_')
    await mkdir(join(dir, 'Subcrates'), { recursive: true })
    await writeFile(
      join(dir, 'database V2'),
      concat([
        frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database')),
        track({ pfil: 'Volumes/M/Music/a.mp3' }),
        track({ pfil: 'Volumes/M/Music/b.mp3' }),
      ]),
    )
    const roots = seratoLibraryRoots(home, [])
    await writeFile(crateFileOf(roots[0], 'Friday'), crateBytes(['Volumes/M/Music/a.mp3']))
    await writeFile(
      crateFileOf(roots[0], 'Gigs'),
      crateBytes(['Volumes/M/Music/b.mp3', 'Volumes/M/Music/a.mp3']),
    )

    expect(
      await libraryCopyInfo(['/Volumes/M/Music/a.mp3', '/Volumes/M/Music/b.mp3', '/m/c.mp3'], {
        ...OFF,
        serato: roots,
      }),
    ).toEqual({
      '/Volumes/M/Music/a.mp3': { serato: { playlists: 2 } },
      '/Volumes/M/Music/b.mp3': { serato: { playlists: 1 } },
      '/m/c.mp3': { serato: null },
    })
  })

  // The detail only shows what it could read; a locked library just stays out of it.
  it('leaves out a library it cannot read and keeps the others', async () => {
    const collection = await richRekordbox()
    expect(
      await libraryCopyInfo(['/m/a.aiff'], {
        ...OFF,
        rekordbox: collection,
        traktor: join(root, 'missing.nml'),
        engine: join(root, 'no-engine'),
      }),
    ).toEqual({ '/m/a.aiff': { rekordbox: { cues: 2, playlists: 2 } } })
  })

  // rekordbox may be running while the detail is open; a reader must never write.
  it('opens rekordbox read-only', async () => {
    const collection = await richRekordbox()
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    await libraryCopyInfo(['/m/a.aiff'], { ...OFF, rekordbox: collection })
    expect(open).toHaveBeenCalledWith(collection, expect.objectContaining({ readonly: true }))
    expect(open.mock.results[0].value?.readonly).toBe(true)
    open.mockRestore()
  })
})

// A flow applied in one program reaches the same file in the others: each program names
// the track its own way, so the cue editor needs every library's id for the one file.
describe('libraryTracksOf', () => {
  it('names the track each library holds for the file', async () => {
    const collection = await rekordbox('/Volumes/M/Music/a.mp3')
    const dir = await engine('../Music/other.mp3', '/Volumes/M/Music/a.mp3')
    const nml = await traktor('M', '/:Music/:', 'a.mp3')
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        rekordbox: collection,
        engine: dir,
        traktor: nml,
        serato: [],
        virtualdj: [],
      }),
    ).toEqual({ rekordbox: '1', engine: 'engine:2', traktor: 'traktor:M/:Music/:a.mp3' })
  })

  it('leaves out a library that does not have the file', async () => {
    const collection = await rekordbox('/Volumes/M/Music/a.mp3')
    const nml = await traktor('M', '/:Music/:', 'b.mp3')
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        ...OFF,
        rekordbox: collection,
        traktor: nml,
      }),
    ).toEqual({ rekordbox: '1' })
  })

  // Two rows for one file leave no way to tell which one the DJ plays, so neither is touched.
  it('leaves out a library that holds the file twice', async () => {
    const dir = await engine('/Volumes/M/Music/a.mp3', '/Volumes/M/Music/a.mp3')
    expect(await libraryTracksOf('/Volumes/M/Music/a.mp3', { ...OFF, engine: dir })).toEqual({})
  })

  it('leaves out a library it cannot read and keeps the others', async () => {
    const collection = await rekordbox('/Volumes/M/Music/a.mp3')
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        rekordbox: collection,
        engine: join(root, 'no-engine'),
        traktor: join(root, 'missing.nml'),
        serato: [],
        virtualdj: [],
      }),
    ).toEqual({ rekordbox: '1' })
  })
})

// Marking new tracks drops a track its program no longer has, so only a library that was
// read can say a track is gone: one that is not set or cannot be read must throw.
describe('libraryTracksIn', () => {
  it('names the track the program holds for each file, and leaves out the files it lacks', async () => {
    const dir = await engine('/Volumes/M/Music/a.mp3', '/Volumes/M/Music/b.mp3')
    expect(
      await libraryTracksIn('engine', { ...OFF, engine: dir }, [
        '/Volumes/M/Music/a.mp3',
        '/Volumes/M/Music/b.mp3',
        '/Volumes/M/Music/c.mp3',
      ]),
    ).toEqual({
      found: new Map([
        ['/Volumes/M/Music/a.mp3', 'engine:1'],
        ['/Volumes/M/Music/b.mp3', 'engine:2'],
      ]),
      ambiguous: new Set(),
    })
  })

  it('reads the library once for every file, so a long waiting list does not load the main process once per track', async () => {
    const dir = await engine('/Volumes/M/Music/a.mp3', '/Volumes/M/Music/b.mp3')
    reads.length = 0
    await libraryTracksIn('engine', { ...OFF, engine: dir }, [
      '/Volumes/M/Music/a.mp3',
      '/Volumes/M/Music/b.mp3',
    ])
    expect(reads.filter((p) => p.endsWith('m.db'))).toHaveLength(1)
  })

  // A transfer looks up thousands of new tracks at once, and resolving each file's real path
  // in one go held Surco still: the rest of the app gets turns while they are looked up.
  it('lets the rest of the app run while it looks up a long run of files', async () => {
    const paths = Array.from({ length: 3000 }, (_, i) => `/Volumes/M/Music/new ${i}.mp3`)
    const dir = await engine(paths[0], ...paths.slice(1))
    let turns = 0
    let waiting = true
    const tick = (): void => {
      turns++
      if (waiting) setImmediate(tick)
    }
    setImmediate(tick)
    const seen: number[] = []
    await libraryTracksIn('engine', { ...OFF, engine: dir }, paths, {
      realPath: (p) => {
        seen.push(turns)
        return p
      },
    })
    waiting = false
    expect(seen.at(-1)).toBeGreaterThan(seen[0] + 1)
  })

  it('reads only the program asked for, so marking a track in one program does not read the other four', async () => {
    const collection = await rekordbox('/Volumes/M/Music/a.mp3')
    const nml = await traktor('M', '/:Music/:', 'a.mp3')
    expect(
      await libraryTracksIn('traktor', { ...OFF, rekordbox: collection, traktor: nml }, [
        '/Volumes/M/Music/a.mp3',
      ]),
    ).toEqual({
      found: new Map([['/Volumes/M/Music/a.mp3', 'traktor:M/:Music/:a.mp3']]),
      ambiguous: new Set(),
    })
  })

  it('tells a file the library holds twice from one it lacks, so marking waits for the DJ to sort the rows rather than dropping the track', async () => {
    const a = '/Volumes/M/Music/a.mp3'
    const twice = await rekordbox(a, a)
    expect(await libraryTracksIn('rekordbox', { ...OFF, rekordbox: twice }, [a])).toEqual({
      found: new Map(),
      ambiguous: new Set([a]),
    })
    const dir = await engine(a, a)
    expect(await libraryTracksIn('engine', { ...OFF, engine: dir }, [a])).toEqual({
      found: new Map(),
      ambiguous: new Set([a]),
    })
    const nml = join(root, `collection-twice-${Math.random().toString(36).slice(2)}.nml`)
    const entry =
      '<ENTRY TITLE="X"><LOCATION DIR="/:Music/:" FILE="a.mp3" VOLUME="M"></LOCATION></ENTRY>'
    await writeFile(nml, `<NML><COLLECTION ENTRIES="2">${entry}${entry}</COLLECTION></NML>`)
    expect(await libraryTracksIn('traktor', { ...OFF, traktor: nml }, [a])).toEqual({
      found: new Map(),
      ambiguous: new Set([a]),
    })
  })

  it('throws when the program has no library set, so the tracks waiting there are not taken as gone', async () => {
    await expect(libraryTracksIn('traktor', OFF, ['/Volumes/M/Music/a.mp3'])).rejects.toThrow()
  })

  it('throws when the library cannot be read, as an Engine disk unplugged or a Traktor collection not found', async () => {
    await expect(
      libraryTracksIn('engine', { ...OFF, engine: join(root, 'no-engine') }, ['/m/a.mp3']),
    ).rejects.toThrow()
    await expect(
      libraryTracksIn('traktor', { ...OFF, traktor: join(root, 'missing.nml') }, ['/m/a.mp3']),
    ).rejects.toThrow()
    const junk = join(root, 'junk-tracks.db')
    await writeFile(junk, 'not a database')
    await expect(
      libraryTracksIn('rekordbox', { ...OFF, rekordbox: junk }, ['/m/a.mp3']),
    ).rejects.toThrow()
  })

  it('throws when a Serato database cannot be read, so a track Serato may hold is not dropped', async () => {
    const home = await mkdtemp(join(root, 'serato-tracks-unreadable-'))
    await mkdir(join(home, 'Music', '_Serato_', 'database V2'), { recursive: true })
    await expect(
      libraryTracksIn('serato', { ...OFF, serato: seratoLibraryRoots(home, []) }, ['/m/a.mp3']),
    ).rejects.toThrow()
  })
})

// One read that fails (the collection thread busy, a drive that blinked) answered unreadable
// for every later file the finder was asked about, for its whole life: the next file reads
// the library again.
describe('djLibraryFileUse after a failed read', () => {
  it.each(['serato', 'virtualdj'] as const)('reads %s again for the next file', async (program) => {
    const read = program === 'serato' ? 'readSerato' : 'readVirtualdj'
    const spy = vi
      .spyOn(worker, read)
      .mockRejectedValueOnce(new Error('collection thread gone'))
      .mockResolvedValue(['/Volumes/M/Music/a.mp3'] as never)
    try {
      const holds = djLibraryFileUse({ ...OFF, [program]: [{ dir: '/x', root: '/' }] })
      await expect(holds('/Volumes/M/Music/a.mp3')).rejects.toThrow()
      expect(await holds('/Volumes/M/Music/a.mp3')).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('libraryTracksOf in Serato', () => {
  const seratoDatabase = (files: string[]) =>
    concat([
      frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database')),
      ...files.map((pfil) => track({ pfil })),
    ])

  async function serato(files: string[]): Promise<SeratoLibraryRoot[]> {
    const home = await mkdtemp(join(root, 'serato-home-'))
    await mkdir(join(home, 'Music', '_Serato_'), { recursive: true })
    await writeFile(join(home, 'Music', '_Serato_', 'database V2'), seratoDatabase(files))
    return seratoLibraryRoots(home, [])
  }

  it('names the file Serato lists in its database, as Serato spells it', async () => {
    const collection = await rekordbox('/Volumes/M/Music/a.mp3')
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        ...OFF,
        rekordbox: collection,
        serato: await serato(['Volumes/M/Music/b.mp3', 'Volumes/M/Music/a.mp3']),
      }),
    ).toEqual({ rekordbox: '1', serato: 'serato:/Volumes/M/Music/a.mp3' })
  })

  it('finds the file Serato listed through the music folder link', async () => {
    const home = '/Users/v/Music/Music'
    const options = {
      homeMusicDir: home,
      realPath: (p: string) => (p === home ? '/Volumes/Public/Music' : p),
    }
    expect(
      await libraryTracksOf(
        '/Volumes/Public/Music/T/Café.mp3',
        { ...OFF, serato: await serato(['Users/v/Music/Music/T/Cafe\u0301.mp3']) },
        options,
      ),
    ).toEqual({ serato: 'serato:/Users/v/Music/Music/T/Cafe\u0301.mp3' })
  })

  it('finds the file when Surco spells the accent decomposed and Serato composed', async () => {
    expect(
      await libraryTracksOf('/Volumes/M/Music/Cafe\u0301.mp3', {
        ...OFF,
        serato: await serato(['Volumes/M/Music/Café.mp3']),
      }),
    ).toEqual({ serato: 'serato:/Volumes/M/Music/Café.mp3' })
  })

  it('leaves Serato out when it lacks the file', async () => {
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        ...OFF,
        serato: await serato(['Volumes/M/Music/b.mp3']),
      }),
    ).toEqual({})
  })

  it('names the file once when Serato lists it twice, since both rows are the one file', async () => {
    expect(
      await libraryTracksOf('/Volumes/M/Music/a.mp3', {
        ...OFF,
        serato: await serato(['Volumes/M/Music/a.mp3', 'Volumes/M/Music/a.mp3']),
      }),
    ).toEqual({ serato: 'serato:/Volumes/M/Music/a.mp3' })
  })

  it('names the file once when the home library and a drive library both list it', async () => {
    const home = await mkdtemp(join(root, 'serato-both-'))
    const drive = join(home, 'Volumes', 'Gigs')
    await mkdir(join(home, 'Music', '_Serato_'), { recursive: true })
    await mkdir(join(drive, '_Serato_'), { recursive: true })
    const file = join(drive, 'Tracks', 'gig.flac')
    await writeFile(join(home, 'Music', '_Serato_', 'database V2'), seratoDatabase([file.slice(1)]))
    await writeFile(join(drive, '_Serato_', 'database V2'), seratoDatabase(['Tracks/gig.flac']))
    expect(
      await libraryTracksOf(file, { ...OFF, serato: seratoLibraryRoots(home, [drive]) }),
    ).toEqual({ serato: `serato:${file}` })
  })

  it('finds the file a drive library lists relative to the drive', async () => {
    const drive = await mkdtemp(join(root, 'serato-drive-'))
    await mkdir(join(drive, '_Serato_'), { recursive: true })
    await writeFile(
      join(drive, '_Serato_', 'database V2'),
      seratoDatabase(['Tracks/other.flac', 'Tracks/gig.flac']),
    )
    const file = join(drive, 'Tracks', 'gig.flac')
    expect(
      await libraryTracksOf(file, {
        ...OFF,
        serato: [{ dir: join(drive, '_Serato_'), root: drive }],
      }),
    ).toEqual({ serato: `serato:${file}` })
  })

  it('resolves only the rows with the same file name, so a big library on a NAS stays quick', async () => {
    const others = Array.from({ length: 50 }, (_, i) => `Volumes/M/Music/other ${i}.mp3`)
    const roots = await serato([...others, 'Volumes/M/Music/A.mp3'])
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return p
    }
    expect(
      await libraryTracksOf(
        '/Volumes/M/Music/a.mp3',
        { ...OFF, serato: roots },
        { realPath, homeMusicDir: '/Users/v/Music/Music' },
      ),
    ).toEqual({ serato: 'serato:/Volumes/M/Music/A.mp3' })
    expect(resolved.filter((p) => p.includes('other'))).toEqual([])
    expect(resolved).toContain('/Volumes/M/Music/A.mp3')
  })

  it('counts a file Serato lists as used, so Surco never trashes a track a crate still plays', async () => {
    const roots = await serato(['Volumes/M/Music/b.mp3', 'Volumes/M/Music/a.mp3'])
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, serato: roots })).toBe(true)
    expect(await usedByDjLibrary('/Volumes/M/Music/c.mp3', { ...OFF, serato: roots })).toBe(false)
  })

  it('counts it the same way for each file of a run', async () => {
    const used = djLibraryFileUse({
      ...OFF,
      serato: await serato(['Volumes/M/Music/a.mp3']),
    })
    expect(await used('/Volumes/M/Music/a.mp3')).toBe(true)
    expect(await used('/Volumes/M/Music/b.mp3')).toBe(false)
  })

  it('refuses to say a file is unused while a Serato database is cut short or unreadable, so it is kept', async () => {
    const [cut] = await serato(['Volumes/M/Music/b.mp3', 'Volumes/M/Music/a.mp3'])
    const bytes = await readFile(join(cut.dir, 'database V2'))
    await writeFile(join(cut.dir, 'database V2'), bytes.subarray(0, bytes.length - 3))
    await expect(
      usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, serato: [cut] }),
    ).rejects.toThrow()
    const home = await mkdtemp(join(root, 'serato-unreadable-'))
    await mkdir(join(home, 'Music', '_Serato_', 'database V2'), { recursive: true })
    await expect(
      usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, serato: seratoLibraryRoots(home, []) }),
    ).rejects.toThrow()
  })

  it('reads a Serato folder with no database as a library without the file', async () => {
    const home = await mkdtemp(join(root, 'serato-empty-'))
    await mkdir(join(home, 'Music', '_Serato_'), { recursive: true })
    expect(
      await usedByDjLibrary('/Volumes/M/Music/a.mp3', {
        ...OFF,
        serato: seratoLibraryRoots(home, []),
      }),
    ).toBe(false)
  })

  it('resolves only the Serato rows with the same file name when counting use', async () => {
    const others = Array.from({ length: 50 }, (_, i) => `Volumes/M/Music/other ${i}.mp3`)
    const roots = await serato([...others, 'Volumes/M/Music/A.mp3'])
    const resolved: string[] = []
    const realPath = (p: string) => {
      resolved.push(p)
      return p
    }
    expect(
      await usedByDjLibrary(
        '/Volumes/M/Music/a.mp3',
        { ...OFF, serato: roots },
        { realPath, homeMusicDir: '/Users/v/Music/Music' },
      ),
    ).toBe(true)
    expect(resolved.filter((p) => p.includes('other'))).toEqual([])
  })
})

describe('VirtualDJ', () => {
  async function virtualdj(
    songs: string[],
    lists: Record<string, string[]> = {},
  ): Promise<{ dir: string; root: string }[]> {
    const dir = await mkdtemp(join(root, 'vdj-'))
    await writeFile(
      join(dir, 'database.xml'),
      `<VirtualDJ_Database Version="2026">\r\n${songs.map((p) => `<Song FilePath="${p}" />\r\n`).join('')}</VirtualDJ_Database>\r\n`,
    )
    await mkdir(join(dir, 'MyLists'))
    for (const [name, paths] of Object.entries(lists))
      await writeFile(
        join(dir, 'MyLists', `${name}.vdjfolder`),
        `<VirtualFolder>\r\n${paths.map((p, i) => `<song path="${p}" idx="${i}" />`).join('\r\n')}\r\n</VirtualFolder>`,
      )
    return [{ dir, root: '/' }]
  }

  async function drive(songs: string[]): Promise<{ dir: string; root: string }> {
    const volume = await mkdtemp(join(root, 'vdj-drive-'))
    const dir = join(volume, 'VirtualDJ')
    await mkdir(dir)
    await writeFile(
      join(dir, 'database.xml'),
      `<VirtualDJ_Database Version="2026">\r\n${songs.map((p) => `<Song FilePath="${p}" />\r\n`).join('')}</VirtualDJ_Database>\r\n`,
    )
    return { dir, root: volume }
  }

  it("counts a drive file as used when Settings points VirtualDJ at that drive's folder", async () => {
    const volumes = await mkdtemp(join(root, 'vdj-volumes-'))
    const dir = join(volumes, 'Public', 'VirtualDJ')
    await mkdir(dir, { recursive: true })
    await writeFile(
      join(dir, 'database.xml'),
      '<VirtualDJ_Database Version="2026">\r\n<Song FilePath="D:/Musica/a.flac" />\r\n</VirtualDJ_Database>\r\n',
    )
    const roots = virtualdjLibraryRoots(dir, volumes)
    const file = join(volumes, 'Public', 'Musica', 'a.flac')
    expect(await usedByDjLibrary(file, { ...OFF, virtualdj: roots })).toBe(true)
  })

  it("counts a file only a drive's own VirtualDJ database has as used", async () => {
    const home = await virtualdj(['/Music/a.mp3'])
    const public_ = await drive(['D:/Musica/It&apos;s.flac'])
    const roots = [...home, public_]
    const file = join(public_.root, 'Musica', "It's.flac")
    expect(await usedByDjLibrary(file, { ...OFF, virtualdj: roots })).toBe(true)
    expect(await usedByDjLibrary(file, { ...OFF, virtualdj: home })).toBe(false)
  })

  it('gives a drive track the id of its file on that drive, so the editor writes its cues there', async () => {
    const public_ = await drive(['D:/Musica/x.flac'])
    const file = join(public_.root, 'Musica', 'x.flac')
    expect(
      await libraryTracksOf(file, { ...OFF, virtualdj: [...(await virtualdj([])), public_] }),
    ).toEqual({ virtualdj: `virtualdj:${file}` })
  })

  it('counts a file VirtualDJ has as used, so Surco never trashes a track VirtualDJ still plays', async () => {
    const dir = await virtualdj(['/Volumes/M/Music/b.mp3', '/Volumes/M/Music/a.mp3'])
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: dir })).toBe(true)
    expect(await usedByDjLibrary('/Volumes/M/Music/c.mp3', { ...OFF, virtualdj: dir })).toBe(false)
  })

  it('counts a file only a list names as used too, since the list still plays it', async () => {
    const dir = await virtualdj([], { Friday: ['/Volumes/M/Music/a.mp3'] })
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: dir })).toBe(true)
  })

  it('counts a file only a list inside a folder names as used', async () => {
    const roots = await virtualdj([], { Gigs: [] })
    const [{ dir }] = roots
    await mkdir(join(dir, 'MyLists', 'Gigs.subfolders'))
    await writeFile(
      join(dir, 'MyLists', 'Gigs.subfolders', 'Friday.vdjfolder'),
      '<VirtualFolder>\r\n<song path="/Volumes/M/Music/a.mp3" idx="0" />\r\n</VirtualFolder>',
    )
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: roots })).toBe(true)
  })

  it('matches the file spelled another way, as for the other programs', async () => {
    const dir = await virtualdj(['/Volumes/M/Music/Cafe\u0301.MP3'])
    expect(await usedByDjLibrary('/Volumes/M/Music/Café.mp3', { ...OFF, virtualdj: dir })).toBe(
      true,
    )
  })

  it('refuses to say a file is unused while the VirtualDJ database cannot be read, so it is kept', async () => {
    const dir = await mkdtemp(join(root, 'vdj-unreadable-'))
    await mkdir(join(dir, 'database.xml'))
    await expect(
      usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: [{ dir, root: '/' }] }),
    ).rejects.toThrow()
  })

  it('asks nothing of VirtualDJ while it has no folder', async () => {
    expect(await usedByDjLibrary('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: [] })).toBe(false)
  })

  it('names the VirtualDJ song that holds the file by its own path, for the cue editor', async () => {
    const dir = await virtualdj(['/Volumes/M/Music/b.mp3', '/Volumes/M/Music/A.mp3'])
    expect(await libraryTracksOf('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: dir })).toEqual({
      virtualdj: 'virtualdj:/Volumes/M/Music/A.mp3',
    })
  })

  it('names the VirtualDJ twin of a file whose name VirtualDJ spells in another Unicode form, so a flow reaches it', async () => {
    const dir = await virtualdj(['/Volumes/M/Music/Cafe\u0301.mp3'])
    expect(await libraryTracksOf('/Volumes/M/Music/Café.mp3', { ...OFF, virtualdj: dir })).toEqual({
      virtualdj: 'virtualdj:/Volumes/M/Music/Cafe\u0301.mp3',
    })
  })

  it('names no VirtualDJ track for a file only a list names, since there is no song to give cues to', async () => {
    const dir = await virtualdj([], { Friday: ['/Volumes/M/Music/a.mp3'] })
    expect(await libraryTracksOf('/Volumes/M/Music/a.mp3', { ...OFF, virtualdj: dir })).toEqual({})
  })
})

describe('libraryGenresOf', () => {
  const PATH = '/Volumes/M/Música/a.mp3'

  async function rekordboxWithGenre(folderPath: string, genre: string): Promise<string> {
    const path = await rekordbox(folderPath)
    const db = new Database(path)
    db.pragma(`cipher='sqlcipher'`)
    db.pragma('legacy=4')
    db.pragma(`key='${REKORDBOX_KEY}'`)
    db.exec('ALTER TABLE djmdContent ADD COLUMN GenreID VARCHAR(255)')
    db.exec('CREATE TABLE djmdGenre (ID VARCHAR(255) PRIMARY KEY, Name VARCHAR(255))')
    db.prepare('INSERT INTO djmdGenre (ID, Name) VALUES (?, ?)').run('7', genre)
    db.exec("UPDATE djmdContent SET GenreID = '7'")
    db.close()
    return path
  }

  async function engineWithGenre(stored: string, genre: string): Promise<string> {
    const dir = await engine(stored)
    const require = createRequire(import.meta.url)
    const buf = await readFile(require.resolve('sql.js/dist/sql-wasm.wasm'))
    const SQL = await initSqlJs({
      wasmBinary: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    })
    const db = new SQL.Database(await readFile(join(dir, 'Database2', 'm.db')))
    db.run('ALTER TABLE Track ADD COLUMN genre TEXT')
    db.run('UPDATE Track SET genre = ?', [genre])
    await writeFile(join(dir, 'Database2', 'm.db'), db.export())
    return dir
  }

  async function traktorWithGenre(file: string, genre: string): Promise<string> {
    const path = join(root, `collection-${Math.random().toString(36).slice(2)}.nml`)
    await writeFile(
      path,
      `<NML><COLLECTION ENTRIES="1"><ENTRY TITLE="X"><LOCATION DIR="/:Música/:" FILE="${file}" VOLUME="M"></LOCATION><INFO GENRE="${genre}"></INFO></ENTRY></COLLECTION></NML>`,
    )
    return path
  }

  // A damaged genre is repaired for sure only when a library kept the text the user wrote,
  // so each library's value for the file is the evidence the damage scan weighs.
  it('brings back what every library keeps for the file', async () => {
    const libraries = {
      rekordbox: await rekordboxWithGenre(PATH, 'House; Deep House'),
      engine: await engineWithGenre(PATH, 'House; Deep House'),
      traktor: await traktorWithGenre('a.mp3', 'House; Deep House'),
      virtualdj: [],
    }
    expect(await libraryGenresOf([PATH], libraries)).toEqual({
      [PATH]: [
        { source: 'rekordbox', value: 'House; Deep House' },
        { source: 'engine', value: 'House; Deep House' },
        { source: 'traktor', value: 'House; Deep House' },
      ],
    })
  })

  it('leaves out only the library it cannot read', async () => {
    const libraries = {
      ...OFF,
      engine: await engineWithGenre(PATH, 'House'),
      traktor: join(root, 'missing.nml'),
    }
    expect(await libraryGenresOf([PATH], libraries)).toEqual({
      [PATH]: [{ source: 'engine', value: 'House' }],
    })
  })

  it('finds an entry Traktor stored with a decomposed file name', async () => {
    const nfd = 'Canción.mp3'.normalize('NFD')
    const path = '/Volumes/M/Música/Canción.mp3'
    const libraries = { ...OFF, traktor: await traktorWithGenre(nfd, 'Techno') }
    expect(await libraryGenresOf([path], libraries)).toEqual({
      [path]: [{ source: 'traktor', value: 'Techno' }],
    })
  })
})
