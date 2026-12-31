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

    // The empty artwork well is 96 px wide, and its text broke over three lines.
    it(`keeps the ${lang} text of the empty artwork well on one line`, () => {
      const { coverAdd } = strings.editor
      expect(columns(coverAdd), coverAdd).toBeLessThanOrEqual(columns('Añadir carátula'))
    })

    // The player's plays column is as wide as «Wiederg.», the widest of the eight in its type
    // (49 px), and the sort arrow beside it.
    it(`keeps the ${lang} name of the plays column whole beside its arrow`, () => {
      const { plays } = strings.trackList.columns
      expect(columns(plays), plays).toBeLessThanOrEqual(columns('Wiederg.'))
    })

    // Both fill the same To review row and the same editor notice, where the no-better reason is
    // seen whole at the narrowest window.
    it(`keeps the ${lang} reason that sends a track to the editor no wider than the no-better one`, () => {
      const { inEditor, noBetter } = strings.editor.cues.gridBatch
      expect(columns(inEditor), inEditor).toBeLessThanOrEqual(columns(noBetter))
    })

    // They share the title's line from 368 px up, where they show (OutputNameSection). The Spanish and the French
    // ones, the widest, take about 360 px of it.
    it(`keeps the ${lang} output name actions on their title's line`, () => {
      const { outputName, regenerate, changePattern } = strings.editor
      const line = outputName + regenerate + changePattern
      expect(columns(line), line).toBeLessThanOrEqual(
        columns('Nom de sortieRéinitialiserChanger le modèle'),
      )
    })

    // Below that width only the icons stay beside it, and at 197 px, the narrowest editor, they
    // leave the Spanish title 4 px to spare.
    it(`keeps the ${lang} output name title whole beside the two icons`, () => {
      const title = strings.editor.outputName
      expect(columns(title), title).toBeLessThanOrEqual(columns('Nombre de salida'))
    })

    // At 197 px the options go in two columns of 97 px in small type, where the Italian word
    // takes 83 of the 89 px inside; a longer one would leave its segment.
    it(`keeps every word of the ${lang} volume options inside its segment`, () => {
      const { mode, option, preset } = strings.normalize
      const labels = [
        mode.none,
        option.peak,
        preset.streaming,
        preset.club,
        preset.custom,
        ...Object.values(strings.side.volume),
      ]
      for (const word of labels.flatMap((label) => label.split(' ')))
        expect(columns(word), word).toBeLessThanOrEqual(columns('Personalizzato'))
    })

    // Both vinyl rows go in two columns of 97 px at the narrowest editor, 81 px inside, where
    // «Standard», the widest, takes 59 px in the same type the other row has.
    it(`keeps the ${lang} vinyl options whole and in one size at the narrowest editor`, () => {
      const { mode, noiseMode } = strings.declick
      for (const label of [...Object.values(mode), ...Object.values(noiseMode)])
        expect(columns(label), label).toBeLessThanOrEqual(columns('Désactivé'))
    })

    it(`keeps the ${lang} review field header on one line like «Field»`, () => {
      const header = strings.musicReview.detail.field
      expect(columns(header), header).toBeLessThanOrEqual(columns('Field'))
    })
  }
})
