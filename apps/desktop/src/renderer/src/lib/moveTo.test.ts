import { describe, expect, it } from 'vitest'
import { blocksMoved, blocksOfRows, type MoveList, moveSpots } from './moveTo'

const rows = [
  { key: 'a', title: 'Easy Lady', artist: 'L. Dedalo' },
  { key: 'b', title: 'Lie To Me', artist: 'Anneke' },
  { key: 'c', title: 'Masía', artist: 'Machaca' },
  { key: 'd', title: 'Afflitto 97', artist: 'Fiocco' },
  { key: 'e', title: 'Forgiven', artist: 'Sylver' },
]
const list: MoveList = { rows, order: ['a', 'b', 's1', 'c', 's2', 'd', 'e'] }
const spots = (query: string, moving: string[], whole = false) =>
  moveSpots(list, new Set(moving), whole, query)

describe('moveSpots', () => {
  // The number typed is the one the row will show, whichever way it travels: taking the row
  // out first shifts every row below it.
  it('lands on the number typed, moving down and moving up', () => {
    expect(spots('4', ['a'])[0]).toMatchObject({ after: 'd', position: 4, before: 'e' })
    expect(spots('2', ['e'])[0]).toMatchObject({ after: 'a', position: 2, before: 'b' })
  })

  // «Behind a base»: at the edge of a block the track stays with the one ahead of it, so the
  // separator is what follows it and not what comes before.
  it('stays in the block of the track ahead of it', () => {
    expect(spots('3', ['e'])[0]).toMatchObject({ after: 'b', before: 's1' })
  })

  it('goes to the start with 1 and to the end with any number past the last', () => {
    expect(spots('1', ['c'])[0]).toMatchObject({ after: null, position: 1, before: 'a' })
    expect(spots('99', ['a'])[0]).toMatchObject({ after: 'e', position: 5, before: null })
  })

  // Alone in the first block, it is the separator that follows it: landing before the next
  // track instead would carry it over into the second block.
  it('keeps the first block for a track sent to the start, even when it was all of it', () => {
    const alone = { rows: rows.slice(0, 2), order: ['a', 's1', 'b'] }
    expect(moveSpots(alone, new Set(['a']), false, '1')[0].before).toBe('s1')
    const led = { rows: rows.slice(0, 2), order: ['s0', 'a', 'b'] }
    expect(moveSpots(led, new Set(['b']), false, '1')[0].before).toBe('a')
  })

  it('finds the track to go after by title or artist, without accents or case', () => {
    expect(spots('masia', ['a']).map((s) => s.after)).toEqual(['c'])
    expect(spots('FIOCCO', ['a']).map((s) => s.after)).toEqual(['d'])
  })

  // 97 is a place past the end and also part of a title: the place leads, the title follows.
  it('offers the titles holding the number after the position itself', () => {
    expect(spots('97', ['a']).map((s) => s.after)).toEqual(['e', 'd'])
  })

  it('never offers a track being moved', () => {
    expect(spots('lie', ['b'])).toEqual([])
  })

  // Tracks added from elsewhere go at the end, as a plain add does, so Return alone does that.
  it('offers the end first when nothing in the playlist is being moved', () => {
    expect(spots('', []).map((s) => s.after)).toEqual(['e', null])
    expect(spots('', [])[0]).toMatchObject({ position: 6, before: null })
  })

  it('offers both ends of the playlist before anything is typed', () => {
    expect(spots('', ['c']).map((s) => s.after)).toEqual([null, 'e'])
  })

  it('offers nothing for zero or when every row is moving', () => {
    expect(spots('0', ['a'])).toEqual([])
    expect(spots('', ['a', 'b', 'c', 'd', 'e'])).toEqual([])
  })

  it('counts several tracks as one group, by the place its first one takes', () => {
    expect(spots('forgiven', ['a', 'c'])[0]).toMatchObject({ position: 4, before: null })
  })

  it('puts a block after the whole block holding the track named, never inside it', () => {
    expect(spots('fiocco', ['a'], true)[0]).toMatchObject({ after: 'd', position: 4 })
  })
})

describe('blocksOfRows', () => {
  it('takes every row between the separators around each row picked', () => {
    expect(blocksOfRows(list, new Set(['b', 'd']))).toEqual(['a', 'b', 'd', 'e'])
  })
})

describe('blocksMoved', () => {
  const isSeparator = (id: string): boolean => id.startsWith('s')
  // One separator between each two blocks before and after: a block carried off with its own
  // would leave two together at one end and two blocks joined at the other.
  it.each([
    ['the first to the end', 'a', 'e', ['c', 's1', 'd', 'e', 's2', 'a', 'b']],
    ['the last to the start', 'd', null, ['d', 'e', 's1', 'a', 'b', 's2', 'c']],
    ['one past the next', 'a', 'c', ['c', 's1', 'a', 'b', 's2', 'd', 'e']],
  ])('keeps a separator between blocks when moving %s', (_, moving, after, expected) => {
    expect(blocksMoved(list.order, isSeparator, new Set([moving]), after)).toEqual(expected)
  })

  it('leaves separators at either end and doubled ones where they were', () => {
    expect(
      blocksMoved(['s0', 'a', 's1', 's2', 'b', 's3'], isSeparator, new Set(['a']), 'b'),
    ).toEqual(['s0', 'b', 's1', 's2', 'a', 's3'])
  })
})
