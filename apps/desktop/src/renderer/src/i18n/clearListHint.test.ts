import { describe, expect, it } from 'vitest'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it_ from './locales/it.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

// The word each language counts them with in the line, so the DJ knows which ones it means.
const warning = [
  [ca, 'avís'],
  [de, 'Hinweis'],
  [en, 'warning'],
  [es, 'aviso'],
  [fr, 'avertissement'],
  [it_, 'avviso'],
  [ja, '警告'],
  [ptBR, 'aviso'],
] as const

describe('settings.clearListAfterConvertHint', () => {
  // Told only of the failed ones, the DJ would take a track that stays for one that failed.
  it.each(warning)('says that the ones with a warning stay too', (locale, word) => {
    expect(locale.header.batchWarned_one).toContain(word)
    expect(JSON.stringify(locale)).toMatch(
      new RegExp(`"clearListAfterConvertHint":"[^"]*${word}[^"]*"`),
    )
  })
})
