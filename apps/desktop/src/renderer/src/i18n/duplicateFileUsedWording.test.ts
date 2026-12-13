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

// The note under a removed duplicate says why the file stays. Listing only some DJ programs
// implied the others don't keep it, which is false: any of the five can use the file, so the
// line names none of them and says only that a DJ program does.
describe('activity.reviewDuplicateFileUsed', () => {
  for (const [code, locale] of Object.entries(locales)) {
    it(`${code} says a DJ program keeps the file without naming some of them, since any of the five can`, () => {
      const line = locale.activity.reviewDuplicateFileUsed
      expect(line).not.toMatch(/rekordbox|Engine DJ|Traktor|Serato|VirtualDJ/)
    })
  }
})

// Revisar writes to all five DJ programs, so a text that lists three of them told a DJ with
// Serato or VirtualDJ that their library was left out. These lines name none of them.
describe('review texts that used to list rekordbox, Engine DJ and Traktor', () => {
  const keys = [
    'musicReview.confirm.trash',
    'musicReview.confirm.libraries',
    'musicReview.done.librariesUntouched',
    'musicReview.done.libraryFailed',
    'musicReview.done.where.kept_one',
    'musicReview.done.where.kept_other',
    'musicReview.phase.libraries',
    'listReview.confirm.playlists',
    'listReview.confirm.trash',
    'listReview.confirm.playlistsNoMusic',
    'listReview.confirm.trashNoMusic',
  ]
  const lookup = (locale: unknown, key: string) =>
    key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], locale)

  for (const [code, locale] of Object.entries(locales)) {
    for (const key of keys) {
      it(`${code} ${key} does not list only some of the five DJ programs`, () => {
        expect(lookup(locale, key)).not.toMatch(/rekordbox|Engine DJ|Traktor|Serato|VirtualDJ/)
      })
    }
  }
})
