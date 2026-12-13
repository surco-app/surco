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

// The note under a removed duplicate says why the file stays. Listing only some DJ programs
// implied the others don't keep it, which is false: any of the five can use the file, so the
// line names none of them and says only that a DJ program does.
describe('activity.reviewDuplicateFileUsed', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says a DJ program keeps the file without naming some of them, since any of the five can`, () => {
      const line = locale.activity.reviewDuplicateFileUsed
      expect(line).not.toMatch(/rekordbox|Engine DJ|Traktor|Serato|VirtualDJ/)
    })
  }
})
