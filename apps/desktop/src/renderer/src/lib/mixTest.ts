import { camelotOf } from '../../../shared/camelot'
import { BEATS_PER_BAR, findDrops } from '../../../shared/cueRules'
import { keysFit } from '../../../shared/mixable'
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

// Bars from `ms` to the next drop after it, along the deck's grid.
export function barsToDrop(
  beats: readonly number[],
  drops: readonly number[],
  ms: number,
): number | null {
  const next = drops.find((d) => d > ms)
  if (beats.length < 2 || next === undefined) return null
  return (beatAt(beats, next) - beatAt(beats, ms)) / BEATS_PER_BAR
}

export interface DropSide {
  beats: readonly number[]
  drops: readonly number[]
  ms: number
  // Track ms the deck plays per ms heard.
  rate: number
}

export type DropMeeting = { together: true; bars: number } | { together: false; beats: number }

// A beat either way is as close as two drops can be heard to land together, nudge and the
// grid's own rounding included; past it the DJ hears a flam and has to move B.
const TOGETHER_BEATS = 1

// Whether the two next drops land together at the tempos the decks play at, counted in
// A's beats as heard: `beats` is how late B lands, early when negative.
export function dropMeeting(a: DropSide, b: DropSide): DropMeeting | null {
  const dropA = a.drops.find((d) => d > a.ms)
  const dropB = b.drops.find((d) => d > b.ms)
  const bars = barsToDrop(a.beats, a.drops, a.ms)
  if (dropA === undefined || dropB === undefined || bars === null) return null
  const late = (dropB - b.ms) / b.rate - (dropA - a.ms) / a.rate
  const beatHeard = (msAtBeat(a.beats, beatAt(a.beats, a.ms) + 1) - a.ms) / a.rate
  const beats = late / beatHeard
  if (Math.abs(beats) <= TOGETHER_BEATS) return { together: true, bars: Math.ceil(bars - 1e-6) }
  return { together: false, beats }
}

// Where in the bar a deck is: the beat number of the last grid hit at or before ms.
export function barBeat(
  grid: readonly { ms: number; beat: number }[],
  ms: number,
): 1 | 2 | 3 | 4 | null {
  let lo = 0
  let hi = grid.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (grid[mid].ms <= ms) lo = mid + 1
    else hi = mid
  }
  return lo === 0 ? null : (grid[lo - 1].beat as 1 | 2 | 3 | 4)
}

export function keyHint(
  own: string | undefined,
  other: string | undefined,
): 'fits' | 'clashes' | null {
  if (camelotOf(own) === null || camelotOf(other) === null) return null
  return keysFit(own, other) ? 'fits' : 'clashes'
}

// The pitch, in %, B's slider would read to play at A's tempo.
export function bpmShift(bpm?: number, bpmA?: number): number | null {
  return bpm && bpmA ? (bpmA / bpm - 1) * 100 : null
}

// How far a CDJ's ±6 % range pitches B before it stops sounding like itself.
const NEAR_TEMPO = 0.06

// A row without a tempo cannot be ruled out, so it is kept.
export function bpmNear(bpm?: number, bpmA?: number): boolean {
  return !bpm || !bpmA || Math.abs(bpm / bpmA - 1) <= NEAR_TEMPO
}
