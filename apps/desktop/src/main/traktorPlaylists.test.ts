import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { camelotOf } from '../shared/camelot'
import { HOT_KINDS } from '../shared/cueRules'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import { traktorContentId } from '../shared/traktorContent'
import { rekordboxColorOf } from './traktorNmlCues'
import {
  nmlPath,
  readTraktorCollection,
  readTraktorMembership,
  readTraktorPlayedTogether,
  readTraktorPlaylist,
  readTraktorRecentCount,
  readTraktorTrackCount,
  readTraktorTree,
  TRAKTOR_TYPE_COLOR,
  traktorMembershipOf,
  traktorSeparatorKey,
} from './traktorPlaylists'

const TRAKTOR_4 = readFileSync(
  join(import.meta.dirname, 'fixtures', 'traktor-pro-4-collection.nml'),
  'utf8',
)

interface Track {
  file: string
  playtime?: string
  volume?: string
  dir?: string
  title?: string
  artist?: string
  imported?: string
  info?: string
  extra?: string
}

const entryOf = (t: Track) =>
  `<ENTRY TITLE="${t.title ?? t.file}" ARTIST="${t.artist ?? ''}"><LOCATION DIR="${t.dir ?? '/:Users/:dj/:Music/:'}" FILE="${t.file}" VOLUME="${t.volume ?? 'Macintosh HD'}" VOLUMEID="v"></LOCATION><INFO PLAYTIME="${t.playtime ?? '200'}" PLAYTIME_FLOAT="200.500000" IMPORT_DATE="${t.imported ?? '2020/1/1'}"${t.info ?? ''}></INFO>${t.extra ?? ''}</ENTRY>`

const keyOf = (t: Track) =>
  `${t.volume ?? 'Macintosh HD'}${t.dir ?? '/:Users/:dj/:Music/:'}${t.file}`

const playlist = (name: string, uuid: string, tracks: Track[]) =>
  `<NODE TYPE="PLAYLIST" NAME="${name}"><PLAYLIST ENTRIES="${tracks.length}" TYPE="LIST" UUID="${uuid}">${tracks
    .map((t) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${keyOf(t)}"></PRIMARYKEY></ENTRY>`)
    .join('')}</PLAYLIST></NODE>`

const folder = (name: string, children: string[]) =>
  `<NODE TYPE="FOLDER" NAME="${name}"><SUBNODES COUNT="${children.length}">${children.join('')}</SUBNODES></NODE>`

const smartlist = (name: string) =>
  `<NODE TYPE="SMARTLIST" NAME="${name}"><SMARTLIST UUID="s1"><SEARCH_EXPRESSION VERSION="1" QUERY="$RATING &gt; 3"></SEARCH_EXPRESSION></SMARTLIST></NODE>`

const nml = (tracks: Track[], nodes: string[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><COLLECTION ENTRIES="${tracks.length}">${tracks
    .map(entryOf)
    .join('')}</COLLECTION><PLAYLISTS>${folder('$ROOT', nodes)}</PLAYLISTS></NML>`

const A: Track = { file: 'a.mp3', title: 'Alpha', artist: 'Ann' }
const B: Track = { file: 'b.flac', title: 'Beta', artist: 'Bob' }
const C: Track = { file: 'c.aiff', title: 'Gamma', artist: 'Cy', volume: 'Stick', dir: '/:Sets/:' }

describe('readTraktorTree', () => {
  it('draws the playlists and folders in the order Traktor shows them, under its hidden root', () => {
    const tree = readTraktorTree(
      nml(
        [A, B],
        [
          playlist('Preparation', 'p0', []),
          folder('Djotas', [playlist('Friday', 'p1', [A, B]), folder('Old', [])]),
        ],
      ),
    )
    expect(tree).toEqual([
      { id: 'p0', name: 'Preparation', kind: 'playlist', count: 0 },
      {
        id: 'folder:Djotas',
        name: 'Djotas',
        kind: 'folder',
        count: 2,
        children: [
          { id: 'p1', name: 'Friday', kind: 'playlist', count: 2 },
          { id: 'folder:Djotas/Old', name: 'Old', kind: 'folder', count: 0, children: [] },
        ],
      },
    ])
  })

  it('leaves out smart playlists, whose tracks come from a search Surco cannot run', () => {
    const tree = readTraktorTree(nml([A], [smartlist('Top rated'), playlist('Friday', 'p1', [A])]))
    expect(tree.map((n) => n.name)).toEqual(['Friday'])
  })

  it('reads names the way Traktor escaped them, so "Drum & Bass" is not shown as "&amp;"', () => {
    const tree = readTraktorTree(nml([], [playlist('Drum &amp; Bass', 'p1', [])]))
    expect(tree[0].name).toBe('Drum & Bass')
  })

  it('reads a collection with no playlists at all as an empty tree, not a failure', () => {
    expect(readTraktorTree(TRAKTOR_4)).toEqual([])
  })
})

describe('rows and separators', () => {
  const SEP: Track = { file: 'blank.mp3', title: '', playtime: '1' }
  const doc = nml(
    [A, B, SEP],
    [playlist('Friday', 'fri', [A, SEP, B, SEP]), playlist('Sat', 'sat', [SEP, A])],
  )

  it('names each row by its playlist and place, the link the list and its edits use', () => {
    expect(readTraktorPlaylist(doc, 'fri', 'Macintosh HD').map((e) => e.linkId)).toEqual([
      'fri:0:Macintosh HD/:Users/:dj/:Music/:a.mp3',
      'fri:1:Macintosh HD/:Users/:dj/:Music/:blank.mp3',
      'fri:2:Macintosh HD/:Users/:dj/:Music/:b.flac',
      'fri:3:Macintosh HD/:Users/:dj/:Music/:blank.mp3',
    ])
  })

  it('marks the DJ separator rows, a blank file of a second or two, as rekordbox does', () => {
    expect(readTraktorPlaylist(doc, 'fri', 'Macintosh HD').map((e) => e.separator)).toEqual([
      false,
      true,
      false,
      true,
    ])
  })

  // A playlist built from Matching holds a break between every block; counting them would
  // tell the DJ a set is longer than its music, unlike every other program's tree.
  it('counts only the real tracks of a playlist in the tree, as every other program does', () => {
    expect(readTraktorTree(doc).map((n) => [n.name, n.count])).toEqual([
      ['Friday', 2],
      ['Sat', 1],
    ])
  })

  // The list shows a row per copy, as Traktor does: a count of distinct tracks would read
  // one short of the rows under it.
  it('counts a track the playlist holds twice twice in the tree, one per row', () => {
    const twice = nml([A, B, SEP], [playlist('Friday', 'fri', [A, B, SEP, A])])
    expect(readTraktorTree(twice).map((n) => [n.name, n.count])).toEqual([['Friday', 3]])
  })

  it('finds the separator the DJ uses most, to copy it when one is inserted', () => {
    expect(traktorSeparatorKey(doc)).toBe('Macintosh HD/:Users/:dj/:Music/:blank.mp3')
    expect(traktorSeparatorKey(nml([A], [playlist('L', 'l', [A])]))).toBeNull()
  })

  it('names a second folder of the same name apart in the tree', () => {
    const twins = readTraktorTree(nml([], [folder('Sets', []), folder('Sets', [])]))
    expect(twins.map((n) => n.id)).toEqual(['folder:Sets', 'folder:Sets#2'])
  })
})

describe('readTraktorPlaylist', () => {
  it('lists the tracks in the playlist order with the file each one points at', () => {
    const entries = readTraktorPlaylist(
      nml([A, B, C], [playlist('Friday', 'p1', [B, C, A])]),
      'p1',
      'Macintosh HD',
    )
    expect(entries.map((e) => e.path)).toEqual([
      '/Users/dj/Music/b.flac',
      '/Volumes/Stick/Sets/c.aiff',
      '/Users/dj/Music/a.mp3',
    ])
    expect(entries[0].preview).toMatchObject({ title: 'Beta', artist: 'Bob', durationSec: 200.5 })
  })

  // The list paints a row from the art its program already keeps, and only a row with
  // nothing to paint needs its file's cover read in full. Traktor names its thumbnail of a
  // track's cover in COVERARTID; a cover its cache does not hold is left out, not drawn broken.
  it('points the row at the cover thumbnail Traktor keeps, when its cache holds one', () => {
    const covered: Track = { ...A, info: ' COVERARTID="042/ABCDEF"' }
    const missing: Track = { ...B, info: ' COVERARTID="042/GONE"' }
    const doc = nml([covered, missing, C], [playlist('L', 'p1', [covered, missing, C])])
    const coverUrlOf = (id: string) => (id === '042/ABCDEF' ? `thumb:${id}` : undefined)

    const entries = readTraktorPlaylist(doc, 'p1', 'Macintosh HD', undefined, coverUrlOf)

    expect(entries.map((e) => e.preview?.coverUrl)).toEqual([
      'thumb:042/ABCDEF',
      undefined,
      undefined,
    ])
  })

  it('finds a file on a Windows drive, where Traktor stores the drive letter as the volume', () => {
    const W: Track = { file: 'w.mp3', volume: 'D:', dir: '/:Music/:' }
    const [entry] = readTraktorPlaylist(nml([W], [playlist('L', 'p1', [W])]), 'p1', '')
    expect(entry.path).toBe('D:\\Music\\w.mp3')
  })

  it('carries the BPM and stars Traktor holds, on the 0-100 scale every source fills from', () => {
    const rated: Track = {
      ...A,
      info: ' RANKING="153"',
      extra: '<TEMPO BPM="124.000496" BPM_QUALITY="100.000000"></TEMPO>',
    }
    const [entry] = readTraktorPlaylist(nml([rated], [playlist('L', 'p1', [rated])]), 'p1', '')
    expect(entry.meta).toEqual({
      bpm: '124',
      rating: 60,
      addedAt: new Date(2020, 0, 1).getTime(),
    })
  })

  it('carries the play count Traktor holds so a session can tell played tracks from new ones', () => {
    const played: Track = { ...A, info: ' PLAYCOUNT="7"' }
    const [entry] = readTraktorPlaylist(nml([played], [playlist('L', 'p1', [played])]), 'p1', '')
    expect(entry.meta.playCount).toBe(7)
  })

  it('leaves the play count out when Traktor has none', () => {
    const [entry] = readTraktorPlaylist(nml([A], [playlist('L', 'p1', [A])]), 'p1', '')
    expect(entry.meta).not.toHaveProperty('playCount')
  })

  it('reads the key Traktor detected whatever notation it shows, so the session can mix harmonically', () => {
    const keyed: Track = {
      ...A,
      info: ' KEY="6m"',
      extra: '<MUSICAL_KEY VALUE="20"></MUSICAL_KEY>',
    }
    const major: Track = { ...B, info: ' KEY="7d"', extra: '<MUSICAL_KEY VALUE="6"></MUSICAL_KEY>' }
    const rows = readTraktorPlaylist(
      nml([keyed, major], [playlist('L', 'p1', [keyed, major])]),
      'p1',
      '',
    )
    expect(rows.map((row) => camelotOf(row.meta.key))).toEqual(['1A', '2B'])
  })

  it('falls back to the key text when Traktor never analysed it, as a key tag from Mixed In Key', () => {
    const tagged: Track = { ...A, info: ' KEY="8A"' }
    const [entry] = readTraktorPlaylist(nml([tagged], [playlist('L', 'p1', [tagged])]), 'p1', '')
    expect(camelotOf(entry.meta.key)).toBe('8A')
  })

  it('gives the hot cues on the row the letters the editor uses, button 2 as A, and leaves button 1 out', () => {
    const cued: Track = {
      ...A,
      extra:
        '<CUE_V2 NAME="AutoGrid" TYPE="4" START="16.2" LEN="0" REPEATS="-1" HOTCUE="-1"><GRID BPM="124"></GRID></CUE_V2>' +
        '<CUE_V2 NAME="AutoGrid" TYPE="0" START="16.2" LEN="0" REPEATS="-1" HOTCUE="0" COLOR="#FFFFFF"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." TYPE="0" START="8088.7" LEN="0" REPEATS="-1" HOTCUE="2"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." TYPE="0" START="30000" LEN="0" REPEATS="-1" HOTCUE="-1"></CUE_V2>',
    }
    const [entry] = readTraktorPlaylist(nml([cued], [playlist('L', 'p1', [cued])]), 'p1', '')
    expect(entry.preview?.cues).toEqual([
      { ms: 8088.7, kind: HOT_KINDS[1], color: rekordboxColorOf(TRAKTOR_TYPE_COLOR[0]) },
      { ms: 30000, kind: 0, color: null },
    ])
  })

  it('measures how far each row’s cues sit from the grid Traktor extends from its marker, so the list can show the ones that fire off the beat', () => {
    const grid =
      '<CUE_V2 NAME="AutoGrid" TYPE="4" START="16.2" LEN="0" REPEATS="-1" HOTCUE="-1"><GRID BPM="124"></GRID></CUE_V2>'
    const cue = (start: number, hotcue: number) =>
      `<CUE_V2 NAME="n.n." TYPE="0" START="${start}" LEN="0" REPEATS="-1" HOTCUE="${hotcue}"></CUE_V2>`
    const beat = 60000 / 124
    const onGrid: Track = {
      ...A,
      extra: grid + cue(16.2 + 16 * beat, 2) + cue(16.2 + 64 * beat, -1),
    }
    const offGrid: Track = { ...B, extra: grid + cue(16.2 + 16 * beat, 2) + cue(8088.7, 3) }
    const gridless: Track = { ...A, file: 'c.mp3', extra: cue(8088.7, 2) }
    const tracks = [onGrid, offGrid, gridless]
    const rows = readTraktorPlaylist(nml(tracks, [playlist('L', 'p1', tracks)]), 'p1', '')
    const [on, off, none] = rows.map((r) => r.preview?.gridDriftMs)
    expect(on).toBeCloseTo(0, 6)
    expect(off).toBeCloseTo(153.31, 2)
    expect(none).toBeUndefined()
  })

  it('paints each hot cue in the colour Traktor gives its type, since Traktor stores no colour of its own for them', () => {
    const djotas: Track = {
      ...A,
      extra:
        '<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="0" START="11.333358" LEN="0.000000" REPEATS="-1" HOTCUE="0" COLOR="#FFFFFF"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="3" START="13739.225711" LEN="0.000000" REPEATS="-1" HOTCUE="1"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="0" START="92674.606740" LEN="0.000000" REPEATS="-1" HOTCUE="2"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="1" START="133858.283798" LEN="0.000000" REPEATS="-1" HOTCUE="3"></CUE_V2>' +
        '<CUE_V2 NAME="n.n." DISPL_ORDER="0" TYPE="5" START="187053.866666" LEN="1715.986544" REPEATS="-1" HOTCUE="4"></CUE_V2>',
    }
    const [entry] = readTraktorPlaylist(nml([djotas], [playlist('L', 'p1', [djotas])]), 'p1', '')
    expect(entry.preview?.cues.map((c) => c.color)).toEqual([
      rekordboxColorOf(TRAKTOR_TYPE_COLOR[3]),
      rekordboxColorOf(TRAKTOR_TYPE_COLOR[0]),
      rekordboxColorOf(TRAKTOR_TYPE_COLOR[1]),
      rekordboxColorOf(TRAKTOR_TYPE_COLOR[5]),
    ])
    expect(new Set(entry.preview?.cues.map((c) => c.color)).size).toBe(4)
  })

  it('names each row by the key Traktor uses for it, so the editor finds its entry', () => {
    const odd: Track = { file: 'R&amp;B.mp3' }
    const [entry] = readTraktorPlaylist(nml([odd], [playlist('L', 'p1', [odd])]), 'p1', '')
    expect(entry.contentId).toBe(traktorContentId('Macintosh HD/:Users/:dj/:Music/:R&B.mp3'))
  })

  it('keeps a row whose track is missing from the collection as one with no file, so the count stays honest', () => {
    const entries = readTraktorPlaylist(
      nml([A], [playlist('L', 'p1', [A, B])]),
      'p1',
      'Macintosh HD',
    )
    expect(entries.map((e) => e.path)).toEqual(['/Users/dj/Music/a.mp3', null])
  })

  it('reads an unknown playlist as empty', () => {
    expect(readTraktorPlaylist(nml([A], []), 'nope', '')).toEqual([])
  })
})

describe('recently added', () => {
  const now = new Date(2026, 9, 26, 12)
  const tracks: Track[] = [
    { ...A, imported: '2026/10/20' },
    { ...B, imported: '2026/9/26' },
    { ...C, imported: '2026/9/25' },
    { file: 'd.mp3', imported: '2026/10/20' },
  ]

  it('counts the tracks imported in the last 30 days, as the rekordbox and Engine tabs do', () => {
    expect(readTraktorRecentCount(nml(tracks, []), now)).toBe(3)
  })

  it('lists them newest first, the later import of the same day ahead', () => {
    const entries = readTraktorPlaylist(nml(tracks, []), RECENTLY_ADDED_ID, 'Macintosh HD', now)
    expect(entries.map((e) => e.path)).toEqual([
      '/Users/dj/Music/d.mp3',
      '/Users/dj/Music/a.mp3',
      '/Users/dj/Music/b.flac',
    ])
  })

  // Surco adds its separator to the collection dated the day it is first used, so it would
  // top Recently added as a nameless second of silence.
  it('leaves a separator imported lately out, as All tracks does', () => {
    const doc = nml(
      [...tracks, { file: 'sep.mp3', title: '', playtime: '1', imported: '2026/10/25' }],
      [],
    )
    expect(readTraktorRecentCount(doc, now)).toBe(3)
    expect(
      readTraktorPlaylist(doc, RECENTLY_ADDED_ID, 'Macintosh HD', now).map((e) => e.path),
    ).not.toContain('/Users/dj/Music/sep.mp3')
  })
})

describe('all tracks', () => {
  const separator: Track = { file: 'sep.mp3', title: '', playtime: '1' }
  const tracks: Track[] = [
    { ...A, imported: '2019/3/1' },
    { ...B, imported: '2024/5/2' },
    separator,
    { ...C, imported: '2024/5/2' },
  ]
  const doc = nml(tracks, [playlist('Fri', 'fri', [A])])

  it('counts the whole collection, so a track in no playlist can still be found', () => {
    expect(readTraktorTrackCount(doc)).toBe(3)
  })

  it('lists the collection as title, artist and content id for matching a pasted tracklist', () => {
    const rows = readTraktorCollection(doc, 'Macintosh HD')
    expect(rows).toHaveLength(3)
    expect(rows.find((r) => r.path === '/Users/dj/Music/a.mp3')).toEqual({
      contentId: traktorContentId('Macintosh HD/:Users/:dj/:Music/:a.mp3'),
      path: '/Users/dj/Music/a.mp3',
      title: 'Alpha',
      artist: 'Ann',
      durationSec: 200.5,
      playCount: 0,
      addedAt: new Date(2019, 2, 1).getTime(),
    })
  })

  it('tells the day Traktor imported each track, for the smart lists', () => {
    const rows = readTraktorCollection(
      nml(
        [
          { ...A, imported: '2024/5/2' },
          { ...B, imported: '' },
        ],
        [],
      ),
      '',
    )
    expect(rows.find((r) => r.title === 'Alpha')?.addedAt).toBe(new Date(2024, 4, 2).getTime())
    expect(rows.find((r) => r.title !== 'Alpha')).not.toHaveProperty('addedAt')
  })

  it('says how many times Traktor played each track, none included, for the smart lists', () => {
    const played: Track = { ...A, info: ' PLAYCOUNT="7"' }
    const playsOf = (t: Track) => readTraktorCollection(nml([t], []), '')[0].playCount
    expect(playsOf(played)).toBe(7)
    expect(playsOf(A)).toBe(0)
  })

  it('reads the track length into durationSec, from the float playtime when Traktor wrote one', () => {
    expect(readTraktorCollection(doc, 'Macintosh HD')[0].durationSec).toBe(200.5)
  })

  it('leaves durationSec undefined when the length is missing or zero', () => {
    const lengthOf = (info: string) =>
      readTraktorCollection(
        `<NML VERSION="20"><COLLECTION ENTRIES="1"><ENTRY TITLE="t"><LOCATION DIR="/:m/:" FILE="t.mp3" VOLUME="HD" VOLUMEID="v"></LOCATION><INFO${info}></INFO></ENTRY></COLLECTION></NML>`,
        'HD',
      )[0].durationSec
    expect(lengthOf('')).toBeUndefined()
    expect(lengthOf(' PLAYTIME="0" PLAYTIME_FLOAT="0.000000"')).toBeUndefined()
    expect(lengthOf(' PLAYTIME="241"')).toBe(241)
  })

  it('lists every track newest first and leaves the separator files out', () => {
    expect(readTraktorPlaylist(doc, ALL_TRACKS_ID, 'Macintosh HD').map((e) => e.path)).toEqual([
      '/Volumes/Stick/Sets/c.aiff',
      '/Users/dj/Music/b.flac',
      '/Users/dj/Music/a.mp3',
    ])
  })
})

describe('nmlPath', () => {
  it('reads the collection the DJ set in Settings, since it may not live where Traktor puts it', () => {
    expect(
      nmlPath(
        '/local/collection.nml',
        () => ['/docs/collection.nml'],
        () => true,
      ),
    ).toBe('/local/collection.nml')
  })

  it('does not look for other Traktors while the collection set in Settings is there, as it is asked once per track', () => {
    const detect = vi.fn(() => ['/docs/collection.nml'])
    nmlPath('/local/collection.nml', detect, () => true)
    expect(detect).not.toHaveBeenCalled()
  })

  it('falls back to the newest Traktor found on the machine when none is set or it is gone', () => {
    const exists = (p: string) => p !== '/gone.nml' && p !== '/docs/4.5/collection.nml'
    expect(
      nmlPath('/gone.nml', () => ['/docs/4.5/collection.nml', '/docs/4.4/collection.nml'], exists),
    ).toBe('/docs/4.4/collection.nml')
    expect(nmlPath('', () => [], exists)).toBe('')
  })
})

describe('readTraktorMembership', () => {
  const doc = nml(
    [A, B, C],
    [
      playlist('HISTORY', 'hist', [A]),
      folder('Sets', [playlist('Friday', 'fri', [A, B, A])]),
      playlist('Warmup', 'warm', [A]),
    ],
  )

  it('names each playlist holding the file once, so the field shows the chips the DJ set in Traktor', () => {
    expect(
      readTraktorMembership(
        doc,
        ['/Users/dj/Music/a.mp3', '/Users/dj/Music/b.flac', '/Volumes/Stick/Sets/c.aiff'],
        'Macintosh HD',
      ),
    ).toEqual({
      '/Users/dj/Music/a.mp3': ['fri', 'warm'],
      '/Users/dj/Music/b.flac': ['fri'],
      '/Volumes/Stick/Sets/c.aiff': [],
    })
  })

  it('answers a whole selection from one pass over the playlists, since asking each file against every list froze a selection of thousands', () => {
    const playlistsOf = traktorMembershipOf(doc, 'Macintosh HD')
    expect(playlistsOf('/Users/dj/Music/a.mp3')).toEqual(['fri', 'warm'])
    expect(playlistsOf('/Users/dj/Music/b.flac')).toEqual(['fri'])
    expect(playlistsOf('/Volumes/Stick/Sets/c.aiff')).toEqual([])
    expect(playlistsOf('/Users/dj/Music/z.mp3')).toBeUndefined()
  })

  it('leaves out a file Traktor does not have, so the field can say it is not in Traktor', () => {
    expect(readTraktorMembership(doc, ['/Users/dj/Music/z.mp3'], 'Macintosh HD')).toEqual({})
  })
})

describe('readTraktorPlayedTogether', () => {
  const SEP: Track = { file: 'blank.mp3', title: '', playtime: '1' }
  const GONE: Track = { file: 'gone.mp3' }
  const doc = nml(
    [A, B, C, SEP],
    [
      folder('Sesiones', [
        playlist('Friday', 'fri', [A, SEP, B, SEP]),
        playlist('Sat', 'sat', [SEP, A]),
        playlist('Run', 'run', [A, B, GONE, C]),
      ]),
    ],
  )

  it('reads every session in one pass, split where a separator or a missing track breaks the run, so opening Traktor no longer parses the collection once per session', () => {
    expect(readTraktorPlayedTogether(doc, ['fri', 'sat', 'run', 'nope'], 'Macintosh HD')).toEqual([
      ['/Users/dj/Music/a.mp3'],
      ['/Users/dj/Music/b.flac'],
      ['/Users/dj/Music/a.mp3'],
      ['/Users/dj/Music/a.mp3', '/Users/dj/Music/b.flac'],
      ['/Volumes/Stick/Sets/c.aiff'],
    ])
  })
})
