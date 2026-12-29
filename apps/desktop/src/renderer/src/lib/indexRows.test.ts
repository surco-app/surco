import { describe, expect, it } from 'vitest'
import type { Release, ReleaseTrack } from '../../../shared/types'
import { openIndexRows } from './indexRows'

const t = (position: string, duration?: string, title = `Song ${position}`): ReleaseTrack => ({
  position,
  title,
  duration,
})

const index = (sub_tracks: ReleaseTrack[], duration?: string): ReleaseTrack => ({
  ...t('', duration, 'Suite'),
  sub_tracks,
})

const release = (...tracklist: ReleaseTrack[]): Release => ({
  provider: 'discogs',
  id: 1,
  title: 'Record',
  artists: [{ name: 'Artist' }],
  tracklist,
})

const opened = (...rows: ReleaseTrack[]): ReleaseTrack[] =>
  openIndexRows(release(...rows)).tracklist

const lengths = (tracks: ReleaseTrack[]): (string | undefined)[][] =>
  tracks.map((track) => [track.position, track.duration])

describe('openIndexRows', () => {
  it('puts the tracks filed under an index row in its place', () => {
    const suite = index([t('A1', '6:00'), t('A2', '6:00')], '12:00')
    expect(lengths(opened(suite, t('A3', '3:00')))).toEqual([
      ['A1', '6:00'],
      ['A2', '6:00'],
      ['A3', '3:00'],
    ])
  })

  // On a compilation the act and the composer may be written on the row alone, and without them
  // the songs would be tagged with the artist of the record.
  it('credits the tracks as their row does, unless they carry credits of their own', () => {
    const credits = {
      artists: [{ name: 'Act' }],
      extraartists: [{ name: 'C', role: 'Composed By' }],
    }
    const own = {
      artists: [{ name: 'Guest' }],
      extraartists: [{ name: 'G', role: 'Written-By' }],
    }
    const suite = { ...index([t('A1'), { ...t('A2'), ...own }]), ...credits }
    expect(opened(suite)).toEqual([
      { ...t('A1'), ...credits },
      { ...t('A2'), ...own },
    ])
  })

  // Discogs writes the parts of a medley in every one of these ways.
  it.each([
    ['A1a', 'A1b', 'A1'],
    ['A1.a', 'A1.b', 'A1'],
    ['A2.1', 'A2.2', 'A2'],
    ['AA2.1', 'AA2.2', 'AA2'],
    ['LP1-A2.1', 'LP1-A2.2', 'LP1-A2'],
    ['6-25a', '6-25b', '6-25'],
    ['1a', '1b', '1'],
  ])('takes %s and %s, parts of one groove, as the single track %s', (first, second, position) => {
    const credits = {
      artists: [{ name: 'Composer' }],
      extraartists: [{ name: 'P', role: 'Producer' }],
    }
    const suite = { ...index([t(first, ''), t(second, '')], '5:10'), ...credits }
    expect(opened(suite)).toEqual([{ position, title: 'Suite', duration: '5:10', ...credits }])
  })

  // A number after the dot is a track of its own there, not a part.
  it.each([
    ['1.1', '1.2'],
    ['CD1.1', 'CD1.2'],
    ['1A', '1B'],
  ])('keeps %s and %s, tracks of a numbered disc, apart', (first, second) => {
    const suite = index([t(first, '2:00'), t(second, '3:00')], '5:00')
    expect(opened(suite).map((track) => track.position)).toEqual([first, second])
  })

  // The heading is no track of the groove, so the row's length is still the groove's.
  it('gives a groove the length of its row when a heading sits among its parts', () => {
    const suite = index([t('', undefined, 'Part one'), t('A1a', '2:00'), t('A1b')], '5:10')
    expect(lengths(opened(suite))).toEqual([['A1', '5:10']])
  })

  it('keeps a track whose inner rows are all headings', () => {
    const medley = { ...t('A1', '5:10'), sub_tracks: [t('', undefined, 'Intro')] }
    expect(lengths(opened(medley))).toEqual([['A1', '5:10']])
  })

  it('adds up the parts of a groove when the index row has no length', () => {
    expect(opened(index([t('A1a', '2:00'), t('A1b', '3:00')]))[0].duration).toBe('5:00')
  })

  it('leaves a groove unmeasured when one of its parts has no length', () => {
    expect(opened(index([t('A1a', '2:00'), t('A1b')]))[0].duration).toBeUndefined()
  })

  // The index length covers both grooves, so neither may claim it.
  it('gives each of two grooves under one index row only its own parts', () => {
    const parts = [t('A1a', '1:00'), t('A1b', '1:00'), t('A2a', '2:00'), t('A2b', '2:00')]
    expect(lengths(opened(index(parts, '6:00')))).toEqual([
      ['A1', '2:00'],
      ['A2', '4:00'],
    ])
  })

  it('hands back a release without index rows untouched', () => {
    const plain = release(t('A1', '3:00'))
    expect(openIndexRows(plain)).toBe(plain)
  })
})
