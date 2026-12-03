import { describe, expect, it } from 'vitest'
import { quantizePoints, withCutFirstBeat } from './cueBeats'

const GRID = Array.from({ length: 160 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const BEATS = GRID.map((b) => b.ms)

describe('quantizePoints', () => {
  it('offers only the bar starts when quantizing to the bar, so a cue lands where a phrase begins', () => {
    const points = quantizePoints(GRID, 'bar')
    expect(points).toHaveLength(40)
    expect(points.slice(0, 3)).toEqual([0, 2000, 4000])
  })

  it('offers every beat when quantizing to the beat', () => {
    expect(quantizePoints(GRID, 'beat')).toEqual(BEATS)
  })

  it('falls back to the beats when the grid has no bar start, so a cue still lands on the grid', () => {
    const noDownbeat = [
      { ms: 0, beat: 2 },
      { ms: 500, beat: 3 },
    ]
    expect(quantizePoints(noDownbeat, 'bar')).toEqual([0, 500])
  })
})

describe('withCutFirstBeat', () => {
  const grid = (first: number) =>
    Array.from({ length: 8 }, (_, i) => ({ ms: first + i * 500, beat: (i % 4) + 1 }))

  it('draws a beat at 0 when the file cut a kick off just before it, so the first kick has a line', () => {
    const cut = withCutFirstBeat(grid(480))
    expect(cut[0]).toEqual({ ms: 0, beat: 4 })
    expect(cut).toHaveLength(9)
  })

  it('leaves the grid alone when the beat before 0 is too far back to look like the first kick', () => {
    const far = grid(450)
    expect(withCutFirstBeat(far)).toBe(far)
  })
})
