import { describe, expect, it } from 'vitest'
import en from './locales/en.json'
import ja from './locales/ja.json'

// The deck shows one line or the other about the same program and the same track: a different
// word for "analysed" in each reads as two different states.
describe('the provisional grid line', () => {
  it('says analysed with the word of the not analysed line beside it', () => {
    expect(en.cueWave.notAnalysed).toContain('analysed')
    expect(en.cueWave.provisionalGrid).toContain('analysed')
    expect(ja.cueWave.notAnalysed).toContain('分析')
    expect(ja.cueWave.provisionalGrid).toContain('分析')
  })
})
