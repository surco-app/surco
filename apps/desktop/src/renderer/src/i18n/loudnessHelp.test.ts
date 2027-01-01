import { describe, expect, it } from 'vitest'
import { GOOD_LIMITS } from '../lib/quality'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import itIT from './locales/it.json'
import ja from './locales/ja.json'
import ptBR from './locales/pt-BR.json'

// A user wrote in: the loudness figures meant nothing to someone still learning what a
// good value looks like, and there was no way to tell which ones a Surco setting could
// still fix from the ones already baked into the master. Every metric now states its
// good band and what can be done about it.
//
// Asserted against the locale rather than a render: the modal is a flat map over
// METRICS, so what can actually break is a missing or drifted string — and mounting
// ModalShell here installs a focus trap that leaks into the next test file's globals.
describe('loudness help copy', () => {
  const METRICS = ['Lufs', 'Peak', 'Range', 'Crest', 'Balance', 'Dc', 'Noise']
  const editor = en.editor as Record<string, unknown>
  const LOCALES = [es, en, de, fr, ptBR, ca, itIT, ja]

  it('gives every metric a definition, a good range and a fix note', () => {
    for (const m of METRICS) {
      expect(editor[`loudness${m}Help`], `loudness${m}Help`).toBeTruthy()
      expect(editor[`loudnessRange${m}`], `loudnessRange${m}`).toBeTruthy()
      expect(editor[`loudnessFix${m}`], `loudnessFix${m}`).toBeTruthy()
    }
  })

  // The copy writes the limits out by hand, so each is looked up here from the ones that
  // colour the figures: with one of the two changed alone, the help would say one thing
  // and the mark beside the number another.
  it('quotes the same thresholds the figures are graded against', () => {
    const { lufs, truePeak, range, crest, balance, dcPercent, noise } = GOOD_LIMITS
    const quotes = (limit: number, unit: string): RegExp =>
      new RegExp(`(^|[^\\d.,-])${String(limit).replace('.', '[.,]')}\\s?${unit}`)
    for (const { editor } of LOCALES) {
      expect(editor.loudnessRangeLufs).toMatch(new RegExp(`${lufs.min}\\D+${lufs.max} LUFS`))
      expect(editor.loudnessRangePeak).toMatch(quotes(truePeak, 'dBTP'))
      expect(editor.loudnessRangeRange).toMatch(quotes(range, 'LU'))
      expect(editor.loudnessRangeCrest).toMatch(quotes(crest, 'dB'))
      expect(editor.loudnessRangeBalance).toMatch(quotes(balance, 'dB'))
      expect(editor.loudnessRangeDc).toMatch(quotes(dcPercent, '%'))
      expect(editor.loudnessRangeNoise).toMatch(quotes(noise, 'dB'))
    }
  })

  // The other half of the request: say plainly when nothing in the app will change a
  // figure, so the user stops hunting for a setting that does not exist. Range and dynamics
  // are properties of the master, and normalizing moves the level, not the spread. The noise
  // floor is not among them: vinyl repair's background noise lowers it on a rip.
  it('marks the two metrics no setting can change', () => {
    for (const m of ['Range', 'Crest']) {
      expect(editor[`loudnessFix${m}`], `loudnessFix${m}`).toMatch(/not fixable/i)
    }
  })

  // By the name the section carries, or the DJ looks for one that is not in the editor.
  it('points the fixable ones at the setting that fixes them', () => {
    for (const locale of [en, de]) {
      for (const fix of ['loudnessFixDc', 'loudnessFixLufs', 'loudnessFixPeak'] as const) {
        expect(locale.editor[fix]).toContain(locale.normalize.title)
      }
    }
  })

  // Same reasoning as the DC checkbox below: the balance note names the per-channel box by
  // the label the editor's picker gives it, in every language.
  it('names the per-channel checkbox exactly as the checkbox reads, in every language', () => {
    for (const locale of LOCALES) {
      expect(locale.editor.loudnessFixBalance).toContain(locale.normalize.picker.perChannel)
    }
  })

  // The help sends the DJ looking for a checkbox by name; if that name is not the one the
  // checkbox actually carries, they scan the section and conclude the option is missing.
  it('names the DC checkbox exactly as the checkbox reads, in every language', () => {
    for (const locale of LOCALES) {
      expect(locale.editor.loudnessFixDc).toContain(locale.normalize.picker.removeDc)
    }
  })
})
