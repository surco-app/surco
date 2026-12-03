import type { DjProgram } from './djProgram'
import type { ReplaceShift } from './replaceShift'

export const TO_REVIEW_ID = 'surco:to-review'

export interface ReplacedEntry {
  newPath: string
  oldPath: string
  // Where the new file was before a later conversion moved it (see followReplaced): a
  // program whose repoint waits in its queue still shows one of these.
  formerPaths?: string[]
  replacedAt: number
  shift: ReplaceShift
  pending: DjProgram[]
}

// A track Surco marked with the DJ's cue flow on its own: no old file, so no shift to show
// and nothing to match but where the track is now and where a later conversion moved it from.
export interface MarkedEntry {
  newPath: string
  marked: true
  formerPaths?: string[]
  replacedAt: number
  pending: DjProgram[]
}

export type ToReviewEntry = ReplacedEntry | MarkedEntry

export const isMarked = (e: ToReviewEntry): e is MarkedEntry => 'marked' in e
