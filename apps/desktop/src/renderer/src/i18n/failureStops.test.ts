import { describe, expect, it } from 'vitest'
import ca from './locales/ca.json'
import de from './locales/de.json'
import en from './locales/en.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it_ from './locales/it.json'
import ja from './locales/ja.json'
import pt from './locales/pt-BR.json'

const LOCALES = { ca, de, en, es, fr, it: it_, ja, 'pt-BR': pt }

// What a section, a deck or a window says when it fails is a note of one sentence beside its mark.
// Some kept the full stop they had as a toast, and the same kind of note read in two ways.
describe('a failure said where it happens', () => {
  it.each(Object.entries(LOCALES))('ends in no full stop in %s', (_, l) => {
    const { gridReview, gridBatch, reviewRun } = l.editor.cues
    const said = [
      l.errors.draggedCover,
      l.errors.statsImage,
      l.errors.qualityReport,
      l.notices.noAudioFound,
      l.editor.libraryCheckFailed,
      l.editor.libraryCheckFailedEngine,
      l.player.cannotOpen,
      l.player.cannotOpenShort,
      l.player.cannotOpenFile,
      l.player.cutOut,
      l.player.cutOutShort,
      l.player.cutOutFile,
      gridReview.notReviewed,
      gridBatch.notReviewed_other,
      gridBatch.stillListed_other,
      gridBatch.stillListedShort_other,
      reviewRun.notReviewed_other,
    ]
    for (const text of said) expect(text).not.toMatch(/[.。]$/)
  })
})
