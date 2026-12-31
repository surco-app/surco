import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type AiffLayout, parseAiffFile } from './aiffWav'
import { stripFlacPicture, transcodeAiffToWav } from './ffmpeg'
import { flacHasUnreadablePicture } from './flac'
import { sourceStat } from './sourceStat'
import { tmpName } from './tmp'
import { wavSignatureFile } from './wavHeader'

const AIFF = /\.aiff?$/i
const FLAC = /\.flac$/i
const WAV = /\.wav$/i

// What the surco:// handler streams for a track: a file on disk (the original or a temp
// transcode/re-mux), or an AIFF served as a virtual WAV computed from its own bytes. A WAV
// carries the signature of what an element decodes from it (see wavHeader.ts).
export type PlayableSource =
  | { kind: 'file'; path: string; signature?: string }
  | { kind: 'aiffAsWav'; path: string; layout: AiffLayout }

export interface PlaybackDeps {
  version: (path: string) => Promise<string>
  aiffLayout: (path: string) => Promise<AiffLayout | null>
  wavSignature: (path: string) => Promise<string | null>
  transcode: (input: string, output: string) => Promise<void>
  stripPicture: (input: string, output: string) => Promise<void>
  hasUnreadablePicture: (input: string) => Promise<boolean>
  tempPath: (ext: string) => string
  remove: (path: string) => void
}

const defaultDeps: PlaybackDeps = {
  // The selected track's date on a NAS: through the shared queue, ahead of a playlist's,
  // since one more stat beside three that hang leaves no libuv thread to anything else.
  version: async (p) => {
    const { mtimeMs, size } = await sourceStat(p, { urgent: true })
    return `${mtimeMs}:${size}`
  },
  aiffLayout: parseAiffFile,
  wavSignature: wavSignatureFile,
  transcode: transcodeAiffToWav,
  stripPicture: stripFlacPicture,
  hasUnreadablePicture: flacHasUnreadablePicture,
  tempPath: (ext) => join(tmpdir(), tmpName('play', ext)),
  remove: (path) => rmSync(path, { force: true }),
}

// How many played tracks keep their transcode on disk. Auditioning a crate plays one AIFF
// after another, each a full-size WAV (~75 MB for seven minutes), and keeping them all until
// quit filled the disk over a long session. The least recently played go first: the track
// in the player is asked for again on every seek, so it is never the one deleted.
export const PLAYBACK_TEMPS_KEPT = 8

// source path -> the resolved playback source in flight or done for it, keyed by
// the source's mtime and size so an in-place edit invalidates the cached result. Kept in order of
// last use, oldest first, so the eviction below can drop the least recently played.
const cache = new Map<string, { version: string; out: Promise<PlayableSource> }>()

// Every temp path handed to a transcode/re-mux, recorded up front so a failed run's
// partial output (ffmpeg -y creates it before finishing) is swept along with the
// finished ones. The files must outlive each playback — the cache re-serves them
// across range requests and replays — so they're only deleted at quit.
const tempFiles = new Set<string>()

interface TempRecord {
  track: (path: string) => void
  untrack: (path: string) => void
}

let record: TempRecord | null = null

export function recordPlaybackTempsIn(manifest: TempRecord): void {
  record = manifest
}

function trackedTempPath(deps: PlaybackDeps, ext: string): string {
  const out = deps.tempPath(ext)
  tempFiles.add(out)
  record?.track(out)
  return out
}

// Temp home for one-shot audition renders (the declick "hear what gets removed"
// preview): registered in the same quit sweep as the playback transcodes, since
// they share the lifecycle — small WAVs that must survive replays and die at quit.
export function previewTempPath(ext: string): string {
  return trackedTempPath(defaultDeps, ext)
}

// Deletes one of those before quit, when another has taken its place. A file Windows still
// holds open stays on the list for the sweep.
export function discardPreviewTemp(path: string): void {
  try {
    rmSync(path, { force: true })
  } catch {
    return
  }
  tempFiles.delete(path)
  record?.untrack(path)
}

// Deletes the session's temp transcodes; wired to app 'will-quit'. Synchronous on
// purpose: quit won't wait for async unlinks. Crash leftovers stay in the tmp manifest
// for the next launch to sweep. The cache is cleared too so a sweep mid-session (tests) can't serve
// a deleted path.
export function cleanupPlaybackTemps(
  remove: (path: string) => void = (p) => rmSync(p, { force: true }),
): void {
  for (const path of tempFiles) {
    try {
      remove(path)
      record?.untrack(path)
    } catch {
      // best-effort: a locked or already-gone file must not block the others
    }
  }
  tempFiles.clear()
  cache.clear()
}

// One playback fires many requests (the initial load plus a range request per
// seek), so whatever resolve() decides — a transcode, a re-mux, or the original
// path — is cached per source and reused across them. Without the cache every
// range request would re-probe and re-spawn ffmpeg.
async function cached(
  key: string,
  filePath: string,
  deps: PlaybackDeps,
  resolve: () => Promise<PlayableSource>,
): Promise<PlayableSource> {
  const version = await deps.version(filePath)
  const hit = cache.get(key)
  if (hit && hit.version === version) {
    cache.delete(key)
    cache.set(key, hit)
    return hit.out
  }
  const out = resolve()
  cache.delete(key)
  cache.set(key, { version, out })
  if (hit) discardTemp(hit.out, deps)
  evictLeastRecentlyPlayed(deps)
  // A failed transcode/re-mux must not be cached, or a transient ffmpeg error
  // would wedge the file as unplayable for the rest of the session.
  out.catch(() => {
    if (cache.get(key)?.out === out) cache.delete(key)
  })
  return out
}

function evictLeastRecentlyPlayed(deps: PlaybackDeps): void {
  while (cache.size > PLAYBACK_TEMPS_KEPT) {
    const [oldest, entry] = cache.entries().next().value as [
      string,
      { out: Promise<PlayableSource> },
    ]
    cache.delete(oldest)
    discardTemp(entry.out, deps)
  }
}

// Deletes the temp a cache entry no longer kept served from, if it made one: an AIFF served
// on the fly or a source streamed untouched is the user's own file and is never removed.
// A removal that fails (Windows refuses to delete a file still being streamed) leaves the
// temp recorded, so the quit sweep still gets it.
function discardTemp(out: Promise<PlayableSource>, deps: PlaybackDeps): void {
  out
    .then(({ path }) => {
      if (!tempFiles.has(path)) return
      deps.remove(path)
      tempFiles.delete(path)
      record?.untrack(path)
    })
    .catch(() => {})
}

// Returns what the surco:// handler should actually stream. Chromium's
// <audio> element can decode WAV/FLAC/MP3 but not AIFF, so an AIFF served
// verbatim loads and then plays nothing. An uncompressed AIFF is served as a WAV
// on the fly (aiffWav.ts), which costs reading its header and nothing more; any
// other AIFF (float, compressed, a container we can't read with certainty) is
// transcoded once to a temp WAV. A FLAC can also fail to play despite being a supported format: if it carries a
// malformed embedded picture (an empty-MIME PICTURE block, see flac.ts) the
// demuxer refuses to open the whole file, so we serve an art-stripped re-mux.
// Everything else streams untouched.
export async function resolvePlayable(
  filePath: string,
  deps: PlaybackDeps = defaultDeps,
): Promise<PlayableSource> {
  if (AIFF.test(filePath)) {
    return cached(filePath, filePath, deps, async () => {
      const layout = await deps.aiffLayout(filePath)
      if (layout) return { kind: 'aiffAsWav', path: filePath, layout }
      const out = trackedTempPath(deps, 'wav')
      await deps.transcode(filePath, out)
      return { kind: 'file', path: out }
    })
  }
  if (WAV.test(filePath)) {
    return cached(filePath, filePath, deps, async () => {
      const signature = await deps.wavSignature(filePath)
      return signature
        ? { kind: 'file', path: filePath, signature }
        : { kind: 'file', path: filePath }
    })
  }
  if (FLAC.test(filePath)) {
    return cached(filePath, filePath, deps, async () => {
      if (!(await deps.hasUnreadablePicture(filePath))) return { kind: 'file', path: filePath }
      const out = trackedTempPath(deps, 'flac')
      await deps.stripPicture(filePath, out)
      return { kind: 'file', path: out }
    })
  }
  return { kind: 'file', path: filePath }
}

// The retry after the element rejected what resolvePlayable served: a damaged file
// (mid-stream corruption is common in shared rips) aborts Chromium's demuxer on the
// first frame it can't timestamp, while ffmpeg decodes past the damage. Re-encoding
// the whole file to a WAV costs a full decode, but only the files the element
// already refused ever reach here. Cached under its own key so the plain resolve
// keeps serving the original untouched.
export async function resolveRecovered(
  filePath: string,
  deps: PlaybackDeps = defaultDeps,
): Promise<PlayableSource> {
  // NUL can't occur in a path, so this key never collides with a plain resolve's.
  return cached(`recover\0${filePath}`, filePath, deps, async () => {
    const out = trackedTempPath(deps, 'wav')
    await deps.transcode(filePath, out)
    return { kind: 'file', path: out }
  })
}
