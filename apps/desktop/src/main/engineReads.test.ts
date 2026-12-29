import { statSync } from 'node:fs'
import { mkdtemp, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { describe, expect, it } from 'vitest'
import { engineContentId } from '../shared/engineContent'
import { readEngineTrackCues } from './engineCues'
import { openEngineDb, readEnginePlaylist, readEngineTree } from './enginePlaylists'
import { engineDbPath, writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { whileNobodyReadsEngine } from './engineReadGate'
import { type EngineReadName, emptyEngineRead, runEngineRead } from './engineReads'
import { readEngine } from './worker'
import { runWorkerJob } from './workerJobs'

async function library(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-enginereads-'))
  writeEngineLibraryFixture(dir, {
    tracks: [
      { id: 1, path: '../Music/a.mp3', title: 'A' },
      { id: 2, path: '../Music/b.mp3', title: 'B' },
    ],
    playlists: [
      { id: 7, title: 'Friday', parentListId: 0, nextListId: 8 },
      { id: 8, title: 'Warmup', parentListId: 0, nextListId: 0 },
    ],
    entities: [
      { id: 1, listId: 7, trackId: 1, nextEntityId: 2 },
      { id: 2, listId: 7, trackId: 2, nextEntityId: 0 },
      { id: 3, listId: 8, trackId: 1, nextEntityId: 0 },
    ],
  }).close()
  return dir
}

describe('runEngineRead', () => {
  it('reads the tree and a playlist as the main process did, so moving the read to a thread changes nothing the DJ sees', async () => {
    const dir = await library()
    const art = join(dir, 'art')
    const db = openEngineDb(dir)
    if (!db) throw new Error('did not open')
    const tree = readEngineTree(db)
    const playlist = readEnginePlaylist(db, dir, '7', art)
    db.close()
    expect(runEngineRead(dir, 'tree', undefined)).toEqual(tree)
    expect(runEngineRead(dir, 'playlist', { id: '7', artDir: art })).toEqual(playlist)
    expect(playlist).toHaveLength(2)
  })

  it('answers every read with plain data, since the answer has to cross from the thread to the main process', async () => {
    const dir = await library()
    const reads: [EngineReadName, unknown][] = [
      ['tree', undefined],
      ['recentCount', undefined],
      ['trackCount', undefined],
      ['playlist', { id: '7', artDir: join(dir, 'art') }],
      ['membership', [resolve(dir, '../Music/a.mp3')]],
    ]
    for (const [name, arg] of reads) {
      const answer = runEngineRead(dir, name, arg as never)
      expect(structuredClone(answer), name).toEqual(answer)
    }
  })

  it('names every list holding a file and sees a list changed after, so the kept read never hides what the DJ just did', async () => {
    const dir = await library()
    const a = resolve(dir, '../Music/a.mp3')
    const b = resolve(dir, '../Music/b.mp3')
    expect(runEngineRead(dir, 'membership', [a, b, resolve(dir, '../Music/z.mp3')])).toEqual({
      [a]: ['7', '8'],
      [b]: ['7'],
    })
    const db = new Database(engineDbPath(dir))
    db.prepare('DELETE FROM PlaylistEntity WHERE listId = 8').run()
    db.close()
    await utimes(engineDbPath(dir), new Date(), new Date(Date.now() + 5000))
    expect(runEngineRead(dir, 'membership', [a])).toEqual({ [a]: ['7'] })
  })

  it('hands the cues of a whole selection and of one track from the thread, since clearing thousands of tracks one database open at a time froze the app for minutes', async () => {
    const dir = await library()
    const ids = [engineContentId(1), engineContentId(2), engineContentId(99)]
    const db = openEngineDb(dir)
    if (!db) throw new Error('did not open')
    const one = readEngineTrackCues(db, ids[0])
    db.close()
    const live = runEngineRead(dir, 'liveCues', ids)
    expect(Object.keys(live)).toEqual(ids.slice(0, 2))
    expect(live[ids[0]]).toEqual({ cues: one?.cues, fingerprint: one?.fingerprint })
    expect(runEngineRead(dir, 'trackCues', ids[0])).toEqual(one)
    expect(runEngineRead(dir, 'trackCues', ids[2])).toBeNull()
    expect(runEngineRead(dir, 'file', ids[0])).toBe(resolve(dir, '../Music/a.mp3'))
    expect(runEngineRead(dir, 'file', ids[2])).toBeNull()
  })

  it('lists every track of the library with its title, artist and absolute path, so a pasted tracklist can be matched against the whole collection', async () => {
    const dir = await library()
    const rows = runEngineRead(dir, 'collection', undefined)
    expect(rows).toEqual([
      {
        contentId: engineContentId(2),
        path: resolve(dir, '../Music/b.mp3'),
        title: 'B',
        artist: '',
        playCount: 0,
        playsByYear: {},
        rating: '',
      },
      {
        contentId: engineContentId(1),
        path: resolve(dir, '../Music/a.mp3'),
        title: 'A',
        artist: '',
        playCount: 0,
        playsByYear: {},
        rating: '',
      },
    ])
    expect(structuredClone(rows)).toEqual(rows)
  })

  it('answers the empty read without a library, the normal case for a DJ who does not use Engine DJ', () => {
    expect(emptyEngineRead('tree')).toEqual([])
    expect(emptyEngineRead('membership')).toEqual({})
    expect(emptyEngineRead('trackCount')).toBe(0)
    expect(emptyEngineRead('collection')).toEqual([])
  })
})

describe('readEngine', () => {
  it('leaves the library closed while Windows swaps it, and reads it after', async () => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const dir = await library()
      const order: string[] = []
      const writing = whileNobodyReadsEngine(async () => {
        await new Promise((resolve) => setTimeout(resolve, 60))
        order.push('swapped')
      })
      const reading = readEngine(dir, 'trackCount', undefined).then((n) => order.push(`read ${n}`))
      await Promise.all([writing, reading])
      expect(order).toEqual(['swapped', 'read 2'])
    } finally {
      if (platform) Object.defineProperty(process, 'platform', platform)
    }
  })
})

describe('the engineRead worker job', () => {
  it('runs the read it names, so the thread and the inline fallback answer alike', async () => {
    const dir = await library()
    expect(
      await runWorkerJob({ type: 'engineRead', dir, name: 'trackCount', arg: undefined }),
    ).toBe(2)
  })
})

// Before a same-format file is copied to the output folder, main asks whether Engine lists it.
// A track Engine added since its last checkpoint is only in m.db-wal: the read opens the
// database with SQLite itself, which reads the journal as Engine does, so that track is found.
// SQLite keeps the journal's size after a checkpoint, so a non-empty journal says nothing.
describe('trackPaths', () => {
  const insert = (db: Database.Database, id: number, path: string) =>
    db
      .prepare(
        `INSERT INTO Track (id, path, filename, title, artist, length, bpm, bpmAnalyzed, rating,
          key, albumArtId, dateAdded) VALUES (?, ?, ?, ?, '', 0, 0, 0, 0, 0, NULL, 0)`,
      )
      .run(id, path, path.split('/').pop(), path)

  it('lists a track only in the journal, and nothing more once it is checkpointed', async () => {
    const dir = await library()
    const engine = new Database(engineDbPath(dir))
    try {
      engine.pragma('journal_mode = WAL')
      engine.pragma('wal_autocheckpoint = 0')
      insert(engine, 3, '../Music/only-in-wal.mp3')
      expect(runEngineRead(dir, 'trackPaths', undefined)).toContainEqual({
        path: '../Music/only-in-wal.mp3',
      })
      engine.pragma('wal_checkpoint(PASSIVE)')
      const paths = runEngineRead(dir, 'trackPaths', undefined).map((row) => row.path)
      expect(paths.sort()).toEqual(['../Music/a.mp3', '../Music/b.mp3', '../Music/only-in-wal.mp3'])
      expect(statSync(`${engineDbPath(dir)}-wal`).size).toBeGreaterThan(0)
    } finally {
      engine.close()
    }
  })

  // Read as listing nothing, an Engine library that cannot be opened made a file Engine plays
  // look loose: it is a library that cannot be checked.
  it('refuses to answer for a library it cannot open', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-engine-gone-'))
    expect(() => runEngineRead(dir, 'trackPaths', undefined)).toThrow()
  })
})
