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

// The properties summary read "16 Bit" in English beside a bit-depth menu that says
// "16-bit": one depth written two ways on the same screen.
describe('editor.propBitDepthValue', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} writes a bit depth the way the bit-depth choices do`, () => {
      for (const bits of ['16', '24'] as const) {
        expect(locale.editor.propBitDepthValue.replace('{{bits}}', bits)).toBe(
          locale.settings.bitDepths[bits],
        )
      }
    })
  }
})
