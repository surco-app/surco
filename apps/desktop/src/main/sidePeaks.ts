import { basename } from 'node:path'
import { declickCacheSuffix, declickFilter } from '../shared/declick'
import type { SidePiece } from '../shared/sides'
import { trimFilter } from '../shared/trim'
import { activity } from './activity'
import { cachedAnalysis } from './analysisCache'
import { ffmpegPath } from './binaries'
import { run } from './ffmpeg'
import { parsePeakLevel, peakLevelArgs } from './normalize'

const NAMESPACE = 'side-peak-v1'

async function measurePiece(
  input: string,
  { startSec, endSec, declick }: SidePiece,
  signal?: AbortSignal,
): Promise<number | null> {
  // Jumped to rather than read up to: the last song of a side on a NAS would read all of it. The
  // jump stops short of the start, so the piece keeps the fade its file was cut with.
  const from = Math.max(0, Math.ceil(startSec) - 1)
  // The order the conversion runs them in (normalizeFilter), or the target would miss.
  const prefilter = [
    trimFilter({ startSec: startSec - from, endSec: endSec - from }),
    declickFilter(declick),
  ]
    .filter(Boolean)
    .join(',')
  const args = peakLevelArgs(input, prefilter)
  args.splice(args.indexOf('-i'), 0, '-ss', String(from))
  const { stderr } = await run(ffmpegPath, args, { maxBuffer: 1024 * 1024 * 16, signal })
  const peak = parsePeakLevel(stderr)
  // ffmpeg ends well over a stretch with no audio in it, which is not a silent one.
  if (peak === null && !/Peak level dB:\s*-inf/.test(stderr))
    throw new Error(`no peak from ${startSec} to ${endSec} s`)
  return peak
}

// The peak of each piece of a recorded side in dBFS, null for a silent one. One that cannot be
// measured fails them all: the gain they share hangs on every one.
export async function sidePeaks(
  input: string,
  pieces: SidePiece[],
  signal?: AbortSignal,
): Promise<(number | null)[]> {
  const peaks: (number | null)[] = []
  for (const piece of pieces) {
    const { startSec, endSec, declick } = piece
    const { peakDb } = await cachedAnalysis(
      `${NAMESPACE} ${startSec} ${endSec}${declickCacheSuffix(declick)}`,
      input,
      async () => ({
        peakDb: await activity.track(
          'analyze',
          'activity.probeLoudness',
          () => measurePiece(input, piece, signal),
          { group: input, groupLabel: basename(input) },
        ),
      }),
    )
    peaks.push(peakDb)
  }
  return peaks
}
