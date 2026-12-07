import { describe, expect, it } from 'vitest'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it_ from './locales/it.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

const locales = { ca, de, en, es, fr, it: it_, ja, 'pt-BR': ptBR }

// The player already calls a deck by one word per language (platine in French, plato in
// Spanish), and the name of the reference deck group must use it, or a screen reader says
// two words for the same thing.
describe('player.fitDeck', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} uses the word the decks are named with`, () => {
      const word = locale.editor.matchingMixDeck.replace('{{letter}}', '').trim()
      expect(locale.player.fitDeck.toLowerCase()).toContain(word.toLowerCase())
    })
  }
})
