import { describe, expect, it } from 'vitest'
import { referenceDeck } from './fitReference'

describe('referenceDeck', () => {
  // Auto follows what the DJ is mixing from: the master, unless it holds nothing.
  it('follows the master in auto', () => {
    expect(referenceDeck('auto', 'b', { a: true, b: true })).toBe('b')
    expect(referenceDeck('auto', 'a', { a: true, b: true })).toBe('a')
  })

  it('falls to the other deck in auto when the master is empty', () => {
    expect(referenceDeck('auto', 'a', { a: false, b: true })).toBe('b')
    expect(referenceDeck('auto', 'b', { a: true, b: false })).toBe('a')
  })

  it('has no reference in auto with both decks empty', () => {
    expect(referenceDeck('auto', 'a', { a: false, b: false })).toBeNull()
  })

  // A fixed deck never hands over to the other one: the DJ asked for that deck only.
  it('keeps the picked deck whatever the master is', () => {
    expect(referenceDeck('a', 'b', { a: true, b: true })).toBe('a')
    expect(referenceDeck('b', 'a', { a: true, b: true })).toBe('b')
  })

  it('has no reference when the picked deck is empty', () => {
    expect(referenceDeck('a', 'a', { a: false, b: true })).toBeNull()
    expect(referenceDeck('b', 'b', { a: true, b: false })).toBeNull()
  })
})
