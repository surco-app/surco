import { chmodSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as engineFile from './engineFile'
import { engineDbPath, writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { runEngineRead } from './engineReads'

const { openEngineCopy, pastTheSwap } = engineFile

vi.mock('./engineFile', async (actual) => {
  const real = await actual<typeof engineFile>()
  return { ...real, openEngineFile: vi.fn(real.openEngineFile) }
})

const platform = Object.getOwnPropertyDescriptor(process, 'platform')
const on = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value, configurable: true })

afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform)
  vi.mocked(engineFile.openEngineFile).mockClear()
})

async function library(wal = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-enginefile-'))
  writeEngineLibraryFixture(dir, {
    tracks: [{ id: 1, path: '../Music/a.mp3', title: 'A' }],
    playlists: [],
    entities: [],
    wal,
  }).close()
  return dir
}

// Windows refuses to replace m.db while a read has it open, and reading a big library takes
// seconds: every save waited for the reads, and the reads for the save.
describe('openEngineCopy', () => {
  it('lets go of the library before reading it on Windows', async () => {
    const dir = await library()
    on('win32')
    const db = openEngineCopy(engineDbPath(dir))
    expect(db?.memory).toBe(true)
    expect(db?.prepare('SELECT title FROM Track').all()).toEqual([{ title: 'A' }])
    db?.close()
    expect(runEngineRead(dir, 'collection', undefined)).toHaveLength(1)
    expect(engineFile.openEngineFile).not.toHaveBeenCalled()
  })

  // Choosing a track reads its cues and its file: copying the whole library for each made
  // walking down a list of a big one read it from the disk over and over.
  it('reads a few rows in place, without copying the library for them', async () => {
    const dir = await library()
    on('win32')
    expect(runEngineRead(dir, 'file', 'engine:1')).toMatch(/a\.mp3$/)
    expect(engineFile.openEngineFile).toHaveBeenCalledTimes(1)
  })

  // Closing a file drops the locks SQLite holds on it in the whole process, there.
  it('never opens the file by itself elsewhere', async () => {
    const dir = await library()
    on('darwin')
    expect(openEngineCopy(engineDbPath(dir))).toBeNull()
    expect(runEngineRead(dir, 'collection', undefined)).toHaveLength(1)
    expect(engineFile.openEngineFile).toHaveBeenCalledTimes(1)
  })

  // Engine leaves its journal empty beside m.db after it quits. With changes in it, only SQLite
  // can put the two together.
  it('copies beside an empty journal and leaves one with changes to SQLite', async () => {
    const file = engineDbPath(await library())
    on('win32')
    writeFileSync(`${file}-journal`, '')
    const db = openEngineCopy(file)
    expect(db?.memory).toBe(true)
    db?.close()
    writeFileSync(`${file}-journal`, 'changes')
    expect(openEngineCopy(file)).toBeNull()
  })

  it('leaves a library in WAL mode, a missing one and an empty one to the usual read', async () => {
    const wal = engineDbPath(await library(true))
    const empty = engineDbPath(await library())
    writeFileSync(empty, '')
    on('win32')
    expect(openEngineCopy(wal)).toBeNull()
    expect(openEngineCopy(empty)).toBeNull()
    expect(openEngineCopy(join(empty, '..', 'gone.db'))).toBeNull()
  })
})

describe('pastTheSwap', () => {
  const refused = (code: string) => Object.assign(new Error(code), { code })

  // A save no longer waits for every read, so one can ask for m.db right as it is replaced: the
  // list the DJ had just opened failed to load.
  it.each(['EBUSY', 'SQLITE_CANTOPEN'])(
    'opens the library once the save has put the new one in place (%s)',
    (code) => {
      on('win32')
      const open = vi.fn(() => 'rows')
      open.mockImplementationOnce(() => {
        throw refused(code)
      })
      expect(pastTheSwap(open)).toBe('rows')
      expect(open).toHaveBeenCalledTimes(2)
    },
  )

  // existsSync answers no to a file it is refused, and the DJ saw an empty library.
  it('does not take a refused library for no library', async () => {
    const dir = await library()
    on('win32')
    chmodSync(join(dir, 'Database2'), 0)
    try {
      expect(() => runEngineRead(dir, 'trackCount', undefined)).toThrow('EACCES')
    } finally {
      chmodSync(join(dir, 'Database2'), 0o755)
    }
  })

  it('gives up on a file that stays refused, and at once on any other failure', () => {
    on('win32')
    const held = vi.fn(() => {
      throw refused('EPERM')
    })
    expect(() => pastTheSwap(held)).toThrow('EPERM')
    expect(held).toHaveBeenCalledTimes(5)
    const broken = vi.fn(() => {
      throw refused('EIO')
    })
    expect(() => pastTheSwap(broken)).toThrow('EIO')
    expect(broken).toHaveBeenCalledTimes(1)
  })
})
