import { lstat, mkdir, rmdir, stat, statfs } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import log from 'electron-log/main'
import { errorWithKey } from '../shared/errorKeys'
import { forcedInputArgs } from '../shared/inputFormat'
import { sanitizeOutputName } from '../shared/outputName'
import { SIDE_LEVEL_STEP_SEC } from '../shared/sideCuts'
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
import { removeTemp, renameWithRetry } from './renameRetry'
import type { TmpManifest } from './tmpManifest'
import { pcmTimeoutMs } from './verifyPcm'

const LOSSLESS_FILE = /\.(wav|flac|aiff?)$/i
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
  if (pieces.length < 2) throw new Error('a side splits into two pieces or more')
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

function pieceNames(pieces: SplitPiece[]): string[] {
  const taken = new Set<string>()
  return pieces.map((piece, i) => {
    const base = flatName(piece.name) || String(i + 1)
    let name = base
    // Case folded on every system: the folder may sit on a share Windows or macOS reads.
    for (let n = 2; taken.has(busyPathKey(name, true)); n++) name = `${base} (${n})`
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

// Writes each piece of a recorded side as its own file, in a new folder beside the
// recording. The recording is only read. Either every piece is written or none stays.
export async function splitSide(
  input: string,
  pieces: SplitPiece[],
  signal?: AbortSignal,
  tmpFiles?: Pick<TmpManifest, 'track' | 'untrack'>,
): Promise<string[]> {
  const ext = extname(input).toLowerCase()
  if (!LOSSLESS_FILE.test(input)) throw new Error(`not a lossless recording: ${ext}`)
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
  const checked = checkedPieces(pieces, durationSec)
  const names = pieceNames(checked)
  // The recording is read and as much again written, both perhaps on the same slow share.
  const timeout = 2 * pcmTimeoutMs(size, durationSec)

  const stem = flatName(basename(input, extname(input))).replace(/[. ]+$/, '')
  const folder = await claimFolder(join(dirname(input), stem || '1'))
  const outputs = names.map((name) => join(folder, `${name}${ext}`))
  const temps = outputs.map((output) => convertTmpPath(output, ext))
  const landed: string[] = []
  try {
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
        ...checked.flatMap(({ startSec, endSec }, i) => [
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
    for (const [i, { startSec, endSec }] of checked.entries()) {
      const { samples = 0 } = await proveDecodable(
        temps[i],
        undefined,
        { timeout, signal },
        undefined,
        true,
      )
      const seconds = samples / Number(probe.sampleRate)
      const missingSec = endSec - startSec - seconds
      if (missingSec > SHORTFALL_SEC)
        // Checked while the short pieces still take their room: they are deleted right after.
        throw errorWithKey(
          (await outOfSpace(folder, (size * missingSec) / durationSec))
            ? 'diskFull'
            : 'convertedOutputTruncated',
          `${seconds.toFixed(2)}s of ${(endSec - startSec).toFixed(2)}s in ${basename(outputs[i])}`,
        )
    }
    for (const [i, output] of outputs.entries()) {
      signal?.throwIfAborted()
      // The folder is new but it is the user's: a file put there meanwhile is theirs, and a
      // rename would replace it.
      if (await lstat(output).catch(() => null)) throw new Error(`${output} already exists`)
      await renameWithRetry(temps[i], output)
      landed.push(output)
      tmpFiles?.untrack(temps[i])
    }
    return outputs
  } catch (err) {
    for (const file of landed)
      if (await removeTemp(file)) log.warn('splitSide could not delete a finished piece', file)
    for (const temp of temps) if (!(await removeTemp(temp))) tmpFiles?.untrack(temp)
    // Refused while anything is left inside, which is then not ours to delete.
    await rmdir(folder).catch(() => {})
    throw err
  }
}
