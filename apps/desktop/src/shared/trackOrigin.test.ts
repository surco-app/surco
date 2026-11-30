import { describe, expect, it } from 'vitest'
import {
  fromReadOnlyProgram,
  isFrom,
  isLibraryTrack,
  keepsOwnFormat,
  type TrackOrigin,
  withPrograms,
} from './trackOrigin'

describe('isFrom', () => {
  it('is true only for the programs the track arrived from, so a Serato row blocks and a loose file does not', () => {
    const track: TrackOrigin = { programs: ['serato', 'rekordbox'] }
    expect(isFrom(track, 'serato')).toBe(true)
    expect(isFrom(track, 'rekordbox')).toBe(true)
    expect(isFrom(track, 'traktor')).toBe(false)
    expect(isFrom(track, 'engine')).toBe(false)
  })

  it('is false for a track with no programs at all', () => {
    expect(isFrom({}, 'rekordbox')).toBe(false)
    expect(isFrom({ programs: [] }, 'serato')).toBe(false)
  })
})

describe('fromReadOnlyProgram', () => {
  it('is true when any program the track came from cannot be written, so its file is never rewritten behind that program', () => {
    expect(fromReadOnlyProgram({ programs: ['rekordbox', 'serato'] })).toBe(true)
    expect(fromReadOnlyProgram({ programs: ['rekordbox', 'traktor', 'engine'] })).toBe(false)
    expect(fromReadOnlyProgram({ programs: [] })).toBe(false)
    expect(fromReadOnlyProgram({})).toBe(false)
  })
})

describe('withPrograms', () => {
  it('adds a program once, so opening the same file from a library twice does not repeat it', () => {
    expect(withPrograms({ programs: ['traktor'] }, ['traktor', 'serato', 'serato'])).toEqual([
      'traktor',
      'serato',
    ])
  })

  it('keeps the order the programs arrived in', () => {
    expect(withPrograms({ programs: ['serato'] }, ['rekordbox', 'engine'])).toEqual([
      'serato',
      'rekordbox',
      'engine',
    ])
    expect(withPrograms({}, ['engine', 'rekordbox'])).toEqual(['engine', 'rekordbox'])
  })

  it('leaves the track it reads from untouched', () => {
    const track = { programs: ['rekordbox' as const] }
    withPrograms(track, ['serato'])
    expect(track.programs).toEqual(['rekordbox'])
  })
})

describe('keepsOwnFormat', () => {
  it('holds for a track a DJ program or Music lists, which the DJ organises rather than converts', () => {
    expect(keepsOwnFormat({ programs: ['traktor'] })).toBe(true)
    expect(keepsOwnFormat({ fromAppleMusic: true })).toBe(true)
  })

  it('does not hold for a loose file, which converts to the Settings format', () => {
    expect(keepsOwnFormat({})).toBe(false)
    expect(keepsOwnFormat({ programs: [] })).toBe(false)
  })
})

describe('isLibraryTrack', () => {
  it('holds for a row a program or Music lists, and for a loose row main found a library using', () => {
    expect(isLibraryTrack({ programs: ['rekordbox'] })).toBe(true)
    expect(isLibraryTrack({ fromAppleMusic: true })).toBe(true)
    expect(isLibraryTrack({ held: 'listed' })).toBe(true)
  })

  // Until main answers the row is loose: main still finds the library itself at conversion.
  it('does not hold for a loose row main cleared or has not answered for yet', () => {
    expect(isLibraryTrack({})).toBe(false)
    expect(isLibraryTrack({ held: false })).toBe(false)
  })

  // Doubt proves nothing about a download: a closed Music whose saved library has a track of
  // that name, or a library that could not be read. Marked library, the job made main convert
  // a download in its own folder and retire it; main still keeps it in place for a copy.
  it('does not hold for a loose row whose library could not be checked', () => {
    expect(isLibraryTrack({ held: 'unverified' })).toBe(false)
  })
})
