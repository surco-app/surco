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

// Cuadrar's button is 192 px and its words get 158 of them beside the icon, at 12 px. Each
// budget is the columns of that language's longest words measured in the system font with the
// widest figures there are (888 ms, a tempo of 188,5, VirtualDJ), all of them within 152 px,
// so a few pixels of the font's own rounding still fit. Words past it are cut, never shortened
// by an ellipsis, so they are written shorter instead.
const BUDGET: Record<keyof typeof LOCALES, number> = {
  es: 25,
  en: 23,
  ca: 24,
  de: 25,
  fr: 24,
  it: 24,
  'pt-BR': 22,
  ja: 24,
}

const WIDEST: Record<string, string> = {
  ms: '888',
  heard: '188,5',
  bpm: '188,5',
  program: 'VirtualDJ',
}

const filled = (text: string, key: string): string =>
  text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) =>
    key === 'adjusted' && name === 'ms' ? '888 → 888 ms' : WIDEST[name],
  )

describe('Cuadrar’s words fit its button whole in every language', () => {
  for (const [lang, strings] of Object.entries(LOCALES)) {
    const words: Record<string, string> = strings.editor.cues.grid.result.words
    it.each(Object.entries(words))(`keeps the ${lang} %s words within the button`, (key, text) => {
      const shown = filled(text, key)
      expect(columns(shown), shown).toBeLessThanOrEqual(BUDGET[lang as keyof typeof LOCALES])
    })
  }

  // A grid off the beats asks for the press: the word and what it would mend share the room.
  for (const [lang, strings] of Object.entries(LOCALES)) {
    const { fit, result } = strings.editor.cues.grid
    it.each(['off', 'offTempo'] as const)(
      `keeps the ${lang} word and its %s words within the button`,
      (key) => {
        const shown = `${fit} ${filled(result.words[key], key)}`
        expect(columns(shown), shown).toBeLessThanOrEqual(BUDGET[lang as keyof typeof LOCALES])
      },
    )
  }
})
