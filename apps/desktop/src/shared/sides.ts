import type { PlacedCut, SideCut } from './sideCuts'
import type { DeclickConfig, NormalizeConfig, Release, ReleaseTrack, TrimRange } from './types'

export type SideVolume = 'none' | 'each' | 'whole'

export interface SideSong {
  // The row's id. With no row in the list the song has left it: its piece still counts for the
  // peak of the side.
  trackId: string
  startSec: number
  endSec: number
  // Where it was cut, once a trim baked into its file has narrowed the two above.
  cutStartSec?: number
  cutEndSec?: number
  // The last repair and trim seen before a file carried them baked in.
  declick: DeclickConfig
  trim?: TrimRange
  // The volume it was last seen with when that is not the side's: the whole side picked for this
  // song alone, or any other. Once it leaves the list nothing else says whether it counts.
  ownVolume?: 'whole' | 'other'
}

// A stretch of the recording as the converted song will hold it, to measure its peak.
export interface SidePiece {
  startSec: number
  endSec: number
  declick: DeclickConfig
}

export interface SideRelease {
  release: Release
  side: ReleaseTrack[]
  others: ReleaseTrack[]
  cuts: SideCut[]
  entries: (ReleaseTrack | null)[]
}

export interface Side {
  recordingId: string
  collapsed: boolean
  cuts: PlacedCut[]
  release?: SideRelease
  declick: DeclickConfig
  volume: SideVolume
  // What "each song" uses, kept while the volume is set to something else.
  each: NormalizeConfig
  // In the order of the record.
  songs: SideSong[]
}
