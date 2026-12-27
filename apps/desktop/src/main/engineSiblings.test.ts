import { describe, expect, it } from 'vitest'
import { type ChainedList, mergeSiblings, type PointedSmart, smartPointers } from './engineSiblings'

const lists: ChainedList[] = [
  { id: 1, path: 'Canta;2K;' },
  { id: 2, path: 'Canta;25;' },
  { id: 3, path: 'Canta;All;' },
]

function smart(id: string, nextPath = '', nextUuid = ''): PointedSmart {
  return { id, nextPath, nextUuid }
}

describe('mergeSiblings', () => {
  it('puts a smart list in front of the playlist it points to, as Engine shows it', () => {
    expect(mergeSiblings(lists, [smart('s', 'Canta;25;')])).toEqual([
      { list: 1 },
      { smart: 's' },
      { list: 2 },
      { list: 3 },
    ])
  })

  it('keeps a chain of smart lists together in front of the playlist the last one points to', () => {
    expect(mergeSiblings(lists, [smart('b', 'Canta;25;'), smart('a', '', 'b')])).toEqual([
      { list: 1 },
      { smart: 'a' },
      { smart: 'b' },
      { list: 2 },
      { list: 3 },
    ])
  })

  it('puts smart lists pointing at nothing after every playlist', () => {
    expect(mergeSiblings(lists, [smart('s')])).toEqual([
      { list: 1 },
      { list: 2 },
      { list: 3 },
      { smart: 's' },
    ])
  })

  it('puts a smart list pointing at a path outside this parent at the end', () => {
    expect(mergeSiblings(lists, [smart('s', 'Other;x;')])).toEqual([
      { list: 1 },
      { list: 2 },
      { list: 3 },
      { smart: 's' },
    ])
  })

  it('keeps a smart list in front of the hidden playlist it points to', () => {
    const withHidden = [lists[0], { id: 9, path: 'Canta;Ghost;' }, lists[2]]
    expect(mergeSiblings(withHidden, [smart('s', 'Canta;Ghost;')])).toEqual([
      { list: 1 },
      { smart: 's' },
      { list: 9 },
      { list: 3 },
    ])
  })

  it('does not loop on smart lists that point at each other', () => {
    const order = mergeSiblings(lists, [smart('a', '', 'b'), smart('b', '', 'a')])
    expect(order).toEqual([{ list: 1 }, { list: 2 }, { list: 3 }, { smart: 'a' }, { smart: 'b' }])
  })
})

it('never matches a playlist without a resolvable path to a smart list that points at the end', () => {
  const order = mergeSiblings([{ id: 1, path: null }, lists[1]], [smart('s')])
  expect(order).toEqual([{ list: 1 }, { list: 2 }, { smart: 's' }])
})

describe('smartPointers', () => {
  it('gives back the pointers mergeSiblings read, for a playlist, a smart list and the end', () => {
    const input = [smart('a', '', 'b'), smart('b', 'Canta;25;'), smart('c')]
    const pointers = smartPointers(mergeSiblings(lists, input), (id) => lists[id - 1].path ?? '')
    expect(pointers.get('a')).toEqual({ nextPlaylistPath: '', nextListUuid: 'b' })
    expect(pointers.get('b')).toEqual({ nextPlaylistPath: 'Canta;25;', nextListUuid: '' })
    expect(pointers.get('c')).toEqual({ nextPlaylistPath: '', nextListUuid: '' })
  })
})
