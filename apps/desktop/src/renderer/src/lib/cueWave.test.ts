import { describe, expect, it } from 'vitest'
import { barLines } from './cueWave'

const GRID = Array.from({ length: 160 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))

describe('barLines', () => {
  it('marks every bar on its downbeat', () => {
    const lines = barLines(GRID)
    expect(lines).toHaveLength(40)
    expect(lines[0]).toEqual({ ms: 0 })
    expect(lines[16]).toEqual({ ms: 32000 })
  })
})
