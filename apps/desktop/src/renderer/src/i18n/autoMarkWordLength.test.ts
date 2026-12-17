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

// Auto marcar's box is as wide as its word, and the folded header gives the flow picker the room
// the widest word leaves (flowPickerRoom.ts): Catalan's, 21 columns and 140.8 px. A longer word in
// any language would push Cuadrar onto another line at the narrowest folded panel.
describe('Auto marcar’s word stays within the width the header is laid out for', () => {
  it.each(Object.entries(LOCALES))(
    'keeps the %s word no longer than Catalan’s',
    (_lang, strings) => {
      expect(columns(strings.editor.cues.auto.button)).toBeLessThanOrEqual(
        columns(ca.editor.cues.auto.button),
      )
    },
  )
})
