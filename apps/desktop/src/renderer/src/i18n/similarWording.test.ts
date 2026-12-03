import { describe, expect, it } from 'vitest'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import fr from './locales/fr.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

const similarCopy = (locale: typeof ca) => [
  locale.header.sweepSimilar,
  locale.trackList.context.similar,
  locale.editor.matchingSimilar,
  locale.editor.matchingSimilarSize,
  locale.editor.matchingSimilarEnable,
  locale.settings.similarSound,
  locale.settings.similarSoundHint,
  locale.confirm.similarTitle,
  locale.confirm.similarMessage,
  locale.confirm.similarConfirm,
  locale.confirm.similarCancel,
]

// The checkbox, the invitation and the dialog describe the same download; read side by side,
// two words for one thing look like two different things.
describe('the Suenan parecido copy', () => {
  it('says baixar and pistes in Catalan, as the rest of the app does', () => {
    const text = similarCopy(ca).join(' ')
    expect(text).not.toMatch(/[Dd]escarreg/)
    expect(text).not.toMatch(/\bpeces\b/)
  })

  it('writes megabytes as Mo in French everywhere it names the size', () => {
    const text = similarCopy(fr).join(' ')
    expect(text).not.toMatch(/\bMB\b/)
    expect(fr.editor.matchingSimilarSize).toBe('{{mb}} Mo')
  })

  it('says a sua in Brazilian Portuguese, as the rest of the app does', () => {
    expect(similarCopy(ptBR).join(' ')).not.toMatch(/(?<!\ba) sua música/)
  })

  it('quotes the feature name in German with „“ like every other German string', () => {
    const text = similarCopy(de).join(' ')
    expect(text).not.toMatch(/[«»]/)
    expect(de.confirm.similarTitle).toContain('„Klingt ähnlich“')
  })

  it('quotes the feature name with “” in English and Brazilian Portuguese like their other strings', () => {
    for (const locale of [en, ptBR]) expect(similarCopy(locale).join(' ')).not.toMatch(/[«»]/)
    expect(en.confirm.similarTitle).toContain('“Sound alike”')
    expect(ptBR.confirm.similarTitle).toContain('“Soam parecido”')
  })

  it('spaces the French « » inside, like every other French quote', () => {
    expect(fr.confirm.similarTitle).toContain('« Sonnent pareil »')
  })

  it('names the feature the same way in Japanese in the task pill, the sheet, the dialog, Settings and the menu', () => {
    expect(ja.header.sweepSimilar).toBe(ja.editor.matchingSimilar)
    expect(ja.confirm.similarTitle).toContain(`「${ja.editor.matchingSimilar}」`)
    expect(ja.settings.similarSound).toContain(ja.editor.matchingSimilar)
    expect(ja.trackList.context.similar).toContain(ja.editor.matchingSimilar)
  })
})
