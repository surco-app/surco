import { execFile } from 'node:child_process'
import { basename, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import { insideFolder } from '../shared/format'
import type {
  AppleMusicLookupCandidate,
  LibraryHold,
  MusicFileEntry,
  MusicFileLookup,
  MusicReviewEntry,
  OutputFormat,
  ReviewWriteField,
  TrackMetadata,
} from '../shared/types'
import { createConcurrencyLimiter } from './analysisLimiter'
import { loadLibraryCache } from './appleMusicLibraryCache'
import { forgetTrackLocation } from './appleMusicPlaylistCache'
import { forgetArtworkCopy } from './artworkCopies'

const run = promisify(execFile)

// osascript writes its real failure reason (e.g. "execution error: Music got an error:
// AppleEvent timed out. (-1712)") to stderr, but execFile's rejection message is
// "Command failed: osascript -e <the entire script>" — so surfacing err.message dumps
// the whole AppleScript at the user and hides the one line that explains what went wrong.
// This prefers stderr, leaving err.message only as a last resort.
function osascriptError(err: unknown): Error {
  const e = err as { stderr?: string; message?: string }
  const stderr = typeof e?.stderr === 'string' ? e.stderr.trim() : ''
  if (stderr) {
    // Drop osascript's "line:col:" prefix — it points into a script the user never wrote.
    return new Error(stderr.replace(/^\d+:\d+:\s*/, ''))
  }
  return err instanceof Error ? err : new Error(String(err))
}

export async function runOsascript(
  script: string,
  options?: {
    maxBuffer?: number
    timeout?: number
    language?: 'JavaScript'
    signal?: AbortSignal
  },
): Promise<string> {
  const { language, ...execOptions } = options ?? {}
  const args = language ? ['-l', language, '-e', script] : ['-e', script]
  try {
    const { stdout } = await run('osascript', args, { encoding: 'utf8', ...execOptions })
    return stdout
  } catch (err) {
    const failure = osascriptError(err)
    // Stopped on purpose: nothing went wrong, and the script can hold thousands of IDs.
    if (options?.signal?.aborted) throw failure
    // The script goes to the log, never to the user: Music reports a failure by quoting its
    // own error ("Argument out of range: index must be less than -1") with no hint of which
    // statement raised it, and these scripts are assembled per track from the editor's
    // fields — so without the exact text that ran, the message names nothing to fix.
    log.error('osascript failed', failure.message, '\n--- script ---\n', script)
    throw failure
  }
}

// A string literal AppleScript can compile. JSON.stringify looks close but writes control
// bytes as \u0001, \b or \f and lone surrogates as \ud800, none of which AppleScript reads:
// one such byte in a tag failed the whole script with -2741. AppleScript only knows \\, \",
// \n, \r and \t, so every other C0 byte and any unpaired surrogate is dropped.
const APPLESCRIPT_ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  '"': '\\"',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
}

export function appleScriptString(value: string): string {
  const body = value
    // biome-ignore lint/suspicious/noControlCharactersInRegex: dropping them is the point
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]|\p{Cs}/gu, '')
    .replace(/[\\"\n\r\t]/g, (ch) => APPLESCRIPT_ESCAPES[ch])
  return `"${body}"`
}

// Apple Music imports one file at a time internally, and each add's osascript sits in a
// retry loop (up to 60s) waiting for that import to settle. Bulk conversions now run their
// ffmpeg in parallel, so several could reach the add at once and pile concurrent osascripts
// on Music — no faster (Music serializes them anyway) and prone to contention. This gate
// keeps the adds strictly one-at-a-time while the CPU-bound conversion work overlaps freely.
export const appleMusicLimiter = createConcurrencyLimiter(1)

function textFields(meta: TrackMetadata): [string, string][] {
  return [
    ['name', meta.title],
    ['artist', meta.artist],
    ['album artist', meta.albumArtist],
    ['album', meta.album],
    ['genre', meta.genre],
    ['grouping', meta.grouping],
    ['comment', meta.comment],
  ]
}

// bpm and disc number are the only advanced tags Music exposes to scripting;
// key/publisher/catalog/remixer live solely in the file tag.
function numericFields(meta: TrackMetadata): [string, string][] {
  return [
    ['year', meta.year],
    ['track number', meta.trackNumber],
    ['disc number', meta.discNumber],
    ['bpm', meta.bpm],
  ]
}

// Adds a file to Apple Music and writes every field directly onto the resulting
// track via AppleScript. We don't rely on Apple Music reading the AIFF tags,
// because it ignores several of them (year, grouping) — setting the track
// properties explicitly guarantees the library shows exactly what was edited,
// which is the whole point of the app. If "Copy files to Music Media folder"
// is enabled, the file is copied into the library too.
//
// `add` returns the track reference before Apple Music finishes importing the
// file, so writing properties straight away fails with paramErr (-50) on real
// (large) files. We retry the whole property block until the track settles,
// re-raise any other error, and fail loud if it never becomes writable. The
// 600 tries × 0.1s give a 60s window: a 10s one was not enough for a large
// extended-mix AIFF copied into the library, which gave up and landed untagged.
// What the add answers when Music handed back an entry that was already in the library.
export const ADD_RETURNED_EXISTING = 'surco-add-returned-existing'

export function buildAddScript(filePath: string, meta: TrackMetadata, coverPath?: string): string {
  const sets: string[] = []

  for (const [prop, value] of textFields(meta)) {
    if (value.trim()) sets.push(`      set ${prop} of theTrack to ${appleScriptString(value)}`)
  }

  for (const [prop, value] of numericFields(meta)) {
    const n = parseInt(value, 10)
    if (Number.isFinite(n) && n > 0) sets.push(`      set ${prop} of theTrack to ${n}`)
  }

  // Write the cover explicitly rather than trusting embedded art. Music reads
  // embedded artwork from AIFF/MP3 but ignores it in WAV, so for a uniform
  // result across every output format the artwork is set on the track directly,
  // inside the retry loop so a -50 raised mid-import does not drop it.
  if (coverPath?.trim()) {
    sets.push(
      `      set data of artwork 1 of theTrack to (read (POSIX file ${appleScriptString(coverPath)}) as picture)`,
    )
  }

  // macOS 26 (Tahoe) broke Music's `add`: it can execute without raising, import
  // nothing and return nothing. AppleScript then leaves theTrack UNDEFINED (a `set`
  // from a result-less command wipes the variable, even one pre-initialized to
  // missing value), so the first later reference aborted the whole script with the
  // cryptic "-2753 theTrack is not defined". The guard below detects both reported
  // variants — undefined and an explicit missing value — and, before giving up,
  // polls for the copy an async import may still have created (failing there would
  // push the user into a retry that imports a duplicate). The recovery matches by
  // the tags the converted file itself carries, bounded to entries added after this
  // run started so an older same-titled library copy is never adopted; without a
  // title and artist there is nothing safe to match, so the lookup is skipped and
  // the add fails straight to the clear error.
  const canRecover = !!meta.title.trim() && !!meta.artist.trim()
  const recovery = canRecover
    ? [
        '    if not gotTrack then',
        '      repeat 20 times',
        `        set theMatches to (every track of library playlist 1 whose name is ${appleScriptString(meta.title)} and artist is ${appleScriptString(meta.artist)} and date added is greater than or equal to importStarted)`,
        '        if (count of theMatches) > 0 then',
        '          set theTrack to item 1 of theMatches',
        '          set gotTrack to true',
        '          exit repeat',
        '        end if',
        '        delay 0.5',
        '      end repeat',
        '    end if',
      ]
    : []

  return [
    'tell application "Music"',
    // Importing a long extended-mix AIFF into the library, plus writing its artwork, can
    // outrun the default AppleEvent timeout (~120s) and abort with -1712 even though Music
    // is still working. Widen it so a slow import settles instead of the add failing on a
    // track that would have imported fine.
    '  with timeout of 300 seconds',
    // Two seconds of slack: date added has second resolution, and an import that
    // races the clock edge must still fall inside the recovery window.
    ...(canRecover ? ['    set importStarted to (current date) - 2'] : []),
    // Music answers an add whose file matches an entry it already has with that entry,
    // importing nothing (measured 30/10, even across formats). Any copy carrying the same
    // name and artist can be that entry, and so can one named after the file (Music reads
    // no tags from a WAV), so the answer is checked against all of them, before a single
    // tag is written to it. The IDs come from the track list: asked of an empty `every
    // track whose`, `persistent ID of` raises -1728, and nothing matching is the usual case.
    '    set preexisting to {}',
    ...[
      `whose name is ${appleScriptString(meta.title)} and artist is ${appleScriptString(meta.artist)}`,
      `whose name is ${appleScriptString(basename(filePath, extname(filePath)))}`,
    ].flatMap((filter) => [
      `    set candidates to (every track of library playlist 1 ${filter})`,
      '    repeat with candidate in candidates',
      '      set end of preexisting to persistent ID of candidate',
      '    end repeat',
    ]),
    `    set theTrack to add POSIX file ${appleScriptString(filePath)}`,
    '    set gotTrack to true',
    '    try',
    '      if theTrack is missing value then set gotTrack to false',
    '    on error',
    '      set gotTrack to false',
    '    end try',
    ...recovery,
    '    if not gotTrack then error "Música no importó el archivo y no dio ningún error: es un fallo conocido de macOS 26 (Tahoe). Reinicia la app Música (o el Mac) y vuelve a intentarlo."',
    '    set metaSet to false',
    '    repeat 600 times',
    '      try',
    `        if preexisting contains (persistent ID of theTrack) then return "${ADD_RETURNED_EXISTING}"`,
    ...sets.map((line) => `  ${line}`),
    '        set metaSet to true',
    '        exit repeat',
    '      on error errMsg number errNum',
    '        if errNum is not -50 then error errMsg number errNum',
    '        delay 0.1',
    '      end try',
    '    end repeat',
    '    if not metaSet then error "Apple Music no terminó de importar la pista a tiempo."',
    // The persistent ID is the only handle Music guarantees stable across sessions;
    // it travels back to the renderer so later edits update (or reveal) this exact
    // library copy instead of importing a duplicate.
    '    return persistent ID of theTrack',
    '  end timeout',
    'end tell',
  ].join('\n')
}

// Rewrites every field of an existing library track, located by the persistent ID the
// add returned. Unlike the add — a fresh import with nothing to clear — a sync must
// write empty values too: text cleared with "", numbers with 0 (Music displays both as
// empty), or a tag the user removed in the editor would linger in the library forever.
// When the user deleted the copy from Music the script returns "missing" instead of
// erroring, so the caller can fall back to a fresh add. No retry loop: the track is
// long settled, only a mid-import track raises the -50 the add has to ride out.
export function buildUpdateScript(
  persistentId: string,
  meta: TrackMetadata,
  coverPath?: string,
): string {
  const sets: string[] = []

  for (const [prop, value] of textFields(meta)) {
    sets.push(`  set ${prop} of theTrack to ${appleScriptString(value.trim())}`)
  }

  for (const [prop, value] of numericFields(meta)) {
    const n = parseInt(value, 10)
    sets.push(`  set ${prop} of theTrack to ${Number.isFinite(n) && n > 0 ? n : 0}`)
  }

  if (coverPath?.trim()) {
    sets.push(
      `  set data of artwork 1 of theTrack to (read (POSIX file ${appleScriptString(coverPath)}) as picture)`,
    )
  }

  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then return "missing"',
    '  set theTrack to item 1 of theMatches',
    ...sets,
    '  return persistent ID of theTrack',
    'end tell',
  ].join('\n')
}

// Where a library entry's file actually lives — read after an "Apple Music only" add
// so the caller can tell whether Music COPIED the file into its Media folder (safe to
// remove the temp conversion) or merely referenced the temp path ("Copy files to the
// Media folder" turned off — removing the temp would strand the entry). Empty string
// when the entry is gone or holds no reachable file.
// The alias leaves the tell block before POSIX path touches it. Coercing inside the block
// raises, the try swallows it, and the script returns empty for a track that is plainly
// in the library — measured 14/09, and the reason a replacement never told rekordbox
// which file it superseded.
export function buildLocationScript(persistentId: string): string {
  return [
    'set theLocation to missing value',
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is not 0 then',
    '    try',
    '      set theLocation to location of item 1 of theMatches',
    '    end try',
    '  end if',
    'end tell',
    'if theLocation is missing value then return ""',
    'return POSIX path of theLocation',
  ].join('\n')
}

export async function appleMusicEntryLocation(persistentId: string): Promise<string> {
  const stdout = await runOsascript(buildLocationScript(persistentId))
  return stdout.trim()
}

// What the renderer asks for every track it shows, and again when Music rewrites its library
// on quit. A plain tell reopened Music right after the user quit it, so a closed Music is
// answered with what Music itself said while it was open: its saved library holds no
// locations. An empty answer would read as an entry without a file, so an entry a closed
// Music never answered is null, unknown, which the window treats like any unanswered lookup.
// Surco forgets an entry it relinks or deletes, and the next library read drops the entries
// Music no longer lists, so a remembered file is never one Music stopped using.
const answeredLocations = new Map<string, string>()

export async function musicEntryLocationIfOpen(
  persistentId: string,
  run: typeof runOsascript = runOsascript,
  known: Map<string, string> = answeredLocations,
): Promise<string | null> {
  const out = (await askWhileMusicOpen(buildLocationScript(persistentId), run)).trim()
  if (out === MUSIC_CLOSED) return known.get(persistentId) ?? null
  known.set(persistentId, out)
  return out
}

// The entry's file together with the "artist - name" Music shows for it, the label that
// carrying it over and deleting it are verified against. Read live because a track opened
// from Music may be converted with edited tags: the job's own label would never match.
export function buildEntryScript(persistentId: string): string {
  return [
    'set theLocation to missing value',
    'set theLabel to ""',
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is not 0 then',
    '    set theTrack to item 1 of theMatches',
    '    set theLabel to (artist of theTrack) & " - " & (name of theTrack)',
    '    try',
    '      set theLocation to location of theTrack',
    '    end try',
    '  end if',
    'end tell',
    'if theLocation is missing value then return theLabel & tab',
    'return theLabel & tab & (POSIX path of theLocation)',
  ].join('\n')
}

export async function appleMusicEntry(
  persistentId: string,
  run: typeof runOsascript = runOsascript,
): Promise<{ path: string; label: string }> {
  const stdout = (await run(buildEntryScript(persistentId))).replace(/\n$/, '')
  const cut = stdout.indexOf('\t')
  return cut === -1
    ? { label: '', path: '' }
    : { label: stdout.slice(0, cut), path: stdout.slice(cut + 1) }
}

export type MusicEntryFacts = {
  location: string | null
  name: string
  artist: string
  album: string
  artworks: number
  playlists: string[]
  oldExists?: boolean
}

const LOCATION_UNREADABLE = 'surco-location-unreadable'
const VERIFY_FIELDS = 7
const VERIFY_TIMEOUT_MS = 60_000

// Re-reads an entry after the add or replace so the self-check compares what Music holds
// with what was written. The track list is taken first and each property read from one
// track: a property of "every track whose" throws -1728 with zero matches, and location
// in bulk fails. Fields are separated by control characters because a tag may hold tabs
// and newlines; the location leaves the tell block before POSIX path touches it. The
// playlist membership walks every normal playlist, so it is only read when asked for.
export function buildVerifyEntryScript(
  persistentId: string,
  oldPersistentId?: string,
  withPlaylists = false,
): string {
  return [
    'set FS to ASCII character 31',
    'set theLocation to missing value',
    'set theLocationText to ""',
    'set theOldFlag to ""',
    'set thePlaylists to {}',
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then return "missing"',
    '  set theTrack to item 1 of theMatches',
    '  set theName to name of theTrack',
    '  set theArtist to artist of theTrack',
    '  set theAlbum to album of theTrack',
    '  set theArtworks to count of artworks of theTrack',
    '  try',
    '    set theLocation to location of theTrack',
    '  on error',
    `    set theLocationText to "${LOCATION_UNREADABLE}"`,
    '  end try',
    ...(oldPersistentId === undefined
      ? []
      : [
          `  set theOldMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(oldPersistentId)})`,
          '  if (count of theOldMatches) is 0 then',
          '    set theOldFlag to "0"',
          '  else',
          '    set theOldFlag to "1"',
          '  end if',
        ]),
    ...(withPlaylists
      ? [
          '  set theLists to (every user playlist whose smart is false and special kind is none)',
          '  repeat with p in theLists',
          `    if (count of (every track of p whose persistent ID is ${appleScriptString(persistentId)})) is not 0 then set end of thePlaylists to (name of p)`,
          '  end repeat',
        ]
      : []),
    'end tell',
    'if theLocation is not missing value then set theLocationText to POSIX path of theLocation',
    'set out to {"ok", theLocationText, theName, theArtist, theAlbum, (theArtworks as text), theOldFlag}',
    'repeat with n in thePlaylists',
    '  set end of out to (contents of n)',
    'end repeat',
    "set AppleScript's text item delimiters to FS",
    'return out as text',
  ].join('\n')
}

// Anything but the sentinel or a whole "ok" row is a failed read, never facts: empty or
// cut-off output must not pass for an entry with no artwork and no playlists. A null
// location is a location Music would not hand over; '' is an entry holding no file.
export function parseVerifyEntry(stdout: string): MusicEntryFacts | 'missing' {
  const body = stdout.replace(/\n$/, '')
  if (body === 'missing') return 'missing'
  const parts = body.split(REVIEW_FS)
  if (parts[0] !== 'ok' || parts.length < VERIFY_FIELDS) {
    throw new Error('Apple Music answered something that is not an entry')
  }
  const [, location, name, artist, album, artworks, oldFlag, ...playlists] = parts
  const facts: MusicEntryFacts = {
    location:
      location === LOCATION_UNREADABLE ? null : location === 'missing value' ? '' : location,
    name,
    artist,
    album,
    artworks: Number(artworks) || 0,
    playlists: playlists.filter(Boolean),
  }
  if (oldFlag) facts.oldExists = oldFlag === '1'
  return facts
}

export function readMusicEntryFacts(
  persistentId: string,
  oldPersistentId?: string,
  options: {
    withPlaylists?: boolean
    run?: typeof runOsascript
    timeoutMs?: number
  } = {},
): Promise<MusicEntryFacts | 'missing'> {
  const { withPlaylists = false, run = runOsascript, timeoutMs = VERIFY_TIMEOUT_MS } = options
  return appleMusicLimiter.run(async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Apple Music did not answer in time')), timeoutMs)
    })
    try {
      const stdout = await Promise.race([
        run(buildVerifyEntryScript(persistentId, oldPersistentId, withPlaylists), {
          timeout: timeoutMs,
        }),
        timedOut,
      ])
      return parseVerifyEntry(stdout)
    } finally {
      clearTimeout(timer)
    }
  })
}

// Selects the library copy in the Music window and brings the app forward — the
// "show in Apple Music" counterpart of revealing a file in Finder. Erroring when the
// track is gone (rather than silently activating Music) lets the footer surface why
// nothing got selected.
export function buildRevealScript(persistentId: string): string {
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then error "La pista ya no está en tu biblioteca de Apple Music."',
    '  reveal item 1 of theMatches',
    '  activate',
    'end tell',
  ].join('\n')
}

// Points an entry at another file, keeping its persistent ID, playlists and history. Music
// never follows a file renamed on disk (measured 30/10), so a rename has to tell it.
export function buildRefreshScript(persistentId: string): string {
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then error "La pista ya no está en tu biblioteca de Apple Music."',
    '  refresh item 1 of theMatches',
    'end tell',
  ].join('\n')
}

export function buildRelinkScript(persistentId: string, path: string): string {
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then error "La pista ya no está en tu biblioteca de Apple Music."',
    `  set location of item 1 of theMatches to POSIX file ${appleScriptString(path)}`,
    'end tell',
  ].join('\n')
}

// Removes a library copy by persistent ID — the "replace the old rip" tail: once the
// freshly converted file is in the library, the copy it supersedes is deleted. Returns
// "missing" instead of erroring when the copy is already gone (the user beat us to it in
// Music), so the caller can treat that as done. The ID comes from a library snapshot
// whose whole-library fetches can misalign if Music mutates mid-dump, pairing the ID
// with the wrong song — so before deleting, the live track's own "artist - name" must
// equal the label the user confirmed in the dialog; anything else returns "mismatch"
// and deletes nothing. The file location is read BEFORE the delete (the track reference
// dies with it) and inside a try, because a dead reference — the file was moved or lives
// on an unmounted volume — reports missing value, and coercing that to POSIX path
// errors; such a copy must still delete, just with no file for the caller to trash.
// AppleScript's delete removes only the library entry and never touches the file, which
// is why the location travels back: trashing the superseded file is the caller's half
// of the job.
// With `location` (the list review, which found the entry by its file) the live entry must
// also still point at that file: the kept copy often carries the very same label.
// With no label, the file alone decides: the Music tab removes the entry of the file it
// threw away, and a title shared with the copy that stays says nothing about which is which.
export function buildDeleteScript(
  persistentId: string,
  expectedLabel: string,
  location?: string,
): string
export function buildDeleteScript(
  persistentId: string,
  expectedLabel: null,
  location: string,
): string
export function buildDeleteScript(
  persistentId: string,
  expectedLabel: string | null,
  location?: string,
): string {
  if (expectedLabel === null && location === undefined)
    throw new Error('A delete with no label needs the file location')
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then return "missing"',
    '  set theTrack to item 1 of theMatches',
    ...(expectedLabel === null
      ? []
      : [
          `  if (artist of theTrack) & " - " & (name of theTrack) is not ${appleScriptString(expectedLabel)} then return "mismatch"`,
        ]),
    '  set loc to ""',
    '  try',
    '    set loc to POSIX path of (get location of theTrack)',
    '  end try',
    ...(location === undefined
      ? []
      : [
          '  considering case, diacriticals, hyphens, punctuation and white space',
          `    if loc is not ${appleScriptString(location)} then return "mismatch"`,
          '  end considering',
        ]),
    '  delete theTrack',
    '  return "deleted" & tab & loc',
    'end tell',
  ].join('\n')
}

// Smart playlists recompute from their rules and refuse a manual add (-54), and folders
// hold no tracks, so only plain playlists are touched. The kept copy lands at the end of
// each one: Music offers no way to insert at a position, and the sheet says so.
// With `locations` (the list review) both live entries must also still point at their files.
export function buildPlaylistTransferScript(
  fromPid: string,
  toPid: string,
  expectedLabel: string,
  keepLabel: string,
  locations?: { from: string; to: string },
): string {
  return [
    'tell application "Music"',
    `  set srcs to (every track of library playlist 1 whose persistent ID is ${appleScriptString(fromPid)})`,
    `  set dsts to (every track of library playlist 1 whose persistent ID is ${appleScriptString(toPid)})`,
    '  if (count of srcs) is 0 or (count of dsts) is 0 then return "missing"',
    '  set src to item 1 of srcs',
    '  set dst to item 1 of dsts',
    `  if (artist of src) & " - " & (name of src) is not ${appleScriptString(expectedLabel)} then return "mismatch"`,
    `  if (artist of dst) & " - " & (name of dst) is not ${appleScriptString(keepLabel)} then return "mismatch"`,
    ...(locations === undefined
      ? []
      : [
          '  set srcLoc to ""',
          '  set dstLoc to ""',
          '  try',
          '    set srcLoc to POSIX path of (get location of src)',
          '  end try',
          '  try',
          '    set dstLoc to POSIX path of (get location of dst)',
          '  end try',
          '  considering case, diacriticals, hyphens, punctuation and white space',
          `    if srcLoc is not ${appleScriptString(locations.from)} then return "mismatch"`,
          `    if dstLoc is not ${appleScriptString(locations.to)} then return "mismatch"`,
          '  end considering',
        ]),
    '  set moved to 0',
    '  set failed to 0',
    '  repeat with p in (every user playlist whose smart is false and special kind is none)',
    '    try',
    `      if (exists (some track of p whose persistent ID is ${appleScriptString(fromPid)})) and not (exists (some track of p whose persistent ID is ${appleScriptString(toPid)})) then`,
    '        duplicate dst to (contents of p)',
    '        set moved to moved + 1',
    '      end if',
    '    on error',
    '      set failed to failed + 1',
    '    end try',
    '  end repeat',
    '  return (moved as text) & tab & (failed as text)',
    'end tell',
  ].join('\n')
}

export async function transferPlaylists(
  fromPid: string,
  toPid: string,
  expectedLabel: string,
  keepLabel: string,
  locations?: { from: string; to: string },
): Promise<string> {
  return (
    await runOsascript(
      buildPlaylistTransferScript(fromPid, toPid, expectedLabel, keepLabel, locations),
    )
  ).trim()
}

// The replace path's half of a swap: before the superseded entry is deleted, what the DJ
// built on it moves to the freshly added one, or the delete would take it along. Smart
// playlists are skipped for the same -54 as above and refill from their rules anyway; a
// computed rating is Music's album average, not stars anyone gave, so it stays behind.
// The new entry lands at the end of each playlist, Music offers no insert at a position.
// Nothing is wrapped in a try: one refused step fails the whole script, and the caller
// keeps the old entry, so the worst case is both copies in Music with nothing lost.
export function buildCarryOverScript(
  fromPid: string,
  toPid: string,
  expectedLabel: string,
): string {
  return [
    'tell application "Music"',
    `  set srcs to (every track of library playlist 1 whose persistent ID is ${appleScriptString(fromPid)})`,
    '  if (count of srcs) is 0 then return "missing"',
    '  set src to item 1 of srcs',
    `  if (artist of src) & " - " & (name of src) is not ${appleScriptString(expectedLabel)} then return "mismatch"`,
    `  set dst to item 1 of (every track of library playlist 1 whose persistent ID is ${appleScriptString(toPid)})`,
    // Music answers -10006 to `set played count of dst to (played count of src)`: one
    // track's property does not resolve straight into another's, so each is read first.
    '  set playedCount to played count of src',
    '  set playedDate to played date of src',
    '  set ratingKind to rating kind of src',
    '  set stars to rating of src',
    // Music's dictionary says `loved` before macOS 14 and `favorited` after; osascript
    // compiles against the Mac it runs on, so either word fails on the other side. Both
    // name the raw code pLov, which compiles everywhere.
    '  set favorite to «class pLov» of src',
    '  set played count of dst to playedCount',
    '  if playedDate is not missing value then set played date of dst to playedDate',
    '  if ratingKind is user then set rating of dst to stars',
    '  set «class pLov» of dst to favorite',
    '  set moved to 0',
    '  repeat with p in (every user playlist whose smart is false and special kind is none)',
    `    if (exists (some track of p whose persistent ID is ${appleScriptString(fromPid)})) and not (exists (some track of p whose persistent ID is ${appleScriptString(toPid)})) then`,
    '      duplicate dst to (contents of p)',
    '      set moved to moved + 1',
    '    end if',
    '  end repeat',
    '  return "carried" & tab & (moved as text)',
    'end tell',
  ].join('\n')
}

export async function carryOverToAppleMusicCopy(
  fromPid: string,
  toPid: string,
  expectedLabel: string,
  run: typeof runOsascript = runOsascript,
): Promise<'carried' | 'missing' | 'mismatch'> {
  const answer = (await run(buildCarryOverScript(fromPid, toPid, expectedLabel))).trim()
  if (answer === 'missing' || answer === 'mismatch') return answer
  if (/^carried\t\d+$/.test(answer)) return 'carried'
  throw new Error(`unexpected Music answer: ${answer}`)
}

// Music answers an `add` of a file whose name, artist and album match an entry it already
// has with that entry, importing nothing, even across formats (measured 30/10). Marking the
// old entry's name for the length of the add makes Music import the new file. Both ways
// check the live label first, so only the entry the DJ confirmed is renamed or restored.
export const REPLACING_MARK = ' [surco-replacing]'

export function buildReplacingMarkScript(
  persistentId: string,
  expectedLabel: string,
  marked: boolean,
): string {
  const label = marked ? expectedLabel : `${expectedLabel}${REPLACING_MARK}`
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then return "missing"',
    '  set theTrack to item 1 of theMatches',
    `  if (artist of theTrack) & " - " & (name of theTrack) is not ${appleScriptString(label)} then return "mismatch"`,
    ...(marked
      ? [`  set name of theTrack to (name of theTrack) & ${appleScriptString(REPLACING_MARK)}`]
      : [
          '  set theName to name of theTrack',
          `  if (length of theName) > ${REPLACING_MARK.length} then`,
          `    set name of theTrack to text 1 thru -${REPLACING_MARK.length + 1} of theName`,
          '  else',
          '    set name of theTrack to ""',
          '  end if',
        ]),
    '  return "set"',
    'end tell',
  ].join('\n')
}

export async function markAppleMusicReplacing(
  persistentId: string,
  expectedLabel: string,
  marked: boolean,
  run: typeof runOsascript = runOsascript,
): Promise<'set' | 'missing' | 'mismatch'> {
  const answer = (await run(buildReplacingMarkScript(persistentId, expectedLabel, marked))).trim()
  if (answer === 'set' || answer === 'missing' || answer === 'mismatch') return answer
  throw new Error(`unexpected Music answer: ${answer}`)
}

// The folder Music copies imports into, as its preferences store it ("media-folder-url",
// a file URL). Read through `defaults`, which asks cfprefsd and so sees a change Music has
// not flushed to the plist yet. Undefined when Music never set it or it is not a local path.
export function parseMediaFolderUrl(stdout: string): string | undefined {
  const url = stdout.trim()
  if (!url.startsWith('file://')) return undefined
  try {
    return fileURLToPath(url).replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

export async function appleMusicMediaFolder(): Promise<string | undefined> {
  try {
    const { stdout } = await run('defaults', ['read', 'com.apple.Music', 'media-folder-url'], {
      encoding: 'utf8',
    })
    return parseMediaFolderUrl(stdout)
  } catch {
    return undefined
  }
}

// osascript and the Music AppleScript bridge only exist on macOS, so this gates
// the whole feature on the platform. Apple Music for Windows exposes no
// automation, so a track simply finishes in the output folder there. FLAC is
// excluded on every platform because Apple Music cannot ingest it — adding the
// file would fail or import nothing, so a FLAC export always stays on disk.
export function shouldAddToAppleMusic(
  enabled: boolean,
  platform: NodeJS.Platform,
  format: OutputFormat,
): boolean {
  return enabled && platform === 'darwin' && format !== 'flac'
}

// "Apple Music only" mode: the track is added to Apple Music and no copy is kept in
// the output folder. The conversion still writes a real file (Apple Music imports a
// path), but it's written to a temp location and removed after the add. Requires the
// add to actually happen — when it can't (setting off, non-macOS, FLAC) the file must
// stay, so this returns false and the conversion keeps its output-folder copy. Never
// true for an in-place rewrite: that file is the user's own source, never deleted. Nor
// when Engine DJ registers the conversion: its library points at the output copy.
export function isAppleMusicOnly(
  addToAppleMusic: boolean,
  keepOutputCopy: boolean,
  addToEngineDj: boolean,
  platform: NodeJS.Platform,
  format: OutputFormat,
  inPlace: boolean,
): boolean {
  return (
    shouldAddToAppleMusic(addToAppleMusic, platform, format) &&
    !keepOutputCopy &&
    !addToEngineDj &&
    !inPlace
  )
}

// Dumps the whole library's name+artist+duration+persistent ID in one osascript so the
// renderer can match the crate against it locally — checking 282 tracks one lookup at a
// time would be 282 osascript spawns, each scanning the entire library. The fields are
// read as four lists (fast) and zipped into "name<tab>artist<tab>dur<tab>pid" lines via a
// list built with `set end of` (O(n)); concatenating a string in the loop would be O(n²)
// and stall on a multi-thousand-track library. Coercing the list to text with a linefeed
// delimiter gives one row per track. Duration feeds the version-aware matcher (a 6-minute
// mix vs an 8-minute one); the persistent ID names the matched entry, so an old copy the
// user is replacing can later be deleted instead of merely detected.
export function buildLibraryDumpScript(): string {
  return [
    'tell application "Music"',
    // An empty library is an ordinary state (a fresh Mac, a library whose external drive
    // is unplugged), but asking for a property of every track of one raises "Can't get
    // name of every track of library playlist 1. (-1728)": AppleScript will not coerce
    // the empty list. Measured on macOS 26.5.2, `count of tracks` returns 0 cleanly there
    // while `name of every track` throws, and `exists library playlist 1` is true either
    // way, so the count is the only thing that tells the two apart. Returning "" makes an
    // empty library parse as zero candidates instead of failing the whole snapshot, which
    // stripped every track of its "already in your library" verdict without saying why.
    '  if (count of tracks of library playlist 1) is 0 then return ""',
    '  set theNames to name of every track of library playlist 1',
    '  set theArtists to artist of every track of library playlist 1',
    '  set theDurations to duration of every track of library playlist 1',
    '  set thePids to persistent ID of every track of library playlist 1',
    'end tell',
    'set out to {}',
    'repeat with i from 1 to count of theNames',
    '  set end of out to (item i of theNames) & tab & (item i of theArtists) & tab & (item i of theDurations) & tab & (item i of thePids)',
    'end repeat',
    "set AppleScript's text item delimiters to linefeed",
    'return out as text',
  ].join('\n')
}

// A trailing numeric field — the duration AppleScript appends as seconds, which an
// es-locale serialises with a comma decimal ("486,55"). Anchored to the end so it only
// ever peels a real number off the last tab, never a tab the artist itself contains.
// From 10000 s on AppleScript switches to scientific notation ("1.0812E+4"), so a long
// set's duration carries an exponent.
const TRAILING_DURATION = /\t(\d+(?:[.,]\d+)?(?:E[+-]?\d+)?)$/

// A trailing Music persistent ID — always 16 uppercase hex chars, so the pattern can't
// mistake an artist's own trailing text for one. Peeled before the duration, mirroring
// the dump's field order.
const TRAILING_PID = /\t([0-9A-F]{16})$/

// Parses the dump back into candidates. The title is everything up to the first tab; the
// persistent ID and duration, when the row ends in them, are peeled off the last tabs and
// the artist is what's left between — so an artist that itself holds a tab survives intact
// (its trailing fields match neither pattern, so nothing is peeled) and never gains a bogus
// duration or ID. Rows missing a title or artist are dropped — a trailing newline or empty
// field would otherwise become a pair that matches the whole crate; a missing/unparseable
// duration or ID just leaves the row a plainer candidate, never dropped.
export function parseLibraryDump(stdout: string): AppleMusicLookupCandidate[] {
  const pairs: AppleMusicLookupCandidate[] = []
  for (const line of stdout.split('\n')) {
    const tab = line.indexOf('\t')
    if (tab === -1) continue
    const title = line.slice(0, tab).trim()
    let rest = line.slice(tab + 1)
    let persistentId: string | undefined
    const pid = rest.match(TRAILING_PID)
    if (pid) {
      persistentId = pid[1]
      rest = rest.slice(0, pid.index)
    }
    let durationSec: number | undefined
    const dur = rest.match(TRAILING_DURATION)
    if (dur) {
      const sec = Number(dur[1].replace(',', '.'))
      if (Number.isFinite(sec) && sec > 0) durationSec = sec
      rest = rest.slice(0, dur.index)
    }
    const artist = rest.trim()
    if (!title || !artist) continue
    const candidate: AppleMusicLookupCandidate = { title, artist }
    if (durationSec !== undefined) candidate.durationSec = durationSec
    if (persistentId) candidate.persistentId = persistentId
    pairs.push(candidate)
  }
  return pairs
}

// Null when Music is closed: Surco reads the library as soon as its window opens, and a plain
// tell launched the Music the user had quit and kept it busy reading every track.
export async function dumpAppleMusicLibrary(): Promise<AppleMusicLookupCandidate[] | null> {
  // maxBuffer: a large library's dump can exceed execFile's 1 MB default; ~64 MB holds
  // hundreds of thousands of "name<tab>artist" rows so the snapshot never truncates.
  const remembered = [...answeredLocations.keys()]
  const stdout = await askWhileMusicOpen(buildLibraryDumpScript(), runOsascript, {
    maxBuffer: 64 * 1024 * 1024,
  })
  if (stdout.trim() === MUSIC_CLOSED) return null
  // Read off every row, since the parse drops one without an artist that Music still lists,
  // and only for what was remembered before the read: a location given meanwhile may be of
  // an entry added after the read began.
  const listed = new Set(stdout.match(/[0-9A-F]{16}$/gm))
  for (const persistentId of remembered)
    if (!listed.has(persistentId)) answeredLocations.delete(persistentId)
  return parseLibraryDump(stdout)
}

const REVIEW_RS = '\u001e'
const REVIEW_FS = '\u001f'

// Music prints dates in the system locale, so the scripts send wall-clock seconds from a
// fixed local epoch as "days:seconds" (parseDateAdded) instead.
const ADDED_EPOCH = [
  'set epochRef to current date',
  'set year of epochRef to 2001',
  'set month of epochRef to January',
  'set day of epochRef to 1',
  'set time of epochRef to 0',
]
const ADDED_FIELD = [
  '  set added to ""',
  '  try',
  '    set x to (item i of theAdded) - epochRef',
  '    set added to ((x div 86400) as integer as text) & ":" & ((x mod 86400) as integer as text)',
  '  end try',
]

// The review reads the values to correct, so it uses control separators instead of the
// tabs and newlines the membership dump uses: a title can hold either, and losing or
// trimming a character here would hide exactly what the review exists to find.
export function buildReviewDumpScript(): string {
  const of = (prop: string) => `${prop} of every file track of library playlist 1`
  return [
    'tell application "Music"',
    '  if (count of file tracks of library playlist 1) is 0 then return ""',
    `  set thePids to ${of('persistent ID')}`,
    `  set theNames to ${of('name')}`,
    `  set theArtists to ${of('artist')}`,
    `  set theAlbumArtists to ${of('album artist')}`,
    `  set theAlbums to ${of('album')}`,
    `  set theGenres to ${of('genre')}`,
    `  set theDurations to ${of('duration')}`,
    `  set theAdded to ${of('date added')}`,
    'end tell',
    ...ADDED_EPOCH,
    'set RS to ASCII character 30',
    'set FS to ASCII character 31',
    'set out to {}',
    'repeat with i from 1 to count of thePids',
    ...ADDED_FIELD,
    '  set end of out to (item i of thePids) & FS & (item i of theNames) & FS & (item i of theArtists) & FS & (item i of theAlbumArtists) & FS & (item i of theAlbums) & FS & (item i of theGenres) & FS & (item i of theDurations) & FS & added',
    'end repeat',
    "set AppleScript's text item delimiters to RS",
    'return out as text',
  ].join('\n')
}

// AppleScript date arithmetic counts wall-clock seconds, so the offset is read as UTC fields
// and rebuilt as a local date; adding it to a local epoch would shift summer dates an hour.
function parseDateAdded(field: string): string | undefined {
  const m = /^(\d+):(\d+)$/.exec(field)
  if (!m) return undefined
  const wall = new Date(Date.UTC(2001, 0, 1) + (Number(m[1]) * 86400 + Number(m[2])) * 1000)
  return new Date(
    wall.getUTCFullYear(),
    wall.getUTCMonth(),
    wall.getUTCDate(),
    wall.getUTCHours(),
    wall.getUTCMinutes(),
    wall.getUTCSeconds(),
  ).toISOString()
}

export function parseReviewDump(stdout: string): MusicReviewEntry[] {
  const entries: MusicReviewEntry[] = []
  const body = stdout.replace(/\n$/, '')
  if (!body) return entries
  for (const row of body.split(REVIEW_RS)) {
    const fields = row.split(REVIEW_FS)
    if (fields.length !== 8) continue
    const [persistentId, title, artist, albumArtist, album, genre, duration, added] = fields
    if (!/^[0-9A-F]{16}$/.test(persistentId)) continue
    const entry: MusicReviewEntry = { persistentId, title, artist, albumArtist, album, genre }
    const sec = Math.round(Number(duration.replace(',', '.')))
    if (Number.isFinite(sec) && sec > 0) entry.durationSec = sec
    const dateAdded = parseDateAdded(added)
    if (dateAdded) entry.dateAdded = dateAdded
    entries.push(entry)
  }
  return entries
}

export async function dumpMusicReview(): Promise<MusicReviewEntry[]> {
  const stdout = await runOsascript(buildReviewDumpScript(), { maxBuffer: 64 * 1024 * 1024 })
  return parseReviewDump(stdout)
}

// Referring to the application outside a tell block does not launch it.
export function buildMusicRunningScript(): string {
  return 'return application "Music" is running'
}

export const MUSIC_CLOSED = 'surco:music-closed'

class MusicClosedError extends Error {}

// Any `tell` opens a Music that is not running, so a lookup that must leave Music shut asks
// inside the script itself: one that quit after the running check answers MUSIC_CLOSED.
export function whileMusicOpen(script: string): string {
  return [
    'if application "Music" is running then',
    script,
    'else',
    `return "${MUSIC_CLOSED}"`,
    'end if',
  ].join('\n')
}

// -609, connection invalid: Music quit while the script was talking to it.
export function musicQuit(err: unknown): boolean {
  return String(err instanceof Error ? err.message : err).includes('(-609)')
}

// A question that must not open Music: asked only while Music is open, and a Music that quit
// once the check passed answers MUSIC_CLOSED too.
export async function askWhileMusicOpen(
  script: string,
  run: typeof runOsascript = runOsascript,
  options?: Parameters<typeof runOsascript>[1],
): Promise<string> {
  return run(whileMusicOpen(script), options).catch((err: unknown) => {
    if (musicQuit(err)) return MUSIC_CLOSED
    throw err
  })
}

// Inside a script's own try, a -609 means Music quit mid-script: swallowing it would send the
// next question to a quit Music, which opens it again.
export const RETHROW_QUIT = 'if errNum is -609 then error errText number errNum'

// Reading `location` costs about 15 ms per track on an SMB-backed library (30 s for 2042
// tracks) while a bulk read of persistent ID, name or artist takes about 0.1 s each. So the
// names come first for every file track and the locations only for the few that matter.
export function buildFileNamesScript(): string {
  const of = (prop: string) => `${prop} of every file track of library playlist 1`
  return [
    'tell application "Music"',
    '  if (count of file tracks of library playlist 1) is 0 then return ""',
    `  set thePids to ${of('persistent ID')}`,
    `  set theArtists to ${of('artist')}`,
    `  set theNames to ${of('name')}`,
    `  set theAdded to ${of('date added')}`,
    'end tell',
    ...ADDED_EPOCH,
    'set RS to ASCII character 30',
    'set FS to ASCII character 31',
    'set out to {}',
    'repeat with i from 1 to count of thePids',
    ...ADDED_FIELD,
    '  set end of out to (item i of thePids) & FS & (item i of theArtists) & FS & (item i of theNames) & FS & added',
    'end repeat',
    "set AppleScript's text item delimiters to RS",
    'return out as text',
  ].join('\n')
}

// POSIX path is a system coercion, so it runs outside the tell block (see
// buildLocationScript). The wanted IDs are checked against the live list in the same pass,
// so a track added or removed since the names were read cannot shift the match.
export function buildFileLocationsScript(persistentIds: string[]): string {
  const wanted = `{${persistentIds.map((id) => appleScriptString(id)).join(', ')}}`
  return [
    `set wanted to ${wanted}`,
    'set theLocs to {}',
    'tell application "Music"',
    '  set theTracks to every file track of library playlist 1',
    '  set thePids to persistent ID of every file track of library playlist 1',
    '  repeat with i from 1 to count of thePids',
    '    set theLoc to missing value',
    '    if wanted contains (item i of thePids) then',
    '      try',
    '        set theLoc to location of item i of theTracks',
    '      end try',
    '    end if',
    '    set end of theLocs to theLoc',
    '  end repeat',
    'end tell',
    'set RS to ASCII character 30',
    'set FS to ASCII character 31',
    'set out to {}',
    'repeat with i from 1 to count of thePids',
    '  set loc to item i of theLocs',
    '  if loc is not missing value then',
    '    try',
    '      set end of out to (item i of thePids) & FS & (POSIX path of loc)',
    '    end try',
    '  end if',
    'end repeat',
    "set AppleScript's text item delimiters to RS",
    'return out as text',
  ].join('\n')
}

// The length and byte count of every file track, for the entry a DJ renamed inside Music:
// its name matches no title Surco knows, its file still does. Bulk reads like the names,
// so no location is touched. The lists pair by position, so a library that changed in
// between fails the read instead of pairing a length with the next track's ID.
export function buildFileFactsScript(): string {
  const of = (prop: string) => `${prop} of every file track of library playlist 1`
  return [
    'tell application "Music"',
    '  if (count of file tracks of library playlist 1) is 0 then return ""',
    `  set pidsBefore to ${of('persistent ID')}`,
    `  set theDurations to ${of('duration')}`,
    `  set theSizes to ${of('size')}`,
    `  set pidsAfter to ${of('persistent ID')}`,
    'end tell',
    'if pidsBefore is not pidsAfter then return "changed"',
    'set FS to ASCII character 31',
    'set out to {}',
    'repeat with i from 1 to count of pidsBefore',
    '  try',
    '    set end of out to (item i of pidsBefore) & FS & ((item i of theDurations) as text) & FS & ((item i of theSizes) as text)',
    '  end try',
    'end repeat',
    "set AppleScript's text item delimiters to (ASCII character 30)",
    'return out as text',
  ].join('\n')
}

export interface FileLike {
  path: string
  durationSec: number
  size: number
}

// Music measures a length its own way and keeps the size it saw at import, so either one
// alone can drift: a VBR MP3 without a header, a tag rewritten since. A track is asked for
// its location when either still agrees, or when either did not read as a number.
const LIKE_DURATION_SLACK_SEC = 2
const LIKE_LOOKUP_TIMEOUT_MS = 60_000

function parseLikeFile(stdout: string, like: Omit<FileLike, 'path'>): string[] {
  if (stdout.trim() === 'changed') throw new Error('music-library-changed')
  const body = stdout.replace(/\n$/, '')
  if (!body) return []
  return body.split(REVIEW_RS).flatMap((line) => {
    const [persistentId, duration, size] = line.split(REVIEW_FS)
    if (!/^[0-9A-F]{16}$/.test(persistentId ?? '')) return []
    const number = (text = '') => Number(text.replace(',', '.'))
    const [seconds, bytes] = [number(duration), number(size)]
    if (!(seconds > 0) || !(bytes > 0)) return [persistentId]
    const near = Math.abs(seconds - like.durationSec) <= LIKE_DURATION_SLACK_SEC
    return near || bytes === like.size ? [persistentId] : []
  })
}

type FileName = { persistentId: string; name: string; label: string; dateAdded?: string }

export function parseFileNames(stdout: string): FileName[] {
  const rows: FileName[] = []
  const body = stdout.replace(/\n$/, '')
  if (!body) return rows
  for (const line of body.split(REVIEW_RS)) {
    const fields = line.split(REVIEW_FS)
    if (fields.length !== 4) continue
    const [persistentId, artist, name, added] = fields
    if (!/^[0-9A-F]{16}$/.test(persistentId)) continue
    const dateAdded = parseDateAdded(added)
    rows.push({ persistentId, name, label: `${artist} - ${name}`, ...(dateAdded && { dateAdded }) })
  }
  return rows
}

export function parseFileLocations(stdout: string): { persistentId: string; path: string }[] {
  const rows: { persistentId: string; path: string }[] = []
  const body = stdout.replace(/\n$/, '')
  if (!body) return rows
  for (const line of body.split(REVIEW_RS)) {
    const fields = line.split(REVIEW_FS)
    if (fields.length !== 2) continue
    const [persistentId, path] = fields
    if (!/^[0-9A-F]{16}$/.test(persistentId) || !path) continue
    rows.push({ persistentId, path })
  }
  return rows
}

export function entriesForPaths(
  rows: ({ path: string } & MusicFileEntry)[],
  paths: string[],
  keyOf: (path: string) => string = (p) => p.normalize('NFC'),
): Record<string, MusicFileEntry[]> {
  const byPath = new Map<string, MusicFileEntry[]>()
  for (const { path, ...entry } of rows) {
    const key = keyOf(path)
    byPath.set(key, [...(byPath.get(key) ?? []), entry])
  }
  const out: Record<string, MusicFileEntry[]> = {}
  for (const path of paths) {
    const found = byPath.get(keyOf(path))
    if (found) out[path] = found
  }
  return out
}

const nameKey = (text: string) => text.normalize('NFC').trim().toLowerCase()

export function libraryCacheHoldsTitle(
  cache: { title: string }[] | null,
  titles: string[],
): boolean {
  const wanted = new Set(titles.map(nameKey))
  return !!cache?.some((entry) => wanted.has(nameKey(entry.title)))
}

// A Music track whose name differs from the file's title tag (beyond case and surrounding
// spaces, which is what the review fixes) is not found, so the file counts as not in Music.
// That fails safe: nothing in Music is updated or removed for it. A caller about to trash
// the file passes `like`, and an entry renamed in Music is then found by its file instead.
export async function musicFileEntries(
  candidates: { path: string; title: string }[],
  launch: boolean,
  run: typeof runOsascript = runOsascript,
  keyOf?: (path: string) => string,
  like?: FileLike | FileLike[],
  signal?: AbortSignal,
): Promise<MusicFileLookup> {
  const likes = like ? [like].flat() : []
  const stoppable = signal ? { signal } : {}
  try {
    if (
      !launch &&
      (
        await (signal ? run(buildMusicRunningScript(), stoppable) : run(buildMusicRunningScript()))
      ).trim() !== 'true'
    )
      return { consulted: false, entries: {} }
    const ask = async (script: string, options: Parameters<typeof runOsascript>[1]) => {
      const out = await run(launch ? script : whileMusicOpen(script), options)
      if (!launch && out.trim() === MUSIC_CLOSED) throw new MusicClosedError()
      return out
    }
    const bounded = { ...stoppable, ...(likes.length > 0 && { timeout: LIKE_LOOKUP_TIMEOUT_MS }) }
    const titles = new Set(candidates.map((c) => nameKey(c.title)))
    const namesOut = await ask(buildFileNamesScript(), {
      maxBuffer: 64 * 1024 * 1024,
      ...bounded,
    }).catch((err: unknown) => {
      if (String(err instanceof Error ? err.message : err).includes('-1728')) return null
      throw err
    })
    if (namesOut === null) return { consulted: true, entries: {} }
    const all = parseFileNames(namesOut)
    const facts =
      likes.length > 0
        ? await ask(buildFileFactsScript(), { maxBuffer: 64 * 1024 * 1024, ...bounded })
        : ''
    const liked = new Set(likes.flatMap((file) => parseLikeFile(facts, file)))
    const names = all.filter((r) => titles.has(nameKey(r.name)) || liked.has(r.persistentId))
    if (names.length === 0) return { consulted: true, entries: {} }
    const byPid = new Map(names.map(({ name, ...entry }) => [entry.persistentId, entry]))
    const located = parseFileLocations(
      await ask(buildFileLocationsScript(names.map((r) => r.persistentId)), {
        maxBuffer: 64 * 1024 * 1024,
        ...bounded,
      }),
    ).flatMap((r) => {
      const entry = byPid.get(r.persistentId)
      return entry ? [{ ...entry, path: r.path }] : []
    })
    return {
      consulted: true,
      entries: entriesForPaths(
        located,
        [...candidates.map((c) => c.path), ...likes.map((file) => file.path)],
        keyOf,
      ),
    }
  } catch (err) {
    if (err instanceof MusicClosedError || signal?.aborted) return { consulted: false, entries: {} }
    const message = err instanceof Error ? err.message : String(err)
    log.warn('Music file lookup failed', message)
    return { consulted: false, entries: {} }
  }
}

// Whether any entry plays this file, found the way musicEntryForFile finds one. A lookup
// Music could not answer rejects instead of reading as "no entry".
export async function appleMusicHoldsFile(
  path: string,
  titles: string[],
  run: typeof runOsascript = runOsascript,
  keyOf?: (path: string) => string,
): Promise<boolean> {
  const { consulted, entries } = await musicFileEntries(
    titles.map((title) => ({ path, title })),
    true,
    run,
    keyOf,
  )
  if (!consulted) throw new Error('Music could not say which entries play the file')
  return (entries[path]?.length ?? 0) > 0
}

// Whether Music may play this file, asked on conversions and checks that never point at
// Music, so a closed Music is never opened (it would take the DJ to its window): its saved
// library answers, by title as the dump keeps no locations, and a file inside Music's media
// folder is Music's. Both are read only once Music is seen closed. Without a saved library a
// closed Music holds nothing, and not 'unverified': that would make every loose file a
// library track whenever Music is closed, while a copy leaves the original untouched, so an
// entry Music has on it is not broken. An open Music is asked, and any number of entries on
// the file counts, two as much as one. A file with no title gives no name to find its entry
// by, so every location in Music is read for one pointing at it: taken as listed blindly, a
// downloaded WAV stayed out of the trash for good and got the library button. That read took
// over 85 s on a NAS library (03/12) and froze Music, so a question that only shows a verdict
// passes byFileName and looks for the file name Music gives an untitled import instead; the
// location of each match still confirms it. A lookup that could not answer rejects, and
// so does a Music that quit between the questions, which the lookup leaves shut. A title in
// the saved library only says Music may play it ('unverified'). The titles may come as a read
// of the file's tags, made only when there is something to match them against: a re-ask round
// covers every loose row, and a closed Music with no saved library needs none of them.
export async function musicMayHoldFile(
  path: string,
  titlesOf: string[] | (() => Promise<string[]>),
  closed: () => Promise<{ cache: { title: string }[] | null; inMediaFolder: boolean }>,
  run: typeof runOsascript = runOsascript,
  keyOf?: (path: string) => string,
  byFileName = false,
): Promise<LibraryHold> {
  const titles = async () => (Array.isArray(titlesOf) ? titlesOf : await titlesOf())
  if ((await run(buildMusicRunningScript())).trim() !== 'true') {
    const { cache, inMediaFolder } = await closed()
    if (inMediaFolder) return 'listed'
    if (cache === null) return false
    return libraryCacheHoldsTitle(cache, await titles()) && 'unverified'
  }
  const titled = await titles()
  const wanted = titled.length === 0 && byFileName ? [basename(path, extname(path))] : titled
  if (wanted.length === 0) {
    const key = keyOf ?? ((p: string) => p.normalize('NFC'))
    const rows = await musicFileLocations((script, options) =>
      run(script, { ...options, timeout: ALL_LOCATIONS_TIMEOUT_MS }),
    )
    return rows.some((row) => key(row.path) === key(path)) && 'listed'
  }
  const { consulted, entries } = await musicFileEntries(
    wanted.map((title) => ({ path, title })),
    false,
    run,
    keyOf,
  )
  if (!consulted) throw new Error('Music could not say which entries play the file')
  return (entries[path]?.length ?? 0) > 0 && 'listed'
}

// What a closed Music answers by: the saved library, a whole-library JSON read off disk, and
// the media folder, a `defaults` run. Read once per lookup or batch, and only once Music is
// seen closed: read for each file, a burst of loose files read the whole library each time.
export type ClosedMusicFacts = {
  of: (path: string) => () => Promise<{ cache: { title: string }[] | null; inMediaFolder: boolean }>
  reset: () => void
}

export function closedMusicFacts(
  saved: () => { title: string }[] | null = loadLibraryCache,
  mediaFolder: () => Promise<string | undefined> = appleMusicMediaFolder,
): ClosedMusicFacts {
  let cache: { saved: { title: string }[] | null } | undefined
  let folder: Promise<string | undefined> | undefined
  return {
    of: (path) => async () => {
      cache ??= { saved: saved() }
      folder ??= mediaFolder()
      return { cache: cache.saved, inMediaFolder: insideFolder(path, await folder) }
    },
    reset: () => {
      cache = undefined
      folder = undefined
    },
  }
}

// How long an answer to whether Music is open is trusted before a script that tells Music
// something: telling a Music that quit since would open it again.
const OPEN_ANSWER_TRUSTED_MS = 1000

// One dump of every name in Music, and one answer to whether Music is open, for a whole
// conversion batch: musicMayHoldFile asks both for each loose file, one osascript each, one
// file after another behind the Music limiter, and the batch changes nothing in Music before
// its end. A script that tells Music something (the dump, a file's location) first asks again
// once the kept open answer is older than a second, and fails if Music has quit. A failed
// answer is not kept, and reset drops what was kept at the batch's start and end.
export function batchMusicRunner(
  run: typeof runOsascript = runOsascript,
  now: () => number = Date.now,
): {
  run: typeof runOsascript
  reset: () => void
} {
  let open: { answer: Promise<string>; at: number } | null = null
  // The names dump and every location, each one long script, read once for the batch.
  const dumps = new Map<string, Promise<string>>()
  const askOpen = () => {
    const asked = { answer: run(buildMusicRunningScript()), at: now() }
    open = asked
    asked.answer.catch(() => {
      if (open === asked) open = null
    })
    return asked.answer
  }
  const stillOpen = async () => {
    const answer = open && now() - open.at <= OPEN_ANSWER_TRUSTED_MS ? open.answer : askOpen()
    if ((await answer).trim() !== 'true') throw new Error('Music quit during the lookup')
  }
  return {
    run: async (script, options) => {
      if (script === buildMusicRunningScript()) return open ? open.answer : askOpen()
      if (
        script === buildFileNamesScript() ||
        script === whileMusicOpen(buildFileNamesScript()) ||
        script === buildFileLocationsAllScript()
      ) {
        const kept = dumps.get(script)
        if (kept) return kept
        const dump = stillOpen().then(() => run(script, options))
        dumps.set(script, dump)
        const drop = () => {
          if (dumps.get(script) === dump) dumps.delete(script)
        }
        // Neither answer is the library: a Music that quit, and a library that changed while
        // its locations were read, which the next file reads again.
        dump.then((out) => [MUSIC_CLOSED, 'changed'].includes(out.trim()) && drop(), drop)
        return dump
      }
      await stillOpen()
      return run(script, options)
    },
    reset: () => {
      open = null
      dumps.clear()
    },
  }
}

// A question about a few files asked outside a conversion batch: one names dump and one open
// answer serve all of them and are dropped once they are answered, so they are never read
// again after Music changed.
export async function oneMusicLookup<T>(
  ask: (run: typeof runOsascript) => Promise<T>,
  run: typeof runOsascript = runOsascript,
): Promise<T> {
  const lookup = batchMusicRunner(run)
  try {
    return await ask(lookup.run)
  } finally {
    lookup.reset()
  }
}

// Which of these files Music plays, for a trash or a clean-up, in one lookup. Only a file Music
// is seen playing counts there, so a closed Music answers by its media folder alone: its saved
// library has titles and no locations, an 'unverified' at best that the trash throws away, and
// read anyway it parsed the whole library on the main thread and every file's tags each time.
// A file Music could not answer for reads as not played.
// A file with no title is looked for by its file name, the name Music gives it, and then by
// its length and size in case it was renamed there: every location takes far longer to read
// than the trash waits, so that read only kept Music busy. The questions go from the surest to
// the widest and each keeps what it found: one that fails, or is cut when the time is up, must
// not send away a file Music was already seen playing, nor hold Music for the next trash.
export function musicListsFiles(
  paths: string[],
  titlesOf: (path: string) => Promise<string[]>,
  run: typeof runOsascript = runOsascript,
  keyOf?: (path: string) => string,
  mediaFolder: () => Promise<string | undefined> = appleMusicMediaFolder,
  likeOf: (path: string) => Promise<Omit<FileLike, 'path'> | null> = async () => null,
  withinMs = 4_500,
): Promise<boolean[]> {
  const deadline = Date.now() + withinMs
  const facts = closedMusicFacts(() => null, mediaFolder)
  return oneMusicLookup(async (lookup) => {
    if ((await lookup(buildMusicRunningScript())).trim() !== 'true')
      return Promise.all(paths.map(async (path) => (await facts.of(path)()).inMediaFolder))
    const listed = new Set<string>()
    const stop = new AbortController()
    const ask = async (candidates: { path: string; title: string }[], likes: FileLike[] = []) => {
      if (stop.signal.aborted || candidates.length + likes.length === 0) return
      const { entries } = await musicFileEntries(
        candidates,
        false,
        lookup,
        keyOf,
        likes,
        stop.signal,
      ).catch(() => ({ entries: {} }))
      for (const path of Object.keys(entries)) listed.add(path)
    }
    const questions = async (): Promise<void> => {
      const titles = await Promise.all(paths.map((path) => titlesOf(path).catch(() => null)))
      await ask(paths.flatMap((path, i) => (titles[i] ?? []).map((title) => ({ path, title }))))
      // Null is a file whose tags could not be read, not one without a title.
      const untitled = paths.filter((_, i) => titles[i]?.length === 0)
      await ask(untitled.map((path) => ({ path, title: basename(path, extname(path)) })))
      const likes = await Promise.all(
        untitled
          .filter((path) => !listed.has(path) && !stop.signal.aborted)
          .map(async (path) => {
            const like = await likeOf(path).catch(() => null)
            return like ? [{ path, ...like }] : []
          }),
      )
      await ask([], likes.flat())
    }
    let timer: NodeJS.Timeout | undefined
    await Promise.race([
      questions(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()))
      }),
    ])
    clearTimeout(timer)
    stop.abort()
    return paths.map((path) => listed.has(path))
  }, run).catch(() => paths.map(() => false))
}

export async function musicEntryForFile(
  path: string,
  titles: string[],
  launch = true,
  run: typeof runOsascript = runOsascript,
  keyOf?: (path: string) => string,
): Promise<{ persistentId: string; label: string } | undefined> {
  const { consulted, entries } = await musicFileEntries(
    titles.map((title) => ({ path, title })),
    launch,
    run,
    keyOf,
  )
  if (!consulted && (launch || (await run(buildMusicRunningScript())).trim() === 'true'))
    throw new Error('Music could not say which entries play the file')
  const found = entries[path]
  // Several entries on the file (or on spellings of it the key folds together) leave none
  // to pick. Read as "no entry", a rename retired the original from under all of them.
  if (found && found.length > 1) throw new Error('Music holds several entries for the file')
  return found?.length === 1
    ? { persistentId: found[0].persistentId, label: found[0].label }
    : undefined
}

// Every file track and its file, read before the list review trashes a file: the title
// lookup misses a track renamed in Music. Measured 09/10 on a 2045-track SMB library:
// `whose location is` never matched a real path and still took 35-45 s, one track at a
// time 102 s, these bulk lists 47 s with pairs identical to the one-at-a-time read. The
// lists pair by position, so a library that changed in between fails the read. The script
// tells an empty library apart itself (see buildLibraryDumpScript): every failure, -1728
// included, reaches the caller, which keeps the file. The 120 s Apple Event default
// (-1712) would make a large library keep every file without saying why.
export function buildFileLocationsAllScript(): string {
  return [
    'tell application "Music"',
    '  if (count of file tracks of library playlist 1) is 0 then return ""',
    '  with timeout of 600 seconds',
    '    set pidsBefore to persistent ID of every file track of library playlist 1',
    '    set theLocs to location of every file track of library playlist 1',
    '    set pidsAfter to persistent ID of every file track of library playlist 1',
    '  end timeout',
    'end tell',
    'if pidsBefore is not pidsAfter then return "changed"',
    'set out to {}',
    'repeat with i from 1 to count of pidsBefore',
    '  try',
    '    set end of out to (item i of pidsBefore) & (ASCII character 31) & (POSIX path of (item i of theLocs))',
    '  end try',
    'end repeat',
    `set AppleScript's text item delimiters to (ASCII character 30)`,
    'return out as text',
  ].join('\n')
}

// Every location in Music in one script: measured 09/10 at 47 s for 2045 tracks on SMB.
export const ALL_LOCATIONS_TIMEOUT_MS = 120_000

export async function musicFileLocations(
  run: typeof runOsascript = runOsascript,
): Promise<{ persistentId: string; path: string }[]> {
  const stdout = await run(buildFileLocationsAllScript(), { maxBuffer: 64 * 1024 * 1024 })
  if (stdout.trim() === 'changed') throw new Error('music-library-changed')
  return parseFileLocations(stdout)
}

// Whether an entry in Music plays this file, asked before a loose source is removed for good
// after output. Found by its file, not by a title: Music names an untagged import after the
// file, and a DJ renames tracks inside Music, so a title search missed exactly the entries
// left broken. Every location is read; through the conversion batch's runner that read is
// made once per batch (see batchMusicRunner). A closed Music is not opened (it would take the
// DJ to its window), and neither its saved library nor its media folder can say by file: it
// answers 'closed' and the caller asks the way the in-place retire does. A read that fails
// rejects, and the caller keeps the source.
export async function musicPlaysFile(
  path: string,
  run: typeof runOsascript = runOsascript,
  keyOf: (path: string) => string = (p) => p.normalize('NFC'),
): Promise<boolean | 'closed'> {
  if ((await run(buildMusicRunningScript())).trim() !== 'true') return 'closed'
  const rows = await musicFileLocations((script, options) =>
    run(script, { ...options, timeout: ALL_LOCATIONS_TIMEOUT_MS }),
  )
  return rows.some((row) => keyOf(row.path) === keyOf(path))
}

export type MusicSetResult = 'set' | 'held' | 'missing' | 'mismatch'

const MUSIC_PROPERTY: Record<ReviewWriteField, string> = {
  title: 'name',
  artist: 'artist',
  albumArtist: 'album artist',
  album: 'album',
  genre: 'genre',
  year: 'year',
  grouping: 'grouping',
}

const musicYear = (value: string): string => String(Number(value.trim().match(/^\d{4}/)?.[0] ?? 0))

export function buildSetFieldScript(
  persistentId: string,
  field: ReviewWriteField,
  from: string,
  to: string,
  location?: string,
): string {
  const prop = MUSIC_PROPERTY[field]
  const literal = (value: string) =>
    field === 'year' ? musicYear(value) : appleScriptString(value)
  return [
    'tell application "Music"',
    `  set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '  if (count of theMatches) is 0 then return "missing"',
    '  set theTrack to item 1 of theMatches',
    ...(location === undefined
      ? []
      : [
          '  set theLoc to ""',
          '  try',
          '    set theLoc to POSIX path of (get location of theTrack)',
          '  end try',
        ]),
    '  considering case, diacriticals, hyphens, punctuation and white space',
    ...(location === undefined
      ? []
      : [`    if theLoc is not ${appleScriptString(location)} then return "mismatch"`]),
    `    if (${prop} of theTrack) is ${literal(to)} then return "held"`,
    `    if (${prop} of theTrack) is not ${literal(from)} then return "mismatch"`,
    '  end considering',
    `  set ${prop} of theTrack to ${literal(to)}`,
    '  return "set"',
    'end tell',
  ].join('\n')
}

export async function setAppleMusicField(
  persistentId: string,
  field: ReviewWriteField,
  from: string,
  to: string,
  location?: string,
): Promise<MusicSetResult> {
  const result = (
    await runOsascript(buildSetFieldScript(persistentId, field, from, to, location))
  ).trim()
  if (result === 'set' || result === 'held' || result === 'missing' || result === 'mismatch')
    return result
  throw new Error(`unexpected Music answer: ${result}`)
}

export async function addToAppleMusic(
  filePath: string,
  meta: TrackMetadata,
  coverPath?: string,
  run: typeof runOsascript = runOsascript,
): Promise<string> {
  const answer = (await run(buildAddScript(filePath, meta, coverPath))).trim()
  if (answer === ADD_RETURNED_EXISTING) throw errorWithKey('appleMusicAddReturnedOld', filePath)
  if (coverPath?.trim()) await forgetArtworkCopy(answer)
  return answer
}

// null means the library copy is gone (the script's "missing"): the caller decides
// whether that warrants a fresh add or an error to the user.
export async function updateInAppleMusic(
  persistentId: string,
  meta: TrackMetadata,
  coverPath?: string,
  run: typeof runOsascript = runOsascript,
): Promise<string | null> {
  const stdout = await run(buildUpdateScript(persistentId, meta, coverPath))
  const result = stdout.trim()
  if (result === 'missing') return null
  if (coverPath?.trim()) await forgetArtworkCopy(result)
  return result
}

// Music may keep the entry's modified date, which is what the playlist read trusts to keep
// its file; a relink that failed halfway may still have moved it.
export async function relinkAppleMusicEntry(
  persistentId: string,
  path: string,
  run: typeof runOsascript = runOsascript,
): Promise<void> {
  try {
    await run(buildRelinkScript(persistentId, path))
  } finally {
    forgetTrackLocation(persistentId)
    answeredLocations.delete(persistentId)
  }
}

export async function refreshAppleMusicEntry(persistentId: string): Promise<void> {
  await runOsascript(buildRefreshScript(persistentId))
}

export async function revealInAppleMusic(persistentId: string): Promise<void> {
  await runOsascript(buildRevealScript(persistentId))
}

// null means the copy was already gone; otherwise the deleted entry's file path, ''
// when Music held no reachable file for it. A "mismatch" (the live track no longer
// carries the confirmed label — a stale/misaligned snapshot) throws with a sentinel the
// renderer recognizes across the IPC boundary, so it can say nothing was deleted.
export async function deleteFromAppleMusic(
  persistentId: string,
  expectedLabel: string,
  location?: string,
): Promise<string | null>
export async function deleteFromAppleMusic(
  persistentId: string,
  expectedLabel: null,
  location: string,
): Promise<string | null>
export async function deleteFromAppleMusic(
  persistentId: string,
  expectedLabel: string | null,
  location?: string,
): Promise<string | null> {
  answeredLocations.delete(persistentId)
  const stdout = await runOsascript(
    buildDeleteScript(persistentId, expectedLabel as string, location),
  )
  const result = stdout.trim()
  if (result === 'missing') return null
  if (result === 'mismatch') throw new Error('applemusic-delete-mismatch')
  return result.split('\t')[1] ?? ''
}
