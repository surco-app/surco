import { describe, expect, it } from 'vitest'
import { type ExportLabelState, exportButtonLabel } from './exportLabel'

const base: ExportLabelState = {
  processing: false,
  inPlace: false,
  stale: false,
  done: false,
  tagsOnly: true,
}

const rows: [ExportLabelState, string][] = [
  [{ ...base, processing: true, quiet: true, done: true }, 'editor.processing'],
  [{ ...base, processing: true, inPlace: true }, 'editor.updating'],
  [{ ...base, processing: true, tagsOnly: false, libraryAction: 'update' }, 'editor.updating'],
  [{ ...base, processing: true, inPlace: true, tagsOnly: false }, 'editor.processing'],
  [{ ...base, inPlace: true }, 'editor.update'],
  [{ ...base, stale: true, done: true }, 'editor.update'],
  [{ ...base, inPlace: true, tagsOnly: false, sameFormat: true }, 'editor.update'],
  [{ ...base, stale: true, tagsOnly: false, sameFormat: true }, 'editor.update'],
  [{ ...base, inPlace: true, tagsOnly: false, sameFormat: false }, 'editor.convertAction'],
  [{ ...base, done: true }, 'editor.convertAction'],
  [{ ...base, tagsOnly: false, libraryAction: 'replace' }, 'editor.replaceAction'],
  [
    { ...base, tagsOnly: false, libraryAction: 'replace', libraryBetter: true },
    'editor.replaceAction',
  ],
  [{ ...base, tagsOnly: false, libraryAction: 'update' }, 'editor.update'],
  [{ ...base, tagsOnly: false, libraryAction: 'update', libraryBetter: true }, 'editor.update'],
  [{ ...base, tagsOnly: false }, 'editor.convertAction'],
  [{ ...base, inPlace: true, addsToMusic: true }, 'editor.add'],
  [{ ...base, inPlace: true, tagsOnly: false, replacesLibrary: true }, 'editor.replaceAction'],
  [{ ...base, done: true, tagsOnly: false, replacesLibrary: true }, 'editor.replaceAction'],
  [{ ...base, processing: true, tagsOnly: false, replacesLibrary: true }, 'editor.processing'],
  [{ ...base, inPlace: true, tagsOnly: false, sameFormat: true, addsToMusic: true }, 'editor.add'],
]

describe('exportButtonLabel', () => {
  // The label is a precedence chain; each row pins which state wins when several
  // apply, so adding a new state can't silently reshuffle the existing ones.
  it.each(rows)('resolves %o to %s', (state, key) => {
    expect(exportButtonLabel(state).key).toBe(key)
  })

  it('never names a destination', () => {
    for (const [state] of rows) {
      expect(exportButtonLabel(state).key).not.toMatch(/Music|To|Beside|Overwrite|All/)
    }
  })

  // A press must know whether it runs the library copy action or the usual conversion.
  it('names the library copy action only when the label comes from it, so a press knows what to run', () => {
    const library = (over: Partial<ExportLabelState>) =>
      exportButtonLabel({ ...base, tagsOnly: false, ...over }).library
    expect(library({ libraryAction: 'update' })).toBe('update')
    expect(library({ libraryAction: 'replace' })).toBe('replace')
    expect(library({ inPlace: true, tagsOnly: true, libraryAction: 'update' })).toBeUndefined()
    expect(library({ done: true, libraryAction: 'replace' })).toBeUndefined()
  })

  // The owner wants one word on every button (30/11): a better copy in the library turns
  // Replace to the warning tone instead of adding "anyway" to it.
  it('warns only when replacing a better copy, since Update leaves its audio alone', () => {
    const spec = (libraryAction: 'update' | 'replace') =>
      exportButtonLabel({ ...base, tagsOnly: false, libraryAction, libraryBetter: true })
    expect(spec('update')).toEqual({ key: 'editor.update', library: 'update' })
    expect(spec('replace')).toEqual({ key: 'editor.replaceAction', library: 'replace', warn: true })
    expect(
      exportButtonLabel({ ...base, tagsOnly: false, libraryAction: 'replace' }).warn,
    ).toBeUndefined()
  })

  // Replace in library retires the file the library used: a body that said Convert while it
  // did so cost the DJ the AIFF (23/12). The press stays the usual conversion, not a library
  // copy action, and the done menu repeats the same verb.
  it('says Replace for Replace in library, before and after an export', () => {
    const replace = exportButtonLabel({
      ...base,
      inPlace: true,
      tagsOnly: false,
      replacesLibrary: true,
    })
    expect(replace).toEqual({ key: 'editor.replaceAction' })
    expect(
      exportButtonLabel({
        ...base,
        quiet: true,
        inPlace: true,
        tagsOnly: false,
        replacesLibrary: true,
      }).key,
    ).toBe('editor.replaceAction')
  })

  // The verbs stay one word after an export as well: the done menu marks the pending format
  // in its own list, so the label no longer has to name it.
  it('repeats an export with the same one-word verbs', () => {
    const again = (over: Partial<ExportLabelState>) =>
      exportButtonLabel({ ...base, quiet: true, ...over })
    expect(again({})).toEqual({ key: 'editor.convertAction' })
    expect(again({ inPlace: true, tagsOnly: true }).key).toBe('editor.update')
    expect(again({ inPlace: true, tagsOnly: false }).key).toBe('editor.convertAction')
    expect(again({ inPlace: false, tagsOnly: true }).key).toBe('editor.convertAction')
  })

  // The done menu repeats what the button said: a filter on a same-format file rewritten where
  // it is reads Update on the button, and Convert in the menu promised another file.
  it('repeats a same-format update where it is as Update, filter or not', () => {
    expect(
      exportButtonLabel({ ...base, quiet: true, inPlace: true, sameFormat: true, tagsOnly: false })
        .key,
    ).toBe('editor.update')
  })
})
