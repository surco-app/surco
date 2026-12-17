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
// audios sit apart: the confirm must not promise the DJ that the cues stay as they are.
describe('the confirm of removing copies', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    it(`does not say the cues are left alone in ${lang}`, () => {
      const untouched = strings.musicReview.confirm.untouched
      expect(untouched).not.toMatch(/cue|キュー/i)
    })
  }
})
