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

// Removing a copy a DJ library holds moves its cues to the kept file, shifted when the two
// audios sit apart, and rekordbox analyses a copy of another master again, BPM and key with it.
// Only the rating is never written: the confirm promises nothing else.
describe('the confirm of removing copies', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    it(`says only the rating is left alone in ${lang}`, () => {
      const untouched = strings.musicReview.confirm.untouched
      expect(untouched).not.toMatch(/cue|キュー|BPM|key|キー|ton/i)
    })
  }
})
