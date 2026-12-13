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

const columns = (text: string): number =>
  [...text].reduce((sum, ch) => sum + (/[　-鿿＀-￯]/.test(ch) ? 2 : 1), 0)

describe('labels in narrow slots fit whole in every language, so none is cut or wrapped', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    it(`keeps the ${lang} settings search hint as short as the French one, the longest that shows whole`, () => {
      const hint = strings.settings.searchField.placeholder
      expect(columns(hint), hint).toBeLessThanOrEqual(columns('Chercher un réglage'))
    })

    it(`keeps the ${lang} review field header on one line like «Field»`, () => {
      const header = strings.musicReview.detail.field
      expect(columns(header), header).toBeLessThanOrEqual(columns('Field'))
    })
  }
})
