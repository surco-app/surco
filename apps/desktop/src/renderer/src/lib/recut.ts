import type { Side, SideSong } from '../../../shared/sides'
import type { TrackItem } from '../types'
import type { Stretch } from './sideSplit'

// What becomes of one range of the new cuts.
export type RecutPiece =
  | { kind: 'keep'; trackId: string }
  // `from` is the song whose tags and dials it takes.
  | { kind: 'write'; from?: string }
  // Its song had left the list, so nothing is written for it.
  | { kind: 'gone'; trackId: string }

const SAME_EDGE_SEC = 0.001

// A trim baked into the file narrows the song, but nobody moved its cuts.
function asCut(song: SideSong): Stretch {
  return {
    startSec: song.cutStartSec ?? song.startSec,
    endSec: song.cutEndSec ?? song.endSec,
  }
}

const sameEdge = (a: number, b: number): boolean => Math.abs(a - b) <= SAME_EDGE_SEC

// In whole milliseconds, as the cuts are placed: the noise of a subtraction would break a tie.
const lengthMs = ({ startSec, endSec }: Stretch): number => Math.round((endSec - startSec) * 1000)

function sharedMs(a: Stretch, b: Stretch): number {
  return lengthMs({
    startSec: Math.max(a.startSec, b.startSec),
    endSec: Math.min(a.endSec, b.endSec),
  })
}

// One answer per range, in the order of the ranges. The songs and the ranges that share the
// most audio pair first, each of them once. The songs in the list choose before those taken off
// it: one of those covering more of a range must not cost the DJ a song still there.
export function planRecut(
  songs: SideSong[],
  ranges: Stretch[],
  present: ReadonlySet<string>,
): RecutPiece[] {
  const pairs = songs.flatMap(({ trackId }, song) => {
    const old = asCut(songs[song])
    const listed = present.has(trackId)
    return ranges.flatMap((range, at) => {
      const shared = sharedMs(old, range)
      // A song off the list only claims the range that is still mostly that song.
      if (shared <= (listed ? 0 : lengthMs(old) / 2)) return []
      const same = sameEdge(old.startSec, range.startSec) && sameEdge(old.endSec, range.endSec)
      return { song, at, trackId, listed, shared, same, long: lengthMs(old), wide: lengthMs(range) }
    })
  })
  pairs.sort(
    (a, b) =>
      Number(b.listed) - Number(a.listed) ||
      b.shared - a.shared ||
      b.long - a.long ||
      b.wide - a.wide ||
      a.song - b.song ||
      a.at - b.at,
  )
  const plan = ranges.map((): RecutPiece => ({ kind: 'write' }))
  const placed = new Set<number>()
  const filled = new Set<number>()
  for (const { song, at, trackId, listed, same } of pairs) {
    if (placed.has(song) || filled.has(at)) continue
    placed.add(song)
    filled.add(at)
    if (!listed) plan[at] = { kind: 'gone', trackId }
    else plan[at] = same ? { kind: 'keep', trackId } : { kind: 'write', from: trackId }
  }
  return plan
}

// Its file is what the DJ has in Music or in a program, no longer a piece only Surco knows.
function isDelivery({ inputPath, outputPath, inputBaked, musicPersistentId }: TrackItem): boolean {
  return !!inputBaked || !!musicPersistentId || inputPath === outputPath
}

export function isConverted(track: TrackItem): boolean {
  return !!track.outputPath || isDelivery(track)
}

export function retiredPaths(plan: RecutPiece[], side: Side, tracks: TrackItem[]): string[] {
  const kept = new Set(plan.flatMap((piece) => (piece.kind === 'keep' ? [piece.trackId] : [])))
  const replaced = side.songs.filter(({ trackId }) => !kept.has(trackId))
  return replaced.flatMap(({ trackId }) => {
    const track = tracks.find((t) => t.id === trackId)
    return track && !isDelivery(track) ? [track.inputPath] : []
  })
}
