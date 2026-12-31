import { describe, expect, it } from 'vitest'
import type { SourcePlaylistEntry } from '../../../shared/types'
import {
  joinedChanges,
  linksBefore,
  type OrderChange,
  orderChange,
  reversedChange,
} from './orderUndo'

const row = (path: string, linkId: string): SourcePlaylistEntry => ({
  path,
  separator: false,
  meta: {},
  linkId,
})
const [a, b, c] = [row('/a', '0:a'), row('/b', '1:b'), row('/c', '2:c')]
const change = (before: SourcePlaylistEntry[], after: SourcePlaylistEntry[]) =>
  orderChange(before, after) as OrderChange

describe('orderUndo', () => {
  // Serato, Traktor and VirtualDJ number their rows, so the ids of before the move name
  // other rows now. Written as they were, the undo would shuffle the playlist.
  it('names the rows as the playlist has them now, not as it had them', () => {
    const now = [row('/b', '0:b'), row('/c', '1:c'), row('/a', '2:a')]
    expect(linksBefore(change([a, b, c], [b, c, a]), now)).toEqual(['2:a', '0:b', '1:c'])
  })

  it('tells the two copies of a repeated track apart by their place', () => {
    const twin = row('/a', '2:a')
    const now = [row('/a', 'x'), row('/a', 'y'), row('/b', 'z')]
    expect(linksBefore(change([a, b, twin], [twin, a, b]), now)).toEqual(['y', 'z', 'x'])
  })

  it('gives nothing when the playlist changed since', () => {
    expect(linksBefore(change([a, b], [b, a]), [b, a, c])).toBeNull()
    expect(linksBefore(change([a, b], [b, a]), [a, b])).toBeNull()
  })

  it('is no change when every row stays', () => {
    expect(orderChange([a, b], [a, b])).toBeNull()
  })

  // The steps of a held key come back in one press.
  it('joins two changes that follow each other, and no others', () => {
    const first = change([a, b, c], [b, a, c])
    const joined = joinedChanges(first, change([b, a, c], [b, c, a])) as OrderChange
    expect(linksBefore(joined, [b, c, a])).toEqual(['0:a', '1:b', '2:c'])
    expect(joinedChanges(first, first)).toBeNull()
  })

  it('goes forward again once reversed', () => {
    expect(linksBefore(reversedChange(change([a, b, c], [b, c, a])), [a, b, c])).toEqual([
      '1:b',
      '2:c',
      '0:a',
    ])
  })
})
