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

// It takes the place of the Undo button in the line, so the same word there reads as the button
// still waiting for a press.
describe('what was undone is not said with the word of the Undo button', () => {
  for (const [lang, { notices }] of Object.entries(LOCALES)) {
    it.each(['undone', 'undoUnanswered'] as const)(`${lang} %s`, (key) => {
      expect(notices[key].toLowerCase().split(' ')).not.toContain(notices.undo.toLowerCase())
    })
  }
})
