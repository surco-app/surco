import { describe, expect, it } from 'vitest'
import { analysedOtherAudio, audioUnproven, shiftedAudio } from './otherAudio'

describe('analysedOtherAudio', () => {
  it('tells an analysis of the same recording at another speed, whose grid, wave and phrases sit on another timeline than the file that plays', () => {
    expect(analysedOtherAudio({ analysisMs: 389_170, fileMs: 411_340 })).toBe(true)
    expect(analysedOtherAudio({ analysisMs: 411_340, fileMs: 389_170 })).toBe(true)
  })

  it('takes an analysis of this very file as its own, as the program and Surco read a few frames apart', () => {
    expect(analysedOtherAudio({ analysisMs: 411_300, fileMs: 411_340 })).toBe(false)
  })

  it('draws the line at 2 % of the file, under the gap of a pitched master', () => {
    expect(analysedOtherAudio({ analysisMs: 102_000, fileMs: 100_000 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 102_100, fileMs: 100_000 })).toBe(true)
    expect(analysedOtherAudio({ analysisMs: 97_900, fileMs: 100_000 })).toBe(true)
  })

  // MP3 carries 64 ms of encoder delay (130 ms at 8 kHz) and M4A about 50 ms that the program
  // does not trim: on a file of a few seconds that alone is over 2 %, and the file is its own.
  it('takes a short file as its own when the two lengths are a codec delay apart', () => {
    expect(analysedOtherAudio({ analysisMs: 1_330, fileMs: 1_200 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 3_064, fileMs: 3_000 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 3_054, fileMs: 3_000 })).toBe(false)
  })

  it('tells another audio on a short track once the lengths are over a second apart', () => {
    expect(analysedOtherAudio({ analysisMs: 31_500, fileMs: 30_000 })).toBe(true)
  })

  it('says nothing when either length is unknown, so a track with no wave of its own read or not yet decoded behaves as before', () => {
    expect(analysedOtherAudio({ fileMs: 411_340 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 389_170 })).toBe(false)
    expect(analysedOtherAudio({})).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 389_170, fileMs: 0 })).toBe(false)
  })
})

// Auto writes only on an analysis it knows is of the file: one of known length against a file
// whose length is not known yet could be another audio's.
describe('audioUnproven', () => {
  it('holds while the analysis has a length and the file none known', () => {
    expect(audioUnproven({ analysisMs: 389_170 })).toBe(true)
    expect(audioUnproven({ analysisMs: 389_170, fileMs: 0 })).toBe(true)
  })

  it('does not hold once both are known, or when the program gives no length to compare', () => {
    expect(audioUnproven({ analysisMs: 389_170, fileMs: 389_200 })).toBe(false)
    expect(audioUnproven({ fileMs: 411_340 })).toBe(false)
    expect(audioUnproven({})).toBe(false)
  })
})

// A file edited after rekordbox analysed it can move its audio by a fraction of a second, far
// under the coarse check, and the grid and cues land beside the beats all the same.
describe('shiftedAudio', () => {
  it('tells an AIFF whose analysis is 132 ms shorter than the file, as Music After Death was', () => {
    expect(shiftedAudio({ analysisMs: 300_000, fileMs: 300_132, format: 'lossless' })).toBe(true)
  })

  it('takes an MP3 64 ms shorter than its analysis as its own: that is the codec delay rekordbox keeps', () => {
    expect(shiftedAudio({ analysisMs: 300_064, fileMs: 300_000, format: 'mp3' })).toBe(false)
  })

  it('leaves to the coarse check an analysis of another audio altogether', () => {
    expect(shiftedAudio({ analysisMs: 389_170, fileMs: 411_340, format: 'lossless' })).toBe(false)
  })

  it('tells nothing while the length of the file is not known', () => {
    expect(shiftedAudio({ analysisMs: 300_000, format: 'lossless' })).toBe(false)
    expect(shiftedAudio({ fileMs: 300_132, format: 'lossless' })).toBe(false)
  })
})
