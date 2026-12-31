import { describe, expect, it } from 'vitest'
import {
  CUE_GRID_TOLERANCE,
  cueGridDrift,
  cuesOffBar,
  DEFAULT_CUE_GRID_TOLERANCE,
  nearestBeatMs,
  normalizeCueGridTolerance,
  offGridCues,
} from './cueGrid'

const beatsAt120 = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => from + i * 500)

describe('cueGridDrift', () => {
  it('measures nothing for cues sitting on a beat, because those are the ones a quantized DJ app placed', () => {
    expect(cueGridDrift([100, 1100, 3100], beatsAt120(100, 10))).toBe(0)
  })

  it('reports the cue furthest from its beat, since that is the one that fires off the beat', () => {
    expect(cueGridDrift([111, 1350, 2095], beatsAt120(100, 10))).toBe(250)
    expect(cueGridDrift([111, 2095], beatsAt120(100, 10))).toBe(11)
  })

  // The editor draws that beat at 0:00 and snaps to it, so a list measuring the real grid
  // kept calling bad the cue the DJ had just aligned.
  it('takes 0:00 as the beat of a first kick the file cuts, as the cue editor does', () => {
    expect(cueGridDrift([0, 984], beatsAt120(484, 10))).toBe(0)
    expect(cueGridDrift([0], beatsAt120(470, 10))).toBe(30)
  })

  it('still measures a cue before 0:00 on the real grid, where Engine DJ can hold one', () => {
    expect(cueGridDrift([-16], beatsAt120(484, 10))).toBe(0)
  })

  it('measures a cue before the first beat against where the grid would continue backwards', () => {
    expect(cueGridDrift([0], beatsAt120(500, 10))).toBe(0)
    expect(cueGridDrift([0], beatsAt120(250, 10))).toBe(250)
  })

  it('measures a cue past the last beat against where the grid would continue forwards', () => {
    expect(cueGridDrift([100 + 12 * 500], beatsAt120(100, 10))).toBe(0)
    expect(cueGridDrift([100 + 12 * 500 + 30], beatsAt120(100, 10))).toBe(30)
  })

  it('follows a grid whose tempo changes, as rekordbox writes each beat on its own', () => {
    const beats = [0, 500, 1000, 1400, 1800, 2200]
    expect(cueGridDrift([1400, 2200], beats)).toBe(0)
    expect(cueGridDrift([1200], beats)).toBe(200)
  })

  it('measures nothing without a grid or without cues, because there is nothing to compare', () => {
    expect(cueGridDrift([1234], [])).toBeNull()
    expect(cueGridDrift([1234], [500])).toBeNull()
    expect(cueGridDrift([], beatsAt120(0, 10))).toBeNull()
  })
})

describe('normalizeCueGridTolerance', () => {
  it('keeps each tolerance the Cues tab offers', () => {
    for (const ms of CUE_GRID_TOLERANCE) expect(normalizeCueGridTolerance(ms)).toBe(ms)
  })

  it('falls back to 10 ms, the drift a DJ already sees on the wave, for anything else a file holds', () => {
    for (const value of [undefined, null, 0, 7, '10', {}]) {
      expect(normalizeCueGridTolerance(value)).toBe(DEFAULT_CUE_GRID_TOLERANCE)
    }
    expect(DEFAULT_CUE_GRID_TOLERANCE).toBe(10)
  })
})

describe('offGridCues', () => {
  const beats = beatsAt120(100, 10)

  it('names each cue past the tolerance with how far it sits from its beat, signed, so the DJ knows which way to move it', () => {
    const cues = [
      { key: 'a', ms: 100 },
      { key: 'call', ms: 1086 },
      { key: 'b', ms: 2108 },
      { key: 'c', ms: 3106 },
    ]
    expect(offGridCues(cues, beats, 10)).toEqual([{ cue: { key: 'call', ms: 1086 }, driftMs: -14 }])
    expect(offGridCues(cues, beats, 5).map((x) => x.driftMs)).toEqual([-14, 8, 6])
  })

  it('measures a cue past the last beat against the grid extended, like the filter does', () => {
    expect(offGridCues([{ key: 'end', ms: 5585 }], beats, 10)).toEqual([
      { cue: { key: 'end', ms: 5585 }, driftMs: -15 },
    ])
  })

  it('names nothing when there is no grid to measure against', () => {
    expect(offGridCues([{ key: 'a', ms: 1 }], [], 10)).toEqual([])
  })
})

describe('nearestBeatMs', () => {
  it('finds the beat a cue belongs to, also past either end of the grid', () => {
    const beats = beatsAt120(100, 10)
    expect(nearestBeatMs(1086, beats)).toBe(1100)
    expect(nearestBeatMs(5585, beats)).toBe(5600)
    expect(nearestBeatMs(-380, beats)).toBe(-400)
  })
})

// A cue the DJ jumps to starts a phrase: on the 2 or the 4 of the bar the deck counts from the
// wrong beat. When every cue of a track is off the 1 it is the grid's 1 that is shifted.
describe('cuesOffBar', () => {
  const bars = Array.from({ length: 64 }, (_, i) => ({ ms: 100 + i * 500, beat: (i % 4) + 1 }))

  it('says nothing while every cue on a beat is on the 1 of its bar', () => {
    expect(cuesOffBar([100, 2100, 4105], bars)).toBeNull()
  })

  it('tells some cues from all of them', () => {
    expect(cuesOffBar([100, 2600], bars)).toBe('some')
    expect(cuesOffBar([600, 3100], bars)).toBe('all')
  })

  it('leaves to the off-beat measure a cue that sits on no beat at all', () => {
    expect(cuesOffBar([850], bars)).toBeNull()
    expect(cuesOffBar([850, 600], bars)).toBe('all')
  })

  it('says nothing without cues or without a grid', () => {
    expect(cuesOffBar([], bars)).toBeNull()
    expect(cuesOffBar([600], [])).toBeNull()
  })
})
