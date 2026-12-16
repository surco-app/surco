import { describe, expect, it } from 'vitest'
import { analysedOtherAudio } from './otherAudio'

describe('analysedOtherAudio', () => {
  it('tells an analysis of the same recording at another speed, whose grid, wave and phrases sit on another timeline than the file that plays', () => {
    expect(analysedOtherAudio({ analysisMs: 389_170, fileMs: 411_340 })).toBe(true)
    expect(analysedOtherAudio({ analysisMs: 411_340, fileMs: 389_170 })).toBe(true)
  })

  it('takes an analysis of this very file as its own, as the program and Surco read a few frames apart', () => {
    expect(analysedOtherAudio({ analysisMs: 411_300, fileMs: 411_340 })).toBe(false)
  })

  it('draws the line at 2 % of the file, under the gap of a pitched master and over any decode difference', () => {
    expect(analysedOtherAudio({ analysisMs: 102_000, fileMs: 100_000 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 102_100, fileMs: 100_000 })).toBe(true)
    expect(analysedOtherAudio({ analysisMs: 97_900, fileMs: 100_000 })).toBe(true)
  })

  it('says nothing when either length is unknown, so a track with no wave of its own read or not yet decoded behaves as before', () => {
    expect(analysedOtherAudio({ fileMs: 411_340 })).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 389_170 })).toBe(false)
    expect(analysedOtherAudio({})).toBe(false)
    expect(analysedOtherAudio({ analysisMs: 389_170, fileMs: 0 })).toBe(false)
  })
})
