import type { PlacedCut, SideCut } from './sideCuts'
import type { DeclickConfig, NormalizeConfig, Release, ReleaseTrack, TrimRange } from './types'

export type SideVolume = 'none' | 'each' | 'whole'

export interface SideSong {
  // The row's id. With no row in the list the song has left it: its piece still counts for the
  // peak of the side.
  trackId: string
  startSec: number
  endSec: number
  // The last repair and trim seen before a file carried them baked in.
  declick: DeclickConfig
  trim?: TrimRange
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
