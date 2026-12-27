import { existsSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type EngineFixture, writeEngineLibraryFixture } from './enginePlaylistsFixture'
import {
  type EngineHistoryFixture,
  engineHistoryPath,
  writeEngineHistoryFixture,
} from './enginePlaysFixture'
import { runEngineRead } from './engineReads'

const LIBRARY: EngineFixture = {
  tracks: [
    { id: 1, path: '../Music/a.mp3', title: 'A' },
    { id: 2, path: '../Music/b.mp3', title: 'B' },
    { id: 3, path: '../Music/c.mp3', title: 'C' },
  ],
  playlists: [{ id: 7, title: 'Friday', parentListId: 0, nextListId: 0 }],
  entities: [
    { id: 1, listId: 7, trackId: 1, nextEntityId: 2 },
    { id: 2, listId: 7, trackId: 2, nextEntityId: 3 },
    { id: 3, listId: 7, trackId: 3, nextEntityId: 0 },
  ],
}

async function library(history?: EngineHistoryFixture): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-engineplays-'))
  writeEngineLibraryFixture(dir, LIBRARY).close()
  if (history) writeEngineHistoryFixture(dir, history).close()
  return dir
}

const plays = (dir: string): (number | undefined)[] =>
  runEngineRead(dir, 'playlist', { id: '7', artDir: join(dir, 'art') }).map((r) => r.meta.playCount)

// The history numbers its own tracks: 91 here is the library's 1, tied by origin alone.
const TRACKS: EngineHistoryFixture['tracks'] = [
  { id: 91, path: 'x/a.mp3', originUuid: 'fixture-uuid', originTrackId: 1 },
  { id: 1, path: 'x/b.mp3', originUuid: 'fixture-uuid', originTrackId: 2 },
]

describe('the plays of an Engine playlist', () => {
  it('adds up every time a track sounded across the sessions, since Engine keeps no counter of its own', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1 }, { id: 2 }],
      entries: [
        { listId: 1, trackId: 91 },
        { listId: 1, trackId: 1 },
        { listId: 1, trackId: 91 },
        { listId: 2, trackId: 91 },
      ],
    })
    expect(plays(dir)).toEqual([3, 1, undefined])
  })

  it('leaves out a session deleted in Engine, so the number matches the sessions the DJ can open there', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1 }, { id: 2, isDeleted: 1 }],
      entries: [
        { listId: 1, trackId: 91 },
        { listId: 2, trackId: 91 },
        { listId: 2, trackId: 1 },
      ],
    })
    expect(plays(dir)).toEqual([1, undefined, undefined])
  })

  it('gives no number to a track another library numbered the same, rather than someone else’s plays', async () => {
    const dir = await library({
      tracks: [{ id: 1, path: 'x/a.mp3', originUuid: 'another-uuid', originTrackId: 1 }],
      sessions: [{ id: 1 }],
      entries: [{ listId: 1, trackId: 1 }],
    })
    expect(plays(dir)).toEqual([undefined, undefined, undefined])
  })

  it('counts a set synced after the first read, though m.db has not changed', async () => {
    const dir = await library()
    expect(plays(dir)).toEqual([undefined, undefined, undefined])
    writeEngineHistoryFixture(dir, {
      tracks: TRACKS,
      sessions: [{ id: 1 }],
      entries: [{ listId: 1, trackId: 91 }],
    }).close()
    expect(plays(dir)).toEqual([1, undefined, undefined])
  })

  it('still lists the playlist when the history is damaged, only without its plays', async () => {
    const dir = await library()
    writeFileSync(engineHistoryPath(dir), 'not a database, but long enough to be read as one')
    expect(plays(dir)).toEqual([undefined, undefined, undefined])
  })

  it('reads a closed history without leaving a journal beside it, as with m.db', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1 }],
      entries: [{ listId: 1, trackId: 91 }],
      wal: true,
    })
    expect(plays(dir)).toEqual([1, undefined, undefined])
    expect(existsSync(`${engineHistoryPath(dir)}-wal`)).toBe(false)
    expect(existsSync(`${engineHistoryPath(dir)}-shm`)).toBe(false)
  })
})

describe('the plays of the Engine collection', () => {
  const collectionPlays = (dir: string): Record<string, number | undefined> =>
    Object.fromEntries(
      runEngineRead(dir, 'collection', undefined).map((t) => [t.title, t.playCount]),
    )

  it('says a track no session holds was never played, so a smart list can ask for those', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1 }],
      entries: [
        { listId: 1, trackId: 91 },
        { listId: 1, trackId: 91 },
      ],
    })
    expect(collectionPlays(dir)).toEqual({ A: 2, B: 0, C: 0 })
    expect(collectionPlays(await library())).toEqual({ A: 0, B: 0, C: 0 })
  })

  // Told as zero, a history Engine is rewriting would empty the lists of the most played.
  it('gives no number when the history cannot be read', async () => {
    const dir = await library()
    writeFileSync(engineHistoryPath(dir), 'not a database, but long enough to be read as one')
    expect(collectionPlays(dir)).toEqual({ A: undefined, B: undefined, C: undefined })
  })
})
