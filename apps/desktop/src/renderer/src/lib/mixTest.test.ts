import { describe, expect, it } from 'vitest'
import type { TrackCueRow } from '../../../shared/types'
import {
  barBeat,
  barsToDrop,
  beatAt,
  bpmNear,
  bpmShift,
  candidateAt,
  dropMeeting,
  dropsOf,
  keyHint,
  knobDb,
  mixPlan,
  msAtBeat,
  quantizeTo,
  tempoRate,
} from './mixTest'

const cue = (ms: number, kind: number): TrackCueRow => ({
  id: `${ms}-${kind}`,
  ms,
  kind,
  color: null,
})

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

describe('msAtBeat', () => {
  // Beat jumps and loops are counted in beats but the deck is moved in ms: the grid turns
  // one into the other, carrying on past its edges like beatAt.
  it('turns a beat count back into a place on the grid', () => {
    expect(msAtBeat([0, 500, 1100], 1.5)).toBeCloseTo(800, 6)
    expect(msAtBeat(every500, beatAt(every500, 1250) + 16)).toBeCloseTo(9250, 6)
  })
})

describe('tempoRate', () => {
  // The pitch slider: +5 % plays the track 5 % faster, which is what the DJ reads beside it.
  it('plays a deck of its own at its pitch', () => {
    expect(tempoRate({ tempo: 5, bpm: 150 }, null)).toBeCloseTo(1.05, 6)
  })

  // Synced, a deck plays at the tempo the master is heard at, its own pitch set aside, so
  // moving the master's slider carries it.
  it('brings a synced deck to the tempo the master is heard at', () => {
    expect(tempoRate({ tempo: -3, bpm: 150 }, { tempo: 5, bpm: 120 })).toBeCloseTo(
      (120 * 1.05) / 150,
      6,
    )
  })

  it('keeps its own pitch when either tempo is unknown', () => {
    expect(tempoRate({ tempo: 2, bpm: 150 }, { tempo: 5 })).toBeCloseTo(1.02, 6)
  })
})

describe('knobDb', () => {
  // A DJM's EQ: the centre detent leaves the band as it is, full right boosts it, full left
  // kills it so the DJ can take the bass out of one track while the other's comes in.
  it('is flat in the middle, kills at full left and boosts to the top at full right', () => {
    expect(knobDb(0.5, 6)).toBe(0)
    expect(knobDb(1, 6)).toBe(6)
    expect(knobDb(0, 6)).toBeLessThanOrEqual(-26)
    expect(knobDb(0.75, 6)).toBeCloseTo(3, 6)
    expect(knobDb(0.25, 6)).toBeLessThan(0)
  })
})

// A beat every 500 ms: 120 BPM, a bar every 2 s.
const BEATS = Array.from({ length: 400 }, (_, i) => i * 500)

describe('barsToDrop', () => {
  // The countdown a DJ reads to the next drop: how long they have to bring the other
  // track in, in the bars they count in their head.
  it('counts the bars from the playhead to the next drop ahead, fractions included', () => {
    expect(barsToDrop(BEATS, [10_000, 40_000], 4_000)).toBeCloseTo(3, 6)
    expect(barsToDrop(BEATS, [10_000, 40_000], 9_000)).toBeCloseTo(0.5, 6)
    expect(barsToDrop(BEATS, [10_000, 40_000], 10_000)).toBeCloseTo(15, 6)
  })

  // Past the last drop, or on a track with no grid, there is nothing to count down to.
  it('has nothing to count past the last drop or without a grid', () => {
    expect(barsToDrop(BEATS, [10_000], 12_000)).toBeNull()
    expect(barsToDrop(BEATS, [], 0)).toBeNull()
    expect(barsToDrop([], [10_000], 0)).toBeNull()
  })
})

describe('dropMeeting', () => {
  const side = (ms: number, drops: number[], rate = 1) => ({ beats: BEATS, drops, ms, rate })

  // The point of trying a mix: both tracks breaking on the same beat. Within a beat of each
  // other the DJ hears them land together and is told how far off that is.
  it('tells the drops land together within a beat, and in how many bars', () => {
    expect(dropMeeting(side(4_000, [20_000]), side(1_000, [17_300]))).toEqual({
      together: true,
      bars: 8,
    })
  })

  // Further apart the DJ needs to know which way to move B: late means B's drop comes after
  // A's, counted in A's beats as heard.
  it('says how many beats late or early B would land', () => {
    expect(dropMeeting(side(4_000, [20_000]), side(1_000, [17_750]))).toEqual({
      together: false,
      beats: 1.5,
    })
    expect(dropMeeting(side(4_000, [20_000]), side(1_000, [16_000]))).toEqual({
      together: false,
      beats: -2,
    })
  })

  // B pitched up reaches its drop sooner than its own clock says: the tempo heard counts.
  it('counts each deck at the tempo it plays at', () => {
    expect(dropMeeting(side(4_000, [20_000]), side(0, [19_200], 1.2))).toEqual({
      together: true,
      bars: 8,
    })
    expect(dropMeeting(side(4_000, [20_000], 2), side(0, [16_000]))).toEqual({
      together: false,
      beats: 32,
    })
  })

  it('has nothing to say when either deck has no drop ahead', () => {
    expect(dropMeeting(side(4_000, [20_000]), side(1_000, []))).toBeNull()
    expect(dropMeeting(side(24_000, [20_000]), side(1_000, [17_000]))).toBeNull()
  })
})

describe('barBeat', () => {
  const GRID = Array.from({ length: 8 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))

  // The meter shows where in the bar a deck is, so the DJ can put both 1s together by eye.
  it('gives the beat of the last grid hit at or before the time', () => {
    expect(barBeat(GRID, 0)).toBe(1)
    expect(barBeat(GRID, 500)).toBe(2)
    expect(barBeat(GRID, 999)).toBe(2)
    expect(barBeat(GRID, 2_000)).toBe(1)
  })

  // Before the first hit or with no grid the deck has no bar to show, so its row stays dark.
  it('has no beat before the grid or without one', () => {
    expect(barBeat(GRID, -10)).toBeNull()
    expect(barBeat([], 1_000)).toBeNull()
  })
})

describe('keyHint', () => {
  // Harmonic mixing on the Camelot wheel: the same key, a step round the wheel or its
  // relative major/minor sound right together; anything else clashes.
  it('fits the same key, a step round the wheel and the relative key', () => {
    expect(keyHint('8A', '8A')).toBe('fits')
    expect(keyHint('8A', '9A')).toBe('fits')
    expect(keyHint('8A', '7A')).toBe('fits')
    expect(keyHint('8A', '8B')).toBe('fits')
    expect(keyHint('Am', '12A')).toBe('clashes')
    expect(keyHint('8A', '9B')).toBe('clashes')
  })

  it('says nothing when either key is unknown', () => {
    expect(keyHint('8A', undefined)).toBeNull()
    expect(keyHint('mystery', '8A')).toBeNull()
  })
})

describe('bpmShift', () => {
  // The % is what B's pitch slider would read to play at A's tempo: a 148 under a 144.44
  // has to come down, so the row says minus, the way the deck's own % would.
  it("gives the pitch B would need to reach A's tempo", () => {
    expect(bpmShift(148, 144.44)).toBeCloseTo(-2.41, 2)
    expect(bpmShift(140, 144.44)).toBeGreaterThan(0)
  })

  it('says nothing without both tempos', () => {
    expect(bpmShift(undefined, 144)).toBeNull()
    expect(bpmShift(128, undefined)).toBeNull()
  })
})

describe('bpmNear', () => {
  // ±6 % is as far as a CDJ's narrowest wide range takes B without the track sounding
  // pitched; a row with no tempo cannot be ruled out, so it stays.
  it('keeps tempos within 6 % of A and rows without a tempo', () => {
    expect(bpmNear(150, 144)).toBe(true)
    expect(bpmNear(152.7, 144)).toBe(false)
    expect(bpmNear(135.4, 144)).toBe(true)
    expect(bpmNear(135.3, 144)).toBe(false)
    expect(bpmNear(undefined, 144)).toBe(true)
    expect(bpmNear(150, undefined)).toBe(true)
  })
})
