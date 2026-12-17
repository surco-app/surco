import { describe, expect, it } from 'vitest'
import {
  formatOfFile,
  measureOtherAudio,
  type OtherAudioShift,
  relocatedGrid,
  shiftAt,
  spanSuspect,
} from './analysisShift'
import { gridBeats } from './gridEdit'

const PER_SECOND = 150

// The layout of cueWaveWord in main/cueWaveWords.ts, with colour bits set on purpose: only the
// height may count, since rekordbox and Surco colour the same audio differently.
const word = (height: number): number => (3 << 13) | (5 << 10) | (2 << 7) | (height << 2)

// A kick every 400 ms over a bed of hats. Each kick hits as hard as a fixed random draw says, so
// one bar never matches the next as well as the bar itself and a whole-bar lag cannot pass for
// the right one, as on a real track where no two bars play quite alike.
function song(
  lengthMs: number,
  silent: [number, number][] = [],
  hit = (draw: number): number => draw * 25,
): (ms: number) => number {
  let seed = 7
  const hits = Array.from({ length: Math.ceil(lengthMs / 400) + 1 }, () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return hit(seed / 2147483648)
  })
  return (ms) => {
    if (ms < 0 || ms >= lengthMs || silent.some(([a, b]) => ms >= a && ms < b)) return 0
    const kick = Math.floor(ms / 400)
    const t = ms - kick * 400
    const swell = t < 30 ? (1 - Math.cos((Math.PI * t) / 30)) / 2 : Math.exp(-(t - 30) / 60)
    return 6 + hits[kick] * swell
  }
}

// Each column is as tall as the loudest millisecond it covers, as both waveforms draw it.
function words(lengthMs: number, heightAt: (ms: number) => number): Uint16Array {
  const out = new Uint16Array(Math.floor((lengthMs * PER_SECOND) / 1000))
  for (let i = 0; i < out.length; i++) {
    let top = 0
    for (let ms = (i * 1000) / PER_SECOND; ms < ((i + 1) * 1000) / PER_SECOND; ms++) {
      top = Math.max(top, heightAt(ms))
    }
    out[i] = word(Math.min(31, Math.round(top)))
  }
  return out
}

// Today's file: from each `[atMs, shiftMs]` on (its own timeline), the old audio sounds shiftMs
// later; `silent` spans of today's file are pauses.
function today(
  audio: (ms: number) => number,
  lengthMs: number,
  cuts: [number, number][],
  silent: [number, number][] = [],
): Uint16Array {
  return words(lengthMs, (ms) => {
    if (silent.some(([a, b]) => ms >= a && ms < b)) return 0
    const shift = cuts.filter(([at]) => at <= ms).at(-1)?.[1] ?? 0
    return audio(ms - shift)
  })
}

const LENGTH_MS = 240000

const sure = (shift: OtherAudioShift | null): boolean | undefined => shift?.sure

describe('spanSuspect', () => {
  it('lets an mp3 through with the 64 ms its codec delay normally leaves', () => {
    expect(spanSuspect('mp3', 300000 - 64, 300000)).toBe(false)
  })

  it('flags a lossless file 132 ms longer than its analysis, as Music After Death after its edit', () => {
    expect(spanSuspect('lossless', 300132, 300000)).toBe(true)
  })

  it('lets a lossless file through with the few ms short every analysed WAV and AIFF comes out', () => {
    expect(spanSuspect('lossless', 299994, 300000)).toBe(false)
  })

  it('reads an m4a as aac unless it is known to be lossless, since ALAC needs the lossless band', () => {
    expect(formatOfFile('/m/a.M4A')).toBe('aac')
    expect(formatOfFile('/m/a.m4a', true)).toBe('lossless')
    expect(formatOfFile('/m/a.mp3')).toBe('mp3')
    expect(formatOfFile('/m/a.aiff')).toBe('lossless')
  })
})

describe('measureOtherAudio', () => {
  it('measures a whole track that sounds 40 ms later today as one piece from the start', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    const now = today(audio, LENGTH_MS, [[0, 40]])
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces).toHaveLength(1)
    expect(shift?.pieces[0].fromMs).toBe(0)
    expect(shift?.pieces[0].shiftMs).toBeGreaterThanOrEqual(39)
    expect(shift?.pieces[0].shiftMs).toBeLessThanOrEqual(41)
    expect(sure(shift)).toBe(true)
  })

  it('splits at a pause that grew from 150 to 295 ms, as Music After Death before its Chorus', () => {
    const audio = song(LENGTH_MS, [[159000, 159150]])
    const was = words(LENGTH_MS, audio)
    const now = today(
      audio,
      LENGTH_MS,
      [
        [0, -75],
        [159220, 70],
      ],
      [[158925, 159220]],
    )
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces.map((p) => p.shiftMs)).toHaveLength(2)
    const [before, after] = shift?.pieces ?? []
    expect(Math.abs(before.shiftMs + 75)).toBeLessThanOrEqual(1)
    expect(Math.abs(after.shiftMs - 70)).toBeLessThanOrEqual(1)
    expect(after.fromMs).toBeGreaterThanOrEqual(159000)
    expect(after.fromMs).toBeLessThanOrEqual(159150)
    expect(sure(shift)).toBe(true)
  })

  it('places the jump in the true silence after a fade of faint echoes, as Music After Death has before its Chorus', () => {
    const music = song(LENGTH_MS, [[140000, 166000]])
    const audio = (ms: number): number =>
      ms >= 140000 && ms < 152000 ? (ms % 500 < 50 ? 1 : 0) : music(ms)
    const was = words(LENGTH_MS, audio)
    const now = today(
      audio,
      LENGTH_MS,
      [
        [0, -75],
        [166070, 70],
      ],
      [[151925, 166070]],
    )
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces.map((p) => p.shiftMs)).toEqual([-75, 70])
    // Today's pause runs from the end of the last echo to the end of the silence, so its middle
    // on the old timeline is theirs: a cue on that echo keeps the shift of the piece before.
    expect(Math.abs((shift?.pieces[1].fromMs ?? 0) - (151550 + 166000) / 2)).toBeLessThanOrEqual(10)
    expect(sure(shift)).toBe(true)
  })

  // rekordbox and Surco draw the same audio a few heights apart column by column.
  it('still finds the shift when every column of today’s waveform is drawn a few heights off', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    let seed = 13
    const now = words(LENGTH_MS, (ms) => audio(ms - 40))
    const drawnOff = now.map((w) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      const height = ((w >> 2) & 0x1f) + Math.round((seed / 2147483648 - 0.5) * 10)
      return word(Math.max(0, Math.min(31, height)))
    })
    const shift = measureOtherAudio(was, drawnOff)
    expect(shift?.pieces).toEqual([{ fromMs: 0, shiftMs: 40 }])
    expect(sure(shift)).toBe(true)
  })

  it('measures one piece when a stretch read a few ms off splits the same level in two, since there is no jump to move cues by', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    const now = words(LENGTH_MS, (ms) => audio(ms - (ms >= 100000 && ms < 110000 ? -68 : -64)))
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces).toEqual([{ fromMs: 0, shiftMs: -64 }])
    expect(sure(shift)).toBe(true)
  })

  it('is not sure of a slow drift that a fade happens to split, since no edit moves audio by a few ms', () => {
    const length = 360000
    const music = song(length, [[180000, 206000]])
    const audio = (ms: number): number =>
      ms >= 180000 && ms < 194000 ? (ms % 500 < 50 ? 1 : 0) : music(ms)
    const was = words(length, audio)
    const now = words(length, (ms) => audio(ms + 64 - (10.5 * ms) / length))
    expect(sure(measureOtherAudio(was, now))).toBe(false)
  })

  it('is not sure of a jump in the middle of the music, where no edit could have been made unheard', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    const now = today(audio, LENGTH_MS, [
      [0, -75],
      [159000, 70],
    ])
    expect(sure(measureOtherAudio(was, now))).toBe(false)
  })

  it('is not sure of a piece of 12 s, too short to tell an edit from a loop that matched by chance', () => {
    const audio = song(LENGTH_MS, [
      [100000, 100150],
      [112000, 112150],
    ])
    const was = words(LENGTH_MS, audio)
    const now = today(
      audio,
      LENGTH_MS,
      [
        [0, -75],
        [100220, 70],
        [112350, 200],
      ],
      [
        [99925, 100220],
        [112070, 112350],
      ],
    )
    expect(sure(measureOtherAudio(was, now))).toBe(false)
  })

  it('is not sure of more than four pieces, an edit no DJ would expect from a re-download', () => {
    const pauses = [40000, 80000, 120000, 160000, 200000]
    const audio = song(
      LENGTH_MS,
      pauses.map((at) => [at, at + 150]),
    )
    const was = words(LENGTH_MS, audio)
    const shifts = [-75, 70, 215, 360, 505, 650]
    const cuts: [number, number][] = [[0, shifts[0]]]
    const silent: [number, number][] = []
    pauses.forEach((at, i) => {
      silent.push([at + shifts[i], at + 150 + shifts[i + 1]])
      cuts.push([at + 150 + shifts[i + 1], shifts[i + 1]])
    })
    const shift = measureOtherAudio(was, today(audio, LENGTH_MS, cuts, silent))
    expect(shift?.pieces).toHaveLength(6)
    expect(sure(shift)).toBe(false)
  })

  it('is not sure which pause took the jump when another as long sits right before it', () => {
    const audio = song(LENGTH_MS, [
      [156000, 156295],
      [159000, 159150],
    ])
    const was = words(LENGTH_MS, audio)
    const now = today(
      audio,
      LENGTH_MS,
      [
        [0, -75],
        [159220, 70],
      ],
      [[158925, 159220]],
    )
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces).toHaveLength(2)
    expect(sure(shift)).toBe(false)
  })

  it('is not sure when only the first half of the file is the music rekordbox analysed', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    let seed = 5
    const other = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return (seed / 2147483648) * 31
    }
    const now = words(LENGTH_MS, (ms) => (ms < LENGTH_MS / 2 ? audio(ms - 40) : other()))
    const shift = measureOtherAudio(was, now)
    expect(shift?.pieces).toHaveLength(1)
    expect(sure(shift)).toBe(false)
  })

  it('is not sure of a loop whose bars barely differ, where the next bar lines up nearly as well', () => {
    const loop = song(LENGTH_MS + 2000, [], (draw) => 20 + draw)
    const was = words(LENGTH_MS, loop)
    const now = words(LENGTH_MS + 2000, (ms) => loop(ms - 40))
    expect(sure(measureOtherAudio(was, now))).toBe(false)
  })

  it('is not sure when today’s file only resembles the analysed audio, as another mix would', () => {
    const audio = song(LENGTH_MS)
    const was = words(LENGTH_MS, audio)
    let seed = 11
    const now = words(LENGTH_MS, (ms) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return audio(ms - 40) * 0.7 + (seed / 2147483648) * 20
    })
    expect(sure(measureOtherAudio(was, now))).toBe(false)
  })

  it('is not sure when the analysis is of other music altogether', () => {
    const was = words(LENGTH_MS, song(LENGTH_MS))
    let seed = 3
    const noise = words(LENGTH_MS, () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return (seed / 2147483648) * 31
    })
    expect(sure(measureOtherAudio(was, noise))).toBe(false)
  })

  it('has nothing to measure when there is no music', () => {
    const silence = words(LENGTH_MS, () => 0)
    expect(measureOtherAudio(silence, silence)).toBeNull()
  })
})

describe('shiftAt', () => {
  it('moves each instant by the piece it falls in, so a cue right after the pause takes the new shift', () => {
    const pieces = [
      { fromMs: 0, shiftMs: -75 },
      { fromMs: 159075, shiftMs: 70 },
    ]
    expect(shiftAt(1000, pieces)).toBe(-75)
    expect(shiftAt(159074, pieces)).toBe(-75)
    expect(shiftAt(159075, pieces)).toBe(70)
    expect(shiftAt(200000, pieces)).toBe(70)
  })
})

describe('relocatedGrid', () => {
  const PERIOD = 60000 / 151
  const grid = { bpm: 151, anchorMs: 200 }
  const pieces = [
    { fromMs: 0, shiftMs: -75 },
    { fromMs: 159000, shiftMs: 70 },
  ]

  it('moves every beat with the piece it lies in, as the audio it marks moved, and opens a zone at the jump', () => {
    const was = gridBeats(grid, 240000)
    const now = gridBeats(relocatedGrid(grid, pieces), 240000)
    expect(relocatedGrid(grid, pieces).zones).toHaveLength(1)
    expect(now).toHaveLength(was.length)
    now.forEach((b, i) => {
      const shift = was[i].ms < 159000 ? -75 : 70
      expect(b.ms).toBeCloseTo(Math.max(0, was[i].ms + shift), 6)
      expect(b.beat).toBe(was[i].beat)
    })
  })

  it('moves the beats before the jump with the first piece even when the grid is anchored after it', () => {
    const late = { bpm: 151, anchorMs: 200 + 430 * PERIOD }
    const was = gridBeats(late, 240000)
    const now = gridBeats(relocatedGrid(late, pieces), 240000)
    expect(now).toHaveLength(was.length)
    now.forEach((b, i) => {
      expect(b.ms).toBeCloseTo(Math.max(0, was[i].ms + (was[i].ms < 159000 ? -75 : 70)), 6)
    })
  })

  it('starts the new zone on the first beat after the jump, so no beat is played twice or lost around it', () => {
    const zone = relocatedGrid(grid, pieces).zones?.[0]
    const firstAfter = 200 + Math.ceil((159000 - 200) / PERIOD) * PERIOD
    expect(zone?.fromMs).toBeCloseTo(firstAfter + 70, 6)
    expect(zone?.bpm).toBe(151)
  })

  // A grid is continuous: through audio a jump added it keeps beating at its tempo, and where a
  // jump cut audio out it can keep only one of two beats that now sound closer than half a beat.
  // So around any jump the measure allows, neighbouring beats are never closer than half a beat
  // (a beat counted twice) nor further than a beat and a half (a beat lost), and every beat of
  // the music either side sits where it sounds today. Only a beat before a cut that would sound
  // within a beat of the first one after it may give way.
  it.each([300, -300, 1000, -1000, 199, -199, 145, -145])(
    'gives one beat per beat around a jump of %i ms',
    (jump) => {
      const jumped = [
        { fromMs: 0, shiftMs: -75 },
        { fromMs: 159000, shiftMs: -75 + jump },
      ]
      const now = gridBeats(relocatedGrid(grid, jumped), 240000).map((b) => b.ms)
      for (let i = 1; i < now.length; i++) {
        expect(now[i] - now[i - 1]).toBeGreaterThanOrEqual(PERIOD / 2)
        expect(now[i] - now[i - 1]).toBeLessThanOrEqual(1.5 * PERIOD)
      }
      const was = gridBeats(grid, 240000).map((b) => b.ms)
      const pastJump = (b: number) => b >= 159000
      const clear = (b: number) => pastJump(b) || b - 75 < 159000 - 75 + jump - PERIOD
      for (const b of was.filter(clear)) {
        const at = b + (pastJump(b) ? -75 + jump : -75)
        if (at > 0 && at < 240000)
          expect(now.filter((n) => Math.abs(n - at) < 1e-6)).toHaveLength(1)
      }
    },
  )

  it('lets the music after a backward jump keep its shift when a zone of the grid starts just before the jump', () => {
    const zoned = { ...grid, zones: [{ fromMs: 158900, bpm: 140, anchorMs: 158900 }] }
    const cut = [
      { fromMs: 0, shiftMs: 75 },
      { fromMs: 159000, shiftMs: -500 },
    ]
    const now = gridBeats(relocatedGrid(zoned, cut), 240000).map((b) => b.ms)
    for (const b of gridBeats(zoned, 240000)
      .map((x) => x.ms)
      .filter((ms) => ms >= 159000)) {
      expect(now.filter((n) => Math.abs(n - (b - 500)) < 1e-6)).toHaveLength(1)
    }
  })

  it('lets the music after a backward jump keep its shift when a zone of the grid takes the jump and another starts just before it', () => {
    const zoned = {
      ...grid,
      zones: [
        { fromMs: 158500, bpm: 140, anchorMs: 158500 },
        { fromMs: 159100, bpm: 130, anchorMs: 159100 },
      ],
    }
    const cut = [
      { fromMs: 0, shiftMs: 75 },
      { fromMs: 159000, shiftMs: -700 },
    ]
    const now = gridBeats(relocatedGrid(zoned, cut), 240000).map((b) => b.ms)
    for (const b of gridBeats(zoned, 240000)
      .map((x) => x.ms)
      .filter((ms) => ms >= 159100)) {
      expect(now.filter((n) => Math.abs(n - (b - 700)) < 1e-6)).toHaveLength(1)
    }
  })

  // Only the beats right at a jump may give way or be added; every other beat of the stored
  // grid, whatever zones it has around the jump, sounds today at its piece's shift.
  const layouts: [string, { fromMs: number; bpm: number; anchorMs: number }[]][] = [
    ['no zones', []],
    ['a zone just before the jump', [{ fromMs: 158500, bpm: 140, anchorMs: 158500 }]],
    ['a zone that takes the jump', [{ fromMs: 159100, bpm: 130, anchorMs: 159100 }]],
    [
      'a zone either side',
      [
        { fromMs: 158500, bpm: 140, anchorMs: 158500 },
        { fromMs: 159100, bpm: 130, anchorMs: 159100 },
      ],
    ],
    ['a zone long before', [{ fromMs: 100000, bpm: 140, anchorMs: 100000 }]],
    ['a zone a bar after', [{ fromMs: 160600, bpm: 130, anchorMs: 160600 }]],
  ]
  for (const [layout, zones] of layouts)
    it.each([300, -300, 700, -700, 145, -145])(
      `keeps every beat away from a jump of %i ms at its piece's shift with ${layout}`,
      (jump) => {
        const zoned = { ...grid, zones }
        const cut = [
          { fromMs: 0, shiftMs: 75 },
          { fromMs: 159000, shiftMs: 75 + jump },
        ]
        const now = gridBeats(relocatedGrid(zoned, cut), 240000).map((b) => b.ms)
        const margin = Math.abs(jump) + 1000
        for (const b of gridBeats(zoned, 240000).map((x) => x.ms)) {
          if (Math.abs(b - 159000) < margin) continue
          const at = b + (b < 159000 ? 75 : 75 + jump)
          if (at >= 240000) continue
          expect(now.filter((n) => Math.abs(n - at) < 1)).toHaveLength(1)
        }
      },
    )

  it('keeps one zone where the grid already had one right after the jump, so toggling it off leaves none behind', () => {
    const zoned = { ...grid, zones: [{ fromMs: 159100, bpm: 140, anchorMs: 159100 }] }
    const moved = relocatedGrid(zoned, pieces)
    expect(moved.zones?.map((z) => [z.fromMs, z.bpm, z.anchorMs])).toEqual([[159170, 140, 159170]])
  })

  it('moves a zone the grid already had with the piece it starts in, keeping its tempo', () => {
    const zoned = { ...grid, zones: [{ fromMs: 200200, bpm: 150, anchorMs: 200200 }] }
    const moved = relocatedGrid(zoned, pieces)
    expect(moved.zones?.map((z) => [z.bpm, z.fromMs, z.anchorMs])).toEqual([
      [151, expect.any(Number), 200 + 70],
      [150, 200270, 200270],
    ])
  })
})
