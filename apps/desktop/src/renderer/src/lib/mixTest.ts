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

// Beats counted along a grid (program ms of each beat), fractions included. The grid's
// first and last beats carry on outside it, so a place before or past the analysis still
// has a beat.
export function beatAt(beats: readonly number[], ms: number): number {
  let i = 0
  while (i < beats.length - 2 && beats[i + 1] <= ms) i++
  return i + (ms - beats[i]) / (beats[i + 1] - beats[i])
}

export function msAtBeat(beats: readonly number[], beat: number): number {
  const i = Math.min(Math.max(Math.floor(beat), 0), beats.length - 2)
  return beats[i] + (beat - i) * (beats[i + 1] - beats[i])
}

// The place nearest `ms` that is `phase` of the way into a beat: 0 is on the beat.
export function quantizeTo(beats: readonly number[], ms: number, phase: number): number {
  if (beats.length < 2) return ms
  return msAtBeat(beats, Math.round(beatAt(beats, ms) - phase) + phase)
}

export interface TempoSide {
  tempo: number
  bpm?: number
}

// The rate a deck plays at: its own pitch in %, or, synced, whatever brings its tempo to the
// one the master is heard at, so the master's slider carries it.
export function tempoRate(own: TempoSide, master: TempoSide | null): number {
  if (master && own.bpm && master.bpm) return (master.bpm * (1 + master.tempo / 100)) / own.bpm
  return 1 + own.tempo / 100
}

// Where a DJM's EQ cut bottoms out: deep enough that the band is gone under the other track.
const KILL_DB = 26

// A mixer knob (0..1, centre detent at 0.5) in dB: flat in the middle, the kill at full
// left, `topDb` at full right, linear in dB on each side as the knob is heard.
export function knobDb(value: number, topDb: number): number {
  return value >= 0.5 ? (value - 0.5) * 2 * topDb : -KILL_DB * (1 - value * 2)
}
