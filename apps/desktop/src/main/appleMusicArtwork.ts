import { execFile } from 'node:child_process'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { app } from 'electron'
import {
  appleScriptString,
  askWhileMusicOpen,
  MUSIC_CLOSED,
  musicQuit,
  RETHROW_QUIT,
  runOsascript,
  whileMusicOpen,
} from './applemusic'
import { coverThumbUrlForBytes } from './coverThumbs'

// Which imported tracks still need their cover, and fetching it from Apple Music.
//
// Music holds artwork for tracks whose files carry none — measured on a real library, 53%
// of it, almost all WAVs — so a playlist import showed half its rows with an empty cover
// slot even though the picture was right there in Music.
//
// Only the files without their own picture are asked for: the other half already carry
// full-resolution art, and re-fetching it would be work for nothing.

export interface ImportedTrack {
  path: string
  // Absent for a track that did not come from a playlist import, which leaves no library
  // entry to fetch the art from.
  persistentId?: string
}

export interface MissingArtworkDeps {
  hasEmbedded: (path: string) => Promise<boolean>
}

// Where fetched covers live: the app's own data folder, never the user's music. They are
// a cache of something Music already holds, so losing them costs one re-fetch.
export async function artworkDir(): Promise<string> {
  const dir = join(app.getPath('userData'), 'applemusic-artwork')
  await mkdir(dir, { recursive: true })
  return dir
}

const ARTWORK_TIMEOUT_MS = 60_000

// Runs the script and reports which files really landed. A track whose artwork vanished
// between the listing and the fetch writes nothing, and the caller must not hand on a path
// that was never created.
//
// The list asks with Music possibly closed (a playlist shown from its saved copy) and must
// not open it; a conversion opens Music for the rest of the job anyway and needs the cover
// it embeds, so it may open Music. A Music quit mid-batch still leaves the covers written
// before it.
export async function fetchAppleMusicArtwork(
  jobs: { persistentId: string; outPath: string }[],
  { opensMusic = false, timeoutMs = ARTWORK_TIMEOUT_MS } = {},
): Promise<{ covers: { path: string; url: string }[]; musicClosed: boolean }> {
  const script = buildArtworkScript(jobs)
  // The raw data of a few hundred covers can outgrow execFile's 1 MB default; the pictures
  // themselves land in files, but osascript's own output still has to fit.
  const musicClosed = await promisify(execFile)(
    'osascript',
    ['-e', opensMusic ? script : whileMusicOpen(script)],
    { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs },
  ).then(
    ({ stdout }) => String(stdout).trim() === MUSIC_CLOSED,
    async (err: unknown) => {
      await dropTornCovers(jobs)
      if (!musicQuit(err)) throw err
      return true
    },
  )
  return { covers: await keptArtwork(jobs), musicClosed }
}

const JPEG_START = Buffer.from([0xff, 0xd8])
const JPEG_END = Buffer.from([0xff, 0xd9])
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const PNG_END = Buffer.from([0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])
// A whole image may carry padding after its end marker, so the marker is looked for near the
// end rather than at it.
const TAIL_BYTES = 4096

// A fetch that stopped mid-batch (Music quit, or osascript killed on its timeout) may have
// left the cover it was writing cut short. Kept, it would show broken and be embedded broken
// in a conversion, so a JPEG or PNG with no end marker near its end goes; any other format is
// kept, as there is no end to check.
async function dropTornCovers(jobs: { outPath: string }[]): Promise<void> {
  await Promise.all(
    jobs.map(async ({ outPath }) => {
      const bytes = await readFile(outPath).catch(() => null)
      if (!bytes) return
      const tail = bytes.subarray(-TAIL_BYTES)
      const torn =
        (bytes.subarray(0, 2).equals(JPEG_START) && !tail.includes(JPEG_END)) ||
        (bytes.subarray(0, 4).equals(PNG_START) && !tail.includes(PNG_END))
      if (torn) await rm(outPath, { force: true })
    }),
  )
}

// The cover of a track opened on its own, fetched right after its entry was read: a Music
// the user quit in between stays closed and lends no cover.
export async function fetchOpenMusicArtwork(
  jobs: { persistentId: string; outPath: string }[],
  run: typeof runOsascript = runOsascript,
): Promise<{ path: string; url: string }[]> {
  const out = await askWhileMusicOpen(buildArtworkScript(jobs), run, {
    maxBuffer: 64 * 1024 * 1024,
    timeout: ARTWORK_TIMEOUT_MS,
  })
  return out.trim() === MUSIC_CLOSED ? [] : keptArtwork(jobs)
}

// The covers already in the artwork folder, served without asking Music.
export async function keptArtwork(
  jobs: { outPath: string }[],
): Promise<{ path: string; url: string }[]> {
  const landed = await Promise.all(
    jobs.map(async ({ outPath }) => {
      try {
        // A zero-byte file is a write that opened and never finished; treating it as a
        // cover would show a broken image instead of the empty slot it replaced.
        if ((await stat(outPath)).size === 0) return null
        // The sandboxed renderer cannot load a file:// image, so the picture travels as a
        // short URL to its copy in the thumbnail store (see coverThumbs.ts) — the path is
        // only what a later conversion embeds.
        return { path: outPath, url: await coverThumbUrlForBytes(await readFile(outPath)) }
      } catch {
        return null
      }
    }),
  )
  return landed.filter((cover): cover is { path: string; url: string } => cover !== null)
}

// Fetches each track's picture into its own file.
//
// One track at a time rather than a single block read: asking Music for a property of a
// whole track list works for text, but `location` already proved it fails outright over a
// list (-1728), and artwork is raw binary that has to land in a file per track anyway.
// Measured on the real library: 40 tracks in 2 seconds, 39 of them with art.
//
// Each track gets its own try block, so one whose artwork vanished between the listing and
// the fetch costs its own cover and not the rest of the batch.
export function buildArtworkScript(jobs: { persistentId: string; outPath: string }[]): string {
  const body = jobs.flatMap(({ persistentId, outPath }) => [
    '  try',
    `    set theMatches to (every track of library playlist 1 whose persistent ID is ${appleScriptString(persistentId)})`,
    '    if (count of theMatches) > 0 then',
    '      set theTrack to item 1 of theMatches',
    '      if (count of artworks of theTrack) > 0 then',
    '        set theData to raw data of artwork 1 of theTrack',
    `        set theFile to (open for access ${appleScriptString(outPath)} with write permission)`,
    '        set eof theFile to 0',
    '        write theData to theFile',
    '        close access theFile',
    '      end if',
    '    end if',
    '  on error errText number errNum',
    // The handle stays open if the failure landed between open and close, and a leaked
    // one blocks every later write to that path.
    '    try',
    '      close access theFile',
    '    end try',
    `    ${RETHROW_QUIT}`,
    '  end try',
  ])
  return ['tell application "Music"', ...body, 'end tell'].join('\n')
}

export async function missingArtwork(
  tracks: ImportedTrack[],
  deps: MissingArtworkDeps,
): Promise<Required<ImportedTrack>[]> {
  const need: Required<ImportedTrack>[] = []
  for (const track of tracks) {
    if (!track.persistentId) continue
    try {
      if (await deps.hasEmbedded(track.path)) continue
    } catch {
      // A file that cannot be probed is left alone: fetching art for a track whose own
      // state is unknown risks stamping a picture onto something that already had one.
      continue
    }
    need.push({ path: track.path, persistentId: track.persistentId })
  }
  return need
}
