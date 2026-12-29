import { describe, expect, it } from 'vitest'
import type { PlaysByYear } from '../../../shared/types'
import type { TrackItem } from '../types'
import { playsInYear } from './playsYear'

describe('playsInYear', () => {
  it('gives a track with no plays that year a zero, the never played too, since those are the ones looked for', () => {
    const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id }) as TrackItem)
    const byYearOf = new Map<string, PlaysByYear>([
      ['a', { 2026: 3 }],
      ['b', { 2025: 9 }],
    ])
    expect(playsInYear([a, b, c], byYearOf, 2026)).toEqual(
      new Map([
        ['a', 3],
        ['b', 0],
        ['c', 0],
      ]),
    )
  })
})
