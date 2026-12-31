import { declickFilter } from '../shared/declick'
import { forcedInputArgs } from '../shared/inputFormat'
import type { DeclickConfig } from '../shared/types'

// The repaired track, rendered whole, for the A/B against the original. Whole and not
// an excerpt because the point of the preview is to judge the repair *at the clicks* —
// which sit wherever the stylus hit dust, not in a fixed 20 s window — and because the
// marks over the wave invite a jump to any of them.
//
// This deliberately replaces the old "hear what gets removed" render (the repaired
// signal phase-inverted over the source, leaving only what was taken out). That answers
// an engineer's question, not the user's: it proves the filter did *something*, while
// its real failure mode — a repair that eats the attack of a snare — sounds like just
// another click in the removed signal and slips through unnoticed. In the A/B you hear
// it instantly.
export function declickRepairedArgs(
  input: string,
  output: string,
  mode: DeclickConfig,
  piece?: DeclickPiece,
): string[] | null {
  const filter = declickFilter(mode)
  if (!filter) return null
  // -progress pipe:1 machine-parses the render's position on stdout (the render is
  // slow enough to need a bar); -nostats drops the human stderr chatter it replaces.
  return [
    '-hide_banner',
    '-nostats',
    '-progress',
    'pipe:1',
    '-y',
    ...forcedInputArgs(input),
    '-i',
    input,
    '-af',
    piece ? pieceFilter(filter, piece) : filter,
    '-c:a',
    'pcm_s16le',
    output,
  ]
}

// One stretch of the track to repair on its own, in samples: what is kept, and the wider
// stretch that is read. A null end is the end of the file, whatever length the probe gave.
export interface DeclickPiece {
  from: number
  to: number | null
  readFrom: number
  readTo: number | null
}

// Shorter than this, a piece costs more in starting ffmpeg than it saves.
const MIN_PIECE_SEC = 10
// Repair windows read around a piece, so its edges are repaired knowing what is beside them.
const MARGIN_HOPS = 16

// Cuts the track where adeclick itself steps from one window to the next (55 ms windows, a
// quarter of one at a time, both in whole samples), so the pieces joined are the render of
// the whole track to the last bit. Cut anywhere else, almost every sample comes out different.
// null when it has to be rendered in one go: a short track, or any noise reduction, which
// follows the noise from the start of the track to its end.
export function declickPieces(
  durationSec: number,
  sampleRate: number,
  { mode, noise }: DeclickConfig,
  most: number,
): DeclickPiece[] | null {
  if (mode === 'off' || noise !== 'off') return null
  const count = Math.min(most, Math.floor(durationSec / MIN_PIECE_SEC))
  if (!(count > 1 && sampleRate > 0)) return null
  const hop = Math.floor(Math.floor((sampleRate * 55) / 1000) / 4)
  const size = Math.ceil((durationSec * sampleRate) / count / hop) * hop
  const margin = MARGIN_HOPS * hop
  return Array.from({ length: count }, (_, i) => {
    const from = i * size
    const to = i === count - 1 ? null : from + size
    return {
      from,
      to,
      readFrom: Math.max(0, from - margin),
      readTo: to === null ? null : to + margin,
    }
  })
}

// Cut by decoded sample and not with -ss, which on an MP3 or an M4A lands near the point
// asked for and not on it.
function pieceFilter(filter: string, { from, to, readFrom, readTo }: DeclickPiece): string {
  const cut = (start: number, end: number | null): string =>
    `atrim=start_sample=${start}${end === null ? '' : `:end_sample=${end}`},asetpts=PTS-STARTPTS`
  return [
    cut(readFrom, readTo),
    filter,
    cut(from - readFrom, to === null ? null : to - readFrom),
  ].join(',')
}

export function joinPiecesArgs(pieces: string[], output: string): string[] {
  return [
    '-hide_banner',
    '-nostats',
    '-y',
    ...pieces.flatMap((path) => ['-i', path]),
    '-filter_complex',
    `concat=n=${pieces.length}:v=0:a=1`,
    '-c:a',
    'pcm_s16le',
    output,
  ]
}

// The render's position, off `-progress pipe:1`: out_time_us is microseconds of output
// written. Last value wins — the stream appends a block per update. null when no block
// has landed yet, which the caller must keep distinct from a genuine zero.
export function parseProgressSeconds(stdout: string): number | null {
  let last: number | null = null
  for (const m of stdout.matchAll(/out_time_us=(\d+)/g)) last = Number(m[1]) / 1_000_000
  return last
}

// Reads the "Detected clicks in N of M samples" line adeclick prints at
// end of stream. Summed rather than first-match so a filtergraph that ever splits
// into several adeclick instances still reports one total. null means the line
// never appeared (the filter didn't run), which the caller must keep distinct
// from a genuine "ran and repaired 0".
export function parseDeclickedSamples(stderr: string): number | null {
  let total = 0
  let found = false
  for (const m of stderr.matchAll(/Detected clicks in (\d+) of \d+ samples/g)) {
    total += Number(m[1])
    found = true
  }
  return found ? total : null
}
