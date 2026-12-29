import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { describe, expect, it, vi } from 'vitest'
import { engineContentId } from '../shared/engineContent'
import {
  type EngineFixture,
  engineDbPath,
  writeEngineLibraryFixture,
} from './enginePlaylistsFixture'
import { enginePlaysKey, engineSessionYear, engineSongKey, readEnginePlays } from './enginePlays'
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

const at = (y: number, m: number, d: number, h: number, min: number): number =>
  new Date(y, m, d, h, min).getTime() / 1000

const years = (dir: string): number[] => runEngineRead(dir, 'playYears', undefined)

const times = (trackId: number, n: number, listId = 1): EngineHistoryFixture['entries'] =>
  Array.from({ length: n }, () => ({ listId, trackId }))

describe('the plays of each year', () => {
  // Both readings of track A, which the history numbers 91.
  function readTrackA(dir: string) {
    const [row] = runEngineRead(dir, 'playlist', { id: '7', artDir: join(dir, 'art') })
    const collection = runEngineRead(dir, 'collection', undefined)
    const track = collection.find((t) => t.contentId === engineContentId(1))
    return { meta: row.meta, track, collection }
  }

  it('tells the plays of each year apart, and the total stays their sum', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [
        { id: 1, startTime: at(2025, 5, 1, 22, 0) },
        { id: 2, startTime: at(2026, 5, 1, 22, 0) },
      ],
      entries: [...times(91, 2, 1), ...times(91, 3, 2)],
    })
    const { meta, track } = readTrackA(dir)
    expect(meta.playCount).toBe(5)
    expect(meta.playsByYear).toEqual({ 2025: 2, 2026: 3 })
    expect(track?.playCount).toBe(5)
    expect(track?.playsByYear).toEqual({ 2025: 2, 2026: 3 })
  })

  it('counts a session that crosses New Year whole in the year it began', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1, startTime: at(2025, 11, 31, 23, 0) }],
      entries: times(91, 40),
    })
    const { meta, track } = readTrackA(dir)
    expect(meta.playsByYear).toEqual({ 2025: 40 })
    expect(track?.playsByYear).toEqual({ 2025: 40 })
  })

  it('leaves a deleted session out of every year', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [
        { id: 1, startTime: at(2025, 5, 1, 22, 0) },
        { id: 2, isDeleted: 1, startTime: at(2026, 5, 1, 22, 0) },
      ],
      entries: [...times(91, 1, 1), ...times(91, 1, 2)],
    })
    const { meta, track } = readTrackA(dir)
    expect(meta.playsByYear).toEqual({ 2025: 1 })
    expect(track?.playsByYear).toEqual({ 2025: 1 })
  })

  it('keeps the total the sum of every year plus the plays with no date', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [
        { id: 1, startTime: at(2026, 5, 1, 22, 0) },
        { id: 2 },
        { id: 3, startTime: 'soon' },
      ],
      entries: [...times(91, 1, 1), ...times(91, 1, 2), ...times(91, 1, 3)],
    })
    const { meta, track } = readTrackA(dir)
    expect(meta.playCount).toBe(3)
    expect(meta.playsByYear).toEqual({ 2026: 1 })
    expect(track?.playCount).toBe(3)
    expect(track?.playsByYear).toEqual({ 2026: 1 })
  })

  it('knows no year when no session has a date, rather than say nothing sounded', async () => {
    const dir = await library({ tracks: TRACKS, sessions: [{ id: 1 }], entries: times(91, 1) })
    const { meta, collection } = readTrackA(dir)
    expect(meta.playCount).toBe(1)
    expect(meta).not.toHaveProperty('playsByYear')
    expect(collection.every((t) => !('playsByYear' in t))).toBe(true)
  })

  it('says a track never played has no plays in any year', async () => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1, startTime: at(2026, 5, 1, 22, 0) }],
      entries: times(91, 1),
    })
    const never = (from: string) =>
      runEngineRead(from, 'collection', undefined).find((t) => t.title === 'C')
    expect(never(dir)?.playsByYear).toEqual({})
    expect(never(await library())?.playsByYear).toEqual({})
  })

  // Far from UTC, so a year read on any other clock differs whatever machine runs this.
  it('reads the year on the DJ’s own clock, for seconds, milliseconds and text alike', () => {
    vi.stubEnv('TZ', 'Pacific/Kiritimati')
    try {
      expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(-14 * 60)
      const newYear = at(2027, 0, 1, 0, 30)
      for (const value of [newYear, newYear * 1000, `${newYear}`, `${newYear * 1000}`])
        expect(engineSessionYear(value)).toBe(2027)
      expect(engineSessionYear(at(2026, 11, 31, 23, 30))).toBe(2026)
      expect(engineSessionYear('2026-12-31 23:30:00')).toBe(2026)
      expect(engineSessionYear('2026-12-31T23:30:00')).toBe(2026)
      expect(engineSessionYear('2026-12-31T23:30:00Z')).toBe(2027)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  // Read as UTC midnight, a New Year's Day would fall in the old year west of UTC.
  it('reads a date with no time as that local day', () => {
    vi.stubEnv('TZ', 'Pacific/Honolulu')
    try {
      expect(engineSessionYear('2026-03-14')).toBe(2026)
      expect(engineSessionYear('2027-01-01')).toBe(2027)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('takes for undated what is no date, or a year no Engine history can hold', () => {
    const next = new Date().getFullYear() + 1
    expect(engineSessionYear(at(1990, 0, 1, 12, 0))).toBe(1990)
    expect(engineSessionYear(at(next, 5, 1, 12, 0))).toBe(next)
    for (const bad of [
      null,
      '',
      'soon',
      0,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      at(1989, 11, 31, 12, 0),
      at(next + 1, 0, 1, 12, 0),
      '2026',
      '2026-03',
      '2026-13-45',
      'March 14, 2026 22:10',
      '2026-13-40 22:10:05',
    ])
      expect(engineSessionYear(bad)).toBeNull()
  })

  it.each([
    ['seconds', at(2025, 2, 14, 22, 10)],
    ['milliseconds', at(2025, 2, 14, 22, 10) * 1000],
    ['a number written as text', `${at(2025, 2, 14, 22, 10)}`],
    ['a text date', '2025-03-14 22:10:05'],
    ['a text date with a zone', '2025-03-14T22:10:05Z'],
  ])('dates a session whose start Engine stored as %s', async (_, startTime) => {
    const dir = await library({
      tracks: TRACKS,
      sessions: [{ id: 1, startTime }],
      entries: times(91, 1),
    })
    const { meta, track } = readTrackA(dir)
    expect(meta.playsByYear).toEqual({ 2025: 1 })
    expect(track?.playsByYear).toEqual({ 2025: 1 })
    expect(years(dir)).toEqual([2025])
  })

  it('lists the years of the whole library, the latest first, whatever playlist the tracks are in', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-engineplays-'))
    writeEngineLibraryFixture(dir, { ...LIBRARY, entities: LIBRARY.entities.slice(0, 1) }).close()
    writeEngineHistoryFixture(dir, {
      tracks: [
        ...TRACKS,
        { id: 93, path: 'x/c.mp3', originUuid: 'fixture-uuid', originTrackId: 3 },
      ],
      sessions: [
        { id: 1, startTime: at(2023, 5, 1, 22, 0) },
        { id: 2, startTime: at(2026, 5, 1, 22, 0) },
        { id: 3, startTime: at(2024, 5, 1, 22, 0) },
      ],
      entries: [...times(91, 1, 1), ...times(91, 1, 2), ...times(93, 1, 3)],
    }).close()
    expect(years(dir)).toEqual([2026, 2024, 2023])
  })

  it('lists no year without a history, with a damaged one or with one that has no dates', async () => {
    expect(years(await library())).toEqual([])
    const damaged = await library()
    writeFileSync(engineHistoryPath(damaged), 'not a database, but long enough to be read as one')
    expect(years(damaged)).toEqual([])
    const undated = await library({ tracks: TRACKS, sessions: [{ id: 1 }], entries: times(91, 1) })
    expect(years(undated)).toEqual([])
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

describe('the plays of a version no longer in the library', () => {
  const SONGS: EngineFixture = {
    tracks: [
      { id: 1, path: '../Music/ext.mp3', title: 'Move Your Love (Extended)', artist: 'Dj Herbie' },
      { id: 2, path: '../Music/other.mp3', title: 'Move Your Love', artist: 'Someone Else' },
    ],
    playlists: [{ id: 7, title: 'Friday', parentListId: 0, nextListId: 0 }],
    entities: [
      { id: 1, listId: 7, trackId: 1, nextEntityId: 2 },
      { id: 2, listId: 7, trackId: 2, nextEntityId: 0 },
    ],
  }
  const DUB = {
    id: 3,
    path: '../Music/dub.mp3',
    title: 'Move Your Love (Dub)',
    artist: 'Dj Herbie',
  }
  const WITH_DUB: EngineFixture = { ...SONGS, tracks: [...SONGS.tracks, DUB] }

  type HistoryTrack = EngineHistoryFixture['tracks'][number]

  const GONE: HistoryTrack = {
    id: 50,
    path: 'x/radio.mp3',
    originUuid: 'fixture-uuid',
    originTrackId: 900,
    title: 'Move Your Love',
    artist: 'Dj Herbie',
  }
  const KEPT: HistoryTrack = {
    id: 51,
    path: 'x/ext.mp3',
    originUuid: 'fixture-uuid',
    originTrackId: 1,
    title: 'Move Your Love (Extended)',
    artist: 'Dj Herbie',
  }

  const sounded = (...times: [HistoryTrack, number][]): EngineHistoryFixture => ({
    tracks: times.map(([track]) => track),
    sessions: [{ id: 1 }],
    entries: times.flatMap(([track, n]) =>
      Array.from({ length: n }, () => ({ listId: 1, trackId: track.id })),
    ),
  })

  async function songs(
    history: EngineHistoryFixture,
    fixture: EngineFixture = SONGS,
  ): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'surco-engineplays-'))
    writeEngineLibraryFixture(dir, fixture).close()
    writeEngineHistoryFixture(dir, history).close()
    return dir
  }

  // Both readings at once: the same track must never show two different numbers.
  function read(dir: string): { playlist: (number | undefined)[]; collection: unknown } {
    const collection = runEngineRead(dir, 'collection', undefined)
    return {
      playlist: plays(dir),
      collection: Object.fromEntries(collection.map((t) => [t.contentId, t.playCount])),
    }
  }

  const told = (...counts: number[]): ReturnType<typeof read> => ({
    playlist: [counts[0] || undefined, counts[1] || undefined],
    collection: Object.fromEntries(counts.map((n, i) => [engineContentId(i + 1), n])),
  })

  it('hands them to the one version of the song that stays, not to the same title by another artist', async () => {
    const dir = await songs(sounded([GONE, 3], [KEPT, 1]))
    expect(read(dir)).toEqual(told(4, 0))
  })

  it('does the same when it is the removed version that carried the parentheses', async () => {
    const plain = { ...SONGS.tracks[0], title: 'Move Your Love' }
    const dir = await songs(sounded([{ ...GONE, title: 'Move Your Love (Radio Edit)' }, 3]), {
      ...SONGS,
      tracks: [plain, SONGS.tracks[1]],
    })
    expect(read(dir)).toEqual(told(3, 0))
  })

  it('gives them to neither when two versions stay, rather than guess whose they were', async () => {
    const dub = { ...KEPT, id: 53, path: 'x/dub.mp3', originTrackId: 3 }
    const dir = await songs(sounded([GONE, 3], [KEPT, 1], [dub, 2]), WITH_DUB)
    expect(read(dir)).toEqual(told(1, 0, 2))
  })

  it('never mixes the plays of two versions that are both still in the library', async () => {
    const dub = { ...KEPT, id: 53, path: 'x/dub.mp3', originTrackId: 3 }
    const dir = await songs(sounded([KEPT, 2], [dub, 5]), WITH_DUB)
    expect(read(dir)).toEqual(told(2, 0, 5))
  })

  it.each([
    ['no artist', { artist: undefined }],
    ['nothing but parentheses for a title', { title: '(Intro)' }],
  ])('gives them to nobody when the removed track has %s, which names no song', async (_, lost) => {
    const bare = { ...SONGS.tracks[0], ...lost }
    const dir = await songs(sounded([{ ...GONE, ...lost }, 3]), {
      ...SONGS,
      tracks: [bare, SONGS.tracks[1]],
    })
    expect(read(dir)).toEqual(told(0, 0))
  })

  it('leaves out the plays of a removed track in a session deleted in Engine', async () => {
    const dir = await songs({ ...sounded([GONE, 3]), sessions: [{ id: 1, isDeleted: 1 }] })
    expect(read(dir)).toEqual(told(0, 0))
  })

  it('knows the song behind brackets as well as parentheses', async () => {
    const remaster = { ...SONGS.tracks[0], title: 'Move Your Love (Extended) [Remaster]' }
    const dir = await songs(sounded([GONE, 3]), { ...SONGS, tracks: [remaster, SONGS.tracks[1]] })
    expect(read(dir)).toEqual(told(3, 0))
  })

  it('knows the artist however the two tags were capitalised and spaced', async () => {
    const dir = await songs(sounded([{ ...GONE, artist: 'DJ  Herbie' }, 3]))
    expect(read(dir)).toEqual(told(3, 0))
  })

  it('takes in a removed track that came from another library, such as a drive long gone', async () => {
    const dir = await songs(sounded([{ ...GONE, originUuid: 'another-uuid' }, 3]))
    expect(read(dir)).toEqual(told(3, 0))
  })

  it('adds up every removed version of the song, on top of the plays of the one that stays', async () => {
    const edit = {
      ...GONE,
      id: 52,
      path: 'x/edit.mp3',
      originTrackId: 901,
      title: 'Move Your Love (Edit)',
    }
    const radio = { ...GONE, title: 'Move Your Love (Radio)' }
    const dir = await songs(sounded([radio, 3], [edit, 2], [KEPT, 1]))
    expect(read(dir)).toEqual(told(6, 0))
  })

  it('reads again when a version leaves the library, though the history has not changed', async () => {
    const dir = await songs(sounded([GONE, 3]), WITH_DUB)
    expect(read(dir)).toEqual(told(0, 0, 0))
    const db = new Database(engineDbPath(dir))
    db.prepare('DELETE FROM Track WHERE id = 3').run()
    db.close()
    expect(read(dir)).toEqual(told(3, 0))
  })

  // Windows reads m.db from a copy taken before the history is looked at.
  it('keeps nothing handed over from a copy of the library older than m.db', async () => {
    const dir = await songs(sounded([GONE, 3]), WITH_DUB)
    const older = new Database(readFileSync(engineDbPath(dir)), { readonly: true })
    const db = new Database(engineDbPath(dir))
    db.prepare('DELETE FROM Track WHERE id = 3').run()
    db.close()
    const kept = enginePlaysKey('fixture-uuid', 1)
    expect(readEnginePlays(dir, older)?.of.get(kept)).toBeUndefined()
    older.close()
    expect(read(dir)).toEqual(told(3, 0))
  })

  // Engine's own trigger refills an emptied origin, so it goes first.
  function forgetOrigin(dir: string, ...ids: number[]): void {
    const db = new Database(engineDbPath(dir))
    db.exec('DROP TRIGGER trigger_after_update_Track_fix_origin')
    const empty = db.prepare(
      'UPDATE Track SET originDatabaseUuid = NULL, originTrackId = NULL WHERE id = ?',
    )
    for (const id of ids) empty.run(id)
    db.close()
  }

  it('hands nothing to a track with no origin, which every other such track would show too', async () => {
    const dir = await songs(sounded([GONE, 3]))
    forgetOrigin(dir, 1, 2)
    expect(read(dir)).toEqual(told(0, 0))
  })

  it('still sees a version with no origin as a second one, and gives the other nothing', async () => {
    const dir = await songs(sounded([GONE, 3]), WITH_DUB)
    forgetOrigin(dir, 3)
    expect(read(dir)).toEqual(told(0, 0, 0))
  })

  it.each([
    ['neither half of an origin', null, null],
    ['only the track number of an origin', null, 2],
    ['only the library of an origin', 'fixture-uuid', null],
  ])(
    'ties nothing by origin when both sides hold %s, which names no track',
    async (_, uuid, id) => {
      const nameless = { id: 54, path: 'x/nameless.mp3', originUuid: uuid, originTrackId: id }
      const dir = await songs(sounded([nameless, 3]))
      forgetOrigin(dir, 2)
      const db = new Database(engineDbPath(dir))
      db.prepare('UPDATE Track SET originDatabaseUuid = ?, originTrackId = ? WHERE id = 2').run(
        uuid,
        id,
      )
      db.close()
      expect(read(dir)).toEqual(told(0, 0))
    },
  )

  it('knows a history track with no origin by its song instead', async () => {
    const dir = await songs(sounded([{ ...GONE, originUuid: null, originTrackId: null }, 3]))
    forgetOrigin(dir, 2)
    expect(read(dir)).toEqual(told(3, 0))
  })

  const dated = (): EngineHistoryFixture => ({
    tracks: [GONE, KEPT],
    sessions: [
      { id: 1, startTime: at(2023, 5, 1, 22, 0) },
      { id: 2, startTime: at(2026, 5, 1, 22, 0) },
    ],
    entries: [...times(GONE.id, 3, 1), ...times(KEPT.id, 1, 2)],
  })

  const first = (dir: string) =>
    runEngineRead(dir, 'playlist', { id: '7', artDir: join(dir, 'art') })[0].meta

  it('hands a removed version down in the year it sounded', async () => {
    const dir = await songs(dated())
    expect(first(dir).playCount).toBe(4)
    expect(first(dir).playsByYear).toEqual({ 2023: 3, 2026: 1 })
  })

  it('still counts the total of a history whose sessions keep no start time', async () => {
    const dir = await songs(dated())
    const db = new Database(engineHistoryPath(dir))
    db.exec('ALTER TABLE Historylist DROP COLUMN startTime')
    db.close()
    expect(first(dir).playCount).toBe(4)
    expect(first(dir)).not.toHaveProperty('playsByYear')
  })

  it('lists a year handed down by a removed version, and not one nobody inherits', async () => {
    const history: EngineHistoryFixture = {
      tracks: [GONE],
      sessions: [{ id: 1, startTime: at(2023, 5, 1, 22, 0) }],
      entries: times(GONE.id, 3),
    }
    expect(years(await songs(history))).toEqual([2023])
    expect(years(await songs(history, WITH_DUB))).toEqual([])
  })

  it('still counts the plays of a history that keeps no title or artist, only handing none on', async () => {
    const dir = await songs(sounded([GONE, 3], [KEPT, 1]))
    const db = new Database(engineHistoryPath(dir))
    db.exec('ALTER TABLE Track DROP COLUMN title; ALTER TABLE Track DROP COLUMN artist;')
    db.close()
    expect(read(dir)).toEqual(told(1, 0))
  })
})

describe('what makes two Engine tracks the same song', () => {
  it('ignores case, spacing and the version named in parentheses', () => {
    expect(engineSongKey('Dj Herbie', 'Move Your Love (Extended)')).toBe(
      engineSongKey('DJ  HERBIE', ' move your love '),
    )
  })

  it('drops a version named with parentheses inside parentheses whole', () => {
    expect(engineSongKey('A', 'X (Remix (2010))')).toBe(engineSongKey('A', 'X'))
  })

  it('takes an accent written as one character or as two for the same, so twins are both seen', () => {
    expect(engineSongKey('Beyonc\u00e9', 'X')).toBe(engineSongKey('Beyonce\u0301', 'X'))
  })

  it('is no song without an artist or a title', () => {
    expect(engineSongKey(null, 'X')).toBeNull()
    expect(engineSongKey('', 'X')).toBeNull()
    expect(engineSongKey('A', '(Intro)')).toBeNull()
    expect(engineSongKey('A', null)).toBeNull()
  })
})
