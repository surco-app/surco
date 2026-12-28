import { lstat, mkdir, readdir, rmdir, stat, statfs } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import { forcedInputArgs } from '../shared/inputFormat'
import { sanitizeOutputName } from '../shared/outputName'
import { isLosslessFile, SIDE_LEVEL_STEP_SEC } from '../shared/sideCuts'
import { trimFilter } from '../shared/trim'
import type { SplitPiece } from '../shared/types'
import { isAbortError } from './analysisCancel'
import { ffmpegPath } from './binaries'
import { busyPathKey } from './busyPaths'
import {
  convertTmpPath,
  deliveredDurationSec,
  firstErrorLine,
  type ProbeResult,
  probeAudio,
  proveDecodable,
  run,
} from './ffmpeg'
import { foldsCase } from './outputReservations'
import { removeTemp, renameWithRetry } from './renameRetry'
import type { SurcoTrash } from './surcoTrash'
import type { TmpManifest } from './tmpManifest'
import { pcmTimeoutMs } from './verifyPcm'

const MIN_PIECE_SEC = 1
// Float noise of a subtraction, so a piece of exactly one second passes.
const ROUNDING_SEC = 1e-6
// A piece may come out a FLAC block or two short of what was asked (a damaged frame in the
// recording); more than that is music missing.
const SHORTFALL_SEC = 0.1
// A full disk still counts a few free blocks no file can take.
const FULL_DISK_BYTES = 1024 * 1024

// The recording's own encoding, so every sample comes back as it was. Taken from the codec
// rather than from a bit depth: 8-bit and 64-bit float recordings report none.
function encoderArgs({ codecName, bitsPerRawSample }: ProbeResult, ext: string): string[] {
  if (ext === '.flac') {
    if (codecName !== 'flac') throw new Error(`not a lossless recording: ${codecName}`)
    // Asked for by name, or the encoder writes 24 bits; asked for on a 24-bit recording,
    // it writes 32.
    return bitsPerRawSample > 24
      ? ['-c:a', 'flac', '-bits_per_raw_sample', '32', '-strict', 'experimental']
      : ['-c:a', 'flac']
  }
  if (!codecName.startsWith('pcm_')) throw new Error(`not a lossless recording: ${codecName}`)
  // An AIFF can hold little-endian samples; written big-endian they are the same samples in
  // a plain AIFF.
  return ['-c:a', ext === '.wav' ? codecName : codecName.replace(/le$/, 'be')]
}

function checkedPieces(pieces: SplitPiece[], durationSec: number): SplitPiece[] {
  let from = 0
  return pieces.map(({ name, startSec, endSec: asked }) => {
    // The cuts come from levels measured in whole steps, the last of which can reach past
    // the end of the audio.
    if (!(asked <= durationSec + SIDE_LEVEL_STEP_SEC))
      throw new Error(`piece ends at ${asked} of ${durationSec} s`)
    const endSec = Math.min(asked, durationSec)
    if (!(startSec >= from)) throw new Error(`piece starts at ${startSec}, before ${from}`)
    if (!(endSec - startSec >= MIN_PIECE_SEC - ROUNDING_SEC))
      throw new Error(`piece from ${startSec} to ${endSec} is too short`)
    from = endSec
    return { name, startSec, endSec }
  })
}

// "/" separates folders for sanitizeOutputName; in a title it is one more character no
// file name can hold.
const flatName = (name: string): string => sanitizeOutputName(name.replaceAll('/', '-'))

function pieceNames(pieces: SplitPiece[], ext: string, inFolder: string[] = []): string[] {
  // Case folded on every system: the folder may sit on a share Windows or macOS reads.
  const taken = new Set(inFolder.map((name) => busyPathKey(name, true)))
  return pieces.map((piece, i) => {
    const base = flatName(piece.name) || String(i + 1)
    let name = `${base}${ext}`
    for (let n = 2; taken.has(busyPathKey(name, true)); n++) name = `${base} (${n})${ext}`
    taken.add(busyPathKey(name, true))
    return name
  })
}

// mkdir answers whether the folder is new and claims it in one step, so two runs at once
// never share one.
async function claimFolder(wanted: string): Promise<string> {
  for (let n = 1; ; n++) {
    const folder = n === 1 ? wanted : `${wanted} ${n}`
    try {
      await mkdir(folder)
      return folder
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

// Whether what a piece is short of would not fit where it was being written.
async function outOfSpace(folder: string, missingBytes: number): Promise<boolean> {
  const disk = await statfs(folder).catch(() => null)
  return disk !== null && disk.bavail * disk.bsize < Math.max(FULL_DISK_BYTES, missingBytes)
}

interface Recording {
  input: string
  ext: string
  size: number
  sampleRate: number
  durationSec: number
  encoder: string[]
  timeout: number
}

async function openRecording(input: string, signal?: AbortSignal): Promise<Recording> {
  const ext = extname(input).toLowerCase()
  if (!isLosslessFile(input)) throw new Error(`not a lossless recording: ${ext}`)
  const probe = await probeAudio(input)
  const encoder = encoderArgs(probe, ext)
  const { size } = await stat(input)
  // A FLAC written to a pipe has no length in its header. Counted to its last sample:
  // probeDuration stops where the last block starts, up to 104 ms short.
  const durationSec =
    probe.headerSeconds ??
    (await deliveredDurationSec(input, { signal, timeout: pcmTimeoutMs(size) }))
  signal?.throwIfAborted()
  if (durationSec === null) throw new Error('the recording has no readable length')
  // The recording is read and as much again written, both perhaps on the same slow share.
  const timeout = 2 * pcmTimeoutMs(size, durationSec)
  return { input, ext, size, sampleRate: Number(probe.sampleRate), durationSec, encoder, timeout }
}

function claimSideFolder(input: string): Promise<string> {
  const stem = flatName(basename(input, extname(input))).replace(/[. ]+$/, '')
  return claimFolder(join(dirname(input), stem || '1'))
}

type TmpFiles = Pick<TmpManifest, 'track' | 'untrack'>

// Fills one temporary per piece, each proven to hold all of its audio.
async function writePieces(
  { input, size, sampleRate, durationSec, encoder, timeout }: Recording,
  pieces: SplitPiece[],
  temps: string[],
  signal?: AbortSignal,
  tmpFiles?: TmpFiles,
): Promise<void> {
  for (const temp of temps) tmpFiles?.track(temp)
  // One pass with an output per piece: a long side on a NAS is read once.
  await run(
    ffmpegPath,
    [
      '-hide_banner',
      '-nostats',
      '-y',
      ...forcedInputArgs(input),
      '-i',
      input,
      ...pieces.flatMap(({ startSec, endSec }, i) => [
        '-map',
        '0:a:0',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-af',
        trimFilter({ startSec, endSec }) as string,
        ...encoder,
        '-fflags',
        '+bitexact',
        temps[i],
      ]),
    ],
    { maxBuffer: 1024 * 1024 * 32, timeout, signal },
  ).catch((err: unknown) => {
    if (isAbortError(err)) throw err
    const text = String((err as { stderr?: unknown }).stderr ?? '').trim()
    throw text ? new Error(firstErrorLine(text)) : err
  })
  // ffmpeg ends well on a recording that runs out before its header says, so the audio
  // of every piece is counted before any of them gets its name.
  for (const [i, { name, startSec, endSec }] of pieces.entries()) {
    const { samples = 0 } = await proveDecodable(
      temps[i],
      undefined,
      { timeout, signal },
      undefined,
      true,
    )
    const seconds = samples / sampleRate
    const missingSec = endSec - startSec - seconds
    if (missingSec > SHORTFALL_SEC)
      // Checked while the short pieces still take their room: they are deleted right after.
      throw errorWithKey(
        (await outOfSpace(dirname(temps[i]), (size * missingSec) / durationSec))
          ? 'diskFull'
          : 'recordingCutShort',
        `${seconds.toFixed(2)}s of ${(endSec - startSec).toFixed(2)}s in ${name}`,
      )
  }
}

// `landed` tells the caller what to take back if a later piece fails.
async function namePieces(
  temps: string[],
  outputs: string[],
  landed: string[],
  signal?: AbortSignal,
  tmpFiles?: TmpFiles,
): Promise<void> {
  for (const [i, output] of outputs.entries()) {
    signal?.throwIfAborted()
    // The folder is the user's: a file put there meanwhile is theirs, and a rename would
    // replace it.
    if (await lstat(output).catch(() => null)) throw new Error(`${output} already exists`)
    await renameWithRetry(temps[i], output)
    landed.push(output)
    tmpFiles?.untrack(temps[i])
  }
}

async function dropPieces(landed: string[], temps: string[], tmpFiles?: TmpFiles): Promise<void> {
  for (const file of landed)
    if (await removeTemp(file)) log.warn('splitSide could not delete a finished piece', file)
  for (const temp of temps) if (!(await removeTemp(temp))) tmpFiles?.untrack(temp)
}

// Writes each piece of a recorded side as its own file, in a new folder beside the
// recording. The recording is only read. Either every piece is written or none stays.
export async function splitSide(
  input: string,
  pieces: SplitPiece[],
  signal?: AbortSignal,
  tmpFiles?: TmpFiles,
): Promise<string[]> {
  if (pieces.length < 2) throw new Error('a side splits into two pieces or more')
  const recording = await openRecording(input, signal)
  const { ext, durationSec } = recording
  const checked = checkedPieces(pieces, durationSec)
  const folder = await claimSideFolder(input)
  const outputs = pieceNames(checked, ext).map((name) => join(folder, name))
  const temps = outputs.map((output) => convertTmpPath(output, ext))
  const landed: string[] = []
  try {
    await writePieces(recording, checked, temps, signal, tmpFiles)
    await namePieces(temps, outputs, landed, signal, tmpFiles)
    return outputs
  } catch (err) {
    await dropPieces(landed, temps, tmpFiles)
    // Refused while anything is left inside, which is then not ours to delete.
    await rmdir(folder).catch(() => {})
    throw err
  }
}

export interface ResplitDeps {
  trash: Pick<SurcoTrash, 'stash' | 'restore'>
  tmpFiles?: TmpFiles
}

const isFolder = (path: string): Promise<boolean> =>
  stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  )

// Writes only the pieces whose cuts moved, in the folder the side already has, and sets the
// files they stand in for aside in Backups. Until every new piece is written and proven the
// old files stay where they are, and whatever fails after that puts them back.
export async function resplitSide(
  input: string,
  pieces: SplitPiece[],
  retire: string[],
  folder: string | null,
  { trash, tmpFiles }: ResplitDeps,
  signal?: AbortSignal,
): Promise<{ paths: string[]; backups: string[] }> {
  const key = (path: string): string => busyPathKey(path, foldsCase())
  if (retire.some((path) => key(path) === key(input)))
    throw new Error('the recording is never retired')
  const recording = await openRecording(input, signal)
  const { ext, durationSec } = recording
  const checked = checkedPieces(pieces, durationSec)
  const home = folder !== null && (await isFolder(folder)) ? folder : null
  const target = home ?? (await claimSideFolder(input))
  const temps = pieceNames(checked, ext).map((name) => convertTmpPath(join(target, name), ext))
  const landed: string[] = []
  const backups: string[] = []
  try {
    // Every range that moved can belong to songs off the list: files to retire, none to write.
    if (checked.length > 0) await writePieces(recording, checked, temps, signal, tmpFiles)
    for (const path of retire) {
      signal?.throwIfAborted()
      // Only into free room: making some could throw out the files set aside a moment ago.
      const entry = await trash.stash(path, 'deleted', undefined, undefined, undefined, {
        evictsNothing: true,
      })
      if (entry) backups.push(entry.id)
    }
    // Named only now: a file set aside frees its name, and one Backups refused keeps it.
    const names = pieceNames(checked, ext, await readdir(target))
    const paths = names.map((name) => join(target, name))
    await namePieces(temps, paths, landed, signal, tmpFiles)
    signal?.throwIfAborted()
    return { paths, backups }
  } catch (err) {
    // The new pieces first: they may hold the names the old files go back to.
    await dropPieces(landed, temps, tmpFiles)
    for (const id of backups)
      await trash
        .restore(id)
        .catch((failure) => log.error('resplitSide could not put a file back', id, failure))
    if (!home) await rmdir(target).catch(() => {})
    throw err
  }
}

// Goes on past what it cannot do and answers with it: a piece no longer where it was written
// (or held by another program), and a copy Backups no longer has.
export async function undoResplit(
  paths: string[],
  backups: string[],
  { trash }: Pick<ResplitDeps, 'trash'>,
): Promise<{ notRemoved: string[]; notRestored: string[] }> {
  const notRemoved: string[] = []
  const notRestored: string[] = []
  // Before the old files come back to the same names, or Backups would take the new ones in.
  for (const path of paths) {
    const there = await lstat(path).catch(() => null)
    if ((await removeTemp(path)) || !there) notRemoved.push(path)
  }
  for (const id of backups)
    await trash.restore(id).catch((err) => {
      log.warn('undoResplit could not put a file back', id, err)
      notRestored.push(id)
    })
  // The folder a recut had to make goes with its pieces; one with anything in it is refused.
  for (const folder of new Set(paths.map((path) => dirname(path))))
    await rmdir(folder).catch(() => {})
  return { notRemoved, notRestored }
}
