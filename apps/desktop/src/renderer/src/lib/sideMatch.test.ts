import { describe, expect, it } from 'vitest'
import { SIDE_LEVEL_STEP_SEC, trackRanges } from '../../../shared/sideCuts'
import type { Release, ReleaseTrack } from '../../../shared/types'
import {
  correct,
  entryOf,
  matchSide,
  rankedCuts,
  type SideMatch,
  sameMatch,
  savedMatch,
  stillThere,
} from './sideMatch'

const side = (...parts: [sec: number, db: number][]): number[] =>
  parts.flatMap(([sec, db]) => new Array<number>(Math.round(sec / SIDE_LEVEL_STEP_SEC)).fill(db))

// Songs of 200, 180, 160 and 60 s: gaps at 202, 385.5 and 548, the longest the clearest.
const LEVELS = side([200, -15], [4, -55], [180, -15], [3, -55], [160, -15], [2, -55], [60, -15])
const t = (position: string, duration?: string): ReleaseTrack => ({
  position,
  title: `Song ${position}`,
  duration,
})
const release = (...tracklist: ReleaseTrack[]): Release => ({
  provider: 'discogs',
  id: 1,
  title: 'Record',
  artists: [],
  tracklist,
})
const RECORD = release(
  t('A1', '20:00'),
  t('B1', '3:20'),
  t('B2', '3:00'),
  t('B3', '2:40'),
  t('B4', '1:00'),
  t('CD-1', '3:20'),
)
const matched = (levels: number[], record: Release): SideMatch => {
  const match = matchSide(levels, record)
  if (!match) throw new Error('no tracks')
  return match
}
const positions = (tracks: (ReleaseTrack | undefined)[]): (string | undefined)[] =>
  tracks.map((track) => track?.position)
const secs = (cuts: { sec: number }[]): number[] => cuts.map(({ sec }) => Math.round(sec))

describe('matchSide', () => {
  it('takes the recorded side, its cuts, and leaves the rest of the release to choose from', () => {
    const match = matched(LEVELS, RECORD)
    expect(positions(match.side)).toEqual(['B1', 'B2', 'B3', 'B4'])
    expect(positions(match.others)).toEqual(['A1', 'CD-1'])
    // Anywhere inside each gap will do: what is written stops where the music does.
    expect(match.cuts).toHaveLength(3)
    for (const [i, sec] of [202, 385.5, 548].entries())
      expect(Math.abs(match.cuts[i].sec - sec)).toBeLessThan(1.5)
  })

  // The needle's lead-in is minutes long on some recordings and no side is that much longer.
  it('judges the side by its music, without the lead-in and the run-out', () => {
    const levels = side([150, -60], [200, -15], [4, -55], [200, -15], [150, -60])
    const record = release(t('A1', '3:20'), t('A2', '3:20'), t('B1', '11:40'))
    expect(positions(matched(levels, record).side)).toEqual(['A1', 'A2'])
  })

  it('is nothing for a release without tracks', () => {
    expect(matchSide(LEVELS, release())).toBeNull()
    expect(matchSide(LEVELS, release({ position: '', title: 'Heading' }))).toBeNull()
  })
})

describe('entryOf', () => {
  it('gives the rows the tracks of the side by order, and none to a row too many', () => {
    const match = matched(LEVELS, RECORD)
    expect(positions([0, 1, 2, 3, 4].map((row) => entryOf(match, row)))).toEqual([
      'B1',
      'B2',
      'B3',
      'B4',
      undefined,
    ])
  })

  it('gives a corrected row what the user chose, nothing included, and leaves the others', () => {
    const match = matched(LEVELS, RECORD)
    const fixed = correct(correct(match, 1, match.others[0]), 2, undefined)
    expect(positions([0, 1, 2, 3].map((row) => entryOf(fixed, row)))).toEqual([
      'B1',
      'A1',
      undefined,
      'B4',
    ])
  })
})

describe('rankedCuts', () => {
  // Two songs run together at 200 s, so that cut is where the lengths say and in no gap.
  const joined = side([380, -15], [3, -55], [160, -15], [2, -55], [60, -15], [1, -55], [90, -15])
  const record = release(t('A1', '3:20'), t('A2', '3:00'), t('A3', '2:40'), t('A4', '2:31'))

  const cutsFor = (levels: number[], match: SideMatch, count: number) =>
    rankedCuts(levels, match)
      .slice(0, count - 1)
      .sort((a, b) => a.sec - b.sec)

  it('keeps the cuts of the release at its own number of tracks', () => {
    const match = matched(joined, record)
    expect(match.cuts.map((cut) => cut.gap)).toEqual([false, true, true])
    expect(cutsFor(joined, match, 4)).toEqual(match.cuts)
  })

  // One press is one track, also for a release that has more songs than the side has gaps.
  it('takes one cut out at a time, the ones in no gap first', () => {
    const match = matched(joined, record)
    expect(secs(cutsFor(joined, match, 3))).toEqual(secs(match.cuts.slice(1)))
    expect(cutsFor(joined, match, 2)).toEqual([match.cuts[1]])
    expect(cutsFor(joined, match, 1)).toEqual([])
  })

  it('adds the clearest gap the release left without a cut, up to the last', () => {
    const match = matched(joined, record)
    expect(rankedCuts(joined, match)).toHaveLength(4)
    expect(secs(cutsFor(joined, match, 5))).toEqual([...secs(match.cuts), 606])
    expect(cutsFor(joined, match, 6)).toHaveLength(4)
  })
})

describe('stillThere', () => {
  const at = (...cuts: number[]) =>
    trackRanges(
      LEVELS,
      cuts.map((sec) => ({ sec, gap: true })),
    )

  // A correction is of a song. With a cut more before it, the same song is one row further on.
  it('follows a corrected track to its new row', () => {
    const match = correct(matched(LEVELS, RECORD), 1, undefined)
    const next = stillThere(match, at(385.5, 548), at(202, 385.5, 548))
    expect(entryOf(next, 1)?.position).toBe('B2')
    expect(entryOf(next, 2)).toBeUndefined()
  })

  it('forgets the correction of a track that was joined to another', () => {
    const match = correct(matched(LEVELS, RECORD), 1, undefined)
    const next = stillThere(match, at(202, 385.5, 548), at(385.5, 548))
    expect(positions([0, 1, 2].map((row) => entryOf(next, row)))).toEqual(['B1', 'B2', 'B3'])
  })
})

describe('savedMatch', () => {
  const [, b1, b2, b3] = RECORD.tracklist
  const saved = structuredClone({
    release: RECORD,
    side: [b1, b2, b3],
    others: [RECORD.tracklist[0]],
    cuts: [],
    entries: [b1, b3, null],
  })

  // After a reopened session none of its entries is the object of the list it came from.
  it('gives each row the track it was split with, from the list the menu shows', () => {
    const match = savedMatch(saved)
    expect(positions([0, 1, 2].map((row) => entryOf(match, row)))).toEqual(['B1', 'B3', undefined])
    expect(entryOf(match, 1)).toBe(match.side[2])
    expect([...match.corrected.keys()]).toEqual([1, 2])
  })

  it('compares what the rows take and not which copy of it', () => {
    const match = savedMatch(saved)
    const copy = savedMatch(structuredClone(saved))
    expect(sameMatch(match, copy, [0, 1, 2])).toBe(true)
    const other = correct(copy, 2, copy.side[0])
    expect(sameMatch(match, other, [0, 1, 2])).toBe(false)
    expect(sameMatch(match, other, [0, 1])).toBe(true)
    expect(sameMatch(match, null, [])).toBe(false)
    expect(sameMatch(match, { ...copy, release: { ...RECORD, id: 2 } }, [])).toBe(false)
  })
})
