import type { Side, SideRelease, SideSong } from '../../../shared/sides'
import type { SessionEdit } from '../../../shared/types'
import type { TrackItem } from '../types'
import { splitPosition } from './position'
import { piecePositions } from './sideRelease'
import type { Stretch } from './sideSplit'
import { ownDials } from './sides'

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
export function isDelivery({
  inputPath,
  outputPath,
  inputBaked,
  musicPersistentId,
}: TrackItem): boolean {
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

// A song split in turn is the recording of its own side, and no recording is ever retired.
export function filesToRetire(
  plan: RecutPiece[],
  side: Side,
  sides: Side[],
  tracks: TrackItem[],
): string[] {
  const ids = new Set(sides.map(({ recordingId }) => recordingId))
  const recordings = new Set(tracks.filter((t) => ids.has(t.id)).map((t) => t.inputPath))
  return retiredPaths(plan, side, tracks).filter((path) => !recordings.has(path))
}

// Whether the new cuts leave the songs just as they are.
export function sameSongs(plan: RecutPiece[], songs: SideSong[]): boolean {
  return (
    plan.length === songs.length &&
    plan.every((piece, i) => piece.kind !== 'write' && piece.trackId === songs[i].trackId)
  )
}

// The converted songs whose correction comes in as a new one, still to convert.
export function convertedAgain(plan: RecutPiece[], tracks: TrackItem[]): number {
  return plan.filter((piece) => {
    const from = piece.kind === 'write' && tracks.find((t) => t.id === piece.from)
    return from && isConverted(from)
  }).length
}

// One song per range, as a side has always had them. `idOf` names the row of a new piece.
export function recutSongs(
  side: Side,
  plan: RecutPiece[],
  ranges: Stretch[],
  tracks: TrackItem[],
  idOf: (at: number) => string,
): SideSong[] {
  return plan.map((piece, at): SideSong => {
    const range = ranges[at]
    if (piece.kind === 'keep')
      return side.songs.find((song) => song.trackId === piece.trackId) as SideSong
    // Several songs off the list can share an empty id, so the one meant is told by its place.
    if (piece.kind === 'gone')
      return side.songs
        .filter((song) => song.trackId === piece.trackId)
        .reduce((a, b) => (sharedMs(asCut(b), range) > sharedMs(asCut(a), range) ? b : a))
    const from = side.songs.find((song) => song.trackId === piece.from)
    const row = tracks.find((t) => t.id === piece.from)
    return {
      trackId: idOf(at),
      startSec: range.startSec,
      endSec: range.endSec,
      declick: (row && ownDialsOf(side, row).declick) ?? side.declick,
      ...(from?.ownVolume && { ownVolume: from.ownVolume }),
    }
  })
}

// The dials a song set for itself. The rest are the side's, which puts them on whoever has none.
export function ownDialsOf(
  side: Side,
  track: TrackItem,
): Pick<Partial<TrackItem>, 'normalize' | 'declick'> {
  const own = ownDials(side, track)
  const { normalize, declick } = track
  return {
    // Measured on the old piece, so its number is only a stand-in for the new one.
    ...(own.normalize &&
      normalize && {
        normalize: normalize.wholeSide ? { ...normalize, sideUnmeasured: true } : normalize,
      }),
    ...(own.declick && { declick }),
  }
}

// The row of a converted song only has a thumbnail of the art in its file. The mark of a picked
// cover does not say whether a release brought it, so then only the file has the right one.
const inFileOnly = ({ coverPath, coverUrl, embeddedCover }: TrackItem): boolean =>
  !coverPath && !!coverUrl && coverUrl === embeddedCover

export function artInFile(from: TrackItem): boolean {
  return inFileOnly(from) && (!!from.coverPicked || !from.appliedRelease?.cover?.wrote.url)
}

// What a song written again takes from the old one, with the whole art of its file when that is
// where it is (artInFile). Without it, the release's or none: never the thumbnail. Its trim, its cues and what its file carries
// are of other audio, and its dials go on the row apart (ownDialsOf).
export function inheritedEdit(from: TrackItem, fileArt?: string): SessionEdit {
  const { meta, coverPath, coverRemoved } = from
  const { matched, autoMatched, matchConfidence, matchProvider, appliedRelease } = from
  const inFile = inFileOnly(from)
  return {
    meta,
    coverUrl: inFile ? (fileArt ?? appliedRelease?.cover?.wrote.url) : from.coverUrl,
    coverPath,
    coverRemoved,
    coverPicked: inFile && !fileArt ? undefined : from.coverPicked,
    matched,
    autoMatched,
    matchConfidence,
    matchProvider,
    appliedRelease,
    handEdited: from.handEdited,
    outputName: from.outputName,
  }
}

// The place each song has on the record, as a release writes it on its tags.
export function songPlaces(count: number, release: SideRelease | undefined): string[] {
  const entries = Array.from({ length: count }, (_, i) => release?.entries[i] ?? undefined)
  const positions = piecePositions(entries, release?.side)
  return entries.map((entry, i) => entry?.position ?? positions[i])
}

// "01" is the 1 of a release whose numbers Settings pads. The letter of a vinyl side counts.
const plainNumber = (value: string): string =>
  value
    .trim()
    .toUpperCase()
    .replace(/(^|\D)0+(?=\d)/g, '$1')

// The number of a song that changed place. One edited by hand stays as it is, and so does a
// number that is not what the old place gave: it was typed, or never asked for.
export function movedNumber(
  { meta, appliedRelease, handEdited }: Pick<TrackItem, 'meta' | 'appliedRelease' | 'handEdited'>,
  was: string,
  now: string,
): Pick<TrackItem, 'meta' | 'appliedRelease'> | null {
  const old = splitPosition(was)
  const next = splitPosition(now)
  if (
    handEdited ||
    was === now ||
    plainNumber(meta.trackNumber) !== plainNumber(old.track) ||
    plainNumber(meta.discNumber ?? '') !== plainNumber(old.disc)
  )
    return null
  const padded = /^0\d+$/.test(meta.trackNumber) ? meta.trackNumber.length : 0
  const place = { trackNumber: next.track.padStart(padded, '0'), discNumber: next.disc }
  return {
    meta: { ...meta, ...place },
    // Or the next release would take the number for one the DJ typed.
    appliedRelease: appliedRelease && {
      ...appliedRelease,
      wrote: { ...appliedRelease.wrote, ...place },
      before: { trackNumber: '', discNumber: '', ...appliedRelease.before },
    },
  }
}

const NUMBERED = / \(\d+\)(\.[^.]+)$/

// Where each new piece is after an undo, by the path it was written at. A piece that is not here
// was removed. One that let its old file in is under its own name with a number, or under the
// hidden one it had while it was moved.
export function piecesLeft(paths: string[], notRemoved: string[]): Map<string, string> {
  const at = new Map<string, string>()
  const own = new Set(paths)
  for (const path of notRemoved) if (own.has(path)) at.set(path, path)
  const missing = paths.filter((path) => !at.has(path))
  for (const path of notRemoved) {
    if (own.has(path)) continue
    const plain = path.replace(NUMBERED, '$1')
    const hidden = path.replace(/([\\/])\.([^\\/]*)\.tmp-[0-9a-f]{8}(\.[^.]+)$/i, '$1$2$3')
    const from = missing.find((p) => p === plain || p === hidden)
    if (from) at.set(from, path)
  }
  return at
}

// The songs of a side whose recut was taken back. A song kept through it is as it is now, and
// one whose file could not come back leaves its place to the piece that took it.
export function undoneSongs(
  before: Side,
  after: Side,
  plan: RecutPiece[],
  isBack: (trackId: string) => boolean,
): SideSong[] {
  return before.songs.map((song) => {
    if (song.trackId === '') return song
    const same = after.songs.find((s) => s.trackId === song.trackId)
    if (same) return same
    if (isBack(song.trackId)) return song
    const at = plan.findIndex((piece) => piece.kind === 'write' && piece.from === song.trackId)
    return after.songs[at] ?? song
  })
}
