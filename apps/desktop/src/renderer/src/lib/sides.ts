import { sameDeclick } from '../../../shared/declick'
import type { PlacedCut } from '../../../shared/sideCuts'
import type { Side, SideRelease, SideSong } from '../../../shared/sides'
import type { DeclickConfig, NormalizeConfig, Settings, TrimRange } from '../../../shared/types'
import type { TrackItem } from '../types'
import { sameNormalize } from './dirty'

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
    each: none ? { mode: 'peak', peakDb: -1, targetLufs, truePeakDb } : normalize,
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

export function presentSongs(side: Side, tracks: TrackItem[]): TrackItem[] {
  return side.songs.flatMap((song) => tracks.find((t) => t.id === song.trackId) ?? [])
}

export function sideDial({ volume, each, declick }: Side): {
  normalize: NormalizeConfig
  declick: DeclickConfig
} {
  if (volume === 'each') return { normalize: each, declick }
  if (volume === 'none') return { normalize: { ...each, mode: 'none' }, declick }
  const { targetLufs, truePeakDb } = each
  return {
    normalize: { mode: 'peak', peakDb: -1, targetLufs, truePeakDb, wholeSide: true },
    declick,
  }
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
    if (own.normalize && own.declick) return []
    const patch = {
      ...(!own.normalize && { normalize: dial.normalize }),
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

// A file with its filters baked in no longer says what was asked of the recording's piece, so the
// last values seen before that stay.
function syncSong(song: SideSong, track: TrackItem | undefined): SideSong {
  // Until its file is read, a reopened row has neither its trim nor what the file carries.
  if (!track || track.loadingMeta || track.inputBaked) return song
  const declick = track.declick ?? song.declick
  if (sameDeclick(declick, song.declick) && sameTrim(track.trim, song.trim)) return song
  return { ...song, declick, trim: track.trim }
}

export function syncSongs(sides: Side[], tracks: TrackItem[]): Side[] {
  if (sides.length === 0) return sides
  // Runs on every change of the list, so one walk serves every song.
  const ids = new Set(sides.flatMap((side) => side.songs.map((song) => song.trackId)))
  const rows = new Map<string, TrackItem>()
  for (const track of tracks) if (ids.has(track.id)) rows.set(track.id, track)
  let changed = false
  const synced = sides.map((side) => {
    const songs = side.songs.map((song) => syncSong(song, rows.get(song.trackId)))
    if (songs.every((song, i) => song === side.songs[i])) return side
    changed = true
    return { ...side, songs }
  })
  return changed ? synced : sides
}
