import { sameDeclick } from '../../../shared/declick'
import type { PlacedCut } from '../../../shared/sideCuts'
import type { Side, SidePiece, SideRelease, SideSong } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig, Settings, TrimRange } from '../../../shared/types'
import type { TrackItem } from '../types'
import { sameNormalize } from './dirty'

const NO_RECORDINGS: ReadonlySet<string> = new Set()

interface SidePatch {
  id: string
  patch: Partial<TrackItem>
}

export function newSide(
  recording: TrackItem,
  songs: Pick<SideSong, 'trackId' | 'startSec' | 'endSec'>[],
  cuts: PlacedCut[],
  release: SideRelease | undefined,
  defaults: Pick<Settings, 'normalize' | 'declick'>,
): Side {
  const normalize = recording.normalize ?? defaults.normalize
  const declick = recording.declick ?? defaults.declick
  const { targetLufs, truePeakDb } = normalize
  const none = normalize.mode === 'none'
  return {
    recordingId: recording.id,
    collapsed: false,
    cuts,
    release,
    declick,
    volume: none ? 'none' : 'each',
    each: none ? { mode: 'peak', peakDb: -1, targetLufs, truePeakDb } : handVolume(normalize),
    songs: songs.map((song) => ({ ...song, declick })),
  }
}

export function withSide(sides: Side[], side: Side): Side[] {
  const at = sides.findIndex((s) => s.recordingId === side.recordingId)
  return at < 0 ? [...sides, side] : sides.with(at, side)
}

export function withRowRenamed(sides: Side[], from: string, to: string): Side[] {
  if (!sideOfRecording(sides, from) && !sideOfSong(sides, from)) return sides
  const renamed = (id: string): string => (id === from ? to : id)
  return sides.map((side) => ({
    ...side,
    recordingId: renamed(side.recordingId),
    songs: side.songs.map((song) => ({ ...song, trackId: renamed(song.trackId) })),
  }))
}

export function sideOfRecording(sides: Side[], id: string): Side | undefined {
  return sides.find((side) => side.recordingId === id)
}

export function sideOfSong(sides: Side[], id: string): Side | undefined {
  return sides.find((side) => side.songs.some((song) => song.trackId === id))
}

// The rows the sides name: each recording and its songs. Any of them can have left the list.
export function sideIds(sides: Side[]): string[] {
  return sides.flatMap((side) => [
    side.recordingId,
    ...side.songs.flatMap(({ trackId }) => trackId || []),
  ])
}

export function presentSongs(side: Side, tracks: TrackItem[]): TrackItem[] {
  return side.songs.flatMap((song) => tracks.find((t) => t.id === song.trackId) ?? [])
}

interface PresentSide {
  side: Side
  recording: TrackItem
  songs: TrackItem[]
}

export function presentSides(sides: Side[], scope: TrackItem[]): PresentSide[] {
  const wanted = new Set(sideIds(sides))
  const rowOf = new Map<string, TrackItem>()
  for (const t of scope) if (wanted.has(t.id)) rowOf.set(t.id, t)
  const present = sides.flatMap((side): PresentSide[] => {
    const recording = rowOf.get(side.recordingId)
    const songs = side.songs.flatMap(({ trackId }) => rowOf.get(trackId) ?? [])
    return recording && songs.length > 0 ? [{ side, recording, songs }] : []
  })
  // The list nests one level, so a song that was split in turn stands as a side of its own.
  const heads = new Set(present.map(({ recording }) => recording.id))
  return present.flatMap((s) => {
    const songs = s.songs.filter((song) => !heads.has(song.id))
    return songs.length > 0 ? [{ ...s, songs }] : []
  })
}

// By id, so a list can be asked row by row without going over the sides again.
export function recordingIds(sides: Side[], tracks: TrackItem[]): ReadonlySet<string> {
  if (sides.length === 0) return NO_RECORDINGS
  return new Set(presentSides(sides, tracks).map(({ recording }) => recording.id))
}

// A recording whose songs have all left stands for itself again, so it stays.
export function withoutRecordings(tracks: TrackItem[], sides: Side[]): TrackItem[] {
  const recordings = recordingIds(sides, tracks)
  return recordings.size === 0 ? tracks : tracks.filter((t) => !recordings.has(t.id))
}

function withSidesAs(
  picked: TrackItem[],
  sides: Side[],
  tracks: TrackItem[],
  rowsOf: (side: PresentSide) => TrackItem[],
): TrackItem[] {
  if (sides.length === 0) return picked
  const present = new Map(presentSides(sides, tracks).map((s) => [s.recording.id, s]))
  if (!picked.some((t) => present.has(t.id))) return picked
  const taken = new Map<string, TrackItem>()
  for (const track of picked) {
    const side = present.get(track.id)
    for (const row of side ? rowsOf(side) : [track]) taken.set(row.id, row)
  }
  return [...taken.values()]
}

export function convertTargets(
  picked: TrackItem[],
  sides: Side[],
  tracks: TrackItem[],
): TrackItem[] {
  return withSidesAs(picked, sides, tracks, ({ songs }) => songs)
}

export function removalTargets(
  picked: TrackItem[],
  sides: Side[],
  tracks: TrackItem[],
): TrackItem[] {
  return withSidesAs(picked, sides, tracks, ({ recording, songs }) => [recording, ...songs])
}

export function emptiedRecordings(
  leaving: TrackItem[],
  sides: Side[],
  tracks: TrackItem[],
): TrackItem[] {
  if (sides.length === 0) return []
  const gone = new Set(leaving.map((t) => t.id))
  const present = presentSides(sides, tracks)
  const emptied: TrackItem[] = []
  // A song split in turn leaves as the recording of its own side, which can then leave the side
  // it came from with nothing.
  let found: TrackItem[]
  do {
    found = present.flatMap(({ side, recording }) =>
      !gone.has(recording.id) && presentSongs(side, tracks).every((song) => gone.has(song.id))
        ? [recording]
        : [],
    )
    for (const recording of found) gone.add(recording.id)
    emptied.push(...found)
  } while (found.length > 0)
  return emptied
}

const SIDE_PEAK_DB = -1

// Its number is only a stand-in until the side is measured (wholeSideDials).
export function wholeSideVolume({ targetLufs, truePeakDb }: NormalizeConfig): NormalizeConfig {
  return {
    mode: 'peak',
    peakDb: SIDE_PEAK_DB,
    targetLufs,
    truePeakDb,
    wholeSide: true,
    sideUnmeasured: true,
  }
}

// What an edit by hand starts from: with the mark of the whole side still on, the next change of
// the side would write over what the DJ picked.
export function handVolume({
  wholeSide: _,
  sideUnmeasured: __,
  ...volume
}: NormalizeConfig): NormalizeConfig {
  return volume
}

export function sideDial({ volume, each, declick }: Side): {
  normalize: NormalizeConfig
  declick: DeclickConfig
} {
  if (volume === 'each') return { normalize: each, declick }
  if (volume === 'none') return { normalize: { ...each, mode: 'none' }, declick }
  return { normalize: wholeSideVolume(each), declick }
}

// A dial already on a song is one the DJ chose there, before its side was made.
export function stampAll(side: Side, tracks: TrackItem[]): SidePatch[] {
  const dial = sideDial(side)
  return presentSongs(side, tracks).flatMap(({ id, normalize, declick }) => {
    if (normalize && declick) return []
    const patch = {
      ...(!normalize && { normalize: dial.normalize }),
      ...(!declick && { declick: dial.declick }),
    }
    return { id, patch }
  })
}

export function restamp(before: Side, after: Side, tracks: TrackItem[]): SidePatch[] {
  const dial = sideDial(after)
  return presentSongs(after, tracks).flatMap((track) => {
    const own = ownDials(before, track)
    // The stand-in would take the place of the target already measured for it.
    const keepsLevel = own.normalize || (dial.normalize.wholeSide && track.normalize?.wholeSide)
    if (keepsLevel && own.declick) return []
    const patch = {
      ...(!keepsLevel && { normalize: dial.normalize }),
      ...(!own.declick && { declick: dial.declick }),
    }
    return { id: track.id, patch }
  })
}

// The peak of a whole side is measured song by song, so its number does not tell two dials apart.
function ownNormalize(side: NormalizeConfig, track: NormalizeConfig): boolean {
  if (side.wholeSide || track.wholeSide) return side.wholeSide !== track.wholeSide
  return !sameNormalize(side, track)
}

// Nothing records that a dial is a song's own: it is one for as long as it differs from the side's.
export function ownDials(side: Side, track: TrackItem): { normalize: boolean; declick: boolean } {
  const dial = sideDial(side)
  return {
    normalize: !!track.normalize && ownNormalize(dial.normalize, track.normalize),
    declick: !!track.declick && !sameDeclick(dial.declick, track.declick),
  }
}

function sameTrim(a: TrimRange | undefined, b: TrimRange | undefined): boolean {
  return a?.startSec === b?.startSec && a?.endSec === b?.endSec
}

function ownVolumeOf(side: Side, track: TrackItem): SideSong['ownVolume'] {
  if (!ownDials(side, track).normalize) return undefined
  return track.normalize?.wholeSide ? 'whole' : 'other'
}

// A file with its repair baked in no longer says what was asked of the recording's piece, so the
// last one seen before that stays. A cut baked in moves the piece itself (withBakedTrim).
function syncSong(side: Side, song: SideSong, track: TrackItem | undefined): SideSong {
  // Until its file is read, a reopened row has neither its trim nor what the file carries.
  if (!track || track.loadingMeta) return song
  const { inputBaked } = track
  const repaired = inputBaked?.clicks || inputBaked?.noise
  const declick = (!repaired && track.declick) || song.declick
  const { trim } = track
  const ownVolume = ownVolumeOf(side, track)
  if (
    sameDeclick(declick, song.declick) &&
    sameTrim(trim, song.trim) &&
    ownVolume === song.ownVolume
  )
    return song
  return { ...song, declick, trim, ownVolume }
}

export function syncSongs(sides: Side[], tracks: TrackItem[]): Side[] {
  if (sides.length === 0) return sides
  // Runs on every change of the list, so one walk serves every song.
  const ids = new Set(sideIds(sides))
  const rows = new Map<string, TrackItem>()
  for (const track of tracks) if (ids.has(track.id)) rows.set(track.id, track)
  let changed = false
  const synced = sides.map((side) => {
    const songs = side.songs.map((song) => syncSong(side, song, rows.get(song.trackId)))
    if (songs.every((song, i) => song === side.songs[i])) return side
    changed = true
    return { ...side, songs }
  })
  return changed ? synced : sides
}

function cutPiece({ startSec, endSec, trim }: SideSong): Pick<SideSong, 'startSec' | 'endSec'> {
  return {
    startSec: startSec + (trim?.startSec ?? 0),
    endSec: Math.min(endSec, startSec + (trim?.endSec ?? Number.POSITIVE_INFINITY)),
  }
}

// The song's file starts at this cut from now on, and any trim to come counts from there.
export function withBakedTrim(sides: Side[], id: string, trim: TrimRange): Side[] {
  if (!sideOfSong(sides, id)) return sides
  return sides.map((side) => ({
    ...side,
    songs: side.songs.map((song) =>
      song.trackId === id
        ? {
            ...song,
            ...cutPiece({ ...song, trim }),
            cutStartSec: song.cutStartSec ?? song.startSec,
            cutEndSec: song.cutEndSec ?? song.endSec,
            trim: undefined,
          }
        : song,
    ),
  }))
}

// Measured on the recording: a song's own file may be levelled already, or gone.
export function sidePieces(side: Side): SidePiece[] {
  return side.songs.map((song) => ({ ...cutPiece(song), declick: song.declick }))
}

export function usesWholeSide({ volume, songs }: Side): boolean[] {
  return songs.map(({ ownVolume }) => (ownVolume ? ownVolume === 'whole' : volume === 'whole'))
}

// The one gain that takes the loudest of the songs that use it to the ceiling. Null when every
// one of them is silent.
export function wholeSideGain(peaks: (number | null)[], uses: boolean[]): number | null {
  const heard = peaks.flatMap((peak, i) => (uses[i] && peak !== null ? [peak] : []))
  return heard.length === 0 ? null : SIDE_PEAK_DB - Math.max(...heard)
}

// To hundredths, so the same gain always reads as the same target and a converted song is not
// pending over a rounding.
export function wholeSideTargets(peaks: (number | null)[], uses: boolean[]): (number | null)[] {
  const heard = peaks.map((peak, i) => (uses[i] ? peak : null))
  const gain = wholeSideGain(peaks, uses) ?? 0
  return heard.map((peak) => (peak === null ? null : Number((peak + gain).toFixed(2))))
}

// The dial of each song that goes by the whole side, and none for the rest. A silent song keeps
// the mark, so it goes on following the side.
export function wholeSideDials(
  side: Side,
  peaks: (number | null)[],
): (NormalizeConfig | undefined)[] {
  const uses = usesWholeSide(side)
  const { sideUnmeasured: _, ...dial } = wholeSideVolume(side.each)
  return wholeSideTargets(peaks, uses).map((peakDb, i) => {
    if (!uses[i]) return undefined
    return peakDb === null ? { ...dial, mode: 'none' } : { ...dial, peakDb }
  })
}
