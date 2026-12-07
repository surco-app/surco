import { describe, expect, it } from 'vitest'
import type { RowFit } from '../hooks/useFitScores'
import { fitMovedBesides } from './fitMovedBesides'

const row = (score: number): RowFit => ({ score, shift: null, keyFit: null })

describe('fitMovedBesides', () => {
  // An analysis or an auto-match landing on the picked track rescores its own row: the list keeps
  // the row where the DJ has it instead of sliding it under the pointer.
  it('does not count a change on the picked row', () => {
    const held = new Map([
      ['picked', row(40)],
      ['other', row(70)],
    ])
    const now = new Map([
      ['picked', row(90)],
      ['other', held.get('other') as RowFit],
    ])
    expect(fitMovedBesides(held, now, 'picked')).toBe(false)
  })

  it('counts a change on any other row', () => {
    const held = new Map([
      ['picked', row(40)],
      ['other', row(70)],
    ])
    const now = new Map([
      ['picked', held.get('picked') as RowFit],
      ['other', row(10)],
    ])
    expect(fitMovedBesides(held, now, 'picked')).toBe(true)
  })

  it('counts rows gained or lost, and nothing for the very same map', () => {
    const held = new Map([['a', row(1)]])
    expect(fitMovedBesides(held, new Map(), 'a')).toBe(true)
    expect(fitMovedBesides(held, undefined, 'a')).toBe(true)
    expect(fitMovedBesides(held, held, 'a')).toBe(false)
  })
})
