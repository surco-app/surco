import { describe, expect, it } from 'vitest'
import { bpmText, emptyMetadata, METADATA_KEYS, searchHintsOf } from './metadata'
import type { TrackMetadata } from './types'

// A track with every metadata field carrying a value — the exact state the editor's
// "Clear all metadata" must fully reset. Built explicitly (not from emptyMetadata) so a
// field added to TrackMetadata but forgotten in the SSOT surfaces here as a value that
// survives the clear, instead of shipping as a silent "clear doesn't clear" bug.
const FULLY_TAGGED: TrackMetadata = {
  title: 'Track',
  artist: 'Artist',
  album: 'Album',
  albumArtist: 'Album Artist',
  year: '2020',
  genre: 'House',
  grouping: 'Group',
  comment: 'Comment',
  trackNumber: '3',
  discNumber: '1',
  bpm: '128',
  key: '8A',
  publisher: 'Label',
  catalogNumber: 'CAT001',
  remixArtist: 'Remixer',
  discogsReleaseId: '12345',
  rating: '5',
  composer: 'Composer',
  isrc: 'USRC17607839',
  mixName: 'Club Mix',
  originalYear: '2019',
  originalArtist: 'Original Artist',
  lyricist: 'Lyricist',
  conductor: 'Conductor',
  trackTotal: '12',
  discTotal: '2',
  copyright: '(P) Label',
  encodedBy: 'Encoder',
  compilation: '1',
  mood: 'Dark',
  energy: '4',
  style: 'Deep House',
  country: 'Spain',
  mediaType: 'Vinyl, 12"',
  discogsUrl: 'https://www.discogs.com/release/6294',
  quality: 'Good',
}

describe('emptyMetadata', () => {
  it('empties every field so a cleared track truly starts blank', () => {
    // Spread the clear over a fully-tagged track: any field the SSOT omits keeps its
    // original value here and fails the assertion below.
    const cleared = { ...FULLY_TAGGED, ...emptyMetadata() }
    for (const key of Object.keys(FULLY_TAGGED) as (keyof TrackMetadata)[]) {
      expect(cleared[key], `${key} was not cleared`).toBe('')
    }
  })

  it('covers exactly the TrackMetadata fields, no more and no less', () => {
    expect(new Set(METADATA_KEYS)).toEqual(new Set(Object.keys(FULLY_TAGGED)))
  })
})

describe('searchHintsOf', () => {
  // A provider search is biased by artist/title and pinned by the catalog number; the
  // album rides along for the album-first setting, which the main process applies. The
  // other tags would only add noise, so the hints carry exactly these fields.
  it('carries artist, title, album, year and catalog number from the metadata', () => {
    expect(searchHintsOf(FULLY_TAGGED)).toEqual({
      artist: 'Artist',
      title: 'Track',
      album: 'Album',
      year: '2020',
      catalogNumber: 'CAT001',
      isrc: 'USRC17607839',
    })
  })

  // A catalog lists a release by its year alone, so a full date narrows to the year.
  it('carries the year of a track dated to the day', () => {
    expect(searchHintsOf({ ...FULLY_TAGGED, year: '2010-03-29' }).year).toBe('2010')
  })

  // Deezer's ISRC lookup is exact-identity, so it needs the file's own tag verbatim,
  // unlike the fuzzy text hints above.
  it('carries the tag ISRC so the Deezer provider can resolve the exact recording', () => {
    const hints = searchHintsOf({ ...FULLY_TAGGED, isrc: 'ES5022600597' })
    expect(hints.isrc).toBe('ES5022600597')
  })
})

describe('bpmText', () => {
  it('turns the comma a European keyboard types into a point, so the tempo parses as a number', () => {
    expect(bpmText('128,5')).toBe('128.5')
  })

  it('trims the padding around the tempo', () => {
    expect(bpmText(' 128.5 ')).toBe('128.5')
  })

  it('leaves an empty or non-numeric value alone: validating is not its job', () => {
    expect(bpmText('')).toBe('')
    expect(bpmText('abc')).toBe('abc')
  })
})
