import { describe, expect, it } from 'vitest'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import itIT from './locales/it.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

const LOCALES = { de, en, es, fr, ja, 'pt-BR': ptBR, ca, it: itIT }

// The sort menu's last item makes the order on screen the playlist's own order in the DJ
// program. Named «Renumber» it read as the ⋯ menu's «Number tracks in list order», which
// writes the track number tag into the files, so a DJ could pick the one that touches files
// thinking it only reorders the playlist. Neither it nor its note may speak of numbering.
// It sits in the sort menu, which already says which order, so a few words are enough.
const NUMBERING = /num|番号|振/i
const MOST_WORDS = 3
const MOST_JA_CHARS = 8

describe('saving the playlist order never reads as numbering the tracks', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    it(`keeps numbering out of its name and its search note in ${lang}`, () => {
      expect(strings.trackList.renumber.label).not.toMatch(NUMBERING)
      expect(strings.trackList.renumber.search).not.toMatch(NUMBERING)
    })

    it(`keeps its name short in ${lang}`, () => {
      const label = strings.trackList.renumber.label
      if (lang === 'ja') expect(label.length).toBeLessThanOrEqual(MOST_JA_CHARS)
      else expect(label.split(' ').length).toBeLessThanOrEqual(MOST_WORDS)
    })
  }
})
