import { describe, expect, it } from 'vitest'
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

  // The quoted bands have to be the ones lib/quality.ts colours the pills with, or the
  // copy would tell the user one thing while the dot beside the number says another.
  it('quotes the same thresholds the pills grade against', () => {
    for (const locale of LOCALES) {
      expect(locale.editor.loudnessRangeLufs).toMatch(/-16\D+-8 LUFS/)
      expect(locale.editor.loudnessRangePeak).toContain('-1 dBTP')
      expect(locale.editor.loudnessRangeRange).toMatch(/(^|\D)3 LU/)
      expect(locale.editor.loudnessRangeDc).toMatch(/0[.,]2/)
      expect(locale.editor.loudnessRangeNoise).toContain('-45 dB')
      expect(locale.editor.loudnessRangeCrest).toMatch(/(^|\D)8 dB/)
      expect(locale.editor.loudnessRangeCrest).not.toContain('12')
      expect(locale.editor.loudnessRangeBalance).toMatch(/(^|\D)1 dB/)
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

  it('points the fixable ones at the setting that fixes them', () => {
    expect(editor.loudnessFixDc).toMatch(/normalization/i)
    expect(editor.loudnessFixLufs).toMatch(/normalization/i)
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
