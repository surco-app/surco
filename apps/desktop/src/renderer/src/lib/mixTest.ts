import { findDrops } from '../../../shared/cueRules'
import type { TrackCueRow } from '../../../shared/types'

const MEMORY = 0

export function dropsOf(cues: readonly TrackCueRow[]): number[] {
  const memory = cues.filter((c) => c.kind === MEMORY).map((c) => c.ms)
  const hot = cues.filter((c) => c.kind !== MEMORY).map((c) => c.ms)
  return findDrops(memory, hot)
}

export interface MixSide {
  dropMs: number
  bpm?: number
  leadMs: number
}

export interface MixPlan {
  startA: number
  startB: number
  rate: number
}

export function mixPlan(a: MixSide, b: MixSide, bars: number): MixPlan {
  const rate = a.bpm && b.bpm ? a.bpm / b.bpm : 1
  const dropA = Math.max(0, a.dropMs - a.leadMs) / 1000
  const dropB = Math.max(0, b.dropMs - b.leadMs) / 1000
  const asked = a.bpm ? (bars * 4 * 60) / a.bpm : 0
  const runUp = Math.min(asked, dropA, dropB / rate)
  return { startA: dropA - runUp, startB: dropB - runUp * rate, rate }
}

// Where the candidate has to be for the editor track's position, so the drops stay on
// the same beat however the two were started.
export function candidateAt(plan: MixPlan, aTime: number): number {
  return Math.max(0, plan.startB + (aTime - plan.startA) * plan.rate)
}
