import { describe, expect, it } from 'vitest'
import type { TrackCueRow } from '../../../shared/types'
import { candidateAt, dropsOf, mixPlan } from './mixTest'

const cue = (ms: number, kind: number): TrackCueRow => ({ id: `${ms}-${kind}`, ms, kind, color: null })

describe('dropsOf', () => {
  // A DJ marks the drop as a CALL alone; a CALL sitting on a hot cue is the hot cue's own
  // memory point, a place to start from, not where the track breaks.
  it('takes the CALLs that no hot cue sits on, in order', () => {
    expect(dropsOf([cue(1000, 0), cue(1000, 1), cue(60000, 0), cue(30000, 0)])).toEqual([
      30000, 60000,
    ])
  })

  it('has nothing to align when the track has no CALL of its own', () => {
    expect(dropsOf([cue(1000, 0), cue(1000, 1)])).toEqual([])
  })
})

describe('candidateAt', () => {
  // A candidate swapped in mid-run has to land where it would be had it started with the
  // editor track, or the two no longer break together.
  it('places the candidate on the editor track beat at any moment', () => {
    const plan = { startA: 100, startB: 50, rate: 1.1 }
    expect(candidateAt(plan, 110)).toBeCloseTo(61, 6)
    expect(candidateAt(plan, 0)).toBe(0)
  })
})

describe('mixPlan', () => {
  // Both tracks have to break on the same beat: the candidate runs at the editor track's
  // tempo, and the same number of bars before each drop is the same stretch of time.
  it('starts each track the same bars before its drop, the candidate at the editor tempo', () => {
    const plan = mixPlan(
      { dropMs: 120_000, bpm: 140, leadMs: 0 },
      { dropMs: 90_000, bpm: 137, leadMs: 0 },
      16,
    )
    const bars16At140 = (16 * 4 * 60) / 140
    expect(plan.rate).toBeCloseTo(140 / 137, 6)
    expect(plan.startA).toBeCloseTo(120 - bars16At140, 6)
    expect(plan.startB + bars16At140 * plan.rate).toBeCloseTo(90, 6)
  })

  // The element plays the decoded file; a cue is on the program's clock, which an encoder
  // delay puts ahead of it.
  it('places each drop on its element clock', () => {
    const plan = mixPlan(
      { dropMs: 120_000, bpm: 140, leadMs: 26 },
      { dropMs: 90_000, bpm: 140, leadMs: 50 },
      0,
    )
    expect(plan.startA).toBeCloseTo(119.974, 6)
    expect(plan.startB).toBeCloseTo(89.95, 6)
  })

  // A drop too early for the bars asked still lines up: both start from as far back as the
  // earlier one allows, never from a moment before a track begins.
  it('shortens the run-up when a drop comes sooner than the bars asked', () => {
    const plan = mixPlan(
      { dropMs: 120_000, bpm: 140, leadMs: 0 },
      { dropMs: 5_000, bpm: 140, leadMs: 0 },
      16,
    )
    expect(plan.startB).toBe(0)
    expect(plan.startA).toBeCloseTo(115, 6)
  })

  it('keeps the candidate at its own tempo when either tempo is unknown', () => {
    expect(mixPlan({ dropMs: 0, leadMs: 0 }, { dropMs: 0, bpm: 137, leadMs: 0 }, 0).rate).toBe(1)
  })
})
