import { type ChildProcess, execFile } from 'node:child_process'
import { unlink } from 'node:fs/promises'
import { constants as osConstants, setPriority } from 'node:os'
import { promisify } from 'node:util'
import { errorWithKey } from '../shared/errorKeys'
import { currentAnalysisLane } from './analysisLane'
import { ffmpegPath } from './binaries'
import { isMissingInputError } from './missingInput'
import { isMalformedInputError, repairWav } from './wavRepair'

const execFileAsync = promisify(execFile)

// Analysis decodes are CPU background work: a "Analizar calidad" sweep can put a dozen
// ffmpeg processes on the cores at once (each spectrum spawns three), and at normal OS
// priority they time-slice against the renderer and the surco:// audio stream, so the
// UI stutters and playback crackles while the spectrum builds. Spawning each child
// below-normal lets the scheduler preempt it for the UI the moment they compete; with
// no contention (machine otherwise idle) it still runs full speed, so sweep throughput
// is unchanged. Best-effort: setPriority can lose a race with a child that exits
// immediately, and Windows may deny it — a normal-priority decode is a fine fallback.
// Cancel has no way to reach an already-running conversion otherwise: the caller
// hands in this hook to learn the child the moment it spawns and register a way
// to kill it (see activeConversions.ts). Not an execFile option — pulled out of
// opts before the rest reaches execFileAsync, which would reject an unknown key.
export interface RunOpts {
  onChild?: (child: { kill: (signal: string) => void }) => void
  [key: string]: unknown
}

const backgroundThreads = (file: string, args: string[]): string[] =>
  file === ffmpegPath && currentAnalysisLane() === 'low' && args.includes('-i')
    ? ['-threads', '1', ...args]
    : args

// execFile rejects the moment an abort kills its child, not when the child has gone: a
// cancel that returned then would leave ffmpeg still holding the file, which on Windows
// blocks the rename of the next one. Callers settle only once the process has exited.
export const exited = (child: ChildProcess | undefined): Promise<void> =>
  !child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once('close', () => resolve()))

export function belowNormal(pid: number | undefined): void {
  if (pid === undefined) return
  try {
    setPriority(pid, osConstants.priority.PRIORITY_BELOW_NORMAL)
  } catch {
    // Lowering priority is an optimization, never a requirement: if the child has
    // already exited or the OS denies it, the decode just runs at normal priority.
  }
}

const niceDecode = (file: string, args: string[], opts?: RunOpts) => {
  const { onChild, ...execOpts } = opts ?? {}
  // A bound or an abort must end the child, and SIGTERM does not always: on Linux an ffmpeg
  // blocked opening a source that never answers (a fifo with no writer, a stalled mount)
  // takes SIGTERM as a request, the open restarts, and the promise waits for an exit that
  // never comes. Windows already ends the child outright.
  const started = execFileAsync(file, backgroundThreads(file, args), {
    killSignal: 'SIGKILL',
    ...execOpts,
  } as never)
  const pending = Object.assign(
    started.catch(async (err) => {
      await exited(started.child)
      throw err
    }),
    { child: started.child },
  ) as typeof started
  const pid = pending.child?.pid
  belowNormal(pid)
  // ChildProcess.kill's real signature (NodeJS.Signals | number) is narrower than
  // callers need to know about — activeConversions only ever passes 'SIGTERM',
  // a valid Signals string at runtime, so the plain-string callback type stands.
  if (pending.child) onChild?.(pending.child as unknown as { kill: (signal: string) => void })
  return pending
}

// Spawns ffmpeg/ffprobe, with one recovery: when a call fails because the demuxer
// rejected a malformed input (e.g. a WAV carrying a zero-size LIST chunk), repair a
// temp copy of the offending file and retry once, so a single bad header chunk no
// longer sinks tags, the spectrogram and every other analysis for that track. The
// repair is gated on the error message, so healthy files never reach it (a normal
// non-zero exit just rethrows); repairWav returns null for any arg that isn't a
// fixable WAV, so flags and output paths are skipped and only the source is copied.
// The temp copy is deleted after the retry resolves.
export const run = (async (file: string, args: string[], opts?: RunOpts) => {
  try {
    return await niceDecode(file, args, opts)
  } catch (err) {
    // The file is simply not at that path any more — moved or renamed in Finder, or
    // replaced by a conversion. Stamped so the renderer can say so instead of showing
    // "could not analyse the audio", which blames the music for a stale path. Checked
    // before the repair below because there is nothing to repair: repairWav would open
    // every argument looking for a fixable WAV and find nothing.
    if (isMissingInputError(err)) throw errorWithKey('fileMissing', String(err))
    if (!isMalformedInputError(err)) throw err
    for (let i = 0; i < args.length; i++) {
      const repaired = await repairWav(args[i])
      if (!repaired) continue
      const retry = [...args]
      retry[i] = repaired
      try {
        return await niceDecode(file, retry, opts)
      } finally {
        await unlink(repaired).catch(() => {})
      }
    }
    throw err
  }
}) as typeof execFileAsync &
  ((file: string, args: string[], opts?: RunOpts) => ReturnType<typeof execFileAsync>)

// A stalled network mount (an SMB share that stops responding mid-read) makes an
// ffmpeg/ffprobe decode block forever. Without a bound, the analysisLimiter slot — and
// the renderer's quality-sweep slot awaiting it — never frees, so the whole "Analizar
// calidad" sweep freezes mid-run while CPU falls to idle. execFile's own timeout kills
// the child (SIGKILL) and rejects, so the hung file is dropped and the sweep moves on.
// Generous on purpose: a working decode of a long track over a slow-but-alive drive
// still finishes well under this, while a true stall is effectively infinite. Only the
// analysis reads carry it — conversions can legitimately run for minutes, so they keep
// their unbounded behavior.
export const ANALYSIS_TIMEOUT_MS = 120_000
