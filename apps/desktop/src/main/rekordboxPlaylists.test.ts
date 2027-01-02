import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { mediaUrl } from '../shared/media'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import { anlzFile, pqtzSection } from './anlzFixture'
import { openRekordboxDb } from './rekordboxDb'
import {
  coverFileOf,
  entryPath,
  readEntriesOfContent,
  readRecentlyAddedCount,
  readRekordboxCollection,
  readRekordboxPlaylist,
  readRekordboxPlaylistWithPreview,
  readRekordboxTrackCount,
  readRekordboxTree,
} from './rekordboxPlaylists'
import { writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'

// Shapes measured on a real 2067-track collection (15/10): folders nested two deep whose
// playlists repeat names ("Todas" under CANTADITAS › 90s and BASES › 90s), one blank
// separator MP3 linked hundreds of times, and a playlist marked −128 for Cloud Library
// Sync (the user's Acapellas, 02/12), which rekordbox lists like any other.
const SEP = {
  ID: 'sep',
  FolderPath: '/Users/dj/Music/PioneerDJ/Blank Audio/_.mp3',
  FileType: 1,
  Title: ' ',
  Length: 1,
  KeyID: 'k1',
}
const NIGHT = {
  ID: 'c1',
  FolderPath: '/Volumes/NoSuchNAS/Music/Rebel Vision/Night Train.aiff',
  FileType: 12,
  Title: 'Night Train (Extended Mix)',
  Length: 256,
  BPM: 15000,
  Rating: 0,
  KeyID: 'k1',
}
const PLAY = {
  ID: 'c2',
  FolderPath: '/Volumes/NoSuchNAS/Music/2 Fabiola/Play This Song.wav',
  FileType: 11,
  Title: 'Play This Song (Transformix)',
  Length: 338,
  BPM: 13807,
  Rating: 5,
  KeyID: 'k2',
}
const SPOTIFY = {
  ID: 'c3',
  FolderPath: 'spotify:track:0OTO8ZF2YqFQVw9hnZylTd',
  FileType: 25,
  Title: 'Streamed',
  Length: 200,
}
const GONE = {
  ID: 'c4',
  FolderPath: '/Volumes/NoSuchNAS/Music/gone.wav',
  FileType: 11,
  Title: 'Gone',
  Length: 300,
  deleted: true,
}

let db: NonNullable<ReturnType<typeof openRekordboxDb>>

beforeAll(async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbpl-')), 'master.db')
  writeRekordboxPlaylistFixture(path, {
    content: [SEP, NIGHT, PLAY, SPOTIFY, GONE],
    keys: [
      { ID: 'k1', ScaleName: '4B' },
      { ID: 'k2', ScaleName: '8A' },
    ],
    playlists: [
      { ID: 'combos', Name: 'COMBOS', Attribute: 1, ParentID: 'root', Seq: 2 },
      { ID: 'factory', Name: 'Factory', Attribute: 0, ParentID: 'combos', Seq: 2 },
      { ID: 'nineties', Name: '90s', Attribute: 0, ParentID: 'combos', Seq: 1 },
      { ID: 'cant', Name: 'CANTADITAS', Attribute: 1, ParentID: 'root', Seq: 1 },
      { ID: 'cant90', Name: '90s', Attribute: 1, ParentID: 'cant', Seq: 1 },
      { ID: 'cant90todas', Name: 'Todas', Attribute: 0, ParentID: 'cant90', Seq: 1 },
      { ID: 'house', Name: 'House', Attribute: 0, ParentID: 'root', Seq: 3 },
      { ID: 'acapellas', Name: 'Acapellas', Attribute: -128, ParentID: 'root', Seq: 4 },
      { ID: 'old', Name: 'Borrada', Attribute: 0, ParentID: 'root', Seq: 5, deleted: true },
    ],
    links: [
      { PlaylistID: 'factory', ContentID: 'c1', TrackNo: 1 },
      { PlaylistID: 'factory', ContentID: 'sep', TrackNo: 2 },
      { PlaylistID: 'factory', ContentID: 'c2', TrackNo: 3 },
      { PlaylistID: 'factory', ContentID: 'c3', TrackNo: 4 },
      { PlaylistID: 'factory', ContentID: 'c4', TrackNo: 5 },
      { PlaylistID: 'factory', ContentID: 'c2', TrackNo: 6, deleted: true },
      { PlaylistID: 'cant90todas', ContentID: 'c2', TrackNo: 1 },
      { PlaylistID: 'nineties', ContentID: 'c1', TrackNo: 1, deleted: null },
      { PlaylistID: 'house', ContentID: 'c1', TrackNo: 1 },
      { PlaylistID: 'house', ContentID: 'c2', TrackNo: 2 },
      { PlaylistID: 'house', ContentID: 'c1', TrackNo: 3 },
      { PlaylistID: 'acapellas', ContentID: 'c2', TrackNo: 1 },
    ],
  })
  const opened = openRekordboxDb(path, { readonly: true })
  if (!opened) throw new Error('fixture did not open')
  db = opened
})

afterAll(() => db.close())

describe('readRekordboxTree', () => {
  it('nests folders and orders siblings by Seq, as rekordbox shows them', () => {
    const tree = readRekordboxTree(db)
    expect(tree.map((n) => n.name)).toEqual(['CANTADITAS', 'COMBOS', 'House', 'Acapellas'])
    const combos = tree[1]
    expect(combos.kind).toBe('folder')
    expect(combos.children?.map((n) => n.name)).toEqual(['90s', 'Factory'])
    expect(tree[0].children?.[0].children?.[0]).toMatchObject({
      id: 'cant90todas',
      name: 'Todas',
      kind: 'playlist',
    })
  })

  it('counts only real tracks, so the number matches the rows the list will show', () => {
    // Factory links a track, a separator, another track, a streaming row, a deleted track
    // and a deleted link: the user sees the two tracks and the streaming row's absence.
    const factory = readRekordboxTree(db)[1].children?.[1]
    expect(factory?.count).toBe(3)
  })

  it('counts a track linked twice twice, as rekordbox does and as the list shows it, one row per copy', () => {
    const house = readRekordboxTree(db)[2]
    expect(house.count).toBe(3)
  })

  it('keeps a link whose deleted flag is NULL, since only 1 means deleted', () => {
    const nineties = readRekordboxTree(db)[1].children?.[0]
    expect(nineties?.count).toBe(1)
  })

  it('lists a playlist marked for Cloud Library Sync, since rekordbox shows it with its tracks', () => {
    expect(readRekordboxTree(db)[3]).toEqual({
      id: 'acapellas',
      name: 'Acapellas',
      kind: 'playlist',
      count: 1,
    })
  })

  it('leaves out deleted playlists, which rekordbox does not list', () => {
    expect(readRekordboxTree(db).map((n) => n.name)).not.toContain('Borrada')
  })
})

describe('readRekordboxPlaylist', () => {
  it('returns the rows in TrackNo order with the separator in place', () => {
    const rows = readRekordboxPlaylist(db, 'factory')
    expect(rows.map((r) => [r.path, r.separator])).toEqual([
      [NIGHT.FolderPath, false],
      [SEP.FolderPath, true],
      [PLAY.FolderPath, false],
      [null, false],
    ])
  })

  it('carries what rekordbox knows in the shared scale: bpm unscaled, key as spelled, rating ×20', () => {
    const [night, , play] = readRekordboxPlaylist(db, 'factory')
    expect(night.meta).toEqual({ bpm: '150', key: '4B' })
    expect(play.meta).toEqual({ bpm: '138.07', key: '8A', rating: 100 })
  })

  it('lists a link whose deleted flag is NULL, since only 1 means deleted', () => {
    expect(readRekordboxPlaylist(db, 'nineties').map((r) => r.path)).toEqual([NIGHT.FolderPath])
  })

  it('returns nothing for a playlist that is not there, rather than throwing', () => {
    expect(readRekordboxPlaylist(db, 'missing')).toEqual([])
  })

  // Editing a playlist addresses its rows, not its files: a file can sit in a playlist twice
  // and the separator file sits there dozens of times, so only the link row says which one
  // the user dragged, and the content row is what another playlist links to.
  it('gives every row its link and content id, so an edit can name the exact row', () => {
    const rows = readRekordboxPlaylist(db, 'factory')
    expect(rows.map((r) => [r.linkId, r.contentId])).toEqual([
      ['link-0', 'c1'],
      ['link-1', 'sep'],
      ['link-2', 'c2'],
      ['link-3', 'c3'],
    ])
  })
})

describe('play counts in playlist rows', () => {
  it('says how many times rekordbox played each track of the collection, none included', () => {
    const plays = readRekordboxCollection(counted).map((r) => [r.contentId, r.playCount])
    expect(Object.fromEntries(plays)).toEqual({ p1: 41, p2: 0, p3: 0 })
  })

  let counted: NonNullable<ReturnType<typeof openRekordboxDb>>

  beforeAll(async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbpc-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        { ...PLAY, ID: 'p1', FolderPath: '/m/played.wav', DJPlayCount: 41 },
        { ...PLAY, ID: 'p2', FolderPath: '/m/never.wav', DJPlayCount: 0 },
        { ...PLAY, ID: 'p3', FolderPath: '/m/unknown.wav' },
      ],
      keys: [{ ID: 'k2', ScaleName: '8A' }],
      playlists: [{ ID: 'mix', Name: 'Mix', Attribute: 0, ParentID: 'root', Seq: 1 }],
      links: [
        { PlaylistID: 'mix', ContentID: 'p1', TrackNo: 1 },
        { PlaylistID: 'mix', ContentID: 'p2', TrackNo: 2 },
        { PlaylistID: 'mix', ContentID: 'p3', TrackNo: 3 },
      ],
    })
    const opened = openRekordboxDb(path, { readonly: true })
    if (!opened) throw new Error('fixture did not open')
    counted = opened
  })

  afterAll(() => counted.close())

  it('carries how many times rekordbox played a track', () => {
    const [played] = readRekordboxPlaylist(counted, 'mix')
    expect(played.meta.playCount).toBe(41)
  })

  it('leaves the count out for a track never played or with no count, so it is not read as a measurement', () => {
    const [, never, unknown] = readRekordboxPlaylist(counted, 'mix')
    expect(never.meta.playCount).toBeUndefined()
    expect(unknown.meta.playCount).toBeUndefined()
  })

  it('keeps the duration the preview already gives, which sessions use to fill the time', () => {
    const rows = readRekordboxPlaylistWithPreview(counted, '/share', 'mix')
    expect(rows[0].preview?.durationSec).toBe(PLAY.Length)
    expect(rows[0].meta.playCount).toBe(41)
  })
})

describe('date added in playlist rows', () => {
  let dated: NonNullable<ReturnType<typeof openRekordboxDb>>

  beforeAll(async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbda-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        { ...PLAY, ID: 'd1', FolderPath: '/m/fresh.wav', StockDate: '2026-11-01' },
        { ...PLAY, ID: 'd2', FolderPath: '/m/blank.wav', StockDate: '' },
        { ...PLAY, ID: 'd3', FolderPath: '/m/none.wav' },
      ],
      keys: [{ ID: 'k2', ScaleName: '8A' }],
      playlists: [{ ID: 'mix', Name: 'Mix', Attribute: 0, ParentID: 'root', Seq: 1 }],
      links: [
        { PlaylistID: 'mix', ContentID: 'd1', TrackNo: 1 },
        { PlaylistID: 'mix', ContentID: 'd2', TrackNo: 2 },
        { PlaylistID: 'mix', ContentID: 'd3', TrackNo: 3 },
      ],
    })
    const opened = openRekordboxDb(path, { readonly: true })
    if (!opened) throw new Error('fixture did not open')
    dated = opened
  })

  afterAll(() => dated.close())

  it('carries the day rekordbox says a track came into the collection', () => {
    const [fresh] = readRekordboxPlaylist(dated, 'mix')
    expect(fresh.meta.dateAdded).toBe('2026-11-01')
  })

  it('leaves the date out when rekordbox holds none, so a blank is not read as a day', () => {
    const [, blank, none] = readRekordboxPlaylist(dated, 'mix')
    expect(blank.meta.dateAdded).toBeUndefined()
    expect(none.meta.dateAdded).toBeUndefined()
  })
})

describe('entryPath', () => {
  // rekordbox on Windows stores C:/... while a file dropped on Surco arrives as C:\...;
  // spelt differently, one file would load as two rows.
  it('gives a Windows path the separators a dropped file has', () => {
    expect(entryPath('C:/Users/dj/Music/a.wav', win32)).toBe('C:\\Users\\dj\\Music\\a.wav')
  })

  it('leaves a macOS path as rekordbox stored it', () => {
    expect(entryPath('/Volumes/NoSuchNAS/Music/a.wav', posix)).toBe(
      '/Volumes/NoSuchNAS/Music/a.wav',
    )
  })

  it('keeps an empty path empty instead of turning it into the current folder', () => {
    expect(entryPath('', posix)).toBe('')
  })
})

describe('readRekordboxPlaylistWithPreview', () => {
  const share = '/Users/dj/Library/Pioneer/rekordbox/share'
  let pdb: NonNullable<ReturnType<typeof openRekordboxDb>>

  beforeAll(async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbpv-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        {
          ...NIGHT,
          ArtistID: 'a1',
          ImagePath: '/PIONEER/Artwork/abc/def/artwork.jpg',
          AnalysisDataPath: '/PIONEER/USBANLZ/p1/q1/ANLZ0000.DAT',
        },
        { ...PLAY, ImagePath: '/../../../../etc/artwork.jpg', AnalysisDataPath: '/../x.DAT' },
        SEP,
        { ...SPOTIFY, ArtistID: 'a1' },
      ],
      keys: [
        { ID: 'k1', ScaleName: '4B' },
        { ID: 'k2', ScaleName: '8A' },
      ],
      artists: [{ ID: 'a1', Name: 'Rebel Vision' }],
      playlists: [{ ID: 'p', Name: 'P', Attribute: 0, ParentID: 'root', Seq: 1 }],
      links: [
        { PlaylistID: 'p', ContentID: 'c1', TrackNo: 1 },
        { PlaylistID: 'p', ContentID: 'sep', TrackNo: 2 },
        { PlaylistID: 'p', ContentID: 'c2', TrackNo: 3 },
        { PlaylistID: 'p', ContentID: 'c3', TrackNo: 4 },
      ],
      cueRows: [
        { ID: 'q2', ContentID: 'c1', InMsec: 64000, Kind: 2, ColorTableIndex: 22 },
        { ID: 'q1', ContentID: 'c1', InMsec: 1000, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q3', ContentID: 'c1', InMsec: 32000, Kind: 0, ColorTableIndex: null },
      ],
    })
    const opened = openRekordboxDb(path, { readonly: true })
    if (!opened) throw new Error('fixture did not open')
    pdb = opened
  })

  afterAll(() => pdb.close())

  const onlyMedium = (p: string): boolean => p.endsWith('artwork_m.jpg')

  it('gives a row what the list paints first, so it never waits for the file', () => {
    const [night] = readRekordboxPlaylistWithPreview(pdb, share, 'p', onlyMedium)
    expect(night.preview).toEqual({
      title: 'Night Train (Extended Mix)',
      artist: 'Rebel Vision',
      durationSec: 256,
      coverUrl: mediaUrl(join(share, 'PIONEER/Artwork/abc/def/artwork_m.jpg')),
      analysisPath: join(share, 'PIONEER/USBANLZ/p1/q1/ANLZ0000.DAT'),
      cues: [
        { ms: 1000, kind: 1, color: 1 },
        { ms: 32000, kind: 0, color: null },
        { ms: 64000, kind: 2, color: 22 },
      ],
    })
  })

  // A streamed track has no file to read a name from, so what rekordbox holds is all a
  // copied tracklist can name it by.
  it('names a streamed row by the artist and title rekordbox holds for it', () => {
    const rows = readRekordboxPlaylistWithPreview(pdb, share, 'p', onlyMedium)
    expect(rows[3].streamed).toEqual({ artist: 'Rebel Vision', title: 'Streamed' })
    expect(rows[0].streamed).toBeUndefined()
  })

  it('keeps the entries readRekordboxPlaylist gives, separators and streaming rows without a preview', () => {
    const rows = readRekordboxPlaylistWithPreview(pdb, share, 'p', onlyMedium)
    expect(rows.map((r) => [r.separator, r.path === null, r.preview !== undefined])).toEqual([
      [false, false, true],
      [true, false, false],
      [false, false, true],
      [false, true, false],
    ])
    expect(rows[0].meta).toEqual({ bpm: '150', key: '4B' })
  })

  it('names no file outside the share folder, so a crafted row cannot reach the disk', () => {
    const [, , play] = readRekordboxPlaylistWithPreview(pdb, share, 'p', () => true)
    expect(play.preview?.coverUrl).toBeUndefined()
    expect(play.preview?.analysisPath).toBeUndefined()
    expect(play.preview?.artist).toBe('')
  })
})

describe('readRekordboxPlaylistWithPreview off-grid cues', () => {
  it('measures how far each row’s cues sit from the grid rekordbox analysed, so the list can show the ones that fire off the beat', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbgrid-'))
    const share = join(dir, 'share')
    const beats = Array.from({ length: 400 }, (_, i) => 120 + i * 500)
    for (const folder of ['on', 'off']) {
      mkdirSync(join(share, 'PIONEER/USBANLZ', folder), { recursive: true })
      writeFileSync(
        join(share, 'PIONEER/USBANLZ', folder, 'ANLZ0000.DAT'),
        anlzFile(pqtzSection(beats, 120)),
      )
    }
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        { ...NIGHT, AnalysisDataPath: '/PIONEER/USBANLZ/on/ANLZ0000.DAT' },
        { ...PLAY, AnalysisDataPath: '/PIONEER/USBANLZ/off/ANLZ0000.DAT' },
        {
          ...NIGHT,
          ID: 'c4',
          FolderPath: '/Music/x.aiff',
          AnalysisDataPath: '/PIONEER/USBANLZ/none/ANLZ0000.DAT',
        },
      ],
      keys: [],
      artists: [],
      playlists: [{ ID: 'p', Name: 'P', Attribute: 0, ParentID: 'root', Seq: 1 }],
      links: [
        { PlaylistID: 'p', ContentID: 'c1', TrackNo: 1 },
        { PlaylistID: 'p', ContentID: 'c2', TrackNo: 2 },
        { PlaylistID: 'p', ContentID: 'c4', TrackNo: 3 },
      ],
      cueRows: [
        { ID: 'q1', ContentID: 'c1', InMsec: 120, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q2', ContentID: 'c1', InMsec: 32120, Kind: 0, ColorTableIndex: null },
        { ID: 'q3', ContentID: 'c2', InMsec: 120, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q4', ContentID: 'c2', InMsec: 32370, Kind: 0, ColorTableIndex: null },
        { ID: 'q5', ContentID: 'c4', InMsec: 32370, Kind: 0, ColorTableIndex: null },
        { ID: 'q6', ContentID: 'c2', InMsec: 620, Kind: 1, ColorTableIndex: 1 },
        { ID: 'q7', ContentID: 'c1', InMsec: 1120, OutMsec: 3120, Kind: 2, ColorTableIndex: 1 },
      ],
    })
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('fixture did not open')
    const rows = readRekordboxPlaylistWithPreview(db, share, 'p')
    db.close()
    expect(rows.map((r) => r.preview?.gridDriftMs)).toEqual([0, 250, undefined])
    // The cue at 620 ms is on the second beat of its bar; the loop on c1's third beat is held
    // wherever the DJ wants it, and says nothing.
    expect(rows.map((r) => r.preview?.cueOffBar)).toEqual([undefined, 'some', undefined])
  })
})

describe('coverFileOf', () => {
  const share = '/s'

  it('prefers the 240 px copy rekordbox keeps for its own browser', () => {
    expect(coverFileOf(share, '/PIONEER/Artwork/a/b/artwork.jpg', () => true)).toBe(
      join(share, 'PIONEER/Artwork/a/b/artwork_m.jpg'),
    )
  })

  it('falls back to the full image when the small one is missing', () => {
    expect(
      coverFileOf(share, '/PIONEER/Artwork/a/b/artwork.jpg', (p) => !p.endsWith('_m.jpg')),
    ).toBe(join(share, 'PIONEER/Artwork/a/b/artwork.jpg'))
  })

  it('gives nothing when rekordbox has no artwork file for the track', () => {
    expect(coverFileOf(share, '/PIONEER/Artwork/a/b/artwork.jpg', () => false)).toBeNull()
    expect(coverFileOf(share, null, () => true)).toBeNull()
  })
})

describe('the recently added list', () => {
  const share = '/Users/dj/Library/Pioneer/rekordbox/share'
  const now = new Date(2026, 9, 21, 12)
  let rdb: NonNullable<ReturnType<typeof openRekordboxDb>>

  beforeAll(async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbrecent-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        { ...NIGHT, StockDate: '2026-10-20', CreatedAt: '2026-10-20 09:00:00.000 +00:00' },
        {
          ...PLAY,
          StockDate: '2026-10-20',
          CreatedAt: '2026-10-20 18:00:00.000 +00:00',
          ArtistID: 'a1',
        },
        { ...SPOTIFY, StockDate: '2026-10-01' },
        {
          ID: 'edge',
          FolderPath: '/Volumes/NoSuchNAS/Music/Edge.wav',
          FileType: 11,
          Title: 'Edge',
          Length: 200,
          StockDate: '2026-09-21',
        },
        {
          ID: 'old',
          FolderPath: '/Volumes/NoSuchNAS/Music/Old.wav',
          FileType: 11,
          Title: 'Old',
          Length: 200,
          StockDate: '2026-09-20',
        },
        { ...GONE, StockDate: '2026-10-19' },
        { ...SEP, StockDate: '2026-10-18' },
        {
          ID: 'undated',
          FolderPath: '/Volumes/NoSuchNAS/Music/Undated.wav',
          FileType: 11,
          Title: 'Undated',
          Length: 0,
        },
      ],
      keys: [
        { ID: 'k1', ScaleName: '4B' },
        { ID: 'k2', ScaleName: '8A' },
      ],
      artists: [{ ID: 'a1', Name: '2 Fabiola' }],
      playlists: [],
      links: [],
      cueRows: [{ ID: 'q1', ContentID: 'c2', InMsec: 1000, Kind: 1, ColorTableIndex: 1 }],
    })
    const opened = openRekordboxDb(path, { readonly: true })
    if (!opened) throw new Error('fixture did not open')
    rdb = opened
  })

  afterAll(() => rdb.close())

  it('lists the tracks that entered the collection in the last 30 days, newest first, the order the DJ added them', () => {
    const rows = readRekordboxPlaylistWithPreview(rdb, share, RECENTLY_ADDED_ID, () => false, now)
    expect(rows.map((r) => r.contentId)).toEqual(['c2', 'c1', 'c3', 'edge'])
  })

  it('counts what the list will show, so the tree number matches its rows', () => {
    expect(readRecentlyAddedCount(rdb, now)).toBe(4)
  })

  it('lists the whole collection for the tracks no playlist holds, newest first, the undated last', () => {
    const rows = readRekordboxPlaylistWithPreview(rdb, share, ALL_TRACKS_ID, () => false, now)
    expect(rows.map((r) => r.contentId)).toEqual(['c2', 'c1', 'c3', 'edge', 'old', 'undated'])
    expect(rows[0]?.preview?.cues).toEqual([{ ms: 1000, kind: 1, color: 1 }])
  })

  it('counts the whole collection, so the tree number matches the rows', () => {
    expect(readRekordboxTrackCount(rdb)).toBe(6)
  })

  it('lists the collection as title, artist and content id for matching a pasted tracklist', () => {
    const rows = readRekordboxCollection(rdb)
    expect(rows).toHaveLength(5)
    expect(rows.find((r) => r.contentId === 'c2')).toEqual({
      contentId: 'c2',
      path: PLAY.FolderPath,
      title: 'Play This Song (Transformix)',
      artist: '2 Fabiola',
      durationSec: 338,
      bpm: 138.07,
      key: '8A',
      playCount: 0,
      addedAt: new Date(2026, 9, 20).getTime(),
    })
    expect(rows.find((r) => r.contentId === 'edge')?.artist).toBe('')
  })

  it('tells the day rekordbox added each track, for the smart lists', () => {
    const rows = readRekordboxCollection(rdb)
    const dated = rows.find((r) => r.contentId === 'edge')?.addedAt ?? 0
    expect(new Date(dated).getHours()).toBe(0)
    expect(rows.find((r) => r.contentId === 'undated')).not.toHaveProperty('addedAt')
  })

  it('reads the tempo into the collection so Matching can rank sound-alikes by what mixes', () => {
    expect(readRekordboxCollection(rdb).find((r) => r.contentId === 'c1')?.bpm).toBe(150)
  })

  it('leaves bpm and key out when rekordbox has not analysed the track', () => {
    const edge = readRekordboxCollection(rdb).find((r) => r.contentId === 'edge')
    expect(edge).not.toHaveProperty('bpm')
    expect(edge).not.toHaveProperty('key')
  })

  // A Matching partner named from the collection shows its key pill like the others, so the row
  // does not grow when rekordbox's Matching playlist is read again.
  it('carries the key of a track that has one and leaves it out otherwise', () => {
    const rows = readRekordboxCollection(rdb)
    expect(rows.find((r) => r.contentId === 'c1')?.key).toBe('4B')
    expect(rows.find((r) => r.contentId === 'old')).not.toHaveProperty('key')
  })

  it('reads the track length into durationSec', () => {
    expect(readRekordboxCollection(rdb).find((r) => r.contentId === 'c2')?.durationSec).toBe(338)
  })

  it('leaves durationSec undefined when the length is missing or zero', () => {
    expect(
      readRekordboxCollection(rdb).find((r) => r.contentId === 'undated')?.durationSec,
    ).toBeUndefined()
  })

  it('leaves streamed tracks out of the collection, since a playlist add refuses them', () => {
    expect(readRekordboxCollection(rdb).map((r) => r.contentId)).not.toContain(SPOTIFY.ID)
  })

  it('gives its rows what any playlist row has, so they open, play and show cues alike', () => {
    const [play, night, streamed] = readRekordboxPlaylistWithPreview(
      rdb,
      share,
      RECENTLY_ADDED_ID,
      () => false,
      now,
    )
    expect(play).toMatchObject({
      path: PLAY.FolderPath,
      separator: false,
      contentId: 'c2',
      meta: { bpm: '138.07', key: '8A', rating: 100 },
      preview: {
        title: 'Play This Song (Transformix)',
        artist: '2 Fabiola',
        durationSec: 338,
        cues: [{ ms: 1000, kind: 1, color: 1 }],
      },
    })
    expect(night.preview?.title).toBe('Night Train (Extended Mix)')
    expect(streamed).toMatchObject({ path: null, separator: false })
  })
})

describe('rekordbox smart playlists', () => {
  const share = '/Users/dj/Library/Pioneer/rekordbox/share'
  const now = new Date(2026, 10, 14, 16)
  const electronic = `<NODE Id="900" LogicalOperator="1" AutomaticUpdate="0"><CONDITION PropertyName="genre" Operator="1" ValueUnit="" ValueLeft="Electronic" ValueRight=""/></NODE>`
  const unknown = `<NODE Id="901" LogicalOperator="1" AutomaticUpdate="0"><CONDITION PropertyName="lyrics" Operator="1" ValueUnit="" ValueLeft="x" ValueRight=""/></NODE>`
  let rdb: NonNullable<ReturnType<typeof openRekordboxDb>>

  beforeAll(async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbsmart-')), 'master.db')
    writeRekordboxPlaylistFixture(path, {
      content: [
        { ...NIGHT, GenreID: 'g1', StockDate: '2026-10-20' },
        { ...PLAY, GenreID: 'g1', StockDate: '2026-11-02' },
        { ...GONE, GenreID: 'g1' },
        { ...SEP, GenreID: 'g1' },
        { ...SPOTIFY, GenreID: 'g1' },
        {
          ID: 'house',
          FolderPath: '/Volumes/NoSuchNAS/Music/House.wav',
          FileType: 11,
          Title: 'House',
          Length: 200,
          GenreID: 'g2',
        },
      ],
      keys: [],
      genres: [
        { ID: 'g1', Name: 'Electronic' },
        { ID: 'g2', Name: 'House' },
      ],
      playlists: [
        {
          ID: '900',
          Name: 'Electronic',
          Attribute: 4,
          ParentID: 'root',
          Seq: 1,
          SmartList: electronic,
        },
        { ID: '901', Name: 'Lyrics', Attribute: 4, ParentID: 'root', Seq: 2, SmartList: unknown },
        { ID: '902', Name: 'House', Attribute: 0, ParentID: 'root', Seq: 3 },
      ],
      links: [{ PlaylistID: '902', ContentID: 'house', TrackNo: 1 }],
    })
    const opened = openRekordboxDb(path, { readonly: true })
    if (!opened) throw new Error('fixture did not open')
    rdb = opened
  })

  afterAll(() => rdb.close())

  it('lists a smart playlist without counting its tracks, since each count scanned the whole collection and froze opening rekordbox for minutes', () => {
    expect(readRekordboxTree(rdb, now)).toEqual([
      { id: '900', name: 'Electronic', kind: 'playlist', smart: true },
      { id: '902', name: 'House', kind: 'playlist', count: 1 },
    ])
  })

  // The blank separator file is one more track to rekordbox: Prueba 2 with Date Created
  // > 2025-11-01 showed 679 on Vicent's collection, and the 679th was that file.
  it('opens a smart playlist on every track its rules match, the blank separator file among them as rekordbox counts it', () => {
    const rows = readRekordboxPlaylistWithPreview(rdb, share, '900', () => false, now)
    expect(rows).toHaveLength(3)
  })

  it('leaves out a smart playlist with a rule Surco cannot read, rather than listing the wrong tracks', () => {
    expect(readRekordboxTree(rdb, now).map((n) => n.id)).not.toContain('901')
  })

  // Measured on Vicent's collection: Prueba 2 matched 2114 rows, rekordbox showed 2113, and the
  // one left out was the Spotify track.
  it('leaves streamed tracks out, as rekordbox does in its smart playlists', () => {
    const rows = readRekordboxPlaylistWithPreview(rdb, share, '900', () => false, now)
    expect(rows.map((r) => r.contentId)).not.toContain('c3')
  })

  it('opens a smart playlist on the tracks its rules match, newest first', () => {
    const rows = readRekordboxPlaylistWithPreview(rdb, share, '900', () => false, now)
    expect(rows.map((r) => r.contentId)).toEqual(['c2', 'c1', 'sep'])
  })
})

// The queue view asks for every entry the queue brings into a playlist: a whole collection
// dragged in names more entries than SQLite binds in one statement (32766).
describe('readEntriesOfContent', () => {
  it('reads more entries than one statement binds, newest first as one query lists them', () => {
    const db = new Database(':memory:')
    db.exec(`
      CREATE TABLE djmdContent (ID VARCHAR(255) PRIMARY KEY, FolderPath VARCHAR(255),
        Title VARCHAR(255), ArtistID VARCHAR(255), KeyID VARCHAR(255), BPM INTEGER, Length INTEGER,
        FileType INTEGER, Rating INTEGER, DJPlayCount INTEGER, StockDate VARCHAR(255),
        ImagePath VARCHAR(255), AnalysisDataPath VARCHAR(255), rb_local_deleted INTEGER DEFAULT 0,
        created_at DATETIME);
      CREATE TABLE djmdArtist (ID VARCHAR(255) PRIMARY KEY, Name VARCHAR(255));
      CREATE TABLE djmdKey (ID VARCHAR(255) PRIMARY KEY, ScaleName VARCHAR(255));
      CREATE TABLE djmdCue (ID VARCHAR(255) PRIMARY KEY, ContentID VARCHAR(255), InMsec INTEGER,
        OutMsec INTEGER, Kind INTEGER, ColorTableIndex INTEGER, rb_local_deleted INTEGER DEFAULT 0);
      INSERT INTO djmdArtist VALUES ('a', 'Sister Nancy');
    `)
    const count = 33000
    const insert = db.prepare(
      `INSERT INTO djmdContent (ID, FolderPath, Title, ArtistID, Length, FileType, StockDate, created_at)
        VALUES (?, ?, ?, 'a', 300, 11, ?, ?)`,
    )
    db.transaction(() => {
      for (let i = 0; i < count; i++)
        insert.run(
          `c${i}`,
          `/m/${i}.wav`,
          `T${i}`,
          `2026-0${1 + (i % 9)}-01`,
          `2026-01-01 00:00:${String(i).padStart(6, '0')}`,
        )
      db.prepare(`INSERT INTO djmdCue VALUES ('q', 'c${count - 1}', 1000, -1, 0, 1, 0)`).run()
    })()
    const ids = Array.from({ length: count }, (_, i) => `c${i}`)
    const rows = readEntriesOfContent(db, '/share', ids, () => false)
    const newestFirst = [...ids].sort(
      (a, b) =>
        (Number(b.slice(1)) % 9) - (Number(a.slice(1)) % 9) ||
        Number(b.slice(1)) - Number(a.slice(1)),
    )
    expect(rows.map((r) => r.contentId)).toEqual(newestFirst)
    expect(rows.find((r) => r.contentId === `c${count - 1}`)?.preview).toMatchObject({
      title: `T${count - 1}`,
      artist: 'Sister Nancy',
      cues: [{ ms: 1000, kind: 0, color: 1 }],
    })
    db.close()
  })
})
