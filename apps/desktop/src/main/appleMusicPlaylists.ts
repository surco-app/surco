// Reading a playlist as a source of tracks, the counterpart to the write side in
// applemusic.ts. Only the user's own playlists are offered: the library itself is not a
// crate anyone picks to work on, and the smart playlists Music ships with ("Recently
// Added", "Top 25 Most Played") are queries, not selections.

import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  AppleMusicPlaylist,
  AppleMusicPlaylistTracks,
  AppleMusicTrackMeta,
} from '../shared/types'
import {
  loadTrackLocations,
  saveTrackLocations,
  type TrackLocations,
  trackLocationForgets,
} from './appleMusicPlaylistCache'
import {
  appleScriptString,
  askWhileMusicOpen,
  MUSIC_CLOSED,
  RETHROW_QUIT,
  runOsascript,
} from './applemusic'

export function buildPlaylistDumpScript(): string {
  return [
    'tell application "Music"',
    '  set userPlaylists to every user playlist',
    // Same guard buildLibraryDumpScript needs: AppleScript will not coerce an empty
    // list, so asking for a property of every item of one raises -1728 and would fail
    // the whole dialog on a library with no playlists instead of opening it empty.
    '  if (count of userPlaylists) is 0 then return ""',
    // Music's playlist of every song, on a line of its own ahead of the rows. Its name
    // follows the system language, so only its kind tells it from a playlist the user
    // happened to name the same.
    '  set libraryId to ""',
    '  try',
    '    set libraryId to persistent ID of (first user playlist whose special kind is Music)',
    '  end try',
    '  set out to {}',
    // Read one playlist at a time rather than three bulk property fetches. The names and
    // IDs would come back as lists, but `count of tracks of every user playlist` collapses
    // to a SINGLE number (measured against Music on macOS 26: it returns 0), so indexing
    // into it failed the whole dump with "Can't make item 1 of 0 into type Unicode text.
    // (-1700)". A per-playlist read is the only form that yields a count per row.
    '  repeat with p in userPlaylists',
    // The folder a playlist lives in, last so the parser can peel it from a known end —
    // both names are user-typed and may hold tabs. A playlist at the root has no parent,
    // and asking for one raises, so the try leaves it empty.
    '    set folderName to ""',
    '    try',
    '      set folderName to name of (parent of p)',
    '    end try',
    '    set end of out to (name of p) & tab & (count of tracks of p) & tab & (persistent ID of p) & tab & folderName',
    '  end repeat',
    'end tell',
    "set AppleScript's text item delimiters to linefeed",
    'return libraryId & linefeed & (out as text)',
  ].join('\n')
}

// Trailing fields are peeled off the end, never split left to right: a playlist name is
// user-typed and can hold a tab, and splitting would truncate the name and read the rest
// of it as the count. Same reasoning as parseLibraryDump.
const TRAILING_PID = /\t([0-9A-F]{16})$/
// With the folder appended, the ID is no longer last. It has a fixed shape, so it is found
// wherever it sits and everything after it is the folder — which lets a folder name hold a
// tab without shifting any other field.
const PID_THEN_FOLDER = /\t([0-9A-F]{16})\t([\s\S]*)$/
const TRAILING_COUNT = /\t(\d+)$/
const LIBRARY_LINE = /^([0-9A-F]{16})$/

export function parsePlaylistDump(stdout: string): AppleMusicPlaylist[] {
  const rows: AppleMusicPlaylist[] = []
  let libraryId: string | undefined
  for (const line of stdout.split('\n')) {
    const library = line.match(LIBRARY_LINE)
    if (library) {
      libraryId = library[1]
      continue
    }
    // Rows written before folders were read end at the ID; both shapes have to load.
    const withFolder = line.match(PID_THEN_FOLDER)
    const pid = withFolder ?? line.match(TRAILING_PID)
    if (!pid) continue
    const folder = withFolder?.[2]?.trim()
    const rest = line.slice(0, pid.index)
    const cnt = rest.match(TRAILING_COUNT)
    if (!cnt) continue
    const name = rest.slice(0, cnt.index).trim()
    if (!name) continue
    rows.push({ name, count: Number(cnt[1]), persistentId: pid[1], ...(folder ? { folder } : {}) })
  }
  return rows.map((r) => (r.persistentId === libraryId ? { ...r, library: true } : r))
}

export async function dumpAppleMusicPlaylists(): Promise<AppleMusicPlaylist[]> {
  const stdout = await runOsascript(buildPlaylistDumpScript(), {
    maxBuffer: 8 * 1024 * 1024,
  })
  return parsePlaylistDump(stdout)
}

// The playlist is re-found by persistent ID rather than by the name the dialog showed:
// the user can rename or delete it in Music between opening the dialog and importing,
// and a name lookup would then load the wrong crate or nothing at all.
export function buildPlaylistTracksScript(persistentId: string, from = 1, to?: number): string {
  return [
    'tell application "Music"',
    `  set theLists to (every user playlist whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theLists) is 0 then return ""',
    '  set theList to item 1 of theLists',
    '  set total to count of tracks of theList',
    '  if total is 0 then return "0" & (ASCII character 29)',
    `  set f to ${from}`,
    '  if f > total then return (total as text) & (ASCII character 29)',
    to === undefined ? '  set u to total' : `  set u to ${to}`,
    '  if u > total then set u to total',
    // Two bulk property fetches rather than a round trip per track: measured against Music
    // on macOS 26, a 400-track playlist costs 14.34s read one track at a time and 1.39s
    // read this way, for an identical result. Unlike `count of tracks` (see the dump
    // script), these two really do return one item per track.
    //
    // A playlist mixes the user's own files with Apple Music streaming rows, which carry
    // no file at all: those come back as `missing value` here and become an empty path
    // below, so the caller can count them rather than never learn they existed.
    '  set theLocs to location of tracks f thru u of theList',
    // The entry's identity travels with its file so a conversion can update THAT library
    // copy instead of adding a second one. Without it an imported track looks to Surco
    // like a file it has never seen, and converting it duplicates the song in Music.
    '  set thePids to persistent ID of tracks f thru u of theList',
    // What Music knows that an untagged file does not. Measured on a real library: the WAVs
    // carry title/artist/album/year/genre and nothing else, while Music holds the grouping
    // ("Bases, Chocolate") and the artwork for the very same track.
    '  set theGroupings to grouping of tracks f thru u of theList',
    '  set theYears to year of tracks f thru u of theList',
    '  set theComments to comment of tracks f thru u of theList',
    '  set theTrackNos to track number of tracks f thru u of theList',
    '  set theDiscNos to disc number of tracks f thru u of theList',
    '  set theBpms to bpm of tracks f thru u of theList',
    '  set theRatings to rating of tracks f thru u of theList',
    // Music reports a rating it computed itself for tracks the user never rated (measured:
    // all 400 of one playlist). Importing those would write stars nobody gave, so the kind
    // travels too and only `user` survives the parse.
    '  set theRatingKinds to rating kind of tracks f thru u of theList',
    '  set thePlays to played count of tracks f thru u of theList',
    'end tell',
    'if class of theLocs is not list then set theLocs to {theLocs}',
    'if class of thePids is not list then set thePids to {thePids}',
    'if class of theGroupings is not list then set theGroupings to {theGroupings}',
    'if class of theYears is not list then set theYears to {theYears}',
    'if class of theComments is not list then set theComments to {theComments}',
    'if class of theTrackNos is not list then set theTrackNos to {theTrackNos}',
    'if class of theDiscNos is not list then set theDiscNos to {theDiscNos}',
    'if class of theBpms is not list then set theBpms to {theBpms}',
    'if class of theRatings is not list then set theRatings to {theRatings}',
    'if class of theRatingKinds is not list then set theRatingKinds to {theRatingKinds}',
    'if class of thePlays is not list then set thePlays to {thePlays}',
    'set out to {}',
    'repeat with i from 1 to count of thePids',
    '  set loc to item i of theLocs',
    '  set p to ""',
    // POSIX path is a SYSTEM coercion, not one of Music's: performed inside the tell block
    // above it yields an empty string with no error, so every track read as "no file" and
    // a playlist of real files imported nothing. Measured against Music on macOS 26.
    '  if loc is not missing value then',
    '    try',
    '      set p to POSIX path of loc',
    '    end try',
    '  end if',
    // Unit separator between fields, record separator between rows. Grouping and comment
    // are user-typed, so both a tab and a newline can really appear inside them, and with
    // this many columns one stray tab would misread every field after it. These two control
    // characters cannot be typed into a Music field.
    // The empty field holds the place of the modified date, which only the database read sends.
    '  set end of out to p & (ASCII character 31) & (item i of thePids) & (ASCII character 31) & (item i of theGroupings) & (ASCII character 31) & (item i of theYears) & (ASCII character 31) & (item i of theComments) & (ASCII character 31) & (item i of theTrackNos) & (ASCII character 31) & (item i of theDiscNos) & (ASCII character 31) & (item i of theBpms) & (ASCII character 31) & (item i of theRatings) & (ASCII character 31) & (item i of theRatingKinds) & (ASCII character 31) & "" & (ASCII character 31) & (item i of thePlays)',
    'end repeat',
    "set AppleScript's text item delimiters to (ASCII character 30)",
    'return (total as text) & (ASCII character 29) & (out as text)',
  ].join('\n')
}

// The missing count is carried rather than dropped in silence: a user who counts 128 in
// Music and sees 122 rows here cannot tell which six are missing or why, and that gap is
// exactly what arrives later as a bug report with no way to reproduce it.
//
// Fields are split on the unit separator and rows on the record separator, never on tab or
// newline: grouping and comment are user-typed and can hold both.
const US = '\u001f'
const RS = '\u001e'
const GS = '\u001d'

// Music says "unset" with a zero for year, track number, disc number and bpm (measured on a
// real library), so a zero must not travel as data the user never entered.
function num(value: string | undefined): string | undefined {
  const v = value?.trim()
  return v && v !== '0' ? v : undefined
}

function text(value: string | undefined): string | undefined {
  const v = value?.trim()
  return v ? v : undefined
}

export function parsePlaylistTracks(stdout: string): AppleMusicPlaylistTracks {
  const paths: string[] = []
  const persistentIds: Record<string, string> = {}
  const meta: Record<string, AppleMusicTrackMeta> = {}
  const seen = new Set<string>()
  let missing = 0
  const at = stdout.indexOf(GS)
  const total = at === -1 ? undefined : Number(stdout.slice(0, at))
  const told = total === undefined ? {} : { total }
  // A trailing record separator is the delimiter's, not a track's.
  const body = stdout
    .slice(at + 1)
    .replace(/\n$/, '')
    .replace(new RegExp(`${RS}+$`), '')
  if (!body) return { paths, persistentIds, meta, missing, ...told }
  for (const line of body.split(RS)) {
    const f = line.split(US)
    const path = f[0]?.trim() ?? ''
    if (!path) {
      missing += 1
      continue
    }
    // Two entries in Music can point at the same file (measured: a 982-track playlist held
    // 981 distinct paths). The import dedupes them and keeps the first, so the first
    // entry's data is what is kept here — taking the last would stamp the surviving row
    // with the identity of an entry that never made it into the list, and a later
    // conversion would update the wrong library copy.
    if (seen.has(path)) continue
    seen.add(path)
    paths.push(path)
    if (f[1]?.trim()) persistentIds[path] = f[1].trim()

    const entry: AppleMusicTrackMeta = {}
    const grouping = text(f[2])
    if (grouping) entry.grouping = grouping
    const year = num(f[3])
    if (year) entry.year = year
    const comment = text(f[4])
    if (comment) entry.comment = comment
    const trackNumber = num(f[5])
    if (trackNumber) entry.trackNumber = trackNumber
    const discNumber = num(f[6])
    if (discNumber) entry.discNumber = discNumber
    const bpm = num(f[7])
    if (bpm) entry.bpm = bpm
    // Only a rating the user actually gave: Music computes one of its own for everything
    // else (measured: all 400 tracks of one playlist), and writing those into files would
    // invent an opinion nobody expressed.
    if (f[9]?.trim() === 'user') {
      const rating = Number(f[8])
      if (Number.isFinite(rating) && rating > 0) entry.rating = rating
    }
    const plays = Number(f[11])
    if (plays > 0) entry.playCount = plays
    meta[path] = entry
  }
  return { paths, persistentIds, meta, missing, ...told }
}

export async function readAppleMusicPlaylist(
  persistentId: string,
  from?: number,
  to?: number,
): Promise<AppleMusicPlaylistTracks> {
  const stdout = await runOsascript(buildPlaylistTracksScript(persistentId, from, to), {
    maxBuffer: 64 * 1024 * 1024,
  })
  return parsePlaylistTracks(stdout)
}

// The same rows buildPlaylistTracksScript gives, read from the library database through
// macOS's iTunesLibrary framework instead of asked of Music. Measured on a 2,044-track
// playlist on a NAS: Music took about a minute, 200 tracks at a time, while the database
// gave every row in 0.5 s (17 s the first time after the NAS has gone idle), in the same
// order and with the same fields. Fields go through a bulk key path per column: one bridge
// call per track per field cost 17 s on its own.
//
// Recently added has no playlist in Music to read: it is the library's own playlist, kept to
// what was added since `since` and ordered newest first.
export function buildLibraryPlaylistScript(
  persistentId: string,
  since = musicRecentSince(new Date()),
): string {
  const recent = persistentId === RECENTLY_ADDED_ID
  return [
    "ObjC.import('iTunesLibrary')",
    "const hex = (n) => BigInt(n).toString(16).toUpperCase().padStart(16, '0')",
    "const lib = $.ITLibrary.libraryWithAPIVersionError('1.0', null)",
    'const lists = lib.allPlaylists',
    'let found = null',
    'for (let i = 0; i < lists.count && !found; i++) {',
    '  const p = lists.objectAtIndex(i)',
    recent
      ? '  if (p.master) found = p'
      : `  if (hex(p.persistentID.description.js) === ${JSON.stringify(persistentId)}) found = p`,
    '}',
    "if (!found) throw new Error('playlist not in the library database')",
    // Recently added picks its tracks by date first and reads the rest only for those.
    ...(recent
      ? [
          ...recentPicked(since),
          'const set = $.NSMutableIndexSet.indexSet',
          'picked.forEach((i) => set.addIndex(i))',
          'const items = found.items.objectsAtIndexes(set)',
        ]
      : ['const items = found.items']),
    'const col = (key) => ObjC.deepUnwrap(items.valueForKeyPath(key))',
    "const pids = col('persistentID.description')",
    "const groupings = col('grouping')",
    "const years = col('year')",
    "const comments = col('comments')",
    "const trackNos = col('trackNumber')",
    "const discNos = col('album.discNumber')",
    "const bpms = col('beatsPerMinute')",
    "const ratings = col('rating')",
    "const computed = col('ratingComputed')",
    "const modified = col('modifiedDate')",
    "const plays = col('playCount')",
    "const text = (v) => (v === null || v === undefined ? '' : String(v))",
    recent
      ? 'const order = picked.map((_, k) => k).sort((a, b) => added[picked[b]] - added[picked[a]])'
      : 'const order = pids.map((_, i) => i)',
    'const rows = order.map((i) =>',
    "  ['', hex(pids[i]), text(groupings[i]), text(years[i]), text(comments[i]),",
    '   text(trackNos[i]), text(discNos[i]), text(bpms[i]), text(ratings[i]),',
    "   computed[i] ? 'computed' : 'user', modified[i] ? String(modified[i].getTime()) : '', text(plays[i])].join('\\u001f'))",
    "order.length + '\\u001d' + rows.join('\\u001e')",
  ].join('\n')
}

// The library's tracks added since `since`, by their position in it, read from the dates alone.
function recentPicked(since: number): string[] {
  return [
    "const added = ObjC.deepUnwrap(found.items.valueForKeyPath('addedDate')).map((d) => (d ? d.getTime() : 0))",
    `const picked = added.flatMap((t, i) => (t >= ${since} ? [i] : []))`,
  ]
}

// Recently added's count without reading a single file location, for the tree.
export function buildRecentCountScript(since = musicRecentSince(new Date())): string {
  return [
    "ObjC.import('iTunesLibrary')",
    "const lib = $.ITLibrary.libraryWithAPIVersionError('1.0', null)",
    'const lists = lib.allPlaylists',
    'let found = null',
    'for (let i = 0; i < lists.count && !found; i++) {',
    '  const p = lists.objectAtIndex(i)',
    '  if (p.master) found = p',
    '}',
    "if (!found) throw new Error('library playlist not in the library database')",
    ...recentPicked(since),
    'String(picked.length)',
  ].join('\n')
}

export async function readMusicRecentCount(): Promise<number> {
  const stdout = await runOsascript(buildRecentCountScript(), { language: 'JavaScript' })
  return Number(stdout.trim())
}

// The same 30 days every DJ program's Recently added counts, from the start of today.
export function musicRecentSince(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30).getTime()
}

// The file of each of the given tracks, looked up in the whole library. This is the read that
// asks the NAS file by file: 41 s for a 2,171-track library on a warm NAS, almost 4 minutes
// on a cold one, through a macOS service that serves one read at a time and finishes a read
// even when Surco gives up on it.
export function buildLocationsScript(persistentIds: string[]): string {
  return [
    "ObjC.import('iTunesLibrary')",
    "const hex = (n) => BigInt(n).toString(16).toUpperCase().padStart(16, '0')",
    "const lib = $.ITLibrary.libraryWithAPIVersionError('1.0', null)",
    'const lists = lib.allPlaylists',
    'let found = null',
    'for (let i = 0; i < lists.count && !found; i++) {',
    '  const p = lists.objectAtIndex(i)',
    '  if (p.master) found = p',
    '}',
    "if (!found) throw new Error('library playlist not in the library database')",
    `const wanted = new Set(${JSON.stringify(persistentIds)})`,
    "const all = ObjC.deepUnwrap(found.items.valueForKeyPath('persistentID.description')).map(hex)",
    'const set = $.NSMutableIndexSet.indexSet',
    'all.forEach((pid, i) => { if (wanted.has(pid)) set.addIndex(i) })',
    'const items = found.items.objectsAtIndexes(set)',
    "const pids = ObjC.deepUnwrap(items.valueForKeyPath('persistentID.description')).map(hex)",
    "const paths = ObjC.deepUnwrap(items.valueForKeyPath('location.path'))",
    "pids.map((pid, i) => pid + '\\u001f' + (paths[i] || '')).join('\\u001e')",
  ].join('\n')
}

// The playlist's rows come from the database without a file location; each track's file is
// the one resolved before unless Music modified the track since, and only the rest are
// resolved now. Surco's own relinks forget the kept file; checking each one on disk instead
// took 9 to 18 s for a NAS playlist over wifi.
//
// Moving the library elsewhere rewrites every location without touching a modified date, so
// one cached file per media folder is checked on disk. A gone file alone proves nothing: it may
// have been deleted, or the NAS may be off, and Music would give the same path back on every
// open. So Music is asked for that one track, and only a different location from it has every
// file cached under the folder resolved again. The folder is Music's own (up to
// Media.localized), or else a volume or home folder, coarse on purpose so files scattered
// across many folders still cost a handful of checks, not one each.
//
// One file only stands for its folder on a network share, where each check goes over the
// network. On a disk of this Mac, an external one included, every kept file is checked, at a
// fraction of a millisecond each: a folder there can hold tracks Music kept in place next to
// ones it moved to a NAS (02/12, the sample fell on a kept one and 270 of 275 rows were hidden
// as files missing from disk). Music is still asked about one gone file per folder, so files
// deleted in Finder cost one question on each open, not one each; when that one has moved,
// the gone files of the folder are resolved again, not the ones still there.
function mediaRoot(path: string): string {
  const at = path.indexOf('/Media.localized/')
  if (at >= 0) return path.slice(0, at + '/Media.localized/'.length)
  return path.split('/').slice(0, 3).join('/')
}

// A NAS asleep behind a mounted share can hold a stat for the SMB timeout, tens of seconds;
// a check that has not answered by then trusts the cache, as the read did before it checked.
export const EXISTS_TIMEOUT_MS = 2000

export const fileExists = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(true), EXISTS_TIMEOUT_MS)
    access(path)
      .then(
        () => resolve(true),
        () => resolve(false),
      )
      .finally(() => clearTimeout(timer))
  })

const NETWORK_FILESYSTEMS = new Set(['smbfs', 'afpfs', 'nfs', 'webdav'])

export function parseNetworkMounts(stdout: string): string[] {
  return stdout.split('\n').flatMap((line) => {
    const m = / on (.+) \(([^,)]+)/.exec(line)
    return m && NETWORK_FILESYSTEMS.has(m[2]) ? [m[1]] : []
  })
}

// Without the list of mounts, every mounted volume is taken as a share, the cheaper mistake.
export const networkMounts = (): Promise<string[]> =>
  new Promise((resolve) => {
    execFile('/sbin/mount', (err, stdout) =>
      resolve(err ? ['/Volumes'] : parseNetworkMounts(stdout)),
    )
  })

// The folders whose files Music moved, told by asking it about one gone track per folder: a
// different location for that one says the folder moved, the same one says the file was deleted
// or its disk is off.
async function movedRootsOf(
  gone: Iterable<string>,
  pathOf: (persistentId: string) => string,
  run: typeof runOsascript,
): Promise<Set<string>> {
  const probeOf = new Map<string, string>()
  for (const pid of gone) {
    const root = mediaRoot(pathOf(pid))
    if (!probeOf.has(root)) probeOf.set(root, pid)
  }
  const movedRoots = new Set<string>()
  if (probeOf.size === 0) return movedRoots
  const probes = new Set(probeOf.values())
  const answer = await run(buildLocationsScript([...probes]), {
    maxBuffer: 64 * 1024 * 1024,
    language: 'JavaScript',
  })
  for (const row of answer.replace(/\n$/, '').split(RS)) {
    const [pid, path] = row.split(US)
    if (pid && path && probes.has(pid) && path !== pathOf(pid))
      movedRoots.add(mediaRoot(pathOf(pid)))
  }
  return movedRoots
}

// The ids travel inside the script, which osascript takes as an argument: a whole library of
// tens of thousands of tracks would pass the argument limit of macOS.
const LOCATIONS_BATCH = 2000

// Resolves the given tracks again and keeps their files with the modified date each was read at.
async function resolveAgain(
  modifiedOf: Map<string, string>,
  run: typeof runOsascript,
): Promise<TrackLocations> {
  const pids = [...modifiedOf.keys()]
  const forgetsBefore = new Map(pids.map((pid) => [pid, trackLocationForgets(pid)]))
  const stampedBefore = loadTrackLocations()
  const answers: string[] = []
  for (let at = 0; at < pids.length; at += LOCATIONS_BATCH) {
    const answer = await run(buildLocationsScript(pids.slice(at, at + LOCATIONS_BATCH)), {
      maxBuffer: 64 * 1024 * 1024,
      language: 'JavaScript',
    })
    answers.push(answer.replace(/\n$/, ''))
  }
  // Read again after the wait: a relink that landed meanwhile forgot its track's file, and
  // a location resolved before that relink is the file it left. A track another read stamped
  // meanwhile is left as that read stored it.
  const known = loadTrackLocations()
  const restamped = (pid: string) => known[pid]?.modified !== stampedBefore[pid]?.modified
  const ours = pids.filter((pid) => !restamped(pid))
  for (const pid of ours) delete known[pid]
  const mine = new Set(ours)
  for (const row of answers.join(RS).split(RS)) {
    const [pid, path] = row.split(US)
    if (pid && path && mine.has(pid) && trackLocationForgets(pid) === forgetsBefore.get(pid))
      known[pid] = { path, modified: modifiedOf.get(pid) ?? '' }
  }
  saveTrackLocations(known)
  return known
}

// The tracks of a Music playlist the list found gone from disk when it opened, each with the
// file the list had for it. A read trusts one file per folder on a network share, so a folder
// Music moved only in part is caught here, by the disk check the list makes anyway. Gives the
// tracks Music now has at another file; the rest stay gone.
export async function relocateMusicTracks(
  tracks: { persistentId: string; path: string }[],
  run: typeof runOsascript = runOsascript,
): Promise<string[]> {
  const listed = new Map(tracks.map((t) => [t.persistentId, t.path]))
  const pathOf = (pid: string) => listed.get(pid) ?? ''
  const moved = await movedRootsOf(listed.keys(), pathOf, run)
  const stale = [...listed.keys()].filter((pid) => moved.has(mediaRoot(pathOf(pid))))
  if (stale.length === 0) return []
  const before = loadTrackLocations()
  const known = await resolveAgain(
    new Map(stale.map((pid) => [pid, before[pid]?.modified ?? ''])),
    run,
  )
  return stale.filter((pid) => known[pid]?.path && known[pid].path !== pathOf(pid))
}

// Where Music has each track of an open playlist now, against the file Surco kept for it.
// Consolidate copies the files into Music's folder and leaves the originals, so a check of the
// disk passes while Music and the DJ programs use the copies. Gives each file that changed.
export async function verifyMusicLocations(
  persistentIds: string[],
  run: typeof runOsascript = runOsascript,
): Promise<{ from: string; to: string }[]> {
  const before = loadTrackLocations()
  const kept = persistentIds.filter((pid) => before[pid]?.path)
  if (kept.length === 0) return []
  const after = await resolveAgain(new Map(kept.map((pid) => [pid, before[pid].modified])), run)
  return kept.flatMap((pid) => {
    const to = after[pid]?.path
    return to && to !== before[pid].path ? [{ from: before[pid].path, to }] : []
  })
}

export async function readLibraryPlaylist(
  persistentId: string,
  run: typeof runOsascript = runOsascript,
  exists: (path: string) => Promise<boolean> = fileExists,
  mounts: () => Promise<string[]> = networkMounts,
): Promise<AppleMusicPlaylistTracks> {
  const stdout = await run(buildLibraryPlaylistScript(persistentId), {
    maxBuffer: 64 * 1024 * 1024,
    language: 'JavaScript',
  })
  const at = stdout.indexOf(GS)
  const rows = stdout
    .slice(at + 1)
    .replace(/\n$/, '')
    .split(RS)
    .filter(Boolean)
    .map((row) => row.split(US))
  const modifiedOf = new Map(rows.map((f) => [f[1], f[10] ?? '']))
  const known = await currentLocations(modifiedOf, run, exists, mounts)
  const body = rows.map((f) => [known[f[1]]?.path ?? '', ...f.slice(1)].join(US))
  return parsePlaylistTracks(`${stdout.slice(0, at + 1)}${body.join(RS)}`)
}

// Each track's file, by persistent ID: the one kept from before when Music has not modified
// the track since and its folder was not moved, otherwise asked of Music again.
async function currentLocations(
  modifiedOf: Map<string, string>,
  run: typeof runOsascript,
  exists: (path: string) => Promise<boolean>,
  mounts: () => Promise<string[]>,
): Promise<TrackLocations> {
  let known = loadTrackLocations()
  const shares = await mounts()
  const onShare = (path: string) => shares.some((m) => path.startsWith(`${m}/`))
  const checked: string[] = []
  const sampled = new Set<string>()
  for (const [pid, modified] of modifiedOf) {
    const kept = known[pid]
    if (!kept?.path || kept.modified !== modified) continue
    const root = mediaRoot(kept.path)
    if (!onShare(kept.path)) checked.push(pid)
    else if (!sampled.has(root)) {
      sampled.add(root)
      checked.push(pid)
    }
  }
  const there = await Promise.all(checked.map((pid) => exists(known[pid].path)))
  const gone = new Set(checked.filter((_, i) => !there[i]))
  const movedRoots = await movedRootsOf(gone, (pid) => known[pid].path, run)
  const stale = [...modifiedOf].filter(
    ([pid, modified]) =>
      known[pid]?.modified !== modified ||
      (movedRoots.has(mediaRoot(known[pid].path)) && (gone.has(pid) || onShare(known[pid].path))),
  )
  if (stale.length > 0) known = await resolveAgain(new Map(stale), run)
  return known
}

// Every library track with a grouping, from the database in one read: Music keeps a WAV's
// grouping in its library and never writes it into the file (measured: 589 WAVs grouped
// «Bases» in Music, none with a grouping on disk). Three bulk columns, as the playlist read;
// the grouping sits between two fields of fixed shape, so a tab or newline in it reads whole.
export function buildLibraryGroupingsScript(): string {
  return [
    "ObjC.import('iTunesLibrary')",
    "const hex = (n) => BigInt(n).toString(16).toUpperCase().padStart(16, '0')",
    "const lib = $.ITLibrary.libraryWithAPIVersionError('1.0', null)",
    'const lists = lib.allPlaylists',
    'let found = null',
    'for (let i = 0; i < lists.count && !found; i++) {',
    '  const p = lists.objectAtIndex(i)',
    '  if (p.master) found = p',
    '}',
    "if (!found) throw new Error('library playlist not in the library database')",
    'const col = (key) => ObjC.deepUnwrap(found.items.valueForKeyPath(key)) || []',
    "const groupings = col('grouping')",
    "const pids = col('persistentID.description')",
    "const modified = col('modifiedDate')",
    'const rows = []',
    'groupings.forEach((g, i) => {',
    "  if (typeof g === 'string' && g.trim())",
    "    rows.push([hex(pids[i]), g, modified[i] ? String(modified[i].getTime()) : ''].join('\\u001f'))",
    '})',
    "rows.join('\\u001e')",
  ].join('\n')
}

const PID_FIELD = /^[0-9A-F]{16}$/

export interface MusicGroupingRow {
  persistentId: string
  grouping: string
  modified: string
}

// The rows alone: no file is resolved here, which is what asks the NAS track by track.
export async function readMusicGroupings(
  run: typeof runOsascript = runOsascript,
): Promise<MusicGroupingRow[]> {
  const stdout = await run(buildLibraryGroupingsScript(), {
    maxBuffer: 64 * 1024 * 1024,
    language: 'JavaScript',
  })
  return stdout
    .replace(/\n$/, '')
    .split(RS)
    .flatMap((row) => {
      const persistentId = row.slice(0, 16)
      const last = row.lastIndexOf(US)
      const grouping = row.slice(17, last).trim()
      if (!PID_FIELD.test(persistentId) || row[16] !== US || last <= 16 || !grouping) return []
      return [{ persistentId, grouping, modified: row.slice(last + 1) }]
    })
}

// Each track's file, checked as a playlist's are: kept from before unless Music modified the
// track or moved its folder; only the rest are asked of the NAS. A track with no file is left out.
export async function locateMusicTracks(
  tracks: { persistentId: string; modified: string }[],
  run: typeof runOsascript = runOsascript,
  exists: (path: string) => Promise<boolean> = fileExists,
  mounts: () => Promise<string[]> = networkMounts,
): Promise<Map<string, string>> {
  const known = await currentLocations(
    new Map(tracks.map((t) => [t.persistentId, t.modified])),
    run,
    exists,
    mounts,
  )
  return new Map(
    tracks.flatMap((t) => {
      const path = known[t.persistentId]?.path
      return path ? [[t.persistentId, path] as const] : []
    }),
  )
}

// Where Music has one track now, asked past the kept files: one location read, for the file
// the fill is about to write.
export async function musicLocationNow(
  persistentId: string,
  run: typeof runOsascript = runOsascript,
): Promise<string | null> {
  const answer = await run(buildLocationsScript([persistentId]), {
    maxBuffer: 1024 * 1024,
    language: 'JavaScript',
  })
  for (const row of answer.replace(/\n$/, '').split(RS)) {
    const [pid, path] = row.split(US)
    if (pid === persistentId && path) return path
  }
  return null
}

// Which tracks every playlist holds, by persistent ID, from the library database: no file is
// resolved, which is what made reading a playlist off a NAS slow.
export function buildPlaylistMembersScript(): string {
  return [
    "ObjC.import('iTunesLibrary')",
    "const hex = (n) => BigInt(n).toString(16).toUpperCase().padStart(16, '0')",
    "const lib = $.ITLibrary.libraryWithAPIVersionError('1.0', null)",
    'const lists = lib.allPlaylists',
    'const rows = []',
    'for (let i = 0; i < lists.count; i++) {',
    '  const p = lists.objectAtIndex(i)',
    "  const ids = ObjC.deepUnwrap(p.items.valueForKeyPath('persistentID.description')) || []",
    "  rows.push(hex(p.persistentID.description.js) + '\\u001f' + ids.map(hex).join(','))",
    '}',
    "rows.join('\\u001e')",
  ].join('\n')
}

export function parsePlaylistMembers(stdout: string): Record<string, string[]> {
  const members: Record<string, string[]> = {}
  for (const row of stdout.replace(/\n$/, '').split(RS)) {
    const [id, list] = row.split(US)
    if (id?.trim()) members[id.trim()] = list?.trim() ? list.trim().split(',') : []
  }
  return members
}

export async function readPlaylistMembers(): Promise<Record<string, string[]>> {
  const stdout = await runOsascript(buildPlaylistMembersScript(), {
    maxBuffer: 16 * 1024 * 1024,
    language: 'JavaScript',
  })
  return parsePlaylistMembers(stdout)
}

// The same row shape as buildPlaylistTracksScript, for a handful of library entries named
// by persistent ID rather than a whole playlist: a file loaded on its own, not imported from
// Music, still gets what Music knows about it. Measured on a real library: its WAVs carry
// title/artist/album/year/genre only, while Music holds the grouping and the artwork.
//
// One track at a time, each in its own try, like buildArtworkScript: an entry deleted since
// the library snapshot costs only itself. The locations leave the tell block before POSIX
// path touches them, for the reason buildPlaylistTracksScript gives.
export function buildEntriesScript(persistentIds: string[]): string {
  const lookups = persistentIds.flatMap((persistentId) => [
    '  try',
    `    set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '    if (count of theMatches) > 0 then',
    '      set theTrack to item 1 of theMatches',
    '      set end of found to {location of theTrack, persistent ID of theTrack, grouping of theTrack, year of theTrack, comment of theTrack, track number of theTrack, disc number of theTrack, bpm of theTrack, rating of theTrack, rating kind of theTrack, played count of theTrack}',
    '    end if',
    '  on error errText number errNum',
    `    ${RETHROW_QUIT}`,
    '  end try',
  ])
  return [
    'set found to {}',
    'tell application "Music"',
    ...lookups,
    'end tell',
    'set out to {}',
    'repeat with theRow in found',
    '  set loc to item 1 of theRow',
    '  set p to ""',
    '  if loc is not missing value then',
    '    try',
    '      set p to POSIX path of loc',
    '    end try',
    '  end if',
    '  set end of out to p & (ASCII character 31) & (item 2 of theRow) & (ASCII character 31) & (item 3 of theRow) & (ASCII character 31) & (item 4 of theRow) & (ASCII character 31) & (item 5 of theRow) & (ASCII character 31) & (item 6 of theRow) & (ASCII character 31) & (item 7 of theRow) & (ASCII character 31) & (item 8 of theRow) & (ASCII character 31) & (item 9 of theRow) & (ASCII character 31) & (item 10 of theRow) & (ASCII character 31) & "" & (ASCII character 31) & (item 11 of theRow)',
    'end repeat',
    "set AppleScript's text item delimiters to (ASCII character 30)",
    'return out as text',
  ].join('\n')
}

// The entry whose file IS the one loaded, keyed by the loaded path. The library match that
// names the candidates is by title, artist and length, so another rip of the same song
// matches too, and its grouping and art describe a file the user did not load. Compared
// composed: the NAS stores names decomposed while Surco works composed.
export function entryForFile(
  tracks: AppleMusicPlaylistTracks,
  path: string,
): AppleMusicPlaylistTracks {
  const target = path.normalize('NFC')
  const own = tracks.paths.find((p) => p.normalize('NFC') === target)
  if (!own) return { paths: [], persistentIds: {}, meta: {}, missing: 0 }
  return {
    paths: [path],
    persistentIds: tracks.persistentIds[own] ? { [path]: tracks.persistentIds[own] } : {},
    meta: { [path]: tracks.meta[own] ?? {} },
    missing: 0,
  }
}

// The fill is optional and runs whenever a matched track opens: a plain tell reopened a
// Music the user had just quit, so a closed one, or one quitting mid-question, fills nothing.
export async function readAppleMusicEntry(
  path: string,
  persistentIds: string[],
  run: typeof runOsascript = runOsascript,
): Promise<AppleMusicPlaylistTracks> {
  const stdout = await askWhileMusicOpen(buildEntriesScript(persistentIds), run)
  if (stdout.trim() === MUSIC_CLOSED) return { paths: [], persistentIds: {}, meta: {}, missing: 0 }
  return entryForFile(parsePlaylistTracks(stdout), path)
}
