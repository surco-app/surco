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

const whole = ({ what, why }: { what: string; why: string }): string => `${what} · ${why}`

// The note only receives the programs that still use the original, never why. A program that
// was open follows the new file once it closes, and a conversion to FLAC changes only the
// extension, so claiming it "cannot follow" or that the file has "a new name" was false.
const falseClaims: Record<string, RegExp> = {
  es: /no puede pasar|nombre nuevo/i,
  ca: /no pot passar|nom nou/i,
  en: /cannot move|new name/i,
  fr: /ne peut pas|nouveau nom/i,
  de: /nicht .*wechseln|neuen Namen/i,
  it: /non può passare|nome nuovo/i,
  'pt-BR': /não consegue|nome novo/i,
  ja: /切り替えられない|新しい名前/,
}

describe('outcomes.originalHeld', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says only that a program still uses the kept original`, () => {
      const line = whole(locale.outcomes.originalHeld)
      expect(line).toContain('{{programs}}')
      expect(line).not.toMatch(falseClaims[code])
    })
  }
})

// A rename-only Update converted nothing: its note never says the file was converted.
const converted: Record<string, RegExp> = {
  es: /convirti/i,
  ca: /convert/i,
  en: /convert/i,
  fr: /converti/i,
  de: /konvertiert|umgewandelt/i,
  it: /convertit/i,
  'pt-BR': /convertid/i,
  ja: /変換/,
}

describe('outcomes.originalHeldRenamed', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says the file has its new name and a program still uses the original`, () => {
      const line = whole(locale.outcomes.originalHeldRenamed)
      expect(line).toContain('{{programs}}')
      expect(line).not.toMatch(converted[code])
    })
  }
})

// The note also follows a source kept on purpose (Apple Music plays it, a library could not
// be read), so it never claims the original could not be removed.
const couldNot: Record<string, RegExp> = {
  es: /no se pudo/i,
  ca: /no s'ha pogut/i,
  en: /could not|couldn't/i,
  fr: /n’a pas pu|n'a pas pu/i,
  de: /konnte nicht|nicht entfernt werden/i,
  it: /non è stato possibile/i,
  'pt-BR': /não foi possível/i,
  ja: /できず/,
}

describe('outcomes.originalKept', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says only that the original is still in its folder`, () => {
      const line = whole(locale.outcomes.originalKept)
      expect(line).not.toMatch(couldNot[code])
    })
  }
})

// Several programs can hold one file, and a verb after their names is in the singular.
describe('the programs a note names', () => {
  const { ja: _, ...conjugated } = locales
  for (const [code, { outcomes }] of Object.entries(conjugated)) {
    it(`${code} reads well for one program and for several`, () => {
      for (const { why } of [
        outcomes.originalHeld,
        outcomes.originalHeldRenamed,
        outcomes.nameHeld,
      ])
        expect(why).toMatch(/\{\{programs\}\}(,|$)/)
    })
  }
})
