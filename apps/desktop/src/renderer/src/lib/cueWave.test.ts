import { describe, expect, it } from 'vitest'
import { barLines, cuePosition } from './cueWave'

const GRID = Array.from({ length: 160 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))

describe('barLines', () => {
  it('marks every bar on its downbeat', () => {
    const lines = barLines(GRID)
    expect(lines).toHaveLength(40)
    expect(lines[0]).toEqual({ ms: 0 })
    expect(lines[16]).toEqual({ ms: 32000 })
  })
})

describe('cuePosition', () => {
  it('names the beat as time to the millisecond and bar.beat, so the user sees which beat a click took', () => {
    expect(cuePosition(4500, GRID)).toEqual({ time: '0:04.500', bar: '3.2' })
    expect(cuePosition(0, GRID)).toEqual({ time: '0:00.000', bar: '1.1' })
  })

  it('writes minutes past the first and pads seconds and milliseconds', () => {
    const grid = [
      { ms: 174764, beat: 1 },
      { ms: 175153, beat: 2 },
    ]
    expect(cuePosition(175153, grid)).toEqual({ time: '2:55.153', bar: '1.2' })
  })

  it('counts beats before the first downbeat as bar 0', () => {
    const grid = [
      { ms: 0, beat: 3 },
      { ms: 500, beat: 4 },
      { ms: 1000, beat: 1 },
    ]
    expect(cuePosition(500, grid).bar).toBe('0.4')
    expect(cuePosition(1000, grid).bar).toBe('1.1')
  })
})
