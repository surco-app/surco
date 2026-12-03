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

// A playlist reads empty this way when its NAS or drive is unplugged, so "aren't on the
// disk" pointed at the wrong place and read like a translation. The line says only that
// the files can't be found, short, as the DJ would say it.
describe('sidebar.search.away', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says the files can't be found without naming a disk`, () => {
      const line = locale.sidebar.search.away
      expect(line).not.toMatch(/disk|disco|Festplatte|disque|disc\b|ディスク/i)
      expect(line.length).toBeLessThanOrEqual(36)
    })
  }
})
