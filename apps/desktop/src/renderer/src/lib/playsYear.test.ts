import { describe, expect, it } from 'vitest'
import type { PlaysByYear } from '../../../shared/types'
import type { TrackItem } from '../types'
import { playsInYears, yearSpan } from './playsYear'

describe('playsInYears', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id }) as TrackItem)
  const byYearOf = new Map<string, PlaysByYear>([
    ['a', { 2026: 3 }],
    ['b', { 2025: 9, 2023: 2 }],
  ])

  it('gives a track with no plays that year a zero, the never played too, since those are the ones looked for', () => {
    expect(playsInYears([a, b, c], byYearOf, [2026])).toEqual(
      new Map([
        ['a', 3],
        ['b', 0],
        ['c', 0],
      ]),
    )
  })

  it('adds up the years picked and leaves out the rest', () => {
    expect(playsInYears([a, b], byYearOf, [2023, 2025])).toEqual(
      new Map([
        ['a', 0],
        ['b', 11],
      ]),
    )
  })
})

describe('yearSpan', () => {
  it('names one year, and years in a row by their ends, in whatever order they were picked', () => {
    expect(yearSpan([2026])).toBe('2026')
    expect(yearSpan([2025, 2023, 2024])).toBe('2023-2025')
  })

  // «2023-2026» would claim the years between, which are not counted.
  it('names no span over a gap', () => {
    expect(yearSpan([2023, 2026])).toBeNull()
  })
})
