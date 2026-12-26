import { describe, expect, it } from 'vitest'
import { SIDE_LEVEL_STEP_SEC } from '../../../shared/sideCuts'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { assignTracks } from './assign'
import { cutsForRelease, pieceName, piecePositions, sideTracks } from './sideRelease'

const t = (position: string, duration?: string, title = `Song ${position}`): ReleaseTrack => ({
  position,
  title,
  duration,
})

const release = (...tracklist: ReleaseTrack[]): Release => ({
  provider: 'discogs',
  id: 1,
  title: 'Record',
  artists: [{ name: 'Artist' }],
  tracklist,
})

const positions = (tracks: ReleaseTrack[]): string[] => tracks.map((track) => track.position)

// Music at one level for totalSec, with two seconds of near silence around each gap.
const side = (totalSec: number, gapsSec: number[] = []): number[] =>
  Array.from({ length: Math.round(totalSec / SIDE_LEVEL_STEP_SEC) }, (_, i) =>
    gapsSec.some((gap) => Math.abs(i * SIDE_LEVEL_STEP_SEC - gap) < 1) ? -60 : -10,
  )

describe('sideTracks', () => {
  const twoSides = release(t('A1', '3:00'), t('A2', '3:00'), t('B1', '5:00'), t('B2', '4:00'))

  it('picks side B when the recording lasts as long as side B', () => {
    expect(positions(sideTracks(twoSides, 545))).toEqual(['B1', 'B2'])
  })

  it('picks among all the records of a release with several', () => {
    const double = release(t('A1', '3:00'), t('B1', '5:00'), t('C1', '7:00'), t('D1', '9:00'))
    expect(positions(sideTracks(double, 425))).toEqual(['C1'])
  })

  it('keeps a lettered position without a number as its own side', () => {
    const single = release(t('A', '3:00'), t('AA1', '6:00'), t('AA2', '1:00'))
    expect(positions(sideTracks(single, 420))).toEqual(['AA1', 'AA2'])
  })

  it('reads a side letter whatever its case', () => {
    const mixed = release(t('a1', '3:00'), t('A2', '3:00'), t('B1', '1:00'))
    expect(positions(sideTracks(mixed, 360))).toEqual(['a1', 'A2'])
  })

  it('reads lengths past an hour', () => {
    const long = release(t('A1', '3:45'), t('B1', '1:02:10'))
    expect(positions(sideTracks(long, 3700))).toEqual(['B1'])
  })

  it('leaves out a row without a title, which has nothing to name a file with', () => {
    const indexed = release(t('A1', '3:00'), t('A2', '3:00', ''))
    expect(positions(sideTracks(indexed, 180))).toEqual(['A1'])
  })

  it('takes the whole list of a CD, which has no sides', () => {
    const cd = release(t('1', '3:00'), t('2', '4:00'), t('3', '5:00'))
    expect(positions(sideTracks(cd, 200))).toEqual(['1', '2', '3'])
  })

  it('leaves out a heading row, which is not music on the record', () => {
    const headed = release(t('', undefined, 'Disc one'), t('1', '3:00'), t('2', '4:00'))
    expect(positions(sideTracks(headed, 420))).toEqual(['1', '2'])
  })

  // A side with an unknown or zero length would add up short and win or lose by accident.
  it.each([undefined, '', '0:00'])('does not judge a side by a sum missing %j', (unknown) => {
    const partial = release(t('A1', '3:00'), t('A2', unknown), t('B1', '3:10'))
    expect(positions(sideTracks(partial, 180))).toEqual(['B1'])
  })

  it('picks the unmeasured side when the measured one clearly is not the recording', () => {
    const partial = release(t('A1', '20:00'), t('B1', '7:00'), t('B2'))
    expect(positions(sideTracks(partial, 840))).toEqual(['B1', 'B2'])
  })

  // Turntable speed and rounded catalog lengths: a tenth, or half a minute on a short side.
  // Side B adds up to exactly the recording here, but only by guessing.
  it.each([
    ['18:20', '10:00', 1200],
    ['2:05', '0:50', 100],
  ])('keeps a measured side of %s over a guessed one', (measured, half, soundSec) => {
    const partial = release(t('A1', measured), t('B1', half), t('B2'))
    expect(positions(sideTracks(partial, soundSec))).toEqual(['A1'])
  })

  it('fills a missing length with the average of its own side', () => {
    const partial = release(t('A1', '30:00'), t('B1', '2:00'), t('B2'), t('C1', '5:00'), t('C2'))
    expect(positions(sideTracks(partial, 600))).toEqual(['C1', 'C2'])
  })

  it('judges a side without any length by the average of the release', () => {
    const partial = release(t('A1', '6:00'), t('B1'), t('B2'), t('C1'), t('C2'), t('C3'))
    expect(positions(sideTracks(partial, 1080))).toEqual(['C1', 'C2', 'C3'])
  })

  it('keeps the closest side when all are measured and none fits', () => {
    const measured = release(t('A1', '3:00'), t('B1', '5:00'))
    expect(positions(sideTracks(measured, 1200))).toEqual(['B1'])
  })

  it('takes the first side when the release has no lengths at all', () => {
    const unknown = release(t('A1'), t('A2'), t('B1'))
    expect(positions(sideTracks(unknown, 600))).toEqual(['A1', 'A2'])
  })

  it.each(['CD1-1', 'CD1', 'DVD', 'BD1'])('never takes %s for a side of the vinyl', (digital) => {
    const bundle = release(t('A1', '3:00'), t('B1', '4:00'), t(digital, '20:00'))
    expect(positions(sideTracks(bundle, 1200))).toEqual(['B1'])
  })

  it('takes the whole list of a release that is only CDs and DVDs', () => {
    const discs = release(t('CD1-1', '3:00'), t('CD2-1', '4:00'), t('DVD1', '5:00'))
    expect(positions(sideTracks(discs, 300))).toEqual(['CD1-1', 'CD2-1', 'DVD1'])
  })

  // An LP numbered without side letters comes as one list, and its bonus CD is not on it.
  it('leaves a bonus CD out of a record without side letters', () => {
    const bundle = release(
      t('LP-1', '3:00'),
      t('LP-2', '4:00'),
      t('CD-1', '3:00'),
      t('CD-2', '4:00'),
    )
    expect(positions(sideTracks(bundle, 420))).toEqual(['LP-1', 'LP-2'])
  })

  it('keeps the measured side when a guessed one is even further off', () => {
    const partial = release(t('A1', '10:00'), t('A2', '8:00'), t('B1', '3:00'), t('B2'))
    expect(positions(sideTracks(partial, 930))).toEqual(['A1', 'A2'])
  })

  // Discogs files a suite as a row without position that carries the real tracks.
  const index = (sub_tracks: ReleaseTrack[], duration?: string): ReleaseTrack => ({
    ...t('', duration, 'Suite'),
    sub_tracks,
  })

  it('reads the tracks filed under an index row', () => {
    const suite = index([t('A1', '6:00'), t('A2', '6:00')], '12:00')
    const filed = release(suite, t('A3', '3:00'), t('B1', '14:00'))
    expect(positions(sideTracks(filed, 900))).toEqual(['A1', 'A2', 'A3'])
  })

  it.each([
    ['A1a', 'A1b'],
    ['A1.a', 'A1.b'],
  ])('takes %s and %s, parts of one groove, as a single track', (first, second) => {
    const credits = {
      artists: [{ name: 'Composer' }],
      extraartists: [{ name: 'P', role: 'Producer' }],
    }
    const suite = { ...index([t(first, '2:00'), t(second, '3:00')], '5:10'), ...credits }
    expect(sideTracks(release(suite), 300)).toEqual([
      { position: 'A1', title: 'Suite', duration: '5:10', ...credits },
    ])
  })

  // The heading is no track of the groove, so the row's length is still the groove's.
  it('gives a groove the length of its row when a heading sits among its parts', () => {
    const suite = index([t('', undefined, 'Part one'), t('A1a', '2:00'), t('A1b')], '5:10')
    expect(sideTracks(release(suite), 310).map((x) => [x.position, x.duration])).toEqual([
      ['A1', '5:10'],
    ])
  })

  it('keeps a track whose inner rows are all headings', () => {
    const medley = { ...t('A1', '5:10'), sub_tracks: [t('', undefined, 'Intro')] }
    expect(positions(sideTracks(release(medley), 310))).toEqual(['A1'])
  })

  it('adds up the parts of a groove when the index row has no length', () => {
    const suite = index([t('A1a', '2:00'), t('A1b', '3:00')])
    expect(sideTracks(release(suite), 300)[0].duration).toBe('5:00')
  })

  it('leaves a groove unmeasured when one of its parts has no length', () => {
    const suite = index([t('A1a', '2:00'), t('A1b')])
    expect(sideTracks(release(suite), 300)[0].duration).toBeUndefined()
  })

  // The index length covers both grooves, so neither may claim it.
  it('gives each of two grooves under one index row only its own parts', () => {
    const parts = [t('A1a', '1:00'), t('A1b', '1:00'), t('A2a', '2:00'), t('A2b', '2:00')]
    const tracks = sideTracks(release(index(parts, '6:00')), 360)
    expect(tracks.map((track) => [track.position, track.duration])).toEqual([
      ['A1', '2:00'],
      ['A2', '4:00'],
    ])
  })

  it('keeps lettered parts apart when no index row joins them', () => {
    const plain = release(t('A1a', '2:00'), t('A1b', '3:00'))
    expect(positions(sideTracks(plain, 300))).toEqual(['A1a', 'A1b'])
  })

  it('tells "Side A" from "Side B"', () => {
    const worded = release(t('Side A', '3:00'), t('side B', '5:00'))
    expect(positions(sideTracks(worded, 300))).toEqual(['side B'])
  })

  it('reads the side behind a disc prefix', () => {
    const boxed = release(t('LP1-A1', '3:00'), t('LP1-B1', '5:00'))
    expect(positions(sideTracks(boxed, 300))).toEqual(['LP1-B1'])
  })

  it('does not join the same letter of two discs into one side', () => {
    const boxed = release(t('LP1-A1', '3:00'), t('LP2-A1', '5:00'))
    expect(positions(sideTracks(boxed, 300))).toEqual(['LP2-A1'])
  })

  it('gives no tracks for a release without a tracklist', () => {
    expect(sideTracks(release(), 600)).toEqual([])
  })

  it('leaves a recorded piece the release does not list without a track', () => {
    const tracks = sideTracks(release(t('A1', '3:00'), t('A2', '4:00')), 720)
    const pieces = [180, 240, 300].map((durationSec, i) => ({
      id: String(i),
      target: { title: '', durationSec },
    }))
    const assigned = assignTracks(pieces, tracks).map((piece) => piece.track?.position)
    expect(assigned).toEqual(['A1', 'A2', undefined])
  })
})

describe('cutsForRelease', () => {
  it('cuts where the lengths say even without silence between the songs', () => {
    expect(cutsForRelease(side(300), [t('A1', '1:40'), t('A2', '3:20')])).toEqual([
      { sec: 100, gap: false },
    ])
  })

  it('splits by the number of tracks when one length is missing', () => {
    const cuts = cutsForRelease(side(300, [100, 200]), [t('A1', '1:40'), t('A2'), t('A3', '1:40')])
    expect(cuts.map((cut) => Math.round(cut.sec))).toEqual([100, 200])
  })

  it('does not take a zero length as a real one', () => {
    const cuts = cutsForRelease(side(300, [100]), [t('A1', '0:00'), t('A2', '3:20')])
    expect(cuts.map((cut) => Math.round(cut.sec))).toEqual([100])
  })

  it('does not cut a side that holds one track', () => {
    expect(cutsForRelease(side(300, [100]), [t('A', '5:00')])).toEqual([])
  })

  it('does not cut when there are no tracks', () => {
    expect(cutsForRelease(side(300, [100]), [])).toEqual([])
  })
})

describe('piecePositions', () => {
  const side = [t('B1'), t('B2'), t('B3'), t('B4')]

  it('counts from A1 without a release', () => {
    expect(piecePositions([undefined, undefined, undefined])).toEqual(['A1', 'A2', 'A3'])
  })

  it('leaves the disc of a set out', () => {
    expect(piecePositions([t('LP1-B2'), t('LP-2')])).toEqual(['B2', '2'])
  })

  // The piece is still of that side: on the back of the record there is no A5.
  it('goes on from the last track of the side for the pieces it has no track for', () => {
    expect(piecePositions([...side, undefined, undefined], side)).toEqual([
      'B1',
      'B2',
      'B3',
      'B4',
      'B5',
      'B6',
    ])
  })

  it('goes on with plain numbers after a side without letters', () => {
    const numbered = [t('1'), t('2')]
    expect(piecePositions([...numbered, undefined], numbered)).toEqual(['1', '2', '3'])
  })

  it('goes on with numbers after a side of a single track, listed as its letter', () => {
    expect(piecePositions([t('B'), undefined], [t('B')])).toEqual(['B', 'B2'])
  })

  it('keeps the place of a piece left without a track in the middle', () => {
    expect(piecePositions([side[0], undefined, side[2]], side)).toEqual(['B1', 'B2', 'B3'])
  })

  // Two files of one name would be told apart by nothing.
  it('never gives two pieces the same position', () => {
    expect(piecePositions([side[1], undefined, side[2]], side)).toEqual(['B2', 'B5', 'B3'])
    expect(piecePositions([side[0], side[0]], side)).toEqual(['B1', 'B5'])
    expect(piecePositions([t('LP1-A1'), t('LP2-A1')], [t('LP1-A1')])).toEqual(['A1', 'LP2-A1'])
  })

  // The disc tells two different tracks apart, not one track picked twice.
  it('numbers on for a track of a set that another piece already has', () => {
    const [a1, a2, other] = [t('LP1-A1'), t('LP1-A2'), t('LP2-A1')]
    expect(piecePositions([a1, a1], [a1, a2])).toEqual(['A1', 'A3'])
    expect(piecePositions([a1, other, other], [a1, a2])).toEqual(['A1', 'LP2-A1', 'A3'])
  })

  // Numbered on first, the repeated piece would leave the next track without its own place.
  it('numbers a repeated piece after every track has its position', () => {
    const [a1, a2, a3] = [t('LP1-A1'), t('LP1-A2'), t('LP1-A3')]
    expect(piecePositions([a1, a1, a3], [a1, a2])).toEqual(['A1', 'A4', 'A3'])
  })
})

describe('pieceName', () => {
  it('names a file after its position and title', () => {
    expect(pieceName('B2', t('B2', '3:00', 'Night Drive'))).toBe('B2 Night Drive')
  })

  it('keeps the mix name, which tells two versions of a song apart', () => {
    const mix = { ...t('A1', '3:00', 'Night Drive'), mixName: 'Dub' }
    expect(pieceName('A1', mix)).toBe('A1 Night Drive (Dub)')
  })

  it('names a piece without a track by its position alone', () => {
    expect(pieceName('A3')).toBe('A3')
  })
})
