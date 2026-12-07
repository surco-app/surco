import { describe, expect, it } from 'vitest'
import en from './locales/en.json'
import fr from './locales/fr.json'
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

// The pill sits beside the waiting filter and the provisional grid line: the same state must
// read with the same word, and in French with the apostrophe the rest of the app uses.
describe('the rekordbox awaiting pill', () => {
  it('says analysed in Japanese with the word of the filter beside it', () => {
    expect(ja.sidebar.filter.awaitingRekordbox).toContain('分析')
    for (const line of Object.values(ja.rekordboxAwaiting)) expect(line).not.toContain('解析')
  })

  it('uses the curly apostrophe in French', () => {
    for (const line of Object.values(fr.rekordboxAwaiting)) expect(line).not.toContain("'")
  })
})
