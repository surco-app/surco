import { describe, expect, it } from 'vitest'
import { CUE_QUANTIZE, DEFAULT_CUE_QUANTIZE, normalizeCueQuantize, quantizeOf } from './cueQuantize'

describe('normalizeCueQuantize', () => {
  it('keeps the bar and the beat, the two basic values rekordbox offers', () => {
    for (const unit of CUE_QUANTIZE) expect(normalizeCueQuantize(unit)).toBe(unit)
  })

  it('falls back to the bar for anything a hand-edited or older file holds, because the whole flow is counted in bars', () => {
    for (const value of [undefined, null, 0, 'half', 'Beat', 1, {}]) {
      expect(normalizeCueQuantize(value)).toBe(DEFAULT_CUE_QUANTIZE)
    }
    expect(DEFAULT_CUE_QUANTIZE).toBe('bar')
  })
})

describe('quantizeOf', () => {
  it('snaps to the beat on a track Surco analysed, whatever the setting, because its 1 is only a guess and a cue must not jump to a bar line', () => {
    for (const unit of CUE_QUANTIZE) expect(quantizeOf({ ownAnalysed: true }, unit)).toBe('beat')
  })

  it('follows the setting on any other track, so the DJ keeps the bars of a grid rekordbox analysed', () => {
    for (const unit of CUE_QUANTIZE) expect(quantizeOf({}, unit)).toBe(unit)
  })
})
