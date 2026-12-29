import { readdir } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { isMissing, sourceStat } from './sourceStat'

// Beyond the four output formats, ffmpeg also decodes AAC/ALAC (.m4a/.mp4/.aac — what
// Apple Music libraries are made of) and Ogg Vorbis/Opus (.ogg/.oga/.opus — Bandcamp and
// the like). None match an output, so they always transcode rather than stream-copy.
export const AUDIO_EXTS = new Set([
  '.wav',
  '.flac',
  '.aif',
  '.aiff',
  '.mp3',
  '.m4a',
  '.mp4',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
])

// macOS scatters hidden files beside real ones — most notably the "._name"
// AppleDouble companions it writes on exFAT/FAT/network volumes, which share the
// audio extension and would otherwise load as duplicate tracks full of
// resource-fork junk. Skip every hidden (dot-prefixed) entry, whether it's dropped
// directly or found while walking a folder: a folder drop can hand the renderer the
// child files instead of the directory, so both branches must guard against it.
function isHidden(name: string): boolean {
  return name.startsWith('.')
}

// Surco's own conversion temps ("name.tmp-xxxxxxxx.ext", see convertTmpPath) are
// written beside the output and renamed over it when done. New temps are also
// dot-prefixed (hidden), but Windows shows dotfiles and older versions wrote them
// visible, so the pattern is skipped explicitly too — without it, watching an
// output folder surfaces the half-written temp as a "new track" that vanishes on
// the rename, leaving a ghost row where every analysis fails.
function isConversionTemp(name: string): boolean {
  return /\.tmp-[0-9a-f]{8}\.[^.]+$/i.test(name)
}

// Called with each group of audio files the walk uncovers, as it uncovers them, so a
// long walk can fill the list instead of only paying out at the end. Every path handed
// to it is also in the final result — it is an early view of the same set, never extra.
export type OnBatch = (paths: string[]) => void

// The longest a file waits for the ones before it to be answered about.
const HOLD_MS = 1000

// Announces loose files in the order they were given, whichever the disk answers about first:
// each batch becomes rows as it arrives, and the tracks of a split side entered the list
// shuffled. A file waits only for the ones before it, so the first rows of a large drop still
// come at once, and never long: one on a share that does not answer is passed over and
// announced last. Told what each place turned out to be, a file or nothing to announce.
function announcer(count: number, onBatch?: OnBatch): (place: number, file?: string) => void {
  const places = new Array<string | null | undefined>(count).fill(undefined)
  const timers = new Map<number, ReturnType<typeof setTimeout>>()
  let next = 0

  // The files known up to a place, and those that follow it with none missing between.
  function announceTo(place: number): void {
    const batch: string[] = []
    for (; next <= place || places[next] !== undefined; next++) {
      clearTimeout(timers.get(next))
      const file = places[next]
      if (file) batch.push(file)
    }
    if (batch.length > 0) onBatch?.(batch)
  }

  return (place, file) => {
    places[place] = file ?? null
    if (place === next) announceTo(place)
    else if (file && place < next) onBatch?.([file])
    else if (file)
      timers.set(
        place,
        setTimeout(() => announceTo(place), HOLD_MS),
      )
  }
}

// Drag-and-drop hands us whatever the user dropped — files *and* folders. A
// dropped folder arrives as a single path that the renderer's extension filter
// silently discards, so here we replace each directory with the audio files it
// contains (recursing into subfolders) and pass plain audio files through. Only audio
// passes: files:expand grants media access to whatever this returns, so a path the
// renderer names must not come back vouched for unless it is a track.
// Walk the dropped paths concurrently rather than one after another: the renderer awaits
// this whole walk before the first track row appears, and on a deep or network (SMB)
// folder a serial walk adds up every directory's round-trip latency, leaving the list
// empty for seconds. Promise.all resolves in input order, so the result order is
// identical to a serial walk — only the wall-clock collapses. Fan-out is bounded by the
// tree's directory count, which is modest for a music library.
// Collapsing the wall-clock was not enough on a real network crate: 560 folders on an
// SMB share cost ~20s of round trips even warm, while the first audio file is known
// after ~1s. onBatch reports files the moment they are identified so the import can
// start on them; the returned array is unchanged, so callers that ignore it (and the
// awaited result everything still uses) behave exactly as before.
// A file Surco has read and whose date it remembers (see fileSignatures) is taken as there
// without asking the disk: opening a 2041-track Music playlist asked the NAS about each one
// again, 17-20 s (measured 01/11). The check of those dates takes back a file that went.
export async function expandPaths(
  paths: string[],
  onBatch?: OnBatch,
  onNotAudio?: (path: string) => void,
  knownFile: (path: string) => boolean = () => false,
): Promise<string[]> {
  const known = announcer(paths.length, onBatch)
  const expanded = await Promise.all(
    paths.map(async (p, i) => {
      const none = (): string[] => {
        known(i)
        return []
      }
      const info = knownFile(p)
        ? undefined
        : await sourceStat(p).catch(async (err: NodeJS.ErrnoException) =>
            (await isMissing(p, err)) ? null : undefined,
          )
      if (info === null) return none()
      if (info?.isDirectory()) {
        // It announces its own files as it is walked, and holds back none after it.
        known(i)
        return collectAudio(p, onBatch)
      }
      const name = basename(p)
      if (isHidden(name) || isConversionTemp(name)) return none()
      if (!AUDIO_EXTS.has(extname(name).toLowerCase())) {
        onNotAudio?.(p)
        return none()
      }
      // A 0-byte file has no header, no frames and no tags: every probe fails and the
      // row would sit in the list with no title, no duration and nothing saying why
      // (a user sent one among two MP3s that "keep failing", 21/09/2026). The stat is
      // already in hand here, so dropping it costs nothing. Files found inside a folder
      // are NOT checked: readdir carries no size, so the same filter there would cost a
      // network stat per file — measured on an SMB share at ~340 ms per 100 files even
      // warm, the very round-trip cost collectAudio's streaming exists to avoid. Those
      // surface through the metadata read instead.
      if (info?.size === 0) return none()
      // Announced like any walked file: a plain-file drop must reach the consumer
      // through the same channel, or a streaming caller would never see it.
      known(i, p)
      return [p]
    }),
  )
  return expanded.flat()
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export async function collectAudio(
  dir: string,
  onBatch?: OnBatch,
  onUnread?: (dir: string) => void,
): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => {
    onUnread?.(dir)
    return []
  })
  // This directory's own audio files, announced before recursing into its subfolders:
  // on a network volume each subfolder is another round trip, and holding these back
  // until the whole subtree resolves is exactly the delay this streaming removes.
  const here: string[] = []
  const dirs: string[] = []
  for (const entry of entries) {
    if (isHidden(entry.name) || isConversionTemp(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) dirs.push(full)
    else if (AUDIO_EXTS.has(extname(entry.name).toLowerCase())) here.push(full)
  }
  here.sort(naturalOrder.compare)
  dirs.sort(naturalOrder.compare)
  if (here.length) onBatch?.(here)
  const nested = await Promise.all(dirs.map((full) => collectAudio(full, onBatch, onUnread)))
  // Order matches the pre-streaming walk (a directory's files in natural order, each
  // subtree in place) so an import's row order does not depend on network timing.
  return [...here, ...nested.flat()]
}
