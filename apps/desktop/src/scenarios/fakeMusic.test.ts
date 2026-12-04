import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/applemusic', async (original) => ({
  ...(await import('./fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))

import * as realArtwork from '../main/appleMusicArtwork'
import { coverThumbUrlForBytes } from '../main/coverThumbs'
import { checkAppleMusic, musicHoldsFile, musicReaders } from '../main/verifyMusic'
import type { TrackMetadata } from '../shared/types'
import { scenarioRoot } from './electronFake'
import { appleMusicModule, artworkModule, music, playlistsModule } from './fakeMusic'
import { makeTrack, scenarioDir } from './fixtures'
import { MUSIC_FACTS, type MusicUnderTest } from './musicFacts'

const realMusic = await vi.importActual<typeof import('../main/applemusic')>('../main/applemusic')

const dir = join(scenarioRoot, 'fake-music')
mkdirSync(dir, { recursive: true })
const file = (name: string) => {
  const path = join(dir, name)
  writeFileSync(path, name)
  return path
}
const fake = appleMusicModule(realMusic)
const artwork = artworkModule(realArtwork)

const meta = (fields: Partial<TrackMetadata>): TrackMetadata => ({
  title: '',
  artist: '',
  album: '',
  albumArtist: '',
  year: '',
  genre: '',
  grouping: '',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
  ...fields,
})

beforeEach(() => music.reset())

describe('the fake Music library answers like the real scripts', () => {
  it('lists streaming rows in the membership dump but only file tracks in the review', async () => {
    const own = music.addEntry({
      location: file('own.aiff'),
      title: 'Plastic Dreams',
      artist: 'Jaydee',
      durationSec: 486.55,
      dateAdded: new Date(2026, 8, 25, 8, 47, 13).toISOString(),
    })
    music.addEntry({ title: 'Streamed', artist: 'Someone', durationSec: 200 })

    expect(await fake.dumpAppleMusicLibrary()).toEqual([
      {
        title: 'Plastic Dreams',
        artist: 'Jaydee',
        durationSec: 486.55,
        persistentId: own.persistentId,
      },
      expect.objectContaining({ title: 'Streamed', durationSec: 200 }),
    ])
    expect(await fake.dumpMusicReview()).toEqual([
      expect.objectContaining({
        persistentId: own.persistentId,
        title: 'Plastic Dreams',
        dateAdded: new Date(2026, 8, 25, 8, 47, 13).toISOString(),
      }),
    ])
  })

  it('deletes only with the confirmed label, ignoring case as AppleScript does', async () => {
    const path = file('old.mp3')
    const old = music.addEntry({ location: path, title: 'Song', artist: 'Band' })

    await expect(fake.deleteFromAppleMusic(old.persistentId, 'Band - Other')).rejects.toThrow(
      'applemusic-delete-mismatch',
    )
    await expect(
      fake.deleteFromAppleMusic(old.persistentId, 'Band - Song', '/elsewhere.mp3'),
    ).rejects.toThrow('applemusic-delete-mismatch')
    expect(music.entry(old.persistentId)).toBeDefined()

    expect(await fake.deleteFromAppleMusic(old.persistentId, 'band - song', path)).toBe(path)
    expect(await fake.deleteFromAppleMusic(old.persistentId, 'Band - Song')).toBeNull()
  })

  it('reports a moved file as no file, the way Music answers a dead reference', async () => {
    const gone = music.addEntry({ location: join(dir, 'moved.aiff'), title: 'T', artist: 'A' })
    expect(await fake.appleMusicEntryLocation(gone.persistentId)).toBe('')
    expect(await fake.deleteFromAppleMusic(gone.persistentId, 'A - T')).toBe('')
  })

  it('updates every field of a live entry and returns null once it is gone', async () => {
    const entry = music.addEntry({
      location: makeTrack(join(dir, 'u.aiff'), { title: 'T', artist: 'A' }),
      title: 'T',
      year: 1999,
      grouping: 'x',
    })
    expect(
      await fake.updateInAppleMusic(entry.persistentId, meta({ title: ' New ', artist: 'A' })),
    ).toBe(entry.persistentId)
    expect(music.entry(entry.persistentId)).toMatchObject({ title: 'New', year: 0, grouping: '' })

    expect(await fake.updateInAppleMusic('00000000000000FF', meta({ title: 'T' }))).toBeNull()
  })

  it('moves the kept copy into plain playlists only, never into a smart one', async () => {
    const old = music.addEntry({ location: file('a.mp3'), title: 'S', artist: 'A' })
    const keep = music.addEntry({ location: file('a.aiff'), title: 'S', artist: 'A' })
    const plain = music.addPlaylist({ name: 'Warmup', entries: [old.persistentId] })
    const smart = music.addPlaylist({ name: 'Rules', smart: true, entries: [old.persistentId] })

    expect(
      await fake.transferPlaylists(old.persistentId, keep.persistentId, 'A - X', 'A - S'),
    ).toBe('mismatch')
    expect(
      await fake.transferPlaylists(old.persistentId, keep.persistentId, 'A - S', 'A - S'),
    ).toBe('1\t0')
    expect(music.playlist(plain.persistentId)?.entries).toEqual([
      old.persistentId,
      keep.persistentId,
    ])
    expect(music.playlist(smart.persistentId)?.entries).toEqual([old.persistentId])
    expect(
      await fake.transferPlaylists('00000000000000FF', keep.persistentId, 'A - S', 'A - S'),
    ).toBe('missing')
  })

  it('counts streaming rows as missing and keeps only ratings the user gave', async () => {
    const playlists = await playlistsModule()
    const path = file('p.wav')
    const own = music.addEntry({
      location: path,
      grouping: 'Bases',
      rating: 80,
      ratingKind: 'user',
    })
    const computed = music.addEntry({ location: file('q.wav'), rating: 60 })
    const streamed = music.addEntry({ title: 'Cloud' })
    const list = music.addPlaylist({
      name: 'Set',
      folder: 'Gigs',
      entries: [own.persistentId, computed.persistentId, streamed.persistentId],
    })

    expect(await playlists.dumpAppleMusicPlaylists()).toEqual([
      { name: 'Set', count: 3, persistentId: list.persistentId, folder: 'Gigs' },
    ])
    const tracks = await playlists.readAppleMusicPlaylist(list.persistentId)
    expect(tracks.missing).toBe(1)
    expect(tracks.persistentIds[path]).toBe(own.persistentId)
    expect(tracks.meta[path]).toEqual({ grouping: 'Bases', rating: 80 })
    expect(tracks.meta[tracks.paths[1]]).toEqual({})
  })

  it('finds a loaded file through the real title-then-location lookup', async () => {
    const path = file('t.aiff')
    const entry = music.addEntry({ location: path, title: 'This Rap', artist: 'DJ Ter' })

    expect(await fake.musicFileEntries([{ path, title: 'this rap' }], true)).toEqual({
      consulted: true,
      entries: {
        [path]: [
          expect.objectContaining({ persistentId: entry.persistentId, label: 'DJ Ter - This Rap' }),
        ],
      },
    })
    music.state.running = false
    expect(await fake.musicFileEntries([{ path, title: 'This Rap' }], false)).toEqual({
      consulted: false,
      entries: {},
    })
    expect(await fake.musicFileLocations()).toEqual([{ persistentId: entry.persistentId, path }])
    music.state.changeNextLocationsRead = true
    await expect(fake.musicFileLocations()).rejects.toThrow('music-library-changed')
  })

  it('finds an entry renamed in Music by the length or size of its file', async () => {
    const path = file('r.aiff')
    const entry = music.addEntry({ location: path, title: 'Renamed', durationSec: 241 })
    const like = (durationSec: number, size: number) => ({ path, durationSec, size })
    const found = {
      consulted: true,
      entries: { [path]: [expect.objectContaining({ persistentId: entry.persistentId })] },
    }

    expect(
      await fake.musicFileEntries(
        [{ path, title: 'Original' }],
        true,
        undefined,
        undefined,
        like(240.2, 1),
      ),
    ).toEqual(found)
    expect(
      await fake.musicFileEntries(
        [{ path, title: 'Original' }],
        true,
        undefined,
        undefined,
        like(10, statSync(path).size),
      ),
    ).toEqual(found)
    expect(
      await fake.musicFileEntries(
        [{ path, title: 'Original' }],
        true,
        undefined,
        undefined,
        like(10, 1),
      ),
    ).toEqual({ consulted: true, entries: {} })
  })

  it('finds the entry playing an untitled file by its location alone, whatever its length and size', async () => {
    const path = file('u.aiff')
    music.addEntry({ location: path, title: 'Anything', durationSec: 999 })

    expect(await musicHoldsFile(path)).toBe(true)
    expect(await musicHoldsFile(file('nobody.aiff'))).toBe(false)
    music.state.changeNextLocationsRead = true
    await expect(musicHoldsFile(path)).rejects.toThrow()
  })

  it('guards a field write on the value the review read', async () => {
    const entry = music.addEntry({
      location: makeTrack(join(dir, 'f.aiff'), { title: 'T', artist: 'A' }),
      genre: 'House ',
    })
    expect(await fake.setAppleMusicField(entry.persistentId, 'genre', 'house', 'House')).toBe(
      'mismatch',
    )
    expect(await fake.setAppleMusicField(entry.persistentId, 'genre', 'House ', 'House')).toBe(
      'set',
    )
    expect(await fake.setAppleMusicField('00000000000000FF', 'genre', 'a', 'b')).toBe('missing')
  })

  // Music keeps the year as a number, so the real writer compares and sets the year a full
  // date starts with; a fake that compared the text would refuse every year the review fills.
  it('guards and sets the year as the number Music keeps, and the grouping as text', async () => {
    const entry = music.addEntry({
      location: makeTrack(join(dir, 'y.aiff'), { title: 'T', artist: 'A' }),
      year: 1999,
      grouping: 'Warm up',
    })
    const set = (field: 'year' | 'grouping', from: string, to: string) =>
      fake.setAppleMusicField(entry.persistentId, field, from, to)
    expect(await set('year', '2000', '2001')).toBe('mismatch')
    expect(await set('year', '1999-01-01', '2001-05-03')).toBe('set')
    expect(music.state.entries[0].year).toBe(2001)
    expect(await set('grouping', 'Warm up', 'Peak')).toBe('set')
    expect(music.state.entries[0].grouping).toBe('Peak')
  })

  it('writes the entry artwork to the job path and hands back a thumbnail url', async () => {
    const entry = music.addEntry({ location: file('c.aiff'), artwork: file('cover.jpg') })
    const outPath = join(dir, 'out.jpg')
    const {
      covers: [cover],
    } = await artwork.fetchAppleMusicArtwork([
      { persistentId: entry.persistentId, outPath },
      { persistentId: '00000000000000FF', outPath: join(dir, 'none.jpg') },
    ])
    expect(cover.path).toBe(outPath)
    expect(cover.url).toBe(await coverThumbUrlForBytes(readFileSync(outPath)))
    expect(readFileSync(outPath, 'utf8')).toBe('cover.jpg')
  })

  // The real fetch hands back the covers already on disk with Music closed; a fake that hands
  // back none would let a scenario pass on what the app never does.
  it('hands back the covers already on disk and opens nothing while Music is closed', async () => {
    const entry = music.addEntry({ location: file('d.aiff'), artwork: file('cover.jpg') })
    const kept = join(dir, 'kept.jpg')
    writeFileSync(kept, 'kept')
    music.state.running = false
    const { covers, musicClosed } = await artwork.fetchAppleMusicArtwork([
      { persistentId: entry.persistentId, outPath: kept },
    ])
    expect(covers.map((c) => c.path)).toEqual([kept])
    expect(musicClosed).toBe(true)
    expect(music.state.running).toBe(false)
  })

  it('fails loud on any osascript the fake does not answer', async () => {
    await expect(fake.runOsascript('tell application "Music" to play')).rejects.toThrow(
      'scenario: unexpected osascript',
    )
  })
})

const underTest: MusicUnderTest = {
  add: async (path, fields) => music.add(path, fields),
  markReplacing: (pid, label) => fake.markAppleMusicReplacing(pid, label, true),
  location: (pid) => fake.appleMusicEntryLocation(pid),
  tagGrouping: async (pid, grouping) => music.tag(pid, { grouping }),
  tagArtist: async (pid, artist) => music.tag(pid, { artist }),
  relocate: async (pid, path) => music.relocate(pid, path),
  mediaFolder: async () => music.state.mediaFolder,
}

describe('the Music fake keeps the facts measured on 30/10', () => {
  beforeEach(() => {
    music.state.mediaFolder = scenarioDir('media')
  })

  for (const fact of MUSIC_FACTS) {
    it(fact.name, () => fact.check(underTest, scenarioDir('fact')), 30_000)
  }

  it('lets checkAppleMusic read an entry it added', async () => {
    const path = makeTrack(join(scenarioDir('verify'), 'Check.aiff'), {
      title: 'Check',
      artist: 'Band',
      signal: 'kick',
    })
    const wanted = meta({ title: 'Check', artist: 'Band', album: 'Record' })
    const pid = await fake.addToAppleMusic(path, wanted)
    const expectation = {
      pid,
      file: await fake.appleMusicEntryLocation(pid),
      ext: extname(path),
      meta: wanted,
      coverSet: false,
    }

    expect(await checkAppleMusic(expectation, musicReaders)).toMatchObject({
      state: 'ok',
      detail: { key: 'musicOneNoPlaylists' },
    })
    music.addEntry({ location: realpathSync(expectation.file), title: 'Check', artist: 'Band' })
    expect(await checkAppleMusic(expectation, musicReaders)).toMatchObject({
      state: 'mismatch',
      detail: { key: 'musicDuplicate' },
    })
  }, 30_000)
})
