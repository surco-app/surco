import { describe, expect, it } from 'vitest'
import {
  cutsForCount,
  cutsForDurations,
  isLosslessFile,
  isQuietAt,
  mostTracks,
  musicSeconds,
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

describe('a gap beside a quiet stretch of a song', () => {
  // The quiet intro is part of what falls below the music, and pulled the cut out of the
  // pause and into the song: the first track would end with the start of the second.
  const levels = side([
    { sec: 200, db: -15 },
    { sec: 0.6, db: -57 },
    { sec: 2.4, db: -40 },
    { sec: 210, db: -15 },
  ])

  it.each([
    ['by number', cutsForCount(levels, 2)],
    ['by the lengths of a release', cutsForDurations(levels, [200, 213])],
  ])('is cut in its pause: %s', (_name, cuts) => {
    expect(cuts).toHaveLength(1)
    expect(cuts[0].sec).toBeGreaterThan(200)
    expect(cuts[0].sec).toBeLessThan(200.6)

    const [first, second] = trackRanges(levels, cuts)

    expect(first.endSec).toBeCloseTo(200.1, 5)
    expect(second.startSec).toBeCloseTo(200.5, 5)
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

  // Surface noise is the only thing that may be trimmed: a passage that is merely
  // quieter than the song around it is the song.
  const withPassage = (sec: number) =>
    side([
      { sec: 200, db: -15 },
      { sec, db: -35 },
      { sec: 200, db: -15 },
    ])
  const withNeedleNoise = (levels: number[]) => [
    ...side([{ sec: 6, db: -55 }]),
    ...levels,
    ...side([{ sec: 10, db: -55 }]),
  ]

  it.each([
    ['a long passage', withNeedleNoise(withPassage(30))],
    ['a long passage on a side with no noise to compare with', withPassage(30)],
    ['a passage just too long for a gap', withPassage(8.5)],
    ['a short passage', withNeedleNoise(withPassage(6))],
  ])('keeps a quiet passage inside a song: %s', (_name, levels) => {
    const cuts = cutsForCount(levels, 2)

    const [first, second] = trackRanges(levels, cuts)

    expect(cuts).toHaveLength(1)
    expect(second.startSec).toBe(first.endSec)
  })

  const oneGap = side([
    { sec: 200, db: -15 },
    { sec: 2, db: -55 },
    { sec: 210, db: -15 },
  ])
  const runOut = side([
    { sec: 300, db: -15 },
    { sec: 20, db: -55 },
  ])
  const leadIn = side([
    { sec: 20, db: -55 },
    { sec: 300, db: -15 },
  ])

  function expectInOrder(levels: number[], cuts: { sec: number; gap: boolean }[]): void {
    const ranges = trackRanges(levels, cuts)
    const bounds = ranges.flatMap((range) => [range.startSec, range.endSec])
    const length = levels.length * SIDE_LEVEL_STEP_SEC

    expect(ranges).toHaveLength(cuts.length + 1)
    expect(bounds).toEqual([...bounds].sort((a, b) => a - b))
    expect(bounds[0]).toBeGreaterThanOrEqual(0)
    expect(bounds[bounds.length - 1]).toBeLessThanOrEqual(length)
    // What the window draws is what is written: each cut lies between the tracks it parts.
    cuts.forEach((cut, i) => {
      const sec = Math.min(length, Math.max(0, cut.sec))
      expect(ranges[i].endSec).toBeLessThanOrEqual(sec)
      expect(ranges[i + 1].startSec).toBeGreaterThanOrEqual(sec)
    })
  }

  // A range that ends before it starts, or claims its neighbour's audio, cannot be written.
  it.each([
    ['cuts by release lengths around one gap', oneGap, cutsForDurations(oneGap, [200, 0.5, 210])],
    [
      'two gap cuts in the same gap',
      oneGap,
      [
        { sec: 200.5, gap: true },
        { sec: 202.5, gap: true },
      ],
    ],
    [
      'a gap cut right after a shared one',
      oneGap,
      [
        { sec: 200.2, gap: false },
        { sec: 201, gap: true },
      ],
    ],
    ['a cut in the run-out', runOut, [{ sec: 310, gap: false }]],
    ['a cut in the lead-in', leadIn, [{ sec: 10, gap: false }]],
  ])('keeps the tracks in order with %s', (_name, levels, cuts) => {
    expectInOrder(levels, cuts)
  })

  it('keeps the tracks in order whatever the side and the cuts', () => {
    let seed = 1
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    for (let run = 0; run < 300; run++) {
      const levels = side(
        Array.from({ length: 1 + Math.floor(random() * 8) }, () => ({
          sec: random() * (random() < 0.5 ? 2 : 30),
          db: [-15, -35, -55, -90][Math.floor(random() * 4)],
        })),
      )
      const length = levels.length * SIDE_LEVEL_STEP_SEC
      const cuts = Array.from({ length: Math.floor(random() * 6) }, () => ({
        sec: random() * (length + 4) - 2,
        gap: random() < 0.7,
      })).sort((a, b) => a.sec - b.sec)

      expectInOrder(levels, cuts)
    }
  })

  // Two pauses with a spoken word between them, the first 246 s to 247.2 s and the second
  // 248.7 s to 249.9 s. Before it, seconds of the surface noise of the record.
  const twoPauses = (louder: number, secondSec = 1.2) =>
    side([
      { sec: 6, db: -57 },
      { sec: 240, db: -15 },
      { sec: 1.2, db: -57 },
      { sec: 1.5, db: -20 },
      { sec: secondSec, db: -57 + louder },
      { sec: 200, db: -15 },
    ])

  // The files must part where the window shows the cut, not in a quieter pause next to it.
  it.each([1, 3, 6])(
    'parts the tracks in the pause of a pinned cut, though another is %i dB quieter',
    (louder) => {
      const [first, second] = trackRanges(twoPauses(louder), [{ sec: 249.3, gap: true }])

      expect(first.endSec).toBeCloseTo(248.8, 5)
      expect(second.startSec).toBeCloseTo(249.8, 5)
    },
  )

  it.each([1, 3, 6])(
    'parts the tracks in the pause a release put the cut in, though another is %i dB quieter',
    (louder) => {
      const levels = twoPauses(louder, 3.5)
      const cuts = cutsForDurations(levels, [244, 200])
      expect(cuts).toHaveLength(1)
      expect(cuts[0].sec).toBeGreaterThan(248.7)

      const [first, second] = trackRanges(levels, cuts)

      expect(first.endSec).toBeCloseTo(248.8, 5)
      expect(second.startSec).toBeCloseTo(252.1, 5)
    },
  )

  // Trimmed from one pause to the other, the word would be in neither track.
  it('shares a cut that falls in the word between two pauses', () => {
    const [first, second] = trackRanges(twoPauses(1), [{ sec: 248, gap: true }])

    expect(first.endSec).toBe(248)
    expect(second.startSec).toBe(248)
  })

  // A cut at the very edge of its pause is still where the window drew it.
  it.each([248.72, 249.88])('leaves a cut at %f, on the edge of its pause, in no track', (sec) => {
    const [first, second] = trackRanges(twoPauses(1), [{ sec, gap: true }])

    expect(first.endSec).toBeLessThanOrEqual(sec)
    expect(second.startSec).toBeGreaterThanOrEqual(sec)
    expect(second.startSec - first.endSec).toBeGreaterThan(0.8)
  })

  // Before the needle drops and after it lifts there is only the hiss of the electronics, far
  // below the groove. It says nothing about how quiet the record gets.
  const needleUp = { sec: 5, db: -82 }
  const recorded = [
    { sec: 4, db: -57 },
    { sec: 200, db: -15 },
    { sec: 2, db: -57 },
    { sec: 210, db: -15 },
    { sec: 8, db: -57 },
  ]

  it('trims a side with the needle up at its ends as one without', () => {
    const levels = side([needleUp, ...recorded, needleUp])

    const [first, second] = trackRanges(levels, cutsForCount(levels, 2))

    expect(first.startSec).toBeCloseTo(8.9, 5)
    expect(first.endSec).toBeCloseTo(209.1, 5)
    expect(second.startSec).toBeCloseTo(210.9, 5)
    expect(second.endSec).toBeCloseTo(421.1, 5)
  })

  it('trims it too when only one end has the needle up', () => {
    const levels = side([...recorded, needleUp])

    const [first, second] = trackRanges(levels, cutsForCount(levels, 2))

    expect(first.startSec).toBeCloseTo(3.9, 5)
    expect(second.startSec).toBeCloseTo(205.9, 5)
    expect(second.endSec).toBeCloseTo(416.1, 5)
  })

  // The song sinks through the level of its quiet passage on its way to the surface noise, so
  // that level is not the groove's.
  it.each([3, 5, 10])('keeps a quiet passage when the side fades out in %i s', (sec) => {
    const out = Array.from({ length: sec * 10 }, (_, i) => -15 - (40 * i) / (sec * 10))
    const levels = [
      ...side([
        { sec: 6, db: -55 },
        { sec: 200, db: -15 },
        { sec: 6, db: -35 },
        { sec: 200, db: -15 },
      ]),
      ...out,
      ...side([{ sec: 10, db: -55 }]),
    ]

    const [first, second] = trackRanges(levels, cutsForCount(levels, 2))

    expect(second.startSec).toBe(first.endSec)
    expect(second.endSec).toBeGreaterThan(406 + sec * 0.8)
  })

  // The steady pad that opens, parts and closes a piece shows one level at both ends and in
  // its break, as a groove does. Only a groove is that far below the music.
  it.each([-36, -43])('keeps a pad at %i dB that opens and closes the side', (db) => {
    const noise = { sec: 4, db: -57 }
    const levels = side([
      noise,
      { sec: 30, db },
      { sec: 200, db: -14 },
      { sec: 6, db },
      { sec: 200, db: -14 },
      { sec: 30, db },
      noise,
    ])

    const [first, second] = trackRanges(levels, cutsForCount(levels, 2))

    expect(first.startSec).toBeCloseTo(3.9, 5)
    expect(second.startSec).toBe(first.endSec)
    expect(second.endSec).toBeCloseTo(470.1, 5)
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
    ['digital silence read as minus infinity', side([{ sec: 60, db: -Infinity }]), 60],
    ['a very short file of minus infinity', side([{ sec: 0.5, db: -Infinity }]), 0.5],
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

describe('mostTracks', () => {
  // Past this the window's + would press on nothing: no gap is left to put a cut in.
  it('counts every gap the side offers, clear or not', () => {
    const twoGaps = side([
      { sec: 120, db: -15 },
      { sec: 0.4, db: -55 },
      { sec: 120, db: -15 },
      { sec: 2.5, db: -55 },
      { sec: 200, db: -15 },
    ])
    expect(suggestedCount(twoGaps)).toBe(2)
    expect(mostTracks(twoGaps)).toBe(3)
    expect(cutsForCount(twoGaps, 99)).toHaveLength(2)
  })

  it('offers a single track for silence', () => {
    expect(mostTracks(side([{ sec: 600, db: -90 }]))).toBe(1)
  })
})

describe('musicSeconds', () => {
  // A side is told from the others by its length, and the needle's silence is none of it.
  it('counts what lies between the lead-in and the run-out', () => {
    const recorded = side([
      { sec: 20, db: -60 },
      { sec: 300, db: -15 },
      { sec: 40, db: -60 },
    ])
    expect(musicSeconds(recorded)).toBeCloseTo(300)
  })
})

describe('isQuietAt', () => {
  // A cut moved a little inside its own gap must not start warning that there is none.
  it('is true anywhere inside the gap the cut was proposed for', () => {
    for (const sec of [240.6, 241.6, 242.7]) expect(isQuietAt(twoSongs(), sec)).toBe(true)
  })

  it('is false in the music on either side of the gap', () => {
    for (const sec of [230, 239.5, 243.8, 300]) expect(isQuietAt(twoSongs(), sec)).toBe(false)
  })

  // Between two kick drums the level drops for a tenth of a second. That is still the song.
  it('is false in a dip as short as the space between two beats', () => {
    const beats = side([
      { sec: 100, db: -15 },
      { sec: 0.1, db: -55 },
      { sec: 100, db: -15 },
    ])
    expect(isQuietAt(beats, 100.05)).toBe(false)
  })

  // A worn record hisses far above digital silence, so quiet is told against its music.
  it('is true in a gap of loud surface noise', () => {
    expect(isQuietAt(twoSongs(-18, -42), 241.6)).toBe(true)
  })
})

describe('isLosslessFile', () => {
  it('takes the formats a side is recorded in, whatever the case of the extension', () => {
    for (const path of ['/m/a.wav', '/m/a.FLAC', '/m/a.aif', '/m/a.aiff'])
      expect(isLosslessFile(path)).toBe(true)
  })

  // Cutting a lossy file means encoding it a second time.
  it('leaves out the formats that would lose quality being cut', () => {
    for (const path of ['/m/a.mp3', '/m/a.m4a', '/m/a.wav.mp3', '/m/wav'])
      expect(isLosslessFile(path)).toBe(false)
  })
})
