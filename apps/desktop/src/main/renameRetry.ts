import { existsSync } from 'node:fs'
import { readdir as fsReaddir, rename as fsRename, unlink as fsUnlink } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { uniqueOutputPath } from './inplace'
import { releaseMediaFile } from './mediaStreams'
import { beginMediaWrite } from './mediaWrites'

// Windows refuses to rename over a destination another process holds open, and the
// holder is usually not the user's doing: an antivirus scanning the file Surco just
// wrote, the search indexer, a player with the track loaded. The block lasts as long
// as that scan, so the codes below mean "try again in a moment", not "this will never
// work". POSIX renames over an open file happily, so there EPERM and EACCES mean a
// locked file or a read-only share that no wait will free, and only EBUSY is retried.
const IN_USE_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])

export function isFileInUseError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  if (typeof code !== 'string') return false
  return process.platform === 'win32' ? IN_USE_CODES.has(code) : code === 'EBUSY'
}

// Doubling waits rather than a busy loop: the holder is doing work (a virus scan on a
// 40 MB FLAC) and needs time to finish, so immediate retries would just fail as fast
// as they were made. One attempt per wait plus a final one after the last, ~3.1s total
// across all attempts, which covers a scan without leaving a bulk conversion visibly
// stuck on one track.
const BACKOFF_MS = [100, 200, 400, 800, 1600]

// What one blocked rename looked like. `waitMs` is null on the attempt that gave up,
// since there is no further wait after it.
export interface RenameBlocked {
  attempt: number
  code: string
  waitMs: number | null
  path: string
}

interface RenameDeps {
  rename?: (from: string, to: string) => Promise<void>
  sleep?: (ms: number) => Promise<void>
  onRetry?: (info: RenameBlocked) => void
  // Where to land `from` when the destination never frees. Only callers whose temp
  // holds finished user work pass this: a conversion's temp has its audio, tags and
  // cues already written, so deleting it costs the user the whole job. The library
  // writers (Traktor .nml, Engine .db) leave it out — their temps are disposable
  // rewrites, and a rescued copy beside the collection would just be litter.
  rescue?: (to: string) => string
  platform?: NodeJS.Platform
}

// Electron's IPC serializes a rejection down to its message alone — `code` and any
// custom property are dropped on the way to the renderer (verified against the real
// bridge, not assumed). So the "another program holds this file" signal has to ride
// inside the message text itself, as a stable marker the renderer matches to pick a
// translated string. Kept in sync with the renderer's ipcError.ts.
export const FILE_IN_USE_MARKER = 'SURCO_FILE_IN_USE'

// Renames, retrying while the destination is held by another process. The temp file
// is already complete and correct by the time this runs — for a conversion its audio,
// tags and cues are all written — so a transient lock must not be what throws that
// work away. When the destination never frees, the error carries `fileInUse` so the
// caller can explain the real cause instead of showing a raw EPERM.
export async function renameWithRetry(
  from: string,
  to: string,
  deps: RenameDeps = {},
): Promise<void> {
  // From the first cut of Surco's own streams of the track until the rename is over, a media
  // request for it waits instead of reopening the file (see mediaWrites.ts).
  let end: (() => void) | undefined
  try {
    return await attempts(from, to, deps, () => {
      end ??= beginMediaWrite(to)
    })
  } finally {
    end?.()
  }
}

async function attempts(
  from: string,
  to: string,
  {
    rename = fsRename,
    sleep = defaultSleep,
    onRetry,
    rescue,
    platform = process.platform,
  }: RenameDeps,
  writing: () => void,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    // Surco's own player and cue editor stream tracks straight from their files (an AIFF
    // as a WAV built on the fly), and that descriptor alone makes Windows refuse a rename
    // over the track. Closed here, before every attempt, so no writer can forget it and a
    // range the element re-requested during a wait does not hold the file again. Windows
    // is the only platform that refuses the rename, so it is the only one that pays for
    // it: elsewhere the kernel renames over the open descriptor, the track keeps sounding
    // from the old inode, and cutting the stream would only silence an audition mid-track
    // (the same call usePlayer's releaseFile makes).
    if (platform === 'win32') {
      writing()
      await releaseMediaFile(to)
    }
    try {
      return await rename(from, to)
    } catch (err) {
      if (!isFileInUseError(err)) throw err
      // Elsewhere a refusal can still come from Surco's own stream (a network volume whose
      // server will not rename over an open file): closed only now that the rename has
      // failed, so a rename that works never silences the track.
      if (platform !== 'win32' && attempt === 0) {
        writing()
        await releaseMediaFile(to)
      }
      const code = (err as NodeJS.ErrnoException).code as string
      // One attempt per wait, plus the final one after the last wait has elapsed —
      // cutting at length - 1 skipped the longest wait entirely and gave up in 1.5s
      // instead of the ~3.1s below.
      const lastAttempt = attempt >= BACKOFF_MS.length
      onRetry?.({
        attempt: attempt + 1,
        code,
        waitMs: lastAttempt ? null : BACKOFF_MS[attempt],
        path: to,
      })
      if (lastAttempt) {
        const held = err as NodeJS.ErrnoException
        // Best effort on a volume already refusing writes: if the rescue cannot land
        // either, the caller still gets the original file-in-use error, since that is
        // what the renderer matches to pick its translated message. Whether it landed
        // rides on the error as `rescuedTo`, because the caller deletes the temp on
        // failure: told nothing, it would delete a finished conversion the rescue never
        // actually moved — the very loss this exists to prevent.
        if (rescue) {
          const target = rescue(to)
          const moved = await rename(from, target).then(
            () => true,
            () => false,
          )
          if (moved) Object.assign(held, { rescuedTo: target })
        }
        held.message = `${FILE_IN_USE_MARKER}: ${held.message}`
        throw held
      }
      await sleep(BACKOFF_MS[attempt])
    }
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Where a conversion lands when the rename never succeeds. Deleting the temp — what
// convertAudio did before — threw away a file whose audio, tags and cues were all
// already written, because the cheapest step of the whole job failed. Keeping the temp
// as-is would be no better: it is hidden (leading dot) under a random suffix nobody can
// recognise, so the work would survive only in a place the user never looks. This puts
// it beside the intended output under an obvious sibling name.
//
// The suffix is deliberately not a word: main would have to be handed the UI locale to
// translate it, and a Spanish "(recuperado)" landing in an English user's folder (or the
// reverse) reads as corruption rather than a rescue. "~" is the convention every OS
// already uses for a recovered or backup sibling, and it sorts next to the original.
const RESCUE_SUFFIX = '~'

export function rescuePath(output: string, exists: (p: string) => boolean = existsSync): string {
  const ext = extname(output)
  const base = basename(output, ext)
  return uniqueOutputPath(join(dirname(output), `${base}${RESCUE_SUFFIX}${ext}`), exists)
}

interface RemoveDeps {
  unlink?: (path: string) => Promise<void>
  readdir?: (dir: string) => Promise<string[]>
}

// Deletes a conversion's temp and answers whether it is still on disk. ENOENT is not
// proof it is gone: an SMB NAS lists names in NFD and did not always find the temp by
// the NFC spelling it was created under, so every failed retry left another hidden copy
// of the track in the user's folder. The folder's own listing is the tiebreaker, and
// the spelling it gives is the one the NAS answers to, the same one Finder uses.
export async function removeTemp(
  path: string,
  { unlink = fsUnlink, readdir = fsReaddir }: RemoveDeps = {},
): Promise<boolean> {
  const code = await unlink(path).then(
    () => null,
    (err: NodeJS.ErrnoException) => err?.code ?? 'unknown',
  )
  if (code === null) return false
  if (code !== 'ENOENT') return true
  const name = basename(path)
  const listed = (await readdir(dirname(path)).catch(() => [])).find(
    (entry) => entry !== name && entry.normalize('NFC') === name.normalize('NFC'),
  )
  if (!listed) return false
  return unlink(join(dirname(path), listed)).then(
    () => false,
    () => true,
  )
}
