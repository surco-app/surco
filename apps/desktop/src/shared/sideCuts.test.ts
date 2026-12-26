import { describe, expect, it } from 'vitest'
import {
  cutsForCount,
  cutsForDurations,
  SIDE_LEVEL_STEP_SEC,
  suggestedCount,
  trackRanges,
} from './sideCuts'

function side(parts: { sec: number; db: number }[]): number[] {
  return parts.flatMap(({ sec, db }) =>
    new Array<number>(Math.round(sec / SIDE_LEVEL_STEP_SEC)).fill(db),
  )
}

// Two songs with a short stop inside the first one; the real gap runs 240.4 s to 242.9 s.
function twoSongs(music = -15, floor = -55): number[] {
  return side([
    { sec: 120, db: music },
    { sec: 0.4, db: floor },
    { sec: 120, db: music },
    { sec: 2.5, db: floor },
    { sec: 200, db: music },
  ])
}

describe('cutsForCount', () => {
  it('ranks a gap between two songs above a short stop inside one', () => {
    const cuts = cutsForCount(twoSongs(), 2)

    expect(cuts).toHaveLength(1)
    expect(Math.abs(cuts[0].sec - 241.65)).toBeLessThan(0.5)
    expect(cuts[0].gap).toBe(true)
  })

  // Vinyl is never silent between songs: a worn record hisses far above digital silence.
  it('finds a gap whose floor is loud surface noise', () => {
    const cuts = cutsForCount(twoSongs(-18, -42), 2)

    expect(cuts).toHaveLength(1)
    expect(Math.abs(cuts[0].sec - 241.65)).toBeLessThan(0.5)
  })

  it('returns fewer cuts than asked when the side has no more gaps', () => {
    expect(cutsForCount(side([{ sec: 600, db: -15 }]), 4)).toEqual([])
  })

  // A quiet ending drops below the music before it but not below what follows,
  // so it belongs to the song.
  it('does not take a quieter ending for a gap', () => {
    const levels = side([
      { sec: 200, db: -15 },
      { sec: 100, db: -32 },
    ])

    expect(cutsForCount(levels, 2)).toEqual([])
  })
})

describe('suggestedCount', () => {
  it('asks for no cut inside the lead-in or run-out', () => {
    const levels = side([
      { sec: 6, db: -55 },
      { sec: 300, db: -15 },
      { sec: 12, db: -55 },
    ])

    expect(suggestedCount(levels)).toBe(1)
  })

  it('counts one track more than the clear gaps', () => {
    expect(suggestedCount(twoSongs())).toBe(2)
  })
})

describe('cutsForDurations', () => {
  // Songs mixed into each other leave no gap: the release lengths are all there is.
  it('puts a cut by length, marked without gap, where two songs run together', () => {
    const cuts = cutsForDurations(side([{ sec: 600, db: -15 }]), [240, 360])

    expect(cuts).toHaveLength(1)
    expect(Math.abs(cuts[0].sec - 240)).toBeLessThanOrEqual(1)
    expect(cuts[0].gap).toBe(false)
  })

  it('keeps to the real gap when a stop sits seconds before it', () => {
    const levels = side([
      { sec: 230, db: -15 },
      { sec: 1.5, db: -55 },
      { sec: 8.5, db: -15 },
      { sec: 2, db: -55 },
      { sec: 200, db: -15 },
    ])

    const cuts = cutsForDurations(levels, [240, 200])

    expect(cuts).toHaveLength(1)
    expect(Math.abs(cuts[0].sec - 241)).toBeLessThan(0.5)
    expect(cuts[0].gap).toBe(true)
  })

  // A turntable running off speed stretches every track, and release lengths are
  // typed by hand: neither may push a cut off its gap.
  it('lets each length drift by the turntable speed', () => {
    const levels = side([
      { sec: 200, db: -15 },
      { sec: 2, db: -55 },
      { sec: 250, db: -15 },
      { sec: 2, db: -55 },
      { sec: 180, db: -15 },
    ])

    const cuts = cutsForDurations(levels, [204, 245.5, 184])

    expect(cuts.map((cut) => cut.gap)).toEqual([true, true])
    expect(cuts[0].sec).toBeCloseTo(201, 1)
    expect(cuts[1].sec).toBeCloseTo(453, 1)
  })

  const oneGap = side([
    { sec: 200, db: -15 },
    { sec: 2, db: -55 },
    { sec: 210, db: -15 },
  ])

  // A short interlude puts two boundaries within reach of the same gap: the second
  // one goes by length, or the track between them would have nothing in it.
  it('never gives the same gap to two boundaries', () => {
    const cuts = cutsForDurations(oneGap, [200, 10, 200])

    expect(cuts.map((cut) => cut.gap)).toEqual([true, false])
    expect(cuts[1].sec).toBeGreaterThan(cuts[0].sec)
  })

  it('drops the cut a length of zero would repeat', () => {
    expect(cutsForDurations(oneGap, [200, 0, 210])).toHaveLength(1)
  })

  // A release longer than the recording (wrong side picked) must not ask for
  // tracks that start after the audio has ended.
  it('drops the cuts that would fall past the end of the recording', () => {
    expect(cutsForDurations(side([{ sec: 100, db: -15 }]), [240, 200, 180])).toEqual([])
  })
})

describe('trackRanges', () => {
  it('leaves the silence between two songs out of both', () => {
    const levels = twoSongs()

    const [first, second] = trackRanges(levels, cutsForCount(levels, 2))

    expect(Math.abs(first.endSec - 240.4)).toBeLessThan(0.2)
    expect(Math.abs(second.startSec - 242.9)).toBeLessThan(0.2)
  })

  // With no silence to remove, any space between the two would be music lost.
  it('makes the two tracks touch at a cut without a gap', () => {
    const [first, second] = trackRanges(side([{ sec: 600, db: -15 }]), [{ sec: 240, gap: false }])

    expect(first.endSec).toBe(240)
    expect(second.startSec).toBe(240)
  })

  it('leaves the lead-in and run-out out of the edge tracks', () => {
    const levels = side([
      { sec: 6, db: -55 },
      { sec: 300, db: -15 },
      { sec: 12, db: -55 },
    ])

    const [only] = trackRanges(levels, [])

    expect(only.startSec).toBeCloseTo(5.9, 5)
    expect(only.endSec).toBeCloseTo(306.1, 5)
  })

  // 10 s from -15 dB down to -50 dB, the way a song fades into the surface noise.
  const fade = Array.from({ length: 100 }, (_, i) => -15 - (35 * i) / 99)
  const lastAudibleSec = (fade.filter((db) => db > -48).length - 1) * SIDE_LEVEL_STEP_SEC

  it('keeps a fade-out that sinks into the surface noise', () => {
    const levels = [
      ...side([{ sec: 200, db: -15 }]),
      ...fade,
      ...side([
        { sec: 3, db: -55 },
        { sec: 200, db: -15 },
      ]),
    ]

    const [first] = trackRanges(levels, cutsForCount(levels, 2))

    expect(first.endSec).toBeGreaterThanOrEqual(200 + lastAudibleSec)
    expect(first.endSec).toBeLessThan(210.5)
  })

  it('keeps the fade-out that ends the side', () => {
    const levels = [...side([{ sec: 200, db: -15 }]), ...fade, ...side([{ sec: 12, db: -55 }])]

    const [only] = trackRanges(levels, [])

    expect(only.endSec).toBeGreaterThanOrEqual(200 + lastAudibleSec)
    expect(only.endSec).toBeLessThan(210.5)
  })

  it('keeps a quiet intro on the first track', () => {
    const levels = side([
      { sec: 6, db: -55 },
      { sec: 8, db: -40 },
      { sec: 200, db: -15 },
    ])

    const [only] = trackRanges(levels, [])

    expect(only.startSec).toBeCloseTo(5.9, 5)
  })

  // The level of a quiet intro flickers around the threshold; a blink is not its start.
  it('does not stop at a brief dip inside a quiet intro', () => {
    const levels = side([
      { sec: 6, db: -55 },
      { sec: 4, db: -40 },
      { sec: 0.2, db: -55 },
      { sec: 4, db: -40 },
      { sec: 200, db: -15 },
    ])

    const [only] = trackRanges(levels, [])

    expect(only.startSec).toBeCloseTo(5.9, 5)
  })

  it('takes a click inside the gap for noise, not music', () => {
    const levels = side([
      { sec: 100, db: -15 },
      { sec: 1.4, db: -55 },
      { sec: 0.1, db: -20 },
      { sec: 1.5, db: -55 },
      { sec: 100, db: -15 },
    ])

    const [first, second] = trackRanges(levels, [{ sec: 101.5, gap: true }])

    expect(first.endSec).toBeCloseTo(100.1, 5)
    expect(second.startSec).toBeCloseTo(102.9, 5)
  })

  // Two tracks must never claim the same audio, however narrow the space between them.
  it('does not overlap the tracks across a gap narrower than their padding', () => {
    const levels = side([
      { sec: 100, db: -15 },
      { sec: 0.1, db: -55 },
      { sec: 0.1, db: -17 },
      { sec: 100, db: -15 },
    ])

    const [first, second] = trackRanges(levels, [{ sec: 100.05, gap: true }])

    expect(first.endSec).toBeLessThanOrEqual(second.startSec)
  })
})

describe('degenerate recordings', () => {
  it.each([
    ['silence', side([{ sec: 60, db: -90 }]), 60],
    ['a very short file', side([{ sec: 0.5, db: -15 }]), 0.5],
    ['an empty file', [], 0],
  ])('answers one whole track for %s', (_name, levels, length) => {
    expect(suggestedCount(levels)).toBe(1)
    expect(cutsForCount(levels, 1)).toEqual([])
    expect(cutsForCount(levels, 3)).toEqual([])
    expect(cutsForDurations(levels, [240])).toEqual([])
    expect(cutsForDurations(levels, [])).toEqual([])

    const ranges = trackRanges(levels, [])

    expect(ranges).toHaveLength(1)
    expect(ranges[0].startSec).toBe(0)
    expect(ranges[0].endSec).toBeCloseTo(length, 5)
  })
})
