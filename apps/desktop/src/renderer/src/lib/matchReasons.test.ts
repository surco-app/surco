import { describe, expect, it } from 'vitest'
import type { RowFit } from '../hooks/useFitScores'
import { listReasons } from './matchReasons'

const rowOf = (over: Partial<RowFit> = {}): RowFit => ({
  score: 50,
  shift: null,
  keyFit: null,
  ...over,
})

describe('listReasons', () => {
  // Lista keeps the wave mark of the rows that sound closest to the reference; the player's Encaje
  // cell carries that in its score instead.
  it('marks the nearest rows by sound with sounds and leaves the saved and played ones their own mark', () => {
    const rows = new Map<string, RowFit>([
      ['far', rowOf({ sound: 0.1 })],
      ['near', rowOf({ sound: 0.9 })],
      ['saved', rowOf({ sound: 0.95, history: 'saved' })],
      ['played', rowOf({ sound: 0.99, history: 'played' })],
      ['unheard', rowOf()],
    ])
    expect([...listReasons(rows, 2)]).toEqual([
      ['saved', 'saved'],
      ['played', 'played'],
      ['near', 'sounds'],
      ['far', 'sounds'],
    ])
  })

  it('counts the limit among the rows that have no history, so a saved pair does not take a place', () => {
    const rows = new Map<string, RowFit>([
      ['saved', rowOf({ sound: 0.95, history: 'saved' })],
      ['a', rowOf({ sound: 0.9 })],
      ['b', rowOf({ sound: 0.8 })],
    ])
    expect(listReasons(rows, 1).get('a')).toBe('sounds')
    expect(listReasons(rows, 1).has('b')).toBe(false)
  })

  it('has no marks when no row has history or a sound', () => {
    expect(listReasons(new Map([['x', rowOf()]]), 100).size).toBe(0)
  })
})
