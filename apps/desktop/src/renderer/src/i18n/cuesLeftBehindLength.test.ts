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

// The maximized editor shows the reason on one clipped line: Serato's must not be cut sooner
// than the reasons the notice already holds, the offsets read with a four-digit figure.
describe('Serato’s left-behind reason fits where the other reasons fit', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    it(`keeps the ${lang} sentence no longer than its longest reason`, () => {
      const r = strings.editor.cues.replaced
      const longest = Math.max(
        ...[r.noMatch, r.drift, r.unreadable, r.offByLater, r.offByEarlier].map(
          (s) => [...s.replace('{{ms}}', '1200')].length,
        ),
      )
      expect([...r.cuesLeftBehind].length, r.cuesLeftBehind).toBeLessThanOrEqual(longest)
    })
  }
})
