import type { TFunction } from 'i18next'
import type { LibraryCopyAction } from '../../../shared/types'

export interface ExportLabelState {
  processing: boolean
  quiet?: boolean
  inPlace: boolean
  stale: boolean
  done: boolean
  // The action the body takes on the library copy (undefined = no copy to act on), decided
  // by libraryCopyOfferOf: the user's pick, or the default the copy itself calls for. Ranked
  // below the in-place and stale updates: those already describe an update of the file
  // itself.
  libraryAction?: LibraryCopyAction
  // The library's copy measured better than this file, so the replace offer wears the
  // warning tone. It still names the action, and pressing still replaces.
  libraryBetter?: boolean
  // Whether the pending output keeps the source's format with no filter re-rendering the
  // audio. Only then can an in-place or stale export be a tag update; otherwise it is a
  // real conversion.
  tagsOnly?: boolean
  sameFormat?: boolean
  // The file is edited where it sits and then added to Apple Music, which lacks it:
  // "Update" told half of the click.
  addsToMusic?: boolean
  // Replace in library is picked for a library track converted to another format: the body
  // that said Convert there retired the file the library used (23/12).
  replacesLibrary?: boolean
}

// Which label the convert split-button wears, as an i18n key plus its params. The
// order IS the precedence: an in-flight conversion beats everything.
// Early returns instead of a nested ternary so adding a seventh state can't
// silently change which existing state wins. Every label is one word (30/11): the
// chosen format sits on the button's dropdown half or in the done menu's list, and a
// better copy in the library shows as the warning tone, never as more words.
export function exportButtonLabel(state: ExportLabelState): {
  key: string
  library?: LibraryCopyAction
  warn?: boolean
} {
  // While it runs the button names what it is doing: a tag update said "Converting…" under
  // a button that had said Update.
  if (state.processing) {
    const idle = exportButtonLabel({ ...state, processing: false })
    return { key: idle.key === 'editor.update' ? 'editor.updating' : 'editor.processing' }
  }
  if (state.replacesLibrary) return { key: 'editor.replaceAction' }
  // An update repeats as an update, by the button's own rule: "Convert" promised another file
  // the next click never writes, while the button that started it said "Update".
  if (state.quiet) {
    if ((state.inPlace || state.stale) && (state.sameFormat || state.tagsOnly))
      return { key: 'editor.update' }
    return { key: 'editor.convertAction' }
  }
  if (state.addsToMusic) return { key: 'editor.add' }
  if (state.sameFormat && (state.inPlace || state.stale)) return { key: 'editor.update' }
  if ((state.inPlace || state.stale) && state.tagsOnly) return { key: 'editor.update' }
  if (state.done) return { key: 'editor.convertAction' }
  if (state.libraryAction === 'update') return { key: 'editor.update', library: 'update' }
  if (state.libraryAction === 'replace') {
    return {
      key: 'editor.replaceAction',
      library: 'replace',
      ...(state.libraryBetter && { warn: true }),
    }
  }
  return { key: 'editor.convertAction' }
}

// The note under Replace in library: the file it removes, by its format's short name. A
// selection removes every library track's file it converts, so over a WAV and an AIFF it
// names both.
export function replaceNote(tr: TFunction, language: string, formats: readonly string[]): string {
  return formats.length > 1
    ? tr('editor.menuReplaceNoteSeveral', {
        formats: new Intl.ListFormat(language, { type: 'conjunction' }).format(formats),
      })
    : tr('editor.menuReplaceNote', { format: formats[0] })
}
