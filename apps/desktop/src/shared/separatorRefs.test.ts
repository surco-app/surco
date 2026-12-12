import { describe, expect, it } from 'vitest'
import { blockRefs, settleSeparators, withoutBreaks } from './separatorRefs'
import type { PlaylistTrackRef } from './types'

const ref = (p: string): PlaylistTrackRef => ({ paths: [p] })
const SEP: PlaylistTrackRef = { separator: true, paths: [] }

describe('blockRefs', () => {
  it('puts one separator between non-empty blocks and skips empty ones', () => {
    const [a, b, c] = [ref('a'), ref('b'), ref('c')]
    expect(blockRefs([[a, b], [], [c]])).toEqual([a, b, SEP, c])
  })

  it('adds no separator before the first or after the last block', () => {
    expect(blockRefs([[], [ref('a')], []])).toEqual([ref('a')])
  })
})

describe('settleSeparators', () => {
  const isSep = (s: string) => s === 'S'

  it('drops edge separators and collapses runs, so no program shows a dangling gap', () => {
    expect(settleSeparators(['S', 'a', 'S', 'S', 'b', 'S'], isSep)).toEqual(['a', 'S', 'b'])
  })

  it('leaves only-separator lists empty', () => {
    expect(settleSeparators(['S', 'S'], isSep)).toEqual([])
  })
})

describe('withoutBreaks', () => {
  const isSep = (s: string) => s === 'S'
  const same = (s: string) => s

  it('puts a track that ends one block and starts the next once, since it would play twice in a row', () => {
    expect(withoutBreaks(['a', 'b', 'S', 'b', 'c'], isSep, same)).toEqual(['a', 'b', 'c'])
  })

  it('keeps a repeat the gesture put back to back, with no break between the two', () => {
    expect(withoutBreaks(['a', 'a', 'S', 'b'], isSep, same)).toEqual(['a', 'a', 'b'])
  })
})
