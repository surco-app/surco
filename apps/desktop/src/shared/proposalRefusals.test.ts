import { describe, expect, it } from 'vitest'
import {
  refusalPrefixOf,
  refusalTrackOf,
  refusedMsOf,
  refusedUnder,
  withoutRefused,
} from './proposalRefusals'

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000

describe('proposal refusals', () => {
  // The length tells the same id in another collection apart, and no path may be kept.
  it('names a track by its id and length to the second, and keeps no path', () => {
    expect(refusalTrackOf('103', 400000)).toBe(refusalTrackOf('103', 400400))
    expect(refusalTrackOf('103', 400000)).not.toBe(refusalTrackOf('103', 401000))
    expect(refusalTrackOf('103', 400000)).not.toBe(refusalTrackOf('104', 400000))
    expect(refusalTrackOf('traktor:/Music/a.mp3', 1000)).not.toContain('Music')
  })

  // A batch save tells whether a track has any ✕ before reading its length.
  it('names the part every length of a track shares, and no other track', () => {
    expect(refusalTrackOf('103', 400000).startsWith(refusalPrefixOf('103'))).toBe(true)
    expect(refusalTrackOf('1034', 400000).startsWith(refusalPrefixOf('103'))).toBe(false)
  })

  // A proposal moved by a beat or two after a new grid is still the one the DJ removed.
  it('leaves out a proposal less than a bar from a refused one, and keeps one a bar away', () => {
    const p = [{ ms: bar(64) }, { ms: bar(128) }]
    expect(withoutRefused(p, [bar(64) + 1500], GRID)).toEqual([{ ms: bar(128) }])
    expect(withoutRefused(p, [bar(64) + 2000], GRID)).toEqual(p)
  })

  it('finds the refusals a saved drop lands on', () => {
    expect(refusedUnder([bar(64), bar(128)], [bar(64) + 500], GRID)).toEqual([bar(64)])
  })

  it('reads only this track’s refusals', () => {
    const mine = refusalTrackOf('103', 400000)
    expect(
      refusedMsOf(
        [
          { track: mine, ms: 1 },
          { track: refusalTrackOf('104', 400000), ms: 2 },
        ],
        '103',
        400000,
      ),
    ).toEqual([1])
  })
})
