import type { FlowPhrase } from '../cueFlows'

export interface DropInput {
  grid: { ms: number; beat: number }[]
  phrases: FlowPhrase[]
  words: Uint16Array
}

export interface DropProposal {
  ms: number
  sure: boolean
  // Bars of weak bass heard before the drop. Left out by an engine that never listens for the
  // bass, so the editor never says there was no break when nobody looked.
  quietBars?: number
}

export interface DropPicking {
  threshold: number
  spacingBars: number
  maxDrops: number
}

export type TreeNode =
  | [feature: number, threshold: number, left: number, right: number]
  | [value: number]

export interface DropTaste {
  trees: TreeNode[][]
  picking: DropPicking
}

export type TasteOutcome = 'accepted' | 'corrected' | 'manual'

export interface TasteTrack {
  key: string
  candidates: { bar: number; features: number[] }[]
  drops: number[]
  outcome?: TasteOutcome
  // When an edit was saved and when rekordbox last changed the track's cues: a DJ who moves
  // drops in rekordbox after editing them in Surco means the newer ones.
  savedAt?: string
  changedAt?: string
  // The track an edit was saved on, so saving it later without drops takes the lesson back
  // without reading the track again. Edits from before it was kept cannot be told this way.
  track?: string
}

export interface TasteRates {
  found: number
  right: number
}

export interface TasteCheck {
  tracks: number
  checked: number
  before: TasteRates
  after: TasteRates
}

export interface TunedTaste {
  taste: DropTaste | null
  check: TasteCheck
}
