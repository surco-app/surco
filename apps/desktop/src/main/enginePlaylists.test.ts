import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { camelotOf } from '../shared/camelot'
import { mediaPathFromUrl } from '../shared/media'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import { analysedTrack } from './enginePerformanceFixture'
import {
  artworkFileName,
  openEngineDb,
  readEngineCollection,
  readEngineMembership,
  readEnginePlaylist,
  readEngineRecentCount,
  readEngineTrackCount,
  readEngineTree,
} from './enginePlaylists'
import {
  type EngineFixture,
  engineDbPath,
  writeEngineLibraryFixture,
} from './enginePlaylistsFixture'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])

async function library(data: EngineFixture): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
  writeEngineLibraryFixture(dir, data).close()
  return dir
}

function opened(dir: string) {
  const db = openEngineDb(dir)
  if (!db) throw new Error('fixture did not open')
  return db
}

const TRACKS: EngineFixture['tracks'] = [
  { id: 1, path: '../Music/Rebel Vision/Night Train.aiff', title: 'Night Train', length: 256 },
  { id: 2, path: '../Music/Play.mp3', title: 'Play', length: 200 },
  { id: 3, path: '../Music/Third.flac', title: 'Third', length: 300 },
]

describe('readEngineTree', () => {
  it('leaves out the lists Engine keeps unsaved and never shows, so the tree matches Engine DJ', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Bases', parentListId: 0, nextListId: 4 },
        { id: 2, title: '2K', parentListId: 1, nextListId: 3 },
        { id: 3, title: '95', parentListId: 1, nextListId: 0, isPersisted: 0 },
        { id: 4, title: 'Aaron', parentListId: 0, nextListId: 5, isPersisted: 0 },
        { id: 5, title: 'House', parentListId: 0, nextListId: 0 },
      ],
      entities: [{ id: 1, listId: 2, trackId: 1, nextEntityId: 0 }],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      {
        id: '1',
        name: 'Bases',
        kind: 'folder',
        count: 1,
        children: [{ id: '2', name: '2K', kind: 'playlist', count: 1 }],
      },
      { id: '5', name: 'House', kind: 'playlist', count: 0 },
    ])
    db.close()
  })

  it('nests crates under their folders and orders siblings by the nextListId chain, as Engine shows them', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Warm up', parentListId: 0, nextListId: 0 },
        { id: 2, title: 'Peak', parentListId: 0, nextListId: 1 },
        { id: 3, title: 'Sets', parentListId: 0, nextListId: 2 },
        { id: 4, title: '2026', parentListId: 3, nextListId: 0 },
        { id: 5, title: '2025', parentListId: 3, nextListId: 4 },
      ],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 0 },
        { id: 3, listId: 4, trackId: 3, nextEntityId: 0 },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      {
        id: '3',
        name: 'Sets',
        kind: 'folder',
        count: 2,
        children: [
          { id: '5', name: '2025', kind: 'playlist', count: 0 },
          { id: '4', name: '2026', kind: 'playlist', count: 1 },
        ],
      },
      { id: '2', name: 'Peak', kind: 'playlist', count: 0 },
      { id: '1', name: 'Warm up', kind: 'playlist', count: 2 },
    ])
    db.close()
  })

  // Engine files a hidden list's tracks in the list above it too, counted by
  // membershipReference: such rows are a folder's, so the list shows as a playlist whose rows
  // Surco must not take out or reorder.
  it('marks a playlist holding rows counted for a hidden list inside it, and only that one', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Counted', parentListId: 0, nextListId: 2 },
        { id: 2, title: 'Own', parentListId: 0, nextListId: 0 },
        { id: 3, title: 'Hidden', parentListId: 1, nextListId: 0, isPersisted: 0 },
        { id: 4, title: 'Hidden too', parentListId: 2, nextListId: 0, isPersisted: 0 },
      ],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 0, ref: 1 },
        { id: 3, listId: 3, trackId: 2, nextEntityId: 0 },
        { id: 4, listId: 2, trackId: 1, nextEntityId: 0 },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      { id: '1', name: 'Counted', kind: 'playlist', count: 2, folderRows: true },
      { id: '2', name: 'Own', kind: 'playlist', count: 1 },
    ])
    db.close()
  })

  it('still lists every crate when the sibling chain is cyclic, so a damaged library never hangs the tree or hides crates', async () => {
    const dir = await library({
      tracks: [],
      playlists: [
        { id: 1, title: 'A', parentListId: 0, nextListId: 2 },
        { id: 2, title: 'B', parentListId: 0, nextListId: 1 },
        { id: 3, title: 'C', parentListId: 0, nextListId: 9 },
      ],
      entities: [],
    })
    const db = opened(dir)
    expect(readEngineTree(db).map((n) => n.name)).toEqual(['C', 'A', 'B'])
    db.close()
  })

  it('counts only entries whose track is in the library, so the number matches the rows the list will show', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 99, nextEntityId: 0 },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)[0].count).toBe(1)
    db.close()
  })
})

const EXTENDED = `{"match":"all","rules":[{"col":"album","con":"LIKE","param":"'%Extended%'","v":"2.20.0"}],"rv":2}`
const PEAK = `{"match":"one","rules":[{"col":"ROUND(bpmAnalyzed)","con":"BETWEEN","param":"120 AND 128","v":"2.20.0"},{"col":"album","con":"NOT LIKE","param":"'%Remix%'","v":"2.20.0"}],"rv":2}`
const STEMS = `{"match":"all","rules":[{"col":"IFNULL(rating, 0)","con":">","param":"60","v":"2.20.0"},{"col":"stemsStatus","con":"=","param":"false","v":"2.20.0"},{"col":"year","con":"<","param":"2020","v":"2.20.0"},{"col":"length","con":"=","param":"330","v":"2.20.0"},{"col":"title","con":"LIKE","param":"'%Mix%'","v":"2.20.0"},{"col":"label","con":"IS","param":"'true'","v":"2.20.0"}],"rv":2}`
const UNKNOWN = `{"match":"all","rules":[{"col":"playCount","con":">","param":"3","v":"2.20.0"}],"rv":2}`

describe('readEngineTree with smart lists', () => {
  it('shows a smart list Engine keeps in a folder inside that folder, after its playlists and in Engine’s chain order, as Engine’s own tree does', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Bases', parentListId: 0, nextListId: 4 },
        { id: 2, title: 'Sub', parentListId: 1, nextListId: 3 },
        { id: 3, title: 'Deep', parentListId: 1, nextListId: 0 },
        { id: 4, title: 'House', parentListId: 0, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'a-alpha',
          title: 'Alpha',
          parentPlaylistPath: 'Bases;',
          nextListUuid: '',
          rules: PEAK,
        },
        {
          listUuid: 'b-zeta',
          title: 'Zeta',
          parentPlaylistPath: 'Bases;',
          nextListUuid: 'a-alpha',
          rules: EXTENDED,
        },
        {
          listUuid: 'c-nested',
          title: 'Nested',
          parentPlaylistPath: 'Bases;Sub;',
          nextListUuid: '',
          rules: EXTENDED,
        },
        {
          listUuid: 'd-top',
          title: 'Top',
          parentPlaylistPath: '',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      {
        id: '1',
        name: 'Bases',
        kind: 'folder',
        count: 4,
        children: [
          {
            id: '2',
            name: 'Sub',
            kind: 'folder',
            count: 1,
            children: [
              { id: 'engine-smart:c-nested', name: 'Nested', kind: 'playlist', smart: true },
            ],
          },
          { id: '3', name: 'Deep', kind: 'playlist', count: 0 },
          { id: 'engine-smart:b-zeta', name: 'Zeta', kind: 'playlist', smart: true },
          { id: 'engine-smart:a-alpha', name: 'Alpha', kind: 'playlist', smart: true },
        ],
      },
      { id: '4', name: 'House', kind: 'playlist', count: 0 },
      { id: 'engine-smart:d-top', name: 'Top', kind: 'playlist', smart: true },
    ])
    db.close()
  })

  it('places a smart list Engine put between playlists before the playlist it points to, as Engine shows it', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Canta', parentListId: 0, nextListId: 0 },
        { id: 2, title: '2K', parentListId: 1, nextListId: 3 },
        { id: 3, title: '25', parentListId: 1, nextListId: 4 },
        { id: 4, title: 'All', parentListId: 1, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'a-mid',
          title: 'Mid',
          parentPlaylistPath: 'Canta;',
          nextPlaylistPath: 'Canta;25;',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    const [canta] = readEngineTree(db)
    expect(canta.children?.map((c) => c.name)).toEqual(['2K', 'Mid', '25', 'All'])
    db.close()
  })

  it('keeps a smart list pointing at a hidden playlist where Engine shows it', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Canta', parentListId: 0, nextListId: 0 },
        { id: 2, title: '2K', parentListId: 1, nextListId: 3 },
        { id: 3, title: 'Ghost', parentListId: 1, nextListId: 4, isPersisted: 0 },
        { id: 4, title: 'All', parentListId: 1, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'a-mid',
          title: 'Mid',
          parentPlaylistPath: 'Canta;',
          nextPlaylistPath: 'Canta;Ghost;',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    const [canta] = readEngineTree(db)
    expect(canta.children?.map((c) => c.name)).toEqual(['2K', 'Mid', 'All'])
    db.close()
  })

  it('a playlist that holds tracks keeps them visible when Engine files a smart list under it', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'House', parentListId: 0, nextListId: 2 },
        { id: 2, title: 'Techno', parentListId: 0, nextListId: 0 },
      ],
      entities: [{ id: 1, listId: 1, trackId: 1, nextEntityId: 0 }],
      smartlists: [
        {
          listUuid: 'a-alpha',
          title: 'Alpha',
          parentPlaylistPath: 'House;',
          nextListUuid: '',
          rules: EXTENDED,
        },
        {
          listUuid: 'b-zeta',
          title: 'Zeta',
          parentPlaylistPath: 'House;',
          nextListUuid: 'a-alpha',
          rules: PEAK,
        },
        {
          listUuid: 't-top',
          title: 'Top',
          parentPlaylistPath: '',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      { id: '1', name: 'House', kind: 'playlist', count: 1 },
      { id: 'engine-smart:b-zeta', name: 'Zeta', kind: 'playlist', smart: true },
      { id: 'engine-smart:a-alpha', name: 'Alpha', kind: 'playlist', smart: true },
      { id: '2', name: 'Techno', kind: 'playlist', count: 0 },
      { id: 'engine-smart:t-top', name: 'Top', kind: 'playlist', smart: true },
    ])
    expect(readEnginePlaylist(db, dir, '1', join(dir, 'art')).map((r) => r.preview?.title)).toEqual(
      ['Night Train'],
    )
    db.close()
  })

  it('folds a group that holds only smart lists, as Engine does, so they never spill out of it into the tree', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Smart', parentListId: 0, nextListId: 2 },
        { id: 2, title: 'House', parentListId: 0, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'a-alpha',
          title: 'Alpha',
          parentPlaylistPath: 'Smart;',
          nextListUuid: '',
          rules: EXTENDED,
        },
        {
          listUuid: 'b-zeta',
          title: 'Zeta',
          parentPlaylistPath: 'Smart;',
          nextListUuid: 'a-alpha',
          rules: PEAK,
        },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      {
        id: '1',
        name: 'Smart',
        kind: 'folder',
        count: 2,
        children: [
          { id: 'engine-smart:b-zeta', name: 'Zeta', kind: 'playlist', smart: true },
          { id: 'engine-smart:a-alpha', name: 'Alpha', kind: 'playlist', smart: true },
        ],
      },
      { id: '2', name: 'House', kind: 'playlist', count: 0 },
    ])
    db.close()
  })

  it('flags a list that needs Engine’s stems so it can say why it stays empty, and hides one Surco cannot read rather than guess its tracks', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [],
      entities: [],
      smartlists: [
        {
          listUuid: 'u-unknown',
          title: 'Played',
          parentPlaylistPath: '',
          nextListUuid: 's-stems',
          rules: UNKNOWN,
        },
        {
          listUuid: 's-stems',
          title: 'No stems',
          parentPlaylistPath: '',
          nextListUuid: 'j-json',
          rules: STEMS,
        },
        {
          listUuid: 'j-json',
          title: 'Broken',
          parentPlaylistPath: '',
          nextListUuid: '',
          rules: '{',
        },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      {
        id: 'engine-smart:s-stems',
        name: 'No stems',
        kind: 'playlist',
        smart: true,
        unsupported: true,
      },
    ])
    db.close()
  })

  it('leaves out a smart list whose folder is gone or unsaved, since Engine shows it nowhere', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Draft', parentListId: 0, nextListId: 2, isPersisted: 0 },
        { id: 2, title: 'House', parentListId: 0, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'g-gone',
          title: 'Gone',
          parentPlaylistPath: 'Nowhere;',
          nextListUuid: '',
          rules: EXTENDED,
        },
        {
          listUuid: 'd-draft',
          title: 'In draft',
          parentPlaylistPath: 'Draft;',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([{ id: '2', name: 'House', kind: 'playlist', count: 0 }])
    db.close()
  })

  // Engine's own triggers keep a saved list's folders saved, so only a damaged library holds
  // this; the fixture drops the trigger that would unsave Inner along with Draft.
  it('leaves out a smart list inside a saved playlist whose folder is unsaved, since Engine shows neither', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
    const raw = writeEngineLibraryFixture(dir, {
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Draft', parentListId: 0, nextListId: 0 },
        { id: 2, title: 'Inner', parentListId: 1, nextListId: 0 },
      ],
      entities: [],
      smartlists: [
        {
          listUuid: 'i-inner',
          title: 'Inside',
          parentPlaylistPath: 'Draft;Inner;',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    raw.exec('DROP TRIGGER trigger_after_update_isPersistChild')
    raw.exec('UPDATE Playlist SET isPersisted = 0 WHERE id = 1')
    raw.close()
    const db = opened(dir)
    expect(db.prepare('SELECT id, isPersisted FROM Playlist ORDER BY id').all()).toEqual([
      { id: 1, isPersisted: 0 },
      { id: 2, isPersisted: 1 },
    ])
    expect(readEngineTree(db)).toEqual([])
    db.close()
  })

  it('names a smart list Engine left untitled with an empty name, so the tree never shows "null"', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
    const raw = writeEngineLibraryFixture(dir, { tracks: TRACKS, playlists: [], entities: [] })
    raw
      .prepare(
        `INSERT INTO Smartlist (listUuid, title, parentPlaylistPath, nextPlaylistPath, nextListUuid, rules)
         VALUES ('n-null', NULL, '', '', '', ?)`,
      )
      .run(EXTENDED)
    raw.close()
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([
      { id: 'engine-smart:n-null', name: '', kind: 'playlist', smart: true },
    ])
    db.close()
  })

  it('reads the tree of a library from before Engine kept smart lists', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
    const raw = writeEngineLibraryFixture(dir, {
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'House', parentListId: 0, nextListId: 0 }],
      entities: [],
    })
    raw.exec('DROP TABLE Smartlist')
    raw.close()
    const db = opened(dir)
    expect(readEngineTree(db)).toEqual([{ id: '1', name: 'House', kind: 'playlist', count: 0 }])
    db.close()
  })
})

describe('readEnginePlaylist on a smart list', () => {
  async function smartLibrary(): Promise<string> {
    return library({
      tracks: [
        {
          id: 1,
          path: 'Music/a.mp3',
          title: 'Old extended',
          album: 'Extended Mixes',
          dateAdded: 100,
        },
        {
          id: 2,
          path: 'Music/b.mp3',
          title: 'New extended',
          artist: 'Fabiola',
          album: 'The Extended',
          length: 338,
          bpmAnalyzed: 138.07,
          rating: 80,
          albumArtId: 2,
          dateAdded: 300,
        },
        { id: 3, path: 'Music/c.mp3', title: 'Radio', album: 'Radio Edits', dateAdded: 400 },
        { id: 4, path: 'Music/d.mp3', title: 'Twin extended', album: 'Extended', dateAdded: 300 },
        { id: 5, path: null, title: 'Streamed', album: 'Extended', dateAdded: 50 },
      ],
      art: [{ id: 2, bytes: JPEG }],
      playlists: [],
      entities: [],
      smartlists: [
        {
          listUuid: 'x-ext',
          title: 'Extended',
          parentPlaylistPath: '',
          nextListUuid: 's-stems',
          rules: EXTENDED,
        },
        {
          listUuid: 's-stems',
          title: 'No stems',
          parentPlaylistPath: '',
          nextListUuid: '',
          rules: STEMS,
        },
      ],
    })
  }

  it('lists the tracks its rules pick, newest first like All tracks, so it holds what Engine’s own list holds', async () => {
    const dir = await smartLibrary()
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, 'engine-smart:x-ext', join(dir, 'art'))
    expect(rows.map((r) => r.preview?.title ?? null)).toEqual([
      'Twin extended',
      'New extended',
      'Old extended',
      null,
    ])
    db.close()
  })

  it('gives its rows what any playlist row has, so they open, play and paint alike', async () => {
    const dir = await smartLibrary()
    const db = opened(dir)
    const [, newest] = readEnginePlaylist(db, dir, 'engine-smart:x-ext', join(dir, 'art'))
    expect(newest).toMatchObject({
      path: resolve(dir, 'Music/b.mp3'),
      separator: false,
      contentId: 'engine:2',
      meta: { bpm: '138.07', rating: 80, addedAt: 300_000 },
      preview: { title: 'New extended', artist: 'Fabiola', durationSec: 338, cues: [] },
    })
    expect(readFileSync(mediaPathFromUrl(newest.preview?.coverUrl as string))).toEqual(
      Buffer.from(JPEG),
    )
    db.close()
  })

  it('stays empty when its rules need Engine’s stems, rather than show tracks Engine would not', async () => {
    const dir = await smartLibrary()
    const db = opened(dir)
    expect(readEnginePlaylist(db, dir, 'engine-smart:s-stems', join(dir, 'art'))).toEqual([])
    db.close()
  })

  it('returns nothing for a smart list that is not there, rather than throwing', async () => {
    const dir = await smartLibrary()
    const db = opened(dir)
    expect(readEnginePlaylist(db, dir, 'engine-smart:gone', join(dir, 'art'))).toEqual([])
    db.close()
  })
})

describe('readEngineCollection', () => {
  it('reads the track length into durationSec', async () => {
    const dir = await library({ tracks: TRACKS, playlists: [], entities: [] })
    const rows = readEngineCollection(opened(dir), dir)
    expect(rows.find((r) => r.title === 'Night Train')?.durationSec).toBe(256)
  })

  it('tells when Engine DJ added each track, for the smart lists', async () => {
    const dir = await library({
      tracks: [
        { id: 1, path: '../Music/a.mp3', title: 'A', dateAdded: 1_798_000_000 },
        { id: 2, path: '../Music/b.mp3', title: 'B' },
      ],
      playlists: [],
      entities: [],
    })
    const rows = readEngineCollection(opened(dir), dir)
    expect(rows.find((r) => r.title === 'A')?.addedAt).toBe(1_798_000_000_000)
    expect(rows.find((r) => r.title === 'B')).not.toHaveProperty('addedAt')
  })

  it('leaves durationSec undefined when the length is missing or zero', async () => {
    const dir = await library({
      tracks: [
        { id: 1, path: '../Music/a.mp3', title: 'A', length: 0 },
        { id: 2, path: '../Music/b.mp3', title: 'B' },
      ],
      playlists: [],
      entities: [],
    })
    const rows = readEngineCollection(opened(dir), dir)
    expect(rows.map((r) => r.durationSec)).toEqual([undefined, undefined])
  })
})

describe('readEnginePlaylist', () => {
  it('returns the rows in the nextEntityId order, not the order they were added', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 0 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 3 },
        { id: 3, listId: 1, trackId: 3, nextEntityId: 1 },
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((r) => r.preview?.title)).toEqual(['Play', 'Third', 'Night Train'])
    db.close()
  })

  it('names each Engine playlist row by its PlaylistEntity id, so edits can point at it', async () => {
    const dir = await library({
      tracks: TRACKS.map((t) => ({ ...t, album: 'Extended', dateAdded: Date.now() / 1000 })),
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 7, listId: 1, trackId: 2, nextEntityId: 9 },
        { id: 9, listId: 1, trackId: 1, nextEntityId: 0 },
      ],
      smartlists: [
        {
          listUuid: 'x-ext',
          title: 'Extended',
          parentPlaylistPath: '',
          nextListUuid: '',
          rules: EXTENDED,
        },
      ],
    })
    const db = opened(dir)
    const art = join(dir, 'art')
    expect(readEnginePlaylist(db, dir, '1', art).map((r) => r.linkId)).toEqual(['7', '9'])
    for (const id of [RECENTLY_ADDED_ID, ALL_TRACKS_ID, 'engine-smart:x-ext']) {
      const rows = readEnginePlaylist(db, dir, id, art)
      expect(rows).toHaveLength(3)
      expect(rows.map((r) => r.linkId)).toEqual([undefined, undefined, undefined])
    }
    db.close()
  })

  it('still returns every row when the entity chain loops, so a damaged playlist never hangs the read', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 3 },
        { id: 3, listId: 1, trackId: 3, nextEntityId: 1 },
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((r) => r.preview?.title)).toEqual(['Night Train', 'Play', 'Third'])
    db.close()
  })

  it('resolves each path against the library folder, which is how Engine stores them', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [{ id: 1, listId: 1, trackId: 1, nextEntityId: 0 }],
    })
    const db = opened(dir)
    const [row] = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(row.path).toBe(resolve(dir, '../Music/Rebel Vision/Night Train.aiff'))
    db.close()
  })

  it('keeps a row Engine has no file for, with no path, so it counts as missing like a rekordbox streaming row', async () => {
    const dir = await library({
      tracks: [{ id: 1, path: null, title: 'Streamed' }],
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [{ id: 1, listId: 1, trackId: 1, nextEntityId: 0 }],
    })
    const db = opened(dir)
    expect(readEnginePlaylist(db, dir, '1', join(dir, 'art'))).toEqual([
      { path: null, separator: false, meta: {}, linkId: '1' },
    ])
    db.close()
  })

  it('gives a row what the list paints first, so it never waits for the file', async () => {
    const dir = await library({
      tracks: [
        {
          id: 1,
          path: 'Music/a.mp3',
          title: ' Night Train ',
          artist: 'Rebel Vision',
          length: 256,
          bpm: 128,
          bpmAnalyzed: 127.996,
          rating: 80,
          albumArtId: 2,
        },
      ],
      art: [{ id: 2, bytes: JPEG }],
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [{ id: 1, listId: 1, trackId: 1, nextEntityId: 0 }],
    })
    const db = opened(dir)
    const [row] = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(row.meta).toEqual({ bpm: '128', rating: 80 })
    expect(row.preview).toMatchObject({
      title: 'Night Train',
      artist: 'Rebel Vision',
      durationSec: 256,
      cues: [],
    })
    const cover = mediaPathFromUrl(row.preview?.coverUrl as string)
    expect(readFileSync(cover)).toEqual(Buffer.from(JPEG))
    db.close()
  })

  it('reads the key Engine stores as its place on the circle of fifths, so the session can mix harmonically', async () => {
    const dir = await library({
      tracks: [
        { id: 1, path: 'Music/c-major.aiff', key: 0 },
        { id: 2, path: 'Music/f-sharp-minor.aiff', key: 7 },
        { id: 3, path: 'Music/e-flat-major.aiff', key: 18 },
        { id: 4, path: 'Music/unanalysed.aiff' },
      ],
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 3 },
        { id: 3, listId: 1, trackId: 3, nextEntityId: 4 },
        { id: 4, listId: 1, trackId: 4, nextEntityId: 0 },
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((row) => camelotOf(row.meta.key))).toEqual(['8B', '11A', '5B', null])
    db.close()
  })

  it('names each row’s Engine track, apart from rekordbox ids, and shows its hot cues on the row before the editor opens', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 7, listId: 1, trackId: 3, nextEntityId: 8 },
        { id: 8, listId: 1, trackId: 1, nextEntityId: 0 },
      ],
      performance: [
        analysedTrack(3, [null, { label: 'Cue 2', sample: 44100 * 4, argb: 0xff28e214 }]),
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((r) => r.contentId)).toEqual(['engine:3', 'engine:1'])
    expect(rows.map((r) => r.preview?.cues)).toEqual([[{ ms: 4000, kind: 2, color: 22 }], []])
    db.close()
  })

  it('measures how far each row’s hot cues sit from Engine’s own beat grid, so the list can show the ones that fire off the beat', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 3 },
        { id: 3, listId: 1, trackId: 3, nextEntityId: 0 },
      ],
      performance: [
        analysedTrack(2, [{ label: 'On', sample: 44100 * 4, argb: 0xff28e214 }]),
        analysedTrack(3, [{ label: 'Off', sample: 44100 * 4.25, argb: 0xff28e214 }]),
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((r) => r.preview?.gridDriftMs)).toEqual([undefined, 0, 250])
    db.close()
  })

  it('marks the rows Engine has not analysed, so the list can say so before the editor opens', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 0 },
      ],
      performance: [analysedTrack(2)],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(rows.map((r) => r.preview?.unanalysed)).toEqual([true, undefined])
    db.close()
  })

  it('finds the cover Engine DJ 4 keeps beside the library, since its database holds only the picture hash', async () => {
    const hash = new Uint8Array(20).fill(0xfb)
    const dir = await library({
      tracks: [{ id: 1, path: 'Music/a.mp3', albumArtId: 2 }],
      artHashes: [{ id: 2, hash }],
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [{ id: 1, listId: 1, trackId: 1, nextEntityId: 0 }],
    })
    mkdirSync(join(dir, 'Artwork'))
    const file = join(dir, 'Artwork', `${Buffer.from(hash).toString('base64url')}.jpg`)
    await writeFile(file, JPEG)
    const db = opened(dir)
    const [row] = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(mediaPathFromUrl(row.preview?.coverUrl as string)).toBe(file)
    db.close()
  })

  it('writes one cover file per picture, however many tracks share it', async () => {
    const dir = await library({
      tracks: [
        { id: 1, path: 'a.mp3', albumArtId: 2 },
        { id: 2, path: 'b.mp3', albumArtId: 2 },
        { id: 3, path: 'c.mp3' },
      ],
      art: [{ id: 2, bytes: JPEG }],
      playlists: [{ id: 1, title: 'P', parentListId: 0, nextListId: 0 }],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 2 },
        { id: 2, listId: 1, trackId: 2, nextEntityId: 3 },
        { id: 3, listId: 1, trackId: 3, nextEntityId: 0 },
      ],
    })
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, '1', join(dir, 'art'))
    expect(readdirSync(join(dir, 'art'))).toHaveLength(1)
    expect(rows[0].preview?.coverUrl).toBe(rows[1].preview?.coverUrl)
    expect(rows[2].preview?.coverUrl).toBeUndefined()
    db.close()
  })

  it('returns nothing for a playlist that is not there, rather than throwing', async () => {
    const dir = await library({ tracks: TRACKS, playlists: [], entities: [] })
    const db = opened(dir)
    expect(readEnginePlaylist(db, dir, '42', join(dir, 'art'))).toEqual([])
    db.close()
  })
})

describe('the recently added list', () => {
  const now = new Date(2026, 9, 21, 12)
  const at = (y: number, m: number, d: number, h = 0) => new Date(y, m, d, h).getTime() / 1000

  async function recentLibrary(): Promise<string> {
    return library({
      tracks: [
        { id: 1, path: 'Music/night.mp3', title: 'Night', dateAdded: at(2026, 9, 20, 9) },
        {
          id: 2,
          path: 'Music/play.mp3',
          title: 'Play',
          artist: 'Fabiola',
          length: 338,
          bpmAnalyzed: 138.07,
          rating: 80,
          albumArtId: 2,
          dateAdded: at(2026, 9, 20, 18),
        },
        { id: 3, path: null, title: 'Streamed', dateAdded: at(2026, 9, 1) },
        { id: 4, path: 'Music/edge.mp3', title: 'Edge', dateAdded: at(2026, 8, 21) },
        { id: 5, path: 'Music/old.mp3', title: 'Old', dateAdded: at(2026, 8, 20, 23) },
        { id: 6, path: 'Music/undated.mp3', title: 'Undated' },
      ],
      art: [{ id: 2, bytes: JPEG }],
      playlists: [],
      entities: [],
    })
  }

  it('lists the tracks that entered the library in the last 30 days, newest first, the order the DJ added them', async () => {
    const dir = await recentLibrary()
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, RECENTLY_ADDED_ID, join(dir, 'art'), now)
    expect(rows.map((r) => r.preview?.title ?? null)).toEqual(['Play', 'Night', null, 'Edge'])
    db.close()
  })

  it('counts what the list will show, so the tree number matches its rows', async () => {
    const db = opened(await recentLibrary())
    expect(readEngineRecentCount(db, now)).toBe(4)
    db.close()
  })

  it('lists the whole library for the tracks no playlist holds, newest first, the undated last', async () => {
    const dir = await recentLibrary()
    const db = opened(dir)
    const rows = readEnginePlaylist(db, dir, ALL_TRACKS_ID, join(dir, 'art'), now)
    expect(rows.map((r) => r.preview?.title ?? null)).toEqual([
      'Play',
      'Night',
      null,
      'Edge',
      'Old',
      'Undated',
    ])
    db.close()
  })

  it('counts the whole library, so the tree number matches the rows', async () => {
    const db = opened(await recentLibrary())
    expect(readEngineTrackCount(db)).toBe(6)
    db.close()
  })

  it('gives its rows what any playlist row has, so they open, play and paint alike', async () => {
    const dir = await recentLibrary()
    const db = opened(dir)
    const [play, , streamed] = readEnginePlaylist(db, dir, RECENTLY_ADDED_ID, join(dir, 'art'), now)
    expect(play).toMatchObject({
      path: resolve(dir, 'Music/play.mp3'),
      separator: false,
      meta: { bpm: '138.07', rating: 80, addedAt: at(2026, 9, 20, 18) * 1000 },
      preview: { title: 'Play', artist: 'Fabiola', durationSec: 338, cues: [] },
    })
    expect(readFileSync(mediaPathFromUrl(play.preview?.coverUrl as string))).toEqual(
      Buffer.from(JPEG),
    )
    expect(streamed).toEqual({ path: null, separator: false, meta: {} })
    db.close()
  })
})

describe('openEngineDb', () => {
  it('opens nothing when the library folder has no database, the normal case for a DJ without Engine', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
    expect(openEngineDb(dir)).toBeNull()
    expect(openEngineDb('')).toBeNull()
  })

  it('reads a library Engine has open, including what Engine has not yet checkpointed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginepl-'))
    const engine = writeEngineLibraryFixture(dir, {
      tracks: [],
      playlists: [],
      entities: [],
      wal: true,
    })
    engine
      .prepare(`INSERT INTO Playlist (id, title, parentListId, nextListId) VALUES (1, 'New', 0, 0)`)
      .run()
    const db = opened(dir)
    expect(readEngineTree(db).map((n) => n.name)).toEqual(['New'])
    db.close()
    engine.close()
  })

  it('leaves no journal behind in a library Engine has closed, since the folder is the DJ’s and may be read-only', async () => {
    const dir = await library({ tracks: [], playlists: [], entities: [], wal: true })
    const before = readdirSync(join(dir, 'Database2'))
    const db = opened(dir)
    readEngineTree(db)
    db.close()
    expect(readdirSync(join(dir, 'Database2'))).toEqual(before)
  })

  it('never writes to the library, so browsing cannot be what damages it', async () => {
    const dir = await library({ tracks: [], playlists: [], entities: [] })
    const db = opened(dir)
    expect(() => db.prepare('DELETE FROM Playlist').run()).toThrow()
    db.close()
  })

  it('fails on a file that is not a database, so the source can say it could not read it', async () => {
    const dir = await library({ tracks: [], playlists: [], entities: [] })
    await writeFile(engineDbPath(dir), 'not a database')
    expect(() => readEngineTree(opened(dir))).toThrow()
    expect(existsSync(`${engineDbPath(dir)}-journal`)).toBe(false)
  })
})

describe('artworkFileName', () => {
  it('names the image as Engine DJ 4 does in its Artwork folder, the hash in URL-safe base64', () => {
    const hash = Buffer.from('f8a7dcaa49e456914f24038b5a9f36c5fcf921b7', 'hex')
    expect(artworkFileName(hash)).toBe('-KfcqknkVpFPJAOLWp82xfz5Ibc')
  })

  it('has no name for a cover kept inside the database, as older libraries store it', () => {
    expect(artworkFileName('3f786850e387550fdab836ed7e6dc881de23001b')).toBeNull()
    expect(artworkFileName(null)).toBeNull()
  })
})

describe('readEngineMembership', () => {
  it('names the saved lists holding each file, so the field shows the chips the DJ set in Engine', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 1, title: 'Bases', parentListId: 0, nextListId: 2 },
        { id: 2, title: 'House', parentListId: 0, nextListId: 3 },
        { id: 3, title: 'Hidden', parentListId: 0, nextListId: 0, isPersisted: 0 },
      ],
      entities: [
        { id: 1, listId: 1, trackId: 1, nextEntityId: 0 },
        { id: 2, listId: 2, trackId: 1, nextEntityId: 3 },
        { id: 3, listId: 2, trackId: 2, nextEntityId: 0 },
        { id: 4, listId: 3, trackId: 2, nextEntityId: 0 },
      ],
    })
    const at = (rel: string) => resolve(dir, rel)
    const db = opened(dir)
    expect(
      readEngineMembership(
        db,
        dir,
        [
          at('../Music/Rebel Vision/Night Train.aiff'),
          at('../Music/Play.mp3'),
          at('../Music/Third.flac'),
        ],
        (p) => p,
      ),
    ).toEqual({
      [at('../Music/Rebel Vision/Night Train.aiff')]: ['1', '2'],
      [at('../Music/Play.mp3')]: ['2'],
      [at('../Music/Third.flac')]: [],
    })
    expect(readEngineMembership(db, dir, [at('../Music/None.mp3')], (p) => p)).toEqual({})
    db.close()
  })
})

// Engine DJ keeps an entry in each parent list counting how many of its children hold the
// track (membershipReference). That entry is Engine's bookkeeping, not a list the DJ chose.
describe('readEngineMembership under a folder', () => {
  it('names only the lists the track was put in, never the folder that counts them', async () => {
    const dir = await library({
      tracks: TRACKS,
      playlists: [
        { id: 2, title: 'Bases', parentListId: 0, nextListId: 0 },
        { id: 4, title: '24', parentListId: 2, nextListId: 8 },
        { id: 8, title: 'All', parentListId: 2, nextListId: 0 },
      ],
      entities: [
        { id: 1, listId: 2, trackId: 1, nextEntityId: 0, ref: 2 },
        { id: 2, listId: 4, trackId: 1, nextEntityId: 0 },
        { id: 3, listId: 8, trackId: 1, nextEntityId: 0 },
      ],
    })
    const at = resolve(dir, '../Music/Rebel Vision/Night Train.aiff')
    const db = opened(dir)
    expect(readEngineMembership(db, dir, [at], (p) => p)).toEqual({ [at]: ['4', '8'] })
    db.close()
  })
})
