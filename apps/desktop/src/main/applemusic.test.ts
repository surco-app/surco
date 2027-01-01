import { describe, expect, it, vi } from 'vitest'

const forgetArtworkCopy = vi.fn(async (_persistentId: string) => {})
vi.mock('./artworkCopies', () => ({
  forgetArtworkCopy: (persistentId: string) => forgetArtworkCopy(persistentId),
}))

const forgetTrackLocation = vi.fn((_persistentId: string) => {})
vi.mock('./appleMusicPlaylistCache', () => ({
  forgetTrackLocation: (persistentId: string) => forgetTrackLocation(persistentId),
}))

vi.mock('./appleMusicLibraryCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./appleMusicLibraryCache')>()
  return { ...actual, loadLibraryCache: vi.fn(actual.loadLibraryCache) }
})

import { errorKeyOf } from '../shared/errorKeys'
import { insideFolder } from '../shared/format'
import type { TrackMetadata } from '../shared/types'
import { loadLibraryCache } from './appleMusicLibraryCache'
import {
  ADD_RETURNED_EXISTING,
  addToAppleMusic,
  appleMusicEntry,
  appleMusicHoldsFile,
  appleScriptString,
  batchMusicRunner,
  buildAddScript,
  buildCarryOverScript,
  buildDeleteScript,
  buildEntryScript,
  buildFileFactsScript,
  buildFileLocationsAllScript,
  buildFileLocationsScript,
  buildFileNamesScript,
  buildLibraryDumpScript,
  buildLocationScript,
  buildMusicRunningScript,
  buildPlaylistTransferScript,
  buildRefreshScript,
  buildRelinkScript,
  buildReplacingMarkScript,
  buildRevealScript,
  buildReviewDumpScript,
  buildSetFieldScript,
  buildUpdateScript,
  buildVerifyEntryScript,
  carryOverToAppleMusicCopy,
  entriesForPaths,
  isAppleMusicOnly,
  libraryCacheHoldsTitle,
  MUSIC_CLOSED,
  markAppleMusicReplacing,
  musicEntryForFile,
  musicEntryLocationIfOpen,
  musicFileEntries,
  musicFileLocations,
  musicListsFiles,
  musicMayHoldFile,
  musicPlaysFile,
  oneMusicLookup,
  parseFileLocations,
  parseFileNames,
  parseLibraryDump,
  parseMediaFolderUrl,
  parseReviewDump,
  parseVerifyEntry,
  REPLACING_MARK,
  readMusicEntryFacts,
  relinkAppleMusicEntry,
  type runOsascript,
  shouldAddToAppleMusic,
  updateInAppleMusic,
  whileMusicOpen,
} from './applemusic'
import { pathKey } from './libraryPathKey'

const base: TrackMetadata = {
  title: 'ATB (Till I Come)',
  artist: 'Tom Hafman',
  album: 'ATB / Verano Sin Azul',
  albumArtist: 'Tom Hafman, Gigi Pussy',
  year: '',
  genre: 'Electronic',
  grouping: 'Bases',
  comment: '',
  trackNumber: '',
  discNumber: '',
  bpm: '',
  key: '',
  publisher: '',
  catalogNumber: '',
  remixArtist: '',
}

describe('appleScriptString', () => {
  const ctl = (code: number) => String.fromCharCode(code)

  // Tags come from files and can hold anything. JSON.stringify writes control bytes as
  // \u0001, \b or \f, escapes AppleScript does not have: the whole script then fails to
  // compile (-2741) and the add or update is lost, not just the odd character.
  it('keeps the escapes AppleScript understands and drops the control bytes it cannot read', () => {
    expect(appleScriptString('a\\b"c')).toBe('"a\\\\b\\"c"')
    expect(appleScriptString('line\nnext\rret\ttab')).toBe('"line\\nnext\\rret\\ttab"')
    expect(appleScriptString(`x${ctl(1)}${ctl(8)}${ctl(12)}${ctl(0)}${ctl(0x1f)}y`)).toBe('"xy"')
  })

  // A lone UTF-16 half (a tag cut mid-character) has no encoding AppleScript can read
  // either, while a real pair is one character and must survive untouched.
  it('drops unpaired surrogates and keeps characters outside the BMP', () => {
    expect(appleScriptString(`a${ctl(0xd800)}b${ctl(0xdc00)}c`)).toBe('"abc"')
    expect(appleScriptString('Beyoncé 😀')).toBe('"Beyoncé 😀"')
  })

  it('never emits a JSON-only escape when a tag carries a control byte', () => {
    const script = buildAddScript('/x.aiff', { ...base, title: `Drop${ctl(1)}${ctl(8)}Mix` })

    expect(script).toContain('set name of theTrack to "DropMix"')
    expect(script).not.toMatch(/\\u00|\\b|\\f/)
  })
})

describe('buildAddScript', () => {
  it('retries property writes so the paramErr (-50) raised while Apple Music is still importing does not abort the add', () => {
    const script = buildAddScript('/Users/vicent/Music/Surco/track.aiff', base)
    // The retry loop is the whole point: without it, setting properties on a
    // track that is mid-import throws -50 and the track lands untagged. The
    // count times the delay is the patience window — it must outlast Music
    // copying a large file into the library, which a 10s window did not, so a
    // big extended-mix AIFF gave up and landed untagged.
    expect(script).toContain('repeat 600 times')
    expect(script).toContain('on error errMsg number errNum')
    expect(script).toContain('if errNum is not -50 then error errMsg number errNum')
    expect(script).toContain('delay 0.1')
  })

  it('fails loud when the track never becomes writable instead of silently leaving it untagged', () => {
    const script = buildAddScript('/x.aiff', base)
    expect(script).toContain('if not metaSet then error')
  })

  it('widens the AppleEvent timeout so a slow import of a long track does not abort with -1712', () => {
    // A long extended-mix AIFF plus its artwork can take longer than the default
    // ~120s AppleEvent timeout to import, aborting a track that would have imported
    // fine. The add/write block must sit inside a widened `with timeout` for that not
    // to be a spurious failure.
    const script = buildAddScript('/x.aiff', base, '/tmp/cover.jpg')
    expect(script).toContain('with timeout of 300 seconds')
    expect(script).toContain('end timeout')
    const addAt = script.indexOf('add POSIX file')
    const timeoutAt = script.indexOf('with timeout of 300 seconds')
    const endTimeoutAt = script.indexOf('end timeout')
    // The import and every property write must be inside the widened window.
    expect(timeoutAt).toBeLessThan(addAt)
    expect(addAt).toBeLessThan(endTimeoutAt)
  })

  it('adds the file via POSIX path and writes only the fields that have values', () => {
    const script = buildAddScript('/Users/vicent/Music/Surco/track.aiff', base)
    expect(script).toContain(
      'set theTrack to add POSIX file "/Users/vicent/Music/Surco/track.aiff"',
    )
    expect(script).toContain('set name of theTrack to "ATB (Till I Come)"')
    expect(script).toContain('set album of theTrack to "ATB / Verano Sin Azul"')
    expect(script).not.toContain('set comment of theTrack')
    expect(script).not.toContain('set year of theTrack')
  })

  it('writes numeric fields unquoted only when they are a positive number', () => {
    const withYear = buildAddScript('/x.aiff', { ...base, year: '1999', trackNumber: '0' })
    expect(withYear).toContain('set year of theTrack to 1999')
    expect(withYear).not.toContain('set track number of theTrack')
  })

  it('writes the cover onto the Music track via AppleScript so it does not depend on the file carrying embedded art — the whole point for WAV, whose embedded artwork Music ignores', () => {
    const script = buildAddScript('/x.wav', base, '/tmp/cover.jpg')
    expect(script).toContain(
      'set data of artwork 1 of theTrack to (read (POSIX file "/tmp/cover.jpg") as picture)',
    )
  })

  it('does not touch artwork when there is no cover, leaving any existing artwork alone', () => {
    expect(buildAddScript('/x.aiff', base)).not.toContain('artwork')
  })

  it('retries the artwork write alongside the tags so the -50 raised mid-import does not drop the cover', () => {
    // The artwork set must sit inside the same retry loop as the properties;
    // outside it, a cover written while Music is still importing throws -50 and
    // the track lands without art
    const script = buildAddScript('/x.wav', base, '/tmp/cover.jpg')
    const repeatStart = script.indexOf('repeat 600 times')
    const artwork = script.indexOf('set data of artwork 1')
    // The recovery block above the loop has its own `exit repeat`, so look for the
    // one belonging to the 600-times property loop.
    const exitRepeat = script.indexOf('exit repeat', repeatStart)
    expect(repeatStart).toBeLessThan(artwork)
    expect(artwork).toBeLessThan(exitRepeat)
  })

  it('sets the Apple Music BPM and disc number, the only advanced tags Music can hold', () => {
    // key/publisher/catalog/remixer have no Music property, so they live only in
    // the file tag; bpm and disc number are scriptable and must reach Music
    const script = buildAddScript('/x.aiff', { ...base, bpm: '128', discNumber: '2' })
    expect(script).toContain('set bpm of theTrack to 128')
    expect(script).toContain('set disc number of theTrack to 2')
    expect(script).not.toContain('set bpm of theTrack to 0')
  })

  it('returns the persistent ID of the imported track, the handle that later lets the app update or reveal this exact library copy instead of re-adding a duplicate', () => {
    const script = buildAddScript('/x.aiff', base)
    expect(script).toContain('return persistent ID of theTrack')
  })

  it('writes the comment verbatim, never auto-prepending the key: the library must show exactly what the user typed, and whoever wants the key visible in Music inserts it into the comment field (the field-insert menu), which reaches the file tag too', () => {
    const script = buildAddScript('/x.aiff', { ...base, key: '8A', comment: 'clean intro' })
    expect(script).toContain('set comment of theTrack to "clean intro"')
    expect(script).not.toContain('8A')
  })

  // macOS 26 (Tahoe) broke Music's `add`: it can execute without error, import
  // nothing and return nothing — which leaves theTrack UNDEFINED (AppleScript wipes
  // the variable when a command returns no result, even if pre-initialized) and the
  // first later reference aborts with the cryptic "-2753 theTrack is not defined"
  // users saw in the footer. The script must detect that state itself.
  it('guards the add result so a Tahoe no-op add cannot abort with -2753', () => {
    const script = buildAddScript('/x.aiff', base)
    expect(script).toContain('set gotTrack to true')
    expect(script).toContain('if theTrack is missing value then set gotTrack to false')
    expect(script).toContain('on error')
    expect(script).toContain('set gotTrack to false')
    const addAt = script.indexOf('add POSIX file')
    const guardAt = script.indexOf('set gotTrack to true')
    const repeatAt = script.indexOf('repeat 600 times')
    expect(addAt).toBeLessThan(guardAt)
    expect(guardAt).toBeLessThan(repeatAt)
  })

  // The other documented Tahoe variant: the import lands (sometimes late) but the
  // reference never comes back. Failing there would make the user retry and import a
  // duplicate, so the script first polls for the copy the import just created —
  // matched by the tags the converted file carries and bounded to entries added
  // after this run started, so an older same-titled library copy is never grabbed.
  it('recovers the imported track by title, artist and date added when the add returns nothing', () => {
    const script = buildAddScript('/x.aiff', base)
    expect(script).toContain('set importStarted to (current date) - 2')
    expect(script).toContain(
      'whose name is "ATB (Till I Come)" and artist is "Tom Hafman" and date added is greater than or equal to importStarted',
    )
    expect(script).toContain('set theTrack to item 1 of theMatches')
    const importStartedAt = script.indexOf('set importStarted')
    const addAt = script.indexOf('add POSIX file')
    expect(importStartedAt).toBeLessThan(addAt)
  })

  // Without a title or artist there is nothing safe to match a recovery against —
  // a bare `whose date added` sweep could adopt any track another app imported.
  it('skips the recovery lookup when the metadata carries no title or artist', () => {
    const script = buildAddScript('/x.aiff', { ...base, artist: '' })
    expect(script).not.toContain('importStarted')
    expect(script).toContain('if not gotTrack then error')
  })

  it('fails with a clear macOS 26 message instead of -2753 when the import never lands', () => {
    const script = buildAddScript('/x.aiff', base)
    expect(script).toContain('if not gotTrack then error "Música no importó el archivo')
  })
})

// Measured 30/10: Music answers an `add` whose file matches an entry it already has with
// that entry, importing nothing. Any copy with the same name and artist can be the one it
// answers with, a second copy in the library or one renamed by another job of the batch,
// so every add checks the answer against the entries that were there before it.
describe('buildAddScript refusing an entry that was already there', () => {
  const s = buildAddScript('/x/a.aiff', base)

  it('lists the entries with the same name and artist before adding', () => {
    const list = s.indexOf(
      'set candidates to (every track of library playlist 1 whose name is "ATB (Till I Come)" and artist is "Tom Hafman")',
    )
    expect(list).toBeGreaterThan(-1)
    expect(list).toBeLessThan(s.indexOf('add POSIX file'))
  })

  // Measured 30/10 on the real app: `persistent ID of (every track whose ...)` raises -1728
  // when nothing matches, which is every new track and every replacement (the old entry is
  // renamed first), so every add failed. The element list is {} when empty; the IDs are read
  // one track at a time from it, never through a try that would quietly drop the guard.
  it('reads the IDs from the track list, so an add with no same-named entry still runs', () => {
    expect(s).not.toMatch(/persistent ID of \(every track/)
    expect(s).toContain('set preexisting to {}')
    expect(s).toContain('repeat with candidate in candidates')
    expect(s).toContain('set end of preexisting to persistent ID of candidate')
    const head = s.slice(0, s.indexOf('add POSIX file'))
    expect(head).not.toContain('try')
  })

  // Music reads no tags from a WAV and names its entry after the file, with no artist, so an
  // older untagged copy of the same file is found by that name alone.
  it('also lists the entries named after the file being added', () => {
    const wav = buildAddScript('/x/Tom Hafman - ATB.wav', base)
    const list = wav.indexOf(
      'set candidates to (every track of library playlist 1 whose name is "Tom Hafman - ATB")',
    )
    expect(list).toBeGreaterThan(-1)
    expect(list).toBeLessThan(wav.indexOf('add POSIX file'))
  })

  // Before any tag is written: writing them first would retag the entry Music handed back.
  it('answers with the sentinel before writing a single tag to an entry from that list', () => {
    const check = s.indexOf(
      `if preexisting contains (persistent ID of theTrack) then return "${ADD_RETURNED_EXISTING}"`,
    )
    expect(check).toBeGreaterThan(s.indexOf('repeat 600 times'))
    expect(check).toBeLessThan(s.indexOf('set name of theTrack'))
    expect(check).toBeGreaterThan(s.indexOf('if not gotTrack then error'))
  })

  it('checks the answer even when the add has no title or artist to recover by', () => {
    expect(buildAddScript('/x/a.aiff', { ...base, title: '', artist: '' })).toContain(
      'if preexisting contains (persistent ID of theTrack)',
    )
  })
})

describe('addToAppleMusic', () => {
  it('fails with a translatable key when Music answered with an entry that was already there', async () => {
    const failure = await addToAppleMusic(
      '/x/a.aiff',
      base,
      undefined,
      async () => `${ADD_RETURNED_EXISTING}\n`,
    ).catch((e: Error) => e)
    expect(errorKeyOf((failure as Error).message)).toBe('appleMusicAddReturnedOld')
  })

  it('returns the new entry’s persistent ID', async () => {
    await expect(
      addToAppleMusic('/x/a.aiff', base, undefined, async () => 'ABCDEF0123456789\n'),
    ).resolves.toBe('ABCDEF0123456789')
  })
})

// A cover fetched from Music is served from its copy afterwards (see artworkCopies); a cover
// Surco puts on the entry, including one Music's add hands back, takes the copy with it.
describe('putting a cover on a Music entry', () => {
  it('forgets the copy of the entry an add with a cover answers with', async () => {
    forgetArtworkCopy.mockClear()
    await addToAppleMusic('/x/a.aiff', base, '/tmp/cover.jpg', async () => 'ABCDEF0123456789\n')
    expect(forgetArtworkCopy).toHaveBeenCalledWith('ABCDEF0123456789')
  })

  it('forgets the copy of the entry an update with a cover retags', async () => {
    forgetArtworkCopy.mockClear()
    await updateInAppleMusic(
      'ABCDEF0123456789',
      base,
      '/tmp/cover.jpg',
      async () => 'ABCDEF0123456789\n',
    )
    expect(forgetArtworkCopy).toHaveBeenCalledWith('ABCDEF0123456789')
  })

  it('keeps the copy when no cover is put on the entry', async () => {
    forgetArtworkCopy.mockClear()
    await updateInAppleMusic('ABCDEF0123456789', base, undefined, async () => 'ABCDEF0123456789\n')
    expect(forgetArtworkCopy).not.toHaveBeenCalled()
  })
})

describe('buildUpdateScript', () => {
  it('targets the library copy by persistent ID and reports "missing" instead of erroring when the user deleted it from Music, so the caller can fall back to a fresh add', () => {
    const script = buildUpdateScript('ABCD1234', base)
    expect(script).toContain(
      'set theMatches to (every track of library playlist 1 whose persistent ID is "ABCD1234")',
    )
    expect(script).toContain('if (count of theMatches) is 0 then return "missing"')
    expect(script).toContain('return persistent ID of theTrack')
  })

  it('writes empty text fields too, unlike the add: a sync must clear values the user removed in the editor, or stale tags linger in the library forever', () => {
    const script = buildUpdateScript('ABCD1234', base)
    expect(script).toContain('set comment of theTrack to ""')
    expect(script).toContain('set name of theTrack to "ATB (Till I Come)"')
  })

  it('clears numeric fields with 0 — Music shows 0 as empty — so a year the user removed does not survive the sync', () => {
    const script = buildUpdateScript('ABCD1234', { ...base, bpm: '128' })
    expect(script).toContain('set year of theTrack to 0')
    expect(script).toContain('set bpm of theTrack to 128')
  })

  it('rewrites the artwork when a cover is supplied and leaves it alone otherwise', () => {
    const withCover = buildUpdateScript('ABCD1234', base, '/tmp/cover.jpg')
    expect(withCover).toContain(
      'set data of artwork 1 of theTrack to (read (POSIX file "/tmp/cover.jpg") as picture)',
    )
    expect(buildUpdateScript('ABCD1234', base)).not.toContain('artwork')
  })
})

describe('buildRevealScript', () => {
  it('reveals the library copy by persistent ID and brings Music to the front, failing loud when the track is no longer in the library', () => {
    const script = buildRevealScript('ABCD1234')
    expect(script).toContain(
      'set theMatches to (every track of library playlist 1 whose persistent ID is "ABCD1234")',
    )
    expect(script).toContain('if (count of theMatches) is 0 then error')
    expect(script).toContain('reveal item 1 of theMatches')
    expect(script).toContain('activate')
  })
})

describe('buildRefreshScript', () => {
  it('has Music reread the entry from its file by persistent ID, which leaves the file as it is', () => {
    const script = buildRefreshScript('ABCD1234')
    expect(script).toContain(
      'set theMatches to (every track of library playlist 1 whose persistent ID is "ABCD1234")',
    )
    expect(script).toContain('if (count of theMatches) is 0 then error')
    expect(script).toContain('refresh item 1 of theMatches')
  })
})

describe('buildRelinkScript', () => {
  it('points the entry at the new file by persistent ID, failing loud when the entry is gone so the original is kept', () => {
    const script = buildRelinkScript('ABCD1234', '/Volumes/NAS/Music/A - "B".mp3')
    expect(script).toContain(
      'set theMatches to (every track of library playlist 1 whose persistent ID is "ABCD1234")',
    )
    expect(script).toContain('if (count of theMatches) is 0 then error')
    expect(script).toContain(
      'set location of item 1 of theMatches to POSIX file "/Volumes/NAS/Music/A - \\"B\\".mp3"',
    )
  })
})

describe('buildDeleteScript', () => {
  it('locates the copy by persistent ID, reports "missing" instead of erroring when it is gone, and returns the file location so the caller can trash it', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', 'Djmofly - Save My Love (26 Rmx)')
    expect(script).toContain(
      'set theMatches to (every track of library playlist 1 whose persistent ID is "ABCD1234ABCD1234")',
    )
    expect(script).toContain('if (count of theMatches) is 0 then return "missing"')
    expect(script).toContain('POSIX path of (get location of theTrack)')
    expect(script).toContain('delete theTrack')
  })

  // Without the get, Music raises -1700 inside the tell, the try left the location empty and
  // a superseded copy's file was never trashed. Measured live 09/10.
  it('reads the location with an explicit get, the form Music answers inside the tell', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', 'Djmofly - Save My Love (26 Rmx)')
    expect(script).not.toContain('POSIX path of (location of theTrack)')
  })

  it('reads the location before deleting, inside a try so a track without a file still deletes', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', 'Djmofly - Save My Love (26 Rmx)')
    expect(script.indexOf('location of theTrack')).toBeLessThan(script.indexOf('delete theTrack'))
    expect(script.indexOf('try')).toBeLessThan(script.indexOf('location of theTrack'))
  })

  // The persistent ID comes from a library snapshot whose four whole-library fetches can
  // misalign if Music mutates mid-dump — an ID paired with the wrong song. The script is
  // the last line of defense: it must compare the live track's own artist/name against
  // the label the user confirmed and refuse to delete anything else.
  it('verifies the live track matches the confirmed label before deleting, and bails as "mismatch" without deleting otherwise', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', 'Djmofly - Save My Love (26 Rmx)')
    expect(script).toContain('artist of theTrack')
    expect(script).toContain('name of theTrack')
    expect(script).toContain('"Djmofly - Save My Love (26 Rmx)"')
    expect(script).toContain('return "mismatch"')
    expect(script.indexOf('return "mismatch"')).toBeLessThan(script.indexOf('delete theTrack'))
  })

  // The tab of Music names the entry by its file: its label can be stale or shared with the
  // copy that stays, so only the file decides.
  it('with no label deletes by the file alone, never comparing the title', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', null, '/a/b.mp3')
    expect(script).not.toContain('artist of theTrack')
    expect(script).toContain('if loc is not "/a/b.mp3" then return "mismatch"')
    expect(script.indexOf('if loc is not')).toBeLessThan(script.indexOf('delete theTrack'))
  })

  it('refuses a null label without a location', () => {
    expect(() =>
      (buildDeleteScript as (...args: unknown[]) => string)('ABCD1234ABCD1234', null),
    ).toThrow()
  })

  // The list review found the entry by its file, and that lookup can pair an ID with the
  // wrong track if the library changes in between: the kept copy often carries the same label.
  it('deletes only an entry that still points at the file the list review removes', () => {
    const script = buildDeleteScript('ABCD1234ABCD1234', 'A - T', '/m/old.aiff')
    const check = script.indexOf('if loc is not "/m/old.aiff" then return "mismatch"')
    expect(check).toBeGreaterThan(script.indexOf('considering case'))
    expect(check).toBeGreaterThan(
      script.indexOf('set loc to POSIX path of (get location of theTrack)'),
    )
    expect(check).toBeLessThan(script.indexOf('delete theTrack'))
  })

  it('leaves the Music review delete unchanged, without a location check', () => {
    expect(buildDeleteScript('ABCD1234ABCD1234', 'A - T')).not.toContain('considering')
  })
})

describe('buildLocationScript', () => {
  // "Apple Music only" deletes its temp conversion after the add — safe only if Music
  // copied the file into its Media folder. This script reads where the fresh entry
  // actually points so the caller can tell a copy from a reference to the temp path.
  it('returns the entry file path, empty when the entry holds no reachable file', () => {
    const script = buildLocationScript('ABCD1234ABCD1234')
    expect(script).toContain('whose persistent ID is "ABCD1234ABCD1234"')
    expect(script).toContain('return ""')
  })

  // Measured against a real library 14/09: inside the tell block the coercion raises, the
  // try swallows it and the script returns empty for a track that is plainly there — which
  // left replacesPath empty, so rekordbox was never told which file the conversion
  // superseded and stayed pointing at the old MP3. The alias has to leave the tell block
  // before POSIX path touches it.
  it('coerces the location outside the Music tell block', () => {
    const script = buildLocationScript('ABCD1234ABCD1234')
    const tellBody = script.slice(script.indexOf('tell application'), script.indexOf('end tell'))

    expect(tellBody).not.toContain('POSIX path')
    expect(script).toContain('POSIX path')
  })
})

describe('musicEntryLocationIfOpen', () => {
  const PID = 'ABCD1234ABCD1234'
  const FILE = '/Music/Media/Castion - El Consentido.m4a'
  const closed = vi.fn(async (_script: string) => MUSIC_CLOSED)
  const open = vi.fn(async (_script: string) => `${FILE}\n`)

  // The library card asks where a track's copy lives every time a track is shown, and again
  // when Music rewrites its library on quit. A plain tell reopened Music seconds after the
  // user quit it: the lookup only runs inside Music if Music is already open.
  it('asks only while Music is open, so a closed Music stays closed', async () => {
    const run = vi.fn(async (_script: string) => MUSIC_CLOSED)

    await musicEntryLocationIfOpen(PID, run, new Map())

    expect(run.mock.calls[0]?.[0]).toBe(whileMusicOpen(buildLocationScript(PID)))
    expect(run).toHaveBeenCalledTimes(1)
  })

  // Quitting Music rewrites its library, and the renderer asks again for every track it
  // shows. Music's saved library holds no locations, so the answer it gave while open is the
  // only one there is: without it the card lost every comparison the moment Music closed.
  it('answers a closed Music with what Music said while it was open', async () => {
    const known = new Map<string, string>()

    await musicEntryLocationIfOpen(PID, open, known)

    expect(await musicEntryLocationIfOpen(PID, closed, known)).toBe(FILE)
  })

  // An empty answer means the entry holds no file: the review would offer to remove the copy
  // and the card would drop its comparison. A rejection is no better, since the window asks
  // for every matched track and each one filled the log with two stack traces.
  it('answers unknown, not no file, for an entry a closed Music never answered', async () => {
    expect(await musicEntryLocationIfOpen(PID, closed, new Map())).toBeNull()
  })

  // Measured 03/12: quitting Music while the question is on its way fails with -609 after
  // the open check passed. That is a closed Music, not a broken lookup.
  it('takes a Music quitting mid-question as closed', async () => {
    const known = new Map([[PID, FILE]])
    const run = vi.fn(async (_script: string): Promise<string> => {
      throw new Error('execution error: Music got an error: Connection is invalid. (-609)')
    })

    expect(await musicEntryLocationIfOpen(PID, run, known)).toBe(FILE)
  })

  it('returns the entry file when Music is open', async () => {
    expect(await musicEntryLocationIfOpen(PID, open, new Map())).toBe(FILE)
  })
})

// Retiring an entry is verified against its live "artist - name". A track opened from Music
// and edited (or auto-matched) before converting carries new tags, so the label has to be
// read from Music itself, with the file, or the delete refuses and both entries stay.
describe('buildEntryScript', () => {
  it('reads the entry label the delete compares, and its file outside the tell block', () => {
    const script = buildEntryScript('ABCD1234ABCD1234')
    const tellBody = script.slice(script.indexOf('tell application'), script.indexOf('end tell'))

    expect(script).toContain('whose persistent ID is "ABCD1234ABCD1234"')
    expect(tellBody).toContain('(artist of theTrack) & " - " & (name of theTrack)')
    expect(tellBody).not.toContain('POSIX path')
    expect(script).toContain('POSIX path')
  })
})

describe('appleMusicEntry', () => {
  it('splits the label from the file path', async () => {
    const run = vi.fn(async () => 'ATB - Till I Come\t/Users/me/Music/Media/A.aiff\n')
    expect(await appleMusicEntry('PID', run)).toEqual({
      label: 'ATB - Till I Come',
      path: '/Users/me/Music/Media/A.aiff',
    })
  })

  it('answers an empty path when the entry holds no reachable file', async () => {
    const run = vi.fn(async () => 'ATB - Till I Come\t\n')
    expect(await appleMusicEntry('PID', run)).toEqual({ label: 'ATB - Till I Come', path: '' })
  })

  it('answers an empty path when the entry is gone', async () => {
    const run = vi.fn(async () => '\n')
    expect(await appleMusicEntry('PID', run)).toEqual({ label: '', path: '' })
  })
})

describe('buildLibraryDumpScript', () => {
  it('reads name and artist of every library track as lists, not one track at a time, so a multi-thousand-track library dumps in one fast pass instead of N AppleScript round-trips', () => {
    const script = buildLibraryDumpScript()
    expect(script).toContain('name of every track of library playlist 1')
    expect(script).toContain('artist of every track of library playlist 1')
  })

  it('also reads each track duration as a list so the matcher can tell two versions of one title apart by length', () => {
    const script = buildLibraryDumpScript()
    expect(script).toContain('duration of every track of library playlist 1')
  })

  it('also reads each track persistent ID so a matched entry can later be updated or deleted, not just detected', () => {
    const script = buildLibraryDumpScript()
    expect(script).toContain('persistent ID of every track of library playlist 1')
  })

  // Measured on macOS 26.5.2: with Music running and `library playlist 1` existing,
  // `count of tracks` returns 0 cleanly but `name of every track` raises "Can't get name
  // of every track of library playlist 1. (-1728)": AppleScript will not coerce an empty
  // list of properties. An empty library is an ordinary state (a fresh Mac, a library on a
  // disconnected external drive), so the dump has to read as zero tracks, not as a failure:
  // without this the snapshot never lands and every track silently loses its "already in
  // your library" verdict. `exists library playlist 1` does NOT catch this: it is true.
  it('returns nothing instead of reading the track lists when the library is empty, because asking for a property of every track of an empty library is what raises -1728', () => {
    const script = buildLibraryDumpScript()
    const guard = script.indexOf('count of tracks of library playlist 1')
    expect(guard).toBeGreaterThanOrEqual(0)
    expect(script).toMatch(/if \(count of tracks of library playlist 1\) is 0 then return ""/)
    expect(guard).toBeLessThan(script.indexOf('name of every track of library playlist 1'))
  })

  it('joins each name and artist with a tab and the rows with linefeeds so the renderer can split the snapshot back into pairs', () => {
    const script = buildLibraryDumpScript()
    // Building a list with `set end of` then coercing once is O(n); string concat in
    // the loop would be O(n²) and stall on a big library.
    expect(script).toContain('set end of out to')
    expect(script).toContain("set AppleScript's text item delimiters to linefeed")
    expect(script).toContain('return out as text')
  })
})

describe('parseLibraryDump', () => {
  it('splits a title/artist/duration row into a candidate with its length in seconds', () => {
    expect(parseLibraryDump('Strobe\tdeadmau5\t634\nSorrow Town\tAlfredo Pareja\t245\n')).toEqual([
      { title: 'Strobe', artist: 'deadmau5', durationSec: 634 },
      { title: 'Sorrow Town', artist: 'Alfredo Pareja', durationSec: 245 },
    ])
  })

  it('parses a comma-decimal duration (an es-locale AppleScript serialises 486.55 as "486,55")', () => {
    expect(parseLibraryDump('Funky Feelings\tHead Horny\t486,555999755859')).toEqual([
      { title: 'Funky Feelings', artist: 'Head Horny', durationSec: 486.555999755859 },
    ])
  })

  // Measured 14/10 on a real library: rounded to whole seconds, Masquerade's "Touch Me"
  // (305.39 s) sat within a second of a different "Touch Me" lasting 304.09 s.
  it('keeps the fraction of a dot-decimal duration, so two songs over a second apart never round together', () => {
    expect(parseLibraryDump('Touch Me\tMasquerade\t305.385986328125')).toEqual([
      { title: 'Touch Me', artist: 'Masquerade', durationSec: 305.385986328125 },
    ])
  })

  // AppleScript writes a real of 10000 or more in scientific notation: a 3 h set would keep
  // "\t1.0812E+4" on its artist, never match the converted copy, and get added twice.
  it('reads a long set duration AppleScript writes in scientific notation', () => {
    expect(
      parseLibraryDump(
        'Live Set\tArtista\t1.0812E+4\t9F1B7C2D8E3A4F50\nOtro Set\tArtista\t1,0812E+4',
      ),
    ).toEqual([
      {
        title: 'Live Set',
        artist: 'Artista',
        durationSec: 10812,
        persistentId: '9F1B7C2D8E3A4F50',
      },
      { title: 'Otro Set', artist: 'Artista', durationSec: 10812 },
    ])
  })

  it('peels the duration off the last tab only when it is a number, so an artist that itself contains a tab is not truncated and gains no bogus duration', () => {
    // The trailing field "C" is not numeric, so the whole remainder stays the artist.
    expect(parseLibraryDump('Title\tA, B\tC')).toEqual([{ title: 'Title', artist: 'A, B\tC' }])
  })

  it('keeps a row whose duration is missing or unparseable as a plain title/artist pair rather than dropping it', () => {
    expect(parseLibraryDump('Strobe\tdeadmau5')).toEqual([{ title: 'Strobe', artist: 'deadmau5' }])
  })

  it('skips blank and malformed rows (a trailing newline, or a line without a tab) rather than emitting empty pairs that would match everything', () => {
    expect(parseLibraryDump('Strobe\tdeadmau5\t634\n\nNoTabLine\n')).toEqual([
      { title: 'Strobe', artist: 'deadmau5', durationSec: 634 },
    ])
  })

  it('peels a trailing persistent ID off the row so the entry can later be deleted or revealed, keeping the duration parse intact', () => {
    expect(parseLibraryDump('Strobe\tdeadmau5\t634\t9F1B7C2D8E3A4F50')).toEqual([
      { title: 'Strobe', artist: 'deadmau5', durationSec: 634, persistentId: '9F1B7C2D8E3A4F50' },
    ])
    // es-locale comma decimal still parses with the ID behind it.
    expect(parseLibraryDump('Funky Feelings\tHead Horny\t486,55\tA0B1C2D3E4F56789')).toEqual([
      {
        title: 'Funky Feelings',
        artist: 'Head Horny',
        durationSec: 486.55,
        persistentId: 'A0B1C2D3E4F56789',
      },
    ])
  })

  it('keeps a row without a persistent ID a plain candidate, so an old-shape dump still parses', () => {
    expect(parseLibraryDump('Strobe\tdeadmau5\t634')).toEqual([
      { title: 'Strobe', artist: 'deadmau5', durationSec: 634 },
    ])
  })

  it('never mistakes an artist tail for a persistent ID: only a 16-hex-uppercase last field is peeled', () => {
    // The trailing field is not a pid nor a number, so it stays part of the artist.
    expect(parseLibraryDump('Title\tA, B\tC0FFEE')).toEqual([
      { title: 'Title', artist: 'A, B\tC0FFEE' },
    ])
  })
})

describe('shouldAddToAppleMusic', () => {
  it('refuses on non-darwin platforms even when the setting is enabled, because osascript and the Music AppleScript bridge only exist on macOS — a settings.json carried over to Windows must not spawn a missing binary', () => {
    expect(shouldAddToAppleMusic(true, 'win32', 'aiff')).toBe(false)
    expect(shouldAddToAppleMusic(true, 'linux', 'aiff')).toBe(false)
  })

  it('runs only when the user enabled it and the platform is macOS', () => {
    expect(shouldAddToAppleMusic(true, 'darwin', 'aiff')).toBe(true)
    expect(shouldAddToAppleMusic(false, 'darwin', 'aiff')).toBe(false)
  })

  it('refuses for FLAC even on macOS with the setting enabled, because Apple Music cannot ingest FLAC — adding the file would either fail or import nothing', () => {
    expect(shouldAddToAppleMusic(true, 'darwin', 'flac')).toBe(false)
  })
})

describe('isAppleMusicOnly', () => {
  it('is true only when the track is added to Apple Music and the user opted out of keeping a copy', () => {
    expect(isAppleMusicOnly(true, false, false, 'darwin', 'aiff', false)).toBe(true)
    // Keeping the copy ("both") writes to the output folder as usual.
    expect(isAppleMusicOnly(true, true, false, 'darwin', 'aiff', false)).toBe(false)
  })

  it('keeps the copy when nothing is added to Apple Music, so a conversion never ends with no file at all', () => {
    // Setting off, non-macOS, and FLAC each mean no Apple Music add — the output
    // folder is then the only place the file lives, so it must be kept.
    expect(isAppleMusicOnly(false, false, false, 'darwin', 'aiff', false)).toBe(false)
    expect(isAppleMusicOnly(true, false, false, 'win32', 'aiff', false)).toBe(false)
    expect(isAppleMusicOnly(true, false, false, 'darwin', 'flac', false)).toBe(false)
  })

  // Engine DJ's library references the output copy, so dropping it would leave that
  // library pointing at a file that is gone.
  it('keeps the copy when Engine DJ registers the conversion', () => {
    expect(isAppleMusicOnly(true, false, true, 'darwin', 'aiff', false)).toBe(false)
  })

  it('never drops an in-place rewrite, which edits the user’s own source file rather than a fresh copy', () => {
    expect(isAppleMusicOnly(true, false, false, 'darwin', 'aiff', true)).toBe(false)
  })
})

// Music's year property is an integer: "set year of theTrack to 2020-12-01" is not even
// valid AppleScript, so the add would fail outright.
describe('buildAddScript with a full release date', () => {
  it('sets only the year', () => {
    const script = buildAddScript('/x.aiff', { ...base, year: '2020-12-01' })
    expect(script).toContain('set year of theTrack to 2020\n')
  })
})

describe('parseReviewDump', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const row = (...f: string[]) => f.join(FS)
  const wallClock = (y: number, mo: number, d: number, h: number, mi: number, s: number) => {
    const secs = (Date.UTC(y, mo, d, h, mi, s) - Date.UTC(2001, 0, 1)) / 1000
    return `${Math.floor(secs / 86400)}:${secs % 86400}`
  }

  it('reads every field of a file track, with the duration Music prints in a comma locale', () => {
    const out = parseReviewDump(
      `${row('6E592CFE07A6246A', 'Bleeding Love', 'DJ Lara, DJ Sergi Val', 'DJ Lara', 'Bleeding Love', 'Electronic', '384,26', '')}\n`,
    )
    expect(out).toEqual([
      {
        persistentId: '6E592CFE07A6246A',
        title: 'Bleeding Love',
        artist: 'DJ Lara, DJ Sergi Val',
        albumArtist: 'DJ Lara',
        album: 'Bleeding Love',
        genre: 'Electronic',
        durationSec: 384,
      },
    ])
  })

  // The whole point of the review is the value exactly as Music holds it: a trailing
  // space or an invisible character is a finding, so nothing may be trimmed away.
  it('keeps invisible characters, tabs and spaces inside a value', () => {
    const [e] = parseReviewDump(
      row(
        '5FA52DD35E307CBB',
        'Funk\tFreak ',
        'Aar\u200b\u00f3\u200bn Alfonso',
        '',
        '',
        '',
        '419',
        '',
      ),
    )
    expect(e.title).toBe('Funk\tFreak ')
    expect(e.artist).toBe('Aar\u200b\u00f3\u200bn Alfonso')
  })

  it('splits rows on the record separator, not on line breaks a title may hold', () => {
    const out = parseReviewDump(
      [
        row('0000000000000001', 'A\nB', 'X', '', '', '', '1', ''),
        row('0000000000000002', 'C', 'Y', '', '', '', '2', ''),
      ].join(RS),
    )
    expect(out.map((e) => e.title)).toEqual(['A\nB', 'C'])
  })

  it('drops a row that is not eight fields or has no persistent ID', () => {
    expect(parseReviewDump(row('nope', 'A', 'B', '', '', '', '1', ''))).toEqual([])
    expect(parseReviewDump(row('0000000000000001', 'A'))).toEqual([])
  })

  // Music prints dates in the system locale, so the script sends wall-clock seconds from a
  // fixed local epoch and the parser turns them back into the date Music shows.
  it('reads the date added as the local wall-clock time Music holds', () => {
    const [e] = parseReviewDump(
      row('0000000000000001', 'A', 'X', '', '', '', '1', wallClock(2026, 8, 25, 8, 47, 13)),
    )
    expect(e.dateAdded).toBe(new Date(2026, 8, 25, 8, 47, 13).toISOString())
  })

  it('leaves the date added out when Music gave none', () => {
    const [e] = parseReviewDump(row('0000000000000001', 'A', 'X', '', '', '', '1', ''))
    expect(e.dateAdded).toBeUndefined()
  })

  it('reads an empty library as no entries', () => {
    expect(parseReviewDump('')).toEqual([])
    expect(parseReviewDump('\n')).toEqual([])
  })
})

describe('buildReviewDumpScript', () => {
  // Only file tracks can be fixed on disk, and asking an empty library for a property of
  // every track raises -1728 (see buildLibraryDumpScript), so the count guards first.
  it('reads file tracks only and returns nothing for an empty library', () => {
    const script = buildReviewDumpScript()
    expect(script).toContain('if (count of file tracks of library playlist 1) is 0 then return ""')
    expect(script).toContain('album artist of every file track of library playlist 1')
    expect(script).not.toMatch(/of every track of/)
  })

  // Dates as text follow the system locale; whole numbers do not, and they stay small
  // because AppleScript turns integers past 2^29 into locale-formatted reals.
  it('sends the date added as days and seconds from a fixed epoch, never as locale text', () => {
    const script = buildReviewDumpScript()
    expect(script).toContain('date added of every file track of library playlist 1')
    expect(script).toContain('set year of epochRef to 2001')
    expect(script).toContain('(x div 86400) as integer as text')
    expect(script).toContain('(x mod 86400) as integer as text')
    expect(script).not.toMatch(/date added.* as text/)
  })
})

describe('buildSetFieldScript', () => {
  // A field the app took from Music is missing only from the file: Music already holds it, and
  // the file must still be written. Asked before the guard, which would call it changed.
  it('answers held, without writing, when Music already holds the new value', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'year', '', '1999')
    const held = script.indexOf('if (year of theTrack) is 1999 then return "held"')
    expect(held).toBeGreaterThan(script.indexOf('considering case'))
    expect(held).toBeLessThan(script.indexOf('return "mismatch"'))
  })

  it('maps the field onto the Music property and guards on the value the review read', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'albumArtist', 'Dj Lara', 'DJ Lara')
    expect(script).toContain('whose persistent ID is "6E592CFE07A6246A"')
    expect(script).toContain(
      'if (album artist of theTrack) is not "Dj Lara" then return "mismatch"',
    )
    expect(script).toContain('set album artist of theTrack to "DJ Lara"')
  })

  // AppleScript compares text ignoring case by default, so "Dj Lara" would pass a guard
  // reading "DJ Lara". The review's whole job is the case, so the guard must not ignore it.
  it('compares the current value exactly, case and accents included', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'artist', 'Dj Lara', 'DJ Lara')
    expect(script).toContain('considering case, diacriticals, hyphens, punctuation and white space')
  })

  it('writes the title through the name property', () => {
    expect(buildSetFieldScript('6E592CFE07A6246A', 'title', 'a', 'b')).toContain(
      'set name of theTrack to "b"',
    )
  })

  // The list review found the ID by pairing two reads of the library by position, which a
  // library changing in between could mispair. Only an entry still on that file is written.
  it('writes only an entry that still points at the file the list review fixed', () => {
    const script = buildSetFieldScript(
      '6E592CFE07A6246A',
      'artist',
      'Dj Lara',
      'DJ Lara',
      '/m/Dj Lara.aiff',
    )
    expect(script).toContain('set theLoc to POSIX path of (get location of theTrack)')
    const check = script.indexOf('if theLoc is not "/m/Dj Lara.aiff" then return "mismatch"')
    expect(check).toBeGreaterThan(script.indexOf('considering case'))
    expect(check).toBeLessThan(script.indexOf('set artist of theTrack'))
  })

  // Inside the tell, `POSIX path of (location of theTrack)` raises -1700 and the try left
  // theLoc empty, so every list review write came back mismatch. Measured live 09/10.
  it('reads the location with an explicit get, the form Music answers inside the tell', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'artist', 'a', 'b', '/m/a.aiff')
    expect(script).not.toContain('POSIX path of (location of theTrack)')
  })

  it('leaves the Music review write unchanged, without a location check', () => {
    expect(buildSetFieldScript('6E592CFE07A6246A', 'artist', 'a', 'b')).not.toContain('theLoc')
  })

  it('fills a year Music holds as the number 0 with the year of the date', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'year', '', '1995-04-12')
    expect(script).toContain('if (year of theTrack) is not 0 then return "mismatch"')
    expect(script).toContain('set year of theTrack to 1995')
  })

  it('guards a year on the number Music keeps, even when the review read a full date', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'year', '1990-01-02', '')
    expect(script).toContain('if (year of theTrack) is not 1990 then return "mismatch"')
    expect(script).toContain('set year of theTrack to 0')
  })

  it('writes the grouping through its own property', () => {
    const script = buildSetFieldScript('6E592CFE07A6246A', 'grouping', '', 'Warm Up')
    expect(script).toContain('if (grouping of theTrack) is not "" then return "mismatch"')
    expect(script).toContain('set grouping of theTrack to "Warm Up"')
  })
})

describe('buildPlaylistTransferScript', () => {
  it('adds the kept copy to plain playlists only and checks the label first', () => {
    const s = buildPlaylistTransferScript(
      'OLD0000000000000',
      'KEEP000000000000',
      'A - B',
      'A - B (X)',
    )
    expect(s).toContain(
      'if (artist of src) & " - " & (name of src) is not "A - B" then return "mismatch"',
    )
    expect(s).toContain('every user playlist whose smart is false and special kind is none')
    expect(s).toContain(
      'if (artist of dst) & " - " & (name of dst) is not "A - B (X)" then return "mismatch"',
    )
    expect(s).toContain('duplicate dst to (contents of p)')
    expect(s).toContain('return (moved as text) & tab & (failed as text)')
  })

  // Same pairing risk as the delete: a swapped pair would copy the removed entry into the
  // kept one's playlists.
  it('moves playlists only between the entries on the files the list review names', () => {
    const s = buildPlaylistTransferScript(
      'OLD0000000000000',
      'KEEP000000000000',
      'A - B',
      'A - B',
      {
        from: '/m/old.aiff',
        to: '/m/keep.aiff',
      },
    )
    expect(s).toContain('set srcLoc to POSIX path of (get location of src)')
    expect(s).toContain('set dstLoc to POSIX path of (get location of dst)')
    const checks = [
      s.indexOf('if srcLoc is not "/m/old.aiff" then return "mismatch"'),
      s.indexOf('if dstLoc is not "/m/keep.aiff" then return "mismatch"'),
    ]
    for (const check of checks) {
      expect(check).toBeGreaterThan(s.indexOf('considering case'))
      expect(check).toBeLessThan(s.indexOf('duplicate dst to'))
    }
  })

  // Measured against a real Music library: `set played count of dst to (played count of
  // src)` fails with -10006, since Music does not resolve one track's property straight
  // into another's. Each value is read into a variable first, then written.
  it('reads every carried value into a variable before writing it onto the new entry', () => {
    const script = buildCarryOverScript('AAA', 'BBB', 'A - B')
    for (const line of script.split('\n').filter((l) => /set \w[\w ]* of dst to/.test(l)))
      expect(line).not.toMatch(/ of src/)
    expect(script).toMatch(/set \w+ to played count of src/)
  })

  it('leaves the Music review transfer unchanged, without a location check', () => {
    const s = buildPlaylistTransferScript(
      'OLD0000000000000',
      'KEEP000000000000',
      'A - B',
      'A - B (X)',
    )
    expect(s).not.toContain('get location')
    expect(s).not.toContain('considering')
  })
})

describe('buildCarryOverScript', () => {
  const s = buildCarryOverScript('OLD0000000000000', 'NEW0000000000000', 'A - B')

  // Replacing an MP3 with its AIFF deletes the old entry, and Music deletes with it what the
  // DJ built on it: the hand-made crates, how often it was played and the stars. Only smart
  // playlists refill on their own, so the rest has to be copied before the delete.
  it('replacing keeps the track in its normal playlists and keeps its play count and rating', () => {
    expect(s).toContain('set played count of dst to playedCount')
    expect(s).toContain(
      'if playedDate is not missing value then set played date of dst to playedDate',
    )
    expect(s).toContain('if ratingKind is user then set rating of dst to stars')
    expect(s).toContain('set «class pLov» of dst to favorite')
    expect(s).toContain(
      'if (exists (some track of p whose persistent ID is "OLD0000000000000")) and not (exists (some track of p whose persistent ID is "NEW0000000000000")) then',
    )
    expect(s).toContain('duplicate dst to (contents of p)')
  })

  // Music renamed «loved» to «favorited» in macOS 14; each Mac compiles the script against
  // its own dictionary, so either word fails the whole carry-over on the other side of the
  // rename and the replacement lands in none of the old entry's playlists.
  it('copies the favorite under its raw code so it compiles before and after the rename', () => {
    expect(s).toContain('set favorite to «class pLov» of src')
    expect(s).not.toMatch(/\b(favorited|loved)\b/)
  })

  // A computed rating is Music's average of the album, not stars the DJ gave: copying it
  // would turn a guess into a user rating on the new entry.
  it('copies only a rating the DJ set', () => {
    expect(s).not.toMatch(/^\s*set rating of dst/m)
  })

  // Smart playlists answer -54 to a manual add and refill from their rules anyway, and the
  // library, folders and Music's own lists are not the DJ's crates.
  it('leaves smart playlists, folders and the library untouched', () => {
    expect(s).toContain(
      'repeat with p in (every user playlist whose smart is false and special kind is none)',
    )
    expect(s).not.toContain('library playlist 1 whose smart')
    expect(s.match(/duplicate /g)).toHaveLength(1)
  })

  // The delete after this checks the same label; a misaligned snapshot must not graft one
  // song's history onto another.
  it('checks the old entry by its own label before copying anything', () => {
    const check = s.indexOf(
      'if (artist of src) & " - " & (name of src) is not "A - B" then return "mismatch"',
    )
    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(s.indexOf('set played count'))
  })

  // No try anywhere: a playlist Music refuses must fail the whole script, so the caller keeps
  // the old entry instead of deleting it with that playlist still pointing at it.
  it('lets any failure stop the script instead of swallowing it', () => {
    expect(s).not.toContain('try')
  })

  // Playlist names never enter the script; the only text from the user is the label, and a
  // quote in it would otherwise close the string and break (or rewrite) the script.
  it('escapes quotes and backslashes in the label', () => {
    const q = buildCarryOverScript('OLD0000000000000', 'NEW0000000000000', 'Mr "Big" \\ Co - "Hit"')
    expect(q).toContain('is not "Mr \\"Big\\" \\\\ Co - \\"Hit\\"" then return "mismatch"')
  })
})

// Music answers an `add` of a file whose name, artist and album match an entry it already
// has with that entry, importing nothing, even across formats (measured 30/10: an AIFF added
// over its WAV came back with the WAV's persistent ID). Renaming the old entry for the length
// of the add is what makes Music import the new file.
describe('buildReplacingMarkScript', () => {
  it('appends the mark to the name of the entry the DJ confirmed, and only that one', () => {
    const s = buildReplacingMarkScript('OLD0000000000000', 'A - B', true)
    expect(s).toContain('whose persistent ID is "OLD0000000000000"')
    const check = s.indexOf(
      'if (artist of theTrack) & " - " & (name of theTrack) is not "A - B" then return "mismatch"',
    )
    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(s.indexOf('set name of theTrack'))
    expect(s).toContain(`set name of theTrack to (name of theTrack) & "${REPLACING_MARK}"`)
  })

  // Restoring checks for the marked name, so an entry Music or the DJ renamed meanwhile is
  // left as it is instead of losing the tail of its new name.
  it('takes the mark off only an entry that still carries it', () => {
    const s = buildReplacingMarkScript('OLD0000000000000', 'A - B', false)
    expect(s).toContain(
      `if (artist of theTrack) & " - " & (name of theTrack) is not "A - B${REPLACING_MARK}" then return "mismatch"`,
    )
    expect(s).toContain(
      `set name of theTrack to text 1 thru -${REPLACING_MARK.length + 1} of theName`,
    )
  })

  // `text 1 thru -19` of a name that is only the mark raises instead of giving "".
  it('restores an empty name without slicing past its start', () => {
    const s = buildReplacingMarkScript('OLD0000000000000', 'A - ', false)
    expect(s).toContain(`if (length of theName) > ${REPLACING_MARK.length} then`)
    expect(s).toContain('set name of theTrack to ""')
  })

  it('escapes quotes in the label', () => {
    expect(buildReplacingMarkScript('OLD', 'Mr "Big" - Hit', true)).toContain(
      'is not "Mr \\"Big\\" - Hit" then return "mismatch"',
    )
  })
})

describe('markAppleMusicReplacing', () => {
  it('reads what Music answered', async () => {
    const run = vi.fn(async () => 'set\n')
    await expect(markAppleMusicReplacing('OLD', 'A - B', true, run)).resolves.toBe('set')
    expect(run).toHaveBeenCalledWith(buildReplacingMarkScript('OLD', 'A - B', true))
    await expect(
      markAppleMusicReplacing('OLD', 'A - B', true, async () => 'mismatch'),
    ).resolves.toBe('mismatch')
    await expect(
      markAppleMusicReplacing('OLD', 'A - B', true, async () => 'missing'),
    ).resolves.toBe('missing')
  })

  it('fails on anything else', async () => {
    await expect(markAppleMusicReplacing('OLD', 'A - B', true, async () => '')).rejects.toThrow()
  })
})

// The key Music keeps in its preferences, read 30/10 off the user's Mac:
//   "media-folder-url" => "file:///Volumes/Public/Music/Music/Media.localized/"
describe('parseMediaFolderUrl', () => {
  it('turns the file URL into the folder path', () => {
    expect(parseMediaFolderUrl('file:///Volumes/Public/Music/Music/Media.localized/\n')).toBe(
      '/Volumes/Public/Music/Music/Media.localized',
    )
  })

  it('decodes escaped characters', () => {
    expect(parseMediaFolderUrl('file:///Users/me/Music/Mi%20M%C3%BAsica/')).toBe(
      '/Users/me/Music/Mi Música',
    )
  })

  it('gives nothing for anything that is not a local folder', () => {
    expect(parseMediaFolderUrl('')).toBeUndefined()
    expect(parseMediaFolderUrl('https://example.com/Media/')).toBeUndefined()
    expect(parseMediaFolderUrl('file://server/share/')).toBeUndefined()
  })
})

describe('carryOverToAppleMusicCopy', () => {
  it('reads how many playlists got the new entry', async () => {
    const run = vi.fn(async () => 'carried\t2\n')
    await expect(carryOverToAppleMusicCopy('OLD', 'NEW', 'A - B', run)).resolves.toBe('carried')
    expect(run).toHaveBeenCalledWith(buildCarryOverScript('OLD', 'NEW', 'A - B'))
  })

  it('passes the old entry being gone or renamed back to the caller', async () => {
    await expect(
      carryOverToAppleMusicCopy('OLD', 'NEW', 'A - B', async () => 'missing\n'),
    ).resolves.toBe('missing')
    await expect(
      carryOverToAppleMusicCopy('OLD', 'NEW', 'A - B', async () => 'mismatch\n'),
    ).resolves.toBe('mismatch')
  })

  it('fails on anything else, so the old entry is not deleted on a guess', async () => {
    await expect(carryOverToAppleMusicCopy('OLD', 'NEW', 'A - B', async () => '')).rejects.toThrow()
    await expect(
      carryOverToAppleMusicCopy('OLD', 'NEW', 'A - B', async () => {
        throw new Error('Music got an error: -54')
      }),
    ).rejects.toThrow('-54')
  })
})

describe('Music entries for loaded files', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const row = (...f: string[]) => f.join(FS)
  const PID = '6E592CFE07A6246A'
  const OTHER = '5FA52DD35E307CBB'

  it('reads each file track name with the label the scripts check', () => {
    expect(
      parseFileNames([row(PID, 'DJ Ter', 'This Rap', ''), row('nope', 'A', 'B', '')].join(RS)),
    ).toEqual([{ persistentId: PID, name: 'This Rap', label: 'DJ Ter - This Rap' }])
  })

  // A list copy in Music shows when it was added, read the way the Music review reads it.
  it('reads the date added as the local wall-clock time Music holds', () => {
    const secs = (Date.UTC(2026, 8, 25, 8, 47, 13) - Date.UTC(2001, 0, 1)) / 1000
    const [r] = parseFileNames(
      row(PID, 'DJ Ter', 'This Rap', `${Math.floor(secs / 86400)}:${secs % 86400}`),
    )
    expect(r.dateAdded).toBe(new Date(2026, 8, 25, 8, 47, 13).toISOString())
  })

  it('reads locations and drops tracks whose file is missing', () => {
    expect(parseFileLocations([row(PID, '/m/a.aiff'), row(OTHER, '')].join(RS))).toEqual([
      { persistentId: PID, path: '/m/a.aiff' },
    ])
  })

  // The NAS stores names decomposed while Surco works composed (entryForFile), and a file
  // Music holds twice must come back as two entries so the review can refuse to guess.
  it('matches a loaded path composed and keeps every entry on the same file', () => {
    const composed = '/m/Caf\u00e9.aiff'
    const decomposed = '/m/Cafe\u0301.aiff'
    expect(decomposed).not.toBe(composed)
    const rows = [
      { persistentId: 'A', path: decomposed, label: 'X - Caf\u00e9' },
      { persistentId: 'B', path: decomposed, label: 'X - Caf\u00e9' },
      { persistentId: 'C', path: '/m/other.aiff', label: 'Y - Z' },
    ]
    expect(entriesForPaths(rows, [composed, '/m/none.aiff'])).toEqual({
      [composed]: [
        { persistentId: 'A', label: 'X - Caf\u00e9' },
        { persistentId: 'B', label: 'X - Caf\u00e9' },
      ],
    })
  })

  // A user who never uses Music would see it launch just because they reviewed a folder.
  it('does not open Music to ask unless told to', async () => {
    const run = vi.fn().mockResolvedValue('false\n')
    expect(await musicFileEntries([{ path: '/m/a.aiff', title: 'T' }], false, run)).toEqual({
      consulted: false,
      entries: {},
    })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toBe(buildMusicRunningScript())
  })

  // Locations cost 15 ms each on SMB, so only tracks named like a loaded title are asked.
  it('asks for the location of only the tracks named like a loaded title, ignoring case', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(
        [row(PID, 'A', 'Caf\u00e9 Mix', '9033:31633'), row(OTHER, 'B', 'Unrelated', '')].join(RS),
      )
      .mockResolvedValueOnce(row(PID, '/m/a.aiff'))
    const out = await musicFileEntries(
      [
        { path: '/m/a.aiff', title: 'CAFE\u0301 mix' },
        { path: '/m/b.aiff', title: 'Other' },
      ],
      true,
      run,
    )
    expect(out).toEqual({
      consulted: true,
      entries: {
        '/m/a.aiff': [
          {
            persistentId: PID,
            label: 'A - Caf\u00e9 Mix',
            dateAdded: new Date(2025, 8, 25, 8, 47, 13).toISOString(),
          },
        ],
      },
    })
    expect(run.mock.calls[1][0]).toBe(buildFileLocationsScript([PID]))
  })

  // The review exists for stray spaces: a Music name with one must still find its file.
  // Only the title filter is loose; the path still decides which entry is the file's.
  it('matches a title against a Music name that differs only in surrounding spaces', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(row(PID, 'A', 'Song ', ''))
      .mockResolvedValueOnce(row(PID, '/m/a.aiff'))
    const out = await musicFileEntries([{ path: '/m/a.aiff', title: ' Song' }], true, run)
    expect(out.entries['/m/a.aiff']).toEqual([{ persistentId: PID, label: 'A - Song ' }])
    expect(run.mock.calls[1][0]).toBe(buildFileLocationsScript([PID]))
  })

  it('asks an open Music without launching it and skips locations when no name matches', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce('true\n')
      .mockResolvedValueOnce(row(PID, 'A', 'Something else', ''))
    expect(await musicFileEntries([{ path: '/m/a.aiff', title: 'T' }], false, run)).toEqual({
      consulted: true,
      entries: {},
    })
    expect(run).toHaveBeenCalledTimes(2)
  })

  // Music raises -1728 on an empty library; that is an answer ("nothing here"), not a failure.
  it('treats an empty library as consulted with nothing found', async () => {
    const run = vi.fn().mockRejectedValue(new Error("Can't get name of every track. (-1728)"))
    expect(await musicFileEntries([{ path: '/m/a.aiff', title: 'T' }], true, run)).toEqual({
      consulted: true,
      entries: {},
    })
  })

  it('reports not consulted instead of rejecting when Music fails otherwise', async () => {
    const run = vi.fn().mockRejectedValue(new Error('Music got an error (-600)'))
    expect(await musicFileEntries([{ path: '/m/a.aiff', title: 'T' }], true, run)).toEqual({
      consulted: false,
      entries: {},
    })
  })

  // A DJ who renamed the track inside Music leaves no title to match, and the file it plays
  // must not be trashed from under it. Its length and byte count still point at it.
  it('finds an entry renamed inside Music by the length or size of the file', async () => {
    const RENAMED = 'AAAAAAAAAAAAAAAA'
    const BY_SIZE = 'BBBBBBBBBBBBBBBB'
    const run = vi
      .fn()
      .mockResolvedValueOnce(
        [
          row(RENAMED, 'A', 'Renamed in Music', ''),
          row(BY_SIZE, 'B', 'Else', ''),
          row(OTHER, 'C', 'Third', ''),
        ].join(RS),
      )
      .mockResolvedValueOnce(
        [
          row(RENAMED, '241,7', '1000'),
          row(BY_SIZE, '99', '9000000'),
          row(OTHER, '320', '1000'),
        ].join(RS),
      )
      .mockResolvedValueOnce([row(RENAMED, '/m/a.mp3'), row(BY_SIZE, '/m/b.mp3')].join(RS))
    const out = await musicFileEntries(
      [{ path: '/m/a.mp3', title: 'Original Title' }],
      true,
      run,
      undefined,
      {
        path: '/m/a.mp3',
        durationSec: 240.9,
        size: 9000000,
      },
    )
    expect(out).toEqual({
      consulted: true,
      entries: { '/m/a.mp3': [{ persistentId: RENAMED, label: 'A - Renamed in Music' }] },
    })
    expect(run.mock.calls[1][0]).toBe(buildFileFactsScript())
    expect(run.mock.calls[2][0]).toBe(buildFileLocationsScript([RENAMED, BY_SIZE]))
  })

  // The answer gates a trash: a Music that hangs must not hold the file forever, and a
  // timeout reads as "could not ask", which keeps it.
  it('bounds a lookup by length and size in time and keeps the file when it runs out', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(row(PID, 'A', 'Other', ''))
      .mockRejectedValueOnce(new Error('Command failed: osascript (timeout)'))
    const out = await musicFileEntries([{ path: '/m/a.mp3', title: 'T' }], true, run, undefined, {
      path: '/m/a.mp3',
      durationSec: 240,
      size: 1,
    })
    expect(out).toEqual({ consulted: false, entries: {} })
    expect(run.mock.calls[1][1]).toMatchObject({ timeout: expect.any(Number) })
  })

  // The lists pair by position: a track added between two reads would shift every length
  // onto the next entry's ID and miss the one that plays the file.
  it('fails the lookup when the library changed while its lengths were read', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce(row(PID, 'A', 'Other', ''))
      .mockResolvedValueOnce('changed\n')
    const out = await musicFileEntries([{ path: '/m/a.mp3', title: 'T' }], true, run, undefined, {
      path: '/m/a.mp3',
      durationSec: 240,
      size: 1,
    })
    expect(out).toEqual({ consulted: false, entries: {} })
  })

  // Only the names read can mean "empty library" by -1728. The same code from any later
  // read, after a title already matched, says nothing about the file and must keep it.
  it('fails the lookup when a read after the names raises -1728', async () => {
    for (const late of [1, 2]) {
      const run = vi.fn().mockResolvedValueOnce(row(PID, 'A', 'T', ''))
      if (late === 2) run.mockResolvedValueOnce('')
      run.mockRejectedValueOnce(new Error("Can't get location of item 1. (-1728)"))
      const out = await musicFileEntries([{ path: '/m/a.mp3', title: 'T' }], true, run, undefined, {
        path: '/m/a.mp3',
        durationSec: 240,
        size: 1,
      })
      expect(out).toEqual({ consulted: false, entries: {} })
    }
  })

  // A row Music gave no usable length or size for cannot be ruled out, so it is asked.
  it('asks the location of a track whose length or size did not read as a number', async () => {
    const BLANK = 'AAAAAAAAAAAAAAAA'
    const ZERO = 'BBBBBBBBBBBBBBBB'
    const run = vi
      .fn()
      .mockResolvedValueOnce(
        [row(BLANK, 'A', 'X', ''), row(ZERO, 'B', 'Y', ''), row(OTHER, 'C', 'Z', '')].join(RS),
      )
      .mockResolvedValueOnce(
        [
          row(BLANK, 'missing value', '1000'),
          row(ZERO, '320', '0'),
          row(OTHER, '320', '1000'),
        ].join(RS),
      )
      .mockResolvedValueOnce('')
    await musicFileEntries([{ path: '/m/a.mp3', title: 'T' }], true, run, undefined, {
      path: '/m/a.mp3',
      durationSec: 240,
      size: 9,
    })
    expect(run.mock.calls[2][0]).toBe(buildFileLocationsScript([BLANK, ZERO]))
  })

  it('reads lengths and sizes in bulk, refusing a library that changed between reads', () => {
    const script = buildFileFactsScript()
    expect(script).toContain('duration of every file track of library playlist 1')
    expect(script).toContain('size of every file track of library playlist 1')
    expect(script).toContain('if pidsBefore is not pidsAfter then return "changed"')
    expect(script).toContain('if (count of file tracks of library playlist 1) is 0 then return ""')
    expect(script).not.toContain('location')
  })

  it('reads the names in bulk and guards the empty library', () => {
    const script = buildFileNamesScript()
    expect(script).toContain('persistent ID of every file track of library playlist 1')
    expect(script).toContain('if (count of file tracks of library playlist 1) is 0 then return ""')
    expect(script).not.toContain('location')
    expect(script).toContain('date added of every file track of library playlist 1')
    expect(script).toContain('(x div 86400)')
  })

  // POSIX path is a system coercion: inside the tell block it yields "" for every track
  // (appleMusicPlaylists.ts), so the locations must leave it first.
  it('reads locations only for the wanted IDs and coerces them outside the tell block', () => {
    const script = buildFileLocationsScript([PID, OTHER])
    expect(script).toContain(`{"${PID}", "${OTHER}"}`)
    expect(script).toContain('location of item i of theTracks')
    expect(script.indexOf('POSIX path of loc')).toBeGreaterThan(script.indexOf('end tell'))
  })

  it('finds the one Music entry on a file under the title it had before the edit', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce([row(PID, 'A', 'Old Name', ''), row(OTHER, 'B', 'X', '')].join(RS))
      .mockResolvedValueOnce(row(PID, '/m/a.aiff'))
    expect(await musicEntryForFile('/m/a.aiff', ['New Name', 'Old Name'], true, run)).toEqual({
      persistentId: PID,
      label: 'A - Old Name',
    })
  })

  // Read as "no entry", two entries on one file (or two spellings of it that musicPathKey
  // folds together) let a rename retire the original from under both, each left with "!".
  // Rejected, the caller keeps the original the way it does when Music could not answer.
  it('refuses to pick when Music holds the file twice, so a rename keeps the original', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce([row(PID, 'A', 'T', ''), row(OTHER, 'A', 'T', '')].join(RS))
      .mockResolvedValueOnce([row(PID, '/m/a.aiff'), row(OTHER, '/m/a.aiff')].join(RS))
    await expect(musicEntryForFile('/m/a.aiff', ['T'], true, run)).rejects.toThrow()
  })

  it('opens a closed Music for a title its saved library holds, so a renamed file is followed even with Music shut', () => {
    const cache = [{ title: 'Dust In The Wind (Electricstomp Mix)', artist: 'Interface' }]
    expect(libraryCacheHoldsTitle(cache, [' dust in the wind (electricstomp mix) '])).toBe(true)
  })

  // Music stores whichever spelling it resolved: the NAS behind the ~/Music/Music link, and
  // the folder's case as it is on disk. Missing the entry here skips the relink, and the
  // original is retired from under an entry that keeps its playlists.
  it('finds the entry Music stored under the link target and the folder case on disk', async () => {
    const keyOf = pathKey({
      realPath: (p) => p.replace('/Users/dj/Music/Music', '/Volumes/NAS'),
      homeMusicDir: '/Users/dj/Music/Music',
    })
    const run = vi
      .fn()
      .mockResolvedValueOnce(row(PID, 'DJ Koze', 'T', ''))
      .mockResolvedValueOnce(row(PID, '/Volumes/NAS/Dj Koze/a.aiff'))
    expect(
      await musicEntryForFile('/Users/dj/Music/Music/DJ Koze/a.aiff', ['T'], true, run, keyOf),
    ).toEqual({ persistentId: PID, label: 'DJ Koze - T' })
  })

  it('tells a Music that could not answer apart from one without the file, so a rename never retires a file Music may still play', async () => {
    const run = vi.fn().mockRejectedValue(new Error('Music got an error (-1712)'))
    await expect(musicEntryForFile('/m/a.aiff', ['T'], true, run)).rejects.toThrow()
  })

  it('opens a closed Music for a file inside its media folder, which Music filed itself', () => {
    const folder = '/Volumes/Public/Music/Music/Media.localized'
    expect(insideFolder(`${folder}/Music/Interface/Dust In The Wind/a.mp3`, folder)).toBe(true)
    expect(insideFolder('/volumes/public/music/music/media.localized/Music/a.mp3', folder)).toBe(
      true,
    )
    expect(insideFolder('/Volumes/Public/Music/Media.localized2/a.mp3', folder)).toBe(false)
    expect(insideFolder('/Users/dj/Music/a.mp3', undefined)).toBe(false)
  })

  it('leaves Music shut for a title it does not hold or when Surco never read the library', () => {
    const cache = [{ title: 'Other', artist: 'A' }]
    expect(libraryCacheHoldsTitle(cache, ['Dust In The Wind'])).toBe(false)
    expect(libraryCacheHoldsTitle(null, ['Dust In The Wind'])).toBe(false)
  })
})

// Before trashing a list copy's file: the renderer's lookup goes by title and misses a track
// renamed in Music. Measured 09/10 on a 2045-track SMB library: `whose location is` never
// matched (35-45 s each), one track at a time took 102 s, the bulk lists 47 s with pairs
// identical to the one-at-a-time read.
// Asked before Surco deletes a conversion it wrote into the Media folder after a failed add:
// an entry the add made anyway must keep its file.
describe('appleMusicHoldsFile', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const PID = '6E592CFE07A6246A'

  it('says whether an entry plays the file', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce([PID, 'A', 'Title', ''].join(FS))
      .mockResolvedValueOnce([PID, '/m/A - Title.wav'].join(FS))
    await expect(appleMusicHoldsFile('/m/A - Title.wav', ['Title'], run)).resolves.toBe(true)
    await expect(
      appleMusicHoldsFile('/m/A - Title.wav', ['Title'], async () => ['X', 'A', 'B', ''].join(RS)),
    ).resolves.toBe(false)
  })

  // A "no" here deletes the file outright, so an entry Music stored under another spelling
  // of the same path (link target, folder case on disk) must still count as holding it.
  it('counts an entry stored under another spelling of the file, so its file is not deleted', async () => {
    const keyOf = pathKey({
      realPath: (p) => p.replace('/Users/dj/Music/Music', '/Volumes/NAS'),
      homeMusicDir: '/Users/dj/Music/Music',
    })
    const run = vi
      .fn()
      .mockResolvedValueOnce([PID, 'DJ Koze', 'Title', ''].join(FS))
      .mockResolvedValueOnce([PID, '/Volumes/NAS/Media/Dj Koze/x.aiff'].join(FS))
    await expect(
      appleMusicHoldsFile('/Users/dj/Music/Music/Media/DJ Koze/x.aiff', ['Title'], run, keyOf),
    ).resolves.toBe(true)
  })

  it('rejects when Music could not be asked, so the caller keeps the file', async () => {
    await expect(
      appleMusicHoldsFile('/m/a.wav', ['T'], async () => {
        throw new Error('AppleEvent timed out (-1712)')
      }),
    ).rejects.toThrow()
  })
})

// Asked whether Music uses a file on conversions and checks the DJ never pointed at Music.
// A closed Music stays closed: opening it would jump them to its window.
describe('musicMayHoldFile', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const PID = '6E592CFE07A6246A'
  const OTHER = '0123456789ABCDEF'
  const closed = () =>
    vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'false'
      throw new Error(`Music was asked: ${script.slice(0, 40)}`)
    })

  // The saved library has no locations, so a title it holds only says Music may play the file.
  it('never opens a closed Music, answering from the library Surco saved instead', async () => {
    const run = closed()
    const saved = [{ title: 'Title', artist: 'A' }]
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['Title'],
        async () => ({ cache: saved, inMediaFolder: false }),
        run,
      ),
    ).resolves.toBe('unverified')
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['Other'],
        async () => ({ cache: saved, inMediaFolder: false }),
        run,
      ),
    ).resolves.toBe(false)
    expect(run.mock.calls.every(([script]) => script === buildMusicRunningScript())).toBe(true)
  })

  it('reads a closed Music with no saved library as not holding the file', async () => {
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['Title'],
        async () => ({ cache: null, inMediaFolder: false }),
        closed(),
      ),
    ).resolves.toBe(false)
  })

  // A re-ask round covers every loose row, and reading each file's tags only to find nothing
  // to match them against was a NAS read per row for nothing.
  it('reads the titles only when there is something to match them against', async () => {
    const titles = vi.fn(async () => ['Title'])
    await musicMayHoldFile(
      '/m/a.aiff',
      titles,
      async () => ({ cache: null, inMediaFolder: false }),
      closed(),
    )
    await musicMayHoldFile(
      '/m/a.aiff',
      titles,
      async () => ({ cache: null, inMediaFolder: true }),
      closed(),
    )
    expect(titles).not.toHaveBeenCalled()
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        titles,
        async () => ({ cache: [{ title: 'Title', artist: 'A' }], inMediaFolder: false }),
        closed(),
      ),
    ).resolves.toBe('unverified')
    expect(titles).toHaveBeenCalledTimes(1)
  })

  it('takes a file inside the Music media folder as held while Music is closed', async () => {
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['Title'],
        async () => ({ cache: null, inMediaFolder: true }),
        closed(),
      ),
    ).resolves.toBe('listed')
  })

  // Two entries on one file are still Music playing it: a copy elsewhere would leave both
  // on a file that no longer gets the new tags.
  it('counts a file Music lists twice as held', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce(
        [[PID, 'A', 'T', ''].join(FS), [OTHER, 'A', 'T', ''].join(FS)].join(RS),
      )
      .mockResolvedValueOnce([[PID, '/m/a.aiff'].join(FS), [OTHER, '/m/a.aiff'].join(FS)].join(RS))
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        run,
      ),
    ).resolves.toBe('listed')
  })

  it('says not held when the open Music has no entry on the file', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce('')
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        run,
      ),
    ).resolves.toBe(false)
  })

  // A file with no title (a downloaded WAV) gives no name to find its entry by. Taken as
  // listed, the trash kept it for good and the editor gave a loose download the library
  // button. Music's locations say whether an entry really points at it.
  describe('a file with no title while Music is open', () => {
    const locations = (paths: string[]) =>
      vi.fn(async (script: string): Promise<string> => {
        if (script === buildMusicRunningScript()) return 'true'
        if (script === buildFileLocationsAllScript())
          return paths.map((p, i) => [`${PID.slice(0, 15)}${i}`, p].join(FS)).join(RS)
        throw new Error(`unexpected script ${script.slice(0, 30)}`)
      })
    const none = async () => ({ cache: null, inMediaFolder: false })

    it('is listed only when an entry points at its path', async () => {
      await expect(musicMayHoldFile('/m/a.wav', [], none, locations(['/m/a.wav']))).resolves.toBe(
        'listed',
      )
      await expect(
        musicMayHoldFile('/m/a.wav', [], none, locations(['/m/other.wav'])),
      ).resolves.toBe(false)
    })

    it('rejects when the locations cannot be read, never answering listed blindly', async () => {
      const run = vi.fn(async (script: string): Promise<string> => {
        if (script === buildMusicRunningScript()) return 'true'
        throw new Error('AppleEvent timed out')
      })
      await expect(musicMayHoldFile('/m/a.wav', [], none, run)).rejects.toThrow()
    })

    // Reading every location took over 85 s on a NAS library (03/12) and froze Music while
    // Surco opened. The verdict the list shows looks for the name Music gives an untitled
    // import, its file name, and confirms it by the location of that one entry.
    describe('looked up by file name', () => {
      const music = (named: string, at: string) =>
        vi.fn(async (script: string): Promise<string> => {
          if (script === buildMusicRunningScript()) return 'true'
          if (script === whileMusicOpen(buildFileNamesScript()))
            return [PID, 'Access', named, ''].join(FS)
          if (script === whileMusicOpen(buildFileLocationsScript([PID]))) return [PID, at].join(FS)
          throw new Error(`unexpected script ${script.slice(0, 30)}`)
        })
      const file = '/m/Access - Partymak.flac'

      it('is listed when the entry named after the file points at it', async () => {
        const run = music('Access - Partymak', file)
        await expect(musicMayHoldFile(file, [], none, run, undefined, true)).resolves.toBe('listed')
        expect(run.mock.calls.some(([s]) => s === buildFileLocationsAllScript())).toBe(false)
      })

      it('is not listed when that entry plays another file', async () => {
        const run = music('Access - Partymak', '/m/other.flac')
        await expect(musicMayHoldFile(file, [], none, run, undefined, true)).resolves.toBe(false)
      })

      // A closed Music has no locations to confirm a name with: a download called "Intro"
      // would match any owned track of that title.
      it('is never matched by file name against a closed Music', async () => {
        const run = vi.fn(async (): Promise<string> => 'false')
        const saved = async () => ({
          cache: [{ title: 'Access - Partymak' }],
          inMediaFolder: false,
        })
        await expect(musicMayHoldFile(file, [], saved, run, undefined, true)).resolves.toBe(false)
      })
    })

    // Every location in Music is one long script (47 s for 2045 tracks on SMB): a batch of
    // untitled downloads reads it once.
    it('reads the locations once for a whole batch', async () => {
      const run = locations(['/m/b.wav'])
      const batch = batchMusicRunner(run)
      for (const file of ['/m/a.wav', '/m/b.wav', '/m/c.wav'])
        await musicMayHoldFile(file, [], none, batch.run)
      expect(run.mock.calls.filter(([s]) => s === buildFileLocationsAllScript())).toHaveLength(1)
    })
  })

  // Every name in Music is dumped to find one file's entry: a batch of loose files asked for
  // that dump once per file, one after another.
  it('dumps the names once for a whole batch and again after it', async () => {
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === whileMusicOpen(buildFileNamesScript())) return [PID, 'A', 'Other', ''].join(FS)
      throw new Error('unexpected script')
    })
    const batch = batchMusicRunner(run)
    for (const file of ['/m/a.aiff', '/m/b.aiff', '/m/c.aiff'])
      await musicMayHoldFile(
        file,
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        batch.run,
      )
    const dumps = () =>
      run.mock.calls.filter(([script]) => script === whileMusicOpen(buildFileNamesScript()))
    expect(dumps()).toHaveLength(1)
    batch.reset()
    await musicMayHoldFile(
      '/m/d.aiff',
      ['T'],
      async () => ({ cache: null, inMediaFolder: false }),
      batch.run,
    )
    expect(dumps()).toHaveLength(2)
  })

  // Music quit between the two questions: asking it for names would open it again.
  it('never reopens a Music that quit while it was being asked', async () => {
    const run = vi.fn().mockResolvedValueOnce('true').mockResolvedValue('false')
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        run,
      ),
    ).rejects.toThrow()
    expect(run.mock.calls.every(([script]) => script === buildMusicRunningScript())).toBe(true)
  })

  // The editor's question about a few files shares one names dump and keeps none of it, so
  // no dump older than Music's library is left for the next question or batch.
  it('shares one names dump within a lookup outside a batch and keeps none after it', async () => {
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === whileMusicOpen(buildFileNamesScript())) return [PID, 'A', 'Other', ''].join(FS)
      throw new Error('unexpected script')
    })
    const ask = (files: string[]) =>
      oneMusicLookup(
        (lookupRun) =>
          Promise.all(
            files.map((file) =>
              musicMayHoldFile(
                file,
                ['T'],
                async () => ({ cache: null, inMediaFolder: false }),
                lookupRun,
              ),
            ),
          ),
        run,
      )
    await ask(['/m/a.aiff', '/m/b.aiff'])
    await ask(['/m/c.aiff'])
    expect(
      run.mock.calls.filter(([script]) => script === whileMusicOpen(buildFileNamesScript())),
    ).toHaveLength(2)
  })

  // Each loose file asked Music twice whether it was open (once here, once in the lookup),
  // one osascript each behind the Music limiter: a thousand loose files ran some two thousand.
  it.each(['a batch', 'a lookup'])(
    'asks once whether Music is open and dumps the names once for %s',
    async (kind) => {
      const run = vi.fn(async (script: string): Promise<string> => {
        if (script === buildMusicRunningScript()) return 'true'
        if (script === whileMusicOpen(buildFileNamesScript()))
          return [PID, 'A', 'Other', ''].join(FS)
        throw new Error('unexpected script')
      })
      const files = ['/m/a.aiff', '/m/b.aiff', '/m/c.aiff', '/m/d.aiff', '/m/e.aiff']
      const ask = (lookupRun: typeof runOsascript) =>
        Promise.all(
          files.map((file) =>
            musicMayHoldFile(
              file,
              ['T'],
              async () => ({ cache: null, inMediaFolder: false }),
              lookupRun,
            ),
          ),
        )
      if (kind === 'a lookup') await oneMusicLookup(ask, run)
      else await ask(batchMusicRunner(run).run)
      const asked = (script: string) => run.mock.calls.filter(([s]) => s === script).length
      expect(asked(buildMusicRunningScript())).toBe(1)
      expect(asked(whileMusicOpen(buildFileNamesScript()))).toBe(1)
    },
  )

  // A batch keeps Music's open answer for every file, but a file's location is asked with a
  // tell, which opens a Music that quit since: past a second the answer is asked again.
  it('never tells a Music that quit since the batch saw it open', async () => {
    let open = 'true'
    let at = 0
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return open
      if (script === whileMusicOpen(buildFileNamesScript())) return [PID, 'A', 'T', ''].join(FS)
      return [PID, '/m/elsewhere.aiff'].join(FS)
    })
    const batch = batchMusicRunner(run, () => at)
    const closed = async () => ({ cache: null, inMediaFolder: false })
    await expect(musicMayHoldFile('/m/a.aiff', ['T'], closed, batch.run)).resolves.toBe(false)
    const tells = () =>
      run.mock.calls.filter(
        ([s]) => s !== buildMusicRunningScript() && s !== whileMusicOpen(buildFileNamesScript()),
      ).length
    expect(tells()).toBe(1)
    open = 'false'
    at = 5000
    await expect(musicMayHoldFile('/m/b.aiff', ['T'], closed, batch.run)).rejects.toThrow()
    expect(tells()).toBe(1)
  })

  // The batch trusts its open answer for a second, so a Music that quit within it was told
  // to dump its names, and a tell opens a Music that is not running. The script asks Music
  // itself whether it is open before telling it anything.
  it('never reopens a Music that quit right after saying it was open', async () => {
    let open = true
    let launched = false
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) {
        const was = open
        open = false
        return String(was)
      }
      if (script.startsWith('if application "Music" is running then'))
        return open ? [PID, 'A', 'T', ''].join(FS) : MUSIC_CLOSED
      if (script.includes('tell application "Music"')) {
        launched ||= !open
        open = true
      }
      return ''
    })
    const batch = batchMusicRunner(run, () => 0)
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        batch.run,
      ),
    ).rejects.toThrow()
    expect(launched).toBe(false)
  })

  // A library that changed while its locations were read fails that one read. Kept for the
  // batch, that answer failed every later file too, and none of their sources was retired.
  it('reads the locations again after a read the library changed under', async () => {
    const answers = ['changed', [PID, '/m/elsewhere.aiff'].join(FS)]
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      return answers.shift() ?? ''
    })
    const batch = batchMusicRunner(run, () => 0)

    await expect(batch.run(buildFileLocationsAllScript())).resolves.toBe('changed')

    await expect(batch.run(buildFileLocationsAllScript())).resolves.toBe(
      [PID, '/m/elsewhere.aiff'].join(FS),
    )
  })

  // The saved library is a whole-library JSON read off disk and the media folder a `defaults`
  // run: an open Music answers without them.
  it('reads what a closed Music answers by only once Music is seen closed', async () => {
    const closed = vi.fn(async () => ({ cache: null, inMediaFolder: false }))
    const run = vi
      .fn()
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce('true')
      .mockResolvedValueOnce('')
    await musicMayHoldFile('/m/a.aiff', ['T'], closed, run)
    expect(closed).not.toHaveBeenCalled()
  })

  it('rejects when the open Music could not answer, so main keeps the file where it is', async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce('true')
      .mockRejectedValue(new Error('AppleEvent timed out (-1712)'))
    await expect(
      musicMayHoldFile(
        '/m/a.aiff',
        ['T'],
        async () => ({ cache: null, inMediaFolder: false }),
        run,
      ),
    ).rejects.toThrow()
  })
})

// What a trash or a clean-up asks of Music: only a file Music is seen playing keeps it back.
describe('musicListsFiles', () => {
  const FS = '\u001f'
  const PID = '6E592CFE07A6246A'

  // A closed Music's saved library has titles and no locations, so its answer could only be
  // 'unverified', which the trash throws away: read anyway, it parsed the whole library on
  // the main thread and read every file's tags for each trash.
  it('reads neither the saved library nor the tags while Music is closed', async () => {
    vi.mocked(loadLibraryCache).mockClear()
    const run = vi.fn(async (script: string) => {
      if (script === buildMusicRunningScript()) return 'false'
      throw new Error(`Music was asked: ${script.slice(0, 40)}`)
    })
    const titlesOf = vi.fn(async () => ['T'])
    expect(
      await musicListsFiles(
        ['/Music/Media/a.m4a', '/m/b.wav'],
        titlesOf,
        run,
        undefined,
        async () => '/Music/Media',
      ),
    ).toEqual([true, false])
    expect(loadLibraryCache).not.toHaveBeenCalled()
    expect(titlesOf).not.toHaveBeenCalled()
  })

  it('asks an open Music once whether it is open and dumps its names once for all the files', async () => {
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === whileMusicOpen(buildFileNamesScript())) return [PID, 'A', 'T', ''].join(FS)
      return [PID, '/m/b.wav'].join(FS)
    })
    const files = ['/m/a.wav', '/m/b.wav', '/m/c.wav']
    expect(await musicListsFiles(files, async () => ['T'], run)).toEqual([false, true, false])
    const asked = (script: string) => run.mock.calls.filter(([s]) => s === script).length
    expect(asked(buildMusicRunningScript())).toBe(1)
    expect(asked(whileMusicOpen(buildFileNamesScript()))).toBe(1)
  })

  // Every location in Music was read for a file with no title: on a library on a NAS that
  // takes over a minute and the trash waits five seconds, twice. Nothing happened for ten,
  // the file went as one Music does not play, and Music stayed busy with the read.
  it('looks for an untitled file by its file name instead of reading every location', async () => {
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === buildFileLocationsAllScript()) throw new Error('every location was read')
      if (script === whileMusicOpen(buildFileNamesScript())) return [PID, 'A', 'b', ''].join(FS)
      return [PID, '/m/b.wav'].join(FS)
    })
    expect(await musicListsFiles(['/m/a.wav', '/m/b.wav'], async () => [], run)).toEqual([
      false,
      true,
    ])
    expect(run.mock.calls.map(([script]) => script)).not.toContain(buildFileLocationsAllScript())
  })

  // Its entry may have been renamed in Music, and the file would leave it pointing at nothing.
  const renamedLibrary = (facts: () => Promise<string>) =>
    vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === whileMusicOpen(buildFileNamesScript()))
        return [
          [PID, 'A', 'Renamed in Music', ''].join(FS),
          ['5FA52DD35E307CBB', 'A', 'a', ''].join(FS),
        ].join('\u001e')
      if (script === whileMusicOpen(buildFileFactsScript())) return facts()
      return script.includes('5FA52DD35E307CBB')
        ? ['5FA52DD35E307CBB', '/m/a.wav'].join(FS)
        : [PID, '/m/b.wav'].join(FS)
    })
  const likeOf = async () => ({ durationSec: 200.4, size: 1000 })

  it('keeps an untitled file whose entry Music calls by another name', async () => {
    const run = renamedLibrary(async () => [PID, '200', '999'].join(FS))
    const files = ['/m/a.wav', '/m/b.wav', '/m/c.wav']
    expect(
      await musicListsFiles(files, async () => [], run, undefined, undefined, likeOf, 1000),
    ).toEqual([true, true, false])
    // Open, names, the locations by name, lengths, the locations by length: a question per
    // file ran past the trash's wait with a dozen of them.
    expect(run).toHaveBeenCalledTimes(5)
  })

  // The trash takes no answer as not played: one slow or failed read of the lengths sent away
  // the files Music had already been seen playing.
  it.each([
    ['fails', () => Promise.reject(new Error('timed out'))],
    ['does not end in time', () => new Promise<string>(() => {})],
  ])('keeps what the names found when the read of the lengths %s', async (_, facts) => {
    expect(
      await musicListsFiles(
        ['/m/a.wav', '/m/b.wav'],
        async () => [],
        renamedLibrary(facts),
        undefined,
        undefined,
        likeOf,
        20,
      ),
    ).toEqual([true, false])
  })

  // A file name like "01" matches half the library: that read failing must not undo what the
  // title of another file of the selection had answered.
  it('keeps what a title found when the look by file name fails', async () => {
    const run = vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === whileMusicOpen(buildFileNamesScript()))
        return [[PID, 'A', 'T', ''].join(FS), ['5FA52DD35E307CBB', 'A', '01', ''].join(FS)].join(
          '\u001e',
        )
      if (script.includes('5FA52DD35E307CBB')) throw new Error('timed out')
      return [PID, '/m/t.wav'].join(FS)
    })
    const titlesOf = async (path: string) => (path === '/m/t.wav' ? ['T'] : [])
    expect(await musicListsFiles(['/m/01.wav', '/m/t.wav'], titlesOf, run)).toEqual([false, true])
  })

  it('asks Music nothing more once the time is up', async () => {
    let signal: AbortSignal | undefined
    const run = vi.fn(async (script: string, options?: { signal?: AbortSignal }) => {
      if (script === buildMusicRunningScript()) return 'true'
      signal = options?.signal
      return new Promise<string>(() => {})
    })
    await musicListsFiles(['/m/b.wav'], async () => [], run, undefined, undefined, likeOf, 20)
    expect(signal?.aborted).toBe(true)
  })
})

// Before a loose source is removed for good after output: an entry Music names after the file,
// or one renamed inside Music, has no title to be found by, so every location is read.
describe('musicPlaysFile', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const PID = '6E592CFE07A6246A'
  const open = (locations: string) =>
    vi.fn(async (script: string): Promise<string> => {
      if (script === buildMusicRunningScript()) return 'true'
      if (script === buildFileLocationsAllScript()) return locations
      throw new Error(`unexpected script: ${script.slice(0, 40)}`)
    })

  it('finds the entry by its file, whatever it is named', async () => {
    const run = open([`${PID}${FS}/m/Untitled.wav`, `${PID}${FS}/m/b.wav`].join(RS))
    await expect(musicPlaysFile('/m/Untitled.wav', run)).resolves.toBe(true)
    await expect(musicPlaysFile('/m/other.wav', run)).resolves.toBe(false)
  })

  it('matches the spelling the key folds together', async () => {
    const run = open(`${PID}${FS}/m/Cafe\u0301.wav`)
    await expect(musicPlaysFile('/m/Café.wav', run)).resolves.toBe(true)
  })

  // A closed Music cannot say by file without being opened, which would take the DJ to its
  // window: it says so, and the caller asks the way the in-place retire does.
  it('says a closed Music is closed without opening it', async () => {
    const run = vi.fn(async (script: string) => {
      if (script === buildMusicRunningScript()) return 'false'
      throw new Error('Music was asked')
    })
    await expect(musicPlaysFile('/m/a.wav', run)).resolves.toBe('closed')
    expect(run.mock.calls.every(([script]) => script === buildMusicRunningScript())).toBe(true)
  })

  it('rejects when the library changed during the read', async () => {
    await expect(musicPlaysFile('/m/a.wav', open('changed'))).rejects.toThrow()
  })
})

describe('musicFileLocations', () => {
  const RS = '\u001e'
  const FS = '\u001f'
  const PID = '6E592CFE07A6246A'
  const OTHER = '5FA52DD35E307CBB'

  it('pairs each file track with its file from bulk reads, converting outside the tell', async () => {
    let script = ''
    const run = vi.fn(async (s: string) => {
      script = s
      return [`${PID}${FS}/m/a.aiff`, `${OTHER}${FS}/m/b.wav`].join(RS)
    })
    expect(await musicFileLocations(run)).toEqual([
      { persistentId: PID, path: '/m/a.aiff' },
      { persistentId: OTHER, path: '/m/b.wav' },
    ])
    expect(script).toContain('set theLocs to location of every file track of library playlist 1')
    expect(script.indexOf('POSIX path of')).toBeGreaterThan(script.indexOf('end tell'))
    const inMusic = script.slice(0, script.indexOf('end tell'))
    expect(inMusic).not.toMatch(/\b(delete|duplicate|add)\b|set \w+ of/)
  })

  // The default Apple Event timeout is 120 s (-1712); the reads took 45 s on 2045 tracks.
  it('gives the bulk reads ten minutes, so a large library does not time out', async () => {
    let script = ''
    await musicFileLocations(
      vi.fn(async (s: string) => {
        script = s
        return ''
      }),
    )
    const start = script.indexOf('with timeout of 600 seconds')
    const end = script.indexOf('end timeout')
    expect(start).toBeGreaterThan(script.indexOf('tell application "Music"'))
    expect(start).toBeLessThan(script.indexOf('set pidsBefore'))
    expect(end).toBeGreaterThan(script.indexOf('set pidsAfter'))
    expect(end).toBeLessThan(script.indexOf('end tell'))
  })

  // Two bulk lists pair by position: a track added or removed in between would shift them.
  it('fails when the library changed while the locations were read', async () => {
    let script = ''
    const run = vi.fn(async (s: string) => {
      script = s
      return 'changed'
    })
    await expect(musicFileLocations(run)).rejects.toThrow('music-library-changed')
    const before = script.indexOf('set pidsBefore to persistent ID of every file track')
    const after = script.indexOf('set pidsAfter to persistent ID of every file track')
    expect(before).toBeGreaterThan(-1)
    expect(before).toBeLessThan(script.indexOf('set theLocs'))
    expect(after).toBeGreaterThan(script.indexOf('set theLocs'))
    expect(script).toContain('if pidsBefore is not pidsAfter then return "changed"')
  })

  // -1728 is also what a vanished track reference raises: only the script's own count may
  // call the library empty, or the file would be trashed on a failed read.
  it('reads an empty library as no files, told apart inside the script', async () => {
    let script = ''
    const run = vi.fn(async (s: string) => {
      script = s
      return ''
    })
    expect(await musicFileLocations(run)).toEqual([])
    const guard = script.indexOf(
      'if (count of file tracks of library playlist 1) is 0 then return ""',
    )
    expect(guard).toBeGreaterThan(script.indexOf('tell application "Music"'))
    expect(guard).toBeLessThan(script.indexOf('set pidsBefore'))
    const failed = vi.fn().mockRejectedValue(new Error('execution error: (-1728)'))
    await expect(musicFileLocations(failed)).rejects.toThrow('-1728')
  })

  // The caller keeps the file when Music could not be read.
  it('lets any other failure through', async () => {
    const run = vi.fn().mockRejectedValue(new Error('execution error: (-600)'))
    await expect(musicFileLocations(run)).rejects.toThrow('-600')
  })
})

describe('buildVerifyEntryScript', () => {
  it('embeds both persistent IDs through appleScriptString', () => {
    const script = buildVerifyEntryScript('NEW"1234NEW12345', 'OLD\\1234OLD12345')

    expect(script).toContain(`whose persistent ID is ${appleScriptString('NEW"1234NEW12345')}`)
    expect(script).toContain(`whose persistent ID is ${appleScriptString('OLD\\1234OLD12345')}`)
  })

  it('asks nothing about an old entry when none was given', () => {
    const script = buildVerifyEntryScript('NEW1234NEW123456')

    expect(script).not.toContain('theOldMatches')
  })

  // Measured 30/10: a property of "every track whose" throws -1728 with zero matches, and
  // location in bulk fails, so the list is taken first and each property read from one track.
  it('takes the track list first and reads the properties from one track', () => {
    const script = buildVerifyEntryScript('NEW1234NEW123456')

    expect(script).toContain('set theMatches to (every track of library playlist 1 whose')
    expect(script).not.toMatch(/(name|persistent ID|location) of \(every track/)
    expect(script).toContain('location of theTrack')
  })

  it('coerces the location outside the Music tell block', () => {
    const script = buildVerifyEntryScript('NEW1234NEW123456')
    const tellBody = script.slice(script.indexOf('tell application'), script.indexOf('end tell'))

    expect(tellBody).not.toContain('POSIX path')
    expect(script).toContain('POSIX path')
  })

  it('walks the playlists only when asked', () => {
    expect(buildVerifyEntryScript('NEW1234NEW123456')).not.toContain('user playlist')
    expect(buildVerifyEntryScript('NEW1234NEW123456', undefined, true)).toContain('user playlist')
  })

  it('marks a location Music would not hand over apart from an entry with no file', () => {
    const script = buildVerifyEntryScript('NEW1234NEW123456')

    expect(script).toContain('on error')
    expect(script).toContain('surco-location-unreadable')
  })

  it('lists only normal playlists', () => {
    const script = buildVerifyEntryScript('NEW1234NEW123456', undefined, true)

    expect(script).toContain('user playlist whose smart is false and special kind is none')
  })
})

describe('parseVerifyEntry', () => {
  const FS = '\u001f'

  it('reads every field, keeping a tab and a newline inside the album', () => {
    const stdout = [
      'ok',
      '/Music/A.aiff',
      'Till I Come',
      'ATB',
      'Two\tparts\nof it',
      '1',
      '1',
      'Mix',
      'Fav',
    ].join(FS)

    expect(parseVerifyEntry(`${stdout}\n`)).toEqual({
      location: '/Music/A.aiff',
      name: 'Till I Come',
      artist: 'ATB',
      album: 'Two\tparts\nof it',
      artworks: 1,
      oldExists: true,
      playlists: ['Mix', 'Fav'],
    })
  })

  it('parses a missing value location as an empty one', () => {
    const stdout = ['ok', 'missing value', 'N', 'A', 'B', '0', '', ''].join(FS)

    expect(parseVerifyEntry(stdout)).toEqual({
      location: '',
      name: 'N',
      artist: 'A',
      album: 'B',
      artworks: 0,
      playlists: [],
    })
  })

  it('reports an old entry that is gone', () => {
    const stdout = ['ok', '/x.wav', 'N', 'A', 'B', '2', '0'].join(FS)

    expect(parseVerifyEntry(stdout)).toMatchObject({ oldExists: false, playlists: [] })
  })

  it('answers the missing sentinel', () => {
    expect(parseVerifyEntry('missing\n')).toBe('missing')
  })
})

describe('parseVerifyEntry refusing what is not an entry', () => {
  const FS = '\u001f'

  it.each([
    ['empty output', ''],
    ['garbage', 'garbage'],
    ['a truncated row', ['ok', '/x.wav', 'N', 'A'].join(FS)],
  ])('throws on %s instead of inventing an entry with no artwork', (_label, stdout) => {
    expect(() => parseVerifyEntry(stdout)).toThrow()
  })

  it('tells a location Music would not hand over from an entry with no file', () => {
    const row = (loc: string) => ['ok', loc, 'N', 'A', 'B', '1', ''].join(FS)

    expect(parseVerifyEntry(row('surco-location-unreadable'))).toMatchObject({ location: null })
    expect(parseVerifyEntry(row('missing value'))).toMatchObject({ location: '' })
  })
})

describe('readMusicEntryFacts', () => {
  const row = ['ok', '/x.aiff', 'N', 'A', 'B', '1', ''].join('\u001f')

  it('rejects when Music does not answer in time instead of hanging', async () => {
    const stuck = vi.fn(() => new Promise<string>(() => {}))

    await expect(
      readMusicEntryFacts('NEW1234NEW123456', undefined, { run: stuck, timeoutMs: 20 }),
    ).rejects.toThrow()
  })

  it('does not read playlists unless asked', async () => {
    const run = vi.fn<typeof runOsascript>(async () => row)

    await readMusicEntryFacts('NEW1234NEW123456', undefined, { run })
    await readMusicEntryFacts('NEW1234NEW123456', undefined, { run, withPlaylists: true })

    expect(run.mock.calls[0][0]).not.toContain('user playlist')
    expect(run.mock.calls[1][0]).toContain('user playlist')
  })
})

// Music may keep the modified date when an entry moves to another file, and the playlist read
// keeps a track's file until that date changes: the old file would stay in the playlist.
describe('relinkAppleMusicEntry', () => {
  it('forgets the file the playlist read kept for the entry, even when the relink fails', async () => {
    forgetTrackLocation.mockClear()
    await relinkAppleMusicEntry('ABCDEF0123456789', '/m/new.wav', async () => '')
    await expect(
      relinkAppleMusicEntry('0123456789ABCDEF', '/m/new.wav', async () => {
        throw new Error('Music quit')
      }),
    ).rejects.toThrow('Music quit')
    expect(forgetTrackLocation.mock.calls).toEqual([['ABCDEF0123456789'], ['0123456789ABCDEF']])
  })
})
