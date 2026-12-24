import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

let locations: Record<string, { path: string; modified: string }> = {}
const access = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('node:fs/promises', async (real) => ({ ...(await real<object>()), access }))
vi.mock('./appleMusicPlaylistCache', () => ({
  loadTrackLocations: () => ({ ...locations }),
  saveTrackLocations: (next: typeof locations) => {
    locations = next
  },
}))

import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import {
  buildEntriesScript,
  buildLibraryPlaylistScript,
  buildPlaylistDumpScript,
  buildPlaylistMembersScript,
  buildPlaylistTracksScript,
  buildRecentCountScript,
  EXISTS_TIMEOUT_MS,
  entryForFile,
  fileExists,
  musicRecentSince,
  parseNetworkMounts,
  parsePlaylistDump,
  parsePlaylistMembers,
  parsePlaylistTracks,
  readAppleMusicEntry,
  readLibraryPlaylist,
} from './appleMusicPlaylists'
import { MUSIC_CLOSED, whileMusicOpen } from './applemusic'

// Fields are unit-separated and rows record-separated, matching what the script emits:
// grouping and comment are user-typed and can hold both a tab and a newline.
const US = '\u001f'
const RS = '\u001e'
const GS = '\u001d'
function trackRow(path: string, persistentId = ''): string {
  return [path, persistentId, '', '0', '', '0', '0', '0', '0', 'computed'].join(US)
}

// What each field of the AppleScript row is built from, in the order the parser reads them.
function writtenFields(script: string): string[] {
  const line = script.split('\n').find((l) => l.includes('set end of out to')) ?? ''
  return line.split('set end of out to ')[1].split(' & (ASCII character 31) & ')
}

describe('readLibraryPlaylist', () => {
  const PID = 'ABCDEF0123456789'
  const playlist = `1${GS}${['', PID, '', '0', '', '0', '0', '0', '0', 'computed', 'M1'].join(US)}`
  const read = () => {
    const run = vi.fn(async (script: string) =>
      script.includes('location.path') ? `${PID}${US}/m/new.wav` : playlist,
    )
    return { run, result: readLibraryPlaylist('PLAYLIST', run) }
  }

  // The rows are rebuilt to put each file in, and whatever is cut there never reaches the list.
  it('keeps the play count while putting each file into its row', async () => {
    locations = { [PID]: { path: '/m/old.wav', modified: 'M1' } }
    const row = ['', PID, '', '0', '', '0', '0', '0', '0', 'computed', 'M1', '12']

    const tracks = await readLibraryPlaylist('PLAYLIST', async () => `1${GS}${row.join(US)}`)

    expect(tracks.meta['/m/old.wav'].playCount).toBe(12)
  })

  it('keeps the file it resolved before while Music has not modified the track', async () => {
    locations = { [PID]: { path: '/m/old.wav', modified: 'M1' } }
    const { run, result } = read()
    expect((await result).paths).toEqual(['/m/old.wav'])
    expect(run).toHaveBeenCalledTimes(1)
  })

  // Over wifi a cold stat of each track on a NAS took 18 s for 2267 tracks and 9 s again two
  // minutes later (29/11), held the main process's file threads all along, and only caught a
  // file moved outside Surco. Surco's own relinks forget the kept file instead, and one file
  // stands for its whole media folder to catch the library itself having moved.
  it('opens a playlist looking at one kept file per media folder, not at each', async () => {
    const OTHER = '0123456789ABCDEF'
    const row = (pid: string) => ['', pid, '', '0', '', '0', '0', '0', '0', 'computed', 'M1']
    locations = {
      [PID]: { path: '/Volumes/m/Media.localized/Music/A/x/old.wav', modified: 'M1' },
      [OTHER]: { path: '/Volumes/m/Media.localized/Music/B/y/other.wav', modified: 'M1' },
    }
    access.mockClear()
    await readLibraryPlaylist(
      'PLAYLIST',
      vi.fn(async () => `2${GS}${row(PID).join(US)}${RS}${row(OTHER).join(US)}`),
      undefined,
      async () => ['/Volumes/m'],
    )
    expect(access).toHaveBeenCalledTimes(1)
  })
})

describe('parseNetworkMounts', () => {
  // A NAS can be mounted anywhere and an external disk sits under /Volumes like a share: only
  // the file system tells which checks go over the network.
  it('keeps the network shares and leaves the disks of this Mac out', () => {
    const out = [
      '/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)',
      '//GUEST:@MyCloud._smb._tcp.local/Public on /Volumes/Public (smbfs, nodev, nosuid, noowners, mounted by dj)',
      '/dev/disk5s1 on /Volumes/SSD (apfs, local, nodev, nosuid, journaled)',
      'nas:/music on /Users/dj/nas (nfs, nodev, nosuid)',
      'afp_x@nas on /Volumes/Old Share (afpfs, nodev)',
    ].join('\n')
    expect(parseNetworkMounts(out)).toEqual([
      '/Volumes/Public',
      '/Users/dj/nas',
      '/Volumes/Old Share',
    ])
  })
})

describe('fileExists', () => {
  // A NAS asleep behind a mounted share holds a stat for the SMB timeout; the playlist read
  // must not wait that long to trust the files it already knows.
  it('takes the file as there when the disk does not answer in time', async () => {
    vi.useFakeTimers()
    access.mockImplementationOnce(() => new Promise(() => undefined))
    const answer = fileExists('/Volumes/Public/a.wav')
    await vi.advanceTimersByTimeAsync(EXISTS_TIMEOUT_MS)
    vi.useRealTimers()
    expect(await answer).toBe(true)
  })

  it('says a file is gone when the disk answers so', async () => {
    access.mockRejectedValueOnce(new Error('ENOENT'))
    expect(await fileExists('/m/gone.wav')).toBe(false)
  })
})

describe('buildPlaylistDumpScript', () => {
  it('reads the user playlists only, so the whole library and the smart folders Music ships with are not offered as crates', () => {
    const script = buildPlaylistDumpScript()
    expect(script).toContain('every user playlist')
    expect(script).not.toContain('library playlist')
  })

  it('returns empty for a library with no playlists instead of raising -1728 on the property of an empty list', () => {
    // Same shape as buildLibraryDumpScript: asking for a property of every item of an
    // empty list throws "Can't get name of every user playlist (-1728)", which would
    // fail the whole dialog on a fresh Mac rather than opening it empty.
    const script = buildPlaylistDumpScript()
    expect(script).toContain('if (count of userPlaylists) is 0 then return ""')
  })

  it('carries the persistent ID so the chosen playlist is re-found by identity, not by a name the user can rename mid-flow', () => {
    expect(buildPlaylistDumpScript()).toContain('persistent ID')
  })

  it('counts each playlist one at a time, because the bulk form collapses to a single number', () => {
    // Measured against Music on macOS 26: `count of tracks of every user playlist` does
    // NOT return one count per playlist, it returns a single number (0 here). Indexing
    // into that failed the whole dump with "Can't make item 1 of 0 into type Unicode
    // text. (-1700)". Only a per-playlist read gives a count per row.
    const script = buildPlaylistDumpScript()
    expect(script).not.toContain('count of tracks of every user playlist')
    expect(script).toContain('count of tracks of p')
  })

  // Music's own playlist of every song is named by the system language ("Music", "Música"),
  // so only its kind tells it apart from a playlist the user happened to call that.
  it('names the playlist of every song by its kind, not by its name', () => {
    expect(buildPlaylistDumpScript()).toContain('special kind is Music')
  })

  it('hands that playlist back ahead of the rows, where the parser looks for it', () => {
    expect(buildPlaylistDumpScript()).toContain('return libraryId & linefeed & (out as text)')
  })
})

describe('parsePlaylistDump', () => {
  it('reads name, count and persistent ID', () => {
    const rows = parsePlaylistDump('Sesión sábado\t128\tA1B2C3D4E5F60718')
    expect(rows).toEqual([{ name: 'Sesión sábado', count: 128, persistentId: 'A1B2C3D4E5F60718' }])
  })

  it('keeps a playlist whose name contains a tab, peeling the trailing fields instead of splitting left to right', () => {
    // The same hazard parseLibraryDump guards: a left-to-right split would hand back
    // a truncated name and read the rest of the name as the count.
    const rows = parsePlaylistDump('Bases\tNoche\t550\tFFEEDDCCBBAA9988')
    expect(rows[0].name).toBe('Bases\tNoche')
    expect(rows[0].count).toBe(550)
  })

  it('drops a row with no name so a trailing newline never becomes a nameless playlist', () => {
    expect(parsePlaylistDump('Sesión\t12\tA1B2C3D4E5F60718\n\n')).toHaveLength(1)
  })

  // Reported 14/09 with a screenshot: four playlists named "95" in a row, indistinguishable.
  // Measured on the real library: 22 playlists, 7 names repeated, all of them separated
  // only by the folder they live in — which the dump never carried.
  it('reads the folder a playlist lives in', () => {
    const rows = parsePlaylistDump('95\t224\tA1B2C3D4E5F60718\tBases')
    expect(rows[0]).toEqual({
      name: '95',
      count: 224,
      persistentId: 'A1B2C3D4E5F60718',
      folder: 'Bases',
    })
  })

  // Three of the user's playlists sit at the root. An empty folder field is how the script
  // says so, and it must not become a folder named "".
  it('leaves a root playlist with no folder', () => {
    expect(parsePlaylistDump('Music\t1958\tA1B2C3D4E5F60718\t')[0].folder).toBeUndefined()
  })

  // A folder name is user-typed too, so it gets the same treatment as the playlist name:
  // peeled from a known position rather than split on, or a tab inside it would shift
  // every field.
  it('keeps a folder whose name contains a tab', () => {
    const rows = parsePlaylistDump('95\t224\tA1B2C3D4E5F60718\tBases\tviejas')
    expect(rows[0].folder).toBe('Bases\tviejas')
    expect(rows[0].name).toBe('95')
  })

  // A dump written before folders were read has only three fields; those rows still have
  // to load, as root playlists.
  it('still reads a row with no folder field at all', () => {
    const rows = parsePlaylistDump('Sesión\t12\tA1B2C3D4E5F60718')
    expect(rows[0].name).toBe('Sesión')
    expect(rows[0].folder).toBeUndefined()
  })

  it('marks the playlist of every song, so it can stand as All tracks like the other sources', () => {
    const rows = parsePlaylistDump(
      'A1B2C3D4E5F60718\nMusic\t2044\tA1B2C3D4E5F60718\t\nMusic\t12\tFFEEDDCCBBAA9988\t',
    )
    expect(rows).toEqual([
      { name: 'Music', count: 2044, persistentId: 'A1B2C3D4E5F60718', library: true },
      { name: 'Music', count: 12, persistentId: 'FFEEDDCCBBAA9988' },
    ])
  })

  it('keeps an empty playlist, which is a real thing to pick and must not look like a parse failure', () => {
    expect(parsePlaylistDump('Por clasificar\t0\tA1B2C3D4E5F60718')[0].count).toBe(0)
  })
})

// Asked through Music, a 2,044-track playlist took a minute to list its files, 200 at a
// time, and every count in the app climbed while it did. The library's own database
// lists the same rows, in the same order, in half a second.
describe('buildLibraryPlaylistScript', () => {
  it('reads the playlist from the library database without asking Music', () => {
    const script = buildLibraryPlaylistScript('A1B2C3D4E5F60718')
    expect(script).toContain("ObjC.import('iTunesLibrary')")
    expect(script).toContain('"A1B2C3D4E5F60718"')
    expect(script).not.toContain('Application("Music")')
  })

  // The rows must read exactly as Music's do, or the same playlist would import different
  // ratings depending on which way it was read.
  it('marks each rating as given or computed, as Music does', () => {
    expect(buildLibraryPlaylistScript('A1B2C3D4E5F60718')).toContain("'ratingComputed'")
  })

  // A file location costs a NAS round trip per track; the rows come back without one, and
  // only the tracks Surco has not resolved yet are asked for theirs.
  it('reads the rows without resolving a single file', () => {
    expect(buildLibraryPlaylistScript('A1B2C3D4E5F60718')).not.toContain('location')
    expect(buildLibraryPlaylistScript(RECENTLY_ADDED_ID, 1761346800000)).not.toContain('location')
  })
})

describe('the play count in the library database rows', () => {
  // The script runs here against a stand-in library: the parser reads by position, so a
  // count written one field off would show as no plays at all.
  it('sends the playCount column as field 11, after the modified date', () => {
    const columns: Record<string, unknown[]> = {
      'persistentID.description': ['1'],
      modifiedDate: [null],
      playCount: [12],
    }
    const items = { valueForKeyPath: (key: string) => columns[key] ?? [null] }
    const playlist = { persistentID: { description: { js: '1' } }, items }
    const allPlaylists = { count: 1, objectAtIndex: () => playlist }

    const out: string = runInNewContext(buildLibraryPlaylistScript('0000000000000001'), {
      ObjC: { import: () => undefined, deepUnwrap: (v: unknown) => v },
      $: { ITLibrary: { libraryWithAPIVersionError: () => ({ allPlaylists }) } },
    })

    expect(out.split(GS)[1].split(US)[11]).toBe('12')
  })
})

// Music offers no Recently added among the user's playlists, so Surco builds it from the
// whole library, with the rule every DJ program's tab uses: the last 30 days, newest first.
describe('Music Recently added', () => {
  it('counts the 30 days from the start of today, as rekordbox does', () => {
    expect(musicRecentSince(new Date(2026, 10, 24, 21, 5))).toBe(new Date(2026, 9, 25).getTime())
  })

  it('reads the whole library from the database and keeps what was added since then, newest first', () => {
    const script = buildLibraryPlaylistScript(RECENTLY_ADDED_ID, 1761346800000)
    expect(script).toContain("ObjC.import('iTunesLibrary')")
    expect(script).toContain('p.master')
    expect(script).toContain("valueForKeyPath('addedDate')")
    expect(script).toContain('>= 1761346800000')
    expect(script).toContain('added[picked[b]] - added[picked[a]]')
    expect(script).not.toContain(JSON.stringify(RECENTLY_ADDED_ID))
  })

  // Every file location is resolved on the NAS: 41 s for the whole 2,171-track library,
  // 3.4 s for the 164 added lately. Only the picked tracks' fields are read.
  it('reads file locations only for the tracks added lately, not the whole library', () => {
    const script = buildLibraryPlaylistScript(RECENTLY_ADDED_ID, 1761346800000)
    expect(script).toContain('const items = found.items.objectsAtIndexes(set)')
    expect(script).toContain('ObjC.deepUnwrap(items.valueForKeyPath(key))')
  })

  it('counts the tracks added lately from their dates alone, without a file location', () => {
    const script = buildRecentCountScript(1761346800000)
    expect(script).toContain('p.master')
    expect(script).toContain('>= 1761346800000')
    expect(script).not.toContain('location')
  })

  it('keeps a playlist read in Music\u2019s own order, with no date filter', () => {
    const script = buildLibraryPlaylistScript('A1B2C3D4E5F60718')
    expect(script).not.toContain('addedDate')
    expect(script).toContain('"A1B2C3D4E5F60718"')
  })
})

describe('buildPlaylistTracksScript', () => {
  it('finds the playlist by persistent ID, so a rename between opening the dialog and importing cannot load the wrong crate', () => {
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718')
    expect(script).toContain('"A1B2C3D4E5F60718"')
    expect(script).toContain('persistent ID')
  })

  it('reads each track location inside a try, so one streaming track does not abort the whole import', () => {
    // A playlist mixes the user's own files with Apple Music streaming tracks, which
    // have no file at all: `location` on one of those raises, and without the guard a
    // single streaming row would fail an import of 128 real files.
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718')
    expect(script).toContain('try')
    expect(script).toContain('end try')
  })

  it('returns empty for a playlist with no tracks rather than raising on the property of an empty list', () => {
    expect(buildPlaylistTracksScript('A1B2C3D4E5F60718')).toContain('if total is 0 then return')
  })

  it('fetches the locations and IDs as whole lists, not one round trip per track', () => {
    // Measured against Music on macOS 26 with a 400-track playlist: reading each track
    // inside a repeat loop costs 14.34s, the same read as two bulk property fetches costs
    // 1.39s for an identical result. Unlike `count of tracks`, these two DO return one
    // item per track, so the bulk form is both correct and ten times cheaper.
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718')
    expect(script).toContain('set theLocs to location of tracks f thru u of theList')
    expect(script).toContain('set thePids to persistent ID of tracks f thru u of theList')
  })

  // Music resolves every file location on the NAS at ~27 ms a track (measured: the
  // 2,044-track playlist took 114 s whole, 5.4 s per 200), so the rows come in stretches.
  it('reads only the stretch asked for, so a long playlist can show its first rows in seconds', () => {
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718', 201, 400)
    expect(script).toContain('set f to 201')
    expect(script).toContain('set u to 400')
    expect(script).toContain('if u > total then set u to total')
  })

  // Measured against Music on macOS 26: a stretch of one track answers the bare value, not
  // a one-item list, and `item 1 of alias` failed the whole read (-1728). A playlist of 201
  // ends on such a stretch.
  it('keeps every field a list when the stretch holds a single track', () => {
    const lines = buildPlaylistTracksScript('A1B2C3D4E5F60718', 201, 201).split('\n')
    const fetched = lines.flatMap(
      (l) => l.match(/set (\w+) to \w[\w ]* of tracks f thru u/)?.[1] ?? [],
    )
    expect(fetched).toHaveLength(11)
    for (const name of fetched)
      expect(lines).toContain(`if class of ${name} is not list then set ${name} to {${name}}`)
  })

  // Asking Music for `(… of tracks 601 thru 800) as list` made Music do the coercion, and
  // under load it failed the stretch with "Can't make «class pPIS» … into type Unicode
  // text" (-1700), seen in the user's log on 29/10. Music only reads; AppleScript coerces.
  it('asks Music for the fields alone and turns them into lists outside its tell block', () => {
    const lines = buildPlaylistTracksScript('A1B2C3D4E5F60718', 601, 800).split('\n')
    expect(lines.some((l) => l.includes('as list'))).toBe(false)
    let depth = 0
    for (const line of lines) {
      const t = line.trim()
      if (t.startsWith('tell application')) depth += 1
      if (t === 'end tell') depth -= 1
      if (t.startsWith('if class of')) expect(depth).toBe(0)
    }
  })

  // One round trip per track is what made this read slow, so the count travels in bulk too,
  // and at the position the parser reads it from, past the date only the database sends.
  it('reads the play counts in bulk and sends them as field 11', () => {
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718')
    expect(script).toContain('set thePlays to played count of tracks f thru u of theList')
    expect(writtenFields(script).slice(10)).toEqual(['""', '(item i of thePlays)'])
  })

  it('reads the whole playlist when no stretch is asked for', () => {
    expect(buildPlaylistTracksScript('A1B2C3D4E5F60718')).toContain('set u to total')
  })

  it('converts the alias to a POSIX path outside the Music tell block, where that coercion exists', () => {
    // Measured against Music on macOS 26: `POSIX path of (location of t)` INSIDE a
    // `tell application "Music"` block yields an empty string with no error — POSIX path
    // is a system coercion, not one of Music's own. Every track then looked like it had
    // no file, so a playlist of 400 real files imported nothing and reported all 400 as
    // missing. The alias must leave the tell block before being coerced.
    const lines = buildPlaylistTracksScript('A1B2C3D4E5F60718').split('\n')
    // Walk the script tracking tell-block depth, and assert the POSIX coercion happens at
    // depth zero. Counting `end tell` before it is not enough: a nested tell would also
    // satisfy that while reintroducing the bug.
    let depth = 0
    let posixDepth: number | null = null
    for (const line of lines) {
      const t = line.trim()
      if (t.startsWith('tell application')) depth += 1
      if (t === 'end tell') depth -= 1
      if (t.includes('POSIX path')) posixDepth = depth
    }
    expect(posixDepth).toBe(0)
  })
})

describe('parsePlaylistTracks', () => {
  it('reads how many tracks the whole playlist holds, so the caller knows how many stretches remain', () => {
    const out = parsePlaylistTracks(`2044${GS}${trackRow('/Users/dj/Music/a.aiff')}`)
    expect(out.total).toBe(2044)
    expect(out.paths).toEqual(['/Users/dj/Music/a.aiff'])
  })

  it('reads a stretch past the end as no tracks, with the total still told', () => {
    expect(parsePlaylistTracks(`200${GS}\n`)).toMatchObject({ paths: [], missing: 0, total: 200 })
  })

  it('returns the POSIX paths of the tracks that have a file', () => {
    const out = parsePlaylistTracks(
      [trackRow('/Users/dj/Music/a.aiff'), trackRow('/Users/dj/Music/b.flac')].join(RS),
    )
    expect(out.paths).toEqual(['/Users/dj/Music/a.aiff', '/Users/dj/Music/b.flac'])
  })

  // osascript ends whatever a script returns with a newline, an empty result included, so
  // an empty playlist answered "\n" and imported as one track without a file.
  it('reads the newline osascript prints for an empty playlist as no tracks at all', () => {
    expect(parsePlaylistTracks('\n')).toEqual({
      paths: [],
      persistentIds: {},
      meta: {},
      missing: 0,
    })
  })

  it('counts the tracks with no file instead of dropping them silently, so the status bar can say why fewer rows arrived', () => {
    // A user who counts 128 in Music and sees 122 in Surco has no way to tell which
    // six are missing or why. The count is what lets the app say it out loud.
    const out = parsePlaylistTracks(
      [
        trackRow('/Users/dj/Music/a.aiff'),
        trackRow(''),
        trackRow(''),
        trackRow('/Users/dj/Music/b.flac'),
      ].join(RS),
    )
    expect(out.paths).toHaveLength(2)
    expect(out.missing).toBe(2)
  })

  const rowWithPlays = (plays: string) => [trackRow('/m/a.aiff'), '', plays].join(US)

  it('reads how many times Music has played the track', () => {
    expect(parsePlaylistTracks(rowWithPlays('12')).meta['/m/a.aiff'].playCount).toBe(12)
  })

  // Absent means no play to show: a zero would put a count on every track never played, and
  // a row with no eleventh field says nothing about plays at all.
  it('gives a track with no plays no play count, rather than zero', () => {
    for (const row of [rowWithPlays('0'), rowWithPlays(''), trackRow('/m/a.aiff')])
      expect(parsePlaylistTracks(row).meta['/m/a.aiff']).not.toHaveProperty('playCount')
  })

  it('reports zero missing when every track has a file', () => {
    expect(parsePlaylistTracks(trackRow('/Users/dj/a.aiff')).missing).toBe(0)
  })

  it('ignores a trailing newline rather than counting it as a track with no file', () => {
    const out = parsePlaylistTracks(`${trackRow('/Users/dj/a.aiff')}${RS}`)
    expect(out.paths).toHaveLength(1)
    expect(out.missing).toBe(0)
  })
})

describe('carrying each track back to its library entry', () => {
  it('pairs every path with the persistent ID of the Music entry it came from', () => {
    // Without this, converting an imported track adds a SECOND entry to the library
    // instead of updating the one it came from: the update path keys off the persistent
    // ID, and a track imported without one looks to Surco like a file it has never seen.
    const out = parsePlaylistTracks(
      [trackRow('/m/a.aiff', 'A1B2C3D4E5F60718'), trackRow('/m/b.flac', 'FFEEDDCCBBAA9988')].join(
        RS,
      ),
    )
    expect(out.paths).toEqual(['/m/a.aiff', '/m/b.flac'])
    expect(out.persistentIds).toEqual({
      '/m/a.aiff': 'A1B2C3D4E5F60718',
      '/m/b.flac': 'FFEEDDCCBBAA9988',
    })
  })

  it('pairs each ID with its own location by index, so a row never inherits a neighbour’s', () => {
    // The two bulk fetches come back as parallel lists; the output line must join item i
    // of one to item i of the other. Reading either with a fixed index would stamp every
    // track with the first entry's identity.
    const script = buildPlaylistTracksScript('A1B2C3D4E5F60718')
    expect(script).toContain('item i of theLocs')
    expect(script).toContain('item i of thePids')
  })

  it('keeps a path whose name contains a tab, which the unit separator makes harmless', () => {
    const out = parsePlaylistTracks(trackRow('/m/od\td.aiff', 'A1B2C3D4E5F60718'))
    expect(out.paths).toEqual(['/m/od\td.aiff'])
    expect(out.persistentIds['/m/od\td.aiff']).toBe('A1B2C3D4E5F60718')
  })

  it('keeps the first entry when two rows point at the same file, so the ID matches the row that is imported', () => {
    // Measured on a real library: a 982-track playlist yielded 982 paths but only 981
    // distinct ones — two entries in Music point at the same file. The import dedupes and
    // keeps the FIRST row, so the map has to keep the first entry's ID; taking the last
    // would stamp the surviving row with the identity of an entry that was dropped, and a
    // later conversion would update the wrong library copy.
    const out = parsePlaylistTracks(
      [trackRow('/m/a.aiff', 'A1B2C3D4E5F60718'), trackRow('/m/a.aiff', 'FFEEDDCCBBAA9988')].join(
        RS,
      ),
    )
    expect(out.paths).toEqual(['/m/a.aiff'])
    expect(out.persistentIds['/m/a.aiff']).toBe('A1B2C3D4E5F60718')
  })

  it('still counts a track with no file, which carries no path to key an ID on', () => {
    const out = parsePlaylistTracks(
      [trackRow('/m/a.aiff', 'A1B2C3D4E5F60718'), trackRow('', '0011223344556677')].join(RS),
    )
    expect(out.paths).toHaveLength(1)
    expect(out.missing).toBe(1)
  })
})

describe('buildEntriesScript', () => {
  it('looks up every candidate entry by persistent ID, each in its own try so a vanished one costs only itself', () => {
    const script = buildEntriesScript(['A1B2C3D4E5F60718', 'FFEEDDCCBBAA9988'])
    expect(script).toContain('whose persistent ID is "A1B2C3D4E5F60718"')
    expect(script).toContain('whose persistent ID is "FFEEDDCCBBAA9988"')
    expect(script.match(/^ {2}try$/gm)).toHaveLength(2)
  })

  it('escapes a quote in an ID rather than letting it close the string and run the rest as code', () => {
    expect(buildEntriesScript(['A"B'])).toContain('whose persistent ID is "A\\"B"')
  })

  it('converts the alias to a POSIX path outside the Music tell block, where that coercion exists', () => {
    let depth = 0
    let posixDepth: number | null = null
    for (const line of buildEntriesScript(['A1B2C3D4E5F60718']).split('\n')) {
      const t = line.trim()
      if (t.startsWith('tell application')) depth += 1
      if (t === 'end tell') depth -= 1
      if (t.includes('POSIX path')) posixDepth = depth
    }
    expect(posixDepth).toBe(0)
  })

  it('emits the playlist row shape, so one parser reads both and a field can never drift between them', () => {
    const out = parsePlaylistTracks(
      [
        '/m/a.wav',
        'A1B2C3D4E5F60718',
        'Cantaditas, Rockola',
        '2000',
        '',
        '0',
        '0',
        '0',
        '0',
        'computed',
      ].join(US),
    )
    expect(out.meta['/m/a.wav']).toEqual({ grouping: 'Cantaditas, Rockola', year: '2000' })
    const script = buildEntriesScript(['A1B2C3D4E5F60718'])
    for (const field of [
      'grouping',
      'year',
      'comment',
      'track number',
      'disc number',
      'bpm',
      'rating kind',
      'played count',
    ]) {
      expect(script).toContain(`${field} of theTrack`)
    }
    expect(script).toContain('rating kind of theTrack, played count of theTrack}')
    expect(writtenFields(script).slice(10)).toEqual(['""', '(item 11 of theRow)'])
  })
})

describe('readAppleMusicEntry', () => {
  // Each lookup has its own try, which swallowed a -609 from a Music quitting mid-script:
  // the next lookup then reached a quit Music and opened it again.
  it('lets a Music quitting mid-script stop every lookup after it', () => {
    const script = buildEntriesScript(['A1B2C3D4E5F60718', 'B1B2C3D4E5F60718'])

    expect(script.match(/if errNum is -609 then error errText number errNum/g)?.length).toBe(2)
  })

  // Opening a track matched to Music fills grouping and artwork from its entry. A plain tell
  // reopened Music right after the user quit it: the fill is optional, so a closed Music,
  // or one quitting mid-question (-609), just gives nothing to fill.
  it('asks only while Music is open and fills nothing from a closed Music', async () => {
    const run = vi.fn(async (_script: string) => MUSIC_CLOSED)

    const tracks = await readAppleMusicEntry('/m/a.wav', ['A1B2C3D4E5F60718'], run)

    expect(run.mock.calls[0]?.[0]).toBe(whileMusicOpen(buildEntriesScript(['A1B2C3D4E5F60718'])))
    expect(tracks.paths).toEqual([])
  })

  it('fills nothing from a Music quitting mid-question', async () => {
    const run = vi.fn(async (_script: string): Promise<string> => {
      throw new Error('execution error: Music got an error: Connection is invalid. (-609)')
    })

    expect((await readAppleMusicEntry('/m/a.wav', ['A1B2C3D4E5F60718'], run)).paths).toEqual([])
  })
})

describe('entryForFile', () => {
  const read = (...rows: string[]) => parsePlaylistTracks(rows.join(RS))
  const row = (path: string, pid: string, grouping: string) =>
    [path, pid, grouping, '0', '', '0', '0', '0', '0', 'computed'].join(US)

  it('keeps the entry whose file IS the one loaded, keyed by the loaded path', () => {
    const out = entryForFile(
      read(
        row('/m/other.mp3', 'FFEEDDCCBBAA9988', 'Otro'),
        row('/m/a.wav', 'A1B2C3D4E5F60718', 'Bases'),
      ),
      '/m/a.wav',
    )
    expect(out.paths).toEqual(['/m/a.wav'])
    expect(out.persistentIds).toEqual({ '/m/a.wav': 'A1B2C3D4E5F60718' })
    expect(out.meta['/m/a.wav']).toEqual({ grouping: 'Bases' })
  })

  it('gives nothing when the matching entry points at another copy, whose grouping and art belong to that file', () => {
    // The library match is by title, artist and length: another rip of the same song
    // matches it too, and its tags describe a file the user did not load.
    const out = entryForFile(read(row('/m/old-rip.mp3', 'A1B2C3D4E5F60718', 'Bases')), '/m/a.wav')
    expect(out.paths).toEqual([])
    expect(out.meta).toEqual({})
  })

  it('matches a path Music spells decomposed against the same path read composed', () => {
    // Measured 28/09 on the NAS: the files are NFD on disk while Surco works in NFC, so a
    // byte compare would miss every accented name.
    const composed = '/m/Canción.wav'
    const out = entryForFile(
      read(row(composed.normalize('NFD'), 'A1B2C3D4E5F60718', 'Bases')),
      composed,
    )
    expect(out.meta[composed]).toEqual({ grouping: 'Bases' })
  })
})

describe('buildPlaylistMembersScript', () => {
  // Resolving each track's file on a NAS is what made reading a playlist slow; which tracks
  // every playlist holds comes from the database alone, in about 0.2 s for 35 playlists.
  it('reads which tracks each playlist holds from the library database, never their files', () => {
    const script = buildPlaylistMembersScript()
    expect(script).toContain("ObjC.import('iTunesLibrary')")
    expect(script).not.toContain('location')
    expect(script).not.toContain('Application("Music")')
  })
})

describe('parsePlaylistMembers', () => {
  it('reads each playlist with the tracks it holds, in order', () => {
    const out = `AAAAAAAAAAAAAAA1${US}000000000000000B,000000000000000A${RS}BBBBBBBBBBBBBBB2${US}\n`
    expect(parsePlaylistMembers(out)).toEqual({
      AAAAAAAAAAAAAAA1: ['000000000000000B', '000000000000000A'],
      BBBBBBBBBBBBBBB2: [],
    })
  })
})
