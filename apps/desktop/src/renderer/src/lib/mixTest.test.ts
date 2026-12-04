import { describe, expect, it } from 'vitest'
import type { TrackCueRow } from '../../../shared/types'
import { beatAt, candidateAt, dropsOf, mixPlan, quantizeTo } from './mixTest'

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

const every500 = Array.from({ length: 10 }, (_, i) => i * 500)

describe('beatAt', () => {
  // A deck's place in the music is how far it is between two beats of its own grid, which
  // is what two decks have to share to sound like one groove.
  it('counts beats along the grid, fractions included', () => {
    expect(beatAt(every500, 1250)).toBeCloseTo(2.5, 6)
    expect(beatAt([0, 500, 1100], 800)).toBeCloseTo(1.5, 6)
  })

  // A jump past the last analysed beat still needs a beat to land on.
  it('carries the edge beats on before and after the grid', () => {
    expect(beatAt(every500, 5000)).toBeCloseTo(10, 6)
    expect(beatAt(every500, -250)).toBeCloseTo(-0.5, 6)
  })
})

describe('quantizeTo', () => {
  // Quantize on a CDJ: a jump lands on the beat nearest to where the DJ aimed, never in
  // between two kicks.
  it('snaps to the nearest beat when nothing else sets the phase', () => {
    expect(quantizeTo(every500, 1240, 0)).toBe(1000)
    expect(quantizeTo(every500, 1260, 0)).toBe(1500)
  })

  // With the other deck playing, the jump has to land as far into its beat as the other
  // deck is into its own, or the kicks of the two flam.
  it('lands as far into the beat as the other deck is', () => {
    expect(quantizeTo(every500, 1240, 0.2)).toBe(1100)
    expect(quantizeTo(every500, 1400, 0.9)).toBe(1450)
  })

  it('leaves the aim alone without a grid to snap to', () => {
    expect(quantizeTo([1000], 1240, 0.2)).toBe(1240)
  })
})
