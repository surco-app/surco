import { describe, expect, it } from 'vitest'
import { sortedSlots } from './playlistOrder'

const same = (id: string): string => id

describe('sortedSlots', () => {
  it('fills the places of the named items in the order given, so a hidden one never moves', () => {
    expect(sortedSlots(['c', 'hidden', 'a', 'b'], same, ['a', 'b', 'c'])).toEqual([
      'a',
      'hidden',
      'b',
      'c',
    ])
  })

  // VirtualDJ's order file is plain text the DJ or a sync can leave with a line twice.
  it('loses nothing when an id is there twice or named twice, nor when one is gone', () => {
    expect(sortedSlots(['b', 'a', 'b'], same, ['a', 'gone', 'b', 'a'])).toEqual(['a', 'b', 'b'])
  })
})
